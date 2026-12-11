/** Regional missions workspace: fleet, environment and incidents in; mission timelines, coverage layers and replicated statistics out. */
import { envLayer, exclusionPaths, ENV_LAYER_LABEL } from './envLayers'
import type { EnvLayer } from './envLayers'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import Frame from '../ui/Frame'
import MapView from '../ui/MapView'
import type { MapCircle, MapGrid, MapLayers, MapToggles, Selection } from '../ui/MapView'
import ModeNav from '../ui/ModeNav'
import type { Workspace, DisasterView } from '../ui/modes'
import { Bars, Gantt, fmt } from '../ui/Plot'
import type { GanttRow } from '../ui/Plot'
import { ramp } from '../ui'
import { summarize } from '../model/regional/analysis'
import type { Summary } from '../model/regional/analysis'
import { fleetAt } from '../model/regional/coverage'
import type { CoverageGridResult, CoverageKind } from '../model/regional/coverage'
import type { RunResult } from '../model/regional/engine'
import { REGIONAL_TITLES } from '../model/regional/scenarios'
import type { RegionalId } from '../model/regional/scenarios'
import { importRegional, toEnvelope } from '../model/regional/schema'
import { DISPATCH_POLICIES } from '../model/regional/types'
import type { DispatchConfig, DispatchPolicyId, RegionalScenario } from '../model/regional/types'
import { REASON_TEXT } from '../model/regional/plan'
import { requestCoverage, runBatch, runOnce } from '../regionalRunner'
import type { Handle } from '../regionalRunner'
import { EnvironmentTab, FleetTab, Gallery, IncidentsTab, LibraryTab, POLICY_LABEL, SettingsTab, loadScenario } from './Editors'
import { AircraftBars, SummaryCharts, SummaryNotes, SummaryTable } from './SummaryView'
import { aircraftLayer, clock, hhmm, incidentLayer, initialFleet, pathLayer, segmentTitle, siteLayer } from './view'
import { DemoGuide, DEMO_STEPS } from './Demo'

const KEY = 'rescuesim.regional.1'
type LeftTab = 'start' | 'settings' | 'fleet' | 'incidents' | 'environment' | 'library'
type RightTab = 'summary' | 'incidents' | 'aircraft' | 'facilities' | 'decisions' | 'compare'

const COVERAGE_LABEL: Record<CoverageKind | 'off', string> = {
  off: 'Off', nominal: 'Nominal (all aircraft at base, nothing failed)', available: 'Currently available (idle and serviceable)',
  feasible: 'Fuel-feasible now (fuel, weather and exclusions)', performance: 'Simulated (actual response of the run)',
}

const fresh = (): RegionalScenario => {
  try { const raw = localStorage.getItem(KEY); if (raw) return importRegional(raw) } catch { /* fall through to the demonstration */ }
  return loadScenario('baltic')
}

