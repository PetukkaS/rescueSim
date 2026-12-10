/** Shared display settings and colours for hazard layers and site service. */
import { classOf } from './model/hazard'
import type { HazardLayer } from './model/hazard'

export type HazardView = { extent: boolean; intensity: boolean; population: boolean; arrivals: boolean; opacity: number }
export const defaultHazardView = (): HazardView => ({ extent: true, intensity: true, population: false, arrivals: true, opacity: .65 })

export type SiteColour = 'people' | 'reach' | 'service' | 'gap'
export const siteColourLabel: Record<SiteColour, string> = { people: 'Demand', reach: 'Reach', service: 'Service', gap: 'Gap' }

/** Four ordered intensity classes, light to dark. */
export const intensityColors = ['#8fd3e8', '#3f9fd0', '#2166ac', '#0b2c6b']
export const populationColors = ['#fdbb84', '#fc8d59', '#d7301f', '#7f0000']
/** Share from 0 to 1, bad to good. */
export const shareColors = ['#b2182b', '#d6603d', '#a87a0c', '#3f8a70', '#146c57']
export const shareColor = (share: number) => shareColors[Math.min(4, Math.max(0, Math.floor(share * 5)))]

export function classLabels(thresholds: readonly number[], unit: string) {
  const suffix = unit ? ' ' + unit : ''
  return [...thresholds, Infinity].map((upper, i) => i === 0 ? 'under ' + upper + suffix :
    upper === Infinity ? thresholds[i - 1] + suffix + ' or more' : thresholds[i - 1] + '–' + upper + suffix)
}

const rgb = (hex: string) => { const value = parseInt(hex.slice(1), 16); return [value >> 16, (value >> 8) & 255, value & 255] }

/** Paints a north-up grid as an image for a Mercator map, resampling rows so cells stay in place. */
export function gridImage(layer: Pick<HazardLayer, 'bounds' | 'rows' | 'cols'>, colorAt: (index: number) => string | null) {
  const { bounds, rows, cols } = layer
  const scale = Math.max(1, Math.min(3, Math.floor(1400 / Math.max(rows, cols))))
  const width = cols * scale, height = rows * scale
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  const image = context.createImageData(width, height)
  const rad = Math.PI / 180
  const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * rad / 2))
  const top = mercator(bounds.north), bottom = mercator(bounds.south)
  const cache = new Map<string, number[]>()
  for (let y = 0; y < height; y++) {
    const lat = (2 * Math.atan(Math.exp(top + (bottom - top) * (y + .5) / height)) - Math.PI / 2) / rad
    const row = Math.min(rows - 1, Math.max(0, Math.floor((bounds.north - lat) / (bounds.north - bounds.south) * rows)))
    for (let x = 0; x < width; x++) {
      const color = colorAt(row * cols + Math.floor(x / scale))
      if (!color) continue
      let value = cache.get(color)
      if (!value) cache.set(color, value = rgb(color))
      image.data.set([value[0], value[1], value[2], 240], (y * width + x) * 4)
    }
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

export const intensityImage = (layer: HazardLayer, thresholds: readonly number[]) => gridImage(layer, i => {
  const k = classOf(layer.intensity[i], thresholds)
  return k < 0 ? null : intensityColors[k]
})

/** Boundary cells of the affected area. */
export const extentImage = (layer: HazardLayer) => gridImage(layer, i => {
  const { intensity, cols } = layer
  if (!intensity[i]) return null
  const col = i % cols
  const edge = col === 0 || col === cols - 1 || !intensity[i - 1] || !intensity[i + 1] || !intensity[i - cols] || !intensity[i + cols]
  return edge ? '#e8590c' : null
})

/** Residents per km², wherever they live, affected or not. */
export const populationImage = (layer: HazardLayer) => {
  const { south, north, west, east } = layer.bounds
  const cellKm2 = (north - south) / layer.rows * 111.2 * (east - west) / layer.cols * 111.2 * Math.cos((south + north) / 2 * Math.PI / 180)
  return gridImage(layer, i => {
    const density = (layer.population?.[i] ?? 0) / cellKm2
    return density < 5 ? null : populationColors[density < 50 ? 0 : density < 250 ? 1 : density < 1000 ? 2 : 3]
  })
}
