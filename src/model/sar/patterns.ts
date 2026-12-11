/** Search pattern generators. All coordinates are kilometres in the belief projection (x east, y north). */
import type { XY } from '../geo'
import type { Box } from './types'

const rad = Math.PI / 180
/** Box-local (u along the first axis, v across) to projection coordinates. rotDeg is the bearing of the u axis from north. */
export function boxToXY(box: Box, u: number, v: number): XY {
  const t = box.rotDeg * rad
  return { x: box.cx + u * Math.sin(t) + v * Math.cos(t), y: box.cy + u * Math.cos(t) - v * Math.sin(t) }
}
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)

/** Boustrophedon tracks of length `legKm` stacked `spacingKm` apart over a box. Legs run along u if alongU, else along v. Starts at the end nearest `from`. */
function tracks(box: Box, spacingKm: number, alongU: boolean, from: XY): XY[] {
  const len = alongU ? box.w : box.h, span = alongU ? box.h : box.w
  const count = Math.max(1, Math.ceil(span / Math.max(.05, spacingKm) - 1e-9))
  const gap = span / count
  const pts: XY[] = []
  for (let k = 0; k < count; k++) {
    const off = -span / 2 + (k + .5) * gap
    const forward = k % 2 === 0
    const p = alongU ? [boxToXY(box, -len / 2, off), boxToXY(box, len / 2, off)] : [boxToXY(box, off, -len / 2), boxToXY(box, off, len / 2)]
    if (!forward) p.reverse()
    pts.push(...p)
  }
  // Try both ends and both directions of stacking; keep the entry nearest the aircraft.
  const reversed = [...pts].reverse()
  return dist(from, pts[0]) <= dist(from, reversed[0]) ? pts : reversed
}

/** Parallel track: legs along the longer side of the box. */
export const parallelTrack = (box: Box, spacingKm: number, from: XY) => tracks(box, spacingKm, box.w >= box.h, from)
/** Creeping line: legs across the shorter side, advancing along the longer side. */
export const creepingLine = (box: Box, spacingKm: number, from: XY) => tracks(box, spacingKm, box.w < box.h, from)

/** Expanding square from the datum with legs S, S, 2S, 2S, 3S, ... turning right, until the pattern passes `maxRadiusKm`. */
export function expandingSquare(datum: XY, spacingKm: number, maxRadiusKm: number, startBearingDeg: number): XY[] {
  const pts: XY[] = [datum]
  let p = datum, bearing = startBearingDeg, count = 0
  while (Math.max(Math.abs(p.x - datum.x), Math.abs(p.y - datum.y)) < maxRadiusKm + spacingKm && count < 400) {
    const len = (Math.floor(count / 2) + 1) * spacingKm
    p = { x: p.x + len * Math.sin(bearing * rad), y: p.y + len * Math.cos(bearing * rad) }
    pts.push(p)
    bearing = (bearing + 90) % 360
    count++
  }
  return pts
}

/** Sector search: equilateral triangles of side R from the datum, each set rotated `rotateDeg` from the last. */
export function sectorSearch(datum: XY, radiusKm: number, startBearingDeg: number, sets = 3, rotateDeg = 30): XY[] {
  const pts: XY[] = [datum]
  for (let s = 0; s < sets; s++) {
    const b = startBearingDeg + s * rotateDeg
    const p1 = { x: datum.x + radiusKm * Math.sin(b * rad), y: datum.y + radiusKm * Math.cos(b * rad) }
    const p2 = { x: datum.x + radiusKm * Math.sin((b + 60) * rad), y: datum.y + radiusKm * Math.cos((b + 60) * rad) }
    pts.push(p1, p2, datum)
  }
  return pts
}

export const routeLength = (r: XY[]) => r.reduce((s, p, i) => i ? s + dist(r[i - 1], p) : 0, 0)
