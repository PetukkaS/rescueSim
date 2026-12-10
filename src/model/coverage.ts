import { describe } from './statistics'
import type { Quantiles } from './statistics'
import { dispatch, fleet, planner, sortie } from './mission'
import type { Candidate, Plan } from './mission'
import { byId, provides, rng, seedFor } from './scenario'
import type { Bounds, Policy, Scenario } from './scenario'
import { drawThesis, thesisCorrected, thesisScript } from './thesis'

export type TimeLayer = 'response' | 'pickup' | 'evacuation' | 'ready'
export type CoverageLayer = TimeLayer | 'probability' | 'within' | 'feasible'
export const TIMES: TimeLayer[] = ['response', 'pickup', 'evacuation', 'ready']
const STATS = ['mean', 'median', 'p90', 'p95'] as const

/** Per cell: completed, noRoute, past horizon, within threshold, then four statistics for each time. */
export const STRIDE = 4 + TIMES.length * STATS.length
export const COVERAGE_CHUNK = 200

export interface Cell {
  bounds: Bounds
  trials: number
  completed: number
  noRoute: number
  horizon: number
  within: number
  response: Quantiles | null
  pickup: Quantiles | null
  evacuation: Quantiles | null
  ready: Quantiles | null
}

export type CoverageGrid = { policy: Policy; side: number; trials: number; bounds: Bounds; data: Float64Array }

export function cellBounds(area: Bounds, side: number, index: number): Bounds {
  const y = Math.floor(index / side), x = index % side
  const lat = (i: number) => area.south + i * (area.north - area.south) / side
  const lon = (i: number) => area.west + i * (area.east - area.west) / side
  return { south: lat(y), north: lat(y + 1), west: lon(x), east: lon(x + 1) }
}

export function cellIndexAt(grid: CoverageGrid, lat: number, lon: number) {
  const { bounds, side } = grid
  if (lat < bounds.south || lat > bounds.north || lon < bounds.west || lon > bounds.east) return null
  const y = Math.min(side - 1, Math.floor((lat - bounds.south) / (bounds.north - bounds.south) * side))
  const x = Math.min(side - 1, Math.floor((lon - bounds.west) / (bounds.east - bounds.west) * side))
  return y * side + x
}

export function cellAt(grid: CoverageGrid, index: number): Cell {
  const { data } = grid
  const o = index * STRIDE
  const stats = (t: number): Quantiles | null => {
    const at = o + 4 + t * STATS.length
    return Number.isNaN(data[at]) ? null : { mean: data[at], median: data[at + 1], p90: data[at + 2], p95: data[at + 3] }
  }
  return { bounds: cellBounds(grid.bounds, grid.side, index), trials: grid.trials, completed: data[o], noRoute: data[o + 1],
    horizon: data[o + 2], within: data[o + 3], response: stats(0), pickup: stats(1), evacuation: stats(2), ready: stats(3) }
}

export function summarizeCoverage(cells: Cell[]) {
  const sum = (field: 'trials' | 'completed' | 'noRoute' | 'horizon' | 'within') => cells.reduce((total, cell) => total + cell[field], 0)
  const completed = sum('completed')
  const mean = (field: TimeLayer) => {
    let weight = 0, total = 0
    for (const cell of cells) {
      const value = cell[field]
      if (value) { weight += cell.completed; total += cell.completed * value.mean }
    }
    return weight ? total / weight : null
  }
  return { trials: sum('trials'), completed, noRoute: sum('noRoute'), horizon: sum('horizon'), within: sum('within'),
    feasibleCells: cells.filter(cell => cell.noRoute < cell.trials).length,
    response: mean('response'), pickup: mean('pickup'), evacuation: mean('evacuation'), ready: mean('ready') }
}

export function summarizeGrid(grid: CoverageGrid) {
  return summarizeCoverage(Array.from({ length: grid.side ** 2 }, (_, i) => cellAt(grid, i)))
}

