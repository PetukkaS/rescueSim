/**
 * Random-origin baseline from the thesis (section 3.1.2 and Appendix A).
 * Origin and target bases are drawn uniformly and independently from all operating bases.
 *
 * 'thesis-script' follows the Appendix A script as printed, including that the origin-to-site leg
 * is only counted when the combined legs exceed the sampled range, and that a refuel detour adds
 * twice the distance between the site and its nearest refuel base.
 * 'thesis-corrected' follows the thesis text: both legs are always flown and refuel stops are routed.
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
  let fuel = draw.fuel
  let minutes = 0
  /** Direct if the remaining fuel allows it, otherwise the shortest route over one refuel base. */
  function fly(from: Point, to: Point) {
    const direct = nm(from, to)
    if (direct <= fuel * profile.rangeNm) {
      fuel -= direct / profile.rangeNm
      minutes += direct / speed * 60
      return true
    }
    let first = 0, second = 0, best = Infinity
    for (const base of bases) {
      if (!base.refuel) continue
      const a = nm(from, base), b = nm(base, to)
      if (a <= fuel * profile.rangeNm && b <= profile.rangeNm && a + b < best) { best = a + b; first = a; second = b }
    }
    if (best === Infinity) return false
    minutes += (first + second) / speed * 60 + profile.refuel + draw.delay
    fuel = 1 - second / profile.rangeNm
    return true
  }
  if (!fly(bases[draw.origin], point)) return null
  const response = minutes
  if (!fly(point, bases[draw.target])) return null
  return { response, total: minutes }
}
