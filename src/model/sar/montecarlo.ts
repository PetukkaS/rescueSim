import { clusterBootstrap, kmQuantile, kmRestrictedMean } from '../regional/analysis'
import type { Estimate, Obs } from '../regional/analysis'
import { wilson } from '../statistics'
import { digestSearch, runSearch } from './engine'
import type { SearchDigest } from './engine'
import type { SarScenario, StrategyId } from './types'

/** Replication r uses the truth draw, diffusion path and per-piece detection draws keyed by r alone, so strategies share their random numbers. */
export function runReplications(scn: SarScenario, from: number, to: number, strategy?: StrategyId): SearchDigest[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => digestSearch(runSearch(scn, { replication: from + k, strategy })))
}

export interface SarSummary {
  runs: number; strategy: StrategyId
  detectionRate: Estimate
  medianMinutes: Estimate
  meanMinutes: Estimate
  cps: Estimate
  flightHours: Estimate; fuelKg: Estimate; sweptKm2: Estimate; uniqueKm2: Estimate; sorties: Estimate
  /** Mean cumulative probability of success over time (the belief-based estimate) next to the share actually found. */
  curve: { minute: number; belief: number; found: number }[]
  outside: Estimate
}
const mean = (values: number[], seed: number): Estimate => clusterBootstrap(values, s => s.length ? s.reduce((a, b) => a + b, 0) / s.length : null, seed)

export function summarizeSar(runs: SearchDigest[], strategy: StrategyId): SarSummary {
  const horizon = runs[0]?.horizon ?? 0
  const obs: Obs[] = runs.map(r => ({ time: r.detected ? r.detectionMinute! : horizon, observed: r.detected }))
  const hits = runs.filter(r => r.detected).length, w = wilson(hits, runs.length)
  const boot = <T,>(f: (s: T[]) => number | null, items: T[], seed: number) => clusterBootstrap(items, f, seed)
  const med = boot(s => kmQuantile(s as Obs[], .5), obs, 11)
  const rm = boot(s => kmRestrictedMean(s as Obs[], horizon), obs, 12)
  const steps = Math.max(...runs.map(r => r.series.length), 1)
  const minutes = [...new Set(runs.flatMap(r => r.series.map(f => f.minute)))].sort((a, b) => a - b)
  void steps
  const curve = minutes.filter((_, i) => i % Math.max(1, Math.ceil(minutes.length / 60)) === 0 || i === minutes.length - 1).map(m => ({
    minute: m,
    belief: runs.reduce((s, r) => { const f = [...r.series].reverse().find(x => x.minute <= m); return s + (r.detected && r.detectionMinute! <= m ? 1 : f?.cps ?? 0) }, 0) / Math.max(1, runs.length),
    found: runs.filter(r => r.detected && r.detectionMinute! <= m).length / Math.max(1, runs.length),
  }))
  return { runs: runs.length, strategy, detectionRate: { value: runs.length ? hits / runs.length : null, low: runs.length ? w.low : null, high: runs.length ? w.high : null, n: runs.length },
    medianMinutes: med, meanMinutes: rm, cps: mean(runs.map(r => r.cps), 13), flightHours: mean(runs.map(r => r.flightHours), 14), fuelKg: mean(runs.map(r => r.fuelKg), 15),
    sweptKm2: mean(runs.map(r => r.sweptKm2), 16), uniqueKm2: mean(runs.map(r => r.uniqueKm2), 17), sorties: mean(runs.map(r => r.sorties), 18), curve, outside: mean(runs.map(r => r.outside), 19) }
}
