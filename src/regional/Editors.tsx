/** Scenario editors for the regional missions mode. Every edit returns a new scenario; results are cleared by the caller. */
import { useState } from 'react'
import type { GridField } from '../model/regional/environment'
import { environmentIssues } from '../model/regional/schema'
import { AIRCRAFT_LIBRARY, profileIssues } from '../model/regional/aircraft'
import type { AircraftType } from '../model/regional/aircraft'
import { REGIONAL_SCENARIOS, REGIONAL_TITLES } from '../model/regional/scenarios'
import type { RegionalId } from '../model/regional/scenarios'
import { DISPATCH_POLICIES } from '../model/regional/types'
import type { DispatchPolicyId, Incident, RegionalScenario } from '../model/regional/types'
import { Check, Numeric, Select } from '../Fields'

export const POLICY_LABEL: Record<DispatchPolicyId, string> = { random: 'Feasible random (baseline)', nearest: 'Nearest available feasible', 'earliest-arrival': 'Earliest estimated arrival',
  'earliest-completion': 'Earliest estimated completion', 'priority-weighted': 'Priority-weighted', 'capability-aware': 'Capability-aware', 'coverage-preserving': 'Coverage-preserving' }
export const POLICY_HELP: Record<DispatchPolicyId, string> = {
  random: 'Picks uniformly among feasible aircraft. A reference for how much a policy helps.',
  nearest: 'The feasible aircraft whose base is geographically nearest. Ignores speed and queues.',
  'earliest-arrival': 'The feasible aircraft that can be on scene first, including preparation, wind and refuelling. Incidents are served first come, first served.',
  'earliest-completion': 'The aircraft that will be available again soonest after the sortie. Favours short missions.',
  'priority-weighted': 'Like earliest arrival, but incidents are served in priority order (1 first), then by age.',
  'capability-aware': 'Among aircraft arriving within 10 minutes of the fastest, picks the smallest sufficient one, keeping large or hoist-equipped aircraft free.',
  'coverage-preserving': 'Priority order, with a 15 minute penalty for taking the last idle aircraft from a base. With repositioning on, idle aircraft move to empty bases.',
}
const GALLERY: RegionalId[] = ['baltic', 'baltic-environment', 'wilderness', 'finland', 'cascadia-expanded', 'cascadia-flooded']
const GLANCE: Record<RegionalId, string> = {
  baltic: '12 aircraft of 7 types, 3 countries, 8 incidents, 158 persons, hoist, fog and wind.',
  'baltic-environment': 'The same, with a moving synthetic gale field, an icing region, a restricted polygon and detour routing.',
  wilderness: '9 aircraft, dispersed requests over 1000 km, sparse fuel, winter light and storm.',
  finland: '12 aircraft, 10 bases, 10 hospitals, population-weighted demand. Used for the operations mode too.',
  'cascadia-expanded': '13 aircraft, 9 coastal groups of 60–300 persons, tight deadlines.',
  'cascadia-flooded': 'The same, with coastal bases, hospitals and camp closed from minute 25.',
}

export function Gallery({ current, onLoad, onDemo }: { current: string; onLoad: (id: RegionalId) => void; onDemo: () => void }) {
  return <div className="demos">
    <button className="case-button" onClick={onDemo}><strong>Guided Baltic demonstration</strong><span>A fictional ferry emergency in seven steps</span></button>
    {GALLERY.map(id => <button key={id} aria-pressed={current === id} onClick={() => onLoad(id)}><strong>{REGIONAL_TITLES[id]}</strong><span>{GLANCE[id]}</span></button>)}
  </div>
}

const patch = <T,>(list: T[], index: number, change: Partial<T>) => list.map((item, i) => i === index ? { ...item, ...change } : item)

