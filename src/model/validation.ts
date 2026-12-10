import { defaultDemand, defaultGenerator, defaultMedical, defaultPriority, defaultSettings, ENGINE, km, LIMITS, ROLES, SCHEMA, SERVICES, unitsOf } from './scenario'
import type { Bounds, Capacity, DemandAssumptions, Generator, HazardReference, Kind, Location, Medical, Priority, Profile, Scenario, Unit } from './scenario'
export { checkBudget } from './workload'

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
/** Missing fields take defaults, so older and hand-written files stay usable. Present fields are validated. */
const withDefaults = <T extends object>(value: unknown, defaults: T, label: string) =>
  ({ ...defaults, ...(value === undefined ? {} : record(value, label)) }) as Record<keyof T, unknown>

export function validateBounds(value: unknown): Bounds {
  const data = record(value, 'Bounds')
  const bounds = {
    south: number(data.south, 'South latitude (polar bounds are unsupported)', -80, 80),
    north: number(data.north, 'North latitude (polar bounds are unsupported)', -80, 80),
    west: number(data.west, 'West longitude', -180, 180),
    east: number(data.east, 'East longitude', -180, 180),
  }
  const { south, north, west, east } = bounds
  if (north - south < .0001 || east - west < .0001 || east - west > 90) {
    throw new Error('Choose a box with ordered corners, under 90° wide and without an antimeridian crossing.')
  }
  const equatorward = south <= 0 && north >= 0 ? 0 : Math.abs(south) < Math.abs(north) ? south : north
  if (km({ lat: equatorward, lon: west }, { lat: equatorward, lon: east }) > LIMITS.sideKm ||
      km({ lat: south, lon: west }, { lat: north, lon: west }) > LIMITS.sideKm) {
    throw new Error('Each side of the study area must be at most ' + LIMITS.sideKm + ' km.')
  }
  return bounds
}

export const scenarioEnvelope = (scenario: Scenario) => ({ schemaVersion: SCHEMA, engineVersion: ENGINE, scenario })

export function importScenario(text: string): Scenario {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('The file is not valid JSON.') }
  const envelope = record(parsed, 'Scenario file')
  if (envelope.schemaVersion !== 1 && envelope.schemaVersion !== SCHEMA) {
    throw new Error('Unsupported scenario schema. Expected version 1 or ' + SCHEMA + '.')
  }
  const scenario = validateScenario(envelope.scenario)
  if (envelope.schemaVersion === 1) {
    // v0.1 used the refuel flag only on bases; keep its meaning instead of creating new fuel points.
    scenario.locations = scenario.locations.map(item => item.kind === 'destination' || item.kind === 'rescue' ? { ...item, refuel: false } : item)
  }
  return scenario
}

