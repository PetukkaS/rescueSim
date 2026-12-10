import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { cellAt, cellBounds, cellIndexAt } from './model/coverage'
import type { CoverageGrid, CoverageLayer } from './model/coverage'
import type { traceFrame } from './model/playback'
import type { Bounds, Location, Point } from './model/scenario'
import { validateBounds } from './model/validation'
import { capabilities, entityLabel, entityOf, glyph, mapStatus, percent, ramp, timeCutoffs } from './ui'
import type { Entity } from './ui'
import { extentImage, intensityImage, populationImage } from './hazardUi'
import type { HazardView } from './hazardUi'
import { HazardToggles } from './HazardPanel'
import type { HazardLayer } from './model/hazard'

export type Frame = ReturnType<typeof traceFrame>
export type Placement = 'base' | 'fuel' | 'rescue' | 'reception' | 'shelter' | 'care1' | 'care2'
export type MapAction = Placement | 'move' | null
export const placementLabel: Record<Placement, string> = { rescue: 'rescue origin', base: 'operating base', fuel: 'refuel point',
  reception: 'safe reception site', shelter: 'shelter', care1: 'lower-level care site', care2: 'higher-level care site' }

/** Above these counts markers are drawn on a canvas instead of as individual elements. */
const DOM_MARKERS = 300
const DOM_AIRCRAFT = 150

export type Layers = { basemap: boolean; origins: boolean; facilities: boolean; medical: boolean; bases: boolean; aircraft: boolean; routes: boolean; heatmap: boolean }
const layerNames: Record<keyof Layers, string> = { basemap: 'Basemap', heatmap: 'Coverage heatmap', origins: 'Rescue origins',
  facilities: 'Reception and shelters', medical: 'Medical care', bases: 'Bases and fuel', aircraft: 'Aircraft', routes: 'Routes' }
const layerOf: Record<Entity, keyof Layers> = { origin: 'origins', reception: 'facilities', shelter: 'facilities', site: 'facilities',
  care1: 'medical', care2: 'medical', base: 'bases', fuel: 'bases' }
const entityColor: Record<Entity, string> = { origin: '#c2415f', base: '#34495e', fuel: '#8a6414', reception: '#147a62', shelter: '#5b6fb8',
  care1: '#8b4fb3', care2: '#6a2f8f', site: '#6c7580' }

export function cellColor(grid: CoverageGrid, index: number, metric: CoverageLayer) {
  const cell = cellAt(grid, index)
  if (!cell.trials) return mapStatus.noData
  if (metric === 'feasible') return cell.noRoute < cell.trials ? ramp[3] : mapStatus.failure
  if (metric === 'probability' || metric === 'within') {
    const value = metric === 'probability' ? cell.completed : cell.within
    return value ? ramp[Math.min(5, Math.floor(6 * value / cell.trials))] : mapStatus.failure
  }
  if (!cell.completed) return mapStatus.failure
  const mean = cell[metric]?.mean
  if (mean === undefined) return mapStatus.noData
  const band = timeCutoffs.findIndex(cutoff => mean < cutoff)
  return ramp[band < 0 ? 5 : band]
}

