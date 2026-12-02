import { useEffect, useMemo, useRef, useState } from 'react'
import Setup from './Setup'
import StudyMap, { kindLabel } from './StudyMap'
import type { MapAction } from './StudyMap'
import { CoverageResults, format, percent, policyLabel } from './Results'
import OperationResults from './OperationResults'
import { assumptions, csvResults } from './exports'
import type { CoverageLayer } from './model/coverage'
import { summarizeCoverage } from './model/coverage'
import { traceFrame } from './model/playback'
import { generateDemo, makeLocation, preset } from './model/scenario'
import type { Mode, Point, Scenario } from './model/scenario'
import { checkBudget, importScenario, scenarioEnvelope, validateBounds, validateScenario } from './model/validation'
import type { Message, Request, Result } from './simulation.worker'

const storageKey = 'rescuesim.scenario.1'
function initial() {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved) return importScenario(saved)
  } catch { /* Start with the preset if saved data is unavailable. */ }
  return preset('finland')
}

function download(name: string, value: string, mime: string) {
  const url = URL.createObjectURL(new Blob([value], { type: mime }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function App() {
  const [scenario, setScenario] = useState(initial)
  const [mode, setMode] = useState<Mode>('coverage')
  const [fit, setFit] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [action, setAction] = useState<MapAction>(null)
  const [metric, setMetric] = useState<CoverageLayer>('response')
  const [cell, setCell] = useState<number | null>(null)
  const [view, setView] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [time, setTime] = useState(0)
  const [speed, setSpeed] = useState(15)
  const [playing, setPlaying] = useState(false)
  const timeRef = useRef(0)
  const worker = useRef<Worker | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const about = useRef<HTMLDialogElement>(null)
  const coverageResult = result?.mode === 'coverage' ? result.policies[view] : undefined
  const operationResult = result?.mode === 'operation' ? result.policies[view] : undefined
  const runTrace = operationResult?.selected
  const frame = useMemo(() => runTrace ? traceFrame(runTrace, time) : null, [runTrace, time])
  const aircraft = useMemo(() => frame?.aircraft.map(item => ({
    ...item, label: item.id + ' · ' + item.state + ' · fuel ' + percent(item.fuel) + ' · load ' + item.load,
  })), [frame])
  const waiting = useMemo(() => frame ? Object.fromEntries(frame.sites.map(site => [site.id, site.waiting])) : undefined, [frame])

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(scenarioEnvelope(validateScenario(scenario)))) }
    catch { /* Keep the last valid scenario when editing or storage is unavailable. */ }
  }, [scenario])
  useEffect(() => () => worker.current?.terminate(), [])
  useEffect(() => {
    if (!playing || !runTrace) return
    let previous = performance.now()
    const timer = setInterval(() => {
      const current = performance.now()
      const next = Math.min(runTrace.elapsed, timeRef.current + (current - previous) * speed / 1000)
      previous = current
      seek(next)
      if (next >= runTrace.elapsed) setPlaying(false)
    }, 60)
    return () => clearInterval(timer)
  }, [playing, runTrace, speed])

  function seek(value: number) {
    timeRef.current = value
    setTime(value)
  }
  function restart() {
    setPlaying(false)
    seek(0)
  }
  function cancel() {
    worker.current?.terminate()
    worker.current = null
    setProgress(null)
  }
  function clearRun() {
    cancel()
    restart()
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
    change(next, true)
    setSelected(null)
    setAction(null)
  }
  function report(error: unknown) {
    setMessage({ text: error instanceof Error ? error.message : String(error), error: true })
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
      const name = kindLabel[action] + ' ' + (1 + scenario.locations.filter(item => item.kind === action).length)
      const location = makeLocation(id, name, action, point.lat, point.lon, { profile: scenario.profiles[0].id,
        aircraft: action === 'base' ? 1 : 0, refuel: action === 'base', people: action === 'rescue' ? 10 : 0 })
      change({ ...scenario, locations: [...scenario.locations, location] })
      setSelected(id)
    }
    setAction(null)
  }
  function run(single = false) {
    try {
      const validated = validateScenario(scenario)
      checkBudget(validated, mode, single)
      clearRun()
      setAction(null)
      setView(0)
      setProgress(0)
      const active = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' })
      worker.current = active
      active.onmessage = ({ data }: MessageEvent<Message>) => {
        if (worker.current !== active) return
        if (data.type === 'progress') setProgress(data.fraction)
        else {
          cancel()
          if (data.type === 'result') setResult(data.result)
          else report(data.error)
        }
      }
      active.onerror = event => {
        if (worker.current !== active) return
        cancel()
        report(event.message || 'The simulation worker could not start.')
      }
      active.postMessage({ scenario: validated, mode, single } satisfies Request)
    } catch (error) { cancel(); report(error) }
  }
  function exportJson(includeResults: boolean) {
    try {
      const envelope = scenarioEnvelope(validateScenario(scenario))
      download(includeResults ? 'rescuesim-results.json' : 'rescuesim-scenario.json',
        JSON.stringify({ ...envelope, assumptions, ...(includeResults ? { result } : {}) }, null, 2), 'application/json')
    } catch (error) { report(error) }
  }
  function switchMode(next: Mode) {
    if (next === mode) return
    clearRun()
    setAction(null)
    setMode(next)
  }

  return <div className="app">
    <header className="top">
      <div className="brand"><span className="brand-mark" aria-hidden="true">+</span><div><h1>RescueSim</h1><p>Probabilistic Rescue Mission Simulator</p></div></div>
      <div className="top-actions">
        <button onClick={() => file.current?.click()}>Import JSON</button>
        <button onClick={() => exportJson(false)}>Export scenario</button>
        <button onClick={() => about.current?.showModal()}>About</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={async event => {
          const selectedFile = event.target.files?.[0]
          event.target.value = ''
          if (!selectedFile) return
          try {
            if (selectedFile.size > 30_000_000) throw new Error('Choose a JSON file smaller than 30 MB.')
            replace(importScenario(await selectedFile.text()))
            setMessage({ error: false, text: 'Scenario imported.' })
          } catch (error) { report(error) }
        }} />
      </div>
    </header>
    <div className="workspace-heading"><h2>{scenario.name || 'Untitled scenario'}</h2>
      <div className="modes" aria-label="Simulation mode">
        <button aria-pressed={mode === 'coverage'} onClick={() => switchMode('coverage')}>Coverage</button>
        <button aria-pressed={mode === 'operation'} onClick={() => switchMode('operation')}>Operation</button>
      </div>
    </div>
    <main className="workspace">
      <aside className="panel setup" aria-label="Scenario setup">
        <div className="panel-title"><h2>Scenario setup</h2></div>
        <Setup scenario={scenario} onChange={change} onPreset={name => replace(preset(name))} onGenerate={() => {
          try { replace(generateDemo(validateScenario({ ...scenario, locations: [] }))) } catch (error) { report(error) }
        }} selected={selected} onSelect={id => { setSelected(id); setAction(null) }} action={action} setAction={setAction} mode={mode} />
        <div className="run-bar">
          {mode === 'coverage' ? <button className="primary" disabled={progress !== null} onClick={() => run()}>Run coverage</button> : <>
            <button className="primary" disabled={progress !== null} onClick={() => run(true)}>Run once</button>
            <button disabled={progress !== null} onClick={() => run()}>Run batch</button>
          </>}
        </div>
      </aside>
      <StudyMap locations={scenario.locations} bounds={scenario.bounds} fit={fit} selected={selected} action={action} cells={coverageResult?.cells} metric={metric} cellIndex={cell}
        aircraft={aircraft} waiting={waiting} onSelect={setSelected} onPoint={mapPoint} onMove={move} onCell={setCell}
        onBounds={bounds => { try { change({ ...scenario, bounds: validateBounds(bounds) }) } catch (error) { report(error) } }} />
      <aside className="panel result" aria-label="Simulation results">
        <div className="panel-title"><h2>Results</h2></div>
        <div className="result-body">
          {message && <p className={message.error ? 'notice error' : 'notice'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
          {progress !== null && <div className="progress" role="status"><p>Running {mode} · {percent(progress)}</p><progress value={progress} max={1} /><button onClick={() => {
            cancel(); setMessage({ error: false, text: 'Run canceled.' })
          }}>Cancel run</button></div>}
          {result && <>
            {result.policies.length > 1 ? <div className="policy-list" aria-label="Policy comparison">{result.policies.map((row, index) => {
              const stats = 'cells' in row ? summarizeCoverage(row.cells) : row
              const minutes = 'response' in stats ? stats.response : stats.completion?.mean
              return <button key={row.policy} aria-pressed={view === index} onClick={() => { restart(); setView(index) }}>
                {policyLabel[row.policy]} <strong>{percent(stats.completed / stats.trials)}</strong>
                <small>{format(minutes)} min mean {'response' in stats ? 'response' : 'completion'}</small>
              </button>
            })}</div> : <h3>{policyLabel[result.policies[0].policy]}</h3>}
            {coverageResult && <CoverageResults cells={coverageResult.cells} cell={cell === null ? undefined : coverageResult.cells[cell]} metric={metric} setMetric={setMetric} />}
            {operationResult && frame && <OperationResults batch={operationResult} frame={frame} time={time} playing={playing} speed={speed}
              onPlay={() => { if (!playing && time >= operationResult.selected.elapsed) seek(0); setPlaying(!playing) }}
              onRestart={restart} onTime={seek} onSpeed={setSpeed} />}
            <div className="export-actions">
              <button onClick={() => exportJson(true)}>Export results JSON</button>
              <button onClick={() => download('rescuesim-summary.csv', csvResults(result, scenario, false), 'text/csv')}>Summary CSV</button>
              <button onClick={() => download('rescuesim-detail.csv', csvResults(result, scenario, true), 'text/csv')}>{result.mode === 'coverage' ? 'Grid CSV' : 'Site CSV'}</button>
            </div>
          </>}
          {!result && progress === null && <div className="empty"><p>{mode === 'coverage'
            ? 'Run coverage to estimate response and evacuation times for a hypothetical rescue site at each grid cell.'
            : 'Run once to replay a finite-fleet operation, or run a batch to estimate how often all people are delivered by the horizon.'}</p></div>}
        </div>
      </aside>
    </main>
    <footer><span>Educational thesis demonstration · Experimental model</span><span>Unsuitable for real rescue planning, flight dispatch or emergency advice.</span></footer>
    <dialog ref={about} className="about"><h2>About and methodology</h2><p>An experimental demonstration accompanying Petri Suurnäkki's 2025 University of Helsinki thesis on controlling uncertainty in command and control systems, §3.1.1–3.1.2 and Appendices A/B.</p>
      <p>Coverage independently samples hypothetical one-sortie evacuations at cell centers. It checks all flight legs and onward access to refueling. Times are conditional on delivery by the selected horizon.</p>
      <p>Operation dispatches individual helicopters, reserves seats against waiting demand and tracks delivery separately from aircraft recovery. Both modes use distance-based fuel burn and a pickup hover allowance. Refueling and evacuation services have unlimited simultaneous capacity.</p>
      <p>Aircraft and facilities are illustrative or historical model inputs. This software is unsuitable for rescue planning, flight dispatch, emergency advice and aircraft performance decisions.</p>
      <button onClick={() => about.current?.close()}>Close</button>
    </dialog>
  </div>
}
