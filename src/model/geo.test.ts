import { describe, expect, it } from 'vitest'
import { bearing, cellAreaKm2, centroid, crossesCircle, destination, distanceKm, EARTH_RADIUS_KM, groundSpeed, inPolygon, interpolate, lonDiff, polygonAreaKm2, Projection, wrapLon } from './geo'

describe('geodesy', () => {
  it('measures quarter great circles exactly', () => {
    expect(distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 90 })).toBeCloseTo(EARTH_RADIUS_KM * Math.PI / 2, 6)
    expect(distanceKm({ lat: 0, lon: 0 }, { lat: 90, lon: 0 })).toBeCloseTo(EARTH_RADIUS_KM * Math.PI / 2, 6)
  })
  it('handles the antimeridian and longitude wrapping', () => {
    expect(distanceKm({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 })).toBeCloseTo(EARTH_RADIUS_KM * Math.PI / 180, 4)
    expect(wrapLon(190)).toBeCloseTo(-170); expect(wrapLon(-190)).toBeCloseTo(170); expect(wrapLon(180)).toBeCloseTo(-180); expect(lonDiff(179, -179)).toBeCloseTo(2)
    const mid = interpolate({ lat: 0, lon: 179 }, { lat: 0, lon: -179 }, .5)
    expect(Math.abs(Math.abs(mid.lon) - 180)).toBeLessThan(1e-6)
  })
  it('round-trips destination and bearing', () => {
    const a = { lat: 60.17, lon: 24.94 }
    const b = destination(a, 123, 250)
    expect(distanceKm(a, b)).toBeCloseTo(250, 6)
    expect(bearing(a, b)).toBeCloseTo(123, 4)
  })
  it('gives helsinki to tallinn about 80 km', () => {
    const d = distanceKm({ lat: 60.1699, lon: 24.9384 }, { lat: 59.437, lon: 24.7536 })
    expect(d).toBeGreaterThan(78); expect(d).toBeLessThan(86)
  })
  it('does not assume equal lat-lon cells have equal area', () => {
    const equator = cellAreaKm2(0, 1, 1), north = cellAreaKm2(60, 61, 1)
    expect(equator).toBeCloseTo(12364, -1)
    expect(north / equator).toBeCloseTo((Math.sin(61 * Math.PI / 180) - Math.sin(60 * Math.PI / 180)) / Math.sin(Math.PI / 180), 10)
    // Whole sphere: sum of latitude bands over 360 degrees equals 4 pi R^2.
    let total = 0
    for (let lat = -90; lat < 90; lat++) total += cellAreaKm2(lat, lat + 1, 360)
    expect(total).toBeCloseTo(4 * Math.PI * EARTH_RADIUS_KM ** 2, -2)
  })
  it('centroid works across the antimeridian', () => {
    const c = centroid([{ lat: 0, lon: 179 }, { lat: 0, lon: -179 }])
    expect(Math.abs(Math.abs(c.lon) - 180)).toBeLessThan(1e-6)
  })
})

describe('projection', () => {
  it('is exact in distance from the centre and round-trips', () => {
    const projection = new Projection({ lat: 62, lon: 25 })
    for (const p of [{ lat: 65, lon: 30 }, { lat: 59.5, lon: 20 }, { lat: 70, lon: 28 }]) {
      const xy = projection.project(p)
      expect(Math.hypot(xy.x, xy.y)).toBeCloseTo(distanceKm({ lat: 62, lon: 25 }, p), 6)
      const back = projection.unproject(xy)
      expect(back.lat).toBeCloseTo(p.lat, 8); expect(back.lon).toBeCloseTo(p.lon, 8)
    }
  })
  it('has small area distortion over a regional extent and works near the pole', () => {
    const projection = new Projection({ lat: 66, lon: 25 })
    const a = projection.unproject({ x: 100, y: 100 }), b = projection.unproject({ x: 101, y: 100 }), c = projection.unproject({ x: 100, y: 101 })
    const dx = distanceKm(a, b), dy = distanceKm(a, c)
    expect(dx * dy).toBeGreaterThan(.98); expect(dx * dy).toBeLessThan(1.02)
    const polar = new Projection({ lat: 89, lon: 0 })
    const p = polar.project({ lat: 89.5, lon: 170 })
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
  })
  it('polygon helpers', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
    expect(polygonAreaKm2(square)).toBe(100)
    expect(inPolygon({ x: 5, y: 5 }, square)).toBe(true); expect(inPolygon({ x: 15, y: 5 }, square)).toBe(false)
    expect(crossesCircle({ lat: 60, lon: 24 }, { lat: 60, lon: 26 }, { lat: 60.05, lon: 25 }, 10)).toBe(true)
    expect(crossesCircle({ lat: 60, lon: 24 }, { lat: 60, lon: 26 }, { lat: 61, lon: 25 }, 10)).toBe(false)
  })
})

describe('wind triangle', () => {
  it('headwind, tailwind and crosswind', () => {
    expect(groundSpeed(100, 0, 0, 20)).toBeCloseTo(80)      // wind from the north, flying north
    expect(groundSpeed(100, 0, 180, 20)).toBeCloseTo(120)   // tailwind
    expect(groundSpeed(100, 0, 90, 20)).toBeCloseTo(Math.sqrt(100 ** 2 - 20 ** 2), 6)
    expect(groundSpeed(100, 90, 90, 0)).toBe(100)
    expect(groundSpeed(50, 0, 90, 60)).toBe(0)
  })
})
