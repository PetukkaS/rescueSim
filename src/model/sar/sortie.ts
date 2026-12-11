/** Builds a timed, fuel-accounted sortie for one aircraft: depart base, transit, search legs at search speed, return with reserve. */
import { groundSpeed, KNOT_KMH } from '../geo'
import type { Projection, XY } from '../geo'
import type { AircraftType } from '../regional/aircraft'
import type { EnvironmentProvider } from '../regional/environment'
import type { Piece } from './detection'
import { effectiveSweepKm } from './detection'
import type { Sensor } from './types'

export interface FlightSegment { t0: number; t1: number; a: XY; b: XY; kind: 'prep' | 'transit' | 'search' | 'return'; fuelStart: number; fuelEnd: number }
export interface Sortie {
  segments: FlightSegment[]
  pieces: Piece[]
  /** Remaining route if the sortie ended before the pattern was finished, starting at the point where it was cut. */
  remaining: XY[]
  startMinute: number
  landMinute: number
  readyMinute: number
  fuelUsedKg: number
  flightMinutes: number
  searchMinutes: number
  sweptKm2: number
  completed: boolean
}

const bearingXY = (a: XY, b: XY) => (Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI + 360) % 360

/** Search minutes available if the aircraft flies `legKm` to the area and back (no wind), used by allocation to size areas. */
export function searchBudgetMinutes(type: AircraftType, fuelKg: number, entryKm: number) {
  const out = entryKm / (type.cruiseKnots * KNOT_KMH) * 60
  const fuelAvail = fuelKg - type.reserveKg - 2 * out * type.burn.cruise / 60
  const byFuel = fuelAvail / (type.burn.search / 60)
  const byEndurance = type.enduranceMinutes - type.prepMinutes - 2 * out
  return Math.max(0, Math.min(byFuel, byEndurance))
}

export function buildSortie(args: {
  type: AircraftType; base: XY; route: XY[]; startMinute: number; fuelKg: number; env: EnvironmentProvider; proj: Projection; sensor: Sensor
  altitudeFt: number; sortie: number; aircraftIndex: number; sliceMinutes: number
}): Sortie {
  const { type, base, route, env, proj, sensor } = args
  const segments: FlightSegment[] = []
  const pieces: Piece[] = []
  const wx = env.weather(proj.unproject(base), args.startMinute)
  const daylight = env.daylight(proj.unproject(base), args.startMinute)
  const sweep = effectiveSweepKm(sensor, wx, daylight, args.altitudeFt)
  let t = args.startMinute + type.prepMinutes, fuel = args.fuelKg, pos = base
  segments.push({ t0: args.startMinute, t1: t, a: base, b: base, kind: 'prep', fuelStart: fuel, fuelEnd: fuel - type.burn.ground * type.prepMinutes / 60 })
  fuel = segments[0].fuelEnd
  const fuelStart = args.fuelKg
  const gsAt = (a: XY, b: XY, tas: number) => Math.max(20, groundSpeed(tas, bearingXY(a, b), wx.windFromDeg, wx.windKnots)) * KNOT_KMH
  const returnFuel = (from: XY) => { const d = Math.hypot(from.x - base.x, from.y - base.y); return d / gsAt(from, base, type.cruiseKnots) * type.burn.cruise }
  const needed = (from: XY) => type.reserveKg + returnFuel(from)
  const flightStart = t
  let searchMin = 0, sweptKm2 = 0, completed = true, remaining: XY[] = []
  let pieceIndex = 0
  const fly = (to: XY, kind: 'transit' | 'search', tas: number, burnPerH: number): { reached: boolean; end: XY } => {
    const dist = Math.hypot(to.x - pos.x, to.y - pos.y)
    if (dist < 1e-9) return { reached: true, end: pos }
    const gs = gsAt(pos, to, tas), minutes = dist / gs * 60
    const burn = burnPerH / 60 * minutes
    const enduranceLeft = type.enduranceMinutes - (t - flightStart)
    // Largest fraction of the leg that keeps enough fuel and endurance to get home afterwards.
    let f = 1
    const endPoint = (frac: number) => ({ x: pos.x + (to.x - pos.x) * frac, y: pos.y + (to.y - pos.y) * frac })
    const ok = (frac: number) => fuel - burn * frac >= needed(endPoint(frac)) && minutes * frac + returnFuel(endPoint(frac)) / type.burn.cruise * 60 <= enduranceLeft
    if (!ok(1)) { let lo = 0, hi = 1; for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid } f = lo }
    if (f > 1e-6) {
      const end = endPoint(f), m = minutes * f
      segments.push({ t0: t, t1: t + m, a: pos, b: end, kind, fuelStart: fuel, fuelEnd: fuel - burn * f })
      if (kind === 'search') {
        // Split at slice boundaries so each piece belongs to exactly one slice.
        let ta = t, a = pos
        while (ta < t + m - 1e-9) {
          const sliceEnd = (Math.floor(ta / args.sliceMinutes + 1e-9) + 1) * args.sliceMinutes
          const tb = Math.min(t + m, sliceEnd), fb = (tb - t) / m
          const b = { x: pos.x + (end.x - pos.x) * fb, y: pos.y + (end.y - pos.y) * fb }
          pieces.push({ aircraft: args.aircraftIndex, sortie: args.sortie, index: pieceIndex++, t0: ta, t1: tb, a, b, sweepKm: sweep, p0: sensor.p0, slice: Math.floor(ta / args.sliceMinutes + 1e-9) })
          sweptKm2 += sweep * Math.hypot(b.x - a.x, b.y - a.y)
          ta = tb; a = b
        }
        searchMin += m
      }
      fuel -= burn * f; t += m; pos = end
    }
    return { reached: f >= 1 - 1e-9, end: pos }
  }
  const blockers = route
  for (let i = 0; i < blockers.length; i++) {
    const target = blockers[i]
    const isTransit = i === 0
    const r = isTransit ? fly(target, 'transit', type.cruiseKnots, type.burn.cruise) : fly(target, 'search', type.searchKnots, type.burn.search)
    if (!r.reached) { completed = false; remaining = [r.end, ...(isTransit ? blockers.slice(0) : [target, ...blockers.slice(i + 1)])]; if (isTransit) remaining = blockers.slice(); break }
  }
  // Home.
  const homeStart = pos
  const dHome = Math.hypot(homeStart.x - base.x, homeStart.y - base.y)
  if (dHome > 1e-9) {
    const gs = gsAt(homeStart, base, type.cruiseKnots), m = dHome / gs * 60
    segments.push({ t0: t, t1: t + m, a: homeStart, b: base, kind: 'return', fuelStart: fuel, fuelEnd: fuel - type.burn.cruise / 60 * m })
    fuel -= type.burn.cruise / 60 * m; t += m
  }
  const refuelMin = Math.max(0, (type.fuelKg * 1 - fuel)) / Math.max(1, type.refuelKgPerMinute)
  return { segments, pieces, remaining, startMinute: args.startMinute, landMinute: t, readyMinute: t + type.turnaroundMinutes + refuelMin, fuelUsedKg: fuelStart - fuel, flightMinutes: t - flightStart, searchMinutes: searchMin, sweptKm2, completed }
}
