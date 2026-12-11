import { distanceKm } from '../geo'
import { describe, expect, it } from 'vitest'
import { libraryProfile } from '../regional/aircraft'
import { allocateFleet } from './fleet'
import { buildInstance, buildInstanceWithTypes, travelMinutes, usableCandidates } from './instance'
import { allocateMixed, allocateMixedExact, mixedCoverage } from './mixed'
import { cvar, evaluateRobust, measureRun, robustSummary, stressScenario } from './robust'
import { exportProblem, parseProblem } from './schema'
import { networkDesign, networkDesignMixed } from './scenarios'
import { buildPoints, runStage1, simulationScenario } from './twostage'
import { siteSuitable } from './types'
import type { Candidate } from './types'

const mixedProblem = () => { const p = networkDesignMixed(); p.basesMin = 8; p.basesMax = 9; p.simulationHorizonMinutes = 1440; p.demandCellKm = 40; return p }

/** A small instance: a line of demand points and a few bases, three types with different speed and range. */
function tiny(wind = false) {
  const p = mixedProblem(); p.screening = undefined
  p.candidates = p.candidates.filter(c => ['hel', 'tku', 'tmp', 'kuo', 'oul', 'rov'].includes(c.id)).map(c => ({ ...c, capacity: 2 }))
  p.demandCellKm = 80
  if (wind) p.screening = { environment: true, fuel: true, minute: 0 }
  const points = buildPoints(p).slice(0, 14)
  return { p, ...buildInstanceWithTypes(p, points) }
}

describe('suitability', () => {
  it('imported sites are unsuitable until approved, and a rejection always excludes', () => {
    const base: Candidate = { id: 'x', name: 'x', lat: 60, lon: 24, region: 'S', status: 'candidate', capacity: 2, cost: 5 }
    expect(siteSuitable(base)).toBe(true)
    expect(siteSuitable({ ...base, imported: true })).toBe(false)
    expect(siteSuitable({ ...base, imported: true, approved: true })).toBe(true)
    expect(siteSuitable({ ...base, approved: false })).toBe(false)
    expect(siteSuitable({ ...base, status: 'excluded' })).toBe(false)
  })
  it('the shipped mixed problem leaves out unapproved imported sites and keeps the approved one', () => {
    const ids = usableCandidates(networkDesignMixed()).map(c => c.id)
    expect(ids).not.toContain('c-kuusamo'); expect(ids).not.toContain('c-ivalo'); expect(ids).toContain('c-kittila')
  })
})

describe('single-type baseline is preserved', () => {
  it('the time matrix equals the earlier formula', () => {
    const p = networkDesign(); p.demandCellKm = 80
    const points = buildPoints(p), inst = buildInstance(p, points), h = libraryProfile('h145')!
    for (const [j, i] of [[0, 0], [3, 5], [10, 11]]) {
      const c = inst.candidates[j], pt = inst.points[i]
      const d = distanceKm(c, pt)
      expect(inst.time[j * inst.n + i]).toBeCloseTo(travelMinutes(d, h.cruiseKnots, p.prepMinutes, p.detour), 9)
    }
  })
  it('a one-type mixed allocation without budget equals the earlier fleet allocation', () => {
    const { p, instance, types } = tiny()
    const only = [types[0]]
    const open = [0, 2, 4]
    const caps = open.map(() => 2)
    const own = { ...instance, time: only[0].time }
    const single = allocateFleet(own, open, 5, { cap: 2, T: 60, busy: p.busyFraction, caps })
    const mixed = allocateMixed(instance, [{ ...only[0], available: 99, busy: p.busyFraction }], open, { T: 60, fleet: 5, budget: Infinity, baseCost: 0, cap: 2, caps })
    expect(mixed.counts.map(r => r[0])).toEqual(single.counts)
    expect(mixed.expectedCoverage).toBeCloseTo(single.expectedCoverage, 12)
  })
})

