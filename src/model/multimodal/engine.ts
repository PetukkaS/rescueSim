/**
 * Multimodal dispatch simulation. Assets are stationed at bases and go on sorties that start and end at their base. A sortie picks up
 * people at an incident and delivers them to a reception node, directly or through one transfer node where a second asset takes over.
 * Trips are planned at the decision time with reservations: an asset that is busy is considered only if it frees up within the queue
 * window, and a chain schedules the second asset to arrive at the transfer node just in time. Deterministic given the seeds.
 *
 * Simplifications (documented in METHODOLOGY): conditions are sampled at the start of each leg; vessels have no fuel model; air assets
 * return to base and refuel there after every sortie; at most two assets per trip; road travel uses closures at the departure time.
 */
import { bearing, distanceKm, interpolate } from '../geo'
import type { Point } from '../scenario'
import { rng, seedFor } from '../scenario'
import { libraryProfile } from '../regional/aircraft'
import type { AircraftType } from '../regional/aircraft'
import { hazardIncidents } from '../hazard/dynamic'
import { generateIncidents } from '../regional/demand'
import { makeEnvironment } from '../regional/environment'
import { windTriangle } from '../regional/performance'
import { weatherReason } from '../regional/plan'
import type { Incident } from '../regional/types'
import { SeaRouter } from './sea'
import { BATCH_POLICIES, EPOCH_MINUTES } from './types'
import type { Asset, Mode, MmNode, MmPolicy, MmScenario } from './types'

export type Phase = 'out' | 'load' | 'transit' | 'unload' | 'wait' | 'return' | 'refuel'
export interface Segment { asset: string; mode: Mode; phase: Phase; start: number; end: number; path: Point[]; persons: number; incident: string; trip: number; fuelStart?: number; fuelEnd?: number }
/** direct: pickup to reception. to-transfer: pickup to a transfer node. onward: from a transfer node to reception. Only direct and onward trips deliver. */
export interface Trip { id: number; kind: 'direct' | 'to-transfer' | 'onward'; incident: string; persons: number; asset: string; from: string; to: string; start: number; arrive: number; completedAt: number; waitMinutes: number; decidedAt: number }
export type OutcomeStatus = 'completed' | 'partial' | 'expired' | 'pending' | 'unserved'
export interface Outcome { id: string; minute: number; lat: number; lon: number; people: number; priority: number; setting: 'sea' | 'land'
  delivered: number; inTransit: number; expired: number; pending: number; firstPickup: number | null; completed: number | null; status: OutcomeStatus; explanation?: string }
export interface AssetReport { id: string; name: string; mode: Mode; kind: string; trips: number; persons: number; busyMinutes: number; km: number; fuelBurnedKg: number; fuelAddedKg: number; minLandingFuelKg: number | null }
export interface DecisionRecord { minute: number; trigger?: 'arrival' | 'epoch' | 'retry' | 'onward'; urgency?: string; waited?: number; incident: string; persons: number; chosen: string; candidates: { label: string; completion: number; pickup: number }[]; consideredOptions: number }
export interface RunResult {
  scenario: string; policy: MmPolicy; horizon: number
  outcomes: Outcome[]; trips: Trip[]; segments: Segment[]; assets: AssetReport[]; decisions: DecisionRecord[]
  nodes: { id: string; name: string; delivered: number; limit?: number }[]
  totals: { incidents: number; people: number; delivered: number; inTransit: number; expired: number; pending: number; trips: number; chained: number }
  conservationError: number
}

interface Leg { minutes: number; km: number; path: Point[]; fuelKg: number }
interface State { asset: Asset; profile: AircraftType | null; freeAt: number; node: MmNode; report: AssetReport }
/** The second asset's part of a trip: from its base to the transfer node, load, carry to the reception node, return. */
interface QPart { q: State; n1: MmNode; n2: MmNode; c: number; depart: number; arrive: number; loadStart: number; loadDone: number; atN2: number; out: Leg; load: number; transit: Leg; back: Leg; unloadMin: number; completion: number }
interface Plan {
  p: State; n1: MmNode; n2: MmNode; c: number
  pickupStart: number; pickupArrive: number; pickupDone: number; atN1: number
  completion: number; legs: { out: Leg; load: number; transit: Leg; back: Leg; unloadMin: number }; qp?: QPart
  label: string
}
interface Onward { inc: string; n1: MmNode; readyAt: number; persons: number; share: number }

