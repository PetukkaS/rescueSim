/**
 * Fuel-conserving sortie planning.
 *
 * A sortie is planned as a chain of steps: preparation, transit (with refuelling stops where needed), approach,
 * landing or hover, pickup or hoisting, evacuation transit, unloading, return to a compatible base, refuelling and
 * turnaround. Fuel is tracked in kilograms through every step. A step that would take the aircraft below its
 * reserve makes the whole sortie infeasible: feasibility of the outbound leg alone is never enough. The reserve
 * must also remain on landing at the final base.
 *
 * Routes are straight great-circle segments. Wind enters through the ground speed (wind triangle). A route
 * crossing an exclusion zone is rejected, not re-routed.
 */
import type { Point } from '../scenario'
import { bearing, distanceKm, groundSpeed, interpolate, KNOT_KMH } from '../geo'
import type { AircraftType } from './aircraft'
import type { EnvironmentProvider, Weather } from './environment'
import type { Incident, Site } from './types'

export type Phase = 'standby' | 'prep' | 'outbound' | 'search' | 'approach' | 'landing' | 'pickup' | 'evacuation' | 'unloading'
  | 'return' | 'reposition' | 'refuelling' | 'turnaround' | 'abort' | 'diversion' | 'queue' | 'unavailable'
export const PHASES: Phase[] = ['standby', 'prep', 'outbound', 'search', 'approach', 'landing', 'pickup', 'evacuation', 'unloading', 'return',
  'reposition', 'refuelling', 'turnaround', 'abort', 'diversion', 'queue', 'unavailable']
export const FLIGHT_PHASES = new Set<Phase>(['outbound', 'search', 'approach', 'evacuation', 'return', 'reposition', 'abort', 'diversion'])
/** Phases in which an aircraft occupies a pad at a site. */
export const GROUND_PHASES = new Set<Phase>(['unloading', 'refuelling', 'turnaround'])

export type Reason = 'no-crew' | 'aircraft-unavailable' | 'capability' | 'weather' | 'fuel-range' | 'no-destination' | 'no-return' | 'terrain' | 'base-closed' | 'endurance' | 'reserve-held' | 'region'
export const REASON_TEXT: Record<Reason, string> = {
  'no-crew': 'No crew on duty can finish the sortie within its shift.',
  'aircraft-unavailable': 'Aircraft is on a mission, in service, in maintenance or out of service.',
  capability: 'Aircraft lacks a required capability (hoist, landing, medical or capacity).',
  weather: 'Weather or light is outside the aircraft limitations.',
  'fuel-range': 'The pickup cannot be reached with the fuel reserve, even with refuelling stops.',
  'no-destination': 'No open reception facility with spare capacity is reachable.',
  'no-return': 'The aircraft could not return to a compatible base with its reserve.',
  terrain: 'The straight route crosses an exclusion zone.',
  'base-closed': 'The base is closed.',
  endurance: 'The leg exceeds the maximum operational endurance.',
  'reserve-held': 'Aircraft is held in the regional reserve for higher-priority incidents.',
  region: 'Aircraft belongs to another region and mutual assistance is off or would empty its home reserve.',
}

export interface Step {
  phase: Phase
  from: Point
  to: Point
  minutes: number
  burnKg: number
  distanceKm: number
  /** Site where a ground step takes place. */
  site?: string
  incident?: string
  /** Persons loaded (+) or unloaded (-) at the end of the step. */
  people?: number
  refuel?: boolean
}
export interface SortiePlan {
  steps: Step[]
  /** Minutes from the decision until the aircraft is first on scene (arrival at pickup). */
  arrival: number
  /** Minutes until persons are delivered to the reception facility. */
  delivery: number
  /** Minutes until the aircraft is available again. */
  ready: number
  destination: string
  endSite: string
  loads: { incident: string; count: number }[]
  fuelStartKg: number
  minFuelKg: number
}
export type PlanResult = { plan: SortiePlan } | { reason: Reason; detail?: string }

export interface PlanContext {
  env: EnvironmentProvider
  sites: Site[]
  minute: number
  isOpen: (site: Site, minute: number) => boolean
  /** Remaining intake of a site, or Infinity. */
  intakeLeft: (site: Site) => number
  /** Per-run cache for routing graphs. Must not be shared between scenarios. */
  cache: Map<string, unknown>
}

const APPROACH_KM = 6
const HANDLING = 5
const STARTUP_MIN = 2
const key = (value: number, bucket: number) => Math.round(value / bucket)

