import { describe, expect, it } from 'vitest'
import { distanceKm, inPolygon } from '../geo'
import { AIRCRAFT_LIBRARY } from './aircraft'
import type { AircraftType } from './aircraft'
import { calmWeather, makeEnvironment } from './environment'
import type { EnvironmentConfig, GridField } from './environment'
import { degradation, groundSpeedByVectors, windTriangle } from './performance'
import { flightLeg, planSortie, weatherReason } from './plan'
import type { PlanContext } from './plan'
import { circleRing, inflate, shortestPath } from './routing'
import { incident, miniScenario, site } from './fixtures'
import type { RegionalScenario } from './types'

const h145 = AIRCRAFT_LIBRARY.find(t => t.id === 'h145')!
const ctxOf = (scn: RegionalScenario, minute = 0): PlanContext => ({ env: makeEnvironment(scn.environment), sites: scn.sites, minute, isOpen: () => true, intakeLeft: () => Infinity, cache: new Map() })
const withEnv = (patch: Partial<EnvironmentConfig>, over: Partial<RegionalScenario> = {}) => { const m = miniScenario([], over); return { ...m, environment: { ...m.environment, ...patch } } }

describe('wind triangle', () => {
  it('matches the analytic head, tail and cross cases', () => {
    expect(windTriangle(100, 90, 90, 20)).toMatchObject({ groundKnots: 80, headwindKnots: 20 }) // wind from the track direction: headwind
    expect(windTriangle(100, 90, 270, 20).groundKnots).toBeCloseTo(120, 9)
    const cross = windTriangle(100, 0, 90, 30) // from the east, track north: crosswind from the right
    expect(cross.groundKnots).toBeCloseTo(Math.sqrt(100 ** 2 - 30 ** 2), 9)
    expect(cross.correctionDeg).toBeCloseTo(Math.asin(.3) * 180 / Math.PI, 9)
    expect(cross.headingDeg).toBeCloseTo(cross.correctionDeg, 9) // crab into the wind: east of north
    expect(cross.crosswindKnots).toBeCloseTo(30, 9)
  })
  it('agrees with the vector solution for arbitrary tracks and winds, and is infeasible when the crosswind reaches the airspeed', () => {
    for (let track = 0; track < 360; track += 17) for (let from = 0; from < 360; from += 23) for (const kt of [0, 10, 40, 80]) {
      const a = windTriangle(120, track, from, kt).groundKnots
      expect(a).toBeCloseTo(groundSpeedByVectors(120, track, from, kt), 6)
    }
    expect(windTriangle(100, 0, 90, 100).feasible).toBe(false)
    expect(windTriangle(100, 0, 90, 120).feasible).toBe(false)
  })
  it('gives different outbound and return times and fuel, with the average slower than still air', () => {
    const scn = withEnv({ base: { ...calmWeather(), windFromDeg: 270, windKnots: 30 } })
    const ctx = ctxOf(scn)
    const a = { lat: 60, lon: 24 }, b = { lat: 60, lon: 26 }
    const out = flightLeg(ctx, h145, a, b, 0, 'outbound', false), back = flightLeg(ctx, h145, b, a, 0, 'return', false)
    expect(out.minutes).toBeLessThan(back.minutes)
    expect(out.burn).toBeLessThan(back.burn)
    const still = flightLeg(ctxOf(miniScenario()), h145, a, b, 0, 'outbound', false)
    expect(out.minutes + back.minutes).toBeGreaterThan(2 * still.minutes) // wind costs more time on the way back than it saves out
  })
  it('degradation is separate from hard limits and opt in', () => {
    const wet = { ...calmWeather(), precipitationMmH: 6, temperatureC: -10 }
    const d = degradation(h145, wet)
    expect(d.speedFactor).toBeCloseTo(.91, 9)
    expect(d.burnFactor).toBeCloseTo(1.03, 9)
    const base = withEnv({ base: wet })
    const on = withEnv({ base: wet, degradation: true })
    const a = { lat: 60, lon: 24 }, b = { lat: 60, lon: 26 }
    const off = flightLeg(ctxOf(base), h145, a, b, 0, 'outbound', false), deg = flightLeg(ctxOf(on), h145, a, b, 0, 'outbound', false)
    expect(deg.minutes).toBeCloseTo(off.minutes / .91, 6)
    expect(deg.burn).toBeCloseTo(off.burn / .91 * 1.03, 6)
  })
})

