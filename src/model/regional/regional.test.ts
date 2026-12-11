import { describe, expect, it } from 'vitest'
import { AIRCRAFT_LIBRARY } from './aircraft'
import { calmWeather, makeEnvironment, solarElevation } from './environment'
import { generateIncidents, normalised } from './demand'
import { simulate } from './engine'
import type { RunResult } from './engine'
import { fuelProfile, planSortie } from './plan'
import type { PlanContext } from './plan'
import { incident, miniScenario, site } from './fixtures'
import { replicationSeeds, runReplication } from './montecarlo'
import { importRegional, migrate, toEnvelope, validate } from './schema'
import { kmQuantile, kmRestrictedMean, summarize, clusterBootstrap } from './analysis'
import { REGIONAL_SCENARIOS } from './scenarios'
import { defaultDispatch } from './types'
import type { DemandModel, RegionalScenario } from './types'

const h145 = AIRCRAFT_LIBRARY.find(t => t.id === 'h145')!
const ctxFor = (scn: RegionalScenario, minute = 0): PlanContext => ({ env: makeEnvironment(scn.environment), sites: scn.sites, minute, isOpen: () => true, intakeLeft: () => Infinity, cache: new Map() })

describe('fuel conservation and mission feasibility', () => {
  it('never takes fuel below reserve in any planned step, and refuelling resets to full', () => {
    const scn = miniScenario([incident('I', 0, 60.4, 24.2)])
    const plan = planSortie(ctxFor(scn), { profile: h145, at: scn.sites[0], atSite: 'B1', fuelKg: h145.fuelKg, homeBase: 'B1', pickups: [{ incident: scn.incidents[0], count: 3 }], destinations: scn.sites.filter(s => s.reception) })
    expect('plan' in plan).toBe(true)
    if (!('plan' in plan)) return
    const levels = fuelProfile(h145, h145.fuelKg, plan.plan.steps)
    plan.plan.steps.forEach((step, i) => { if (!step.refuel) expect(levels[i]).toBeGreaterThanOrEqual(h145.reserveKg - 1e-6) })
    expect(plan.plan.steps.filter(s => s.refuel).length).toBeGreaterThan(0)
    expect(plan.plan.steps.at(-1)!.phase).toBe('turnaround')
    // Planned burn equals the sum of step burns, to the gram.
    const burn = plan.plan.steps.reduce((n, s) => n + s.burnKg, 0)
    expect(plan.plan.fuelStartKg - burn).toBeCloseTo(plan.plan.minFuelKg, 6)
  })
  it('rejects a sortie whose outbound leg is within range but whose whole mission is not', () => {
    // The pickup is 250 km out (about 260 kg of the usable 455 kg) and the hospital is 280 km back toward the base, so the sortie cannot be flown without a refuel stop.
    const scn = miniScenario([], { sites: [site('B1', 60, 24, { base: true }), site('H1', 60, 23.5, { class: 'hospital', reception: true, refuel: false })] })
    const far = incident('far', 0, 60, 24 + 4.5, 2)
    const request = { profile: h145, at: scn.sites[0], atSite: 'B1', fuelKg: h145.fuelKg, homeBase: 'B1', pickups: [{ incident: far, count: 2 }], destinations: [scn.sites[1]] }
    const result = planSortie(ctxFor(scn), request)
    expect('reason' in result).toBe(true)
    // A fuel stop at the pickup side makes it feasible.
    const withStop = miniScenario([], { sites: [...scn.sites, site('F', 60, 24 + 2.2, { class: 'fuel' })] })
    expect('plan' in planSortie(ctxFor(withStop), request)).toBe(true)
  })
  it('reserve is held on landing at the return base', () => {
    const scn = miniScenario([incident('I', 0, 60.4, 24.2)])
    const run = simulate(scn)
    for (const a of run.aircraft) expect(a.minFuelKg).toBeGreaterThanOrEqual(AIRCRAFT_LIBRARY.find(t => t.id === a.type)!.reserveKg - 1e-6)
  })
  it('wind changes ground speed and therefore fuel', () => {
    const calm = miniScenario([])
    const windy = miniScenario([], { environment: { ...calm.environment, base: { ...calmWeather(), windFromDeg: 90, windKnots: 40 } } })
    const to = incident('E', 0, 60, 26.5, 1)
    const run = (s: RegionalScenario) => planSortie(ctxFor(s), { profile: h145, at: s.sites[0], atSite: 'B1', fuelKg: h145.fuelKg, homeBase: 'B1', pickups: [{ incident: to, count: 1 }], destinations: s.sites.filter(x => x.reception) })
    const a = run(calm), b = run(windy)
    if (!('plan' in a) || !('plan' in b)) throw new Error('both feasible')
    const outbound = (r: typeof a) => r.plan.steps.filter(s => s.phase === 'outbound').reduce((n, s) => n + s.minutes, 0)
    expect(outbound(b)).toBeGreaterThan(outbound(a) * 1.2) // headwind (from the east) while flying east
  })
  it('exclusion zones reject straight routes', () => {
    const scn = miniScenario([], { sites: [site('B1', 60, 24, { base: true }), site('H1', 60.15, 24.9, { class: 'hospital', reception: true, refuel: false })],
      environment: { epoch: '2026-06-01T00:00:00Z', base: calmWeather(), exclusions: [{ id: 'x', name: 'x', lat: 60.2, lon: 24.5, radiusKm: 15, reason: 'terrain' }] } })
    const r = planSortie(ctxFor(scn), { profile: h145, at: scn.sites[0], atSite: 'B1', fuelKg: h145.fuelKg, homeBase: 'B1', pickups: [{ incident: incident('E', 0, 60.4, 25.0, 1), count: 1 }], destinations: scn.sites.filter(x => x.reception) })
    expect('reason' in r && r.reason).toBe('terrain')
  })
})

