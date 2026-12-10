import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { jsonParts } from '../exports'
import { caseStudy } from './caseStudy'
import { operationBatch } from './batch'
import { siteCoverage } from './coverage'
import { applyDemand, generateDemand } from './exposure'
import { cellAreaKm2, cellIndex, cellPoint, classOf, exposure, importHazard, intensityAt, parseBundled } from './hazard'
import type { HazardLayer } from './hazard'
import { operationModel, PERSON_STATES, REASONS } from './operation'
import { traceFrame } from './playback'
import { generateDemo, preset } from './presets'
import { defaultDemand, km, makeLocation, NM_KM, rng, totalPeople } from './scenario'
import type { Location, Scenario } from './scenario'
import { baseOptions, FLEET_FACTORS, measures, scaleFleet, variants } from './study'
import { drawThesis, thesisCorrected } from './thesis'
import { importScenario, scenarioEnvelope } from './validation'

const bundled = parseBundled(JSON.parse(readFileSync(new URL('../../public/data/cascadia-sw-wa.json', import.meta.url), 'utf8')))
const sum = (values: ArrayLike<number>) => Array.from(values).reduce((a, b) => a + b, 0)

const square = (west: number, south: number, size: number) =>
  [[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]
const geojson = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features })
const polygon = (rings: unknown, properties: unknown = {}) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: rings } })

describe('hazard import', () => {
  it('rasterizes polygons with holes, keeps the larger overlap and reads point population', () => {
    const layer = importHazard(geojson([
      polygon([square(0, 0, 1), square(.25, .25, .5)], { depth: 4 }),
      polygon([square(0, 0, .1)], { intensity: 9 }),
      { type: 'Feature', properties: { population: 50 }, geometry: { type: 'Point', coordinates: [.1, .9] } },
    ]), 'test.geojson')
    expect(layer.bounds).toEqual({ south: 0, north: 1, west: 0, east: 1 })
    expect(intensityAt(layer, { lat: .15, lon: .15 })).toBe(4)
    expect(intensityAt(layer, { lat: .05, lon: .05 })).toBe(9)
    expect(intensityAt(layer, { lat: .5, lon: .5 })).toBe(0)
    const affected = layer.intensity.filter(value => value > 0).length / layer.intensity.length
    expect(affected).toBeCloseTo(.75, 2)
    expect(sum(layer.population!)).toBe(50)
  })

  it('reads an ESRI ASCII grid with north in the first row and NoData as unaffected', () => {
    const layer = importHazard('ncols 2\nnrows 2\nxllcorner 10\nyllcorner 50\ncellsize 0.5\nNODATA_value -9999\n1 -9999\n0 2.5\n', 'g.asc')
    expect(layer.bounds).toEqual({ south: 50, north: 51, west: 10, east: 11 })
    expect(Array.from(layer.intensity)).toEqual([1, 0, 0, 2.5])
    expect(intensityAt(layer, { lat: 50.75, lon: 10.25 })).toBe(1)
    expect(intensityAt(layer, { lat: 50.25, lon: 10.75 })).toBe(2.5)
  })

  it.each([
    ['invalid JSON', '{', /valid JSON/],
    ['projected coordinates', geojson([polygon([square(400000, 100, 10)])]), /WGS84/],
    ['a declared projected CRS', JSON.stringify({ type: 'FeatureCollection', crs: { properties: { name: 'EPSG:2927' } }, features: [] }), /WGS84/],
    ['no polygons', geojson([]), /no Polygon/],
    ['a short ASCII grid', 'ncols 2\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 1 1\n', /header implies 4/],
    ['a grid without headers', '1 2 3', /ESRI ASCII/],
  ])('rejects %s', (_label, text, message) => {
    expect(() => importHazard(text as string, 'x')).toThrow(message as RegExp)
  })

  it('rejects broken run-length data in the bundled format', () => {
    const data = { id: 'x', name: 'x', unit: '', bounds: { south: 0, north: 1, west: 0, east: 1 }, rows: 2, cols: 2 }
    expect(() => parseBundled({ ...data, intensity: [1, 3] })).toThrow(/cover/)
    expect(() => parseBundled({ ...data, intensity: [1, 5] })).toThrow(/invalid run/)
    expect(() => parseBundled({ ...data, intensity: [-1, 4] })).toThrow(/invalid run/)
  })
})