export function validateScenario(value: unknown): Scenario {
  const data = record(value, 'Scenario')
  const bounds = validateBounds(data.bounds)
  const center = { lat: (bounds.south + bounds.north) / 2, lon: (bounds.west + bounds.east) / 2 }
  const profiles: Profile[] = list(data.profiles, 'Aircraft profiles', 1, LIMITS.profiles).map(entry => {
    const p = record(entry, 'Aircraft profile')
    return {
      id: string(p.id, 'Profile ID'), name: string(p.name, 'Profile name'),
      knots: number(p.knots, 'Cruise speed (kt)', 20, 350), rangeNm: number(p.rangeNm, 'Range (NM)', 5, 2000),
      capacity: number(p.capacity, 'Aircraft capacity', 1, 500, true), reserve: number(p.reserve, 'Reserve fraction', 0, .9),
      prep: number(p.prep, 'Prep time', 0, 240), pickup: number(p.pickup, 'Pickup time', 0, 240),
      unload: number(p.unload, 'Unload time', 0, 240), refuel: number(p.refuel, 'Refuel time', 1, 240),
      ...(p.medical === undefined ? {} : { medical: boolean(p.medical, 'Medical transport eligibility') }),
    }
  })
  checkIds(profiles, 'Profile')
  const profileIds = profiles.map(profile => profile.id)

  const unit = (entry: unknown): Unit => {
    const u = record(entry, 'Aircraft group')
    return { profile: choice(u.profile, profileIds, 'Aircraft profile'), count: number(u.count, 'Aircraft in group', 0, LIMITS.aircraft, true),
      role: choice(u.role, ROLES, 'Aircraft role') }
  }
  const locations: Location[] = list(data.locations, 'Map objects', 0, LIMITS.objects).map(entry => {
    const p = record(entry, 'Map object')
    const kind = choice<Kind>(p.kind, ['base', 'fuel', 'rescue', 'destination'], 'Object type')
    const location: Location = {
      id: string(p.id, 'Object ID'), name: string(p.name, 'Object name'), kind,
      lat: number(p.lat, 'Object latitude', -80, 80), lon: number(p.lon, 'Object longitude', -180, 180),
      aircraft: number(p.aircraft, 'Initial aircraft', 0, LIMITS.aircraft, true),
      people: number(p.people, 'People at site', 0, LIMITS.people, true),
      profile: choice(p.profile, profileIds, 'Aircraft profile'),
      refuel: boolean(p.refuel, 'Base refueling'),
    }
    const label = location.name + ': '
    if (p.role !== undefined) location.role = choice(p.role, ROLES, label + 'aircraft role')
    if (p.extra !== undefined) location.extra = list(p.extra, label + 'aircraft groups', 0, 50).map(unit)
    if (p.services !== undefined) {
      if (kind === 'rescue') throw new Error(label + 'a rescue origin cannot also be a reception, shelter or care site.')
      location.services = list(p.services, label + 'services', 0, SERVICES.length).map(item => choice(item, SERVICES, label + 'service'))
      if (new Set(location.services).size !== location.services.length) throw new Error(label + 'services must not repeat.')
    }
    if (p.capacity !== undefined) {
      const c = record(p.capacity, label + 'capacity')
      const capacity: Capacity = {}
      for (const service of SERVICES) if (c[service] !== undefined) capacity[service] = number(c[service], label + service + ' capacity', 0, 1_000_000, true)
      location.capacity = capacity
    }
    const optional = (key: 'pads' | 'triageStations' | 'loadMinutes' | 'unloadMinutes' | 'triageMinutes' | 'care1Minutes' | 'care2Minutes' | 'priority' | 'releaseMinutes' | 'opensMinutes' | 'closesMinutes',
      name: string, min: number, max: number, integer = false) => {
      if (p[key] !== undefined) location[key] = number(p[key], label + name, min, max, integer)
    }
    optional('pads', 'landing places', 1, 1000, true)
    optional('triageStations', 'triage places', 1, 100_000, true)
    optional('loadMinutes', 'loading time', 0, 240)
    optional('unloadMinutes', 'unloading time', 0, 240)
    optional('triageMinutes', 'triage time', 0, 1440)
    optional('care1Minutes', 'lower-level care time', 0, 43_200)
    optional('care2Minutes', 'higher-level care time', 0, 43_200)
    optional('priority', 'priority multiplier', 0, 100)
    optional('releaseMinutes', 'demand appearance time', 0, LIMITS.horizon)
    optional('opensMinutes', 'opening time', 0, LIMITS.horizon)
    optional('closesMinutes', 'closing time', 0, LIMITS.horizon)
    if (p.available !== undefined) location.available = boolean(p.available, label + 'availability')
    if (p.demand !== undefined) {
      const d = record(p.demand, label + 'demand override')
      location.demand = {}
      for (const key of ['medical', 'higher', 'escalate'] as const) {
        if (d[key] !== undefined) location.demand[key] = number(d[key], label + key + ' probability', 0, 1)
      }
    }
    const turned = Math.abs(((location.lon - center.lon + 540) % 360) - 180)
    if (turned > 60 || Math.abs(location.lon - center.lon) > 60 || km(location, center) > LIMITS.centerKm) {
      throw new Error(location.name + ' must be within ' + LIMITS.centerKm + ' km of the study center on the same side of the antimeridian.')
    }
    return location
  })
  checkIds(locations, 'Map object')
  const aircraft = locations.reduce((sum, item) => sum + unitsOf(item).reduce((n, u) => n + u.count, 0), 0)
  const people = locations.reduce((sum, item) => sum + (item.kind === 'rescue' ? item.people : 0), 0)
  if (aircraft > LIMITS.aircraft || people > LIMITS.people) {
    throw new Error('Use up to ' + LIMITS.aircraft.toLocaleString('en-US') + ' aircraft and ' + LIMITS.people.toLocaleString('en-US') + ' people per scenario.')
  }

  const s = record(data.settings, 'Run settings')
  const d = defaultSettings()
  const speedMin = number(s.speedMin, 'Minimum speed multiplier', .1, 3)
  const delayMin = number(s.delayMin, 'Minimum extra delay', 0, 240, true)
  const settings: Scenario['settings'] = {
    scenarioSeed: number(s.scenarioSeed, 'Scenario seed', 0, 4294967295, true),
    seed: number(s.seed, 'Simulation seed', 0, 4294967295, true),
    grid: number(s.grid, 'Grid side (cells)', 2, LIMITS.gridSide, true),
    coverageRuns: number(s.coverageRuns, 'Trials per cell', 1, LIMITS.coverageRuns, true),
    operationRuns: number(s.operationRuns, 'Operation trials', 1, LIMITS.operationRuns, true),
    horizon: number(s.horizon, 'Horizon (min)', 1, LIMITS.horizon),
    policy: choice(s.policy, ['earliest', 'random'] as const, 'Dispatch policy'),
    compare: boolean(s.compare, 'Compare dispatch policies'),
    speedMin, speedMax: number(s.speedMax, 'Maximum speed multiplier', speedMin, 3),
    delayMin, delayMax: number(s.delayMax, 'Maximum extra delay', delayMin, 240, true),
    coverageMethod: choice(s.coverageMethod ?? d.coverageMethod, ['dispatch', 'thesis-script', 'thesis-corrected'] as const, 'Coverage method'),
    coverageTarget: choice(s.coverageTarget ?? d.coverageTarget, ['reception', 'care1', 'care2'] as const, 'Coverage destination type'),
    threshold: number(s.threshold ?? d.threshold, 'Time threshold (min)', 0, LIMITS.horizon),
  }

  const m = withDefaults(data.medical, defaultMedical(), 'Medical settings')
  const medical: Medical = {
    medical: number(m.medical, 'Probability of requiring medical care', 0, 1),
    higher: number(m.higher, 'Conditional probability of higher-level care', 0, 1),
    escalate: number(m.escalate, 'Conditional probability of secondary transfer', 0, 1),
    careKnown: choice(m.careKnown, ['triage', 'pickup'] as const, 'When care needs become known'),
    direct: boolean(m.direct, 'Direct medical evacuation'),
    transfer: choice(m.transfer, ['helicopter', 'abstract'] as const, 'Medical transfer mode'),
    shelterMove: choice(m.shelterMove, ['none', 'helicopter', 'abstract'] as const, 'Shelter transfer mode'),
    abstractMinutes: number(m.abstractMinutes, 'Abstract transport delay', 0, 10_000),
    triageMinutes: number(m.triageMinutes, 'Triage time', 0, 1440),
    care1Minutes: number(m.care1Minutes, 'Lower-level care time', 0, 43_200),
    care2Minutes: number(m.care2Minutes, 'Higher-level care time', 0, 43_200),
  }
  const w = withDefaults(data.priority, defaultPriority(), 'Priority settings')
  const priority: Priority = {
    rescue: number(w.rescue, 'Primary rescue priority', 0, 1000),
    medical: number(w.medical, 'Medical transfer priority', 0, 1000),
    advanced: number(w.advanced, 'Higher-level care priority', 0, 1000),
    shelter: number(w.shelter, 'Shelter transfer priority', 0, 1000),
    waitingPerHour: number(w.waitingPerHour, 'Waiting-time priority per hour', 0, 1000),
  }
  const legacyOrigins = typeof s.complexity === 'number' ? Math.round(s.complexity) : 5
  const g = withDefaults(data.generator, defaultGenerator(Math.min(16, Math.max(1, legacyOrigins))), 'Generator settings')
  const generator: Generator = {
    origins: number(g.origins, 'Synthetic rescue origins', 1, 1000, true),
    population: number(g.population, 'Synthetic population', 0, LIMITS.people, true),
    distribution: choice(g.distribution, ['uniform', 'clustered', 'central'] as const, 'Demand distribution'),
    bases: number(g.bases, 'Synthetic bases', 1, 100, true),
    fuel: number(g.fuel, 'Synthetic fuel points', 0, 200, true),
    reception: number(g.reception, 'Synthetic reception sites', 1, 200, true),
    shelters: number(g.shelters, 'Synthetic shelters', 0, 200, true),
    care1: number(g.care1, 'Synthetic lower-level care sites', 0, 200, true),
    care2: number(g.care2, 'Synthetic higher-level care sites', 0, 200, true),
    capacity: choice(g.capacity, ['unlimited', 'limited'] as const, 'Capacity assumption'),
    fleet: list(g.fleet, 'Synthetic fleet', 0, 50).map(unit),
  }
  return { name: string(data.name, 'Scenario name'), bounds, locations, profiles, medical, priority, generator, settings,
    ...(data.hazard === undefined ? {} : { hazard: validateHazard(data.hazard) }) }
}

