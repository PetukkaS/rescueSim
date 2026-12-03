import { byId, flightMinutes, hasFuel, isAvailable, km, NM_KM, provides, rng, seedFor, unitsOf } from './scenario'
import type { Location, Point, Profile, Role, Scenario, Policy } from './scenario'

export type State = 'available' | 'preparing' | 'flying' | 'pickup' | 'transport' | 'unloading' | 'refueling' | 'waiting'
export type Activity = {
  state: Exclude<State, 'available' | 'waiting'>
  from: Point
  to: Point
  minutes: number
  fuelStart: number
  fuelEnd: number
  delay?: boolean
  flight?: boolean
}
export type Plan = {
  activities: Activity[]; responseIndex: number; pickupIndex: number; evacuationIndex: number
  predictedResponse: number; predictedEvacuation: number; predictedReady: number; destination: Location
}
export type Asset = { id: string; base: Location; profile: Profile; role: Role }
export type Candidate = { assetIndex: number; siteIndex: number; plan: { predictedResponse: number } }

export function fleet(scenario: Scenario): Asset[] {
  return scenario.locations.filter(item => item.kind === 'base' && isAvailable(item)).sort(byId).flatMap(base => {
    let number = 0
    return unitsOf(base).flatMap(unit => {
      const profile = scenario.profiles.find(item => item.id === unit.profile)!
      return Array.from({ length: unit.count }, () => ({ id: base.id + '#' + ++number, base, profile, role: unit.role }))
    })
  })
}

/** Lexicographic order of predicted pickup arrival, delivery and aircraft-ready time. */
export const comparePlans = (a: Plan, b: Plan) => a.predictedResponse - b.predictedResponse ||
  a.predictedEvacuation - b.predictedEvacuation || a.predictedReady - b.predictedReady

export type PlanOptions = { loadMinutes?: number; hover?: boolean }