type Leg = { minutes: number; burn: number; distance: number; reason?: Reason }
/** One straight leg in the wind at `minute`. Approach speed applies to the last APPROACH_KM when `approach` is set. */
export function leg(ctx: PlanContext, profile: AircraftType, a: Point, b: Point, minute: number, approach = false, knots = profile.cruiseKnots): Leg {
  const distance = distanceKm(a, b)
  if (distance < 1e-6) return { minutes: 0, burn: 0, distance: 0 }
  if (ctx.env.blocked(a, b)) return { minutes: Infinity, burn: Infinity, distance, reason: 'terrain' }
  const mid = { lat: (a.lat + b.lat) / 2, lon: Math.abs(a.lon - b.lon) > 180 ? a.lon : (a.lon + b.lon) / 2 }
  const w = ctx.env.weather(mid, minute)
  const track = bearing(a, b)
  const fast = groundSpeed(knots, track, w.windFromDeg, w.windKnots)
  if (fast < 5) return { minutes: Infinity, burn: Infinity, distance, reason: 'weather' }
  let minutes: number
  if (approach && distance > APPROACH_KM) {
    const slow = groundSpeed(profile.approachKnots, track, w.windFromDeg, w.windKnots)
    minutes = (distance - APPROACH_KM) / (fast * KNOT_KMH) * 60 + (slow < 5 ? Infinity : APPROACH_KM / (slow * KNOT_KMH) * 60)
  } else if (approach) {
    const slow = groundSpeed(profile.approachKnots, track, w.windFromDeg, w.windKnots)
    minutes = slow < 5 ? Infinity : distance / (slow * KNOT_KMH) * 60
  } else minutes = distance / (fast * KNOT_KMH) * 60
  return { minutes, burn: minutes / 60 * profile.burn.cruise, distance }
}

export type LegSteps = { steps: Step[]; minutes: number; burn: number; distance: number; reason?: Reason }
/** A transit leg as steps. With `approach`, the last APPROACH_KM is a separate, slower approach step. */
export function legSteps(ctx: PlanContext, profile: AircraftType, a: Point, b: Point, minute: number, phase: Phase, approach: boolean): LegSteps {
  const distance = distanceKm(a, b)
  if (distance < 1e-6) return { steps: [], minutes: 0, burn: 0, distance: 0 }
  const make = (from: Point, to: Point, p: Phase, knots: number): Step | { reason: Reason } => {
    const l = leg(ctx, profile, from, to, minute, false, knots)
    if (l.reason || !Number.isFinite(l.minutes)) return { reason: l.reason ?? 'weather' }
    return { phase: p, from, to, minutes: l.minutes, burnKg: l.burn, distanceKm: l.distance }
  }
  const parts: (Step | { reason: Reason })[] = []
  if (approach && distance > APPROACH_KM) {
    const p = interpolate(a, b, (distance - APPROACH_KM) / distance)
    parts.push(make(a, p, phase, profile.cruiseKnots), make(p, b, 'approach', profile.approachKnots))
  } else if (approach) parts.push(make(a, b, 'approach', profile.approachKnots))
  else parts.push(make(a, b, phase, profile.cruiseKnots))
  const bad = parts.find(part => 'reason' in part) as { reason: Reason } | undefined
  if (bad) return { steps: [], minutes: Infinity, burn: Infinity, distance, reason: bad.reason }
  const steps = parts as Step[]
  return { steps, minutes: steps.reduce((t, x) => t + x.minutes, 0), burn: steps.reduce((t, x) => t + x.burnKg, 0), distance }
}

export function weatherReason(profile: AircraftType, w: Weather, daylight: number, icing: boolean, hoist: boolean): Reason | null {
  const l = profile.limits
  if (w.windKnots > l.maxWindKnots || w.visibilityKm < l.minVisibilityKm || w.ceilingFt < l.minCeilingFt) return 'weather'
  if (icing && !l.icingCapable) return 'weather'
  if (hoist && daylight < .5 && !l.nightHoist) return 'weather'
  if (hoist && w.seaState > l.maxSeaState) return 'weather'
  return null
}

/** Reachability among refuel sites from a full tank, per aircraft type and coarse wind. Floyd-Warshall on at most a few dozen nodes. */
type Graph = { nodes: Site[]; cost: Float64Array; next: Int32Array; n: number }

