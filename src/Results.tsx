import { cellAt, TIMES } from './model/coverage'
import type { CoverageLayer } from './model/coverage'
import type { Scenario } from './model/scenario'
import { wilson } from './model/statistics'
import type { Result } from './simulation.worker'
import { Select } from './Fields'
import { format, layerLabel, mapStatus, percent, ramp } from './ui'

type Grid = Extract<Result, { mode: 'coverage' }>['policies'][number]
const targetLabel = { reception: 'safe reception', care1: 'lower-level medical care', care2: 'higher-level medical care' }

export function CoverageResults({ grid, scenario, cellIndex, metric, setMetric }: {
  grid: Grid; scenario: Scenario; cellIndex: number | null; metric: CoverageLayer; setMetric: (metric: CoverageLayer) => void
}) {
  const { coverageMethod: method, coverageTarget, threshold, horizon } = scenario.settings
  const stats = grid.summary
  const cell = cellIndex !== null && cellIndex < grid.side ** 2 ? cellAt(grid, cellIndex) : undefined
  const baseline = method !== 'dispatch'
  const destination = baseline ? 'the drawn target base' : targetLabel[coverageTarget]
  const probability = metric === 'probability' || metric === 'within'
  const layers: CoverageLayer[] = method === 'thesis-script' ? ['evacuation', 'probability', 'within', 'feasible'] :
    baseline ? ['response', 'evacuation', 'probability', 'within', 'feasible'] : ['response', 'pickup', 'evacuation', 'ready', 'probability', 'within', 'feasible']
  const legend: [string, string][] = metric === 'feasible' ? [[ramp[3], 'Route exists']] :
    (probability ? ['>0 to <⅙', '⅙ to <⅓', '⅓ to <½', '½ to <⅔', '⅔ to <⅚', '⅚ to 1'] : ['<15', '15–<30', '30–<60', '60–<120', '120–<240', '≥240'])
      .map((label, i) => [ramp[i], label])
  const interval = wilson(stats.completed, stats.trials)
  const label = (key: CoverageLayer) => key === 'within' ? 'Probability within ' + threshold + ' min' :
    key === 'evacuation' && method === 'thesis-script' ? 'Mean total rescue time' : layerLabel[key]
  return <>
    <p className="scope">Hypothetical single missions to {destination}: one helicopter per grid cell, no competing demand, capacity or queues.</p>
    <div className="tiles">
      <div className="stat"><strong>{percent(stats.completed / stats.trials)}</strong><span>{baseline ? 'Draws routable' : 'Trials delivered by ' + horizon + ' min'}</span></div>
      <div className="stat"><strong>{percent(stats.within / stats.trials)}</strong><span>Delivered within {threshold} min</span></div>
      <div className="stat"><strong>{format(stats.response)}</strong><span>Mean response, min*</span></div>
      <div className="stat"><strong>{format(stats.evacuation)}</strong><span>Mean {method === 'thesis-script' ? 'total' : 'to destination'}, min*</span></div>
    </div>
    <p className="muted">*Conditional on successful missions. n = {stats.trials.toLocaleString('en-US')} cell trials; {stats.feasibleCells.toLocaleString('en-US')} of {(grid.side ** 2).toLocaleString('en-US')} cells have a route.
      {' '}{stats.noRoute.toLocaleString('en-US')} trials had no route and {stats.horizon.toLocaleString('en-US')} passed the horizon. Pooled completion 95 % interval {percent(interval.low)}–{percent(interval.high)} (sampling error only; cells weighted equally).</p>
    <Select label="Map layer" value={layers.includes(metric) ? metric : 'evacuation'} onChange={setMetric}
      options={Object.fromEntries(layers.map(key => [key, label(key)])) as Record<CoverageLayer, string>} />
    <div className="legend" aria-label="Coverage legend">
      <strong>{metric === 'feasible' ? 'Mission feasibility' : probability ? 'Share of trials' : 'Minutes from dispatch'}</strong>
      {legend.map(([color, name]) => <span key={name}><i style={{ background: color }} />{name}</span>)}
      <span><i style={{ background: mapStatus.failure }} />{metric === 'feasible' ? 'No route' : metric === 'within' ? 'None within threshold' : 'None delivered'}</span>
    </div>
    <h3>Cell inspection</h3>
    {!cell ? <p className="muted">Select a cell on the map to inspect its trials.</p> : <>
      <p className="muted">{format((cell.bounds.south + cell.bounds.north) / 2, 4)}°, {format((cell.bounds.west + cell.bounds.east) / 2, 4)}°</p>
      <p>{cell.completed}/{cell.trials} delivered · {cell.noRoute} no route · {cell.horizon} past horizon · {cell.within} within {threshold} min</p>
      <div className="table-scroll"><table><thead><tr><th>Minutes</th><th>Mean</th><th>P50</th><th>P90</th><th>P95</th></tr></thead><tbody>
        {TIMES.map(key => <tr key={key}><th>{label(key).replace('Mean ', '')}</th>
          <td>{format(cell[key]?.mean)}</td><td>{format(cell[key]?.median)}</td><td>{format(cell[key]?.p90)}</td><td>{format(cell[key]?.p95)}</td></tr>)}
      </tbody></table></div>
      <p className="muted">Times use delivered trials. Aircraft-ready includes landing and refuelling and may extend beyond the horizon.</p>
    </>}
  </>
}
