import { ENGINE, hasFuel, km, LIMITS, SCHEMA } from './scenario'
import type { Bounds, Kind, Location, Mode, Policy, Profile, Scenario } from './scenario'

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(label + ' must be an object.')
  return value as Record<string, unknown>
}
function number(value: unknown, label: string, min: number, max: number, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(label + ' must be ' + (integer ? 'a whole number' : 'a number') + ' from ' + min + ' to ' + max + '.')
  }
  return value
}
function string(value: unknown, label: string) {
  if (typeof value !== 'string' || value.length > 100 || !value.trim()) throw new Error(label + ' must contain 1 to 100 characters.')
  return value
}
function boolean(value: unknown, label: string) {
  if (typeof value !== 'boolean') throw new Error(label + ' must be true or false.')
  return value
}
function choice<T extends string>(value: unknown, options: readonly T[], label: string): T {
  const match = options.find(option => value === option)
  if (match === undefined) throw new Error(label + ' must be one of ' + options.join(', ') + '.')
  return match
}
function list(value: unknown, label: string, min: number, max: number) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(label + ' must contain ' + min + ' to ' + max + ' entries.')
  return value as unknown[]
}
function checkIds(items: { id: string }[], label: string) {
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error(label + ' IDs must be unique.')
}

export function validateBounds(value: unknown): Bounds {
  const data = record(value, 'Bounds')
  const bounds = {
    south: number(data.south, 'South latitude (polar bounds are unsupported)', -80, 80),
    north: number(data.north, 'North latitude (polar bounds are unsupported)', -80, 80),
    west: number(data.west, 'West longitude', -180, 180),
    east: number(data.east, 'East longitude', -180, 180),
  }
  const { south, north, west, east } = bounds
  if (north - south < .0001 || east - west < .0001 || east - west > 30) {
    throw new Error('Choose a local box with ordered corners and no antimeridian crossing.')
  }
  const equatorward = south <= 0 && north >= 0 ? 0 : Math.abs(south) < Math.abs(north) ? south : north
  if (km({ lat: equatorward, lon: west }, { lat: equatorward, lon: east }) > 500 ||
      km({ lat: south, lon: west }, { lat: north, lon: west }) > 500) throw new Error('Each side of the study area must be at most 500 km.')
  return bounds
}

export const scenarioEnvelope = (scenario: Scenario) => ({ schemaVersion: SCHEMA, engineVersion: ENGINE, scenario })

export function importScenario(text: string): Scenario {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('The file is not valid JSON.') }
  const envelope = record(parsed, 'Scenario file')
  if (envelope.schemaVersion !== SCHEMA) throw new Error('Unsupported scenario schema. Expected version ' + SCHEMA + '.')
  return validateScenario(envelope.scenario)
}

