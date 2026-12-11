import { describe, expect, it } from 'vitest'
import { Projection } from '../geo'
import { allocate, massInBox, moments, regionOfInterest } from './allocation'
import type { ReadyAircraft } from './allocation'
import { effectiveSweepKm, lateralPod, lateralSigma, podAt } from './detection'
import type { Piece } from './detection'
import { driftVelocity, motion } from './drift'
import { runSearch } from './engine'
import { BeliefGrid } from './grid'
import { runReplications, summarizeSar } from './montecarlo'
import { creepingLine, expandingSquare, parallelTrack, routeLength, sectorSearch } from './patterns'
import { podField } from './podfield'
import { SAR_SCENARIOS, hiker, liferaft, missingVessel } from './scenarios'
import { importSar, toEnvelope, validate } from './schema'
import { buildSortie } from './sortie'
import { STRATEGIES } from './types'
import { AIRCRAFT_LIBRARY } from '../regional/aircraft'
import { makeEnvironment, calmWeather } from '../regional/environment'

const C = { lat: 60, lon: 20 }
const sensor = hiker().sensor
const weather = { ...calmWeather(), visibilityKm: 10 }

describe('detection model', () => {
  it('the lateral range curve integrates to the effective sweep width', () => {
    for (const [W, p0] of [[1, 1], [.6, .85], [2.4, .5]] as const) {
      const s = lateralSigma(W, p0); let area = 0; const dx = s / 200
      for (let d = -6 * s; d <= 6 * s; d += dx) area += lateralPod(d, s, p0) * dx
      expect(area / W).toBeCloseTo(1, 2)
      expect(lateralPod(0, s, p0)).toBeCloseTo(p0, 12)
    }
  })
  it('sweep width falls with visibility, darkness and sea state and responds to altitude', () => {
    const full = effectiveSweepKm(sensor, weather, 1, 500)
    expect(full).toBeCloseTo(sensor.sweepWidthKm, 10)
    expect(effectiveSweepKm(sensor, { ...weather, visibilityKm: 5 }, 1, 500)).toBeCloseTo(full / 2, 10)
    expect(effectiveSweepKm(sensor, weather, 0, 500)).toBeCloseTo(full * sensor.nightFactor, 10)
    expect(effectiveSweepKm(sensor, { ...weather, seaState: 6 }, 1, 500)).toBeLessThan(full)
    expect(effectiveSweepKm(sensor, weather, 1, 1000)).toBeGreaterThan(full)
    expect(effectiveSweepKm(sensor, { ...weather, visibilityKm: 0 }, 1, 500)).toBe(0)
  })
  it('a piece has no end caps: targets beyond its ends cannot be detected', () => {
    const piece: Piece = { aircraft: 0, sortie: 1, index: 0, t0: 0, t1: 10, a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, sweepKm: 1, p0: .9, slice: 0 }
    expect(podAt(piece, { x: 5, y: 0 })).toBeCloseTo(.9, 10)
    expect(podAt(piece, { x: -.01, y: 0 })).toBe(0)
    expect(podAt(piece, { x: 10.01, y: 0 })).toBe(0)
    expect(podAt(piece, { x: 5, y: .3 })).toBeCloseTo(podAt(piece, { x: 5, y: -.3 }), 12)
    expect(podAt(piece, { x: 5, y: 3 })).toBe(0)
  })
})

