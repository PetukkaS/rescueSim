import { cellAreaKm2, distanceKm } from '../geo'
import { libraryProfile } from '../regional/aircraft'
import type { DemandModel } from '../regional/types'
import type { Candidate, DemandPoint, PlanningProblem } from './types'

/** Demand per cell from the weighted Gaussian centres of a demand model, on rows of roughly square cells. Cells below a thousandth of the largest are dropped. */
export function demandSurface(model: DemandModel, bounds: { south: number; north: number; west: number; east: number }, cellKm: number): DemandPoint[] {
  const points: DemandPoint[] = []
  const dLat = cellKm / 111.195
  const totalWeight = model.centres.reduce((s, c) => s + c.weight, 0) || 1
  const raw: DemandPoint[] = []
  for (let lat = bounds.south + dLat / 2; lat < bounds.north; lat += dLat) {
    const dLon = cellKm / (111.195 * Math.max(.2, Math.cos(lat * Math.PI / 180)))
    for (let lon = bounds.west + dLon / 2; lon < bounds.east; lon += dLon) {
      const area = cellAreaKm2(lat - dLat / 2, lat + dLat / 2, dLon)
      let density = 0
      for (const c of model.centres) {
        const d = distanceKm({ lat, lon }, c)
        density += c.weight / totalWeight * Math.exp(-.5 * (d / c.sigmaKm) ** 2) / (2 * Math.PI * c.sigmaKm * c.sigmaKm)
      }
      if (density > 0) raw.push({ lat, lon, weight: density * area, areaKm2: area })
    }
  }
  const peak = Math.max(...raw.map(p => p.weight), 0)
  const kept = raw.filter(p => p.weight >= peak * 1e-3)
  const sum = kept.reduce((s, p) => s + p.weight, 0) || 1
  for (const p of kept) points.push({ ...p, weight: p.weight / sum * model.perDay })
  return points
}

export interface Instance {
  /** Candidate-major travel times: time[j * n + i] in minutes from candidate j to demand point i. */
  time: Float64Array
  weights: Float64Array
  totalWeight: number
  n: number
  m: number
  candidates: Candidate[]
  points: DemandPoint[]
  thresholds: number[]
}

export function travelMinutes(distKm: number, cruiseKnots: number, prepMinutes: number, detour: number) {
  return prepMinutes + distKm * detour / (cruiseKnots * 1.852) * 60
}

export function buildInstance(problem: PlanningProblem, points: DemandPoint[]): Instance {
  const type = libraryProfile(problem.aircraftType)
  if (!type) throw new Error('Unknown aircraft type ' + problem.aircraftType)
  const candidates = problem.candidates.filter(c => c.status !== 'excluded')
  const n = points.length, m = candidates.length
  const time = new Float64Array(m * n)
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) time[j * n + i] = travelMinutes(distanceKm(candidates[j], points[i]), type.cruiseKnots, problem.prepMinutes, problem.detour)
  const weights = Float64Array.from(points, p => p.weight)
  return { time, weights, totalWeight: weights.reduce((a, b) => a + b, 0), n, m, candidates, points, thresholds: problem.thresholds }
}
