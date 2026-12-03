import { Check, Numeric, Optional, Select } from './Fields'
import { probabilities } from './model/demand'
import { ROLES, SERVICES, servicesOf } from './model/scenario'
import type { Location, Role, Scenario, Service, Unit } from './model/scenario'
import { roleLabel } from './Setup'
import type { Frame, MapAction } from './StudyMap'
import { capabilities, entityOf, glyph, percent, serviceLabel } from './ui'

export default function Inspector({ scenario, id, frame, onChange, onRemove, onClose, setAction }: {
  scenario: Scenario; id: string; frame: Frame | null; onChange: (scenario: Scenario) => void
  onRemove: () => void; onClose: () => void; setAction: (action: MapAction) => void
}) {
  const location = scenario.locations.find(item => item.id === id)
  if (!location) return null
  const update = (patch: Partial<Location>) => {
    const next = { ...location, ...patch }
    // Cleared optional values are removed, restoring the default.
    for (const key of Object.keys(next) as (keyof Location)[]) if (next[key] === undefined) delete next[key]
    onChange({ ...scenario, locations: scenario.locations.map(item => item.id === id ? next : item) })
  }
  const entity = entityOf(location)
  const services = servicesOf(location)
  const origin = location.kind === 'rescue'
  const profileOptions = Object.fromEntries(scenario.profiles.map(item => [item.id, item.name]))
  const toggle = (service: Service, on: boolean) => update({ services: SERVICES.filter(item => item === service ? on : services.includes(item)) })
  const setExtra = (index: number, patch: Partial<Unit>) => update({ extra: location.extra!.map((item, i) => i === index ? { ...item, ...patch } : item) })
  const demand = (key: 'medical' | 'higher' | 'escalate', value: number | undefined) => {
    const next = { ...location.demand, [key]: value === undefined ? undefined : value / 100 }
    if (next[key] === undefined) delete next[key]
    update({ demand: Object.keys(next).length ? next : undefined })
  }
  const capacity = (service: Service, value: number | undefined) => {
    const next = { ...location.capacity, [service]: value }
    if (value === undefined) delete next[service]
    update({ capacity: Object.keys(next).length ? next : undefined })
  }
  const site = frame?.sites.find(item => item.id === id)
  const facility = frame?.facilities.find(item => item.id === id)
  const based = frame?.aircraft.filter(item => item.id.startsWith(id + '#'))

  return <div className="inspector">
    <div className="inspector-head">
      <i className={'pin key ' + entity} dangerouslySetInnerHTML={{ __html: glyph[entity] }} />
      <div><h3>{location.name || 'Unnamed'}</h3><p className="muted">{capabilities(location).join(' · ') || 'No capability'}</p></div>
      <button aria-label="Close inspector" onClick={onClose}>×</button>
    </div>

    {(site || facility || !!based?.length) && <div className="live" aria-label="State at playback time">
      <h4>At playback time</h4>
      {site && <p>{site.waiting} waiting · {site.reserved} assigned · {site.inTransit} aboard · {site.delivered} received safe</p>}
      {facility && <>
        <p>Occupied: reception {facility.reception} · shelter {facility.shelter} · lower care {facility.care1} · higher care {facility.care2}</p>
        <p>Queued: triage {facility.triageQueue} · lower-care transfer {facility.pendingCare1} · higher-care transfer {facility.pendingCare2} · shelter {facility.pendingShelter}</p>
      </>}
      {based?.map(item => <p key={item.id}>{item.id}: {item.state}, fuel {percent(item.fuel)}, load {item.load}</p>)}
    </div>}

    <label className="field">Name<input value={location.name} onChange={event => update({ name: event.target.value })} /></label>
    <div className="fields">
      <Numeric label="Latitude" step="any" value={location.lat} onChange={lat => update({ lat })} />
      <Numeric label="Longitude" step="any" value={location.lon} onChange={lon => update({ lon })} />
    </div>
    <button onClick={() => setAction('move')}>Move on map</button>

    {origin && <>
      <Numeric label="People waiting" value={location.people} onChange={people => update({ people })} />
      <details><summary>Demand overrides and priority</summary>
        <p className="assumption">Percentages are illustrative assumptions. Empty uses the scenario value.</p>
        <div className="fields">
          {([['medical', 'Needs care %'], ['higher', 'Higher level %'], ['escalate', 'Escalates %']] as const).map(([key, label]) =>
            <Optional key={key} label={label} step="any" placeholder={String(Math.round(probabilities(scenario, { ...location, demand: undefined })[key] * 100))}
              value={location.demand?.[key] === undefined ? undefined : Math.round(location.demand[key]! * 1000) / 10} onChange={value => demand(key, value)} />)}
          <Optional label="Priority multiplier" step="any" placeholder="1" value={location.priority} onChange={priority => update({ priority })} />
          <Optional label="Loading (min)" step="any" placeholder="aircraft" value={location.loadMinutes} onChange={loadMinutes => update({ loadMinutes })} />
          <Optional label="Hover places" placeholder="unlimited" value={location.pads} onChange={pads => update({ pads })} />
        </div>
      </details>
    </>}

    {!origin && <>
      <Check checked={location.available !== false} onChange={on => update({ available: on ? undefined : false })}>Available</Check>
      {location.kind !== 'fuel' && <Check checked={location.refuel} onChange={refuel => update({ refuel })}>Refuelling</Check>}
      <fieldset className="capability-set"><legend>Receiving capabilities</legend>
        {SERVICES.map(service => <Check key={service} checked={services.includes(service)} onChange={on => toggle(service, on)}>{serviceLabel[service]}</Check>)}
      </fieldset>
    </>}

    {location.kind === 'base' && <details open><summary>Aircraft</summary>
      <div className="fields">
        <Numeric label="Helicopters" value={location.aircraft} onChange={aircraft => update({ aircraft })} />
        <Select label="Role" value={location.role ?? 'general'} options={roleLabel} onChange={role => update({ role: role === 'general' ? undefined : role })} />
      </div>
      <Select label="Aircraft profile" value={location.profile} options={profileOptions} onChange={profile => update({ profile })} />
      {location.extra?.map((unit, i) => <div className="unit" key={i}>
        <input type="number" aria-label="Helicopters in group" value={Number.isFinite(unit.count) ? unit.count : ''} onChange={event => setExtra(i, { count: event.target.valueAsNumber })} />
        <select aria-label="Aircraft profile" value={unit.profile} onChange={event => setExtra(i, { profile: event.target.value })}>
          {scenario.profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select aria-label="Aircraft role" value={unit.role} onChange={event => setExtra(i, { role: event.target.value as Role })}>
          {ROLES.map(role => <option key={role} value={role}>{roleLabel[role]}</option>)}</select>
        <button aria-label="Remove aircraft group" onClick={() => update({ extra: location.extra!.length > 1 ? location.extra!.filter((_, k) => k !== i) : undefined })}>×</button>
      </div>)}
      <button onClick={() => update({ extra: [...location.extra ?? [], { profile: scenario.profiles[0].id, count: 1, role: 'general' }] })}>Add aircraft group</button>
    </details>}

    {!origin && <details><summary>Capacity and service</summary>
      <p className="muted">Empty capacity is unlimited. Times left empty use the scenario or aircraft defaults.</p>
      <div className="fields">
        {services.map(service => <Optional key={service} label={serviceLabel[service] + ' places'} placeholder="unlimited"
          value={location.capacity?.[service]} onChange={value => capacity(service, value)} />)}
        <Optional label="Landing places" placeholder="unlimited" value={location.pads} onChange={pads => update({ pads })} />
        <Optional label="Loading (min)" step="any" placeholder="aircraft" value={location.loadMinutes} onChange={loadMinutes => update({ loadMinutes })} />
        <Optional label="Unloading (min)" step="any" placeholder="aircraft" value={location.unloadMinutes} onChange={unloadMinutes => update({ unloadMinutes })} />
        {services.includes('reception') && <>
          <Optional label="Triage places" placeholder="unlimited" value={location.triageStations} onChange={triageStations => update({ triageStations })} />
          <Optional label="Triage (min)" step="any" placeholder={String(scenario.medical.triageMinutes)} value={location.triageMinutes} onChange={triageMinutes => update({ triageMinutes })} />
        </>}
        {services.includes('care1') && <Optional label="Lower care (min)" step="any" placeholder={String(scenario.medical.care1Minutes)} value={location.care1Minutes} onChange={care1Minutes => update({ care1Minutes })} />}
        {services.includes('care2') && <Optional label="Higher care (min)" step="any" placeholder={String(scenario.medical.care2Minutes)} value={location.care2Minutes} onChange={care2Minutes => update({ care2Minutes })} />}
        {!!services.length && <Optional label="Priority multiplier" step="any" placeholder="1" value={location.priority} onChange={priority => update({ priority })} />}
      </div>
    </details>}

    <button className="danger" onClick={onRemove}>Remove object</button>
  </div>
}
