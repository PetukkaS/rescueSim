/**
 * Synthetic rescue demand from a hazard layer. Every rate here is an illustrative assumption: the
 * hazard data say where water is modelled to reach, not who needs rescue or what care they need.
 */
import { cellAreaKm2, cellPoint, classOf, nearestArrival } from './hazard'
import type { HazardLayer } from './hazard'
import { km, LIMITS, makeLocation, rng, seedFor } from './scenario'
import type { DemandAssumptions, Location, Scenario } from './scenario'

export type DemandSite = { people: number; classes: number[]; medical: number; meanKm: number; maxKm: number }
export type GeneratedDemand = {
  locations: Location[]
  sites: DemandSite[]
  people: number
  /** Expected demand per class before rounding. */
  expected: number[]
}

function search(cumulative: Float64Array, value: number) {
  let lo = 0, hi = cumulative.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cumulative[mid] > value) hi = mid
    else lo = mid + 1
  }
  return lo
}

/**
 * 1. Weight each affected cell by residents (or area) times the rescue share of its intensity class.
 * 2. The total is the rounded sum of weights ('population'), or `areaPeople` ('area').
 * 3. Draw seeded pickup points from the weighted cells, kept apart where possible.
 * 4. Draw each person's cell from the weights and assign them to the nearest pickup point.
 */
export function generateDemand(layer: HazardLayer, assumptions: DemandAssumptions, seed: number, profile: string): GeneratedDemand {
  const { thresholds, rescueShare, medical, weighting } = assumptions
  if (weighting === 'population' && !layer.population) throw new Error('This layer has no population data. Use area weighting.')
  const cells: number[] = [], classes: number[] = [], weights: number[] = []
  const expected = new Array<number>(rescueShare.length).fill(0)
  for (let i = 0; i < layer.intensity.length; i++) {
    const k = classOf(layer.intensity[i], thresholds)
    if (k < 0) continue
    const base = weighting === 'population' ? layer.population![i] : cellAreaKm2(layer, Math.floor(i / layer.cols))
    const weight = base * rescueShare[k]
    if (!(weight > 0)) continue
    cells.push(i); classes.push(k); weights.push(weight)
    expected[k] += weight
  }
  const sum = expected.reduce((a, b) => a + b, 0)
  const total = !cells.length ? 0 : weighting === 'population' ? Math.round(sum) : assumptions.areaPeople
  if (weighting === 'area' && sum > 0) for (let k = 0; k < expected.length; k++) expected[k] *= total / sum
  if (total > LIMITS.people) throw new Error('These assumptions give ' + total.toLocaleString('en-US') + ' people; the limit is ' + LIMITS.people.toLocaleString('en-US') + '.')
  if (!total) return { locations: [], sites: [], people: 0, expected }

  const cumulative = new Float64Array(weights.length)
  weights.reduce((running, weight, i) => cumulative[i] = running + weight, 0)
  const random = rng(seedFor(seed, 'hazard-demand', layer.id))
  const draw = () => search(cumulative, random() * cumulative[cumulative.length - 1])

  const wanted = Math.min(assumptions.sites, total, cells.length)
  const anchors: number[] = []
  // Start with a generous separation and relax it until enough distinct pickup points fit.
  let separation = Math.max(...[layer.bounds.north - layer.bounds.south, layer.bounds.east - layer.bounds.west]) * 111 / Math.sqrt(wanted) / 2
  for (let attempts = 0; anchors.length < wanted; attempts++) {
    const candidate = draw()
    const point = cellPoint(layer, cells[candidate])
    if (!anchors.includes(candidate) && anchors.every(anchor => km(point, cellPoint(layer, cells[anchor])) >= separation)) anchors.push(candidate)
    if (attempts % 200 === 199) separation = separation > .05 ? separation * .7 : 0
    if (attempts > 100_000) break
  }
  const points = anchors.map(anchor => cellPoint(layer, cells[anchor]))
  const nearest = new Int32Array(cells.length).fill(-1)
  const sites = points.map(() => ({ people: 0, classes: new Array<number>(rescueShare.length).fill(0), medical: 0, meanKm: 0, maxKm: 0 }))
  for (let person = 0; person < total; person++) {
    const picked = draw()
    const here = cellPoint(layer, cells[picked])
    let at = nearest[picked]
    if (at < 0) {
      let best = Infinity
      points.forEach((point, a) => { const d = km(here, point); if (d < best) { best = d; at = a } })
      nearest[picked] = at
    }
    const site = sites[at], distance = km(here, points[at])
    site.people++
    site.classes[classes[picked]]++
    site.medical += medical[classes[picked]]
    site.meanKm += distance
    site.maxKm = Math.max(site.maxKm, distance)
  }

  const locations: Location[] = [], kept: DemandSite[] = []
  // North to south, then west to east, so names and identifiers read naturally.
  const order = points.map((_, i) => i).sort((a, b) => points[b].lat - points[a].lat || points[a].lon - points[b].lon)
  for (const i of order) {
    const site = sites[i]
    if (!site.people) continue
    site.medical /= site.people
    site.meanKm /= site.people
    const number = String(kept.length + 1).padStart(String(wanted).length, '0')
    const arrival = assumptions.release === 'arrival' ? nearestArrival(layer, points[i]) : undefined
    const release = arrival ? arrival.minutes + assumptions.accessDelayMinutes : 0
    locations.push(makeLocation('hz-' + number, 'Demand cluster ' + number + ' (synthetic)', 'rescue',
      Math.round(points[i].lat * 1e6) / 1e6, Math.round(points[i].lon * 1e6) / 1e6, {
        profile, people: site.people, demand: { medical: Math.round(site.medical * 1e4) / 1e4 },
        ...(release ? { releaseMinutes: release } : {}),
      }))
    kept.push(site)
  }
  return { locations, sites: kept, people: total, expected }
}

/** Replaces the rescue origins of a scenario with demand generated from the layer. Facilities are kept. */
export function applyDemand(scenario: Scenario, layer: HazardLayer, assumptions: DemandAssumptions) {
  const generated = generateDemand(layer, assumptions, scenario.settings.scenarioSeed, scenario.profiles[0].id)
  return {
    generated,
    scenario: { ...scenario, hazard: { layer: layer.id, name: layer.name, assumptions },
      locations: [...scenario.locations.filter(item => item.kind !== 'rescue'), ...generated.locations] } satisfies Scenario,
  }
}
