export interface Quantiles { mean: number; median: number; p90: number; p95: number }
export type Interval = { low: number; high: number }

export function quantile(sorted: ArrayLike<number>, p: number) {
  if (!sorted.length) return null
  const index = (sorted.length - 1) * p
  const lower = Math.floor(index)
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower)
}

export function describe(values: number[]): Quantiles | null {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  return { mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    median: quantile(values, .5)!, p90: quantile(values, .9)!, p95: quantile(values, .95)! }
}

/** 95 % Wilson score interval for a Monte Carlo proportion. */
export function wilson(successes: number, trials: number): Interval {
  if (!trials) return { low: 0, high: 1 }
  const z = 1.959964, p = successes / trials, scale = 1 + z * z / trials
  const centre = (p + z * z / (2 * trials)) / scale
  const half = z * Math.sqrt(p * (1 - p) / trials + z * z / (4 * trials * trials)) / scale
  return { low: successes === 0 ? 0 : Math.max(0, centre - half), high: successes === trials ? 1 : Math.min(1, centre + half) }
}

/** 95 % normal-approximation interval for a Monte Carlo mean. Null with fewer than two samples. */
export function meanInterval(values: ArrayLike<number>): Interval | null {
  const n = values.length
  if (n < 2) return null
  let mean = 0
  for (let i = 0; i < n; i++) mean += values[i] / n
  let squares = 0
  for (let i = 0; i < n; i++) squares += (values[i] - mean) ** 2
  const half = 1.959964 * Math.sqrt(squares / (n - 1) / n)
  return { low: mean - half, high: mean + half }
}

/** Quantile of a histogram over [0, width * bins], interpolated within the bin. */
export function histogramQuantile(counts: ArrayLike<number>, width: number, p: number) {
  let total = 0
  for (let i = 0; i < counts.length; i++) total += counts[i]
  if (!total) return null
  const target = p * total
  let seen = 0
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] && seen + counts[i] >= target) return (i + (target - seen) / counts[i]) * width
    seen += counts[i]
  }
  return counts.length * width
}