export function SettingsTab({ s, set }: { s: RegionalScenario; set: (s: RegionalScenario) => void }) {
  const d = s.dispatch
  return <div className="panel-stack">
    <p className="assumption"><strong>Fictional exercise.</strong> Real places, invented operations. Not a planning tool.</p>
    <h4>{s.name}</h4><p className="muted">{s.description}</p>
    <Select label="Dispatch policy" value={d.policy} options={Object.fromEntries(DISPATCH_POLICIES.map(p => [p, POLICY_LABEL[p]])) as Record<DispatchPolicyId, string>} onChange={policy => set({ ...s, dispatch: { ...d, policy } })} />
    <p className="muted">{POLICY_HELP[d.policy]}</p>
    <div className="fields">
      <Numeric label="Horizon, hours" value={s.horizonMinutes / 60} step={1} onChange={h => set({ ...s, horizonMinutes: Math.max(1, h) * 60 })} />
      <Numeric label="Pickups per sortie" value={d.maxPickups} onChange={maxPickups => set({ ...s, dispatch: { ...d, maxPickups: Math.max(1, Math.min(4, maxPickups)) } })} hint="Further stops are added when seats remain and the detour is short." />
      <Numeric label="Max detour, min" value={d.maxDetourMinutes} onChange={maxDetourMinutes => set({ ...s, dispatch: { ...d, maxDetourMinutes } })} />
      <Numeric label="Coverage threshold, min" value={s.coverageMinutes} onChange={coverageMinutes => set({ ...s, coverageMinutes })} />
    </div>
    <Check checked={d.mutualAssistance} onChange={mutualAssistance => set({ ...s, dispatch: { ...d, mutualAssistance } })}>Mutual assistance across regions</Check>
    <Check checked={d.repositioning} onChange={repositioning => set({ ...s, dispatch: { ...d, repositioning } })}>Reposition idle aircraft to empty bases (coverage-preserving only)</Check>
    <div className="fields">
      <Numeric label="Regional reserve, aircraft" value={d.reserveAircraft} onChange={reserveAircraft => set({ ...s, dispatch: { ...d, reserveAircraft: Math.max(0, reserveAircraft) } })} hint="Idle aircraft per region kept for urgent incidents." />
      <Numeric label="Reserve for priority ≤" value={d.reservePriority} onChange={reservePriority => set({ ...s, dispatch: { ...d, reservePriority } })} />
    </div>
    <details><summary>Seeds and variability</summary>
      <p className="muted">Scenario, simulation and policy seeds are separate streams. Service-time variation draws from the simulation seed.</p>
      <div className="fields">
        <Numeric label="Scenario seed" value={s.seeds.scenario} onChange={v => set({ ...s, seeds: { ...s.seeds, scenario: v } })} />
        <Numeric label="Simulation seed" value={s.seeds.simulation} onChange={v => set({ ...s, seeds: { ...s.seeds, simulation: v } })} />
        <Numeric label="Policy seed" value={s.seeds.policy} onChange={v => set({ ...s, seeds: { ...s.seeds, policy: v } })} />
        <Numeric label="Service-time variation" value={s.jitter} step={0.05} onChange={jitter => set({ ...s, jitter: Math.max(0, Math.min(.5, jitter)) })} hint="Relative, 0 to 0.5" />
      </div>
    </details>
    <details><summary>Assumptions</summary><ul>{s.assumptions.map(a => <li key={a} className="muted">{a}</li>)}</ul></details>
  </div>
}

