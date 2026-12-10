/**
 * Guided Cascadia case study. Aircraft, fleets, facilities and capacities are fictional, also where a
 * historical coordinate from the thesis is used. Rescue demand is generated from the hazard layer.
 */
import { applyDemand } from './exposure'
import type { HazardLayer } from './hazard'
import { defaultDemand, defaultGenerator, defaultMedical, defaultPriority, defaultSettings, makeLocation, profiles } from './scenario'
import type { Capacity, Location, Scenario, Service } from './scenario'

export const CASE_LAYER = 'cascadia-sw-wa'

const facility = (id: string, name: string, lat: number, lon: number, services: Service[], capacity: Capacity, extra: Partial<Location> = {}) =>
  makeLocation(id, name, 'destination', lat, lon, { services, capacity, ...extra })
const base = (id: string, name: string, lat: number, lon: number, extra: Partial<Location>) =>
  makeLocation(id, name, 'base', lat, lon, { refuel: true, ...extra })

export function caseStudy(layer: HazardLayer) {
  const scenario: Scenario = {
    name: 'Cascadia case study (synthetic demand)',
    bounds: { ...layer.bounds },
    locations: [
      base('b1', 'Northern air station (thesis coordinates)', 48.140266, -123.408329, { aircraft: 2, profile: 'hh60', role: 'rescue' }),
      base('b2', 'Local air base (thesis coordinates)', 46.977662, -123.664303,
        { aircraft: 3, profile: 'hh60', role: 'general' }),
      base('b3', 'Southern Sound air base (thesis coordinates)', 47.125121, -122.481083, { aircraft: 2, profile: 'heavy', role: 'general' }),
      base('b4', 'Medevac detachment (fictional)', 46.983, -123.6, { aircraft: 2, profile: 'medium', role: 'medevac' }),
      base('b5', 'Forward operating site (fictional, not activated)', 46.82, -123.85,
        { aircraft: 3, profile: 'medium', role: 'general', available: false }),
      makeLocation('f1', 'South harbor fuel staging (fictional)', 'fuel', 46.8, -123.98),
      facility('d1', 'North hills reception (fictional)', 47.005, -123.89, ['reception'], { reception: 150 }, { pads: 3, triageStations: 6 }),
      facility('d2', 'North coast reception (fictional)', 47.08, -124.07, ['reception'], { reception: 80 }, { pads: 2, triageStations: 3 }),
      facility('d3', 'Central hills reception (fictional)', 46.82, -123.84, ['reception'], { reception: 120 }, { pads: 3, triageStations: 4 }),
      facility('s1', 'Inland shelter (fictional)', 47.003, -123.41, ['shelter'], { shelter: 600 }, { pads: 2 }),
      facility('h1', 'Field hospital (fictional)', 46.995, -123.8, ['care1'], { care1: 24 }, { pads: 2 }),
      facility('h2', 'Regional medical center (fictional)', 47.04, -122.9, ['care1', 'care2'], { care1: 20, care2: 16 }, { pads: 2 }),
      facility('h3', 'Metropolitan trauma center (thesis coordinates)', 47.259506, -122.451998, ['care2'], { care2: 20 }, { pads: 2 }),
    ],
    profiles: profiles.map(profile => ({ ...profile })),
    medical: { ...defaultMedical(), higher: .3, escalate: .2, shelterMove: 'abstract', abstractMinutes: 90 },
    priority: defaultPriority(),
    generator: defaultGenerator(),
    settings: { ...defaultSettings(), horizon: 1440, operationRuns: 40, grid: 50, threshold: 120 },
  }
  return applyDemand(scenario, layer, defaultDemand())
}