export function validateDemand(value: unknown): DemandAssumptions {
  const d = withDefaults(value, defaultDemand(), 'Demand assumptions')
  const four = (entry: unknown, label: string) => list(entry, label, 4, 4).map(item => number(item, label, 0, 1))
  const thresholds = list(d.thresholds, 'Intensity thresholds', 3, 3).map(item => number(item, 'Intensity threshold', 0, 1_000_000))
  if (thresholds[0] > thresholds[1] || thresholds[1] > thresholds[2]) throw new Error('Intensity thresholds must increase.')
  return {
    thresholds, rescueShare: four(d.rescueShare, 'Rescue share'), medical: four(d.medical, 'Medical probability per class'),
    weighting: choice(d.weighting, ['population', 'area'] as const, 'Demand weighting'),
    areaPeople: number(d.areaPeople, 'People with area weighting', 0, LIMITS.people, true),
    sites: number(d.sites, 'Demand clusters', 1, 1000, true),
    release: choice(d.release, ['start', 'arrival'] as const, 'Demand appearance'),
    accessDelayMinutes: number(d.accessDelayMinutes, 'Access delay', 0, 10_000),
  }
}

function validateHazard(value: unknown): HazardReference {
  const h = record(value, 'Hazard reference')
  return { layer: string(h.layer, 'Hazard layer ID'), name: string(h.name, 'Hazard layer name'), assumptions: validateDemand(h.assumptions) }
}
