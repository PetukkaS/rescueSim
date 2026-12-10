import { NEED, sampleDemand } from './demand'
import { EventQueue } from './heap'
import { comparePlans, fleet, planner, sortie } from './mission'
import type { Activity, Asset, Plan } from './mission'
import { byId, hasMedicalDemand, isAvailable, km, provides, rng, ROLES, seedFor, SERVICES, servicesOf } from './scenario'
import type { Location, Point, Policy, Role, Scenario, Service } from './scenario'

/** Mutually exclusive person states. Their counts always sum to the scenario population. */
export const PERSON_STATES = ['waiting', 'assigned', 'inPrimaryTransport', 'awaitingTriage', 'inTriage', 'awaitingMedicalTransfer',
  'assignedTransfer', 'inSecondaryTransport', 'lowerCare', 'awaitingAdvancedTransfer', 'higherCare', 'awaitingShelterTransfer',
  'sheltered', 'received', 'discharged'] as const
export type PersonState = typeof PERSON_STATES[number]
const S = Object.fromEntries(PERSON_STATES.map((name, i) => [name, i])) as Record<PersonState, number>

/** Cumulative and instantaneous values sampled over time. */
export const SERIES = ['rescued', 'safe', 'lowerCare', 'higherCare', 'sheltered', 'complete', 'awaitingRescue', 'awaitingTransfer',
  'lowerOccupancy', 'higherOccupancy'] as const
export type SeriesKey = typeof SERIES[number]
export const SERIES_POINTS = 61
/** Past this many snapshots, a trace keeps at most one per horizon / TRACE_BUCKETS minutes. */
export const TRACE_DENSE = 5000
export const TRACE_BUCKETS = 5000
/** Playback records at most this many flight and service segments; later aircraft movement is not animated. */
export const MAX_TRACE_SEGMENTS = 60_000
const MAX_TRACE_ABSTRACT = 20_000
export const HIST_BINS = 240
export const REASONS = ['aircraft-busy', 'no-route', 'no-eligible-aircraft', 'no-destination', 'destination-full', 'triage-queue'] as const
export type Reason = typeof REASONS[number]
export const MISSION_TYPES = ['primary', 'medical', 'shelter'] as const
export type MissionType = typeof MISSION_TYPES[number]

export type SiteState = { id: string; name: string; initial: number; waiting: number; reserved: number; inTransit: number; delivered: number }
export type SiteSnapshot = SiteState & { time: number }
export type Segment = Omit<Activity, 'state'> & {
  state: Activity['state'] | 'waiting'; start: number; end: number; load: number; siteId: string; task: MissionType; destinationId: string
  /** Mission endpoints and whether delivery has already happened, so a frame needs no later segment. */
  pickupPoint: Point; dropPoint: Point; returning: boolean
}
export type FacilitySnapshot = {
  time: number; reception: number; shelter: number; care1: number; care2: number
  triageQueue: number; pendingCare1: number; pendingCare2: number; pendingShelter: number
}
export type Trace = {
  aircraft: { id: string; role: Role; origin: Point; segments: Segment[] }[]
  sites: { id: string; snapshots: SiteSnapshot[] }[]
  facilities: { id: string; name: string; snapshots: FacilitySnapshot[] }[]
  deliveries: { time: number; delivered: number }[]
  series: { time: number; values: number[] }[]
  states: { time: number; values: number[] }[]
  abstract: { from: Point; to: Point; start: number; end: number; count: number; need: Service }[]
  blocked: { time: number; people: number[] }[]
  /** Counters are sampled in time (long traces only). */
  sampled: boolean
  /** Minute from which aircraft movement is no longer recorded, or null. */
  truncatedAt: number | null
}

// Slot and need indexes follow SERVICES: reception, shelter, care1, care2.
const RECEPTION = 0, SHELTER = 1, CARE1 = 2, CARE2 = 3, SLOTS = 4
const NEEDS = [CARE2, CARE1, SHELTER]
const PRIMARY = 0, MEDICAL = 1, SHELTER_MISSION = 2
const TRIAGE_EVENT = 0, CARE_EVENT = 1, ABSTRACT_EVENT = 2, WAKE_EVENT = 3

type Queue = { ids: number[]; head: number }
const queue = (): Queue => ({ ids: [], head: 0 })
const size = (q: Queue) => q.ids.length - q.head
function take(q: Queue, count: number) {
  const ids = q.ids.slice(q.head, q.head + count)
  q.head += count
  if (q.head > 1024 && q.head * 2 > q.ids.length) { q.ids = q.ids.slice(q.head); q.head = 0 }
  return ids
}

type Facts = { able: boolean; slots: number[]; reachable: boolean; toReception: boolean; toCare: boolean }
type Task = { kind: number; origin: number; level: number; queue: Queue; weight: number; need: number; release: number; facts?: Facts }
type Job = {
  plan: Plan; task: Task; ids: number[]; slot: number; step: number; load: number; end: number; started: number
  duration: (step: Activity) => number; waitFrom: number | null
}
type Aircraft = { asset: Asset; profile: number; position: Location; sorties: number; busy: number; job?: Job
  missions: number[]; minutes: number[]; padWait: number }
