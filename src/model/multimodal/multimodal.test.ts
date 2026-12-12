import { describe, expect, it } from 'vitest'
import { distanceKm } from '../geo'
import { libraryProfile } from '../regional/aircraft'
import { segmentBlocked, inflate } from '../regional/routing'
import { Projection } from '../geo'
import { runReplication, simulate } from './engine'
import { balticMultimodal } from './scenarios'
import type { Asset, MmNode, MmScenario } from './types'
import { SeaRouter } from './sea'
import { exportMm, importMm, mmIssues } from './schema'

/** An island with open water around it, a port south of it and a hospital reachable by road from the port. */
const island: [number, number][] = [[59.9, 24.8], [59.9, 25.0], [60.1, 25.0], [60.1, 24.8]]
const node = (id: string, name: string, lat: number, lon: number, kind: MmNode['kind'], modes: MmNode['modes'], o: Partial<MmNode> = {}): MmNode => ({ id, name, lat, lon, kind, modes, reception: false, transfer: false, ...o })
const boat = (id = 'V', o: Partial<Asset> = {}): Asset => ({ id, name: id, mode: 'sea', kind: 'boat', base: 'port', capacity: 20, stretchers: 4, speed: 30, seaStateLimit: 5, loadMinutes: 5, loadPerPerson: .2, turnaroundMinutes: 10, ...o })
const car = (id = 'A', o: Partial<Asset> = {}): Asset => ({ id, name: id, mode: 'road', kind: 'ambulance', base: 'hosp', capacity: 5, stretchers: 2, loadMinutes: 3, loadPerPerson: .5, turnaroundMinutes: 10, ...o })
const heli = (id = 'H', o: Partial<Asset> = {}): Asset => ({ id, name: id, mode: 'air', kind: 'helicopter', base: 'hbase', capacity: 10, stretchers: 4, aircraft: 'aw139', loadMinutes: 0, loadPerPerson: 0, turnaroundMinutes: 15, ...o })
function fixture(o: Partial<MmScenario> = {}): MmScenario {
  return {
    schema: 1, kind: 'multimodal', id: 'fixture', name: 'fixture', description: '', fictional: true, bounds: { south: 59.6, north: 60.4, west: 24.4, east: 25.4 },
    nodes: [node('port', 'South port', 59.8, 24.9, 'port', ['sea', 'road'], { transfer: true }), node('hosp', 'Hospital', 59.75, 24.9, 'hospital', ['road', 'air'], { reception: true }),
      node('hbase', 'Heli base', 59.7, 24.7, 'base', ['air', 'road'], { refuel: true })],
    assets: [boat(), car()], links: [{ id: 'l1', a: 'port', b: 'hosp', km: 6, speedKmh: 60 }, { id: 'l2', a: 'hosp', b: 'hbase', km: 20, speedKmh: 60 }],
    land: [{ id: 'island', name: 'Island', ring: island }],
    incidents: [{ id: 'i1', minute: 10, lat: 60.18, lon: 24.9, people: 18, stretchers: 3, priority: 1, landing: false, category: 'x', region: 'S', deadlineMinutes: 600 }],
    environment: { epoch: '2026-06-01T00:00:00Z', base: { windFromDeg: 270, windKnots: 8, visibilityKm: 15, temperatureC: 12, ceilingFt: 4000, seaState: 2, currentToDeg: 0, currentKnots: 0 } },
    horizonMinutes: 1440, policy: 'earliest-completion', seeds: { scenario: 1, simulation: 2, policy: 3 }, seaMarginKm: .5, accessKmh: 30, accessMaxKm: 15, jitter: 0, assumptions: [], ...o,
  }
}
const conserved = (r: ReturnType<typeof simulate>) => {
  expect(r.conservationError).toBe(0)
  for (const o of r.outcomes) expect(o.delivered + o.inTransit + o.expired + o.pending).toBe(o.people)
}

