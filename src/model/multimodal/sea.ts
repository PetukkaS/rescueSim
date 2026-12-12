/**
 * Land-avoiding sea routes. Land rings are inflated by a margin and every vertex pair is tested for visibility lazily; a query adds its
 * two end points. Shortest path by Dijkstra over the visibility graph, in a local azimuthal equidistant projection. A planning aid on
 * coarse coastlines, not an approved navigation product. Points inside inflated land have no sea route.
 */
import { Projection } from '../geo'
import { destination } from '../geo'
import type { XY } from '../geo'
import type { Point } from '../scenario'
import { inflate, segmentBlocked, strictlyInside } from '../regional/routing'
import type { Ring } from '../regional/routing'

export interface SeaRoute { km: number; points: Point[] }

export class SeaRouter {
  private readonly rings: Ring[]
  private readonly vertices: XY[] = []
  private readonly vis: Int8Array
  private readonly proj: Projection
  private readonly cache = new Map<string, SeaRoute | null>()
  constructor(land: [number, number][][], centre: Point, readonly marginKm: number) {
    this.proj = new Projection(centre)
    this.rings = land.map(r => inflate(r.map(([lat, lon]) => this.proj.project({ lat, lon })), marginKm))
    for (const r of this.rings) for (const p of r) if (!this.rings.some(q => q !== r && strictlyInside(p, q))) this.vertices.push(p)
    this.vis = new Int8Array(this.vertices.length * this.vertices.length).fill(-1)
  }
  private readonly snaps = new Map<string, { point: Point; km: number } | null>()
  /** The nearest water point within `maxKm`, searched outwards on 24 bearings. Harbours on a coarse coastline fall inside the inflated land, so a vessel uses the water point next to them. */
  snap(p: Point, maxKm = 10): { point: Point; km: number } | null {
    if (this.onWater(p)) return { point: p, km: 0 }
    const key = p.lat.toFixed(4) + ',' + p.lon.toFixed(4)
    const hit = this.snaps.get(key)
    if (hit !== undefined) return hit
    let found: { point: Point; km: number } | null = null
    for (let r = .5; r <= maxKm && !found; r += .5) {
      for (let k = 0; k < 24; k++) { const q = destination(p, k * 15, r); if (this.onWater(q)) { found = { point: q, km: r }; break } }
    }
    this.snaps.set(key, found)
    return found
  }
  get vertexCount() { return this.vertices.length }
  /** False when the point lies inside inflated land (a vessel cannot be there). */
  onWater(p: Point) { const q = this.proj.project(p); return !this.rings.some(r => strictlyInside(q, r)) }
  private visible(i: number, j: number) {
    const n = this.vertices.length, k = i * n + j
    if (this.vis[k] < 0) { const v = segmentBlocked(this.vertices[i], this.vertices[j], this.rings) ? 0 : 1; this.vis[k] = v; this.vis[j * n + i] = v }
    return this.vis[k] === 1
  }
  route(a: Point, b: Point): SeaRoute | null {
    const key = a.lat.toFixed(4) + ',' + a.lon.toFixed(4) + '>' + b.lat.toFixed(4) + ',' + b.lon.toFixed(4)
    const hit = this.cache.get(key)
    if (hit !== undefined) return hit
    const r = this.compute(a, b)
    this.cache.set(key, r)
    return r
  }
  private compute(a: Point, b: Point): SeaRoute | null {
    const pa = this.proj.project(a), pb = this.proj.project(b)
    if (this.rings.some(r => strictlyInside(pa, r) || strictlyInside(pb, r))) return null
    const direct = Math.hypot(pa.x - pb.x, pa.y - pb.y)
    if (!segmentBlocked(pa, pb, this.rings)) return { km: direct, points: [a, b] }
    const n = this.vertices.length
    // Nodes 0..n-1 are vertices, n is a, n + 1 is b.
    const at = (i: number) => i < n ? this.vertices[i] : i === n ? pa : pb
    const dist = new Float64Array(n + 2).fill(Infinity), prev = new Int32Array(n + 2).fill(-1), done = new Uint8Array(n + 2)
    dist[n] = 0
    const ea = new Int8Array(n).fill(-1), eb = new Int8Array(n).fill(-1)
    const seeA = (i: number) => (ea[i] < 0 && (ea[i] = segmentBlocked(pa, this.vertices[i], this.rings) ? 0 : 1), ea[i] === 1)
    const seeB = (i: number) => (eb[i] < 0 && (eb[i] = segmentBlocked(pb, this.vertices[i], this.rings) ? 0 : 1), eb[i] === 1)
    for (;;) {
      let u = -1
      for (let i = 0; i < n + 2; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i
      if (u < 0 || u === n + 1) break
      done[u] = 1
      const relax = (v: number) => { const d = dist[u] + Math.hypot(at(u).x - at(v).x, at(u).y - at(v).y); if (d < dist[v] - 1e-12) { dist[v] = d; prev[v] = u } }
      if (u === n) { for (let v = 0; v < n; v++) if (!done[v] && seeA(v)) relax(v) }
      else {
        for (let v = 0; v < n; v++) if (!done[v] && v !== u && this.visible(u, v)) relax(v)
        if (seeB(u)) relax(n + 1)
      }
    }
    if (!isFinite(dist[n + 1])) return null
    const path: XY[] = []
    for (let v = n + 1; v >= 0; v = prev[v]) { path.push(at(v)); if (v === n) break }
    path.reverse()
    const points = path.map((p, i) => i === 0 ? a : i === path.length - 1 ? b : this.proj.unproject(p))
    return { km: dist[n + 1], points }
  }
}