export function FleetTab({ s, set }: { s: RegionalScenario; set: (s: RegionalScenario) => void }) {
  const bases = s.sites.filter(x => x.base)
  return <div className="panel-stack">
    <p className="muted">Aircraft availability (serviceability) and crew availability are separate. A sortie needs both, plus a free pad where pads are limited.</p>
    {s.fleet.map((a, i) => <div key={a.id} className="unit-row">
      <strong>{a.id}</strong>
      <select aria-label={a.id + ' type'} value={a.type} onChange={e => set({ ...s, fleet: patch(s.fleet, i, { type: e.target.value }) })}>{s.aircraftTypes.map(t => <option key={t.id} value={t.id}>{t.name.replace(' (representative)', '')}</option>)}</select>
      <select aria-label={a.id + ' base'} value={a.base} onChange={e => set({ ...s, fleet: patch(s.fleet, i, { base: e.target.value }), crews: s.crews.map(c => c.id === 'crew-' + a.id ? { ...c, site: e.target.value } : c) })}>{bases.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <button aria-label={'Remove ' + a.id} onClick={() => set({ ...s, fleet: s.fleet.filter((_, k) => k !== i), crews: s.crews.filter(c => c.id !== 'crew-' + a.id) })}>×</button>
      <label className="check inline">Out of service from minute <input type="number" aria-label={a.id + ' maintenance start'} value={a.maintenance?.[0]?.from ?? ''} placeholder="never" style={{ width: 70 }}
        onChange={e => { const from = e.target.valueAsNumber; set({ ...s, fleet: patch(s.fleet, i, { maintenance: Number.isFinite(from) ? [{ from, to: a.maintenance?.[0]?.to ?? s.horizonMinutes }] : undefined }) }) }} />
        to <input type="number" aria-label={a.id + ' maintenance end'} value={a.maintenance?.[0]?.to ?? ''} placeholder="end" style={{ width: 70 }}
          onChange={e => { const to = e.target.valueAsNumber; if (a.maintenance?.[0]) set({ ...s, fleet: patch(s.fleet, i, { maintenance: [{ from: a.maintenance[0].from, to: Number.isFinite(to) ? to : s.horizonMinutes }] }) }) }} /></label>
    </div>)}
    <button onClick={() => { const base = bases[0]; let n = s.fleet.length + 1; while (s.fleet.some(a => a.id === 'NEW-' + n)) n++
      set({ ...s, fleet: [...s.fleet, { id: 'NEW-' + n, type: s.aircraftTypes[0].id, base: base.id, region: base.region }], crews: [...s.crews, { id: 'crew-NEW-' + n, site: base.id, shiftStart: 0, shiftMinutes: 1440, extensionMinutes: 60 }] }) }}>Add aircraft</button>
    <details><summary>Crews ({s.crews.length})</summary>
      <p className="muted">Shift start is in minutes after the scenario start, repeating daily. A crew may finish a sortie that started on shift up to its extension.</p>
      {s.crews.map((c, i) => <div key={c.id} className="fields"><strong className="align-end">{c.id.replace('crew-', '')}</strong>
        <Numeric label="Shift, hours" value={c.shiftMinutes / 60} onChange={h => set({ ...s, crews: patch(s.crews, i, { shiftMinutes: Math.max(1, Math.min(24, h)) * 60 }) })} />
        <Numeric label="Starts at, min" value={c.shiftStart} onChange={shiftStart => set({ ...s, crews: patch(s.crews, i, { shiftStart }) })} />
        <Numeric label="Extension, min" value={c.extensionMinutes} onChange={extensionMinutes => set({ ...s, crews: patch(s.crews, i, { extensionMinutes }) })} /></div>)}
    </details>
    <details><summary>Facilities ({s.sites.length})</summary>
      {s.sites.filter(x => x.reception).map(x => {
        const k = s.sites.indexOf(x)
        return <div key={x.id} className="fields"><strong className="align-end" style={{ gridColumn: '1 / -1' }}>{x.name}</strong>
          <Numeric label="Intake limit, persons" value={x.intakeLimit ?? 0} onChange={v => set({ ...s, sites: patch(s.sites, k, { intakeLimit: v > 0 ? v : undefined }) })} hint="0 = unlimited" />
          <Numeric label="Pads" value={x.pads ?? 0} onChange={v => set({ ...s, sites: patch(s.sites, k, { pads: v > 0 ? v : undefined }) })} hint="0 = unlimited" /></div>
      })}
    </details>
  </div>
}

export function IncidentsTab({ s, set, addMode, setAddMode }: { s: RegionalScenario; set: (s: RegionalScenario) => void; addMode: boolean; setAddMode: (b: boolean) => void }) {
  if (s.demand) return <p className="muted">This scenario generates incidents from a demand model for every replication (about {Math.round(s.demand.perDay * s.horizonMinutes / 1440)} in this horizon). Use Regional operations to edit the demand model, or run this scenario with scheduled incidents there.</p>
  const edit = (i: number, change: Partial<Incident>) => set({ ...s, incidents: patch(s.incidents, i, change) })
  return <div className="panel-stack">
    <button aria-pressed={addMode} onClick={() => setAddMode(!addMode)}>{addMode ? 'Click the map to place…' : 'Add incident on the map'}</button>
    {s.incidents.map((x, i) => <details key={x.id}><summary>{x.id} · {x.name ?? x.category} · {x.people} persons at {x.minute} min</summary>
      <div className="fields">
        <Numeric label="Appears, min" value={x.minute} onChange={minute => edit(i, { minute: Math.max(0, minute) })} />
        <Numeric label="Persons" value={x.people} onChange={people => edit(i, { people: Math.max(1, Math.round(people)), stretchers: Math.min(x.stretchers, Math.max(1, Math.round(people))) })} />
        <Numeric label="Stretcher cases" value={x.stretchers} onChange={stretchers => edit(i, { stretchers: Math.max(0, Math.min(x.people, Math.round(stretchers))) })} />
        <Numeric label="Priority (1 urgent)" value={x.priority} onChange={priority => edit(i, { priority: Math.max(1, Math.min(4, Math.round(priority))) })} />
        <Numeric label="Deadline, min" value={x.deadlineMinutes ?? 0} onChange={v => edit(i, { deadlineMinutes: v > 0 ? v : undefined })} hint="0 = none" />
        <Numeric label="Latitude" value={x.lat} step="any" onChange={lat => edit(i, { lat })} />
        <Numeric label="Longitude" value={x.lon} step="any" onChange={lon => edit(i, { lon })} />
      </div>
      <Check checked={x.landing} onChange={landing => edit(i, { landing })}>Aircraft can land (otherwise hoist only)</Check>
      <button className="danger" onClick={() => set({ ...s, incidents: s.incidents.filter((_, k) => k !== i) })}>Remove incident</button>
    </details>)}
  </div>
}

/** Bundled real-data subsets, loaded on demand. All are labelled with their kind; none is mixed into a scenario silently. */
const DATASETS: { file: string; label: string; region: string }[] = [
  { file: 'baltic-gfs-20261201.json', label: 'NOAA GFS 1 Dec 2026 00Z, northern Baltic (forecast model output)', region: 'baltic' },
  { file: 'cascadia-gfs-20261201.json', label: 'NOAA GFS 1 Dec 2026 00Z, Washington and Oregon coast (forecast model output)', region: 'cascadia' },
]
export function EnvironmentTab({ s, set }: { s: RegionalScenario; set: (s: RegionalScenario) => void }) {
  const b = s.environment.base
  const [dataset, setDataset] = useState(DATASETS[0].file)
  const [note, setNote] = useState('')
  const loadData = async () => {
    setNote('Loading…')
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'data/env/' + dataset)
      if (!response.ok) throw new Error('Could not load the dataset (' + response.status + ').')
      const field = await response.json() as GridField
      const next = { ...s, environment: { ...s.environment, fields: [field], epoch: field.source.issued ?? s.environment.epoch } }
      const issues = environmentIssues(next.environment)
      if (issues.length) throw new Error(issues[0])
      const outside = [s.bounds.south, s.bounds.north].some(v => v < field.bounds.south || v > field.bounds.north) || s.bounds.west < field.bounds.west || s.bounds.east > field.bounds.east
      set(next)
      setNote('Loaded. Scenario start set to the dataset issue time.' + (outside ? ' The dataset covers only part of this scenario area; uniform conditions apply elsewhere.' : ''))
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }
  const edit = (change: Partial<typeof b>) => set({ ...s, environment: { ...s.environment, base: { ...b, ...change } } })
  return <div className="panel-stack">
    <p className="muted">Synthetic conditions. Wind enters ground speed through the wind triangle; limits are per aircraft profile. Keyframes and zones below are part of the scenario.</p>
    <div className="fields">
      <Numeric label="Wind from, °" value={b.windFromDeg} onChange={windFromDeg => edit({ windFromDeg: ((windFromDeg % 360) + 360) % 360 })} />
      <Numeric label="Wind, kt" value={b.windKnots} onChange={windKnots => edit({ windKnots: Math.max(0, windKnots) })} />
      <Numeric label="Visibility, km" value={b.visibilityKm} step="any" onChange={visibilityKm => edit({ visibilityKm: Math.max(0, visibilityKm) })} />
      <Numeric label="Cloud ceiling, ft" value={b.ceilingFt} onChange={ceilingFt => edit({ ceilingFt: Math.max(0, ceilingFt) })} />
      <Numeric label="Temperature, °C" value={b.temperatureC} onChange={temperatureC => edit({ temperatureC })} />
      <Numeric label="Sea state" value={b.seaState} onChange={seaState => edit({ seaState: Math.max(0, seaState) })} />
    </div>
    <label className="field">Scenario start (UTC, sets daylight and clock time)<input type="datetime-local" value={s.environment.epoch.slice(0, 16)} onChange={e => { if (e.target.value) set({ ...s, environment: { ...s.environment, epoch: e.target.value + ':00Z' } }) }} /></label>
    <h4>Gridded environment data</h4>
    {(s.environment.fields ?? []).length === 0 ? <p className="muted">None: conditions above are uniform or user-defined (synthetic).</p> : (s.environment.fields ?? []).map(f => <div key={f.id} className="assumption">
      <strong>{f.name}</strong> <span className={'prov ' + (f.source.kind === 'synthetic' ? 'assumed' : 'edited')}>{f.source.kind}</span><br />
      {f.source.provider} · {f.source.dataset} · {f.source.resolution ?? ''}<br />{f.source.note ?? ''}
      <button onClick={() => set({ ...s, environment: { ...s.environment, fields: (s.environment.fields ?? []).filter(x => x.id !== f.id) } })}>Remove</button></div>)}
    <label className="field">Bundled real-data subset<select aria-label="Bundled dataset" value={dataset} onChange={e => setDataset(e.target.value)}>{DATASETS.map(d => <option key={d.file} value={d.file}>{d.label}</option>)}</select></label>
    <button onClick={loadData}>Load dataset</button>
    {note && <p className="muted" role="status">{note}</p>}
    <Check checked={s.environment.routing?.detours ?? false} onChange={detours => set({ ...s, environment: { ...s.environment, routing: { detours, marginKm: s.environment.routing?.marginKm ?? 5 } } })}>Route around exclusion zones (otherwise a crossing route is rejected)</Check>
    <Check checked={s.environment.enRouteLimits ?? false} onChange={enRouteLimits => set({ ...s, environment: { ...s.environment, enRouteLimits } })}>Check aircraft limits along the route, not only at base and pickup</Check>
    <Check checked={s.environment.degradation ?? false} onChange={degradation => set({ ...s, environment: { ...s.environment, degradation } })}>Apply performance degradation (precipitation, cold, strong wind)</Check>
    <h4>Weather zones</h4>
    {(s.environment.zones ?? []).length === 0 && <p className="muted">None.</p>}
    {(s.environment.zones ?? []).map((z, i) => <Check key={z.id} checked={true} onChange={() => set({ ...s, environment: { ...s.environment, zones: (s.environment.zones ?? []).filter((_, k) => k !== i) } })}>
      {z.name}: radius {z.radiusKm} km, minutes {z.fromMinute ?? 0}–{z.toMinute ?? '∞'} (untick to remove)</Check>)}
    <h4>Exclusion zones</h4>
    {(s.environment.exclusions ?? []).length === 0 && <p className="muted">None.</p>}
    {(s.environment.exclusions ?? []).map((z, i) => <Check key={z.id} checked={true} onChange={() => set({ ...s, environment: { ...s.environment, exclusions: (s.environment.exclusions ?? []).filter((_, k) => k !== i) } })}>{z.name} ({z.reason}), radius {z.radiusKm} km</Check>)}
    <p className="muted">Routes are planning aids, not approved navigation products. Without route-around, a route crossing an exclusion zone is rejected.</p>
  </div>
}

