/** Continuous regional operations: days to weeks of random demand against a finite fleet, with a dashboard, playback and scenario comparison. */
import { useEffect, useMemo, useRef, useState } from 'react'
import Frame from '../ui/Frame'
import MapView from '../ui/MapView'
import type { MapCircle, MapGrid, MapLayers, MapToggles } from '../ui/MapView'
import ModeNav from '../ui/ModeNav'
import type { DisasterView, Workspace } from '../ui/modes'
import { Histogram, LineChart, fmt } from '../ui/Plot'
import { ramp } from '../ui'
import { pairedDifference, summarize } from '../model/regional/analysis'
import type { Digest, Summary } from '../model/regional/analysis'
import { fleetAt } from '../model/regional/coverage'
import type { CoverageGridResult, CoverageKind } from '../model/regional/coverage'
import type { RunResult } from '../model/regional/engine'
import { caseStudyVariants, estimateWorkload, withReserve } from '../model/regional/operations'
import { finland } from '../model/regional/scenarios'
import { importRegional, toEnvelope } from '../model/regional/schema'
import type { DispatchPolicyId, RegionalScenario } from '../model/regional/types'
import { DISPATCH_POLICIES } from '../model/regional/types'
import { requestCoverage, runBatch, runOnce } from '../regionalRunner'
import type { Handle } from '../regionalRunner'
import { EnvironmentTab, FleetTab, POLICY_LABEL, SettingsTab } from '../regional/Editors'
import { SummaryCharts, SummaryNotes, SummaryTable, AircraftBars, est, pct } from '../regional/SummaryView'
import { aircraftLayer, clock, incidentLayer, initialFleet, pathLayer, siteLayer } from '../regional/view'
import { DemandTab, HorizonTab } from './DemandTab'
import { OpsDemo } from './OpsDemo'

const KEY = 'rescuesim.operations.1'
type LeftTab = 'start' | 'horizon' | 'demand' | 'fleet' | 'policy' | 'weather' | 'compare'
type RightTab = 'dashboard' | 'response' | 'fleet' | 'compare'
type Column = { label: string; summary: Summary; digests: Digest[] }
const start = (): RegionalScenario => { try { const raw = localStorage.getItem(KEY); if (raw) { const s = importRegional(raw); if (s.demand) return s } } catch { /* default */ } return { ...finland(), horizonMinutes: 1440 } }
const unmetOf = (d: Digest) => d.totals.people ? 1 - d.totals.delivered / d.totals.people : 0
const COVERAGE: Record<CoverageKind | 'off', string> = { off: 'Coverage layer: off', nominal: 'Nominal', available: 'Currently available', feasible: 'Fuel-feasible now', performance: 'Simulated' }

