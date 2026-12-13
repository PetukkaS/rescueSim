import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { ExportRequest } from './exports'
import CaseGuide from './CaseGuide'
import FleetStudy from './FleetStudy'
import HazardPanel from './HazardPanel'
import { defaultHazardView, shareColor } from './hazardUi'
import type { HazardView, SiteColour } from './hazardUi'
import ServiceView, { siteRows } from './ServiceView'
import { CASE_LAYER, caseStudy } from './model/caseStudy'
import { applyDemand } from './model/exposure'
import { HAZARD_LIMITS, importHazard, parseBundled } from './model/hazard'
import type { HazardLayer } from './model/hazard'
import { Segmented } from './Fields'
import Help from './Help'
import Inspector from './Inspector'
import type { CoverageLayer } from './model/coverage'
import { traceFrame } from './model/playback'
import { generateDemo, PRESETS, preset, presetDescriptions } from './model/presets'
import type { PresetId } from './model/presets'
import { defaultDemand, ENGINE, makeLocation } from './model/scenario'
import type { Mode, Point, Scenario } from './model/scenario'
import { checkBudget, importScenario, scenarioEnvelope, validateBounds, validateScenario } from './model/validation'
import OperationResults from './OperationResults'
import type { Section } from './OperationResults'
import Playback from './Playback'
import { CoverageResults } from './Results'
import { runPolicies, startRun } from './runner'
import type { RunHandle, RunInfo } from './runner'
import Setup, { WorkloadNote } from './Setup'
import type { SetupTab } from './Setup'
import type { Result } from './simulation.worker'
import StudyMap, { placementLabel } from './StudyMap'
import type { MapAction } from './StudyMap'
import { duration, format, percent, policyLabel, useStoredNumber, useTheme } from './ui'
import type { Theme } from './ui'

const storageKey = 'rescuesim.scenario.2'
function initial() {
  for (const key of [storageKey, 'rescuesim.scenario.1']) {
    try {
      const saved = localStorage.getItem(key)
      if (saved) return importScenario(saved)
    } catch { /* Start with the preset if saved data is unavailable. */ }
  }
  return preset('finland')
}

