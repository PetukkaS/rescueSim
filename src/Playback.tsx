import { useEffect, useRef, useState } from 'react'
import type { OperationRun } from './model/operation'
import { PERSON_STATES, REASONS } from './model/operation'
import type { PersonState } from './model/operation'
import type { Frame } from './StudyMap'
import { format, percent, reasonLabel } from './ui'

const SPEEDS = [1, 5, 15, 30, 60, 240]

export default function Playback({ run, frame, time, onTime }: { run: OperationRun; frame: Frame; time: number; onTime: (time: number) => void }) {
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(15)
  const [details, setDetails] = useState(false)
  const clock = useRef(time)
  clock.current = time
  const advance = useRef(onTime)
  advance.current = onTime
  useEffect(() => { setPlaying(false) }, [run])
  useEffect(() => {
    if (!playing) return
    let previous = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      const next = Math.min(run.elapsed, clock.current + (now - previous) * speed / 1000)
      previous = now
      clock.current = next
      advance.current(next)
      if (next >= run.elapsed) setPlaying(false)
    }, 66)
    return () => clearInterval(timer)
  }, [playing, speed, run])

  const state = (name: PersonState) => frame.states?.[PERSON_STATES.indexOf(name)] ?? 0
  const waiting = state('waiting') + state('assigned')
  const pendingMedical = state('awaitingMedicalTransfer') + state('awaitingAdvancedTransfer') + state('assignedTransfer')
  const primary = frame.active.filter(item => item.task === 'primary').length
  const lower = frame.series?.[8] ?? 0, higher = frame.series?.[9] ?? 0
  const queues = frame.facilities.filter(item => item.triageQueue + item.pendingCare1 + item.pendingCare2 + item.pendingShelter > 0)
  const blocked = frame.blocked?.map((people, i) => ({ reason: REASONS[i], people })).filter(item => item.people) ?? []
  return <section className="playback glass" aria-label="Operation playback">
    <div className="playback-controls">
      <button className="primary" disabled={!run.elapsed} onClick={() => { if (!playing && time >= run.elapsed) onTime(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
      <button onClick={() => { setPlaying(false); onTime(0) }}>Restart</button>
      <input type="range" aria-label="Playback time in minutes" min={0} max={run.elapsed} step="any" value={time} onChange={event => onTime(+event.target.value)} />
      <output>{format(time, 0)} / {format(run.elapsed, 0)} min</output>
      <select aria-label="Playback speed" value={speed} onChange={event => setSpeed(+event.target.value)}>
        {SPEEDS.map(value => <option key={value} value={value}>{value} min/s</option>)}
      </select>
      <button aria-expanded={details} onClick={() => setDetails(!details)}>Details</button>
    </div>
    <dl className="counters">
      <div><dt>Not yet picked up</dt><dd>{waiting}</dd></div>
      <div><dt>Received safe</dt><dd>{frame.delivered}/{run.total}</dd></div>
      <div><dt>Awaiting medical transfer</dt><dd>{pendingMedical}</dd></div>
      <div><dt>In care, lower · higher</dt><dd>{lower} · {higher}</dd></div>
      <div><dt>Flights, rescue · transfer</dt><dd>{primary} · {frame.active.length - primary}</dd></div>
      <div><dt>Missions delivered</dt><dd>{frame.completed.primary + frame.completed.medical + frame.completed.shelter}</dd></div>
    </dl>
    {(frame.sampled || frame.truncatedAt !== null) && <p className="muted">Long run: counters are sampled in time
      {frame.truncatedAt !== null && '; after minute ' + Math.floor(frame.truncatedAt) + ' aircraft are not animated and the flight and mission counters stop'}.</p>}
    {details && <div className="playback-details">
      <div className="table-scroll"><table><thead><tr><th>Aircraft</th><th>State</th><th>Task</th><th>Fuel</th><th>Load</th></tr></thead>
        <tbody>{frame.aircraft.slice(0, 80).map(item => <tr key={item.id}><th>{item.id}</th><td>{item.state}</td><td>{'task' in item ? item.task : '—'}</td><td>{percent(item.fuel)}</td><td>{item.load}</td></tr>)}</tbody></table></div>
      <div>
        <h4>Queues</h4>
        {!queues.length && <p className="muted">No facility queues.</p>}
        {queues.slice(0, 20).map(item => <p key={item.id}>{item.name}: triage {item.triageQueue}, care transfer {item.pendingCare1 + item.pendingCare2}, shelter {item.pendingShelter}</p>)}
        <h4>Unassigned or queued now</h4>
        {!blocked.length && <p className="muted">Nothing is blocked.</p>}
        {blocked.map(item => <p key={item.reason}>{reasonLabel[item.reason]}: {item.people}</p>)}
        {run.termination !== 'complete' && time >= run.elapsed && <p className="error-text">Run ended with {run.total - run.cumulative.complete} incomplete pathways.</p>}
      </div>
    </div>}
  </section>
}
