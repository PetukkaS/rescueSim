/** Multimodal rescue: helicopters, vessels and ground transport working in chains with transfers between modes. */
import { useEffect, useMemo, useRef, useState } from 'react'
import Frame from '../ui/Frame'
import MapView from '../ui/MapView'
import type { MapLayers, MapToggles } from '../ui/MapView'
import ModeNav from '../ui/ModeNav'
import type { DisasterView, Workspace } from '../ui/modes'
import { LineChart, fmt } from '../ui/Plot'
import type { Compact } from '../multimodal.worker'
import type { RunResult } from '../model/multimodal/engine'
import { parseBundled } from '../model/hazard'
import { depthAt } from '../model/hazard/dynamic'
import { cascadiaMultimodal } from '../model/multimodal/cascadia'
import { resilienceVariants } from '../model/multimodal/variants'
import { balticMultimodal } from '../model/multimodal/scenarios'
import { exportMm, importMm, mmIssues } from '../model/multimodal/schema'
import { MM_POLICIES } from '../model/multimodal/types'
import type { Mode, MmPolicy, MmScenario } from '../model/multimodal/types'
import { runMany, runOne, runVariants } from '../multimodalRunner'
import type { Handle } from '../multimodalRunner'
import { assetLayer, incidentLayer, landPaths, siteLayer, tripPaths } from './view'

const KEY = 'rescuesim.multimodal.1'
type LeftTab = 'start' | 'assets' | 'weather' | 'run'
type RightTab = 'result' | 'trips' | 'decisions' | 'compare' | 'resilience'
const load = (): MmScenario => { try { const raw = localStorage.getItem(KEY); if (raw) return importMm(raw) } catch { /* default */ } return balticMultimodal() }
const POLICY_LABEL: Record<MmPolicy, string> = { 'earliest-completion': 'Earliest completion (chains allowed)', 'nearest-pickup': 'Nearest pickup first (chains allowed)', 'direct-only': 'Direct delivery only (no transfers)', 'priority-batch': 'Rolling horizon: priority first (10 min epochs)', 'least-slack': 'Rolling horizon: least deadline slack first (10 min epochs)' }
const MODES: Mode[] = ['air', 'sea', 'road']
const MODE_NAME: Record<Mode, string> = { air: 'Helicopters', sea: 'Vessels', road: 'Ground transport' }
const hhmm = (m: number) => Math.floor(m / 60) + ':' + String(Math.round(m % 60)).padStart(2, '0')
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length)
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, v.length - 1)) }
const download = (name: string, text: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); URL.revokeObjectURL(a.href) }