/** Hypothetical independent single-site missions: no competing demand, capacity or queues. */
export function coverageModel(scenario: Scenario) {
  const { grid, coverageRuns, seed, horizon, coverageMethod, coverageTarget, threshold, speedMin, speedMax, delayMin, delayMax } = scenario.settings
  const area = scenario.bounds
  const care = coverageTarget !== 'reception'
  const assets = fleet(scenario).filter(asset => care ? asset.profile.medical !== false : asset.role !== 'medevac')
  const plan = planner(scenario)
  const destinations = scenario.locations.filter(item => provides(item, coverageTarget)).sort(byId)
  const bases = scenario.locations.filter(item => item.kind === 'base' && item.available !== false).sort(byId)
  const baselineProfile = scenario.profiles.find(item => item.id === bases[0]?.profile)!

  return (policies: Policy[], from: number, to: number) => {
    const data = policies.map(() => new Float64Array((to - from) * STRIDE))
    for (let index = from; index < to; index++) {
      const y = Math.floor(index / grid), x = index % grid
      const center = { lat: area.south + (y + .5) * (area.north - area.south) / grid, lon: area.west + (x + .5) * (area.east - area.west) / grid }
      const write = (p: number, noRoute: number, completed: number, samples: number[][]) => {
        const target = data[p], o = (index - from) * STRIDE
        target[o] = completed
        target[o + 1] = noRoute
        target[o + 2] = coverageRuns - completed - noRoute
        target[o + 3] = samples[2].reduce((sum, value) => sum + (value <= threshold ? 1 : 0), 0)
        samples.forEach((values, t) => {
          const stats = describe(values)
          STATS.forEach((key, s) => { target[o + 4 + t * STATS.length + s] = stats ? stats[key] : NaN })
        })
      }

      if (coverageMethod !== 'dispatch') {
        const samples: number[][] = [[], [], [], []]
        let completed = 0
        const model = coverageMethod === 'thesis-script' ? thesisScript : thesisCorrected
        if (bases.length) for (let trial = 0; trial < coverageRuns; trial++) {
          const random = rng(seedFor(seed, 'thesis', index, trial))
          const result = model(center, bases, baselineProfile, drawThesis(random, bases, speedMin, speedMax, delayMin, delayMax))
          if (!result) continue
          completed++
          if (result.response !== null) samples[0].push(result.response)
          samples[2].push(result.total)
        }
        // The baseline has no horizon: every routable draw counts.
        policies.forEach((_, p) => write(p, coverageRuns - completed, completed, samples.map(values => values.slice())))
        continue
      }

      const candidates: Candidate[] = []
      // Keyed by object and profile, not by joined identifiers, which could collide.
      const routes = new Map<unknown, Map<unknown, Plan | undefined>>()
      assets.forEach((asset, assetIndex) => {
        let byProfile = routes.get(asset.base)
        if (!byProfile) routes.set(asset.base, byProfile = new Map())
        if (!byProfile.has(asset.profile)) byProfile.set(asset.profile, plan(asset.base, center, asset.profile, 1, destinations))
        const route = byProfile.get(asset.profile)
        if (route) candidates.push({ assetIndex, siteIndex: 0, plan: route })
      })
      policies.forEach((policy, p) => {
        const response: number[] = [], pickup: number[] = [], evacuation: number[] = [], ready: number[] = []
        const earliest = policy === 'earliest' ? dispatch(candidates, policy, () => 0) : undefined
        if (candidates.length) for (let trial = 0; trial < coverageRuns; trial++) {
          const trialSeed = seedFor(seed, 'coverage', index, trial)
          const candidate = earliest ?? dispatch(candidates, policy, rng(seedFor(trialSeed, 'dispatch')))!
          const sample = sortie(scenario, trialSeed, assets[candidate.assetIndex].id, 1)
          const { activities, responseIndex, pickupIndex, evacuationIndex } = candidate.plan as Plan
          let elapsed = 0, arrival = 0, pickedUp = 0, delivered = 0
          for (let step = 0; step < activities.length; step++) {
            elapsed += sample(activities[step])
            if (step === responseIndex) arrival = elapsed
            if (step === pickupIndex) pickedUp = elapsed
            if (step === evacuationIndex) delivered = elapsed
          }
          if (delivered > horizon) continue
          response.push(arrival)
          pickup.push(pickedUp)
          evacuation.push(delivered)
          ready.push(elapsed)
        }
        write(p, candidates.length ? 0 : coverageRuns, evacuation.length, [response, pickup, evacuation, ready])
      })
    }
    return data
  }
}

