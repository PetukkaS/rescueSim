/**
 * Robust second stage. Each configuration is simulated under the same list of stress scenarios and the same replication indices
 * (matched realizations). Measures per replication are pooled over scenarios with equal weights, and tail risk is summarised with the
 * conditional value at risk: the mean of the worst (1 - level) share of samples. Stress parameters are illustrative assumptions.
 */
import type { Digest } from '../regional/analysis'
import { runReplication } from '../regional/montecarlo'
import type { RegionalScenario } from '../regional/types'
import { simulationScenario } from './twostage'
import type { Configuration, PlanningProblem } from './types'

export type StressKind = 'nominal' | 'surge' | 'aircraft-outage' | 'base-outage' | 'environment'
export const STRESS_KINDS: StressKind[] = ['nominal', 'surge', 'aircraft-outage', 'base-outage', 'environment']
export const STRESS_LABEL: Record<StressKind, string> = {
  nominal: 'Nominal', surge: 'Demand surge (x2.5 for two days)', 'aircraft-outage': 'One aircraft down', 'base-outage': 'Busiest base out for two days', environment: 'Storm (uniform wind, low ceiling)',
}

/** The scenario of one configuration under one stress. Outages are scheduled as maintenance windows on the aircraft, so they are visible in the usual reports. */
export function stressScenario(problem: PlanningProblem, config: Configuration, kind: StressKind): RegionalScenario {
  const scn = simulationScenario(problem, config)
  const h = scn.horizonMinutes, from = Math.round(h * .1), to = Math.min(h, from + 2 * 1440)
  if (kind === 'surge' && scn.demand) scn.demand.surges = [...scn.demand.surges, { fromMinute: from, toMinute: to, factor: 2.5 }]
  if (kind === 'aircraft-outage' || kind === 'base-outage') {
    const perBase = new Map<string, number>()
    for (const a of scn.fleet) perBase.set(a.base, (perBase.get(a.base) ?? 0) + 1)
    const busiest = [...perBase.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]
    const victims = kind === 'base-outage' ? scn.fleet.filter(a => a.base === busiest) : scn.fleet.filter(a => a.base === busiest).slice(0, 1)
    for (const a of victims) a.maintenance = [...(a.maintenance ?? []), { from, to: kind === 'base-outage' ? to : h }]
  }
  if (kind === 'environment') {
    const e = scn.environment
    e.base = { ...e.base, windKnots: Math.max(e.base.windKnots, 38), visibilityKm: Math.min(e.base.visibilityKm, 3), ceilingFt: Math.min(e.base.ceilingFt, 700), precipitationMmH: Math.max(e.base.precipitationMmH ?? 0, 4) }
    e.keyframes = []; e.gradients = []; e.fields = []; e.zones = []
  }
  scn.id += '-' + kind
  return scn
}

export interface RepMeasure { stress: StressKind; rep: number; incidents: number; meanResponse: number | null; unmet: number; meet: Record<number, number>; utilisation: number }

export function measureRun(run: Digest, stress: StressKind, rep: number, levels: number[]): RepMeasure {
  const responses: number[] = []
  const meet: Record<number, number> = {}
  for (const T of levels) meet[T] = 0
  // firstArrival is minutes since the incident appeared. Incidents still pending at the horizon or rejected at the door are left out, as in the summary statistics.
  const counted = run.outcomes.filter(o => o.status !== 'pending' && o.status !== 'rejected')
  for (const o of counted) if (o.firstArrival !== null) { responses.push(o.firstArrival); for (const T of levels) if (o.firstArrival <= T) meet[T]++ }
  const n = counted.length
  for (const T of levels) meet[T] = n ? meet[T] / n : 1
  const busy = run.aircraft.reduce((s, a) => s + a.busyMinutes, 0)
  return { stress, rep, incidents: n, meanResponse: responses.length ? responses.reduce((a, b) => a + b, 0) / responses.length : null, unmet: run.totals.people ? run.totals.unserved / run.totals.people : 0, meet,
    utilisation: run.aircraft.length ? busy / (run.aircraft.length * run.horizon) : 0 }
}

/** Mean of the worst ceil((1 - level) n) values, larger being worse. level 0 gives the mean, a level near 1 the maximum. */
export function cvar(values: number[], level: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => b - a)
  const k = Math.max(1, Math.ceil((1 - level) * sorted.length - 1e-9))
  let s = 0; for (let i = 0; i < k; i++) s += sorted[i]
  return s / k
}

export interface RobustSummary {
  id: string
  samples: number
  meanUnmet: number
  cvarUnmet: number
  worstStressUnmet: { stress: StressKind; value: number }
  /** Share of samples whose unmet share stays at or below the threshold. */
  pMeetUnmet: number
  meanResponse: number | null
  cvarResponse: number | null
  meet: Record<number, number>
  utilisation: number
  byStress: Record<string, { unmet: number; response: number | null; utilisation: number }>
}

const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0

export function robustSummary(id: string, rows: RepMeasure[], opts: { level: number; unmetThreshold: number; levels: number[] }): RobustSummary {
  const unmet = rows.map(r => r.unmet)
  const responses = rows.flatMap(r => r.meanResponse === null ? [] : [r.meanResponse])
  const byStress: RobustSummary['byStress'] = {}
  let worst = { stress: rows[0]?.stress ?? 'nominal' as StressKind, value: -1 }
  for (const s of new Set(rows.map(r => r.stress))) {
    const part = rows.filter(r => r.stress === s)
    const u = mean(part.map(r => r.unmet))
    byStress[s] = { unmet: u, response: part.some(r => r.meanResponse !== null) ? mean(part.flatMap(r => r.meanResponse === null ? [] : [r.meanResponse])) : null, utilisation: mean(part.map(r => r.utilisation)) }
    if (u > worst.value) worst = { stress: s, value: u }
  }
  const meet: Record<number, number> = {}
  for (const T of opts.levels) meet[T] = mean(rows.map(r => r.meet[T] ?? 0))
  return { id, samples: rows.length, meanUnmet: mean(unmet), cvarUnmet: cvar(unmet, opts.level) ?? 0, worstStressUnmet: worst, pMeetUnmet: rows.length ? unmet.filter(u => u <= opts.unmetThreshold).length / rows.length : 0,
    meanResponse: responses.length ? mean(responses) : null, cvarResponse: cvar(responses, opts.level), meet, utilisation: mean(rows.map(r => r.utilisation)), byStress }
}

/** Synchronous evaluation for tests and small runs. The browser uses the worker pool with the same measures. */
export function evaluateRobust(problem: PlanningProblem, config: Configuration, kinds: StressKind[], replications: number, opts = { level: .9, unmetThreshold: .05, levels: [30, 60, 90] }): RobustSummary {
  const rows: RepMeasure[] = []
  for (const kind of kinds) {
    const scn = stressScenario(problem, config, kind)
    for (let r = 0; r < replications; r++) rows.push(measureRun(runReplication(scn, r) as unknown as Digest, kind, r, opts.levels))
  }
  return robustSummary(config.id, rows, opts)
}
