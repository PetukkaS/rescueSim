/** Map layers drawn from the environment model at one time: wind and current vectors, scalar rasters, icing risk and operating restrictions. */
import { destination } from '../model/geo'
import { makeEnvironment } from '../model/regional/environment'
import type { EnvironmentProvider, Weather } from '../model/regional/environment'
import { weatherReason } from '../model/regional/plan'
import type { RegionalScenario } from '../model/regional/types'
import type { MapGrid, MapPath } from '../ui/MapView'

export type EnvLayer = 'off' | 'wind' | 'current' | 'temperature' | 'visibility' | 'precipitation' | 'icing' | 'restrictions'
export const ENV_LAYER_LABEL: Record<EnvLayer, string> = { off: 'Environment layer: off', wind: 'Wind vectors', current: 'Water currents', temperature: 'Temperature', visibility: 'Visibility',
  precipitation: 'Precipitation', icing: 'Icing risk (illustrative)', restrictions: 'Operating restrictions by aircraft type' }

const hex = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')
const mix = (a: [number, number, number], b: [number, number, number], f: number) => '#' + a.map((x, i) => hex(x + (b[i] - x) * f)).join('')
const ramp = (f: number, lo: [number, number, number], hi: [number, number, number]) => mix(lo, hi, Math.max(0, Math.min(1, f)))

type Scalar = { value: (w: Weather) => number; lo: number; hi: number; unit: string; colors: [[number, number, number], [number, number, number]] }
const SCALARS: Partial<Record<EnvLayer, Scalar>> = {
  temperature: { value: w => w.temperatureC, lo: -20, hi: 25, unit: '°C', colors: [[60, 110, 220], [230, 90, 50]] },
  visibility: { value: w => w.visibilityKm, lo: 0, hi: 20, unit: 'km', colors: [[120, 40, 120], [230, 240, 250]] },
  precipitation: { value: w => w.precipitationMmH ?? 0, lo: 0, hi: 10, unit: 'mm/h', colors: [[235, 240, 245], [20, 60, 180]] },
}

export interface EnvLayerOutput { paths: MapPath[]; grid: MapGrid | null; legend: string }

function arrows(env: EnvironmentProvider, scn: RegionalScenario, minute: number, kind: 'wind' | 'current'): MapPath[] {
  const b = scn.bounds, n = 7, out: MapPath[] = []
  const color = kind === 'wind' ? '#37474f' : '#0b66d6'
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const at = { lat: b.south + (i + .5) / n * (b.north - b.south), lon: b.west + (j + .5) / n * (b.east - b.west) }
    const w = env.weather(at, minute)
    const knots = kind === 'wind' ? w.windKnots : w.currentKnots
    if (knots < .5) continue
    // Wind arrows point where the air goes (opposite to the "from" direction); currents point where the water goes.
    const toward = kind === 'wind' ? (w.windFromDeg + 180) % 360 : w.currentToDeg
    const length = Math.min(40, 6 + knots * 1.1)
    const tail = destination(at, (toward + 180) % 360, length / 2), tip = destination(at, toward, length / 2)
    const h1 = destination(tip, (toward + 150) % 360, length * .3), h2 = destination(tip, (toward + 210) % 360, length * .3)
    out.push({ points: [[tail.lat, tail.lon], [tip.lat, tip.lon]], color, weight: 2, label: `${kind === 'wind' ? 'Wind' : 'Current'} ${knots.toFixed(0)} kt toward ${toward.toFixed(0)}°` },
      { points: [[h1.lat, h1.lon], [tip.lat, tip.lon], [h2.lat, h2.lon]], color, weight: 2 })
  }
  return out
}

/** Raster of `side`x`side` cells coloured by `colorOf(weather, point)`, south row first. */
function raster(env: EnvironmentProvider, scn: RegionalScenario, minute: number, side: number, colorOf: (w: Weather, p: { lat: number; lon: number }) => string | null): MapGrid {
  const b = scn.bounds
  const colors: (string | null)[] = []
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
    const p = { lat: b.south + (i + .5) / side * (b.north - b.south), lon: b.west + (j + .5) / side * (b.east - b.west) }
    colors.push(colorOf(env.weather(p, minute), p))
  }
  return { south: b.south, north: b.north, west: b.west, east: b.east, side, opacity: .5, color: i => colors[i] }
}

export function envLayer(scn: RegionalScenario, layer: EnvLayer, minute: number): EnvLayerOutput {
  const env = makeEnvironment(scn.environment)
  if (layer === 'off') return { paths: [], grid: null, legend: '' }
  if (layer === 'wind' || layer === 'current') return { paths: arrows(env, scn, minute, layer), grid: null, legend: layer === 'wind' ? 'Arrows show where the wind blows; length grows with speed.' : 'Arrows show where the water flows.' }
  const scalar = SCALARS[layer]
  if (scalar) return { paths: [], grid: raster(env, scn, minute, 40, w => ramp((scalar.value(w) - scalar.lo) / (scalar.hi - scalar.lo), scalar.colors[0], scalar.colors[1])), legend: `${ENV_LAYER_LABEL[layer]}: ${scalar.lo} (first colour) to ${scalar.hi} ${scalar.unit} (second colour)` }
  if (layer === 'icing') return { paths: [], grid: raster(env, scn, minute, 40, w => { const r = env.icingRisk(w); return r <= 0 ? null : ramp(r, [255, 230, 120], [200, 30, 30]) }), legend: 'Illustrative icing-risk index 0 to 1 (yellow to red). Not a physical icing forecast.' }
  // Operating restrictions: how many aircraft types in the scenario are barred here by the hard envelope.
  const types = scn.aircraftTypes
  return { paths: [], grid: raster(env, scn, minute, 40, (w, p) => {
    const barred = types.filter(t => weatherReason(t, w, env.daylight(p, minute), env.icingRisk(w), false, { elevationM: env.elevationM(p) }) !== null).length
    return barred === 0 ? null : barred === types.length ? '#b3261e' : '#e07b00'
  }), legend: 'Red: every aircraft type is barred by its limits. Orange: some types are. Clear: none.' }
}

/** Exclusion polygons and circles as map paths; temporary exclusions are dashed. */
export function exclusionPaths(scn: RegionalScenario, minute: number): MapPath[] {
  const out: MapPath[] = []
  for (const z of scn.environment.exclusions ?? []) {
    if (!z.polygon) continue
    const active = (z.fromMinute ?? -Infinity) <= minute && (z.toMinute ?? Infinity) > minute
    const ring = [...z.polygon, z.polygon[0]].map(p => [p.lat, p.lon] as [number, number])
    out.push({ points: ring, color: '#6a2f8f', dashed: !active || z.fromMinute !== undefined, weight: 2, opacity: active ? 1 : .35, label: z.name + ' (exclusion polygon' + (z.fromMinute !== undefined ? ', temporary' : '') + ')' })
  }
  return out
}