const fingerprints = new WeakMap<AircraftType, string>()
const fingerprint = (p: AircraftType) => {
  let f = fingerprints.get(p)
  if (!f) fingerprints.set(p, f = [p.id, p.cruiseKnots, p.fuelKg, p.reserveKg, p.burn.cruise, p.enduranceMinutes, p.refuelKgPerMinute].join(','))
  return f
}
function graphFor(ctx: PlanContext, profile: AircraftType, nodes: Site[], sitesKey: string): Graph {
  // Leg costs depend on conditions along every leg, so the key follows the whole field: a constant environment is keyed once,
  // a varying one by a 10-minute bucket plus the coarse conditions at every node.
  const w = ctx.env.weather(nodes[0] ?? { lat: 0, lon: 0 }, ctx.minute)
  let field = ''
  if (!ctx.env.constant) {
    field = 't' + Math.floor(ctx.minute / 10)
    for (const node of nodes) { const x = ctx.env.weather(node, ctx.minute); field += ',' + key(x.windFromDeg, 15) + ':' + key(x.windKnots, 5) }
  }
  let closed = ''
  for (const site of nodes) if (site.closures && !ctx.isOpen(site, ctx.minute)) closed += site.id
  const cacheKey = fingerprint(profile) + '|' + sitesKey + '|' + key(w.windFromDeg, 15) + '|' + key(w.windKnots, 5) + '|' + closed + '|' + field
  let graph = ctx.cache.get(cacheKey) as Graph | undefined
  if (graph) return graph
  const n = nodes.length
  const cost = new Float64Array(n * n).fill(Infinity)
  const next = new Int32Array(n * n).fill(-1)
  const usable = profile.fuelKg - profile.reserveKg
  for (let i = 0; i < n; i++) {
    cost[i * n + i] = 0
    next[i * n + i] = i
    for (let j = 0; j < n; j++) {
      if (i === j) continue
      const l = leg(ctx, profile, nodes[i], nodes[j], ctx.minute)
      if (l.burn <= usable && l.minutes <= profile.enduranceMinutes) {
        cost[i * n + j] = l.minutes + l.burn / profile.refuelKgPerMinute + HANDLING
        next[i * n + j] = j
      }
    }
  }
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const ik = cost[i * n + k]
    if (ik === Infinity) continue
    for (let j = 0; j < n; j++) {
      const c = ik + cost[k * n + j]
      if (c < cost[i * n + j]) { cost[i * n + j] = c; next[i * n + j] = next[i * n + k] }
    }
  }
  graph = { nodes, cost, next, n }
  if (ctx.cache.size > 4000) ctx.cache.clear()
  ctx.cache.set(cacheKey, graph)
  return graph
}

type State = { fuel: number; air: number }
export type Option = { steps: Step[]; minutes: number; fuel: number; air: number; reason?: Reason }

/**
 * Candidate routes between two points, starting with `state` and refuelling at open refuel sites. Returns the
 * Pareto set of (minutes, arrival fuel): at most three options. The last leg can include a separate approach step.
 */