describe('mixed allocation', () => {
  const opts = (budget: number, fleet = 6) => ({ T: 60, fleet, budget, baseCost: 20, cap: 2, caps: [2, 2, 2] })
  it('respects availability, base capacity, compatibility, fleet limit and budget', () => {
    const { instance, types } = tiny()
    const avail = types.map((t, k) => ({ ...t, available: k === 0 ? 2 : 1 }))
    for (const budget of [60, 100, 160, Infinity]) {
      const a = allocateMixed(instance, avail, [0, 2, 4], opts(budget))
      avail.forEach((t, k) => expect(a.counts.reduce((s, r) => s + r[k], 0)).toBeLessThanOrEqual(t.available))
      a.counts.forEach(r => expect(r.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(2))
      expect(a.total).toBeLessThanOrEqual(6)
      expect(20 + a.aircraftCost).toBeLessThanOrEqual(budget + 1e-9)
    }
  })
  it('never places a type where the site does not allow it', () => {
    const { p, instance, types } = tiny()
    const restricted = types.map(t => ({ ...t, time: Float64Array.from(t.time) }))
    for (let i = 0; i < instance.n; i++) restricted[1].time[0 * instance.n + i] = Infinity
    const a = allocateMixed(instance, restricted, [0, 1], { T: 90, fleet: 4, budget: Infinity, baseCost: 0, cap: 2 })
    expect(a.counts[0][1]).toBe(0)
    expect(p.mixed!.types.length).toBe(3)
  })
  it('reports infeasible when the budget cannot give every base an aircraft', () => {
    const { instance, types } = tiny()
    expect(allocateMixed(instance, types, [0, 2, 4], { ...opts(0), baseCost: 0, budget: 30 }).feasible).toBe(false)
  })
  it('a budget that only just buys one cheap aircraft per base is still feasible, however attractive the expensive types are', () => {
    const { instance, types } = tiny()
    const cheap = Math.min(...types.map(t => t.cost))
    const a = allocateMixed(instance, types, [0, 2, 4], { T: 90, fleet: 6, budget: 20 + 3 * cheap, baseCost: 20, cap: 2, caps: [2, 2, 2] })
    expect(a.feasible).toBe(true); expect(a.total).toBe(3); expect(20 + a.aircraftCost).toBeLessThanOrEqual(20 + 3 * cheap + 1e-9)
  })
  it('coverage does not decrease with the budget and stays within 7 percent of enumeration on small cases', () => {
    const { instance, types } = tiny()
    const open = [0, 2, 4]
    let prev = -1
    const gaps: number[] = []
    for (const budget of [45, 70, 95, 120, 160, 220]) {
      const o = { T: 60, fleet: 5, budget, baseCost: 20, cap: 2, caps: [2, 2, 2] }
      const g = allocateMixed(instance, types, open, o), e = allocateMixedExact(instance, types, open, o)
      if (!e.feasible) { expect(g.feasible).toBe(false); continue }
      expect(e.expectedCoverage).toBeGreaterThanOrEqual(g.expectedCoverage - 1e-12)
      expect(mixedCoverage(instance, types, open, g.counts, 60)).toBeCloseTo(g.expectedCoverage, 12)
      gaps.push((e.expectedCoverage - g.expectedCoverage) / Math.max(1e-9, e.expectedCoverage))
      expect(e.expectedCoverage).toBeGreaterThanOrEqual(prev - 1e-12); prev = e.expectedCoverage
    }
    expect(gaps.length).toBeGreaterThan(2)
    expect(Math.max(...gaps)).toBeLessThan(.07)
  })
})

describe('environment-aware screening', () => {
  it('fuel range removes far points for the light type, and calm screening does not change near points', () => {
    const p = mixedProblem(); p.demandCellKm = 80
    const points = buildPoints(p)
    const off = buildInstanceWithTypes({ ...p, screening: undefined }, points)
    const fuel = buildInstanceWithTypes({ ...p, screening: { environment: false, fuel: true, minute: 0 } }, points)
    const t0 = off.types[0], t1 = fuel.types[0]
    let removed = 0
    for (let k = 0; k < t0.time.length; k++) { if (!isFinite(t1.time[k])) { removed++; expect(isFinite(t0.time[k])).toBe(true) } else expect(t1.time[k]).toBeCloseTo(t0.time[k], 9) }
    expect(removed).toBeGreaterThan(0)
    // The heavy type with more fuel removes fewer points.
    const heavy = fuel.types[2].time.filter(x => !isFinite(x)).length, light = t1.time.filter(x => !isFinite(x)).length
    expect(heavy).toBeLessThanOrEqual(light)
  })
  it('a strong uniform wind lengthens a downwind-return round trip and an over-limit gale removes points', () => {
    const p = mixedProblem(); p.demandCellKm = 80
    const points = buildPoints(p)
    const calm = buildInstanceWithTypes({ ...p, screening: { environment: true, fuel: false, minute: 0 } }, points)
    const windy = structuredClone(p); windy.screening = { environment: true, fuel: false, minute: 0 }
    windy.simulation.environment.base = { ...windy.simulation.environment.base, windKnots: 30, windFromDeg: 270 }
    const w = buildInstanceWithTypes(windy, points)
    // East of a base the leg is a tailwind, west a headwind; the average over all legs is not faster than calm.
    let slower = 0, faster = 0
    for (let k = 0; k < calm.types[0].time.length; k++) { const a = calm.types[0].time[k], b = w.types[0].time[k]; if (isFinite(a) && isFinite(b)) { if (b > a + 1e-6) slower++; else if (b < a - 1e-6) faster++ } }
    expect(slower).toBeGreaterThan(0); expect(faster).toBeGreaterThan(0)
    const gale = structuredClone(p); gale.screening = { environment: true, fuel: false, minute: 0 }
    gale.simulation.environment.base = { ...gale.simulation.environment.base, windKnots: 80 }
    expect(buildInstanceWithTypes(gale, points).types[0].time.every(x => !isFinite(x))).toBe(true)
  })
})

describe('stage 1 and 2 with a mixed fleet', () => {
  it('stage 1 configurations satisfy every constraint and cover the budget ladder', () => {
    const p = mixedProblem()
    const s = runStage1(p, ['p-median'], { starts: 3 })
    expect(s.configurations.length).toBeGreaterThan(0)
    const budgets = new Set<number>()
    for (const c of s.configurations) {
      expect(c.fleet).toBeDefined()
      expect(c.cost).toBeLessThanOrEqual(Math.max(...p.mixed!.budgets) + 1e-9)
      expect(c.cost).toBeCloseTo((c.costParts!.bases + c.costParts!.aircraft), 9)
      for (const [t, n] of Object.entries(c.types!)) expect(n).toBeLessThanOrEqual(p.mixed!.types.find(x => x.type === t)!.available)
      for (const id of c.open) { expect(Object.values(c.fleet![id]).reduce((a, b) => a + b, 0)).toBe(c.counts[id]); expect(c.counts[id]).toBeLessThanOrEqual(3); expect(p.candidates.find(x => x.id === id)!.imported && !p.candidates.find(x => x.id === id)!.approved).toBeFalsy() }
      if (c.budget !== undefined) budgets.add(c.budget)
    }
    expect(budgets.size).toBeGreaterThan(1)
    expect(s.baseline?.fleet).toBeDefined()
  })
  it('the simulation scenario builds the mixed fleet', () => {
    const p = mixedProblem()
    const c = runStage1(p, ['p-median'], { starts: 2 }).configurations.find(x => Object.keys(x.types!).length > 1) ?? runStage1(p, ['p-median'], { starts: 2 }).configurations[0]
    const scn = simulationScenario(p, c)
    for (const [t, n] of Object.entries(c.types!)) expect(scn.fleet.filter(a => a.type === t).length).toBe(n)
    expect(scn.aircraftTypes.map(t => t.id)).toEqual(expect.arrayContaining(Object.keys(c.types!)))
    expect(scn.crews.length).toBe(scn.fleet.length)
  })
})

describe('robust evaluation', () => {
  it('cvar is the mean of the worst tail and bounded by mean and maximum', () => {
    const v = [1, 2, 3, 4, 10]
    expect(cvar(v, 0)).toBeCloseTo(4, 12)
    expect(cvar(v, .8)).toBe(10)
    expect(cvar(v, .6)).toBeCloseTo(7, 12)
    expect(cvar([], .9)).toBeNull()
  })
  it('stress scenarios change only what they state', () => {
    const p = mixedProblem()
    const c = runStage1(p, ['p-median'], { starts: 2 }).configurations[0]
    const nominal = stressScenario(p, c, 'nominal')
    const surge = stressScenario(p, c, 'surge'), one = stressScenario(p, c, 'aircraft-outage'), base = stressScenario(p, c, 'base-outage'), storm = stressScenario(p, c, 'environment')
    expect(surge.demand!.surges.length).toBe(nominal.demand!.surges.length + 1)
    expect(one.fleet.filter(a => a.maintenance?.length).length).toBe(1)
    expect(base.fleet.filter(a => a.maintenance?.length).length).toBeGreaterThanOrEqual(1)
    expect(storm.environment.base.windKnots).toBeGreaterThanOrEqual(38)
    expect(nominal.fleet.every(a => !a.maintenance?.length)).toBe(true)
    expect(nominal.seeds).toEqual(surge.seeds)
  })
  it('evaluation is deterministic, matched across scenarios, and the storm hurts', () => {
    const p = mixedProblem()
    const c = runStage1(p, ['p-median'], { starts: 2 }).configurations[0]
    const a = evaluateRobust(p, c, ['nominal', 'environment'], 2), b = evaluateRobust(p, c, ['nominal', 'environment'], 2)
    expect(a).toEqual(b)
    expect(a.samples).toBe(4)
    expect(a.cvarUnmet).toBeGreaterThanOrEqual(a.meanUnmet - 1e-12)
    expect(a.worstStressUnmet.value).toBeGreaterThanOrEqual(a.meanUnmet - 1e-12)
    expect(a.meanResponse).toBeGreaterThan(0)
    expect(a.byStress.environment.response!).toBeGreaterThanOrEqual(a.byStress.nominal.response! - 1e-9)
  })
  it('measures a hand-made digest', () => {
    const run: any = { horizon: 100, totals: { people: 10, unserved: 2 }, aircraft: [{ busyMinutes: 50 }, { busyMinutes: 30 }], outcomes: [{ minute: 0, firstArrival: 20, status: 'completed' }, { minute: 10, firstArrival: 80, status: 'completed' }, { minute: 20, firstArrival: null, status: 'unserved' }, { minute: 30, firstArrival: null, status: 'pending' }] }
    const m = measureRun(run, 'nominal', 0, [30, 60])
    expect(m.meanResponse).toBeCloseTo(50, 12); expect(m.unmet).toBeCloseTo(.2, 12); expect(m.meet[30]).toBeCloseTo(1 / 3, 12); expect(m.meet[60]).toBeCloseTo(1 / 3, 12); expect(m.utilisation).toBeCloseTo(.4, 12)
    const s = robustSummary('x', [m, { ...m, rep: 1, unmet: .4 }], { level: .5, unmetThreshold: .3, levels: [30] })
    expect(s.meanUnmet).toBeCloseTo(.3, 12); expect(s.cvarUnmet).toBeCloseTo(.4, 12); expect(s.pMeetUnmet).toBe(.5)
  })
})

describe('schema', () => {
  it('schema 5 documents still load and mixed documents round-trip', () => {
    const old = JSON.parse(exportProblem(networkDesign())); old.schema = 5
    expect(parseProblem(JSON.stringify(old)).schema).toBe(6)
    const m = mixedProblem()
    expect(parseProblem(exportProblem(m)).mixed!.budgets).toEqual(m.mixed!.budgets)
  })
  it('rejects invalid mixed fleets', () => {
    const bad = JSON.parse(exportProblem(mixedProblem()))
    bad.mixed.types[0].type = 'nope'; expect(() => parseProblem(JSON.stringify(bad))).toThrow(/Unknown aircraft/)
    const dup = JSON.parse(exportProblem(mixedProblem())); dup.mixed.types[1].type = dup.mixed.types[0].type; expect(() => parseProblem(JSON.stringify(dup))).toThrow(/Duplicate/)
    const neg = JSON.parse(exportProblem(mixedProblem())); neg.mixed.types[0].available = -1; expect(() => parseProblem(JSON.stringify(neg))).toThrow(/availability/)
  })
})