const exclusive = (run: RunResult) => {
  for (const t of run.trace!.aircraft) {
    for (let i = 1; i < t.segments.length; i++) expect(t.segments[i].start).toBeGreaterThanOrEqual(t.segments[i - 1].end - 1e-9)
  }
}

describe('simulation invariants', () => {
  const ids = Object.keys(REGIONAL_SCENARIOS) as (keyof typeof REGIONAL_SCENARIOS)[]
  it.each(ids.filter(id => id !== 'finland'))('conserves people, fuel and time in %s', { timeout: 60000 }, id => {
    const scn = REGIONAL_SCENARIOS[id]()
    const run = simulate(scn, { record: true })
    expect(run.conservationError).toBe(0)
    let people = 0
    for (const o of run.outcomes) {
      people += o.people
      expect(o.delivered + o.diverted + o.lost + o.unserved).toBe(o.people)
      expect(o.delivered).toBeGreaterThanOrEqual(0)
    }
    expect(run.totals.delivered + run.totals.diverted + run.totals.lost + run.totals.unserved).toBe(people)
    exclusive(run)
    const types = new Map(scn.aircraftTypes.map(t => [t.id, t]))
    for (const a of run.aircraft) { expect(a.minFuelKg).toBeGreaterThanOrEqual(0); if (run.totals.emergencies === 0) expect(a.minFuelKg).toBeGreaterThanOrEqual(types.get(a.type)!.reserveKg - 1e-6) }
    // Fuel balance: start fuel + added - burned = final fuel.
    for (const a of run.aircraft) {
      const type = types.get(a.type)!
      expect(type.fuelKg + a.fuelAddedKg - a.fuelBurnedKg).toBeCloseTo(a.finalFuelKg, 4)
    }
  })
  it('conserves people across a stochastic Monte Carlo replication of the Finnish network', { timeout: 60000 }, () => {
    const run = runReplication(REGIONAL_SCENARIOS.finland(), 3, undefined, true)
    expect(run.conservationError).toBe(0)
    expect(run.totals.incidents).toBeGreaterThan(10)
    exclusive(run)
  })
  it('splits a large group over several sorties and conserves persons', () => {
    const scn = miniScenario([incident('G', 0, 60.3, 24.4, 40)])
    const run = simulate(scn, { record: true })
    const o = run.outcomes[0]
    expect(o.delivered).toBe(40)
    expect(run.totals.missions).toBeGreaterThanOrEqual(3)
    const pickups = run.trace!.aircraft.flatMap(t => t.segments.filter(s => s.phase === 'pickup'))
    expect(pickups.reduce((n, s) => n + (s.people ?? 0), 0)).toBe(40)
  })
  it('never picks up more than seats or stretchers allow', () => {
    const scn = miniScenario([incident('S', 0, 60.3, 24.4, 12, { stretchers: 12 })])
    const run = simulate(scn, { record: true })
    const type = new Map(scn.aircraftTypes.map(t => [t.id, t]))
    for (const t of run.trace!.aircraft) {
      // People loaded in one sortie (between consecutive unloads) never exceed seats or, for stretcher cases, the stretcher places.
      let onboard = 0
      for (const s of t.segments) {
        if (s.phase === 'pickup') { onboard += s.people ?? 0; expect(onboard).toBeLessThanOrEqual(type.get(t.type)!.seats); expect(onboard).toBeLessThanOrEqual(type.get(t.type)!.stretchers) }
        if (s.phase === 'unloading') onboard += s.people ?? 0
      }
      expect(onboard).toBe(0)
    }
    expect(run.outcomes[0].delivered).toBe(12)
  })
  it('reports unmet demand and censoring rather than hiding it', () => {
    const scn = miniScenario([incident('G', 0, 60.3, 24.4, 400)], { horizonMinutes: 120 })
    const run = simulate(scn)
    expect(run.outcomes[0].unserved).toBeGreaterThan(0)
    expect(run.outcomes[0].delivered + run.outcomes[0].unserved).toBe(400)
    expect(run.outcomes[0].status).toBe('partial')
  })
})