function routeOptions(ctx: PlanContext, profile: AircraftType, from: Point, to: Point, state: State, phase: Phase, approach: boolean,
  fuelSites: Site[], graph: Graph, skipSite?: string): Option[] {
  const options: Option[] = []
  let failure: Reason = 'fuel-range'
  const usable = (fuel: number) => fuel - profile.reserveKg
  const direct = legSteps(ctx, profile, from, to, ctx.minute, phase, approach)
  if (direct.reason) failure = direct.reason
  else if (direct.burn <= usable(state.fuel) && state.air + direct.minutes <= profile.enduranceMinutes) {
    options.push({ steps: direct.steps, minutes: direct.minutes, fuel: state.fuel - direct.burn, air: state.air + direct.minutes })
  } else if (direct.burn <= usable(state.fuel)) failure = 'endurance'
  // A direct return that is feasible is always preferred: a refuelling stop on the way cannot be faster.
  if (phase === 'return' && options.length) return options
  const n = graph.n
  const first: { node: number; l: Leg }[] = []
  for (let i = 0; i < n; i++) {
    if (!ctx.isOpen(fuelSites[i], ctx.minute) || (skipSite && fuelSites[i].id === skipSite) || distanceKm(fuelSites[i], to) < .05 || distanceKm(fuelSites[i], from) < .05) continue
    const l = leg(ctx, profile, from, fuelSites[i], ctx.minute, false)
    if (l.burn <= usable(state.fuel) && state.air + l.minutes <= profile.enduranceMinutes && l.distance > 0) first.push({ node: i, l })
  }
  const last: { node: number; l: LegSteps }[] = []
  for (let j = 0; j < n; j++) {
    if (!ctx.isOpen(fuelSites[j], ctx.minute) || distanceKm(fuelSites[j], to) < .05 || distanceKm(fuelSites[j], from) < .05) continue
    const l = legSteps(ctx, profile, fuelSites[j], to, ctx.minute, phase, approach)
    if (!l.reason && l.burn <= usable(profile.fuelKg) && l.minutes <= profile.enduranceMinutes) last.push({ node: j, l })
  }
  for (const end of last) {
    let best: { start: { node: number; l: Leg }; total: number } | null = null
    for (const start of first) {
      const path = graph.cost[start.node * n + end.node]
      if (path === Infinity) continue
      const total = start.l.minutes + (profile.fuelKg - state.fuel + start.l.burn) / profile.refuelKgPerMinute + HANDLING + path + end.l.minutes
      if (!best || total < best.total) best = { start, total }
    }
    if (!best) continue
    const steps: Step[] = []
    const stop = (i: number, arrivalBurn: number) => {
      const site = fuelSites[i]
      steps.push({ phase: 'refuelling', from: site, to: site, minutes: arrivalBurn / profile.refuelKgPerMinute + HANDLING, burnKg: 0, distanceKm: 0, site: site.id, refuel: true })
    }
    steps.push({ phase, from, to: fuelSites[best.start.node], minutes: best.start.l.minutes, burnKg: best.start.l.burn, distanceKm: best.start.l.distance })
    stop(best.start.node, profile.fuelKg - state.fuel + best.start.l.burn)
    let at = best.start.node
    while (at !== end.node) {
      const hop = graph.next[at * n + end.node]
      const l = leg(ctx, profile, fuelSites[at], fuelSites[hop], ctx.minute)
      steps.push({ phase, from: fuelSites[at], to: fuelSites[hop], minutes: l.minutes, burnKg: l.burn, distanceKm: l.distance })
      stop(hop, l.burn)
      at = hop
    }
    steps.push(...end.l.steps)
    options.push({ steps, minutes: best.total, fuel: profile.fuelKg - end.l.burn, air: end.l.minutes })
  }
  if (!options.length) return [{ steps: [], minutes: Infinity, fuel: -Infinity, air: Infinity, reason: failure }]
  options.sort((a, b) => a.minutes - b.minutes)
  const kept: Option[] = []
  let bestFuel = -Infinity
  for (const o of options) if (o.fuel > bestFuel + 1e-9) { kept.push(o); bestFuel = o.fuel }
  return kept.slice(0, 3)
}

export interface PlanRequest {
  profile: AircraftType
  /** Where the aircraft is, and the site id if it stands at one. */
  at: Point
  atSite?: string
  fuelKg: number
  homeBase: string
  /** Persons already on board (replanning after a pickup). */
  onboard?: number
  pickups: { incident: Incident; count: number }[]
  /** Candidate reception sites. */
  destinations: Site[]
  /** Skip preparation (aircraft already airborne or crewed). */
  noPrep?: boolean
  /** Reposition-only sortie to this base (no pickups, no destinations). */
  repositionTo?: Site
  /** Relabels flight phases, used for abort and diversion replans. */
  relabel?: Phase
}

const sum = (steps: Step[]) => steps.reduce((total, step) => total + step.minutes, 0)
const RANK: Reason[] = ['terrain', 'weather', 'endurance', 'fuel-range', 'no-destination', 'no-return']
const worse = (a: Reason | null, b: Reason | undefined) => b && (!a || RANK.indexOf(b) > RANK.indexOf(a)) ? b : a

function finalize(request: PlanRequest, plan: SortiePlan): SortiePlan {
  if (!request.relabel) return plan
  const steps = plan.steps.map(step => step.distanceKm > 0 && FLIGHT_PHASES.has(step.phase) ? { ...step, phase: request.relabel! } : step)
  return { ...plan, steps }
}

