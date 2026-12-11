/** Leaflet map for the regional modes. Layers are described as data; the component owns all Leaflet objects. */
import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { glyph } from '../ui'
import { PHASE_COLOR } from './Plot'

export type MapSite = { id: string; name: string; lat: number; lon: number; kind: 'base' | 'fuel' | 'hospital' | 'port'; closed?: boolean; detail?: string }
export type MapIncident = { id: string; lat: number; lon: number; people: number; state: 'future' | 'waiting' | 'served' | 'partial' | 'rejected' | 'expired' | 'active'; detail: string }
export type MapAircraft = { id: string; lat: number; lon: number; phase: string; fuel: number; status: string; detail: string }
export type MapPath = { points: [number, number][]; color: string; dashed?: boolean; weight?: number; label?: string; opacity?: number }
export type MapGrid = { south: number; north: number; west: number; east: number; side: number; color: (index: number) => string | null; opacity?: number }
export type MapCircle = { lat: number; lon: number; radiusKm: number; color: string; label: string }
export type MapTarget = { id: string; lat: number; lon: number; kind: 'lkp' | 'truth' | 'estimate' | 'detection' | 'waypoint' | 'candidate-open' | 'candidate-shut' | 'demand'; detail: string; size?: number }
export type MapLayers = { sites?: MapSite[]; incidents?: MapIncident[]; aircraft?: MapAircraft[]; paths?: MapPath[]; grid?: MapGrid | null; grid2?: MapGrid | null; circles?: MapCircle[]; targets?: MapTarget[] }
export type Selection = { kind: 'site' | 'incident' | 'aircraft' | 'target'; id: string }
export type MapToggles = Record<string, boolean>

const STATE_COLOR: Record<MapIncident['state'], string> = { future: '#8b94a1', waiting: '#dc3c3d', active: '#e07b00', served: '#147a62', partial: '#c9a227', rejected: '#6a2f8f', expired: '#7a1f2c' }
const TARGET_COLOR: Record<MapTarget['kind'], string> = { lkp: '#0b66d6', truth: '#dc3c3d', estimate: '#8b4fb3', detection: '#147a62', waypoint: '#e07b00', 'candidate-open': '#147a62', 'candidate-shut': '#8b94a1', demand: '#c2415f' }
const toLL = (lat: number, lon: number): L.LatLngTuple => [lat, lon]

