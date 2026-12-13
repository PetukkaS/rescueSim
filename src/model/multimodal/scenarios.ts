/**
 * Shipped multimodal scenarios. Geography is real (Natural Earth coastline, public domain); every deployment, asset, capacity,
 * closure and incident is invented. Not a plan for any real organisation.
 */
import landBaltic from '../../../public/data/geo/land-baltic.json'
import { distanceKm } from '../geo'
import type { Category, DemandModel } from '../regional/types'
import type { Asset, Link, MmNode, MmScenario } from './types'
import { MM_SCHEMA } from './types'

export const BALTIC_LAND = { source: landBaltic.source + ' (' + landBaltic.licence + ')', rings: landBaltic.rings as [number, number][][], bbox: landBaltic.bbox }

/** Roads between road-mode nodes: each node links to its k nearest within a country group, at a detour over the straight distance. */
export function autoRoads(nodes: MmNode[], groups: string[][], k: number, speedKmh: number, detour: number): Link[] {
  const links = new Map<string, Link>()
  for (const g of groups) {
    const ns = g.map(id => nodes.find(n => n.id === id)!).filter(n => n.modes.includes('road'))
    for (const a of ns) {
      const near = ns.filter(b => b !== a).map(b => ({ b, d: distanceKm(a, b) })).sort((x, y) => x.d - y.d || (x.b.id < y.b.id ? -1 : 1)).slice(0, k)
      for (const { b, d } of near) { const id = [a.id, b.id].sort().join('~'); if (!links.has(id)) links.set(id, { id, a: a.id < b.id ? a.id : b.id, b: a.id < b.id ? b.id : a.id, km: Math.max(0.1, Math.round(d * detour * 10) / 10), speedKmh }) }
    }
  }
  return [...links.values()].sort((x, y) => x.id < y.id ? -1 : 1)
}

const node = (id: string, name: string, lat: number, lon: number, kind: MmNode['kind'], modes: MmNode['modes'], o: Partial<MmNode> = {}): MmNode => ({ id, name, lat, lon, kind, modes, reception: false, transfer: false, ...o })

const heli = (id: string, name: string, base: string, aircraft: string, capacity: number, stretchers: number): Asset => ({ id, name, mode: 'air', kind: 'helicopter', base, capacity, stretchers, aircraft, loadMinutes: 0, loadPerPerson: 0, turnaroundMinutes: 20 })
const boat = (id: string, name: string, base: string, kind: string, capacity: number, stretchers: number, speed: number, seaStateLimit: number, load: number, per: number): Asset =>
  ({ id, name, mode: 'sea', kind, base, capacity, stretchers, speed, seaStateLimit, loadMinutes: load, loadPerPerson: per, turnaroundMinutes: 30 })
const wheels = (id: string, name: string, base: string, kind: string, capacity: number, stretchers: number): Asset => ({ id, name, mode: 'road', kind, base, capacity, stretchers, loadMinutes: 4, loadPerPerson: kind === 'bus' ? .25 : 1, turnaroundMinutes: 15 })

const categories: Category[] = [
  { id: 'vessel', name: 'Small vessel in distress', share: .6, meanPeople: 4, maxPeople: 12, stretcherShare: .1, landing: 0, priority: 2, deadlineMinutes: 300 },
  { id: 'coastal', name: 'Coastal medical', share: .4, meanPeople: 2, maxPeople: 6, stretcherShare: .5, landing: .6, priority: 2, deadlineMinutes: 360 },
]
const demand = (perDay: number): DemandModel => ({ kind: 'poisson', utcOffsetHours: 2, perDay, hourly: Array(24).fill(1), weekday: Array(7).fill(1), monthly: Array(12).fill(1), surges: [], categories,
  centres: [{ lat: 59.9, lon: 24.3, weight: 3, sigmaKm: 25, region: 'G', offshore: true }, { lat: 60.1, lon: 24.9, weight: 2, sigmaKm: 12, region: 'F' }, { lat: 59.5, lon: 24.5, weight: 1.5, sigmaKm: 12, region: 'E' }, { lat: 59.75, lon: 23.1, weight: 1, sigmaKm: 20, region: 'G', offshore: true }] })