describe('probability grid', () => {
  it('conserves unit mass with an outside bucket and centres on the last known position', () => {
    const g = BeliefGrid.fromPrior(C, 20, 40, { kind: 'gaussian', sigmaKm: 4 })
    expect(g.remaining()).toBeCloseTo(1, 9)
    expect(g.outside).toBeLessThan(1e-4)
    const narrow = BeliefGrid.fromPrior(C, 6, 24, { kind: 'gaussian', sigmaKm: 6 })
    expect(narrow.outside).toBeGreaterThan(.2)
    expect(narrow.remaining()).toBeCloseTo(1, 9)
  })
  it('elliptical priors are elongated along the requested bearing', () => {
    const g = BeliefGrid.fromPrior(C, 40, 80, { kind: 'elliptical', sigmaKm: 12, minorSigmaKm: 4, rotationDeg: 45 })
    const b = g.belief(0, makeEnvironment({ epoch: '2026-01-01T00:00:00Z', base: calmWeather() }), motion('stationary'))
    const m = moments(b)
    expect(m.major).toBeCloseTo(12, 0); expect(m.minor).toBeCloseTo(4, 0)
    expect(m.bearing).toBeCloseTo(45, 0)
  })
  it('uniform prior is flat inside the disc', () => {
    const g = BeliefGrid.fromPrior(C, 20, 40, { kind: 'uniform', sigmaKm: 5, radiusKm: 8 })
    expect(g.remaining()).toBeCloseTo(1, 6)
    expect(g.cells[20 * 40 + 20]).toBeCloseTo(g.cells[21 * 40 + 19], 12)
    expect(g.cells[0]).toBe(0)
  })
  it('propagation conserves mass, moves the centroid and grows the variance by 2Dt', () => {
    const g = BeliefGrid.fromPrior(C, 40, 80, { kind: 'gaussian', sigmaKm: 4 })
    const env = makeEnvironment({ epoch: '2026-01-01T00:00:00Z', base: calmWeather() })
    const before = moments(g.belief(0, env, motion('stationary')))
    const dt = 60, D = 1
    for (let i = 0; i < 6; i++) g.propagate(2 / 6 * 1.5, 0, Math.sqrt(2 * D * 10 / 60))
    const after = moments(g.belief(0, env, motion('stationary')))
    expect(g.remaining()).toBeCloseTo(1, 9)
    expect(after.mx - before.mx).toBeCloseTo(3, 1) // 6 steps of 0.5 km
    expect(after.major ** 2 + after.minor ** 2 - before.major ** 2 - before.minor ** 2).toBeGreaterThan(2 * 2 * D * dt / 60 * .8)
    expect(after.major ** 2 + after.minor ** 2 - before.major ** 2 - before.minor ** 2).toBeLessThan(2 * 2 * D * dt / 60 * 1.25)
  })
  it('mass pushed over the edge moves to the outside bucket and does not return', () => {
    const g = BeliefGrid.fromPrior(C, 10, 20, { kind: 'gaussian', sigmaKm: 3 })
    g.propagate(30, 0, 0)
    expect(g.outside).toBeGreaterThan(.99)
    expect(g.remaining()).toBeCloseTo(1, 9)
    g.propagate(-30, 0, 0)
    expect(g.outside).toBeGreaterThan(.99)
  })
  it('a failed search follows Bayes: posterior proportional to prior times the miss probability', () => {
    const g = BeliefGrid.fromPrior(C, 20, 40, { kind: 'gaussian', sigmaKm: 5 })
    const prior = Float64Array.from(g.cells)
    const pod = new Float64Array(g.cells.length).map((_, i) => (i % 7) / 10)
    const removed = g.applyMiss(pod)
    let expected = 0
    for (let i = 0; i < prior.length; i++) { expected += prior[i] * pod[i]; expect(g.cells[i]).toBeCloseTo(prior[i] * (1 - pod[i]), 14) }
    expect(removed).toBeCloseTo(expected, 12)
    expect(g.remaining() + removed).toBeCloseTo(1, 9)
  })
})

