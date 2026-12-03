import type { Result } from './simulation.worker'
import { ENGINE } from './model/scenario'
import type { Scenario } from './model/scenario'
import { cellAt, TIMES } from './model/coverage'
import { SERIES } from './model/operation'
import { scenarioEnvelope } from './model/validation'

export const RESULT_SCHEMA = 2

export const assumptions = [
  'Educational model with illustrative aircraft, facilities, capacities, durations and medical probabilities. None are validated operational or clinical estimates.',
  'Spherical great-circle flight, normalized full initial tank, distance-based cruise burn and fixed nominal hover burn at primary pickup. Loading on the ground burns no fuel.',
  'Reserve enforced on all flight legs and at pickup. At most one intermediate refuel per outbound and loaded section, then flight to the nearest fuel point and turnaround.',
  'Destination capacity is reserved at dispatch. Absent capacities, landing places and triage places are unlimited. Aircraft holding for a landing place burn no fuel.',
  'Single weather multiplier and integer extra delay per sortie. Extra delay repeats at prep and all refueling stops. Dispatch uses expected durations.',
  'Care needs are drawn once per person per trial, independently of dispatch policy. Escalation is revealed after the lower-level care period.',
  'Abstract transport is a fixed delay with unlimited vehicles. It is not simulated flight.',
  'Coverage samples independent hypothetical single missions without competing demand or capacity. Times are conditional on delivery by the horizon.',
  'Operation completion means every person finished their required pathway by the horizon. Safe arrival alone is not completion when further care or sheltering is required.',
  'No mortality, deterioration, survival, terrain, forecast or hazard propagation model.',
]

/** Typed arrays become plain arrays so the file is ordinary JSON. */
const plain = (_key: string, value: unknown) => ArrayBuffer.isView(value) ? Array.from(value as unknown as ArrayLike<number>) : value

export function jsonResults(result: Result, scenario: Scenario) {
  const payload = result.mode === 'coverage' ? {
    mode: result.mode,
    method: scenario.settings.coverageMethod,
    target: scenario.settings.coverageTarget,
    thresholdMinutes: scenario.settings.threshold,
    policies: result.policies.map(grid => ({ policy: grid.policy, side: grid.side, bounds: grid.bounds, summary: grid.summary,
      cells: Array.from({ length: grid.side ** 2 }, (_, i) => cellAt(grid, i)) })),
  } : { mode: result.mode, seriesKeys: SERIES, policies: result.policies }
  return JSON.stringify({ ...scenarioEnvelope(scenario), resultSchemaVersion: RESULT_SCHEMA, engineVersion: ENGINE, assumptions, result: payload }, plain)
}

type Value = string | number | null | undefined
const encode = (value: Value) => {
  if (typeof value !== 'string') return value ?? ''
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}
const csv = (rows: Value[][]) => rows.map(row => row.map(encode).join(',')).join('\r\n') + '\r\n'

export function csvResults(result: Result, scenario: Scenario, detail: boolean) {
  const { seed, coverageMethod: method, coverageTarget: target, threshold } = scenario.settings
  if (result.mode === 'coverage') {
    if (detail) return csv([
      ['policy', 'method', 'target', 'seed', 'south', 'west', 'north', 'east', 'trials', 'completed', 'no_route', 'past_horizon',
        'completion_probability', 'within_' + threshold + '_min_probability',
        ...TIMES.flatMap(name => ['mean', 'median', 'p90', 'p95'].map(stat => name + '_' + stat + '_min'))],
      ...result.policies.flatMap(grid => Array.from({ length: grid.side ** 2 }, (_, i) => {
        const cell = cellAt(grid, i)
        return [grid.policy, method, target, seed, cell.bounds.south, cell.bounds.west, cell.bounds.north, cell.bounds.east, cell.trials,
          cell.completed, cell.noRoute, cell.horizon, cell.completed / cell.trials, cell.within / cell.trials,
          ...TIMES.flatMap(key => [cell[key]?.mean, cell[key]?.median, cell[key]?.p90, cell[key]?.p95])]
      })),
    ])
    return csv([
      ['policy', 'method', 'target', 'seed', 'cells', 'cell_trials', 'completed', 'no_route', 'past_horizon', 'completion_probability',
        'within_' + threshold + '_min_probability', 'feasible_cells', 'response_mean_min', 'pickup_mean_min', 'evacuation_mean_min', 'ready_mean_min'],
      ...result.policies.map(grid => {
        const stats = grid.summary
        return [grid.policy, method, target, seed, grid.side ** 2, stats.trials, stats.completed, stats.noRoute, stats.horizon,
          stats.completed / stats.trials, stats.within / stats.trials, stats.feasibleCells, stats.response, stats.pickup, stats.evacuation, stats.ready]
      }),
    ])
  }
  if (detail) return csv([
    ['policy', 'seed', 'trials', 'site_id', 'site_name', 'initial', 'mean_waiting', 'mean_reserved', 'mean_in_transit', 'mean_received_safe', 'mean_not_received'],
    ...result.policies.flatMap(row => row.siteMeans.map(site => [row.policy, seed, row.trials, site.id, site.name,
      site.initial, site.waiting, site.reserved, site.inTransit, site.delivered, site.initial - site.delivered])),
  ])
  return csv([
    ['policy', 'seed', 'trials', 'completed', 'completion_probability', 'completion_ci95_low', 'completion_ci95_high',
      'completion_mean_min', 'completion_p50_min', 'completion_p90_min', 'completion_p95_min', 'all_safe_trials', 'all_safe_mean_min',
      'people', 'mean_rescued', 'mean_received_safe', 'mean_need_medical', 'mean_need_higher', 'mean_reached_lower_care',
      'mean_reached_higher_care', 'mean_sheltered', 'mean_pathway_complete', 'mean_unresolved_safe', 'mean_incomplete_pathways',
      'horizon_terminations', 'no_feasible_assignment_terminations'],
    ...result.policies.map(row => [row.policy, seed, row.trials, row.completed, row.completed / row.trials, row.completionInterval.low,
      row.completionInterval.high, row.completion?.mean, row.completion?.median, row.completion?.p90, row.completion?.p95,
      row.safeCompleted, row.safeCompletion?.mean, row.means.total, row.means.rescued, row.means.safe, row.means.needMedical,
      row.means.needHigher, row.means.lowerCare, row.means.higherCare, row.means.sheltered, row.means.complete, row.unresolved.mean,
      row.incomplete.mean, row.terminations.horizon, row.terminations['no-feasible-assignment']]),
  ])
}