export function planner(scenario: Scenario) {
  const fuelPoints = scenario.locations.filter(hasFuel).sort(byId)
  const receptions = scenario.locations.filter(item => provides(item, 'reception')).sort(byId)
  const { speedMin, speedMax, delayMin, delayMax } = scenario.settings
  const meanDelay = (delayMin + delayMax) / 2
  const meanInverseSpeed = speedMin === speedMax ? 1 / speedMin : Math.log1p((speedMax - speedMin) / speedMin) / (speedMax - speedMin)
  const expected = (activities: Activity[]) => activities.reduce((sum, step) =>
    sum + step.minutes * (step.flight ? meanInverseSpeed : 1) + (step.delay ? meanDelay : 0), 0)

  // Geometry that depends only on facilities is reused across every route.
  const nearestFuel = new Map<Location, { stop: Location; distance: number } | null>()
  function nearest(from: Location) {
    let result = nearestFuel.get(from)
    if (result === undefined) {
      result = null
      for (const stop of fuelPoints) {
        const distance = km(from, stop)
        if (!result || distance < result.distance) result = { stop, distance }
      }
      nearestFuel.set(from, result)
    }
    return result
  }
  const fromFuel = new Map<Location, number[]>()
  function stopDistances(to: Location) {
    let result = fromFuel.get(to)
    if (!result) fromFuel.set(to, result = fuelPoints.map(stop => km(stop, to)))
    return result
  }

  return (origin: Point, pickup: Point, profile: Profile, startingFuel = 1,
    destinations: readonly Location[] = receptions, options: PlanOptions = {}): Plan | undefined => {
    if (!fuelPoints.length || !destinations.length) return
    const range = profile.rangeNm * NM_KM
    const loadMinutes = options.loadMinutes ?? profile.pickup
    const requiredHoverFuel = options.hover === false ? 0 : loadMinutes / flightMinutes(range, profile.knots)
    function flight(from: Point, to: Point, distance: number, fuel: number, state: 'flying' | 'transport'): Activity | undefined {
      const end = fuel - distance / range
      if (end < profile.reserve - 1e-12) return
      return { from, to, fuelStart: fuel, fuelEnd: Math.max(profile.reserve, end), state, minutes: flightMinutes(distance, profile.knots), flight: true }
    }
    function service(at: Point, fuelStart: number, state: Activity['state'], minutes: number, fuelEnd = fuelStart, delay = false): Activity {
      return { from: at, to: at, state, minutes, fuelStart, fuelEnd, delay }
    }
    /** Direct flight, then one intermediate refuel at each fuel point. */
    function sections(from: Point, to: Point, direct: number, toStop: number[], onward: number[], fuel: number, state: 'flying' | 'transport') {
      const result: Activity[][] = []
      const only = flight(from, to, direct, fuel, state)
      if (only) result.push([only])
      for (let i = 0; i < fuelPoints.length; i++) {
        const stop = fuelPoints[i]
        const first = flight(from, stop, toStop[i], fuel, state)
        if (!first || !(first.minutes > 0 || fuel < 1)) continue
        const second = flight(stop, to, onward[i], 1, state)
        if (second) result.push([first, service(stop, first.fuelEnd, 'refueling', profile.refuel, 1, true), second])
      }
      return result
    }

    const pickupToStop = fuelPoints.map(stop => km(pickup, stop))
    // Drop destinations that no aircraft state could serve, even with a full tank, before the search
    // over outbound options: it cannot change a result and avoids work quadratic in fuel points.
    const usable = range * (1 - profile.reserve + 1e-9)
    const legs = destinations.map(destination => ({ destination, direct: km(pickup, destination), onward: stopDistances(destination), landing: nearest(destination)! }))
      .filter(leg => leg.landing.distance <= usable &&
        (leg.direct <= usable || leg.onward.some((distance, i) => distance <= usable && pickupToStop[i] <= usable)))
    if (!legs.length) return
    const outbounds = sections(origin, pickup, km(origin, pickup), fuelPoints.map(stop => km(origin, stop)),
      fuelPoints.map(stop => km(stop, pickup)), startingFuel, 'flying')

    let best: Plan | undefined
    for (const outbound of outbounds) {
      const prep = service(origin, startingFuel, 'preparing', profile.prep, startingFuel, true)
      const prefix = [prep, ...outbound]
      const arrivesAtFuelStop = outbound.length > 1 && outbound.at(-1)!.minutes === 0
      const responseIndex = arrivesAtFuelStop ? 1 : prefix.length - 1
      const response = expected(prefix.slice(0, responseIndex + 1))
      if (best && response > best.predictedResponse) continue
      const pickupStart = arrivesAtFuelStop ? expected(prefix) : response
      const arrivalFuel = outbound.at(-1)!.fuelEnd
      const pickupFuel = arrivalFuel - requiredHoverFuel
      if (pickupFuel < profile.reserve - 1e-12) continue
      const pickupActivity = service(pickup, arrivalFuel, 'pickup', loadMinutes, Math.max(profile.reserve, pickupFuel))
      for (const leg of legs) {
        const { destination } = leg
        for (const transport of sections(pickup, destination, leg.direct, pickupToStop, leg.onward, pickupActivity.fuelEnd, 'transport')) {
          const unloadFuel = transport.at(-1)!.fuelEnd
          const unload = service(destination, unloadFuel, 'unloading', destination.unloadMinutes ?? profile.unload)
          const delivery = [pickupActivity, ...transport, unload]
          const evacuation = pickupStart + expected(delivery)
          if (best && response === best.predictedResponse && evacuation > best.predictedEvacuation) continue
          // The nearest fuel point is both the most reachable and the earliest-ready landing.
          const landing = flight(destination, leg.landing.stop, leg.landing.distance, unloadFuel, 'flying')
          if (!landing) continue
          const turnaround = service(leg.landing.stop, landing.fuelEnd, 'refueling', profile.refuel, 1, true)
          const ready = evacuation + expected([landing, turnaround])
          if (best && response === best.predictedResponse && evacuation === best.predictedEvacuation && ready >= best.predictedReady) continue
          best = { activities: [...prefix, ...delivery, landing, turnaround], responseIndex, destination,
            pickupIndex: prefix.length, evacuationIndex: prefix.length + delivery.length - 1,
            predictedResponse: response, predictedEvacuation: evacuation, predictedReady: ready }
        }
      }
    }
    return best
  }
}

export function dispatch<T extends Candidate>(candidates: T[], policy: Policy, random: () => number): T | undefined {
  if (!candidates.length) return
  if (policy === 'random') return candidates[Math.floor(random() * candidates.length)]
  // Callers enumerate in stable aircraft/site ID order.
  return candidates.reduce((best, item) => item.plan.predictedResponse < best.plan.predictedResponse ? item : best)
}

export function sortie(scenario: Scenario, trialSeed: number, asset: string, sequence: number) {
  const { speedMin, speedMax, delayMin, delayMax } = scenario.settings
  const random = rng(seedFor(trialSeed, 'sortie', asset, sequence))
  const speed = speedMin + (speedMax - speedMin) * random()
  const delay = delayMin + Math.floor(random() * (delayMax - delayMin + 1))
  return (step: Activity) => step.minutes / (step.flight ? speed : 1) + (step.delay ? delay : 0)
}
