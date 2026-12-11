import { AIRCRAFT_LIBRARY, profileIssues } from '../regional/aircraft'
import { SAR_SCHEMA, STRATEGIES } from './types'
import type { SarScenario } from './types'

export const LIMITS_SAR = { side: 96, aircraft: 24, horizonMinutes: 2880, minSlice: 2, replications: 500, halfKm: 400 }
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
export const toEnvelope = (scenario: SarScenario) => ({ app: 'rescuesim' as const, schema: SAR_SCHEMA, revision: 1, kind: 'sar' as const, scenario })

export function validate(s: SarScenario): SarScenario {
  const fail = (m: string): never => { throw new Error(m) }
  if (!s || typeof s !== 'object') fail('The scenario is empty.')
  const finite = (v: unknown, name: string) => { if (typeof v !== 'number' || !Number.isFinite(v)) fail(name + ' must be a number.') }
  finite(s.lkp?.lat, 'Last known latitude'); finite(s.lkp?.lon, 'Last known longitude')
  if (Math.abs(s.lkp.lat) > 80) fail('Latitude must be within 80 degrees of the equator.')
  if (!(s.region?.side >= 8 && s.region.side <= LIMITS_SAR.side)) fail('Grid side must be between 8 and ' + LIMITS_SAR.side + ' cells.')
  if (!(s.region.halfKm > 1 && s.region.halfKm <= LIMITS_SAR.halfKm)) fail('Search region half-width must be between 1 and ' + LIMITS_SAR.halfKm + ' km.')
  if (!(s.prior?.sigmaKm > 0)) fail('The prior spread must be positive.')
  if (s.elapsedMinutes < 0 || s.elapsedMinutes > 4320) fail('Elapsed time since the last known position must be 0 to 4320 minutes.')
  if (!(s.horizonMinutes > 0 && s.horizonMinutes <= LIMITS_SAR.horizonMinutes)) fail('The horizon must be 1 to ' + LIMITS_SAR.horizonMinutes + ' minutes.')
  if (!(s.sliceMinutes >= LIMITS_SAR.minSlice && s.sliceMinutes <= 60)) fail('The time step must be 2 to 60 minutes.')
  if (!STRATEGIES.includes(s.strategy)) fail('Unknown allocation strategy.')
  if (!(s.sensor?.sweepWidthKm >= 0 && s.sensor.p0 > 0 && s.sensor.p0 <= 1)) fail('The sensor needs a non-negative sweep width and a peak probability in (0, 1].')
  if (!Array.isArray(s.aircraft) || s.aircraft.length > LIMITS_SAR.aircraft) fail('At most ' + LIMITS_SAR.aircraft + ' aircraft.')
  const ids = new Set<string>()
  const types = new Map(s.aircraftTypes.map(t => [t.id, t]))
  for (const t of s.aircraftTypes) { const issues = profileIssues(t); if (issues.length) fail('Aircraft type ' + t.id + ': ' + issues[0]) }
  for (const a of s.aircraft) {
    if (ids.has(a.id)) fail('Duplicate aircraft id ' + a.id + '.')
    ids.add(a.id)
    if (!types.has(a.type)) fail('Aircraft ' + a.id + ' uses the unknown type ' + a.type + '.')
    finite(a.base?.lat, a.id + ' base latitude'); finite(a.base?.lon, a.id + ' base longitude')
  }
  return s
}

export function importSar(text: string): SarScenario {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('The file is not valid JSON.') }
  if (!isObject(parsed) || parsed.app !== 'rescuesim') throw new Error('The file is not a RescueSim scenario.')
  if (typeof parsed.schema !== 'number' || parsed.schema > SAR_SCHEMA) throw new Error('The scenario was written by a newer version of RescueSim.')
  if (parsed.kind !== 'sar' || !isObject(parsed.scenario)) throw new Error('This file is not a search scenario.')
  const s = parsed.scenario as unknown as SarScenario
  // Fill the aircraft library for types referenced by id only.
  s.aircraftTypes = (s.aircraftTypes ?? []).map(t => t && typeof t === 'object' && 'cruiseKnots' in t ? t : AIRCRAFT_LIBRARY.find(x => x.id === (t as { id: string }).id) ?? t)
  return validate(s)
}
