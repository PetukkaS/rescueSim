import { describe, expect, it } from 'vitest'
import { chunkRanges, mergeOperation, operationChunk } from './batch'
import { cellAt, coverage, coverageModel, emptyGrid, STRIDE } from './coverage'
import { NEED, sampleDemand } from './demand'
import { fleet, planner } from './mission'
import { MAX_TRACE_SEGMENTS, operationBatch, operationModel, PERSON_STATES, REASONS, SERIES, SERIES_POINTS, TRACE_BUCKETS, TRACE_DENSE } from './operation'
import type { OperationRun, Reason } from './operation'
import { traceFrame } from './playback'
import { generateDemo, preset } from './presets'
import { makeLocation, totalPeople } from './scenario'
import type { Location, Scenario } from './scenario'
import { histogramQuantile, wilson } from './statistics'
import { thesisCorrected, thesisScript } from './thesis'
import { importScenario, scenarioEnvelope, validateScenario } from './validation'
import { estimate } from './workload'

const AT = { lat: 61.5, lon: 23.8 }
const here = (id: string, kind: Location['kind'], fields: Partial<Location> = {}, east = 0) =>
  makeLocation(id, id, kind, AT.lat, AT.lon + east, fields)
const service = (id: string, services: Location['services'], fields: Partial<Location> = {}, east = .1) =>
  here(id, 'destination', { services, ...fields }, east)

/** Deterministic flight and delays; one base, one origin, separate reception, clinic, hospital and shelter. */
function chain(people = 6, medical = 1, higher = 0, escalate = 0): Scenario {
  const scenario = preset('finland')
  scenario.locations = [
    here('b', 'base', { aircraft: 1, refuel: true }),
    here('r', 'rescue', { people }, .05),
    service('a-reception', ['reception']),
    service('clinic', ['care1'], {}, .2),
    service('hospital', ['care2'], {}, .3),
    service('shelter', ['shelter'], {}, .15),
  ]
  Object.assign(scenario.settings, { speedMin: 1, speedMax: 1, delayMin: 0, delayMax: 0, horizon: 2000 })
  Object.assign(scenario.medical, { medical, higher, escalate, triageMinutes: 5, care1Minutes: 30, care2Minutes: 60 })
  return scenario
}
const run = (scenario: Scenario, record = true) => operationModel(scenario)('earliest', 0, record)
const blocked = (result: OperationRun, reason: Reason) => result.blocked[REASONS.indexOf(reason)]
const finalState = (result: OperationRun, name: typeof PERSON_STATES[number]) => result.states[PERSON_STATES.indexOf(name)]

function consistent(result: OperationRun) {
  expect(result.accountingError).toBe(0)
  expect(result.states.reduce((sum, value) => sum + value, 0)).toBe(result.total)
  expect(Math.min(...result.states)).toBeGreaterThanOrEqual(0)
  for (const snapshot of result.trace?.states ?? []) expect(snapshot.values.reduce((sum, value) => sum + value, 0)).toBe(result.total)
  const { cumulative } = result
  expect(cumulative.safe).toBeLessThanOrEqual(cumulative.rescued)
  expect(cumulative.complete).toBeLessThanOrEqual(cumulative.safe)
  for (let point = 1; point < SERIES_POINTS; point++) {
    for (const key of ['rescued', 'safe', 'lowerCare', 'higherCare', 'sheltered', 'complete'] as const) {
      const k = SERIES.indexOf(key)
      expect(result.series[point * SERIES.length + k]).toBeGreaterThanOrEqual(result.series[(point - 1) * SERIES.length + k])
    }
  }
}

function consistentFuelAndTime(scenario: Scenario, result: OperationRun) {
  const assets = fleet(scenario)
  result.trace!.aircraft.forEach((aircraft, a) => aircraft.segments.forEach((step, i) => {
    expect(step.load).toBeLessThanOrEqual(assets[a].profile.capacity)
    expect(step.fuelEnd).toBeGreaterThanOrEqual(assets[a].profile.reserve - 1e-12)
    if (!i) return
    expect(step.start).toBeGreaterThanOrEqual(aircraft.segments[i - 1].end - 1e-9)
    expect(step.fuelStart).toBeCloseTo(aircraft.segments[i - 1].fuelEnd, 12)
  }))
}

