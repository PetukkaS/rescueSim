/**
 * Multimodal rescue after a Cascadia tsunami in the Grays Harbor area, on the bundled Washington Geological Survey extract. The depth
 * timeline and the rescue demand are derived with documented assumptions (see model/hazard/dynamic.ts). Place names are real, every
 * deployment, asset and capacity is invented.
 */
import type { HazardLayer } from '../hazard'
import { buildHazardDemand, floodedWindows } from '../hazard/dynamic'
import type { HazardDemand, TimeModel } from '../hazard/dynamic'
import { autoRoads } from './scenarios'
import type { Asset, MmNode, MmScenario, Outage } from './types'
import { MM_SCHEMA } from './types'

const node = (id: string, name: string, lat: number, lon: number, kind: MmNode['kind'], modes: MmNode['modes'], o: Partial<MmNode> = {}): MmNode => ({ id, name, lat, lon, kind, modes, reception: false, transfer: false, ...o })
const heli = (id: string, name: string, base: string, aircraft: string, capacity: number, stretchers: number): Asset => ({ id, name, mode: 'air', kind: 'helicopter', base, capacity, stretchers, aircraft, loadMinutes: 0, loadPerPerson: 0, turnaroundMinutes: 20 })
const wheels = (id: string, name: string, base: string, kind: string, capacity: number, stretchers: number): Asset => ({ id, name, mode: 'road', kind, base, capacity, stretchers, loadMinutes: 4, loadPerPerson: kind === 'bus' ? .25 : 1, turnaroundMinutes: 15 })

export function cascadiaNodes(): MmNode[] {
  return [
    node('oly-heli', 'Olympia helicopter base (fictional)', 47.0, -122.9, 'base', ['air', 'road'], { refuel: true }),
    node('elma-heli', 'Elma helicopter base (fictional)', 47.0, -123.41, 'base', ['air', 'road'], { refuel: true }),
    node('oly-hosp', 'Olympia hospital', 47.04, -122.9, 'hospital', ['air', 'road'], { reception: true, intakeLimit: 400, unloadMinutes: 8 }),
    node('abd-hosp', 'Aberdeen hospital', 46.98, -123.82, 'hospital', ['air', 'road'], { reception: true, intakeLimit: 150, unloadMinutes: 8 }),
    node('mont-shelter', 'Montesano shelter (high ground)', 46.98, -123.6, 'shelter', ['air', 'road'], { reception: true, transfer: true, intakeLimit: 3000, unloadMinutes: 5 }),
    node('elma-shelter', 'Elma shelter (high ground)', 47.0, -123.4, 'shelter', ['air', 'road'], { reception: true, transfer: true, intakeLimit: 3000, unloadMinutes: 5 }),
    node('hoq', 'Hoquiam', 46.98, -123.89, 'junction', ['road']), node('abd', 'Aberdeen centre', 46.975, -123.815, 'junction', ['road']), node('cos', 'Cosmopolis', 46.95, -123.78, 'junction', ['road']),
    node('west', 'Westport', 46.89, -124.1, 'junction', ['road']), node('oce', 'Ocean Shores', 46.97, -124.15, 'junction', ['road']), node('sbend', 'South Bend', 46.67, -123.8, 'junction', ['road']),
    node('ray', 'Raymond', 46.68, -123.73, 'junction', ['road']), node('mont', 'Montesano centre', 46.98, -123.6, 'junction', ['road']), node('cent', 'Central Park', 46.93, -123.65, 'junction', ['road']),
  ]
}

/** Closures and outages derived from the hazard: a node or link is closed while 0.3 m or more of water lies on it. */
export function hazardOutages(h: HazardDemand, nodes: MmNode[], links: MmScenario['links'], horizon: number, thresholdM = .3): Outage[] {
  const out: Outage[] = []
  for (const n of nodes) for (const w of floodedWindows(h, n, n, horizon, thresholdM)) out.push({ id: 'flood-' + n.id + '-' + w.from, label: n.name + ' under water', target: 'node', ref: n.id, from: w.from, to: w.to, cause: 'flooding' })
  const byId = new Map(nodes.map(n => [n.id, n]))
  for (const l of links) for (const w of floodedWindows(h, byId.get(l.a)!, byId.get(l.b)!, horizon, thresholdM, { stepKm: 1.5, stepMin: 15 })) out.push({ id: 'flood-' + l.id + '-' + w.from, label: 'Road ' + l.a + ' to ' + l.b + ' under water', target: 'link', ref: l.id, from: w.from, to: w.to, cause: 'flooding' })
  return out
}

