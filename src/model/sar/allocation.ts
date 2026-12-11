/**
 * Multi-aircraft search allocation. Planners receive a `Belief` and descriptions of the ready aircraft, nothing else.
 * Each strategy returns one rectangular area (or the aircraft's own waypoints) per ready aircraft.
 */
import { KNOT_KMH } from '../geo'
import type { XY } from '../geo'
import type { AircraftType } from '../regional/aircraft'
import { creepingLine, expandingSquare, parallelTrack, sectorSearch, boxToXY } from './patterns'
import { searchBudgetMinutes } from './sortie'
import type { Assignment, Belief, Box, PatternKind, StrategyId } from './types'

export interface ReadyAircraft {
  index: number; id: string; type: AircraftType; base: XY; fuelKg: number
  sweepKm: number; spacingKm: number; pattern: PatternKind; waypoints?: XY[]
}

export const STRATEGY_LABEL: Record<StrategyId, string> = {
  'equal-partition': 'Equal partition', 'highest-probability': 'Highest probability first', 'weighted-sectors': 'Probability-weighted sectors', 'greedy-benefit': 'Greedy expected benefit',
}
export const STRATEGY_HELP: Record<StrategyId, string> = {
  'equal-partition': 'Splits the likely area into equal strips, one per aircraft, ignoring where the probability is concentrated.',
  'highest-probability': 'Tiles the likely area and sends aircraft to the tiles with the most remaining probability, nearest aircraft first.',
  'weighted-sectors': 'Splits the likely area into strips that each hold an equal share of the remaining probability, so dense regions get narrower strips.',
  'greedy-benefit': 'Picks, aircraft by aircraft, the area with the best expected detection per minute, then discounts the probability that area would remove.',
}

const rad = Math.PI / 180
const norm = (b: Belief) => { const s = b.inside || 1; return s }

/** Mean, principal axes and spreads of the remaining belief. */
export function moments(b: Belief) {
  const n = b.side, total = norm(b)
  let mx = 0, my = 0
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const m = b.cells[iy * n + ix]; mx += m * (-b.halfKm + (ix + .5) * b.cellKm); my += m * (-b.halfKm + (iy + .5) * b.cellKm) }
  mx /= total; my /= total
  let sxx = 0, syy = 0, sxy = 0
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const m = b.cells[iy * n + ix]; const x = -b.halfKm + (ix + .5) * b.cellKm - mx, y = -b.halfKm + (iy + .5) * b.cellKm - my; sxx += m * x * x; syy += m * y * y; sxy += m * x * y }
  sxx /= total; syy /= total; sxy /= total
  const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det))
  const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc)
  const theta = .5 * Math.atan2(2 * sxy, sxx - syy) // angle of the major axis from the x axis
  const bearing = ((90 - theta / rad) % 360 + 360) % 360
  return { mx, my, major: Math.sqrt(l1), minor: Math.sqrt(l2), bearing }
}

/** Box covering about two standard deviations each way along the principal axes (roughly 95% of a Gaussian). */
export function regionOfInterest(b: Belief): Box {
  const m = moments(b)
  const min = 2 * b.cellKm
  const w = Math.min(2 * b.halfKm, Math.max(min, 4 * m.major)), h = Math.min(2 * b.halfKm, Math.max(min, 4 * m.minor))
  return { cx: m.mx, cy: m.my, w, h, rotDeg: m.bearing }
}

/** Fraction of remaining probability inside a rotated box. */
export function massInBox(b: Belief, box: Box, weights?: Float64Array): number {
  const n = b.side, t = box.rotDeg * rad, s = Math.sin(t), c = Math.cos(t)
  const cells = weights ?? b.cells
  let sum = 0
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
    const x = -b.halfKm + (ix + .5) * b.cellKm - box.cx, y = -b.halfKm + (iy + .5) * b.cellKm - box.cy
    const u = x * s + y * c, v = x * c - y * s
    if (Math.abs(u) <= box.w / 2 && Math.abs(v) <= box.h / 2) sum += cells[iy * n + ix]
  }
  return sum / norm(b)
}

const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)
const entryDistance = (a: ReadyAircraft, p: XY) => dist(a.base, p)

/** Side of a square the aircraft can cover with its fuel, with 15% allowed for turns and transitions between tracks. */
function capacitySide(a: ReadyAircraft, at: XY) {
  const minutes = searchBudgetMinutes(a.type, a.fuelKg, entryDistance(a, at))
  const length = minutes * a.type.searchKnots * KNOT_KMH / 60
  return Math.sqrt(Math.max(.01, length * a.spacingKm * .85))
}
const clampSide = (side: number, b: Belief) => Math.max(b.cellKm * 2, Math.min(side, 2 * b.halfKm))