const DEFAULT_UNLOAD = 5, DEFAULT_UNLOAD_PER = .15
const QUEUE_WINDOW = 30, RETRY = 10, KT = 1.852

/** The scenario with its outage events applied: closures on nodes and links, maintenance windows on assets. */
export function withOutages(scn: MmScenario): MmScenario {
  if (!scn.outages?.length) return scn
  const s = { ...scn, nodes: scn.nodes.map(n => ({ ...n })), links: scn.links.map(l => ({ ...l })), assets: scn.assets.map(a => ({ ...a })) }
  for (const o of scn.outages) {
    const w = { from: o.from, to: o.to }
    if (o.target === 'node') { const n = s.nodes.find(x => x.id === o.ref); if (n) n.closures = [...(n.closures ?? []), w] }
    else if (o.target === 'link') { const l = s.links.find(x => x.id === o.ref); if (l) l.closures = [...(l.closures ?? []), w] }
    else { const a = s.assets.find(x => x.id === o.ref); if (a) a.maintenance = [...(a.maintenance ?? []), w] }
  }
  return s
}

export function simulate(input: MmScenario, opts: { incidents?: Incident[]; policy?: MmPolicy; record?: boolean } = {}): RunResult {
  const scn = withOutages(input)
  const policy = opts.policy ?? scn.policy
  const env = makeEnvironment(scn.environment)
  const centre = { lat: (scn.bounds.south + scn.bounds.north) / 2, lon: (scn.bounds.west + scn.bounds.east) / 2 }
  const sea = new SeaRouter(scn.land.map(l => l.ring), centre, scn.seaMarginKm)
  const nodes = new Map(scn.nodes.map(n => [n.id, n]))
  const node = (id: string) => nodes.get(id)!
  const states: State[] = scn.assets.map(a => ({ asset: a, profile: a.aircraft ? libraryProfile(a.aircraft) ?? null : null, freeAt: 0, node: node(a.base),
    report: { id: a.id, name: a.name, mode: a.mode, kind: a.kind, trips: 0, persons: 0, busyMinutes: 0, km: 0, fuelBurnedKg: 0, fuelAddedKg: 0, minLandingFuelKg: null } }))
  /** Service-time factor from a hash of the key, so evaluating options never consumes a shared random stream. */
  const jitter = (key: string) => 1 + scn.jitter * (rng(seedFor(scn.seeds.simulation, 'jitter', key))() * 2 - 1)
  const incidents = [...(opts.incidents ?? scn.incidents)].sort((a, b) => a.minute - b.minute || (a.id < b.id ? -1 : 1))
  const planned = new Map<string, number>()
  const segments: Segment[] = [], trips: Trip[] = [], decisions: DecisionRecord[] = []
  const stateOf = (inc: Incident) => ({ inc, remaining: inc.people, stretch: inc.people ? inc.stretchers / inc.people : 0 })

  // Road graph: adjacency by node id.
  const adj = new Map<string, { to: string; km: number; speed: number; closures?: { from: number; to: number }[] }[]>()
  for (const l of scn.links) {
    if (!adj.has(l.a)) adj.set(l.a, []); if (!adj.has(l.b)) adj.set(l.b, [])
    adj.get(l.a)!.push({ to: l.b, km: l.km, speed: l.speedKmh, closures: l.closures }); adj.get(l.b)!.push({ to: l.a, km: l.km, speed: l.speedKmh, closures: l.closures })
  }
  const roadNodes = scn.nodes.filter(n => n.modes.includes('road'))
  const closed = (ws: { from: number; to: number }[] | undefined, t: number) => !!ws?.some(w => t >= w.from && t < w.to)
  const roadCache = new Map<string, { minutes: number; km: number; ids: string[] } | null>()
  function road(from: string, to: string, t: number) {
    if (from === to) return { minutes: 0, km: 0, ids: [from] }
    const key = from + '>' + to + '@' + Math.floor(t / 15)
    if (roadCache.has(key)) return roadCache.get(key)!
    const dist = new Map<string, number>([[from, 0]]), prev = new Map<string, string>(), km = new Map<string, number>([[from, 0]]), done = new Set<string>()
    for (;;) {
      let u: string | null = null
      for (const [k, v] of dist) if (!done.has(k) && (u === null || v < dist.get(u)! || (v === dist.get(u)! && k < u))) u = k
      if (u === null || u === to) break
      done.add(u)
      for (const e of adj.get(u) ?? []) {
        if (closed(e.closures, t + dist.get(u)!) || closed(node(e.to).closures, t + dist.get(u)!)) continue
        const d = dist.get(u)! + e.km / e.speed * 60
        if (d < (dist.get(e.to) ?? Infinity) - 1e-9) { dist.set(e.to, d); prev.set(e.to, u); km.set(e.to, km.get(u)! + e.km) }
      }
    }
    let out: { minutes: number; km: number; ids: string[] } | null = null
    if (dist.has(to)) { const ids = [to]; while (ids[0] !== from) ids.unshift(prev.get(ids[0])!); out = { minutes: dist.get(to)!, km: km.get(to)!, ids } }
    roadCache.set(key, out)
    return out
  }
  const nearestRoad = (p: Point) => { let best: MmNode | null = null, bd = Infinity; for (const n of roadNodes) { const d = distanceKm(p, n); if (d < bd) { bd = d; best = n } } return best && bd <= scn.accessMaxKm ? { node: best, km: bd } : null }

  const legCache = new Map<string, Leg | null>()
  /** One leg for an asset between two points. Null when the asset cannot make it. */
  function travel(s: State, from: Point, to: Point, t: number, fromId: string, toId: string, hoistEnd = false): Leg | null {
    const key = s.asset.id + '|' + fromId + '>' + toId + '|' + Math.floor(t / 15) + (hoistEnd ? 'h' : '')
    if (legCache.has(key)) return legCache.get(key)!
    const out = legCompute(s, from, to, t, hoistEnd)
    legCache.set(key, out)
    return out
  }
  function legCompute(s: State, from: Point, to: Point, t: number, hoistEnd: boolean): Leg | null {
    const a = s.asset
    const mid = interpolate(from, to, .5)
    const w = env.weather(mid, t)
    if (a.mode === 'air') {
      const prof = s.profile!, d = distanceKm(from, to), track = bearing(from, to)
      const reason = weatherReason(prof, w, env.daylight(to, t), env.icingRisk(w), hoistEnd, { trackDeg: track, transit: true })
      if (reason) return null
      const wt = windTriangle(prof.cruiseKnots, track, w.windFromDeg, w.windKnots)
      if (!wt.feasible || wt.groundKnots < 1) return null
      const minutes = d / (wt.groundKnots * KT) * 60
      return { minutes, km: d, path: [from, to], fuelKg: prof.burn.cruise * minutes / 60 }
    }
    if (a.mode === 'sea') {
      if (w.seaState > (a.seaStateLimit ?? 5)) return null
      const sa = sea.snap(from), sb = sea.snap(to)
      if (!sa || !sb) return null
      const r0 = sea.route(sa.point, sb.point)
      if (!r0) return null
      // Walking the last few hundred metres to the water is modelled as 5 knots over the snap distance.
      const r = { km: r0.km + sa.km + sb.km, points: [...(sa.km ? [from] : []), ...r0.points, ...(sb.km ? [to] : [])] }
      const speed = Math.max(.4, 1 - .08 * Math.max(0, w.seaState - 3)) * (a.speed ?? 20)
      return { minutes: r.km / (speed * KT) * 60, km: r.km, path: r.points, fuelKg: 0 }
    }
    const f = nearestRoad(from), g = nearestRoad(to)
    if (!f || !g) return null
    const r = road(f.node.id, g.node.id, t)
    if (!r) return null
    const accessMin = (f.km + g.km) * 1.3 / scn.accessKmh * 60
    const pts: Point[] = [from, ...r.ids.map(id => ({ lat: node(id).lat, lon: node(id).lon })), to]
    return { minutes: r.minutes + accessMin, km: r.km + (f.km + g.km) * 1.3, path: pts, fuelKg: 0 }
  }

  const unloadAt = (n: MmNode, c: number, key: string) => ((n.unloadMinutes ?? DEFAULT_UNLOAD) + (n.unloadPerPerson ?? DEFAULT_UNLOAD_PER) * c) * jitter(key + n.id)
  const maxByStretch = (a: Asset, share: number) => share > 0 ? Math.floor(a.stretchers / share + 1e-9) : Infinity
  const loadMinutes = (s: State, c: number, hoist: boolean) => {
    if (s.asset.mode === 'air') { const p = s.profile!; return hoist ? p.hoistMinutesPerPerson * c + 2 : p.landingPickupMinutes }
    return s.asset.loadMinutes + s.asset.loadPerPerson * c
  }
  const down = (s: State, t: number) => !!s.asset.maintenance?.some(w => t >= w.from && t < w.to)

  /** The second asset's part. Null when infeasible. `readyAt` is when the persons are ready at the transfer node. */
  function qPart(q: State, n1: MmNode, n2: MmNode, c: number, readyAt: number, t: number, key: string): QPart | null {
    if (down(q, t) || closed(node(q.asset.base).closures, Math.max(t, q.freeAt)) || closed(n2.closures, readyAt) || (planned.get(n2.id) ?? 0) + c > (n2.intakeLimit ?? Infinity)) return null
    const qb = node(q.asset.base)
    const out = travel(q, qb, n1, Math.max(t, q.freeAt), qb.id, n1.id)
    if (!out) return null
    const depart = Math.max(t, q.freeAt, readyAt - out.minutes)
    if (depart - t > QUEUE_WINDOW + 120) return null
    const arrive = depart + out.minutes
    const loadStart = Math.max(arrive, readyAt)
    const load = loadMinutes(q, c, false) * jitter(key + q.asset.id)
    const transit = travel(q, n1, n2, loadStart + load, n1.id, n2.id)
    if (!transit) return null
    const unloadMin = unloadAt(n2, c, key)
    const atN2 = loadStart + load + transit.minutes
    const back = travel(q, n2, qb, atN2 + unloadMin, n2.id, qb.id)
    if (!back) return null
    if (q.asset.mode === 'air') { const fuel = out.fuelKg + transit.fuelKg + back.fuelKg; if (fuel > q.profile!.fuelKg - q.profile!.reserveKg || (out.minutes + load + transit.minutes + back.minutes) > q.profile!.enduranceMinutes) return null }
    return { q, n1, n2, c, depart, arrive, loadStart, loadDone: loadStart + load, atN2, out, load, transit, back, unloadMin, completion: atN2 + unloadMin }
  }
  const capFor = (a: Asset, share: number, c: number) => Math.min(c, a.capacity, maxByStretch(a, share))

  /** Evaluate one candidate trip from the incident. Null when infeasible. */
  function evaluate(inc: Incident, share: number, t: number, remaining: number, p: State, n1: MmNode, q: State | undefined, n2: MmNode, onWater: boolean): Plan | null {
    if (down(p, t)) return null
    const c = capFor(p.asset, share, remaining)
    if (c < 1) return null
    const start = Math.max(t, p.freeAt)
    const pb = node(p.asset.base)
    if (start - t > QUEUE_WINDOW || closed(n1.closures, t) || closed(pb.closures, start)) return null
    const hoist = p.asset.mode === 'air' && (onWater || !inc.landing || !p.profile!.canLand)
    if (p.asset.mode === 'air' && hoist && !p.profile!.hoist) return null
    if (p.asset.mode === 'sea' && !onWater) return null
    if (p.asset.mode === 'road' && onWater) return null
    const where = { lat: inc.lat, lon: inc.lon }
    const out = travel(p, pb, where, start, pb.id, inc.id, hoist)
    if (!out) return null
    const arrive = start + out.minutes
    if (inc.deadlineMinutes !== undefined && arrive - inc.minute > inc.deadlineMinutes) return null
    const load = loadMinutes(p, c, hoist) * jitter(inc.id + p.asset.id)
    const done = arrive + load
    const transit = travel(p, where, n1, done, inc.id, n1.id)
    if (!transit) return null
    const u1 = unloadAt(n1, c, inc.id)
    const atN1 = done + transit.minutes
    const back = travel(p, n1, pb, atN1 + u1, n1.id, pb.id)
    if (!back) return null
    if (p.asset.mode === 'air') { const fuel = out.fuelKg + p.profile!.burn.hover * load / 60 + transit.fuelKg + back.fuelKg; if (fuel > p.profile!.fuelKg - p.profile!.reserveKg || (out.minutes + load + transit.minutes + back.minutes) > p.profile!.enduranceMinutes) return null }
    const plan: Plan = { p, n1, n2, c, pickupStart: start, pickupArrive: arrive, pickupDone: done, atN1: atN1 + u1, completion: 0, legs: { out, load, transit, back, unloadMin: u1 }, label: p.asset.name + ' > ' + n1.name }
    if (!q) {
      if (!n1.reception || (planned.get(n1.id) ?? 0) + c > (n1.intakeLimit ?? Infinity)) return null
      plan.completion = plan.atN1; plan.n2 = n1
      return plan
    }
    // Chain: the first slice goes onward in a second asset timed to arrive when the persons are ready; the rest waits at the transfer node.
    const cq = capFor(q.asset, share, c)
    if (cq < 1) return null
    const qp = qPart(q, n1, n2, cq, plan.atN1, t, inc.id)
    if (!qp) return null
    plan.qp = qp; plan.completion = qp.completion
    plan.label = p.asset.name + ' > ' + n1.name + ' > ' + q.asset.name + ' > ' + n2.name
    return plan
  }

  let tripId = 0
  const burn = (s: State, legs: { out: Leg; transit: Leg; back: Leg }, hoverMin: number, groundMin: number) => {
    if (s.asset.mode !== 'air') return 0
    const pr = s.profile!
    const b = legs.out.fuelKg + legs.transit.fuelKg + legs.back.fuelKg + pr.burn.hover * hoverMin / 60 + pr.burn.ground * groundMin / 60
    s.report.fuelBurnedKg += b; s.report.fuelAddedKg += b
    s.report.minLandingFuelKg = Math.min(s.report.minLandingFuelKg ?? Infinity, pr.fuelKg - b)
    return b
  }
  /** Writes the segments of a sortie that ends at its base and books the asset. Returns the time the asset is free again. */
  function book(s: State, base: { incident: string; trip: number }, parts: { phase: Phase; start: number; end: number; path: Point[]; persons: number }[], legs: { out: Leg; transit: Leg; back: Leg }, hover: number, ground: number, persons: number, startsAt: number, backEnd: number) {
    const b = burn(s, legs, hover, ground)
    const refuel = s.asset.mode === 'air' ? b / s.profile!.refuelKgPerMinute : 0
    for (const x of parts) segments.push({ asset: s.asset.id, mode: s.asset.mode, ...x, ...base })
    if (refuel > 0) segments.push({ asset: s.asset.id, mode: s.asset.mode, phase: 'refuel', start: backEnd, end: backEnd + refuel, path: [legs.back.path[legs.back.path.length - 1]], persons: 0, ...base })
    s.report.trips++; s.report.persons += persons; s.report.km += legs.out.km + legs.transit.km + legs.back.km
    s.freeAt = backEnd + refuel + s.asset.turnaroundMinutes
    s.report.busyMinutes += s.freeAt - startsAt
  }
  const last = (l: Leg) => l.path[l.path.length - 1]
  function commitQ(incId: string, qp: QPart, t: number, share: number) {
    const id = ++tripId, base = { incident: incId, trip: id }
    const parts: { phase: Phase; start: number; end: number; path: Point[]; persons: number }[] = [{ phase: 'out', start: qp.depart, end: qp.arrive, path: qp.out.path, persons: 0 }]
    if (qp.loadStart > qp.arrive) parts.push({ phase: 'wait', start: qp.arrive, end: qp.loadStart, path: [last(qp.out)], persons: 0 })
    parts.push({ phase: 'load', start: qp.loadStart, end: qp.loadDone, path: [last(qp.out)], persons: qp.c },
      { phase: 'transit', start: qp.loadDone, end: qp.atN2, path: qp.transit.path, persons: qp.c }, { phase: 'unload', start: qp.atN2, end: qp.completion, path: [last(qp.transit)], persons: qp.c },
      { phase: 'return', start: qp.completion, end: qp.completion + qp.back.minutes, path: qp.back.path, persons: 0 })
    book(qp.q, base, parts, qp, 0, qp.load + qp.unloadMin, qp.c, qp.depart, qp.completion + qp.back.minutes)
    planned.set(qp.n2.id, (planned.get(qp.n2.id) ?? 0) + qp.c)
    trips.push({ id, kind: 'onward', incident: incId, persons: qp.c, asset: qp.q.asset.id, from: qp.n1.id, to: qp.n2.id, start: qp.arrive, arrive: qp.atN2, completedAt: qp.completion, waitMinutes: qp.loadStart - qp.arrive, decidedAt: t })
    void share
  }
  function commit(inc: Incident, plan: Plan, t: number) {
    const id = ++tripId, base = { incident: inc.id, trip: id }, { p } = plan
    const wp = { lat: inc.lat, lon: inc.lon }
    const transitEnd = plan.pickupDone + plan.legs.transit.minutes
    book(p, base, [{ phase: 'out', start: plan.pickupStart, end: plan.pickupArrive, path: plan.legs.out.path, persons: 0 }, { phase: 'load', start: plan.pickupArrive, end: plan.pickupDone, path: [wp], persons: plan.c },
      { phase: 'transit', start: plan.pickupDone, end: transitEnd, path: plan.legs.transit.path, persons: plan.c }, { phase: 'unload', start: transitEnd, end: plan.atN1, path: [last(plan.legs.transit)], persons: plan.c },
      { phase: 'return', start: plan.atN1, end: plan.atN1 + plan.legs.back.minutes, path: plan.legs.back.path, persons: 0 }], plan.legs, plan.legs.load, plan.legs.unloadMin, plan.c, plan.pickupStart, plan.atN1 + plan.legs.back.minutes)
    const chained = !!plan.qp
    if (!chained) planned.set(plan.n1.id, (planned.get(plan.n1.id) ?? 0) + plan.c)
    trips.push({ id, kind: chained ? 'to-transfer' : 'direct', incident: inc.id, persons: plan.c, asset: p.asset.id, from: inc.id, to: plan.n1.id, start: plan.pickupArrive, arrive: plan.atN1, completedAt: chained ? plan.atN1 : plan.completion, waitMinutes: 0, decidedAt: t })
    if (plan.qp) {
      commitQ(inc.id, plan.qp, t, 0)
      if (plan.c > plan.qp.c) onward.push({ inc: inc.id, n1: plan.n1, readyAt: plan.atN1, persons: plan.c - plan.qp.c, share: inc.people ? inc.stretchers / inc.people : 0 })
    }
  }

  const score = (pl: Plan) => policy === 'nearest-pickup' ? pl.pickupArrive + pl.completion * 1e-6 : pl.completion
  const cmp = (a: Plan, b: Plan) => score(a) - score(b) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)

  // Event loop: incident arrivals and onward legs of persons waiting at transfer nodes.
  type Ev = { t: number; inc: string; seq: number; kind: 'incident' | 'onward'; key?: number }
  const info = new Map(incidents.map(i => [i.id, stateOf(i)]))
  const onward: Onward[] = []
  const batch = BATCH_POLICIES.includes(policy)
  const snap = (t: number) => batch ? Math.ceil(t / EPOCH_MINUTES - 1e-9) * EPOCH_MINUTES : t
  const queue: Ev[] = incidents.map((i, k) => ({ t: snap(i.minute), inc: i.id, seq: k, kind: 'incident' as const })).filter(e => e.t < scn.horizonMinutes)
  const outcomes = new Map<string, Outcome>()
  for (const i of incidents) outcomes.set(i.id, { id: i.id, minute: i.minute, lat: i.lat, lon: i.lon, people: i.people, priority: i.priority, setting: sea.onWater(i) ? 'sea' : 'land', delivered: 0, inTransit: 0, expired: 0, pending: i.people, firstPickup: null, completed: null, status: 'pending' })
  let seq = queue.length
  const receptions = scn.nodes.filter(n => n.reception)
  let drained = 0
  const drainOnward = (t: number) => {
    for (let k = drained; k < onward.length; k++) {
      const w = onward[k]
      if (queue.some(e => e.kind === 'onward' && e.key === k)) continue
      queue.push({ t: Math.max(t, w.readyAt - 60), inc: w.inc, seq: seq++, kind: 'onward', key: k })
    }
    drained = onward.length
  }
  const slack = (ev: Ev) => { const inc = info.get(ev.inc)!.inc; return inc.deadlineMinutes === undefined ? 1e9 : inc.deadlineMinutes - (ev.t - inc.minute) }
  const urgency = (ev: Ev) => { const inc = info.get(ev.inc)!.inc; return policy === 'least-slack' ? slack(ev) * 10 + inc.priority : inc.priority * 1e7 + inc.minute }
  while (queue.length) {
    queue.sort((a, b) => a.t - b.t || a.seq - b.seq)
    if (batch && queue[0].kind === 'incident') {
      // Within one epoch serve the most urgent request first; ties keep the arrival order.
      let bi = 0
      for (let k = 1; k < queue.length && queue[k].t === queue[0].t; k++) if (queue[k].kind === 'incident' && urgency(queue[k]) < urgency(queue[bi])) bi = k
      if (bi > 0) [queue[0], queue[bi]] = [queue[bi], queue[0]]
    }
    const ev = queue.shift()!
    if (ev.kind === 'onward') {
      const w = onward[ev.key!]
      while (w.persons > 0) {
        const opts: QPart[] = []
        for (const q of states) {
          if (!w.n1.modes.includes(q.asset.mode)) continue
          const cq = capFor(q.asset, w.share, w.persons)
          if (cq < 1) continue
          for (const n2 of receptions) if (n2.id !== w.n1.id && n2.modes.includes(q.asset.mode)) { const qp = qPart(q, w.n1, n2, cq, w.readyAt, ev.t, w.inc); if (qp) opts.push(qp) }
        }
        if (!opts.length) break
        opts.sort((a, b) => a.completion - b.completion || (a.q.asset.id + a.n2.id < b.q.asset.id + b.n2.id ? -1 : 1))
        const best = opts[0]
        commitQ(w.inc, best, ev.t, w.share)
        decisions.push({ minute: ev.t, trigger: 'onward', incident: w.inc, persons: best.c, chosen: 'onward ' + best.q.asset.name + ' > ' + best.n2.name, consideredOptions: opts.length, candidates: opts.slice(0, 4).map(x => ({ label: x.q.asset.name + ' > ' + x.n2.name, completion: x.completion, pickup: x.arrive })) })
        w.persons -= best.c
      }
      if (w.persons > 0 && ev.t + RETRY < scn.horizonMinutes) queue.push({ ...ev, t: ev.t + RETRY, seq: seq++ })
      continue
    }
    const s = info.get(ev.inc)!, inc = s.inc, o = outcomes.get(inc.id)!
    if (s.remaining <= 0) continue
    const onWater = o.setting === 'sea'
    if (inc.deadlineMinutes !== undefined && ev.t - inc.minute > inc.deadlineMinutes) { o.expired += s.remaining; o.pending -= s.remaining; s.remaining = 0; o.explanation = 'No asset could reach it before the deadline.'; continue }
    while (s.remaining > 0) {
      const options: Plan[] = []
      let considered = 0
      for (const p of states) {
        if (p.asset.mode === 'air' && !p.profile) continue
        for (const n1 of scn.nodes) {
          if (!n1.modes.includes(p.asset.mode)) continue
          if (n1.reception) { considered++; const pl = evaluate(inc, s.stretch, ev.t, s.remaining, p, n1, undefined, n1, onWater); if (pl) options.push(pl) }
          if (n1.transfer && policy !== 'direct-only') for (const q of states) {
            if (q === p || !n1.modes.includes(q.asset.mode)) continue
            for (const n2 of receptions) {
              if (!n2.modes.includes(q.asset.mode) || n2.id === n1.id) continue
              considered++
              const pl = evaluate(inc, s.stretch, ev.t, s.remaining, p, n1, q, n2, onWater); if (pl) options.push(pl)
            }
          }
        }
      }
      if (!options.length) break
      options.sort(cmp)
      const best = options[0]
      commit(inc, best, ev.t)
      decisions.push({ minute: ev.t, trigger: ev.t === snap(inc.minute) ? (batch ? 'epoch' : 'arrival') : 'retry', waited: ev.t - inc.minute, urgency: batch ? (policy === 'least-slack' ? 'slack ' + Math.round(slack(ev)) + ' min, priority ' + inc.priority : 'priority ' + inc.priority + ', arrived ' + Math.round(inc.minute)) : undefined, incident: inc.id, persons: best.c, chosen: best.label, consideredOptions: considered, candidates: options.slice(0, 4).map(x => ({ label: x.label, completion: x.completion, pickup: x.pickupArrive })) })
      s.remaining -= best.c; o.pending -= best.c
      o.firstPickup = o.firstPickup === null ? best.pickupArrive : Math.min(o.firstPickup, best.pickupArrive)
    }
    drainOnward(ev.t)
    if (s.remaining > 0) {
      const next = ev.t + RETRY
      if (next < scn.horizonMinutes && (inc.deadlineMinutes === undefined || next - inc.minute <= inc.deadlineMinutes + RETRY)) queue.push({ t: snap(next), inc: inc.id, seq: seq++, kind: 'incident' })
      else if (inc.deadlineMinutes !== undefined) { o.expired += s.remaining; o.pending -= s.remaining; s.remaining = 0 }
    }
  }
  // Settle outcomes against the horizon. Persons count as delivered only when a direct or onward trip finished by the horizon.
  const deliveredAt = new Map<string, number>()
  const committed = new Map<string, number>(), finished = new Map<string, number>(), lastDone = new Map<string, number>()
  for (const t of trips) {
    if (t.kind !== 'onward') committed.set(t.incident, (committed.get(t.incident) ?? 0) + (t.kind === 'direct' || t.kind === 'to-transfer' ? t.persons : 0))
    if (t.kind !== 'to-transfer' && t.completedAt <= scn.horizonMinutes) { finished.set(t.incident, (finished.get(t.incident) ?? 0) + t.persons); deliveredAt.set(t.to, (deliveredAt.get(t.to) ?? 0) + t.persons); lastDone.set(t.incident, Math.max(lastDone.get(t.incident) ?? 0, t.completedAt)) }
  }
  for (const o of outcomes.values()) {
    o.delivered = finished.get(o.id) ?? 0
    o.inTransit = (committed.get(o.id) ?? 0) - o.delivered
    o.completed = o.delivered === o.people ? (lastDone.get(o.id) ?? 0) - o.minute : null
    o.status = o.delivered === o.people ? 'completed' : o.delivered + o.inTransit === 0 ? (o.expired > 0 ? 'expired' : 'unserved') : 'partial'
    if (o.pending > 0 && !o.explanation) o.explanation = o.firstPickup === null ? 'No compatible asset was available or able to fly or sail within its limits.' : 'Part of the group was still waiting at the horizon.'
  }
  const list = [...outcomes.values()].sort((a, b) => a.minute - b.minute || (a.id < b.id ? -1 : 1))
  const totals = { incidents: list.length, people: 0, delivered: 0, inTransit: 0, expired: 0, pending: 0, trips: trips.length, chained: trips.filter(x => x.kind === 'onward').length }
  for (const o of list) { totals.people += o.people; totals.delivered += o.delivered; totals.inTransit += o.inTransit; totals.expired += o.expired; totals.pending += o.pending }
  return { scenario: scn.id, policy, horizon: scn.horizonMinutes, outcomes: list, trips, segments, decisions, assets: states.map(s => s.report),
    nodes: scn.nodes.filter(n => n.reception).map(n => ({ id: n.id, name: n.name, delivered: deliveredAt.get(n.id) ?? 0, limit: n.intakeLimit })),
    totals, conservationError: totals.people - (totals.delivered + totals.inTransit + totals.expired + totals.pending) }
}

/** Incidents of replication r: scheduled ones plus a draw from the demand model on the scenario seed stream. */
export function incidentsFor(scn: MmScenario, r: number): Incident[] {
  const extra = scn.demand ? generateIncidents(scn.demand, scn.environment.epoch, scn.horizonMinutes, seedFor(scn.seeds.scenario, 'replication', r)) : []
  const seed = seedFor(scn.seeds.scenario, 'replication', r)
  const hz = scn.hazard ? hazardIncidents(scn.hazard, seed).map(i => ({ ...i, id: 'r' + r + '-' + i.id })) : []
  return [...scn.incidents, ...extra.map(i => ({ ...i, id: 'g' + r + '-' + i.id })), ...hz]
}
export function runReplication(scn: MmScenario, r: number, policy?: MmPolicy, record = false): RunResult {
  return simulate({ ...scn, seeds: { scenario: seedFor(scn.seeds.scenario, 'replication', r), simulation: seedFor(scn.seeds.simulation, 'replication', r), policy: seedFor(scn.seeds.policy, 'replication', r) } },
    { incidents: incidentsFor(scn, r), policy, record })
}