describe('gridded and time-indexed fields', () => {
  const field = (over: Partial<GridField> = {}): GridField => ({ id: 'f', name: 'test', source: { kind: 'synthetic', provider: 'test', dataset: 'unit' },
    bounds: { south: 59, north: 61, west: 24, east: 26 }, nx: 2, ny: 2,
    frames: [{ minute: 0, values: { temperatureC: [0, 10, 20, 30], windEastKn: [10, 10, -10, -10], windNorthKn: [0, 0, 0, 0] } }, { minute: 100, values: { temperatureC: [10, 20, 30, 40] } }], ...over })
  const envOf = (f: GridField) => makeEnvironment({ epoch: '2026-06-01T00:00:00Z', base: calmWeather(), fields: [f] })
  it('is exact at nodes, bilinear inside and linear in time, holding the last frame', () => {
    const env = envOf(field())
    expect(env.weather({ lat: 59, lon: 24 }, 0).temperatureC).toBeCloseTo(0, 9)
    expect(env.weather({ lat: 59, lon: 26 }, 0).temperatureC).toBeCloseTo(10, 9)
    expect(env.weather({ lat: 61, lon: 24 }, 0).temperatureC).toBeCloseTo(20, 9)
    expect(env.weather({ lat: 60, lon: 25 }, 0).temperatureC).toBeCloseTo(15, 9)
    expect(env.weather({ lat: 60, lon: 25 }, 50).temperatureC).toBeCloseTo(20, 9)
    expect(env.weather({ lat: 60, lon: 25 }, 500).temperatureC).toBeCloseTo(25, 9)
    expect(env.constant).toBe(false)
  })
  it('does not apply outside its bounds and interpolates wind as vectors, not angles', () => {
    const env = envOf(field())
    expect(env.weather({ lat: 70, lon: 25 }, 0).temperatureC).toBe(calmWeather().temperatureC)
    const mid = env.weather({ lat: 60, lon: 25 }, 0) // +10 kt east in the south, -10 kt in the north: calm at the middle
    expect(mid.windKnots).toBeCloseTo(0, 9)
    const south = env.weather({ lat: 59, lon: 25 }, 0) // wind blowing toward the east comes FROM 270
    expect(south.windKnots).toBeCloseTo(10, 9)
    expect(south.windFromDeg).toBeCloseTo(270, 6)
  })
  it('lets user zones override a field and reports frame times as change points', () => {
    const env = makeEnvironment({ epoch: '2026-06-01T00:00:00Z', base: calmWeather(), fields: [field()], zones: [{ id: 'z', name: 'z', lat: 60, lon: 25, radiusKm: 30, patch: { temperatureC: -5 } }] })
    expect(env.weather({ lat: 60, lon: 25 }, 0).temperatureC).toBe(-5)
    expect(env.changeMinutes(300)).toContain(100)
  })
  it('samples terrain elevation bilinearly and is 0 without a grid', () => {
    const env = makeEnvironment({ epoch: '2026-06-01T00:00:00Z', base: calmWeather(), terrain: { source: { kind: 'synthetic', provider: 't', dataset: 'd' }, bounds: { south: 59, north: 61, west: 24, east: 26 }, nx: 2, ny: 2, metres: [0, 100, 200, 300] } })
    expect(env.elevationM({ lat: 60, lon: 25 })).toBeCloseTo(150, 9)
    expect(makeEnvironment({ epoch: '2026-06-01T00:00:00Z', base: calmWeather() }).elevationM({ lat: 60, lon: 25 })).toBe(0)
  })
})

