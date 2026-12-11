/**
 * Search simulation. The hidden target (`World`) is private to this module's run loop. Planning receives a `Belief`
 * built from the probability grid only; detections are sampled from per-piece seeded draws, so a given piece of
 * flying has the same random number whatever else the strategy does (common random numbers across strategies).
 */
import { Projection, distanceKm } from '../geo'
import type { XY } from '../geo'
import { rng, seedFor } from '../scenario'
import type { Point } from '../scenario'
import { makeEnvironment } from '../regional/environment'
import type { Piece } from './detection'
import { effectiveSweepKm, podAt } from './detection'
import { driftVelocity, diffusionSigmaKm } from './drift'
import { BeliefGrid } from './grid'
import { podField } from './podfield'
import { allocate, routeFor } from './allocation'
import type { ReadyAircraft } from './allocation'
import { buildSortie } from './sortie'
import type { FlightSegment, Sortie } from './sortie'
import type { Box, Motion, PatternKind, SarScenario, StrategyId } from './types'

export interface SortieRecord { aircraft: string; sortie: number; start: number; land: number; box: Box | null; pattern: PatternKind; note: string; strategy: StrategyId
  fuelKg: number; searchMinutes: number; sweptKm2: number; completed: boolean }
export interface Frame { minute: number; cps: number; remaining: number; outside: number }
export interface SearchTrace {
  centre: Point; halfKm: number; side: number
  truth: Point[]
  aircraft: { id: string; segments: { t0: number; t1: number; a: Point; b: Point; kind: FlightSegment['kind'] }[] }[]
  snapshots: { minute: number; cells: Float32Array }[]
  /** Final pod-removal map as unique-cell marks. */
  searched: Uint8Array
}
export interface SearchResult {
  scenario: string; strategy: StrategyId; replication: number; horizon: number
  detected: boolean; detectionMinute: number | null; detectedBy: string | null; detectionPoint: Point | null
  /** Truth at search start. Evaluation only; planners never see it. */
  truthStart: Point
  cps: number; remaining: number; outside: number
  flightHours: number; fuelKg: number; sweptKm2: number; uniqueKm2: number; sorties: number
  series: Frame[]; sortieLog: SortieRecord[]
  conservationError: number
  trace?: SearchTrace
}
export type SearchDigest = Omit<SearchResult, 'trace' | 'sortieLog'>

export interface SearchOptions { replication?: number; strategy?: StrategyId; record?: boolean }

const gaussian = (random: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-12, random()))) * Math.cos(2 * Math.PI * random())
const ELAPSED_STEP = 10

/** The hidden state of the target. */
class World {
  pos: XY
  constructor(start: XY, readonly motion: Motion, private readonly random: () => number) { this.pos = start }
  step(proj: Projection, env: ReturnType<typeof makeEnvironment>, minute: number, dt: number) {
    const v = driftVelocity(this.motion, env.weather(proj.unproject(this.pos), minute + dt / 2))
    const s = diffusionSigmaKm(this.motion, dt)
    this.pos = { x: this.pos.x + v.x * dt / 60 + s * (s > 0 ? gaussian(this.random) : 0), y: this.pos.y + v.y * dt / 60 + s * (s > 0 ? gaussian(this.random) : 0) }
  }
}

