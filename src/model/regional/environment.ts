/**
 * Synthetic environment model with an interface that real datasets can implement later.
 *
 * Everything here is a documented simplification. Winds, visibility, ceilings and currents are user-configured
 * values (optionally varying in time by keyframes and in space by linear gradients and circular zones). Daylight
 * comes from a low-precision solar-elevation formula. The icing flag is a simple temperature and cloud rule, not
 * an aerodynamic icing model. Exclusion zones stand in for terrain and airspace restrictions; routes crossing one
 * are rejected, never re-routed.
 */
import type { Point } from '../scenario'
import { lonDiff, Projection, segmentDistance } from '../geo'

export interface Weather {
  /** Direction the wind blows FROM, degrees. */
  windFromDeg: number
  windKnots: number
  visibilityKm: number
  temperatureC: number
  ceilingFt: number
  seaState: number
  /** Direction the water flows TOWARD, degrees. */
  currentToDeg: number
  currentKnots: number
}
export type WeatherKey = keyof Weather

export interface Zone { id: string; name: string; lat: number; lon: number; radiusKm: number; fromMinute?: number; toMinute?: number; patch: Partial<Weather> }
export interface Exclusion { id: string; name: string; lat: number; lon: number; radiusKm: number; reason: 'terrain' | 'airspace' | 'other' }
export interface Gradient { field: WeatherKey; perKmNorth: number; perKmEast: number }

export interface EnvironmentConfig {
  /** UTC instant of simulation minute 0, ISO 8601. */
  epoch: string
  base: Weather
  keyframes?: { minute: number; patch: Partial<Weather> }[]
  gradients?: Gradient[]
  zones?: Zone[]
  exclusions?: Exclusion[]
  /** Reference point for gradients. */
  origin?: Point
}

/** Interface for current and future (historical or forecast) datasets. */
export interface EnvironmentProvider {
  /** True when conditions never vary in space or time (route caches can be keyed once). */
  readonly constant: boolean
  weather(point: Point, minute: number): Weather
  /** 0 = night, 1 = full daylight, smooth through civil twilight. */
  daylight(point: Point, minute: number): number
  icing(weather: Weather): boolean
  blocked(a: Point, b: Point): Exclusion | undefined
  /** Minutes (ascending) at which conditions change enough that waiting dispatch should be reconsidered. */
  changeMinutes(horizon: number): number[]
}

export const calmWeather = (): Weather => ({ windFromDeg: 270, windKnots: 0, visibilityKm: 20, temperatureC: 10, ceilingFt: 5000, seaState: 2, currentToDeg: 0, currentKnots: 0 })

const angular = new Set<WeatherKey>(['windFromDeg', 'currentToDeg'])
function lerp(key: WeatherKey, a: number, b: number, f: number) {
  if (angular.has(key)) return ((a + lonDiff(a, b) * f) % 360 + 360) % 360
  return a + (b - a) * f
}

export function dayOfYear(date: Date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0)
  return (date.getTime() - start) / 86_400_000
}
/** Solar elevation in degrees (low-precision; error under about 1 degree, ample for a day/night rule). */
export function solarElevation(point: Point, instant: Date) {
  const rad = Math.PI / 180
  const n = dayOfYear(instant)
  const gamma = 2 * Math.PI / 365 * (n - 1 + (instant.getUTCHours() - 12) / 24)
  const declination = .006918 - .399912 * Math.cos(gamma) + .070257 * Math.sin(gamma) - .006758 * Math.cos(2 * gamma) + .000907 * Math.sin(2 * gamma)
  const equation = 229.18 * (.000075 + .001868 * Math.cos(gamma) - .032077 * Math.sin(gamma) - .014615 * Math.cos(2 * gamma) - .040849 * Math.sin(2 * gamma))
  const minutes = instant.getUTCHours() * 60 + instant.getUTCMinutes() + instant.getUTCSeconds() / 60
  const solarTime = minutes + equation + 4 * point.lon
  const hourAngle = (solarTime / 4 - 180) * rad
  const sine = Math.sin(point.lat * rad) * Math.sin(declination) + Math.cos(point.lat * rad) * Math.cos(declination) * Math.cos(hourAngle)
  return Math.asin(Math.max(-1, Math.min(1, sine))) / rad
}

