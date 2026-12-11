import { AIRCRAFT_LIBRARY } from '../model/regional/aircraft'
import { makeEnvironment } from '../model/regional/environment'
import { STRATEGY_HELP, STRATEGY_LABEL } from '../model/sar/allocation'
import { effectiveSweepKm } from '../model/sar/detection'
import { motion } from '../model/sar/drift'
import { infrared, SAR_GLANCE, SAR_SCENARIOS, SAR_TITLES } from '../model/sar/scenarios'
import type { SarId } from '../model/sar/scenarios'
import { STRATEGIES } from '../model/sar/types'
import type { Motion, PatternKind, PriorKind, SarScenario, StrategyId } from '../model/sar/types'
import { Check, Numeric, Select } from '../Fields'

type P = { s: SarScenario; set: (s: SarScenario) => void }
const PRIORS: Record<PriorKind, string> = { gaussian: 'Gaussian (circular)', elliptical: 'Elliptical Gaussian', uniform: 'Uniform disc' }
const MOTIONS: Record<Motion['kind'], string> = { stationary: 'Stationary', 'random-walk': 'Random walk', 'constant-velocity': 'Constant velocity', wind: 'Wind leeway', current: 'Current', combined: 'Wind, current and diffusion' }
const PATTERNS: Record<PatternKind, string> = { parallel: 'Parallel track', creeping: 'Creeping line', 'expanding-square': 'Expanding square', sector: 'Sector search', waypoints: 'User waypoints' }

export function Gallery({ current, onLoad, onDemo }: { current: string; onLoad: (id: SarId) => void; onDemo: () => void }) {
  return <div className="demos">
    <button className="case-button" onClick={onDemo}><strong>Guided case study: missing vessel</strong><span>Probability, drift and four allocation strategies in seven steps</span></button>
    {(Object.keys(SAR_SCENARIOS) as SarId[]).map(id => <button key={id} aria-pressed={current === id} onClick={() => onLoad(id)}><strong>{SAR_TITLES[id]}</strong><span>{SAR_GLANCE[id]}</span></button>)}
  </div>
}