describe('probabilistic demand', () => {
  it('samples exclusive outcomes with conditional probability boundaries', () => {
    const scenario = chain(200, 0, 1, 1)
    const site = scenario.locations[1]
    const outcomes = (m: number, h: number, e: number) => {
      Object.assign(scenario.medical, { medical: m, higher: h, escalate: e })
      return new Set(sampleDemand(scenario, site, 7))
    }
    expect(outcomes(0, 1, 1)).toEqual(new Set([NEED.none]))
    expect(outcomes(1, 0, 0)).toEqual(new Set([NEED.lower]))
    expect(outcomes(1, 0, 1)).toEqual(new Set([NEED.escalating]))
    expect(outcomes(1, 1, 1)).toEqual(new Set([NEED.higher]))
  })

  it('is deterministic, origin-specific overrides apply, and unrelated draws stay put', () => {
    const scenario = chain(100, .5, .5, .5)
    const site = scenario.locations[1]
    const first = sampleDemand(scenario, site, 11)
    expect(sampleDemand(scenario, site, 11)).toEqual(first)
    expect(sampleDemand(scenario, site, 12)).not.toEqual(first)
    scenario.medical.higher = .9
    sampleDemand(scenario, site, 11).forEach((need, i) => expect(need === NEED.none).toBe(first[i] === NEED.none))
    site.demand = { medical: 0 }
    expect(new Set(sampleDemand(scenario, site, 11))).toEqual(new Set([NEED.none]))
  })

  it('gives both dispatch policies the same patients', () => {
    const scenario = preset('finland-medical')
    const model = operationModel(scenario)
    for (let trial = 0; trial < 5; trial++) {
      const a = model('earliest', trial, false), b = model('random', trial, false)
      expect([a.cumulative.needMedical, a.cumulative.needHigher]).toEqual([b.cumulative.needMedical, b.cumulative.needHigher])
    }
  })
})

describe('multi-stage pathways', () => {
  it('moves people through reception, triage and lower-level care before completing', () => {
    const scenario = chain()
    const result = run(scenario)
    consistent(result)
    consistentFuelAndTime(scenario, result)
    expect(result.cumulative).toMatchObject({ rescued: 6, safe: 6, lowerCare: 6, higherCare: 0, complete: 6 })
    expect(finalState(result, 'discharged')).toBe(6)
    expect(result.aircraft[0].missions).toEqual([1, 1, 0])
    // Safe arrival comes well before the completion of the care pathway.
    expect(result.safeTime!).toBeLessThan(result.completionTime!)
    expect(result.termination).toBe('complete')
  })

  it('does not report a safe person awaiting transfer as complete', () => {
    const scenario = chain()
    scenario.locations = scenario.locations.filter(item => item.id !== 'clinic')
    const result = run(scenario)
    consistent(result)
    expect(result.cumulative).toMatchObject({ safe: 6, complete: 0 })
    expect(finalState(result, 'awaitingMedicalTransfer')).toBe(6)
    expect(result.completionTime).toBeNull()
    expect(result.termination).toBe('no-feasible-assignment')
    expect(blocked(result, 'no-destination')).toBeGreaterThan(0)
  })

  it('escalates 100 % of lower-level patients by secondary transfer, and sends higher-level cases direct to care2', () => {
    const escalated = run(chain(6, 1, 0, 1))
    consistent(escalated)
    expect(escalated.cumulative).toMatchObject({ lowerCare: 6, higherCare: 6, complete: 6 })
    expect(escalated.aircraft[0].missions).toEqual([1, 2, 0])
    const advanced = run(chain(6, 1, 1))
    consistent(advanced)
    expect(advanced.cumulative).toMatchObject({ lowerCare: 0, higherCare: 6, complete: 6 })
    expect(advanced.aircraft[0].missions).toEqual([1, 1, 0])
  })

  it('flies directly to medical care when needs are known at pickup', () => {
    const scenario = chain(6, 1, 1)
    Object.assign(scenario.medical, { careKnown: 'pickup', direct: true })
    const result = run(scenario)
    consistent(result)
    expect(result.aircraft[0].missions).toEqual([1, 0, 0])
    expect(result.trace!.aircraft[0].segments.find(step => step.state === 'unloading')?.destinationId).toBe('hospital')
    expect(result.completionTime).toBe(result.safeTime)
  })

  it('falls back to staged reception when direct transport is not permitted for the aircraft', () => {
    const scenario = chain(4, 1, 1)
    Object.assign(scenario.medical, { careKnown: 'pickup', direct: true })
    scenario.profiles.find(item => item.id === 'medium')!.medical = false
    const result = run(scenario)
    consistent(result)
    expect(result.cumulative).toMatchObject({ safe: 4, higherCare: 0 })
    expect(blocked(result, 'no-eligible-aircraft')).toBeGreaterThan(0)
  })

  it('treats a facility with several capabilities without any transfer flight', () => {
    const scenario = chain(5, 1, 0, 1)
    scenario.locations = [...scenario.locations.slice(0, 2), service('campus', ['reception', 'care1', 'care2'])]
    const result = run(scenario)
    consistent(result)
    expect(result.cumulative).toMatchObject({ complete: 5, higherCare: 5 })
    expect(result.aircraft[0].missions).toEqual([1, 0, 0])
  })

  it('supports helicopter, abstract and no onward shelter movement', () => {
    const outcome = (shelterMove: Scenario['medical']['shelterMove']) => {
      const scenario = chain(6, 0)
      Object.assign(scenario.medical, { shelterMove, abstractMinutes: 40 })
      const result = run(scenario)
      consistent(result)
      return result
    }
    const none = outcome('none'), flown = outcome('helicopter'), ground = outcome('abstract')
    expect(finalState(none, 'received')).toBe(6)
    expect(none.cumulative.sheltered).toBe(0)
    expect(flown.aircraft[0].missions).toEqual([1, 0, 1])
    expect(flown.cumulative.sheltered).toBe(6)
    expect(ground.aircraft[0].missions).toEqual([1, 0, 0])
    expect(ground.abstractMoved).toBe(6)
    expect(ground.completionTime).toBeCloseTo(ground.safeTime! + 40)
    expect(ground.trace!.abstract).toHaveLength(1)
  })

  it('handles zero demand', () => {
    const result = run(chain(0))
    expect(result).toMatchObject({ total: 0, completionTime: 0, sorties: 0, termination: 'complete', accountingError: 0 })
  })
})

