import { defaultGenerator, defaultMedical, defaultPriority, defaultSettings, LIMITS, makeLocation, profiles, rng, seedFor } from './scenario'
import type { Capacity, Kind, Location, Point, Scenario, Service, Unit } from './scenario'

export const PRESETS = {
  finland: 'Finland flood rescue',
  cascadia: 'Cascadia tsunami rescue',
  'finland-medical': 'Finland flood, multi-stage',
  'cascadia-medical': 'Cascadia tsunami, multi-stage',
  'cascadia-thesis': 'Cascadia thesis bases',
} as const
export type PresetId = keyof typeof PRESETS
export const presetDescriptions: Record<PresetId, string> = {
  finland: 'Single-stage evacuation of three groups. Fictional.',
  cascadia: 'Single-stage coastal evacuation inspired by the thesis case.',
  'finland-medical': 'Reception, shelters, two care levels and mixed fleet roles. Fictional.',
  'cascadia-medical': 'Multi-stage rescue with limited beds. Operational assumptions are fictional.',
  'cascadia-thesis': 'The six Appendix B bases with the corrected random-origin baseline.',
}

const base = (name: string, bounds: Scenario['bounds'], locations: Location[]): Scenario => ({
  name, bounds, locations, profiles: profiles.map(profile => ({ ...profile })),
  medical: defaultMedical(), priority: defaultPriority(), generator: defaultGenerator(), settings: defaultSettings(),
})

const finlandBounds = { south: 61.36, north: 61.65, west: 23.4, east: 24.28 }
const cascadiaBounds = { south: 46.644157, north: 47.099357, west: -124.279615, east: -123.728191 }

function finland() {
  return base('Finland flood rescue', { ...finlandBounds }, [
    makeLocation('b1', 'West operating base', 'base', 61.421, 23.604, { aircraft: 2, refuel: true }),
    makeLocation('b2', 'East operating base', 'base', 61.455, 24.066, { aircraft: 1, profile: 'light' }),
    makeLocation('f1', 'North fuel staging', 'fuel', 61.632, 23.863),
    makeLocation('r1', 'North shore group', 'rescue', 61.578, 23.747, { people: 18 }),
    makeLocation('r2', 'West flood group', 'rescue', 61.474, 23.454, { people: 12 }),
    makeLocation('r3', 'East flood group', 'rescue', 61.521, 24.017, { people: 15 }),
    makeLocation('d1', 'South evacuation center', 'destination', 61.374, 23.812),
    makeLocation('d2', 'East evacuation center', 'destination', 61.592, 24.223),
  ])
}

function cascadia() {
  return base('Cascadia tsunami rescue', { ...cascadiaBounds }, [
    makeLocation('b1', 'Coast Guard station (historical model)', 'base', 48.140266, -123.408329, { aircraft: 2, refuel: true, profile: 'hh60' }),
    makeLocation('b2', 'National Guard base (historical model)', 'base', 46.977662, -123.664303, { aircraft: 1, profile: 'hh60' }),
    makeLocation('f1', 'Local staging (fictional)', 'fuel', 47.058, -123.891),
    makeLocation('r1', 'Coastal group A (synthetic)', 'rescue', 46.9, -124.07, { people: 18 }),
    makeLocation('r2', 'Coastal group B (synthetic)', 'rescue', 47.018, -124.128, { people: 15 }),
    makeLocation('r3', 'Coastal group C (synthetic)', 'rescue', 46.704, -123.984, { people: 12 }),
    makeLocation('d1', 'Tacoma (historical model)', 'destination', 47.259506, -122.451998),
    makeLocation('d2', 'Inland evacuation center (fictional)', 'destination', 46.97, -123.64),
  ])
}

const place = (id: string, name: string, lat: number, lon: number, services: Service[], capacity?: Capacity, extra: Partial<Location> = {}) =>
  makeLocation(id, name, 'destination', lat, lon, { services, ...(capacity ? { capacity } : {}), ...extra })

function multiStage(scenario: Scenario) {
  Object.assign(scenario.medical, { medical: .25, higher: .3, escalate: .2, shelterMove: 'helicopter', careKnown: 'triage' })
  scenario.settings.horizon = 720
  scenario.settings.operationRuns = 50
  return scenario
}

