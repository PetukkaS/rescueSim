/**
 * Static facility-location objectives and solvers. Exact enumeration gives the optimum of the static objective for
 * small instances. The heuristics (greedy, swap local search, multi-start) make no optimality claim.
 */
import { rng } from '../scenario'
import type { Instance } from './instance'
import type { Layout, Method, ObjectiveId, StaticMetrics } from './types'

export const coverageThreshold = (o: ObjectiveId) => o.startsWith('mclp-') ? Number(o.slice(5)) : 0
/** Points with less than 0.01% of demand are ignored by p-center, which is otherwise driven by single empty cells. */
const centerFloor = (inst: Instance) => inst.totalWeight * 1e-4

function nearest(inst: Instance, open: number[]) {
  const best = new Float64Array(inst.n).fill(Infinity)
  for (const j of open) { const row = j * inst.n; for (let i = 0; i < inst.n; i++) if (inst.time[row + i] < best[i]) best[i] = inst.time[row + i] }
  return best
}

export function metricsOf(inst: Instance, open: number[]): StaticMetrics {
  const best = nearest(inst, open)
  let mean = 0, max = 0
  const covered: Record<number, number> = {}
  for (const T of inst.thresholds) covered[T] = 0
  const floor = centerFloor(inst)
  const order = Array.from({ length: inst.n }, (_, i) => i).sort((a, b) => best[a] - best[b])
  for (let i = 0; i < inst.n; i++) {
    const w = inst.weights[i]
    mean += w * best[i]
    if (w >= floor && best[i] > max) max = best[i]
    for (const T of inst.thresholds) if (best[i] <= T) covered[T] += w
  }
  for (const T of inst.thresholds) covered[T] /= inst.totalWeight
  const quantile = (q: number) => { let acc = 0; for (const i of order) { acc += inst.weights[i]; if (acc >= q * inst.totalWeight) return best[i] } return best[order[order.length - 1]] }
  return { meanMinutes: mean / inst.totalWeight, medianMinutes: quantile(.5), p90Minutes: quantile(.9), maxMinutes: max, covered }
}

/** Loss to minimise, from the nearest-open-base times. */
export function lossFrom(inst: Instance, best: Float64Array, objective: ObjectiveId): number {
  if (objective === 'p-median') { let s = 0; for (let i = 0; i < inst.n; i++) s += inst.weights[i] * best[i]; return s / inst.totalWeight }
  if (objective === 'p-center') { let mx = 0; const floor = centerFloor(inst); for (let i = 0; i < inst.n; i++) if (inst.weights[i] >= floor && best[i] > mx) mx = best[i]; return mx }
  const T = coverageThreshold(objective); let c = 0
  for (let i = 0; i < inst.n; i++) if (best[i] <= T) c += inst.weights[i]
  // Ties at equal coverage (common once a threshold is easy to meet) are broken by a negligible mean-time term.
  let mean = 0; for (let i = 0; i < inst.n; i++) mean += inst.weights[i] * best[i]
  return -c / inst.totalWeight + 1e-9 * (mean / inst.totalWeight) / 100
}
export const lossOf = (inst: Instance, open: number[], objective: ObjectiveId) => lossFrom(inst, nearest(inst, open), objective)

const finish = (inst: Instance, open: number[], objective: ObjectiveId, method: Method, evaluated: number, exact: boolean): Layout =>
  ({ open: [...open].sort((a, b) => a - b), objective, method, loss: lossOf(inst, open, objective), metrics: metricsOf(inst, open), evaluated, exact })

export function combinationCount(m: number, k: number) { let c = 1; for (let i = 1; i <= k; i++) c = c * (m - k + i) / i; return Math.round(c) }
export const EXACT_BUDGET = 3e8
export function exactFeasible(inst: Instance, p: number, forced: number[]) { const k = p - forced.length; return k >= 0 && k <= inst.m - forced.length && combinationCount(inst.m - forced.length, k) * inst.n <= EXACT_BUDGET }