describe('capacity, roles and termination', () => {
  it('never exceeds capacity, queues patients and finishes as beds free up', () => {
    const scenario = chain(12, 1)
    scenario.locations[3].capacity = { care1: 2 }
    scenario.locations[2].capacity = { reception: 6 }
    const result = run(scenario)
    consistent(result)
    expect(result.facilities.find(item => item.id === 'clinic')!.peak[2]).toBe(2)
    expect(result.facilities.find(item => item.id === 'a-reception')!.peak[0]).toBeLessThanOrEqual(6)
    expect(result.cumulative.complete).toBe(12)
    expect(blocked(result, 'destination-full')).toBeGreaterThan(0)
  })

  it('terminates instead of deadlocking when saturated facilities can never drain', () => {
    const scenario = chain(12, 1, 0, 1)
    scenario.locations[3].capacity = { care1: 2 }
    scenario.locations[4].capacity = { care2: 0 }
    scenario.locations[2].capacity = { reception: 3 }
    scenario.settings.horizon = 43_200
    const result = run(scenario)
    consistent(result)
    expect(result.termination).toBe('no-feasible-assignment')
    expect(result.elapsed).toBeLessThan(1000)
    expect(result.cumulative.complete).toBe(0)
    expect(finalState(result, 'awaitingAdvancedTransfer')).toBe(2)
    expect(finalState(result, 'awaitingMedicalTransfer')).toBe(3)
    expect(finalState(result, 'waiting')).toBe(7)
  })

  it('serialises triage places and landing places without losing anyone', () => {
    const scenario = chain(18, 0)
    scenario.locations[0].aircraft = 3
    Object.assign(scenario.medical, { medical: 1, triageMinutes: 10 })
    scenario.locations[2].triageStations = 1
    scenario.locations[2].pads = 1
    scenario.locations[1].pads = 1
    const result = run(scenario)
    consistent(result)
    consistentFuelAndTime(scenario, result)
    expect(result.cumulative.complete).toBe(18)
    expect(result.aircraft.reduce((sum, item) => sum + item.padWait, 0)).toBeGreaterThan(0)
    for (const place of [scenario.locations[1], scenario.locations[2]]) {
      const used = result.trace!.aircraft.flatMap(item => item.segments)
        .filter(step => step.from === place && ['pickup', 'unloading'].includes(step.state) && step.end > step.start)
        .sort((a, b) => a.start - b.start)
      used.slice(1).forEach((step, i) => expect(step.start).toBeGreaterThanOrEqual(used[i].end - 1e-9))
    }
    expect(Math.max(...result.trace!.facilities[0].snapshots.map(item => item.triageQueue))).toBeGreaterThan(0)
  })

  it('respects dedicated aircraft roles', () => {
    const roles = (role: 'rescue' | 'medevac') => {
      const scenario = chain()
      scenario.locations[0].role = role
      const result = run(scenario)
      consistent(result)
      return result
    }
    const rescueOnly = roles('rescue')
    expect(rescueOnly.cumulative).toMatchObject({ safe: 6, lowerCare: 0 })
    expect(blocked(rescueOnly, 'no-eligible-aircraft')).toBeGreaterThan(0)
    const medevacOnly = roles('medevac')
    expect(medevacOnly.cumulative).toMatchObject({ rescued: 0, safe: 0 })
    expect(medevacOnly.sorties).toBe(0)

    const mixed = chain()
    mixed.locations[0].role = 'rescue'
    mixed.locations[0].extra = [{ profile: 'medium', count: 1, role: 'medevac' }]
    const shared = run(mixed)
    expect(shared.cumulative.complete).toBe(6)
    expect(shared.aircraft.map(item => item.missions)).toEqual([[1, 0, 0], [0, 1, 0]])
  })

  it('reports unavailable aircraft and facilities', () => {
    const scenario = chain()
    scenario.locations[0].available = false
    expect(run(scenario)).toMatchObject({ sorties: 0, termination: 'no-feasible-assignment', accountingError: 0 })
    expect(blocked(run(scenario), 'no-eligible-aircraft')).toBeGreaterThan(0)
    scenario.locations[0].available = true
    scenario.locations[3].available = false
    expect(run(scenario).cumulative).toMatchObject({ safe: 6, complete: 0 })
  })

  it('uses configurable priorities to order primary and medical work', () => {
    const order = (rescue: number, medical: number) => {
      const scenario = chain(12, 1)
      Object.assign(scenario.priority, { rescue, medical })
      scenario.medical.triageMinutes = 0
      return run(scenario).trace!.aircraft[0].segments.filter(step => step.state === 'preparing').map(step => step.task)
    }
    expect(order(10, 1).slice(0, 2)).toEqual(['primary', 'primary'])
    expect(order(1, 10).slice(0, 2)).toEqual(['primary', 'medical'])
  })

  it('keeps conservation, fuel and reservations in the demonstration scenarios under both policies', () => {
    for (const name of ['finland-medical', 'cascadia-medical'] as const) {
      const scenario = preset(name)
      for (const policy of ['earliest', 'random'] as const) {
        for (const [careKnown, transfer] of [['triage', 'helicopter'], ['pickup', 'abstract']] as const) {
          Object.assign(scenario.medical, { careKnown, transfer, direct: careKnown === 'pickup' })
          const result = operationModel(scenario)(policy, 1, true)
          consistent(result)
          consistentFuelAndTime(scenario, result)
          expect(result.sites.every(site => site.waiting >= 0 && site.waiting + site.reserved + site.inTransit + site.delivered === site.initial)).toBe(true)
        }
      }
    }
  })

  it('leaves no state behind between Monte Carlo runs', () => {
    const scenario = preset('finland-medical')
    const model = operationModel(scenario)
    const first = model('random', 0, true)
    model('earliest', 1, false)
    model('random', 5, false)
    expect(model('random', 0, true)).toEqual(first)
  })

  it('replays recorded facility and person states', () => {
    const result = run(chain())
    const start = traceFrame(result, 0), end = traceFrame(result, result.elapsed)
    expect(start.states![PERSON_STATES.indexOf('discharged')]).toBe(0)
    expect(start.completed.primary).toBe(0)
    expect(end.completed).toEqual({ primary: 1, medical: 1, shelter: 0 })
    expect(end.series![SERIES.indexOf('complete')]).toBe(6)
  })
})

