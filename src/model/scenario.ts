export const ENGINE = '0.10.0'
export const SCHEMA = 2

/**
 * Validation ceilings. They keep inputs numerically meaningful and bound browser memory.
 * Run size is governed separately by the workload estimate in workload.ts.
 */
export const LIMITS = {
  profiles: 50, objects: 3000, aircraft: 1000, people: 500_000, gridSide: 500,
  coverageRuns: 100_000, operationRuns: 100_000, horizon: 43_200, sideKm: 2000, centerKm: 3000,
}

export type Point = { lat: number; lon: number }
export type Bounds = { south: number; north: number; west: number; east: number }
export type Kind = 'base' | 'fuel' | 'rescue' | 'destination'
export type Service = 'reception' | 'shelter' | 'care1' | 'care2'
export type Role = 'rescue' | 'medevac' | 'general'
export type Policy = 'earliest' | 'random'
export type Mode = 'coverage' | 'operation'
export type CoverageMethod = 'dispatch' | 'thesis-script' | 'thesis-corrected'
export type CoverageTarget = 'reception' | 'care1' | 'care2'
export type Distribution = 'uniform' | 'clustered' | 'central'
export const SERVICES: Service[] = ['reception', 'shelter', 'care1', 'care2']
export const ROLES: Role[] = ['rescue', 'medevac', 'general']

export type Unit = { profile: string; count: number; role: Role }
export type Probabilities = { medical: number; higher: number; escalate: number }
export type Capacity = Partial<Record<Service, number>>

export interface Location extends Point {
  id: string
  name: string
  kind: Kind
  refuel: boolean
  aircraft: number
  profile: string
  people: number
  /** Role of the `aircraft` group. Default: general. */
  role?: Role
  /** Further aircraft groups at the same base. */
  extra?: Unit[]
  /** Receiving capabilities. An evacuation destination without this list is a safe reception site. */
  services?: Service[]
  /** Absent entries are unlimited. */
  capacity?: Capacity
  /** Simultaneous aircraft in ground or hover service. Absent: unlimited. */
  pads?: number
  loadMinutes?: number
  unloadMinutes?: number
  triageMinutes?: number
  /** Simultaneous triage places. Absent: unlimited. */
  triageStations?: number
  care1Minutes?: number
  care2Minutes?: number
  /** Default true. */
  available?: boolean
  /** Rescue-origin overrides of the scenario probabilities. */
  demand?: Partial<Probabilities>
  /** User priority multiplier for tasks starting here. Default 1. */
  priority?: number
  /** Rescue origins: minute at which the demand appears. Default 0. */
  releaseMinutes?: number
  /** Facilities: no new places are assigned before this minute. Default 0. */
  opensMinutes?: number
  /** Facilities: no new places are assigned from this minute on. People already there stay. */
  closesMinutes?: number
}

/** Illustrative assumptions that turn a hazard layer into synthetic rescue demand. Classes are ordered by intensity. */
export interface DemandAssumptions {
  /** Lower intensity bounds of classes 2 to 4, in the layer's unit. */
  thresholds: number[]
  /** Share of exposed residents (or relative weight per km² with area weighting) needing helicopter rescue. */
  rescueShare: number[]
  /** P(medical care) of a person from each class. */
  medical: number[]
  weighting: 'population' | 'area'
  /** Total demand with area weighting. */
  areaPeople: number
  sites: number
  release: 'start' | 'arrival'
  /** Minutes after first wave arrival before pickup is possible, with release 'arrival'. */
  accessDelayMinutes: number
}
export const defaultDemand = (): DemandAssumptions => ({
  thresholds: [3, 6, 15], rescueShare: [.005, .01, .02, .03], medical: [.05, .1, .2, .3],
  weighting: 'population', areaPeople: 500, sites: 30, release: 'arrival', accessDelayMinutes: 0,
})
export type HazardReference = { layer: string; name: string; assumptions: DemandAssumptions }

export interface Profile {
  id: string
  name: string
  knots: number
  rangeNm: number
  capacity: number
  reserve: number
  prep: number
  pickup: number
  unload: number
  refuel: number
  /** May carry people who need medical care. Default true. Not a certification claim. */
  medical?: boolean
}

export interface Medical extends Probabilities {
  careKnown: 'triage' | 'pickup'
  direct: boolean
  transfer: 'helicopter' | 'abstract'
  shelterMove: 'none' | 'helicopter' | 'abstract'
  abstractMinutes: number
  triageMinutes: number
  care1Minutes: number
  care2Minutes: number
}

export interface Priority { rescue: number; medical: number; advanced: number; shelter: number; waitingPerHour: number }

export interface Generator {
  origins: number
  population: number
  distribution: Distribution
  bases: number
  fuel: number
  reception: number
  shelters: number
  care1: number
  care2: number
  capacity: 'unlimited' | 'limited'
  fleet: Unit[]
}