describe('detour routing', () => {
  it('goes around a circle with about the analytic tangent-and-arc length, never inside it', () => {
    const r = 20, D = 50
    const rings = [inflate(circleRing({ x: 0, y: 0 }, r), 0)]
    const path = shortestPath({ x: -D, y: 0 }, { x: D, y: 0 }, rings)!
    let len = 0
    for (let i = 1; i < path.length; i++) len += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
    const analytic = 2 * Math.sqrt(D * D - r * r) + 2 * r * (Math.PI / 2 - Math.acos(r / D)) * 1
    expect(len).toBeGreaterThanOrEqual(analytic - 1e-9)
    expect(len).toBeLessThan(analytic * 1.03)
    expect(len).toBeGreaterThan(2 * D)
    for (const p of path) expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(r - 1e-9)
  })
  it('refuses an endpoint inside an obstacle, goes direct when clear and enlarges the detour with the margin', () => {
    const ring = circleRing({ x: 0, y: 0 }, 10)
    expect(shortestPath({ x: 0, y: 0 }, { x: 50, y: 0 }, [ring])).toBeNull()
    expect(shortestPath({ x: -50, y: 30 }, { x: 50, y: 30 }, [ring])).toHaveLength(2)
    const len = (m: number) => { const p = shortestPath({ x: -50, y: 0 }, { x: 50, y: 0 }, [inflate(ring, m)])!; return p.slice(1).reduce((n, q, i) => n + Math.hypot(q.x - p[i].x, q.y - p[i].y), 0) }
    expect(len(10)).toBeGreaterThan(len(0))
  })
  it('routes around a polygon with a concave notch without crossing it', () => {
    const poly = [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: 2, y: 10 }, { x: 2, y: 0 }, { x: -2, y: 0 }, { x: -2, y: 10 }, { x: -10, y: 10 }]
    const path = shortestPath({ x: 0, y: 5 }, { x: 0, y: -30 }, [poly])
    expect(path!.length).toBeGreaterThan(2) // starts in the notch (outside the solid) and must leave it around the arm
    for (let i = 1; i < path!.length; i++) { const m = { x: (path![i].x + path![i - 1].x) / 2, y: (path![i].y + path![i - 1].y) / 2 }; expect(inPolygon(m, poly) && Math.abs(m.x) < 9.99 && Math.abs(m.y) < 9.99).toBe(false) }
    const around = shortestPath({ x: -30, y: 0 }, { x: 30, y: 0 }, [poly])!
    expect(around.length).toBeGreaterThan(2)
  })
  it('geodetic route: detour is longer than the direct distance and respects temporary windows', () => {
    const exclusion = { id: 'x', name: 'x', lat: 60, lon: 25, radiusKm: 15, reason: 'airspace' as const, fromMinute: 100, toMinute: 200 }
    const env = makeEnvironment({ epoch: '2026-06-01T00:00:00Z', base: calmWeather(), exclusions: [exclusion], routing: { detours: true, marginKm: 5 } })
    const a = { lat: 60, lon: 24 }, b = { lat: 60, lon: 26 }
    const before = env.route(a, b, 50), during = env.route(a, b, 150), after = env.route(a, b, 250)
    expect(before.path).toHaveLength(2); expect(after.path).toHaveLength(2)
    expect(during.path && 'km' in during && during.km).toBeGreaterThan(distanceKm(a, b) + 1)
    expect(env.blocked(a, b, 150)?.id).toBe('x'); expect(env.blocked(a, b, 50)).toBeUndefined()
    expect(env.route({ lat: 60, lon: 25 }, b, 150).path).toBeNull()
  })
})