export interface CascadiaOptions { id?: string; name?: string; model?: Partial<TimeModel>; trappedShare?: number; thresholdM?: number; delayMean?: number }
export function cascadiaMultimodal(layer: HazardLayer, land: [number, number][][], opts: CascadiaOptions = {}): MmScenario {
  const coast = land.flatMap(r => r.map(([lat, lon]) => ({ lat, lon }))).filter(p => p.lat > layer.bounds.south - .4 && p.lat < layer.bounds.north + .4 && p.lon > layer.bounds.west - .4 && p.lon < layer.bounds.east + .4)
  const hazard = buildHazardDemand(layer, coast, { trappedShare: opts.trappedShare ?? .01, model: opts.model, delayMean: opts.delayMean, regionOf: p => p.lat > 46.9 ? 'C' : 'S' })
  const nodes = cascadiaNodes()
  const assets: Asset[] = [
    heli('H1', 'Helicopter O1 (medium)', 'oly-heli', 'aw139', 12, 4), heli('H2', 'Helicopter O2 (medium)', 'oly-heli', 'aw139', 12, 4), heli('H3', 'Helicopter O3 (medium)', 'oly-heli', 'aw139', 12, 4),
    heli('H4', 'Helicopter E1 (light)', 'elma-heli', 'h145', 6, 2), heli('H5', 'Helicopter E2 (light)', 'elma-heli', 'h145', 6, 2),
    ...[1, 2, 3, 4, 5].map(i => wheels('A' + i, 'Ambulance A' + i, 'abd-hosp', 'ambulance', 4, 2)), ...[6, 7, 8].map(i => wheels('A' + i, 'Ambulance M' + (i - 5), 'mont-shelter', 'ambulance', 4, 2)),
    ...[1, 2, 3, 4].map(i => wheels('B' + i, 'Bus M' + i, 'mont-shelter', 'bus', 40, 4)), ...[5, 6, 7, 8].map(i => wheels('B' + i, 'Bus E' + (i - 4), 'elma-shelter', 'bus', 40, 4)),
  ]
  const links = autoRoads(nodes, [nodes.map(n => n.id)], 3, 80, 1.3)
  const horizon = 48 * 60
  const outages = hazardOutages(hazard, nodes, links, horizon, opts.thresholdM ?? .3)
  return {
    schema: MM_SCHEMA, kind: 'multimodal', id: opts.id ?? 'cascadia-multimodal', name: opts.name ?? 'Cascadia tsunami, Grays Harbor: multimodal rescue', fictional: true,
    description: 'A magnitude 9.0 Cascadia earthquake tsunami floods Grays Harbor county. Water depth follows a derived timeline from the survey maximum depths and first-arrival times; people trapped in the flooded blocks call for rescue; roads and hospitals close as the water reaches them. Helicopters from Olympia and Elma and ground vehicles from the high ground work in chains.',
    bounds: { south: 46.6, north: 47.2, west: -124.35, east: -122.8 },
    nodes, assets, links, land: land.map((ring, i) => ({ id: 'land-' + i, name: 'Coastline ' + i, ring })), landSource: 'Natural Earth 10 m land (public domain), simplified', incidents: [], hazard, outages,
    environment: { epoch: '2026-01-15T05:00:00Z', base: { windFromDeg: 220, windKnots: 14, visibilityKm: 8, temperatureC: 6, ceilingFt: 2500, seaState: 4, currentToDeg: 0, currentKnots: 0 }, baseSource: { kind: 'synthetic', note: 'Invented winter night.' } } as MmScenario['environment'],
    horizonMinutes: horizon, policy: 'earliest-completion', seeds: { scenario: 9101, simulation: 9102, policy: 9103 }, seaMarginKm: .5, accessKmh: 25, accessMaxKm: 25, jitter: .1,
    assumptions: [
      'Hazard: ' + hazard.note,
      'Wave arrival inland is the inverse-distance interpolation of the four survey first-arrival points plus distance from the nearest coastline vertex at ' + hazard.timeModel.inlandKmh + ' km/h. Depth rises over ' + hazard.timeModel.riseMin + ' min, holds ' + hazard.timeModel.holdMin + ' min, recedes over ' + hazard.timeModel.recedeMin + ' min to ' + Math.round(hazard.timeModel.residual * 100) + '% standing water. Depths above ' + hazard.timeModel.capFt + ' ft are capped (the bundled grid has isolated larger values).',
      'Demand: ' + (hazard.trappedShare * 100) + '% of the residents of flooded blocks (0.3 m or deeper) need external rescue, in groups of up to ' + hazard.groupMax + ', calling after an exponential delay (mean ' + hazard.delayMean + ' min). The share is a stand-in for people who cannot self-evacuate; it is not an estimate of casualties.',
      'Closures: a road or site closes while 0.3 m or more of water lies on it, checked every 10 to 15 minutes along straight lines between nodes. Roads are straight links with a 1.3 detour factor, not a road map.',
      'The earthquake itself (damaged roads and bridges, power, communications) is not modelled; add outages by hand to test such losses.',
      'All assets, bases, hospitals and capacities are invented. Place names are real towns used as locations only.',
    ],
  }
}