export default function MultimodalApp({ workspace, onWorkspace, view, onView, narrow, initialScenario }: { workspace: Workspace; onWorkspace: (w: Workspace) => void; view: DisasterView; onView: (v: DisasterView) => void; narrow: boolean; initialScenario?: string }) {
  const [base, setBase] = useState<MmScenario>(load)
  const [modes, setModes] = useState<Record<Mode, boolean>>({ air: true, sea: true, road: true })
  const [wind, setWind] = useState<number | null>(null)
  const [seaState, setSeaState] = useState<number | null>(null)
  const [policy, setPolicy] = useState<MmPolicy>('earliest-completion')
  const [replications, setReplications] = useState(10)
  const [result, setResult] = useState<RunResult | null>(null)
  const [batch, setBatch] = useState<Record<string, Compact[]> | null>(null)
  const [batchInfo, setBatchInfo] = useState('')
  const [resil, setResil] = useState<{ results: Record<string, Compact[]>; info: string; labels: Record<string, string>; notes: Record<string, string> } | null>(null)
  const [flooding, setFlooding] = useState(true)
  const [loading, setLoading] = useState(false)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [left, setLeft] = useState<LeftTab>('start')
  const [right, setRight] = useState<RightTab>('result')
  const [busy, setBusy] = useState<'run' | 'batch' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [toggles, setToggles] = useState<MapToggles>({ sites: true, incidents: true, aircraft: true, paths: true, basemap: true })
  const [insets, setInsets] = useState({ left: 0, right: 0, top: 110, bottom: 100 })
  const handle = useRef<Handle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  /** The scenario as simulated: modes switched off lose their assets, weather overrides replace the base conditions. */
  const scn = useMemo<MmScenario>(() => {
    const s = structuredClone(base)
    s.assets = s.assets.filter(a => modes[a.mode])
    if (!flooding && s.outages) s.outages = s.outages.filter(o => o.cause !== 'flooding')
    if (wind !== null) { s.environment.base.windKnots = wind; s.environment.keyframes = [] }
    if (seaState !== null) { s.environment.base.seaState = seaState; s.environment.keyframes = [] }
    return s
  }, [base, modes, wind, seaState, flooding])
  useEffect(() => { try { localStorage.setItem(KEY, exportMm(base)) } catch { /* private mode */ } }, [base])
  useEffect(() => () => handle.current?.cancel(), [])
  useEffect(() => {
    if (!playing || !result) return
    let last = performance.now(), frame = 0
    const tick = (now: number) => { const dt = (now - last) / 1000; last = now; setT(p => { const n = p + dt * 90; if (n >= scn.horizonMinutes) { setPlaying(false); return scn.horizonMinutes } return n }); frame = requestAnimationFrame(tick) }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, result, scn.horizonMinutes])

  const run = () => {
    handle.current?.cancel(); setBusy('run'); setError(''); setProgress(0); setBatch(null); setT(0); setPlaying(false)
    handle.current = runOne(scn, 0, policy, { run: r => { setResult(r); setBusy(null); setRight('result'); setPlaying(false) }, error: m => { setError(m); setBusy(null) } })
  }
  const compare = () => {
    const policies = MM_POLICIES
    handle.current?.cancel(); setBusy('batch'); setError(''); setProgress(0)
    handle.current = runMany(scn, replications, policies, { progress: setProgress, batch: r => { setBatch(r); setBatchInfo(replications + ' replications x ' + policies.length + ' policies, modes: ' + MODES.filter(m => modes[m]).join(', ')); setBusy(null); setRight('compare') }, error: m => { setError(m); setBusy(null) } })
  }
  const loadCascadia = async () => {
    setLoading(true); setError('')
    try {
      const root = import.meta.env.BASE_URL + 'data/'
      const [h, g] = await Promise.all([fetch(root + 'cascadia-sw-wa.json'), fetch(root + 'geo/land-cascadia.json')])
      if (!h.ok || !g.ok) throw new Error('The Cascadia data files could not be loaded.')
      const layer = parseBundled(await h.json()), land = (await g.json()).rings as [number, number][][]
      handle.current?.cancel(); setBusy(null); setBase(cascadiaMultimodal(layer, land)); setResult(null); setBatch(null); setResil(null); setT(0)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setLoading(false)
  }
  const resilienceRun = () => {
    const vs = resilienceVariants(scn)
    handle.current?.cancel(); setBusy('batch'); setError(''); setProgress(0)
    handle.current = runVariants(vs.map(v => ({ id: v.id, scenario: v.apply(scn) })), replications, policy, { progress: setProgress,
      batch: r => { setResil({ results: r, info: replications + ' replications per variant, policy ' + policy, labels: Object.fromEntries(vs.map(v => [v.id, v.label])), notes: Object.fromEntries(vs.map(v => [v.id, v.note])) }); setBusy(null); setRight('resilience') }, error: m => { setError(m); setBusy(null) } })
  }
  const cancel = () => { handle.current?.cancel(); setBusy(null) }
  useEffect(() => { if (initialScenario === 'cascadia') void loadCascadia() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const importFile = async (f: File) => { try { const s = importMm(await f.text()); handle.current?.cancel(); setBusy(null); setBase(s); setResult(null); setBatch(null); setError('') } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }
  const issues = useMemo(() => mmIssues(scn), [scn])

  const resilienceView = resil && (() => {
    const ids = Object.keys(resil.results)
    const hours = Math.min(...ids.map(id => resil.results[id][0].res.deliveredCum.length))
    const series = ids.map(id => { const c = resil.results[id]; return { name: resil.labels[id], points: Array.from({ length: hours }, (_, k) => [k + 1, mean(c.map(x => x.res.deliveredCum[k] / Math.max(1, x.people))) * 100] as [number, number]) } })
    const median = (v: number[]) => { const s2 = [...v].sort((a, b) => a - b); return s2.length ? s2[Math.floor(s2.length / 2)] : null }
    return <>
      <h3>Resilience comparison</h3><p className="muted">{resil.info}</p>
      <LineChart title="Persons delivered, share of all who needed rescue" series={series} xLabel="Hours" yLabel="Delivered (%)" yMax={100} />
      <div className="table-scroll"><table className="compare"><thead><tr><th>Variant</th><th>Delivered</th><th>Peak backlog</th><th>Backlog person-hours</th><th>Hours to 50%</th><th>Backlog cleared</th></tr></thead><tbody>
        {ids.map(id => { const c = resil.results[id]; const share = c.map(x => x.res.deliveredShare); const t50 = c.flatMap(x => x.res.minutesTo50 === null ? [] : [x.res.minutesTo50]); const cl = c.filter(x => x.res.clearedAt !== null).length
          return <tr key={id} title={resil.notes[id]}><td>{resil.labels[id]}</td><td>{fmt(mean(share) * 100, 1)}% ± {fmt(1.96 * sd(share) / Math.sqrt(c.length) * 100, 1)}</td><td>{fmt(mean(c.map(x => x.res.peakBacklog)), 0)}</td><td>{fmt(mean(c.map(x => x.res.backlogPersonHours)), 0)}</td>
            <td>{t50.length ? fmt(median(t50)! / 60, 1) + (t50.length < c.length ? ' (' + t50.length + ' of ' + c.length + ' runs)' : '') : 'not reached'}</td><td>{cl} of {c.length} runs</td></tr> })}</tbody></table></div>
      <p className="muted">Backlog is people who have appeared and are not yet delivered. "Cleared" means the backlog fell to 10% of its peak within the horizon. Intervals are normal-approximation 95% half-widths over replications; hours to 50% is the median over the runs that reached it, so runs that never did are not in it and flatter the figure.</p></>
  })()
  const hazardGrid = scn.hazard ? (() => { const d = scn.hazard!.display, side = Math.max(d.rows, d.cols), tm = scn.hazard!.timeModel
    return { ...d.bounds, side, opacity: .55, color: (i: number) => { const r = Math.floor(i / side), c = i % side, di = Math.min(d.rows - 1, Math.floor(r * d.rows / side)) * d.cols + Math.min(d.cols - 1, Math.floor(c * d.cols / side)); const max = d.maxDepthM[di]; if (!(max > 0)) return null
      const x = Math.max(0, t - d.arrivalMin[di]); const depth = max * (x <= 0 ? 0 : x < tm.riseMin ? x / tm.riseMin : x < tm.riseMin + tm.holdMin ? 1 : x < tm.riseMin + tm.holdMin + tm.recedeMin ? 1 - (1 - tm.residual) * (x - tm.riseMin - tm.holdMin) / tm.recedeMin : tm.residual)
      return depth < .05 ? null : depth < .3 ? '#9bc7f0' : depth < 1 ? '#5aa2e0' : depth < 3 ? '#2f6fc4' : '#173f8a' } } })() : null
  void depthAt
  const layers: MapLayers = useMemo(() => ({ grid: hazardGrid, sites: siteLayer(scn), incidents: incidentLayer(scn, result, t), aircraft: assetLayer(scn, result, t), paths: [...landPaths(scn), ...tripPaths(result, t)] }), [scn, result, t])
  const tabs = <T2 extends string>(value: T2, setv: (v: T2) => void, items: [T2, string][]) => <div className="tabs" role="tablist">{items.map(([id, name]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => setv(id)}>{name}</button>)}</div>

  const counts = (m: Mode) => base.assets.filter(a => a.mode === m).length
  const leftPanel = <div className="panel-body">
    <div className="panel-title"><h2>{scn.name}</h2></div>
    {tabs(left, setLeft, [['start', 'Scenario'], ['assets', 'Assets'], ['weather', 'Weather'], ['run', 'Run']])}
    {left === 'start' && <><p className="muted">{scn.description}</p>
      <ul className="muted">{scn.assumptions.map(a => <li key={a}>{a}</li>)}</ul>
      {scn.landSource && <p className="muted">Coastline: {scn.landSource}.</p>}
      <div className="button-row"><button onClick={() => { setBase(balticMultimodal()); setResult(null); setBatch(null); setResil(null) }}>Gulf of Finland case</button><button disabled={loading} onClick={() => void loadCascadia()}>{loading ? 'Loading…' : 'Cascadia tsunami case'}</button>
        <button onClick={() => download(scn.id + '.multimodal.json', exportMm(base))}>Export scenario</button><button onClick={() => fileInput.current?.click()}>Import scenario</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} /></div></>}
    {left === 'assets' && <div className="panel-stack">
      <h4>Modes in service</h4>
      {MODES.map(m => <label key={m} className="check"><input type="checkbox" checked={modes[m]} onChange={e => { setModes({ ...modes, [m]: e.target.checked }); setResult(null); setBatch(null) }} />{MODE_NAME[m]} ({counts(m)})</label>)}
      {base.outages?.some(o => o.cause === 'flooding') && <label className="check"><input type="checkbox" checked={flooding} onChange={e => { setFlooding(e.target.checked); setResult(null); setBatch(null) }} />Flooding closures ({base.outages.filter(o => o.cause === 'flooding').length} derived from the hazard)</label>}
      <p className="muted">Switching a mode off removes its assets from the run, so you can see what each mode adds.</p>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Asset</th><th>Base</th><th>Persons</th><th>Stretchers</th></tr></thead><tbody>
        {scn.assets.map(a => <tr key={a.id}><td>{a.name}</td><td>{scn.nodes.find(n => n.id === a.base)?.name.replace(' (fictional)', '')}</td><td>{a.capacity}</td><td>{a.stretchers}</td></tr>)}</tbody></table></div></div>}
    {left === 'weather' && <div className="panel-stack">
      <label className="field inline">Wind, knots {wind === null ? '(scenario)' : ''}<input type="number" min={0} max={80} aria-label="Wind override" value={wind ?? scn.environment.base.windKnots} onChange={e => { setWind(Math.max(0, Math.min(80, Math.round(e.target.valueAsNumber || 0)))); setResult(null); setBatch(null) }} /></label>
      <label className="field inline">Sea state {seaState === null ? '(scenario)' : ''}<input type="number" min={0} max={9} aria-label="Sea state override" value={seaState ?? scn.environment.base.seaState} onChange={e => { setSeaState(Math.max(0, Math.min(9, Math.round(e.target.valueAsNumber || 0)))); setResult(null); setBatch(null) }} /></label>
      <button onClick={() => { setWind(null); setSeaState(null) }}>Back to the scenario weather</button>
      <p className="muted">An override replaces the scenario weather for the whole run. Vessels stay in port above their sea-state limit; helicopters follow the aircraft limits.</p></div>}
    {left === 'run' && <div className="panel-stack">
      <label className="field">Dispatch policy<select aria-label="Dispatch policy" value={policy} onChange={e => setPolicy(e.target.value as MmPolicy)}>{MM_POLICIES.map(p => <option key={p} value={p}>{POLICY_LABEL[p]}</option>)}</select></label>
      <button className="primary" disabled={busy !== null || issues.length > 0} onClick={run}>{busy === 'run' ? 'Running…' : 'Run one replication with playback'}</button>
      <h4>Compare policies</h4>
      <label className="field inline">Replications {<input type="number" min={2} max={100} value={replications} onChange={e => { const n = Math.round(e.target.valueAsNumber); if (Number.isFinite(n)) setReplications(Math.max(2, Math.min(100, n))) }} />}</label>
      <p className="muted">All policies use the same replication indices, so the incident draws are identical and differences are paired.</p>
      <button disabled={busy !== null || issues.length > 0} onClick={compare}>{busy === 'batch' ? 'Comparing…' : 'Compare the policies'}</button>
      <h4>Resilience</h4>
      <p className="muted">Runs the variants (as modelled, without flooding closures, without helicopters, half the ground fleet, hospital nearest the demand lost) on the same replication indices and compares how the backlog of waiting people builds and clears.</p>
      <button disabled={busy !== null || issues.length > 0} onClick={resilienceRun}>{busy === 'batch' ? 'Running…' : 'Run the resilience comparison'}</button>
      {issues.length > 0 && <p className="error-text" role="alert">{issues.slice(0, 3).join('; ')}</p>}
    </div>}
    <div className="run-bar">
      {busy && <><progress value={progress} max={1} aria-label="Progress" /><button onClick={cancel}>Cancel</button></>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </div>

  const r = result
  const rightPanel = <div>
    {tabs(right, setRight, [['result', 'Outcome'], ['trips', 'Trips'], ['decisions', 'Decisions'], ['compare', 'Compare'], ['resilience', 'Resilience']])}
    {right === 'result' && (r ? <>
      <h3>{r.totals.delivered} of {r.totals.people} persons delivered</h3>
      <dl className="stats"><dt>In transit or waiting at the horizon</dt><dd>{r.totals.inTransit}</dd><dt>Expired before an asset arrived</dt><dd>{r.totals.expired}</dd><dt>Never reached</dt><dd>{r.totals.pending}</dd><dt>Trips</dt><dd>{r.totals.trips} ({r.totals.chained} onward legs after a transfer)</dd></dl>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Incident</th><th>Persons</th><th>Delivered</th><th>First pickup</th><th>Completed</th></tr></thead><tbody>
        {r.outcomes.map(o => <tr key={o.id}><td>{o.id} ({o.setting})</td><td>{o.people}</td><td>{o.delivered}</td><td>{o.firstPickup === null ? '—' : hhmm(o.firstPickup - o.minute)}</td><td>{o.completed === null ? o.explanation ?? '—' : hhmm(o.completed)}</td></tr>)}</tbody></table></div>
      <h4>Assets</h4>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Asset</th><th>Trips</th><th>Persons</th><th>Busy</th>{<th>Fuel burned</th>}</tr></thead><tbody>
        {r.assets.filter(a => a.trips > 0).map(a => <tr key={a.id}><td>{a.name}</td><td>{a.trips}</td><td>{a.persons}</td><td>{hhmm(a.busyMinutes)}</td><td>{a.mode === 'air' ? fmt(a.fuelBurnedKg, 0) + ' kg' : '—'}</td></tr>)}</tbody></table></div>
      <h4>Reception</h4>
      <div className="table-scroll"><table className="compare"><tbody>{r.nodes.map(n => <tr key={n.id}><th>{n.name}</th><td>{n.delivered}{n.limit ? ' of ' + n.limit : ''}</td></tr>)}</tbody></table></div>
      <p className="muted">Times are h:mm after the incident appeared. People are conserved: delivered + in transit + expired + never reached = persons ({r.conservationError === 0 ? 'checked, no error' : 'ERROR ' + r.conservationError}).</p></> : <p className="muted">Run one replication on the Run tab.</p>)}
    {right === 'trips' && (r ? <div className="table-scroll"><table className="compare"><thead><tr><th>Trip</th><th>Kind</th><th>Incident</th><th>Asset</th><th>Persons</th><th>To</th><th>Arrive</th><th>Wait</th></tr></thead><tbody>
      {r.trips.map(x => <tr key={x.id} onClick={() => { setT(x.start); setPlaying(false) }} style={{ cursor: 'pointer' }}><td>{x.id}</td><td>{x.kind}</td><td>{x.incident}</td><td>{x.asset}</td><td>{x.persons}</td><td>{scn.nodes.find(n => n.id === x.to)?.name}</td><td>{hhmm(x.arrive)}</td><td>{x.waitMinutes > 0.5 ? Math.round(x.waitMinutes) + ' min' : ''}</td></tr>)}</tbody></table></div> : <p className="muted">Run first.</p>)}
    {right === 'decisions' && (r ? <>
      <p className="muted">Each decision lists the best options the dispatcher compared (completion = when the persons reach a reception node). Only the first {Math.min(60, r.decisions.length)} are shown.</p>
      {r.decisions.slice(0, 60).map((d, i) => <details key={i}><summary>{hhmm(d.minute)} {d.incident}: {d.persons} persons by {d.chosen} ({d.consideredOptions} options checked)</summary>
          {d.trigger && <p className="muted">Decided at an {d.trigger === 'epoch' ? 'epoch boundary' : d.trigger} after the request waited {Math.round(d.waited ?? 0)} min{d.urgency ? '; ranking: ' + d.urgency : ''}.</p>}
        <ol>{d.candidates.map((c, k) => <li key={k}>{c.label}: arrive {hhmm(c.pickup)}, complete {hhmm(c.completion)}</li>)}</ol></details>)}</> : <p className="muted">Run first.</p>)}
    {right === 'resilience' && (resilienceView ?? <p className="muted">Run the resilience comparison on the Run tab.</p>)}
    {right === 'compare' && (batch ? <>
      <h3>Policies compared</h3><p className="muted">{batchInfo}</p>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Policy</th><th>Delivered</th><th>Incidents completed</th><th>Mean completion</th><th>Onward legs</th><th>Never reached</th></tr></thead><tbody>
        {MM_POLICIES.map(p => { const c = batch[p]; const share = c.map(x => x.delivered / Math.max(1, x.people)); const comp = c.flatMap(x => x.meanCompletion === null ? [] : [x.meanCompletion])
          return <tr key={p}><td>{POLICY_LABEL[p].replace(/ \(.*\)/, '')}</td><td>{fmt(mean(share) * 100, 1)}% ± {fmt(1.96 * sd(share) / Math.sqrt(c.length) * 100, 1)}</td><td>{fmt(mean(c.map(x => x.completedShare)) * 100, 0)}%</td><td>{comp.length ? hhmm(mean(comp)) : '—'}</td><td>{fmt(mean(c.map(x => x.chained)), 1)}</td><td>{fmt(mean(c.map(x => x.pending + x.expired)), 1)}</td></tr> })}</tbody></table></div>
      <p className="muted">± is a normal-approximation 95% half-width over replications. Differences smaller than the intervals are not distinguishable. Mean completion counts only incidents that finished within the horizon, so it understates harm when many do not.</p>
      <h4>Time in service by mode (mean busy hours)</h4>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Policy</th>{MODES.map(m => <th key={m}>{MODE_NAME[m]}</th>)}</tr></thead><tbody>{MM_POLICIES.map(p => <tr key={p}><td>{POLICY_LABEL[p].replace(/ \(.*\)/, '')}</td>{MODES.map(m => <td key={m}>{fmt(mean(batch[p].map(x => (x.busy[m] ?? 0) / 60)), 1)} h</td>)}</tr>)}</tbody></table></div></> : <p className="muted">Run the comparison on the Run tab.</p>)}
  </div>

  const bottom = <div className="playback glass"><div className="playback-controls">
    <button disabled={!r} onClick={() => { if (t >= scn.horizonMinutes) setT(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
    <input type="range" aria-label="Time" min={0} max={scn.horizonMinutes} step={1} value={t} disabled={!r} onChange={e => { setT(+e.target.value); setPlaying(false) }} />
    <output>{hhmm(t)} h</output>
    {(['sites', 'incidents', 'aircraft', 'paths', ...(scn.hazard ? ['grid'] : [])] as const).map(k => <label key={k} className="check inline"><input type="checkbox" checked={toggles[k] !== false} onChange={e => setToggles({ ...toggles, [k]: e.target.checked })} />{k === 'aircraft' ? 'assets' : k === 'grid' ? 'water depth' : k}</label>)}
  </div></div>

  return <Frame title="Multimodal rescue" subtitle={scn.name} onInsets={setInsets} rightKey={String(!!result) + String(!!batch) + String(!!resil)}
    nav={<ModeNav workspace={workspace} onWorkspace={onWorkspace} view={view} onView={onView} narrow={narrow} />}
    left={leftPanel} right={rightPanel} bottom={bottom}
    map={<MapView bounds={scn.bounds} layers={layers} toggles={toggles} fit={base.id.length} insets={insets} />}
    leftLabel="Setup" rightLabel="Results" disclaimer="Fictional exercise on real geography. Assets, capacities and incidents are invented. Not validated for operations."
    help={<><h2>Multimodal rescue</h2><p>Helicopters, vessels and ground vehicles are stationed at bases. For each incident the dispatcher compares direct deliveries and chains in which a vessel or helicopter brings people to a transfer node (a harbour) where a second asset carries them on to a hospital or reception hall. It picks the option that completes earliest (or has the nearest pickup, or allows no transfers).</p>
      <ul><li>Vessels route around land on a simplified coastline; helicopters fly straight with wind-aware speed, fuel and endurance checks.</li><li>People are conserved: every person is delivered, in transit, expired or never reached.</li><li>Map markers show persons on board as a percentage of capacity.</li><li>Simplifications and limits are listed on the Scenario tab and in METHODOLOGY.md.</li></ul></>} />
}
