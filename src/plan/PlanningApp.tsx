/** Base placement and fleet optimization: static objectives first, then finite-fleet simulation of a shortlist under identical realisations. */
import { useEffect, useMemo, useRef, useState } from 'react'
import Frame from '../ui/Frame'
import MapView from '../ui/MapView'
import type { MapLayers, MapToggles } from '../ui/MapView'
import ModeNav from '../ui/ModeNav'
import type { DisasterView, Workspace } from '../ui/modes'
import { Scatter, fmt } from '../ui/Plot'
import type { Dot } from '../ui/Plot'
import { paretoFront } from '../model/planning/pareto'
import { networkDesign } from '../model/planning/scenarios'
import { exportProblem, parseProblem } from '../model/planning/schema'
import { shortlist, simulationScenario, stage1Work } from '../model/planning/twostage'
import { estimateStage1, estimateStage2 } from '../model/planning/workload'
import { OBJECTIVES, OBJECTIVE_LABEL } from '../model/planning/types'
import type { BaseStatus, Configuration, DemandPoint, Layout, ObjectiveId, PlanningProblem } from '../model/planning/types'
import type { Summary } from '../model/regional/analysis'
import { toEnvelope } from '../model/regional/schema'
import { runStage1, runStage2 } from '../planRunner'
import type { Handle, Stage1Result } from '../planRunner'
import { est, pct } from '../regional/SummaryView'
import { PlanDemo } from './PlanDemo'

const KEY = 'rescuesim.planning.1'
type LeftTab = 'start' | 'problem' | 'run'
type RightTab = 'layouts' | 'static' | 'simulated' | 'selected'
const load = (): PlanningProblem => { try { const raw = localStorage.getItem(KEY); if (raw) return parseProblem(raw) } catch { /* default */ } return networkDesign() }

const X_AXES = { cost: 'Cost (assumed units)', aircraft: 'Aircraft', bases: 'Bases' } as const
type XAxis = keyof typeof X_AXES
const S_AXES = { mean: 'Mean response (min)', p90: '90th percentile response (min)', max: 'Worst response (min)', unc30: 'Population beyond 30 min (%)', unc60: 'Population beyond 60 min (%)', unc90: 'Population beyond 90 min (%)', busy: 'Expected uncovered, busy-adjusted (%)' } as const
type SAxis = keyof typeof S_AXES
const SIM_AXES = { median: 'Median response (min)', p90: '90th percentile response (min)', unmet: 'Unmet persons (%)', gap: 'Coverage gap (%)' } as const
type SimAxis = keyof typeof SIM_AXES

const xOf = (c: Configuration, a: XAxis) => a === 'cost' ? c.cost : a === 'aircraft' ? c.aircraft : c.open.length
const sOf = (c: Configuration, a: SAxis) => a === 'mean' ? c.metrics.meanMinutes : a === 'p90' ? c.metrics.p90Minutes : a === 'max' ? c.metrics.maxMinutes : a === 'busy' ? (1 - c.expectedCoverage) * 100 : (1 - (c.metrics.covered[+a.slice(3)] ?? 0)) * 100
const simOf = (s: Summary, a: SimAxis) => (a === 'median' ? s.response.median.value : a === 'p90' ? s.response.p90.value : a === 'unmet' ? (s.unmetShare.value ?? 0) * 100 : (s.coverageGap.value ?? 0) * 100) ?? 1e6
const label = (c: Configuration) => c.open.length + ' bases, ' + c.aircraft + ' aircraft, cost ' + c.cost + (c.source.includes('current network') ? ' (current network)' : '')
const download = (name: string, text: string, type: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href) }

