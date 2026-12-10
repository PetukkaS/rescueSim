/**
 * Order-of-magnitude estimate of run time and retained memory, used to warn about large runs and
 * to refuse runs that would exhaust a browser tab. Rates were measured on a desktop CPU (see
 * docs/PERFORMANCE.md); slower devices take proportionally longer.
 */
import { MAX_TRACE_SEGMENTS, TRACE_BUCKETS, TRACE_DENSE } from './operation'
import { hasFuel, hasMedicalDemand, provides, totalAircraft, totalPeople, unitsOf } from './scenario'
import type { Mode, Scenario } from './scenario'

export const WARN_SECONDS = 15
/** Above this, a run can exhaust a phone or low-memory tab, and its JSON export grows to hundreds of MB. */
export const WARN_MEMORY_MB = 200
export const REFUSE_SECONDS = 20 * 60
export const REFUSE_MEMORY_MB = 700
export const REFUSE_CELLS = 250_000

export type Workload = { seconds: number; memoryMB: number; units: string; level: 'ok' | 'large' | 'refused'; reasons: string[] }

export function estimate(scenario: Scenario, mode: Mode, single = false): Workload {
  const { settings, locations } = scenario
  const policies = settings.compare && !(mode === 'coverage' && settings.coverageMethod !== 'dispatch') ? 2 : 1
  const fuel = locations.filter(hasFuel).length
  const reasons: string[] = []
  let seconds: number, memoryMB: number, units: string

  if (mode === 'coverage') {
    const cells = settings.grid ** 2
    const trials = cells * settings.coverageRuns * policies
    const origins = new Set(locations.flatMap(item => unitsOf(item).filter(unit => unit.count).map(unit => item.id + unit.profile))).size
    const destinations = locations.filter(item => provides(item, settings.coverageTarget)).length
    const routing = settings.coverageMethod === 'dispatch' ? cells * origins * destinations * (fuel + 1) * .12e-6 : 0
    seconds = trials * .7e-6 + routing + cells * 20e-6
    memoryMB = (cells * policies * 160 * 3 + settings.coverageRuns * 4 * 16) / 1e6
    units = trials.toLocaleString('en-US') + ' cell trials'
    if (cells > REFUSE_CELLS) reasons.push('More than ' + REFUSE_CELLS.toLocaleString('en-US') + ' grid cells.')
  } else {
    const people = totalPeople(scenario)
    const trials = single ? 1 : settings.operationRuns
    const aircraft = totalAircraft(scenario)
    const sites = locations.filter(item => item.kind === 'rescue').length
    const facilities = locations.length - sites
    const stages = hasMedicalDemand(scenario) || scenario.medical.shelterMove !== 'none' ? 2 : 1
    const perPerson = stages * (3e-6 + Math.min(aircraft, 100) * (sites + facilities * stages) * 1.2e-9)
    // Routes are planned once per worker and then cached: from each position aircraft reach, to each pickup.
    const receiving = locations.filter(item => provides(item, 'reception')).length
    const bases = locations.filter(item => unitsOf(item).some(unit => unit.count)).length
    const pickups = sites + (stages > 1 ? facilities : 0)
    const positions = Math.min(bases + Math.min(fuel, receiving, sites * stages), bases + people)
    const routing = positions * pickups * (receiving * (fuel + 1) * .12e-6 + fuel * 100e-9)
    seconds = trials * policies * (people * perPerson + 100e-6) + routing
    // Retained per trial: sampled time series and one summary row.
    // Each policy also keeps the bounded trace of its first trial: segments grow with sorties, which
    // grow when aircraft have few seats, and snapshots grow with events, up to their caps.
    const seats = Math.max(1, Math.min(...scenario.profiles.filter(profile => locations.some(item =>
      unitsOf(item).some(unit => unit.count && unit.profile === profile.id))).map(profile => profile.capacity), 500))
    const legs = Math.min(MAX_TRACE_SEGMENTS, people / seats * stages * 7, aircraft * settings.horizon)
    const snapshots = Math.min(TRACE_DENSE + TRACE_BUCKETS, people / seats * stages * 4)
    memoryMB = (trials * policies * 3200 + policies * (people * 40 + legs * 500 + snapshots * (900 + sites * 30)) +
      (sites + facilities) * 4000) / 1e6
    units = (trials * policies).toLocaleString('en-US') + ' operation trials of ' + people.toLocaleString('en-US') + ' people'
    if (people * trials * policies > 500_000_000) reasons.push('More than 500 million person-trials.')
  }
  if (seconds > REFUSE_SECONDS) reasons.push('Estimated run time exceeds ' + REFUSE_SECONDS / 60 + ' minutes.')
  if (memoryMB > REFUSE_MEMORY_MB) reasons.push('Estimated result memory exceeds ' + REFUSE_MEMORY_MB + ' MB.')
  return { seconds, memoryMB, units, reasons, level: reasons.length ? 'refused' : seconds > WARN_SECONDS || memoryMB > WARN_MEMORY_MB ? 'large' : 'ok' }
}

export function checkBudget(scenario: Scenario, mode: Mode, single: boolean) {
  const workload = estimate(scenario, mode, single)
  if (workload.level === 'refused') {
    throw new Error('This run is too large for a browser tab. ' + workload.reasons.join(' ') + ' Reduce the grid, trials or population.')
  }
  return workload
}
