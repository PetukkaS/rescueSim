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
  const num = (v: any, lo: number, hi: number, name: string) => { if (typeof v !== 'number' || !isFinite(v) || v < lo || v > hi) throw new Error('Invalid ' + name + ' (expected ' + lo + ' to ' + hi + ')') }
  num(raw.demandCellKm, 5, 200, 'demand grid size'); num(raw.perBaseCap, 1, 20, 'aircraft per base'); num(raw.busyFraction, 0.01, 0.95, 'busy fraction')
  num(raw.prepMinutes, 0, 120, 'preparation time'); num(raw.detour, 1, 3, 'detour factor'); num(raw.aircraftCost, 0, 1e6, 'aircraft cost'); num(raw.basesMax, 1, raw.candidates.length, 'maximum bases'); num(raw.simulationHorizonMinutes, 60, 30 * 1440, 'simulation horizon')
  if (!Array.isArray(raw.thresholds) || !raw.thresholds.length || raw.thresholds.some((t: any) => ![30, 60, 90].includes(t))) throw new Error('Thresholds must be chosen from 30, 60 and 90 minutes')
  for (const f of raw.fleetSizes) num(f, 1, 100, 'fleet size')
  for (const c of raw.candidates) { num(c.cost, 0, 1e6, 'cost of ' + c.id); num(c.capacity, 1, 20, 'capacity of ' + c.id); if (!['existing', 'candidate', 'excluded'].includes(c.status)) throw new Error('Invalid status of ' + c.id) }
  if (typeof raw.aircraftType !== 'string') throw new Error('Aircraft type missing')
  if (!raw.simulation?.demand) throw new Error('The simulation scenario needs a demand model')
  return raw as PlanningProblem
}
