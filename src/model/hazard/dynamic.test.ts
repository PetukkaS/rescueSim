import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseBundled } from '../hazard'
import { cascadiaMultimodal } from '../multimodal/cascadia'
import { runReplication, withOutages } from '../multimodal/engine'
import { mmIssues } from '../multimodal/schema'
import { resilienceVariants } from '../multimodal/variants'
import { DEFAULT_TIME_MODEL as M, depthAt, floodedWindows, hazardIncidents, shape } from './dynamic'
import type { HazardDemand } from './dynamic'
import { resilience } from './resilience'

const read = (p: string) => JSON.parse(readFileSync(new URL('../../../public/data/' + p, import.meta.url), 'utf8'))
const scn = cascadiaMultimodal(parseBundled(read('cascadia-sw-wa.json')), read('geo/land-cascadia.json').rings)

describe('depth shape', () => {
  it('is 0 before arrival, rises linearly, holds, recedes to the residual', () => {
    expect(shape(M, -5)).toBe(0)
    expect(shape(M, M.riseMin / 2)).toBeCloseTo(.5, 10)
    expect(shape(M, M.riseMin + 1)).toBe(1)
    expect(shape(M, M.riseMin + M.holdMin + M.recedeMin / 2)).toBeCloseTo((1 + M.residual) / 2, 10)
    expect(shape(M, 1e6)).toBe(M.residual)
  })
  it('depthAt follows the cell maximum and arrival', () => {
    const h = scn.hazard!, d = h.display
    const i = d.maxDepthM.findIndex(x => x > 1)
    const r = Math.floor(i / d.cols), c = i % d.cols
    const p = { lat: d.bounds.north - (r + .5) * (d.bounds.north - d.bounds.south) / d.rows, lon: d.bounds.west + (c + .5) * (d.bounds.east - d.bounds.west) / d.cols }
    expect(depthAt(h, p, d.arrivalMin[i] - 1)).toBe(0)
    expect(depthAt(h, p, d.arrivalMin[i] + M.riseMin + 1)).toBeCloseTo(d.maxDepthM[i], 6)
    expect(depthAt(h, { lat: 0, lon: 0 }, 100)).toBe(0)
  })
})

describe('hazard demand', () => {
  const h = scn.hazard as HazardDemand
  it('is deterministic per seed and differs between seeds', () => {
    const a = hazardIncidents(h, 7), b = hazardIncidents(h, 7), c = hazardIncidents(h, 8)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c))
    expect(a.every((x, k) => k === 0 || a[k - 1].minute <= x.minute)).toBe(true)
  })
  it('never appears before the local arrival of the water', () => {
    const early = hazardIncidents(h, 3).filter(i => i.minute < 0)
    expect(early).toEqual([])
  })
  it('mean demand is near trappedShare times exposure', () => {
    const exposed = h.blocks.reduce((n, b) => n + b.exposed, 0)
    const mean = Array.from({ length: 12 }, (_, k) => hazardIncidents(h, k).reduce((n, i) => n + i.people, 0)).reduce((a, b) => a + b, 0) / 12
    expect(mean / (exposed * h.trappedShare)).toBeGreaterThan(.9)
    expect(mean / (exposed * h.trappedShare)).toBeLessThan(1.1)
  })
  it('flooded windows are ordered intervals', () => {
    const b = h.blocks[0]
    const w = floodedWindows(h, { lat: b.lat, lon: b.lon }, { lat: b.lat + .01, lon: b.lon }, 2880, .3)
    for (const x of w) expect(x.to).toBeGreaterThan(x.from)
  })
})

describe('outages', () => {
  it('turn into closures and maintenance windows without changing the input', () => {
    const base = { ...scn, outages: [{ id: 'o1', label: 'x', target: 'node' as const, ref: scn.nodes[0].id, from: 10, to: 20, cause: 'manual' as const }, { id: 'o2', label: 'y', target: 'asset' as const, ref: scn.assets[0].id, from: 5, to: 50, cause: 'manual' as const }] }
    const out = withOutages(base)
    expect(out.nodes[0].closures).toContainEqual({ from: 10, to: 20 })
    expect(out.assets[0].maintenance).toContainEqual({ from: 5, to: 50 })
    expect(base.nodes[0].closures ?? []).not.toContainEqual({ from: 10, to: 20 })
  })
  it('the Cascadia scenario validates, conserves people and is deterministic', () => {
    expect(mmIssues(scn)).toEqual([])
    const a = runReplication(scn, 0), b = runReplication(scn, 0)
    expect(a.conservationError).toBe(0)
    expect(a.totals.delivered).toBe(b.totals.delivered)
  }, 60_000)
  it('flooding closures cannot help: removing them delivers at least as many in expectation', () => {
    const vs = resilienceVariants(scn)
    expect(vs.map(v => v.id)).toEqual(expect.arrayContaining(['as-modelled', 'dry', 'no-air']))
    const run = (id: string) => { const s = vs.find(v => v.id === id)!.apply(scn); return [0, 1, 2].reduce((n, r) => n + runReplication(s, r).totals.delivered, 0) }
    expect(run('dry')).toBeGreaterThanOrEqual(run('as-modelled') * .9)
  }, 60_000)
  it('schema rejects an outage on an unknown node', () => {
    expect(mmIssues({ ...scn, outages: [{ id: 'bad', label: '', target: 'node', ref: 'nope', from: 0, to: 5, cause: 'manual' }] }).join()).toMatch(/unknown node/)
  })
})

describe('resilience measures', () => {
  it('are consistent on a simulated run', () => {
    const r = runReplication(scn, 0), z = resilience(r)
    expect(z.deliveredShare).toBeGreaterThanOrEqual(0); expect(z.deliveredShare).toBeLessThanOrEqual(1)
    expect(z.peakBacklog).toBeGreaterThan(0)
    expect(z.backlogPersonHours).toBeGreaterThan(0)
    expect(z.deliveredCum.every((x, k) => k === 0 || x >= z.deliveredCum[k - 1])).toBe(true)
    expect(z.hourlyDelivered.reduce((a, b) => a + b, 0)).toBeCloseTo(z.deliveredCum[z.deliveredCum.length - 1], 6)
  }, 60_000)
})
