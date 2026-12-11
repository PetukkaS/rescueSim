import { usableCandidates } from './instance'
import { estimateWorkload } from '../regional/operations'
import type { Configuration, PlanningProblem } from './types'

/** Rough stage 1 time on one core. Calibrated on one development measurement (35 multistart solves, 295 demand points, 30 candidates, 24 starts: about 7.4 s), so only the order of magnitude is meaningful. */
export const STAGE1_REFERENCE = { solves: 35, points: 295, candidates: 30, starts: 24, seconds: 7.4 }
export function estimateStage1(problem: PlanningProblem, solves: number, points: number, starts: number) {
  const m = usableCandidates(problem).length
  const r = STAGE1_REFERENCE
  const seconds = r.seconds * (solves / r.solves) * (points / r.points) * (m / r.candidates) ** 2 * ((starts + 1) / (r.starts + 1))
  return { seconds, level: seconds > 600 ? 'refuse' as const : seconds > 60 ? 'warn' as const : 'ok' as const }
}
export function estimateStage2(problem: PlanningProblem, shortlisted: Configuration[], replications: number, workers: number) {
  const one = estimateWorkload({ ...problem.simulation, horizonMinutes: problem.simulationHorizonMinutes }, replications, 1, workers)
  const seconds = one.seconds * shortlisted.length
  return { seconds, incidentsPerRun: one.incidents, level: seconds > 1200 ? 'refuse' as const : seconds > 120 ? 'warn' as const : 'ok' as const }
}
