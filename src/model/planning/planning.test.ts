import { describe, expect, it } from 'vitest'
import { runReplication } from '../regional/montecarlo'
import { validate } from '../regional/schema'
import { allocateExact, allocateFleet } from './fleet'
import { buildInstance, demandSurface, travelMinutes } from './instance'
import type { Instance } from './instance'
import { dominates, paretoFront, paretoLayers } from './pareto'
import { parseProblem, exportProblem } from './schema'
import { networkDesign } from './scenarios'
import { combinationCount, lossOf, metricsOf, solveExact, solveGreedy, solveMultiStart, swapSearch } from './solvers'
import { configurationId, runStage1, shortlist, simulationScenario } from './twostage'
import type { ObjectiveId } from './types'

/** Hand-made instance: times given directly, weights per point. */
function tiny(time: number[][], weights: number[], thresholds = [30, 60, 90]): Instance {
  const m = time.length, n = weights.length
  return { time: Float64Array.from(time.flat()), weights: Float64Array.from(weights), totalWeight: weights.reduce((a, b) => a + b, 0), n, m, thresholds,
    candidates: time.map((_, j) => ({ id: 'c' + j, name: 'c' + j, lat: 0, lon: 0, region: 'S', status: 'candidate' as const, capacity: 3, cost: 1 })),
    points: weights.map(w => ({ lat: 0, lon: 0, weight: w, areaKm2: 1 })) }
}
function rand(seed: number) { let s = seed; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 }
function randomInstance(m: number, n: number, seed: number) { const r = rand(seed); return tiny(Array.from({ length: m }, () => Array.from({ length: n }, () => 10 + Math.floor(r() * 100))), Array.from({ length: n }, () => 1 + Math.floor(r() * 5))) }
function brute(inst: Instance, p: number, objective: ObjectiveId) {
  let best = Infinity
  const rec = (start: number, chosen: number[]) => {
    if (chosen.length === p) { best = Math.min(best, lossOf(inst, chosen, objective)); return }
    for (let j = start; j < inst.m; j++) rec(j + 1, [...chosen, j])
  }
  rec(0, [])
  return best
}

describe('travel time and demand', () => {
  it('is preparation plus distance at cruise speed', () => {
    expect(travelMinutes(100, 130, 5, 1)).toBeCloseTo(5 + 100 / (130 * 1.852) * 60, 9)
    expect(travelMinutes(100, 130, 5, 1)).toBeCloseTo(29.92, 1)
  })
  it('discretised demand sums to the daily rate', () => {
    const p = networkDesign()
    const pts = demandSurface(p.simulation.demand!, p.simulation.bounds, 40)
    expect(pts.reduce((s, x) => s + x.weight, 0)).toBeCloseTo(p.simulation.demand!.perDay, 6)
  })
})

describe('objectives by hand', () => {
  // Two candidates, three points. Candidate 0 serves points 0,1 quickly; candidate 1 serves point 2.
  const inst = tiny([[10, 20, 100], [100, 100, 15]], [1, 1, 2])
  it('p-median of opening both', () => expect(lossOf(inst, [0, 1], 'p-median')).toBeCloseTo((10 + 20 + 2 * 15) / 4, 9))
  it('p-center is the worst nearest time', () => expect(lossOf(inst, [0], 'p-center')).toBe(100))
  it('coverage is negative covered share', () => {
    expect(lossOf(inst, [0], 'mclp-30')).toBeCloseTo(-2 / 4, 7)
    expect(lossOf(inst, [1], 'mclp-30')).toBeCloseTo(-2 / 4, 7)
    expect(lossOf(inst, [0, 1], 'mclp-30')).toBeCloseTo(-1, 7)
  })
  it('metrics report median, p90 and shares', () => {
    const m = metricsOf(inst, [0, 1])
    expect(m.maxMinutes).toBe(20); expect(m.covered[30]).toBeCloseTo(1, 9); expect(m.covered[60]).toBe(1)
    expect(m.medianMinutes).toBe(15)
  })
})