/** One image for the grid, resampled by Mercator row so cells stay in place. */
function gridImage(g: MapGrid) {
  const { side } = g
  const size = Math.max(side, Math.min(1024, side * 8))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')!
  const image = context.createImageData(size, size)
  const rad = Math.PI / 180
  const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * rad / 2))
  const top = merc(g.north), bottom = merc(g.south)
  const palette = new Map<string, number[]>()
  const rgba = (css: string | null) => {
    if (!css) return [0, 0, 0, 0]
    let v = palette.get(css)
    if (!v) { const n = parseInt(css.slice(1), 16); v = [n >> 16, (n >> 8) & 255, n & 255, 255]; palette.set(css, v) }
    return v
  }
  const colors = Array.from({ length: side * side }, (_, i) => rgba(g.color(i)))
  for (let row = 0; row < size; row++) {
    const lat = (2 * Math.atan(Math.exp(top + (bottom - top) * (row + .5) / size)) - Math.PI / 2) / rad
    const y = Math.min(side - 1, Math.max(0, Math.floor((lat - g.south) / (g.north - g.south) * side)))
    for (let column = 0; column < size; column++) image.data.set(colors[y * side + Math.floor((column + .5) / size * side)], (row * size + column) * 4)
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

export default function MapView({ bounds, layers, toggles, fit, insets, onSelect, onPoint, placing, selected }: {
  bounds: { south: number; north: number; west: number; east: number }
  layers: MapLayers; toggles: MapToggles; fit: number
  insets: { left: number; right: number; top: number; bottom: number }
  onSelect?: (s: Selection) => void; onPoint?: (p: { lat: number; lon: number }) => void; placing?: string | null; selected?: Selection | null
}) {
  const element = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const tile = useRef<L.TileLayer>(null)
  const groups = useRef<Record<string, L.LayerGroup>>({})
  const canvas = useRef<L.Canvas>(null)
  const props = useRef({ onSelect, onPoint, insets, bounds })
  props.current = { onSelect, onPoint, insets, bounds }
  const [tileError, setTileError] = useState(false)
  const t = toggles

  useEffect(() => {
    const m = L.map(element.current!, { worldCopyJump: true, minZoom: 2, maxZoom: 15, zoomControl: false, zoomSnap: .25 })
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    L.control.scale({ position: 'bottomright', imperial: false }).addTo(m)
    m.attributionControl.setPrefix(false)
    m.createPane('heat').style.zIndex = '250'
    m.createPane('heat2').style.zIndex = '255'
    canvas.current = L.canvas({ padding: .5 })
    for (const name of ['zones', 'grid', 'grid2', 'paths', 'sites', 'incidents', 'targets', 'aircraft']) groups.current[name] = L.layerGroup().addTo(m)
    tile.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 15, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m)
    tile.current.on('tileerror', () => setTileError(true))
    m.on('click', (event: L.LeafletMouseEvent) => props.current.onPoint?.({ lat: event.latlng.lat, lon: event.latlng.lng }))
    map.current = m
    return () => { m.remove(); map.current = null }
  }, [])
  useEffect(() => { if (t.basemap === false) tile.current?.remove(); else if (map.current && tile.current && !map.current.hasLayer(tile.current)) tile.current.addTo(map.current) }, [t.basemap])
  useEffect(() => {
    const { insets: i, bounds: b } = props.current
    map.current?.fitBounds([[b.south, b.west], [b.north, b.east]], { paddingTopLeft: [i.left + 24, i.top + 24], paddingBottomRight: [i.right + 24, i.bottom + 24], maxZoom: 12 })
  }, [fit])
  useEffect(() => { map.current?.getContainer().classList.toggle('placing', !!placing) }, [placing])

  const show = (name: string, on: boolean) => { const g = groups.current[name]; if (!g || !map.current) return; if (on && !map.current.hasLayer(g)) g.addTo(map.current); if (!on) g.remove() }
  useEffect(() => { for (const name of ['sites', 'incidents', 'aircraft', 'paths', 'targets', 'zones']) show(name, t[name] !== false) }, [t.sites, t.incidents, t.aircraft, t.paths, t.targets, t.zones])
  const select = (s: Selection) => props.current.onSelect?.(s)

  useEffect(() => {
    const g = groups.current.sites; g?.clearLayers()
    for (const s of layers.sites ?? []) {
      const kind = s.kind === 'hospital' ? 'care2' : s.kind === 'port' ? 'reception' : s.kind
      const sel = selected?.kind === 'site' && selected.id === s.id
      L.marker(toLL(s.lat, s.lon), { icon: L.divIcon({ className: 'pin ' + kind + (sel ? ' selected' : '') + (s.closed ? ' closed' : ''), html: glyph[kind as 'base'], iconSize: [26, 26], iconAnchor: [13, 13] }), title: s.name })
        .bindTooltip(s.name + (s.detail ? '<br>' + s.detail : '') + (s.closed ? '<br><strong>closed</strong>' : '')).on('click', () => select({ kind: 'site', id: s.id })).addTo(g!)
    }
  }, [layers.sites, selected])
  useEffect(() => {
    const g = groups.current.incidents; g?.clearLayers()
    for (const i of layers.incidents ?? []) {
      const sel = selected?.kind === 'incident' && selected.id === i.id
      L.circleMarker(toLL(i.lat, i.lon), { radius: 6 + Math.min(14, Math.sqrt(i.people)), color: sel ? '#121a22' : '#fff', weight: sel ? 3 : 2, fillColor: STATE_COLOR[i.state], fillOpacity: i.state === 'future' ? .35 : .85 })
        .bindTooltip(i.detail).on('click', () => select({ kind: 'incident', id: i.id })).addTo(g!)
    }
  }, [layers.incidents, selected])
  useEffect(() => {
    const g = groups.current.aircraft; g?.clearLayers()
    for (const a of layers.aircraft ?? []) {
      const sel = selected?.kind === 'aircraft' && selected.id === a.id
      const marker = L.marker(toLL(a.lat, a.lon), { zIndexOffset: 800, icon: L.divIcon({ className: 'pin aircraft ' + (a.status === 'idle' ? 'idle' : '') + (sel ? ' selected' : ''),
        html: glyph.aircraft + '<b>' + Math.round(a.fuel * 100) + '</b>', iconSize: [26, 26], iconAnchor: [13, 13] }) })
      marker.getElement?.()
      marker.bindTooltip(a.detail).on('click', () => select({ kind: 'aircraft', id: a.id })).addTo(g!)
      const el = marker.getElement()
      if (el) el.style.borderColor = PHASE_COLOR[a.phase] ?? '#102b40'
    }
  }, [layers.aircraft, selected])
  useEffect(() => {
    const g = groups.current.paths; g?.clearLayers()
    for (const p of layers.paths ?? []) L.polyline(p.points, { renderer: canvas.current!, weight: p.weight ?? 2.5, color: p.color, opacity: p.opacity ?? .85, dashArray: p.dashed ? '8 6' : undefined, interactive: !!p.label })
      .bindTooltip(p.label ?? '').addTo(g!)
  }, [layers.paths])
  useEffect(() => {
    const g = groups.current.zones; g?.clearLayers()
    for (const c of layers.circles ?? []) L.circle(toLL(c.lat, c.lon), { radius: c.radiusKm * 1000, color: c.color, weight: 1.5, fillOpacity: .12, dashArray: '4 4' }).bindTooltip(c.label).addTo(g!)
  }, [layers.circles])
  useEffect(() => {
    const g = groups.current.targets; g?.clearLayers()
    for (const x of layers.targets ?? []) {
      const sel = selected?.kind === 'target' && selected.id === x.id
      L.circleMarker(toLL(x.lat, x.lon), { radius: x.size ?? (x.kind === 'waypoint' ? 3 : 7), color: sel ? '#121a22' : '#fff', weight: sel ? 3 : 1.5, fillColor: TARGET_COLOR[x.kind], fillOpacity: x.kind === 'candidate-shut' ? .45 : .95 })
        .bindTooltip(x.detail).on('click', () => select({ kind: 'target', id: x.id })).addTo(g!)
    }
  }, [layers.targets, selected])
  for (const [name, key, pane] of [['grid', 'grid', 'heat'], ['grid2', 'grid2', 'heat2']] as const) {
    const grid = key === 'grid' ? layers.grid : layers.grid2
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => {
      const g = groups.current[name]; g?.clearLayers()
      if (grid && t[name] !== false) L.imageOverlay(gridImage(grid), [[grid.south, grid.west], [grid.north, grid.east]], { opacity: grid.opacity ?? .6, pane, interactive: false, className: 'heatmap' }).addTo(g!)
    }, [grid, t[name]])
  }
  const style = useMemo(() => ({}), [])
  return <div className="map-area" style={style}>
    <div className="map" ref={element} role="application" aria-label="Map" />
    {tileError && <p className="map-note glass" role="status">Basemap tiles are unavailable; the data layers still work.</p>}
  </div>
}
