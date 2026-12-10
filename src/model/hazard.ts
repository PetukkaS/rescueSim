/**
 * Hazard layers. Every source (bundled raster, imported GeoJSON polygons, imported ASCII grid) becomes
 * one regular WGS84 latitude/longitude grid, so exposure and demand use a single code path.
 * A hazard layer is an input to demand generation; it does not propagate or change during a run.
 */
import type { Bounds, Point } from './scenario'
import { km } from './scenario'

export const HAZARD_LIMITS = { cells: 1_000_000, side: 2000, importSide: 500, vertices: 200_000, fileBytes: 20_000_000,
  /** Rasterization work: edge crossings and cells visited. Bounds import time and memory. */
  crossings: 3_000_000, fills: 50_000_000 }

export type Arrival = Point & { name: string; minutes: number; amplitudeFt?: number }
export type Ring = [number, number][]
export interface HazardLayer {
  id: string
  name: string
  /** Unit of intensity values, for example 'ft'. Empty when the source has none. */
  unit: string
  bounds: Bounds
  rows: number
  cols: number
  /** Row 0 is the northern edge. 0 means not affected. */
  intensity: Float64Array
  /** Residents per cell, when the layer has population data. */
  population?: Float64Array
  arrivals?: Arrival[]
  /** Polygon outlines of an imported GeoJSON layer, as [lon, lat]. */
  outlines?: Ring[]
  provenance: Record<string, string>
}

export const cellPoint = (layer: HazardLayer, index: number): Point => ({
  lat: layer.bounds.north - (Math.floor(index / layer.cols) + .5) * (layer.bounds.north - layer.bounds.south) / layer.rows,
  lon: layer.bounds.west + (index % layer.cols + .5) * (layer.bounds.east - layer.bounds.west) / layer.cols,
})

export function cellIndex(layer: Pick<HazardLayer, 'bounds' | 'rows' | 'cols'>, point: Point) {
  const { south, north, west, east } = layer.bounds
  if (point.lat < south || point.lat > north || point.lon < west || point.lon > east) return null
  const row = Math.min(layer.rows - 1, Math.floor((north - point.lat) / (north - south) * layer.rows))
  const col = Math.min(layer.cols - 1, Math.floor((point.lon - west) / (east - west) * layer.cols))
  return row * layer.cols + col
}

export const intensityAt = (layer: HazardLayer, point: Point) => {
  const index = cellIndex(layer, point)
  return index === null ? 0 : layer.intensity[index]
}

/** Spherical area of one cell in a row, km². */
export function cellAreaKm2(layer: HazardLayer, row: number) {
  const { south, north, west, east } = layer.bounds
  const rad = Math.PI / 180, radius = 6371.0088
  const top = north - row * (north - south) / layer.rows, bottom = top - (north - south) / layer.rows
  return radius * radius * (east - west) / layer.cols * rad * (Math.sin(top * rad) - Math.sin(bottom * rad))
}

/** Class index 0..thresholds.length for an affected cell, or -1 where not affected. */
export function classOf(value: number, thresholds: readonly number[]) {
  if (!(value > 0)) return -1
  let result = 0
  while (result < thresholds.length && value >= thresholds[result]) result++
  return result
}

export type Exposure = { cells: number[]; areaKm2: number[]; residents: number[] }
export function exposure(layer: HazardLayer, thresholds: readonly number[]): Exposure {
  const empty = () => new Array<number>(thresholds.length + 1).fill(0)
  const result = { cells: empty(), areaKm2: empty(), residents: empty() }
  for (let i = 0; i < layer.intensity.length; i++) {
    const k = classOf(layer.intensity[i], thresholds)
    if (k < 0) continue
    result.cells[k]++
    result.areaKm2[k] += cellAreaKm2(layer, Math.floor(i / layer.cols))
    result.residents[k] += layer.population?.[i] ?? 0
  }
  return result
}

export function nearestArrival(layer: HazardLayer, point: Point) {
  let best: Arrival | undefined, distance = Infinity
  for (const arrival of layer.arrivals ?? []) {
    const d = km(point, arrival)
    if (d < distance) { best = arrival; distance = d }
  }
  return best
}

// ---- Bundled format ----

export function decodeRle(value: unknown, length: number, label: string) {
  if (!Array.isArray(value) || value.length % 2) throw new Error(label + ' is not run-length encoded.')
  const result = new Float64Array(length)
  let at = 0
  for (let i = 0; i < value.length; i += 2) {
    const v = value[i], n = value[i + 1]
    if (!Number.isFinite(v) || v < 0 || !Number.isInteger(n) || n < 1 || at + n > length) throw new Error(label + ' has an invalid run.')
    result.fill(v, at, at += n)
  }
  if (at !== length) throw new Error(label + ' does not cover the grid.')
  return result
}