describe('exact solver', () => {
  const objectives: ObjectiveId[] = ['p-median', 'p-center', 'mclp-30', 'mclp-60']
  it('matches independent brute force on random instances', () => {
    for (const seed of [1, 2, 3]) for (const o of objectives) {
      const inst = randomInstance(9, 14, seed)
      for (const p of [1, 3, 4]) { const r = solveExact(inst, p, o)!; expect(r.loss).toBeCloseTo(brute(inst, p, o), 9); expect(r.open.length).toBe(p); expect(r.evaluated).toBe(combinationCount(9, p)) }
    }
  })
  it('honours forced bases', () => {
    const inst = randomInstance(8, 12, 7)
    const r = solveExact(inst, 3, 'p-median', [2, 5])!
    expect(r.open).toContain(2); expect(r.open).toContain(5); expect(r.open.length).toBe(3)
  })
  it('mean time never worsens as bases are added', () => {
    const inst = randomInstance(10, 20, 11)
    let last = Infinity
    for (let p = 1; p <= 6; p++) { const l = solveExact(inst, p, 'p-median')!.loss; expect(l).toBeLessThanOrEqual(last + 1e-9); last = l }
  })
  it('refuses work above its budget', () => {
    expect(solveExact(randomInstance(60, 2000, 1), 20, 'p-median')).toBeNull()
  })
})

describe('heuristics', () => {
  it('never beat the exact optimum and multistart gets close', () => {
    const gaps: number[] = []
    for (const seed of [1, 2, 3, 4]) for (const o of ['p-median', 'mclp-60'] as ObjectiveId[]) {
      const inst = randomInstance(12, 30, seed), p = 4
      const exact = solveExact(inst, p, o)!
      const g = solveGreedy(inst, p, o), s = swapSearch(inst, g.open, o), ms = solveMultiStart(inst, p, o, [], 12, 5)
      for (const h of [g, s, ms]) { expect(h.loss).toBeGreaterThanOrEqual(exact.loss - 1e-9); expect(h.exact).toBe(false) }
      expect(s.loss).toBeLessThanOrEqual(g.loss + 1e-9)
      expect(ms.loss).toBeLessThanOrEqual(s.loss + 1e-9)
      gaps.push(Math.abs(exact.loss) > 1e-9 ? (ms.loss - exact.loss) / Math.abs(exact.loss) : 0)
    }
    expect(Math.max(...gaps)).toBeLessThan(.1)
  })
  it('is deterministic for a seed', () => {
    const inst = randomInstance(15, 25, 3)
    const a = solveMultiStart(inst, 5, 'p-median', [], 8, 99), b = solveMultiStart(inst, 5, 'p-median', [], 8, 99)
    expect(a.open).toEqual(b.open); expect(a.loss).toBe(b.loss)
  })
  it('keeps forced bases through swaps', () => {
    const inst = randomInstance(12, 20, 5)
    expect(solveMultiStart(inst, 4, 'p-center', [0, 1], 6, 1).open).toEqual(expect.arrayContaining([0, 1]))
  })
})

describe('fleet allocation', () => {
  const inst = randomInstance(5, 25, 21)
  const open = [0, 1, 2, 3]
  it('respects fleet size, minimum and capacity', () => {
    const a = allocateFleet(inst, open, 7, { cap: 3, T: 60, busy: .3 })
    expect(a.counts.reduce((x, y) => x + y, 0)).toBe(7)
    for (const c of a.counts) { expect(c).toBeGreaterThanOrEqual(1); expect(c).toBeLessThanOrEqual(3) }
  })
  it('is close to the enumerated optimum', () => {
    for (const fleet of [5, 6, 8]) {
      const g = allocateFleet(inst, open, fleet, { cap: 3, T: 60, busy: .3 }), e = allocateExact(inst, open, fleet, { cap: 3, T: 60, busy: .3 })
      expect(g.expectedCoverage).toBeLessThanOrEqual(e.expectedCoverage + 1e-9)
      expect(g.expectedCoverage).toBeGreaterThan(e.expectedCoverage * .97)
    }
  })
  it('expected coverage grows with fleet size', () => {
    let last = 0
    for (let f = 4; f <= 10; f++) { const v = allocateFleet(inst, open, f, { cap: 3, T: 60, busy: .3 }).expectedCoverage; expect(v).toBeGreaterThanOrEqual(last - 1e-12); last = v }
  })
})

describe('pareto', () => {
  it('dominance is strict on at least one axis', () => { expect(dominates([1, 1], [1, 1])).toBe(false); expect(dominates([1, 1], [1, 2])).toBe(true) })
  it('front members are not dominated and every other point is dominated by a front member', () => {
    const r = rand(5), pts = Array.from({ length: 60 }, (_, i) => ({ id: 'p' + i, values: [r(), r(), r()] }))
    const front = paretoFront(pts), set = new Set(front)
    for (const p of pts) {
      const dominated = pts.some(q => q.id !== p.id && dominates(q.values, p.values))
      expect(set.has(p.id)).toBe(!dominated)
      if (!set.has(p.id)) expect(front.some(f => dominates(pts.find(q => q.id === f)!.values, p.values))).toBe(true)
    }
    expect(paretoLayers(pts).flat().length).toBe(60)
  })
})

