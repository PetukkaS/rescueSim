/**
 * Discrete-event simulation of a helicopter rescue fleet.
 *
 * Determinism: events are ordered by (time, rank, creation order); all randomness is drawn from named seed
 * streams (`simulation` for outages and service jitter, `policy` for the random baseline). Incidents come from the
 * scenario, so the same incident list can be replayed under different policies (common random numbers).
 *
 * Resources: an aircraft, a crew and a pad are each held by at most one activity at a time. A crew follows the
 * aircraft it flies and is released when the aircraft is available again.
 *
 * Information: dispatch sees only incidents that have already appeared. Their future arrivals are in the event
 * queue but are never read by a policy.
 */
import { EventQueue } from '../heap'
import { distanceKm } from '../geo'
import { rng, seedFor } from '../scenario'
import type { Point } from '../scenario'
import type { AircraftType } from './aircraft'
import { makeEnvironment } from './environment'
import { GROUND_PHASES, FLIGHT_PHASES, REASON_TEXT, flownLeg, leg, planSortie, weatherReason } from './plan'
import type { Phase, PlanContext, Reason, SortiePlan, Step } from './plan'
import type { Crew, DispatchConfig, Incident, RegionalScenario, Site } from './types'

export type IncidentStatus = 'completed' | 'partial' | 'unserved' | 'rejected' | 'expired' | 'pending'
export interface IncidentOutcome {
  id: string; minute: number; lat: number; lon: number; people: number; priority: number; category: string; region: string
  firstAssign: number | null; firstArrival: number | null; completed: number | null
  delivered: number; diverted: number; lost: number; unserved: number
  status: IncidentStatus
  rejectReason?: Reason
  /** Why the incident waited or was rejected, in words. */
  explanation?: string
  /** Number of dispatch evaluations that ended in each reason while it waited. */
  blocks: Partial<Record<Reason, number>>
}
export interface Segment { phase: Phase; start: number; end: number; from: Point; to: Point; fuelStart: number; fuelEnd: number; incident?: string; people?: number; site?: string; crew?: string; loads?: { incident: string; count: number }[] }
export interface AircraftTrace { id: string; type: string; home: string; region: string; startSite: string; segments: Segment[]; down: { from: number; to: number }[] }
export interface Decision {
  minute: number; incident: string; policy: string; chosen: string | null
  candidates: { aircraft: string; arrival: number; ready: number; note?: string }[]
  rejected: { aircraft: string; reason: Reason }[]
  pickups: string[]
}
export interface AircraftReport {
  id: string; type: string; home: string; region: string
  missions: number; flightMinutes: number; hoverMinutes: number; busyMinutes: number; unavailableMinutes: number
  fuelBurnedKg: number; fuelAddedKg: number; aborts: number; diversions: number; minFuelKg: number
  /** Minutes by phase. */
  phases: Partial<Record<Phase, number>>
  finalFuelKg: number
}
export interface SiteReport { id: string; name: string; padBusyMinutes: number; padQueueMinutes: number; peakPads: number; intake: number; intakeLimit: number | null; landings: number; closedMinutes: number }
export interface Sample { minute: number; waitingIncidents: number; waitingPeople: number; idle: number; busy: number; down: number; covered: number }
export interface Trace { aircraft: AircraftTrace[]; truncated: boolean; decisions: Decision[]; sites: { id: string; lat: number; lon: number; name: string }[] }
export interface RunResult {
  scenario: string
  horizon: number
  policy: string
  outcomes: IncidentOutcome[]
  aircraft: AircraftReport[]
  sites: SiteReport[]
  samples: Sample[]
  totals: {
    incidents: number; people: number; delivered: number; diverted: number; lost: number; unserved: number
    missions: number; aborts: number; diversions: number; emergencies: number; fuelExhaustions: number
    flightHours: number; fuelKg: number; meanQueue: number; maxQueue: number; meanIdle: number
    /** Time-weighted mean share of demand-weighted points answerable within the coverage threshold by an idle aircraft. */
    meanCoverage: number
    rejected: number; multiPickups: number
  }
  trace?: Trace
  conservationError: number
  /** Duration of each mission that finished before the horizon, and the number still airborne or in service at the horizon (censored). */
  missionMinutes: number[]
  unfinishedMissions: number
}

const R = { STEP: 0, UP: 1, DOWN: 2, EXPIRE: 3, INCIDENT: 4, WAKE: 5, SAMPLE: 6 } as const
type Ev = { kind: number; index: number }
type Status = 'idle' | 'mission' | 'down' | 'lost'
interface Mission { steps: Step[]; index: number; start: number; crew: number; loads: Map<number, number>; kind: 'rescue' | 'reposition'; label: string; policy: string }
interface AC {
  index: number; id: string; type: AircraftType; home: string; region: string
  site: string; pos: Point; fuel: number; status: Status; mission?: Mission; pendingDown: boolean
  cargo: Map<number, number>; onboard: number
  phase: Phase; stepStart: number; stepBurn: number; stepFuel0: number; padSite?: string; queueSince: number
  downWindows: { from: number; to: number }[]; inDown: boolean
  report: AircraftReport; missionCount: number
}
interface IncRT { index: number; inc: Incident; appeared: boolean; waiting: number; reserved: number; onboard: number; delivered: number; diverted: number; lost: number
  unserved: number; stretchers: number; outcome: IncidentOutcome; open: boolean }

export const clockShift = (crew: Crew, t: number) => {
  if (crew.shiftMinutes >= 1440) return { on: true, end: Infinity }
  const s = (((t - crew.shiftStart) % 1440) + 1440) % 1440
  return { on: s < crew.shiftMinutes, end: t - s + crew.shiftMinutes }
}

