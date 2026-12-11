import { PLANNING_SCHEMA } from './types'
import type { PlanningProblem } from './types'

export const exportProblem = (p: PlanningProblem) => JSON.stringify(p, null, 1)

export function parseProblem(text: string): PlanningProblem {
  let raw: any
  try { raw = JSON.parse(text) } catch { throw new Error('Not valid JSON') }
  if (!raw || raw.app !== 'rescuesim' || raw.kind !== 'planning') throw new Error('Not a RescueSim planning problem')
  if (raw.schema !== PLANNING_SCHEMA) throw new Error('Unsupported planning schema ' + raw.schema)
  if (!Array.isArray(raw.candidates) || raw.candidates.length < 2) throw new Error('A planning problem needs at least two candidates')
  for (const c of raw.candidates) if (typeof c.id !== 'string' || !isFinite(c.lat) || !isFinite(c.lon)) throw new Error('Invalid candidate ' + c?.id)
  if (new Set(raw.candidates.map((c: any) => c.id)).size !== raw.candidates.length) throw new Error('Duplicate candidate ids')
  if (!(raw.basesMin >= 1 && raw.basesMax >= raw.basesMin)) throw new Error('Invalid base range')
  if (!Array.isArray(raw.fleetSizes) || !raw.fleetSizes.length) throw new Error('Fleet sizes missing')
  if (!raw.simulation?.demand) throw new Error('The simulation scenario needs a demand model')
  return raw as PlanningProblem
}