describe('geospatial calculations', () => {
  const grid = { bounds: { south: 0, north: 10, west: 0, east: 10 }, rows: 100, cols: 100 }

  it('maps cell centres back to their cell and rejects outside points', () => {
    const layer = { ...grid } as HazardLayer
    for (const index of [0, 99, 100, 4321, 9999]) expect(cellIndex(layer, cellPoint(layer, index))).toBe(index)
    expect(cellIndex(layer, { lat: 10.1, lon: 5 })).toBeNull()
  })

  it('sums cell areas to the spherical area of the bounds', () => {
    const layer = { ...grid } as HazardLayer
    const area = sum(Array.from({ length: 100 }, (_, row) => cellAreaKm2(layer, row))) * 100
    const radius = 6371.0088, rad = Math.PI / 180
    expect(area).toBeCloseTo(radius * radius * 10 * rad * Math.sin(10 * rad), 3)
  })

  it('classifies intensity at the thresholds and totals exposure by class', () => {
    expect([0, 1, 3, 5.9, 6, 15].map(value => classOf(value, [3, 6, 15]))).toEqual([-1, 0, 1, 1, 2, 3])
    const result = exposure(bundled, [3, 6, 15])
    expect(sum(result.cells)).toBe(bundled.intensity.filter(value => value > 0).length)
    expect(sum(result.residents)).toBeGreaterThan(31_000)
    expect(sum(result.residents)).toBeLessThan(32_000)
  })
})

describe('bundled Cascadia dataset and case study', () => {
  it('has the documented grid, population, arrivals and provenance', () => {
    expect([bundled.rows, bundled.cols]).toEqual([456, 368])
    expect(sum(bundled.population!)).toBeGreaterThan(47_000)
    expect(bundled.intensity.every(value => value >= 0 && value <= 60 && Number.isInteger(value))).toBe(true)
    expect(bundled.arrivals).toHaveLength(4)
    expect(Object.keys(bundled.provenance).length).toBeGreaterThan(3)
  })

  const { scenario, generated } = caseStudy(bundled)

  it('places every facility and base on dry land according to the layer', () => {
    for (const item of scenario.locations.filter(item => item.kind !== 'rescue')) expect([item.id, intensityAt(bundled, item)]).toEqual([item.id, 0])
  })

  it('survives export and import unchanged', () => {
    const again = importScenario(JSON.stringify(scenarioEnvelope(scenario)))
    expect(again.locations).toEqual(scenario.locations)
    expect(again.hazard).toEqual(scenario.hazard)
  })

  it('conserves people through the full engine for every variant and both policies', () => {
    expect(totalPeople(scenario)).toBe(generated.people)
    for (const variant of variants(scenario, [.5, 2], ['', 'b5'])) {
      const model = operationModel(variant.scenario)
      for (const policy of ['earliest', 'random'] as const) {
        const result = model(policy, 0, false)
        expect(result.accountingError).toBe(0)
        expect(result.total).toBe(generated.people)
        expect(sum(result.states)).toBe(generated.people)
        expect(Math.min(...result.states)).toBeGreaterThanOrEqual(0)
      }
    }
  })

  it('reports reach per cluster that is at least the finite-fleet service in aggregate', () => {
    const reach = siteCoverage(scenario, 'earliest', 50)
    expect(reach).toHaveLength(generated.locations.length)
    const people = new Map(generated.locations.map(item => [item.id, item.people]))
    const reachShare = sum(reach.map(site => site.within * people.get(site.id)!)) / generated.people
    const service = measures(operationBatch(scenario, ['earliest'], 5)[0], scenario.settings.horizon).withinShare
    expect(reachShare).toBeGreaterThan(service)
    expect(siteCoverage(scenario, 'earliest', 50)).toEqual(reach)
  })

  it('serializes in pieces exactly as JSON.stringify does', () => {
    const value = { scenario, bands: [new Float64Array([1, NaN, 2])], nothing: null, skipped: undefined, list: [undefined, 'ä"', -0] }
    const plain = JSON.stringify(value, (_key, entry) => ArrayBuffer.isView(entry) ? Array.from(entry as Float64Array) : entry)
    for (const depth of [1, 3, 12]) expect(jsonParts(value, [], depth).join('')).toBe(plain)
  })
})

