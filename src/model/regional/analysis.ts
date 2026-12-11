/**
 * Statistical analysis of repeated regional simulations.
 *
 * Response and waiting times are right-censored: an incident that has not yet been answered at the horizon (or whose
 * answer is still pending) contributes the time it has waited, not a value. Reporting quantiles only over answered
 * incidents would be biased low (a selection effect), so the primary estimate is the Kaplan-Meier estimator pooled
 * over all incidents, and the naive answered-only quantile is reported beside it with the censored share.
 * Intervals are percentile intervals from a cluster bootstrap over replications (the independent unit).
 */
import { rng } from '../scenario'
import { quantile } from '../statistics'
import type { IncidentOutcome, RunResult } from './engine'

/** What the statistics need from a run. A full RunResult satisfies it; batches keep only this to bound memory. */
export type CompactOutcome = Pick<IncidentOutcome, 'minute' | 'firstArrival' | 'firstAssign' | 'completed' | 'status' | 'region' | 'people' | 'unserved' | 'priority'>
export type Digest = Omit<RunResult, 'outcomes'> & { outcomes: CompactOutcome[] }
export const digest = (run: RunResult): Digest => ({ ...run, trace: undefined, outcomes: run.outcomes.map(o => ({ minute: o.minute, firstArrival: o.firstArrival, firstAssign: o.firstAssign, completed: o.completed,
  status: o.status, region: o.region, people: o.people, unserved: o.unserved, priority: o.priority })) })

export type Obs = { time: number; observed: boolean }

/** Kaplan-Meier quantile; null if the survival curve never falls to 1 - p (quantile beyond the observed range). */
export function kmQuantile(observations: Obs[], p: number): number | null {
  const sorted = [...observations].sort((a, b) => a.time - b.time || (a.observed === b.observed ? 0 : a.observed ? -1 : 1))
  let atRisk = sorted.length, survival = 1
  for (let i = 0; i < sorted.length;) {
    const time = sorted[i].time
    let events = 0, leaving = 0
    while (i < sorted.length && sorted[i].time === time) { if (sorted[i].observed) events++; leaving++; i++ }
    if (events) { survival *= 1 - events / atRisk; if (1 - survival >= p - 1e-12) return time }
    atRisk -= leaving
  }
  return null
}
/** Mean of a Kaplan-Meier curve restricted to [0, limit] (restricted mean time). */
export function kmRestrictedMean(observations: Obs[], limit: number) {
  const sorted = [...observations].sort((a, b) => a.time - b.time)
  let atRisk = sorted.length, survival = 1, last = 0, area = 0
  for (let i = 0; i < sorted.length;) {
    const time = sorted[i].time
    if (time > limit) break
    area += survival * (time - last); last = time
    let events = 0, leaving = 0
    while (i < sorted.length && sorted[i].time === time) { if (sorted[i].observed) events++; leaving++; i++ }
    if (events) survival *= 1 - events / atRisk
    atRisk -= leaving
  }
  return area + survival * Math.max(0, limit - last)
}

export type Estimate = { value: number | null; low: number | null; high: number | null; n: number; note?: string }

/** Percentile bootstrap interval of `statistic` over resampled replications. */
export function clusterBootstrap<T>(clusters: T[], statistic: (sample: T[]) => number | null, seed = 12345, resamples = 200): Estimate {
  const value = statistic(clusters)
  if (clusters.length < 3 || value === null) return { value, low: null, high: null, n: clusters.length }
  const random = rng(seed)
  const draws: number[] = []
  for (let b = 0; b < resamples; b++) {
    const sample = Array.from({ length: clusters.length }, () => clusters[Math.floor(random() * clusters.length)])
    const stat = statistic(sample)
    if (stat !== null) draws.push(stat)
  }
  draws.sort((a, b) => a - b)
  if (draws.length < resamples * .8) return { value, low: null, high: null, n: clusters.length, note: 'quantile not reached in many resamples' }
  return { value, low: quantile(draws, .025), high: quantile(draws, .975), n: clusters.length }
}
const meanOf = (xs: number[]) => xs.length ? xs.reduce((n, v) => n + v, 0) / xs.length : null

