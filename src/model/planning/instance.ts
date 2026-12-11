import { cellAreaKm2, distanceKm } from '../geo'
import { libraryProfile } from '../regional/aircraft'
import type { DemandModel } from '../regional/types'
import { makeEnvironment } from '../regional/environment'
import { windTriangle } from '../regional/performance'
import { bearing } from '../geo'
import type { AircraftType } from '../regional/aircraft'
import { siteAllows, siteSuitable } from './types'
import type { Candidate, DemandPoint, PlanningProblem } from './types'

/** Candidates a layout may open: not excluded, not rejected, and imported sites only once approved. */
export const usableCandidates = (problem: PlanningProblem) => problem.candidates.filter(siteSuitable)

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

/** One-way minutes from a candidate to a demand point for one aircraft type. Infinity: the type cannot serve the point (not allowed at the site, outside the envelope, or beyond the out-and-back fuel range) when screening is on. */
export function typeTimes(problem: PlanningProblem, type: AircraftType, candidates: Candidate[], points: DemandPoint[]): Float64Array {
  const n = points.length, m = candidates.length
  const time = new Float64Array(m * n)
  const sc = problem.screening
  const env = sc?.environment ? makeEnvironment(problem.simulation.environment) : null
  const usable = Math.max(0, type.fuelKg - type.reserveKg)
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const d = distanceKm(candidates[j], points[i])
    let t = travelMinutes(d, type.cruiseKnots, problem.prepMinutes, problem.detour)
    if (sc && (env || sc.fuel)) {
      let ground = type.cruiseKnots
      if (env) {
        const mid = { lat: (candidates[j].lat + points[i].lat) / 2, lon: (candidates[j].lon + points[i].lon) / 2 }
        const w = env.weather(mid, sc.minute)
        const track = bearing(candidates[j], points[i])
        const out = windTriangle(type.cruiseKnots, track, w.windFromDeg, w.windKnots), back = windTriangle(type.cruiseKnots, (track + 180) % 360, w.windFromDeg, w.windKnots)
        if (w.windKnots > type.limits.maxWindKnots || !out.feasible || !back.feasible || env.icingRisk(w) > (type.limits.maxIcingRisk ?? (type.limits.icingCapable ? 1 : 0)) || w.visibilityKm < type.limits.minVisibilityKm || w.ceilingFt < type.limits.minCeilingFt) { time[j * n + i] = Infinity; continue }
        if (type.limits.maxCrosswindKnots !== undefined && Math.abs(out.crosswindKnots) > type.limits.maxCrosswindKnots) { time[j * n + i] = Infinity; continue }
        ground = out.groundKnots
        t = problem.prepMinutes + d * problem.detour / (ground * 1.852) * 60
        if (sc.fuel) { if ((d * problem.detour / (ground * 1.852) + d * problem.detour / (back.groundKnots * 1.852)) * type.burn.cruise > usable) { time[j * n + i] = Infinity; continue } }
      } else if (2 * d * problem.detour / (ground * 1.852) * type.burn.cruise > usable) { time[j * n + i] = Infinity; continue }
    }
    time[j * n + i] = t
  }
  return time
}

/** Types that take part in stage 1: the mixed fleet's types with at least one aircraft, or the single type. */
export function problemTypes(problem: PlanningProblem): { profile: AircraftType; available: number; cost: number; busy: number }[] {
  const list = problem.mixed ? problem.mixed.types.filter(t => t.available > 0) : [{ type: problem.aircraftType, available: Infinity, cost: problem.aircraftCost, busyFraction: undefined as number | undefined }]
  return list.map(t => {
    const profile = libraryProfile(t.type)
    if (!profile) throw new Error('Unknown aircraft type ' + t.type)
    return { profile, available: t.available, cost: t.cost, busy: t.busyFraction ?? problem.busyFraction }
  })
}

export interface TypeMatrix { id: string; available: number; cost: number; busy: number; /** Candidate-major minutes, Infinity where the type may not serve. */ time: Float64Array }
export const buildInstance = (problem: PlanningProblem, points: DemandPoint[]): Instance => buildInstanceWithTypes(problem, points).instance

export function buildInstanceWithTypes(problem: PlanningProblem, points: DemandPoint[]): { instance: Instance; types: TypeMatrix[] } {
  const candidates = usableCandidates(problem)
  const types = problemTypes(problem)
  if (!types.length) throw new Error('The fleet has no aircraft')
  const n = points.length, m = candidates.length
  // Composite time: the fastest type that may be stationed at the site. With one type and no screening this is the earlier matrix exactly.
  const time = new Float64Array(m * n).fill(Infinity)
  const matrices: TypeMatrix[] = []
  for (const t of types) {
    const tt = typeTimes(problem, t.profile, candidates, points)
    for (let j = 0; j < m; j++) if (!siteAllows(candidates[j], t.profile.id)) tt.fill(Infinity, j * n, (j + 1) * n)
    for (let k = 0; k < tt.length; k++) if (tt[k] < time[k]) time[k] = tt[k]
    matrices.push({ id: t.profile.id, available: t.available, cost: t.cost, busy: t.busy, time: tt })
  }
  const weights = Float64Array.from(points, p => p.weight)
  return { instance: { time, weights, totalWeight: weights.reduce((a, b) => a + b, 0), n, m, candidates, points, thresholds: problem.thresholds }, types: matrices }
}