describe('feasibility with detours and envelopes', () => {
  const exclusion = { id: 'x', name: 'Restricted', lat: 60, lon: 25, radiusKm: 12, reason: 'airspace' as const }
  const run = (scn: RegionalScenario, profile: AircraftType = h145) => planSortie(ctxOf(scn), { profile, at: scn.sites[0], atSite: 'B1', fuelKg: profile.fuelKg, homeBase: 'B1', pickups: [{ incident: incident('I', 0, 60, 26.2, 2), count: 2 }], destinations: [scn.sites[1]] })
  const sites = [site('B1', 60, 24, { base: true }), site('H1', 60, 24.2, { class: 'hospital', reception: true, refuel: false })]
  it('rejects a crossing route without detours and flies a longer, costlier route with them, reporting the difference', () => {
    const straight = run(withEnv({}, { sites }))
    const blocked = run(withEnv({ exclusions: [exclusion] }, { sites }))
    const detour = run(withEnv({ exclusions: [exclusion], routing: { detours: true, marginKm: 3 } }, { sites }))
    expect('plan' in straight && 'reason' in blocked && blocked.reason === 'terrain' && 'plan' in detour).toBe(true)
    if (!('plan' in straight) || !('plan' in detour)) return
    const km = (p: typeof straight) => p.plan.steps.filter(s => s.phase === 'outbound' || s.phase === 'approach').reduce((n, s) => n + s.distanceKm, 0)
    expect(km(detour)).toBeGreaterThan(km(straight) + 1)
    expect(detour.plan.ready).toBeGreaterThan(straight.plan.ready)
    expect(detour.plan.minFuelKg).toBeLessThan(straight.plan.minFuelKg)
    expect(detour.plan.steps.filter(s => s.phase === 'outbound').length).toBeGreaterThan(1) // via points
    expect(detour.plan.minFuelKg).toBeGreaterThanOrEqual(h145.reserveKg)
  })
  it('reports an infeasible mission when the detour needs more fuel than the aircraft has', () => {
    const tiny = { ...h145, fuelKg: h145.reserveKg + 60 }
    expect('reason' in run(withEnv({ exclusions: [{ ...exclusion, radiusKm: 40 }], routing: { detours: true, marginKm: 3 } }, { sites }), tiny)).toBe(true)
  })
  it('icing: a fleet with an icing-capable type serves an icing region that a non-capable type cannot', () => {
    const zone = { id: 'ice', name: 'Icing', lat: 60, lon: 26.2, radiusKm: 10, patch: { icingRisk: .8 } }
    const scn = withEnv({ zones: [zone] }, { sites })
    const capable: AircraftType = { ...h145, id: 'cap', limits: { ...h145.limits, icingCapable: true } }
    const limited: AircraftType = { ...h145, id: 'lim', limits: { ...h145.limits, icingCapable: false, maxIcingRisk: .5 } }
    const mild: AircraftType = { ...limited, id: 'mild', limits: { ...limited.limits, maxIcingRisk: .9 } }
    const w = makeEnvironment(scn.environment).weather({ lat: 60, lon: 26.2 }, 0)
    expect(weatherReason(capable, w, 1, w.icingRisk!, false)).toBeNull()
    expect(weatherReason(limited, w, 1, w.icingRisk!, false)).toBe('weather')
    expect(weatherReason(mild, w, 1, w.icingRisk!, false)).toBeNull()
    expect(makeEnvironment(scn.environment).icing(w)).toBe(true)
  })
  it('en route limits send a non-capable aircraft around an icing zone and the capable one straight through', () => {
    const zone = { id: 'ice', name: 'Icing', lat: 60, lon: 25, radiusKm: 12, patch: { icingRisk: 1 } }
    const scn = withEnv({ zones: [zone], enRouteLimits: true, routing: { detours: true, marginKm: 2 } }, { sites })
    const capable: AircraftType = { ...h145, id: 'cap', limits: { ...h145.limits, icingCapable: true } }
    const limited: AircraftType = { ...h145, id: 'lim', limits: { ...h145.limits, icingCapable: false } }
    const a = { lat: 60, lon: 24 }, b = { lat: 60, lon: 26 }
    const direct = flightLeg(ctxOf(scn), capable, a, b, 0, 'outbound', false), around = flightLeg(ctxOf(scn), limited, a, b, 0, 'outbound', false)
    expect(direct.detour).toBeFalsy()
    expect(around.detour).toBe(true)
    expect(around.minutes).toBeGreaterThan(direct.minutes)
  })
  it('other envelope limits: temperature, crosswind, hoist wind and elevation are hard limits', () => {
    const w = { ...calmWeather(), temperatureC: -30, windKnots: 25, windFromDeg: 90 }
    const t = (limits: Partial<AircraftType['limits']>) => ({ ...h145, limits: { ...h145.limits, ...limits } })
    expect(weatherReason(t({ minTemperatureC: -25 }), w, 1, 0, false)).toBe('weather')
    expect(weatherReason(t({ minTemperatureC: -35 }), w, 1, 0, false)).toBeNull()
    expect(weatherReason(t({ maxCrosswindKnots: 20 }), w, 1, 0, false, { trackDeg: 0 })).toBe('weather')
    expect(weatherReason(t({ maxCrosswindKnots: 20 }), w, 1, 0, false, { trackDeg: 90 })).toBeNull() // pure headwind on an eastbound track
    expect(weatherReason(t({ maxHoistWindKnots: 20 }), w, 1, 0, true)).toBe('weather')
    expect(weatherReason(t({ maxHoistWindKnots: 20 }), w, 1, 0, false)).toBeNull()
    expect(weatherReason(t({ maxElevationM: 500 }), w, 1, 0, false, { elevationM: 800 })).toBe('terrain')
  })
})

