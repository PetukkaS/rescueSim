/**
 * Two-stage workflow. Stage 1 generates layouts with cheap static objectives and ranks them. Stage 2 simulates a shortlist
 * with the finite-fleet regional engine, using identical incident realisations (common random numbers) for every configuration.
 */
import { libraryProfile } from '../regional/aircraft'
import type { FleetAircraft, RegionalScenario, Site } from '../regional/types'
import { seedFor } from '../scenario'
import { allocateFleet, coverageValue } from './fleet'
import { buildInstanceWithTypes, demandSurface } from './instance'
import type { Instance, TypeMatrix } from './instance'
import { allocateMixed, mixedCoverage } from './mixed'
import { dominates, paretoLayers } from './pareto'
import { metricsOf, solve } from './solvers'
import type { Configuration, DemandPoint, Layout, ObjectiveId, PlanningProblem } from './types'
import { OBJECTIVES } from './types'

export interface Stage1 { instance: Instance; layouts: Layout[]; configurations: Configuration[]; points: DemandPoint[]; baseline: Configuration | null }

export function buildPoints(problem: PlanningProblem): DemandPoint[] {
  const demand = problem.simulation.demand
  if (!demand) throw new Error('The simulation scenario needs a demand model')
  return demandSurface(demand, problem.simulation.bounds, problem.demandCellKm)
}

export const configurationId = (open: string[], counts: Record<string, number>, fleet?: Record<string, Record<string, number>>) =>
  [...open].sort().map(id => id + (fleet ? '[' + Object.entries(fleet[id] ?? {}).filter(([, n]) => n > 0).sort(([a], [b]) => a < b ? -1 : 1).map(([t, n]) => t + n).join(',') + ']' : 'x' + (counts[id] ?? 0))).join('+')

export const baseCostOf = (problem: PlanningProblem, open: string[]) => open.reduce((s, id) => s + (problem.candidates.find(c => c.id === id)?.cost ?? 0), 0)
/** Cost of a configuration. With a mixed fleet each aircraft costs its type's cost. */
export function configurationCost(problem: PlanningProblem, open: string[], aircraft: number, fleet?: Record<string, Record<string, number>>) {
  const bases = baseCostOf(problem, open)
  if (!fleet) return bases + aircraft * problem.aircraftCost
  let ac = 0
  for (const id of open) for (const [t, n] of Object.entries(fleet[id] ?? {})) ac += n * (problem.mixed?.types.find(x => x.type === t)?.cost ?? problem.aircraftCost)
  return bases + ac
}
const totalsOf = (fleet: Record<string, Record<string, number>>) => { const out: Record<string, number> = {}; for (const row of Object.values(fleet)) for (const [t, n] of Object.entries(row)) if (n > 0) out[t] = (out[t] ?? 0) + n; return out }

/** Problem size, for workload limits shown before a run. */
export function stage1Work(problem: PlanningProblem, candidates: number, objectives: ObjectiveId[]) {
  const ps = Math.max(0, problem.basesMax - problem.basesMin + 1)
  return { solves: objectives.length * ps, allocations: objectives.length * ps * problem.fleetSizes.length, candidates }
}

