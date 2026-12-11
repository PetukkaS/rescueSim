/** Helpers for continuous-operations studies: horizons, scenario variants and a workload estimate. All pure. */
import { generateIncidents } from './demand'
import type { RegionalScenario, Surge } from './types'
import { withDemandScale, withoutAircraft } from './scenarios'

export const HORIZON_PRESETS = [{ id: '24h', label: '24 hours', minutes: 1440 }, { id: 'week', label: '7 days', minutes: 7 * 1440 }, { id: 'month', label: '30 days', minutes: 30 * 1440 }] as const
export const withHorizon = (s: RegionalScenario, minutes: number): RegionalScenario => ({ ...s, horizonMinutes: Math.max(60, Math.round(minutes)) })

/** The aircraft becomes unavailable from `minute` to the end of the run (a permanent loss, for example). */
export function withLossAt(s: RegionalScenario, aircraftId: string, minute: number): RegionalScenario {
  return { ...s, fleet: s.fleet.map(a => a.id === aircraftId ? { ...a, maintenance: [...(a.maintenance ?? []), { from: Math.max(0, minute), to: s.horizonMinutes }] } : a), name: s.name + ' (' + aircraftId + ' lost from minute ' + minute + ')' }
}
export function withSurge(s: RegionalScenario, surge: Surge): RegionalScenario {
  return s.demand ? { ...s, demand: { ...s.demand, surges: [...s.demand.surges, surge] }, name: s.name + ' (surge ×' + surge.factor + ')' } : s
}
export const withReserve = (s: RegionalScenario, aircraft: number, priority = 1): RegionalScenario => ({ ...s, dispatch: { ...s.dispatch, reserveAircraft: aircraft, reservePriority: priority } })

export interface Variant { id: string; label: string; apply: (s: RegionalScenario) => RegionalScenario }
/** Variants of the Finnish case study. Demand streams share seeds across variants, so the same replication index shares most incidents. */
export function caseStudyVariants(s: RegionalScenario): Variant[] {
  const lost = s.fleet[0]?.id
  return [
    { id: 'normal', label: 'Normal fleet', apply: x => x },
    ...(lost ? [{ id: 'loss', label: 'Loss of ' + lost + ' from day 2', apply: (x: RegionalScenario) => withLossAt(x, lost, 1440) }] : []),
    { id: 'demand', label: 'Demand ×2', apply: x => withDemandScale(x, 2) },
    { id: 'both', label: 'Loss and demand ×2', apply: x => withDemandScale(lost ? withLossAt(x, lost, 1440) : x, 2) },
  ]
}
export { withDemandScale, withoutAircraft }

/** Measured cost on the development machine: about 4.6 ms of single-thread time per generated incident (Finland, 1 to 30 days). A rough guide only. */
export const MS_PER_INCIDENT = 4.6
export function expectedIncidents(s: RegionalScenario): number {
  return s.demand ? generateIncidents(s.demand, s.environment.epoch, s.horizonMinutes, s.seeds.scenario).length : s.incidents.length
}
export function estimateWorkload(s: RegionalScenario, replications: number, runs = 1, workers = 1) {
  const incidents = expectedIncidents(s)
  const seconds = incidents * MS_PER_INCIDENT * replications * runs / 1000 / Math.max(1, workers)
  return { incidents, seconds, level: seconds > 1200 ? 'refuse' as const : seconds > 30 ? 'warn' as const : 'ok' as const }
}
