import { describe, expect, it } from 'vitest'
import { AIRCRAFT_LIBRARY } from './aircraft'
import { makeEnvironment, calmWeather } from './environment'
import { planSortie } from './plan'
import type { PlanContext } from './plan'
import { incident, miniScenario, site } from './fixtures'
import type { RegionalScenario } from './types'

const h145 = AIRCRAFT_LIBRARY.find(t => t.id === 'h145')!
const ctxFor = (scn: RegionalScenario, minute = 0): PlanContext => ({ env: makeEnvironment(scn.environment), sites: scn.sites, minute, isOpen: () => true, intakeLeft: () => Infinity, cache: new Map() })

describe('v0.6.1 stabilization', () => {
  it('refuelling time matches the fuel actually missing, also when the aircraft left its base part-fuelled', () => {
    const scn = miniScenario([], { sites: [site('B1', 60, 24, { base: true }), site('H1', 60, 23.5, { class: 'hospital', reception: true, refuel: false }), site('F', 60, 26.2, { class: 'fuel' })] })
    const far = incident('far', 0, 60, 28.2, 2)
    const fuel = h145.fuelKg * .75
    const r = planSortie(ctxFor(scn), { profile: h145, at: scn.sites[0], atSite: 'B1', fuelKg: fuel, homeBase: 'B1', pickups: [{ incident: far, count: 2 }], destinations: [scn.sites[1]] })
    if (!('plan' in r)) throw new Error('feasible expected: ' + JSON.stringify(r))
    let level = fuel
    let checked = 0
    for (const s of r.plan.steps) {
      if (s.refuel) { const missing = h145.fuelKg - level; expect(s.minutes).toBeCloseTo(missing / h145.refuelKgPerMinute + 5, 4); level = h145.fuelKg; checked++ } else level -= s.burnKg
    }
    expect(checked).toBeGreaterThan(1)
  })
  it('routing graph cache is not reused when conditions differ elsewhere in the region', () => {
    const sites = [site('B1', 60, 24, { base: true }), site('H1', 60, 23.5, { class: 'hospital', reception: true, refuel: false }), site('F', 60, 26.2, { class: 'fuel' }), site('F2', 60, 28, { class: 'fuel' })]
    const calm = miniScenario([], { sites })
    const gale = miniScenario([], { sites, environment: { ...calm.environment, zones: [{ id: 'z', name: 'z', lat: 60, lon: 27, radiusKm: 80, patch: { windKnots: 45, windFromDeg: 90 } }] } })
    const far = incident('far', 0, 60, 29.5, 2)
    const run = (scn: RegionalScenario, cache: Map<string, unknown>) => planSortie({ ...ctxFor(scn), cache }, { profile: h145, at: scn.sites[0], atSite: 'B1', fuelKg: h145.fuelKg, homeBase: 'B1', pickups: [{ incident: far, count: 2 }], destinations: [scn.sites[1]] })
    const shared = new Map<string, unknown>()
    run(calm, shared)
    const reused = run(gale, shared), fresh = run(gale, new Map())
    expect(JSON.stringify(reused)).toBe(JSON.stringify(fresh))
    void calmWeather
  })
})
