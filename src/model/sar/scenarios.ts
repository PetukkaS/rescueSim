/** Demonstration search scenarios. Real geography; invented incidents, sweep widths and fleets. */
import { calmWeather } from '../regional/environment'
import type { EnvironmentConfig } from '../regional/environment'
import { AIRCRAFT_LIBRARY } from '../regional/aircraft'
import { motion } from './drift'
import type { Motion, Prior, SarAircraft, SarScenario, Sensor } from './types'
import { SAR_SCHEMA } from './types'

const FICTIONAL = 'Fictional exercise. Real places, invented incident, sweep widths and fleet. Not for operational use.'
const types = (...ids: string[]) => ids.map(id => structuredClone(AIRCRAFT_LIBRARY.find(t => t.id === id)!))
const visual = (sweepWidthKm: number): Sensor => ({ kind: 'visual', name: 'Visual search by crew', sweepWidthKm, p0: .85, referenceVisibilityKm: 10, nightFactor: .3, referenceAltitudeFt: 500, altitudeExponent: .4, seaStatePenalty: .06 })
export const infrared = (sweepWidthKm: number): Sensor => ({ kind: 'infrared', name: 'Infrared camera (assumed)', sweepWidthKm, p0: .8, referenceVisibilityKm: 6, nightFactor: .9, referenceAltitudeFt: 500, altitudeExponent: .3, seaStatePenalty: .04 })
const craft = (id: string, type: string, name: string, lat: number, lon: number, altitudeFt: number, extra: Partial<SarAircraft> = {}): SarAircraft => ({ id, type, base: { name, lat, lon }, readyMinute: 0, searchAltitudeFt: altitudeFt, ...extra })
const base = (extra: Partial<SarScenario> & Pick<SarScenario, 'id' | 'name' | 'description' | 'lkp' | 'prior' | 'motion' | 'environment' | 'sensor' | 'aircraftTypes' | 'aircraft'>): SarScenario => ({
  app: 'rescuesim', kind: 'sar', schema: SAR_SCHEMA, fictional: true, elapsedMinutes: 60, region: { halfKm: 30, side: 60 }, horizonMinutes: 360, sliceMinutes: 10, strategy: 'greedy-benefit', replan: true,
  seeds: { scenario: 4101, simulation: 4102, detection: 4103 }, assumptions: [], ...extra,
})
const COMMON = ['Sweep widths and the visibility, light, altitude and sea-state factors are assumptions, not published search-theory tables.', 'Detection chances on separate passes are treated as independent.',
  'The planner sees the belief grid only; the hidden target position is used for evaluation.']

export function hiker(): SarScenario {
  const environment: EnvironmentConfig = { epoch: '2026-08-14T07:00:00Z', base: { ...calmWeather(), windFromDeg: 300, windKnots: 6, visibilityKm: 18, ceilingFt: 6000, temperatureC: 13, seaState: 0 } }
  return base({
    id: 'sar-hiker', name: 'Lost hiker, Lapland fells',
    description: 'A hiker last seen at a trail junction three hours ago, probably moving slowly on foot. Two helicopters from different bases. ' + FICTIONAL,
    lkp: { lat: 68.05, lon: 24.10 }, elapsedMinutes: 180, region: { halfKm: 16, side: 64 }, prior: { kind: 'gaussian', sigmaKm: 4.5 } as Prior,
    motion: motion('random-walk', { diffusionKm2PerHour: 1.2 }), environment, sensor: visual(.6), aircraftTypes: types('h145', 'aw139'),
    aircraft: [craft('H1', 'h145', 'Kittilä', 67.70, 24.85, 500), craft('H2', 'aw139', 'Rovaniemi', 66.56, 25.83, 500)], horizonMinutes: 300, strategy: 'highest-probability',
    assumptions: ['The hiker is modelled as a diffusing target; real terrain, trails and shelter are not.', 'Terrain masking of the sensor is not modelled.', ...COMMON],
  })
}

