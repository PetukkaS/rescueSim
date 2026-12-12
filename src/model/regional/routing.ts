/**
 * Detour routing around exclusion areas: a visibility graph over inflated obstacle polygons, shortest path by
 * Dijkstra, in a local azimuthal equidistant projection (distances from its centre are exact; a few hundred
 * kilometres across the distortion is small). Obstacles are circles or simple polygons. A safety margin inflates
 * them. The result is a polyline of straight great-circle-ish legs. It is a simplified planning aid, not an
 * approved aviation or maritime navigation product.
 *
 * Inflation: circles become regular polygons circumscribed about the margin-inflated circle, so straight edges never
 * cut inside it. Polygon vertices move outward along the mitre of their adjacent edge normals (limited to 3x the
 * margin at sharp corners).
 */
import type { XY } from '../geo'
import { inPolygon } from '../geo'

export type Ring = XY[]
const CIRCLE_SIDES = 16

export function circleRing(centre: XY, radiusKm: number): Ring {
  const r = radiusKm / Math.cos(Math.PI / CIRCLE_SIDES)
  return Array.from({ length: CIRCLE_SIDES }, (_, i) => ({ x: centre.x + r * Math.cos(2 * Math.PI * i / CIRCLE_SIDES), y: centre.y + r * Math.sin(2 * Math.PI * i / CIRCLE_SIDES) }))
}

const signedArea = (ring: Ring) => { let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j].x * ring[i].y - ring[i].x * ring[j].y; return s / 2 }
export function inflate(ring: Ring, marginKm: number): Ring {
  if (marginKm <= 0) return ring
  const ccw = signedArea(ring) > 0
  const n = ring.length
  return ring.map((p, i) => {
    const a = ring[(i + n - 1) % n], b = ring[(i + 1) % n]
    const norm = (u: XY, v: XY): XY => { const dx = v.x - u.x, dy = v.y - u.y, l = Math.hypot(dx, dy) || 1; return ccw ? { x: dy / l, y: -dx / l } : { x: -dy / l, y: dx / l } }
    const n1 = norm(a, p), n2 = norm(p, b)
    let mx = n1.x + n2.x, my = n1.y + n2.y
    const ml = Math.hypot(mx, my) || 1
    mx /= ml; my /= ml
    const cos = Math.max(.3333, mx * n1.x + my * n1.y)
    return { x: p.x + mx * marginKm / cos, y: p.y + my * marginKm / cos }
  })
}

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
const EPS = 1e-9
/** Segments cross at a point interior to both (touching at ends or running along an edge does not count). */
function properCross(a: XY, b: XY, c: XY, d: XY) {
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b)
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
}
export function segmentBlocked(a: XY, b: XY, rings: Ring[]) {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (properCross(a, b, ring[j], ring[i])) return true
    // A chord between two vertices of a convex ring crosses no edge properly but runs through the interior.
    if (inPolygon(mid, ring) && !onBoundary(mid, ring)) return true
  }
  return false
}
function onBoundary(p: XY, ring: Ring) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i]
    if (Math.abs(cross(a, b, p)) < 1e-7 && p.x >= Math.min(a.x, b.x) - 1e-9 && p.x <= Math.max(a.x, b.x) + 1e-9 && p.y >= Math.min(a.y, b.y) - 1e-9 && p.y <= Math.max(a.y, b.y) + 1e-9) return true
  }
  return false
}
export const strictlyInside = (p: XY, ring: Ring) => inPolygon(p, ring) && !onBoundary(p, ring)

/** Shortest obstacle-avoiding polyline from a to b through the (already inflated) rings, or null when an end lies inside an obstacle or no path exists. */
export function shortestPath(a: XY, b: XY, rings: Ring[]): XY[] | null {
  if (rings.some(r => strictlyInside(a, r) || strictlyInside(b, r))) return null
  if (!segmentBlocked(a, b, rings)) return [a, b]
  const nodes: XY[] = [a, b]
  for (const r of rings) for (const p of r) if (!rings.some(q => q !== r && strictlyInside(p, q))) nodes.push(p)
  const n = nodes.length
  const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n)
  dist[0] = 0
  for (let step = 0; step < n; step++) {
    let u = -1
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i
    if (u < 0 || dist[u] === Infinity) break
    if (u === 1) break
    done[u] = 1
    for (let v = 0; v < n; v++) {
      if (done[v]) continue
      const d = dist[u] + Math.hypot(nodes[u].x - nodes[v].x, nodes[u].y - nodes[v].y)
      if (d < dist[v] - 1e-12 && !segmentBlocked(nodes[u], nodes[v], rings)) { dist[v] = d; prev[v] = u }
    }
  }
  if (dist[1] === Infinity) return null
  const path: XY[] = []
  for (let v = 1; v >= 0; v = prev[v]) { path.push(nodes[v]); if (v === 0) break }
  return path.reverse()
}
