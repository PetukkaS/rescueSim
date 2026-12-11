/**
 * Versioned scenario documents (schema 3) with migration and validation.
 *
 * Documents of every kind share the envelope { app, schema, kind, scenario }. Schema 1 and 2 documents are classic
 * coverage and disaster-response scenarios and are handled by the original importer. Within schema 3 the
 * `revision` field records additive changes: revision 1 had no `jitter`, `demand.utcOffsetHours` or per-site pads;
 * `migrate` fills those with the values that reproduce the earlier behaviour.
 */
import { LIMITS_REGIONAL } from './limits'
import { defaultDispatch, DISPATCH_POLICIES, REGIONAL_SCHEMA } from './types'
import type { RegionalScenario } from './types'
import { profileIssues } from './aircraft'
import { calmWeather } from './environment'

export const REVISION = 2
export interface Envelope { app: 'rescuesim'; schema: number; revision: number; kind: 'regional'; scenario: RegionalScenario }

export const toEnvelope = (scenario: RegionalScenario): Envelope => ({ app: 'rescuesim', schema: REGIONAL_SCHEMA, revision: REVISION, kind: 'regional', scenario })

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Brings an older revision of a regional scenario up to date. Never changes behaviour of the older revision. */
export function migrate(raw: unknown, revision: number): RegionalScenario {
  if (!isObject(raw)) throw new Error('The scenario is not an object.')
  const s = structuredClone(raw) as Record<string, unknown> & Partial<RegionalScenario>
  if (revision < 2) {
    if (s.jitter === undefined) s.jitter = 0
    if (s.demand && (s.demand as { utcOffsetHours?: number }).utcOffsetHours === undefined) (s.demand as { utcOffsetHours: number }).utcOffsetHours = 0
    if (!s.coverageMinutes) s.coverageMinutes = 60
  }
  s.dispatch = { ...defaultDispatch(), ...(s.dispatch ?? {}) }
  s.crews ??= []
  s.incidents ??= []
  s.assumptions ??= []
  s.environment ??= { epoch: '2026-01-01T00:00:00Z', base: calmWeather() }
  return s as RegionalScenario
}

export function validate(scenario: RegionalScenario): RegionalScenario {
  const fail = (text: string): never => { throw new Error(text) }
  if (!scenario.name || typeof scenario.name !== 'string') fail('The scenario needs a name.')
  const L = LIMITS_REGIONAL
  if (scenario.sites.length < 1 || scenario.sites.length > L.sites) fail('A scenario needs between 1 and ' + L.sites + ' sites.')
  if (scenario.fleet.length > L.aircraft) fail('At most ' + L.aircraft + ' aircraft are supported.')
  if (scenario.incidents.length > L.incidents) fail('At most ' + L.incidents + ' scheduled incidents are supported.')
  if (!(scenario.horizonMinutes > 0) || scenario.horizonMinutes > L.horizonMinutes) fail('The horizon must be between 1 minute and ' + L.horizonMinutes / 1440 + ' days.')
  if (!Number.isFinite(Date.parse(scenario.environment.epoch))) fail('The environment epoch must be an ISO 8601 date.')
  if (!DISPATCH_POLICIES.includes(scenario.dispatch.policy)) fail('Unknown dispatch policy ' + scenario.dispatch.policy + '.')
  const ids = new Set<string>()
  for (const site of scenario.sites) {
    if (ids.has(site.id)) fail('Duplicate site id ' + site.id + '.')
    ids.add(site.id)
    if (!(Math.abs(site.lat) <= 90) || !(Math.abs(site.lon) <= 180)) fail('Site ' + site.id + ' has invalid coordinates.')
    if (site.pads !== undefined && !(site.pads >= 1)) fail('Site ' + site.id + ' needs at least one pad.')
  }
  const types = new Map(scenario.aircraftTypes.map(type => [type.id, type]))
  for (const type of scenario.aircraftTypes) { const issues = profileIssues(type); if (issues.length) fail('Aircraft profile ' + type.id + ': ' + issues[0]) }
  const aircraftIds = new Set<string>()
  for (const a of scenario.fleet) {
    if (aircraftIds.has(a.id)) fail('Duplicate aircraft id ' + a.id + '.')
    aircraftIds.add(a.id)
    if (!types.has(a.type)) fail('Aircraft ' + a.id + ' uses the unknown type ' + a.type + '.')
    const base = scenario.sites.find(site => site.id === a.base)
    if (!base) fail('Aircraft ' + a.id + ' is based at the unknown site ' + a.base + '.')
    else if (!base.base) fail('Aircraft ' + a.id + ' is based at ' + base.id + ', which is not a base.')
  }
  for (const crew of scenario.crews) {
    if (!ids.has(crew.site)) fail('Crew ' + crew.id + ' is at an unknown site.')
    if (!(crew.shiftMinutes > 0)) fail('Crew ' + crew.id + ' needs a positive shift length.')
  }
  for (const i of scenario.incidents) {
    if (!(i.people >= 1) || i.stretchers < 0 || i.stretchers > i.people) fail('Incident ' + i.id + ' has an invalid number of people or stretchers.')
    if (!(i.minute >= 0)) fail('Incident ' + i.id + ' appears at a negative time.')
  }
  if (scenario.demand) {
    const d = scenario.demand
    if (d.hourly.length !== 24 || d.weekday.length !== 7 || d.monthly.length !== 12) fail('Demand profiles need 24 hourly, 7 weekday and 12 monthly factors.')
    if (!(d.perDay >= 0) || d.perDay * scenario.horizonMinutes / 1440 > L.generatedIncidents) fail('The demand would generate more than ' + L.generatedIncidents + ' incidents per run.')
    if (!d.centres.length || !d.categories.length) fail('Demand needs at least one centre and one category.')
  }
  if (!scenario.sites.some(s => s.reception)) fail('The scenario needs at least one reception site.')
  return scenario
}

export function importRegional(text: string): RegionalScenario {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('The file is not valid JSON.') }
  if (!isObject(parsed)) throw new Error('The file is not a RescueSim scenario.')
  if (parsed.app !== 'rescuesim') throw new Error('The file is not a RescueSim scenario.')
  if (typeof parsed.schema !== 'number' || parsed.schema > REGIONAL_SCHEMA) throw new Error('The scenario was written by a newer version of RescueSim.')
  if (parsed.kind !== 'regional') throw new Error('This file is not a regional scenario.')
  return validate(migrate(parsed.scenario, typeof parsed.revision === 'number' ? parsed.revision : 1))
}