const FIELDS: [string, (t: AircraftType) => number, (t: AircraftType, v: number) => AircraftType, string, string][] = [
  ['Cruise speed, kt', t => t.cruiseKnots, (t, v) => ({ ...t, cruiseKnots: v }), 'speed', ''], ['Search speed, kt', t => t.searchKnots, (t, v) => ({ ...t, searchKnots: v }), 'speed', ''],
  ['Approach speed, kt', t => t.approachKnots, (t, v) => ({ ...t, approachKnots: v }), 'speed', ''], ['Usable fuel, kg', t => t.fuelKg, (t, v) => ({ ...t, fuelKg: v }), 'fuel', ''],
  ['Reserve, kg', t => t.reserveKg, (t, v) => ({ ...t, reserveKg: v }), 'servicing', ''], ['Cruise burn, kg/h', t => t.burn.cruise, (t, v) => ({ ...t, burn: { ...t.burn, cruise: v } }), 'burn', ''],
  ['Search burn, kg/h', t => t.burn.search, (t, v) => ({ ...t, burn: { ...t.burn, search: v } }), 'burn', ''], ['Hover burn, kg/h', t => t.burn.hover, (t, v) => ({ ...t, burn: { ...t.burn, hover: v } }), 'burn', ''],
  ['Ground burn, kg/h', t => t.burn.ground, (t, v) => ({ ...t, burn: { ...t.burn, ground: v } }), 'burn', ''], ['Endurance, min', t => t.enduranceMinutes, (t, v) => ({ ...t, enduranceMinutes: v }), 'servicing', ''],
  ['Seats', t => t.seats, (t, v) => ({ ...t, seats: Math.round(v) }), 'capacity', ''], ['Stretchers', t => t.stretchers, (t, v) => ({ ...t, stretchers: Math.round(v) }), 'capacity', ''],
  ['Hoist, min per person', t => t.hoistMinutesPerPerson, (t, v) => ({ ...t, hoistMinutesPerPerson: v }), 'hoist', ''], ['Landing pickup, min', t => t.landingPickupMinutes, (t, v) => ({ ...t, landingPickupMinutes: v }), 'hoist', ''],
  ['Preparation, min', t => t.prepMinutes, (t, v) => ({ ...t, prepMinutes: v }), 'servicing', ''], ['Refuelling, kg/min', t => t.refuelKgPerMinute, (t, v) => ({ ...t, refuelKgPerMinute: v }), 'servicing', ''],
  ['Turnaround, min', t => t.turnaroundMinutes, (t, v) => ({ ...t, turnaroundMinutes: v }), 'servicing', ''], ['Max wind, kt', t => t.limits.maxWindKnots, (t, v) => ({ ...t, limits: { ...t.limits, maxWindKnots: v } }), 'servicing', ''],
  ['Min visibility, km', t => t.limits.minVisibilityKm, (t, v) => ({ ...t, limits: { ...t.limits, minVisibilityKm: v } }), 'servicing', ''], ['Min ceiling, ft', t => t.limits.minCeilingFt, (t, v) => ({ ...t, limits: { ...t.limits, minCeilingFt: v } }), 'servicing', ''],
  ['Max sea state (hoist)', t => t.limits.maxSeaState, (t, v) => ({ ...t, limits: { ...t.limits, maxSeaState: v } }), 'servicing', ''],
]