/** Unavailability windows from planned maintenance and the alternating renewal process of the reliability model. */
export function downWindows(scn: RegionalScenario, aircraft: RegionalScenario['fleet'][number]) {
  const windows = [...(aircraft.maintenance ?? [])]
  if (aircraft.reliability) {
    const random = rng(seedFor(scn.seeds.simulation, 'outage', aircraft.id))
    const exponential = (meanHours: number) => -Math.log(1 - random()) * meanHours * 60
    let t = exponential(aircraft.reliability.mtbfHours)
    while (t < scn.horizonMinutes) {
      const repair = Math.max(1, exponential(aircraft.reliability.mttrHours))
      windows.push({ from: t, to: Math.min(scn.horizonMinutes, t + repair) })
      t += repair + exponential(aircraft.reliability.mtbfHours)
    }
  }
  windows.sort((a, b) => a.from - b.from)
  const merged: { from: number; to: number }[] = []
  for (const w of windows) {
    const last = merged[merged.length - 1]
    if (last && w.from <= last.to) last.to = Math.max(last.to, w.to)
    else merged.push({ ...w })
  }
  return merged
}

export const MAX_SEGMENTS = 40_000
const COVER_SAMPLE_POINTS = 24
const JITTER_PHASES = new Set<Phase>(['prep', 'pickup', 'unloading', 'refuelling', 'turnaround', 'landing'])