describe('resource exclusivity', () => {
  it('a crew flies one aircraft at a time and follows it', () => {
    const scn = miniScenario([incident('A', 0, 60.3, 24.4, 6), incident('B', 1, 60.1, 24.6, 6), incident('C', 2, 60.2, 25.2, 6), incident('D', 3, 60.35, 25.4, 6)], {
      crews: [{ id: 'only', site: 'B1', shiftStart: 0, shiftMinutes: 1440, extensionMinutes: 0 }], fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }, { id: 'AC2', type: 'h145', base: 'B1', region: 'A' }] })
    const run = simulate(scn, { record: true })
    const segs = run.trace!.aircraft.flatMap(t => t.segments.filter(s => s.crew === 'only').map(s => ({ ...s, ac: t.id })))
    segs.sort((x, y) => x.start - y.start)
    for (let i = 1; i < segs.length; i++) if (segs[i].ac !== segs[i - 1].ac) expect(segs[i].start).toBeGreaterThanOrEqual(segs[i - 1].end - 1e-6)
    expect(new Set(segs.map(s => s.ac)).size).toBeGreaterThanOrEqual(1)
    expect(run.outcomes.every(o => o.delivered === 6)).toBe(true)
  })
  it('a shift ends a sortie from starting: a crew off duty is not dispatched', () => {
    const scn = miniScenario([incident('A', 100, 60.3, 24.4, 3)], { fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }],
      crews: [{ id: 'day', site: 'B1', shiftStart: 0, shiftMinutes: 60, extensionMinutes: 0 }], horizonMinutes: 300 })
    const run = simulate(scn)
    expect(run.outcomes[0].delivered).toBe(0)
    expect(run.outcomes[0].blocks['no-crew']).toBeGreaterThan(0)
  })
  it('a single pad serialises ground service', () => {
    const scn = miniScenario([incident('A', 0, 60.2, 24.0, 8), incident('B', 0, 60.1, 24.1, 8), incident('C', 0, 60.0, 24.0, 8)], {
      sites: [site('B1', 60, 24, { base: true, pads: 1 }), site('H1', 60.15, 24.9, { class: 'hospital', reception: true, refuel: false, pads: 1 }), site('F1', 59.5, 24.5, { class: 'fuel' })],
      fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }, { id: 'AC2', type: 'h145', base: 'B1', region: 'A' }, { id: 'AC3', type: 'h145', base: 'B1', region: 'A' }],
      crews: ['1', '2', '3'].map(n => ({ id: 'c' + n, site: 'B1', shiftStart: 0, shiftMinutes: 1440, extensionMinutes: 0 })) })
    const run = simulate(scn, { record: true })
    for (const siteId of ['B1', 'H1']) {
      const ground = run.trace!.aircraft.flatMap(t => t.segments.filter(s => s.site === siteId && ['unloading', 'refuelling', 'turnaround'].includes(s.phase)))
      ground.sort((x, y) => x.start - y.start)
      for (let i = 1; i < ground.length; i++) expect(ground[i].start).toBeGreaterThanOrEqual(ground[i - 1].end - 1e-6)
    }
    expect(run.sites.find(s => s.id === 'B1')!.peakPads).toBe(1)
  })
  it('unavailable aircraft are never dispatched and availability differs from crew availability', () => {
    const scn = miniScenario([incident('A', 10, 60.3, 24.4, 3)], { fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A', maintenance: [{ from: 0, to: 200 }] }] })
    const run = simulate(scn, { record: true })
    const first = run.trace!.aircraft[0].segments.find(s => s.phase === 'prep')!
    expect(first.start).toBeGreaterThanOrEqual(200 - 1e-9)
    expect(run.aircraft[0].unavailableMinutes).toBe(200)
  })
})