export interface RunSlice { incidents: number; responses: Obs[]; waits: Obs[]; completions: Obs[] }
/** Observations of one run. Time origin is the appearance of each incident. */
export function slice(run: Digest): RunSlice {
  const responses: Obs[] = [], waits: Obs[] = [], completions: Obs[] = []
  for (const o of run.outcomes) {
    if (o.status === 'pending' || o.status === 'rejected') continue
    const age = run.horizon - o.minute
    responses.push(o.firstArrival !== null ? { time: o.firstArrival, observed: true } : { time: age, observed: false })
    waits.push(o.firstAssign !== null ? { time: o.firstAssign, observed: true } : { time: age, observed: false })
    completions.push(o.completed !== null ? { time: o.completed, observed: true } : { time: age, observed: false })
  }
  return { incidents: responses.length, responses, waits, completions }
}
const pooled = (runs: RunSlice[], pick: (r: RunSlice) => Obs[]) => runs.flatMap(pick)

export interface Summary {
  runs: number
  policy: string
  incidents: Estimate
  people: Estimate
  rejected: Estimate
  completedShare: Estimate
  unmetShare: Estimate
  response: { median: Estimate; p90: Estimate; p95: Estimate; censoredShare: number; answeredOnly: { median: number | null; p90: number | null; p95: number | null } }
  wait: { median: Estimate; p90: Estimate; p95: Estimate; censoredShare: number }
  completion: { median: Estimate; p90: Estimate; censoredShare: number }
  missionMinutes: { median: number | null; p90: number | null; unfinishedPerRun: number }
  utilization: Estimate
  flightHours: Estimate
  fuelKg: Estimate
  meanQueue: Estimate
  maxQueue: Estimate
  unavailability: Estimate
  coverageGap: Estimate
  serviceLevel: { minutes: number; share: Estimate; indeterminate: number }[]
  aborts: Estimate
  multiPickups: Estimate
  facilities: { id: string; name: string; padUtilization: number | null; intakeShare: number | null }[]
  aircraft: { id: string; type: string; utilization: number; unavailable: number; flightHours: number }[]
  /** Per-minute series averaged over replications. */
  series: { minute: number; waitingIncidents: number; idle: number; busy: number; down: number; covered: number }[]
  regional: { region: string; incidents: number; unmetShare: number; medianResponse: number | null }[]
}

export const SERVICE_LEVELS = [30, 60, 90]

