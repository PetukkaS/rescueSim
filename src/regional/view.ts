/** Derives map layers and tables from a scenario, a recorded run and a playback time. Pure. */
import { distanceKm } from '../model/geo'
import type { FleetUnit } from '../model/regional/coverage'
import type { RunResult, Segment } from '../model/regional/engine'
import { PHASE_COLOR } from '../ui/Plot'
import type { MapAircraft, MapIncident, MapPath, MapSite } from '../ui/MapView'
import type { RegionalScenario } from '../model/regional/types'

export const hhmm = (minute: number) => { const m = Math.max(0, Math.round(minute)); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') }
export const clock = (scn: RegionalScenario, minute: number) => new Date(Date.parse(scn.environment.epoch) + minute * 60_000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'

export function siteLayer(scn: RegionalScenario, t: number): MapSite[] {
  return scn.sites.map(s => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, kind: s.class === 'hospital' ? 'hospital' : s.class === 'port' || s.class === 'pad' ? 'port' : s.class === 'fuel' ? 'fuel' : 'base',
    closed: (s.closures ?? []).some(w => t >= w.from && t < w.to),
    detail: [s.base ? 'Base' : '', s.reception ? 'Reception' + (s.intakeLimit && s.intakeLimit < 1e5 ? ' (limit ' + s.intakeLimit + ')' : '') : '', s.refuel ? 'Refuel' : '', s.pads ? s.pads + ' pad' + (s.pads > 1 ? 's' : '') : ''].filter(Boolean).join(' · ') }))
}

/** Persons picked up and delivered per incident by minute t, from the recorded trace. */
export function progressAt(result: RunResult | null, t: number) {
  const picked = new Map<string, number>(), delivered = new Map<string, number>()
  if (!result?.trace) return { picked, delivered }
  for (const a of result.trace.aircraft) for (const s of a.segments) {
    if (s.end > t) break
    if (s.phase === 'pickup' && s.incident) picked.set(s.incident, (picked.get(s.incident) ?? 0) + (s.people ?? 0))
    if (s.phase === 'unloading') for (const l of s.loads ?? []) delivered.set(l.incident, (delivered.get(l.incident) ?? 0) + l.count)
  }
  return { picked, delivered }
}

export function incidentLayer(scn: RegionalScenario, result: RunResult | null, t: number): MapIncident[] {
  const progress = progressAt(result, t)
  const list = result ? result.outcomes : scn.incidents.map(i => ({ id: i.id, minute: i.minute, lat: i.lat, lon: i.lon, people: i.people, status: 'pending' as const, firstAssign: null as number | null, rejectReason: undefined, category: i.category, priority: i.priority }))
  const names = new Map(scn.incidents.map(i => [i.id, i.name ?? i.category]))
  return list.map(o => {
    const picked = progress.picked.get(o.id) ?? 0, delivered = progress.delivered.get(o.id) ?? 0
    let state: MapIncident['state'] = t < o.minute ? 'future' : 'waiting'
    if (t >= o.minute) {
      if (o.status === 'rejected') state = 'rejected'
      else if (delivered >= o.people) state = 'served'
      else if (picked > 0 || (result && o.firstAssign !== null && t >= o.minute + o.firstAssign)) state = 'active'
      if (result && t >= scn.horizonMinutes && o.status === 'expired') state = 'expired'
    }
    return { id: o.id, lat: o.lat, lon: o.lon, people: o.people, state, detail: '<strong>' + (names.get(o.id) ?? o.id) + '</strong><br>' + o.people + ' persons · priority ' + o.priority + '<br>appears ' + hhmm(o.minute) +
      (t >= o.minute ? '<br>picked up ' + picked + ' · delivered ' + delivered : '') }
  })
}

export function initialFleet(scn: RegionalScenario): FleetUnit[] {
  const sites = new Map(scn.sites.map(s => [s.id, s]))
  const types = new Map(scn.aircraftTypes.map(x => [x.id, x]))
  return scn.fleet.map(a => { const s = sites.get(a.base)!; return { id: a.id, type: a.type, home: a.base, region: a.region, site: a.base, pos: { lat: s.lat, lon: s.lon }, fuelKg: types.get(a.type)!.fuelKg * (a.fuel ?? 1), phase: 'standby', status: 'idle' as const } })
}

export function aircraftLayer(scn: RegionalScenario, fleet: FleetUnit[]): MapAircraft[] {
  const types = new Map(scn.aircraftTypes.map(x => [x.id, x]))
  return fleet.map(u => { const type = types.get(u.type)!
    return { id: u.id, lat: u.pos.lat, lon: u.pos.lon, phase: u.phase, status: u.status, fuel: Math.max(0, Math.min(1, u.fuelKg / type.fuelKg)),
      detail: '<strong>' + u.id + '</strong> · ' + type.name + '<br>' + (u.status === 'down' ? 'out of service' : u.phase) + ' · fuel ' + Math.round(u.fuelKg) + ' kg (' + Math.round(u.fuelKg / type.fuelKg * 100) + '%)' } })
}

/** Trails of flights around the playback time. */
export function pathLayer(result: RunResult | null, t: number, window = 75): MapPath[] {
  if (!result?.trace) return []
  const out: MapPath[] = []
  for (const a of result.trace.aircraft) for (const s of a.segments) {
    if (s.end < t - window || s.start > t + window * .5) continue
    if (distanceKm(s.from, s.to) < .05) continue
    out.push({ points: [[s.from.lat, s.from.lon], [s.to.lat, s.to.lon]], color: PHASE_COLOR[s.phase] ?? '#888', dashed: s.start > t, weight: s.start <= t && t < s.end ? 3.5 : 2, opacity: s.start > t ? .5 : .8, label: a.id + ' · ' + s.phase })
  }
  return out
}

export function segmentTitle(a: { id: string }, s: Segment) {
  return a.id + ' · ' + s.phase + ' · ' + hhmm(s.start) + '–' + hhmm(s.end) + (s.incident ? ' · ' + s.incident : '') + (s.people ? ' · ' + s.people + ' persons' : '')
}
