/** Base placement and fleet optimization. Static objectives screen candidate layouts; the regional simulator then evaluates a shortlist. */
import type { RegionalScenario } from '../regional/types'

/** Schema 6 adds optional mixed-fleet, suitability and screening fields. Schema 5 documents load unchanged. */
export const PLANNING_SCHEMA = 6
export const PLANNING_SCHEMA_MIN = 5
export type BaseStatus = 'existing' | 'candidate' | 'excluded'
export interface Candidate { id: string; name: string; lat: number; lon: number; region: string; status: BaseStatus
  /** Maximum aircraft stationed here. */
  capacity: number
  /** Opening or running cost in arbitrary units (assumed). */
  cost: number
  /** Manual site approval. A site with `imported: true` (for example from an airport list) is not suitable until `approved` is true. `approved: false` always excludes it. */
  approved?: boolean
  imported?: boolean
  /** Aircraft types that may be stationed here (for example pad size, fuel, hangar). Absent: every type. */
  allowedTypes?: string[]
  note?: string }
/** A site can host aircraft in a layout when it is not excluded and, if imported, has been approved by a person. */
export const siteSuitable = (c: Candidate) => c.status !== 'excluded' && c.approved !== false && (!c.imported || c.approved === true)
export const siteAllows = (c: Candidate, type: string) => !c.allowedTypes || c.allowedTypes.includes(type)
export interface FleetType {
  /** Aircraft library id. */
  type: string
  /** Aircraft of this type available to the network. */
  available: number
  /** Cost per aircraft in arbitrary units (assumed). */
  cost: number
  /** Overrides the problem's busy fraction for this type. */
  busyFraction?: number }
export interface MixedFleet {
  types: FleetType[]
  /** Budget levels (same units as costs). Each level yields its own allocations. Empty: only the fleet sizes limit the allocation. */
  budgets: number[] }
/** Cheap screening of stage 1 with the environment. Every term is optional and off by default, so single-type problems reproduce the earlier numbers. */
export interface Screening { /** Wind along the leg changes ground speed; envelope limits remove unreachable points. */ environment: boolean
  /** A point is unreachable from a base when the out-and-back flight needs more than the usable fuel (no refuelling away from the base). */ fuel: boolean
  /** Minutes after the scenario epoch at which the weather is sampled. */ minute: number }
export interface DemandPoint { lat: number; lon: number; /** Expected incidents per day in this cell. */ weight: number; areaKm2: number }

export interface PlanningProblem {
  app: 'rescuesim'; kind: 'planning'; schema: number
  id: string; name: string; description: string; fictional: true
  candidates: Candidate[]
  /** Demand surface used by the static objectives, derived from the simulation scenario's demand model. */
  demandCellKm: number
  aircraftType: string
  /** Mixed fleet. Absent: the single `aircraftType` of earlier versions. */
  mixed?: MixedFleet
  screening?: Screening
  /** Number of bases to open: range explored by the two-stage workflow. */
  basesMin: number; basesMax: number
  fleetSizes: number[]
  /** Coverage thresholds in minutes. */
  thresholds: number[]
  /** Time before an aircraft leaves the ground, minutes. */
  prepMinutes: number
  /** Route length over great-circle distance. */
  detour: number
  /** Probability that an aircraft is busy, used by the expected-coverage fleet allocation. */
  busyFraction: number
  aircraftCost: number
  /** Always keep the existing bases open. */
  keepExisting: boolean
  perBaseCap: number
  /** Scenario simulated in the second stage. Its bases and fleet are replaced by each configuration. */
  simulation: RegionalScenario
  simulationHorizonMinutes: number
  seeds: { search: number }
  assumptions: string[]
}

export type ObjectiveId = 'p-median' | 'p-center' | 'mclp-30' | 'mclp-60' | 'mclp-90'
export const OBJECTIVES: ObjectiveId[] = ['p-median', 'p-center', 'mclp-30', 'mclp-60', 'mclp-90']
export const OBJECTIVE_LABEL: Record<ObjectiveId, string> = { 'p-median': 'p-median (mean response)', 'p-center': 'p-center (worst response)', 'mclp-30': 'Maximal covering, 30 min', 'mclp-60': 'Maximal covering, 60 min', 'mclp-90': 'Maximal covering, 90 min' }
export type Method = 'exact' | 'greedy' | 'swap' | 'multistart'

export interface StaticMetrics { meanMinutes: number; medianMinutes: number; p90Minutes: number; maxMinutes: number; covered: Record<number, number> }
export interface Layout { open: number[]; objective: ObjectiveId; method: Method; loss: number; metrics: StaticMetrics; evaluated: number; exact: boolean }
export interface Configuration {
  id: string
  open: string[]
  counts: Record<string, number>
  source: string[]
  metrics: StaticMetrics
  expectedCoverage: number
  cost: number
  aircraft: number
  /** Mixed fleets: aircraft per base and type. `counts` holds the totals per base. */
  fleet?: Record<string, Record<string, number>>
  types?: Record<string, number>
  /** Smallest budget level this configuration was generated for. */
  budget?: number
  /** Aircraft cost and base cost separately. */
  costParts?: { bases: number; aircraft: number }
}
