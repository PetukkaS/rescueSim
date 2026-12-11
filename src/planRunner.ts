import type { Configuration, DemandPoint, Layout, ObjectiveId, PlanningProblem } from './model/planning/types'
import type { PlanRequest, PlanResponse } from './plan.worker'
import { runBatch } from './regionalRunner'
import { simulationScenario } from './model/planning/twostage'
import { summarize } from './model/regional/analysis'
import type { Summary } from './model/regional/analysis'

export type Handle = { cancel: () => void }
export type Stage1Result = { layouts: Layout[]; baseline: Configuration | null; configurations: Configuration[]; points: DemandPoint[]; candidateIds: string[] }

export function runStage1(problem: PlanningProblem, objectives: ObjectiveId[], starts: number, h: { progress: (f: number) => void; done: (r: Stage1Result) => void; error: (m: string) => void }): Handle {
  const worker = new Worker(new URL('./plan.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<PlanResponse>) => {
    if (data.type === 'progress') h.progress(data.done / data.total)
    else if (data.type === 'stage1') { worker.terminate(); h.done(data) }
    else if (data.type === 'error') { worker.terminate(); h.error(data.error) }
  }
  worker.onerror = e => { worker.terminate(); h.error(e.message || 'The planning worker failed.') }
  worker.postMessage({ type: 'stage1', id: 1, problem, objectives, starts } satisfies PlanRequest)
  return { cancel: () => worker.terminate() }
}

/** Simulates configurations one after another on the same replication indices, so the incident streams are identical (common random numbers). */
export function runStage2(problem: PlanningProblem, configs: Configuration[], replications: number, h: { progress: (f: number) => void; one: (id: string, s: Summary) => void; done: () => void; error: (m: string) => void }): Handle {
  let current: { cancel: () => void } | null = null, stopped = false, i = 0
  const next = () => {
    if (stopped) return
    if (i === configs.length) return h.done()
    const c = configs[i], scn = simulationScenario(problem, c)
    const pads = new Map(scn.sites.map(s => [s.id, s.pads]))
    current = runBatch(scn, replications, [scn.dispatch], { progress: f => h.progress((i + f) / configs.length),
      done: all => { h.one(c.id, summarize(all[0], pads, [30, 60, 90])); i++; next() }, error: h.error })
  }
  next()
  return { cancel: () => { stopped = true; current?.cancel() } }
}