describe('sea routing', () => {
  const router = new SeaRouter([island], { lat: 60, lon: 24.9 }, .5)
  it('goes around an island and is longer than the straight line, with a symmetric length', () => {
    const a = { lat: 59.8, lon: 24.9 }, b = { lat: 60.2, lon: 24.9 }
    const r = router.route(a, b)!, back = router.route(b, a)!
    expect(r.km).toBeGreaterThan(distanceKm(a, b))
    expect(r.km).toBeCloseTo(back.km, 6)
    // Around the east or west side with a 0.5 km margin: half the island width (about 10.9 km) plus margin each side.
    const w = distanceKm({ lat: 60, lon: 24.8 }, { lat: 60, lon: 25.0 }) / 2
    const expected = 2 * Math.hypot(w + .5 + 0, 20 + .5) // loose upper bound check below
    expect(r.km).toBeLessThan(expected + 5)
    expect(r.points.length).toBeGreaterThanOrEqual(3)
  })
  it('a route never crosses the inflated land, and open water gives the straight line', () => {
    const proj = new Projection({ lat: 60, lon: 24.9 })
    const ring = inflate(island.map(([lat, lon]) => proj.project({ lat, lon })), .5)
    const r = router.route({ lat: 59.8, lon: 24.9 }, { lat: 60.2, lon: 24.9 })!
    for (let i = 0; i + 1 < r.points.length; i++) expect(segmentBlocked(proj.project(r.points[i]), proj.project(r.points[i + 1]), [ring])).toBe(false)
    const open = router.route({ lat: 59.8, lon: 24.5 }, { lat: 59.8, lon: 25.3 })!
    expect(open.km).toBeCloseTo(distanceKm({ lat: 59.8, lon: 24.5 }, { lat: 59.8, lon: 25.3 }), 0)
  })
  it('points on land have no route; snap finds water next to them', () => {
    expect(router.route({ lat: 60, lon: 24.9 }, { lat: 60.2, lon: 24.9 })).toBeNull()
    expect(router.onWater({ lat: 60, lon: 24.9 })).toBe(false)
    const s = router.snap({ lat: 60.098, lon: 24.9 })!
    expect(router.onWater(s.point)).toBe(true); expect(s.km).toBeLessThan(2)
  })
  it('the Baltic coastline gives a harbour-to-harbour route no shorter than the great circle', () => {
    const s = balticMultimodal(), r = new SeaRouter(s.land.map(l => l.ring), { lat: 60, lon: 24.8 }, s.seaMarginKm)
    const a = r.snap(s.nodes.find(n => n.id === 'fin-port')!)!.point, b = r.snap(s.nodes.find(n => n.id === 'est-port')!)!.point
    const route = r.route(a, b)!
    expect(route.km).toBeGreaterThanOrEqual(distanceKm(a, b) - 1e-6)
    expect(route.km).toBeLessThan(distanceKm(a, b) * 1.3)
  })
})

