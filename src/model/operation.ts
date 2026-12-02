import { dispatch, fleet, planner, sortie } from './mission'
import type { Activity, Asset, Candidate, Plan } from './mission'
import { byId, rng, seedFor } from './scenario'
import type { Location, Point, Policy, Scenario } from './scenario'
import { describe } from './statistics'

export type SiteState = { id: string; name: string; initial: number; waiting: number; reserved: number; inTransit: number; delivered: number }
export type SiteSnapshot = SiteState & { time: number }
export type Segment = Activity & { start: number; end: number; load: number; siteId: string }
export type Trace = {
  aircraft: { id: string; origin: Point; segments: Segment[] }[]
  sites: { id: string; snapshots: SiteSnapshot[] }[]
  deliveries: { time: number; delivered: number }[]
}
type Job = { plan: Plan; site: SiteState; quantity: number; step: number; load: number; end: number; duration: (step: Activity) => number }
type Aircraft = { asset: Asset; position: Point; sorties: number; busy: number; job?: Job }

export function operationModel(scenario: Scenario) {
  const assets = fleet(scenario)
  const sites = scenario.locations.filter(item => item.kind === 'rescue').sort(byId)
  const buildPlan = planner(scenario)
  const cachedRoutes = new Map<string, Plan | undefined>()
  function route(aircraft: Aircraft, site: Location) {
    // All available aircraft start full or finished a recorded refuel.
    const { position, asset } = aircraft
    const key = JSON.stringify([position.lat, position.lon, asset.profile.id, site.id])
    if (!cachedRoutes.has(key)) cachedRoutes.set(key, buildPlan(position, site, asset.profile))
    return cachedRoutes.get(key)
  }
  return (policy: Policy, trial: number, record: boolean) => {
    const aircraft: Aircraft[] = assets.map(asset => ({ asset, position: asset.base, sorties: 0, busy: 0 }))
    const states: SiteState[] = sites.map(site => ({ id: site.id, name: site.name, initial: site.people, waiting: site.people, reserved: 0, inTransit: 0, delivered: 0 }))
    const total = states.reduce((sum, state) => sum + state.initial, 0)
    const trialSeed = seedFor(scenario.settings.seed, 'operation', trial)
    const random = rng(seedFor(trialSeed, 'dispatch'))
    const horizon = scenario.settings.horizon
    const trace: Trace | null = record ? {
      aircraft: aircraft.map(item => ({ id: item.asset.id, origin: { lat: item.position.lat, lon: item.position.lon }, segments: [] })),
      sites: states.map(state => ({ id: state.id, snapshots: [{ ...state, time: 0 }] })),
      deliveries: [{ time: 0, delivered: 0 }],
    } : null
    let time = 0, delivered = 0, sorties = 0
    let completionTime: number | null = total === 0 ? 0 : null
    let termination: 'complete' | 'horizon' | 'no-feasible-assignment' = 'complete'

    function startActivity(index: number, job: Job) {
      const activity = job.plan.activities[job.step]
      job.end = time + job.duration(activity)
      aircraft[index].busy += Math.min(horizon, job.end) - time
      trace?.aircraft[index].segments.push({ ...activity, start: time, end: job.end, load: job.load, siteId: job.site.id })
    }
    function finishActivity(index: number) {
      const item = aircraft[index], job = item.job!
      const siteIndex = states.indexOf(job.site)
      if (job.step === job.plan.pickupIndex) {
        job.site.reserved -= job.quantity
        job.site.inTransit += job.quantity
        job.load = job.quantity
        trace?.sites[siteIndex].snapshots.push({ ...job.site, time })
      }
      if (job.step === job.plan.evacuationIndex) {
        job.site.inTransit -= job.quantity
        job.site.delivered += job.quantity
        job.load = 0
        delivered += job.quantity
        if (delivered === total) completionTime = time
        trace?.sites[siteIndex].snapshots.push({ ...job.site, time })
        trace?.deliveries.push({ time, delivered })
      }
      item.position = job.plan.activities[job.step].to
      job.step++
      if (job.step === job.plan.activities.length) item.job = undefined
      else startActivity(index, job)
    }

    function assign() {
      const candidates: Candidate[] = []
      for (let a = 0; a < aircraft.length; a++) {
        const item = aircraft[a]
        if (item.job) continue
        for (let s = 0; s < sites.length; s++) {
          if (states[s].waiting <= 0) continue
          const plan = route(item, sites[s])
          if (plan) candidates.push({ assetIndex: a, siteIndex: s, plan })
        }
      }
      const selected = dispatch(candidates, policy, random)
      if (!selected) return false
      const { assetIndex, siteIndex, plan } = selected
      const item = aircraft[assetIndex], site = states[siteIndex]
      const quantity = Math.min(site.waiting, item.asset.profile.capacity)
      site.waiting -= quantity
      site.reserved += quantity
      trace?.sites[siteIndex].snapshots.push({ ...site, time })
      item.sorties++
      sorties++
      item.job = { plan, site, quantity, step: 0, load: 0, end: time, duration: sortie(scenario, trialSeed, item.asset.id, item.sorties) }
      startActivity(assetIndex, item.job)
      return true
    }

    while (true) {
      // Finish all events at this instant in fleet order before dispatching again.
      let due = aircraft.findIndex(item => item.job?.end === time)
      while (due >= 0) {
        finishActivity(due)
        due = aircraft.findIndex(item => item.job?.end === time)
      }
      if (time < horizon && delivered < total) {
        while (assign()) { /* Greedy reservations prevent duplicate assignment. */ }
      }
      const next = aircraft.reduce((earliest, item) => Math.min(earliest, item.job?.end ?? Infinity), Infinity)
      if (next === Infinity) {
        termination = delivered === total ? 'complete' : time >= horizon ? 'horizon' : 'no-feasible-assignment'
        break
      }
      if (next > horizon) { time = horizon; termination = 'horizon'; break }
      time = next
    }
    return {
      total, delivered, unresolved: total - delivered, completionTime, elapsed: time, sorties, termination, sites: states, trace,
      aircraft: aircraft.map(item => ({ id: item.asset.id, sorties: item.sorties, busyMinutes: item.busy, utilization: time ? item.busy / time : 0 })),
      activeAircraft: aircraft.filter(item => item.job).length,
    }
  }
}

