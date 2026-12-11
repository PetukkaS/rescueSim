/** Small SVG charts that share the application's tokens. Each has a text alternative or a data table. */
import { useId } from 'react'
import type { ReactNode } from 'react'

const W = 320, H = 150, M = { l: 38, r: 8, t: 8, b: 24 }
export const fmt = (v: number | null | undefined, d = 1) => v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })

function ticks(min: number, max: number, count = 4) {
  if (!(max > min)) return [min]
  const raw = (max - min) / count, pow = 10 ** Math.floor(Math.log10(raw)), f = raw / pow
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * pow
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v / step) * step)
  return out
}
const SERIES = ['s0', 's1', 's2']

export type Series = { name: string; points: [number, number][]; band?: [number, number, number][] }
export function LineChart({ title, series, xLabel, yLabel, caption, cursor, yMax, formatX }: { title: string; series: Series[]; xLabel: string; yLabel: string; caption?: string; cursor?: number; yMax?: number; formatX?: (x: number) => string }) {
  const id = useId()
  const xs = series.flatMap(s => s.points.map(p => p[0])), ys = series.flatMap(s => s.points.map(p => p[1])).concat(series.flatMap(s => (s.band ?? []).map(b => b[2])))
  const x0 = Math.min(...xs, 0), x1 = Math.max(...xs, 1), y1 = yMax ?? Math.max(...ys, 1e-9) * 1.05
  const X = (x: number) => M.l + (x - x0) / (x1 - x0 || 1) * (W - M.l - M.r), Y = (y: number) => H - M.b - y / (y1 || 1) * (H - M.t - M.b)
  return <figure className="chart">
    <figcaption>{title}<span>{caption}</span></figcaption>
    {series.length > 1 && <ul className="chart-legend">{series.map((s, i) => <li key={s.name}><i className={SERIES[i % 3]} />{s.name}</li>)}</ul>}
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title + '. ' + series.map(s => s.name + ' from ' + fmt(s.points[0]?.[1]) + ' to ' + fmt(s.points.at(-1)?.[1])).join('; ')}>
      {ticks(0, y1).map(t => <g key={'y' + t}><line className="grid" x1={M.l} x2={W - M.r} y1={Y(t)} y2={Y(t)} /><text x={M.l - 4} y={Y(t) + 3} textAnchor="end">{fmt(t, t % 1 ? 1 : 0)}</text></g>)}
      {ticks(x0, x1, 5).map(t => <text key={'x' + t} x={X(t)} y={H - M.b + 12} textAnchor="middle">{formatX ? formatX(t) : fmt(t, 0)}</text>)}
      <line className="axis" x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} /><line className="axis" x1={M.l} x2={M.l} y1={M.t} y2={H - M.b} />
      {series.map((s, i) => <g key={s.name}>
        {s.band && <path className={'band ' + SERIES[i % 3]} d={'M' + s.band.map(b => X(b[0]) + ',' + Y(b[2])).join('L') + 'L' + [...s.band].reverse().map(b => X(b[0]) + ',' + Y(b[1])).join('L') + 'Z'} />}
        <polyline className={'line ' + SERIES[i % 3]} points={s.points.map(p => X(p[0]) + ',' + Y(p[1])).join(' ')} />
      </g>)}
      {cursor !== undefined && <line className="cursor" x1={X(cursor)} x2={X(cursor)} y1={M.t} y2={H - M.b} />}
      <text x={(M.l + W - M.r) / 2} y={H - 2} textAnchor="middle">{xLabel}</text>
      <text x={8} y={M.t + 4} id={id}>{yLabel}</text>
    </svg>
  </figure>
}

