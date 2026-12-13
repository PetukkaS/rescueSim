import { distanceKm } from '../model/geo'
import type { Point } from '../model/scenario'
import type { RunResult, Segment } from '../model/multimodal/engine'
import type { MmScenario } from '../model/multimodal/types'
import type { MapAircraft, MapIncident, MapPath, MapSite } from '../ui/MapView'

/** Point at fraction f of a polyline by length. */
export function along(path: Point[], f: number): Point {
  if (path.length === 1) return path[0]
  const lens: number[] = []; let total = 0
  for (let i = 0; i + 1 < path.length; i++) { const d = distanceKm(path[i], path[i + 1]); lens.push(d); total += d }
  let target = total * Math.max(0, Math.min(1, f))
  for (let i = 0; i < lens.length; i++) {
    if (target <= lens[i] || i === lens.length - 1) { const u = lens[i] > 0 ? Math.min(1, target / lens[i]) : 0; return { lat: path[i].lat + (path[i + 1].lat - path[i].lat) * u, lon: path[i].lon + (path[i + 1].lon - path[i].lon) * u } }
    target -= lens[i]
  }
  return path[path.length - 1]
}

export const MODE_LABEL = { air: 'helicopter', sea: 'vessel', road: 'ground' } as const
export function assetLayer(scn: MmScenario, result: RunResult | null, t: number): MapAircraft[] {
  const bySegment = new Map<string, Segment[]>()
  for (const s of result?.segments ?? []) { if (!bySegment.has(s.asset)) bySegment.set(s.asset, []); bySegment.get(s.asset)!.push(s) }
  return scn.assets.map(a => {
    const base = scn.nodes.find(n => n.id === a.base)!
    const segs = bySegment.get(a.id) ?? []
    const s = segs.find(x => t >= x.start && t < x.end)
    const pos = s ? along(s.path, s.end > s.start ? (t - s.start) / (s.end - s.start) : 1) : base
    return { id: a.id, lat: pos.lat, lon: pos.lon, phase: s?.phase ?? 'standby', fuel: s ? s.persons / a.capacity : 0, status: s ? 'active' : 'idle',
      detail: a.name + ' (' + a.kind + ')' + (s ? ': ' + s.phase + (s.persons ? ', ' + s.persons + ' persons' : '') : ': at base') }
  })
}
export const siteLayer = (scn: MmScenario): MapSite[] => scn.nodes.map(n => ({ id: n.id, name: n.name, lat: n.lat, lon: n.lon, kind: n.kind === 'hospital' || n.kind === 'shelter' ? 'hospital' : n.kind === 'port' ? 'port' : n.refuel ? 'fuel' : 'base',
  detail: n.name + ' (' + n.kind + '; ' + n.modes.join(', ') + (n.reception ? '; reception' : '') + (n.transfer ? '; transfer' : '') + (n.intakeLimit ? '; intake ' + n.intakeLimit : '') + ')' }))
export function incidentLayer(scn: MmScenario, result: RunResult | null, t: number): MapIncident[] {
  return scn.incidents.concat(result ? [] : []).map(i => {
    const o = result?.outcomes.find(x => x.id === i.id)
    const state: MapIncident['state'] = t < i.minute ? 'future' : !o ? 'waiting' : o.completed !== null && t >= o.minute + o.completed ? 'served' : result!.trips.some(x => x.incident === i.id && x.start <= t) ? 'active' : 'waiting'
    return { id: i.id, lat: i.lat, lon: i.lon, people: i.people, state, detail: (i.name ?? i.id) + ': ' + i.people + ' persons' + (o ? ', delivered ' + o.delivered : '') }
  })
}
export const landPaths = (scn: MmScenario): MapPath[] => scn.land.map(l => ({ points: [...l.ring, l.ring[0]] as [number, number][], color: '#7a7f55', weight: 1.2, opacity: .7 }))
export const tripPaths = (result: RunResult | null, t: number, window = 90): MapPath[] => !result ? [] : result.segments.filter(s => s.path.length > 1 && s.start <= t && s.end >= t - window && s.phase !== 'return')
  .map(s => ({ points: s.path.map(p => [p.lat, p.lon] as [number, number]), color: s.mode === 'air' ? '#257de0' : s.mode === 'sea' ? '#00977c' : '#c2415f', dashed: s.phase === 'out', weight: 2.5, opacity: .8 }))
