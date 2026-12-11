/** Replicated simulation with separated seed streams. Pure; the worker wrapper adds progress and cancellation. */
import { seedFor } from '../scenario'
import { generateIncidents } from './demand'
import { simulate } from './engine'
import type { RunResult } from './engine'
import type { DispatchConfig, Incident, RegionalScenario, Seeds } from './types'

/** Seeds of replication r. Scenario generation, simulation and policy use independent streams. */
export const replicationSeeds = (base: Seeds, r: number): Seeds => ({
  scenario: seedFor(base.scenario, 'replication', r), simulation: seedFor(base.simulation, 'replication', r), policy: seedFor(base.policy, 'replication', r),
})

/** The incident list of replication r: generated from the scenario seed stream if the scenario has a demand model, else the scheduled incidents. */
export function incidentsFor(scn: RegionalScenario, r: number): Incident[] {
  if (!scn.demand) return scn.incidents
  return generateIncidents(scn.demand, scn.environment.epoch, scn.horizonMinutes, replicationSeeds(scn.seeds, r).scenario)
}

export function runReplication(scn: RegionalScenario, r: number, policy?: DispatchConfig, record = false): RunResult {
  const seeds = replicationSeeds(scn.seeds, r)
  return simulate({ ...scn, seeds }, { incidents: incidentsFor(scn, r), policy, record })
}

export function runReplications(scn: RegionalScenario, from: number, to: number, policy?: DispatchConfig, progress?: (done: number) => void, cancelled?: () => boolean): RunResult[] {
  const results: RunResult[] = []
  for (let r = from; r < to; r++) {
    if (cancelled?.()) break
    results.push(runReplication(scn, r, policy))
    progress?.(r - from + 1)
  }
  return results
}
