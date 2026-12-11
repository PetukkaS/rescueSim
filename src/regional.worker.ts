import { digest } from './model/regional/analysis'
import type { Digest } from './model/regional/analysis'
import { coverageGrid } from './model/regional/coverage'
import type { CoverageGridResult, CoverageKind, FleetUnit } from './model/regional/coverage'
import { simulate } from './model/regional/engine'
import type { RunResult } from './model/regional/engine'
import { runReplication } from './model/regional/montecarlo'
import type { DispatchConfig, RegionalScenario } from './model/regional/types'

export type RegionalRequest =
  | { type: 'run'; id: number; scenario: RegionalScenario; policy?: DispatchConfig; record: boolean; replication?: number }
  | { type: 'batch'; id: number; scenario: RegionalScenario; from: number; to: number; policy?: DispatchConfig }
  | { type: 'coverage'; id: number; scenario: RegionalScenario; fleet: FleetUnit[]; t: number; kind: CoverageKind; side: number; run?: RunResult }
export type RegionalResponse =
  | { type: 'run'; id: number; result: RunResult }
  | { type: 'batch'; id: number; digests: Digest[]; from: number }
  | { type: 'progress'; id: number; done: number }
  | { type: 'coverage'; id: number; grid: CoverageGridResult }
  | { type: 'error'; id: number; error: string }

const send = (message: RegionalResponse) => self.postMessage(message)

self.onmessage = ({ data }: MessageEvent<RegionalRequest>) => {
  try {
    if (data.type === 'run') {
      const result = data.replication === undefined ? simulate(data.scenario, { record: data.record, policy: data.policy }) : runReplication(data.scenario, data.replication, data.policy, data.record)
      send({ type: 'run', id: data.id, result })
    } else if (data.type === 'batch') {
      const digests: Digest[] = []
      for (let r = data.from; r < data.to; r++) {
        digests.push(digest(runReplication(data.scenario, r, data.policy)))
        if ((r - data.from) % 4 === 3) send({ type: 'progress', id: data.id, done: r - data.from + 1 })
      }
      send({ type: 'batch', id: data.id, digests, from: data.from })
    } else send({ type: 'coverage', id: data.id, grid: coverageGrid(data.scenario, data.fleet, data.t, data.kind, data.side, data.run) })
  } catch (error) {
    send({ type: 'error', id: data.id, error: error instanceof Error ? error.message : String(error) })
  }
}