export function runStage1(problem: PlanningProblem, objectives: ObjectiveId[] = OBJECTIVES, opts: { starts?: number; progress?: (done: number, total: number) => void; cancelled?: () => boolean } = {}): Stage1 {
  const points = buildPoints(problem)
  const { instance, types } = buildInstanceWithTypes(problem, points)
  const forced = problem.keepExisting ? instance.candidates.flatMap((c, j) => c.status === 'existing' ? [j] : []) : []
  const layouts: Layout[] = []
  const configs = new Map<string, Configuration>()
  const mid = problem.thresholds[Math.min(1, problem.thresholds.length - 1)] ?? 60
  const ps: number[] = []
  for (let p = problem.basesMin; p <= problem.basesMax; p++) ps.push(Math.max(p, forced.length))
  const uniquePs = [...new Set(ps)]
  const total = objectives.length * uniquePs.length
  let done = 0
  for (const objective of objectives) for (const p of uniquePs) {
    if (opts.cancelled?.()) return { instance, layouts, configurations: [...configs.values()], points, baseline: null }
    if (p > instance.m) { opts.progress?.(++done, total); continue }
    const layout = solve(instance, p, objective, forced, seedFor(problem.seeds.search, objective, p), opts.starts ?? 24)
    layouts.push(layout)
    const ids = layout.open.map(j => instance.candidates[j].id)
    const label = objective + ':' + layout.method
    if (problem.mixed) {
      const baseCost = baseCostOf(problem, ids)
      const levels = problem.mixed.budgets.length ? problem.mixed.budgets : [Infinity]
      const limits = problem.mixed.budgets.length ? [Math.max(...problem.fleetSizes)] : problem.fleetSizes
      for (const budget of levels) for (const limit of limits) {
        if (baseCost > budget) continue
        const caps = layout.open.map(j => Math.min(problem.perBaseCap, instance.candidates[j].capacity))
        const alloc = allocateMixed(instance, types, layout.open, { T: mid, fleet: limit, budget, baseCost, cap: problem.perBaseCap, caps })
        if (!alloc.feasible || alloc.total < layout.open.length) continue
        const fleetMap: Record<string, Record<string, number>> = {}, counts: Record<string, number> = {}
        layout.open.forEach((_, a) => { fleetMap[ids[a]] = {}; counts[ids[a]] = 0; types.forEach((t, k) => { if (alloc.counts[a][k]) { fleetMap[ids[a]][t.id] = alloc.counts[a][k]; counts[ids[a]] += alloc.counts[a][k] } }) })
        const id = configurationId(ids, counts, fleetMap)
        const existing = configs.get(id)
        if (existing) { if (!existing.source.includes(label)) existing.source.push(label); if (isFinite(budget) && (existing.budget === undefined || budget < existing.budget)) existing.budget = budget; continue }
        configs.set(id, { id, open: [...ids].sort(), counts, source: [label], metrics: layout.metrics, expectedCoverage: alloc.expectedCoverage, cost: baseCost + alloc.aircraftCost, aircraft: alloc.total,
          fleet: fleetMap, types: totalsOf(fleetMap), budget: isFinite(budget) ? budget : undefined, costParts: { bases: baseCost, aircraft: alloc.aircraftCost } })
      }
      opts.progress?.(++done, total)
      continue
    }
    for (const fleet of problem.fleetSizes) {
      if (fleet < layout.open.length || fleet > layout.open.length * problem.perBaseCap) continue
      const caps = layout.open.map(j => Math.min(problem.perBaseCap, instance.candidates[j].capacity))
      const alloc = allocateFleet(instance, layout.open, fleet, { cap: problem.perBaseCap, T: mid, busy: problem.busyFraction, caps })
      if (alloc.counts.reduce((a, b) => a + b, 0) !== fleet) continue
      const counts: Record<string, number> = {}
      layout.open.forEach((_, a) => { counts[ids[a]] = alloc.counts[a] })
      const id = configurationId(ids, counts)
      const existing = configs.get(id)
      if (existing) { if (!existing.source.includes(label)) existing.source.push(label); continue }
      configs.set(id, { id, open: [...ids].sort(), counts, source: [label], metrics: layout.metrics, expectedCoverage: alloc.expectedCoverage, cost: configurationCost(problem, ids, fleet), aircraft: fleet })
    }
    opts.progress?.(++done, total)
  }
  return { instance, layouts, configurations: [...configs.values()], points, baseline: baselineConfiguration(problem, instance, mid, types) }
}

/** The current layout: existing candidates with the number of aircraft the simulation scenario stations at them. Stage 2 simulates it with the problem's single aircraft type and round-the-clock crews, so it is a homogenised version of the scenario fleet. */
export function baselineConfiguration(problem: PlanningProblem, instance: Instance, T: number, types?: TypeMatrix[]): Configuration | null {
  if (problem.mixed && types) return mixedBaseline(problem, instance, T, types)
  const counts: Record<string, number> = {}
  for (const a of problem.simulation.fleet) if (instance.candidates.some(c => c.id === a.base)) counts[a.base] = (counts[a.base] ?? 0) + 1
  const open = Object.keys(counts).sort()
  if (!open.length) return null
  const js = open.map(id => instance.candidates.findIndex(c => c.id === id))
  const aircraft = open.reduce((s, id) => s + counts[id], 0)
  return { id: configurationId(open, counts), open, counts, source: ['current network'], metrics: metricsOf(instance, js), expectedCoverage: coverageValue(instance, js, js.map((_, a) => counts[open[a]]), T, problem.busyFraction), cost: configurationCost(problem, open, aircraft), aircraft }
}

/** Mixed-fleet baseline: the scenario's own fleet by base and type. Types that are not part of the mixed fleet count in the cost at the single aircraft cost and not in the coverage. */
function mixedBaseline(problem: PlanningProblem, instance: Instance, T: number, types: TypeMatrix[]): Configuration | null {
  const fleet: Record<string, Record<string, number>> = {}
  for (const a of problem.simulation.fleet) if (instance.candidates.some(c => c.id === a.base) && libraryProfile(a.type)) { fleet[a.base] ??= {}; fleet[a.base][a.type] = (fleet[a.base][a.type] ?? 0) + 1 }
  const open = Object.keys(fleet).sort()
  if (!open.length) return null
  const counts: Record<string, number> = {}
  for (const id of open) counts[id] = Object.values(fleet[id]).reduce((a, b) => a + b, 0)
  const js = open.map(id => instance.candidates.findIndex(c => c.id === id))
  const matrix = js.map((_, a) => types.map(t => fleet[open[a]][t.id] ?? 0))
  const cost = configurationCost(problem, open, 0, fleet)
  return { id: configurationId(open, counts, fleet), open, counts, source: ['current network'], metrics: metricsOf(instance, js), expectedCoverage: mixedCoverage(instance, types, js, matrix, T), cost,
    aircraft: open.reduce((s, id) => s + counts[id], 0), fleet, types: totalsOf(fleet), costParts: { bases: baseCostOf(problem, open), aircraft: cost - baseCostOf(problem, open) } }
}

