import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import type { Cell, CoverageLayer } from './model/coverage'
import type { Bounds, Kind, Location, Point } from './model/scenario'
import { validateBounds } from './model/validation'

export const kindLabel: Record<Kind, string> = { base: 'Operating base', fuel: 'Refuel point', rescue: 'Rescue site', destination: 'Evacuation center' }
const glyph: Record<Kind, string> = { base: 'H', fuel: 'F', rescue: '+', destination: 'D' }
const scale = ['#235e97', '#258eac', '#41ab9b', '#a8bd59', '#efc24e', '#e77b43']
const timeCutoffs = [15, 30, 60, 120, 240]
export const coverageColors = { time: scale, probability: [...scale].reverse(), failure: '#ac5871', noData: '#8b94a1' }
export const layerLabel: Record<CoverageLayer, string> = { response: 'Mean response', pickup: 'Mean pickup complete', evacuation: 'Mean evacuation', ready: 'Mean aircraft ready', probability: 'Completion probability' }
export type AircraftMarker = Point & { id: string; label: string }
export type MapAction = Kind | 'move' | null

export function coverageColor(cell: Cell, metric: CoverageLayer) {
  if (!cell.trials) return coverageColors.noData
  if (!cell.completed) return coverageColors.failure
  if (metric === 'probability') return coverageColors.probability[Math.min(5, Math.floor(6 * cell.completed / cell.trials))]
  const mean = cell[metric]?.mean
  if (mean === undefined) return coverageColors.noData
  const index = timeCutoffs.findIndex(cutoff => mean < cutoff)
  return coverageColors.time[index < 0 ? 5 : index]
}

const toLeaflet = (point: Point): L.LatLngTuple => [point.lat, point.lon]
const box = (bounds: Bounds): [L.LatLngTuple, L.LatLngTuple] => [[bounds.south, bounds.west], [bounds.north, bounds.east]]
function icon(kind: Kind | 'aircraft', selected = false) {
  return L.divIcon({ className: 'map-pin ' + kind + (selected ? ' selected' : ''),
    html: kind === 'aircraft' ? '&#9992;' : glyph[kind], iconSize: [27, 27], iconAnchor: [13, 13] })
}

