import { windVector, currentVector, KNOT_KMH } from '../geo'
import type { XY } from '../geo'
import type { Weather } from '../regional/environment'
import type { Motion } from './types'

export const MOTION_KINDS: Motion['kind'][] = ['stationary', 'random-walk', 'constant-velocity', 'wind', 'current', 'combined']

/** Builds a complete motion from a named kind. Unused terms are zero. */
export function motion(kind: Motion['kind'], parts: Partial<Motion> = {}): Motion {
  const zero: Motion = { kind, windFactor: 0, windAngleDeg: 0, currentFactor: 0, velocityKnots: 0, headingDeg: 0, diffusionKm2PerHour: 0 }
  const defaults: Partial<Motion> = kind === 'wind' ? { windFactor: .03 } : kind === 'current' ? { currentFactor: 1 } : kind === 'combined' ? { windFactor: .03, currentFactor: 1, diffusionKm2PerHour: .3 }
    : kind === 'random-walk' ? { diffusionKm2PerHour: .5 } : {}
  return { ...zero, ...defaults, ...parts, kind }
}

/** Deterministic drift velocity in km/h (east, north). */
export function driftVelocity(m: Motion, w: Weather): XY {
  const wind = windVector(w.windFromDeg, w.windKnots)
  const a = m.windAngleDeg * Math.PI / 180
  const leeway = { x: (wind.x * Math.cos(a) + wind.y * Math.sin(a)) * m.windFactor, y: (-wind.x * Math.sin(a) + wind.y * Math.cos(a)) * m.windFactor }
  const cur = currentVector(w.currentToDeg, w.currentKnots)
  const h = m.headingDeg * Math.PI / 180
  return {
    x: (leeway.x + cur.x * m.currentFactor + m.velocityKnots * Math.sin(h)) * KNOT_KMH,
    y: (leeway.y + cur.y * m.currentFactor + m.velocityKnots * Math.cos(h)) * KNOT_KMH,
  }
}

export const diffusionSigmaKm = (m: Motion, minutes: number) => Math.sqrt(2 * Math.max(0, m.diffusionKm2PerHour) * minutes / 60)