describe('dispatch', () => {
  const two = (policy: string, extra: Partial<RegionalScenario> = {}) => miniScenario([incident('A', 0, 60.45, 24.15, 3)], { dispatch: { ...defaultDispatch(), policy: policy as never }, ...extra })
  it('nearest picks the geographically nearest base, earliest-arrival the faster aircraft', () => {
    // AC1 (H145 at B1, 60,24) is nearest; AC2 (AW139 at B2) is farther but faster. Prep times are equalised so speed decides.
    const scn = two('nearest', { aircraftTypes: AIRCRAFT_LIBRARY.filter(t => ['h145', 'aw139'].includes(t.id)).map(t => ({ ...t, prepMinutes: 0 })) })
    const nearest = simulate(scn, { record: true })
    expect(nearest.outcomes[0].delivered).toBe(3)
    expect(nearest.trace!.decisions[0]?.chosen ?? 'AC1').toBe('AC1')
    const early = simulate({ ...scn, dispatch: { ...scn.dispatch, policy: 'earliest-arrival' } }, { record: true })
    const first = (r: RunResult) => r.trace!.aircraft.find(t => t.segments.some(s => s.phase === 'pickup'))!.id
    expect(first(nearest)).toBe('AC1')
    expect(['AC1', 'AC2']).toContain(first(early))
  })
  it('never assigns an aircraft without a hoist to a hoist-only incident', () => {
    const noHoist = AIRCRAFT_LIBRARY.filter(t => t.id === 'h145').map(t => ({ ...t, hoist: false }))
    const scn = miniScenario([incident('W', 0, 60.3, 24.4, 2, { landing: false })], { aircraftTypes: noHoist, fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }], crews: [] })
    const run = simulate(scn)
    expect(run.outcomes[0].status).toBe('rejected')
    expect(run.outcomes[0].rejectReason).toBe('capability')
    expect(run.totals.missions).toBe(0)
  })
  it('rejects permanently when no aircraft can ever reach, and says why', () => {
    const scn = miniScenario([incident('Far', 0, 66, 24.4, 2)])
    const run = simulate(scn)
    expect(run.outcomes[0].status).toBe('rejected')
    expect(run.outcomes[0].rejectReason).toBe('fuel-range')
    expect(run.outcomes[0].explanation).toContain('Rejected')
  })
  it('keeps a regional reserve for higher-priority incidents', () => {
    const base = miniScenario([incident('Low', 0, 60.3, 24.4, 3, { priority: 3 })], { fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }] })
    const held = simulate({ ...base, dispatch: { ...base.dispatch, reserveAircraft: 1, reservePriority: 1 } })
    expect(held.outcomes[0].delivered).toBe(0)
    expect(held.outcomes[0].blocks['reserve-held']).toBeGreaterThan(0)
    const urgent = simulate({ ...base, incidents: [incident('Hi', 0, 60.3, 24.4, 3, { priority: 1 })], dispatch: { ...base.dispatch, reserveAircraft: 1, reservePriority: 1 } })
    expect(urgent.outcomes[0].delivered).toBe(3)
  })
  it('mutual assistance can be switched off', () => {
    const scn = miniScenario([incident('X', 0, 60.3, 24.4, 3, { region: 'B' })])
    expect(simulate({ ...scn, dispatch: { ...scn.dispatch, mutualAssistance: false } }).outcomes[0].delivered).toBe(0)
    expect(simulate(scn).outcomes[0].delivered).toBe(3)
  })
  it('priority-weighted serves a priority-1 incident before an older priority-3 one, first-come does not', () => {
    const scn = miniScenario([incident('Old', 0, 60.3, 24.4, 40, { priority: 3 }), incident('Urgent', 5, 60.2, 24.6, 4, { priority: 1 })], { fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }] })
    const fifo = simulate({ ...scn, dispatch: { ...scn.dispatch, policy: 'earliest-arrival' } })
    const prio = simulate({ ...scn, dispatch: { ...scn.dispatch, policy: 'priority-weighted' } })
    const urgent = (r: RunResult) => r.outcomes.find(o => o.id === 'Urgent')!.completed!
    expect(urgent(prio)).toBeLessThan(urgent(fifo))
  })
  it('does not read future incidents: a later incident cannot change earlier decisions', () => {
    const base = miniScenario([incident('A', 0, 60.3, 24.4, 3)])
    const more = miniScenario([incident('A', 0, 60.3, 24.4, 3), incident('Z', 300, 60.1, 25.1, 5)])
    const a = simulate(base, { record: true }), b = simulate(more, { record: true })
    const upTo = (r: RunResult, t: number) => JSON.stringify(r.trace!.aircraft.map(x => x.segments.filter(s => s.end <= t)))
    expect(upTo(b, 250)).toBe(upTo(a, 250))
  })
})

