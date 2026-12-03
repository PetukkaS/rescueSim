/**
 * Bounded pool of Web Workers. Work is split into fixed chunks keyed by cell or trial index,
 * and merged in index order, so scheduling and pool size cannot change any result.
 */
import { chunkRanges, OPERATION_CHUNK } from './model/batch'
import type { OperationChunk } from './model/batch'
import { COVERAGE_CHUNK, emptyGrid, STRIDE } from './model/coverage'
import type { Mode, Policy, Scenario } from './model/scenario'
import { estimate } from './model/workload'
import type { Request, Response, Result, Task } from './simulation.worker'

export const MAX_WORKERS = 8
/** Below this estimate, starting extra workers costs more than it saves (docs/PERFORMANCE.md). */
const PARALLEL_SECONDS = .7

export type RunInfo = { seconds: number; workers: number }
export type RunHandle = { cancel: () => void }

export const runPolicies = (scenario: Scenario, mode: Mode): Policy[] => {
  const { policy, compare, coverageMethod } = scenario.settings
  // The thesis baselines draw their own bases, so dispatch policy does not apply.
  if (mode === 'coverage' && coverageMethod !== 'dispatch') return [policy]
  return compare ? [policy, policy === 'earliest' ? 'random' : 'earliest'] : [policy]
}

export function poolSize(estimatedSeconds: number, tasks: number, cores = navigator.hardwareConcurrency || 2) {
  if (estimatedSeconds < PARALLEL_SECONDS) return 1
  return Math.max(1, Math.min(MAX_WORKERS, cores - 1, tasks))
}

export function startRun(scenario: Scenario, mode: Mode, single: boolean, handlers: {
  progress: (fraction: number, workers: number) => void
  done: (result: Result, info: RunInfo) => void
  error: (message: string) => void
}, forcedWorkers?: number): RunHandle {
  const started = performance.now()
  const policies = runPolicies(scenario, mode)
  const { settings } = scenario
  const tasks: Task[] = mode === 'coverage'
    ? chunkRanges(settings.grid ** 2, COVERAGE_CHUNK).map(range => ({ policy: 0, ...range }))
    : policies.flatMap((_, policy) => chunkRanges(single ? 1 : settings.operationRuns, OPERATION_CHUNK).map(range => ({ policy, ...range })))
  const grids = mode === 'coverage' ? policies.map(policy => emptyGrid(scenario, policy)) : []
  const chunks: OperationChunk[][] = mode === 'operation' ? policies.map(() => []) : []
  const count = forcedWorkers ?? poolSize(estimate(scenario, mode, single).seconds, tasks.length)
  const workers: Worker[] = []
  let next = 0, finished = 0, stopped = false

  const stop = () => {
    stopped = true
    for (const worker of workers) worker.terminate()
  }
  const fail = (message: string) => { if (!stopped) { stop(); handlers.error(message) } }
  const post = (worker: Worker, message: Request) => worker.postMessage(message)
  const feed = (worker: Worker) => { if (next < tasks.length) post(worker, { type: 'chunk', task: tasks[next++] }) }

  function receive(worker: Worker, data: Response) {
    if (stopped) return
    if (data.type === 'error') return fail(data.error)
    if (data.type === 'result') {
      stop()
      handlers.done(data.result, { seconds: (performance.now() - started) / 1000, workers: count })
      return
    }
    if (data.coverage) data.coverage.forEach((array, p) => grids[p].data.set(array, data.task.from * STRIDE))
    else chunks[data.task.policy].push(data.operation!)
    finished++
    handlers.progress(finished / (tasks.length + 1), count)
    if (finished === tasks.length) post(worker, { type: 'merge', chunks, grids })
    else feed(worker)
  }

  try {
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' })
      workers.push(worker)
      worker.onmessage = ({ data }: MessageEvent<Response>) => receive(worker, data)
      worker.onerror = event => fail(event.message || 'The simulation worker could not start.')
      post(worker, { type: 'init', scenario, mode, policies })
      feed(worker)
    }
  } catch (error) { fail(error instanceof Error ? error.message : String(error)) }

  return { cancel: stop }
}
