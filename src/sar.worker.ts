import { digestSearch, runSearch } from './model/sar/engine'
import type { SearchDigest, SearchResult } from './model/sar/engine'
import { runReplications } from './model/sar/montecarlo'
import type { SarScenario, StrategyId } from './model/sar/types'

export type SarRequest =
  | { type: 'run'; id: number; scenario: SarScenario; replication: number; strategy?: StrategyId }
  | { type: 'batch'; id: number; scenario: SarScenario; from: number; to: number; strategy?: StrategyId }
export type SarResponse =
  | { type: 'run'; id: number; result: SearchResult }
  | { type: 'batch'; id: number; from: number; digests: SearchDigest[] }
  | { type: 'error'; id: number; error: string }

self.onmessage = ({ data }: MessageEvent<SarRequest>) => {
  try {
    if (data.type === 'run') (self as unknown as Worker).postMessage({ type: 'run', id: data.id, result: runSearch(data.scenario, { replication: data.replication, strategy: data.strategy, record: true }) } satisfies SarResponse)
    else (self as unknown as Worker).postMessage({ type: 'batch', id: data.id, from: data.from, digests: runReplications(data.scenario, data.from, data.to, data.strategy) } satisfies SarResponse)
  } catch (e) { (self as unknown as Worker).postMessage({ type: 'error', id: data.id, error: e instanceof Error ? e.message : String(e) } satisfies SarResponse) }
}
void digestSearch