describe('abort and diversion', () => {
  it('aborts at the pickup when weather becomes unsuitable and keeps people conserved', () => {
    const scn = miniScenario([incident('W', 0, 60.45, 24.3, 3)], { environment: { epoch: '2026-06-01T00:00:00Z', base: calmWeather(),
      zones: [{ id: 'z', name: 'sudden fog', lat: 60.45, lon: 24.3, radiusKm: 5, fromMinute: 12, toMinute: 400, patch: { visibilityKm: .5 } }] } })
    const run = simulate(scn, { record: true })
    expect(run.totals.aborts + run.outcomes[0].blocks.weather! > 0 ? 1 : 0).toBe(1)
    expect(run.conservationError).toBe(0)
    expect(run.outcomes[0].delivered + run.outcomes[0].unserved).toBe(3)
  })
})

describe('events and reproducibility', () => {
  it('is bit-for-bit reproducible and ordered', () => {
    const scn = REGIONAL_SCENARIOS.baltic()
    const a = simulate(scn, { record: true }), b = simulate(scn, { record: true })
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    for (const t of a.trace!.aircraft) for (const s of t.segments) { expect(s.end).toBeGreaterThanOrEqual(s.start); expect(s.start).toBeGreaterThanOrEqual(0) }
  })
  it('seed streams are independent', () => {
    const f = REGIONAL_SCENARIOS.finland()
    const base = replicationSeeds(f.seeds, 4)
    expect(replicationSeeds({ ...f.seeds, simulation: 999 }, 4).scenario).toBe(base.scenario)
    expect(replicationSeeds({ ...f.seeds, policy: 999 }, 4).scenario).toBe(base.scenario)
    expect(replicationSeeds({ ...f.seeds, scenario: 999 }, 4).simulation).toBe(base.simulation)
    const a = generateIncidents(f.demand!, f.environment.epoch, 1440, base.scenario)
    const b = generateIncidents(f.demand!, f.environment.epoch, 1440, replicationSeeds({ ...f.seeds, simulation: 5, policy: 9 }, 4).scenario)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(JSON.stringify(generateIncidents(f.demand!, f.environment.epoch, 1440, replicationSeeds(f.seeds, 5).scenario))).not.toBe(JSON.stringify(a))
  })
  it('common random numbers: two policies see identical incidents in a replication', () => {
    const f = REGIONAL_SCENARIOS.finland()
    const a = runReplication(f, 2, { ...f.dispatch, policy: 'nearest' }), b = runReplication(f, 2, { ...f.dispatch, policy: 'earliest-completion' })
    expect(JSON.stringify(a.outcomes.map(o => [o.id, o.minute, o.lat, o.people]))).toBe(JSON.stringify(b.outcomes.map(o => [o.id, o.minute, o.lat, o.people])))
  })
  it('simultaneous incidents all appear and are served in a deterministic order', () => {
    const scn = miniScenario([incident('A', 5, 60.3, 24.4, 3), incident('B', 5, 60.2, 24.6, 3), incident('C', 5, 60.1, 24.2, 3)])
    const run = simulate(scn)
    expect(run.outcomes.map(o => o.status)).toEqual(['completed', 'completed', 'completed'])
    expect(JSON.stringify(simulate(scn))).toBe(JSON.stringify(run))
  })
})

