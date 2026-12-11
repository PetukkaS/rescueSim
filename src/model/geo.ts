/**
 * Geodesy and local-projection helpers.
 *
 * Distances are great-circle distances on a sphere of mean radius 6371.0088 km (error against the WGS-84
 * ellipsoid below about 0.5 %). Regional search geometry is done in a local azimuthal equidistant projection
 * centred on the area of interest, where distance from the centre is exact and the area distortion is small
 * for areas of a few hundred kilometres. Equal latitude-longitude cells do NOT have equal areas; use
 * `cellAreaKm2` for them or work in the projected plane, where cells are equal by construction.
 */
import type { Point } from './scenario'

export const EARTH_RADIUS_KM = 6371.0088
const RAD = Math.PI / 180
export type XY = { x: number; y: number }

/** Longitude wrapped to [-180, 180). */
export const wrapLon = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180
/** Smallest signed longitude difference b - a in degrees, in [-180, 180). */
export const lonDiff = (a: number, b: number) => wrapLon(b - a)
export const clampLat = (lat: number) => Math.max(-90, Math.min(90, lat))
/** Compass bearing from a to b in degrees [0, 360). */
export function bearing(a: Point, b: Point) {
  const phi1 = a.lat * RAD, phi2 = b.lat * RAD, dl = lonDiff(a.lon, b.lon) * RAD
  const y = Math.sin(dl) * Math.cos(phi2)
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dl)
  return (Math.atan2(y, x) / RAD + 360) % 360
}
/** Point reached from `from` after `distanceKm` along a great circle on `bearingDeg`. */
export function destination(from: Point, bearingDeg: number, distanceKm: number): Point {
  const d = distanceKm / EARTH_RADIUS_KM, theta = bearingDeg * RAD, phi1 = from.lat * RAD
  const sinPhi2 = Math.sin(phi1) * Math.cos(d) + Math.cos(phi1) * Math.sin(d) * Math.cos(theta)
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)))
  const lambda = from.lon * RAD + Math.atan2(Math.sin(theta) * Math.sin(d) * Math.cos(phi1), Math.cos(d) - Math.sin(phi1) * sinPhi2)
  return { lat: phi2 / RAD, lon: wrapLon(lambda / RAD) }
}
/** Great-circle distance in km (haversine, stable for small distances). */
export function distanceKm(a: Point, b: Point) {
  const dphi = (b.lat - a.lat) * RAD, dl = lonDiff(a.lon, b.lon) * RAD
  const h = Math.sin(dphi / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dl / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}
/** Great-circle interpolation, fraction 0..1. */
export function interpolate(a: Point, b: Point, fraction: number): Point {
  const d = distanceKm(a, b)
  if (d < 1e-9) return { lat: a.lat, lon: a.lon }
  return destination(a, bearing(a, b), d * fraction)
}
/** Area in km² of the lat-lon cell [south, north] x width degrees of longitude. */
export function cellAreaKm2(south: number, north: number, widthDeg: number) {
  return EARTH_RADIUS_KM ** 2 * widthDeg * RAD * (Math.sin(north * RAD) - Math.sin(south * RAD))
}

/** Azimuthal equidistant projection about a centre. x east, y north, both in km. Valid on the whole sphere except the antipode. */
export class Projection {
  private readonly sinLat: number
  private readonly cosLat: number
  constructor(readonly center: Point) {
    this.sinLat = Math.sin(center.lat * RAD)
    this.cosLat = Math.cos(center.lat * RAD)
  }
  project(p: Point): XY {
    const phi = p.lat * RAD, dl = lonDiff(this.center.lon, p.lon) * RAD
    const cosc = this.sinLat * Math.sin(phi) + this.cosLat * Math.cos(phi) * Math.cos(dl)
    const c = Math.acos(Math.max(-1, Math.min(1, cosc)))
    const k = c < 1e-12 ? 1 : c / Math.sin(c)
    return { x: EARTH_RADIUS_KM * k * Math.cos(phi) * Math.sin(dl),
      y: EARTH_RADIUS_KM * k * (this.cosLat * Math.sin(phi) - this.sinLat * Math.cos(phi) * Math.cos(dl)) }
  }
  unproject({ x, y }: XY): Point {
    const rho = Math.hypot(x, y)
    if (rho < 1e-12) return { lat: this.center.lat, lon: this.center.lon }
    const c = rho / EARTH_RADIUS_KM
    const sinc = Math.sin(c), cosc = Math.cos(c)
    const lat = Math.asin(Math.max(-1, Math.min(1, cosc * this.sinLat + y * sinc * this.cosLat / rho)))
    const lon = this.center.lon * RAD + Math.atan2(x * sinc, rho * this.cosLat * cosc - y * this.sinLat * sinc)
    return { lat: lat / RAD, lon: wrapLon(lon / RAD) }
  }
}

export const centroid = (points: readonly Point[]): Point => {
  if (!points.length) return { lat: 0, lon: 0 }
  // Mean of unit vectors, so groups across the antimeridian work.
  let x = 0, y = 0, z = 0
  for (const p of points) {
    x += Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD); y += Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD); z += Math.sin(p.lat * RAD)
  }
  return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD }
}

/** Ray-casting point-in-polygon in the projected plane. */
export function inPolygon(p: XY, polygon: readonly XY[]) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
export function polygonAreaKm2(polygon: readonly XY[]) {
  let sum = 0
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) sum += polygon[j].x * polygon[i].y - polygon[i].x * polygon[j].y
  return Math.abs(sum) / 2
}
/** Distance from p to segment ab, and the along-segment parameter (unclamped fraction of |ab|). */
export function segmentDistance(p: XY, a: XY, b: XY) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
  const t = len2 < 1e-18 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2
  const c = Math.max(0, Math.min(1, t))
  return { distance: Math.hypot(p.x - (a.x + c * dx), p.y - (a.y + c * dy)), t,
    lateral: Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / Math.max(Math.sqrt(len2), 1e-12) }
}
/** Does the great-circle-ish segment a-b pass within radiusKm of centre? Planar test in a projection about the centre. */
export function crossesCircle(a: Point, b: Point, centre: Point, radiusKm: number) {
  const projection = new Projection(centre)
  return segmentDistance({ x: 0, y: 0 }, projection.project(a), projection.project(b)).distance < radiusKm
}

/**
 * Wind triangle. Returns ground speed (knots) for an aircraft with true airspeed `tas` flying a ground track of
 * `trackDeg` in wind blowing FROM `windFromDeg` at `windKnots`. Drift is corrected by crabbing. If the crosswind
 * exceeds the airspeed the track cannot be held and the result is 0.
 */
export function groundSpeed(tas: number, trackDeg: number, windFromDeg: number, windKnots: number) {
  if (windKnots <= 0) return tas
  const angle = (windFromDeg - trackDeg) * RAD
  const cross = windKnots * Math.sin(angle)
  if (Math.abs(cross) >= tas) return 0
  return Math.max(0, Math.sqrt(tas * tas - cross * cross) - windKnots * Math.cos(angle))
}
/** East and north components in knots of a wind blowing FROM `fromDeg`. */
export const windVector = (fromDeg: number, knots: number): XY => ({ x: -knots * Math.sin(fromDeg * RAD), y: -knots * Math.cos(fromDeg * RAD) })
/** East and north components of a current flowing TOWARD `toDeg`. */
export const currentVector = (toDeg: number, knots: number): XY => ({ x: knots * Math.sin(toDeg * RAD), y: knots * Math.cos(toDeg * RAD) })
export const KNOT_KMH = 1.852