export function liferaft(): SarScenario {
  const environment: EnvironmentConfig = { epoch: '2026-06-02T14:00:00Z', base: { ...calmWeather(), windFromDeg: 240, windKnots: 14, visibilityKm: 12, ceilingFt: 3000, temperatureC: 11, seaState: 3, currentToDeg: 80, currentKnots: .5 } }
  const m: Motion = motion('combined', { windFactor: .03, windAngleDeg: 10, currentFactor: 1, diffusionKm2PerHour: .4 })
  return base({
    id: 'sar-liferaft', name: 'Drifting liferaft, Gulf of Finland',
    description: 'A liferaft last reported 90 minutes ago, drifting with the wind and current. The drift is known well enough to propagate the probability. ' + FICTIONAL,
    lkp: { lat: 59.78, lon: 24.30 }, elapsedMinutes: 90, region: { halfKm: 40, side: 64 }, prior: { kind: 'gaussian', sigmaKm: 5 } as Prior,
    motion: m, environment, sensor: visual(.9), aircraftTypes: types('h145', 'aw139'),
    aircraft: [craft('R1', 'h145', 'Helsinki-Malmi', 60.25, 25.05, 400), craft('R2', 'aw139', 'Tallinn', 59.41, 24.83, 400, { readyMinute: 5 })], horizonMinutes: 300, strategy: 'greedy-benefit',
    assumptions: ['Leeway is a fixed fraction of wind speed; the true raft behaviour depends on its type and load.', 'One wind and current value for the whole area.', ...COMMON],
  })
}

/** Flagship case study: a missing vessel, strategies compared. */
export function missingVessel(): SarScenario {
  const environment: EnvironmentConfig = { epoch: '2026-09-20T13:00:00Z',
    base: { ...calmWeather(), windFromDeg: 280, windKnots: 16, visibilityKm: 9, ceilingFt: 2500, temperatureC: 10, seaState: 4, currentToDeg: 80, currentKnots: .5 },
    keyframes: [{ minute: 150, patch: { visibilityKm: 6 } }, { minute: 300, patch: { visibilityKm: 4 } }] }
  return base({
    id: 'sar-vessel', name: 'Missing vessel, northern Baltic (case study)',
    description: 'A fishing vessel lost contact two and a half hours ago. It may be adrift, drifting downwind and with the current, with significant uncertainty. Four helicopters from three countries; the light fails during the search. ' + FICTIONAL,
    lkp: { lat: 59.95, lon: 20.35 }, elapsedMinutes: 150, region: { halfKm: 70, side: 70 }, prior: { kind: 'elliptical', sigmaKm: 12, minorSigmaKm: 6, rotationDeg: 75 } as Prior,
    motion: motion('combined', { windFactor: .035, windAngleDeg: 0, currentFactor: 1, diffusionKm2PerHour: .6 }), environment, sensor: visual(1.4), aircraftTypes: types('h145', 'aw139', 's92', 'h225'),
    aircraft: [craft('FI-A', 'aw139', 'Turku', 60.51, 22.26, 600), craft('AX-H', 'h145', 'Mariehamn', 60.12, 19.90, 600), craft('SE-S', 's92', 'Berga', 59.06, 18.15, 600, { readyMinute: 5 }), craft('EE-H', 'h225', 'Ämari', 59.26, 24.21, 600, { readyMinute: 8 })],
    horizonMinutes: 480, strategy: 'weighted-sectors', replan: true, seeds: { scenario: 7201, simulation: 7202, detection: 7203 },
    assumptions: ['The vessel is treated as a single drifting object with leeway; engine power and crew action are not modelled.', 'Visibility decreases at minutes 150 and 300 (synthetic).', ...COMMON],
  })
}

export const SAR_SCENARIOS = { 'sar-hiker': hiker, 'sar-liferaft': liferaft, 'sar-vessel': missingVessel } as const
export type SarId = keyof typeof SAR_SCENARIOS
export const SAR_TITLES: Record<SarId, string> = { 'sar-hiker': 'Lost hiker, Lapland fells', 'sar-liferaft': 'Drifting liferaft, Gulf of Finland', 'sar-vessel': 'Missing vessel, northern Baltic (case study)' }
export const SAR_GLANCE: Record<SarId, string> = {
  'sar-hiker': 'Stationary-ish target on land, 2 helicopters, daylight.',
  'sar-liferaft': 'Wind and current drift, 2 helicopters, probability propagated over time.',
  'sar-vessel': 'Elliptical uncertainty, drift model, 4 helicopters, falling light and visibility. Compare strategies.',
}