type Timer = { kind: number; facility: number; ids: number[]; slot: number }
type Found = { count: number; score: number; task: Task | null; plan: Plan | null }

export function operationModel(scenario: Scenario) {
  const assets = fleet(scenario)
  const places = [...scenario.locations].sort(byId)
  const placeIndex = new Map<Point, number>(places.map((place, i) => [place, i]))
  const sites = places.filter(item => item.kind === 'rescue')
  const facilities = places.filter(item => item.kind !== 'rescue' && isAvailable(item) && servicesOf(item).length > 0)
  const facilityIndex = new Map(facilities.map((item, i) => [item.id, i]))
  const profileIndex = new Map(scenario.profiles.map((profile, i) => [profile.id, i]))
  const byService = SERVICES.map(service => facilities.filter(item => provides(item, service)))
  const limits = facilities.flatMap(item => SERVICES.map(service => !provides(item, service) ? 0 : item.capacity?.[service] ?? Infinity))
  const { medical, priority, settings } = scenario
  const horizon = settings.horizon
  const releases = sites.map(site => site.releaseMinutes ?? 0)
  const opens = facilities.map(item => item.opensMinutes ?? 0)
  const closes = facilities.map(item => item.closesMinutes ?? Infinity)
  /** Instants at which demand or facility availability changes, so dispatch is reconsidered. */
  const changes = [...new Set([...releases.filter((_, s) => sites[s].people > 0), ...opens, ...closes])]
    .filter(at => at > 0 && at <= horizon).sort((a, b) => a - b)
  const triaging = hasMedicalDemand(scenario)
  const knownAtPickup = medical.careKnown === 'pickup'
  const abstractNeed = (need: number) => (need === SHELTER ? medical.shelterMove : medical.transfer) === 'abstract'
  const anyAbstract = medical.shelterMove === 'abstract' || medical.transfer === 'abstract'
  const total = sites.reduce((sum, site) => sum + site.people, 0)
  const buildPlan = planner(scenario)
  const bestRoutes = new Map<number, Plan | null>()
  const singleRoutes = new Map<number, Plan | null>()
  const staticTasks = new Map<number, Facts>()
  // Nearest first, used only by abstract transport.
  const abstractOrder = facilities.map(from => SERVICES.map((_, slot) => byService[slot]
    .filter(to => to !== from).map(to => ({ index: facilityIndex.get(to.id)!, distance: km(from, to) }))
    .sort((a, b) => a.distance - b.distance || a.index - b.index).map(item => item.index)))

  const eligible = (asset: { role: Role; profile: { medical?: boolean } }, kind: number, level: number) => {
    if (kind === PRIMARY) return asset.role !== 'medevac' || (knownAtPickup && medical.direct && level > 0 && asset.profile.medical !== false)
    if (kind === MEDICAL) return asset.role !== 'rescue' && asset.profile.medical !== false
    return asset.role === 'general'
  }

  /** Cached route. `group` 0..3 is the receiving slot type; `destination` -1 means the best of that type. */
  function route(from: number, to: number, profile: number, group: number, hover: boolean, destination: number): Plan | undefined {
    const cache = destination < 0 ? bestRoutes : singleRoutes
    const n = places.length, p = scenario.profiles.length
    const key = ((((from * n + to) * p + profile) * 2 + (hover ? 1 : 0)) * SLOTS + group) * (destination < 0 ? 1 : facilities.length) + Math.max(destination, 0)
    let plan = cache.get(key)
    if (plan === undefined) {
      const origin = places[from], pickup = places[to]
      const destinations = destination < 0 ? byService[group].filter(item => item !== pickup) : [facilities[destination]]
      plan = buildPlan(origin, pickup, scenario.profiles[profile], 1, destinations, { loadMinutes: pickup.loadMinutes, hover }) ?? null
      cache.set(key, plan)
    }
    return plan ?? undefined
  }

  return (policy: Policy, trial: number, record: boolean) => {
    const trialSeed = seedFor(settings.seed, 'operation', trial)
    const random = rng(seedFor(trialSeed, 'dispatch'))
    const need = new Uint8Array(total)
    const state = new Uint8Array(total)
    const slotOf = new Int32Array(total).fill(-1)
    const originOf = new Int32Array(total)
    const since = new Float64Array(total)
    const counts = new Array<number>(PERSON_STATES.length).fill(0)
    counts[S.waiting] = total
    const cumulative = { rescued: 0, safe: 0, needMedical: 0, needHigher: 0, lowerCare: 0, higherCare: 0, sheltered: 0, complete: 0 }
    const used = new Int32Array(facilities.length * SLOTS)
    const reserved = new Int32Array(facilities.length * SLOTS)
    const peak = new Int32Array(facilities.length * SLOTS)
    const pending = facilities.map(() => [queue(), queue(), queue(), queue()])
    const triage = facilities.map(() => ({ queue: queue(), busy: 0 }))
    const queueMinutes = new Float64Array(facilities.length)
    const queuePeak = new Int32Array(facilities.length)
    const padBusy = new Map<number, number>()
    const padQueue = new Map<number, number[]>()
    const blocked = new Float64Array(REASONS.length)
    let blockedNow = new Array<number>(REASONS.length).fill(0)
    const safeHist = new Int32Array(HIST_BINS)
    const careHist = new Int32Array(HIST_BINS)
    const bin = (time: number) => Math.min(HIST_BINS - 1, Math.floor(time / horizon * HIST_BINS))

    // Primary queues per origin, split by care requirement only when it is known before dispatch.
    const siteStates: SiteState[] = sites.map(site => ({ id: site.id, name: site.name, initial: site.people, waiting: site.people, reserved: 0, inTransit: 0, delivered: 0 }))
    const tasks: Task[] = []
    let person = 0
    sites.forEach((site, s) => {
      const needs = sampleDemand(scenario, site, trialSeed)
      const queues = [queue(), queue(), queue()]
      for (let i = 0; i < needs.length; i++, person++) {
        need[person] = needs[i]
        originOf[person] = s
        if (needs[i]) cumulative.needMedical++
        if (needs[i] === NEED.higher || needs[i] === NEED.escalating) cumulative.needHigher++
        const level = !knownAtPickup || !needs[i] ? 0 : needs[i] === NEED.higher ? 2 : 1
        queues[level].ids.push(person)
      }
      queues.forEach((q, level) => {
        if (q.ids.length) tasks.push({ kind: PRIMARY, origin: placeIndex.get(site)!, level, queue: q, need: s, release: releases[s],
          weight: (priority.rescue + (level === 2 ? priority.advanced : 0)) * (site.priority ?? 1) })
      })
    })
    facilities.forEach((facility, f) => {
      for (const slot of [CARE1, CARE2, SHELTER]) {
        if (abstractNeed(slot)) continue
        const base = slot === SHELTER ? priority.shelter : priority.medical + (slot === CARE2 ? priority.advanced : 0)
        tasks.push({ kind: slot === SHELTER ? SHELTER_MISSION : MEDICAL, origin: placeIndex.get(facility)!, level: slot, queue: pending[f][slot],
          need: f, release: 0, weight: base * (facility.priority ?? 1) })
      }
    })

    const aircraft: Aircraft[] = assets.map(asset => ({ asset, profile: profileIndex.get(asset.profile.id)!, position: asset.base,
      sorties: 0, busy: 0, missions: [0, 0, 0], minutes: [0, 0, 0], padWait: 0 }))
    const trace: Trace | null = record ? {
      aircraft: aircraft.map(item => ({ id: item.asset.id, role: item.asset.role, origin: { lat: item.position.lat, lon: item.position.lon }, segments: [] })),
      sites: siteStates.map(item => ({ id: item.id, snapshots: [{ ...item, time: 0 }] })),
      facilities: facilities.map(item => ({ id: item.id, name: item.name, snapshots: [] })),
      deliveries: [{ time: 0, delivered: 0 }], series: [], states: [], abstract: [], blocked: [], sampled: false, truncatedAt: null,
    } : null
    let segments = 0
    const within = new Float64Array(sites.length)
    const deliveryMinutes = new Float64Array(sites.length)

    const events = new EventQueue<Timer | null>()
    let sequence = 0
    let time = 0, sorties = 0, active = 0, refuels = 0, abstractMoved = 0, inFlightAbstract = 0
    let completionTime: number | null = total === 0 ? 0 : null
    let safeTime: number | null = total === 0 ? 0 : null
    let operationEnd: number | null = null
    const dirty: number[] = []

    function move(id: number, next: number) {
      counts[state[id]]--
      counts[next]++
      state[id] = next
    }
    const open = (f: number) => time >= opens[f] && time < closes[f]
    const free = (slot: number) => open(Math.floor(slot / SLOTS)) ? limits[slot] - used[slot] - reserved[slot] : 0
    function release(id: number) {
      const slot = slotOf[id]
      if (slot < 0) return
      used[slot]--
      slotOf[id] = -1
      dirty.push(Math.floor(slot / SLOTS))
    }
    function occupy(id: number, slot: number) {
      release(id)
      slotOf[id] = slot
      used[slot]++
      if (used[slot] > peak[slot]) peak[slot] = used[slot]
    }
    function complete(id: number) {
      cumulative.complete++
      if (cumulative.complete === total) completionTime = time
      if (need[id]) careHist[bin(time)]++
    }
    function schedule(delay: number, data: Timer) {
      events.push({ time: time + delay, rank: 1, order: sequence++, data })
    }
    function await_(id: number, f: number, slot: number, name: number) {
      move(id, name)
      since[id] = time
      pending[f][slot].ids.push(id)
      dirty.push(f)
    }
    function shelter(id: number, f: number) {
      occupy(id, f * SLOTS + SHELTER)
      move(id, S.sheltered)
      cumulative.sheltered++
      complete(id)
    }
    function admit(id: number, f: number, slot: number) {
      occupy(id, f * SLOTS + slot)
      const higher = slot === CARE2
      move(id, higher ? S.higherCare : S.lowerCare)
      if (higher) {
        cumulative.higherCare++
        complete(id)
        schedule(facilities[f].care2Minutes ?? medical.care2Minutes, { kind: CARE_EVENT, facility: f, ids: [id], slot })
      } else {
        cumulative.lowerCare++
        schedule(facilities[f].care1Minutes ?? medical.care1Minutes, { kind: CARE_EVENT, facility: f, ids: [id], slot })
      }
    }
    /** A person at a safe reception site whose requirement is known. */
    function resolve(id: number, f: number) {
      if (need[id] === NEED.none) {
        const slot = f * SLOTS + SHELTER
        if (free(slot) > 0) shelter(id, f)
        else if (medical.shelterMove === 'none') { move(id, S.received); complete(id) }
        else await_(id, f, SHELTER, S.awaitingShelterTransfer)
        return
      }
      const level = need[id] === NEED.higher ? CARE2 : CARE1
      if (free(f * SLOTS + level) > 0 && !size(pending[f][level])) admit(id, f, level)
      else await_(id, f, level, S.awaitingMedicalTransfer)
    }
    function startTriage(f: number) {
      const station = triage[f], facility = facilities[f]
      const stations = (facility.triageStations ?? Infinity) - station.busy
      const count = Math.min(stations, size(station.queue))
      if (count <= 0) return
      const ids = take(station.queue, count)
      station.busy += count
      for (const id of ids) move(id, S.inTriage)
      schedule(facility.triageMinutes ?? medical.triageMinutes, { kind: TRIAGE_EVENT, facility: f, ids, slot: RECEPTION })
    }

    /** Moves inside one facility when a bed or place there becomes free. */
    function serveLocal() {
      while (dirty.length) {
        const f = dirty.pop()!
        for (const slot of NEEDS) {
          const q = pending[f][slot]
          while (size(q) && free(f * SLOTS + slot) > 0) {
            const [id] = take(q, 1)
            if (slot === SHELTER) shelter(id, f)
            else admit(id, f, slot)
          }
        }
      }
    }
    /** Abstract transport: unlimited unnamed vehicles with a fixed delay. Not simulated flight. */
    function serveAbstract() {
      let moved = true
      while (moved && anyAbstract) {
        moved = false
        serveLocal()
        for (let f = 0; f < facilities.length; f++) {
          for (const slot of NEEDS) {
            if (!abstractNeed(slot)) continue
            const q = pending[f][slot]
            for (const to of abstractOrder[f][slot]) {
              if (!size(q)) break
              const count = Math.min(size(q), free(to * SLOTS + slot))
              if (count <= 0) continue
              const ids = take(q, count)
              reserved[to * SLOTS + slot] += count
              for (const id of ids) { release(id); move(id, S.inSecondaryTransport) }
              schedule(medical.abstractMinutes, { kind: ABSTRACT_EVENT, facility: to, ids, slot })
              abstractMoved += count
              inFlightAbstract += count
              if (trace && trace.abstract.length < MAX_TRACE_ABSTRACT) {
                trace.abstract.push({ from: facilities[f], to: facilities[to], start: time, end: time + medical.abstractMinutes, count, need: SERVICES[slot] })
              }
              moved = true
            }
          }
        }
      }
    }
    function timer(event: Timer) {
      const f = event.facility
      if (event.kind === WAKE_EVENT) {
        for (let i = 0; i < facilities.length; i++) dirty.push(i)
      } else if (event.kind === TRIAGE_EVENT) {
        triage[f].busy -= event.ids.length
        for (const id of event.ids) resolve(id, f)
        startTriage(f)
      } else if (event.kind === ABSTRACT_EVENT) {
        reserved[f * SLOTS + event.slot] -= event.ids.length
        inFlightAbstract -= event.ids.length
        for (const id of event.ids) {
          if (event.slot === SHELTER) shelter(id, f)
          else admit(id, f, event.slot)
        }
      } else {
        const id = event.ids[0]
        if (event.slot === CARE1 && need[id] === NEED.escalating) {
          if (free(f * SLOTS + CARE2) > 0 && !size(pending[f][CARE2])) admit(id, f, CARE2)
          else await_(id, f, CARE2, S.awaitingAdvancedTransfer)
        } else {
          release(id)
          move(id, S.discharged)
          if (event.slot === CARE1) complete(id)
        }
      }
    }

    const groundService = (step: Activity) => step.state === 'pickup' || step.state === 'unloading' || step.state === 'refueling'
    function beginSegment(index: number, step: Activity | (Omit<Activity, 'state'> & { state: 'waiting' }), start: number, end: number) {
      const job = aircraft[index].job!
      if (!trace) return
      if (segments >= MAX_TRACE_SEGMENTS) { trace.truncatedAt ??= start; return }
      segments++
      trace.aircraft[index].segments.push({ ...step, start, end, load: job.load, siteId: places[job.task.origin].id,
        task: MISSION_TYPES[job.task.kind], destinationId: job.plan.destination.id,
        pickupPoint: job.plan.activities[job.plan.pickupIndex].from, dropPoint: job.plan.destination,
        returning: job.step > job.plan.evacuationIndex })
    }
    function runActivity(index: number) {
      const item = aircraft[index], job = item.job!
      const step = job.plan.activities[job.step]
      job.end = time + job.duration(step)
      item.busy += Math.min(horizon, job.end) - time
      beginSegment(index, step, time, job.end)
      events.push({ time: job.end, rank: 0, order: index, data: null })
    }
    function startActivity(index: number) {
      const job = aircraft[index].job!
      const step = job.plan.activities[job.step]
      const place = groundService(step) ? placeIndex.get(step.from) : undefined
      const pads = place === undefined ? undefined : places[place].pads
      if (place !== undefined && pads !== undefined) {
        const busy = padBusy.get(place) ?? 0
        if (busy >= pads) {
          job.waitFrom = time
          job.end = Infinity
          if (!padQueue.has(place)) padQueue.set(place, [])
          padQueue.get(place)!.push(index)
          return
        }
        padBusy.set(place, busy + 1)
      }
      runActivity(index)
    }
    function endWait(index: number) {
      const item = aircraft[index], job = item.job!
      const waited = Math.min(horizon, time) - job.waitFrom!
      item.busy += waited
      item.padWait += waited
      const step = job.plan.activities[job.step]
      beginSegment(index, { ...step, state: 'waiting', to: step.from, minutes: waited, fuelEnd: step.fuelStart, flight: false, delay: false }, job.waitFrom!, time)
      job.waitFrom = null
    }
    function releasePad(step: Activity) {
      const place = groundService(step) ? placeIndex.get(step.from) : undefined
      if (place === undefined || places[place].pads === undefined) return
      const next = padQueue.get(place)?.shift()
      if (next === undefined) padBusy.set(place, padBusy.get(place)! - 1)
      else { endWait(next); runActivity(next) }
    }
    function siteSnapshot(s: number) { if (trace) keep(trace.sites[s].snapshots, { ...siteStates[s], time }) }

    function finishActivity(index: number) {
      const item = aircraft[index], job = item.job!
      const step = job.plan.activities[job.step]
      const primary = job.task.kind === PRIMARY
      if (step.state === 'refueling') refuels++
      if (job.step === job.plan.pickupIndex) {
        job.load = job.ids.length
        for (const id of job.ids) {
          if (primary) { move(id, S.inPrimaryTransport); cumulative.rescued++ }
          else { release(id); move(id, S.inSecondaryTransport) }
        }
        if (primary) {
          const site = siteStates[job.task.need]
          site.reserved -= job.ids.length
          site.inTransit += job.ids.length
          siteSnapshot(job.task.need)
        }
      }
      if (job.step === job.plan.evacuationIndex) {
        job.load = 0
        const f = Math.floor(job.slot / SLOTS), slot = job.slot % SLOTS
        reserved[job.slot] -= job.ids.length
        if (primary) {
          const site = siteStates[job.task.need]
          site.inTransit -= job.ids.length
          site.delivered += job.ids.length
          siteSnapshot(job.task.need)
          cumulative.safe += job.ids.length
          if (cumulative.safe === total) safeTime = time
          safeHist[bin(time)] += job.ids.length
          const waited = time - releases[job.task.need]
          deliveryMinutes[job.task.need] += waited * job.ids.length
          if (waited <= settings.threshold) within[job.task.need] += job.ids.length
          if (trace) keep(trace.deliveries, { time, delivered: cumulative.safe })
        }
        for (const id of job.ids) {
          if (slot === SHELTER) shelter(id, f)
          else if (slot !== RECEPTION) admit(id, f, slot)
          else {
            occupy(id, job.slot)
            if (triaging && (facilities[f].triageMinutes ?? medical.triageMinutes) > 0) {
              move(id, S.awaitingTriage)
              triage[f].queue.ids.push(id)
            } else resolve(id, f)
          }
        }
        if (slot === RECEPTION) startTriage(f)
      }
      item.position = job.plan.activities[job.step].to as Location
      job.step++
      releasePad(step)
      if (job.step === job.plan.activities.length) {
        item.minutes[job.task.kind] += time - job.started
        item.missions[job.task.kind]++
        item.job = undefined
        active--
      } else startActivity(index)
      serveLocal()
    }

    /** The route and receiving slot type an aircraft would use for a task, honouring free capacity. */
    function option(item: Aircraft, task: Task): { plan: Plan; slot: number } | undefined {
      if (!eligible(item.asset, task.kind, task.level)) return
      const from = placeIndex.get(item.position)!
      const hover = task.kind === PRIMARY
      const find = (group: number) => {
        const best = route(from, task.origin, item.profile, group, hover, -1)
        if (best && free(facilityIndex.get(best.destination.id)! * SLOTS + group) > 0) return best
        if (!best) return
        let next: Plan | undefined
        for (const destination of byService[group]) {
          const f = facilityIndex.get(destination.id)!
          if (destination === places[task.origin] || free(f * SLOTS + group) <= 0) continue
          const plan = route(from, task.origin, item.profile, group, hover, f)
          if (plan && (!next || comparePlans(plan, next) < 0)) next = plan
        }
        return next
      }
      let slot = task.kind === PRIMARY ? RECEPTION : task.level
      if (task.kind === PRIMARY && task.level > 0 && medical.direct && item.asset.profile.medical !== false) {
        const direct = find(task.level === 2 ? CARE2 : CARE1)
        if (direct) return { plan: direct, slot: task.level === 2 ? CARE2 : CARE1 }
        if (item.asset.role === 'medevac') return
        slot = RECEPTION
      } else if (task.kind === PRIMARY && item.asset.role === 'medevac') return
      const plan = find(slot)
      return plan && { plan, slot }
    }

    function score(task: Task) {
      if (!priority.waitingPerHour) return task.weight
      const oldest = task.kind === PRIMARY ? task.release : since[task.queue.ids[task.queue.head]]
      return task.weight + priority.waitingPerHour * (time - oldest) / 60
    }
    function candidates(item: Aircraft, open: Task[]): Found {
      const found: Found = { count: 0, score: -Infinity, task: null, plan: null }
      for (const task of open) {
        const value = score(task)
        if (value < found.score) continue
        const choice = option(item, task)
        if (!choice) continue
        if (value > found.score) { found.score = value; found.count = 0; found.task = null; found.plan = null }
        found.count++
        if (!found.plan || choice.plan.predictedResponse < found.plan.predictedResponse) { found.task = task; found.plan = choice.plan }
      }
      return found
    }

    /** Picks among feasible aircraft/task pairs of the highest priority, then applies the policy. */
    function assign() {
      if (active === aircraft.length) return false
      const open = tasks.filter(task => task.release <= time && size(task.queue) > 0)
      if (!open.length) return false
      // Aircraft sharing position, profile and role have identical options.
      const groups = new Map<number, Found>()
      const idle: { index: number; found: Found }[] = []
      let best = -Infinity
      for (let a = 0; a < aircraft.length; a++) {
        const item = aircraft[a]
        if (item.job) continue
        const key = (placeIndex.get(item.position)! * scenario.profiles.length + item.profile) * ROLES.length + ROLES.indexOf(item.asset.role)
        let found = groups.get(key)
        if (!found) groups.set(key, found = candidates(item, open))
        if (!found.count) continue
        idle.push({ index: a, found })
        if (found.score > best) best = found.score
      }
      const top = idle.filter(entry => entry.found.score === best)
      if (!top.length) return false
      let index: number, task: Task
      if (policy === 'random') {
        let pick = Math.floor(random() * top.reduce((sum, entry) => sum + entry.found.count, 0))
        let entry = 0
        while (pick >= top[entry].found.count) pick -= top[entry++].found.count
        index = top[entry].index
        const item = aircraft[index]
        task = open.filter(candidate => score(candidate) === best && option(item, candidate))[pick]
      } else {
        const selected = top.reduce((a, b) => b.found.plan!.predictedResponse < a.found.plan!.predictedResponse ? b : a)
        index = selected.index
        task = selected.found.task!
      }
      const item = aircraft[index]
      const { plan, slot } = option(item, task)!
      const destination = facilityIndex.get(plan.destination.id)! * SLOTS + slot
      const quantity = Math.min(size(task.queue), item.asset.profile.capacity, free(destination))
      const ids = take(task.queue, quantity)
      reserved[destination] += quantity
      for (const id of ids) move(id, task.kind === PRIMARY ? S.assigned : S.assignedTransfer)
      if (task.kind === PRIMARY) {
        const site = siteStates[task.need]
        site.waiting -= quantity
        site.reserved += quantity
        siteSnapshot(task.need)
      }
      item.sorties++
      sorties++
      active++
      item.job = { plan, task, ids, slot: destination, step: 0, load: 0, end: time, started: time,
        duration: sortie(scenario, trialSeed, item.asset.id, item.sorties), waitFrom: null }
      startActivity(index)
      return true
    }

    /** Facts about a task that no run can change. */
    function facts(task: Task) {
      if (task.facts) return task.facts
      const key = (task.origin * SLOTS + task.level) * 3 + task.kind
      let result = staticTasks.get(key)
      if (!result) {
        const able = assets.filter(asset => eligible(asset, task.kind, task.level))
        const direct = task.kind === PRIMARY && task.level > 0 && medical.direct
        const groups = task.kind !== PRIMARY ? [task.level] : direct ? [task.level === 2 ? CARE2 : CARE1, RECEPTION] : [RECEPTION]
        const slots = groups.flatMap(group => byService[group].filter(item => item !== places[task.origin])
          .map(item => facilityIndex.get(item.id)! * SLOTS + group)).filter(slot => limits[slot] > 0)
        const reachable = slots.length > 0 && able.some(asset => groups.some(group =>
          !!route(placeIndex.get(asset.base)!, task.origin, profileIndex.get(asset.profile.id)!, group, task.kind === PRIMARY, -1)))
        staticTasks.set(key, result = { able: able.length > 0, slots, reachable,
          toReception: slots.some(slot => slot % SLOTS === RECEPTION), toCare: slots.some(slot => slot % SLOTS !== RECEPTION) })
      }
      return task.facts = result
    }
    function blockedReason(task: Task, idle: Map<number, number>): number {
      const { able, slots, reachable, toReception, toCare } = facts(task)
      // A usable ward at the same site is a bed wait whatever the fleet can do, unless somewhere else has room.
      if (task.kind !== PRIMARY && limits[task.need * SLOTS + task.level] > 0 && (!able || !slots.some(slot => free(slot) > 0))) return 4
      if (!able) return 2
      // With no other site to fly to, a full local service is a capacity wait, not a missing facility.
      if (!slots.length) return task.kind !== PRIMARY && limits[task.need * SLOTS + task.level] > 0 ? 4 : 3
      let reception = false, care = false
      for (let i = 0; i < slots.length && !(reception === toReception && care === toCare); i++) {
        if (free(slots[i]) <= 0) continue
        if (slots[i] % SLOTS === RECEPTION) reception = true
        else care = true
      }
      if (!reception && !care) return 4
      const key = ((task.kind * 4 + task.level) * 2 + (reception ? 1 : 0)) * 2 + (care ? 1 : 0)
      let status = idle.get(key)
      if (status === undefined) {
        // Free places count only if some eligible aircraft is allowed to take these people there.
        const usable = (asset: Asset) => task.kind !== PRIMARY ||
          (reception && asset.role !== 'medevac') || (care && asset.profile.medical !== false)
        const capable = (asset: Asset) => eligible(asset, task.kind, task.level) && usable(asset)
        // 0: every capable aircraft is busy. 1: one stayed idle, so it has no route. 4: none may use what is free.
        status = !assets.some(capable) ? 4 : aircraft.some(item => !item.job && capable(item.asset)) ? 1 : 0
        idle.set(key, status)
      }
      return status === 4 ? 4 : reachable ? status : 1
    }
    function measureBlocked() {
      const people = new Array<number>(REASONS.length).fill(0)
      const idle = new Map<number, number>()
      for (const task of tasks) if (task.release <= time && size(task.queue)) people[blockedReason(task, idle)] += size(task.queue)
      if (anyoneQueued()) for (let f = 0; f < facilities.length; f++) {
        people[5] += size(triage[f].queue)
        for (const slot of NEEDS) {
          const count = size(pending[f][slot])
          if (count && abstractNeed(slot)) people[abstractOrder[f][slot].length ? 4 : 3] += count
        }
      }
      return people
    }

    const series = new Int32Array(SERIES_POINTS * SERIES.length)
    let sampled = 0
    function values() {
      let lower = 0, higher = 0
      for (let f = 0; f < facilities.length; f++) { lower += used[f * SLOTS + CARE1]; higher += used[f * SLOTS + CARE2] }
      return [cumulative.rescued, cumulative.safe, cumulative.lowerCare, cumulative.higherCare, cumulative.sheltered, cumulative.complete,
        counts[S.waiting] + counts[S.assigned], counts[S.awaitingMedicalTransfer] + counts[S.awaitingAdvancedTransfer], lower, higher]
    }
    /** Fills the fixed time grid with the state that holds until `until`. */
    function sample(until: number, inclusive = false) {
      let current: number[] | undefined
      while (sampled < SERIES_POINTS) {
        const at = sampled * horizon / (SERIES_POINTS - 1)
        if (inclusive ? at > until : at >= until) break
        series.set(current ??= values(), sampled++ * SERIES.length)
      }
    }
    const anyoneQueued = () => counts[S.awaitingTriage] + counts[S.inTriage] + counts[S.awaitingMedicalTransfer] +
      counts[S.awaitingAdvancedTransfer] + counts[S.awaitingShelterTransfer] > 0
    const facilityQueue = (f: number) => size(triage[f].queue) + NEEDS.reduce((sum, slot) => sum + size(pending[f][slot]), 0)
    /**
     * Replaces the last entry when it is at the same instant. In a long trace every stream is moved to
     * the end of a shared time bucket, so counters shown together always come from the same instant.
     */
    function keep<T extends { time: number }>(list: T[], entry: T, exact = false) {
      if (!exact && trace!.sampled) {
        const width = horizon / TRACE_BUCKETS
        entry.time = Math.min(horizon, Math.ceil(entry.time / width) * width)
      }
      let last = list.at(-1)
      while (exact && last && last.time > entry.time) { list.pop(); last = list.at(-1) }
      if (last && last.time === entry.time) list[list.length - 1] = entry
      else list.push(entry)
    }
    function snapshot(final = false) {
      if (!trace) return
      if (trace.series.length > TRACE_DENSE) trace.sampled = true
      for (let f = 0; f < facilities.length; f++) {
        const next: FacilitySnapshot = { time, reception: used[f * SLOTS], shelter: used[f * SLOTS + SHELTER], care1: used[f * SLOTS + CARE1],
          care2: used[f * SLOTS + CARE2], triageQueue: size(triage[f].queue) + triage[f].busy, pendingCare1: size(pending[f][CARE1]),
          pendingCare2: size(pending[f][CARE2]), pendingShelter: size(pending[f][SHELTER]) }
        const list = trace.facilities[f].snapshots
        const last = list.at(-1)
        if (!final && last && (Object.keys(next) as (keyof FacilitySnapshot)[]).every(key => key === 'time' || last[key] === next[key])) continue
        keep(list, next, final)
      }
      keep(trace.series, { time, values: values() }, final)
      keep(trace.states, { time, values: counts.slice() }, final)
      keep(trace.blocked, { time, people: blockedNow }, final)
      if (final) {
        siteStates.forEach((site, s) => keep(trace.sites[s].snapshots, { ...site, time }, true))
        keep(trace.deliveries, { time, delivered: cumulative.safe }, true)
      }
    }

    for (const at of changes) events.push({ time: at, rank: 1, order: sequence++, data: { kind: WAKE_EVENT, facility: -1, ids: [], slot: 0 } })
    let termination: 'complete' | 'horizon' | 'no-feasible-assignment' = 'complete'
    while (true) {
      // Finish all events at this instant (aircraft in fleet order first) before dispatching again.
      while (events.next && events.next.time === time) {
        const event = events.pop()
        if (event.data) { timer(event.data); serveLocal() }
        else finishActivity(event.order)
      }
      serveAbstract()
      if (time < horizon && cumulative.complete < total) {
        while (assign()) { /* Greedy reservations prevent duplicate assignment. */ }
      }
      if (events.next?.time === time) continue
      if (operationEnd === null && cumulative.complete === total && !active && !inFlightAbstract) operationEnd = time
      blockedNow = operationEnd === null ? measureBlocked() : new Array<number>(REASONS.length).fill(0)
      const queued = anyoneQueued()
      if (queued) for (let f = 0; f < facilities.length; f++) queuePeak[f] = Math.max(queuePeak[f], facilityQueue(f))
      snapshot()
      const next = events.next?.time ?? Infinity
      const end = Math.min(next, horizon)
      if (operationEnd === null) {
        if (next !== Infinity) {
          for (let r = 0; r < REASONS.length; r++) blocked[r] += blockedNow[r] * (end - time)
          if (queued) for (let f = 0; f < facilities.length; f++) queueMinutes[f] += facilityQueue(f) * (end - time)
        }
      }
      if (next === Infinity) {
        // Demand that appears after the horizon was cut off by it, not found infeasible.
        const late = releases.some((at, s) => at > horizon && sites[s].people > 0)
        termination = cumulative.complete === total ? 'complete' : time >= horizon || late ? 'horizon' : 'no-feasible-assignment'
        break
      }
      if (next > horizon) {
        // After the operation is over, only discharges remain; they do not censor it.
        if (operationEnd === null) { time = horizon; termination = 'horizon' }
        break
      }
      sample(next)
      time = next
    }
    // Aircraft still holding at the cutoff.
    for (let a = 0; a < aircraft.length; a++) if (aircraft[a].job?.waitFrom != null) endWait(a)
    const elapsed = operationEnd ?? time
    if (termination === 'no-feasible-assignment') {
      // Nothing further can happen, so the remaining demand stays blocked until the horizon.
      const rest = horizon - time
      for (let r = 0; r < REASONS.length; r++) blocked[r] += blockedNow[r] * rest
      for (let f = 0; f < facilities.length; f++) queueMinutes[f] += facilityQueue(f) * rest
    }
    sample(horizon, true)
    if (trace) {
      time = Math.max(time, elapsed)
      // Streams that need no closing entry keep their exact times when nothing was sampled.
      if (trace.sampled) snapshot(true)
      else snapshot()
    }
    return {
      total, delivered: cumulative.safe, unresolved: total - cumulative.safe, incomplete: total - cumulative.complete,
      completionTime, safeTime, elapsed, sorties, termination, sites: siteStates, trace,
      aircraft: aircraft.map(item => ({ id: item.asset.id, role: item.asset.role, sorties: item.sorties, busyMinutes: item.busy,
        utilization: elapsed ? item.busy / elapsed : 0, missions: item.missions, missionMinutes: item.minutes, padWait: item.padWait })),
      activeAircraft: active,
      cumulative, states: counts, refuels, abstractMoved, blocked: Array.from(blocked),
      facilities: facilities.map((facility, f) => ({ id: facility.id, name: facility.name,
        peak: SERVICES.map((_, slot) => peak[f * SLOTS + slot]), occupancy: SERVICES.map((_, slot) => used[f * SLOTS + slot]),
        meanQueue: queueMinutes[f] / horizon, peakQueue: queuePeak[f], pending: facilityQueue(f) })),
      series, safeHist, careHist,
      /** Per rescue origin: people received safe within the threshold, and total minutes from appearance to safety. */
      service: { within, minutes: deliveryMinutes },
      /** Largest absolute inconsistency found in slot accounting; zero in a correct run. */
      accountingError: accountingError(),
    }

    function accountingError() {
      const actual = new Int32Array(used.length)
      for (let id = 0; id < total; id++) if (slotOf[id] >= 0) actual[slotOf[id]]++
      let error = Math.abs(counts.reduce((sum, value) => sum + value, 0) - total)
      for (let slot = 0; slot < used.length; slot++) {
        error += Math.abs(actual[slot] - used[slot]) + Math.max(0, used[slot] + reserved[slot] - limits[slot]) + Math.max(0, -reserved[slot])
      }
      return error
    }
  }
}

export type OperationRun = ReturnType<ReturnType<typeof operationModel>>
export { operationBatch } from './batch'