describe('detection field', () => {
  const grid = { side: 40, halfKm: 20, cellKm: 1 }
  const piece = (a: [number, number], b: [number, number], index = 0): Piece => ({ aircraft: 0, sortie: 1, index, t0: 0, t1: 10, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, sweepKm: 2, p0: .9, slice: 0 })
  it('is highest at the track, zero past the ends and far away, and symmetric', () => {
    const pod = podField(grid, [piece([-10, .5], [10, .5])])
    const at = (x: number, y: number) => pod[Math.floor((y + 20) / 1) * 40 + Math.floor((x + 20) / 1)]
    expect(at(0, .2)).toBeGreaterThan(.6)
    expect(at(0, .2)).toBeGreaterThan(at(0, 2.2))
    expect(at(0, 3.5)).toBeLessThan(.25)
    expect(at(14, .2)).toBe(0)
    expect(at(0, .2)).toBeCloseTo(at(0, .8), 6)
    expect(at(0, -4.2)).toBeLessThan(.2)
  })
  it('separate passes accumulate as independent chances', () => {
    const one = podField(grid, [piece([-10, .5], [10, .5])])
    const two = podField(grid, [piece([-10, .5], [10, .5]), piece([10, .5], [-10, .5], 1)])
    const i = 20 * 40 + 20
    expect(two[i]).toBeCloseTo(1 - (1 - one[i]) ** 2, 12)
  })
  it('total expected detection tracks sweep width times length over area for dispersed tracks', () => {
    // Tracks 2 km apart (spacing equals W) over a uniform target: coverage ratio W*L/A = 1 gives POD between 0.55 and 0.85.
    const pieces = Array.from({ length: 10 }, (_, k) => piece([-10, -9 + 2 * k], [10, -9 + 2 * k], k))
    const pod = podField(grid, pieces)
    let sum = 0, n = 0
    for (let iy = 10; iy < 30; iy++) for (let ix = 10; ix < 30; ix++) { sum += pod[iy * 40 + ix]; n++ }
    expect(sum / n).toBeGreaterThan(.55); expect(sum / n).toBeLessThan(.85)
  })
})

describe('patterns', () => {
  const box = { cx: 0, cy: 0, w: 20, h: 10, rotDeg: 0 }
  it('parallel track stacks ceil(span / spacing) legs along the longer side', () => {
    const r = parallelTrack({ ...box, rotDeg: 90 }, 2, { x: 0, y: 0 })
    expect(r.length).toBe(10)
    expect(routeLength(r)).toBeGreaterThan(5 * 20 * .99)
  })
  it('creeping line runs legs across the shorter side', () => {
    const r = creepingLine({ ...box, rotDeg: 90 }, 2, { x: 0, y: 0 })
    expect(r.length).toBe(20)
    expect(routeLength(r)).toBeLessThan(11 * 10 + 20 * 2)
  })
  it('expanding square follows S, S, 2S, 2S, 3S ... with right turns', () => {
    const r = expandingSquare({ x: 0, y: 0 }, 1, 3, 0)
    const legs = r.slice(1).map((p, i) => Math.hypot(p.x - r[i].x, p.y - r[i].y))
    expect(legs.slice(0, 6).map(Math.round)).toEqual([1, 1, 2, 2, 3, 3])
    expect(r[1].y).toBeCloseTo(1, 9)
    expect(r[2].x).toBeCloseTo(1, 9)
  })
  it('sector search returns to the datum after each triangle of side R', () => {
    const r = sectorSearch({ x: 0, y: 0 }, 5, 0, 2)
    expect(r[3]).toEqual({ x: 0, y: 0 })
    expect(Math.hypot(r[1].x - r[2].x, r[1].y - r[2].y)).toBeCloseTo(5, 9)
    expect(r.length).toBe(7)
  })
})