export type OperationRun = ReturnType<ReturnType<typeof operationModel>>

export function operationBatch(scenario: Scenario, policies: Policy[], count: number, progress: (fraction: number) => void = () => {}) {
  const model = operationModel(scenario)
  return policies.map((policy, index) => {
    const selected = model(policy, 0, true)
    const outcomes: Omit<OperationRun, 'trace'>[] = []
    const completionTimes: number[] = []
    const terminations = { complete: 0, horizon: 0, 'no-feasible-assignment': 0 }
    const siteTotals = selected.sites.map(site => ({ ...site, waiting: 0, reserved: 0, inTransit: 0, delivered: 0 }))
    for (let trial = 0; trial < count; trial++) {
      const { trace: _trace, ...run } = trial === 0 ? selected : model(policy, trial, false)
      outcomes.push(run)
      if (run.completionTime !== null) completionTimes.push(run.completionTime)
      terminations[run.termination]++
      run.sites.forEach((site, i) => {
        for (const key of ['waiting', 'reserved', 'inTransit', 'delivered'] as const) siteTotals[i][key] += site[key] / count
      })
      if (trial % 4 === 0 || trial === count - 1) progress((index * count + trial + 1) / (policies.length * count))
    }
    return { policy, selected, runs: outcomes, trials: count, completed: completionTimes.length, terminations,
      completion: describe(completionTimes), unresolved: describe(outcomes.map(run => run.unresolved))!,
      meanDelivered: outcomes.reduce((sum, run) => sum + run.delivered, 0) / count, siteMeans: siteTotals }
  })
}