describe('synthetic demand', () => {
  const settings = preset('finland')
  const assumptions = defaultDemand()

  it('is reproducible for a seed and changes with it', () => {
    const first = generateDemand(bundled, assumptions, 42, 'hh60')
    expect(generateDemand(bundled, assumptions, 42, 'hh60')).toEqual(first)
    const other = generateDemand(bundled, assumptions, 43, 'hh60')
    expect(other.people).toBe(first.people)
    expect(other.locations.map(item => [item.lat, item.lon])).not.toEqual(first.locations.map(item => [item.lat, item.lon]))
  })

  it('takes the total from residents times rescue shares and conserves it over clusters and classes', () => {
    const result = generateDemand(bundled, assumptions, 1, 'hh60')
    const residents = exposure(bundled, assumptions.thresholds).residents
    expect(result.people).toBe(Math.round(sum(residents.map((value, k) => value * assumptions.rescueShare[k]))))
    expect(sum(result.locations.map(item => item.people))).toBe(result.people)
    for (const site of result.sites) expect(sum(site.classes)).toBe(site.people)
    for (const item of result.locations) {
      expect(item.demand!.medical).toBeGreaterThanOrEqual(Math.min(...assumptions.medical) - 1e-9)
      expect(item.demand!.medical).toBeLessThanOrEqual(Math.max(...assumptions.medical) + 1e-9)
    }
  })

  it('releases demand at the nearest published wave arrival plus the access delay', () => {
    const result = generateDemand(bundled, { ...assumptions, accessDelayMinutes: 7 }, 1, 'hh60')
    const allowed = bundled.arrivals!.map(item => item.minutes + 7)
    for (const item of result.locations) expect(allowed).toContain(item.releaseMinutes)
    for (const item of generateDemand(bundled, { ...assumptions, release: 'start' }, 1, 'hh60').locations) expect(item.releaseMinutes).toBeUndefined()
  })

  it('uses the requested total with area weighting and needs no population', () => {
    const layer = importHazard(geojson([polygon([square(0, 0, .5)])]), 'a.geojson')
    expect(() => generateDemand(layer, assumptions, 1, 'hh60')).toThrow(/population/)
    const result = generateDemand(layer, { ...assumptions, weighting: 'area', areaPeople: 321, sites: 5, release: 'start' }, 1, 'hh60')
    expect(result.people).toBe(321)
    expect(result.locations).toHaveLength(5)
  })

  it('replaces only the rescue origins', () => {
    const { scenario } = applyDemand(settings, bundled, assumptions)
    expect(scenario.locations.filter(item => item.kind !== 'rescue')).toEqual(settings.locations.filter(item => item.kind !== 'rescue'))
    expect(scenario.locations.filter(item => item.kind === 'rescue').every(item => item.id.startsWith('hz-'))).toBe(true)
  })
})

const AT = { lat: 61.5, lon: 23.8 }
const here = (id: string, kind: Location['kind'], fields: Partial<Location> = {}, east = 0) =>
  makeLocation(id, id, kind, AT.lat, AT.lon + east, fields)
/** One aircraft, one origin and one reception site, no randomness in flight times. */
function small(origin: Partial<Location> = {}, reception: Partial<Location> = {}): Scenario {
  const scenario = preset('finland')
  scenario.locations = [
    here('b', 'base', { aircraft: 1, refuel: true }),
    here('r', 'rescue', { people: 4, ...origin }, .05),
    here('d', 'destination', { services: ['reception'], ...reception }, .1),
  ]
  Object.assign(scenario.settings, { speedMin: 1, speedMax: 1, delayMin: 0, delayMax: 0, horizon: 600 })
  Object.assign(scenario.medical, { medical: 0 })
  return scenario
}
const run = (scenario: Scenario) => operationModel(scenario)('earliest', 0, true)

describe('timed demand and facility availability', () => {
  it('assigns no aircraft before demand appears and counts service from that moment', () => {
    const result = run(small({ releaseMinutes: 100 }))
    expect(result.trace!.aircraft[0].segments[0].start).toBe(100)
    expect(result.safeTime!).toBeGreaterThan(100)
    expect(result.cumulative.safe).toBe(4)
    const immediate = run(small())
    expect(result.safeTime! - 100).toBeCloseTo(immediate.safeTime!, 8)
  })

  it('waits for a facility to open and stops new assignments once it closes', () => {
    const opens = run(small({}, { opensMinutes: 90 }))
    expect(opens.cumulative.safe).toBe(4)
    expect(opens.trace!.aircraft[0].segments[0].start).toBe(90)
    const closed = run(small({ releaseMinutes: 100 }, { closesMinutes: 50 }))
    expect(closed.cumulative.safe).toBe(0)
    expect(closed.states[PERSON_STATES.indexOf('waiting')]).toBe(4)
    expect(closed.accountingError).toBe(0)
  })

  it('shows unreleased demand as waiting in playback without any flight', () => {
    const result = run(small({ releaseMinutes: 100 }))
    const frame = traceFrame(result, 99)
    expect(frame.sites[0].waiting).toBe(4)
    expect(frame.aircraft[0].state).toBe('available')
    expect(traceFrame(result, 600).delivered).toBe(4)
    expect(traceFrame(result, 600).completed.primary).toBeGreaterThan(0)
  })
})