function finlandMedical() {
  const scenario = multiStage(finland())
  scenario.name = 'Finland flood, multi-stage (fictional)'
  scenario.locations = [
    makeLocation('b1', 'West base (fictional)', 'base', 61.421, 23.604, { aircraft: 2, refuel: true, role: 'general', extra: [{ profile: 'heavy', count: 1, role: 'rescue' }] }),
    makeLocation('b2', 'East base (fictional)', 'base', 61.455, 24.066, { aircraft: 1, refuel: true, profile: 'light', role: 'medevac' }),
    makeLocation('f1', 'North fuel staging (fictional)', 'fuel', 61.632, 23.863),
    makeLocation('r1', 'North shore group', 'rescue', 61.578, 23.747, { people: 18 }),
    makeLocation('r2', 'West flood group', 'rescue', 61.474, 23.454, { people: 12 }),
    makeLocation('r3', 'East flood group', 'rescue', 61.521, 24.017, { people: 15, demand: { medical: .4 } }),
    makeLocation('r4', 'Island group', 'rescue', 61.55, 23.61, { people: 9 }),
    place('d1', 'South reception school (fictional)', 61.5, 23.82, ['reception'], { reception: 30 }, { pads: 2, triageStations: 4 }),
    place('d2', 'East reception hall (fictional)', 61.592, 24.223, ['reception', 'shelter'], { reception: 20, shelter: 12 }, { pads: 1, triageStations: 2 }),
    place('s1', 'South shelter (fictional)', 61.374, 23.812, ['shelter'], { shelter: 60 }),
    place('h1', 'District clinic (fictional)', 61.47, 23.9, ['care1'], { care1: 8 }, { pads: 1 }),
    place('h2', 'Regional hospital (fictional)', 61.39, 23.66, ['care1', 'care2'], { care1: 4, care2: 6 }, { pads: 2 }),
  ]
  return scenario
}

function cascadiaMedical() {
  const scenario = multiStage(cascadia())
  scenario.name = 'Cascadia tsunami, multi-stage (fictional operations)'
  scenario.locations = [
    makeLocation('b1', 'Northern air station (fictional use)', 'base', 48.140266, -123.408329, { aircraft: 2, refuel: true, profile: 'hh60', role: 'rescue' }),
    makeLocation('b2', 'Local air base (fictional use)', 'base', 46.977662, -123.664303, { aircraft: 2, refuel: true, profile: 'hh60', role: 'general', extra: [{ profile: 'heavy', count: 1, role: 'rescue' }] }),
    makeLocation('b3', 'Medevac detachment (fictional)', 'base', 46.97, -123.82, { aircraft: 2, refuel: true, role: 'medevac' }),
    makeLocation('f1', 'Local staging (fictional)', 'fuel', 47.058, -123.891),
    makeLocation('r1', 'Coastal group A (synthetic)', 'rescue', 46.9, -124.07, { people: 24 }),
    makeLocation('r2', 'Coastal group B (synthetic)', 'rescue', 47.018, -124.128, { people: 18 }),
    makeLocation('r3', 'Coastal group C (synthetic)', 'rescue', 46.704, -123.984, { people: 15 }),
    makeLocation('r4', 'Coastal group D (synthetic)', 'rescue', 46.86, -123.96, { people: 12, demand: { medical: .45 } }),
    place('d1', 'Hilltop reception (fictional)', 46.97, -123.94, ['reception'], { reception: 40 }, { pads: 2, triageStations: 4 }),
    place('d2', 'Inland reception (fictional)', 46.76, -123.76, ['reception'], { reception: 30 }, { pads: 2, triageStations: 3 }),
    place('s1', 'Inland shelter (fictional)', 46.97, -123.52, ['shelter'], { shelter: 80 }),
    place('h1', 'Field clinic (fictional)', 46.99, -123.74, ['care1'], { care1: 10 }, { pads: 1 }),
    place('h2', 'Advanced care center (fictional)', 47.04, -122.9, ['care2', 'care1'], { care1: 4, care2: 8 }, { pads: 2 }),
  ]
  return scenario
}

function cascadiaThesis() {
  const scenario = base('Cascadia thesis bases', { ...cascadiaBounds }, [
    makeLocation('t1', 'WA Army National Guard (historical)', 'base', 46.977662, -123.664303, { profile: 'hh60' }),
    makeLocation('t2', 'US Coast Guard Air Station (historical)', 'base', 48.140266, -123.408329, { profile: 'hh60', refuel: true, aircraft: 1 }),
    makeLocation('t3', 'MultiCare Tacoma (historical)', 'base', 47.259506, -122.451998, { profile: 'hh60' }),
    makeLocation('t4', 'McChord AFB (historical)', 'base', 47.125121, -122.481083, { profile: 'hh60', refuel: true }),
    makeLocation('t5', 'OHSU Hospital (historical)', 'base', 45.49781, -122.685151, { profile: 'hh60' }),
    makeLocation('t6', 'Portland International Airport (historical)', 'base', 45.582467, -122.597842, { profile: 'hh60', refuel: true }),
  ])
  scenario.settings.coverageMethod = 'thesis-corrected'
  scenario.settings.coverageRuns = 1000
  return scenario
}