export interface Scenario {
  name: string
  bounds: Bounds
  locations: Location[]
  profiles: Profile[]
  medical: Medical
  priority: Priority
  generator: Generator
  /** Present when the rescue origins were generated from a hazard layer. */
  hazard?: HazardReference
  settings: {
    scenarioSeed: number; seed: number; grid: number; coverageRuns: number; operationRuns: number
    horizon: number; policy: Policy; compare: boolean; speedMin: number; speedMax: number
    delayMin: number; delayMax: number
    coverageMethod: CoverageMethod; coverageTarget: CoverageTarget; threshold: number
  }
}

export const isAvailable = (location: Location) => location.available !== false
export const hasFuel = (location: Location) => isAvailable(location) &&
  (location.kind === 'fuel' || (location.kind !== 'rescue' && location.refuel))
export const servicesOf = (location: Location): readonly Service[] =>
  location.kind === 'rescue' ? [] : location.services ?? (location.kind === 'destination' ? ['reception'] : [])
export const provides = (location: Location, service: Service) => isAvailable(location) && servicesOf(location).includes(service)
export const unitsOf = (location: Location): Unit[] => location.kind !== 'base' ? [] : [
  { profile: location.profile, count: location.aircraft, role: location.role ?? 'general' }, ...(location.extra ?? []),
]
export const hasMedicalDemand = (scenario: Scenario) => scenario.locations.some(site =>
  site.kind === 'rescue' && site.people > 0 && (site.demand?.medical ?? scenario.medical.medical) > 0)
export const totalPeople = (scenario: Scenario) => scenario.locations.reduce((sum, item) => sum + (item.kind === 'rescue' ? item.people : 0), 0)
export const totalAircraft = (scenario: Scenario) => scenario.locations.reduce((sum, item) =>
  sum + (isAvailable(item) ? unitsOf(item).reduce((units, unit) => units + unit.count, 0) : 0), 0)

export const byId = <T extends { id: string }>(a: T, b: T) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
export const NM_KM = 1.852
export const flightMinutes = (km: number, knots: number) => 60 * km / (knots * NM_KM)
export const km = (a: Point, b: Point) => {
  const rad = Math.PI / 180
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2
  return 12742.0176 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function seedFor(seed: number, ...keys: (number | string)[]) {
  let hash = seed >>> 0
  for (const key of keys) {
    const value = String(key)
    hash = Math.imul(hash ^ value.length, 0x9e3779b1)
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  }
  return hash >>> 0
}

export function rng(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let x = Math.imul(state ^ state >>> 15, 1 | state)
    x ^= x + Math.imul(x ^ x >>> 7, 61 | x)
    return ((x ^ x >>> 14) >>> 0) / 4294967296
  }
}

export const profiles: Profile[] = [
  { id: 'light', name: 'Generic light', knots: 115, rangeNm: 170, capacity: 3, reserve: .2, prep: 4, pickup: 5, unload: 4, refuel: 12 },
  { id: 'medium', name: 'Generic medium', knots: 130, rangeNm: 245, capacity: 6, reserve: .2, prep: 5, pickup: 7, unload: 5, refuel: 15 },
  { id: 'heavy', name: 'Generic heavy', knots: 145, rangeNm: 350, capacity: 12, reserve: .2, prep: 7, pickup: 8, unload: 7, refuel: 20 },
  { id: 'hh60', name: 'HH-60J thesis example', knots: 140, rangeNm: 300, capacity: 6, reserve: .2, prep: 5, pickup: 7, unload: 5, refuel: 15 },
]

/** All probabilities and durations here are illustrative assumptions, not medical estimates. */
export const defaultMedical = (): Medical => ({
  medical: 0, higher: 0, escalate: 0, careKnown: 'triage', direct: false, transfer: 'helicopter',
  shelterMove: 'none', abstractMinutes: 60, triageMinutes: 5, care1Minutes: 90, care2Minutes: 240,
})
export const defaultPriority = (): Priority => ({ rescue: 3, medical: 2, advanced: 1, shelter: 1, waitingPerHour: 0 })
export const defaultGenerator = (origins = 5): Generator => ({
  origins, population: origins * 11, distribution: 'central', bases: 2, fuel: 1, reception: 1, shelters: 0, care1: 0, care2: 0,
  capacity: 'unlimited', fleet: [{ profile: 'medium', count: 2, role: 'general' }],
})
export const defaultSettings = (): Scenario['settings'] => ({
  scenarioSeed: 2025, seed: 3701, grid: 25, coverageRuns: 100, operationRuns: 100, horizon: 360,
  policy: 'earliest', compare: false, speedMin: .8, speedMax: 1.2, delayMin: 0, delayMax: 10,
  coverageMethod: 'dispatch', coverageTarget: 'reception', threshold: 60,
})

export const makeLocation = (id: string, name: string, kind: Kind, lat: number, lon: number, opts: Partial<Location> = {}): Location =>
  ({ id, name, kind, lat, lon, aircraft: 0, people: 0, refuel: false, profile: 'medium', ...opts })

export { generateDemo, preset } from './presets'
