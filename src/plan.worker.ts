import { runStage1 } from './model/planning/twostage'
import type { Configuration, DemandPoint, Layout, ObjectiveId, PlanningProblem } from './model/planning/types'

export type PlanRequest = { type: 'stage1'; id: number; problem: PlanningProblem; objectives: ObjectiveId[]; starts: number }
export type PlanResponse =
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'stage1'; id: number; layouts: Layout[]; baseline: Configuration | null; configurations: Configuration[]; points: DemandPoint[]; candidateIds: string[]; cancelled: boolean }
  | { type: 'error'; id: number; error: string }

let cancelled = false
self.onmessage = ({ data }: MessageEvent<PlanRequest>) => {
  const post = (m: PlanResponse) => (self as unknown as Worker).postMessage(m)
  try {
    cancelled = false
    const r = runStage1(data.problem, data.objectives, { starts: data.starts, progress: (done, total) => post({ type: 'progress', id: data.id, done, total }), cancelled: () => cancelled })
    post({ type: 'stage1', id: data.id, layouts: r.layouts, baseline: r.baseline, configurations: r.configurations, points: r.points, candidateIds: r.instance.candidates.map(c => c.id), cancelled })
  } catch (e) { post({ type: 'error', id: data.id, error: e instanceof Error ? e.message : String(e) }) }
}