export function TargetTab({ s, set }: P) {
  const p = s.prior, m = s.motion
  const setMotion = (next: Motion) => set({ ...s, motion: next })
  return <div className="panel-stack">
    <p className="assumption"><strong>Hidden target.</strong> The simulator draws the real position from the prior. Planners only see the probability map.</p>
    <div className="fields">
      <Numeric label="Last known latitude" step="any" value={s.lkp.lat} onChange={lat => set({ ...s, lkp: { ...s.lkp, lat } })} />
      <Numeric label="Last known longitude" step="any" value={s.lkp.lon} onChange={lon => set({ ...s, lkp: { ...s.lkp, lon } })} />
      <Numeric label="Minutes since then" value={s.elapsedMinutes} onChange={elapsedMinutes => set({ ...s, elapsedMinutes: Math.max(0, elapsedMinutes) })} hint="The belief is drifted through this time before searching begins." />
    </div>
    <Select label="Uncertainty at that time" value={p.kind} options={PRIORS} onChange={kind => set({ ...s, prior: { ...p, kind, minorSigmaKm: p.minorSigmaKm ?? p.sigmaKm / 2, rotationDeg: p.rotationDeg ?? 0, radiusKm: p.radiusKm ?? p.sigmaKm * 2 } })} />
    <div className="fields">
      <Numeric label={p.kind === 'uniform' ? 'Radius, km' : 'Sigma, km'} step="any" value={p.kind === 'uniform' ? p.radiusKm ?? p.sigmaKm : p.sigmaKm} onChange={v => set({ ...s, prior: p.kind === 'uniform' ? { ...p, radiusKm: Math.max(.1, v) } : { ...p, sigmaKm: Math.max(.1, v) } })} />
      {p.kind === 'elliptical' && <Numeric label="Minor sigma, km" step="any" value={p.minorSigmaKm ?? p.sigmaKm} onChange={v => set({ ...s, prior: { ...p, minorSigmaKm: Math.max(.1, v) } })} />}
      {p.kind === 'elliptical' && <Numeric label="Major axis bearing, °" value={p.rotationDeg ?? 0} onChange={v => set({ ...s, prior: { ...p, rotationDeg: ((v % 360) + 360) % 360 } })} />}
    </div>
    <h4>Real motion of the target</h4>
    <Select label="Model" value={m.kind} options={MOTIONS} onChange={kind => setMotion(motion(kind, kind === m.kind ? m : {}))} />
    <div className="fields">
      {(m.kind === 'wind' || m.kind === 'combined') && <Numeric label="Leeway, share of wind" step={.005} value={m.windFactor} onChange={windFactor => setMotion({ ...m, windFactor })} />}
      {(m.kind === 'wind' || m.kind === 'combined') && <Numeric label="Leeway angle, °" value={m.windAngleDeg} onChange={windAngleDeg => setMotion({ ...m, windAngleDeg })} />}
      {(m.kind === 'current' || m.kind === 'combined') && <Numeric label="Current factor" step={.1} value={m.currentFactor} onChange={currentFactor => setMotion({ ...m, currentFactor })} />}
      {m.kind === 'constant-velocity' && <Numeric label="Speed, kt" step={.1} value={m.velocityKnots} onChange={velocityKnots => setMotion({ ...m, velocityKnots })} />}
      {m.kind === 'constant-velocity' && <Numeric label="Heading, °" value={m.headingDeg} onChange={headingDeg => setMotion({ ...m, headingDeg })} />}
      {(m.kind === 'random-walk' || m.kind === 'combined') && <Numeric label="Diffusion, km²/h" step={.1} value={m.diffusionKm2PerHour} onChange={diffusionKm2PerHour => setMotion({ ...m, diffusionKm2PerHour: Math.max(0, diffusionKm2PerHour) })} />}
    </div>
    <Select label="Planner assumes" value={plannerKey(s)} options={{ same: 'The real motion', stationary: 'No drift', wind: 'Wind leeway only', current: 'Current only' }}
      onChange={k => set({ ...s, plannerMotion: k === 'same' ? undefined : k === 'stationary' ? motion('stationary') : k === 'wind' ? { ...m, currentFactor: 0 } : { ...m, windFactor: 0 } })} />
    <p className="muted">A planner model that differs from the real motion shows what a wrong drift assumption costs.</p>
  </div>
}
function plannerKey(s: SarScenario): 'same' | 'stationary' | 'wind' | 'current' {
  const p = s.plannerMotion
  if (!p) return 'same'
  if (p.kind === 'stationary' && s.motion.kind !== 'stationary') return 'stationary'
  if (p.currentFactor === 0 && p.windFactor === s.motion.windFactor) return 'wind'
  if (p.windFactor === 0 && p.currentFactor === s.motion.currentFactor) return 'current'
  return 'same'
}

export function SensorTab({ s, set }: P) {
  const env = makeEnvironment(s.environment), a = s.aircraft[0]
  const w = env.weather(s.lkp, 0), eff = a ? effectiveSweepKm(s.sensor, w, env.daylight(s.lkp, 0), a.searchAltitudeFt) : 0
  const x = s.sensor
  return <div className="panel-stack">
    <p className="assumption">Sweep widths here are assumptions. Real values come from search-theory tables that depend on the object, sensor and conditions; they are not reproduced.</p>
    <div className="button-row"><button onClick={() => set({ ...s, sensor: { ...x, kind: 'visual', name: 'Visual search by crew', nightFactor: .3, referenceVisibilityKm: 10 } })}>Visual</button>
      <button onClick={() => set({ ...s, sensor: { ...infrared(x.sweepWidthKm) } })}>Infrared (assumed)</button></div>
    <div className="fields">
      <Numeric label="Sweep width W, km" step={.1} value={x.sweepWidthKm} onChange={sweepWidthKm => set({ ...s, sensor: { ...x, sweepWidthKm: Math.max(0, sweepWidthKm) } })} />
      <Numeric label="Peak detection p0" step={.05} value={x.p0} onChange={p0 => set({ ...s, sensor: { ...x, p0: Math.max(.05, Math.min(1, p0)) } })} hint="Probability on the track line in one pass" />
      <Numeric label="Reference visibility, km" value={x.referenceVisibilityKm} onChange={referenceVisibilityKm => set({ ...s, sensor: { ...x, referenceVisibilityKm: Math.max(.1, referenceVisibilityKm) } })} />
      <Numeric label="Night factor" step={.05} value={x.nightFactor} onChange={nightFactor => set({ ...s, sensor: { ...x, nightFactor: Math.max(0, Math.min(1, nightFactor)) } })} />
    </div>
    <p className="muted">Effective sweep width at the start for {a?.id ?? 'the first aircraft'}: <strong>{eff.toFixed(2)} km</strong> (visibility {w.visibilityKm} km, sea state {w.seaState}). It is reduced by poor visibility, darkness and sea state.</p>
  </div>
}

