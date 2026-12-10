/**
 * Random-origin baseline from the thesis (section 3.1.2 and Appendix A).
 * Origin and target bases are drawn uniformly and independently from all operating bases.
 *
 * 'thesis-script' follows the Appendix A script as printed, including that the origin-to-site leg
 * is only counted when the combined legs exceed the sampled range, and that a refuel detour adds
 * twice the distance between the site and its nearest refuel base.
 * 'thesis-corrected' follows the thesis text: both legs are always flown and refuel stops are routed.
 * It takes the feasible itinerary with the least total time, with at most one stop per leg and no reserve.
 */
import { km, NM_KM } from './scenario'
import type { Location, Point, Profile } from './scenario'

export type ThesisDraw = { origin: number; target: number; weather: number; delay: number; fuel: number }
export type ThesisResult = { response: number | null; total: number } | null

export function drawThesis(random: () => number, bases: readonly Location[],
  speedMin: number, speedMax: number, delayMin: number, delayMax: number): ThesisDraw {
  const origin = Math.floor(random() * bases.length)
  const target = Math.floor(random() * bases.length)
  const weather = speedMin + (speedMax - speedMin) * random()
  const delay = delayMin + Math.floor(random() * (delayMax - delayMin + 1))
  const partial = .25 + .75 * random()
  return { origin, target, weather, delay, fuel: bases[origin].refuel ? 1 : partial }
}

const nm = (a: Point, b: Point) => km(a, b) / NM_KM

export function thesisScript(point: Point, bases: readonly Location[], profile: Profile, draw: ThesisDraw): ThesisResult {
  const origin = bases[draw.origin], target = bases[draw.target]
  const range = profile.rangeNm * draw.fuel
  let nearest: Location | undefined
  let nearestDistance = Infinity
  for (const base of bases) {
    if (!base.refuel) continue
    const distance = nm(base, point)
    if (distance < nearestDistance) { nearest = base; nearestDistance = distance }
  }
  const out = nm(origin, point), back = nm(point, target)
  let distance = 0, stops = 0
  if (out > range) {
    if (!nearest) return null
    distance += nearestDistance + nm(nearest, point)
    stops += profile.refuel + draw.delay
  }
  if (out + back > range) {
    if (target.refuel) distance += out
    else {
      if (!nearest) return null
      distance += nearestDistance + nm(nearest, point)
      stops += profile.refuel + draw.delay
    }
  }
  distance += back
  return { response: null, total: stops + distance / (profile.knots * draw.weather) * 60 }
}

export function thesisCorrected(point: Point, bases: readonly Location[], profile: Profile, draw: ThesisDraw): ThesisResult {
  const speed = profile.knots * draw.weather
  const stop = profile.refuel + draw.delay
  const start = draw.fuel * profile.rangeNm
  /** Direct, then one stop at each refuel base, for a leg that starts with `fuel` miles of range. */
  function legs(from: Point, to: Point, fuel: number) {
    const options: { minutes: number; left: number }[] = []
    const direct = nm(from, to)
    if (direct <= fuel) options.push({ minutes: direct / speed * 60, left: fuel - direct })
    for (const base of bases) {
      if (!base.refuel) continue
      const a = nm(from, base), b = nm(base, to)
      if (a <= fuel && b <= profile.rangeNm) options.push({ minutes: (a + b) / speed * 60 + stop, left: profile.rangeNm - b })
    }
    return options
  }
  // The outbound choice must be made with the return in view: refuelling early can be the only way back.
  let best: ThesisResult = null
  for (const out of legs(bases[draw.origin], point, start)) {
    if (best && out.minutes >= best.total) continue
    for (const back of legs(point, bases[draw.target], out.left)) {
      const total = out.minutes + back.minutes
      if (!best || total < best.total) best = { response: out.minutes, total }
    }
  }
  return best
}