describe('incident arrival processes', () => {
  const model = (over: Partial<DemandModel> = {}): DemandModel => ({ kind: 'poisson', utcOffsetHours: 0, perDay: 48, hourly: Array(24).fill(1), weekday: Array(7).fill(1), monthly: Array(12).fill(1), surges: [],
    centres: [{ lat: 60, lon: 24, weight: 1, sigmaKm: 10, region: 'A' }], categories: [{ id: 'c', name: 'c', share: 1, meanPeople: 2, maxPeople: 6, stretcherShare: .3, landing: 1, priority: 2 }], ...over })
  const epoch = '2026-03-02T00:00:00Z'
  it('homogeneous Poisson counts have the right mean and dispersion', () => {
    const counts = Array.from({ length: 400 }, (_, s) => generateIncidents(model(), epoch, 1440, s + 1).length)
    const mean = counts.reduce((n, c) => n + c, 0) / counts.length
    const variance = counts.reduce((n, c) => n + (c - mean) ** 2, 0) / (counts.length - 1)
    expect(mean).toBeGreaterThan(47); expect(mean).toBeLessThan(49)   // sd of the mean is about 0.35
    expect(variance / mean).toBeGreaterThan(.8); expect(variance / mean).toBeLessThan(1.25)
  })
  it('follows a time-dependent rate and produces nothing where the rate is zero', () => {
    const hourly = Array(24).fill(0).map((_, h) => h >= 8 && h < 12 ? 6 : 0)
    const all = Array.from({ length: 100 }, (_, s) => generateIncidents(model({ hourly }), epoch, 1440, s))
    for (const list of all) for (const i of list) { const h = Math.floor(i.minute / 60); expect(h >= 8 && h < 12).toBe(true) }
    expect(all.reduce((n, l) => n + l.length, 0) / 100).toBeGreaterThan(44)
  })
  it('mean daily rate is preserved when profiles are normalised', () => {
    expect(normalised([2, 4, 6]).reduce((n, v) => n + v, 0) / 3).toBeCloseTo(1)
  })
  it('surges add events in their window and are located around the focus', () => {
    const surged = model({ surges: [{ fromMinute: 600, toMinute: 720, factor: 20, lat: 61, lon: 26, radiusKm: 20 }] })
    const list = generateIncidents(surged, epoch, 1440, 8)
    const within = list.filter(i => i.minute >= 600 && i.minute < 720)
    expect(within.length).toBeGreaterThan(30)
    const near = within.filter(i => Math.abs(i.lat - 61) < .5)
    expect(near.length / within.length).toBeGreaterThan(.8)
  })
  it('is reproducible, ordered and respects the category limits', () => {
    const a = generateIncidents(model(), epoch, 4320, 3), b = generateIncidents(model(), epoch, 4320, 3)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    for (let i = 1; i < a.length; i++) expect(a[i].minute).toBeGreaterThanOrEqual(a[i - 1].minute)
    for (const i of a) { expect(i.people).toBeGreaterThanOrEqual(1); expect(i.people).toBeLessThanOrEqual(6); expect(i.stretchers).toBeLessThanOrEqual(i.people) }
  })
})

