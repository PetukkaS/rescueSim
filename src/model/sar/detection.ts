/**
 * Detection model. A single pass past the target has detection probability p(d) = p0 exp(-d^2 / 2 s^2) at lateral
 * distance d. The effective sweep width W is the area under that curve, so s = W / (p0 sqrt(2 pi)). The strip has no
 * end caps: only targets whose projection falls on the flown segment have a chance, one chance per segment piece.
 * Sweep-width values and the factors for visibility, light, altitude and sea state are assumptions of this simulator.
 */
import type { Weather } from '../regional/environment'
import type { Sensor } from './types'
import type { XY } from '../geo'

export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

export function effectiveSweepKm(sensor: Sensor, weather: Weather, daylight: number, altitudeFt: number) {
  const vis = sensor.kind === 'radar' ? 1 : clamp(weather.visibilityKm / Math.max(.1, sensor.referenceVisibilityKm), 0, 1)
  const light = sensor.nightFactor + (1 - sensor.nightFactor) * clamp(daylight, 0, 1)
  const alt = clamp(Math.pow(Math.max(1, altitudeFt) / Math.max(1, sensor.referenceAltitudeFt), sensor.altitudeExponent), .4, 1.4)
  const sea = clamp(1 - sensor.seaStatePenalty * Math.max(0, weather.seaState - 3), .2, 1)
  return sensor.sweepWidthKm * vis * light * alt * sea
}
export const lateralSigma = (sweepKm: number, p0: number) => sweepKm / (clamp(p0, .01, 1) * Math.sqrt(2 * Math.PI))
export const lateralPod = (d: number, sigma: number, p0: number) => sigma <= 0 ? 0 : Math.abs(d) > 4 * sigma ? 0 : p0 * Math.exp(-d * d / (2 * sigma * sigma))

/** One straight stretch of search flying in belief-projection kilometres. */
export interface Piece { aircraft: number; sortie: number; index: number; t0: number; t1: number; a: XY; b: XY; sweepKm: number; p0: number; slice: number }

export function podAt(piece: Piece, q: XY) {
  const dx = piece.b.x - piece.a.x, dy = piece.b.y - piece.a.y, len = Math.hypot(dx, dy)
  if (len < 1e-9 || piece.sweepKm <= 0) return 0
  const ux = dx / len, uy = dy / len, rx = q.x - piece.a.x, ry = q.y - piece.a.y
  const along = rx * ux + ry * uy
  if (along < 0 || along > len) return 0
  return lateralPod(rx * uy - ry * ux, lateralSigma(piece.sweepKm, piece.p0), piece.p0)
}