export function summarize(runs: Digest[], padsOf: Map<string, number | undefined> = new Map(), levels = SERVICE_LEVELS): Summary {
  const slices = runs.map(slice)
  const rep = <T>(f: (run: Digest, s: RunSlice) => T) => runs.map((r, i) => f(r, slices[i]))
  const mean = (f: (run: Digest, s: RunSlice) => number): Estimate => {
    const values = rep(f)
    return clusterBootstrap(values, sample => meanOf(sample), 777)
  }
  const idx = runs.map((_, i) => i)
  const quant = (pick: (r: RunSlice) => Obs[], p: number): Estimate => clusterBootstrap(idx, sample => kmQuantile(sample.flatMap(i => pick(slices[i])), p), 4242 + Math.round(p * 100))
  const censoredShare = (pick: (r: RunSlice) => Obs[]) => { const all = pooled(slices, pick); return all.length ? all.filter(o => !o.observed).length / all.length : 0 }
  const answered = pooled(slices, s => s.responses).filter(o => o.observed).map(o => o.time).sort((a, b) => a - b)
  const missions = runs.flatMap(r => r.missionMinutes).sort((a, b) => a - b)
  const people = (r: Digest) => r.totals.people
  const aircraftIds = runs[0]?.aircraft.map(a => ({ id: a.id, type: a.type })) ?? []
  const horizon = runs[0]?.horizon ?? 1
  const seriesLen = runs[0]?.samples.length ?? 0
  const regions = [...new Set(runs.flatMap(r => r.outcomes.map(o => o.region)))].sort()
  return {
    runs: runs.length, policy: runs[0]?.policy ?? '',
    incidents: mean(r => r.totals.incidents), people: mean(people), rejected: mean(r => r.totals.rejected),
    completedShare: mean((r, s) => s.incidents ? r.outcomes.filter(o => o.status === 'completed').length / (s.incidents + r.totals.rejected) : 1),
    unmetShare: mean(r => people(r) ? r.totals.unserved / people(r) : 0),
    response: { median: quant(s => s.responses, .5), p90: quant(s => s.responses, .9), p95: quant(s => s.responses, .95), censoredShare: censoredShare(s => s.responses),
      answeredOnly: { median: quantile(answered, .5), p90: quantile(answered, .9), p95: quantile(answered, .95) } },
    wait: { median: quant(s => s.waits, .5), p90: quant(s => s.waits, .9), p95: quant(s => s.waits, .95), censoredShare: censoredShare(s => s.waits) },
    completion: { median: quant(s => s.completions, .5), p90: quant(s => s.completions, .9), censoredShare: censoredShare(s => s.completions) },
    missionMinutes: { median: quantile(missions, .5), p90: quantile(missions, .9), unfinishedPerRun: runs.length ? runs.reduce((n, r) => n + r.unfinishedMissions, 0) / runs.length : 0 },
    utilization: mean(r => { const avail = r.aircraft.reduce((n, a) => n + (horizon - a.unavailableMinutes), 0); return avail > 0 ? r.aircraft.reduce((n, a) => n + Math.min(a.busyMinutes, horizon), 0) / avail : 0 }),
    flightHours: mean(r => r.totals.flightHours), fuelKg: mean(r => r.totals.fuelKg), meanQueue: mean(r => r.totals.meanQueue), maxQueue: mean(r => r.totals.maxQueue),
    unavailability: mean(r => r.aircraft.length ? r.aircraft.reduce((n, a) => n + a.unavailableMinutes, 0) / (r.aircraft.length * horizon) : 0),
    coverageGap: mean(r => 1 - r.totals.meanCoverage),
    serviceLevel: levels.map(minutes => {
      let indeterminate = 0
      const share = clusterBootstrap(idx, sample => {
        let ok = 0, total = 0
        for (const i of sample) for (const o of slices[i].responses) {
          if (o.observed) { total++; if (o.time <= minutes) ok++ } else if (o.time >= minutes) total++
        }
        return total ? ok / total : null
      }, 99 + minutes)
      for (const s of slices) for (const o of s.responses) if (!o.observed && o.time < minutes) indeterminate++
      return { minutes, share, indeterminate: indeterminate / Math.max(1, runs.length) }
    }),
    aborts: mean(r => r.totals.aborts), multiPickups: mean(r => r.totals.multiPickups),
    facilities: (runs[0]?.sites ?? []).map((site, i) => {
      const pads = padsOf.get(site.id)
      const busy = runs.reduce((n, r) => n + r.sites[i].padBusyMinutes, 0) / runs.length
      const intake = runs.reduce((n, r) => n + r.sites[i].intake, 0) / runs.length
      return { id: site.id, name: site.name, padUtilization: pads ? busy / (pads * horizon) : null, intakeShare: site.intakeLimit ? intake / site.intakeLimit : null }
    }),
    aircraft: aircraftIds.map((a, i) => ({ ...a, utilization: runs.reduce((n, r) => { const x = r.aircraft[i]; const avail = horizon - x.unavailableMinutes; return n + (avail > 0 ? Math.min(1, x.busyMinutes / avail) : 0) }, 0) / runs.length,
      unavailable: runs.reduce((n, r) => n + r.aircraft[i].unavailableMinutes, 0) / runs.length / horizon, flightHours: runs.reduce((n, r) => n + r.aircraft[i].flightMinutes, 0) / runs.length / 60 })),
    series: Array.from({ length: seriesLen }, (_, k) => {
      const at = runs.map(r => r.samples[k]).filter(Boolean)
      const avg = (f: (s: Digest['samples'][number]) => number) => at.reduce((n, s) => n + f(s), 0) / Math.max(1, at.length)
      return { minute: at[0]?.minute ?? 0, waitingIncidents: avg(s => s.waitingIncidents), idle: avg(s => s.idle), busy: avg(s => s.busy), down: avg(s => s.down), covered: avg(s => s.covered) }
    }),
    regional: regions.map(region => {
      const all = runs.flatMap(r => r.outcomes.filter(o => o.region === region && o.status !== 'pending'))
      const obs = all.filter(o => o.status !== 'rejected').map((o, ): Obs => o.firstArrival !== null ? { time: o.firstArrival, observed: true } : { time: horizon - o.minute, observed: false })
      const total = all.reduce((n, o) => n + o.people, 0)
      return { region, incidents: all.length / Math.max(1, runs.length), unmetShare: total ? all.reduce((n, o) => n + o.unserved, 0) / total : 0, medianResponse: kmQuantile(obs, .5) }
    }),
  }
}

/** Paired difference of a per-run measure between two policies run on the same replications (common random numbers). */
export function pairedDifference(a: number[], b: number[]): Estimate {
  const n = Math.min(a.length, b.length)
  const d = Array.from({ length: n }, (_, i) => b[i] - a[i])
  return clusterBootstrap(d, sample => meanOf(sample), 31337)
}
