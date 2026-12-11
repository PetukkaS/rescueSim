/**
 * Dynamic coverage layers. Four distinct questions, never mixed:
 *  - nominal:     could the whole serviceable fleet, at home with full fuel, reach this cell in time (straight line, no state)?
 *  - available:   could an aircraft that is idle and crewed right now reach it in time (straight line)?
 *  - feasible:    could an idle aircraft fly the whole sortie (outbound, pickup, evacuation, return, reserve) and arrive in time?
 *  - performance: what response time did simulated incidents in this cell actually get?
 * The first two use distance at cruise speed plus preparation time and are optimistic; the third uses the fuel-conserving planner.
 */
import { distanceKm } from '../geo'
import type { Point } from '../scenario'
import type { AircraftType } from './aircraft'
import { makeEnvironment } from './environment'
import type { AircraftTrace, RunResult, Segment } from './engine'
import { planSortie } from './plan'
import type { PlanContext } from './plan'
import type { Incident, RegionalScenario } from './types'

export type CoverageKind = 'nominal' | 'available' | 'feasible' | 'performance'
export interface FleetUnit { id: string; type: string; home: string; region: string; site: string | null; pos: Point; fuelKg: number; phase: string; status: 'idle' | 'mission' | 'down' }

const lerp = (a: Point, b: Point, f: number): Point => ({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f })

/** State of every aircraft at minute t, reconstructed from a recorded trace. */
export function fleetAt(scn: RegionalScenario, trace: AircraftTrace[], t: number): FleetUnit[] {
  const sites = new Map(scn.sites.map(s => [s.id, s]))
  const types = new Map(scn.aircraftTypes.map(x => [x.id, x]))
  return trace.map(a => {
    const type = types.get(a.type)!
    const home = sites.get(a.home)!
    let pos: Point = { lat: home.lat, lon: home.lon }, fuel = type.fuelKg, phase = 'standby', status: FleetUnit['status'] = 'idle', site: string | null = a.home
    const segs = a.segments
    // Binary search for the last segment starting at or before t.
    let lo = 0, hi = segs.length - 1, idx = -1
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (segs[mid].start <= t) { idx = mid; lo = mid + 1 } else hi = mid - 1 }
    if (idx >= 0) {
      const s: Segment = segs[idx]
      if (t < s.end || (s.end === s.start && t === s.start)) {
        const f = s.end > s.start ? (t - s.start) / (s.end - s.start) : 1
        pos = lerp(s.from, s.to, f); fuel = s.fuelStart + (s.fuelEnd - s.fuelStart) * f; phase = s.phase; status = 'mission'; site = s.from.lat === s.to.lat && s.from.lon === s.to.lon ? s.site ?? null : null
      } else {
        // After the segment: still on a mission if the next step follows without a gap, idle after a turnaround.
        const next = segs[idx + 1]
        pos = { ...s.to }; fuel = s.fuelEnd; site = s.site ?? null
        const contiguous = !!next && next.start - s.end < 1e-6
        if (!contiguous && (s.phase as string) === 'turnaround') { phase = 'standby'; status = 'idle'; fuel = type.fuelKg }
        else { phase = s.phase; status = 'mission' }
      }
    }
    if (a.down.some(w => t >= w.from && t < w.to) && status === 'idle') { status = 'down'; phase = 'unavailable' }
    return { id: a.id, type: a.type, home: a.home, region: a.region, site, pos, fuelKg: fuel, phase, status }
  })
}

export interface CoverageGridResult { south: number; north: number; west: number; east: number; side: number; cells: Float32Array; kind: CoverageKind; minutes: number
  /** Share of cells (over the grid weights) with response within the threshold; for performance, share of incidents. */ share: number }

/** Regular lat-lon grid. Cell values are minutes to first arrival (or NaN if not covered). Cell areas differ with latitude: share uses area weights. */
export function coverageGrid(scn: RegionalScenario, fleet: FleetUnit[], t: number, kind: CoverageKind, side: number, run?: RunResult): CoverageGridResult {
  const { south, north, west, east } = scn.bounds
  const cells = new Float32Array(side * side).fill(NaN)
  const types = new Map(scn.aircraftTypes.map(x => [x.id, x]))
  const env = makeEnvironment(scn.environment)
  const sites = scn.sites
  const dLat = (north - south) / side, dLon = (east - west) / side
  let covered = 0, total = 0
  const units = fleet.filter(u => kind === 'nominal' ? u.status !== 'down' || true : u.status === 'idle')
  const ctx: PlanContext = { env, sites, minute: t, isOpen: (site, m) => !(site.closures ?? []).some(w => m >= w.from && m < w.to), intakeLeft: () => Infinity, cache: new Map() }
  const incidents = scn.incidents.length ? scn.incidents : []
  void incidents
  if (kind === 'performance') {
    const sum = new Float32Array(side * side), count = new Uint32Array(side * side)
    for (const o of run?.outcomes ?? []) {
      if (o.firstArrival === null) continue
      const i = Math.min(side - 1, Math.max(0, Math.floor((o.lat - south) / dLat))), j = Math.min(side - 1, Math.max(0, Math.floor((o.lon - west) / dLon)))
      sum[i * side + j] += o.firstArrival; count[i * side + j]++
    }
    for (let k = 0; k < cells.length; k++) if (count[k]) cells[k] = sum[k] / count[k]
    let within = 0, n = 0
    for (const o of run?.outcomes ?? []) { if (o.status === 'pending') continue; n++; if (o.firstArrival !== null && o.firstArrival <= scn.coverageMinutes) within++ }
    return { south, north, west, east, side, cells, kind, minutes: scn.coverageMinutes, share: n ? within / n : 0 }
  }
  for (let i = 0; i < side; i++) {
    const lat = south + (i + .5) * dLat
    const weight = Math.cos(lat * Math.PI / 180)
    for (let j = 0; j < side; j++) {
      const point = { lat, lon: west + (j + .5) * dLon }
      let best = Infinity
      for (const u of units) {
        const type = types.get(u.type)!
        const origin = kind === 'nominal' ? sites.find(s => s.id === u.home)! : u.pos
        const straight = type.prepMinutes + distanceKm(origin, point) / (type.cruiseKnots * 1.852) * 60
        if (kind !== 'feasible') { if (straight < best) best = straight; continue }
        if (straight >= best || straight > scn.coverageMinutes * 1.2) continue
        // Feasible: single person pickup at this cell, plan the whole sortie from the aircraft's current site.
        const at = u.site ? sites.find(s => s.id === u.site) : undefined
        if (!at) continue
        const probe: Incident = { id: 'probe', minute: t, lat: point.lat, lon: point.lon, people: 1, stretchers: 0, priority: 2, landing: false, category: 'probe', region: u.region }
        if (!type.hoist) probe.landing = true
        ctx.minute = t
        const plan = planSortie(ctx, { profile: type as AircraftType, at, atSite: at.id, fuelKg: type.fuelKg, homeBase: u.home, pickups: [{ incident: probe, count: 1 }], destinations: sites.filter(s => s.reception) })
        if ('plan' in plan && plan.plan.arrival < best) best = plan.plan.arrival
      }
      if (Number.isFinite(best)) cells[i * side + j] = best
      total += weight
      if (best <= scn.coverageMinutes) covered += weight
    }
  }
  return { south, north, west, east, side, cells, kind, minutes: scn.coverageMinutes, share: total ? covered / total : 0 }
}