interface Props {
  bounds: Bounds
  fit: number
  locations: Location[]
  selected: string | null
  action: MapAction
  cells?: Cell[]
  metric: CoverageLayer
  cellIndex: number | null
  aircraft?: AircraftMarker[]
  waiting?: Record<string, number>
  onSelect: (id: string) => void
  onPoint: (point: Point) => void
  onMove: (id: string, point: Point) => void
  onCell: (index: number) => void
  onBounds: (bounds: Bounds) => void
}
export default function StudyMap(props: Props) {
  const { bounds, fit, locations, selected, action, cells, metric, cellIndex, aircraft, waiting } = props
  const element = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const tile = useRef<L.TileLayer>(null)
  const groups = useRef<{ objects: L.LayerGroup; grid: L.LayerGroup; area: L.LayerGroup; trace: L.LayerGroup }>(null)
  const renderer = useRef<L.Canvas>(null)
  const selectedCell = useRef<L.Rectangle | null>(null)
  const aircraftLayers = useRef(new Map<string, L.Marker>())
  const objectLayers = useRef(new Map<string, L.Marker>())
  const callbacks = useRef(props)
  callbacks.current = props
  const [basemap, setBasemap] = useState(true)
  const [tileError, setTileError] = useState(false)
  const validBounds = useMemo(() => {
    try { return validateBounds(bounds) } catch { return null }
  }, [bounds])
  useEffect(() => {
    const m = L.map(element.current!, { worldCopyJump: true, minZoom: 2, maxZoom: 19, zoomControl: false })
    L.control.zoom({ position: 'bottomleft' }).addTo(m)
    m.attributionControl.setPrefix(false)
    const layers = { area: L.layerGroup().addTo(m), grid: L.layerGroup().addTo(m),
      objects: L.layerGroup().addTo(m), trace: L.layerGroup().addTo(m) }
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).on('tileerror', () => setTileError(true)).on('tileload', () => setTileError(false))
    m.on('click', (event: L.LeafletMouseEvent) => callbacks.current.onPoint({ lat: event.latlng.lat, lon: event.latlng.wrap().lng }))
    const observer = new ResizeObserver(() => m.invalidateSize({ pan: false }))
    observer.observe(element.current!)
    map.current = m
    groups.current = layers
    renderer.current = L.canvas({ padding: .5 })
    tile.current = tiles
    const markers = aircraftLayers.current
    return () => { observer.disconnect(); m.remove(); markers.clear() }
  }, [])

  useEffect(() => {
    if (basemap) tile.current!.addTo(map.current!)
    else tile.current!.remove()
  }, [basemap])

  useEffect(() => {
    const area = validateBounds(callbacks.current.bounds)
    map.current!.fitBounds(box(area), { padding: [30, 30], maxZoom: 14 })
  }, [fit])

  useEffect(() => {
    groups.current!.area.clearLayers()
    if (validBounds) {
      L.rectangle(box(validBounds), { interactive: false, color: '#315b75', weight: 2, dashArray: '7 6', fillOpacity: .03 }).addTo(groups.current!.area)
    }
  }, [validBounds])

  useEffect(() => {
    const layer = groups.current!.objects
    layer.clearLayers()
    objectLayers.current.clear()
    for (const item of locations) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue
      const label = document.createElement('span')
      label.textContent = item.name
      const marker = L.marker(toLeaflet(item), { icon: icon(item.kind, item.id === selected), keyboard: true, alt: item.name, draggable: true })
      marker.bindTooltip(label)
      marker.on('click', (event: L.LeafletMouseEvent) => {
        if (callbacks.current.action) {
          const point = event.originalEvent instanceof MouseEvent ? map.current!.mouseEventToLatLng(event.originalEvent).wrap() : event.latlng.wrap()
          callbacks.current.onPoint({ lat: point.lat, lon: point.lng })
        }
        else callbacks.current.onSelect(item.id)
      })
      marker.on('dragend', () => {
        const point = marker.getLatLng().wrap()
        callbacks.current.onMove(item.id, { lat: point.lat, lon: point.lng })
      })
      marker.addTo(layer)
      objectLayers.current.set(item.id, marker)
    }
  }, [locations, selected])

  useEffect(() => {
    for (const item of locations) {
      if (item.kind !== 'rescue') continue
      const marker = objectLayers.current.get(item.id)
      const value = item.name + ' · ' + (waiting?.[item.id] ?? item.people) + ' waiting'
      const current = marker?.getTooltip()?.getContent()
      if (current instanceof HTMLElement && current.textContent === value) continue
      const label = document.createElement('span')
      label.textContent = value
      marker?.setTooltipContent(label)
    }
  }, [locations, selected, waiting])

  useEffect(() => {
    const layer = groups.current!.grid
    layer.clearLayers()
    cells?.forEach((cell, index) => {
      L.rectangle(box(cell.bounds), { renderer: renderer.current!, stroke: false, fillColor: coverageColor(cell, metric), fillOpacity: .65,
        bubblingMouseEvents: false }).on('click', (event: L.LeafletMouseEvent) => {
          const actions = callbacks.current
          if (actions.action) actions.onPoint({ lat: event.latlng.lat, lon: event.latlng.wrap().lng })
          else actions.onCell(index)
        }).addTo(layer)
    })
  }, [cells, metric])

  useEffect(() => {
    selectedCell.current?.remove()
    if (cells && cellIndex !== null) {
      selectedCell.current = L.rectangle(box(cells[cellIndex].bounds), { interactive: false, fill: false, weight: 3, color: '#173149' }).addTo(map.current!)
    }
  }, [cells, cellIndex])

  useEffect(() => {
    const markers = aircraftLayers.current
    if (!aircraft) {
      groups.current!.trace.clearLayers()
      markers.clear()
      return
    }
    for (const item of aircraft) {
      const current = markers.get(item.id)
      const label = document.createElement('span')
      label.textContent = item.label
      if (current) { current.setLatLng(toLeaflet(item)); current.setTooltipContent(label) }
      else {
        const marker = L.marker(toLeaflet(item), { icon: icon('aircraft'), zIndexOffset: 500, alt: item.label })
          .bindTooltip(label, { direction: 'top', offset: [0, -13] }).addTo(groups.current!.trace)
        markers.set(item.id, marker)
      }
    }
  }, [aircraft])

  return <section className={'map-panel' + (action ? ' placing' : '')} aria-label="Study map">
    <div className="map" ref={element} />
    <div className="map-tools">
      <button disabled={!validBounds} onClick={() => {
        if (validBounds) map.current!.fitBounds(box(validBounds), { padding: [30, 30], maxZoom: 14 })
      }}>Fit study area</button>
      <button disabled={!validBounds || !locations.length} onClick={() => {
        if (!validBounds) return
        const area = L.latLngBounds(box(validBounds))
        for (const item of locations) {
          if (Number.isFinite(item.lat) && Number.isFinite(item.lon)) area.extend(toLeaflet(item))
        }
        map.current!.fitBounds(area, { padding: [30, 55], maxZoom: 14 })
      }}>Fit all objects</button>
      <button onClick={() => {
        const view = map.current!.getBounds()
        props.onBounds({ south: view.getSouth(), west: view.getWest(), north: view.getNorth(), east: view.getEast() })
      }}>Use map view as bounds</button>
      <button aria-pressed={!basemap} onClick={() => setBasemap(!basemap)}>{!basemap ? 'Show basemap' : 'Hide basemap'}</button>
    </div>
    {!!waiting && <div className="map-demand">Waiting on site <strong>{Object.values(waiting).reduce((sum, value) => sum + value, 0)}</strong></div>}
    <div className="map-key">
      {(Object.keys(glyph) as Kind[]).map(kind => <span key={kind}><i className={'key-icon ' + kind}>{glyph[kind]}</i>{kindLabel[kind]}</span>)}
      {aircraft && <span><i className="key-icon aircraft">&#9992;</i>Aircraft</span>}
      <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Map issue</a>
    </div>
    {basemap && tileError && <p className="tile-note">Basemap unavailable. Study layers remain active.</p>}
    {action && <p className="placing-note">{action === 'move' ? 'Click the map to move the selected object' : 'Click the map to place a ' + kindLabel[action].toLowerCase()}</p>}
  </section>
}