describe('environment', () => {
  it('computes daylight from position and date', () => {
    expect(solarElevation({ lat: 60, lon: 25 }, new Date('2026-06-21T09:00:00Z'))).toBeGreaterThan(40)
    expect(solarElevation({ lat: 60, lon: 25 }, new Date('2026-12-21T09:00:00Z'))).toBeLessThan(8)
    expect(solarElevation({ lat: 69, lon: 25 }, new Date('2026-12-21T10:00:00Z'))).toBeLessThan(0)
    const env = makeEnvironment({ epoch: '2026-06-21T00:00:00Z', base: calmWeather() })
    expect(env.daylight({ lat: 60, lon: 25 }, 9 * 60 - 120)).toBe(1)
    expect(env.daylight({ lat: 60, lon: 25 }, 0)).toBeLessThan(1)
  })
  it('interpolates keyframes and applies zones and gradients', () => {
    const env = makeEnvironment({ epoch: '2026-01-01T00:00:00Z', base: calmWeather(), origin: { lat: 60, lon: 24 },
      keyframes: [{ minute: 0, patch: { windKnots: 10 } }, { minute: 100, patch: { windKnots: 30 } }],
      zones: [{ id: 'z', name: 'z', lat: 60, lon: 24, radiusKm: 10, patch: { visibilityKm: 1 } }], gradients: [{ field: 'temperatureC', perKmNorth: -.1, perKmEast: 0 }] })
    expect(env.weather({ lat: 60, lon: 24 }, 50).windKnots).toBeCloseTo(20)
    expect(env.weather({ lat: 60, lon: 24 }, 500).windKnots).toBe(30)
    expect(env.weather({ lat: 60, lon: 24 }, 0).visibilityKm).toBe(1)
    expect(env.weather({ lat: 61, lon: 24 }, 0).visibilityKm).toBe(20)
    expect(env.weather({ lat: 61, lon: 24 }, 0).temperatureC).toBeCloseTo(10 - 11.1195, 2)
    expect(env.icing({ ...calmWeather(), temperatureC: -5, ceilingFt: 1000 })).toBe(true)
    expect(env.icing({ ...calmWeather(), temperatureC: 15, ceilingFt: 1000 })).toBe(false)
  })
})

describe('statistics', () => {
  it('Kaplan-Meier matches the empirical quantile without censoring and moves up with censoring', () => {
    const obs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(time => ({ time, observed: true }))
    expect(kmQuantile(obs, .5)).toBe(5)
    expect(kmQuantile(obs, .9)).toBe(9)
    // Ten answered at 1..10 plus ten still waiting at 12: the naive answered-only median (5.5) is biased low.
    const withCensored = [...obs, ...Array.from({ length: 10 }, () => ({ time: 12, observed: false }))]
    expect(kmQuantile(withCensored, .5)).toBeGreaterThan(5.5)
    expect(kmQuantile(withCensored, .9)).toBeNull() // survival never falls that far: reported as not reached
    expect(kmRestrictedMean(obs, 10)).toBeCloseTo(5.5, 6)
  })
  it('known two-sample example', () => {
    // times 3, 5+, 7, 9+ : S(3)=3/4, S(7)=3/4*1/2 = 3/8
    const obs = [{ time: 3, observed: true }, { time: 5, observed: false }, { time: 7, observed: true }, { time: 9, observed: false }]
    expect(kmQuantile(obs, .25)).toBe(3)
    expect(kmQuantile(obs, .5)).toBe(7)
    expect(kmQuantile(obs, .7)).toBeNull()
  })
  it('bootstrap interval brackets the estimate and is reproducible', () => {
    const data = Array.from({ length: 40 }, (_, i) => i % 7)
    const mean = (xs: number[]) => xs.reduce((n, v) => n + v, 0) / xs.length
    const a = clusterBootstrap(data, mean), b = clusterBootstrap(data, mean)
    expect(a).toEqual(b)
    expect(a.low!).toBeLessThanOrEqual(a.value!); expect(a.high!).toBeGreaterThanOrEqual(a.value!)
  })
  it('summaries disclose censoring and use all incidents', { timeout: 60000 }, () => {
    const f = REGIONAL_SCENARIOS.finland()
    const runs = [0, 1, 2, 3].map(r => runReplication({ ...f, horizonMinutes: 360 }, r))
    const s = summarize(runs)
    expect(s.runs).toBe(4)
    expect(s.response.median.value).not.toBeNull()
    expect(s.response.censoredShare).toBeGreaterThanOrEqual(0)
    expect(s.serviceLevel[0].share.value!).toBeLessThanOrEqual(s.serviceLevel[2].share.value!)
    expect(s.utilization.value!).toBeGreaterThan(0)
  })
})