export function Histogram({ title, values, bin, xLabel, unit = 'min', marks = [] }: { title: string; values: number[]; bin: number; xLabel: string; unit?: string; marks?: { at: number; label: string }[] }) {
  const max = Math.max(1, ...values), n = Math.min(40, Math.ceil(max / bin) + 1)
  const counts = new Array(n).fill(0)
  for (const v of values) counts[Math.min(n - 1, Math.floor(v / bin))]++
  const top = Math.max(1, ...counts)
  const bw = (W - M.l - M.r) / n
  const Y = (c: number) => H - M.b - c / top * (H - M.t - M.b)
  return <figure className="chart">
    <figcaption>{title}<span>{values.length} values</span></figcaption>
    {!values.length ? <p className="muted">No values.</p> : <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title + ': ' + values.length + ' values, maximum ' + fmt(max) + ' ' + unit}>
      {ticks(0, top, 3).map(t => <g key={t}><line className="grid" x1={M.l} x2={W - M.r} y1={Y(t)} y2={Y(t)} /><text x={M.l - 4} y={Y(t) + 3} textAnchor="end">{fmt(t, 0)}</text></g>)}
      {counts.map((c, i) => <rect key={i} className="column" x={M.l + i * bw + .5} width={Math.max(0, bw - 1)} y={Y(c)} height={H - M.b - Y(c)} />)}
      {ticks(0, n * bin, 5).map(t => <text key={t} x={M.l + t / bin * bw} y={H - M.b + 12} textAnchor="middle">{fmt(t, 0)}</text>)}
      {marks.map(m => <g key={m.label}><line className="cross" x1={M.l + m.at / bin * bw} x2={M.l + m.at / bin * bw} y1={M.t} y2={H - M.b} /><text x={M.l + m.at / bin * bw + 2} y={M.t + 8}>{m.label}</text></g>)}
      <line className="axis" x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} />
      <text x={(M.l + W - M.r) / 2} y={H - 2} textAnchor="middle">{xLabel}</text>
    </svg>}
  </figure>
}

export function Bars({ rows, format = (v: number) => fmt(v, 0), max }: { rows: { label: ReactNode; value: number; note?: string }[]; format?: (v: number) => string; max?: number }) {
  const top = max ?? Math.max(1e-9, ...rows.map(r => r.value))
  return <ul className="bars">{rows.map((r, i) => <li key={i}><span>{r.label}</span><strong>{format(r.value)}{r.note ? ' ' + r.note : ''}</strong><div><i style={{ width: Math.min(100, r.value / top * 100) + '%' }} /></div></li>)}</ul>
}

export const PHASE_COLOR: Record<string, string> = { standby: '#aab4be', prep: '#7a8aa0', outbound: '#257de0', search: '#00977c', approach: '#4c6fd8', landing: '#f4a000', pickup: '#e07b00',
  evacuation: '#c2415f', unloading: '#8b4fb3', return: '#5a6f86', reposition: '#6c8ea4', refuelling: '#8a6414', turnaround: '#b59a52', abort: '#dc3c3d', diversion: '#b3243a', queue: '#d9b44a', unavailable: '#4a4f57' }

export type GanttRow = { label: string; segments: { start: number; end: number; phase: string; title?: string }[]; down?: { from: number; to: number }[] }
export function Gantt({ rows, horizon, cursor, onSeek, title = 'Aircraft activity' }: { rows: GanttRow[]; horizon: number; cursor?: number; onSeek?: (t: number) => void; title?: string }) {
  const rowH = 11, left = 62, w = 560, h = rows.length * rowH + 24
  const X = (t: number) => left + t / Math.max(1, horizon) * (w - left - 6)
  const phases = [...new Set(rows.flatMap(r => r.segments.map(s => s.phase)))]
  return <figure className="chart">
    <figcaption>{title}<span>{rows.length} aircraft</span></figcaption>
    <ul className="chart-legend">{phases.map(p => <li key={p}><i style={{ background: PHASE_COLOR[p] ?? '#888' }} />{p}</li>)}</ul>
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title + ' timeline for ' + rows.length + ' aircraft'} style={{ cursor: onSeek ? 'crosshair' : undefined }}
      onClick={event => { if (!onSeek) return; const box = event.currentTarget.getBoundingClientRect(); onSeek(Math.max(0, Math.min(horizon, ((event.clientX - box.left) / box.width * w - left) / (w - left - 6) * horizon))) }}>
      {rows.map((r, i) => <g key={r.label}>
        <text x={left - 4} y={i * rowH + 9} textAnchor="end">{r.label}</text>
        {(r.down ?? []).map((d, k) => <rect key={'d' + k} x={X(d.from)} y={i * rowH + 1} width={Math.max(0, X(Math.min(horizon, d.to)) - X(d.from))} height={rowH - 2} fill="#4a4f57" opacity=".35" />)}
        {r.segments.map((s, k) => <rect key={k} x={X(s.start)} y={i * rowH + 1} width={Math.max(.6, X(s.end) - X(s.start))} height={rowH - 2} fill={PHASE_COLOR[s.phase] ?? '#888'}><title>{s.title ?? s.phase}</title></rect>)}
      </g>)}
      {ticks(0, horizon, 6).map(t => <text key={t} x={X(t)} y={h - 4} textAnchor="middle">{fmt(t / 60, 0)} h</text>)}
      {cursor !== undefined && <line className="cursor" x1={X(cursor)} x2={X(cursor)} y1={0} y2={h - 14} />}
    </svg>
  </figure>
}