export function LibraryTab({ s, set, selected, select }: { s: RegionalScenario; set: (s: RegionalScenario) => void; selected: string; select: (id: string) => void }) {
  const type = s.aircraftTypes.find(t => t.id === selected) ?? s.aircraftTypes[0]
  const original = AIRCRAFT_LIBRARY.find(t => t.id === type.id)
  const replace = (next: AircraftType) => set({ ...s, aircraftTypes: s.aircraftTypes.map(t => t.id === type.id ? next : t) })
  const issues = profileIssues(type)
  const missing = AIRCRAFT_LIBRARY.filter(t => !s.aircraftTypes.some(x => x.id === t.id))
  return <div className="panel-stack">
    <p className="assumption">Illustrative profiles, not certified performance data. Values marked <em>public</em> are approximate figures from public sources that were not re-verified here; <em>assumed</em> values are invented for this simulator.</p>
    <label className="field">Aircraft type<select value={type.id} onChange={e => select(e.target.value)}>{s.aircraftTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    {missing.length > 0 && <label className="field">Add type to this scenario<select value="" onChange={e => { const t = AIRCRAFT_LIBRARY.find(x => x.id === e.target.value); if (t) set({ ...s, aircraftTypes: [...s.aircraftTypes, structuredClone(t)] }) }}>
      <option value="">Choose…</option>{missing.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    <p className="muted">{type.manufacturer} · {type.notes}</p>
    <div className="fields">{FIELDS.map(([label, get, setter, prov]) => {
      const p = type.provenance[prov]
      const changed = original && get(original) !== get(type)
      return <label key={label} className="field" title={p?.note}>{label} <small className={'prov ' + (p?.kind ?? '')}>{changed ? 'edited' : p?.kind ?? ''}</small>
        <input type="number" step="any" value={get(type)} onChange={e => { const v = e.target.valueAsNumber; if (Number.isFinite(v)) replace(setter(type, v)) }} /></label>
    })}</div>
    <Check checked={type.hoist} onChange={hoist => replace({ ...type, hoist })}>Hoist fitted</Check>
    <Check checked={type.canLand} onChange={canLand => replace({ ...type, canLand })}>Can land for pickup</Check>
    <Check checked={type.limits.icingCapable} onChange={icingCapable => replace({ ...type, limits: { ...type.limits, icingCapable } })}>May operate in the simplified icing condition</Check>
    <Check checked={type.limits.nightHoist} onChange={nightHoist => replace({ ...type, limits: { ...type.limits, nightHoist } })}>May hoist at night</Check>
    {issues.map(i => <p key={i} className="error-text">{i}</p>)}
    {original && <button onClick={() => replace(structuredClone(original))}>Reset to library values</button>}
    <details><summary>Provenance</summary><ul>{Object.entries(type.provenance).map(([k, v]) => <li key={k} className="muted"><strong>{k}</strong> ({v!.kind}): {v!.note}</li>)}</ul></details>
  </div>
}

export const loadScenario = (id: RegionalId): RegionalScenario => REGIONAL_SCENARIOS[id]()