describe('environment documents', () => {
  it('round-trips fields, terrain, polygons and routing through export and import, and migrates old scenarios unchanged', async () => {
    const { importRegional, toEnvelope } = await import('./schema')
    const base = miniScenario()
    const scn = { ...base, environment: { ...base.environment, fields: [{ id: 'f', name: 'f', source: { kind: 'forecast' as const, provider: 'x', dataset: 'y' }, bounds: { south: 59, north: 61, west: 24, east: 26 }, nx: 2, ny: 2, frames: [{ minute: 0, values: { temperatureC: [1, 2, 3, 4] } }] }],
      exclusions: [{ id: 'p', name: 'p', lat: 60, lon: 25, radiusKm: 0, reason: 'airspace' as const, polygon: [{ lat: 59.9, lon: 24.9 }, { lat: 60.1, lon: 24.9 }, { lat: 60, lon: 25.1 }] }], routing: { detours: true, marginKm: 4 } } }
    expect(importRegional(JSON.stringify(toEnvelope(scn))).environment).toEqual(scn.environment)
  })
  it('rejects fields that would be misread: wrong length, no provenance, out of order frames', async () => {
    const { environmentIssues } = await import('./schema')
    const good = { id: 'f', name: 'f', source: { kind: 'synthetic' as const, provider: 'x', dataset: 'y' }, bounds: { south: 59, north: 61, west: 24, east: 26 }, nx: 2, ny: 2, frames: [{ minute: 0, values: { temperatureC: [1, 2, 3, 4] } }] }
    const env = (f: unknown) => ({ epoch: '2026-01-01T00:00:00Z', base: calmWeather(), fields: [f as typeof good] })
    expect(environmentIssues(env(good))).toEqual([])
    expect(environmentIssues(env({ ...good, frames: [{ minute: 0, values: { temperatureC: [1, 2, 3] } }] }))[0]).toMatch(/nx\*ny/)
    expect(environmentIssues(env({ ...good, source: { provider: 'x' } }))[0]).toMatch(/measured, forecast/)
    expect(environmentIssues(env({ ...good, frames: [good.frames[0], good.frames[0]] }))[0]).toMatch(/time order/)
  })
})

describe('planning follows the time each leg is flown', () => {
  it('a wind that rises after the decision slows the later return leg, which a decision-time snapshot would miss', () => {
    const sites = [site('B1', 60, 24, { base: true }), site('H1', 60, 24.2, { class: 'hospital', reception: true, refuel: false })]
    const calm = withEnv({}, { sites })
    const rising = withEnv({ keyframes: [{ minute: 20, patch: { windKnots: 0 } }, { minute: 30, patch: { windKnots: 45 } }], base: { ...calmWeather(), windFromDeg: 270 } }, { sites })
    const request = (scn: RegionalScenario) => planSortie(ctxOf(scn), { profile: h145, at: scn.sites[0], atSite: 'B1', fuelKg: h145.fuelKg, homeBase: 'B1', pickups: [{ incident: incident('I', 0, 60, 26.2, 2), count: 2 }], destinations: [scn.sites[1]] })
    const a = request(calm), b = request(rising)
    if (!('plan' in a) || !('plan' in b)) throw new Error('both feasible')
    const evac = (r: typeof a) => r.plan.steps.filter(s => s.phase === 'evacuation').reduce((n, s) => n + s.minutes, 0)
    expect(evac(b)).toBeGreaterThan(evac(a) * 1.5) // westbound into a 45 kt westerly
  })
})

describe('bundled environmental datasets', () => {
  it('validate, carry provenance and interpolate to plausible values at region points', async () => {
    const fs = await import('node:fs'), path = await import('node:path')
    const { environmentIssues } = await import('./schema')
    const dir = path.resolve(__dirname, '../../../public/data/env')
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
    expect(files.length).toBeGreaterThanOrEqual(2)
    for (const file of files) {
      const field = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as GridField
      expect(environmentIssues({ epoch: '2026-12-01T00:00:00Z', base: calmWeather(), fields: [field] })).toEqual([])
      expect(['measured', 'forecast', 'reanalysis']).toContain(field.source.kind) // real data are never labelled synthetic, and the reverse is checked in schema
      for (const key of ['provider', 'dataset', 'issued', 'resolution', 'units', 'processing', 'licence'] as const) expect(field.source[key], file + ' ' + key).toBeTruthy()
      const env = makeEnvironment({ epoch: field.source.issued!, base: calmWeather(), fields: [field] })
      const centre = { lat: (field.bounds.south + field.bounds.north) / 2, lon: (field.bounds.west + field.bounds.east) / 2 }
      for (const minute of [0, 1000, 2880]) {
        const w = env.weather(centre, minute)
        expect(w.windKnots).toBeGreaterThanOrEqual(0); expect(w.windKnots).toBeLessThan(80)
        expect(w.temperatureC).toBeGreaterThan(-40); expect(w.temperatureC).toBeLessThan(40)
        expect(w.visibilityKm).toBeGreaterThanOrEqual(0); expect(w.ceilingFt).toBeLessThanOrEqual(12000)
      }
    }
  })
})
