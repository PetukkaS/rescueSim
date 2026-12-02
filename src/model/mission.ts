import { byId, flightMinutes, hasFuel, km, NM_KM, rng, seedFor } from './scenario'
import type { Location, Point, Profile, Scenario, Policy } from './scenario'

export type State = 'available' | 'preparing' | 'flying' | 'pickup' | 'transport' | 'unloading' | 'refueling'
export type Activity = {
  state: Exclude<State, 'available'>
  from: Point
  to: Point
  minutes: number
  fuelStart: number
  fuelEnd: number
  delay?: boolean
  flight?: boolean
}
export type Plan = { activities: Activity[]; responseIndex: number; pickupIndex: number; evacuationIndex: number; predictedResponse: number }
export type Asset = { id: string; base: Location; profile: Profile }
export type Candidate = { assetIndex: number; siteIndex: number; plan: Plan }

export function fleet(scenario: Scenario): Asset[] {
  return scenario.locations.filter(item => item.kind === 'base').sort(byId).flatMap(base =>
    Array.from({ length: base.aircraft }, (_, i) => ({
      id: base.id + '#' + (i + 1), base, profile: scenario.profiles.find(item => item.id === base.profile)!,
    })))
}

export function planner(scenario: Scenario) {
  const fuelPoints = scenario.locations.filter(hasFuel).sort(byId)
  const destinations = scenario.locations.filter(item => item.kind === 'destination').sort(byId)
  const { speedMin, speedMax, delayMin, delayMax } = scenario.settings
  const meanDelay = (delayMin + delayMax) / 2
  const meanInverseSpeed = speedMin === speedMax ? 1 / speedMin : Math.log1p((speedMax - speedMin) / speedMin) / (speedMax - speedMin)
  const expected = (activities: Activity[]) => activities.reduce((sum, step) =>
    sum + step.minutes * (step.flight ? meanInverseSpeed : 1) + (step.delay ? meanDelay : 0), 0)
  return (origin: Point, pickup: Point, profile: Profile, startingFuel = 1): Plan | undefined => {
    if (!fuelPoints.length || !destinations.length) return
    const range = profile.rangeNm * NM_KM
    const requiredHoverFuel = profile.pickup / flightMinutes(range, profile.knots)
    function flight(from: Point, to: Point, fuel: number, state: 'flying' | 'transport'): Activity | undefined {
      const distance = km(from, to)
      const end = fuel - distance / range
      if (end < profile.reserve - 1e-12) return
      return { from, to, fuelStart: fuel, fuelEnd: Math.max(profile.reserve, end), state, minutes: flightMinutes(distance, profile.knots), flight: true }
    }
    function service(at: Point, fuelStart: number, state: Activity['state'], minutes: number, fuelEnd = fuelStart, delay = false): Activity {
      return { from: at, to: at, state, minutes, fuelStart, fuelEnd, delay }
    }
    function* sections(from: Point, to: Point, fuel: number, state: 'flying' | 'transport') {
      const direct = flight(from, to, fuel, state)
      if (direct) yield [direct]
      for (const stop of fuelPoints) {
        const first = flight(from, stop, fuel, state)
        const second = flight(stop, to, 1, state)
        if (first && second && (first.minutes > 0 || fuel < 1)) {
          yield [first, service(stop, first.fuelEnd, 'refueling', profile.refuel, 1, true), second]
        }
      }
    }

    let best: Plan | undefined
    let bestEvacuation = Infinity
    let bestReady = Infinity
    for (const outbound of sections(origin, pickup, startingFuel, 'flying')) {
      const prep = service(origin, startingFuel, 'preparing', profile.prep, startingFuel, true)
      const prefix = [prep, ...outbound]
      const arrivesAtFuelStop = outbound.length > 1 && outbound.at(-1)!.minutes === 0
      const responseIndex = arrivesAtFuelStop ? 1 : prefix.length - 1
      const response = expected(prefix.slice(0, responseIndex + 1))
      const pickupStart = arrivesAtFuelStop ? expected(prefix) : response
      if (best && response > best.predictedResponse) continue
      const arrivalFuel = outbound.at(-1)!.fuelEnd
      const pickupFuel = arrivalFuel - requiredHoverFuel
      if (pickupFuel < profile.reserve - 1e-12) continue
      const pickupActivity = service(pickup, arrivalFuel, 'pickup', profile.pickup, Math.max(profile.reserve, pickupFuel))
      for (const destination of destinations) {
        for (const transport of sections(pickup, destination, pickupActivity.fuelEnd, 'transport')) {
          const unloadFuel = transport.at(-1)!.fuelEnd
          const unload = service(destination, unloadFuel, 'unloading', profile.unload)
          const delivery = [pickupActivity, ...transport, unload]
          const evacuation = pickupStart + expected(delivery)
          if (best && response === best.predictedResponse && evacuation > bestEvacuation) continue
          for (const safe of fuelPoints) {
            const landing = flight(destination, safe, unloadFuel, 'flying')
            if (!landing) continue
            const turnaround = service(safe, landing.fuelEnd, 'refueling', profile.refuel, 1, true)
            const ready = evacuation + expected([landing, turnaround])
            if (best && response === best.predictedResponse && evacuation === bestEvacuation && ready >= bestReady) continue
            best = { activities: [...prefix, ...delivery, landing, turnaround], responseIndex,
              pickupIndex: prefix.length, evacuationIndex: prefix.length + delivery.length - 1, predictedResponse: response }
            bestEvacuation = evacuation
            bestReady = ready
          }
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
