import type { SearchDigest, SearchResult } from './model/sar/engine'
import type { SarScenario, StrategyId } from './model/sar/types'
import type { SarRequest, SarResponse } from './sar.worker'

export type Handle = { cancel: () => void }
const spawn = () => new Worker(new URL('./sar.worker.ts', import.meta.url), { type: 'module' })
let ids = 0

export function runOnce(scenario: SarScenario, replication: number, strategy: StrategyId | undefined, done: (r: SearchResult) => void, error: (m: string) => void): Handle {
  const worker = spawn(), id = ++ids
  worker.onmessage = ({ data }: MessageEvent<SarResponse>) => { if (data.id !== id) return; worker.terminate(); if (data.type === 'run') done(data.result); else if (data.type === 'error') error(data.error) }
  worker.onerror = e => { worker.terminate(); error(e.message || 'The search worker failed.') }
  worker.postMessage({ type: 'run', id, scenario, replication, strategy } satisfies SarRequest)
  return { cancel: () => worker.terminate() }
}

/** Chunks of replications are merged in index order, so the pool size cannot change any result. One batch per strategy. */
export function runStrategies(scenario: SarScenario, replications: number, strategies: StrategyId[], handlers: { progress: (f: number) => void; done: (all: SearchDigest[][]) => void; error: (m: string) => void }, chunk = 10): Handle {
  const tasks = strategies.flatMap((_, s) => { const out: { s: number; from: number; to: number }[] = []; for (let f = 0; f < replications; f += chunk) out.push({ s, from: f, to: Math.min(replications, f + chunk) }); return out })
  const results: SearchDigest[][][] = strategies.map(() => [])
  const count = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1, tasks.length))
  const workers: Worker[] = []
  let next = 0, finished = 0, stopped = false
  const stop = () => { stopped = true; workers.forEach(w => w.terminate()) }
  const fail = (m: string) => { if (!stopped) { stop(); handlers.error(m) } }
  const current = new Map<Worker, { s: number; from: number }>()
  const feed = (w: Worker) => { if (next < tasks.length) { const t = tasks[next++]; current.set(w, t); w.postMessage({ type: 'batch', id: next, scenario, from: t.from, to: t.to, strategy: strategies[t.s] } satisfies SarRequest) } }
  for (let i = 0; i < count; i++) {
    const w = spawn(); workers.push(w)
    w.onmessage = ({ data }: MessageEvent<SarResponse>) => {
      if (stopped) return
      if (data.type === 'error') return fail(data.error)
      if (data.type !== 'batch') return
      const t = current.get(w)!
      results[t.s][data.from / chunk] = data.digests
      finished++; handlers.progress(finished / tasks.length)
      if (finished === tasks.length) { stop(); handlers.done(results.map(c => c.flat())) } else feed(w)
    }
    w.onerror = e => fail(e.message || 'The search worker failed.')
    feed(w)
  }
  return { cancel: stop }
}