/** Gulf of Finland mass rescue with helicopters, vessels and ground transport. */
export function balticMultimodal(): MmScenario {
  const nodes: MmNode[] = [
    node('fin-heli', 'Malmi helicopter base (fictional)', 60.25, 25.05, 'base', ['air', 'road'], { refuel: true }),
    node('fin-hosp', 'Helsinki hospital', 60.19, 24.91, 'hospital', ['air', 'road'], { reception: true, intakeLimit: 120, unloadMinutes: 8 }),
    node('fin-shelter', 'Helsinki reception hall', 60.18, 24.83, 'shelter', ['road'], { reception: true, intakeLimit: 400, unloadMinutes: 4 }),
    node('fin-port', 'Helsinki harbour', 60.165, 24.97, 'port', ['sea', 'road'], { transfer: true, unloadMinutes: 6 }),
    node('fin-porkkala', 'Porkkala harbour', 59.98, 24.42, 'port', ['sea', 'road'], { transfer: true, unloadMinutes: 6 }),
    node('fin-hanko', 'Hanko harbour', 59.82, 22.95, 'port', ['sea', 'road'], { transfer: true, unloadMinutes: 6 }),
    node('fin-kotka', 'Kotka harbour', 60.46, 26.93, 'port', ['sea', 'road'], { transfer: true, unloadMinutes: 6 }),
    node('fin-kotka-hosp', 'Kotka hospital', 60.47, 26.95, 'hospital', ['air', 'road'], { reception: true, intakeLimit: 40, unloadMinutes: 8 }),
    node('est-heli', 'Tallinn helicopter base (fictional)', 59.41, 24.8, 'base', ['air', 'road'], { refuel: true }),
    node('est-hosp', 'Tallinn hospital', 59.43, 24.69, 'hospital', ['air', 'road'], { reception: true, intakeLimit: 100, unloadMinutes: 8 }),
    node('est-shelter', 'Tallinn reception hall', 59.42, 24.74, 'shelter', ['road'], { reception: true, intakeLimit: 400, unloadMinutes: 4 }),
    node('est-port', 'Tallinn harbour', 59.445, 24.775, 'port', ['sea', 'road'], { transfer: true, unloadMinutes: 6 }),
  ]
  const assets: Asset[] = [
    heli('H1', 'Helicopter F1 (medium)', 'fin-heli', 'aw139', 12, 4), heli('H2', 'Helicopter F2 (medium)', 'fin-heli', 'aw139', 12, 4), heli('H3', 'Helicopter F3 (light)', 'fin-heli', 'h145', 6, 2),
    heli('H4', 'Helicopter F4 (heavy)', 'fin-heli', 'aw189', 16, 6), heli('H5', 'Helicopter E1 (medium)', 'est-heli', 'aw139', 12, 4),
    boat('V1', 'Fast rescue boat F1', 'fin-port', 'rescue boat', 12, 2, 32, 5, 5, .5), boat('V2', 'Fast rescue boat F2', 'fin-port', 'rescue boat', 12, 2, 32, 5, 5, .5), boat('V3', 'Fast rescue boat F3', 'fin-hanko', 'rescue boat', 12, 2, 32, 5, 5, .5),
    boat('V4', 'Patrol vessel F1', 'fin-port', 'patrol vessel', 80, 10, 18, 6, 10, .3), boat('V5', 'Patrol vessel E1', 'est-port', 'patrol vessel', 80, 10, 18, 6, 10, .3),
    boat('V6', 'Passenger ship of opportunity', 'fin-port', 'passenger ship', 250, 20, 20, 6, 20, .2),
    wheels('A1', 'Ambulance F1', 'fin-port', 'ambulance', 4, 2), wheels('A2', 'Ambulance F2', 'fin-port', 'ambulance', 4, 2), wheels('A3', 'Ambulance F3', 'fin-hosp', 'ambulance', 4, 2), wheels('A4', 'Ambulance F4', 'fin-hosp', 'ambulance', 4, 2),
    wheels('B1', 'Bus F1', 'fin-port', 'bus', 40, 4), wheels('B2', 'Bus F2', 'fin-hosp', 'bus', 40, 4), wheels('A5', 'Ambulance E1', 'est-port', 'ambulance', 4, 2), wheels('A6', 'Ambulance E2', 'est-hosp', 'ambulance', 4, 2),
    wheels('A7', 'Ambulance E3', 'est-hosp', 'ambulance', 4, 2), wheels('B3', 'Bus E1', 'est-port', 'bus', 40, 4), wheels('A8', 'Ambulance K1', 'fin-kotka-hosp', 'ambulance', 4, 2),
  ]
  const links = autoRoads(nodes, [['fin-heli', 'fin-hosp', 'fin-shelter', 'fin-port', 'fin-porkkala', 'fin-hanko', 'fin-kotka', 'fin-kotka-hosp'], ['est-heli', 'est-hosp', 'est-shelter', 'est-port']], 3, 70, 1.3)
  return {
    schema: MM_SCHEMA, kind: 'multimodal', id: 'baltic-multimodal', name: 'Gulf of Finland multimodal mass rescue', fictional: true,
    description: 'A passenger ship casualty in the Gulf of Finland with 240 people, then background incidents. Helicopters, vessels, buses and ambulances from both shores work in chains: pick-up at sea, transfer at a harbour, delivery to a hospital or reception hall.',
    bounds: { south: 59.4, north: 60.6, west: 22.7, east: 27.0 },
    nodes, assets, links, land: BALTIC_LAND.rings.map((ring, i) => ({ id: 'land-' + i, name: 'Coastline ' + i, ring })), landSource: BALTIC_LAND.source,
    incidents: [
      { id: 'mass', minute: 30, lat: 59.85, lon: 24.75, people: 240, stretchers: 36, priority: 1, landing: false, category: 'vessel', region: 'G', name: 'Passenger ship fire', deadlineMinutes: 420 },
      { id: 'second', minute: 240, lat: 59.7, lon: 23.2, people: 18, stretchers: 4, priority: 2, landing: false, category: 'vessel', region: 'G', name: 'Sailing yachts in heavy seas', deadlineMinutes: 300 },
    ],
    demand: demand(3),
    environment: { epoch: '2026-11-20T06:00:00Z', base: { windFromDeg: 240, windKnots: 16, visibilityKm: 10, temperatureC: 4, ceilingFt: 2500, seaState: 3, currentToDeg: 90, currentKnots: .3 },
      keyframes: [{ minute: 360, patch: { windKnots: 28, seaState: 5 } }, { minute: 900, patch: { windKnots: 18, seaState: 3 } }], baseSource: { kind: 'synthetic', note: 'Invented storm approach.' } } as MmScenario['environment'],
    horizonMinutes: 24 * 60, policy: 'earliest-completion', seeds: { scenario: 7101, simulation: 7102, policy: 7103 }, seaMarginKm: .5, accessKmh: 30, accessMaxKm: 20, jitter: .1,
    assumptions: [
      'Coastlines are Natural Earth 10 m land simplified to about 1.2 km. Routes keep 0.5 km from the simplified coastline (a wider margin closes the Helsinki archipelago straits on this coarse data). Harbour approaches, depths, traffic separation and ice are not modelled.',
      'All assets, capacities, speeds, hospitals, intake limits and incidents are invented. Place names are real towns used as locations only.',
      'An asset returns to its base after every sortie. At most two assets work one trip. Persons may be delivered to any reception node; medical suitability of a hospital is not modelled.',
      'Vessels have no fuel model. Helicopters use the aircraft library profile with fuel, reserve and endurance checks per sortie.',
      'Weather is sampled at the start of each leg. Sea state limits apply to vessels; the aircraft envelope applies to helicopters.',
    ],
  }
}
