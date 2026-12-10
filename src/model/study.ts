/** Comparison of fleet sizes and base configurations on the same demand, facilities and seeds. */
import type { OperationSummary } from './batch'
import { SERIES_POINTS } from './operation'
import { totalAircraft, unitsOf } from './scenario'
import type { Location, Scenario } from './scenario'

export type Variant = { id: string; label: string; aircraft: number; scenario: Scenario }
export const FLEET_FACTORS = [.5, 1, 1.5, 2]

/** Scales every aircraft group, keeping at least one aircraft in a group that had any. */
export function scaleFleet(scenario: Scenario, factor: number): Scenario {
  const scale = (count: number) => count ? Math.max(1, Math.round(count * factor)) : 0
  return { ...scenario, locations: scenario.locations.map(item => item.kind !== 'base' ? item : {
    ...item, aircraft: scale(item.aircraft),
    ...(item.extra ? { extra: item.extra.map(unit => ({ ...unit, count: scale(unit.count) })) } : {}),
  }) }
}

export type BaseOption = { id: string; label: string }
const stationed = (item: Location) => item.kind === 'base' && unitsOf(item).some(unit => unit.count > 0)

/** The current set, each available base removed in turn, and each unavailable base activated. */
export function baseOptions(scenario: Scenario): BaseOption[] {
  const bases = scenario.locations.filter(stationed)
  const active = bases.filter(item => item.available !== false)
  return [{ id: '', label: 'Current bases' },
    ...bases.filter(item => item.available === false).map(item => ({ id: item.id, label: 'Add ' + item.name })),
    ...(active.length > 1 ? active.map(item => ({ id: item.id, label: 'Without ' + item.name })) : [])]
}

function withBase(scenario: Scenario, id: string): Scenario {
  if (!id) return scenario
  return { ...scenario, locations: scenario.locations.map(item => item.id === id ? { ...item, available: item.available === false } : item) }
}

export function variants(scenario: Scenario, factors: readonly number[], bases: readonly string[]): Variant[] {
  const options = baseOptions(scenario)
  return options.filter(option => bases.includes(option.id)).flatMap(option => factors.map(factor => {
    const changed = scaleFleet(withBase(scenario, option.id), factor)
    return { id: option.id + '×' + factor, label: option.label + (factor === 1 ? '' : ' · fleet ×' + factor), aircraft: totalAircraft(changed), scenario: changed }
  }))
}

export type Measures = {
  demand: number
  safeShare: number
  /** Share of demand received safe within the time threshold of appearing. */
  withinShare: number
  /** First sampled minute at which the mean share of all demand received safe reaches the level; null if never. */
  half: number | null
  most: number | null
  completeShare: number
  sorties: number
}

export function measures(summary: OperationSummary, horizon: number): Measures {
  const demand = summary.means.total
  const reach = (level: number) => {
    const at = summary.bands.safe.mean.findIndex(value => demand > 0 && value >= level * demand - 1e-9)
    return at < 0 ? null : at * horizon / (SERIES_POINTS - 1)
  }
  const share = (value: number) => demand ? value / demand : 0
  return { demand, safeShare: share(summary.means.safe), withinShare: share(summary.siteMeans.reduce((sum, site) => sum + site.within, 0)),
    half: reach(.5), most: reach(.9), completeShare: share(summary.means.complete), sorties: summary.means.sorties }
}
