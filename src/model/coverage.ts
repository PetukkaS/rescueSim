import { describe } from './statistics'
import type { Quantiles } from './statistics'
import { dispatch, fleet, planner, sortie } from './mission'
import type { Candidate } from './mission'
import { rng, seedFor } from './scenario'
import type { Bounds, Policy, Scenario } from './scenario'

export type CoverageLayer = 'response' | 'pickup' | 'evacuation' | 'ready' | 'probability'

export interface Cell {
  bounds: Bounds
  trials: number
  completed: number
  noRoute: number
  horizon: number
  response: Quantiles | null
  pickup: Quantiles | null
  evacuation: Quantiles | null
  ready: Quantiles | null
}

export function summarizeCoverage(cells: Cell[]) {
  const sum = (field: 'trials' | 'completed' | 'noRoute' | 'horizon') => cells.reduce((total, cell) => total + cell[field], 0)
  const completed = sum('completed')
  const mean = (field: Exclude<CoverageLayer, 'probability'>) =>
    completed ? cells.reduce((total, cell) => total + cell.completed * (cell[field]?.mean ?? 0), 0) / completed : null
  return { trials: sum('trials'), completed, noRoute: sum('noRoute'), horizon: sum('horizon'),
    response: mean('response'), pickup: mean('pickup'), evacuation: mean('evacuation'), ready: mean('ready') }
}

export function coverage(scenario: Scenario, policies: Policy[], progress: (fraction: number) => void = () => {}) {
  const { grid, coverageRuns, seed, horizon } = scenario.settings
  const area = scenario.bounds
  const assets = fleet(scenario)
  const plan = planner(scenario)
  const result = policies.map(policy => ({ policy, cells: [] as Cell[] }))
  for (let index = 0; index < grid ** 2; index++) {
    const y = Math.floor(index / grid)
    const x = index % grid
    const lat = (i: number) => area.south + i * (area.north - area.south) / grid
    const lon = (i: number) => area.west + i * (area.east - area.west) / grid
    const bounds = { south: lat(y), north: lat(y + 1), west: lon(x), east: lon(x + 1) }
    const center = { lat: lat(y + .5), lon: lon(x + .5) }
    const candidates: Candidate[] = []
    const routesByBase = new Map<string, ReturnType<typeof plan>>()
    assets.forEach((asset, assetIndex) => {
      if (!routesByBase.has(asset.base.id)) routesByBase.set(asset.base.id, plan(asset.base, center, asset.profile))
      const route = routesByBase.get(asset.base.id)
      if (route) candidates.push({ assetIndex, siteIndex: 0, plan: route })
    })
    for (const { policy, cells } of result) {
      const response: number[] = [], pickup: number[] = [], evacuation: number[] = [], ready: number[] = []
      const earliest = policy === 'earliest' ? dispatch(candidates, policy, () => 0) : undefined
      if (candidates.length) for (let trial = 0; trial < coverageRuns; trial++) {
        const trialSeed = seedFor(seed, 'coverage', index, trial)
        const candidate = earliest ?? dispatch(candidates, policy, rng(seedFor(trialSeed, 'dispatch')))!
        const sample = sortie(scenario, trialSeed, assets[candidate.assetIndex].id, 1)
        const { activities, responseIndex, pickupIndex, evacuationIndex } = candidate.plan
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
      const noRoute = candidates.length ? 0 : coverageRuns
      cells.push({ bounds, trials: coverageRuns, completed: evacuation.length, noRoute,
        horizon: coverageRuns - evacuation.length - noRoute, response: describe(response), pickup: describe(pickup),
        evacuation: describe(evacuation), ready: describe(ready) })
    }
    if (index % 8 === 0 || index === grid ** 2 - 1) progress((index + 1) / grid ** 2)
  }
  return result
}