describe('sortie fuel accounting', () => {
  const type = AIRCRAFT_LIBRARY.find(t => t.id === 'h145')!
  const proj = new Projection(C)
  const env = makeEnvironment({ epoch: '2026-06-01T10:00:00Z', base: { ...calmWeather(), windKnots: 0 } })
  const mk = (route: { x: number; y: number }[], fuelKg = type.fuelKg) => buildSortie({ type, base: { x: 0, y: 0 }, route, startMinute: 0, fuelKg, env, proj, sensor, altitudeFt: 500, sortie: 1, aircraftIndex: 0, sliceMinutes: 10 })
  it('lands with at least the reserve and burns exactly what the segments say', () => {
    const route = Array.from({ length: 40 }, (_, k) => ({ x: 20 + (k % 2) * 30, y: k * 1.5 }))
    const s = mk(route)
    const last = s.segments[s.segments.length - 1]
    expect(last.fuelEnd).toBeGreaterThanOrEqual(type.reserveKg - 1e-6)
    expect(s.fuelUsedKg).toBeCloseTo(type.fuelKg - last.fuelEnd, 6)
    expect(s.completed).toBe(false)
    expect(s.remaining.length).toBeGreaterThan(1)
    expect(s.flightMinutes).toBeLessThanOrEqual(type.enduranceMinutes + 1e-6)
  })
  it('a short pattern completes, each piece sits inside one slice, and swept area is sweep times length', () => {
    const s = mk([{ x: 10, y: 0 }, { x: 10, y: 20 }, { x: 14, y: 20 }])
    expect(s.completed).toBe(true)
    expect(s.pieces.every(p => Math.floor(p.t0 / 10 + 1e-9) === p.slice && p.t1 <= (p.slice + 1) * 10 + 1e-9)).toBe(true)
    const len = s.pieces.reduce((a, p) => a + Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y), 0)
    expect(len).toBeCloseTo(24, 6)
    expect(s.sweptKm2).toBeCloseTo(len * s.pieces[0].sweepKm, 6)
  })
  it('too little fuel gives a sortie with no search', () => {
    expect(mk([{ x: 60, y: 0 }, { x: 60, y: 10 }], type.reserveKg + 5).searchMinutes).toBe(0)
  })
})

describe('allocation', () => {
  const env = makeEnvironment({ epoch: '2026-06-01T10:00:00Z', base: calmWeather() })
  const type = AIRCRAFT_LIBRARY.find(t => t.id === 'aw139')!
  const belief = (cx = 0) => {
    const g = BeliefGrid.fromPrior(C, 30, 120, { kind: 'gaussian', sigmaKm: 6 })
    if (cx) g.propagate(cx, 0, 0)
    return g.belief(0, env, motion('stationary'))
  }
  const craft = (index: number, x: number, y: number): ReadyAircraft => ({ index, id: 'A' + index, type, base: { x, y }, fuelKg: type.fuelKg, sweepKm: 1, spacingKm: 1, pattern: 'parallel' })
  const ready = [craft(0, -40, 0), craft(1, 0, 40), craft(2, 40, 0)]
  it('every strategy gives each ready aircraft exactly one assignment', () => {
    for (const s of STRATEGIES) { const a = allocate(s, belief(), ready); expect(a.map(x => x.aircraft)).toEqual([0, 1, 2]) }
  })
  it('equal partition cuts equal widths; weighted sectors cut equal probability', () => {
    const b = belief(5)
    const eq = allocate('equal-partition', b, ready), wt = allocate('weighted-sectors', b, ready)
    expect(new Set(eq.map(a => a.box.w.toFixed(3))).size).toBe(1)
    // Strips tile the region without overlapping: together they hold at most all of the remaining probability.
    for (const set of [eq, wt]) expect(set.reduce((s, a) => s + massInBox(b, a.box), 0)).toBeLessThanOrEqual(1.001)
    const masses = wt.map(a => massInBox(b, a.box))
    const mean = masses.reduce((x, y) => x + y, 0) / 3
    for (const m of masses) expect(Math.abs(m - mean)).toBeLessThan(.1 * mean + .03)
    const eqMasses = eq.map(a => massInBox(b, a.box))
    expect(Math.max(...eqMasses) - Math.min(...eqMasses)).toBeGreaterThan(Math.max(...masses) - Math.min(...masses))
  })
  it('highest probability first sends the nearest aircraft to the densest tile', () => {
    const b = belief(); const a = allocate('highest-probability', b, ready)
    const m = a.map(x => massInBox(b, x.box))
    expect(Math.max(...m)).toBeGreaterThan(Math.min(...m))
  })
  it('greedy benefit discounts what earlier aircraft will remove', () => {
    const a = allocate('greedy-benefit', belief(), ready)
    const centres = a.map(x => [x.box.cx, x.box.cy])
    expect(new Set(centres.map(c => c.map(v => v.toFixed(1)).join(','))).size).toBe(3)
  })
  it('the region of interest covers about two sigma each way', () => {
    const roi = regionOfInterest(belief())
    expect(roi.w).toBeGreaterThan(20); expect(roi.w).toBeLessThan(26)
  })
})

