import { describe, expect, it } from 'vitest'
import { coverage } from './coverage'
import { operationBatch, operationModel } from './operation'
import { interpolate, traceFrame } from './playback'
import { generateDemo, makeLocation, preset } from './scenario'
import { quantile } from './statistics'
import { checkBudget, importScenario, scenarioEnvelope, validateScenario } from './validation'

function fixture() {
  const scenario = preset('finland')
  scenario.locations = [makeLocation('b', 'Base', 'base', 61.5, 23.8, { aircraft: 1, refuel: true }),
    makeLocation('r', 'Rescue', 'rescue', 61.5, 23.8, { people: 6 }), makeLocation('d', 'Exit', 'destination', 61.5, 23.8)]
  Object.assign(scenario.settings, { speedMin: 1, speedMax: 1, delayMin: 0, delayMax: 0 })
  return scenario
}

describe('finite operation', () => {
  it('matches a deterministic zero-distance sortie with separate delivery and ready timestamps', () => {
    const run = operationModel(fixture())('earliest', 0, true)
    expect(run.completionTime).toBe(17)
    expect(run.elapsed).toBe(32)
    expect(run.delivered).toBe(6)
    expect(run.sorties).toBe(1)
    expect(run.trace?.deliveries).toEqual([{ time: 0, delivered: 0 }, { time: 17, delivered: 6 }])
    const steps = run.trace!.aircraft[0].segments
    expect(steps.map(step => [step.state, step.start, step.end, step.load])).toEqual([
      ['preparing', 0, 5, 0], ['flying', 5, 5, 0], ['pickup', 5, 12, 0], ['transport', 12, 12, 6],
      ['unloading', 12, 17, 6], ['flying', 17, 17, 0], ['refueling', 17, 32, 0],
    ])
  })

  it('reserves people once, respects capacity, and completes repeated sorties without overlap', () => {
    const scenario = fixture()
    scenario.locations[0].aircraft = 2
    scenario.locations[1].people = 13
    const run = operationModel(scenario)('earliest', 0, true)
    expect(run.delivered).toBe(13)
    expect(run.sorties).toBe(3)
    const trace = run.trace!
    expect(trace.sites[0].snapshots.filter(item => item.time === 0).at(-1)?.reserved).toBe(12)
    for (const site of trace.sites[0].snapshots) expect(site.waiting + site.reserved + site.inTransit + site.delivered).toBe(13)
    for (const asset of trace.aircraft) asset.segments.forEach((step, index) => {
      expect(step.load).toBeLessThanOrEqual(6)
      if (index) {
        expect(step.start).toBeGreaterThanOrEqual(asset.segments[index - 1].end)
        expect(step.fuelStart).toBe(asset.segments[index - 1].fuelEnd)
      }
    })
    const recovered = traceFrame(run, run.elapsed)
    expect(recovered.aircraft).toEqual([
      { id: 'b#1', lat: 61.5, lon: 23.8, fuel: 1, load: 0, state: 'available' },
      { id: 'b#2', lat: 61.5, lon: 23.8, fuel: 1, load: 0, state: 'available' },
    ])
    expect(recovered.delivered).toBe(13)
  })

  it('replays great-circle flight positions, load and partial fuel at a horizon cutoff', () => {
    const scenario = fixture()
    scenario.locations[1].lon += .5
    scenario.settings.horizon = 8
    const run = operationModel(scenario)('earliest', 0, true)
    const flight = run.trace!.aircraft[0].segments[1]
    const position = interpolate(flight.from, flight.to, (8 - flight.start) / (flight.end - flight.start))
    const frame = traceFrame(run, 8)
    expect(frame.aircraft[0]).toMatchObject({ ...position, id: 'b#1', state: 'flying', load: 0 })
    expect(frame.aircraft[0].fuel).toBeLessThan(1)
    expect(frame.aircraft[0].fuel).toBeGreaterThan(flight.fuelEnd)
    expect(frame.sites[0]).toMatchObject({ reserved: 6, waiting: 0, inTransit: 0 })
    expect(interpolate({ lat: 0, lon: 0 }, { lat: 0, lon: 2 }, .5).lon).toBeCloseTo(1)
  })

  it('retains unresolved states at the horizon and counts events exactly on it', () => {
    const scenario = fixture()
    scenario.settings.horizon = 6
    expect(operationModel(scenario)('earliest', 0, true)).toMatchObject({ elapsed: 6, completionTime: null, unresolved: 6,
      termination: 'horizon', sites: [{ reserved: 6, inTransit: 0 }] })
    scenario.settings.horizon = 12
    expect(operationModel(scenario)('earliest', 0, false).sites[0]).toMatchObject({ reserved: 0, inTransit: 6 })
    scenario.settings.horizon = 17
    expect(operationModel(scenario)('earliest', 0, false)).toMatchObject({ completionTime: 17, activeAircraft: 1, unresolved: 0 })
  })

  it('distinguishes empty demand, no feasible routes, and failed sample denominators', () => {
    const scenario = fixture()
    scenario.locations[0].refuel = false
    const [batch] = operationBatch(scenario, ['earliest'], 3)
    expect(batch).toMatchObject({ completed: 0, trials: 3, completion: null, unresolved: { mean: 6 },
      selected: { termination: 'no-feasible-assignment', elapsed: 0, sorties: 0 } })
    scenario.locations[1].people = 0
    expect(operationModel(scenario)('random', 0, false)).toMatchObject({ completionTime: 0, termination: 'complete', total: 0 })
  })

  it('reproduces event traces and changes them with a new seed on stochastic inputs', () => {
    const scenario = preset('finland')
    const run = () => operationModel(scenario)('random', 0, true)
    const first = run()
    expect(first).toEqual(run())
    scenario.settings.seed++
    expect(first).not.toEqual(run())
  })

  it('dispatches the closer aircraft and can assign the farther aircraft under the random policy', () => {
    const scenario = fixture()
    scenario.locations.push(makeLocation('a', 'Far base', 'base', 61.5, 24.5, { aircraft: 1, refuel: true }))
    const run = operationModel(scenario)
    expect(run('earliest', 0, true).aircraft.map(item => item.sorties)).toEqual([0, 1])
    expect(Array.from({ length: 20 }, (_, trial) => run('random', trial, false).aircraft[0].sorties)).toContain(1)
  })
})

