import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Numeric } from './Fields'
import { shareColor } from './hazardUi'
import type { Policy, Scenario } from './model/scenario'
import { baseOptions, FLEET_FACTORS, measures, variants } from './model/study'
import type { Measures } from './model/study'
import { checkBudget, validateScenario } from './model/validation'
import { startRun } from './runner'
import type { RunHandle } from './runner'
import { format, percent, policyLabel } from './ui'

type StudyRow = { variant: string; label: string; aircraft: number; policy: Policy; measures: Measures }
const MAX_VARIANTS = 24

export default function FleetStudy({ scenario }: { scenario: Scenario }) {
  const options = useMemo(() => baseOptions(scenario), [scenario])
  const [factors, setFactors] = useState([.5, 1, 2])
  const [bases, setBases] = useState(() => ['', ...options.filter(option => option.label.startsWith('Add ')).map(option => option.id)])
  const [both, setBoth] = useState(true)
  const [trials, setTrials] = useState(20)
  const [rows, setRows] = useState<StudyRow[]>([])
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const handle = useRef<RunHandle | null>(null)
  const generation = useRef(0)
  useEffect(() => () => { generation.current++; handle.current?.cancel() }, [])
  const planned = variants(scenario, factors, bases)
  const pick = <T,>(list: T[], value: T, on: boolean) => on ? [...list, value] : list.filter(item => item !== value)

  function stop() {
    generation.current++
    handle.current?.cancel()
    setProgress(null)
  }
  async function run() {
    const mine = ++generation.current
    setError('')
    setRows([])
    const collected: StudyRow[] = []
    try {
      const ready = planned.map(item => {
        const next = validateScenario({ ...item.scenario, settings: { ...item.scenario.settings, operationRuns: trials, compare: both } })
        checkBudget(next, 'operation', false)
        return { ...item, scenario: next }
      })
      for (let i = 0; i < ready.length && mine === generation.current; i++) {
        const item = ready[i]
        setProgress('Variant ' + (i + 1) + ' of ' + ready.length)
        await new Promise<void>((resolve, reject) => {
          handle.current = startRun(item.scenario, 'operation', false, {
            progress: () => {},
            error: text => reject(new Error(text)),
            done: next => {
              if (next.mode === 'operation') for (const summary of next.policies) {
                collected.push({ variant: item.id, label: item.label, aircraft: item.aircraft, policy: summary.policy,
                  measures: measures(summary, item.scenario.settings.horizon) })
              }
              resolve()
            },
          })
        })
        if (mine === generation.current) setRows([...collected])
      }
    } catch (problem) { if (mine === generation.current) setError(problem instanceof Error ? problem.message : String(problem)) }
    if (mine === generation.current) setProgress(null)
  }

  const threshold = scenario.settings.threshold
  return <>
    <p className="muted">The same demand, facilities and seeds with other fleets. Weather and delay draws follow aircraft and sortie numbers, so they are not matched across fleets.</p>
    <fieldset className="study-set"><legend>Fleet size</legend><div className="row">{FLEET_FACTORS.map(factor =>
      <Check key={factor} checked={factors.includes(factor)} onChange={on => setFactors(pick(factors, factor, on))}>×{factor}</Check>)}</div></fieldset>
    <fieldset className="study-set"><legend>Base configuration</legend>{options.map(option =>
      <Check key={option.id} checked={bases.includes(option.id)} onChange={on => setBases(pick(bases, option.id, on))}>{option.label}</Check>)}</fieldset>
    <div className="fields">
      <Numeric label="Trials per variant" value={trials} onChange={setTrials} />
      <Check checked={both} onChange={setBoth}>Both dispatch policies</Check>
    </div>
    {progress ? <div className="row" role="status"><span className="muted">{progress}</span><button onClick={stop}>Cancel comparison</button></div> :
      <button className="primary wide" disabled={!planned.length || planned.length > MAX_VARIANTS || !(trials >= 1)} onClick={run}>
        Compare {planned.length} variant{planned.length === 1 ? '' : 's'}</button>}
    {planned.length > MAX_VARIANTS && <p className="warning-text muted">Choose at most {MAX_VARIANTS} variants.</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {!!rows.length && <>
      <h4>Demand safe within {threshold} min of appearing</h4>
      <ul className="bars">{rows.map(row => <li key={row.variant + row.policy}>
        <span>{row.label} · {row.aircraft} aircraft · {policyLabel[row.policy]}</span><strong>{percent(row.measures.withinShare)}</strong>
        <div><i style={{ width: row.measures.withinShare * 100 + '%', background: shareColor(row.measures.withinShare) }} /></div></li>)}</ul>
      <div className="table-scroll"><table><thead><tr><th>Variant</th><th>Safe by end</th><th>Half safe, min</th><th>90 % safe, min</th><th>Complete</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.variant + row.policy}><th>{row.label}<br /><small>{row.aircraft} aircraft · {policyLabel[row.policy]}</small></th>
          <td>{percent(row.measures.safeShare)}</td><td>{format(row.measures.half, 0)}</td><td>{format(row.measures.most, 0)}</td>
          <td>{percent(row.measures.completeShare)}</td></tr>)}</tbody></table></div>
      <p className="muted">Means of {trials} trials without intervals, so treat small differences as noise. Times are since the start, on the chart time grid. A dash means the level is not reached.</p>
    </>}
  </>
}