function axisSplit(roi: Box, cuts: number[]): Box[] {
  // Cuts are fractions in [0, 1] along the ROI's major axis (u); strips span the full cross width.
  const boxes: Box[] = []
  for (let k = 0; k + 1 < cuts.length; k++) {
    const u0 = (cuts[k] - .5) * roi.w, u1 = (cuts[k + 1] - .5) * roi.w
    const centre = boxToXY(roi, (u0 + u1) / 2, 0)
    boxes.push({ cx: centre.x, cy: centre.y, w: Math.max(.01, u1 - u0), h: roi.h, rotDeg: roi.rotDeg })
  }
  return boxes
}
const uCoordinate = (roi: Box, p: XY) => { const t = roi.rotDeg * rad; return (p.x - roi.cx) * Math.sin(t) + (p.y - roi.cy) * Math.cos(t) }

function matchStrips(ready: ReadyAircraft[], roi: Box, strips: Box[]): Assignment[] {
  const order = [...ready].sort((a, b) => uCoordinate(roi, a.base) - uCoordinate(roi, b.base))
  return strips.map((box, k) => ({ aircraft: order[k].index, box, pattern: order[k].pattern, note: '' }))
}

export function allocate(strategy: StrategyId, belief: Belief, ready: ReadyAircraft[]): Assignment[] {
  if (!ready.length) return []
  const roi = regionOfInterest(belief)
  const n = ready.length
  let out: Assignment[]
  if (strategy === 'equal-partition') {
    // Strips along the long axis of the region, equal width.
    const strips = axisSplit({ ...roi, rotDeg: roi.w >= roi.h ? roi.rotDeg : roi.rotDeg + 90, w: Math.max(roi.w, roi.h), h: Math.min(roi.w, roi.h) }, Array.from({ length: n + 1 }, (_, k) => k / n))
    const frame = { ...roi, rotDeg: roi.w >= roi.h ? roi.rotDeg : roi.rotDeg + 90, w: Math.max(roi.w, roi.h), h: Math.min(roi.w, roi.h) }
    out = matchStrips(ready, frame, strips)
    out.forEach((a, k) => { a.note = 'Strip ' + (k + 1) + ' of ' + n + ' (equal width), ' + Math.round(massInBox(belief, a.box) * 100) + '% of remaining probability' })
  } else if (strategy === 'weighted-sectors') {
    const frame = { ...roi, rotDeg: roi.w >= roi.h ? roi.rotDeg : roi.rotDeg + 90, w: Math.max(roi.w, roi.h), h: Math.min(roi.w, roi.h) }
    const bins = 48, hist = new Float64Array(bins)
    const nn = belief.side
    for (let iy = 0; iy < nn; iy++) for (let ix = 0; ix < nn; ix++) {
      const p = { x: -belief.halfKm + (ix + .5) * belief.cellKm, y: -belief.halfKm + (iy + .5) * belief.cellKm }
      const f = uCoordinate(frame, p) / frame.w + .5
      if (f >= 0 && f < 1) hist[Math.floor(f * bins)] += belief.cells[iy * nn + ix]
    }
    const total = hist.reduce((a, c) => a + c, 0) || 1
    const cuts = [0]
    let acc = 0, k = 1
    for (let i = 0; i < bins && k < n; i++) { const next = acc + hist[i]; while (k < n && next >= total * k / n) { cuts.push((i + (total * k / n - acc) / Math.max(1e-12, hist[i])) / bins); k++ } acc = next }
    while (cuts.length < n) cuts.push(cuts[cuts.length - 1] + (1 - cuts[cuts.length - 1]) / 2)
    cuts.push(1)
    out = matchStrips(ready, frame, axisSplit(frame, cuts))
    out.forEach((a, i) => { a.note = 'Sector ' + (i + 1) + ' of ' + n + ' with equal probability share, ' + Math.round(massInBox(belief, a.box) * 100) + '% of remaining probability' })
  } else if (strategy === 'highest-probability') {
    const centre: XY = { x: roi.cx, y: roi.cy }
    const sides = ready.map(a => capacitySide(a, centre)).sort((a, b) => a - b)
    // A tile is never larger than the region divided by the number of aircraft, so every aircraft gets work.
    const side = clampSide(Math.min(sides[Math.floor(sides.length / 2)], Math.sqrt(roi.w * roi.h / n)), belief)
    const nu = Math.max(1, Math.ceil(roi.w / side - 1e-9)), nv = Math.max(1, Math.ceil(roi.h / side - 1e-9))
    const tiles: { box: Box; mass: number }[] = []
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u = -roi.w / 2 + (i + .5) * roi.w / nu, v = -roi.h / 2 + (j + .5) * roi.h / nv
      const c = boxToXY(roi, u, v)
      const box = { cx: c.x, cy: c.y, w: roi.w / nu, h: roi.h / nv, rotDeg: roi.rotDeg }
      tiles.push({ box, mass: massInBox(belief, box) })
    }
    tiles.sort((a, b) => b.mass - a.mass)
    const free = [...ready]
    out = []
    for (const tile of tiles) {
      if (!free.length) break
      free.sort((a, b) => entryDistance(a, { x: tile.box.cx, y: tile.box.cy }) - entryDistance(b, { x: tile.box.cx, y: tile.box.cy }) || a.index - b.index)
      const a = free.shift()!
      out.push({ aircraft: a.index, box: tile.box, pattern: a.pattern, note: 'Tile with ' + Math.round(tile.mass * 100) + '% of remaining probability (rank ' + (out.length + 1) + ')' })
    }
    // More aircraft than tiles: extra aircraft take the best tile again (they overlap, which is intended).
    for (let k = 0; free.length; k++) { const a = free.shift()!; const t = tiles[k % tiles.length]; out.push({ aircraft: a.index, box: t.box, pattern: a.pattern, note: 'Shares a high-probability tile' }) }
  } else {
    // Greedy expected benefit with diminishing returns.
    const work = Float64Array.from(belief.cells)
    const wBelief = { ...belief, cells: work }
    const order = [...ready].sort((a, b) => capacitySide(b, { x: roi.cx, y: roi.cy }) - capacitySide(a, { x: roi.cx, y: roi.cy }) || a.index - b.index)
    out = []
    for (const a of order) {
      const side = clampSide(Math.min(capacitySide(a, { x: roi.cx, y: roi.cy }), Math.sqrt(roi.w * roi.h / n)), belief)
      const step = side / 2
      const pods = Math.min(.9, 1 - Math.exp(-a.sweepKm / Math.max(1e-6, a.spacingKm / .85)))
      let best: { box: Box; score: number; mass: number } | null = null
      const lattice = (extent: number) => extent <= side ? [0] : Array.from({ length: Math.floor((extent - side) / step + 1e-9) + 1 }, (_, k) => -extent / 2 + side / 2 + k * step)
      for (const u of lattice(roi.w)) for (const v of lattice(roi.h)) {
        const c = boxToXY(roi, u, v), box = { cx: c.x, cy: c.y, w: side, h: side, rotDeg: roi.rotDeg }
        const mass = massInBox(wBelief, box)
        const transit = entryDistance(a, c) / (a.type.cruiseKnots * KNOT_KMH) * 60
        const searchMin = searchBudgetMinutes(a.type, a.fuelKg, entryDistance(a, c))
        const score = mass * pods / Math.max(1, searchMin + 2 * transit)
        if (!best || score > best.score) best = { box, score, mass }
      }
      if (!best) { const c = { x: roi.cx, y: roi.cy }; best = { box: { cx: c.x, cy: c.y, w: side, h: side, rotDeg: roi.rotDeg }, score: 0, mass: 0 } }
      // Discount the mass this area is expected to remove.
      const tt = best.box.rotDeg * rad, s = Math.sin(tt), c = Math.cos(tt), nn = belief.side
      for (let iy = 0; iy < nn; iy++) for (let ix = 0; ix < nn; ix++) {
        const x = -belief.halfKm + (ix + .5) * belief.cellKm - best.box.cx, y = -belief.halfKm + (iy + .5) * belief.cellKm - best.box.cy
        if (Math.abs(x * s + y * c) <= best.box.w / 2 && Math.abs(x * c - y * s) <= best.box.h / 2) work[iy * nn + ix] *= 1 - pods
      }
      out.push({ aircraft: a.index, box: best.box, pattern: a.pattern, note: 'Best expected benefit: ' + Math.round(best.mass * 100) + '% of probability available, expected detection ' + Math.round(best.mass * pods * 100) + '%' })
    }
  }
  return out.sort((a, b) => a.aircraft - b.aircraft)
}

/** Waypoints for an assignment, starting where the aircraft will enter the area. */
export function routeFor(assign: Assignment, a: ReadyAircraft, belief: Belief): XY[] {
  if (a.pattern === 'waypoints' && a.waypoints?.length) return a.waypoints
  const { box } = assign
  const spacing = Math.max(.05, a.spacingKm)
  const centre: XY = { x: box.cx, y: box.cy }
  if (a.pattern === 'expanding-square') return expandingSquare(centre, spacing, Math.max(box.w, box.h) / 2, 0)
  if (a.pattern === 'sector') return sectorSearch(centre, Math.max(box.w, box.h) / 2, 0)
  if (a.pattern === 'creeping') return creepingLine(box, spacing, a.base)
  void belief
  return parallelTrack(box, spacing, a.base)
}
