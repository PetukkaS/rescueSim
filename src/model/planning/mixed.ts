/**
 * Mixed-fleet allocation. Aircraft of several types are stationed at open bases subject to per-type availability, base capacity,
 * site compatibility, a fleet-size limit and a budget (base cost plus aircraft cost). The value is expected coverage: a demand point
 * is uncovered with probability the product of q_t over the aircraft that can reach it within T minutes, q_t being the busy
 * probability of type t. The greedy rule adds the best aircraft by marginal gain, and by gain per cost, and keeps the better result.
 * It is a heuristic; `allocateMixedExact` enumerates small cases for comparison.
 */
import type { Instance, TypeMatrix } from './instance'

export interface MixedOptions {
  T: number
  /** Total aircraft to place (upper bound). */
  fleet: number
  /** Total budget including the cost of opening the bases; Infinity for none. */
  budget: number
  /** Cost of the open bases, counted against the budget. */
  baseCost: number
  /** Aircraft per base limit (problem limit); caps[a] is the open base's own capacity. */
  cap: number
  caps?: number[]
  /** Aircraft at every open base at least. Default 1. */
  minPerBase?: number
}
export interface MixedAllocation {
  /** counts[a][t]: aircraft of type t at the a-th open base. */
  counts: number[][]
  expectedCoverage: number
  aircraftCost: number
  total: number
  /** True when every open base received its minimum. False: the budget or compatibility did not allow it. */
  feasible: boolean
}

const covers = (inst: Instance, types: TypeMatrix[], j: number, t: number, i: number, T: number) => types[t].time[j * inst.n + i] <= T

export function mixedCoverage(inst: Instance, types: TypeMatrix[], open: number[], counts: number[][], T: number) {
  let v = 0
  for (let i = 0; i < inst.n; i++) {
    let u = 1
    for (let a = 0; a < open.length; a++) for (let t = 0; t < types.length; t++) if (counts[a][t] && covers(inst, types, open[a], t, i, T)) u *= Math.pow(types[t].busy, counts[a][t])
    v += inst.weights[i] * (1 - u)
  }
  return v / inst.totalWeight
}

function greedy(inst: Instance, types: TypeMatrix[], open: number[], o: MixedOptions, byRatio: boolean): MixedAllocation {
  const cap = open.map((_, a) => Math.min(o.cap, o.caps?.[a] ?? o.cap))
  const counts = open.map(() => types.map(() => 0))
  const used = types.map(() => 0)
  const u = new Float64Array(inst.n).fill(1)
  let total = 0, spent = o.baseCost
  const baseTotal = (a: number) => counts[a].reduce((x, y) => x + y, 0)
  const gainOf = (a: number, t: number) => { let g = 0; const row = open[a] * inst.n; for (let i = 0; i < inst.n; i++) if (types[t].time[row + i] <= o.T) g += inst.weights[i] * u[i] * (1 - types[t].busy); return g }
  const add = (a: number, t: number) => { counts[a][t]++; used[t]++; total++; spent += types[t].cost; const row = open[a] * inst.n; for (let i = 0; i < inst.n; i++) if (types[t].time[row + i] <= o.T) u[i] *= types[t].busy }
  const allowed = (a: number, t: number) => baseTotal(a) < cap[a] && used[t] < types[t].available && spent + types[t].cost <= o.budget + 1e-9 && total < o.fleet
  const usable = (a: number, t: number) => { const row = open[a] * inst.n; for (let i = 0; i < inst.n; i++) if (isFinite(types[t].time[row + i])) return true; return false }
  let feasible = true
  const minPer = Math.min(o.minPerBase ?? 1, ...cap)
  // Seeding gives every base its minimum. Money is held back for the seeds still to come (cheapest usable type each), so an early expensive choice cannot make a later base unaffordable.
  const cheapest = open.map((_, a) => Math.min(Infinity, ...types.map((t, k) => usable(a, k) ? t.cost : Infinity)))
  const seeds = open.flatMap((_, a) => Array.from({ length: minPer }, () => a))
  for (let s = 0; s < seeds.length; s++) {
    const a = seeds[s]
    const reserve = seeds.slice(s + 1).reduce((x, b) => x + (isFinite(cheapest[b]) ? cheapest[b] : 0), 0)
    let best = -1, bestScore = -Infinity
    for (let t = 0; t < types.length; t++) {
      if (!usable(a, t) || !allowed(a, t) || spent + types[t].cost + reserve > o.budget + 1e-9) continue
      const g = gainOf(a, t), score = byRatio ? g / Math.max(1e-9, types[t].cost) : g
      if (score > bestScore + 1e-15) { bestScore = score; best = t }
    }
    if (best < 0) { feasible = false; break }
    add(a, best)
  }
  for (;;) {
    let bestA = -1, bestT = -1, bestScore = 1e-15
    for (let a = 0; a < open.length; a++) for (let t = 0; t < types.length; t++) {
      if (!usable(a, t) || !allowed(a, t)) continue
      const g = gainOf(a, t), score = byRatio ? g / Math.max(1e-9, types[t].cost) : g
      if (score > bestScore) { bestScore = score; bestA = a; bestT = t }
    }
    if (bestA < 0) break
    add(bestA, bestT)
  }
  return { counts, expectedCoverage: mixedCoverage(inst, types, open, counts, o.T), aircraftCost: spent - o.baseCost, total, feasible }
}

export function allocateMixed(inst: Instance, types: TypeMatrix[], open: number[], o: MixedOptions): MixedAllocation {
  const a = greedy(inst, types, open, o, false), b = greedy(inst, types, open, o, true)
  if (a.feasible !== b.feasible) return a.feasible ? a : b
  return b.expectedCoverage > a.expectedCoverage + 1e-12 ? b : a
}

/** Best allocation by enumeration of every count matrix. Only for small cases and tests. */
export function allocateMixedExact(inst: Instance, types: TypeMatrix[], open: number[], o: MixedOptions): MixedAllocation {
  const cap = open.map((_, a) => Math.min(o.cap, o.caps?.[a] ?? o.cap))
  const minPer = Math.min(o.minPerBase ?? 1, ...cap)
  let best: MixedAllocation = { counts: [], expectedCoverage: -1, aircraftCost: 0, total: 0, feasible: false }
  const counts = open.map(() => types.map(() => 0))
  const cells: [number, number][] = []
  for (let a = 0; a < open.length; a++) for (let t = 0; t < types.length; t++) cells.push([a, t])
  const rec = (k: number, spent: number, total: number) => {
    if (k === cells.length) {
      for (let a = 0; a < open.length; a++) if (counts[a].reduce((x, y) => x + y, 0) < minPer) return
      const v = mixedCoverage(inst, types, open, counts, o.T)
      if (v > best.expectedCoverage) best = { counts: counts.map(r => [...r]), expectedCoverage: v, aircraftCost: spent - o.baseCost, total, feasible: true }
      return
    }
    const [a, t] = cells[k], row = open[a] * inst.n
    let reachable = false
    for (let i = 0; i < inst.n; i++) if (isFinite(types[t].time[row + i])) { reachable = true; break }
    const here = counts[a].reduce((x, y) => x + y, 0)
    const used = counts.reduce((s, r) => s + r[t], 0)
    const maxC = reachable ? Math.min(cap[a] - here, types[t].available - used, o.fleet - total) : 0
    for (let c = 0; c <= maxC; c++) {
      if (spent + c * types[t].cost > o.budget + 1e-9) break
      counts[a][t] = c
      rec(k + 1, spent + c * types[t].cost, total + c)
    }
    counts[a][t] = 0
  }
  rec(0, o.baseCost, 0)
  return best
}
