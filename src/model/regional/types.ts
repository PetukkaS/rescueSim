/** Regional scenario schema (schema 3). Pure data; every field is JSON serialisable. */
import type { AircraftType } from './aircraft'
import type { EnvironmentConfig } from './environment'

export const REGIONAL_SCHEMA = 3

export type Window = { from: number; to: number }
export type SiteClass = 'base' | 'hospital' | 'pad' | 'fuel' | 'port'

export interface Site {
  id: string
  name: string
  lat: number
  lon: number
  class: SiteClass
  region: string
  /** Aircraft may refuel here. */
  refuel: boolean
  /** Aircraft may be stationed here (a base). */
  base: boolean
  /** Evacuees may be delivered here. */
  reception: boolean
  /** Total persons the facility accepts over the simulated period. Absent: unlimited. */
  intakeLimit?: number
  /** Simultaneous aircraft in ground service. Absent: unlimited. */
  pads?: number
  /** Minutes the unloading or patient transfer takes per sortie, plus per person. */
  unloadMinutes?: number
  unloadPerPerson?: number
  closures?: Window[]
  /** Fictional country or operator label for display and coordination scenarios. */
  country?: string
}

export interface Crew {
  id: string
  /** Site where the crew is stationed at the start. */
  site: string
  /** Minute of day (0..1439) at which the daily shift starts, and its length. 1440 = round the clock. */
  shiftStart: number
  shiftMinutes: number
  /** A crew may finish a sortie that began on shift, up to this many minutes past the shift end. */
  extensionMinutes: number
}

export interface Reliability { mtbfHours: number; mttrHours: number }
export interface FleetAircraft {
  id: string
  type: string
  base: string
  region: string
  maintenance?: Window[]
  reliability?: Reliability
  /** Initial fuel fraction. Default 1. */
  fuel?: number
}

export interface Incident {
  id: string
  minute: number
  lat: number
  lon: number
  people: number
  /** How many of the people need a stretcher. */
  stretchers: number
  /** 1 = most urgent ... 4 = lowest. */
  priority: number
  /** Aircraft may land at or beside the incident. If false, only a hoist rescue is possible. */
  landing: boolean
  category: string
  region: string
  name?: string
  /** Persons are no longer rescuable after this many minutes from appearance (unmet demand). Absent: never. */
  deadlineMinutes?: number
}

export type DispatchPolicyId = 'random' | 'nearest' | 'earliest-arrival' | 'earliest-completion' | 'priority-weighted' | 'capability-aware' | 'coverage-preserving'
export const DISPATCH_POLICIES: DispatchPolicyId[] = ['random', 'nearest', 'earliest-arrival', 'earliest-completion', 'priority-weighted', 'capability-aware', 'coverage-preserving']

export interface DispatchConfig {
  policy: DispatchPolicyId
  /** Idle aircraft per region held back for incidents of priority <= reservePriority. */
  reserveAircraft: number
  reservePriority: number
  mutualAssistance: boolean
  maxPickups: number
  /** Extra pickups are added only if they delay completion by at most this many minutes. */
  maxDetourMinutes: number
  repositioning: boolean
}
export const defaultDispatch = (): DispatchConfig => ({ policy: 'earliest-arrival', reserveAircraft: 0, reservePriority: 1, mutualAssistance: true, maxPickups: 2, maxDetourMinutes: 25, repositioning: false })

export interface Seeds { scenario: number; simulation: number; policy: number }

export interface Category { id: string; name: string; share: number; meanPeople: number; maxPeople: number; stretcherShare: number; landing: number; priority: number; deadlineMinutes?: number }
export interface Surge { fromMinute: number; toMinute: number; factor: number; lat?: number; lon?: number; radiusKm?: number }
export interface DemandCentre { lat: number; lon: number; weight: number; sigmaKm: number; region: string; offshore?: boolean }
export interface DemandModel {
  kind: 'poisson'
  /** Hour-of-day profile index = UTC clock hour of the epoch plus this offset plus elapsed time. */
  utcOffsetHours: number
  /** Mean incidents per day at factor 1 across the whole area. */
  perDay: number
  hourly: number[]
  weekday: number[]
  /** Multiplier by month, January first. */
  monthly: number[]
  surges: Surge[]
  centres: DemandCentre[]
  categories: Category[]
}


export interface RegionalScenario {
  schema: 3
  kind: 'regional'
  id: string
  name: string
  description: string
  /** Every shipped scenario is a fictional exercise. */
  fictional: true
  bounds: { south: number; north: number; west: number; east: number }
  sites: Site[]
  aircraftTypes: AircraftType[]
  fleet: FleetAircraft[]
  crews: Crew[]
  incidents: Incident[]
  environment: EnvironmentConfig
  horizonMinutes: number
  dispatch: DispatchConfig
  seeds: Seeds
  demand?: DemandModel
  /** Free-text assumptions shown to the user. */
  assumptions: string[]
  /** Response threshold for coverage layers, minutes. */
  coverageMinutes: number
  /** Relative random variation of ground-service durations (0 = none). Drawn from the simulation seed. */
  jitter: number
}
