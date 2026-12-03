import { useState } from 'react'
import { count, format } from './ui'

export type LineSeries = { name: string; values: number[]; low?: number[]; high?: number[] }

const W = 320, H = 150, L = 34, R = 8, T = 8, B = 20
const niceMax = (value: number) => {
  if (value <= 5) return Math.max(1, Math.ceil(value))
  const step = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].map(factor => factor * step).find(candidate => candidate >= value)!
}

/** Values over simulation time. Up to three series, a hover readout and a table view. */
export function LineChart({ title, x, series, unit, cursor, note }: {
  title: string; x: number[]; series: LineSeries[]; unit: string; cursor?: number; note?: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const xMax = Math.max(x.at(-1) ?? 1, 1e-9)
  const yMax = niceMax(Math.max(0, ...series.flatMap(item => item.high ?? item.values)))
  const px = (value: number) => L + value / xMax * (W - L - R)
  const py = (value: number) => H - B - value / yMax * (H - T - B)
  const line = (values: number[]) => values.map((value, i) => (i ? 'L' : 'M') + px(x[i]).toFixed(1) + ' ' + py(value).toFixed(1)).join('')
  const band = (low: number[], high: number[]) => line(high) +
    low.map((_, i) => low.length - 1 - i).map(i => 'L' + px(x[i]).toFixed(1) + ' ' + py(low[i]).toFixed(1)).join('') + 'Z'
  const step = Math.max(1, Math.floor(x.length / 12))
  const summary = series.map(item => item.name + ' ends at ' + format(item.values.at(-1))).join(', ')
  return <figure className="chart">
    <figcaption>{title}<span>{unit}</span></figcaption>
    {series.length > 1 && <ul className="chart-legend">{series.map((item, i) => <li key={item.name}><i className={'s' + i} />{item.name}</li>)}</ul>}
    <svg viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={title + '. ' + summary + '.'}
      onPointerMove={event => {
        const box = event.currentTarget.getBoundingClientRect()
        const at = ((event.clientX - box.left) / box.width * W - L) / (W - L - R) * xMax
        let best = 0
        x.forEach((value, i) => { if (Math.abs(value - at) < Math.abs(x[best] - at)) best = i })
        setHover(best)
      }} onPointerLeave={() => setHover(null)}>
      {[0, .5, 1].map(f => <g key={f}>
        <line className={f ? 'grid' : 'axis'} x1={L} x2={W - R} y1={py(f * yMax)} y2={py(f * yMax)} />
        <text x={L - 4} y={py(f * yMax) + 3} textAnchor="end">{count(f * yMax)}</text>
      </g>)}
      <text x={L} y={H - 6}>0</text>
      <text x={W - R} y={H - 6} textAnchor="end">{format(xMax, 0)} min</text>
      {series.map((item, i) => item.low && item.high && <path key={item.name} className={'band s' + i} d={band(item.low, item.high)} />)}
      {series.map((item, i) => <path key={item.name} className={'line s' + i} d={line(item.values)} />)}
      {cursor !== undefined && cursor <= xMax && <line className="cursor" x1={px(cursor)} x2={px(cursor)} y1={T} y2={H - B} />}
      {hover !== null && x[hover] !== undefined && <g>
        <line className="cross" x1={px(x[hover])} x2={px(x[hover])} y1={T} y2={H - B} />
        {series.map((item, i) => <circle key={item.name} className={'dot s' + i} cx={px(x[hover])} cy={py(item.values[hover])} r={4} />)}
      </g>}
    </svg>
    <p className="chart-readout" aria-live="off">{hover === null || x[hover] === undefined ? note ?? ' ' :
      format(x[hover], 0) + ' min · ' + series.map(item => item.name + ' ' + format(item.values[hover]) +
        (item.low && item.high ? ' (' + format(item.low[hover]) + '–' + format(item.high[hover]) + ')' : '')).join(' · ')}</p>
    <details className="chart-table"><summary>Table</summary><div className="table-scroll"><table>
      <thead><tr><th>Min</th>{series.map(item => <th key={item.name}>{item.name}</th>)}</tr></thead>
      <tbody>{x.map((time, i) => (i % step === 0 || i === x.length - 1) && <tr key={i}><th>{format(time, 0)}</th>
        {series.map(item => <td key={item.name}>{format(item.values[i])}</td>)}</tr>)}</tbody>
    </table></div></details>
  </figure>
}

/** Horizontal bars for one measure across named categories. */
export function BarList({ title, unit, rows, max }: {
  title: string; unit: string; rows: { label: string; value: number; text?: string }[]; max?: number
}) {
  const top = max ?? Math.max(1e-9, ...rows.map(row => row.value))
  return <figure className="chart">
    <figcaption>{title}<span>{unit}</span></figcaption>
    <ul className="bars">{rows.map(row => <li key={row.label} title={row.label + ': ' + (row.text ?? format(row.value))}>
      <span>{row.label}</span><strong>{row.text ?? format(row.value)}</strong>
      <div><i style={{ width: Math.min(100, row.value / top * 100) + '%' }} /></div>
    </li>)}</ul>
  </figure>
}

export function Histogram({ title, counts, binMinutes, trials }: { title: string; counts: number[]; binMinutes: number; trials: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const group = Math.max(1, Math.ceil(counts.length / 40))
  const bars = Array.from({ length: Math.ceil(counts.length / group) }, (_, i) =>
    counts.slice(i * group, (i + 1) * group).reduce((a, b) => a + b, 0) / trials)
  const top = niceMax(Math.max(...bars))
  const width = (W - L - R) / bars.length
  const total = counts.reduce((a, b) => a + b, 0)
  return <figure className="chart">
    <figcaption>{title}<span>people per run</span></figcaption>
    {!total ? <p className="muted">No one reached this stage.</p> : <>
      <svg viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={title + ' distribution'} onPointerLeave={() => setHover(null)}>
        {[0, .5, 1].map(f => <g key={f}>
          <line className={f ? 'grid' : 'axis'} x1={L} x2={W - R} y1={H - B - f * (H - T - B)} y2={H - B - f * (H - T - B)} />
          <text x={L - 4} y={H - B - f * (H - T - B) + 3} textAnchor="end">{count(f * top)}</text>
        </g>)}
        <text x={L} y={H - 6}>0</text>
        <text x={W - R} y={H - 6} textAnchor="end">{format(counts.length * binMinutes, 0)} min</text>
        {bars.map((value, i) => <g key={i} onPointerEnter={() => setHover(i)}>
          <rect className="hit" x={L + i * width} y={T} width={width} height={H - T - B} />
          <rect className="column" x={L + i * width + 1} width={Math.max(1, width - 2)} y={H - B - value / top * (H - T - B)} height={value / top * (H - T - B)} rx={1.5} />
        </g>)}
      </svg>
      <p className="chart-readout">{hover === null ? ' ' :
        format(hover * group * binMinutes, 0) + '–' + format((hover + 1) * group * binMinutes, 0) + ' min: ' + format(bars[hover], 2) + ' people'}</p>
    </>}
  </figure>
}
