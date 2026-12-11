/** Search engine timings (median of three, single thread) and heap growth. Run with `npm run bench`. */
import { it } from 'vitest'
import { runSearch } from '../src/model/sar/engine'
import { runReplications } from '../src/model/sar/montecarlo'
import { hiker, liferaft, missingVessel } from '../src/model/sar/scenarios'

/** The hidden target is placed out of reach so the run lasts the whole horizon; otherwise runtime depends on when it happens to be found. */
const unfound = <T extends { lkp: { lat: number; lon: number } }>(scn: T): T => ({ ...scn, truthStart: { lat: scn.lkp.lat + 3, lon: scn.lkp.lon } })
function time(label: string, run: () => unknown) {
  const samples = Array.from({ length: 3 }, () => { const start = performance.now(); run(); return performance.now() - start }).sort((a, b) => a - b)
  console.log(label.padEnd(60), samples[1].toFixed(0).padStart(7) + ' ms')
}
it('search engine', () => {
  time('one search, hiker, target never found (64x64 grid, 2 aircraft, 5 h)', () => runSearch(unfound(hiker()), { record: true }))
  time('one search, liferaft, never found (64x64, 2 aircraft, 5 h)', () => runSearch(unfound(liferaft()), { record: true }))
  time('one search, vessel, never found (70x70, 4 aircraft, 8 h, trace)', () => runSearch(unfound(missingVessel()), { record: true }))
  time('100 replications, missing vessel, greedy benefit', () => runReplications(missingVessel(), 0, 100, 'greedy-benefit'))
  const big = unfound({ ...missingVessel(), region: { halfKm: 120, side: 96 }, horizonMinutes: 1440, aircraft: Array.from({ length: 12 }, (_, i) => ({ ...missingVessel().aircraft[i % 4], id: 'X' + i })) })
  time('one search, large, never found (96x96 grid, 12 aircraft, 24 h)', () => runSearch(big))
}, 600_000)
