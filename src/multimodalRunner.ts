import type { Compact, MmRequest, MmResponse } from './multimodal.worker'
import type { RunResult } from './model/multimodal/engine'
import type { MmPolicy, MmScenario } from './model/multimodal/types'

export type Handle = { cancel: () => void }
function spawn(request: MmRequest, h: { progress?: (f: number) => void; run?: (r: RunResult) => void; batch?: (r: Record<string, Compact[]>) => void; error: (m: string) => void }): Handle {
  const worker = new Worker(new URL('./multimodal.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<MmResponse>) => {
    if (data.type === 'progress') h.progress?.(data.done / data.total)
    else if (data.type === 'run') { worker.terminate(); h.run?.(data.result) }
    else if (data.type === 'batch') { worker.terminate(); h.batch?.(data.results) }
    else { worker.terminate(); h.error(data.error) }
  }
  worker.onerror = e => { worker.terminate(); h.error(e.message || 'The multimodal worker failed.') }
  worker.postMessage(request)
  return { cancel: () => worker.terminate() }
}
export const runOne = (scenario: MmScenario, replication: number, policy: MmPolicy, h: { run: (r: RunResult) => void; error: (m: string) => void }) => spawn({ type: 'run', scenario, replication, policy }, h)
export const runMany = (scenario: MmScenario, replications: number, policies: MmPolicy[], h: { progress: (f: number) => void; batch: (r: Record<string, Compact[]>) => void; error: (m: string) => void }) => spawn({ type: 'batch', scenario, replications, policies }, h)
export const runVariants = (variants: { id: string; scenario: MmScenario }[], replications: number, policy: MmPolicy, h: { progress: (f: number) => void; batch: (r: Record<string, Compact[]>) => void; error: (m: string) => void }) => spawn({ type: 'variants', variants, replications, policy }, h)
