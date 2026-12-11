/** Worker access for the regional modes: one-off runs, parallel batches with progress and cancellation, and coverage layers. */
import type { Digest } from './model/regional/analysis'
import type { CoverageGridResult, CoverageKind, FleetUnit } from './model/regional/coverage'
import type { RunResult } from './model/regional/engine'
import type { DispatchConfig, RegionalScenario } from './model/regional/types'
import type { RegionalRequest, RegionalResponse } from './regional.worker'

export type Handle = { cancel: () => void }
export const MAX_WORKERS = 6
let ids = 0
const spawn = () => new Worker(new URL('./regional.worker.ts', import.meta.url), { type: 'module' })

export function runOnce(scenario: RegionalScenario, opts: { policy?: DispatchConfig; record?: boolean; replication?: number }, done: (r: RunResult) => void, error: (m: string) => void): Handle {
  const worker = spawn(), id = ++ids
  worker.onmessage = ({ data }: MessageEvent<RegionalResponse>) => { if (data.id !== id) return; worker.terminate(); if (data.type === 'run') done(data.result); else if (data.type === 'error') error(data.error) }
  worker.onerror = e => { worker.terminate(); error(e.message || 'The simulation worker failed.') }
  worker.postMessage({ type: 'run', id, scenario, policy: opts.policy, record: opts.record ?? true, replication: opts.replication } satisfies RegionalRequest)
  return { cancel: () => worker.terminate() }
}

/** Replications are split into fixed chunks and merged in index order, so the pool size cannot change any result. */
export function runBatch(scenario: RegionalScenario, replications: number, policies: DispatchConfig[], handlers: { progress: (fraction: number) => void; done: (digests: Digest[][]) => void; error: (m: string) => void }, chunk = 4): Handle {
  const tasks = policies.flatMap((_, p) => { const out: { p: number; from: number; to: number }[] = []; for (let f = 0; f < replications; f += chunk) out.push({ p, from: f, to: Math.min(replications, f + chunk) }); return out })
  const results: Digest[][][] = policies.map(() => [])
  const count = Math.max(1, Math.min(MAX_WORKERS, (navigator.hardwareConcurrency || 2) - 1, tasks.length))
  const workers: Worker[] = []
  let next = 0, finished = 0, stopped = false
  const stop = () => { stopped = true; workers.forEach(w => w.terminate()) }
  const fail = (m: string) => { if (!stopped) { stop(); handlers.error(m) } }
  const feed = (worker: Worker) => { if (next < tasks.length) { const t = tasks[next++]; worker.postMessage({ type: 'batch', id: next, scenario, from: t.from, to: t.to, policy: policies[t.p] } satisfies RegionalRequest); (worker as Worker & { task?: typeof t }).task = t } }
  for (let i = 0; i < count; i++) {
    const worker = spawn()
    workers.push(worker)
    worker.onmessage = ({ data }: MessageEvent<RegionalResponse>) => {
      if (stopped) return
      if (data.type === 'error') return fail(data.error)
      if (data.type === 'progress') return
      if (data.type === 'batch') {
        const t = (worker as Worker & { task?: { p: number } }).task!
        results[t.p][data.from / chunk] = data.digests
        finished++
        handlers.progress(finished / tasks.length)
        if (finished === tasks.length) { stop(); handlers.done(results.map(chunks => chunks.flat())) } else feed(worker)
      }
    }
    worker.onerror = e => fail(e.message || 'The simulation worker failed.')
    feed(worker)
  }
  return { cancel: stop }
}

let coverageWorker: Worker | null = null
let coverageId = 0
export function requestCoverage(args: { scenario: RegionalScenario; fleet: FleetUnit[]; t: number; kind: CoverageKind; side: number; run?: RunResult }, done: (g: CoverageGridResult) => void) {
  coverageWorker ??= spawn()
  const id = ++coverageId
  const worker = coverageWorker
  const handler = ({ data }: MessageEvent<RegionalResponse>) => {
    if (data.type === 'coverage' && data.id === id) { worker.removeEventListener('message', handler); done(data.grid) }
  }
  worker.addEventListener('message', handler)
  worker.postMessage({ type: 'coverage', id, ...args } satisfies RegionalRequest)
  return () => worker.removeEventListener('message', handler)
}