export const emptyGrid = (scenario: Scenario, policy: Policy): CoverageGrid => ({ policy, side: scenario.settings.grid,
  trials: scenario.settings.coverageRuns, bounds: { ...scenario.bounds }, data: new Float64Array(scenario.settings.grid ** 2 * STRIDE) })

export function coverage(scenario: Scenario, policies: Policy[], progress: (fraction: number) => void = () => {}) {
  const model = coverageModel(scenario)
  const cells = scenario.settings.grid ** 2
  const grids = policies.map(policy => emptyGrid(scenario, policy))
  for (let from = 0; from < cells; from += COVERAGE_CHUNK) {
    const to = Math.min(cells, from + COVERAGE_CHUNK)
    model(policies, from, to).forEach((data, p) => grids[p].data.set(data, from * STRIDE))
    progress(to / cells)
  }
  return grids.map(grid => ({ policy: grid.policy, cells: Array.from({ length: cells }, (_, i) => cellAt(grid, i)) }))
}

export type SiteCoverage = { id: string; within: number; reached: number; meanMinutes: number | null }
/**
 * Geographic reach of each rescue origin: one hypothetical mission to it alone, with every aircraft free
 * at its base. This is what coverage measures, set beside what the finite fleet actually delivers.
 */
export function siteCoverage(scenario: Scenario, policy: Policy, trials = 200): SiteCoverage[] {
  const { seed, threshold, horizon } = scenario.settings
  const assets = fleet(scenario).filter(asset => asset.role !== 'medevac')
  const destinations = scenario.locations.filter(item => provides(item, 'reception')).sort(byId)
  const plan = planner(scenario)
  return scenario.locations.filter(item => item.kind === 'rescue').sort(byId).map(site => {
    const routes = new Map<unknown, Map<unknown, Plan | undefined>>()
    const candidates: Candidate[] = []
    assets.forEach((asset, assetIndex) => {
      let byProfile = routes.get(asset.base)
      if (!byProfile) routes.set(asset.base, byProfile = new Map())
      if (!byProfile.has(asset.profile)) {
        byProfile.set(asset.profile, plan(asset.base, site, asset.profile, 1, destinations, { loadMinutes: site.loadMinutes }))
      }
      const route = byProfile.get(asset.profile)
      if (route) candidates.push({ assetIndex, siteIndex: 0, plan: route })
    })
    const release = site.releaseMinutes ?? 0
    let within = 0, reached = 0, total = 0
    for (let trial = 0; candidates.length && trial < trials; trial++) {
      const trialSeed = seedFor(seed, 'site-coverage', site.id, trial)
      const candidate = dispatch(candidates, policy, rng(seedFor(trialSeed, 'dispatch')))!
      const sample = sortie(scenario, trialSeed, assets[candidate.assetIndex].id, 1)
      const { activities, evacuationIndex } = candidate.plan as Plan
      let elapsed = 0
      for (let step = 0; step <= evacuationIndex; step++) elapsed += sample(activities[step])
      if (release + elapsed > horizon) continue
      reached++
      total += elapsed
      if (elapsed <= threshold) within++
    }
    return { id: site.id, within: within / trials, reached: reached / trials, meanMinutes: reached ? total / reached : null }
  })
}