export function simulate(scn: RegionalScenario, options: { record?: boolean; incidents?: Incident[]; maxSegments?: number; policy?: DispatchConfig } = {}): RunResult {
  const cfg = options.policy ?? scn.dispatch
  const horizon = scn.horizonMinutes
  const env = makeEnvironment(scn.environment)
  const sites = [...scn.sites].sort((a, b) => a.id < b.id ? -1 : 1)
  const siteById = new Map(sites.map(site => [site.id, site]))
  const types = new Map(scn.aircraftTypes.map(type => [type.id, type]))
  const incidents = [...(options.incidents ?? scn.incidents)].sort((a, b) => a.minute - b.minute || (a.id < b.id ? -1 : 1))
  const policyRandom = rng(seedFor(scn.seeds.policy, 'dispatch'))
  const jitterRandom = (id: string, n: number, i: number) => rng(seedFor(scn.seeds.simulation, 'jitter', id, n * 1000 + i))()
  const record = options.record ?? false
  const maxSegments = options.maxSegments ?? MAX_SEGMENTS
  let segmentCount = 0, truncated = false

  const padBusy = new Map<string, number>(), padQueue = new Map<string, number[]>()
  const siteReport = new Map<string, SiteReport>(sites.map(site => [site.id, { id: site.id, name: site.name, padBusyMinutes: 0, padQueueMinutes: 0, peakPads: 0, intake: 0, intakeLimit: site.intakeLimit ?? null, landings: 0,
    closedMinutes: Math.min(horizon, (site.closures ?? []).reduce((total, w) => total + Math.max(0, Math.min(horizon, w.to) - Math.max(0, w.from)), 0)) }]))
  const intakeUsed = new Map<string, number>()
  const isOpen = (site: Site, t: number) => !(site.closures ?? []).some(w => t >= w.from && t < w.to)
  const planCache = new Map<string, unknown>()
  const ctxAt = (minute: number): PlanContext => ({ env, sites, minute, isOpen, intakeLeft: site => (site.intakeLimit ?? Infinity) - (intakeUsed.get(site.id) ?? 0), cache: planCache })

  const aircraft: AC[] = [...scn.fleet].sort((a, b) => a.id < b.id ? -1 : 1).map((item, index) => {
    const type = types.get(item.type)
    const site = siteById.get(item.base)
    if (!type || !site) throw new Error('Aircraft ' + item.id + ' refers to an unknown type or base.')
    const windows = downWindows(scn, item)
    return { index, id: item.id, type, home: item.base, region: item.region, site: item.base, pos: { lat: site.lat, lon: site.lon }, fuel: type.fuelKg * (item.fuel ?? 1),
      status: 'idle', pendingDown: false, cargo: new Map(), onboard: 0, phase: 'standby', stepStart: 0, stepBurn: 0, stepFuel0: 0, queueSince: 0, downWindows: windows, inDown: false,
      missionCount: 0, report: { id: item.id, type: item.type, home: item.base, region: item.region, missions: 0, flightMinutes: 0, hoverMinutes: 0, busyMinutes: 0,
        unavailableMinutes: windows.reduce((total, w) => total + Math.max(0, Math.min(horizon, w.to) - Math.max(0, w.from)), 0), fuelBurnedKg: 0, fuelAddedKg: 0, aborts: 0, diversions: 0,
        minFuelKg: type.fuelKg * (item.fuel ?? 1), phases: {}, finalFuelKg: 0 } }
  })
  const crews = [...scn.crews].sort((a, b) => a.id < b.id ? -1 : 1).map(crew => ({ crew, site: crew.site, busy: false }))
  const traces: AircraftTrace[] = aircraft.map(item => ({ id: item.id, type: item.type.id, home: item.home, region: item.region, startSite: item.home, segments: [], down: item.downWindows }))
  const decisions: Decision[] = []
  const missionMinutes: number[] = []

  const inc: IncRT[] = incidents.map((incident, index) => ({ index, inc: incident, appeared: false, waiting: incident.people, reserved: 0, onboard: 0, delivered: 0, diverted: 0, lost: 0,
    unserved: 0, stretchers: Math.min(incident.stretchers, incident.people), open: false,
    outcome: { id: incident.id, minute: incident.minute, lat: incident.lat, lon: incident.lon, people: incident.people, priority: incident.priority, category: incident.category,
      region: incident.region, firstAssign: null, firstArrival: null, completed: null, delivered: 0, diverted: 0, lost: 0, unserved: 0, status: 'pending', blocks: {} } }))

  const events = new EventQueue<Ev>()
  let order = 0
  const push = (time: number, kind: number, index: number) => events.push({ time, rank: kind, order: order++, data: { kind, index } })
  let dirty = false
  const totals = { missions: 0, aborts: 0, diversions: 0, emergencies: 0, fuelExhaustions: 0, rejected: 0, multiPickups: 0 }
  const samples: Sample[] = []
  const coverPoints = coveragePoints(scn)
  let lastT = 0, queueArea = 0, idleArea = 0, coverArea = 0, maxQueue = 0, waitingNow = 0
  const countIdle = () => aircraft.reduce((n, a) => n + (a.status === 'idle' ? 1 : 0), 0)
  let coverNow = coverage()

  function coverage() {
    // Share of weighted points an idle, crewed aircraft could reach within the threshold at cruise speed with the preparation time (straight line, no wind).
    let total = 0, ok = 0
    const idle = aircraft.filter(a => a.status === 'idle')
    for (const point of coverPoints) {
      total += point.weight
      for (const a of idle) {
        const minutes = a.type.prepMinutes + distanceKm(a.pos, point) / (a.type.cruiseKnots * 1.852) * 60
        if (minutes <= scn.coverageMinutes) { ok += point.weight; break }
      }
    }
    return total ? ok / total : 0
  }
  function advance(t: number) {
    const dt = t - lastT
    if (dt > 0) { queueArea += waitingNow * dt; idleArea += countIdle() * dt; coverArea += coverNow * dt; lastT = t }
  }
  const waitingCount = () => inc.reduce((n, i) => n + (i.open && i.waiting > 0 ? 1 : 0), 0)

  // ---- logging ----
  function log(a: AC, phase: Phase, start: number, end: number, from: Point, to: Point, f0: number, f1: number, extra: { incident?: string; people?: number; site?: string; crew?: string; loads?: { incident: string; count: number }[] } = {}) {
    a.report.phases[phase] = (a.report.phases[phase] ?? 0) + (end - start)
    if (FLIGHT_PHASES.has(phase)) a.report.flightMinutes += end - start
    if (phase === 'landing' || phase === 'pickup') a.report.hoverMinutes += end - start
    if (!record || end <= start && phase !== 'landing') return
    if (segmentCount >= maxSegments) { truncated = true; return }
    segmentCount++
    traces[a.index].segments.push({ phase, start, end, from: { lat: from.lat, lon: from.lon }, to: { lat: to.lat, lon: to.lon }, fuelStart: f0, fuelEnd: f1, ...extra })
  }

  // ---- pads ----
  function padSite(step: Step) { return step.site && GROUND_PHASES.has(step.phase) ? siteById.get(step.site) : undefined }
  function releasePad(a: AC, t: number) {
    if (!a.padSite) return
    const id = a.padSite
    a.padSite = undefined
    padBusy.set(id, (padBusy.get(id) ?? 1) - 1)
    const queue = padQueue.get(id)
    if (queue?.length) {
      const next = aircraft[queue.shift()!]
      const waited = t - next.queueSince
      siteReport.get(id)!.padQueueMinutes += waited
      const burn = Math.min(next.fuel, waited / 60 * next.type.burn.ground)
      log(next, 'queue', next.queueSince, t, next.pos, next.pos, next.fuel, next.fuel - burn, { site: id })
      next.fuel -= burn; next.report.fuelBurnedKg += burn
      beginStep(next, t)
    }
  }

  // ---- mission execution ----
  function commit(a: AC, plan: SortiePlan, t: number, crewIndex: number, kind: Mission['kind'], pickups: { incident: IncRT; count: number }[], policy: string) {
    const loads = new Map<number, number>()
    for (const p of pickups) { loads.set(p.incident.index, p.count); p.incident.waiting -= p.count; p.incident.reserved += p.count
      if (p.incident.outcome.firstAssign === null) p.incident.outcome.firstAssign = t - p.incident.inc.minute }
    a.status = 'mission'
    a.mission = { steps: plan.steps.map(step => ({ ...step })), index: 0, start: t, crew: crewIndex, loads, kind, label: kind, policy }
    if (crewIndex >= 0) crews[crewIndex].busy = true
    a.missionCount++; a.report.missions++; totals.missions++
    if (pickups.length > 1) totals.multiPickups++
    beginStep(a, t)
  }

  function stepKnots(a: AC, step: Step) { return step.phase === 'approach' ? a.type.approachKnots : a.type.cruiseKnots }

  function beginStep(a: AC, t: number) {
    const mission = a.mission!
    const step = mission.steps[mission.index]
    const site = padSite(step)
    if (site && site.pads !== undefined && (padBusy.get(site.id) ?? 0) >= site.pads) {
      a.phase = 'queue'; a.queueSince = t
      const queue = padQueue.get(site.id) ?? []
      queue.push(a.index); padQueue.set(site.id, queue)
      return
    }
    if (site) {
      const busy = (padBusy.get(site.id) ?? 0) + 1
      padBusy.set(site.id, busy); a.padSite = site.id
      const report = siteReport.get(site.id)!
      report.peakPads = Math.max(report.peakPads, busy)
    }
    let minutes = step.minutes, burn = step.burnKg
    const flying = step.distanceKm > 0
    if (flying) {
      // Execution uses the weather at the actual time, which may differ from the planning weather.
      const actual = flownLeg(ctxAt(t), a.type, step.from, step.to, t, stepKnots(a, step))
      if (Number.isFinite(actual.minutes)) { minutes = actual.minutes; burn = actual.burn }
      if (a.fuel - burn < a.type.reserveKg - 1e-9 && mission.label !== 'emergency') { return fuelShortfall(a, t) }
    } else if (step.phase === 'landing' && step.incident) {
      const incident = inc.find(i => i.inc.id === step.incident)!
      const w = env.weather(incident.inc, t)
      const hoist = !incident.inc.landing || !a.type.canLand
      const reason = weatherReason(a.type, w, env.daylight(incident.inc, t), env.icingRisk(w), hoist, { elevationM: env.elevationM(incident.inc) })
      if (reason) return abort(a, t)
      if (incident.outcome.firstArrival === null) incident.outcome.firstArrival = t - incident.inc.minute
    }
    if (!flying && scn.jitter > 0 && JITTER_PHASES.has(step.phase)) {
      const factor = 1 + scn.jitter * (jitterRandom(a.id, a.missionCount, mission.index) * 2 - 1)
      minutes = step.minutes * factor; burn = step.burnKg * factor
    }
    if (step.refuel) burn = 0
    a.phase = step.phase; a.stepStart = t; a.stepBurn = burn; a.stepFuel0 = a.fuel
    mission.steps[mission.index] = { ...step, minutes, burnKg: burn }
    push(t + minutes, R.STEP, a.index)
  }

  function endStep(a: AC, t: number) {
    const mission = a.mission!
    const step = mission.steps[mission.index]
    let fuel = a.fuel - step.burnKg
    a.report.fuelBurnedKg += step.burnKg
    if (step.refuel) { a.report.fuelAddedKg += a.type.fuelKg - fuel; fuel = a.type.fuelKg }
    fuel = Math.max(0, fuel)
    a.report.minFuelKg = Math.min(a.report.minFuelKg, fuel)
    log(a, step.phase, a.stepStart, t, step.from, step.to, a.fuel, fuel, { incident: step.incident, people: step.people, site: step.site, crew: mission.crew >= 0 ? crews[mission.crew].crew.id : undefined,
      loads: record && step.phase === 'unloading' ? [...a.cargo].map(([i, count]) => ({ incident: inc[i].inc.id, count })) : undefined })
    a.fuel = fuel
    a.pos = { lat: step.to.lat, lon: step.to.lon }
    if (step.site) {
      const known = siteById.get(step.site)
      if (known && (step.phase === 'refuelling' || step.phase === 'turnaround' || step.phase === 'unloading')) a.site = step.site
    }
    if (step.phase === 'unloading') siteReport.get(step.site!)!.landings++
    releasePad(a, t)
    if (GROUND_PHASES.has(step.phase) && step.site) {
      const report = siteReport.get(step.site)!
      report.padBusyMinutes += step.minutes
    }
    if (step.phase === 'pickup') {
      const target = inc.find(i => i.inc.id === step.incident)!
      const count = Math.min(step.people ?? 0, target.reserved)
      target.reserved -= count; target.onboard += count
      a.cargo.set(target.index, (a.cargo.get(target.index) ?? 0) + count); a.onboard += count
      target.stretchers = Math.max(0, target.stretchers - Math.min(count, a.type.stretchers))
    }
    if (step.phase === 'unloading') deliver(a, t, step.site!, mission.label === 'emergency')
    mission.index++
    if (mission.index < mission.steps.length) { beginStep(a, t); return }
    finishMission(a, t)
  }

  function deliver(a: AC, t: number, siteId: string, diverted: boolean) {
    for (const [index, count] of a.cargo) {
      const target = inc[index]
      target.onboard -= count
      if (diverted) target.diverted += count; else target.delivered += count
      intakeUsed.set(siteId, (intakeUsed.get(siteId) ?? 0) + count)
      siteReport.get(siteId)!.intake += count
      settle(target, t)
    }
    a.cargo.clear(); a.onboard = 0
  }
  function settle(target: IncRT, t: number) {
    if (target.waiting === 0 && target.reserved === 0 && target.onboard === 0 && target.outcome.completed === null && target.unserved === 0) {
      target.outcome.completed = t - target.inc.minute
    }
  }

  function finishMission(a: AC, t: number) {
    const mission = a.mission!
    a.report.busyMinutes += t - mission.start
    if (mission.kind === 'rescue') missionMinutes.push(t - mission.start)
    if (mission.crew >= 0) { const c = crews[mission.crew]; c.busy = false; c.site = a.site }
    a.mission = undefined
    a.phase = 'standby'
    a.status = a.pendingDown ? 'down' : 'idle'
    if (a.status === 'down') a.pendingDown = false
    dirty = true
  }

  function release(a: AC) {
    // Persons assigned to pickups that have not happened go back to the queue.
    const mission = a.mission!
    for (let i = mission.index; i < mission.steps.length; i++) {
      const step = mission.steps[i]
      if (step.phase === 'pickup' && step.incident && step.people) {
        const target = inc.find(x => x.inc.id === step.incident)!
        const count = Math.min(step.people, target.reserved)
        target.reserved -= count; target.waiting += count
      }
    }
  }

  /** Aborts the current plan: returns persons on board to a reception site if possible, otherwise returns to a base. */
  function abort(a: AC, t: number) {
    const mission = a.mission!
    release(a)
    a.report.aborts++; totals.aborts++
    mission.label = 'abort'
    const plan = planSortie(ctxAt(t), { profile: a.type, at: a.pos, fuelKg: a.fuel, homeBase: a.home, onboard: a.onboard,
      pickups: [], destinations: sites.filter(s => s.reception), noPrep: true, relabel: 'abort' })
    if ('plan' in plan) {
      a.mission = { ...mission, steps: plan.plan.steps.map(step => ({ ...step })), index: 0 }
      dirty = true
      beginStep(a, t)
    } else emergency(a, t)
  }
  function fuelShortfall(a: AC, t: number) {
    const mission = a.mission!
    release(a)
    a.report.diversions++; totals.diversions++
    const plan = planSortie(ctxAt(t), { profile: a.type, at: a.pos, fuelKg: a.fuel, homeBase: a.home, onboard: a.onboard, pickups: [], destinations: sites.filter(s => s.reception), noPrep: true, relabel: 'diversion' })
    if ('plan' in plan) { a.mission = { ...mission, label: 'diversion', steps: plan.plan.steps.map(step => ({ ...step })), index: 0 }; beginStep(a, t) } else emergency(a, t)
  }
  /** Nearest open refuel site reachable with the fuel on board, reserve included in the budget; persons on board are set down there. */
  function emergency(a: AC, t: number) {
    const mission = a.mission!
    totals.emergencies++
    const options = sites.filter(s => s.refuel && isOpen(s, t)).map(s => ({ s, d: distanceKm(a.pos, s) })).sort((x, y) => x.d - y.d)
    for (const { s } of options) {
      const l = leg(ctxAt(t), a.type, a.pos, s, t)
      if (Number.isFinite(l.minutes) && l.burn <= a.fuel) {
        const steps: Step[] = [...l.steps.map(x => ({ ...x, phase: 'diversion' as const })),
          { phase: 'unloading', from: s, to: s, minutes: 5, burnKg: 0, distanceKm: 0, site: s.id, people: -a.onboard },
          { phase: 'refuelling', from: s, to: s, minutes: 20, burnKg: 0, distanceKm: 0, site: s.id, refuel: true },
          { phase: 'turnaround', from: s, to: s, minutes: a.type.turnaroundMinutes, burnKg: 0, distanceKm: 0, site: s.id }]
        a.mission = { ...mission, label: 'emergency', steps, index: 0 }
        beginStep(a, t)
        return
      }
    }
    // Fuel exhausted away from any site: the aircraft and anyone on board are lost.
    totals.fuelExhaustions++
    for (const [index, count] of a.cargo) { inc[index].onboard -= count; inc[index].lost += count; settle(inc[index], t) }
    a.cargo.clear(); a.onboard = 0
    if (mission.crew >= 0) crews[mission.crew].busy = false
    a.report.busyMinutes += t - mission.start
    a.mission = undefined; a.status = 'lost'
    a.report.unavailableMinutes += Math.max(0, horizon - t)
  }

  // ---- dispatch ----
  function loadFor(target: IncRT, seatsLeft: number, stretchersLeft: number) {
    const stretcherPeople = Math.min(target.stretchers, target.waiting)
    const walking = target.waiting - stretcherPeople
    const s = Math.min(stretcherPeople, stretchersLeft, seatsLeft)
    const w = Math.min(walking, seatsLeft - s)
    return s + w
  }
  function shortReason(a: AC, target: IncRT): Reason | null {
    if ((!target.inc.landing || !a.type.canLand) && !a.type.hoist) return 'capability'
    if (target.waiting === target.stretchers && target.stretchers > 0 && a.type.stretchers === 0) return 'capability'
    return null
  }

  function idleByRegion() {
    const count = new Map<string, number>()
    for (const a of aircraft) if (a.status === 'idle') count.set(a.region, (count.get(a.region) ?? 0) + 1)
    return count
  }

  function dispatchRound(t: number) {
    const ctx = ctxAt(t)
    const failed = new Set<IncRT>()
    for (let guard = 0; guard < 10_000; guard++) {
      const idle = aircraft.filter(a => a.status === 'idle')
      if (!idle.length) break
      const waiting = inc.filter(i => i.open && i.waiting > 0)
      if (!waiting.length) break
      const byPriority = cfg.policy === 'priority-weighted' || cfg.policy === 'capability-aware' || cfg.policy === 'coverage-preserving'
      waiting.sort((x, y) => (byPriority ? x.inc.priority - y.inc.priority : 0) || x.inc.minute - y.inc.minute || x.index - y.index)
      let made = false
      const regionIdle = idleByRegion()
      for (const target of waiting) {
        if (failed.has(target)) continue
        if (dispatchOne(target, idle.filter(a => a.status === 'idle'), t, ctx, regionIdle)) { made = true; break }
        // Removing idle aircraft cannot make a blocked incident feasible, so it is not re-evaluated this round.
        failed.add(target)
      }
      if (!made) break
    }
    if (cfg.repositioning && cfg.policy === 'coverage-preserving') reposition(t, ctx)
    coverNow = coverage()
  }

  type Cand = { a: AC; plan: SortiePlan; count: number; crew: number }
  function dispatchOne(target: IncRT, idle: AC[], t: number, ctx: PlanContext, regionIdle: Map<string, number>): boolean {
    const rejected: { aircraft: string; reason: Reason }[] = []
    const cands: Cand[] = []
    const cache = new Map<string, ReturnType<typeof planSortie> | null>()
    const siteIdle = new Map<string, number>()
    for (const a of idle) siteIdle.set(a.site, (siteIdle.get(a.site) ?? 0) + 1)
    for (const a of idle) {
      const cap = shortReason(a, target)
      if (cap) { rejected.push({ aircraft: a.id, reason: cap }); continue }
      if (a.region !== target.inc.region && !cfg.mutualAssistance) { rejected.push({ aircraft: a.id, reason: 'region' }); continue }
      const left = regionIdle.get(a.region) ?? 0
      if (cfg.reserveAircraft > 0 && left <= cfg.reserveAircraft && target.inc.priority > cfg.reservePriority) { rejected.push({ aircraft: a.id, reason: 'reserve-held' }); continue }
      if (a.region !== target.inc.region && cfg.reserveAircraft > 0 && left <= cfg.reserveAircraft) { rejected.push({ aircraft: a.id, reason: 'region' }); continue }
      const site = siteById.get(a.site)!
      if (!isOpen(site, t)) { rejected.push({ aircraft: a.id, reason: 'base-closed' }); continue }
      const count = loadFor(target, a.type.seats, a.type.stretchers)
      if (count <= 0) { rejected.push({ aircraft: a.id, reason: 'capability' }); continue }
      const hoist = !target.inc.landing || !a.type.canLand
      const wBase = env.weather(site, t), wInc = env.weather(target.inc, t)
      const reason = weatherReason(a.type, wBase, env.daylight(site, t), env.icingRisk(wBase), false) ?? weatherReason(a.type, wInc, env.daylight(target.inc, t), env.icingRisk(wInc), hoist, { elevationM: env.elevationM(target.inc) })
      if (reason) { rejected.push({ aircraft: a.id, reason }); continue }
      const key = a.site + '|' + a.type.id + '|' + Math.round(a.fuel) + '|' + count
      let result = cache.get(key)
      if (result === undefined) {
        result = planSortie(ctx, { profile: a.type, at: site, atSite: a.site, fuelKg: a.fuel, homeBase: a.home, pickups: [{ incident: target.inc, count }], destinations: sites.filter(s => s.reception) })
        cache.set(key, result)
      }
      if (!result || 'reason' in result) { rejected.push({ aircraft: a.id, reason: result ? result.reason : 'fuel-range' }); continue }
      const crew = findCrew(a, result.plan, t)
      if (crew === -2) { rejected.push({ aircraft: a.id, reason: 'no-crew' }); continue }
      cands.push({ a, plan: result.plan, count, crew })
    }
    const chosen = choose(cands, target, siteIdle)
    const decision: Decision = { minute: t, incident: target.inc.id, policy: cfg.policy, chosen: chosen?.a.id ?? null, pickups: [], rejected: rejected.slice(0, 8),
      candidates: [...cands].sort((x, y) => x.plan.arrival - y.plan.arrival).slice(0, 6).map(c => ({ aircraft: c.a.id, arrival: c.plan.arrival, ready: c.plan.ready })) }
    if (!chosen) {
      const counts = target.outcome.blocks
      for (const r of new Set(rejected.map(x => x.reason))) counts[r] = (counts[r] ?? 0) + 1
      if (!cands.length && !rejected.length) counts['aircraft-unavailable'] = (counts['aircraft-unavailable'] ?? 0) + 1
      if (record && decisions.length < 400 && rejected.length) decisions.push(decision)
      return false
    }
    let { plan } = chosen
    const pickups = [{ incident: target, count: chosen.count }]
    // Additional pickups while seats remain and the detour is small.
    let seats = chosen.a.type.seats - chosen.count, stretchersLeft = chosen.a.type.stretchers
    const pickedStretchers = Math.min(chosen.count, target.stretchers)
    stretchersLeft -= pickedStretchers
    while (pickups.length < cfg.maxPickups && seats > 0) {
      let bestExtra: { target: IncRT; count: number; plan: SortiePlan } | null = null
      for (const other of inc) {
        if (!other.open || other.waiting <= 0 || pickups.some(p => p.incident === other)) continue
        if (shortReason(chosen.a, other)) continue
        const count = loadFor(other, seats, stretchersLeft)
        if (count <= 0) continue
        if (other.inc.region !== target.inc.region && !cfg.mutualAssistance) continue
        const w = env.weather(other.inc, t)
        if (weatherReason(chosen.a.type, w, env.daylight(other.inc, t), env.icingRisk(w), !other.inc.landing || !chosen.a.type.canLand, { elevationM: env.elevationM(other.inc) })) continue
        const extra = planSortie(ctx, { profile: chosen.a.type, at: siteById.get(chosen.a.site)!, atSite: chosen.a.site, fuelKg: chosen.a.fuel, homeBase: chosen.a.home,
          pickups: [...pickups, { incident: other, count }].map(p => ({ incident: p.incident.inc, count: p.count })), destinations: sites.filter(s => s.reception) })
        if ('plan' in extra && extra.plan.ready - plan.ready <= cfg.maxDetourMinutes && (!bestExtra || extra.plan.ready < bestExtra.plan.ready)) bestExtra = { target: other, count, plan: extra.plan }
      }
      if (!bestExtra) break
      const crew = findCrew(chosen.a, bestExtra.plan, t)
      if (crew === -2) break
      pickups.push({ incident: bestExtra.target, count: bestExtra.count }); plan = bestExtra.plan
      seats -= bestExtra.count
      stretchersLeft -= Math.min(bestExtra.count, Math.min(bestExtra.target.stretchers, stretchersLeft))
      chosen.crew = crew
    }
    decision.pickups = pickups.map(p => p.incident.inc.id)
    if (record && decisions.length < 400) decisions.push(decision)
    commit(chosen.a, plan, t, chosen.crew, 'rescue', pickups, cfg.policy)
    return true
  }

  /** Returns the crew index, -1 for none needed (no crews defined), or -2 if no crew can fly the sortie. */
  function findCrew(a: AC, plan: SortiePlan, t: number): number {
    if (!crews.length) return -1
    for (let i = 0; i < crews.length; i++) {
      const c = crews[i]
      if (c.busy || c.site !== a.site) continue
      const shift = clockShift(c.crew, t)
      if (shift.on && t + plan.ready <= shift.end + c.crew.extensionMinutes) return i
    }
    return -2
  }

  function choose(cands: Cand[], target: IncRT, siteIdle: Map<string, number>): Cand | undefined {
    if (!cands.length) return
    if (cfg.policy === 'random') return cands[Math.floor(policyRandom() * cands.length)]
    const by = (score: (c: Cand) => number) => cands.reduce((best, c) => score(c) < score(best) - 1e-9 ? c : best)
    switch (cfg.policy) {
      case 'nearest': return by(c => distanceKm(siteById.get(c.a.site)!, target.inc))
      case 'earliest-completion': return by(c => c.plan.ready)
      case 'capability-aware': {
        const fastest = Math.min(...cands.map(c => c.plan.arrival))
        const ok = cands.filter(c => c.plan.arrival <= fastest + 10)
        const need = target.waiting
        const waste = (c: Cand) => Math.max(0, c.a.type.seats - need) + (c.a.type.hoist && target.inc.landing ? 6 : 0) + c.a.type.burn.cruise / 200
        return ok.reduce((best, c) => waste(c) < waste(best) - 1e-9 || (Math.abs(waste(c) - waste(best)) < 1e-9 && c.plan.arrival < best.plan.arrival) ? c : best)
      }
      case 'coverage-preserving': return by(c => c.plan.arrival + ((siteIdle.get(c.a.site) ?? 0) <= 1 ? 15 : 0))
      default: return by(c => c.plan.arrival)
    }
  }

  function reposition(t: number, ctx: PlanContext) {
    const idle = aircraft.filter(a => a.status === 'idle')
    const bases = sites.filter(s => s.base && isOpen(s, t))
    const hosted = (id: string) => idle.filter(a => a.site === id).length
    for (const base of bases) {
      if (hosted(base.id) > 0 || aircraft.every(a => a.home !== base.id)) continue
      const donors = idle.filter(a => a.status === 'idle' && a.site !== base.id && hosted(a.site) >= 2 && a.region === base.region)
        .sort((x, y) => distanceKm(siteById.get(x.site)!, base) - distanceKm(siteById.get(y.site)!, base))
      for (const donor of donors) {
        const result = planSortie(ctx, { profile: donor.type, at: siteById.get(donor.site)!, atSite: donor.site, fuelKg: donor.fuel, homeBase: donor.home, pickups: [], destinations: [], repositionTo: base })
        if ('reason' in result) continue
        const crew = findCrew(donor, result.plan, t)
        if (crew === -2) continue
        commit(donor, result.plan, t, crew, 'reposition', [], 'reposition')
        break
      }
    }
  }

  // ---- events ----
  function onIncident(index: number, t: number) {
    const target = inc[index]
    target.appeared = true; target.open = true
    waitingNow = waitingCount()
    // Static feasibility: could any aircraft type in the fleet ever fly this sortie?
    const ctx = ctxAt(t)
    const reasons: Reason[] = []
    let feasible = false
    const seen = new Set<string>()
    for (const a of aircraft) {
      const key = a.home + '|' + a.type.id
      if (seen.has(key)) continue
      seen.add(key)
      const cap = shortReason(a, target)
      if (cap) { reasons.push(cap); continue }
      const count = loadFor(target, a.type.seats, a.type.stretchers)
      if (count <= 0) { reasons.push('capability'); continue }
      const result = planSortie(ctx, { profile: a.type, at: siteById.get(a.home)!, atSite: a.home, fuelKg: a.type.fuelKg, homeBase: a.home, pickups: [{ incident: target.inc, count }], destinations: sites.filter(s => s.reception) })
      if ('plan' in result) { feasible = true; break }
      reasons.push(result.reason)
    }
    if (!feasible) {
      const permanent: Reason[] = ['capability', 'fuel-range', 'terrain', 'endurance']
      if (reasons.length && reasons.every(r => permanent.includes(r))) {
        const counts = new Map<Reason, number>()
        for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1)
        const top = [...counts].sort((x, y) => y[1] - x[1])[0][0]
        target.outcome.status = 'rejected'; target.outcome.rejectReason = top
        target.outcome.explanation = 'Rejected on appearance: ' + REASON_TEXT[top]
        target.unserved = target.waiting; target.waiting = 0; target.open = false
        totals.rejected++
        waitingNow = waitingCount()
        return
      }
    }
    if (target.inc.deadlineMinutes) push(t + target.inc.deadlineMinutes, R.EXPIRE, index)
    dirty = true
  }
  function onExpire(index: number) {
    const target = inc[index]
    if (!target.open || target.waiting === 0) return
    target.unserved += target.waiting; target.waiting = 0
    target.outcome.status = 'expired'
    target.outcome.explanation = 'The incident passed its deadline with ' + target.unserved + ' persons not yet assigned.'
    if (target.reserved + target.onboard === 0) target.open = false
    waitingNow = waitingCount()
  }
  function onDown(a: AC, t: number) {
    const window = a.downWindows.find(w => w.from <= t && w.to > t)
    if (!window) return
    if (a.status === 'idle') a.status = 'down'
    else if (a.status === 'mission') a.pendingDown = true
    a.inDown = true
    push(window.to, R.UP, a.index)
  }
  function onUp(a: AC) {
    a.inDown = false
    if (a.status === 'down') { a.status = 'idle'; dirty = true }
    a.pendingDown = false
  }

  // Seed the queue.
  inc.forEach((item, index) => { if (item.inc.minute <= horizon) push(item.inc.minute, R.INCIDENT, index) })
  for (const a of aircraft) for (const w of a.downWindows) if (w.from < horizon) { push(Math.max(0, w.from), R.DOWN, a.index); }
  const sampleStep = Math.max(1, horizon / 96)
  for (let k = 0; k <= 96; k++) push(k * sampleStep, R.SAMPLE, k)
  for (const t of env.changeMinutes(horizon)) push(t, R.WAKE, 0)
  for (const c of crews) for (let day = 0; day * 1440 <= horizon; day++) {
    const start = day * 1440 + (((c.crew.shiftStart % 1440) + 1440) % 1440)
    if (c.crew.shiftMinutes < 1440 && start > 0 && start <= horizon) push(start, R.WAKE, 0)
  }
  for (const site of sites) for (const w of site.closures ?? []) if (w.to <= horizon) push(w.to, R.WAKE, 0)

    let guard = 0
  while (events.next && events.next.time <= horizon) {
    const event = events.pop()
    advance(event.time)
    const { kind, index } = event.data
    if (++guard > 5_000_000) throw new Error('Event limit exceeded.')
    if (kind === R.STEP) endStep(aircraft[index], event.time)
    else if (kind === R.INCIDENT) onIncident(index, event.time)
    else if (kind === R.EXPIRE) onExpire(index)
    else if (kind === R.DOWN) onDown(aircraft[index], event.time)
    else if (kind === R.UP) onUp(aircraft[index])
    else if (kind === R.WAKE) dirty = true
    else if (kind === R.SAMPLE) {
      let idle = 0, busy = 0, down = 0
      for (const a of aircraft) { if (a.status === 'idle') idle++; else if (a.status === 'mission') busy++; else down++ }
      samples.push({ minute: event.time, waitingIncidents: waitingNow, waitingPeople: inc.reduce((n, i) => n + (i.open ? i.waiting : 0), 0), idle, busy, down, covered: coverNow })
    }
    waitingNow = waitingCount()
    maxQueue = Math.max(maxQueue, waitingNow)
    const next = events.next
    if (dirty && (!next || next.time > event.time)) { dirty = false; dispatchRound(event.time); waitingNow = waitingCount() }
  }
  advance(horizon)

  // ---- closing ----
  const outcomes: IncidentOutcome[] = []
  let conservationError = 0
  for (const item of inc) {
    const o = item.outcome
    if (!item.appeared) { o.status = 'pending'; o.unserved = item.inc.people; outcomes.push(o); continue }
    const aloft = item.reserved + item.onboard
    o.delivered = item.delivered; o.diverted = item.diverted; o.lost = item.lost
    o.unserved = item.unserved + item.waiting + aloft
    if (o.status === 'pending') {
      const served = item.delivered + item.diverted
      o.status = served === item.inc.people ? 'completed' : served > 0 ? 'partial' : 'unserved'
      if (o.status !== 'completed' && !o.explanation) o.explanation = explain(o)
    }
    // Every person is in exactly one bucket. Negative buckets or a missing person show up here.
    const buckets = [item.waiting, item.reserved, item.onboard, item.delivered, item.diverted, item.lost, item.unserved]
    conservationError += Math.abs(item.inc.people - buckets.reduce((n, v) => n + v, 0)) + buckets.reduce((n, v) => n + (v < 0 ? -v : 0), 0)
    outcomes.push(o)
  }
  for (const a of aircraft) { a.report.finalFuelKg = a.fuel; if (a.mission) a.report.busyMinutes += horizon - a.mission.start }
  conservationError += Math.abs(aircraft.reduce((n, a) => n + a.onboard, 0) - inc.reduce((n, i) => n + i.onboard, 0))
  const sum = (f: (o: IncidentOutcome) => number) => outcomes.reduce((n, o) => n + f(o), 0)
  return {
    scenario: scn.id, horizon, policy: cfg.policy, outcomes, aircraft: aircraft.map(a => a.report), sites: [...siteReport.values()], samples,
    totals: { incidents: outcomes.filter(o => o.status !== 'pending').length, people: sum(o => o.status === 'pending' ? 0 : o.people), delivered: sum(o => o.delivered), diverted: sum(o => o.diverted),
      lost: sum(o => o.lost), unserved: sum(o => o.status === 'pending' ? 0 : o.unserved), ...totals,
      flightHours: aircraft.reduce((n, a) => n + a.report.flightMinutes, 0) / 60, fuelKg: aircraft.reduce((n, a) => n + a.report.fuelBurnedKg, 0),
      meanQueue: queueArea / horizon, maxQueue, meanIdle: idleArea / horizon, meanCoverage: coverArea / horizon },
    trace: record ? { aircraft: traces, truncated, decisions, sites: sites.map(s => ({ id: s.id, lat: s.lat, lon: s.lon, name: s.name })) } : undefined,
    conservationError, missionMinutes, unfinishedMissions: aircraft.filter(a => a.mission?.kind === 'rescue').length,
  }

  function explain(o: IncidentOutcome) {
    const entries = Object.entries(o.blocks).sort((x, y) => y[1] - x[1]).slice(0, 3)
    if (!entries.length) return 'No aircraft became available in time.'
    return 'Most frequent blocks while waiting: ' + entries.map(([reason, n]) => REASON_TEXT[reason as Reason] + ' (' + n + ')').join(' ')
  }
}

/** Demand-weighted sample points used by the cheap coverage measure. Deterministic. */
export function coveragePoints(scn: RegionalScenario): { lat: number; lon: number; weight: number }[] {
  const centres = scn.demand?.centres ?? []
  if (centres.length) return centres.slice(0, COVER_SAMPLE_POINTS).map(c => ({ lat: c.lat, lon: c.lon, weight: c.weight }))
  const incidents = scn.incidents.slice(0, COVER_SAMPLE_POINTS)
  return incidents.map(i => ({ lat: i.lat, lon: i.lon, weight: i.people }))
}