/** Axes of the static Pareto analysis, all minimised. */
export function staticAxes(problem: PlanningProblem, c: Configuration): number[] {
  const T = problem.thresholds[Math.min(1, problem.thresholds.length - 1)] ?? 60
  return [c.metrics.meanMinutes, 1 - c.expectedCoverage, c.cost, c.metrics.maxMinutes, 1 - (c.metrics.covered[T] ?? 0)]
}

/** Shortlist for simulation: successive empirical Pareto layers on mean time, expected coverage and cost, thinned for diversity within the last layer. */
export function shortlist(problem: PlanningProblem, configs: Configuration[], size: number): Configuration[] {
  if (configs.length <= size) return [...configs].sort((a, b) => a.id < b.id ? -1 : 1)
  const axes = (c: Configuration) => { const a = staticAxes(problem, c); return [a[0], a[1], a[2]] }
  const layers = paretoLayers(configs.map(c => ({ id: c.id, values: axes(c) })))
  const byId = new Map(configs.map(c => [c.id, c]))
  const picked: Configuration[] = []
  for (const layer of layers) {
    const members = layer.map(id => byId.get(id)!).sort((a, b) => a.id < b.id ? -1 : 1)
    if (picked.length >= size) break
    if (picked.length + members.length <= size) { picked.push(...members); continue }
    // Farthest-point selection on min-max normalised axes.
    const vals = members.map(axes)
    const lo = [0, 1, 2].map(k => Math.min(...vals.map(v => v[k]))), hi = [0, 1, 2].map(k => Math.max(...vals.map(v => v[k])))
    const norm = vals.map(v => v.map((x, k) => hi[k] > lo[k] ? (x - lo[k]) / (hi[k] - lo[k]) : 0))
    const chosen: number[] = [0]
    while (picked.length + chosen.length < size) {
      let bestI = -1, bestD = -1
      for (let i = 0; i < members.length; i++) {
        if (chosen.includes(i)) continue
        const d = Math.min(...chosen.map(c => Math.hypot(...norm[i].map((x, k) => x - norm[c][k]))))
        if (d > bestD) { bestD = d; bestI = i }
      }
      if (bestI < 0) break
      chosen.push(bestI)
    }
    picked.push(...chosen.map(i => members[i]))
    break
  }
  return picked
}

/** The regional scenario for one configuration: bases and fleet replaced, one round-the-clock crew per aircraft. Incident streams are unchanged, so every configuration sees the same demand. */
export function simulationScenario(problem: PlanningProblem, config: Configuration): RegionalScenario {
  const scn = structuredClone(problem.simulation)
  const typeIds = config.fleet ? Object.keys(totalsOf(config.fleet)) : [problem.aircraftType]
  for (const id of typeIds) {
    const type = libraryProfile(id)
    if (!type) throw new Error('Unknown aircraft type ' + id)
    if (!scn.aircraftTypes.some(t => t.id === type.id)) scn.aircraftTypes.push(structuredClone(type))
  }
  const kept = scn.sites.filter(s => s.class !== 'base' && !s.base)
  const bases: Site[] = config.open.map(id => {
    const c = problem.candidates.find(x => x.id === id)!
    return { id: c.id, name: c.name, lat: c.lat, lon: c.lon, class: 'base', region: c.region, refuel: true, base: true, reception: false, pads: 2 }
  })
  scn.sites = [...kept, ...bases]
  const fleet: FleetAircraft[] = []
  for (const id of config.open) {
    const c = problem.candidates.find(x => x.id === id)!
    if (config.fleet) { let k = 0; for (const [t, n] of Object.entries(config.fleet[id] ?? {}).sort(([a], [b]) => a < b ? -1 : 1)) for (let m = 0; m < n; m++) fleet.push({ id: 'A-' + id + '-' + t + '-' + ++k, type: t, base: id, region: c.region }) }
    else for (let k = 1; k <= config.counts[id]; k++) fleet.push({ id: 'A-' + id + '-' + k, type: problem.aircraftType, base: id, region: c.region })
  }
  scn.fleet = fleet
  scn.crews = fleet.map(a => ({ id: 'crew-' + a.id, site: a.base, shiftStart: 0, shiftMinutes: 1440, extensionMinutes: 60 }))
  scn.horizonMinutes = problem.simulationHorizonMinutes
  scn.id = problem.id + '-' + config.id
  scn.name = problem.name + ': ' + config.open.length + ' bases, ' + config.aircraft + ' aircraft' + (config.types && Object.keys(config.types).length > 1 ? ' (' + Object.entries(config.types).map(([t, n]) => n + ' ' + t).join(', ') + ')' : '')
  return scn
}

export const dominatesConfig = (problem: PlanningProblem, a: Configuration, b: Configuration) => dominates(staticAxes(problem, a), staticAxes(problem, b))
export { metricsOf }
