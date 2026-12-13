import { describe, expect, it } from 'vitest'
import { runReplication, simulate } from './engine'
import { balticMultimodal } from './scenarios'
import { EPOCH_MINUTES, MM_POLICIES } from './types'
import type { MmScenario } from './types'

/** One ambulance, one hospital, two requests in the same epoch: a low-priority one listed first and a high-priority one second. */
function contested(): MmScenario {
  const b = balticMultimodal()
  const hosp = b.nodes.find(n => n.reception && n.modes.includes('road'))!
  const car = b.assets.find(a => a.mode === 'road')!
  const near = { lat: hosp.lat + .01, lon: hosp.lon + .01 }
  return { ...b, nodes: b.nodes, assets: [{ ...car, base: hosp.id, capacity: 4, stretchers: 4 }], incidents: [], links: b.links, outages: [], hazard: undefined,
    ...{ _near: near } }
}
const inc = (id: string, minute: number, priority: number, deadline: number, near: { lat: number; lon: number }) => ({ id, minute, lat: near.lat, lon: near.lon, people: 4, stretchers: 0, priority, landing: false, category: 'x', region: 'S', deadlineMinutes: deadline })

describe('rolling-horizon policies', () => {
  const base = contested()
  const near = (base as unknown as { _near: { lat: number; lon: number } })._near
  const incidents = [inc('low', 3, 3, 600, near), inc('high', 5, 1, 600, near)]
  const firstServed = (policy: (typeof MM_POLICIES)[number]) => simulate(base, { incidents, policy, record: true }).decisions.find(d => d.incident === 'low' || d.incident === 'high')!.incident

  it('arrival-order policies serve the first request first, priority-batch serves the urgent one', () => {
    expect(firstServed('earliest-completion')).toBe('low')
    expect(firstServed('priority-batch')).toBe('high')
  })
  it('least-slack serves the request closest to its deadline', () => {
    const tight = [inc('roomy', 3, 1, 900, near), inc('tight', 5, 1, 60, near)]
    expect(simulate(base, { incidents: tight, policy: 'least-slack', record: true }).decisions[0].incident).toBe('tight')
  })
  it('decides only at epoch boundaries and logs trigger and waiting time', () => {
    const r = simulate(base, { incidents, policy: 'priority-batch', record: true })
    const d = r.decisions.filter(x => x.trigger === 'epoch')
    expect(d.length).toBeGreaterThan(0)
    for (const x of d) { expect(x.minute % EPOCH_MINUTES).toBe(0); expect(x.waited).toBeGreaterThanOrEqual(0); expect(x.urgency).toMatch(/priority/) }
  })
  it('conserves persons and is deterministic under every policy on the Baltic case', () => {
    const scn = balticMultimodal()
    for (const p of MM_POLICIES) {
      const a = runReplication(scn, 0, p), b = runReplication(scn, 0, p)
      expect(a.conservationError).toBe(0)
      expect(JSON.stringify(a.totals)).toBe(JSON.stringify(b.totals))
    }
  })
})
