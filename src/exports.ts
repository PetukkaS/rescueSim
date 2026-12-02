import type { Result } from './simulation.worker'
import type { Scenario } from './model/scenario'
import { summarizeCoverage } from './model/coverage'

export const assumptions = [
  'Educational model with illustrative aircraft and facilities. Cascadia identifies historical thesis coordinates separately.',
  'Spherical great-circle flight, normalized full initial tank, distance-based cruise burn and fixed nominal hover burn at pickup.',
  'Reserve enforced on all flight legs and at pickup. One intermediate refuel per outbound and transport section, followed by direct flight to a fuel location and explicit turnaround.',
  'Refueling and evacuation services have unlimited simultaneous capacity.',
  'Single weather multiplier and integer extra delay per sortie. Extra delay repeats at prep and all refueling stops. Dispatch uses expected durations.',
  'Coverage samples one hypothetical sortie at each cell center. Coverage times use only trials delivered by the horizon. Ready time may be beyond the horizon.',
  'Operation completion means all people are delivered by the horizon. Recorded playback may continue through post-delivery recovery. Incomplete runs have no completion time.',
  'Policy comparisons use the same setting and seed, with separate dispatch streams and keyed sortie draws. Different assignment sequences can receive different uncertainty draws.',
]

type Value = string | number | null | undefined
const encode = (value: Value) => {
  if (typeof value !== 'string') return value ?? ''
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}
const csv = (rows: Value[][]) => rows.map(row => row.map(encode).join(',')).join('\r\n') + '\r\n'

export function csvResults(result: Result, scenario: Scenario, siteDetail: boolean) {
  const seed = scenario.settings.seed
  if (result.mode === 'coverage') {
    const times = ['response', 'pickup', 'evacuation', 'ready'] as const
    if (siteDetail) return csv([
      ['policy', 'seed', 'south', 'west', 'north', 'east', 'trials', 'completed', 'no_route', 'past_horizon', 'completion_probability',
        ...times.flatMap(name => ['mean', 'median', 'p90', 'p95'].map(stat => name + '_' + stat + '_min'))],
      ...result.policies.flatMap(row => row.cells.map(cell => [row.policy, seed, cell.bounds.south, cell.bounds.west, cell.bounds.north,
        cell.bounds.east, cell.trials, cell.completed, cell.noRoute, cell.horizon, cell.completed / cell.trials,
        ...times.flatMap(key => [cell[key]?.mean, cell[key]?.median, cell[key]?.p90, cell[key]?.p95])])),
    ])
    return csv([
      ['policy', 'seed', 'cells', 'cell_trials', 'completed', 'no_route', 'past_horizon', 'completion_probability',
        'response_mean_min', 'pickup_mean_min', 'evacuation_mean_min', 'ready_mean_min'],
      ...result.policies.map(row => {
        const stats = summarizeCoverage(row.cells)
        return [row.policy, seed, row.cells.length, stats.trials, stats.completed, stats.noRoute, stats.horizon, stats.completed / stats.trials,
          stats.response, stats.pickup, stats.evacuation, stats.ready]
      }),
    ])
  }
  if (siteDetail) return csv([
    ['policy', 'seed', 'trials', 'site_id', 'site_name', 'initial', 'mean_waiting', 'mean_reserved', 'mean_in_transit', 'mean_delivered', 'mean_unresolved'],
    ...result.policies.flatMap(row => row.siteMeans.map(site => [row.policy, seed, row.trials, site.id, site.name,
      site.initial, site.waiting, site.reserved, site.inTransit, site.delivered, site.initial - site.delivered])),
  ])
  return csv([
    ['policy', 'seed', 'trials', 'completed', 'completion_probability', 'completion_mean_min', 'completion_p50_min', 'completion_p90_min',
      'completion_p95_min', 'mean_delivered', 'mean_unresolved', 'unresolved_p90', 'horizon_terminations', 'no_feasible_assignment_terminations'],
    ...result.policies.map(row => [row.policy, seed, row.trials, row.completed, row.completed / row.trials, row.completion?.mean,
      row.completion?.median, row.completion?.p90, row.completion?.p95, row.meanDelivered, row.unresolved.mean, row.unresolved.p90,
      row.terminations.horizon, row.terminations['no-feasible-assignment']]),
  ])
}