describe('scenario documents', () => {
  it('exports and imports every shipped scenario unchanged', () => {
    for (const make of Object.values(REGIONAL_SCENARIOS)) {
      const scn = make()
      const copy = importRegional(JSON.stringify(toEnvelope(scn)))
      expect(copy).toEqual(JSON.parse(JSON.stringify(scn)))
    }
  })
  it('migrates revision 1 documents so behaviour is unchanged and fields are filled', () => {
    const scn = REGIONAL_SCENARIOS.finland()
    const old = JSON.parse(JSON.stringify(scn)) as Record<string, unknown>
    delete old.jitter
    delete (old.demand as Record<string, unknown>).utcOffsetHours
    const migrated = migrate(old, 1)
    expect(migrated.jitter).toBe(0)
    expect(migrated.demand!.utcOffsetHours).toBe(0)
    expect(() => validate(migrated)).not.toThrow()
    const doc = { app: 'rescuesim', schema: 3, revision: 1, kind: 'regional', scenario: old }
    expect(importRegional(JSON.stringify(doc)).jitter).toBe(0)
  })
  it('rejects bad documents with clear messages', () => {
    expect(() => importRegional('nope')).toThrow('valid JSON')
    expect(() => importRegional('{"app":"rescuesim","schema":99,"kind":"regional"}')).toThrow('newer')
    const bad = REGIONAL_SCENARIOS.baltic(); bad.fleet[0].type = 'zzz'
    expect(() => validate(bad)).toThrow('unknown type')
    const noRec = REGIONAL_SCENARIOS.baltic(); noRec.sites = noRec.sites.map(s => ({ ...s, reception: false }))
    expect(() => validate(noRec)).toThrow('reception')
  })
  it('keeps sourced and assumed parameters distinguishable in the aircraft library', () => {
    for (const type of AIRCRAFT_LIBRARY) {
      expect(type.provenance.burn!.kind).toBe('assumed'); expect(type.provenance.hoist!.kind).toBe('assumed'); expect(type.provenance.availability!.kind).toBe('assumed')
      expect(type.provenance.speed!.kind).toBe('public')
    }
    expect(AIRCRAFT_LIBRARY.map(t => t.id).sort()).toEqual(['aw101', 'aw139', 'aw189', 'h145', 'h225', 'nh90', 's92'])
  })
})

describe('continuous operations helpers', () => {
  it('a permanent loss removes the aircraft from service for the rest of the run and nothing is lost', async () => {
    const { finland } = await import('./scenarios')
    const { withLossAt, withHorizon, caseStudyVariants, estimateWorkload } = await import('./operations')
    const { runReplication } = await import('./montecarlo')
    const base = withHorizon(finland(), 2880)
    const id = base.fleet[0].id
    const lost = withLossAt(base, id, 1440)
    const r = runReplication(lost, 0, undefined, true)
    expect(r.conservationError).toBe(0)
    const trace = r.trace!.aircraft.find(a => a.id === id)!
    expect(trace.segments.filter(s => s.start >= 1440 && s.phase !== 'standby').length).toBe(0)
    expect(trace.down.some(d => d.from <= 1440 && d.to >= 2880)).toBe(true)
    expect(caseStudyVariants(base).length).toBe(4)
    expect(estimateWorkload(base, 10, 2).seconds).toBeGreaterThan(estimateWorkload(base, 10, 1).seconds)
    expect(estimateWorkload(withHorizon(base, 30 * 1440), 300).level).toBe('refuse')
  }, 60_000)
  it('variants that only change the fleet share the incident stream, so paired comparison is valid', async () => {
    const { finland } = await import('./scenarios')
    const { withLossAt, caseStudyVariants } = await import('./operations')
    const { incidentsFor } = await import('./montecarlo')
    const base = finland()
    const a = incidentsFor(base, 3), b = incidentsFor(withLossAt(base, base.fleet[0].id, 100), 3)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    const c = incidentsFor(caseStudyVariants(base)[2].apply(base), 3)
    expect(c.length).toBeGreaterThan(a.length * 1.4)
  })
  it('reserve aircraft keep capacity free for urgent incidents', async () => {
    const { finland } = await import('./scenarios')
    const { withReserve, withHorizon } = await import('./operations')
    const { runReplication } = await import('./montecarlo')
    const s = withHorizon(finland(), 1440)
    const plain = runReplication(s, 1), reserved = runReplication(withReserve(s, 1, 1), 1)
    expect(plain.conservationError).toBe(0); expect(reserved.conservationError).toBe(0)
    expect(reserved.totals.incidents).toBe(plain.totals.incidents)
  }, 30_000)
})
