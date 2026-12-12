import { runReplication } from './model/multimodal/engine'
import type { RunResult } from './model/multimodal/engine'
import type { MmPolicy, MmScenario } from './model/multimodal/types'

export interface Compact { replication: number; people: number; delivered: number; expired: number; pending: number; inTransit: number; chained: number; trips: number; completedShare: number; meanCompletion: number | null; lastCompletion: number | null; busy: Record<string, number> }
export type MmRequest =
  | { type: 'run'; scenario: MmScenario; replication: number; policy: MmPolicy }
  | { type: 'batch'; scenario: MmScenario; replications: number; policies: MmPolicy[] }
export type MmResponse =
  | { type: 'run'; result: RunResult }
  | { type: 'progress'; done: number; total: number }
  | { type: 'batch'; results: Record<string, Compact[]> }
  | { type: 'error'; error: string }

export function compact(r: RunResult, replication: number, modeOf: Map<string, string>): Compact {
  const done = r.outcomes.filter(o => o.completed !== null)
  const busy: Record<string, number> = {}
  for (const a of r.assets) busy[modeOf.get(a.id) ?? a.mode] = (busy[modeOf.get(a.id) ?? a.mode] ?? 0) + a.busyMinutes
  return { replication, people: r.totals.people, delivered: r.totals.delivered, expired: r.totals.expired, pending: r.totals.pending, inTransit: r.totals.inTransit, chained: r.totals.chained, trips: r.totals.trips,
    completedShare: r.outcomes.length ? done.length / r.outcomes.length : 1, meanCompletion: done.length ? done.reduce((s, o) => s + o.completed!, 0) / done.length : null, lastCompletion: done.length ? Math.max(...done.map(o => o.completed!)) : null, busy }
}

self.onmessage = ({ data }: MessageEvent<MmRequest>) => {
  const post = (m: MmResponse) => (self as unknown as Worker).postMessage(m)
  try {
    if (data.type === 'run') { post({ type: 'run', result: runReplication(data.scenario, data.replication, data.policy, true) }); return }
    const results: Record<string, Compact[]> = {}
    const total = data.policies.length * data.replications
    let done = 0
    const modeOf = new Map(data.scenario.assets.map(a => [a.id, a.mode as string]))
    for (const policy of data.policies) {
      results[policy] = []
      for (let r = 0; r < data.replications; r++) { results[policy].push(compact(runReplication(data.scenario, r, policy, false), r, modeOf)); post({ type: 'progress', done: ++done, total }) }
    }
    post({ type: 'batch', results })
  } catch (e) { post({ type: 'error', error: e instanceof Error ? e.message : String(e) }) }
}
