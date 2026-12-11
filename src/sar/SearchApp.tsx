/** Probabilistic search-and-rescue workspace. The hidden target is revealed only on request, after a run. */
import { useEffect, useMemo, useRef, useState } from 'react'
import Frame from '../ui/Frame'
import MapView from '../ui/MapView'
import type { MapAircraft, MapGrid, MapLayers, MapPath, MapToggles, MapTarget } from '../ui/MapView'
import ModeNav from '../ui/ModeNav'
import type { DisasterView, Workspace } from '../ui/modes'
import { Gantt, LineChart, PHASE_COLOR, fmt } from '../ui/Plot'
import type { GanttRow } from '../ui/Plot'
import { ramp } from '../ui'
import { Projection } from '../model/geo'
import { STRATEGY_LABEL } from '../model/sar/allocation'
import type { SearchDigest, SearchResult } from '../model/sar/engine'
import { summarizeSar } from '../model/sar/montecarlo'
import type { SarSummary } from '../model/sar/montecarlo'
import { SAR_SCENARIOS, SAR_TITLES } from '../model/sar/scenarios'
import type { SarId } from '../model/sar/scenarios'
import { importSar, toEnvelope } from '../model/sar/schema'
import { STRATEGIES } from '../model/sar/types'
import type { SarScenario, StrategyId } from '../model/sar/types'
import { runOnce, runStrategies } from '../sarRunner'
import type { Handle } from '../sarRunner'
import { hhmm } from '../regional/view'
import { AircraftTab, Gallery, PlanTab, SensorTab, TargetTab, WeatherTab } from './SarEditors'
import { SarDemo } from './SarDemo'

const KEY = 'rescuesim.sar.1'
type LeftTab = 'start' | 'target' | 'sensor' | 'aircraft' | 'plan' | 'weather'
type RightTab = 'summary' | 'sorties' | 'compare'
const load = (id: SarId): SarScenario => SAR_SCENARIOS[id]()
const initial = (): SarScenario => { try { const raw = localStorage.getItem(KEY); if (raw) return importSar(raw) } catch { /* default */ } return load('sar-vessel') }
const pct = (v: number | null, d = 0) => v === null ? '—' : fmt(v * 100, d) + '%'
const est = (e: { value: number | null; low: number | null; high: number | null }, d = 1, scale = 1, unit = '') => e.value === null ? 'not reached' : fmt(e.value * scale, d) + unit + (e.low !== null && e.high !== null ? ' (' + fmt(e.low * scale, d) + '–' + fmt(e.high * scale, d) + ')' : '')