/** One image for the whole grid. Rows are resampled so cells stay in place on the Mercator map. */
function heatmapImage(grid: CoverageGrid, metric: CoverageLayer) {
  const { side, bounds } = grid
  const colors = Array.from({ length: side ** 2 }, (_, i) => {
    const hex = parseInt(cellColor(grid, i, metric).slice(1), 16)
    return [hex >> 16, (hex >> 8) & 255, hex & 255]
  })
  const size = Math.max(side, Math.min(1024, side * 8))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')!
  const image = context.createImageData(size, size)
  const rad = Math.PI / 180
  const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * rad / 2))
  const top = mercator(bounds.north), bottom = mercator(bounds.south)
  for (let row = 0; row < size; row++) {
    const lat = (2 * Math.atan(Math.exp(top + (bottom - top) * (row + .5) / size)) - Math.PI / 2) / rad
    const y = Math.min(side - 1, Math.max(0, Math.floor((lat - bounds.south) / (bounds.north - bounds.south) * side)))
    for (let column = 0; column < size; column++) {
      const color = colors[y * side + Math.floor((column + .5) / size * side)]
      image.data.set([color[0], color[1], color[2], 255], (row * size + column) * 4)
    }
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

const toLeaflet = (point: Point): L.LatLngTuple => [point.lat, point.lon]
const box = (bounds: Bounds): [L.LatLngTuple, L.LatLngTuple] => [[bounds.south, bounds.west], [bounds.north, bounds.east]]
const text = (content: string) => { const element = document.createElement('span'); element.textContent = content; return element }
const icon = (kind: Entity | 'aircraft', selected: boolean, badge?: string) => L.divIcon({
  className: 'pin ' + kind + (selected ? ' selected' : ''),
  html: glyph[kind] + (badge ? '<b>' + badge + '</b>' : ''), iconSize: [28, 28], iconAnchor: [14, 14] })

interface Props {
  bounds: Bounds
  fit: number
  insets: { left: number; right: number; top: number; bottom: number }
  locations: Location[]
  selected: string | null
  action: MapAction
  grid?: CoverageGrid
  metric: CoverageLayer
  cellIndex: number | null
  frame?: Frame | null
  hazard: HazardLayer | null
  hazardView: HazardView
  setHazardView: (view: HazardView) => void
  thresholds: readonly number[]
  /** Replaces the badge and colour of rescue origins, for reach and service displays. */
  siteMarks: Map<string, { color: string; badge: string; detail: string }> | null
  onSelect: (id: string) => void
  onPoint: (point: Point) => void
  onMove: (id: string, point: Point) => void
  onCell: (index: number) => void
  onBounds: (bounds: Bounds) => void
}

export default function StudyMap(props: Props) {
  const { bounds, fit, locations, selected, action, grid, metric, cellIndex, frame, hazard, hazardView, thresholds, siteMarks } = props
  const element = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const tile = useRef<L.TileLayer>(null)
  const hazardGroup = useRef<L.LayerGroup>(null)
  const groups = useRef<{ area: L.LayerGroup; heat: L.LayerGroup; routes: L.LayerGroup; objects: L.LayerGroup; aircraft: L.LayerGroup }>(null)
  const canvas = useRef<L.Canvas>(null)
  const markers = useRef(new Map<string, L.Marker | L.CircleMarker>())
  const aircraftMarkers = useRef(new Map<string, L.Marker | L.CircleMarker>())
  const callbacks = useRef(props)
  callbacks.current = props
  const [layers, setLayers] = useState<Layers>({ basemap: true, origins: true, facilities: true, medical: true, bases: true, aircraft: true, routes: true, heatmap: true })
  const [layersOpen, setLayersOpen] = useState(false)
  const [tileError, setTileError] = useState(false)
  const validBounds = useMemo(() => { try { return validateBounds(bounds) } catch { return null } }, [bounds])

  const fitTo = (area: L.LatLngBoundsExpression) => {
    const { insets } = callbacks.current
    map.current!.fitBounds(area, { paddingTopLeft: [insets.left + 24, insets.top + 24], paddingBottomRight: [insets.right + 24, insets.bottom + 24], maxZoom: 14 })
  }

  useEffect(() => {
    const m = L.map(element.current!, { worldCopyJump: true, minZoom: 2, maxZoom: 19, zoomControl: false, zoomSnap: .25 })
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    L.control.scale({ position: 'bottomright', imperial: false }).addTo(m)
    m.attributionControl.setPrefix(false)
    m.createPane('heat').style.zIndex = '250'
    m.createPane('hazard').style.zIndex = '240'
    hazardGroup.current = L.layerGroup().addTo(m)
    const created = { area: L.layerGroup().addTo(m), heat: L.layerGroup().addTo(m), routes: L.layerGroup().addTo(m),
      objects: L.layerGroup().addTo(m), aircraft: L.layerGroup().addTo(m) }
    tile.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://www.openstreetmap.org/fixthemap">Map issue</a>',
    }).on('tileerror', () => setTileError(true)).on('tileload', () => setTileError(false))
    m.on('click', (event: L.LeafletMouseEvent) => {
      const point = event.latlng.wrap()
      const current = callbacks.current
      if (!current.action && current.grid) {
        const index = cellIndexAt(current.grid, point.lat, point.lng)
        if (index !== null) { current.onCell(index); return }
      }
      current.onPoint({ lat: point.lat, lon: point.lng })
    })
    const observer = new ResizeObserver(() => m.invalidateSize({ pan: false }))
    observer.observe(element.current!)
    map.current = m
    groups.current = created
    canvas.current = L.canvas({ padding: .5 })
    const stored = markers.current, flying = aircraftMarkers.current
    return () => { observer.disconnect(); m.remove(); stored.clear(); flying.clear() }
  }, [])

  const intensity = useMemo(() => hazard && hazardView.intensity ? intensityImage(hazard, thresholds) : null, [hazard, hazardView.intensity, thresholds])
  const extent = useMemo(() => hazard && hazardView.extent && !hazard.outlines ? extentImage(hazard) : null, [hazard, hazardView.extent])
  const people = useMemo(() => hazard?.population && hazardView.population ? populationImage(hazard) : null, [hazard, hazardView.population])
  useEffect(() => {
    const layer = hazardGroup.current!
    layer.clearLayers()
    if (!hazard) return
    const options = { pane: 'hazard', className: 'hazard-image', interactive: false, opacity: hazardView.opacity }
    for (const url of [intensity, people, extent]) if (url) L.imageOverlay(url, box(hazard.bounds), options).addTo(layer)
    if (hazardView.extent && hazard.outlines) for (const ring of hazard.outlines) {
      L.polyline(ring.map(([lon, lat]) => [lat, lon] as L.LatLngTuple), { renderer: canvas.current!, interactive: false, color: '#e8590c', weight: 1.5 }).addTo(layer)
    }
  }, [hazard, intensity, extent, people, hazardView.extent, hazardView.opacity])

  // First wave arrival points, filled once playback time has passed them.
  const clock = frame?.time ?? null
  const arrived = clock === null ? -1 : hazard?.arrivals?.filter(item => item.minutes <= clock).length ?? 0
  useEffect(() => {
    if (!hazard?.arrivals || !hazardView.arrivals) return
    const marks = hazard.arrivals.map(item => {
      const reached = clock !== null && item.minutes <= clock
      return L.circleMarker(toLeaflet(item), { radius: reached ? 9 : 6, weight: 2, color: '#0b2c6b', fillColor: reached ? '#e8590c' : '#ffffff', fillOpacity: .95 })
        .bindTooltip(text(item.name + ' · wave ' + item.minutes + ' min'), { permanent: true, direction: 'left', offset: [-8, 0], className: 'arrival' })
        .addTo(map.current!)
    })
    return () => { for (const mark of marks) mark.remove() }
  }, [hazard, hazardView.arrivals, arrived])

  useEffect(() => {
    if (layers.basemap) tile.current!.addTo(map.current!)
    else tile.current!.remove()
  }, [layers.basemap])

  useEffect(() => {
    try { fitTo(box(validateBounds(callbacks.current.bounds))) } catch { /* Keep the view while bounds are being edited. */ }
  }, [fit])

  useEffect(() => {
    groups.current!.area.clearLayers()
    if (validBounds) L.rectangle(box(validBounds), { interactive: false, className: 'study-area', weight: 1.5, dashArray: '6 6', fill: false }).addTo(groups.current!.area)
  }, [validBounds])

  // Static facility markers. Playback updates only their badges and tooltips.
  useEffect(() => {
    const layer = groups.current!.objects
    layer.clearLayers()
    markers.current.clear()
    const compact = locations.length > DOM_MARKERS
    for (const item of locations) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue
      const entity = entityOf(item)
      if (!layers[layerOf[entity]]) continue
      const marker = compact && item.id !== selected ?
        L.circleMarker(toLeaflet(item), { renderer: canvas.current!, radius: 4, weight: 1, color: '#fff', fillColor: entityColor[entity], fillOpacity: 1, bubblingMouseEvents: false }) :
        L.marker(toLeaflet(item), { icon: icon(entity, item.id === selected), keyboard: true, draggable: true })
      marker.bindTooltip(text(item.name + ' · ' + capabilities(item).join(', ')), { direction: 'top', offset: [0, -12] })
      marker.on('click', (event: L.LeafletMouseEvent) => {
        if (callbacks.current.action) {
          const point = event.latlng.wrap()
          callbacks.current.onPoint({ lat: point.lat, lon: point.lng })
        } else callbacks.current.onSelect(item.id)
      })
      if (marker instanceof L.Marker) marker.on('dragend', () => {
        const point = marker.getLatLng().wrap()
        callbacks.current.onMove(item.id, { lat: point.lat, lon: point.lng })
      })
      marker.addTo(layer)
      if (marker instanceof L.Marker) {
        const element = marker.getElement()!
        element.setAttribute('aria-label', item.name + ', ' + entityLabel[entity])
        element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); callbacks.current.onSelect(item.id) } })
      }
      markers.current.set(item.id, marker)
    }
  }, [locations, selected, layers])

  // Reach and service colouring of rescue origins.
  useEffect(() => {
    for (const item of locations) {
      const marker = markers.current.get(item.id)
      if (item.kind !== 'rescue' || !marker) continue
      const mark = siteMarks?.get(item.id)
      if (marker instanceof L.Marker) {
        const element = marker.getElement()
        if (element) element.style.background = mark?.color ?? ''
      } else marker.setStyle({ fillColor: mark?.color ?? entityColor.origin })
    }
  }, [locations, selected, layers, siteMarks])

  useEffect(() => {
    if (locations.length > DOM_MARKERS) return
    const waiting = new Map(frame?.sites.map(site => [site.id, site.waiting]))
    const facilities = new Map(frame?.facilities.map(item => [item.id, item]))
    for (const item of locations) {
      const marker = markers.current.get(item.id)
      if (!(marker instanceof L.Marker)) continue
      let badge = '', detail = capabilities(item).join(', ')
      if (item.kind === 'rescue') {
        const people = waiting.get(item.id) ?? item.people
        // The unplayed view at minute 0 and result colouring describe all demand, so nothing is pending there.
        const pending = !siteMarks && !!frame && frame.time > 0 && (item.releaseMinutes ?? 0) > frame.time
        const mark = siteMarks?.get(item.id)
        badge = pending ? '' : mark ? mark.badge : String(people)
        detail = pending ? item.people + ' people, appearing at minute ' + item.releaseMinutes : mark ? mark.detail : people + ' waiting'
        marker.getElement()?.classList.toggle('pending', pending)
      }
      const state = facilities.get(item.id)
      if (state) {
        const held = state.reception + state.shelter + state.care1 + state.care2
        const queued = state.triageQueue + state.pendingCare1 + state.pendingCare2 + state.pendingShelter
        if (held) badge = String(held)
        detail = 'reception ' + state.reception + ' · shelter ' + state.shelter + ' · lower care ' + state.care1 + ' · higher care ' + state.care2 +
          (queued ? ' · ' + queued + ' queued' : '')
        marker.getElement()?.classList.toggle('queued', queued > 0)
      } else marker.getElement()?.classList.remove('queued')
      const element = marker.getElement()
      if (element) {
        let bold = element.querySelector('b')
        if (!bold && badge) bold = element.appendChild(document.createElement('b'))
        if (bold) { bold.textContent = badge; bold.hidden = !badge }
      }
      marker.setTooltipContent(text(item.name + ' · ' + detail))
    }
  }, [locations, selected, layers, frame, siteMarks])

  const image = useMemo(() => grid ? heatmapImage(grid, metric) : null, [grid, metric])
  useEffect(() => {
    const layer = groups.current!.heat
    layer.clearLayers()
    if (grid && image && layers.heatmap) L.imageOverlay(image, box(grid.bounds), { pane: 'heat', className: 'heatmap', interactive: false }).addTo(layer)
  }, [grid, image, layers.heatmap])

  useEffect(() => {
    if (!grid || cellIndex === null || cellIndex >= grid.side ** 2) return
    const outline = L.rectangle(box(cellBounds(grid.bounds, grid.side, cellIndex)), { interactive: false, fill: false, weight: 3, className: 'cell-outline' }).addTo(map.current!)
    return () => { outline.remove() }
  }, [grid, cellIndex])

  useEffect(() => {
    const routes = groups.current!.routes
    routes.clearLayers()
    if (!frame || !layers.routes) return
    for (const mission of frame.active.slice(0, 400)) {
      L.polyline([toLeaflet(mission.from), toLeaflet(mission.to)], { renderer: canvas.current!, interactive: false, weight: 2.5, opacity: .85,
        color: mission.task === 'primary' ? '#d9480f' : mission.task === 'medical' ? '#8b4fb3' : '#5b6fb8',
        dashArray: mission.task === 'primary' ? undefined : mission.task === 'medical' ? '8 6' : '2 6' }).addTo(routes)
    }
    for (const move of frame.abstract.slice(0, 200)) {
      L.polyline([toLeaflet(move.from), toLeaflet(move.to)], { renderer: canvas.current!, interactive: false, weight: 1.5, color: '#7d8794', dashArray: '14 8' }).addTo(routes)
    }
  }, [frame, layers.routes])

  useEffect(() => {
    const store = aircraftMarkers.current
    const layer = groups.current!.aircraft
    if (!frame || !layers.aircraft) {
      layer.clearLayers()
      store.clear()
      return
    }
    const compact = frame.aircraft.length > DOM_AIRCRAFT
    for (const item of frame.aircraft) {
      const label = item.id + ' · ' + item.state + ' · fuel ' + percent(item.fuel) + ' · load ' + item.load
      let marker = store.get(item.id)
      if (marker) { marker.setLatLng(toLeaflet(item)); marker.setTooltipContent(text(label)) }
      else {
        marker = compact ? L.circleMarker(toLeaflet(item), { renderer: canvas.current!, radius: 3.5, weight: 1, color: '#102b40', fillColor: '#ffd168', fillOpacity: 1 }) :
          L.marker(toLeaflet(item), { icon: icon('aircraft', false), zIndexOffset: 800, keyboard: false })
        marker.bindTooltip(text(label), { direction: 'top', offset: [0, -12] }).addTo(layer)
        if (marker instanceof L.Marker) marker.getElement()!.setAttribute('aria-label', 'Helicopter ' + item.id)
        store.set(item.id, marker)
      }
      if (marker instanceof L.Marker) marker.getElement()?.classList.toggle('idle', item.state === 'available')
    }
  }, [frame, layers.aircraft])

  const present = useMemo(() => [...new Set(locations.map(entityOf))], [locations])
  return <section className={'map-area' + (action ? ' placing' : '')} aria-label="Study map">
    <div className="map" ref={element} />
    <div className="map-tools glass" role="toolbar" aria-label="Map tools">
      <button disabled={!validBounds} onClick={() => fitTo(box(validBounds!))}>Fit area</button>
      <button disabled={!validBounds || !locations.length} onClick={() => {
        const area = L.latLngBounds(box(validBounds!))
        for (const item of locations) if (Number.isFinite(item.lat) && Number.isFinite(item.lon)) area.extend(toLeaflet(item))
        fitTo(area)
      }}>Fit all</button>
      <button title="Use the visible map, excluding panels, as the study area" onClick={() => {
        const m = map.current!, size = m.getSize(), { insets } = callbacks.current
        const a = m.containerPointToLatLng([insets.left, insets.top]), b = m.containerPointToLatLng([size.x - insets.right, size.y - insets.bottom])
        props.onBounds({ south: b.lat, west: a.lng, north: a.lat, east: b.lng })
      }}>View as area</button>
      <button aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}>Layers and legend</button>
    </div>
    {layersOpen && <div className="map-legend glass">
      {hazard && <HazardToggles layer={hazard} view={hazardView} setView={props.setHazardView} thresholds={thresholds} />}
      <fieldset><legend>Display layers</legend>
        {(Object.keys(layerNames) as (keyof Layers)[]).map(key => <label key={key} className="check">
          <input type="checkbox" checked={layers[key]} onChange={event => setLayers({ ...layers, [key]: event.target.checked })} />{layerNames[key]}</label>)}
      </fieldset>
      <ul>
        {present.map(entity => <li key={entity}><i className={'pin key ' + entity} dangerouslySetInnerHTML={{ __html: glyph[entity] }} />{entityLabel[entity]}</li>)}
        <li><i className="pin key aircraft" dangerouslySetInnerHTML={{ __html: glyph.aircraft }} />Helicopter</li>
        <li><i className="route primary" />Primary rescue flight</li>
        <li><i className="route medical" />Medical transfer flight</li>
        <li><i className="route shelter" />Shelter transfer flight</li>
        <li><i className="route abstract" />Abstract transport (not flown)</li>
      </ul>
    </div>}
    {layers.basemap && tileError && <p className="map-note glass">Basemap unavailable. Study layers remain active.</p>}
    {action && <p className="map-note placing-note glass" role="status">{action === 'move' ? 'Click the map to move the selected object' :
      'Click the map to place a ' + placementLabel[action]} · Esc cancels</p>}
  </section>
}
