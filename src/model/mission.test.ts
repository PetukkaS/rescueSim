import { describe, expect, it } from 'vitest'
import { dispatch, fleet, planner } from './mission'
import { flightMinutes, km, makeLocation, NM_KM, preset } from './scenario'

const point = { lat: 0, lon: 0 }

describe('mission planning', () => {
  it('converts nautical miles and computes spherical distances', () => {
    expect(flightMinutes(60 * NM_KM, 120)).toBeCloseTo(30)
    expect(km(point, point)).toBe(0)
    expect(km(point, { lat: 0, lon: 1 })).toBeCloseTo(111.195, 3)
  })

  it('accounts for service at a zero-distance rescue', () => {
    const scenario = preset('finland')
    scenario.locations = [makeLocation('b', 'Base', 'base', 0, 0, { aircraft: 1, refuel: true }), makeLocation('d', 'Exit', 'destination', 0, 0)]
    const asset = fleet(scenario)[0]
    const plan = planner(scenario)(asset.base, point, asset.profile)!
    expect(plan.activities.map(item => item.state)).toEqual(['preparing', 'flying', 'pickup', 'transport', 'unloading', 'flying', 'refueling'])
    expect(plan.activities[2].fuelEnd).toBeLessThan(1)
    expect(plan.activities.at(-1)?.fuelEnd).toBe(1)
  })

  it('checks each leg, reserve, and return fuel; accepts explicit detours', () => {
    const scenario = preset('finland')
    const base = makeLocation('b', 'Base', 'base', 0, 0, { refuel: true })
    const exit = makeLocation('d', 'Exit', 'destination', 0, 1)
    scenario.locations = [base, exit]
    const profile = { ...scenario.profiles[0], rangeNm: 80, pickup: 0 }
    expect(planner(scenario)(base, exit, profile)).toBeUndefined()
    const mid = makeLocation('f', 'Fuel', 'fuel', 0, .5)
    scenario.locations.push(mid)
    const plan = planner(scenario)(base, exit, profile)!
    expect(plan.activities.filter(item => item.state === 'refueling')).toHaveLength(2)
    for (const step of plan.activities) {
      expect(step.fuelEnd).toBeGreaterThanOrEqual(profile.reserve)
      if (step.flight) expect(step.fuelStart - step.fuelEnd).toBeCloseTo(km(step.from, step.to) / (profile.rangeNm * NM_KM))
      if (step.state === 'refueling') {
        expect(step.fuelEnd).toBe(1)
        expect(step.to).toBe(mid)
        expect(step.minutes).toBe(profile.refuel)
      }
    }
  })

  it('selects the earliest candidate or samples uniformly by index', () => {
    const plan = (predictedResponse: number) => ({ activities: [], responseIndex: 0, pickupIndex: 0, evacuationIndex: 0, predictedResponse })
    const candidates = [{ assetIndex: 0, siteIndex: 0, plan: plan(20) }, { assetIndex: 1, siteIndex: 0, plan: plan(5) }]
    expect(dispatch(candidates, 'earliest', () => 0)).toEqual(candidates[1])
    expect(dispatch(candidates, 'random', () => 0)).toEqual(candidates[0])
    expect(dispatch(candidates, 'random', () => .99)).toEqual(candidates[1])
  })

  it('can refuel on arrival at a configured fuel point co-located with pickup', () => {
    const scenario = preset('finland')
    const base = makeLocation('b', 'Base', 'base', 0, 0, { refuel: true })
    const exit = makeLocation('d', 'Exit', 'destination', 0, .6)
    const stop = makeLocation('f', 'Fuel at pickup', 'fuel', 0, .6)
    scenario.locations = [base, exit, stop]
    const profile = { ...scenario.profiles[0], rangeNm: 50, pickup: 15 }
    const plan = planner(scenario)(base, exit, profile)!
    expect(plan.activities[plan.responseIndex]).toMatchObject({ state: 'flying', to: stop })
    expect(plan.activities[plan.responseIndex + 1]).toMatchObject({ state: 'refueling', fuelEnd: 1, to: stop })
    expect(plan.activities[plan.pickupIndex].fuelStart).toBe(1)
  })
})