export default function SearchApp({ workspace, onWorkspace, view, onView, narrow }: { workspace: Workspace; onWorkspace: (w: Workspace) => void; view: DisasterView; onView: (v: DisasterView) => void; narrow: boolean }) {
  const [scn, setScn] = useState<SarScenario>(initial)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [compare, setCompare] = useState<SarSummary[] | null>(null)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(20)
  const [left, setLeft] = useState<LeftTab>('start')
  const [right, setRight] = useState<RightTab>('summary')
  const [busy, setBusy] = useState<'run' | 'batch' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [reveal, setReveal] = useState(false)
  const [replication, setReplication] = useState(0)
  const [replications, setReplications] = useState(60)
  const [placing, setPlacing] = useState(false)
  const [toggles, setToggles] = useState<MapToggles>({ sites: true, aircraft: true, paths: true, targets: true, zones: true, grid: true, basemap: true })
  const [insets, setInsets] = useState({ left: 0, right: 0, top: 110, bottom: 150 })
  const [fit, setFit] = useState(0)
  const [demo, setDemo] = useState<number | null>(null)
  const [timeline, setTimeline] = useState(false)
  const handle = useRef<Handle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(toEnvelope(scn))) } catch { /* private mode */ } }, [scn])
  useEffect(() => { setFit(f => f + 1) }, [scn.id])
  useEffect(() => () => handle.current?.cancel(), [])
  const edit = (next: SarScenario) => { handle.current?.cancel(); setBusy(null); setScn(next); setResult(null); setCompare(null); setT(0); setPlaying(false); setReveal(false); setError('') }

  const run = (rep = replication) => {
    handle.current?.cancel(); setBusy('run'); setError(''); setReveal(false)
    handle.current = runOnce(scn, rep, undefined, r => { setResult(r); setBusy(null); setT(0); setRight('summary') }, m => { setError(m); setBusy(null) })
  }
  const runCompare = (strategies: StrategyId[] = [...STRATEGIES]) => {
    handle.current?.cancel(); setBusy('batch'); setProgress(0); setError('')
    handle.current = runStrategies(scn, replications, strategies, { progress: setProgress, done: (all: SearchDigest[][]) => { setCompare(all.map((d, i) => summarizeSar(d, strategies[i]))); setBusy(null); setRight('compare') }, error: m => { setError(m); setBusy(null) } })
  }

  useEffect(() => {
    if (!playing || !result) return
    let last = performance.now(), frame = 0
    const tick = (now: number) => { const dt = (now - last) / 1000; last = now; setT(p => { const n = p + dt * speed; if (n >= scn.horizonMinutes) { setPlaying(false); return scn.horizonMinutes } return n }); frame = requestAnimationFrame(tick) }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, result, scn.horizonMinutes])

  const proj = useMemo(() => new Projection(scn.lkp), [scn.lkp.lat, scn.lkp.lon])
  const half = scn.region.halfKm
  const edges = useMemo(() => ({ south: proj.unproject({ x: 0, y: -half }).lat, north: proj.unproject({ x: 0, y: half }).lat, west: proj.unproject({ x: -half, y: 0 }).lon, east: proj.unproject({ x: half, y: 0 }).lon }), [proj, half])
  const bounds = useMemo(() => { const lats = [edges.south, edges.north, ...scn.aircraft.map(a => a.base.lat)], lons = [edges.west, edges.east, ...scn.aircraft.map(a => a.base.lon)]
    return { south: Math.min(...lats) - .1, north: Math.max(...lats) + .1, west: Math.min(...lons) - .1, east: Math.max(...lons) + .1 } }, [edges, scn.aircraft])

  const end = result && result.detectionMinute !== null ? result.detectionMinute : scn.horizonMinutes
  const shown = Math.min(t, end)
  const snapshot = useMemo(() => { const s = result?.trace?.snapshots; if (!s) return null; let best = s[0]; for (const x of s) if (x.minute <= shown) best = x; return best }, [result, Math.floor(shown / scn.sliceMinutes)])
  const grid: MapGrid | null = useMemo(() => {
    if (!result?.trace) return null
    const cells = snapshot?.cells; if (!cells) return null
    let max = 0; for (let i = 0; i < cells.length; i++) if (cells[i] > max) max = cells[i]
    return { ...edges, side: scn.region.side, opacity: .6, color: i => { const v = cells[i] / (max || 1); return v < .03 ? null : ramp[Math.min(5, Math.floor(v * 6))] } }
  }, [snapshot, edges, result])

  const base = scn.aircraft
  const airLayer: MapAircraft[] = useMemo(() => scn.aircraft.map((a, i) => {
    const segs = result?.trace?.aircraft[i]?.segments ?? []
    let pos = { lat: a.base.lat, lon: a.base.lon }, phase = 'standby', status = 'on the ground'
    for (const g of segs) { if (shown >= g.t0 && shown < g.t1) { const f = (shown - g.t0) / Math.max(1e-9, g.t1 - g.t0); pos = { lat: g.a.lat + (g.b.lat - g.a.lat) * f, lon: g.a.lon + (g.b.lon - g.a.lon) * f }; phase = g.kind === 'transit' ? 'outbound' : g.kind; status = g.kind; break } }
    return { id: a.id, lat: pos.lat, lon: pos.lon, phase, fuel: 1, status: phase === 'standby' ? 'idle' : 'mission', detail: '<strong>' + a.id + '</strong> · ' + status } }), [scn.aircraft, result, Math.round(shown)])
  const paths: MapPath[] = useMemo(() => {
    const out: MapPath[] = []
    result?.trace?.aircraft.forEach(a => a.segments.forEach(g => { if (g.t0 > shown) return; const f = Math.min(1, (shown - g.t0) / Math.max(1e-9, g.t1 - g.t0))
      out.push({ points: [[g.a.lat, g.a.lon], [g.a.lat + (g.b.lat - g.a.lat) * f, g.a.lon + (g.b.lon - g.a.lon) * f]], color: g.kind === 'search' ? PHASE_COLOR.search : PHASE_COLOR.outbound, weight: g.kind === 'search' ? 2.5 : 1, opacity: g.kind === 'search' ? .9 : .4, dashed: g.kind !== 'search' }) }))
    result?.sortieLog.forEach(l => { if (!l.box || l.start > shown) return; const b = l.box, r = b.rotDeg * Math.PI / 180
      const corner = (u: number, v: number): [number, number] => { const p = proj.unproject({ x: b.cx + u * Math.sin(r) + v * Math.cos(r), y: b.cy + u * Math.cos(r) - v * Math.sin(r) }); return [p.lat, p.lon] }
      out.push({ points: [corner(-b.w / 2, -b.h / 2), corner(b.w / 2, -b.h / 2), corner(b.w / 2, b.h / 2), corner(-b.w / 2, b.h / 2), corner(-b.w / 2, -b.h / 2)], color: '#8b4fb3', weight: 1.2, opacity: .7, label: l.aircraft + ' assigned area' }) })
    return out
  }, [result, Math.round(shown), proj])
  const targets: MapTarget[] = useMemo(() => {
    const out: MapTarget[] = [{ id: 'lkp', lat: scn.lkp.lat, lon: scn.lkp.lon, kind: 'lkp', detail: 'Last known position' }]
    if (result?.detected && result.detectionPoint && shown >= (result.detectionMinute ?? 0)) out.push({ id: 'found', lat: result.detectionPoint.lat, lon: result.detectionPoint.lon, kind: 'detection', size: 9, detail: 'Found by ' + result.detectedBy + ' at ' + hhmm(result.detectionMinute ?? 0) })
    if (reveal && result?.trace) { const p = result.trace.truth[Math.min(result.trace.truth.length - 1, Math.floor(shown / scn.sliceMinutes))]; if (p) out.push({ id: 'truth', lat: p.lat, lon: p.lon, kind: 'truth', size: 8, detail: 'Hidden target (revealed)' }) }
    return out
  }, [scn.lkp, result, reveal, Math.floor(shown / scn.sliceMinutes)])
  const layers: MapLayers = useMemo(() => ({
    sites: base.map(a => ({ id: a.id + '-base', name: a.base.name, lat: a.base.lat, lon: a.base.lon, kind: 'base' as const, detail: 'Base of ' + a.id })),
    aircraft: airLayer, paths, grid, targets }), [base, airLayer, paths, grid, targets])

  const rows: GanttRow[] = useMemo(() => result?.trace?.aircraft.map(a => ({ label: a.id, segments: a.segments.map(g => ({ start: g.t0, end: g.t1, phase: g.kind === 'transit' ? 'outbound' : g.kind, title: a.id + ' ' + g.kind + ' ' + hhmm(g.t0) + '–' + hhmm(g.t1) })) })) ?? [], [result])
  const exportScenario = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(toEnvelope(scn), null, 2)], { type: 'application/json' })); a.download = scn.id + '.rescuesim-search.json'; a.click(); URL.revokeObjectURL(a.href) }
  const importFile = async (f: File) => { try { edit(importSar(await f.text())) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }

  const tabs = <T extends string>(value: T, setv: (v: T) => void, items: [T, string][]) => <div className="tabs" role="tablist">{items.map(([id, name]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => setv(id)}>{name}</button>)}</div>
  const leftPanel = <div className="panel-body">
    <div className="panel-title"><h2>{scn.name}</h2></div>
    {tabs(left, setLeft, [['start', 'Scenarios'], ['target', 'Target'], ['sensor', 'Sensor'], ['aircraft', 'Aircraft'], ['plan', 'Plan'], ['weather', 'Weather']])}
    {left === 'start' && <><Gallery current={scn.id} onLoad={id => { edit(load(id)); setDemo(null) }} onDemo={() => { edit(load('sar-vessel')); setDemo(0) }} />
      <p className="muted">{scn.description}</p>
      <div className="button-row"><button aria-pressed={placing} onClick={() => setPlacing(!placing)}>{placing ? 'Click the map…' : 'Set last known position on map'}</button><button onClick={exportScenario}>Export JSON</button><button onClick={() => fileInput.current?.click()}>Import JSON</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} /></div></>}
    {left === 'target' && <TargetTab s={scn} set={edit} />}
    {left === 'sensor' && <SensorTab s={scn} set={edit} />}
    {left === 'aircraft' && <AircraftTab s={scn} set={edit} />}
    {left === 'plan' && <PlanTab s={scn} set={edit} />}
    {left === 'weather' && <WeatherTab s={scn} set={edit} />}
    <div className="run-bar">
      <label className="field inline">Hidden target draw<input type="number" min={0} value={replication} onChange={e => setReplication(Math.max(0, Math.round(e.target.valueAsNumber) || 0))} /></label>
      <button className="primary" disabled={busy !== null} onClick={() => run()}>{busy === 'run' ? 'Searching…' : 'Run one search'}</button>
      <label className="field inline">Replications<input type="number" min={5} max={500} value={replications} onChange={e => setReplications(Math.max(5, Math.min(500, Math.round(e.target.valueAsNumber) || 5)))} /></label>
      <button disabled={busy !== null} onClick={() => runCompare()}>Compare 4 strategies × {replications}</button>
      {busy === 'batch' && <><progress value={progress} max={1} aria-label="Progress" /><button onClick={() => { handle.current?.cancel(); setBusy(null) }}>Cancel</button></>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </div>

  const r = result
  const rightPanel = <div>
    {tabs(right, setRight, [['summary', 'Summary'], ['sorties', 'Sorties'], ['compare', 'Compare']])}
    {right === 'summary' && (r ? <>
      <h3>{r.detected ? 'Target found at ' + hhmm(r.detectionMinute!) + ' by ' + r.detectedBy : 'Not found within ' + hhmm(r.horizon)}</h3>
      <p className="muted">{r.detected ? 'The planner did not know where the target was; the detection came from a sampled pass.' : 'The planner’s own estimate of success was ' + pct(r.cps, 0) + '. ' + pct(r.remaining, 0) + ' of the probability remains, ' + pct(r.outside, 1) + ' of it outside the mapped region.'}</p>
      <dl className="stats"><dt>Strategy</dt><dd>{STRATEGY_LABEL[r.strategy]}</dd><dt>Sorties flown</dt><dd>{r.sorties}</dd><dt>Flight hours</dt><dd>{fmt(r.flightHours)}</dd><dt>Fuel burned</dt><dd>{fmt(r.fuelKg, 0)} kg</dd>
        <dt>Swept area (W × length)</dt><dd>{fmt(r.sweptKm2, 0)} km²</dd><dt>Area with meaningful coverage</dt><dd>{fmt(r.uniqueKm2, 0)} km²</dd><dt>Probability bookkeeping error</dt><dd>{r.conservationError.toExponential(1)}</dd></dl>
      <LineChart title="Cumulative probability of success (planner's estimate)" xLabel="hours" yLabel="probability" yMax={1} formatX={x => fmt(x / 60, 1)} series={[{ name: 'Belief', points: r.series.map(f => [f.minute, f.cps]) }]} />
      {r.trace && <button aria-pressed={reveal} onClick={() => setReveal(!reveal)}>{reveal ? 'Hide the true position' : 'Reveal the hidden target on the map'}</button>}
      <p className="muted">One run is one sample of where the target really was and which passes happened to detect it. Use Compare for statements about strategies.</p>
    </> : <p className="muted">Run one search to see results. The hidden target stays hidden.</p>)}
    {right === 'sorties' && (r ? <div className="table-scroll"><table className="compare"><thead><tr><th>Aircraft</th><th>Time</th><th>Pattern</th><th>Why this area</th></tr></thead><tbody>
      {r.sortieLog.map((l, i) => <tr key={i}><td>{l.aircraft} #{l.sortie}</td><td>{hhmm(l.start)}–{hhmm(l.land)}</td><td>{l.pattern}</td><td><small>{l.note}{l.searchMinutes > 0 ? ' · ' + fmt(l.searchMinutes, 0) + ' min searching, ' + fmt(l.sweptKm2, 0) + ' km² swept' + (l.completed ? '' : ', cut short by fuel') : ''}</small></td></tr>)}</tbody></table></div> : <p className="muted">Run a search first.</p>)}
    {right === 'compare' && <div className="panel-stack">
      <p className="muted">Strategies are compared on identical hidden targets and detection draws (common random numbers). Intervals: Wilson for rates, bootstrap otherwise. Medians treat runs that never found the target as censored at the horizon.</p>
      <button className="primary" disabled={busy !== null} onClick={() => runCompare()}>Compare 4 strategies × {replications}</button>
      {busy === 'batch' && <progress value={progress} max={1} aria-label="Progress" />}
      {compare && <>
        <div className="table-scroll"><table className="compare"><thead><tr><th>Measure</th>{compare.map(c => <th key={c.strategy}>{STRATEGY_LABEL[c.strategy]}</th>)}</tr></thead><tbody>
          <tr><th>Found by horizon</th>{compare.map(c => <td key={c.strategy}>{est(c.detectionRate, 0, 100, '%')}</td>)}</tr>
          <tr><th>Median time to find, min</th>{compare.map(c => <td key={c.strategy}>{est(c.medianMinutes, 0)}</td>)}</tr>
          <tr><th>Restricted mean time, min</th>{compare.map(c => <td key={c.strategy}>{est(c.meanMinutes, 0)}</td>)}</tr>
          <tr><th>Planner’s mean success estimate</th>{compare.map(c => <td key={c.strategy}>{est(c.cps, 0, 100, '%')}</td>)}</tr>
          <tr><th>Flight hours</th>{compare.map(c => <td key={c.strategy}>{est(c.flightHours, 1)}</td>)}</tr>
          <tr><th>Fuel, kg</th>{compare.map(c => <td key={c.strategy}>{est(c.fuelKg, 0)}</td>)}</tr>
          <tr><th>Swept area, km²</th>{compare.map(c => <td key={c.strategy}>{est(c.sweptKm2, 0)}</td>)}</tr>
          <tr><th>Area covered, km²</th>{compare.map(c => <td key={c.strategy}>{est(c.uniqueKm2, 0)}</td>)}</tr>
          <tr><th>Sorties</th>{compare.map(c => <td key={c.strategy}>{est(c.sorties, 1)}</td>)}</tr>
          <tr><th>Probability outside region</th>{compare.map(c => <td key={c.strategy}>{est(c.outside, 1, 100, '%')}</td>)}</tr>
        </tbody></table></div>
        <LineChart title="Share found over time" xLabel="hours" yLabel="share" yMax={1} formatX={x => fmt(x / 60, 1)} series={compare.map(c => ({ name: STRATEGY_LABEL[c.strategy], points: c.curve.map(p => [p.minute, p.found] as [number, number]) }))} />
        <p className="muted">When the planner’s motion model matches reality, its mean success estimate and the share actually found should agree; a gap points to a modelling error (try “Planner assumes: no drift” under Target).</p>
      </>}
    </div>}
  </div>

  const bottom = <div className="playback glass">
    <div className="playback-controls">
      <button disabled={!r} onClick={() => { if (t >= end) setT(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
      <input type="range" aria-label="Time" min={0} max={scn.horizonMinutes} step={1} value={shown} disabled={!r} onChange={e => { setT(+e.target.value); setPlaying(false) }} />
      <output>{hhmm(shown)}</output>
      <select aria-label="Playback speed" value={speed} onChange={e => setSpeed(+e.target.value)}>{[5, 10, 20, 60, 120].map(s => <option key={s} value={s}>{s} min/s</option>)}</select>
      {(['aircraft', 'paths', 'grid', 'targets'] as const).map(k => <label key={k} className="check inline"><input type="checkbox" checked={toggles[k] !== false} onChange={e => setToggles({ ...toggles, [k]: e.target.checked })} />{k === 'grid' ? 'probability' : k}</label>)}
      {r && <label className="check inline"><input type="checkbox" checked={timeline} onChange={e => setTimeline(e.target.checked)} />timeline</label>}
    </div>
    {r && timeline && <div className="gantt-pop glass"><Gantt rows={rows} horizon={scn.horizonMinutes} cursor={shown} onSeek={m => { setT(m); setPlaying(false) }} title="Aircraft activity" /></div>}
  </div>

  return <Frame title="Search and rescue" subtitle={SAR_TITLES[scn.id as SarId] ?? scn.name} onInsets={setInsets} rightKey={String(!!result)}
    nav={<ModeNav workspace={workspace} onWorkspace={onWorkspace} view={view} onView={onView} narrow={narrow} />}
    left={leftPanel} right={rightPanel} bottom={bottom}
    status={demo !== null ? <SarDemo step={demo} setStep={setDemo} scn={scn} result={result} actions={{ run: () => run(), compare: runCompare, setLeft, setRight, setScn: edit, reveal: () => setReveal(true), play: () => { setT(0); setPlaying(true) } }} /> : null}
    map={<MapView bounds={bounds} layers={layers} toggles={toggles} fit={fit} insets={insets} placing={placing ? 'lkp' : null} onPoint={p => { if (placing) { edit({ ...scn, lkp: p }); setPlaying(false); setPlacing(false) } }} />}
    leftLabel="Setup" rightLabel="Results" disclaimer="Fictional exercise on real geography. Not for operational search planning. Sweep widths and aircraft figures are illustrative."
    help={<><h2>Search and rescue</h2><p>The map shows the planner's <strong>probability</strong> for where the target is, not the target. It spreads by drift, shrinks where aircraft searched and found nothing, and is renormalised by Bayes' rule. The real target is drawn at random from the starting uncertainty and stays hidden unless you reveal it after a run.</p>
      <ul><li><strong>Strategies</strong> decide which area each aircraft searches. Compare them over many random targets, not one.</li><li><strong>Probability of success</strong> is the planner's estimate; <strong>found</strong> is what actually happened in the simulation.</li><li>Fuel limits each sortie; aircraft return, refuel and relaunch, and may be re-planned with the updated map.</li></ul></>} />
}
