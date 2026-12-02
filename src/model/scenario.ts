export const ENGINE = '0.1.0'
export const SCHEMA = 1
export const LIMITS = { aircraft: 16, sites: 30, people: 1200, fuel: 8, destinations: 8, objects: 48, cells: 1600, trials: 200_000, operationTrials: 200, operationWork: 100_000 }
export type Point = { lat: number; lon: number }
export type Bounds = { south: number; north: number; west: number; east: number }
export type Kind = 'base' | 'fuel' | 'rescue' | 'destination'
export type Policy = 'earliest' | 'random'
export type Mode = 'coverage' | 'operation'

export interface Location extends Point {
  id: string
  name: string
  kind: Kind
  refuel: boolean
  aircraft: number
  profile: string
  people: number
}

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
}

export interface Scenario {
  name: string
  bounds: Bounds
  locations: Location[]
  profiles: Profile[]
  settings: {
    scenarioSeed: number; seed: number; grid: number; coverageRuns: number; operationRuns: number
    horizon: number; policy: Policy; compare: boolean; speedMin: number; speedMax: number
    delayMin: number; delayMax: number; complexity: number
  }
}

export const hasFuel = (location: Location) => location.kind === 'fuel' || (location.kind === 'base' && location.refuel)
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

export const makeLocation = (id: string, name: string, kind: Kind, lat: number, lon: number, opts: Partial<Location> = {}): Location =>
  ({ id, name, kind, lat, lon, aircraft: 0, people: 0, refuel: false, profile: 'medium', ...opts })

export function preset(which: 'finland' | 'cascadia'): Scenario {
  const finland = which === 'finland'
  const locations = finland ? [
    makeLocation('b1', 'West operating base', 'base', 61.421, 23.604, { aircraft: 2, refuel: true }),
    makeLocation('b2', 'East operating base', 'base', 61.455, 24.066, { aircraft: 1, profile: 'light' }),
    makeLocation('f1', 'North fuel staging', 'fuel', 61.632, 23.863),
    makeLocation('r1', 'North shore group', 'rescue', 61.578, 23.747, { people: 18 }),
    makeLocation('r2', 'West flood group', 'rescue', 61.474, 23.454, { people: 12 }),
    makeLocation('r3', 'East flood group', 'rescue', 61.521, 24.017, { people: 15 }),
    makeLocation('d1', 'South evacuation center', 'destination', 61.374, 23.812),
    makeLocation('d2', 'East evacuation center', 'destination', 61.592, 24.223),
  ] : [
    makeLocation('b1', 'Coast Guard station (historical model)', 'base', 48.140266, -123.408329, { aircraft: 2, refuel: true, profile: 'hh60' }),
    makeLocation('b2', 'National Guard base (historical model)', 'base', 46.977662, -123.664303, { aircraft: 1, profile: 'hh60' }),
    makeLocation('f1', 'Local staging (fictional)', 'fuel', 47.058, -123.891),
    makeLocation('r1', 'Coastal group A (synthetic)', 'rescue', 46.9, -124.07, { people: 18 }),
    makeLocation('r2', 'Coastal group B (synthetic)', 'rescue', 47.018, -124.128, { people: 15 }),
    makeLocation('r3', 'Coastal group C (synthetic)', 'rescue', 46.704, -123.984, { people: 12 }),
    makeLocation('d1', 'Tacoma (historical model)', 'destination', 47.259506, -122.451998),
    makeLocation('d2', 'Inland evacuation center (fictional)', 'destination', 46.97, -123.64),
  ]
  return {
    name: finland ? 'Finland flood rescue' : 'Cascadia tsunami rescue',
    bounds: finland ? { south: 61.36, north: 61.65, west: 23.4, east: 24.28 } :
      { south: 46.644157, north: 47.099357, west: -124.279615, east: -123.728191 },
    locations, profiles: profiles.map(profile => ({ ...profile })),
    settings: { scenarioSeed: 2025, seed: 3701, grid: 25, coverageRuns: 100, operationRuns: 100, horizon: 360,
      policy: 'earliest', compare: false, speedMin: .8, speedMax: 1.2, delayMin: 0, delayMax: 10, complexity: 5 },
  }
}

export function generateDemo(scenario: Scenario): Scenario {
  const { bounds, settings } = scenario
  const random = rng(seedFor(settings.scenarioSeed, 'demo'))
  const point = (y: number, x: number) => ({
    lat: bounds.south + y * (bounds.north - bounds.south),
    lon: bounds.west + x * (bounds.east - bounds.west),
  })
  const object = (id: string, name: string, kind: Kind, where: Point, fields: Partial<Location> = {}) =>
    makeLocation(id, name, kind, where.lat, where.lon, { profile: scenario.profiles[0].id, ...fields })
  return { ...scenario, name: 'Seeded synthetic rescue', locations: [
    object('base', 'Synthetic operating base', 'base', point(.5, .5), { aircraft: Math.min(4, 1 + Math.floor(settings.complexity / 3)), refuel: true }),
    object('destination', 'Synthetic evacuation center', 'destination', point(.54, .53)),
    object('fuel', 'Synthetic fuel staging', 'fuel', point(.46, .47)),
    ...Array.from({ length: settings.complexity }, (_, index) =>
      object('site-' + index, 'Synthetic rescue site ' + (index + 1), 'rescue', point(.35 + .3 * random(), .35 + .3 * random()), { people: 4 + Math.floor(random() * 15) })),
  ] }
}