export default function PlanningApp({ workspace, onWorkspace, view, onView, narrow }: { workspace: Workspace; onWorkspace: (w: Workspace) => void; view: DisasterView; onView: (v: DisasterView) => void; narrow: boolean }) {
  const [problem, setProblem] = useState<PlanningProblem>(load)
  const [objectives, setObjectives] = useState<ObjectiveId[]>(['p-median', 'p-center', 'mclp-30', 'mclp-60'])
  const [starts, setStarts] = useState(12)
  const [stage1, setStage1] = useState<Stage1Result | null>(null)
  const [shortSize, setShortSize] = useState(8)
  const [replications, setReplications] = useState(8)
  const [days, setDays] = useState(3)
  const [sims, setSims] = useState<Record<string, Summary>>({})
  const [simIds, setSimIds] = useState<string[]>([])
  const [simRun, setSimRun] = useState({ replications: 8, days: 3 })
  const [selected, setSelected] = useState<string | null>(null)
  const [left, setLeft] = useState<LeftTab>('start')
  const [right, setRight] = useState<RightTab>('layouts')
  const [busy, setBusy] = useState<'stage1' | 'stage2' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [xAxis, setXAxis] = useState<XAxis>('cost')
  const [sAxis, setSAxis] = useState<SAxis>('mean')
  const [simAxis, setSimAxis] = useState<SimAxis>('median')
  const [placing, setPlacing] = useState(false)
  const [demo, setDemo] = useState<number | null>(null)
  const [toggles] = useState<MapToggles>({ sites: true, targets: true, basemap: true })
  const [insets, setInsets] = useState({ left: 0, right: 0, top: 110, bottom: 30 })
  const [fit, setFit] = useState(0)
  const handle = useRef<Handle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const workers = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1))

  useEffect(() => { try { localStorage.setItem(KEY, exportProblem(problem)) } catch { /* private mode */ } }, [problem])
  useEffect(() => { setFit(f => f + 1) }, [problem.id])
  useEffect(() => () => handle.current?.cancel(), [])
  const reset = () => { handle.current?.cancel(); setBusy(null); setStage1(null); setSims({}); setSimIds([]); setSelected(null); setError('') }
  const edit = (next: PlanningProblem) => { reset(); setProblem(next) }

  const configs = useMemo(() => {
    if (!stage1) return [] as Configuration[]
    return stage1.baseline && !stage1.configurations.some(c => c.id === stage1.baseline!.id) ? [stage1.baseline, ...stage1.configurations] : stage1.configurations
  }, [stage1])
  const byId = useMemo(() => new Map(configs.map(c => [c.id, c])), [configs])
  const picked = useMemo(() => {
    if (!stage1) return [] as Configuration[]
    const list = shortlist(problem, stage1.configurations, shortSize)
    return stage1.baseline && !list.some(c => c.id === stage1.baseline!.id) ? [stage1.baseline, ...list] : list
  }, [stage1, shortSize, problem])

  const work = stage1Work(problem, problem.candidates.filter(c => c.status !== 'excluded').length, objectives)
  const approxPoints = Math.round(1100 * 1100 / (problem.demandCellKm * problem.demandCellKm) * .25)
  const e1 = estimateStage1(problem, work.solves, stage1?.points.length ?? approxPoints, starts)
  const e2 = estimateStage2({ ...problem, simulationHorizonMinutes: days * 1440 }, picked, replications, workers)

  const doStage1 = () => {
    if (!objectives.length) { setError('Choose at least one objective.'); return }
    if (e1.level === 'refuse') { setError('Stage 1 would take about ' + Math.round(e1.seconds / 60) + ' minutes. Use a coarser demand grid, fewer starts, objectives or base counts.'); return }
    reset(); setBusy('stage1'); setProgress(0)
    handle.current = runStage1(problem, objectives, starts, { progress: setProgress, done: r => { setStage1(r); setBusy(null); setRight('layouts'); setLeft('run') }, error: m => { setError(m); setBusy(null) } })
  }
  const doStage2 = (ids?: string[]) => {
    const list = ids ? ids.map(id => byId.get(id)!).filter(Boolean) : picked
    if (!list.length) return
    const p = { ...problem, simulationHorizonMinutes: days * 1440 }
    if (estimateStage2(p, list, replications, workers).level === 'refuse') { setError('The simulation stage would take too long. Reduce the shortlist, replications or days.'); return }
    handle.current?.cancel(); setBusy('stage2'); setProgress(0); setError('')
    const single = !!ids && ids.length === 1 && simIds.length > 0 && simRun.replications === replications && simRun.days === days
    if (!single) { setSims({}); setSimIds(list.map(c => c.id)) } else setSimIds(prev => prev.includes(list[0].id) ? prev : [...prev, list[0].id])
    setSimRun({ replications, days })
    handle.current = runStage2(p, list, replications, { progress: setProgress, one: (id, s) => setSims(prev => ({ ...prev, [id]: s })), done: () => { setBusy(null); setRight('simulated') }, error: m => { setError(m); setBusy(null) } })
  }
  const cancel = () => { handle.current?.cancel(); setBusy(null) }
  const setCandidate = (id: string, patch: Partial<PlanningProblem['candidates'][number]>) => edit({ ...problem, candidates: problem.candidates.map(c => c.id === id ? { ...c, ...patch } : c) })

  const sel = selected ? byId.get(selected) ?? null : null
  const selSim = selected ? sims[selected] : undefined
  const layers: MapLayers = useMemo(() => ({
    targets: [
      ...(stage1?.points ?? []).map((p: DemandPoint, i) => ({ id: 'd' + i, lat: p.lat, lon: p.lon, kind: 'demand' as const, size: 2 + Math.min(6, Math.sqrt(p.weight) * 4), detail: fmt(p.weight, 3) + ' incidents/day' })),
      ...problem.candidates.filter(c => c.status !== 'excluded').map(c => {
        const open = sel ? sel.open.includes(c.id) : c.status === 'existing'
        return { id: c.id, lat: c.lat, lon: c.lon, kind: open ? 'candidate-open' as const : 'candidate-shut' as const, size: open ? 9 : 6,
          detail: c.name + ' (' + (c.status === 'existing' ? 'existing' : 'candidate') + ')' + (sel ? (open ? ': ' + sel.counts[c.id] + ' aircraft' : ': closed') : '') }
      }),
    ],
  }), [stage1, problem.candidates, sel])

  const tabs = <T2 extends string>(value: T2, setv: (v: T2) => void, items: [T2, string][]) => <div className="tabs" role="tablist">{items.map(([id, name]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => setv(id)}>{name}</button>)}</div>
  const num = (v: number, set: (n: number) => void, min: number, max: number) => <input type="number" min={min} max={max} value={v} onChange={e => { const n = Math.round(e.target.valueAsNumber); if (Number.isFinite(n)) set(Math.max(min, Math.min(max, n))) }} />
  const importFile = async (f: File) => { try { edit(parseProblem(await f.text())) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }

  const leftPanel = <div className="panel-body">
    <div className="panel-title"><h2>{problem.name}</h2></div>
    {tabs(left, setLeft, [['start', 'Scenario'], ['problem', 'Problem'], ['run', 'Optimize']])}
    {left === 'start' && <><div className="demos">
      <button className="case-button" onClick={() => { edit(networkDesign()); setObjectives(['p-median', 'p-center', 'mclp-30', 'mclp-60']); setStarts(12); setShortSize(8); setReplications(8); setDays(3); setDemo(0) }}><strong>Guided case study: national network design</strong><span>Static screening, then simulation of a shortlist, in seven steps</span></button></div>
      <p className="muted">{problem.description}</p>
      <ul className="muted">{problem.assumptions.map(a => <li key={a}>{a}</li>)}</ul>
      <div className="button-row"><button onClick={() => download(problem.id + '.planning.json', exportProblem(problem), 'application/json')}>Export problem</button><button onClick={() => fileInput.current?.click()}>Import problem</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} /></div></>}
    {left === 'problem' && <div className="panel-stack">
      <h4>Bases to open</h4>
      <label className="field inline">From {num(problem.basesMin, n => edit({ ...problem, basesMin: Math.min(n, problem.basesMax) }), 1, 30)}</label>
      <label className="field inline">To {num(problem.basesMax, n => edit({ ...problem, basesMax: Math.max(n, problem.basesMin) }), 1, 30)}</label>
      <label className="check"><input type="checkbox" checked={problem.keepExisting} onChange={e => edit({ ...problem, keepExisting: e.target.checked })} />Keep all existing bases open</label>
      <h4>Fleet</h4>
      <label className="field">Fleet sizes to explore (comma separated)<input value={problem.fleetSizes.join(', ')} onChange={e => { const v = e.target.value.split(',').map(x => Math.round(+x)).filter(x => x >= 1 && x <= 100); if (v.length) edit({ ...problem, fleetSizes: [...new Set(v)].sort((a, b) => a - b) }) }} /></label>
      <label className="field inline">Aircraft per base, at most {num(problem.perBaseCap, n => edit({ ...problem, perBaseCap: n }), 1, 6)}</label>
      <label className="field inline">Aircraft cost {num(problem.aircraftCost, n => edit({ ...problem, aircraftCost: n }), 0, 1000)}</label>
      <label className="field inline">Probability an aircraft is busy, % {num(Math.round(problem.busyFraction * 100), n => edit({ ...problem, busyFraction: n / 100 }), 1, 90)}</label>
      <h4>Travel time</h4>
      <label className="field inline">Preparation, min {num(problem.prepMinutes, n => edit({ ...problem, prepMinutes: n }), 0, 60)}</label>
      <label className="field inline">Route detour, % {num(Math.round((problem.detour - 1) * 100), n => edit({ ...problem, detour: 1 + n / 100 }), 0, 100)}</label>
      <label className="field inline">Demand grid, km {num(problem.demandCellKm, n => edit({ ...problem, demandCellKm: n }), 10, 100)}</label>
      <h4>Bases ({problem.candidates.length})</h4>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Name</th><th>Status</th><th>Cost</th></tr></thead><tbody>
        {problem.candidates.map(c => <tr key={c.id}><td>{c.name}</td>
          <td><select aria-label={'Status of ' + c.name} value={c.status} onChange={e => setCandidate(c.id, { status: e.target.value as BaseStatus })}><option value="existing">existing</option><option value="candidate">candidate</option><option value="excluded">excluded</option></select></td>
          <td><input type="number" min={0} style={{ width: '4rem' }} aria-label={'Cost of ' + c.name} value={c.cost} onChange={e => setCandidate(c.id, { cost: Math.max(0, e.target.valueAsNumber || 0) })} /></td></tr>)}</tbody></table></div>
      <button aria-pressed={placing} onClick={() => setPlacing(!placing)}>{placing ? 'Click the map to place a candidate base…' : 'Add a candidate base on the map'}</button>
      <p className="muted">A manually placed site has no assessment of suitability. Existing bases are the ones the simulation scenario starts with.</p>
    </div>}
    {left === 'run' && <div className="panel-stack">
      <h4>Stage 1: static objectives</h4>
      {OBJECTIVES.map(o => <label key={o} className="check"><input type="checkbox" checked={objectives.includes(o)} onChange={e => setObjectives(e.target.checked ? [...objectives, o] : objectives.filter(x => x !== o))} />{OBJECTIVE_LABEL[o]}</label>)}
      <label className="field inline">Multi-start restarts {num(starts, setStarts, 0, 100)}</label>
      <p className="muted">Problems small enough are enumerated exactly. Larger ones use greedy construction, swap search and seeded restarts, which give good layouts without a proof of optimality.</p>
      <p className="muted">{work.solves} solves, rough time {e1.seconds < 1 ? '< 1' : Math.round(e1.seconds)} s on one core{e1.level === 'warn' ? ' (long)' : ''}. An order-of-magnitude estimate.</p>
      <button className="primary" disabled={busy !== null || e1.level === 'refuse'} onClick={doStage1}>{busy === 'stage1' ? 'Solving…' : 'Run stage 1'}</button>
      <h4>Stage 2: simulate a shortlist</h4>
      <label className="field inline">Shortlist size {num(shortSize, setShortSize, 2, 30)}</label>
      <label className="field inline">Replications {num(replications, setReplications, 3, 200)}</label>
      <label className="field inline">Days per replication {num(days, setDays, 1, 30)}</label>
      <p className="muted">{picked.length} configurations{picked.length ? ' (including the current network)' : ''}; every configuration sees the same incident streams. Rough time {Math.round(e2.seconds)} s{e2.level === 'warn' ? ' (long)' : ''}.</p>
      <button className="primary" disabled={busy !== null || !stage1 || e2.level === 'refuse'} onClick={() => doStage2()}>{busy === 'stage2' ? 'Simulating…' : 'Simulate shortlist'}</button>
    </div>}
    <div className="run-bar">
      {busy && <><progress value={progress} max={1} aria-label="Progress" /><button onClick={cancel}>Cancel</button></>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </div>

  const layoutRows = (stage1?.layouts ?? []).slice().sort((a, b) => OBJECTIVES.indexOf(a.objective) - OBJECTIVES.indexOf(b.objective) || a.open.length - b.open.length)
  const staticDots: Dot[] = useMemo(() => {
    const pts = configs.map(c => ({ id: c.id, values: [xOf(c, xAxis), sOf(c, sAxis)] }))
    const front = new Set(paretoFront(pts))
    return configs.map(c => ({ id: c.id, x: xOf(c, xAxis), y: sOf(c, sAxis), label: label(c), front: front.has(c.id) }))
  }, [configs, xAxis, sAxis])
  const simmed = simIds.filter(id => sims[id])
  const simDots: Dot[] = useMemo(() => {
    const pts = simmed.map(id => ({ id, values: [xOf(byId.get(id)!, xAxis), simOf(sims[id], simAxis)] }))
    const front = new Set(paretoFront(pts))
    return pts.map(p => ({ id: p.id, x: p.values[0], y: p.values[1], label: label(byId.get(p.id)!), front: front.has(p.id) }))
  }, [sims, simIds, xAxis, simAxis, byId])
  const axisSelect = <T2 extends string>(name: string, value: T2, set: (v: T2) => void, items: Record<T2, string>) => <label className="field inline">{name}<select value={value} onChange={e => set(e.target.value as T2)}>{(Object.keys(items) as T2[]).map(k => <option key={k} value={k}>{items[k]}</option>)}</select></label>

  const exportCsv = () => {
    const head = ['id', 'bases', 'aircraft', 'cost', 'sources', 'mean_min', 'median_min', 'p90_min', 'max_min', 'covered_30', 'covered_60', 'covered_90', 'expected_coverage', 'sim_replications', 'sim_median_response', 'sim_p90_response', 'sim_unmet_share', 'sim_coverage_gap']
    const rows = configs.map(c => { const s = sims[c.id]; return [c.id, c.open.length, c.aircraft, c.cost, c.source.join(' | '), c.metrics.meanMinutes, c.metrics.medianMinutes, c.metrics.p90Minutes, c.metrics.maxMinutes, c.metrics.covered[30], c.metrics.covered[60], c.metrics.covered[90], c.expectedCoverage,
      s?.runs ?? '', s?.response.median.value ?? '', s?.response.p90.value ?? '', s?.unmetShare.value ?? '', s?.coverageGap.value ?? ''].map(v => typeof v === 'number' ? +v.toFixed(5) : '"' + String(v).replace(/"/g, '""') + '"').join(',') })
    download(problem.id + '-configurations.csv', [head.join(','), ...rows].join('\n'), 'text/csv')
  }
  const exportResults = () => download(problem.id + '-results.json', JSON.stringify({ app: 'rescuesim', kind: 'planning-results', problem: problem.id, note: 'Static layouts are heuristic unless marked exact. Pareto sets are empirical among evaluated configurations.', layouts: stage1?.layouts, configurations: configs, simulated: sims, replications: simRun.replications, days: simRun.days }, null, 1), 'application/json')
  const exportScenario = (c: Configuration) => download(problem.id + '-' + c.open.length + 'bases-' + c.aircraft + 'ac.rescuesim.json', JSON.stringify(toEnvelope(simulationScenario({ ...problem, simulationHorizonMinutes: days * 1440 }, c)), null, 2), 'application/json')

  const layoutTable = <div className="table-scroll"><table className="compare"><thead><tr><th>Objective</th><th>Bases</th><th>Method</th><th>Mean</th><th>p90</th><th>Max</th><th>≤30</th><th>≤60</th><th>≤90</th></tr></thead><tbody>
    {layoutRows.map((l: Layout) => <tr key={l.objective + l.open.length}><td>{l.objective}</td><td>{l.open.length}</td><td title={l.exact ? 'Every combination was evaluated' : 'Heuristic: no optimality proof'}>{l.exact ? 'exact' : l.method}</td>
      <td>{fmt(l.metrics.meanMinutes, 1)}</td><td>{fmt(l.metrics.p90Minutes, 0)}</td><td>{fmt(l.metrics.maxMinutes, 0)}</td>{[30, 60, 90].map(T => <td key={T}>{fmt((l.metrics.covered[T] ?? 0) * 100, 0)}%</td>)}</tr>)}</tbody></table></div>

  const rightPanel = <div>
    {tabs(right, setRight, [['layouts', 'Layouts'], ['static', 'Static front'], ['simulated', 'Simulated'], ['selected', 'Selected']])}
    {right === 'layouts' && (stage1 ? <><h3>{stage1.layouts.length} layouts, {stage1.configurations.length} configurations</h3>
      <p className="muted">Times are minutes from the request to arrival over the demand-weighted grid. Layouts labelled with a heuristic have no optimality proof; exact ones evaluated every combination of the free bases.</p>{layoutTable}</> : <p className="muted">Run stage 1 on the Optimize tab.</p>)}
    {right === 'static' && (configs.length ? <>
      <div className="button-row">{axisSelect('X', xAxis, setXAxis, X_AXES)}{axisSelect('Y', sAxis, setSAxis, S_AXES)}</div>
      <Scatter title="Static screening" points={staticDots} xLabel={X_AXES[xAxis]} yLabel={S_AXES[sAxis]} selected={selected} onSelect={id => { setSelected(id); setRight('selected') }} caption={staticDots.filter(d => d.front).length + ' non-dominated of ' + staticDots.length} />
      <p className="muted">The dashed line joins the empirical non-dominated set among the evaluated configurations on these two axes. It is not proven to be the global Pareto front.</p></> : <p className="muted">Run stage 1 first.</p>)}
    {right === 'simulated' && (simmed.length ? <>
      <div className="button-row">{axisSelect('X', xAxis, setXAxis, X_AXES)}{axisSelect('Y', simAxis, setSimAxis, SIM_AXES)}</div>
      <Scatter title="Simulated configurations" points={simDots} xLabel={X_AXES[xAxis]} yLabel={SIM_AXES[simAxis]} selected={selected} onSelect={id => { setSelected(id); setRight('selected') }} caption={simmed.length + ' of ' + simIds.length + ' simulated'} />
      <p className="muted">Point estimates over {simRun.replications} replications of {simRun.days} days, identical incident streams for every configuration. Differences smaller than the interval half-widths in the table are not distinguishable.</p>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Configuration</th><th>Median</th><th>p90</th><th>Unmet</th><th>≤60 min</th></tr></thead><tbody>
        {simmed.map(id => { const s = sims[id], c = byId.get(id)!; return <tr key={id} className={selected === id ? 'selected' : ''} onClick={() => { setSelected(id); setRight('selected') }} style={{ cursor: 'pointer' }}>
          <td>{label(c)}</td><td>{est(s.response.median, 1, 1)}</td><td>{est(s.response.p90, 1, 1)}</td><td>{pct(s.unmetShare)}</td><td>{pct(s.serviceLevel.find(l => l.minutes === 60)!.share)}</td></tr> })}</tbody></table></div></> : <p className="muted">{busy === 'stage2' ? 'Simulating…' : 'Simulate the shortlist on the Optimize tab.'}</p>)}
    {right === 'selected' && (sel ? <>
      <h3>{label(sel)}</h3>
      <p className="muted">Produced by: {sel.source.join(', ')}</p>
      <div className="table-scroll"><table className="compare"><thead><tr><th>Base</th><th>Aircraft</th><th>Status</th></tr></thead><tbody>
        {sel.open.map(id => { const c = problem.candidates.find(x => x.id === id)!; return <tr key={id}><td>{c.name}</td><td>{sel.counts[id]}</td><td>{c.status}</td></tr> })}</tbody></table></div>
      <h4>Static metrics</h4>
      <dl className="stats"><dt>Mean response</dt><dd>{fmt(sel.metrics.meanMinutes, 1)} min</dd><dt>Median / 90th</dt><dd>{fmt(sel.metrics.medianMinutes, 0)} / {fmt(sel.metrics.p90Minutes, 0)} min</dd><dt>Worst (≥0.01% of demand)</dt><dd>{fmt(sel.metrics.maxMinutes, 0)} min</dd>
        {[30, 60, 90].map(T => [<dt key={'t' + T}>Within {T} min</dt>, <dd key={'v' + T}>{fmt((sel.metrics.covered[T] ?? 0) * 100, 1)}%</dd>])}<dt>Expected coverage (busy-adjusted)</dt><dd>{fmt(sel.expectedCoverage * 100, 1)}%</dd><dt>Cost</dt><dd>{sel.cost} (assumed units)</dd></dl>
      {selSim ? <><h4>Simulation, {selSim.runs} replications</h4>
        <dl className="stats"><dt>Median response</dt><dd>{est(selSim.response.median, 1, 1, ' min')}</dd><dt>90th percentile</dt><dd>{est(selSim.response.p90, 1, 1, ' min')}</dd><dt>Unmet persons</dt><dd>{pct(selSim.unmetShare)}</dd><dt>Aircraft utilization</dt><dd>{pct(selSim.utilization)}</dd><dt>Coverage gap</dt><dd>{pct(selSim.coverageGap)}</dd></dl></>
        : <button disabled={busy !== null} onClick={() => doStage2([sel.id])}>Simulate this configuration</button>}
      <div className="button-row"><button onClick={() => exportScenario(sel)}>Export as regional scenario</button></div>
      <p className="muted">The exported file opens in the Regional operations or Disaster response workspace.</p></> : <p className="muted">Click a point in a chart or a row in the simulated table.</p>)}
    {stage1 && <div className="button-row"><button onClick={exportCsv}>Export CSV</button><button onClick={exportResults}>Export results JSON</button></div>}
  </div>

  return <Frame title="Planning" subtitle={problem.name} onInsets={setInsets} rightKey={String(!!stage1)}
    nav={<ModeNav workspace={workspace} onWorkspace={onWorkspace} view={view} onView={onView} narrow={narrow} />}
    left={leftPanel} right={rightPanel}
    status={demo !== null ? <PlanDemo step={demo} setStep={setDemo} state={{ stage1: !!stage1, simulated: simmed.length, selected: !!sel }} actions={{ stage1: doStage1, stage2: () => doStage2(), setLeft: t => setLeft(t as LeftTab), setRight: t => setRight(t as RightTab), keepExisting: v => edit({ ...problem, keepExisting: v }) }} /> : null}
    map={<MapView bounds={problem.simulation.bounds} layers={layers} toggles={toggles} fit={fit} insets={insets} placing={placing ? 'candidate' : null}
      onPoint={p => { if (!placing) return; const n = problem.candidates.filter(c => c.id.startsWith('c-new')).length + 1; edit({ ...problem, candidates: [...problem.candidates, { id: 'c-new' + n, name: 'New site ' + n, lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4), region: 'C', status: 'candidate', capacity: 3, cost: 10 }] }); setPlacing(false) }} />}
    leftLabel="Setup" rightLabel="Results" disclaimer="Fictional exercise on real geography. Costs, demand and fleets are assumptions. Not a siting recommendation."
    help={<><h2>Planning</h2><p>Stage 1 ranks many layouts cheaply with static travel times: p-median (mean response), p-center (worst response) and maximal covering at 30, 60 or 90 minutes. Small problems are enumerated exactly; larger ones use heuristics without optimality proofs. Aircraft are allocated to bases by expected coverage.</p>
      <p>Stage 2 simulates a shortlist with the finite-fleet regional simulator, with identical incident streams for every configuration, so differences between configurations are not caused by different random demand.</p>
      <ul><li>The Pareto sets are the non-dominated configurations among those evaluated, not a proven global front.</li><li>Green map markers are open bases in the selected configuration; grey are closed; small red dots are demand cells.</li><li>Candidate sites are approximate places and nothing here assesses suitability.</li></ul></>} />
}