/** Tries every pickup option, destination and return base; keeps the plan with the earliest delivery, then the earliest ready time. */
export function planSortie(ctx: PlanContext, request: PlanRequest): PlanResult {
  const { profile } = request
  const fuelSites = ctx.sites.filter(site => site.refuel)
  const graph = graphFor(ctx, profile, fuelSites, fuelSites.map(site => site.id).join(','))
  const returnBases = ctx.sites.filter(site => site.base && site.refuel && ctx.isOpen(site, ctx.minute))
  const prep: Step[] = request.noPrep ? [] : [{ phase: 'prep', from: request.at, to: request.at, minutes: profile.prepMinutes, burnKg: 0, distanceKm: 0, site: request.atSite },
    { phase: 'prep', from: request.at, to: request.at, minutes: STARTUP_MIN, burnKg: STARTUP_MIN / 60 * profile.burn.ground, distanceKm: 0 }]
  const startFuel = request.fuelKg - prep.reduce((total, step) => total + step.burnKg, 0)
  let failure: Reason | null = null

  if (request.repositionTo) {
    const target = request.repositionTo
    const o = routeOptions(ctx, profile, request.at, target, { fuel: startFuel, air: 0 }, 'reposition', false, fuelSites, graph, request.atSite)[0]
    if (o.reason) return { reason: o.reason }
    const steps = [...prep, ...o.steps]
    const total = [...steps, { phase: 'refuelling' as Phase, from: target, to: target, minutes: (profile.fuelKg - o.fuel) / profile.refuelKgPerMinute + HANDLING, burnKg: 0, distanceKm: 0, site: target.id, refuel: true },
      { phase: 'turnaround' as Phase, from: target, to: target, minutes: profile.turnaroundMinutes, burnKg: 0, distanceKm: 0, site: target.id }]
    return { plan: finalize(request, { steps: total, arrival: sum(steps), delivery: sum(steps), ready: sum(total), destination: target.id, endSite: target.id,
      loads: [], fuelStartKg: request.fuelKg, minFuelKg: o.fuel }) }
  }

  type Partial_ = { steps: Step[]; fuel: number; air: number; at: Point; time: number; onboard: number; arrival: number }
  let beam: Partial_[] = [{ steps: [...prep], fuel: startFuel, air: 0, at: request.at, time: sum(prep), onboard: request.onboard ?? 0, arrival: -1 }]
  for (const pickup of request.pickups) {
    const hoist = !pickup.incident.landing || !profile.canLand
    const next: Partial_[] = []
    for (const state of beam) {
      const options = routeOptions(ctx, profile, state.at, pickup.incident, { fuel: state.fuel, air: state.air }, 'outbound', true, fuelSites, graph,
        state.steps.length <= prep.length ? request.atSite : undefined)
      for (const option of options) {
        if (option.reason) { failure = worse(failure, option.reason); continue }
        const positioning = hoist ? 2 : 1
        const service = hoist ? pickup.count * profile.hoistMinutesPerPerson : profile.landingPickupMinutes
        const rate = hoist ? profile.burn.hover : profile.burn.ground
        const burn = (positioning + service) / 60 * rate
        if (option.fuel - burn < profile.reserveKg) { failure = worse(failure, 'fuel-range'); continue }
        const air = hoist ? option.air + positioning + service : 0
        if (air > profile.enduranceMinutes) { failure = worse(failure, 'endurance'); continue }
        const at = { lat: pickup.incident.lat, lon: pickup.incident.lon }
        const steps: Step[] = [...state.steps, ...option.steps,
          { phase: 'landing', from: at, to: at, minutes: positioning, burnKg: positioning / 60 * rate, distanceKm: 0, incident: pickup.incident.id },
          { phase: 'pickup', from: at, to: at, minutes: service, burnKg: service / 60 * rate, distanceKm: 0, incident: pickup.incident.id, people: pickup.count }]
        next.push({ steps, fuel: option.fuel - burn, air, at, time: state.time + option.minutes + positioning + service, onboard: state.onboard + pickup.count,
          arrival: state.arrival >= 0 ? state.arrival : state.time + option.minutes })
      }
    }
    if (!next.length) return { reason: failure ?? 'fuel-range' }
    next.sort((a, b) => a.time - b.time)
    const byFuel = [...next].sort((a, b) => b.fuel - a.fuel)[0]
    beam = [...new Set([next[0], byFuel])]
  }

  const onboardTotal = beam[0].onboard
  const usableDestinations = request.destinations.filter(site => site.reception && ctx.isOpen(site, ctx.minute) && ctx.intakeLeft(site) >= onboardTotal)
  // With nobody on board there is nothing to deliver: return directly.
  const destinations: (Site | null)[] = onboardTotal > 0 ? usableDestinations : [null]
  if (!destinations.length) return { reason: 'no-destination' }
  let best: SortiePlan | null = null
  let bestScore: [number, number] = [Infinity, Infinity]
  type Delivery = { state: typeof beam[number]; destination: Site | null; option: Option; unloadStep: Step[]; unload: number; fuelAfter: number; deliveryTime: number }
  const deliveries: Delivery[] = []
  for (const state of beam) {
    for (const destination of destinations) {
      const evacuations = destination ? routeOptions(ctx, profile, state.at, destination, { fuel: state.fuel, air: state.air }, 'evacuation', false, fuelSites, graph)
        : [{ steps: [] as Step[], minutes: 0, fuel: state.fuel, air: state.air } as Option]
      for (const option of evacuations) {
        if (option.reason) { failure = worse(failure, 'no-destination'); continue }
        let unloadStep: Step[] = []
        let unload = 0, fuelAfter = option.fuel
        if (destination) {
          unload = (destination.unloadMinutes ?? 6) + (destination.unloadPerPerson ?? .5) * state.onboard
          unloadStep = [{ phase: 'unloading', from: destination, to: destination, minutes: unload, burnKg: unload / 60 * profile.burn.ground, distanceKm: 0, site: destination.id, people: -state.onboard }]
          fuelAfter -= unloadStep[0].burnKg
          if (fuelAfter < profile.reserveKg) { failure = worse(failure, 'no-destination'); continue }
        }
        deliveries.push({ state, destination, option, unloadStep, unload, fuelAfter, deliveryTime: state.time + option.minutes + unload })
      }
    }
  }
  // Delivery time decides first, so return legs are only evaluated for the earliest deliveries.
  deliveries.sort((x, y) => x.deliveryTime - y.deliveryTime)
  if (!returnBases.length) failure = worse(failure, 'no-return')
  for (const d of deliveries) {
    if (d.deliveryTime > bestScore[0] + 1e-9) break
    const { state, destination, option, unloadStep, fuelAfter, deliveryTime } = d
    const origin: Point = destination ?? state.at
    for (const base of returnBases) {
      const home = base.id === request.homeBase
      const same = destination?.id === base.id
      const returns: Option[] = same ? [{ steps: [], minutes: 0, fuel: fuelAfter, air: 0 }]
        : routeOptions(ctx, profile, origin, base, { fuel: fuelAfter, air: destination ? 0 : state.air }, 'return', false, fuelSites, graph, destination?.id ?? (state.steps.length <= prep.length ? request.atSite : undefined))
      for (const back of returns) {
        if (back.reason) { failure = worse(failure, 'no-return'); continue }
        const refuelMinutes = Math.max(0, profile.fuelKg - back.fuel) / profile.refuelKgPerMinute + HANDLING
        const tail: Step[] = [...back.steps,
          { phase: 'refuelling', from: base, to: base, minutes: refuelMinutes, burnKg: 0, distanceKm: 0, site: base.id, refuel: true },
          { phase: 'turnaround', from: base, to: base, minutes: profile.turnaroundMinutes, burnKg: 0, distanceKm: 0, site: base.id }]
        const ready = deliveryTime + sum(tail)
        const score: [number, number] = [deliveryTime, ready + (home ? 0 : .001)]
        if (score[0] < bestScore[0] - 1e-9 || (Math.abs(score[0] - bestScore[0]) <= 1e-9 && score[1] < bestScore[1])) {
          bestScore = score
          const steps = [...state.steps, ...option.steps, ...unloadStep, ...tail]
          let minFuel = Infinity, fuel = request.fuelKg
          for (const step of steps) { fuel = step.refuel ? profile.fuelKg : fuel - step.burnKg; if (!step.refuel) minFuel = Math.min(minFuel, fuel) }
          best = { steps, arrival: state.arrival >= 0 ? state.arrival : 0, delivery: deliveryTime, ready, destination: destination?.id ?? base.id, endSite: base.id,
            loads: request.pickups.map(p => ({ incident: p.incident.id, count: p.count })), fuelStartKg: request.fuelKg, minFuelKg: minFuel }
        }
      }
    }
  }
  return best ? { plan: finalize(request, best) } : { reason: failure ?? 'no-return' }
}

/** Fuel level after each step, ignoring refuel steps' own reset: used by tests and the timeline. */
export function fuelProfile(profile: AircraftType, startKg: number, steps: Step[]) {
  const levels: number[] = []
  let fuel = startKg
  for (const step of steps) { fuel = step.refuel ? profile.fuelKg : fuel - step.burnKg; levels.push(fuel) }
  return levels
}
