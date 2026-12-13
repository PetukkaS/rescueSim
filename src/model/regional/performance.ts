/**
 * Wind-aware flight performance (documented simplification, not certified performance).
 *
 * Wind triangle for a constant true airspeed, constant wind and a ground track held by crabbing. The aircraft needs
 * a heading rotated into the wind by the wind correction angle; ground speed is the along-track component of
 * airspeed plus wind. If the crosswind component reaches the airspeed the track cannot be held (infeasible).
 * Degradation (speed and burn factors with precipitation, cold and gusty wind) is separate from the hard limits in
 * the aircraft profile. All factors are assumed, illustrative values.
 */
import { windVector } from '../geo'
import type { Weather } from './environment'
import type { AircraftType } from './aircraft'

export interface WindTriangle {
  feasible: boolean
  groundKnots: number
  /** Heading to fly, degrees true. */
  headingDeg: number
  /** Heading minus track, degrees, positive to the right. */
  correctionDeg: number
  /** Positive when the wind opposes the track. */
  headwindKnots: number
  /** Positive when the wind blows toward the right of the track. */
  crosswindKnots: number
}
const RAD = Math.PI / 180
export function windTriangle(tasKnots: number, trackDeg: number, windFromDeg: number, windKnots: number): WindTriangle {
  const angle = (windFromDeg - trackDeg) * RAD
  const head = windKnots * Math.cos(angle)
  const crossFromRight = windKnots * Math.sin(angle)
  if (windKnots <= 0) return { feasible: true, groundKnots: tasKnots, headingDeg: trackDeg, correctionDeg: 0, headwindKnots: 0, crosswindKnots: 0 }
  // Wind from the right of the track pushes the aircraft left; the crab is into the wind (to the right).
  const sinWca = crossFromRight / tasKnots
  if (Math.abs(sinWca) >= 1) return { feasible: false, groundKnots: 0, headingDeg: trackDeg, correctionDeg: 0, headwindKnots: head, crosswindKnots: crossFromRight }
  const wca = Math.asin(sinWca) / RAD
  const ground = tasKnots * Math.cos(wca * RAD) - head
  return { feasible: ground > 0, groundKnots: Math.max(0, ground), headingDeg: ((trackDeg + wca) % 360 + 360) % 360, correctionDeg: wca, headwindKnots: head, crosswindKnots: crossFromRight }
}
/** Same triangle through the wind vector, used to cross-check the closed form. */
export function groundSpeedByVectors(tasKnots: number, trackDeg: number, windFromDeg: number, windKnots: number) {
  const w = windVector(windFromDeg, windKnots)
  const ux = Math.sin(trackDeg * RAD), uy = Math.cos(trackDeg * RAD)
  const along = w.x * ux + w.y * uy, across = -w.x * uy + w.y * ux
  if (Math.abs(across) >= tasKnots) return 0
  return Math.max(0, Math.sqrt(tasKnots * tasKnots - across * across) + along)
}

export interface Degradation { speedFactor: number; burnFactor: number }
/** Assumed: each mm/h of precipitation costs 1.5 % of speed (at most 15 %); below 0 C burn rises 0.3 % per degree (at most 10 %); wind above 70 % of the limit raises burn up to 8 %. */
export function degradation(profile: AircraftType, w: Weather): Degradation {
  const p = Math.max(0, w.precipitationMmH ?? 0)
  const cold = Math.min(10, Math.max(0, -w.temperatureC) * .3)
  const windShare = Math.max(0, w.windKnots / Math.max(1, profile.limits.maxWindKnots) - .7) / .3
  return { speedFactor: 1 - Math.min(.15, p * .015), burnFactor: 1 + cold / 100 + Math.min(.08, windShare * .08) }
}
