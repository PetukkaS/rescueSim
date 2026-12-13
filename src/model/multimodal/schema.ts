import { libraryProfile } from '../regional/aircraft'
import { environmentIssues } from '../regional/schema'
import { MM_POLICIES, MM_SCHEMA } from './types'
import type { MmScenario } from './types'

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Human-readable problems of a scenario; empty when it can be simulated. */
export function mmIssues(s: MmScenario): string[] {
  const out: string[] = []
  const ids = new Set<string>()
  for (const n of s.nodes) {
    if (ids.has(n.id)) out.push('Duplicate node id ' + n.id); ids.add(n.id)
    if (!finite(n.lat) || !finite(n.lon) || Math.abs(n.lat) > 90 || Math.abs(n.lon) > 180) out.push('Node ' + n.id + ' has an invalid position')
    if (!n.modes.length) out.push('Node ' + n.id + ' admits no mode')
  }
  if (!s.nodes.some(n => n.reception)) out.push('At least one node must accept people for good')
  const aids = new Set<string>()
  for (const a of s.assets) {
    if (aids.has(a.id)) out.push('Duplicate asset id ' + a.id); aids.add(a.id)
    if (!ids.has(a.base)) out.push('Asset ' + a.id + ' is stationed at unknown node ' + a.base)
    else if (!s.nodes.find(n => n.id === a.base)!.modes.includes(a.mode)) out.push('Asset ' + a.id + ' cannot operate from ' + a.base + ' (the node does not admit ' + a.mode + ')')
    if (!(a.capacity >= 1) || !(a.stretchers >= 0) || a.stretchers > a.capacity) out.push('Asset ' + a.id + ' has an invalid capacity or stretcher count')
    if (a.mode === 'air' && !(a.aircraft && libraryProfile(a.aircraft))) out.push('Asset ' + a.id + ' needs a library aircraft')
    if (a.mode === 'sea' && !(finite(a.speed) && a.speed > 0)) out.push('Vessel ' + a.id + ' needs a speed in knots')
    if (!finite(a.loadMinutes) || !finite(a.loadPerPerson) || a.loadMinutes < 0 || a.loadPerPerson < 0) out.push('Asset ' + a.id + ' has invalid load times')
  }
  const lids = new Set<string>()
  for (const l of s.links) {
    if (lids.has(l.id)) out.push('Duplicate link id ' + l.id); lids.add(l.id)
    if (!ids.has(l.a) || !ids.has(l.b)) out.push('Link ' + l.id + ' joins an unknown node')
    if (!(l.km > 0) || !(l.speedKmh > 0)) out.push('Link ' + l.id + ' needs a positive length and speed')
  }
  for (const l of s.land) if (!Array.isArray(l.ring) || l.ring.length < 3 || l.ring.some(p => !finite(p[0]) || !finite(p[1]))) out.push('Land ' + l.id + ' is not a polygon')
  if (s.land.reduce((n, l) => n + l.ring.length, 0) > 5000) out.push('Too many coastline vertices (limit 5000)')
  for (const i of s.incidents) if (!finite(i.lat) || !finite(i.lon) || !(i.people >= 1) || i.stretchers > i.people) out.push('Incident ' + i.id + ' is invalid')
  if (!(s.horizonMinutes >= 60 && s.horizonMinutes <= 30 * 1440)) out.push('The horizon must be between 1 hour and 30 days')
  if (!MM_POLICIES.includes(s.policy)) out.push('Unknown policy ' + s.policy)
  if (!(s.seaMarginKm >= 0 && s.seaMarginKm <= 20) || !(s.accessKmh > 0) || !(s.accessMaxKm >= 0)) out.push('Invalid routing parameters')
  for (const o of s.outages ?? []) {
    const pool = o.target === 'node' ? ids : o.target === 'link' ? lids : aids
    if (!['node', 'link', 'asset'].includes(o.target) || !pool.has(o.ref)) out.push('Outage ' + o.id + ' refers to an unknown ' + o.target + ' ' + o.ref)
    if (!finite(o.from) || !finite(o.to) || o.to <= o.from) out.push('Outage ' + o.id + ' needs an end after its start')
  }
  const h = s.hazard
  if (h) {
    const d = h.display
    if (!d || !(d.rows >= 1 && d.cols >= 1) || d.maxDepthM?.length !== d.rows * d.cols || d.arrivalMin?.length !== d.rows * d.cols) out.push('The hazard display grid is inconsistent')
    if (!Array.isArray(h.blocks) || h.blocks.length > 5000 || h.blocks.some(b => !finite(b.lat) || !finite(b.lon) || !(b.exposed >= 0) || !finite(b.arrivalMin))) out.push('The hazard blocks are invalid')
    if (!(h.trappedShare >= 0 && h.trappedShare <= 1) || !(h.groupMax >= 1) || !(h.delayMean >= 0) || !(h.stretcherShare >= 0 && h.stretcherShare <= 1)) out.push('The hazard demand parameters are invalid')
    const m = h.timeModel
    if (!m || !(m.riseMin > 0 && m.holdMin >= 0 && m.recedeMin > 0 && m.residual >= 0 && m.residual <= 1 && m.inlandKmh > 0)) out.push('The hazard time model is invalid')
  }
  out.push(...environmentIssues(s.environment))
  return out
}

export const exportMm = (s: MmScenario) => JSON.stringify(s, null, 1)

export function importMm(text: string): MmScenario {
  let raw: any
  try { raw = JSON.parse(text) } catch { throw new Error('Not valid JSON') }
  if (!raw || raw.kind !== 'multimodal') throw new Error('Not a RescueSim multimodal scenario')
  if (raw.schema !== MM_SCHEMA) throw new Error('Unsupported multimodal schema ' + raw.schema)
  for (const key of ['nodes', 'assets', 'links', 'land', 'incidents']) if (!Array.isArray(raw[key])) throw new Error('Missing list: ' + key)
  const issues = mmIssues(raw as MmScenario)
  if (issues.length) throw new Error(issues.slice(0, 4).join('; '))
  return raw as MmScenario
}