export function runSearch(scn: SarScenario, options: SearchOptions = {}): SearchResult {
  const rep = options.replication ?? 0
  const strategy = options.strategy ?? scn.strategy
  const env = makeEnvironment(scn.environment)
  const proj = new Projection(scn.lkp)
  const types = new Map(scn.aircraftTypes.map(t => [t.id, t]))
  const slice = scn.sliceMinutes
  const nSlices = Math.ceil(scn.horizonMinutes / slice)
  const record = options.record ?? false

  // Hidden truth at search start.
  const elapsedRng = rng(seedFor(scn.seeds.scenario, rep, 'elapsed'))
  const world = (() => {
    if (scn.truthStart) return new World(proj.project(scn.truthStart), scn.motion, elapsedRng)
    const r = rng(seedFor(scn.seeds.scenario, rep, 'truth'))
    const p = scn.prior, th = (p.rotationDeg ?? 0) * Math.PI / 180
    let u: number, v: number
    if (p.kind === 'uniform') { const R = p.radiusKm ?? p.sigmaKm, rr = R * Math.sqrt(r()), a = 2 * Math.PI * r(); u = rr * Math.cos(a); v = rr * Math.sin(a) }
    else { u = gaussian(r) * p.sigmaKm; v = gaussian(r) * (p.kind === 'gaussian' ? p.sigmaKm : p.minorSigmaKm ?? p.sigmaKm) }
    const w = new World({ x: u * Math.sin(th) + v * Math.cos(th), y: u * Math.cos(th) - v * Math.sin(th) }, scn.motion, elapsedRng)
    for (let m = -scn.elapsedMinutes; m < 0; m += ELAPSED_STEP) w.step(proj, env, m, Math.min(ELAPSED_STEP, -m))
    return w
  })()
  const truthStart = proj.unproject(world.pos)
  const diffusion = rng(seedFor(scn.seeds.simulation, rep, 'diffusion'))
  const trueWorld = new World(world.pos, scn.motion, diffusion)

  // The planner's belief, propagated through the elapsed time with the planner's own motion model.
  const plannerMotion = scn.plannerMotion ?? scn.motion
  const grid = BeliefGrid.fromPrior(scn.lkp, scn.region.halfKm, scn.region.side, scn.prior)
  const centre = (): XY => { let sx = 0, sy = 0, t = 0; const n = grid.side; for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const m = grid.cells[iy * n + ix]; const c = grid.cellCenter(ix, iy); sx += m * c.x; sy += m * c.y; t += m } return t > 0 ? { x: sx / t, y: sy / t } : { x: 0, y: 0 } }
  const advance = (minute: number, dt: number, at: XY) => {
    const v = driftVelocity(plannerMotion, env.weather(proj.unproject(at), minute + dt / 2))
    grid.propagate(v.x * dt / 60, v.y * dt / 60, diffusionSigmaKm(plannerMotion, dt))
  }
  for (let m = -scn.elapsedMinutes; m < 0; m += ELAPSED_STEP) advance(m, Math.min(ELAPSED_STEP, -m), centre())

  type Craft = { index: number; spec: SarScenario['aircraft'][number]; readyAt: number; route: XY[] | null; sortie: number; failures: number; grounded: boolean; sorties: Sortie[] }
  const fleet: Craft[] = scn.aircraft.map((spec, index) => ({ index, spec, readyAt: spec.readyMinute, route: null, sortie: 0, failures: 0, grounded: false, sorties: [] }))
  const pending = new Map<number, Piece[]>()
  const log: SortieRecord[] = []
  const series: Frame[] = []
  const snapshots: SearchTrace['snapshots'] = []
  const truthPath: Point[] = []
  const searched = new Uint8Array(grid.side * grid.side)
  const stride = Math.max(1, Math.ceil(nSlices / 48))
  let cps = 0, detection: { minute: number; by: string; at: XY } | null = null
  let processed = 0

  series.push({ minute: 0, cps: 0, remaining: grid.remaining(), outside: grid.outside })
  if (record) { truthPath.push(proj.unproject(trueWorld.pos)); snapshots.push({ minute: 0, cells: Float32Array.from(grid.cells) }) }

  for (let k = 0; k < nSlices && !detection; k++) {
    const t0 = k * slice, t1 = Math.min(scn.horizonMinutes, t0 + slice), dt = t1 - t0
    // 1. Plan sorties for aircraft that are ready. Planning sees the belief only.
    const ready = fleet.filter(c => !c.grounded && c.readyAt < t1)
    if (ready.length) {
      let belief = grid.belief(t0, env, plannerMotion)
      // Search effort already planned for airborne aircraft is known to the planner, so it is discounted from what remains to be assigned.
      const committed = [...pending.entries()].filter(([slice]) => slice >= k).flatMap(([, list]) => list)
      if (committed.length) {
        const pod = podField(grid, committed), cells = Float64Array.from(grid.cells)
        let inside = 0
        for (let i = 0; i < cells.length; i++) { cells[i] *= 1 - pod[i]; inside += cells[i] }
        belief = { ...belief, cells, inside }
      }
      const crafts: ReadyAircraft[] = []
      const need: Craft[] = []
      for (const c of ready) {
        const type = types.get(c.spec.type)!
        const base = proj.project(c.spec.base)
        const wx = env.weather(c.spec.base, Math.max(t0, c.readyAt)), day = env.daylight(c.spec.base, Math.max(t0, c.readyAt))
        const sweep = effectiveSweepKm(scn.sensor, wx, day, c.spec.searchAltitudeFt)
        if (sweep < .05) { c.readyAt = t1; continue }
        const fuel = type.fuelKg
        const r: ReadyAircraft = { index: c.index, id: c.spec.id, type, base, fuelKg: fuel, sweepKm: sweep, spacingKm: sweep * (c.spec.spacingFactor ?? 1),
          pattern: c.spec.pattern ?? 'parallel', waypoints: c.spec.waypoints?.map(p => proj.project(p)) }
        if (scn.replan || !c.route || c.route.length < 2) { crafts.push(r); need.push(c) }
        else {
          const route = c.route
          launch(c, r, route, null, 'Continues earlier assignment')
        }
      }
      if (crafts.length) {
        const assigned = allocate(strategy, belief, crafts)
        for (const a of assigned) {
          const c = fleet[a.aircraft], r = crafts.find(x => x.index === a.aircraft)!
          const route = r.pattern === 'waypoints' && r.waypoints?.length ? r.waypoints : routeFor(a, r, belief)
          launch(c, r, route, a.box, a.note, a.pattern)
        }
      }
    }
    function launch(c: Craft, r: ReadyAircraft, route: XY[], box: Box | null, note: string, pattern?: PatternKind) {
      const type = r.type
      c.sortie++
      const s = buildSortie({ type, base: r.base, route, startMinute: Math.max(c.readyAt, t0), fuelKg: r.fuelKg, env, proj, sensor: scn.sensor, altitudeFt: c.spec.searchAltitudeFt, sortie: c.sortie, aircraftIndex: c.index, sliceMinutes: slice })
      if (s.searchMinutes <= 1e-6) {
        c.failures++; c.readyAt = t1
        if (c.failures >= 2) c.grounded = true
        log.push({ aircraft: c.spec.id, sortie: c.sortie, start: s.startMinute, land: s.startMinute, box, pattern: pattern ?? r.pattern, note: 'No search possible: ' + (c.failures >= 2 ? 'grounded (area out of range)' : 'insufficient fuel or endurance for this area'), strategy, fuelKg: 0, searchMinutes: 0, sweptKm2: 0, completed: false })
        return
      }
      c.failures = 0
      c.sorties.push(s)
      c.readyAt = s.readyMinute
      c.route = s.completed ? [] : s.remaining
      for (const p of s.pieces) { if (p.slice < nSlices) { const l = pending.get(p.slice) ?? []; l.push(p); pending.set(p.slice, l) } }
      log.push({ aircraft: c.spec.id, sortie: c.sortie, start: s.startMinute, land: s.landMinute, box, pattern: pattern ?? r.pattern, note, strategy, fuelKg: s.fuelUsedKg, searchMinutes: s.searchMinutes, sweptKm2: s.sweptKm2, completed: s.completed })
    }

    // 2. Truth moves; detections are drawn for this slice's pieces against the hidden position at slice middle.
    const pieces = (pending.get(k) ?? []).sort((a, b) => a.t0 - b.t0 || a.aircraft - b.aircraft || a.index - b.index)
    pending.delete(k)
    trueWorld.step(proj, env, t0, dt / 2)
    for (const pc of pieces) {
      const p = podAt(pc, trueWorld.pos)
      if (p <= 0) continue
      const u = rng(seedFor(scn.seeds.detection, rep, pc.aircraft, pc.sortie, pc.index))()
      const when = (pc.t0 + pc.t1) / 2
      if (u < p && (!detection || when < detection.minute)) detection = { minute: when, by: scn.aircraft[pc.aircraft].id, at: trueWorld.pos }
    }
    trueWorld.step(proj, env, t0 + dt / 2, dt / 2)
    processed = k + 1

    // 3. Belief: propagate to mid-slice, update with the misses, propagate on.
    if (detection) break
    const c0 = centre()
    advance(t0, dt / 2, c0)
    const pod = podField(grid, pieces)
    cps += grid.applyMiss(pod)
    for (let i = 0; i < pod.length; i++) if (pod[i] > .05) searched[i] = 1
    advance(t0 + dt / 2, dt / 2, centre())
    series.push({ minute: t1, cps, remaining: grid.remaining(), outside: grid.outside })
    if (record) { truthPath.push(proj.unproject(trueWorld.pos)); if ((k + 1) % stride === 0 || k === nSlices - 1) snapshots.push({ minute: t1, cells: Float32Array.from(grid.cells) }) }
    if (grid.remaining() < 1e-9) break
  }

  const endMinute = detection ? detection.minute : Math.min(scn.horizonMinutes, processed * slice)
  if (detection && record) truthPath.push(proj.unproject(trueWorld.pos))
  let flightMin = 0, fuel = 0, swept = 0, sortieCount = 0
  for (const c of fleet) for (const s of c.sorties) {
    if (s.startMinute >= endMinute) continue
    sortieCount++
    for (const g of s.segments) {
      const f = Math.max(0, Math.min(1, (endMinute - g.t0) / Math.max(1e-9, g.t1 - g.t0)))
      if (f <= 0) continue
      fuel += (g.fuelStart - g.fuelEnd) * f
      if (g.kind !== 'prep') flightMin += (g.t1 - g.t0) * f
    }
    for (const p of s.pieces) { if (p.t0 >= endMinute) continue; const f = Math.min(1, (endMinute - p.t0) / Math.max(1e-9, p.t1 - p.t0)); swept += p.sweepKm * Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) * f }
  }
  const unique = searched.reduce((a, b) => a + b, 0) * grid.cellKm * grid.cellKm
  const remaining = grid.remaining()
  const result: SearchResult = {
    scenario: scn.id, strategy, replication: rep, horizon: scn.horizonMinutes,
    detected: !!detection, detectionMinute: detection?.minute ?? null, detectedBy: detection?.by ?? null, detectionPoint: detection ? proj.unproject(detection.at) : null,
    truthStart, cps: detection ? 1 : cps, remaining: detection ? 0 : remaining, outside: detection ? 0 : grid.outside,
    flightHours: flightMin / 60, fuelKg: fuel, sweptKm2: swept, uniqueKm2: unique, sorties: sortieCount, series, sortieLog: log,
    conservationError: detection ? 0 : Math.abs(cps + remaining - 1),
  }
  if (record) {
    result.trace = { centre: scn.lkp, halfKm: grid.halfKm, side: grid.side, truth: truthPath, searched, snapshots,
      aircraft: fleet.map(c => ({ id: c.spec.id, segments: c.sorties.flatMap(s => s.segments.filter(g => g.kind !== 'prep').map(g => ({ t0: g.t0, t1: g.t1, a: proj.unproject(g.a), b: proj.unproject(g.b), kind: g.kind }))) })) }
  }
  void distanceKm
  return result
}

export const digestSearch = (r: SearchResult): SearchDigest => { const { trace: _t, sortieLog: _s, ...rest } = r; void _t; void _s; return rest }