const builders: Record<PresetId, () => Scenario> = {
  finland, cascadia, 'finland-medical': finlandMedical, 'cascadia-medical': cascadiaMedical, 'cascadia-thesis': cascadiaThesis,
}
export const preset = (which: PresetId): Scenario => builders[which]()

/** Whole numbers that sum to `total`, at least one each when possible (largest remainder). */
function allocate(total: number, weights: number[]) {
  const minimum = total >= weights.length ? 1 : 0
  const rest = total - minimum * weights.length
  const sum = weights.reduce((a, b) => a + b, 0)
  const shares = weights.map(weight => rest * weight / sum)
  const result = shares.map(share => minimum + Math.floor(share))
  let left = total - result.reduce((a, b) => a + b, 0)
  const order = shares.map((share, i) => ({ i, part: share % 1 })).sort((a, b) => b.part - a.part || a.i - b.i)
  for (let k = 0; left > 0; k++, left--) result[order[k % order.length].i]++
  return result
}

/** Synthetic scenario from the generator settings and scenario seed. Facilities are not real infrastructure. */
export function generateDemo(scenario: Scenario): Scenario {
  const { bounds, settings, generator, medical } = scenario
  const requested = generator.fleet.reduce((sum, unit) => sum + unit.count, 0)
  if (requested > LIMITS.aircraft) throw new Error('The synthetic fleet is limited to ' + LIMITS.aircraft.toLocaleString('en-US') + ' aircraft.')
  const random = rng(seedFor(settings.scenarioSeed, 'demo'))
  const at = (y: number, x: number): Point => ({
    lat: bounds.south + y * (bounds.north - bounds.south),
    lon: bounds.west + x * (bounds.east - bounds.west),
  })
  const between = (low: number, high: number) => low + (high - low) * random()
  const object = (id: string, name: string, kind: Kind, where: Point, fields: Partial<Location> = {}) =>
    makeLocation(id, name, kind, where.lat, where.lon, { profile: scenario.profiles[0].id, ...fields })
  const near = (low = .3, high = .7) => at(between(low, high), between(low, high))

  const clusters = Array.from({ length: 3 }, () => ({ y: between(.2, .8), x: between(.2, .8) }))
  const originPoint = () => {
    if (generator.distribution === 'uniform') return at(between(.05, .95), between(.05, .95))
    if (generator.distribution === 'central') return near(.35, .65)
    const cluster = clusters[Math.floor(random() * clusters.length)]
    return at(cluster.y + between(-.1, .1), cluster.x + between(-.1, .1))
  }
  const people = allocate(generator.population, Array.from({ length: generator.origins }, () => between(.5, 1.5)))
  const origins = people.map((count, i) => object('site-' + i, 'Synthetic rescue site ' + (i + 1), 'rescue', originPoint(), { people: count }))

  const fleet: Unit[][] = Array.from({ length: generator.bases }, () => [])
  let slot = 0
  for (const unit of generator.fleet) {
    for (let n = 0; n < unit.count; n++) {
      const groups = fleet[slot++ % Math.max(1, generator.bases)]
      if (!groups) continue
      const group = groups.find(item => item.profile === unit.profile && item.role === unit.role)
      if (group) group.count++
      else groups.push({ ...unit, count: 1 })
    }
  }
  const bases = fleet.map((groups, i) => {
    const [first, ...extra] = groups
    return object('base-' + i, 'Synthetic operating base ' + (i + 1), 'base', near(), {
      refuel: true, aircraft: first?.count ?? 0, profile: first?.profile ?? scenario.profiles[0].id,
      ...(first && first.role !== 'general' ? { role: first.role } : {}), ...(extra.length ? { extra } : {}),
    })
  })
  const limited = generator.capacity === 'limited'
  const share = (demand: number, count: number) => Math.max(2, Math.ceil(demand / count))
  const facility = (service: Service, label: string, count: number, demand: number) => Array.from({ length: count }, (_, i) =>
    object(service + '-' + i, 'Synthetic ' + label + ' ' + (i + 1), 'destination', near(.25, .75), {
      ...(service === 'reception' ? {} : { services: [service] }),
      ...(limited ? { capacity: { [service]: share(demand, count) }, pads: 2 } : {}),
    }))
  const care = generator.population * medical.medical
  return { ...scenario, name: 'Seeded synthetic rescue', hazard: undefined, locations: [
    ...bases,
    ...Array.from({ length: generator.fuel }, (_, i) => object('fuel-' + i, 'Synthetic fuel staging ' + (i + 1), 'fuel', near(.25, .75))),
    ...facility('reception', 'reception site', generator.reception, generator.population * .8),
    ...facility('shelter', 'shelter', generator.shelters, generator.population),
    ...facility('care1', 'lower-level care site', generator.care1, care * .6),
    ...facility('care2', 'higher-level care site', generator.care2, care * .5),
    ...origins,
  ] }
}