describe('study variants', () => {
  const { scenario } = caseStudy(bundled)

  it('scales aircraft groups without removing any', () => {
    expect(FLEET_FACTORS).toContain(1)
    expect(scaleFleet(scenario, .1).locations.filter(item => item.kind === 'base').every(item => item.aircraft >= 1)).toBe(true)
    expect(scaleFleet(scenario, 1)).toEqual(scenario)
  })

  it('offers removal of each active base and activation of the inactive one', () => {
    expect(baseOptions(scenario).map(option => option.id)).toEqual(['', 'b5', 'b1', 'b2', 'b3', 'b4'])
    const [current, forward] = variants(scenario, [1], ['', 'b5'])
    expect(forward.aircraft).toBe(current.aircraft + 3)
    expect(scenario.locations.find(item => item.id === 'b5')!.available).toBe(false)
  })

  it('measures shares of demand', () => {
    const result = measures(operationBatch(scenario, ['earliest'], 3)[0], scenario.settings.horizon)
    expect(result.demand).toBe(totalPeople(scenario))
    for (const share of [result.safeShare, result.withinShare, result.completeShare]) {
      expect(share).toBeGreaterThanOrEqual(0)
      expect(share).toBeLessThanOrEqual(1)
    }
    expect(result.withinShare).toBeLessThanOrEqual(result.safeShare)
  })
})

describe('review regressions', () => {
  it('takes the fastest feasible itinerary in the corrected thesis baseline', () => {
    const scenario = preset('finland')
    const bases = scenario.locations.filter(item => item.kind === 'base')
    const profile = { ...scenario.profiles[0], rangeNm: 90 }
    const random = rng(5)
    const nm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => km(a, b) / NM_KM
    for (let i = 0; i < 300; i++) {
      const point = { lat: 60.5 + random() * 3, lon: 22 + random() * 5 }
      const draw = drawThesis(random, bases, 1, 1, 0, 0)
      const from = bases[draw.origin], to = bases[draw.target]
      const stops = [undefined, ...bases.filter(base => base.refuel)]
      let best = Infinity
      for (const a of stops) for (const b of stops) {
        const start = draw.fuel * profile.rangeNm
        if (a ? nm(from, a) > start || nm(a, point) > profile.rangeNm : nm(from, point) > start) continue
        const left = a ? profile.rangeNm - nm(a, point) : start - nm(from, point)
        if (b ? nm(point, b) > left || nm(b, to) > profile.rangeNm : nm(point, to) > left) continue
        const distance = (a ? nm(from, a) + nm(a, point) : nm(from, point)) + (b ? nm(point, b) + nm(b, to) : nm(point, to))
        best = Math.min(best, distance / profile.knots * 60 + (a ? profile.refuel : 0) + (b ? profile.refuel : 0))
      }
      const result = thesisCorrected(point, bases, profile, draw)
      if (best === Infinity) expect(result).toBeNull()
      else expect(result!.total).toBeCloseTo(best, 8)
    }
  })

  it('records a wait for a full local ward as a full destination', () => {
    const scenario = small({}, { services: ['reception', 'care1'], capacity: { care1: 1 } })
    Object.assign(scenario.medical, { medical: 1, higher: 0, escalate: 0, care1Minutes: 500 })
    const result = run(scenario)
    expect(result.blocked[REASONS.indexOf('destination-full')]).toBeGreaterThan(0)
    expect(result.accountingError).toBe(0)
  })
})

describe('independent review regressions', () => {
  it('rejects polygons that would cost too much to rasterize', () => {
    const zigzag = Array.from({ length: 20_001 }, (_, i) => [i / 20_000, i % 2])
    zigzag.push([0, 0])
    expect(() => importHazard(geojson([polygon([zigzag])]), 'z')).toThrow(/too detailed/)
    expect(() => importHazard(geojson(Array.from({ length: 400 }, () => polygon([square(0, 0, 1)]))), 'o')).toThrow(/too detailed/)
  })

  it('identifies imports by content', () => {
    const one = geojson([polygon([square(0, 0, 1)])]), two = geojson([polygon([square(0, 0, 2)])])
    expect(importHazard(one, 'a').id).toBe(importHazard(one, 'b').id)
    expect(importHazard(one, 'a').id).not.toBe(importHazard(two, 'a').id)
  })

  it('reports demand that appears after the horizon as cut off by the horizon', () => {
    const result = run(small({ releaseMinutes: 700 }))
    expect(result.termination).toBe('horizon')
    expect(result.cumulative.safe).toBe(0)
    expect(result.accountingError).toBe(0)
  })

  it('drops hazard provenance when the scenario is regenerated', () => {
    expect(generateDemo(caseStudy(bundled).scenario).hazard).toBeUndefined()
  })
})