describe('chunked execution and statistics', () => {
  it('merges operation chunks to the same result regardless of completion order', () => {
    const scenario = preset('cascadia-medical')
    const [whole] = operationBatch(scenario, ['random'], 45)
    const parts = chunkRanges(45, 20).reverse().map(({ from, to }) => operationChunk(scenario, 'random', from, to))
    expect(mergeOperation(scenario, parts)).toEqual(whole)
    expect(whole.accountingError).toBe(0)
    expect(whole.bands.complete.mean.at(-1)).toBeCloseTo(whole.means.complete, 8)
  })

  it('computes the same coverage grid from any chunk partition', () => {
    const scenario = preset('finland-medical')
    Object.assign(scenario.settings, { grid: 5, coverageRuns: 10, coverageTarget: 'care2' })
    const [whole] = coverage(scenario, ['random'])
    const grid = emptyGrid(scenario, 'random')
    const model = coverageModel(scenario)
    for (const { from, to } of chunkRanges(25, 7).reverse()) grid.data.set(model(['random'], from, to)[0], from * STRIDE)
    whole.cells.forEach((cell, i) => expect(cellAt(grid, i)).toEqual(cell))
    expect(whole.cells.some(cell => cell.completed > 0)).toBe(true)
    expect(whole.cells.every(cell => cell.within <= cell.completed)).toBe(true)
  })

  it('computes intervals and histogram quantiles', () => {
    expect(wilson(0, 10).low).toBe(0)
    expect(wilson(10, 10).high).toBe(1)
    expect(wilson(5, 10).low).toBeCloseTo(.2366, 3)
    expect(wilson(5, 10).high).toBeCloseTo(.7634, 3)
    expect(histogramQuantile([0, 10, 0], 5, .5)).toBeCloseTo(7.5)
    expect(histogramQuantile([0, 0], 5, .5)).toBeNull()
  })

  it('estimates workload and refuses runaway runs', () => {
    const scenario = preset('finland')
    expect(estimate(scenario, 'coverage').level).toBe('ok')
    Object.assign(scenario.settings, { grid: 300, coverageRuns: 500 })
    expect(estimate(scenario, 'coverage').level).toBe('large')
    Object.assign(scenario.settings, { grid: 500, coverageRuns: 100_000 })
    expect(estimate(scenario, 'coverage').level).toBe('refused')
  })
})