export function makeEnvironment(config: EnvironmentConfig): EnvironmentProvider {
  const epoch = Date.parse(config.epoch)
  const keys = [...(config.keyframes ?? [])].sort((a, b) => a.minute - b.minute)
  const origin = config.origin
  const exclusions = (config.exclusions ?? []).map(zone => ({ zone, projection: new Projection(zone) }))
  const constant = !keys.length && !(config.gradients?.length) && !(config.zones?.length)
  const frozen: Weather = Object.freeze({ ...config.base })
  /** Keyframes are absolute values. The base is held before a field's first keyframe, values interpolate linearly between keyframes and the last one is held. */
  function timed(minute: number): Weather {
    const result = { ...config.base }
    const fields = new Set<WeatherKey>(keys.flatMap(key => Object.keys(key.patch) as WeatherKey[]))
    for (const field of fields) {
      const frames = keys.filter(key => key.patch[field] !== undefined).map(key => ({ minute: key.minute, value: key.patch[field]! }))
      if (minute <= frames[0].minute) { result[field] = config.base[field]; continue }
      let value = frames[frames.length - 1].value
      for (let i = 1; i < frames.length; i++) {
        if (minute < frames[i].minute) { value = lerp(field, frames[i - 1].value, frames[i].value, (minute - frames[i - 1].minute) / (frames[i].minute - frames[i - 1].minute)); break }
      }
      result[field] = value
    }
    return result
  }
  return {
    constant,
    weather(point, minute) {
      if (constant) return frozen
      const weather = timed(minute)
      if (origin) for (const g of config.gradients ?? []) {
        const north = (point.lat - origin.lat) * 111.195, east = lonDiff(origin.lon, point.lon) * 111.195 * Math.cos(origin.lat * Math.PI / 180)
        weather[g.field] += g.perKmNorth * north + g.perKmEast * east
      }
      for (const zone of config.zones ?? []) {
        if ((zone.fromMinute ?? -Infinity) > minute || (zone.toMinute ?? Infinity) <= minute) continue
        const dy = (point.lat - zone.lat) * 111.195, dx = lonDiff(zone.lon, point.lon) * 111.195 * Math.cos(zone.lat * Math.PI / 180)
        if (Math.hypot(dx, dy) <= zone.radiusKm) Object.assign(weather, zone.patch)
      }
      weather.windKnots = Math.max(0, weather.windKnots)
      weather.visibilityKm = Math.max(0, weather.visibilityKm)
      weather.currentKnots = Math.max(0, weather.currentKnots)
      weather.seaState = Math.max(0, weather.seaState)
      return weather
    },
    daylight(point, minute) {
      const elevation = solarElevation(point, new Date(epoch + minute * 60_000))
      return Math.max(0, Math.min(1, (elevation + 6) / 6))
    },
    icing: weather => weather.temperatureC <= 2 && weather.temperatureC >= -15 && (weather.ceilingFt < 5000 || weather.visibilityKm < 8),
    blocked: (a, b) => {
      for (const { zone, projection } of exclusions) {
        if (segmentDistance({ x: 0, y: 0 }, projection.project(a), projection.project(b)).distance < zone.radiusKm) return zone
      }
      return undefined
    },
    changeMinutes(horizon) {
      const set = new Set<number>()
      for (const key of keys) set.add(key.minute)
      for (const zone of config.zones ?? []) { if (zone.fromMinute) set.add(zone.fromMinute); if (zone.toMinute) set.add(zone.toMinute) }
      // Hourly re-evaluation catches changes in daylight and interpolated conditions.
      for (let t = 60; t <= horizon; t += 60) set.add(t)
      return [...set].filter(t => t > 0 && t <= horizon).sort((a, b) => a - b)
    },
  }
}
