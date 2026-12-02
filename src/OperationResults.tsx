import { useEffect, useRef } from 'react'
import { format, percent } from './Results'
import type { OperationRun, operationBatch } from './model/operation'
import type { traceFrame } from './model/playback'

type Frame = ReturnType<typeof traceFrame>
const termination = { complete: 'Fleet recovered', horizon: 'Horizon reached', 'no-feasible-assignment': 'No feasible assignments remain' }

function DeliveryChart({ run }: { run: OperationRun }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    function draw() {
      const ratio = window.devicePixelRatio || 1
      const { width, height } = canvas.getBoundingClientRect()
      if (width <= 0 || height <= 0) return
      canvas.width = width * ratio
      canvas.height = height * ratio
      const g = canvas.getContext('2d')!
      g.scale(ratio, ratio)
      const left = 32, top = 14, right = width - 18, bottom = height - 23
      const x = (minutes: number) => left + minutes / Math.max(run.elapsed, 1) * (right - left)
      const y = (people: number) => bottom - people / Math.max(run.total, 1) * (bottom - top)
      g.strokeStyle = '#b7cbd4'
      g.beginPath()
      g.moveTo(left, top); g.lineTo(left, bottom); g.lineTo(right, bottom); g.stroke()
      g.fillStyle = '#426072'
      g.font = '11px system-ui'
      g.textAlign = 'right'
      if (run.total) g.fillText(String(run.total), left - 5, top + 3)
      g.fillText('0', left - 5, bottom + 3)
      g.fillText(format(run.elapsed, 0) + ' min', right, bottom + 16)
      g.strokeStyle = '#147361'
      g.lineWidth = 2.5
      g.beginPath()
      g.moveTo(x(0), y(0))
      let last = 0
      for (const event of run.trace!.deliveries) {
        g.lineTo(x(event.time), y(last))
        g.lineTo(x(event.time), y(event.delivered))
        last = event.delivered
      }
      g.lineTo(x(run.elapsed), y(last))
      g.stroke()
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    draw()
    return () => observer.disconnect()
  }, [run])
  return <canvas className="delivery-chart" ref={ref} role="img" aria-label={'People delivered over time. ' + run.delivered + ' of ' + run.total + ' delivered by ' + format(run.elapsed) + ' minutes.'} />
}

export default function OperationResults({ batch, frame, time, playing, speed, onPlay, onRestart, onTime, onSpeed }: {
  batch: ReturnType<typeof operationBatch>[number]; frame: Frame; time: number; playing: boolean; speed: number
  onPlay: () => void; onRestart: () => void; onTime: (value: number) => void; onSpeed: (value: number) => void
}) {
  const run = batch.selected
  return <>
    <div className="stat"><strong>{percent(batch.completed / batch.trials)}</strong><span>Operations fully delivered</span></div>
    <p className="muted">{batch.completed}/{batch.trials} trials completed delivery · mean unresolved {format(batch.unresolved.mean)} (P90 {format(batch.unresolved.p90)})</p>
    <div className="table-scroll"><table><thead><tr><th>Completion</th><th>Mean</th><th>P50</th><th>P90</th><th>P95</th></tr></thead>
      <tbody><tr><th>Minutes</th><td>{format(batch.completion?.mean)}</td><td>{format(batch.completion?.median)}</td>
        <td>{format(batch.completion?.p90)}</td><td>{format(batch.completion?.p95)}</td></tr></tbody></table></div>
    <p className="muted">Completion times use successful trials. Run terminations · {batch.terminations.horizon} horizon · {batch.terminations['no-feasible-assignment']} no feasible assignments.</p>
    <h3>Recorded run · Trial 1</h3>
    <div className="stat"><strong>{run.delivered} / {run.total}</strong><span>People delivered by run end</span></div>
    <p className="muted">{termination[run.termination]} · {run.unresolved} unresolved · {run.sorties} sorties · {format(run.elapsed)} min elapsed
      {run.activeAircraft > 0 ? ' · ' + run.activeAircraft + ' active aircraft at cutoff' : ''}</p>
    <h3>People delivered over time</h3>
    <DeliveryChart run={run} />
    <div className="playback">
      <div className="playback-controls">
        <button disabled={!run.elapsed} onClick={onPlay}>{playing ? 'Pause' : 'Play'}</button>
        <button onClick={onRestart}>Restart</button>
        <label>Speed <select value={speed} onChange={event => onSpeed(+event.target.value)}>
          {[1, 5, 15, 30].map(value => <option key={value} value={value}>{value} min/sec</option>)}
        </select></label>
      </div>
      <label className="field">Playback time · {format(time)} / {format(run.elapsed)} min
        <input type="range" min={0} max={run.elapsed} step="any" value={time} onChange={event => onTime(+event.target.value)} />
      </label>
      <p className="muted">Delivered at playback time <strong>{frame.delivered} / {run.total}</strong></p>
    </div>
    <h3>Aircraft at playback time</h3>
    {!frame.aircraft.length ? <p className="muted">No aircraft in this scenario.</p> : <div className="table-scroll"><table>
      <thead><tr><th>Aircraft</th><th>State</th><th>Fuel</th><th>Load</th><th>Busy</th></tr></thead>
      <tbody>{frame.aircraft.map((item, index) => <tr key={item.id}><th>{item.id}</th><td>{item.state}</td><td>{percent(item.fuel)}</td><td>{item.load}</td>
        <td title="Busy share of full recorded run">{percent(run.aircraft[index].utilization)}</td></tr>)}</tbody>
    </table></div>}
    <h3>Site demand at playback time</h3>
    {!frame.sites.length ? <p className="muted">No rescue sites in this scenario.</p> : <div className="table-scroll"><table>
      <thead><tr><th>Site</th><th>Waiting</th><th>Reserved</th><th>Aboard</th><th>Delivered</th></tr></thead>
      <tbody>{frame.sites.map(site => <tr key={site.id}><th>{site.name}</th><td>{site.waiting}</td><td>{site.reserved}</td><td>{site.inTransit}</td><td>{site.delivered}</td></tr>)}</tbody>
    </table></div>}
  </>
}