describe('thesis baseline', () => {
  const bases = preset('cascadia-thesis').locations
  const profile = preset('cascadia-thesis').profiles.find(item => item.id === 'hh60')!
  // The thesis lists the bases in this order: Guard, Coast Guard, Tacoma, McChord, OHSU, Portland.
  const point = { lat: 46.9, lon: -124.07 }

  it('matches a transcription of the Appendix A script for fixed random draws', () => {
    // Expected values come from running the printed function in Python with the same draws.
    const cases: [number, number, number, number, number, number][] = [
      [1, 0, 1, 3, 1, 7.402533104384318], [4, 5, .8, 10, .25, 204.3654700449789], [0, 2, 1.2, 0, .3, 24.851793166189083],
      [5, 4, .9, 7, 1, 48.559686478856946], [4, 3, 1.1, 5, .4, 65.61448128082861],
    ]
    for (const [origin, target, weather, delay, fuel, expected] of cases) {
      expect(thesisScript(point, bases, profile, { origin, target, weather, delay, fuel })!.total).toBeCloseTo(expected, 6)
    }
  })

  it('always flies both legs in the corrected baseline', () => {
    const draw = { origin: 1, target: 0, weather: 1, delay: 3, fuel: 1 }
    const corrected = thesisCorrected(point, bases, profile, draw)!
    expect(corrected.total).toBeGreaterThan(thesisScript(point, bases, profile, draw)!.total)
    expect(corrected.response!).toBeGreaterThan(30)
  })
})