/** Enumerates every set of `p` bases containing the forced ones. Returns null if it would exceed the work budget. */
export function solveExact(inst: Instance, p: number, objective: ObjectiveId, forced: number[] = []): Layout | null {
  if (!exactFeasible(inst, p, forced)) return null
  const free = Array.from({ length: inst.m }, (_, j) => j).filter(j => !forced.includes(j))
  const k = p - forced.length
  const levels: Float64Array[] = Array.from({ length: k + 1 }, () => new Float64Array(inst.n))
  levels[0].set(nearest(inst, forced))
  let best = Infinity, bestSet: number[] = [], evaluated = 0
  const chosen: number[] = []
  const recurse = (start: number, depth: number) => {
    if (depth === k) { evaluated++; const loss = lossFrom(inst, levels[k], objective); if (loss < best - 1e-12) { best = loss; bestSet = [...chosen] } return }
    for (let a = start; a <= free.length - (k - depth); a++) {
      const j = free[a], src = levels[depth], dst = levels[depth + 1], row = j * inst.n
      for (let i = 0; i < inst.n; i++) { const t = inst.time[row + i]; dst[i] = t < src[i] ? t : src[i] }
      chosen[depth] = j
      recurse(a + 1, depth + 1)
    }
  }
  recurse(0, 0)
  return finish(inst, [...forced, ...bestSet], objective, 'exact', evaluated, true)
}

export function solveGreedy(inst: Instance, p: number, objective: ObjectiveId, forced: number[] = []): Layout {
  const open = [...forced]
  let evaluated = 0
  while (open.length < p) {
    let bestJ = -1, bestLoss = Infinity
    for (let j = 0; j < inst.m; j++) { if (open.includes(j)) continue; evaluated++; const loss = lossOf(inst, [...open, j], objective); if (loss < bestLoss - 1e-12) { bestLoss = loss; bestJ = j } }
    if (bestJ < 0) break
    open.push(bestJ)
  }
  return finish(inst, open, objective, 'greedy', evaluated, false)
}

/** Best-improvement single swaps between open (non-forced) and closed candidates, until none improves. */
export function swapSearch(inst: Instance, start: number[], objective: ObjectiveId, forced: number[] = [], method: Method = 'swap'): Layout {
  let open = [...start], loss = lossOf(inst, open, objective), evaluated = 1
  for (let iter = 0; iter < 500; iter++) {
    let improved = false, bestLoss = loss, bestOpen = open
    for (const out of open) {
      if (forced.includes(out)) continue
      for (let j = 0; j < inst.m; j++) {
        if (open.includes(j)) continue
        const next = open.map(x => x === out ? j : x); evaluated++
        const l = lossOf(inst, next, objective)
        if (l < bestLoss - 1e-12) { bestLoss = l; bestOpen = next; improved = true }
      }
    }
    if (!improved) break
    open = bestOpen; loss = bestLoss
  }
  return finish(inst, open, objective, method, evaluated, false)
}

/** Several random starts, each improved by swaps; the best is kept. Deterministic for a given seed. */
export function solveMultiStart(inst: Instance, p: number, objective: ObjectiveId, forced: number[], starts: number, seed: number): Layout {
  const random = rng(seed)
  const free = Array.from({ length: inst.m }, (_, j) => j).filter(j => !forced.includes(j))
  let best: Layout | null = null, evaluated = 0
  const seeds: number[][] = [solveGreedy(inst, p, objective, forced).open]
  for (let s = 0; s < starts; s++) {
    const pool = [...free]
    for (let i = pool.length - 1; i > 0; i--) { const k = Math.floor(random() * (i + 1)); [pool[i], pool[k]] = [pool[k], pool[i]] }
    seeds.push([...forced, ...pool.slice(0, Math.max(0, p - forced.length))])
  }
  for (const s of seeds) { const r = swapSearch(inst, s, objective, forced, 'multistart'); evaluated += r.evaluated; if (!best || r.loss < best.loss - 1e-12) best = r }
  return { ...best!, evaluated, method: 'multistart' }
}

/** Exact when the enumeration fits the budget, otherwise greedy plus multi-start swaps. */
export function solve(inst: Instance, p: number, objective: ObjectiveId, forced: number[], seed: number, starts = 24): Layout {
  return solveExact(inst, p, objective, forced) ?? solveMultiStart(inst, p, objective, forced, starts, seed)
}
