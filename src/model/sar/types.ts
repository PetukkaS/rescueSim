/**
 * Probabilistic search-and-rescue types.
 *
 * Information boundary: the planner (allocation strategies, pattern generators) only ever receives a `Belief`.
 * The hidden target state lives in the engine's private `World` and is never passed to planning code.
 */
import type { AircraftType } from '../regional/aircraft'
import type { EnvironmentConfig, EnvironmentProvider } from '../regional/environment'
import type { Projection, XY } from '../geo'

export const SAR_SCHEMA = 4

export type PriorKind = 'gaussian' | 'elliptical' | 'uniform'
export interface Prior {
  kind: PriorKind
  /** Standard deviation along the major axis (gaussian: both axes), km. */
  sigmaKm: number
  /** Minor-axis standard deviation (elliptical), km. */
  minorSigmaKm?: number
  /** Bearing of the major axis from north, degrees. */
  rotationDeg?: number
  /** Radius of the uniform disc, km. */
  radiusKm?: number
}

export type MotionKind = 'stationary' | 'random-walk' | 'constant-velocity' | 'wind' | 'current' | 'combined'
/** Drift is the sum of a leeway term, a current term and a constant velocity, plus diffusion. */
export interface Motion {
  kind: MotionKind
  /** Fraction of the wind speed the target moves downwind (leeway), for example 0.03. */
  windFactor: number
  /** Angle of leeway to the right of downwind, degrees. */
  windAngleDeg: number
  /** Fraction of the current vector the target follows. */
  currentFactor: number
  velocityKnots: number
  /** Heading the constant velocity points toward, degrees. */
  headingDeg: number
  /** Diffusion coefficient D in km^2 per hour; the variance per axis grows by 2 D t. */
  diffusionKm2PerHour: number
}

export type SensorKind = 'visual' | 'infrared' | 'radar' | 'custom'
export interface Sensor {
  kind: SensorKind
  name: string
  /** Effective sweep width W (km) at the reference conditions. Assumed, not a published table value. */
  sweepWidthKm: number
  /** Peak detection probability on the track line of a single pass, in (0, 1]. */
  p0: number
  /** Visibility at which W applies in full; lower visibility scales W down linearly. */
  referenceVisibilityKm: number
  /** Fraction of W kept at night. */
  nightFactor: number
  referenceAltitudeFt: number
  /** W scales with (altitude / reference)^exponent, clamped to [0.4, 1.4]. */
  altitudeExponent: number
  /** Sweep-width loss per sea state above 3. */
  seaStatePenalty: number
}

export type PatternKind = 'parallel' | 'creeping' | 'expanding-square' | 'sector' | 'waypoints'
export type StrategyId = 'equal-partition' | 'highest-probability' | 'weighted-sectors' | 'greedy-benefit'
export const STRATEGIES: StrategyId[] = ['equal-partition', 'highest-probability', 'weighted-sectors', 'greedy-benefit']

export interface SarAircraft {
  id: string
  type: string
  base: { name: string; lat: number; lon: number }
  /** Minute after search start when the aircraft can first launch. */
  readyMinute: number
  searchAltitudeFt: number
  /** Initial fuel as a fraction of capacity. */
  fuel?: number
  /** Track spacing as a multiple of the effective sweep width. */
  spacingFactor?: number
  pattern?: PatternKind
  /** User waypoints for the `waypoints` pattern. */
  waypoints?: { lat: number; lon: number }[]
}

export interface SarScenario {
  app: 'rescuesim'
  kind: 'sar'
  schema: number
  id: string
  name: string
  description: string
  fictional: true
  /** Last known position. Searching starts `elapsedMinutes` after it. */
  lkp: { lat: number; lon: number }
  elapsedMinutes: number
  region: { halfKm: number; side: number }
  prior: Prior
  /** Real motion of the hidden target. */
  motion: Motion
  /** The planner's belief about the motion; defaults to the real motion. A different value models a planning error. */
  plannerMotion?: Motion
  /** Optional fixed hidden position at search start. Otherwise it is drawn from the prior. */
  truthStart?: { lat: number; lon: number }
  environment: EnvironmentConfig
  sensor: Sensor
  aircraftTypes: AircraftType[]
  aircraft: SarAircraft[]
  horizonMinutes: number
  sliceMinutes: number
  strategy: StrategyId
  /** Re-run allocation at every sortie start with the updated belief; otherwise continue the earlier assignment. */
  replan: boolean
  seeds: { scenario: number; simulation: number; detection: number }
  assumptions: string[]
}

/** What a planner knows. No target position, no detection seed. */
export interface Belief {
  proj: Projection
  halfKm: number
  side: number
  cellKm: number
  /** Unnormalised probability per cell (row-major, y north). */
  cells: Float64Array
  /** Mass in the grid. */
  inside: number
  /** Mass that left the grid; it is not searchable. */
  outside: number
  minute: number
  env: EnvironmentProvider
  motion: Motion
  center: XY
}

export interface Box { cx: number; cy: number; w: number; h: number; rotDeg: number }
export type Assignment = { aircraft: number; box: Box; pattern: PatternKind; note: string }