describe('scenario files and generation', () => {
  it('round-trips every preset as schema 2', () => {
    for (const name of ['finland', 'cascadia', 'finland-medical', 'cascadia-medical', 'cascadia-thesis'] as const) {
      const scenario = preset(name)
      expect(importScenario(JSON.stringify(scenarioEnvelope(scenario)))).toEqual(scenario)
    }
  })

  it('generates reproducible, valid scenarios with the requested totals', () => {
    const scenario = preset('finland-medical')
    Object.assign(scenario.generator, { origins: 7, population: 123, bases: 3, fuel: 2, reception: 2, shelters: 2, care1: 2, care2: 1,
      distribution: 'clustered', capacity: 'limited', fleet: [{ profile: 'heavy', count: 4, role: 'general' }, { profile: 'light', count: 2, role: 'medevac' }] })
    const generated = generateDemo(scenario)
    expect(generateDemo(scenario)).toEqual(generated)
    expect(validateScenario(generated)).toEqual(generated)
    expect(totalPeople(generated)).toBe(123)
    expect(generated.locations.filter(item => item.kind === 'rescue')).toHaveLength(7)
    expect(fleet(generated)).toHaveLength(6)
    expect(fleet(generated).filter(asset => asset.role === 'medevac')).toHaveLength(2)
    for (const item of generated.locations) {
      expect(item.lat).toBeGreaterThanOrEqual(scenario.bounds.south)
      expect(item.lat).toBeLessThanOrEqual(scenario.bounds.north)
      expect(item.lon).toBeGreaterThanOrEqual(scenario.bounds.west)
      expect(item.lon).toBeLessThanOrEqual(scenario.bounds.east)
    }
    consistent(operationModel(generated)('earliest', 0, true))
    const reseeded = { ...scenario, settings: { ...scenario.settings, seed: 99 } }
    expect(generateDemo(reseeded).locations).toEqual(generated.locations)
  })

  it('rejects malformed multi-stage fields', () => {
    const scenario = preset('finland-medical')
    const withSite = (patch: object) => ({ ...scenario, locations: [{ ...scenario.locations[3], ...patch }] })
    expect(() => validateScenario(withSite({ services: ['shelter'] }))).toThrow('rescue origin cannot')
    expect(() => validateScenario(withSite({ demand: { medical: 1.2 } }))).toThrow('probability')
    expect(() => validateScenario(withSite({ pads: 0 }))).toThrow('landing places')
    expect(() => validateScenario({ ...scenario, medical: { ...scenario.medical, higher: -.1 } })).toThrow('higher-level')
    expect(() => validateScenario({ ...scenario, medical: { ...scenario.medical, careKnown: 'never' } })).toThrow('care needs')
    expect(() => validateScenario({ ...scenario, priority: { ...scenario.priority, rescue: NaN } })).toThrow('priority')
    expect(() => validateScenario({ ...scenario, locations: [{ ...scenario.locations[0], extra: [{ profile: 'x', count: 1, role: 'general' }] }] })).toThrow('profile')
  })
})

