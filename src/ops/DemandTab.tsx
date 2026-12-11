import { Numeric } from '../Fields'
import { HORIZON_PRESETS, withHorizon } from '../model/regional/operations'
import type { RegionalScenario } from '../model/regional/types'

type P = { s: RegionalScenario; set: (s: RegionalScenario) => void }
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function Profile({ label, values, names, onChange }: { label: string; values: number[]; names?: string[]; onChange: (v: number[]) => void }) {
  return <div><strong>{label}</strong><div className="profile">{values.map((v, i) => <label key={i} title={(names?.[i] ?? String(i)) + ': ' + v}>
    <span>{names?.[i] ?? i}</span><input type="number" step={.05} min={0} value={v} onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n >= 0) onChange(values.map((x, k) => k === i ? n : x)) }} /></label>)}</div></div>
}

export function HorizonTab({ s, set }: P) {
  const days = s.horizonMinutes / 1440
  return <div className="panel-stack">
    <div className="button-row">{HORIZON_PRESETS.map(h => <button key={h.id} aria-pressed={s.horizonMinutes === h.minutes} onClick={() => set(withHorizon(s, h.minutes))}>{h.label}</button>)}</div>
    <div className="fields"><Numeric label="Custom horizon, days" step={.5} value={days} onChange={d => { if (Number.isFinite(d) && d > 0) set(withHorizon(s, Math.min(62, d) * 1440)) }} hint="1 hour to 62 days" /></div>
    <label className="field">Start (UTC)<input type="datetime-local" value={s.environment.epoch.slice(0, 16)} onChange={e => { if (e.target.value) set({ ...s, environment: { ...s.environment, epoch: e.target.value + ':00Z' } }) }} /></label>
    <p className="muted">Start time sets the day-of-week and month factors of the demand model and the daylight. Longer horizons cost more: about 5 ms of compute per incident per replication.</p>
  </div>
}

export function DemandTab({ s, set }: P) {
  const d = s.demand
  if (!d) return <p className="muted">This scenario has a fixed incident list. Load the Finnish regional network for a demand model.</p>
  const edit = (c: Partial<typeof d>) => set({ ...s, demand: { ...d, ...c } })
  return <div className="panel-stack">
    <p className="muted">Incidents arrive as an inhomogeneous Poisson process: the mean rate times hour-of-day, weekday and month factors (each profile is scaled to a mean of 1), plus surges. Positions follow the weighted centres; categories set group size and priority.</p>
    <div className="fields"><Numeric label="Mean incidents per day" step={1} value={d.perDay} onChange={perDay => { if (perDay >= 0) edit({ perDay }) }} />
      <Numeric label="Local time offset, h" step={1} value={d.utcOffsetHours} onChange={utcOffsetHours => edit({ utcOffsetHours })} hint="Hour-of-day profiles are in local time" /></div>
    <details open><summary>Time profiles</summary>
      <Profile label="Hour of day (local)" values={d.hourly} onChange={hourly => edit({ hourly })} />
      <Profile label="Day of week" values={d.weekday} names={DAYS} onChange={weekday => edit({ weekday })} />
      <Profile label="Month" values={d.monthly} names={MONTHS} onChange={monthly => edit({ monthly })} /></details>
    <details><summary>Categories ({d.categories.length})</summary>
      {d.categories.map((c, i) => <div key={c.id} className="fields"><strong className="align-end" style={{ gridColumn: '1 / -1' }}>{c.name}</strong>
        <Numeric label="Share" step={.05} value={c.share} onChange={share => edit({ categories: d.categories.map((x, k) => k === i ? { ...x, share: Math.max(0, share) } : x) })} />
        <Numeric label="Mean persons" step={.5} value={c.meanPeople} onChange={meanPeople => edit({ categories: d.categories.map((x, k) => k === i ? { ...x, meanPeople: Math.max(1, meanPeople) } : x) })} />
        <Numeric label="Priority" value={c.priority} onChange={priority => edit({ categories: d.categories.map((x, k) => k === i ? { ...x, priority: Math.max(1, Math.min(4, Math.round(priority))) } : x) })} /></div>)}</details>
    <details open><summary>Surges ({d.surges.length})</summary>
      <p className="muted">A surge multiplies demand during a period, optionally around a point (for example a storm).</p>
      {d.surges.map((g, i) => <div key={i} className="fields">
        <Numeric label="From day" step={.25} value={g.fromMinute / 1440} onChange={v => edit({ surges: d.surges.map((x, k) => k === i ? { ...x, fromMinute: v * 1440 } : x) })} />
        <Numeric label="Hours" step={1} value={(g.toMinute - g.fromMinute) / 60} onChange={v => edit({ surges: d.surges.map((x, k) => k === i ? { ...x, toMinute: x.fromMinute + Math.max(.5, v) * 60 } : x) })} />
        <Numeric label="Factor" step={.1} value={g.factor} onChange={v => edit({ surges: d.surges.map((x, k) => k === i ? { ...x, factor: Math.max(1, v) } : x) })} />
        <button className="danger align-end" onClick={() => edit({ surges: d.surges.filter((_, k) => k !== i) })}>Remove</button></div>)}
      <button onClick={() => edit({ surges: [...d.surges, { fromMinute: 1440, toMinute: 1440 + 360, factor: 3 }] })}>Add surge</button></details>
  </div>
}