function checkGrid(bounds: Bounds, rows: number, cols: number) {
  const { south, north, west, east } = bounds
  if (![south, north, west, east].every(Number.isFinite) || south >= north || west >= east || south < -80 || north > 80 || west < -180 || east > 180) {
    throw new Error('Hazard data must use WGS84 longitude and latitude within ±80° without crossing the antimeridian. Reproject projected data first.')
  }
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1 || rows > HAZARD_LIMITS.side || cols > HAZARD_LIMITS.side ||
      rows * cols > HAZARD_LIMITS.cells) throw new Error('The hazard grid must have 1 to ' + HAZARD_LIMITS.cells.toLocaleString('en-US') + ' cells.')
}

export function parseBundled(data: any): HazardLayer {
  const { bounds, rows, cols } = data
  checkGrid(bounds, rows, cols)
  return { id: String(data.id), name: String(data.name), unit: String(data.unit), bounds, rows, cols,
    intensity: decodeRle(data.intensity, rows * cols, 'Intensity'),
    population: data.population ? decodeRle(data.population, rows * cols, 'Population') : undefined,
    arrivals: data.arrivals ?? [],
    provenance: Object.fromEntries(Object.entries(data.provenance ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.join('; ') : String(v)])) }
}

// ---- Rasterization ----

/** Calls `fill` for every cell whose centre is inside the rings (even-odd rule, so holes stay empty). */
function scan(rings: Ring[], layer: Pick<HazardLayer, 'bounds' | 'rows' | 'cols'>, fill: (index: number) => void) {
  const { south, north, west, east } = layer.bounds
  const crossings = new Map<number, number[]>()
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]
      if (y1 === y2) continue
      const low = Math.min(y1, y2), high = Math.max(y1, y2)
      const first = Math.max(0, Math.floor((north - high) / (north - south) * layer.rows - .5))
      const last = Math.min(layer.rows - 1, Math.ceil((north - low) / (north - south) * layer.rows - .5))
      for (let row = first; row <= last; row++) {
        const y = north - (row + .5) * (north - south) / layer.rows
        if (y < low || y >= high) continue
        let list = crossings.get(row)
        if (!list) crossings.set(row, list = [])
        list.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
      }
    }
  }
  for (const [row, list] of crossings) {
    list.sort((a, b) => a - b)
    for (let i = 0; i + 1 < list.length; i += 2) {
      const first = Math.max(0, Math.ceil((list[i] - west) / (east - west) * layer.cols - .5))
      const last = Math.min(layer.cols - 1, Math.floor((list[i + 1] - west) / (east - west) * layer.cols - .5))
      for (let col = first; col <= last; col++) fill(row * layer.cols + col)
    }
  }
}

// ---- Imports ----

/** Identifies an import by content (FNV-1a), so a scenario is never matched with a different file. */
function importedId(text: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return 'imported-' + (hash >>> 0).toString(16).padStart(8, '0')
}

const position = (value: unknown): [number, number] => {
  if (!Array.isArray(value) || !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || Math.abs(value[0]) > 180 || Math.abs(value[1]) > 80) {
    throw new Error('GeoJSON coordinates must be WGS84 [longitude, latitude] within ±80° latitude. Reproject projected data first.')
  }
  return [value[0], value[1]]
}

/**
 * Polygon and MultiPolygon features become the hazard; `properties.intensity` or `properties.depth` (> 0)
 * sets their strength, default 1; overlaps keep the larger value. Point features with
 * `properties.population` are read as residents.
 */
