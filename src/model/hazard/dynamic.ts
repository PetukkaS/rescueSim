/**
 * Time-indexed hazards. A hazard is a maximum-depth grid plus an arrival time per cell and a depth-over-time shape, so depth at any
 * time follows from the grid. The shipped Cascadia timeline is DERIVED: the survey data give maximum flow depth and four first-arrival
 * times at the coast; arrival inland, rise, hold and recession are assumptions stated in `TimeModel`, not survey results. Depth in metres.
 */
import { distanceKm } from '../geo'
import { cellPoint } from '../hazard'
import type { HazardLayer } from '../hazard'
import type { Point } from '../scenario'
import { rng, seedFor } from '../scenario'
import type { Incident } from '../regional/types'

export interface TimeModel {
  /** Speed at which the wet front moves inland from the coast, km/h. */
  inlandKmh: number
  /** Minutes from first arrival at a cell to maximum depth, minutes at maximum, minutes to recede. */
  riseMin: number; holdMin: number; recedeMin: number
  /** Share of the maximum depth that remains after the recession (standing water). */
  residual: number
  /** Depths above this are treated as this (feet). The bundled grid has isolated larger values. */
  capFt: number
}
export const DEFAULT_TIME_MODEL: TimeModel = { inlandKmh: 15, riseMin: 8, holdMin: 40, recedeMin: 90, residual: .1, capFt: 60 }
export const FT = .3048

/** Depth shape as a share of the maximum, `since` minutes after the local arrival. */
export function shape(m: TimeModel, since: number): number {
  if (since <= 0) return 0
  if (since < m.riseMin) return since / m.riseMin
  if (since < m.riseMin + m.holdMin) return 1
  if (since < m.riseMin + m.holdMin + m.recedeMin) return 1 - (1 - m.residual) * (since - m.riseMin - m.holdMin) / m.recedeMin
  return m.residual
}

/** Compact hazard stored in a scenario: a coarse display grid (row 0 is the northern edge), enough to draw and to answer depth queries. */
export interface HazardDisplay { bounds: { south: number; north: number; west: number; east: number }; rows: number; cols: number; maxDepthM: number[]; arrivalMin: number[] }
export interface HazardBlock { lat: number; lon: number; exposed: number; arrivalMin: number; depthM: number; region: string }
export interface HazardDemand {
  source: string; note: string
  timeModel: TimeModel
  blocks: HazardBlock[]
  /** Share of exposed persons that need external rescue, and the largest group per incident. */
  trappedShare: number; groupMax: number
  /** Mean delay after arrival before a group calls for help, minutes. */
  delayMean: number
  stretcherShare: number; deadlineMinutes: number
  display: HazardDisplay
}

export function displayIndex(d: HazardDisplay, p: Point): number | null {
  const { south, north, west, east } = d.bounds
  if (p.lat < south || p.lat > north || p.lon < west || p.lon > east) return null
  return Math.min(d.rows - 1, Math.floor((north - p.lat) / (north - south) * d.rows)) * d.cols + Math.min(d.cols - 1, Math.floor((p.lon - west) / (east - west) * d.cols))
}
/** Water depth in metres at a point and minute. Zero outside the grid and before arrival. */
export function depthAt(h: HazardDemand, p: Point, minute: number): number {
  const i = displayIndex(h.display, p)
  if (i === null) return 0
  const max = h.display.maxDepthM[i]
  return max > 0 ? max * shape(h.timeModel, minute - h.display.arrivalMin[i]) : 0
}

/** Arrival minute of every wet cell: inverse-distance-squared interpolation of the survey's first-arrival points, plus the distance to the nearest coastline vertex over the inland speed. */
export function arrivalTimes(layer: HazardLayer, coast: Point[], m: TimeModel): Float32Array {
  const out = new Float32Array(layer.intensity.length).fill(NaN)
  const arr = layer.arrivals ?? []
  if (!arr.length) throw new Error('The hazard layer has no first-arrival points')
  for (let i = 0; i < out.length; i++) {
    if (!(layer.intensity[i] > 0)) continue
    const p = cellPoint(layer, i)
    let num = 0, den = 0
    for (const a of arr) { const d = Math.max(.5, distanceKm(p, a)); const w = 1 / (d * d); num += w * a.minutes; den += w }
    let dc = Infinity
    for (const c of coast) { const d = distanceKm(p, c); if (d < dc) dc = d }
    out[i] = num / den + dc / m.inlandKmh * 60
  }
  return out
}

