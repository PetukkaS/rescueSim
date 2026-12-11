import type { BeliefGrid } from './grid'
import { lateralSigma } from './detection'
import type { Piece } from './detection'

/**
 * Probability of detecting a target in each cell, given the pieces flown, assuming the target is uniformly placed
 * inside the cell. Each piece is an independent chance (cell-level product), so repeated passes accumulate.
 */
export function podField(grid: Pick<BeliefGrid, 'side' | 'halfKm' | 'cellKm'>, pieces: Piece[]): Float64Array {
  const { side, halfKm, cellKm } = grid
  const survive = new Float64Array(side * side).fill(1)
  for (const pc of pieces) {
    const dx = pc.b.x - pc.a.x, dy = pc.b.y - pc.a.y, len = Math.hypot(dx, dy)
    if (len < 1e-9 || pc.sweepKm <= 0) continue
    const sigma = lateralSigma(pc.sweepKm, pc.p0), reach = 4 * sigma
    const ux = dx / len, uy = dy / len
    const x0 = Math.min(pc.a.x, pc.b.x) - reach, x1 = Math.max(pc.a.x, pc.b.x) + reach, y0 = Math.min(pc.a.y, pc.b.y) - reach, y1 = Math.max(pc.a.y, pc.b.y) + reach
    const ix0 = Math.max(0, Math.floor((x0 + halfKm) / cellKm)), ix1 = Math.min(side - 1, Math.floor((x1 + halfKm) / cellKm))
    const iy0 = Math.max(0, Math.floor((y0 + halfKm) / cellKm)), iy1 = Math.min(side - 1, Math.floor((y1 + halfKm) / cellKm))
    const n = Math.max(1, Math.min(6, Math.ceil(cellKm / Math.max(.05, sigma * .8))))
    const inv2 = 1 / (2 * sigma * sigma)
    for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
      let acc = 0
      for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
        const qx = -halfKm + (ix + (sx + .5) / n) * cellKm - pc.a.x, qy = -halfKm + (iy + (sy + .5) / n) * cellKm - pc.a.y
        const along = qx * ux + qy * uy
        if (along < 0 || along > len) continue
        const d = qx * uy - qy * ux
        if (Math.abs(d) > reach) continue
        acc += pc.p0 * Math.exp(-d * d * inv2)
      }
      survive[iy * side + ix] *= 1 - acc / (n * n)
    }
  }
  const pod = survive
  for (let i = 0; i < pod.length; i++) pod[i] = 1 - pod[i]
  return pod
}