export function AircraftTab({ s, set }: P) {
  const patch = (i: number, c: Partial<SarScenario['aircraft'][number]>) => set({ ...s, aircraft: s.aircraft.map((a, k) => k === i ? { ...a, ...c } : a) })
  return <div className="panel-stack">
    {s.aircraft.map((a, i) => <details key={a.id}><summary>{a.id} · {s.aircraftTypes.find(t => t.id === a.type)?.name.replace(' (representative)', '')} · {a.base.name}</summary>
      <div className="fields">
        <label className="field">Type<select value={a.type} onChange={e => patch(i, { type: e.target.value })}>{s.aircraftTypes.map(t => <option key={t.id} value={t.id}>{t.name.replace(' (representative)', '')}</option>)}</select></label>
        <Numeric label="Base latitude" step="any" value={a.base.lat} onChange={lat => patch(i, { base: { ...a.base, lat } })} />
        <Numeric label="Base longitude" step="any" value={a.base.lon} onChange={lon => patch(i, { base: { ...a.base, lon } })} />
        <Numeric label="Launch after, min" value={a.readyMinute} onChange={readyMinute => patch(i, { readyMinute: Math.max(0, readyMinute) })} />
        <Numeric label="Search altitude, ft" value={a.searchAltitudeFt} onChange={searchAltitudeFt => patch(i, { searchAltitudeFt: Math.max(50, searchAltitudeFt) })} />
        <Numeric label="Spacing × W" step={.1} value={a.spacingFactor ?? 1} onChange={spacingFactor => patch(i, { spacingFactor: Math.max(.2, spacingFactor) })} />
      </div>
      <Select label="Pattern" value={a.pattern ?? 'parallel'} options={PATTERNS} onChange={pattern => patch(i, { pattern })} />
      <button className="danger" onClick={() => set({ ...s, aircraft: s.aircraft.filter((_, k) => k !== i) })}>Remove</button>
    </details>)}
    <button onClick={() => { let n = s.aircraft.length + 1; while (s.aircraft.some(a => a.id === 'N' + n)) n++; const type = s.aircraftTypes[0]
      set({ ...s, aircraft: [...s.aircraft, { id: 'N' + n, type: type.id, base: { name: 'New base', lat: s.lkp.lat + .5, lon: s.lkp.lon - .5 }, readyMinute: 0, searchAltitudeFt: 500 }] }) }}>Add aircraft</button>
    <label className="field">Add library type<select value="" onChange={e => { const t = AIRCRAFT_LIBRARY.find(x => x.id === e.target.value); if (t) set({ ...s, aircraftTypes: [...s.aircraftTypes, structuredClone(t)] }) }}>
      <option value="">Choose…</option>{AIRCRAFT_LIBRARY.filter(t => !s.aircraftTypes.some(x => x.id === t.id)).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    <p className="muted">Fuel, endurance and reserves come from the aircraft library (illustrative). Each sortie must keep the reserve for the flight home.</p>
  </div>
}

export function PlanTab({ s, set }: P) {
  return <div className="panel-stack">
    <Select label="Allocation strategy" value={s.strategy} options={Object.fromEntries(STRATEGIES.map(k => [k, STRATEGY_LABEL[k]])) as Record<StrategyId, string>} onChange={strategy => set({ ...s, strategy })} />
    <p className="muted">{STRATEGY_HELP[s.strategy]}</p>
    <Check checked={s.replan} onChange={replan => set({ ...s, replan })}>Re-plan at every sortie with the updated probability map</Check>
    <div className="fields">
      <Numeric label="Horizon, min" value={s.horizonMinutes} onChange={horizonMinutes => set({ ...s, horizonMinutes: Math.max(10, horizonMinutes) })} />
      <Numeric label="Time step, min" value={s.sliceMinutes} onChange={sliceMinutes => set({ ...s, sliceMinutes: Math.max(2, Math.min(60, sliceMinutes)) })} />
      <Numeric label="Grid cells per side" value={s.region.side} onChange={side => set({ ...s, region: { ...s.region, side: Math.max(16, Math.min(96, Math.round(side))) } })} />
      <Numeric label="Region half-width, km" value={s.region.halfKm} onChange={halfKm => set({ ...s, region: { ...s.region, halfKm: Math.max(2, halfKm) } })} />
    </div>
    <details><summary>Seeds</summary><div className="fields">
      <Numeric label="Target draw" value={s.seeds.scenario} onChange={v => set({ ...s, seeds: { ...s.seeds, scenario: v } })} />
      <Numeric label="Drift noise" value={s.seeds.simulation} onChange={v => set({ ...s, seeds: { ...s.seeds, simulation: v } })} />
      <Numeric label="Detection" value={s.seeds.detection} onChange={v => set({ ...s, seeds: { ...s.seeds, detection: v } })} /></div></details>
    <details><summary>Assumptions</summary><ul>{s.assumptions.map(a => <li key={a} className="muted">{a}</li>)}</ul></details>
  </div>
}

export function WeatherTab({ s, set }: P) {
  const b = s.environment.base
  const edit = (c: Partial<typeof b>) => set({ ...s, environment: { ...s.environment, base: { ...b, ...c } } })
  return <div className="panel-stack">
    <p className="muted">Wind drives leeway and ground speed; visibility, light and sea state change the effective sweep width. Time-varying keyframes in the scenario file are kept.</p>
    <div className="fields">
      <Numeric label="Wind from, °" value={b.windFromDeg} onChange={windFromDeg => edit({ windFromDeg: ((windFromDeg % 360) + 360) % 360 })} />
      <Numeric label="Wind, kt" value={b.windKnots} onChange={windKnots => edit({ windKnots: Math.max(0, windKnots) })} />
      <Numeric label="Current toward, °" value={b.currentToDeg} onChange={currentToDeg => edit({ currentToDeg: ((currentToDeg % 360) + 360) % 360 })} />
      <Numeric label="Current, kt" step={.1} value={b.currentKnots} onChange={currentKnots => edit({ currentKnots: Math.max(0, currentKnots) })} />
      <Numeric label="Visibility, km" step="any" value={b.visibilityKm} onChange={visibilityKm => edit({ visibilityKm: Math.max(0, visibilityKm) })} />
      <Numeric label="Sea state" value={b.seaState} onChange={seaState => edit({ seaState: Math.max(0, seaState) })} />
    </div>
    <label className="field">Search start (UTC)<input type="datetime-local" value={s.environment.epoch.slice(0, 16)} onChange={e => { if (e.target.value) set({ ...s, environment: { ...s.environment, epoch: e.target.value + ':00Z' } }) }} /></label>
    {(s.environment.keyframes ?? []).length > 0 && <p className="muted">Scenario keyframes: {(s.environment.keyframes ?? []).map(k => 'minute ' + k.minute + ' ' + Object.entries(k.patch).map(([f, v]) => f + ' ' + v).join(', ')).join('; ')}.</p>}
  </div>
}
