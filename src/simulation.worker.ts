import { coverageModel, siteCoverage, summarizeGrid } from './model/coverage'
import type { CoverageGrid, SiteCoverage } from './model/coverage'
import { mergeOperation, operationChunk } from './model/batch'
import type { OperationChunk, OperationSummary } from './model/batch'
import { operationModel } from './model/operation'
import type { Mode, Policy, Scenario } from './model/scenario'

export type Task = { policy: number; from: number; to: number }
export type Request =
  | { type: 'init'; scenario: Scenario; mode: Mode; policies: Policy[] }
  | { type: 'chunk'; task: Task }
  | { type: 'merge'; chunks: OperationChunk[][]; grids: CoverageGrid[] }
export type CoverageSummary = ReturnType<typeof summarizeGrid>
export type Result =
  | { mode: 'coverage'; policies: (CoverageGrid & { summary: CoverageSummary })[] }
  | { mode: 'operation'; policies: OperationSummary[]; coverage: SiteCoverage[][] }
export type Response =
  | { type: 'chunk'; task: Task; coverage?: Float64Array[]; operation?: OperationChunk }
  | { type: 'result'; result: Result }
  | { type: 'error'; error: string }

let scenario: Scenario
let mode: Mode
let policies: Policy[]
let coverage: ReturnType<typeof coverageModel> | undefined
let operation: ReturnType<typeof operationModel> | undefined

const send = (message: Response, transfer: Transferable[] = []) => self.postMessage(message, { transfer })

self.onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'init') ({ scenario, mode, policies } = data)
    else if (data.type === 'chunk') {
      const { task } = data
      if (mode === 'coverage') {
        coverage ??= coverageModel(scenario)
        const arrays = coverage(policies, task.from, task.to)
        send({ type: 'chunk', task, coverage: arrays }, arrays.map(array => array.buffer))
      } else {
        operation ??= operationModel(scenario)
        send({ type: 'chunk', task, operation: operationChunk(scenario, policies[task.policy], task.from, task.to, operation) })
      }
    } else if (mode === 'coverage') {
      send({ type: 'result', result: { mode, policies: data.grids.map(grid => ({ ...grid, summary: summarizeGrid(grid) })) } })
    } else {
      // Skipped for very large generated scenarios, where it would dominate the run.
      const reach = scenario.locations.filter(item => item.kind === 'rescue').length <= 500
      send({ type: 'result', result: { mode, policies: data.chunks.map(chunks => mergeOperation(scenario, chunks)),
        coverage: reach ? policies.map(policy => siteCoverage(scenario, policy)) : [] } })
    }
  } catch (error) {
    send({ type: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}
