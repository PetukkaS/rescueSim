/**
 * Numerical benchmark against thesis Figure 3.2. Run: npm run benchmark:thesis
 * Runs the ported Appendix A script on its 1 km grid and compares the cell means with the digitized
 * figures. It is not a bit-level reproduction: the random generator differs.
 */
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { preset } from '../../src/model/presets'
import { rng, seedFor } from '../../src/model/scenario'
import { drawThesis, thesisCorrected, thesisScript } from '../../src/model/thesis'

type Figure = { figure: string; bases: string[]; min: number; max: number; points: [number, number, number][] }

test('thesis Figure 3.2', () => {
  const { figures } = JSON.parse(readFileSync(new URL('./thesis-figures.json', import.meta.url), 'utf8')) as { figures: Figure[] }
  const scenario = preset('cascadia-thesis')
  const area = scenario.bounds
  const profile = scenario.profiles.find(item => item.id === 'hh60')!
  const latStep = 1000 / 111320
  const lonStep = 1000 / (111320 * Math.cos(area.south * Math.PI / 180))
  const lats = Array.from({ length: Math.ceil((area.north - area.south) / latStep) }, (_, i) => area.south + i * latStep)
  const lons = Array.from({ length: Math.ceil((area.east - area.west) / lonStep) }, (_, i) => area.west + i * lonStep)
  const runs = Number(process.env.BENCH_RUNS ?? 1000)

  const field = (ids: string[], model: typeof thesisScript, seed: number) => {
    // Appendix A lists the bases in the order t1..t6.
    const bases = ids.map(id => scenario.locations.find(item => item.id === id)!)
    return lats.map((lat, y) => lons.map((lon, x) => {
      const random = rng(seedFor(seed, 'thesis-benchmark', y, x))
      let sum = 0, n = 0
      for (let i = 0; i < runs; i++) {
        const result = model({ lat, lon }, bases, profile, drawThesis(random, bases, .8, 1.2, 0, 10))
        if (result) { sum += result.total; n++ }
      }
      return sum / n
    }))
  }
  // The figures interpolate linearly over the grid points and stretch the axes to them.
  const sample = (grid: number[][], fx: number, fy: number) => {
    const x = fx * (lons.length - 1), y = fy * (lats.length - 1)
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, lons.length - 1), y1 = Math.min(y0 + 1, lats.length - 1)
    return (grid[y0][x0] * (1 - (x - x0)) + grid[y0][x1] * (x - x0)) * (1 - (y - y0)) +
      (grid[y1][x0] * (1 - (x - x0)) + grid[y1][x1] * (x - x0)) * (y - y0)
  }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

  console.log(`grid ${lats.length} x ${lons.length}, ${runs} draws per point`)
  for (const model of [thesisScript, thesisCorrected]) {
    console.log(model === thesisScript ? '\nAs printed (Appendix A)' : '\nCorrected baseline')
    console.log('figure | samples | figure range | model range | bias | mean abs. error | max abs. error | seed-to-seed mean abs. difference (min)')
    for (const figure of figures) {
      const grid = field(figure.bases, model, scenario.settings.seed)
      const all = grid.flat()
      // Control: the same model against itself with another seed shows the Monte Carlo noise level.
      const other = field(figure.bases, model, scenario.settings.seed + 1)
      const noise = mean(figure.points.map(([fx, fy]) => Math.abs(sample(grid, fx, fy) - sample(other, fx, fy))))
      const errors = figure.points.map(([fx, fy, minutes]) => sample(grid, fx, fy) - minutes)
      console.log([figure.figure, errors.length, `${figure.min.toFixed(1)}-${figure.max.toFixed(1)}`,
        `${Math.min(...all).toFixed(1)}-${Math.max(...all).toFixed(1)}`, mean(errors).toFixed(2),
        mean(errors.map(Math.abs)).toFixed(2), Math.max(...errors.map(Math.abs)).toFixed(2), noise.toFixed(2)].join(' | '))
    }
  }
}, 600_000)
