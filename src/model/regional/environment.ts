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
import { lonDiff, Projection, distanceKm, segmentDistance } from '../geo'
import { circleRing, inflate, shortestPath } from './routing'
import type { Ring } from './routing'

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
  /** Precipitation rate, mm per hour. Absent means none. */
  precipitationMmH?: number
  /** Illustrative icing-risk index 0..1 that overrides the temperature-and-cloud rule where set. */
  icingRisk?: number
}
export type WeatherKey = keyof Weather

export interface Zone { id: string; name: string; lat: number; lon: number; radiusKm: number; fromMinute?: number; toMinute?: number; patch: Partial<Weather> }
/**
 * A region aircraft may not enter: a circle (lat, lon, radiusKm) or, when `polygon` is given, a simple polygon (then lat and
 * lon are a representative point and radiusKm is ignored). `fromMinute` and `toMinute` make it temporary.
 */
export interface Exclusion { id: string; name: string; lat: number; lon: number; radiusKm: number; reason: 'terrain' | 'airspace' | 'other'; polygon?: Point[]; fromMinute?: number; toMinute?: number }

/** Where a dataset comes from. Real data must never be silently replaced by synthetic data: the kind is carried and shown. */
export type DataKind = 'measured' | 'forecast' | 'reanalysis' | 'synthetic'
export interface DataSource { kind: DataKind; provider: string; dataset: string; issued?: string; resolution?: string; units?: string; processing?: string; licence?: string; note?: string }
export type FieldVar = 'windEastKn' | 'windNorthKn' | 'currentEastKn' | 'currentNorthKn' | 'temperatureC' | 'visibilityKm' | 'ceilingFt' | 'precipitationMmH' | 'icingRisk' | 'seaState'
/**
 * Regular latitude-longitude grid of node values, row-major from the south-west corner (rows run west to east, then south to north),
 * with one or more time frames. Space is interpolated bilinearly, time linearly, and the first and last frame are held outside the
 * time range. Outside the bounds the field does not apply. Wind and current are stored as east and north components so that
 * interpolation does not average angles.
 */
export interface GridField {
  id: string; name: string; source: DataSource
  bounds: { south: number; north: number; west: number; east: number }
  nx: number; ny: number
  frames: { minute: number; values: Partial<Record<FieldVar, number[]>> }[]
}
/** Terrain elevation in metres on a regular grid, same layout as GridField. Static. */
export interface TerrainGrid { source: DataSource; bounds: GridField['bounds']; nx: number; ny: number; metres: number[] }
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
  /** Gridded, time-indexed fields; applied after gradients and before zones, which stay the user's last word. */
  fields?: GridField[]
  terrain?: TerrainGrid
  /** Free-text provenance of the uniform values and zones (these are user-defined, synthetic unless stated). */
  baseSource?: DataSource
  /** Routing around exclusion areas. Off: a route crossing one is rejected, as before. Margin in km. */
  routing?: { detours: boolean; marginKm: number }
  /** Check the aircraft envelope along the route, not only at the base and the pickup. Default false (earlier behaviour). */
  enRouteLimits?: boolean
  /** Apply the documented speed and fuel degradation factors (precipitation, cold, strong wind). Default false. */
  degradation?: boolean
}

export type RouteResult = { path: Point[]; km: number; detour: boolean } | { path: null; blockedBy: string }