/** Reduces the full-resolution layer to blocks of about `blockKm` and a coarse display grid. */
export function buildHazardDemand(layer: HazardLayer, coast: Point[], opts: { blockKm?: number; displayRows?: number; model?: Partial<TimeModel>; trappedShare?: number; groupMax?: number; delayMean?: number; stretcherShare?: number; deadlineMinutes?: number; minDepthM?: number; regionOf?: (p: Point) => string } = {}): HazardDemand {
  const model = { ...DEFAULT_TIME_MODEL, ...opts.model }
  const arrival = arrivalTimes(layer, coast, model)
  const minDepth = opts.minDepthM ?? .3
  const depthM = (i: number) => Math.min(layer.intensity[i], model.capFt) * FT
  const { south, north, west, east } = layer.bounds
  const midLat = (south + north) / 2
  const dLat = (opts.blockKm ?? 2) / 111.195, dLon = (opts.blockKm ?? 2) / (111.195 * Math.cos(midLat * Math.PI / 180))
  const bc = Math.ceil((east - west) / dLon)
  const acc = new Map<number, { pop: number; lat: number; lon: number; arr: number; depth: number; n: number }>()
  for (let i = 0; i < layer.intensity.length; i++) {
    const pop = layer.population?.[i] ?? 0
    if (!(layer.intensity[i] > 0) || depthM(i) < minDepth || !(pop > 0)) continue
    const p = cellPoint(layer, i)
    const key = Math.floor((north - p.lat) / dLat) * bc + Math.floor((p.lon - west) / dLon)
    const a = acc.get(key) ?? { pop: 0, lat: 0, lon: 0, arr: Infinity, depth: 0, n: 0 }
    a.pop += pop; a.lat += p.lat * pop; a.lon += p.lon * pop; a.arr = Math.min(a.arr, arrival[i]); a.depth += depthM(i) * pop; a.n++
    acc.set(key, a)
  }
  const blocks: HazardBlock[] = [...acc.entries()].sort((x, y) => x[0] - y[0]).filter(([, a]) => a.pop >= 1)
    .map(([, a]) => { const p = { lat: a.lat / a.pop, lon: a.lon / a.pop }; return { lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4), exposed: Math.round(a.pop), arrivalMin: Math.round(a.arr), depthM: +(a.depth / a.pop).toFixed(2), region: opts.regionOf?.(p) ?? 'C' } })
  const rows = opts.displayRows ?? 90, cols = Math.max(2, Math.round(rows * (east - west) * Math.cos(midLat * Math.PI / 180) / (north - south)))
  const maxDepthM: number[] = new Array(rows * cols).fill(0), arrivalMin: number[] = new Array(rows * cols).fill(0)
  const dispIdx = (i: number) => { const p = cellPoint(layer, i); return Math.min(rows - 1, Math.floor((north - p.lat) / (north - south) * rows)) * cols + Math.min(cols - 1, Math.floor((p.lon - west) / (east - west) * cols)) }
  const seen = new Float32Array(rows * cols).fill(Infinity)
  for (let i = 0; i < layer.intensity.length; i++) {
    if (!(layer.intensity[i] > 0)) continue
    const k = dispIdx(i), d = depthM(i)
    if (d > maxDepthM[k]) maxDepthM[k] = +d.toFixed(2)
    if (arrival[i] < seen[k]) { seen[k] = arrival[i]; arrivalMin[k] = Math.round(arrival[i]) }
  }
  return { source: layer.name, note: 'Derived. Maximum depth and first-arrival points from the survey; inland arrival, rise, hold and recession are assumptions. Not a tsunami forecast or an official map.', timeModel: model, blocks,
    trappedShare: opts.trappedShare ?? .01, groupMax: opts.groupMax ?? 12, delayMean: opts.delayMean ?? 45, stretcherShare: opts.stretcherShare ?? .2, deadlineMinutes: opts.deadlineMinutes ?? 480,
    display: { bounds: layer.bounds, rows, cols, maxDepthM, arrivalMin } }
}

const poisson = (mean: number, u: () => number) => {
  if (mean <= 0) return 0
  if (mean > 40) { const n = Math.round(mean + Math.sqrt(mean) * normal(u)); return Math.max(0, n) }
  const l = Math.exp(-mean); let k = 0, p = 1
  do { k++; p *= u() } while (p > l)
  return k - 1
}
const normal = (u: () => number) => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u())

/** Rescue demand of one replication: for every block, a Poisson number of trapped persons, split into groups that call for help some time after the wave arrives. Deterministic in the seed. */
export function hazardIncidents(h: HazardDemand, seed: number): Incident[] {
  const out: Incident[] = []
  h.blocks.forEach((b, bi) => {
    const u = rng(seedFor(seed, 'hazard-demand', bi))
    let left = poisson(b.exposed * h.trappedShare, u)
    let g = 0
    while (left > 0) {
      const size = Math.min(left, Math.max(1, Math.round(1 + u() * (h.groupMax - 1))))
      left -= size
      const minute = b.arrivalMin + Math.min(600, -Math.log(1 - u()) * h.delayMean)
      out.push({ id: 'h' + bi + '-' + g++, minute: Math.round(minute * 10) / 10, lat: b.lat + (u() - .5) * .01, lon: b.lon + (u() - .5) * .014, people: size, stretchers: Math.round(size * h.stretcherShare), priority: b.depthM >= 2 ? 1 : 2, landing: true,
        category: 'inundation', region: b.region, name: 'Trapped by flood water (block ' + bi + ')', deadlineMinutes: h.deadlineMinutes })
    }
  })
  return out.sort((a, b) => a.minute - b.minute || (a.id < b.id ? -1 : 1))
}

/** Windows in which a straight line (sampled every `stepKm`) carries at least `thresholdM` of water, checked every `stepMin`. */
export function floodedWindows(h: HazardDemand, a: Point, b: Point, horizon: number, thresholdM: number, opts: { stepKm?: number; stepMin?: number } = {}): { from: number; to: number }[] {
  const km = distanceKm(a, b), n = Math.max(1, Math.ceil(km / (opts.stepKm ?? 1))), stepMin = opts.stepMin ?? 10
  const pts: Point[] = Array.from({ length: n + 1 }, (_, i) => ({ lat: a.lat + (b.lat - a.lat) * i / n, lon: a.lon + (b.lon - a.lon) * i / n }))
  const out: { from: number; to: number }[] = []
  let open: number | null = null
  for (let t = 0; t <= horizon; t += stepMin) {
    const wet = pts.some(p => depthAt(h, p, t) >= thresholdM)
    if (wet && open === null) open = t
    if (!wet && open !== null) { out.push({ from: open, to: t }); open = null }
  }
  if (open !== null) out.push({ from: open, to: horizon + 1 })
  return out
}