describe('two-stage', () => {
  const problem = networkDesign()
  problem.demandCellKm = 60; problem.basesMin = 8; problem.basesMax = 10; problem.fleetSizes = [10, 12]; problem.simulationHorizonMinutes = 1440
  const stage = runStage1(problem, ['p-median', 'mclp-60'], { starts: 4 })
  it('produces distinct deduplicated configurations that respect fleet constraints', () => {
    expect(stage.configurations.length).toBeGreaterThan(4)
    expect(new Set(stage.configurations.map(c => c.id)).size).toBe(stage.configurations.length)
    for (const c of stage.configurations) {
      expect(Object.values(c.counts).reduce((a, b) => a + b, 0)).toBe(c.aircraft)
      expect(c.id).toBe(configurationId(c.open, c.counts))
      for (const n of Object.values(c.counts)) { expect(n).toBeGreaterThanOrEqual(1); expect(n).toBeLessThanOrEqual(problem.perBaseCap) }
    }
  })
  it('is deterministic', () => {
    const again = runStage1(problem, ['p-median', 'mclp-60'], { starts: 4 })
    expect(again.configurations.map(c => c.id)).toEqual(stage.configurations.map(c => c.id))
  })
  it('forces existing bases when requested', () => {
    const kept = { ...problem, keepExisting: true }
    const s = runStage1(kept, ['p-median'], { starts: 2 })
    const ex = kept.candidates.filter(c => c.status === 'existing').map(c => c.id)
    for (const c of s.configurations) expect(c.open).toEqual(expect.arrayContaining(ex))
  })
  it('shortlist is deterministic, bounded and drawn from stage 1', () => {
    const a = shortlist(problem, stage.configurations, 5), b = shortlist(problem, stage.configurations, 5)
    expect(a.map(c => c.id)).toEqual(b.map(c => c.id)); expect(a.length).toBe(5)
    const ids = new Set(stage.configurations.map(c => c.id)); for (const c of a) expect(ids.has(c.id)).toBe(true)
  })
  it('shortlist length is exactly min(size, available) for every size', () => {
    for (let k = 1; k <= stage.configurations.length + 2; k++) expect(shortlist(problem, stage.configurations, k).length).toBe(Math.min(k, stage.configurations.length))
  })
  it('exact solver refuses more bases than candidates', () => { expect(solveExact(randomInstance(5, 6, 1), 7, 'p-median')).toBeNull() })
  it('simulation scenarios validate, match the configuration and share incident streams', () => {
    const [c1, c2] = shortlist(problem, stage.configurations, 2)
    const s1 = simulationScenario(problem, c1), s2 = simulationScenario(problem, c2)
    expect(() => validate(s1)).not.toThrow()
    expect(s1.fleet.length).toBe(c1.aircraft); expect(s1.sites.filter(s => s.base).length).toBe(c1.open.length)
    expect(s1.seeds).toEqual(s2.seeds); expect(s1.demand).toEqual(s2.demand)
    const r1 = runReplication(s1, 0), r2 = runReplication(s2, 0)
    expect(r1.outcomes.length).toBe(r2.outcomes.length); expect(r1.outcomes.length).toBeGreaterThan(5)
    expect(r1.outcomes.map(o => o.minute)).toEqual(r2.outcomes.map(o => o.minute))
  })
})

describe('problem file', () => {
  it('round trips and rejects bad input', () => {
    const p = networkDesign()
    expect(parseProblem(exportProblem(p)).candidates.length).toBe(p.candidates.length)
    expect(() => parseProblem('{}')).toThrow(); expect(() => parseProblem('x')).toThrow()
    expect(() => parseProblem(JSON.stringify({ ...p, candidates: [p.candidates[0], p.candidates[0]] }))).toThrow(/Duplicate/)
  })
  it('buildInstance excludes excluded candidates', () => {
    const p = networkDesign(); p.candidates[12].status = 'excluded'
    expect(buildInstance(p, [{ lat: 62, lon: 25, weight: 1, areaKm2: 1 }]).m).toBe(p.candidates.length - 1)
  })
})