describe('coverage, scenario and statistics', () => {
  it('separates infeasible and horizon samples, keeping quantiles conditional', () => {
    const scenario = fixture()
    Object.assign(scenario.settings, { grid: 2, coverageRuns: 4, horizon: 1 })
    expect(coverage(scenario, ['earliest'])[0].cells[0]).toMatchObject({ trials: 4, completed: 0, noRoute: 0, horizon: 4, response: null })
    scenario.locations[0].refuel = false
    expect(coverage(scenario, ['random'])[0].cells[0]).toMatchObject({ trials: 4, completed: 0, noRoute: 4, horizon: 0 })
    expect(quantile([0, 10, 20, 30], .9)).toBeCloseTo(27)
    expect(quantile([], .95)).toBeNull()
  })

  it('generates repeatable synthetic scenarios and round-trips both presets', () => {
    for (const name of ['finland', 'cascadia'] as const) {
      const scenario = preset(name)
      expect(importScenario(JSON.stringify(scenarioEnvelope(scenario)))).toEqual(scenario)
      expect(generateDemo(scenario)).toEqual(generateDemo(scenario))
      expect(validateScenario(generateDemo(scenario))).toEqual(generateDemo(scenario))
      scenario.settings.scenarioSeed++
      expect(generateDemo(scenario).locations).not.toEqual(generateDemo(preset(name)).locations)
    }
  })

  it('rejects invalid JSON, coordinates, budgets, seeds and duplicate IDs', () => {
    const scenario = fixture()
    expect(() => importScenario('no')).toThrow('not valid JSON')
    expect(() => importScenario('{"schemaVersion":99}')).toThrow('Unsupported')
    expect(() => validateScenario({ ...scenario, bounds: { south: 89, north: 90, west: 23, east: 24 } })).toThrow('polar')
    expect(() => validateScenario({ ...scenario, bounds: { south: 1, north: 2, west: 179, east: -179 } })).toThrow('antimeridian')
    expect(() => validateScenario({ ...scenario, locations: [scenario.locations[0], scenario.locations[0]] })).toThrow('unique')
    expect(() => validateScenario({ ...scenario, settings: { ...scenario.settings, seed: -1 } })).toThrow('seed')
    expect(() => checkBudget({ ...scenario, settings: { ...scenario.settings, grid: 40, coverageRuns: 500 } }, 'coverage', false)).not.toThrow()
    expect(() => checkBudget({ ...scenario, settings: { ...scenario.settings, grid: 500, coverageRuns: 100_000 } }, 'coverage', false)).toThrow('too large')
  })
})