function download(name: string, value: Blob) {
  const url = URL.createObjectURL(value)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type Pinned = { label: string; mode: Mode; rows: [string, string][] }
/** Headline measures of one policy, used for policy and scenario comparison. */
function headline(result: Result, index: number): [string, string][] {
  if (result.mode === 'coverage') {
    const stats = result.policies[index].summary
    return [['Trials delivered', percent(stats.completed / stats.trials)], ['Within threshold', percent(stats.within / stats.trials)],
      ['Mean response, min', format(stats.response)], ['Mean to destination, min', format(stats.evacuation)], ['Cell trials', stats.trials.toLocaleString('en-US')]]
  }
  const row = result.policies[index]
  return [['Operations completed', percent(row.completed / row.trials)], ['Mean completion, min', format(row.completion?.mean)],
    ['People safe', format(row.means.safe) + ' / ' + row.means.total], ['Pathways complete', format(row.means.complete)],
    ['Not safe, mean', format(row.unresolved.mean)], ['Trials', String(row.trials)]]
}

let bundled: Promise<HazardLayer> | null = null
/** The bundled layer is fetched once, on demand, from the site itself. */
function bundledHazard() {
  bundled ??= fetch(import.meta.env.BASE_URL + 'data/' + CASE_LAYER + '.json')
    .then(response => { if (!response.ok) throw new Error('The hazard data could not be loaded.'); return response.json() })
    .then(parseBundled)
    .catch(error => { bundled = null; throw error })
  return bundled
}

function useViewport() {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const update = () => setWidth(window.innerWidth)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return width
}

export default function App({ forced, nav }: { forced?: Mode; nav?: ReactNode } = {}) {
  const [scenario, setScenario] = useState(initial)
  const [mode, setMode] = useState<Mode>(forced ?? 'coverage')
  const [tab, setTab] = useState<SetupTab>('scenario')
  const [fit, setFit] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [action, setAction] = useState<MapAction>(null)
  const [metric, setMetric] = useState<CoverageLayer>('response')
  const [cell, setCell] = useState<number | null>(null)
  const [view, setView] = useState(0)
  const [result, setResult] = useState<(Result & { info: RunInfo }) | null>(null)
  const [progress, setProgress] = useState<{ fraction: number; workers: number } | null>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [time, setTime] = useState(0)
  const [pinned, setPinned] = useState<Pinned | null>(null)
  const width = useViewport()
  const phone = width < 760
  const [leftOpen, setLeftOpen] = useState(!phone)
  const [rightOpen, setRightOpen] = useState(width >= 1100)
  const [leftWidth, setLeftWidth] = useStoredNumber('rescuesim.leftWidth', 320, 260, 480)
  const [rightWidth, setRightWidth] = useStoredNumber('rescuesim.rightWidth', 360, 280, 560)
  const { theme, setTheme } = useTheme()
  const [hazard, setHazard] = useState<HazardLayer | null>(null)
  const [hazardLoading, setHazardLoading] = useState(false)
  const [hazardView, setHazardView] = useState<HazardView>(defaultHazardView)
  const [assumptions, setAssumptions] = useState(() => scenario.hazard?.assumptions ?? defaultDemand())
  const [siteColour, setSiteColour] = useState<SiteColour>('people')
  const [section, setSection] = useState<Section>('summary')
  const [guide, setGuide] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const handle = useRef<RunHandle | null>(null)
  /** Bumped when the user chooses another layer or scenario, so a slow load cannot overwrite the choice. */
  const layerRequest = useRef(0)
  const file = useRef<HTMLInputElement>(null)
  const help = useRef<HTMLDialogElement>(null)

  const coverageGrid = result?.mode === 'coverage' ? result.policies[view] : undefined
  const reach = result?.mode === 'operation' ? result.coverage[view] : undefined
  const operation = result?.mode === 'operation' ? result.policies[view] : undefined
  const run = operation?.selected
  const frame = useMemo(() => run ? traceFrame(run, time) : null, [run, time])
  const thesisScript = scenario.settings.coverageMethod === 'thesis-script'
  const shownMetric: CoverageLayer = thesisScript && (metric === 'response' || metric === 'pickup' || metric === 'ready') ? 'evacuation' :
    scenario.settings.coverageMethod === 'thesis-corrected' && (metric === 'pickup' || metric === 'ready') ? 'evacuation' : metric

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(scenarioEnvelope(validateScenario(scenario)))) }
    catch { /* Keep the last valid scenario when editing or storage is unavailable. */ }
  }, [scenario])
  useEffect(() => () => handle.current?.cancel(), [])
  // A saved case scenario reopens with its map layer. `?case=cascadia` runs the case study straight away.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get('case') === 'cascadia') {
      // Used once, so that reloading keeps later edits instead of rebuilding the case.
      url.searchParams.delete('case')
      window.history.replaceState(null, '', url)
      // Anything but the untouched starting scenario may be the visitor's own work.
      const kept = JSON.stringify(validateScenario(scenario)) === JSON.stringify(validateScenario(preset('finland')))
      if (kept || window.confirm('Open the Cascadia case study? It replaces the scenario saved in this browser.')) { void runCaseStudy(); return }
    }
    if (scenario.hazard?.layer === CASE_LAYER) void loadBundled()
  }, [])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setAction(null) }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])

  function cancel() {
    handle.current?.cancel()
    handle.current = null
    setProgress(null)
  }
  function clearRun() {
    cancel()
    setSiteColour('people')
    setTime(0)
    setResult(null)
    setCell(null)
    setMessage(null)
  }
  function change(next: Scenario, refit = false) {
    clearRun()
    setScenario(next)
    if (refit) setFit(value => value + 1)
  }
  function replace(next: Scenario) {
    layerRequest.current++
    setGuide(null)
    if (next.hazard) setAssumptions(next.hazard.assumptions)
    if (next.hazard?.layer === CASE_LAYER && hazard?.id !== CASE_LAYER) void loadBundled()
    else if (hazard && next.hazard?.layer !== hazard.id) setHazard(null)
    change(next, true)
    setSelected(null)
    setAction(null)
  }
  function report(error: unknown) {
    setMessage({ text: error instanceof Error ? error.message : String(error), error: true })
    setRightOpen(true)
    if (phone) setLeftOpen(false)
  }
  function select(id: string | null) {
    setSelected(id)
    setAction(null)
    if (id) {
      setRightOpen(true)
      if (phone) setLeftOpen(false)
    }
  }
  function placeAction(next: MapAction) {
    setAction(next)
    if (next && phone) { setLeftOpen(false); setRightOpen(false) }
  }
  function move(id: string, point: Point) {
    change({ ...scenario, locations: scenario.locations.map(item => item.id === id ? { ...item, lat: point.lat, lon: point.lon } : item) })
  }
  function mapPoint(point: Point) {
    if (!action) { setSelected(null); return }
    if (action === 'move') {
      if (selected) move(selected, point)
    } else {
      const id = 'map-' + crypto.getRandomValues(new Uint32Array(2)).join('-')
      const name = placementLabel[action][0].toUpperCase() + placementLabel[action].slice(1) + ' ' + (scenario.locations.length + 1)
      const kind = action === 'base' || action === 'fuel' || action === 'rescue' ? action : 'destination'
      const location = makeLocation(id, name, kind, point.lat, point.lon, {
        profile: scenario.profiles[0].id, aircraft: action === 'base' ? 1 : 0, refuel: action === 'base', people: action === 'rescue' ? 10 : 0,
        ...(action === 'shelter' || action === 'care1' || action === 'care2' ? { services: [action] } : {}),
      })
      change({ ...scenario, locations: [...scenario.locations, location] })
      select(id)
    }
    setAction(null)
  }
  async function loadBundled() {
    setHazardLoading(true)
    const request = ++layerRequest.current
    try {
      const layer = await bundledHazard()
      if (request !== layerRequest.current) return
      setHazard(layer)
      return layer
    } catch (error) { report(error) }
    finally { setHazardLoading(false) }
  }
  async function importLayer(chosen: File) {
    layerRequest.current++
    setHazardLoading(false)
    try {
      if (chosen.size > HAZARD_LIMITS.fileBytes) throw new Error('Choose a hazard file smaller than ' + HAZARD_LIMITS.fileBytes / 1e6 + ' MB.')
      const layer = importHazard(await chosen.text(), chosen.name.slice(0, 80))
      // Check that the area fits before changing anything.
      const area = validateBounds(layer.bounds)
      setHazard(layer)
      setHazardView(defaultHazardView())
      // Layers without wave arrivals or population need matching assumptions.
      const peak = layer.intensity.reduce((a, b) => Math.max(a, b), 0)
      setAssumptions({ ...assumptions, release: 'start', weighting: layer.population ? 'population' : 'area',
        thresholds: [.25, .5, .75].map(share => Math.round(peak * share * 100) / 100) })
      change({ ...scenario, bounds: area }, true)
      setMessage({ error: false, text: 'Hazard layer imported. Set the demand assumptions, then generate. Bases and facilities are not moved.' })
    } catch (error) { report(error) }
  }
  function generateHazardDemand() {
    try {
      if (!hazard) return
      const { scenario: next, generated } = applyDemand(validateScenario(scenario), hazard, assumptions)
      if (!generated.people) throw new Error('These assumptions give no rescue demand.')
      change(validateScenario(next))
      setSelected(null)
      setMode('operation')
      setMessage({ error: false, text: 'Generated ' + generated.people.toLocaleString('en-US') + ' synthetic people in ' + generated.sites.length + ' clusters.' })
      setRightOpen(true)
    } catch (error) { report(error) }
  }
  async function runCaseStudy() {
    cancel()
    setMessage(null)
    const layer = await loadBundled()
    if (!layer) return
    try {
      const next = validateScenario(caseStudy(layer).scenario)
      replace(next)
      setHazard(layer)
      setHazardView(defaultHazardView())
      setMode('operation')
      setSection('summary')
      setGuide(0)
      launch(next, 'operation', false)
    } catch (error) { report(error) }
  }
  /** Sets the map and panels for one step of the guide. */
  function showStep(step: number) {
    setGuide(step)
    setSelected(null)
    setHazardView(current => ({ ...current, extent: true, intensity: step !== 1 && step < 3, population: step === 1, arrivals: step === 0 || step === 3 }))
    setTime(step === 3 ? Math.min(150, run?.elapsed ?? 0) : 0)
    setSiteColour(step === 4 || step === 5 ? 'gap' : 'people')
    setSection(step === 4 ? 'service' : step === 5 ? 'study' : 'summary')
  }
  function start(single = false) {
    setGuide(null)
    launch(scenario, mode, single)
  }
  function launch(source: Scenario, runMode: Mode, single: boolean) {
    try {
      const validated = validateScenario(source)
      checkBudget(validated, runMode, single)
      clearRun()
      setAction(null)
      setView(0)
      setRightOpen(true)
      if (phone) setLeftOpen(false)
      setProgress({ fraction: 0, workers: 1 })
      handle.current = startRun(validated, runMode, single, {
        progress: (fraction, workers) => setProgress({ fraction, workers }),
        done: (next, info) => { setProgress(null); setResult({ ...next, info }); setSelected(null) },
        error: text => { setProgress(null); report(text) },
      })
    } catch (error) { cancel(); report(error) }
  }
  function exportScenario() {
    try {
      download('rescuesim-scenario.json', new Blob([JSON.stringify(scenarioEnvelope(validateScenario(scenario)), null, 2)], { type: 'application/json' }))
    }
    catch (error) { report(error) }
  }
  /** Serialization runs in its own worker so large results do not freeze the page. */
  function exportResults(name: string, kind: ExportRequest['kind'], mime: string) {
    if (!result) return
    setExporting(true)
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => { worker.terminate(); setExporting(false) }
    worker.onmessage = ({ data }: MessageEvent<{ blob?: Blob; error?: string }>) => {
      finish()
      if (data.blob) download(name, data.blob)
      else report(new Error(data.error))
    }
    worker.onerror = () => { finish(); report(new Error('The export could not be created.')) }
    try { worker.postMessage({ kind, result, scenario, mime } satisfies ExportRequest) }
    catch { finish(); report(new Error('The export is too large for this browser. Reduce the grid or population.')) }
  }
  function switchMode(next: Mode) {
    if (next === mode) return
    clearRun()
    setAction(null)
    setMode(next)
  }
  useEffect(() => { if (forced && forced !== mode) switchMode(forced) }, [forced]) // eslint-disable-line react-hooks/exhaustive-deps
  function loadPreset(id: PresetId) {
    replace(preset(id))
    if (id === 'cascadia-thesis') setMode('coverage')
    if (id.endsWith('medical')) setMode('operation')
  }
  /** Drag a panel edge; arrow keys resize too. */
  const resizer = (side: 'left' | 'right') => {
    const value = side === 'left' ? leftWidth : rightWidth
    const set = side === 'left' ? setLeftWidth : setRightWidth
    const sign = side === 'left' ? 1 : -1
    return <div className="resizer" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={'Resize ' + side + ' panel'} aria-valuenow={value}
      onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
        const from = event.clientX
        const element = event.currentTarget
        element.setPointerCapture(event.pointerId)
        const drag = (next: PointerEvent) => set(value + sign * (next.clientX - from))
        element.addEventListener('pointermove', drag)
        element.addEventListener('pointerup', () => element.removeEventListener('pointermove', drag), { once: true })
      }}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') set(value - sign * 20)
        if (event.key === 'ArrowRight') set(value + sign * 20)
      }} />
  }

  const insets = useMemo(() => phone ? { left: 0, right: 0, top: 110, bottom: 90 } :
    { left: leftOpen ? leftWidth + 12 : 0, right: rightOpen ? rightWidth + 12 : 0, top: 100, bottom: operation ? 130 : 30 },
  [phone, leftOpen, rightOpen, leftWidth, rightWidth, operation])
  const selectedExists = selected !== null && scenario.locations.some(item => item.id === selected)
  const siteMarks = useMemo(() => {
    if (!operation || !reach || siteColour === 'people') return null
    return new Map(siteRows(operation, reach).map(row => {
      const gap = Math.max(0, row.reach - row.service)
      const value = siteColour === 'reach' ? row.reach : siteColour === 'service' ? row.service : gap
      return [row.id, { color: shareColor(siteColour === 'gap' ? 1 - gap : value), badge: percent(value).replace(/\.\d+/, '').replace(' ', ''),
        detail: row.initial + ' people · reach ' + percent(row.reach) + ' · service ' + percent(row.service) }]
    }))
  }, [operation, reach, siteColour])
  const thresholds = assumptions.thresholds.every(Number.isFinite) ? assumptions.thresholds : defaultDemand().thresholds

  return <div className={'app' + (operation ? ' has-playback' : '') + (leftOpen ? ' left-open' : '') + (rightOpen ? ' right-open' : '')}
    style={{ '--left': leftWidth + 'px', '--right': rightWidth + 'px' } as CSSProperties}>
    <StudyMap locations={scenario.locations} bounds={scenario.bounds} fit={fit} insets={insets} selected={selected} action={action}
      grid={coverageGrid} metric={shownMetric} cellIndex={cell} frame={frame} hazard={hazard} hazardView={hazardView} setHazardView={setHazardView}
      thresholds={thresholds} siteMarks={siteMarks} onSelect={select} onPoint={mapPoint} onMove={move}
      onCell={index => { setCell(index); setSelected(null); setRightOpen(true) }}
      onBounds={bounds => { try { change({ ...scenario, bounds: validateBounds(bounds) }) } catch (error) { report(error) } }} />

    <header className="top glass">
      <div className="brand"><span className="brand-mark" aria-hidden="true">+</span><div><h1>RescueSim</h1><p title={scenario.name}>{scenario.name || 'Untitled scenario'}</p></div></div>
      {nav ?? <Segmented label="Analysis workspace" value={mode} onChange={switchMode} options={[['coverage', 'Coverage'], ['operation', 'Operation']]} />}
      <div className="top-actions">
        <button aria-pressed={leftOpen} onClick={() => { setLeftOpen(!leftOpen); if (phone) setRightOpen(false) }}>Setup</button>
        <button aria-pressed={rightOpen} onClick={() => { setRightOpen(!rightOpen); if (phone) setLeftOpen(false) }}>Results</button>
        <select aria-label="Appearance" value={theme} onChange={event => setTheme(event.target.value as Theme)}>
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
        <button onClick={() => help.current?.showModal()}>Help</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={async event => {
          const chosen = event.target.files?.[0]
          event.target.value = ''
          if (!chosen) return
          try {
            if (chosen.size > 30_000_000) throw new Error('Choose a JSON file smaller than 30 MB.')
            replace(importScenario(await chosen.text()))
            setMessage({ error: false, text: 'Scenario imported.' })
            setRightOpen(true)
            if (phone) setLeftOpen(false)
          } catch (error) { report(error) }
        }} />
      </div>
    </header>

    {leftOpen && <aside className="panel left glass" aria-label="Scenario configuration">
      <Setup tab={tab} setTab={setTab} scenario={scenario} mode={mode} onChange={change} onPreset={loadPreset}
        onGenerate={() => { try { replace(generateDemo(validateScenario({ ...scenario, locations: [] }))) } catch (error) { report(error) } }}
        onImport={() => file.current?.click()} onExport={exportScenario} selected={selected} onSelect={select} action={action} setAction={placeAction}
        onCaseStudy={() => void runCaseStudy()} hazardPanel={<HazardPanel scenario={scenario} layer={hazard} loading={hazardLoading} view={hazardView} setView={setHazardView}
          assumptions={assumptions} setAssumptions={setAssumptions} onLoadBundled={() => { void loadBundled().then(layer => {
            if (!layer) return
            setHazardView(defaultHazardView())
            setAssumptions(scenario.hazard?.layer === layer.id ? scenario.hazard.assumptions : defaultDemand())
            setFit(value => value + 1)
          }) }} onImport={chosen => void importLayer(chosen)} onRemove={() => { layerRequest.current++; setHazard(null) }} onGenerate={generateHazardDemand}
          onScenarioSeed={scenarioSeed => change({ ...scenario, settings: { ...scenario.settings, scenarioSeed } })} />} />
      <div className="run-bar">
        {tab !== 'run' && <WorkloadNote scenario={scenario} mode={mode} />}
        <div className="row">
          {mode === 'coverage' ? <button className="primary wide" disabled={progress !== null} onClick={() => start()}>Run coverage</button> : <>
            <button className="primary wide" disabled={progress !== null} onClick={() => start()}>Run Monte Carlo</button>
            <button disabled={progress !== null} onClick={() => start(true)}>Run once</button>
          </>}
        </div>
      </div>
      {resizer('left')}
    </aside>}

    {rightOpen && <aside className="panel right glass" aria-label="Results and inspector">
      {resizer('right')}
      <div className="panel-title"><h2>{selectedExists ? 'Inspector' : 'Results'}</h2><button aria-label="Close panel" onClick={() => setRightOpen(false)}>×</button></div>
      <div className="panel-body">
        {message && <p className={message.error ? 'notice error' : 'notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
        {selectedExists && <Inspector scenario={scenario} id={selected} frame={frame} onChange={change} onClose={() => setSelected(null)} setAction={placeAction}
          onRemove={() => { change({ ...scenario, locations: scenario.locations.filter(item => item.id !== selected) }); setSelected(null); setAction(null) }} />}
        {!selectedExists && guide !== null && result && <CaseGuide step={guide} setStep={showStep} onClose={() => setGuide(null)} />}
        {/* Hidden, not unmounted, while an object is inspected: a running fleet comparison and its rows survive. */}
        {result && <div style={{ display: selectedExists ? 'none' : 'contents' }}>
          {result.policies.length > 1 ? <div className="policy-list" role="group" aria-label="Policy comparison">{result.policies.map((row, index) =>
            <button key={row.policy} aria-pressed={view === index} onClick={() => { setTime(0); setView(index) }}>{policyLabel[row.policy]}</button>)}</div>
            : <h3>{result.mode === 'coverage' && scenario.settings.coverageMethod !== 'dispatch' ? 'Random-origin baseline' : policyLabel[result.policies[0].policy]}</h3>}
          {result.policies.length > 1 && <div className="table-scroll"><table className="compare"><thead><tr><th>Measure</th>{result.policies.map(row => <th key={row.policy}>{policyLabel[row.policy]}</th>)}</tr></thead>
            <tbody>{headline(result, 0).map(([label], i) => <tr key={label}><th>{label}</th>{result.policies.map((row, p) => <td key={row.policy}>{headline(result, p)[i][1]}</td>)}</tr>)}</tbody></table></div>}
          {result.mode === 'operation' && result.policies.length > 1 && <p className="muted">Both policies face the same patients per trial. Weather draws are keyed to aircraft and sortie number, so different assignments can meet different delays.</p>}
          {pinned && pinned.mode === result.mode && <details open className="pinned"><summary>Compared with pinned: {pinned.label}</summary>
            <div className="table-scroll"><table><thead><tr><th>Measure</th><th>Pinned</th><th>Current</th></tr></thead>
              <tbody>{headline(result, view).map(([label, value], i) => <tr key={label}><th>{label}</th><td>{pinned.rows[i]?.[1]}</td><td>{value}</td></tr>)}</tbody></table></div>
            <button onClick={() => setPinned(null)}>Unpin</button>
          </details>}
          <button onClick={() => setPinned({ mode: result.mode, rows: headline(result, view),
            label: scenario.name + ' · ' + policyLabel[result.policies[view].policy] + ' · seed ' + scenario.settings.seed })}>Pin for scenario comparison</button>
          {coverageGrid && <CoverageResults grid={coverageGrid} scenario={scenario} cellIndex={cell} metric={shownMetric} setMetric={setMetric} />}
          {operation && <OperationResults batch={operation} scenario={scenario} time={time} section={section} setSection={setSection}
            service={<ServiceView batch={operation} coverage={reach} threshold={scenario.settings.threshold} colour={siteColour} setColour={setSiteColour} onSelect={select} />}
            study={<FleetStudy scenario={scenario} />} />}
          <div className="row exports">
            <button disabled={exporting} onClick={() => exportResults('rescuesim-results.json', 'json', 'application/json')}>Results JSON</button>
            <button disabled={exporting} onClick={() => exportResults('rescuesim-summary.csv', 'summary', 'text/csv')}>Summary CSV</button>
            <button disabled={exporting} onClick={() => exportResults('rescuesim-detail.csv', 'detail', 'text/csv')}>{result.mode === 'coverage' ? 'Grid CSV' : 'Origin CSV'}</button>
          </div>
          <p className="muted">Computed in {duration(result.info.seconds)} with {result.info.workers} worker{result.info.workers > 1 ? 's' : ''} · seed {scenario.settings.seed} · engine {ENGINE}</p>
        </div>}
        {!selectedExists && !result && progress === null && <div className="empty">
          <p>{mode === 'coverage'
            ? 'Coverage estimates response and delivery times for a hypothetical rescue at each grid cell.'
            : 'Operation simulates a finite fleet rescuing people and moving them onward to care and shelter.'}</p>
          <p className="muted">Press <strong>{mode === 'coverage' ? 'Run coverage' : 'Run Monte Carlo'}</strong> in Setup, or start from a demonstration:</p>
          <button className="case-button" onClick={() => void runCaseStudy()}><strong>Run the Cascadia case study</strong><span>Tsunami hazard, synthetic demand and a finite fleet, guided</span></button>
          <div className="demos">{(Object.keys(PRESETS) as PresetId[]).map(id => <button key={id} onClick={() => loadPreset(id)}>
            <strong>{PRESETS[id]}</strong><span>{presetDescriptions[id]}</span></button>)}</div>
          <p className="muted">Select any map object to inspect or edit it. {runPolicies(scenario, mode).length > 1 ? 'Both dispatch policies will be compared.' : ''}</p>
        </div>}
      </div>
    </aside>}

    {progress !== null && <div className="progress glass" role="status">
      <p>Running {mode} · {percent(progress.fraction)}{progress.workers > 1 ? ' · ' + progress.workers + ' workers' : ''}</p>
      <progress value={progress.fraction} max={1} />
      <button onClick={() => { cancel(); setMessage({ error: false, text: 'Run canceled.' }) }}>Cancel run</button>
    </div>}

    {run && frame && <Playback run={run} frame={frame} time={time} onTime={setTime} />}

    <p className="disclaimer glass">Experimental research simulation on fictional scenarios. Not validated for operational rescue, dispatch or medical use.</p>
    <Help ref={help} onClose={() => help.current?.close()} />
  </div>
}