describe('review regressions', () => {
  it('reports a full local ward as capacity, not as a missing facility', () => {
    const scenario = chain(6, 1, 0, 0)
    scenario.locations = [scenario.locations[0], scenario.locations[1], service('only', ['reception', 'care1'], { capacity: { care1: 1 } })]
    const result = run(scenario)
    expect(blocked(result, 'destination-full')).toBeGreaterThan(0)
    expect(blocked(result, 'no-destination')).toBe(0)
  })

  it('reports a full ward, not a missing route, to a medical evacuation aircraft', () => {
    const scenario = chain(6, 1, 1, 0)
    scenario.locations[0] = here('b', 'base', { aircraft: 1, refuel: true, role: 'medevac' })
    scenario.locations[4] = service('hospital', ['care2'], { capacity: { care2: 2 } }, .3)
    Object.assign(scenario.medical, { careKnown: 'pickup', direct: true, care2Minutes: 5000 })
    const result = run(scenario)
    expect(blocked(result, 'destination-full')).toBeGreaterThan(0)
    expect(blocked(result, 'no-route')).toBe(0)
  })

  it('draws missions that the horizon cuts before unloading', () => {
    let cut = 0
    for (let horizon = 5; horizon <= 60; horizon += .25) {
      const scenario = chain(6, 0)
      scenario.settings.horizon = horizon
      const frame = traceFrame(run(scenario), horizon - .01)
      for (const aircraft of frame.aircraft) if (aircraft.state === 'transport') {
        cut++
        expect(frame.active.map(item => item.id)).toContain(aircraft.id)
      }
    }
    expect(cut).toBeGreaterThan(0)
  })

  it('keeps person states equal to the playback frame at the horizon', () => {
    const scenario = chain(6, 1, 1, 0)
    const result = run(scenario)
    expect(traceFrame(result, scenario.settings.horizon).states).toEqual(result.states)
  })

  it('bounds the number of trace snapshots', () => {
    const scenario = chain(8000, 0)
    scenario.locations[0] = here('b', 'base', { aircraft: 50, refuel: true })
    scenario.locations[2] = service('a-reception', ['reception'], { triageStations: 1, triageMinutes: .01 })
    scenario.medical.shelterMove = 'abstract'
    scenario.settings.horizon = 43_200
    const result = run(scenario)
    consistent(result)
    expect(result.trace!.states.length).toBeLessThanOrEqual(5001 + TRACE_BUCKETS)
  })

  it('rejects a synthetic fleet above the aircraft limit', () => {
    const scenario = preset('finland')
    scenario.generator.fleet = [0, 1].map(() => ({ profile: scenario.profiles[0].id, count: 1000, role: 'general' as const }))
    expect(() => generateDemo(scenario)).toThrow('limited to')
  })

  it('ignores a destination refuel flag in schema 1 files', () => {
    const scenario = preset('finland')
    scenario.locations = scenario.locations.map(item => item.kind === 'destination' ? { ...item, refuel: true } : item)
    const flagged = (schemaVersion: number) => importScenario(JSON.stringify({ ...scenarioEnvelope(scenario), schemaVersion }))
      .locations.some(item => item.kind === 'destination' && item.refuel)
    expect(flagged(1)).toBe(false)
    expect(flagged(2)).toBe(true)
  })

  it('counts route planning in the workload estimate', () => {
    const scenario = preset('finland')
    scenario.settings.operationRuns = 1
    const before = estimate(scenario, 'operation').seconds
    scenario.locations.push(...Array.from({ length: 400 }, (_, i) => here('f' + i, 'fuel', {}, i / 5000)),
      ...Array.from({ length: 200 }, (_, i) => service('d' + i, ['reception'], {}, i / 2000)),
      ...Array.from({ length: 50 }, (_, i) => here('s' + i, 'rescue', { people: 4 }, i / 1000)))
    expect(estimate(scenario, 'operation').seconds).toBeGreaterThan(before + 1)
  })

  it('skips the outbound search for destinations that can never be reached', () => {
    const scenario = preset('finland')
    const fuel = Array.from({ length: 800 }, (_, i) => here('f' + i, 'fuel', {}, i / 4000))
    const far = Array.from({ length: 50 }, (_, i) => service('far' + i, ['reception'], {}, 20 + i / 100))
    scenario.locations = [...fuel, ...far]
    const started = performance.now()
    expect(planner(scenario)(fuel[0], fuel[1], scenario.profiles[0])).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('bounded playback trace', () => {
  it('caps flight records and snapshots for many tiny sorties and still accounts for everyone', () => {
    const scenario = preset('finland')
    scenario.profiles = [{ id: 'tiny', name: 'One seat', knots: 100, rangeNm: 100, capacity: 1, reserve: 0, prep: 0, pickup: 0, unload: 0, refuel: 1 }]
    scenario.locations = [
      here('b', 'base', { aircraft: 25, profile: 'tiny', refuel: true }),
      here('r', 'rescue', { people: 30_000, profile: 'tiny' }),
      // A little apart from the origin, so sorties with different weather draws end at different instants.
      here('d', 'destination', { profile: 'tiny' }, .02),
    ]
    Object.assign(scenario.settings, { horizon: 20_000, delayMin: 0, delayMax: 0 })
    const run = operationModel(scenario)('earliest', 0, true)
    const trace = run.trace!
    expect(run.delivered).toBe(30_000)
    expect(trace.aircraft.reduce((sum, item) => sum + item.segments.length, 0)).toBe(MAX_TRACE_SEGMENTS)
    expect(trace.truncatedAt).toBeGreaterThan(0)
    const limit = TRACE_DENSE + TRACE_BUCKETS + 2
    for (const list of [trace.sites[0].snapshots, trace.deliveries, trace.series, trace.states, trace.facilities[0].snapshots]) {
      expect(list.length).toBeLessThanOrEqual(limit)
    }
    expect(trace.sampled).toBe(true)
    // Counters shown together come from the same instant, also between sampled entries.
    for (let time = 0; time <= run.elapsed; time += run.elapsed / 97) {
      const frame = traceFrame(run, time)
      expect(frame.delivered).toBe(frame.series![1])
      expect(frame.sites[0].delivered).toBe(frame.delivered)
    }
    expect(traceFrame(run, run.elapsed).delivered).toBe(30_000)
    expect(estimate(scenario, 'operation').memoryMB).toBeLessThan(200)
  })
})
