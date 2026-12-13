/**
 * Multimodal rescue scenario (schema 1). Assets of three modes (air, sea, road) are stationed at bases, carry people from an incident
 * to a reception node directly or through one transfer node where a second asset takes over. Pure data, JSON serialisable.
 */
import type { EnvironmentConfig } from '../regional/environment'
import type { HazardDemand } from '../hazard/dynamic'
import type { DemandModel, Incident, Seeds, Window } from '../regional/types'

export const MM_SCHEMA = 1
export type Mode = 'air' | 'sea' | 'road'
export type NodeKind = 'base' | 'port' | 'pad' | 'hospital' | 'shelter' | 'junction'

export interface MmNode {
  id: string; name: string; lat: number; lon: number; kind: NodeKind
  /** Modes that can load and unload here. */
  modes: Mode[]
  /** Persons may be delivered here for good. */
  reception: boolean
  /** Persons may change from one asset to another here. */
  transfer: boolean
  /** Air assets can refuel here. */
  refuel?: boolean
  /** Persons accepted over the whole run. Absent: unlimited. */
  intakeLimit?: number
  unloadMinutes?: number
  unloadPerPerson?: number
  closures?: Window[]
}

export interface Asset {
  id: string; name: string; mode: Mode
  /** Display kind, for example 'helicopter', 'rescue vessel', 'ambulance'. */
  kind: string
  base: string
  /** Persons per trip and how many of them may need a stretcher. */
  capacity: number; stretchers: number
  /** Air: library aircraft id (speed, fuel, limits and hoist come from it). */
  aircraft?: string
  /** Sea: knots through the water. Road: km/h. */
  speed?: number
  /** Minutes to load at a pickup, plus per person. Air hoist and landing times come from the aircraft profile. */
  loadMinutes: number; loadPerPerson: number
  /** Minutes between a return to base and the next departure. */
  turnaroundMinutes: number
  /** Sea: highest sea state the vessel may go out in. */
  seaStateLimit?: number
  maintenance?: Window[]
}

/** A road link between two nodes. Bidirectional. */
export interface Link { id: string; a: string; b: string; km: number; speedKmh: number; closures?: Window[] }

/** An infrastructure or asset outage as an event: a node or link is closed, or an asset unavailable, from `from` to `to` minutes. */
export interface Outage { id: string; label: string; target: 'node' | 'link' | 'asset'; ref: string; from: number; to: number; cause: string }

export type MmPolicy = 'earliest-completion' | 'nearest-pickup' | 'direct-only' | 'priority-batch' | 'least-slack'
export const MM_POLICIES: MmPolicy[] = ['earliest-completion', 'nearest-pickup', 'direct-only', 'priority-batch', 'least-slack']
/** Rolling-horizon policies collect requests and decide at fixed epochs; within an epoch the most urgent request is served first. */
export const BATCH_POLICIES: MmPolicy[] = ['priority-batch', 'least-slack']
export const EPOCH_MINUTES = 10

export interface MmScenario {
  schema: 1; kind: 'multimodal'
  id: string; name: string; description: string; fictional: true
  bounds: { south: number; north: number; west: number; east: number }
  nodes: MmNode[]; assets: Asset[]; links: Link[]
  /** Land masses, rings of [lat, lon]. Sea assets route around them. Air assets ignore them. */
  land: { id: string; name: string; ring: [number, number][] }[]
  /** Scheduled incidents, and a Poisson demand model on top. */
  incidents: Incident[]
  demand?: DemandModel
  /** Hazard-driven demand and the hazard's depth over time. Incidents are drawn per replication. */
  hazard?: HazardDemand
  outages?: Outage[]
  environment: EnvironmentConfig
  horizonMinutes: number
  policy: MmPolicy
  seeds: Seeds
  /** Kilometres a route keeps from land, and the access speed from a point to the nearest road node. */
  seaMarginKm: number
  accessKmh: number
  accessMaxKm: number
  jitter: number
  assumptions: string[]
  /** Provenance of the land polygons. */
  landSource?: string
}
