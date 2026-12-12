/** Stress variants for resilience comparison. Each changes one thing in the scenario; all run on the same replication indices. */
import { distanceKm } from '../geo'
import type { MmScenario } from './types'

export interface Variant { id: string; label: string; note: string; apply: (s: MmScenario) => MmScenario }

export function resilienceVariants(base: MmScenario): Variant[] {
  const list: Variant[] = [{ id: 'as-modelled', label: 'As modelled', note: 'The scenario unchanged.', apply: s => s }]
  if (base.outages?.some(o => o.cause === 'flooding')) list.push({ id: 'dry', label: 'Without flooding closures', note: 'Counterfactual: roads and sites stay open. The people still need rescue.', apply: s => ({ ...s, outages: (s.outages ?? []).filter(o => o.cause !== 'flooding') }) })
  if (base.assets.some(a => a.mode === 'air')) list.push({ id: 'no-air', label: 'No helicopters', note: 'All air assets removed.', apply: s => ({ ...s, assets: s.assets.filter(a => a.mode !== 'air') }) })
  if (base.assets.filter(a => a.mode === 'road').length > 1) list.push({ id: 'half-ground', label: 'Half the ground fleet', note: 'Every second road vehicle removed.', apply: s => { let k = 0; return { ...s, assets: s.assets.filter(a => a.mode !== 'road' || (k++ % 2 === 0)) } } })
  const hospitals = base.nodes.filter(n => n.reception && n.kind === 'hospital')
  if (hospitals.length > 1) {
    // The hospital nearest to the exposure-weighted centre of demand (or of the scheduled incidents), which is the one the system leans on most.
    const pts = base.hazard?.blocks.map(b => ({ lat: b.lat, lon: b.lon, w: b.exposed })) ?? base.incidents.map(i => ({ lat: i.lat, lon: i.lon, w: i.people }))
    const w = pts.reduce((n, p) => n + p.w, 0) || 1
    const c = { lat: pts.reduce((n, p) => n + p.lat * p.w, 0) / w, lon: pts.reduce((n, p) => n + p.lon * p.w, 0) / w }
    const h = [...hospitals].sort((x, y) => distanceKm(x, c) - distanceKm(y, c) || (x.id < y.id ? -1 : 1))[0]
    list.push({ id: 'lose-hospital', label: 'Nearest hospital out for 24 h', note: h.name + ' (nearest to the centre of demand) closed from the start for 24 hours.', apply: s2 => ({ ...s2, outages: [...(s2.outages ?? []), { id: 'extra-' + h.id, label: h.name + ' out of service', target: 'node', ref: h.id, from: 0, to: 1440, cause: 'manual' }] }) })
  }
  return list
}