export function validateScenario(value: unknown): Scenario {
  const data = record(value, 'Scenario')
  const bounds = validateBounds(data.bounds)
  const center = { lat: (bounds.south + bounds.north) / 2, lon: (bounds.west + bounds.east) / 2 }
  const profiles: Profile[] = list(data.profiles, 'Aircraft profiles', 1, 8).map(entry => {
    const p = record(entry, 'Aircraft profile')
    return {
      id: string(p.id, 'Profile ID'), name: string(p.name, 'Profile name'),
      knots: number(p.knots, 'Cruise speed (kt)', 20, 350), rangeNm: number(p.rangeNm, 'Range (NM)', 5, 800),
      capacity: number(p.capacity, 'Aircraft capacity', 1, 50, true), reserve: number(p.reserve, 'Reserve fraction', 0, .9),
      prep: number(p.prep, 'Prep time', 0, 120), pickup: number(p.pickup, 'Pickup time', 0, 120),
      unload: number(p.unload, 'Unload time', 0, 120), refuel: number(p.refuel, 'Refuel time', 1, 120),
    }
  })
  checkIds(profiles, 'Profile')
  const locations: Location[] = list(data.locations, 'Map objects', 0, LIMITS.objects).map(entry => {
    const p = record(entry, 'Map object')
    const location = {
      id: string(p.id, 'Object ID'), name: string(p.name, 'Object name'),
      kind: choice<Kind>(p.kind, ['base', 'fuel', 'rescue', 'destination'], 'Object type'),
      lat: number(p.lat, 'Object latitude', -80, 80), lon: number(p.lon, 'Object longitude', -180, 180),
      aircraft: number(p.aircraft, 'Initial aircraft', 0, LIMITS.aircraft, true),
      people: number(p.people, 'People at site', 0, LIMITS.people, true),
      profile: choice(p.profile, profiles.map(profile => profile.id), 'Aircraft profile'),
      refuel: boolean(p.refuel, 'Base refueling'),
    }
    if (Math.abs(location.lon - center.lon) > 30 || km(location, center) > 600) throw new Error(location.name + ' must be within 600 km of the study center on the same side of the antimeridian.')
    return location
  })
  checkIds(locations, 'Map object')
  const count = (kind: Kind) => locations.filter(item => item.kind === kind).length
  if (locations.filter(hasFuel).length > LIMITS.fuel || count('rescue') > LIMITS.sites || count('destination') > LIMITS.destinations) {
    throw new Error('Use up to 8 fuel points, 30 rescue sites and 8 destinations.')
  }
  const total = (kind: Kind, field: 'aircraft' | 'people') => locations.reduce((sum, item) => sum + (item.kind === kind ? item[field] : 0), 0)
  if (total('base', 'aircraft') > LIMITS.aircraft || total('rescue', 'people') > LIMITS.people) {
    throw new Error('Use up to 16 aircraft and 1,200 people per scenario.')
  }
  const s = record(data.settings, 'Run settings')
  const speedMin = number(s.speedMin, 'Minimum speed multiplier', .1, 3)
  const delayMin = number(s.delayMin, 'Minimum extra delay', 0, 120, true)
  return {
    name: string(data.name, 'Scenario name'), bounds, locations, profiles,
    settings: {
      speedMin, speedMax: number(s.speedMax, 'Maximum speed multiplier', speedMin, 3),
      delayMin, delayMax: number(s.delayMax, 'Maximum extra delay', delayMin, 120, true),
      scenarioSeed: number(s.scenarioSeed, 'Scenario seed', 0, 4294967295, true),
      seed: number(s.seed, 'Simulation seed', 0, 4294967295, true),
      grid: number(s.grid, 'Grid side (cells)', 2, Math.sqrt(LIMITS.cells), true),
      coverageRuns: number(s.coverageRuns, 'Trials per cell', 1, 500, true),
      operationRuns: number(s.operationRuns, 'Operation trials', 1, LIMITS.operationTrials, true),
      horizon: number(s.horizon, 'Horizon (min)', 1, 2880),
      policy: choice<Policy>(s.policy, ['earliest', 'random'], 'Dispatch policy'),
      compare: boolean(s.compare, 'Compare dispatch policies'), complexity: number(s.complexity, 'Demo sites', 1, 16, true),
    },
  }
}

export function checkBudget(scenario: Scenario, mode: Mode, single: boolean) {
  const { settings } = scenario
  const factor = settings.compare ? 2 : 1
  const people = scenario.locations.reduce((sum, item) => sum + (item.kind === 'rescue' ? item.people : 0), 0)
  if (mode === 'coverage' && settings.grid ** 2 * settings.coverageRuns * factor > LIMITS.trials) {
    throw new Error('Coverage is limited to 200,000 cell trials. Reduce grid size or trials per cell.')
  }
  if (mode === 'operation' && Math.max(people, 1) * (single ? 1 : settings.operationRuns) * factor > LIMITS.operationWork) {
    throw new Error('This batch is too large. Reduce operation trials or use a single run.')
  }
}
