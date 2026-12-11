/** Regional engine timings (median of three, single thread) and heap growth. Run with `npm run bench`. */
import { it } from 'vitest'
import { runReplication } from '../src/model/regional/montecarlo'
import { digest } from '../src/model/regional/analysis'
import { REGIONAL_SCENARIOS } from '../src/model/regional/scenarios'
import { withDemandScale } from '../src/model/regional/scenarios'

function time(label: string, run: () => unknown) {
  const samples = Array.from({ length: 3 }, () => { const start = performance.now(); run(); return performance.now() - start }).sort((a, b) => a - b)
  console.log(label.padEnd(54), samples[1].toFixed(0).padStart(7) + ' ms')
}
it('regional engine', () => {
  const g = (globalThis as { gc?: () => void }).gc
  console.log('node', process.version)
  for (const id of ['baltic', 'wilderness', 'cascadia-expanded'] as const) time('mission set: ' + id + ' (recorded trace)', () => runReplication(REGIONAL_SCENARIOS[id](), 0, undefined, true))
  const finland = REGIONAL_SCENARIOS.finland()
  time('finland 24 h, 1 replication (small)', () => digest(runReplication(finland, 0)))
  time('finland 24 h, 1 replication at 3x demand (medium)', () => digest(runReplication(withDemandScale(finland, 3), 0)))
  const week = { ...finland, horizonMinutes: 7 * 1440 }
  time('finland 7 days, 1 replication (large)', () => digest(runReplication(week, 0)))
  time('finland 30 days, 1 replication (about 1,200 incidents)', () => digest(runReplication({ ...finland, horizonMinutes: 30 * 1440 }, 0)))
  time('finland 7 days, recorded trace for playback', () => runReplication(week, 0, undefined, true))
  const before = process.memoryUsage().heapUsed
  const kept = Array.from({ length: 30 }, (_, r) => digest(runReplication(finland, r)))
  g?.()
  console.log('heap after 30 retained digests (24 h)'.padEnd(54), ((process.memoryUsage().heapUsed - before) / 1e6).toFixed(1).padStart(7) + ' MB', kept.length)
}, 600_000)