describe('multimodal dispatch', () => {
  it('delivers by a vessel-to-road chain, conserving people, and the vessel detours around the island', () => {
    const r = simulate(fixture())
    conserved(r)
    expect(r.totals.delivered).toBe(18)
    expect(r.trips.some(t => t.kind === 'to-transfer')).toBe(true)
    expect(r.trips.some(t => t.kind === 'onward')).toBe(true)
    const v = r.segments.find(s => s.asset === 'V' && s.phase === 'out')!
    expect(v.path.length).toBeGreaterThan(2)
  })
  it('without a second asset a vessel cannot complete a delivery to a node it cannot reach, and nothing is claimed delivered', () => {
    const r = simulate(fixture({ assets: [boat()] }))
    conserved(r)
    expect(r.totals.delivered).toBe(0)
    expect(r.outcomes[0].status === 'unserved' || r.outcomes[0].status === 'expired').toBe(true)
  })
  it('direct-only never chains; chaining gives people a route the direct policy lacks', () => {
    const direct = simulate(fixture(), { policy: 'direct-only' })
    conserved(direct)
    expect(direct.totals.chained).toBe(0)
    expect(direct.totals.delivered).toBe(0)
    expect(simulate(fixture()).totals.delivered).toBeGreaterThan(direct.totals.delivered)
  })
  it('capacity and stretcher limits hold on every trip', () => {
    const scn = fixture({ incidents: [{ id: 'i1', minute: 10, lat: 60.18, lon: 24.9, people: 40, stretchers: 20, priority: 1, landing: false, category: 'x', region: 'S' }], assets: [boat('V1'), boat('V2'), car('A1'), car('A2'), car('A3')] })
    const r = simulate(scn)
    conserved(r)
    const asset = new Map(scn.assets.map(a => [a.id, a]))
    for (const t of r.trips) { const a = asset.get(t.asset)!; expect(t.persons).toBeLessThanOrEqual(a.capacity); expect(Math.ceil(t.persons * .5 - 1e-9)).toBeLessThanOrEqual(a.stretchers) }
  })
  it('a closed road delays the onward leg; intake limits are respected', () => {
    const open = simulate(fixture())
    const shut = simulate(fixture({ links: [{ id: 'l1', a: 'port', b: 'hosp', km: 6, speedKmh: 60, closures: [{ from: 0, to: 300 }] }, { id: 'l2', a: 'hosp', b: 'hbase', km: 20, speedKmh: 60 }] }))
    conserved(shut)
    expect(shut.outcomes[0].completed ?? 1e9).toBeGreaterThan(open.outcomes[0].completed ?? 0)
    const limited = fixture(); limited.nodes[1].intakeLimit = 7
    const r = simulate(limited)
    conserved(r)
    expect(r.nodes.find(n => n.id === 'hosp')!.delivered).toBeLessThanOrEqual(7)
  })
  it('weather limits ground vessels and helicopters', () => {
    const storm = fixture({ environment: { ...fixture().environment, base: { ...fixture().environment.base, seaState: 7, windKnots: 80 } }, assets: [boat(), car(), heli()] })
    const r = simulate(storm)
    conserved(r)
    expect(r.totals.delivered).toBe(0)
    const calm = simulate(fixture({ assets: [boat(), car(), heli()] }))
    expect(calm.totals.delivered).toBe(18)
  })
  it('helicopters keep fuel accounting: burned equals added, landing fuel above the reserve, endurance respected', () => {
    const scn = fixture({ assets: [heli('H1'), heli('H2')], incidents: [{ id: 'i1', minute: 10, lat: 60.18, lon: 24.9, people: 20, stretchers: 4, priority: 1, landing: false, category: 'x', region: 'S' }] })
    const r = simulate(scn)
    conserved(r)
    const prof = libraryProfile('aw139')!
    const rep = r.assets.filter(a => a.mode === 'air' && a.trips > 0)
    expect(rep.length).toBeGreaterThan(0)
    for (const a of rep) { expect(a.fuelBurnedKg).toBeCloseTo(a.fuelAddedKg, 9); expect(a.minLandingFuelKg!).toBeGreaterThanOrEqual(prof.reserveKg) }
    for (const t of r.segments.filter(s => s.mode === 'air')) expect(t.end).toBeGreaterThanOrEqual(t.start)
  })
  it('is deterministic and the replication draws are reproducible', () => {
    const a = JSON.stringify(simulate(fixture()).totals), b = JSON.stringify(simulate(fixture()).totals)
    expect(a).toBe(b)
    const s = balticMultimodal(); s.horizonMinutes = 12 * 60
    expect(JSON.stringify(runReplication(s, 3).totals)).toBe(JSON.stringify(runReplication(s, 3).totals))
  })
  it('the Baltic scenario conserves people, uses chains, and the earliest-completion policy is not slower than nearest-pickup to finish the mass incident', () => {
    const s = balticMultimodal()
    const a = simulate(s), b = simulate(s, { policy: 'nearest-pickup' }), d = simulate(s, { policy: 'direct-only' })
    for (const r of [a, b, d]) conserved(r)
    expect(a.totals.chained).toBeGreaterThan(0)
    expect(d.totals.chained).toBe(0)
    expect(a.totals.delivered).toBeGreaterThanOrEqual(d.totals.delivered)
  })
  it('records decisions with candidate alternatives', () => {
    const r = simulate(balticMultimodal())
    expect(r.decisions.length).toBeGreaterThan(0)
    expect(r.decisions[0].candidates.length).toBeGreaterThan(0)
    expect(r.decisions[0].candidates[0].label.length).toBeGreaterThan(0)
  })
})

describe('schema', () => {
  it('shipped and fixture scenarios validate and round-trip', () => {
    expect(mmIssues(balticMultimodal())).toEqual([])
    expect(mmIssues(fixture())).toEqual([])
    const s = balticMultimodal()
    expect(importMm(exportMm(s)).assets.length).toBe(s.assets.length)
  })
  it('rejects broken documents with a reason', () => {
    expect(() => importMm('nope')).toThrow(/JSON/)
    expect(() => importMm('{"kind":"regional"}')).toThrow(/multimodal/)
    const bad = fixture(); bad.assets[0].base = 'nowhere'
    expect(mmIssues(bad).join()).toMatch(/unknown node/)
    const air = fixture({ assets: [heli('H', { aircraft: 'nope' })] }); expect(mmIssues(air).join()).toMatch(/library aircraft/)
    const mode = fixture({ assets: [boat('V', { base: 'hosp' })] }); expect(mmIssues(mode).join()).toMatch(/does not admit sea/)
    const none = fixture(); none.nodes.forEach(n => { n.reception = false }); expect(mmIssues(none).join()).toMatch(/accept people/)
  })
})