/** Interface for current and future (historical or forecast) datasets. */
export interface EnvironmentProvider {
  /** True when conditions never vary in space or time (route caches can be keyed once). */
  readonly constant: boolean
  weather(point: Point, minute: number): Weather
  /** 0 = night, 1 = full daylight, smooth through civil twilight. */
  daylight(point: Point, minute: number): number
  /** Illustrative icing-risk index 0..1. */
  icingRisk(weather: Weather): number
  /** True when the icing-risk index is at least 0.5. */
  icing(weather: Weather): boolean
  /** Terrain elevation in metres (0 without a terrain grid). */
  elevationM(point: Point): number
  /** First exclusion active at `minute` that the straight leg crosses, if any. */
  blocked(a: Point, b: Point, minute?: number): Exclusion | undefined
  /** Route from a to b around active exclusions and any `extra` circles (for example weather zones this aircraft may not enter). */
  route(a: Point, b: Point, minute: number, options?: { marginKm?: number; extra?: { id: string; lat: number; lon: number; radiusKm: number }[] }): RouteResult
  /** Circular weather zones whose conditions are active at `minute`. */
  activeZones(minute: number): Zone[]
  readonly routing: { detours: boolean; marginKm: number }
  readonly enRouteLimits: boolean
  /** Apply performance degradation (precipitation, cold, strong wind). Off by default. */
  readonly degrade: boolean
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

/** Bilinear interpolation of `layers` (each nx*ny) at a point; null outside the grid bounds. */
function bilinear(grid: { bounds: GridField['bounds']; nx: number; ny: number }, layers: number[][], point: Point): number | null {
  const { south, north, west, east } = grid.bounds
  const lon = west + lonDiff(west, point.lon)
  if (point.lat < south || point.lat > north || lon < west || lon > east) return null
  const fx = grid.nx > 1 ? (lon - west) / (east - west) * (grid.nx - 1) : 0, fy = grid.ny > 1 ? (point.lat - south) / (north - south) * (grid.ny - 1) : 0
  const x0 = Math.min(grid.nx - 1, Math.floor(fx)), y0 = Math.min(grid.ny - 1, Math.floor(fy))
  const x1 = Math.min(grid.nx - 1, x0 + 1), y1 = Math.min(grid.ny - 1, y0 + 1), tx = fx - x0, ty = fy - y0
  const v = (layer: number[], x: number, y: number) => layer[y * grid.nx + x]
  const layer = layers[0]
  return (1 - ty) * ((1 - tx) * v(layer, x0, y0) + tx * v(layer, x1, y0)) + ty * ((1 - tx) * v(layer, x0, y1) + tx * v(layer, x1, y1))
}
/** Applies one field's variables at a point and time to `weather` (in place). */
function applyField(field: GridField, point: Point, minute: number, weather: Weather) {
  const frames = field.frames
  if (!frames.length) return
  let i = frames.findIndex(f => f.minute > minute)
  if (i < 0) i = frames.length
  const a = frames[Math.max(0, i - 1)], b = frames[Math.min(frames.length - 1, i)]
  const f = a === b || b.minute === a.minute ? 0 : Math.max(0, Math.min(1, (minute - a.minute) / (b.minute - a.minute)))
  const at = (name: FieldVar): number | null => {
    const la = a.values[name], lb = b.values[name]
    if (!la) return null
    const va = bilinear(field, [la], point)
    if (va === null) return null
    if (!lb || f === 0) return va
    return va + ((bilinear(field, [lb], point) ?? va) - va) * f
  }
  const we = at('windEastKn'), wn = at('windNorthKn')
  if (we !== null && wn !== null) { weather.windKnots = Math.hypot(we, wn); if (weather.windKnots > 1e-9) weather.windFromDeg = ((Math.atan2(-we, -wn) * 180 / Math.PI) % 360 + 360) % 360 }
  const ce = at('currentEastKn'), cn = at('currentNorthKn')
  if (ce !== null && cn !== null) { weather.currentKnots = Math.hypot(ce, cn); if (weather.currentKnots > 1e-9) weather.currentToDeg = ((Math.atan2(ce, cn) * 180 / Math.PI) % 360 + 360) % 360 }
  for (const name of ['temperatureC', 'visibilityKm', 'ceilingFt', 'precipitationMmH', 'icingRisk', 'seaState'] as const) {
    const v = at(name); if (v !== null) weather[name] = v
  }
}

export function makeEnvironment(config: EnvironmentConfig): EnvironmentProvider {
  const epoch = Date.parse(config.epoch)
  const keys = [...(config.keyframes ?? [])].sort((a, b) => a.minute - b.minute)
  const origin = config.origin
  const routes = new Map<string, RouteResult>()
  const circleProjections = new Map<string, Projection>()
  const activeExclusions = (minute: number) => (config.exclusions ?? []).filter(z => (z.fromMinute ?? -Infinity) <= minute && (z.toMinute ?? Infinity) > minute)
  const ringOf = (zone: Exclusion, projection: Projection, margin: number): Ring =>
    zone.polygon && zone.polygon.length >= 3 ? inflate(zone.polygon.map(p => projection.project(p)), margin) : inflate(circleRing(projection.project(zone), zone.radiusKm), margin)
  const fields = config.fields ?? []
  const constant = !keys.length && !(config.gradients?.length) && !(config.zones?.length) && !fields.length
  const frozen: Weather = Object.freeze({ ...config.base })
  /** Keyframes are absolute values. The base is held before a field's first keyframe, values interpolate linearly between keyframes and the last one is held. */
  function timed(minute: number): Weather {
    const result = { ...config.base }
    const fields = new Set<WeatherKey>(keys.flatMap(key => Object.keys(key.patch) as WeatherKey[]))
    for (const field of fields) {
      const frames = keys.filter(key => key.patch[field] !== undefined).map(key => ({ minute: key.minute, value: key.patch[field]! }))
      if (minute <= frames[0].minute) { (result as Record<string, number | undefined>)[field] = config.base[field]; continue }
      let value = frames[frames.length - 1].value
      for (let i = 1; i < frames.length; i++) {
        if (minute < frames[i].minute) { value = lerp(field, frames[i - 1].value, frames[i].value, (minute - frames[i - 1].minute) / (frames[i].minute - frames[i - 1].minute)); break }
      }
      ;(result as Record<string, number | undefined>)[field] = value
    }
    return result
  }
  return {
    constant,
    weather(point, minute) {
      if (constant) return frozen
      const weather = timed(minute)
      if (origin) for (const g of config.gradients ?? []) {
        const north = (point.lat - origin.lat) * 111.195, east = lonDiff(origin.lon, point.lon) * 111.195 * Math.cos(origin.lat * Math.PI / 180);
        (weather as unknown as Record<string, number>)[g.field] += g.perKmNorth * north + g.perKmEast * east
      }
      for (const field of fields) applyField(field, point, minute, weather)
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
    icingRisk: weather => weather.icingRisk ?? (weather.temperatureC <= 2 && weather.temperatureC >= -15 && (weather.ceilingFt < 5000 || weather.visibilityKm < 8) ? 1 : 0),
    icing: weather => (weather.icingRisk ?? (weather.temperatureC <= 2 && weather.temperatureC >= -15 && (weather.ceilingFt < 5000 || weather.visibilityKm < 8) ? 1 : 0)) >= .5,
    elevationM: point => config.terrain ? bilinear(config.terrain, [config.terrain.metres], point) ?? 0 : 0,
    blocked: (a, b, minute = 0) => {
      if (!(config.exclusions?.length)) return undefined
      let polygons: Exclusion[] | undefined
      for (const zone of config.exclusions) {
        if ((zone.fromMinute ?? -Infinity) > minute || (zone.toMinute ?? Infinity) <= minute) continue
        if (zone.polygon) { (polygons ??= []).push(zone); continue }
        // Circles: planar distance from the centre to the segment in a projection about the centre (cached per zone).
        let projection = circleProjections.get(zone.id)
        if (!projection) circleProjections.set(zone.id, projection = new Projection(zone))
        const pa = projection.project(a), pb = projection.project(b)
        if (segmentDistance({ x: 0, y: 0 }, pa, pb).distance < zone.radiusKm) return zone
      }
      if (polygons) {
        const projection = new Projection({ lat: (a.lat + b.lat) / 2, lon: Math.abs(a.lon - b.lon) > 180 ? a.lon : (a.lon + b.lon) / 2 })
        const pa = projection.project(a), pb = projection.project(b)
        for (const zone of polygons) if (shortestPath(pa, pb, [ringOf(zone, projection, 0)])?.length !== 2) return zone
      }
      return undefined
    },
    routing: config.routing ?? { detours: false, marginKm: 0 },
    enRouteLimits: config.enRouteLimits ?? false,
    degrade: config.degradation ?? false,
    activeZones: minute => (config.zones ?? []).filter(z => (z.fromMinute ?? -Infinity) <= minute && (z.toMinute ?? Infinity) > minute),
    route(a, b, minute, options = {}) {
      const margin = options.marginKm ?? (config.routing?.marginKm ?? 0)
      const extra = options.extra ?? []
      const active = activeExclusions(minute)
      if (!active.length && !extra.length) return { path: [a, b], km: distanceKm(a, b), detour: false }
      const cacheKey = [a.lat.toFixed(4), a.lon.toFixed(4), b.lat.toFixed(4), b.lon.toFixed(4), margin, active.map(z => z.id).join('+'), extra.map(z => z.id).join('+')].join('|')
      const hit = routes.get(cacheKey)
      if (hit) return hit
      const projection = new Projection({ lat: (a.lat + b.lat) / 2, lon: Math.abs(a.lon - b.lon) > 180 ? a.lon : (a.lon + b.lon) / 2 })
      const rings: Ring[] = [...active.map(z => ringOf(z, projection, margin)), ...extra.map(z => inflate(circleRing(projection.project(z), z.radiusKm), margin))]
      const path = shortestPath(projection.project(a), projection.project(b), rings)
      let result: RouteResult
      if (!path) {
        const pa = projection.project(a)
        const culprit = [...active, ...extra.map(z => ({ ...z, name: z.id }))].find((z, i) => { const r = rings[i]; return r && Math.hypot(pa.x - projection.project(z).x, pa.y - projection.project(z).y) < (('radiusKm' in z ? z.radiusKm : 0) + margin + 1e-6) })
        result = { path: null, blockedBy: culprit?.id ?? active[0]?.id ?? extra[0]?.id ?? 'unknown' }
      } else {
        const points = path.map((p, i) => i === 0 ? a : i === path.length - 1 ? b : projection.unproject(p))
        let km = 0
        for (let i = 1; i < points.length; i++) km += distanceKm(points[i - 1], points[i])
        result = { path: points, km, detour: points.length > 2 }
      }
      if (routes.size > 5000) routes.clear()
      routes.set(cacheKey, result)
      return result
    },
    changeMinutes(horizon) {
      const set = new Set<number>()
      for (const key of keys) set.add(key.minute)
      for (const zone of config.zones ?? []) { if (zone.fromMinute) set.add(zone.fromMinute); if (zone.toMinute) set.add(zone.toMinute) }
      // Hourly re-evaluation catches changes in daylight and interpolated conditions.
      for (let t = 60; t <= horizon; t += 60) set.add(t)
      for (const field of fields) for (const frame of field.frames) set.add(frame.minute)
      for (const zone of config.exclusions ?? []) { if (zone.fromMinute) set.add(zone.fromMinute); if (zone.toMinute) set.add(zone.toMinute) }
      return [...set].filter(t => t > 0 && t <= horizon).sort((a, b) => a - b)
    },
  }
}