export default function MissionsApp({ workspace, onWorkspace, view, onView, narrow, initialId }: {
  workspace: Workspace; onWorkspace: (w: Workspace) => void; view: DisasterView; onView: (v: DisasterView) => void; narrow: boolean; initialId?: RegionalId
}) {
  const [scn, setScn] = useState<RegionalScenario>(() => initialId ? loadScenario(initialId) : fresh())
  const [result, setResult] = useState<RunResult | null>(null)
  const [batch, setBatch] = useState<{ labels: string[]; summaries: Summary[]; replications: number } | null>(null)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(30)
  const [left, setLeft] = useState<LeftTab>('start')
  const [right, setRight] = useState<RightTab>('summary')
  const [busy, setBusy] = useState<'run' | 'batch' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [toggles, setToggles] = useState<MapToggles>({ sites: true, incidents: true, aircraft: true, paths: true, zones: true, basemap: true, grid: true })
  const [coverage, setCoverage] = useState<CoverageKind | 'off'>('off')
  const [envLayerId, setEnvLayerId] = useState<EnvLayer>('off')
  const [grid, setGrid] = useState<CoverageGridResult | null>(null)
  const [addMode, setAddMode] = useState(false)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [libraryType, setLibraryType] = useState('')
  const [replications, setReplications] = useState(30)
  const [comparePolicies, setComparePolicies] = useState<DispatchPolicyId[]>(['random', 'nearest', 'earliest-arrival', 'priority-weighted'])
  const [insets, setInsets] = useState({ left: 0, right: 0, top: 110, bottom: 150 })
  const [fit, setFit] = useState(0)
  const [demo, setDemo] = useState<number | null>(null)
  const [timeline, setTimeline] = useState(false)
  const handle = useRef<Handle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // Persist only valid scenarios; failure of storage is not an error for the user.
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(toEnvelope(scn))) } catch { /* private mode */ } }, [scn])
  useEffect(() => { setFit(f => f + 1) }, [scn.id])

  // Editing clears results so they never describe a different scenario.
  const edit = (next: RegionalScenario) => { handle.current?.cancel(); setBusy(null); setScn(next); setResult(null); setBatch(null); setT(0); setPlaying(false); setSelected(null); setError('') }
  const load = (id: RegionalId) => { edit(loadScenario(id)); setDemo(null) }

  const run = () => {
    handle.current?.cancel(); setBusy('run'); setError('')
    handle.current = runOnce(scn, { record: true, replication: 0 }, r => { setResult(r); setBusy(null); setT(0); setRight('summary') }, m => { setError(m); setBusy(null) })
  }
  const runMany = (policies: DispatchConfig[], labels: string[]) => {
    handle.current?.cancel(); setBusy('batch'); setProgress(0); setError('')
    const pads = new Map(scn.sites.map(s => [s.id, s.pads]))
    handle.current = runBatch(scn, replications, policies, { progress: setProgress,
      done: all => { setBatch({ labels, summaries: all.map(d => summarize(d, pads, [30, 60, 90])), replications }); setBusy(null); setRight(policies.length > 1 ? 'compare' : 'summary') }, error: m => { setError(m); setBusy(null) } })
  }
  const runReplicated = () => runMany([scn.dispatch], [POLICY_LABEL[scn.dispatch.policy]])
  const runCompare = () => runMany(comparePolicies.map(policy => ({ ...scn.dispatch, policy })), comparePolicies.map(p => POLICY_LABEL[p]))
  useEffect(() => () => handle.current?.cancel(), [])

  // Playback
  useEffect(() => {
    if (!playing || !result) return
    let last = performance.now(), frame = 0
    const tick = (now: number) => {
      const dt = (now - last) / 1000; last = now
      setT(prev => { const next = prev + dt * speed; if (next >= scn.horizonMinutes) { setPlaying(false); return scn.horizonMinutes } return next })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, result, scn.horizonMinutes])

  const fleet = useMemo(() => result?.trace ? fleetAt(scn, result.trace.aircraft, t) : initialFleet(scn), [scn, result, Math.round(t)])

  // Coverage layers are computed off the main thread and replaced when ready.
  useEffect(() => {
    if (coverage === 'off') { setGrid(null); return }
    if (coverage === 'performance' && !result) { setGrid(null); return }
    const timer = setTimeout(() => { cancel = requestCoverage({ scenario: scn, fleet, t: Math.round(t), kind: coverage, side: 48, run: coverage === 'performance' ? result ?? undefined : undefined }, setGrid) }, 120)
    let cancel = () => {}
    return () => { clearTimeout(timer); cancel() }
  }, [coverage, scn, fleet, result, Math.round(t / 5)])

  const gridLayer: MapGrid | null = grid && coverage !== 'off' ? { south: grid.south, north: grid.north, west: grid.west, east: grid.east, side: grid.side, opacity: .55,
    color: i => { const v = grid.cells[i]; if (Number.isNaN(v)) return null; const f = Math.min(5, Math.floor(v / Math.max(1, grid.minutes) * 5 / 1.0001)); return ramp[Math.max(0, Math.min(5, 5 - f))] } } : null

  const circles: MapCircle[] = [...(scn.environment.zones ?? []).map(z => ({ lat: z.lat, lon: z.lon, radiusKm: z.radiusKm, color: '#e07b00', label: z.name + ' (weather zone)' })),
    ...(scn.environment.exclusions ?? []).filter(z => !z.polygon).map(z => ({ lat: z.lat, lon: z.lon, radiusKm: z.radiusKm, color: '#6a2f8f', label: z.name + ' (exclusion, ' + z.reason + ')' }))]
  const envOut = useMemo(() => envLayer(scn, envLayerId, Math.round(t)), [scn, envLayerId, Math.round(t / 5)])
  const layers: MapLayers = useMemo(() => ({ sites: siteLayer(scn, t), incidents: incidentLayer(scn, result, t), aircraft: aircraftLayer(scn, fleet), paths: [...pathLayer(result, t), ...exclusionPaths(scn, Math.round(t)), ...envOut.paths], grid: gridLayer, grid2: envOut.grid, circles }),
    [scn, result, fleet, gridLayer, envOut, Math.round(t)])

  const rows: GanttRow[] = useMemo(() => result?.trace?.aircraft.map(a => ({ label: a.id, down: a.down, segments: a.segments.filter(s => s.phase !== 'standby').map(s => ({ start: s.start, end: s.end, phase: s.phase, title: segmentTitle(a, s) })) })) ?? [], [result])
  const single = useMemo(() => batch && batch.summaries.length === 1 ? batch.summaries[0] : null, [batch])

  const addIncident = (p: { lat: number; lon: number }) => {
    if (!addMode || scn.demand) return
    let n = scn.incidents.length + 1; while (scn.incidents.some(i => i.id === 'X' + n)) n++
    edit({ ...scn, incidents: [...scn.incidents, { id: 'X' + n, name: 'Added incident ' + n, category: 'user', lat: p.lat, lon: p.lon, minute: Math.round(t) || 0, people: 6, stretchers: 1, priority: 2, landing: true, region: scn.fleet[0]?.region ?? '' } as RegionalScenario['incidents'][number]] })
    setAddMode(false); setLeft('incidents')
  }
  const exportScenario = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(toEnvelope(scn), null, 2)], { type: 'application/json' })); a.download = scn.id + '.rescuesim.json'; a.click(); URL.revokeObjectURL(a.href) }
  const importFile = async (file: File) => { try { edit(importRegional(await file.text())) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }

  const tabs = <T extends string>(value: T, set: (v: T) => void, items: [T, string][]) => <div className="tabs" role="tablist">{items.map(([id, name]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => set(id)}>{name}</button>)}</div>
  const leftPanel = <div className="panel-body">
    <div className="panel-title"><h2>{scn.name}</h2></div>
    {tabs(left, setLeft, [['start', 'Scenarios'], ['settings', 'Policy'], ['fleet', 'Fleet'], ['incidents', 'Incidents'], ['environment', 'Weather'], ['library', 'Aircraft']])}
    {left === 'start' && <><Gallery current={scn.id} onLoad={load} onDemo={() => { load('baltic'); setDemo(0) }} />
      <div className="button-row"><button onClick={exportScenario}>Export JSON</button><button onClick={() => fileInput.current?.click()}>Import JSON</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} /></div></>}
    {left === 'settings' && <SettingsTab s={scn} set={edit} />}
    {left === 'fleet' && <FleetTab s={scn} set={edit} />}
    {left === 'incidents' && <IncidentsTab s={scn} set={edit} addMode={addMode} setAddMode={setAddMode} />}
    {left === 'environment' && <EnvironmentTab s={scn} set={edit} />}
    {left === 'library' && <LibraryTab s={scn} set={edit} selected={libraryType || scn.aircraftTypes[0].id} select={setLibraryType} />}
    <div className="run-bar">
      <button className="primary" disabled={busy !== null} onClick={run}>{busy === 'run' ? 'Running…' : 'Run one mission set'}</button>
      <label className="field inline">Replications<input type="number" min={2} max={200} value={replications} onChange={e => setReplications(Math.max(2, Math.min(200, Math.round(e.target.valueAsNumber) || 2)))} /></label>
      <button disabled={busy !== null} onClick={runReplicated}>Run {replications} replications</button>
      {busy === 'batch' && <><progress value={progress} max={1} aria-label="Progress" /><button onClick={() => { handle.current?.cancel(); setBusy(null) }}>Cancel</button></>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </div>

  const out = result
  const rightPanel = <div>
    {tabs(right, setRight, [['summary', 'Summary'], ['incidents', 'Incidents'], ['aircraft', 'Aircraft'], ['facilities', 'Facilities'], ['decisions', 'Dispatch log'], ['compare', 'Compare']])}
    {right === 'summary' && (out ? <>
      <h3>Single run ({POLICY_LABEL[scn.dispatch.policy]})</h3>
      <dl className="stats">
        <dt>Incidents</dt><dd>{out.totals.incidents}</dd><dt>Persons delivered</dt><dd>{out.totals.delivered} of {out.totals.people}</dd>
        <dt>Unserved</dt><dd>{out.totals.unserved}</dd><dt>Diverted</dt><dd>{out.totals.diverted}</dd><dt>Lost</dt><dd>{out.totals.lost}</dd>
        <dt>Missions</dt><dd>{out.totals.missions} ({out.totals.multiPickups} multi-pickup)</dd><dt>Aborts / diversions</dt><dd>{out.totals.aborts} / {out.totals.diversions}</dd>
        <dt>Flight hours</dt><dd>{fmt(out.totals.flightHours)}</dd><dt>Fuel burned</dt><dd>{fmt(out.totals.fuelKg, 0)} kg</dd>
        <dt>Mean coverage</dt><dd>{fmt(out.totals.meanCoverage * 100, 0)}%</dd>
      </dl>
      <p className="muted">Person conservation check: {out.conservationError === 0 ? 'every person accounted for' : 'ERROR ' + out.conservationError}. One run is one sample; use replications for statements about the policy.</p>
    </> : <p className="muted">Run the scenario to see results.</p>)}
    {right === 'summary' && single && <><h3>{single.runs} replications</h3><SummaryTable summaries={[single]} labels={['Estimate (95% interval)']} /><SummaryNotes summary={single} /><SummaryCharts summary={single} horizon={scn.horizonMinutes} /><AircraftBars summary={single} /></>}
    {right === 'incidents' && (out ? <div className="table-scroll"><table className="compare"><thead><tr><th>Incident</th><th>Persons</th><th>Status</th><th>Response</th><th>Why</th></tr></thead><tbody>
      {out.outcomes.map(o => <tr key={o.id} onClick={() => setSelected({ kind: 'incident', id: o.id })} aria-selected={selected?.id === o.id}>
        <td>{o.id}<br /><small>{hhmm(o.minute)}</small></td><td>{o.delivered}/{o.people}</td><td>{o.status}</td><td>{o.firstArrival !== null ? fmt(o.firstArrival - o.minute, 0) + ' min' : '—'}</td>
        <td><small>{o.explanation ?? (o.rejectReason ? REASON_TEXT[o.rejectReason] : '')}</small></td></tr>)}</tbody></table></div> : <p className="muted">Run the scenario first.</p>)}
    {right === 'aircraft' && (out ? <>
      <Bars rows={out.aircraft.map(a => ({ label: a.id + ' · ' + a.type, value: a.busyMinutes, note: a.missions + ' missions · ' + fmt(a.flightMinutes / 60, 1) + ' h · min fuel ' + fmt(a.minFuelKg, 0) + ' kg' + (a.aborts ? ' · ' + a.aborts + ' abort' : '') }))} format={v => fmt(v / 60, 1) + ' h'} />
      <p className="muted">Bars show busy time. Fuel is tracked in kilograms through every leg and refuelling stop.</p></> : <p className="muted">Run the scenario first.</p>)}
    {right === 'facilities' && (out ? <div className="table-scroll"><table className="compare"><thead><tr><th>Facility</th><th>Landings</th><th>Intake</th><th>Pad busy</th><th>Pad wait</th></tr></thead><tbody>
      {out.sites.filter(s => s.landings || s.intake).map(s => <tr key={s.id}><td>{s.name}</td><td>{s.landings}</td><td>{s.intake}{s.intakeLimit !== null && s.intakeLimit < 1e5 ? ' / ' + s.intakeLimit : ''}</td><td>{fmt(s.padBusyMinutes, 0)} min</td><td>{fmt(s.padQueueMinutes, 0)} min</td></tr>)}</tbody></table></div> : <p className="muted">Run the scenario first.</p>)}
    {right === 'decisions' && (out?.trace ? <ol className="log">{out.trace.decisions.slice(0, 200).map((d, i) => <li key={i}><strong>{hhmm(d.minute)}</strong> {d.incident}: {d.chosen ? 'assigned ' + d.chosen + (d.pickups.length > 1 ? ' (+ ' + d.pickups.slice(1).join(', ') + ')' : '') : 'no aircraft'}
      <br /><small>{d.candidates.slice(0, 3).map(c => c.aircraft + ' arr ' + hhmm(c.arrival)).join(' · ')}{d.rejected.length ? ' · rejected: ' + d.rejected.slice(0, 4).map(r => r.aircraft + ' (' + REASON_TEXT[r.reason] + ')').join('; ') : ''}</small></li>)}</ol> : <p className="muted">Run the scenario first.</p>)}
    {right === 'compare' && <div className="panel-stack">
      <p className="muted">Policies are compared on identical incident realizations (common random numbers), so differences reflect the policy.</p>
      {DISPATCH_POLICIES.map(p => <label key={p} className="check"><input type="checkbox" checked={comparePolicies.includes(p)} onChange={e => setComparePolicies(e.target.checked ? [...comparePolicies, p] : comparePolicies.filter(x => x !== p))} />{POLICY_LABEL[p]}</label>)}
      <button className="primary" disabled={busy !== null || comparePolicies.length < 2} onClick={runCompare}>Compare {comparePolicies.length} policies × {replications}</button>
      {busy === 'batch' && <progress value={progress} max={1} aria-label="Progress" />}
      {batch && batch.summaries.length > 1 && <><SummaryTable summaries={batch.summaries} labels={batch.labels} /><SummaryNotes summary={batch.summaries[0]} /></>}
    </div>}
  </div>

  const bottom = <div className="playback glass">
    <div className="playback-controls">
      <button disabled={!out} onClick={() => { if (t >= scn.horizonMinutes) setT(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
      <input type="range" aria-label="Time" min={0} max={scn.horizonMinutes} step={1} value={t} disabled={!out && envLayerId === 'off'} onChange={e => { setT(+e.target.value); setPlaying(false) }} />
      <output>{hhmm(t)} · {clock(scn, t)}</output>
      <select aria-label="Playback speed" value={speed} onChange={e => setSpeed(+e.target.value)}>{[10, 30, 60, 120, 300].map(s => <option key={s} value={s}>{s} min/s</option>)}</select>
      <select aria-label="Environment layer" value={envLayerId} onChange={e => setEnvLayerId(e.target.value as EnvLayer)}>{(Object.keys(ENV_LAYER_LABEL) as EnvLayer[]).map(k => <option key={k} value={k}>{ENV_LAYER_LABEL[k]}</option>)}</select>
      <select aria-label="Coverage layer" value={coverage} onChange={e => setCoverage(e.target.value as CoverageKind | 'off')}>{(Object.keys(COVERAGE_LABEL) as (CoverageKind | 'off')[]).map(k => <option key={k} value={k}>{k === 'off' ? 'Coverage layer: off' : COVERAGE_LABEL[k]}</option>)}</select>
      {(['sites', 'incidents', 'aircraft', 'paths', 'zones'] as const).map(k => <label key={k} className="check inline"><input type="checkbox" checked={toggles[k] !== false} onChange={e => setToggles({ ...toggles, [k]: e.target.checked })} />{k}</label>)}
    </div>
    {envLayerId !== 'off' && envOut.legend && <p className="muted" role="note">{envOut.legend} Conditions at {hhmm(t)}{(scn.environment.fields ?? []).length ? ' · data: ' + scn.environment.fields!.map(f => f.name + ' (' + f.source.kind + ')').join(', ') : ' · user-defined synthetic conditions'}.</p>}
    {out && <label className="check inline"><input type="checkbox" checked={timeline} onChange={e => setTimeline(e.target.checked)} />timeline</label>}
    {out && timeline && <div className="gantt-pop glass"><Gantt rows={rows} horizon={scn.horizonMinutes} cursor={t} onSeek={m => { setT(m); setPlaying(false) }} /></div>}
  </div>

  const note: ReactNode = demo !== null ? <DemoGuide step={demo} setStep={setDemo} scn={scn} result={result} actions={{ run, runCompare, setLeft, setRight, seek: m => { setT(m); setPlaying(false) }, setCoverage, setScn: edit }} /> : null

  return <Frame title="Regional missions" subtitle={REGIONAL_TITLES[scn.id as RegionalId] ?? scn.name} onInsets={setInsets} rightKey={String(!!result)}
    nav={<ModeNav workspace={workspace} onWorkspace={onWorkspace} view={view} onView={onView} narrow={narrow} />}
    left={leftPanel} right={rightPanel} bottom={bottom} status={note}
    map={<MapView bounds={scn.bounds} layers={layers} toggles={toggles} fit={fit} insets={insets} onSelect={setSelected} onPoint={addIncident} placing={addMode ? 'incident' : null} selected={selected} />}
    leftLabel="Setup" rightLabel="Results" disclaimer="Fictional exercise on real geography. Not validated for operations. Aircraft figures are illustrative."
    help={<><h2>Regional missions</h2><p>A finite fleet serves incidents under fuel, weather, crew and facility limits. Dispatch policies see only incidents that have already appeared. Edit anything on the left, run one mission set to replay it, or run replications for intervals.</p>
      <ul><li><strong>Coverage layers</strong> differ: nominal assumes all aircraft at base; available counts idle serviceable aircraft; fuel-feasible adds fuel, weather and exclusions; simulated is what the run actually achieved.</li>
        <li>Rejections state a reason: capability, range, terrain, endurance or weather.</li></ul><p className="muted">{DEMO_STEPS.length} step guided demonstration: Scenarios → Guided Baltic demonstration.</p></>} />
}
