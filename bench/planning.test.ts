/** Planning timings (median of three, single thread). Run with `npm run bench`. */
import { it } from 'vitest'
import { buildInstance } from '../src/model/planning/instance'
import { networkDesign } from '../src/model/planning/scenarios'
import { solveExact, solveGreedy, solveMultiStart } from '../src/model/planning/solvers'
import { buildPoints, runStage1 } from '../src/model/planning/twostage'
import { runReplication } from '../src/model/regional/montecarlo'
import { simulationScenario, shortlist } from '../src/model/planning/twostage'

function time(label: string, run: () => unknown) {
  const samples = Array.from({ length: 3 }, () => { const start = performance.now(); run(); return performance.now() - start }).sort((a, b) => a - b)
  console.log(label.padEnd(72), samples[1].toFixed(0).padStart(7) + ' ms')
}
it('planning', () => {
  const p = networkDesign()
  const points = buildPoints(p)
  const inst = buildInstance(p, points)
  const forced = inst.candidates.flatMap((c, j) => c.status === 'existing' ? [j] : [])
  console.log('demand points', points.length, 'candidates', inst.m)
  time('build instance (30 candidates)', () => buildInstance(p, points))
  time('exact p-median, 10 bases with the 10 existing forced (20 free choose 0)', () => solveExact(inst, 10, 'p-median', forced))
  time('exact p-median, 12 bases with the 10 existing forced (20 choose 2)', () => solveExact(inst, 12, 'p-median', forced))
  time('exact p-median, 5 free of 30 (142,506 combinations)', () => solveExact(inst, 5, 'p-median'))
  time('greedy p-median, 12 bases', () => solveGreedy(inst, 12, 'p-median'))
  time('multistart p-median, 12 bases, 24 starts', () => solveMultiStart(inst, 12, 'p-median', [], 24, 1))
  time('stage 1, 4 objectives, 8 to 14 bases, 12 starts (28 solves)', () => runStage1(p, ['p-median', 'p-center', 'mclp-30', 'mclp-60'], { starts: 12 }))
  const s = runStage1(p, ['p-median', 'mclp-60'], { starts: 4 })
  const c = shortlist(p, s.configurations, 3)[0]
  const q = { ...p, simulationHorizonMinutes: 7 * 1440 }
  time('stage 2, one configuration, one replication of 7 days', () => runReplication(simulationScenario(q, c), 0))
}, 600_000)