export default function OperationsApp({ workspace, onWorkspace, view, onView, narrow }: { workspace: Workspace; onWorkspace: (w: Workspace) => void; view: DisasterView; onView: (v: DisasterView) => void; narrow: boolean }) {
  const [scn, setScn] = useState<RegionalScenario>(start)
  const [result, setResult] = useState<RunResult | null>(null)
  const [columns, setColumns] = useState<Column[] | null>(null)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(240)
  const [left, setLeft] = useState<LeftTab>('start')
  const [right, setRight] = useState<RightTab>('dashboard')
  const [busy, setBusy] = useState<'run' | 'batch' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [replications, setReplications] = useState(20)
  const [replication, setReplication] = useState(0)
  const [variants, setVariants] = useState<string[]>(['normal'])
  const [policies, setPolicies] = useState<DispatchPolicyId[]>([])
  const [coverage, setCoverage] = useState<CoverageKind | 'off'>('off')
  const [grid, setGrid] = useState<CoverageGridResult | null>(null)
  const [toggles, setToggles] = useState<MapToggles>({ sites: true, incidents: true, aircraft: true, paths: true, zones: true, basemap: true, grid: true })
  const [insets, setInsets] = useState({ left: 0, right: 0, top: 110, bottom: 100 })
  const [fit, setFit] = useState(0)
  const [demo, setDemo] = useState<number | null>(null)
  const handle = useRef<Handle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const variantList = useMemo(() => caseStudyVariants(scn), [scn])

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(toEnvelope(scn))) } catch { /* private mode */ } }, [scn])
  useEffect(() => { setFit(f => f + 1) }, [scn.id])
  useEffect(() => () => handle.current?.cancel(), [])
  const edit = (next: RegionalScenario) => { handle.current?.cancel(); setBusy(null); setScn(next); setResult(null); setColumns(null); setT(0); setPlaying(false); setError('') }
  const workers = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1))

  const run = () => {
    handle.current?.cancel(); setBusy('run'); setError('')
    handle.current = runOnce(scn, { record: true, replication }, r => { setResult(r); setBusy(null); setT(0); setRight('dashboard') }, m => { setError(m); setBusy(null) })
  }
  type Item = { label: string; scn: RegionalScenario; policy: RegionalScenario['dispatch'] }
  /** Runs the items one after another; every item is replicated over the same replication indices. */
  const runItems = (items: Item[], reps = replications) => {
    if (!items.length) return
    const worst = items.reduce((m, it) => Math.max(m, estimateWorkload(it.scn, reps, 1, workers).seconds), 0) * items.length
    if (worst > 1200) { setError('This comparison would take about ' + Math.round(worst / 60) + ' minutes. Reduce the horizon, replications or the number of runs.'); return }
    handle.current?.cancel(); setBusy('batch'); setProgress(0); setError('')
    const out: Column[] = []
    const next = () => {
      if (out.length === items.length) { setColumns(out); setBusy(null); setRight(out.length > 1 ? 'compare' : 'dashboard'); return }
      const it = items[out.length]
      const pads = new Map(it.scn.sites.map(x => [x.id, x.pads]))
      handle.current = runBatch(it.scn, reps, [it.policy], { progress: f => setProgress((out.length + f) / items.length),
        done: all => { out.push({ label: it.label, summary: summarize(all[0], pads, [30, 60, 90]), digests: all[0] }); next() }, error: m => { setError(m); setBusy(null) } })
    }
    next()
  }
  /** Each selected variant with each selected policy (or the scenario's own policy). */
  const runMatrix = (variantIds: string[], policyIds: DispatchPolicyId[], reps = replications) => {
    const vs = variantList.filter(v => variantIds.includes(v.id))
    const ps = policyIds.length ? policyIds : [scn.dispatch.policy]
    runItems(vs.flatMap(v => ps.map(p => {
      const applied = v.apply(scn)
      const label = [vs.length > 1 ? v.label : '', ps.length > 1 || vs.length === 1 ? POLICY_LABEL[p] : ''].filter(Boolean).join(' · ')
      return { label, scn: applied, policy: { ...applied.dispatch, policy: p } }
    })), reps)
  }
  const cancel = () => { handle.current?.cancel(); setBusy(null) }

  useEffect(() => {
    if (!playing || !result) return
    let last = performance.now(), frame = 0
    const tick = (now: number) => { const dt = (now - last) / 1000; last = now; setT(p => { const n = p + dt * speed; if (n >= scn.horizonMinutes) { setPlaying(false); return scn.horizonMinutes } return n }); frame = requestAnimationFrame(tick) }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, result, scn.horizonMinutes])

  const fleet = useMemo(() => result?.trace ? fleetAt(scn, result.trace.aircraft, t) : initialFleet(scn), [scn, result, Math.round(t / 5)])
  useEffect(() => {
    if (coverage === 'off' || (coverage === 'performance' && !result)) { setGrid(null); return }
    let cancel = () => {}
    const timer = setTimeout(() => { cancel = requestCoverage({ scenario: scn, fleet, t: Math.round(t), kind: coverage, side: 40, run: coverage === 'performance' ? result ?? undefined : undefined }, setGrid) }, 150)
    return () => { clearTimeout(timer); cancel() }
  }, [coverage, scn, fleet, result])
  const gridLayer: MapGrid | null = grid && coverage !== 'off' ? { south: grid.south, north: grid.north, west: grid.west, east: grid.east, side: grid.side, opacity: .5,
    color: i => { const v = grid.cells[i]; if (Number.isNaN(v)) return null; const f = Math.min(5, Math.floor(v / Math.max(1, grid.minutes) * 5 / 1.0001)); return ramp[5 - f] } } : null
  const circles: MapCircle[] = (scn.environment.zones ?? []).map(z => ({ lat: z.lat, lon: z.lon, radiusKm: z.radiusKm, color: '#e07b00', label: z.name }))
  const layers: MapLayers = useMemo(() => ({ sites: siteLayer(scn, t), incidents: result ? incidentLayer(scn, result, t).filter(i => i.state !== 'future').slice(0, 1500) : [], aircraft: aircraftLayer(scn, fleet), paths: pathLayer(result, t, 120), grid: gridLayer, circles }),
    [scn, result, fleet, gridLayer, Math.round(t / 5)])

  const tabs = <T2 extends string>(value: T2, setv: (v: T2) => void, items: [T2, string][]) => <div className="tabs" role="tablist">{items.map(([id, name]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => setv(id)}>{name}</button>)}</div>
  const workload = estimateWorkload(scn, replications, 1, workers)
  const exportScenario = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(toEnvelope(scn), null, 2)], { type: 'application/json' })); a.download = scn.id + '.rescuesim.json'; a.click(); URL.revokeObjectURL(a.href) }
  const importFile = async (f: File) => { try { const s = importRegional(await f.text()); if (!s.demand) throw new Error('This scenario has no demand model. Use the Disaster response workspace for fixed incident lists.'); edit(s) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }

  const leftPanel = <div className="panel-body">
    <div className="panel-title"><h2>{scn.name}</h2></div>
    {tabs(left, setLeft, [['start', 'Scenario'], ['horizon', 'Horizon'], ['demand', 'Demand'], ['fleet', 'Fleet'], ['policy', 'Policy'], ['weather', 'Weather'], ['compare', 'Compare']])}
    {left === 'start' && <><div className="demos">
      <button className="case-button" onClick={() => { edit({ ...finland(), horizonMinutes: 7 * 1440 }); setReplications(12); setVariants(['normal']); setDemo(0) }}><strong>Guided case study: Finnish network under stress</strong><span>Normal fleet, loss of an aircraft, more demand, policies, in seven steps</span></button>
      <button aria-pressed={scn.id === 'finland'} onClick={() => { edit({ ...finland(), horizonMinutes: 1440 }); setDemo(null) }}><strong>Finnish regional rescue network</strong><span>12 aircraft, 10 bases, population-weighted random demand, 24 hours</span></button></div>
      <p className="muted">{scn.description}</p>
      <div className="button-row"><button onClick={exportScenario}>Export JSON</button><button onClick={() => fileInput.current?.click()}>Import JSON</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} /></div></>}
    {left === 'horizon' && <HorizonTab s={scn} set={edit} />}
    {left === 'demand' && <DemandTab s={scn} set={edit} />}
    {left === 'fleet' && <FleetTab s={scn} set={edit} />}
    {left === 'policy' && <SettingsTab s={scn} set={edit} />}
    {left === 'weather' && <EnvironmentTab s={scn} set={edit} />}
    {left === 'compare' && <div className="panel-stack">
      <h4>Fleet and demand variants</h4>
      {variantList.map(v => <label key={v.id} className="check"><input type="checkbox" checked={variants.includes(v.id)} onChange={e => setVariants(e.target.checked ? [...variants, v.id] : variants.filter(x => x !== v.id))} />{v.label}</label>)}
      <h4>Dispatch policies</h4>
      {DISPATCH_POLICIES.filter(p => p !== 'random').map(p => <label key={p} className="check"><input type="checkbox" checked={policies.includes(p)} onChange={e => setPolicies(e.target.checked ? [...policies, p] : policies.filter(x => x !== p))} />{POLICY_LABEL[p]}</label>)}
      <p className="muted">Each selected variant is run with each selected policy (or the scenario policy if none is ticked) on the same replication indices.</p>
      <button className="primary" disabled={busy !== null || !variants.length} onClick={() => runMatrix(variants, policies)}>Run comparison</button></div>}
    <div className="run-bar">
      <p className="muted">≈ {workload.incidents} incidents per run{workload.seconds > 5 ? ', about ' + Math.round(workload.seconds) + ' s for ' + replications + ' replications' : ''}{workload.level === 'warn' ? ' (long)' : ''}</p>
      <label className="field inline">Replication shown<input type="number" min={0} value={replication} onChange={e => setReplication(Math.max(0, Math.round(e.target.valueAsNumber) || 0))} /></label>
      <button className="primary" disabled={busy !== null} onClick={run}>{busy === 'run' ? 'Running…' : 'Run one replication with playback'}</button>
      <label className="field inline">Replications<input type="number" min={3} max={500} value={replications} onChange={e => setReplications(Math.max(3, Math.min(500, Math.round(e.target.valueAsNumber) || 3)))} /></label>
      <button disabled={busy !== null || workload.level === 'refuse'} onClick={() => runMatrix(['normal'], [])}>Run {replications} replications</button>
      {busy === 'batch' && <><progress value={progress} max={1} aria-label="Progress" /><button onClick={cancel}>Cancel</button></>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </div>

  const single = columns && columns.length === 1 ? columns[0].summary : null
  const r = result
  const responses = r ? r.outcomes.filter(o => o.firstArrival !== null).map(o => o.firstArrival! - o.minute) : []
  const rightPanel = <div>
    {tabs(right, setRight, [['dashboard', 'Dashboard'], ['response', 'Response'], ['fleet', 'Fleet'], ['compare', 'Compare']])}
    {right === 'dashboard' && <>
      {single && <><h3>{single.runs} replications</h3>
        <dl className="stats"><dt>Persons served</dt><dd>{pct({ value: single.unmetShare.value === null ? null : 1 - single.unmetShare.value, low: single.unmetShare.high === null ? null : 1 - single.unmetShare.high, high: single.unmetShare.low === null ? null : 1 - single.unmetShare.low, n: single.unmetShare.n })}</dd>
          <dt>Median response</dt><dd>{est(single.response.median, 1, 1, ' min')}</dd><dt>90th percentile</dt><dd>{est(single.response.p90, 1, 1, ' min')}</dd>
          <dt>Aircraft utilization</dt><dd>{pct(single.utilization)}</dd><dt>Coverage gap</dt><dd>{pct(single.coverageGap)}</dd><dt>Peak queue</dt><dd>{est(single.maxQueue, 1)}</dd></dl>
        <SummaryNotes summary={single} /><SummaryCharts summary={single} horizon={scn.horizonMinutes} /></>}
      {r && <><h3>Replication {replication} (playback)</h3>
        <dl className="stats"><dt>Incidents</dt><dd>{r.totals.incidents}</dd><dt>Persons delivered</dt><dd>{r.totals.delivered} of {r.totals.people}</dd><dt>Rejected incidents</dt><dd>{r.totals.rejected}</dd><dt>Missions</dt><dd>{r.totals.missions}</dd>
          <dt>Flight hours</dt><dd>{fmt(r.totals.flightHours)}</dd><dt>Mean waiting incidents</dt><dd>{fmt(r.totals.meanQueue, 2)}</dd><dt>Peak waiting</dt><dd>{fmt(r.totals.maxQueue, 0)}</dd><dt>Time-weighted coverage</dt><dd>{fmt(r.totals.meanCoverage * 100, 0)}%</dd></dl>
        <LineChart title="Fleet state" xLabel="days" yLabel="aircraft" formatX={x => fmt(x / 1440, 1)} cursor={t} series={[{ name: 'Idle', points: r.samples.map(s => [s.minute, s.idle]) }, { name: 'On mission', points: r.samples.map(s => [s.minute, s.busy]) }, { name: 'Unavailable', points: r.samples.map(s => [s.minute, s.down]) }]} />
        <LineChart title="Waiting incidents" xLabel="days" yLabel="incidents" formatX={x => fmt(x / 1440, 1)} cursor={t} series={[{ name: 'Waiting', points: r.samples.map(s => [s.minute, s.waitingIncidents]) }]} />
        <LineChart title="Coverage by idle aircraft" xLabel="days" yLabel="share" yMax={1} formatX={x => fmt(x / 1440, 1)} cursor={t} series={[{ name: 'Covered', points: r.samples.map(s => [s.minute, s.covered]) }]} />
        <Histogram title="Arrivals by hour of day" values={r.outcomes.map(o => ((o.minute / 60 + new Date(scn.environment.epoch).getUTCHours() + (scn.demand?.utcOffsetHours ?? 0)) % 24 + 24) % 24)} bin={1} xLabel="local hour" unit="h" />
        {r.conservationError !== 0 && <p className="error-text">Person conservation error {r.conservationError}.</p>}</>}
      {!single && !r && <p className="muted">Run one replication to replay it on the map, or run replications for intervals.</p>}
    </>}
    {right === 'response' && (r ? <>
      <Histogram title="Response time, answered incidents" values={responses} bin={10} xLabel="minutes from call to first arrival" marks={responses.length ? [{ at: [...responses].sort((a, b) => a - b)[Math.floor(responses.length / 2)], label: 'median' }] : []} />
      <p className="muted">This histogram shows only incidents answered before the end of this run. {r.outcomes.length - responses.length} incident(s) were not answered; replications account for them as censored.</p>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Priority</th><th>Incidents</th><th>Median response</th></tr></thead><tbody>
        {[1, 2, 3, 4].map(p => { const os = r.outcomes.filter(o => o.priority === p), rs = os.filter(o => o.firstArrival !== null).map(o => o.firstArrival! - o.minute).sort((a, b) => a - b); return os.length ? <tr key={p}><td>{p}</td><td>{os.length}</td><td>{rs.length ? fmt(rs[Math.floor(rs.length / 2)], 0) + ' min' : '—'}</td></tr> : null })}</tbody></table></div></> : <p className="muted">Run one replication first.</p>)}
    {right === 'fleet' && (single ? <AircraftBars summary={single} /> : r ? <div className="table-scroll"><table className="compare"><thead><tr><th>Aircraft</th><th>Missions</th><th>Flown</th><th>Unavailable</th></tr></thead><tbody>
      {r.aircraft.map(a => <tr key={a.id}><td>{a.id}</td><td>{a.missions}</td><td>{fmt(a.flightMinutes / 60, 1)} h</td><td>{fmt(a.unavailableMinutes / 60, 1)} h</td></tr>)}</tbody></table></div> : <p className="muted">Run first.</p>)}
    {right === 'compare' && (columns && columns.length > 1 ? <>
      <SummaryTable summaries={columns.map(c => c.summary)} labels={columns.map(c => c.label)} />
      <h4>Paired difference in unmet demand versus the first column</h4>
      <div className="table-scroll"><table className="compare"><tbody>{columns.slice(1).map(c => { const d = pairedDifference(columns[0].digests.map(unmetOf), c.digests.map(unmetOf)); return <tr key={c.label}><th>{c.label}</th><td>{d.value === null ? '—' : (d.value >= 0 ? '+' : '') + fmt(d.value * 100, 2) + ' points'}{d.low !== null ? ' (' + fmt(d.low * 100, 2) + ' to ' + fmt(d.high! * 100, 2) + ')' : ''}</td></tr> })}</tbody></table></div>
      <SummaryNotes summary={columns[0].summary} /></> : <p className="muted">Choose variants and policies on the Compare tab of the setup panel and run the comparison.</p>)}
  </div>

  const bottom = <div className="playback glass"><div className="playback-controls">
    <button disabled={!r} onClick={() => { if (t >= scn.horizonMinutes) setT(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
    <input type="range" aria-label="Time" min={0} max={scn.horizonMinutes} step={1} value={t} disabled={!r} onChange={e => { setT(+e.target.value); setPlaying(false) }} />
    <output>{fmt(t / 1440, 2)} d · {clock(scn, t)}{r ? ' · waiting ' + (r.samples.find(s => s.minute >= t)?.waitingIncidents ?? 0) : ''}</output>
    <select aria-label="Playback speed" value={speed} onChange={e => setSpeed(+e.target.value)}>{[60, 240, 720, 1440, 4320].map(s => <option key={s} value={s}>{s >= 1440 ? s / 1440 + ' d/s' : s / 60 + ' h/s'}</option>)}</select>
    <select aria-label="Coverage layer" value={coverage} onChange={e => setCoverage(e.target.value as CoverageKind | 'off')}>{(Object.keys(COVERAGE) as (CoverageKind | 'off')[]).map(k => <option key={k} value={k}>{COVERAGE[k]}</option>)}</select>
    {(['sites', 'incidents', 'aircraft', 'paths'] as const).map(k => <label key={k} className="check inline"><input type="checkbox" checked={toggles[k] !== false} onChange={e => setToggles({ ...toggles, [k]: e.target.checked })} />{k}</label>)}
  </div></div>

  return <Frame title="Regional operations" subtitle={scn.name} onInsets={setInsets} rightKey={String(!!result || !!columns)}
    nav={<ModeNav workspace={workspace} onWorkspace={onWorkspace} view={view} onView={onView} narrow={narrow} />}
    left={leftPanel} right={rightPanel} bottom={bottom}
    status={demo !== null ? <OpsDemo step={demo} setStep={setDemo} actions={{ replicate: () => runMatrix(['normal'], []), compareVariants: ids => { setVariants(ids); runMatrix(ids, []) },
      comparePolicies: () => { const p: DispatchPolicyId[] = ['nearest', 'earliest-arrival', 'priority-weighted', 'coverage-preserving']; setPolicies(p); runMatrix(['demand'], p) },
      reserve: () => { const stressed = variantList.find(v => v.id === 'demand')!.apply(scn); runItems([{ label: 'No reserve', scn: stressed, policy: stressed.dispatch }, { label: 'One reserve aircraft per region', scn: withReserve(stressed, 1, 1), policy: withReserve(stressed, 1, 1).dispatch }]) }, setScn: edit, setTab: t2 => setLeft(t2 as LeftTab) }} /> : null}
    map={<MapView bounds={scn.bounds} layers={layers} toggles={toggles} fit={fit} insets={insets} />}
    leftLabel="Setup" rightLabel="Dashboard" disclaimer="Fictional exercise on real geography. Demand, fleet and service times are assumptions. Not validated for operations."
    help={<><h2>Regional operations</h2><p>Random demand arrives over days or weeks and a finite fleet answers it under crew, maintenance, fuel, weather and facility limits. One replication is one random week; replications give intervals. Playback replays the selected replication.</p>
      <ul><li><strong>Compare</strong> runs variants (a lost aircraft, more demand) and dispatch policies on the same replication indices, so differences are paired.</li><li>Response times count incidents still unanswered at the end as censored, not dropped.</li><li>Policies decide only from incidents that have already appeared.</li></ul></>} />
}
