/** Small hand-built scenario for tests. Fictional. */
import { AIRCRAFT_LIBRARY } from './aircraft'
import { calmWeather } from './environment'
import { defaultDispatch } from './types'
import type { Incident, RegionalScenario, Site } from './types'

export const site = (id: string, lat: number, lon: number, extra: Partial<Site> = {}): Site =>
  ({ id, name: id, lat, lon, class: 'base', region: 'A', refuel: true, base: false, reception: false, ...extra })

export function miniScenario(incidents: Incident[] = [], overrides: Partial<RegionalScenario> = {}): RegionalScenario {
  return {
    schema: 3, kind: 'regional', id: 'mini', name: 'Mini test', description: 'Test', fictional: true,
    bounds: { south: 59, north: 61, west: 22, east: 26 },
    sites: [site('B1', 60, 24, { base: true }), site('B2', 60.2, 25.5, { base: true }), site('H1', 60.15, 24.9, { class: 'hospital', reception: true, refuel: false }), site('F1', 59.5, 24.5, { class: 'fuel' })],
    aircraftTypes: AIRCRAFT_LIBRARY.filter(type => ['h145', 'aw139'].includes(type.id)),
    fleet: [{ id: 'AC1', type: 'h145', base: 'B1', region: 'A' }, { id: 'AC2', type: 'aw139', base: 'B2', region: 'A' }],
    crews: [{ id: 'C1', site: 'B1', shiftStart: 0, shiftMinutes: 1440, extensionMinutes: 0 }, { id: 'C2', site: 'B2', shiftStart: 0, shiftMinutes: 1440, extensionMinutes: 0 }],
    incidents, environment: { epoch: '2026-06-01T00:00:00Z', base: calmWeather() }, horizonMinutes: 720, dispatch: defaultDispatch(),
    seeds: { scenario: 1, simulation: 2, policy: 3 }, assumptions: [], coverageMinutes: 45, jitter: 0, ...overrides,
  }
}
export const incident = (id: string, minute: number, lat: number, lon: number, people = 3, extra: Partial<Incident> = {}): Incident =>
  ({ id, minute, lat, lon, people, stretchers: 0, priority: 2, landing: true, category: 'test', region: 'A', ...extra })