export function importGeoJson(text: string, name: string): HazardLayer {
  let data: any
  try { data = JSON.parse(text) } catch { throw new Error('The file is not valid JSON.') }
  const crs = data?.crs?.properties?.name
  if (crs && !/CRS84|EPSG:+4326$/i.test(String(crs))) throw new Error('Only WGS84 GeoJSON is supported. The file declares ' + crs + '.')
  const features: any[] = data?.type === 'FeatureCollection' ? data.features : data?.type === 'Feature' ? [data] :
    data?.type ? [{ geometry: data, properties: {} }] : []
  if (!Array.isArray(features)) throw new Error('The GeoJSON has no features.')
  const polygons: { rings: Ring[]; value: number }[] = []
  const points: { at: [number, number]; people: number }[] = []
  let vertices = 0
  for (const feature of features) {
    const geometry = feature?.geometry, properties = feature?.properties ?? {}
    if (geometry?.type === 'Point' && properties.population !== undefined) {
      const people = Number(properties.population)
      if (!(people >= 0) || people > 1e7) throw new Error('Point population must be a number from 0 to 10 million.')
      points.push({ at: position(geometry.coordinates), people })
      continue
    }
    const parts = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : null
    if (!parts) continue
    const value = Number(properties.intensity ?? properties.depth ?? 1)
    if (!(value > 0) || value > 1e6) continue
    for (const part of parts) {
      if (!Array.isArray(part)) throw new Error('A polygon has no rings.')
      const rings = part.map((ring: unknown) => {
        if (!Array.isArray(ring) || ring.length < 4) throw new Error('Polygon rings need at least four positions.')
        vertices += ring.length
        if (vertices > HAZARD_LIMITS.vertices) throw new Error('The file has more than ' + HAZARD_LIMITS.vertices.toLocaleString('en-US') + ' vertices. Simplify it first.')
        return ring.map(position)
      })
      polygons.push({ rings, value })
    }
  }
  if (!polygons.length) throw new Error('The file has no Polygon or MultiPolygon features with a positive intensity.')
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity
  for (const polygon of polygons) for (const ring of polygon.rings) for (const [lon, lat] of ring) {
    south = Math.min(south, lat); north = Math.max(north, lat); west = Math.min(west, lon); east = Math.max(east, lon)
  }
  const bounds = { south, north, west, east }
  const width = (east - west) * Math.cos((south + north) / 2 * Math.PI / 180), height = north - south
  if (!(width > 0 && height > 0) || east - west > 90) throw new Error('The polygons must cover an area under 90° wide.')
  const size = Math.max(width, height) / HAZARD_LIMITS.importSide
  const rows = Math.max(1, Math.round(height / size)), cols = Math.max(1, Math.round(width / size))
  checkGrid(bounds, rows, cols)
  let crossings = 0, fills = 0
  for (const polygon of polygons) {
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
    for (const ring of polygon.rings) ring.forEach(([x, y], i) => {
      crossings += Math.abs(ring[(i + 1) % ring.length][1] - y) / height * rows
      left = Math.min(left, x); right = Math.max(right, x); bottom = Math.min(bottom, y); top = Math.max(top, y)
    })
    fills += ((right - left) / (east - west) * cols + 1) * ((top - bottom) / height * rows + 1)
  }
  if (crossings > HAZARD_LIMITS.crossings || fills > HAZARD_LIMITS.fills) {
    throw new Error('The polygons are too detailed or overlap too much to rasterize. Simplify or merge them first.')
  }
  const intensity = new Float64Array(rows * cols)
  for (const polygon of polygons) {
    scan(polygon.rings, { bounds, rows, cols }, i => { intensity[i] = Math.max(intensity[i], polygon.value) })
  }
  if (!intensity.some(value => value > 0)) throw new Error('The polygons are too thin to cover any grid cell.')
  const layer: HazardLayer = { id: importedId(text), name, unit: '', bounds, rows, cols, intensity,
    outlines: polygons.flatMap(polygon => polygon.rings),
    provenance: { source: 'Imported GeoJSON: ' + name, processing: 'Rasterized to ' + rows + ' × ' + cols + ' cells; provenance not verified.' } }
  if (points.length) {
    layer.population = new Float64Array(rows * cols)
    for (const point of points) {
      const index = cellIndex(layer, { lon: point.at[0], lat: point.at[1] })
      if (index !== null) layer.population[index] += point.people
    }
  }
  return layer
}

/** ESRI ASCII grid with geographic coordinates in degrees. */
export function importAsciiGrid(text: string, name: string): HazardLayer {
  const header: Record<string, number> = {}
  let offset = 0
  const line = /[^\r\n]*(\r?\n|$)/y
  while (true) {
    line.lastIndex = offset
    const match = line.exec(text)![0]
    const pair = /^\s*([a-z_]+)\s+(-?[\d.eE+-]+)\s*$/i.exec(match.trim() ? match.replace(/\r?\n$/, '') : '')
    if (!pair) break
    header[pair[1].toLowerCase()] = Number(pair[2])
    offset += match.length
  }
  const { ncols: cols, nrows: rows } = header
  const dx = header.cellsize ?? header.dx, dy = header.cellsize ?? header.dy
  const west = header.xllcorner ?? header.xllcenter - dx / 2, south = header.yllcorner ?? header.yllcenter - dy / 2
  if (![cols, rows, dx, dy, west, south].every(Number.isFinite) || !(dx > 0 && dy > 0)) {
    throw new Error('Expected an ESRI ASCII grid with ncols, nrows, xll, yll and cellsize headers.')
  }
  const bounds = { south, north: south + rows * dy, west, east: west + cols * dx }
  checkGrid(bounds, rows, cols)
  const values = text.slice(offset).trim().split(/\s+/)
  if (values.length !== rows * cols) throw new Error('The grid has ' + values.length + ' values; the header implies ' + rows * cols + '.')
  const nodata = header.nodata_value ?? -9999
  const intensity = new Float64Array(rows * cols)
  for (let i = 0; i < values.length; i++) {
    const value = Number(values[i])
    if (!Number.isFinite(value)) throw new Error('The grid contains a value that is not a number.')
    intensity[i] = value === nodata || value <= 0 ? 0 : value
  }
  if (!intensity.some(value => value > 0)) throw new Error('The grid has no positive values.')
  return { id: importedId(text), name, unit: '', bounds, rows, cols, intensity,
    provenance: { source: 'Imported ASCII grid: ' + name, processing: 'Cells used as given; provenance and units not verified.' } }
}

export function importHazard(text: string, name: string) {
  return /^\s*[{[]/.test(text) ? importGeoJson(text, name) : importAsciiGrid(text, name)
}
