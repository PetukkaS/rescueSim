/** Probability grid in a local azimuthal-equidistant projection. Cells are square in the projection; mass is conserved with an explicit outside bucket. */
import { Projection } from '../geo'
import type { Point } from '../scenario'
import type { Belief, Prior } from './types'

export class BeliefGrid {
  readonly proj: Projection
  readonly cellKm: number
  readonly cells: Float64Array
  outside = 0
  /** Drift and diffusion not yet applied; applying them in whole cells avoids the numerical diffusion of fractional shifts. */
  private pendX = 0
  private pendY = 0
  private pendVar = 0
  constructor(readonly center: Point, readonly halfKm: number, readonly side: number) {
    this.proj = new Projection(center)
    this.cellKm = 2 * halfKm / side
    this.cells = new Float64Array(side * side)
  }

  static fromPrior(center: Point, halfKm: number, side: number, prior: Prior) {
    const g = new BeliefGrid(center, halfKm, side)
    const th = (prior.rotationDeg ?? 0) * Math.PI / 180
    const s1 = Math.max(1e-6, prior.sigmaKm), s2 = Math.max(1e-6, prior.kind === 'gaussian' ? prior.sigmaKm : prior.minorSigmaKm ?? prior.sigmaKm)
    const n = 4, cell = g.cellKm, area = cell * cell
    let total = 0
    for (let iy = 0; iy < side; iy++) for (let ix = 0; ix < side; ix++) {
      let acc = 0
      for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
        const x = -halfKm + (ix + (sx + .5) / n) * cell, y = -halfKm + (iy + (sy + .5) / n) * cell
        if (prior.kind === 'uniform') { const r = prior.radiusKm ?? prior.sigmaKm; acc += x * x + y * y <= r * r ? 1 / (Math.PI * r * r) : 0 }
        else {
          const u = x * Math.sin(th) + y * Math.cos(th), v = x * Math.cos(th) - y * Math.sin(th)
          acc += Math.exp(-.5 * (u * u / (s1 * s1) + v * v / (s2 * s2))) / (2 * Math.PI * s1 * s2)
        }
      }
      const m = acc / (n * n) * area
      g.cells[iy * side + ix] = m; total += m
    }
    // Unnormalised mass beyond the box is the shortfall from one; a numeric overshoot is rescaled away.
    if (total > 1) for (let i = 0; i < g.cells.length; i++) g.cells[i] /= total
    g.outside = Math.max(0, 1 - Math.min(1, total))
    return g
  }

  clone() { const g = new BeliefGrid(this.center, this.halfKm, this.side); g.cells.set(this.cells); g.outside = this.outside; g.pendX = this.pendX; g.pendY = this.pendY; g.pendVar = this.pendVar; return g }
  inside() { let s = 0; for (let i = 0; i < this.cells.length; i++) s += this.cells[i]; return s }
  remaining() { return this.inside() + this.outside }
  cellCenter(ix: number, iy: number) { return { x: -this.halfKm + (ix + .5) * this.cellKm, y: -this.halfKm + (iy + .5) * this.cellKm } }

  /** Moves mass by (dx, dy) km and spreads it with a Gaussian of standard deviation sigmaKm. Mass that leaves the grid is moved to `outside`. */
  propagate(dx: number, dy: number, sigmaKm: number) {
    this.pendX += dx; this.pendY += dy; this.pendVar += sigmaKm * sigmaKm
    const c = this.cellKm
    const sx = Math.round(this.pendX / c), sy = Math.round(this.pendY / c)
    if (sx !== 0 || sy !== 0) { this.shift(sx, sy); this.pendX -= sx * c; this.pendY -= sy * c }
    const sCells = Math.sqrt(this.pendVar) / c
    if (sCells >= .4) { this.blur(sCells); this.pendVar = 0 }
  }
  private shift(sx: number, sy: number) {
    const n = this.side, out = new Float64Array(n * n)
    for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
      const m = this.cells[iy * n + ix]; if (m === 0) continue
      const tx = ix + sx, ty = iy + sy
      if (tx < 0 || ty < 0 || tx >= n || ty >= n) this.outside += m; else out[ty * n + tx] += m
    }
    this.cells.set(out)
  }
  private blur(sigma: number) {
    const n = this.side, r = Math.max(1, Math.ceil(3 * sigma))
    const kernel = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-.5 * ((k - r) / sigma) ** 2))
    const norm = kernel.reduce((a, b) => a + b, 0)
    for (let k = 0; k < kernel.length; k++) kernel[k] /= norm
    let tmp = new Float64Array(n * n)
    for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
      const m = this.cells[iy * n + ix]; if (m === 0) continue
      for (let k = -r; k <= r; k++) { const tx = ix + k; if (tx < 0 || tx >= n) this.outside += m * kernel[k + r]; else tmp[iy * n + tx] += m * kernel[k + r] }
    }
    const out = new Float64Array(n * n)
    for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
      const m = tmp[iy * n + ix]; if (m === 0) continue
      for (let k = -r; k <= r; k++) { const ty = iy + k; if (ty < 0 || ty >= n) this.outside += m * kernel[k + r]; else out[ty * n + ix] += m * kernel[k + r] }
    }
    tmp = out
    this.cells.set(tmp)
  }

  /** Bayes update after an unsuccessful search: mass in each cell is multiplied by the probability of not detecting there. Returns the mass removed (the probability of success in this update). */
  applyMiss(pod: ArrayLike<number>) {
    let removed = 0
    for (let i = 0; i < this.cells.length; i++) { const p = Math.max(0, Math.min(1, pod[i])); const m = this.cells[i]; removed += m * p; this.cells[i] = m * (1 - p) }
    return removed
  }

  /** Planner view of this grid. */
  belief(minute: number, env: Belief['env'], motion: Belief['motion']): Belief {
    return { proj: this.proj, halfKm: this.halfKm, side: this.side, cellKm: this.cellKm, cells: this.cells, inside: this.inside(), outside: this.outside, minute, env, motion, center: { x: 0, y: 0 } }
  }
}
