/**
 * Engine timings: median of three single-threaded runs. Run with `npm run bench`.
 * The scenarios use only v0.1 fields, so the same definitions were timed on the v0.1 engine.
 */
import { it } from 'vitest'
import { coverage } from '../src/model/coverage'
import { operationBatch } from '../src/model/operation'
import { preset } from '../src/model/presets'
import { makeLocation, rng } from '../src/model/scenario'
import type { Scenario } from '../src/model/scenario'

function build(bases: number, fuel: number, destinations: number, sites: number, people: number, aircraftPerBase: number, seed: number): Scenario {
  const scenario = preset('finland')
  const random = rng(seed)
  const at = () => [61.38 + .25 * random(), 23.45 + .8 * random()] as const
  scenario.locations = [
    ...Array.from({ length: bases }, (_, i) => makeLocation('b' + i, 'b' + i, 'base', ...at(), { aircraft: aircraftPerBase, refuel: true })),
    ...Array.from({ length: fuel }, (_, i) => makeLocation('f' + i, 'f' + i, 'fuel', ...at())),
    ...Array.from({ length: destinations }, (_, i) => makeLocation('d' + i, 'd' + i, 'destination', ...at())),
    ...Array.from({ length: sites }, (_, i) => makeLocation('r' + i, 'r' + i, 'rescue', ...at(), { people: people / sites })),
  ]
  return scenario
}
function time(label: string, run: () => unknown) {
  const samples = Array.from({ length: 3 }, () => { const start = performance.now(); run(); return performance.now() - start }).sort((a, b) => a - b)
  console.log(label.padEnd(62), samples[1].toFixed(0).padStart(6), 'ms')
}

it('times representative scenarios', () => {
  const small = preset('finland')
  const medium = build(4, 4, 8, 15, 600, 2, 7)
  Object.assign(medium.settings, { grid: 40, coverageRuns: 100 })
  const large = build(4, 4, 8, 30, 1200, 4, 7)
  Object.assign(large.settings, { grid: 40, coverageRuns: 62 })
  const xlGrid = build(8, 24, 12, 1, 1, 2, 11)
  Object.assign(xlGrid.settings, { grid: 100, coverageRuns: 100 })
  const xlOperation = build(10, 10, 12, 200, 6000, 6, 11)
  xlOperation.settings.horizon = 1440

  time('coverage small 25x25x100 preset', () => coverage(small, ['earliest']))
  time('coverage medium 40x40x100, 8 aircraft, 8 fuel, 8 dest', () => coverage(medium, ['earliest']))
  time('coverage large 40x40x62x2 policies, 16 aircraft', () => coverage(large, ['earliest', 'random']))
  time('operation small preset 100 trials', () => operationBatch(small, ['earliest'], 100))
  time('operation medium 8ac 15 sites 600 people 100 trials', () => operationBatch(medium, ['earliest'], 100))
  time('operation large 16ac 30 sites 1200 people 83 trials', () => operationBatch(large, ['earliest'], 83))
  time('coverage xl 100x100x100, 16 aircraft, 32 fuel, 12 dest', () => coverage(xlGrid, ['earliest']))
  time('operation xl 60ac 200 sites 6000 people 40 trials', () => operationBatch(xlOperation, ['earliest'], 40))
  time('operation multi-stage finland-medical 100 trials', () => operationBatch(preset('finland-medical'), ['earliest'], 100))
  time('operation multi-stage cascadia-medical 100 trials', () => operationBatch(preset('cascadia-medical'), ['earliest'], 100))
}, 900_000)

it('summarises the demonstration scenarios', () => {
  for (const name of ['finland', 'cascadia', 'finland-medical', 'cascadia-medical'] as const) {
    const [row] = operationBatch(preset(name), ['earliest'], 20)
    console.log(name, JSON.stringify({ completed: row.completed + '/' + row.trials, safe: row.means.safe + '/' + row.means.total,
      complete: row.means.complete, completion: row.completion?.mean, terminations: row.terminations,
      blocked: Object.fromEntries(row.blocked.map(item => [item.reason, Math.round(item.personHours)])) }))
  }
}, 900_000)
