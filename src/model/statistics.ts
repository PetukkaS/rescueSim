export interface Quantiles { mean: number; median: number; p90: number; p95: number }

export function quantile(sorted: readonly number[], p: number) {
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