export type Dot = { id: string; x: number; y: number; label: string; front?: boolean }
export function Scatter({ title, points, xLabel, yLabel, selected, onSelect, caption }: { title: string; points: Dot[]; xLabel: string; yLabel: string; selected?: string | null; onSelect?: (id: string) => void; caption?: string }) {
  const x0 = Math.min(...points.map(p => p.x)), x1 = Math.max(...points.map(p => p.x)), y0 = Math.min(...points.map(p => p.y)), y1 = Math.max(...points.map(p => p.y))
  const X = (x: number) => M.l + (x - x0) / (x1 - x0 || 1) * (W - M.l - M.r - 10) + 5, Y = (y: number) => H - M.b - 6 - (y - y0) / (y1 - y0 || 1) * (H - M.t - M.b - 14)
  return <figure className="chart">
    <figcaption>{title}<span>{caption}</span></figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title + ': ' + points.length + ' configurations'}>
      <line className="axis" x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} /><line className="axis" x1={M.l} x2={M.l} y1={M.t} y2={H - M.b} />
      {ticks(x0, x1, 4).map(t => <text key={'x' + t} x={X(t)} y={H - M.b + 12} textAnchor="middle">{fmt(t, Math.abs(t) < 10 && t % 1 ? 1 : 0)}</text>)}
      {ticks(y0, y1, 3).map(t => <text key={'y' + t} x={M.l - 4} y={Y(t) + 3} textAnchor="end">{fmt(t, Math.abs(t) < 10 && t % 1 ? 1 : 0)}</text>)}
      {[...points].sort((a, b) => a.x - b.x).filter(p => p.front).length > 1 && <polyline className="line s2" strokeDasharray="3 3" points={points.filter(p => p.front).sort((a, b) => a.x - b.x).map(p => X(p.x) + ',' + Y(p.y)).join(' ')} />}
      {points.map(p => <circle key={p.id} className={'dot ' + (p.front ? 's2' : 's0')} cx={X(p.x)} cy={Y(p.y)} r={selected === p.id ? 7 : 4.5} tabIndex={0} role="button" aria-label={p.label}
        style={{ cursor: onSelect ? 'pointer' : undefined, stroke: selected === p.id ? 'var(--ink)' : undefined }} onClick={() => onSelect?.(p.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onSelect?.(p.id) }}><title>{p.label}</title></circle>)}
      <text x={(M.l + W - M.r) / 2} y={H - 2} textAnchor="middle">{xLabel}</text><text x={8} y={M.t + 4}>{yLabel}</text>
    </svg>
    <details className="chart-table"><summary>Data table</summary><div className="table-scroll"><table><thead><tr><th>Configuration</th><th>{xLabel}</th><th>{yLabel}</th></tr></thead>
      <tbody>{points.map(p => <tr key={p.id}><th>{p.label}</th><td>{fmt(p.x, 2)}</td><td>{fmt(p.y, 2)}</td></tr>)}</tbody></table></div></details>
  </figure>
}
