/**
 * Fleet allocation by expected coverage (MEXCLP style). A demand point is covered by k aircraft within T minutes with
 * probability 1 - q^k, where q is the probability that an aircraft is busy. Aircraft are added one at a time where they
 * raise expected coverage most. This greedy rule is a heuristic and is compared with enumeration on small cases.
 */
import type { Instance } from './instance'

export interface Allocation { counts: number[]; expectedCoverage: number }

export function coverageValue(inst: Instance, open: number[], counts: number[], T: number, q: number) {
  let v = 0
  for (let i = 0; i < inst.n; i++) { let k = 0; for (let a = 0; a < open.length; a++) if (inst.time[open[a] * inst.n + i] <= T) k += counts[a]; v += inst.weights[i] * (1 - Math.pow(q, k)) }
  return v / inst.totalWeight
}

export function allocateFleet(inst: Instance, open: number[], fleet: number, opts: { cap: number; minPerBase?: number; T: number; busy: number; caps?: number[] }): Allocation {
  const min = Math.min(opts.minPerBase ?? 1, opts.cap)
  const cap = open.map((_, a) => Math.min(opts.cap, opts.caps?.[a] ?? opts.cap))
  const counts = open.map((_, a) => Math.min(min, cap[a]))
  let total = counts.reduce((a, b) => a + b, 0)
  const k = new Float64Array(inst.n)
  for (let a = 0; a < open.length; a++) for (let i = 0; i < inst.n; i++) if (inst.time[open[a] * inst.n + i] <= opts.T) k[i] += counts[a]
  while (total < fleet) {
    let bestA = -1, bestGain = -1
    for (let a = 0; a < open.length; a++) {
      if (counts[a] >= cap[a]) continue
      let gain = 0
      for (let i = 0; i < inst.n; i++) if (inst.time[open[a] * inst.n + i] <= opts.T) gain += inst.weights[i] * Math.pow(opts.busy, k[i]) * (1 - opts.busy)
      if (gain > bestGain + 1e-15) { bestGain = gain; bestA = a }
    }
    if (bestA < 0) break
    counts[bestA]++; total++
    for (let i = 0; i < inst.n; i++) if (inst.time[open[bestA] * inst.n + i] <= opts.T) k[i]++
  }
  return { counts, expectedCoverage: coverageValue(inst, open, counts, opts.T, opts.busy) }
}

/** Best allocation by enumerating all compositions. Only for small cases and tests. */
export function allocateExact(inst: Instance, open: number[], fleet: number, opts: { cap: number; minPerBase?: number; T: number; busy: number }): Allocation {
  const min = Math.min(opts.minPerBase ?? 1, opts.cap)
  let best: Allocation = { counts: [], expectedCoverage: -1 }
  const counts: number[] = []
  const recurse = (a: number, left: number) => {
    if (a === open.length) { if (left === 0) { const v = coverageValue(inst, open, counts, opts.T, opts.busy); if (v > best.expectedCoverage) best = { counts: [...counts], expectedCoverage: v } } return }
    for (let c = min; c <= Math.min(opts.cap, left); c++) { counts[a] = c; recurse(a + 1, left - c) }
  }
  recurse(0, fleet)
  return best
}
