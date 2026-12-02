import type { Cell, CoverageLayer } from './model/coverage'
import { summarizeCoverage } from './model/coverage'
import { coverageColors, layerLabel } from './StudyMap'

export const policyLabel = { earliest: 'Earliest arrival', random: 'Feasible random' }
export const format = (value: number | null | undefined, digits = 1) => value == null ? '—' :
  value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const percent = (fraction: number) => format(fraction * 100, 1) + '%'

export function CoverageResults({ cells, cell, metric, setMetric }: {
  cells: Cell[]; cell?: Cell; metric: CoverageLayer; setMetric: (metric: CoverageLayer) => void
}) {
  const { trials, completed, response, evacuation, noRoute, horizon } = summarizeCoverage(cells)
  const labels = metric === 'probability' ? ['>0 to <⅙', '⅙ to <⅓', '⅓ to <½', '½ to <⅔', '⅔ to <⅚', '⅚ to 1'] :
    ['<15', '15–<30', '30–<60', '60–<120', '120–<240', '≥240']
  return <>
    <div className="stat"><strong>{percent(completed / trials)}</strong><span>Cell trials delivered</span></div>
    <p className="muted">{completed.toLocaleString()} of {trials.toLocaleString()} cell trials reached delivery by the horizon.</p>
    <p className="muted">{format(response)} min mean response · {format(evacuation)} min mean evacuation · {format(noRoute, 0)} no route · {format(horizon, 0)} past horizon</p>
    <label className="field">Map layer<select value={metric} onChange={event => setMetric(event.target.value as CoverageLayer)}>
      {Object.entries(layerLabel).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select></label>
    <div className="legend" aria-label="Coverage legend">
      <strong>{metric === 'probability' ? 'Trials delivered' : 'Minutes from dispatch'}</strong>
      {labels.map((label, index) => <span key={label}><i style={{ background: (metric === 'probability' ? coverageColors.probability : coverageColors.time)[index] }} />{label}</span>)}
      <span><i style={{ background: coverageColors.failure }} />0 complete</span>
      <span><i style={{ background: coverageColors.noData }} />No data</span>
    </div>
    <h3>Cell inspection</h3>
    {!cell ? <p className="muted">Select a colored cell to inspect its trials.</p> : <>
      <p className="muted">{format((cell.bounds.south + cell.bounds.north) / 2, 4)}°, {format((cell.bounds.west + cell.bounds.east) / 2, 4)}°</p>
      <p>{cell.completed}/{cell.trials} delivered · {cell.noRoute} no route · {cell.horizon} past horizon</p>
      <div className="table-scroll"><table><thead><tr><th>Minutes</th><th>Mean</th><th>P50</th><th>P90</th><th>P95</th></tr></thead><tbody>
        {(['response', 'pickup', 'evacuation', 'ready'] as const).map(key => <tr key={key}><th>{layerLabel[key].replace('Mean ', '')}</th>
          <td>{format(cell[key]?.mean)}</td><td>{format(cell[key]?.median)}</td><td>{format(cell[key]?.p90)}</td><td>{format(cell[key]?.p95)}</td></tr>)}
      </tbody></table></div>
      <p className="muted">Times use trials delivered within the horizon. Aircraft-ready time includes refueling and may extend beyond the horizon.</p>
    </>}
  </>
}
