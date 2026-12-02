import { coverage } from './model/coverage'
import { operationBatch } from './model/operation'
import type { Mode, Scenario } from './model/scenario'

export type Request = { scenario: Scenario; mode: Mode; single: boolean }
export type Result = { mode: 'coverage'; policies: ReturnType<typeof coverage> } |
  { mode: 'operation'; policies: ReturnType<typeof operationBatch> }
export type Message = { type: 'progress'; fraction: number } | { type: 'result'; result: Result } | { type: 'error'; error: string }

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const send = (message: Message) => self.postMessage(message)
  const { scenario, mode, single } = data
  const { policy, compare, operationRuns } = scenario.settings
  const policies = compare ? [policy, policy === 'earliest' ? 'random' as const : 'earliest' as const] : [policy]
  const progress = (fraction: number) => send({ type: 'progress', fraction })
  try {
    const result: Result = mode === 'coverage'
      ? { mode, policies: coverage(scenario, policies, progress) }
      : { mode, policies: operationBatch(scenario, policies, single ? 1 : operationRuns, progress) }
    send({ type: 'result', result })
  } catch (error) {
    send({ type: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}