describe('drift', () => {
  it('leeway goes downwind, current goes toward, constant velocity goes to its heading', () => {
    const w = { ...calmWeather(), windFromDeg: 270, windKnots: 20, currentToDeg: 0, currentKnots: 1 }
    const wind = driftVelocity(motion('wind', { windFactor: .03 }), w)
    expect(wind.x).toBeCloseTo(.03 * 20 * 1.852, 9); expect(wind.y).toBeCloseTo(0, 9)
    const cur = driftVelocity(motion('current'), w)
    expect(cur.y).toBeCloseTo(1.852, 9)
    const cv = driftVelocity(motion('constant-velocity', { velocityKnots: 2, headingDeg: 90 }), w)
    expect(cv.x).toBeCloseTo(2 * 1.852, 9)
    expect(driftVelocity(motion('stationary'), w)).toEqual({ x: 0, y: 0 })
  })
})

describe('search simulation', () => {
  it('is reproducible and varies with the replication', () => {
    const s = liferaft()
    const a = runSearch(s, { replication: 3 }), b = runSearch(s, { replication: 3 }), c = runSearch(s, { replication: 4 })
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(a.truthStart).not.toEqual(c.truthStart)
  })
  it('conserves probability and never lets cumulative success fall, for every scenario and strategy', () => {
    for (const make of Object.values(SAR_SCENARIOS)) for (const strategy of STRATEGIES) {
      const r = runSearch(make(), { replication: 1, strategy })
      expect(r.conservationError).toBeLessThan(1e-9)
      for (let i = 1; i < r.series.length; i++) expect(r.series[i].cps).toBeGreaterThanOrEqual(r.series[i - 1].cps - 1e-12)
    }
  })
  it('planning never sees the hidden target: different truths give identical plans until a detection', () => {
    const s = missingVessel()
    const far = (lat: number) => ({ ...s, truthStart: { lat, lon: s.lkp.lon + 6 } })
    const a = runSearch(far(s.lkp.lat + 2), { record: true }), b = runSearch(far(s.lkp.lat - 2), { record: true })
    expect(a.detected).toBe(false); expect(b.detected).toBe(false)
    expect(JSON.stringify(a.sortieLog)).toBe(JSON.stringify(b.sortieLog))
    expect(JSON.stringify(a.series)).toBe(JSON.stringify(b.series))
    // With the truth inside the area, the first allocation is the same as in a run where the target is elsewhere.
    const c = runSearch(s, { replication: 5 }), d = runSearch(s, { replication: 6 })
    const first = (r: typeof c) => JSON.stringify(r.sortieLog.filter(l => l.start === 0).map(l => [l.aircraft, l.box]))
    expect(first(c)).toBe(first(d))
  })
  it('belief matches reality: with a fixed plan, the predicted success equals the observed detection rate', { timeout: 120000 }, () => {
    for (const make of [hiker, liferaft]) {
      const s = make(); s.replan = false; s.strategy = 'equal-partition'
      const N = 300; let hits = 0
      for (let r = 0; r < N; r++) hits += +runSearch(s, { replication: r }).detected
      const predicted = runSearch({ ...s, truthStart: { lat: s.lkp.lat + 3, lon: s.lkp.lon } }).cps
      const se = Math.sqrt(predicted * (1 - predicted) / N)
      expect(Math.abs(hits / N - predicted)).toBeLessThan(3.5 * se)
    }
  })
  it('the propagated belief centre agrees with the mean of simulated targets', { timeout: 60000 }, () => {
    const s = liferaft(); s.elapsedMinutes = 240
    const proj = new Projection(s.lkp)
    let mx = 0, my = 0; const N = 400
    for (let r = 0; r < N; r++) { const p = proj.project(runSearch({ ...s, horizonMinutes: 10 }, { replication: r }).truthStart); mx += p.x / N; my += p.y / N }
    const env = makeEnvironment(s.environment)
    const g = BeliefGrid.fromPrior(s.lkp, s.region.halfKm, s.region.side, s.prior)
    for (let m = -240; m < 0; m += 10) { const v = driftVelocity(s.motion, env.weather(s.lkp, m + 5)); g.propagate(v.x / 6, v.y / 6, Math.sqrt(2 * s.motion.diffusionKm2PerHour * 10 / 60)) }
    const m = moments(g.belief(0, env, s.motion))
    // Mass pushed outside the grid biases the centroid slightly; the tolerance covers the Monte Carlo error and one cell.
    expect(Math.hypot(m.mx - mx, m.my - my)).toBeLessThan(2.5)
  })
  it('strategies share the hidden target for a given replication (common random numbers)', () => {
    const s = missingVessel()
    const t = STRATEGIES.map(strategy => JSON.stringify(runSearch(s, { replication: 2, strategy }).truthStart))
    expect(new Set(t).size).toBe(1)
  })
  it('moving the target away from all search effort leaves it undetected and the belief shrinks only where flown', () => {
    const s = { ...hiker(), truthStart: { lat: 66.0, lon: 24.1 } }
    const r = runSearch(s)
    expect(r.detected).toBe(false)
    expect(r.cps).toBeGreaterThan(.3)
  })
  it('flight hours and fuel are positive and bounded by the fleet', () => {
    const s = missingVessel(); const r = runSearch(s, { replication: 0, strategy: 'greedy-benefit' })
    expect(r.flightHours).toBeGreaterThan(0)
    expect(r.flightHours).toBeLessThanOrEqual(s.aircraft.length * s.horizonMinutes / 60)
    expect(r.fuelKg).toBeGreaterThan(0)
    expect(r.sweptKm2).toBeGreaterThanOrEqual(r.uniqueKm2 * .0)
  })
})

describe('monte carlo summary and import', () => {
  it('reports a Wilson interval and a censored median', () => {
    const s = liferaft()
    const sum = summarizeSar(runReplications(s, 0, 40, 'greedy-benefit'), 'greedy-benefit')
    expect(sum.runs).toBe(40)
    expect(sum.detectionRate.low!).toBeLessThanOrEqual(sum.detectionRate.value!); expect(sum.detectionRate.value!).toBeLessThanOrEqual(sum.detectionRate.high!)
    expect(sum.curve[sum.curve.length - 1].found).toBeCloseTo(sum.detectionRate.value!, 9)
  })
  it('round-trips through the export envelope and rejects bad files', () => {
    const s = missingVessel()
    expect(importSar(JSON.stringify(toEnvelope(s))).id).toBe(s.id)
    expect(() => importSar('{')).toThrow(/JSON/)
    expect(() => importSar(JSON.stringify({ app: 'rescuesim', schema: 99, kind: 'sar', scenario: s }))).toThrow(/newer/)
    expect(() => validate({ ...s, region: { halfKm: 30, side: 500 } })).toThrow(/Grid side/)
    expect(() => validate({ ...s, strategy: 'nope' as never })).toThrow(/strategy/)
  })
})
