/** Statistical summary of replicated runs, with intervals and the censoring disclosure. Shared by the mission, operations and planning views. */
import type { Estimate, Summary } from '../model/regional/analysis'
import { fmt, Histogram, Bars } from '../ui/Plot'
import { LineChart } from '../ui/Plot'

export const est = (e: Estimate, d = 1, scale = 1, suffix = '') => e.value === null ? 'not reached' :
  fmt(e.value * scale, d) + suffix + (e.low !== null && e.high !== null ? ' (' + fmt(e.low * scale, d) + '–' + fmt(e.high * scale, d) + ')' : '')
export const pct = (e: Estimate) => est(e, 1, 100, '%')

export function SummaryTable({ summaries, labels }: { summaries: Summary[]; labels: string[] }) {
  const row = (name: string, f: (s: Summary) => string, note?: string) => <tr key={name}><th title={note}>{name}</th>{summaries.map((s, i) => <td key={i}>{f(s)}</td>)}</tr>
  return <div className="table-scroll"><table className="compare">
    <thead><tr><th>Measure</th>{labels.map(l => <th key={l}>{l}</th>)}</tr></thead>
    <tbody>
      {row('Replications', s => String(s.runs))}
      {row('Incidents per run', s => est(s.incidents))}
      {row('Persons served share', s => pct({ value: s.unmetShare.value === null ? null : 1 - s.unmetShare.value, low: s.unmetShare.high === null ? null : 1 - s.unmetShare.high, high: s.unmetShare.low === null ? null : 1 - s.unmetShare.low, n: s.unmetShare.n }), 'Persons delivered or set down safely, over all persons in incidents that appeared')}
      {row('Unmet demand', s => pct(s.unmetShare), 'Persons not rescued by the end of the run or by their deadline')}
      {row('Incidents rejected', s => est(s.rejected, 2))}
      {row('Median response, min', s => est(s.response.median), 'Kaplan-Meier over all incidents, censored at the horizon')}
      {row('90th percentile response, min', s => est(s.response.p90))}
      {row('95th percentile response, min', s => est(s.response.p95))}
      {row('Share unanswered at the horizon', s => fmt(s.response.censoredShare * 100, 1) + '%')}
      {row('Median wait for assignment, min', s => est(s.wait.median))}
      {row('Median completion, min', s => est(s.completion.median))}
      {row('Median mission duration, min', s => fmt(s.missionMinutes.median), 'Over missions that finished before the horizon')}
      {row('Aircraft utilization', s => pct(s.utilization), 'Mission time over serviceable time')}
      {row('Aircraft unavailable', s => pct(s.unavailability))}
      {row('Flight hours per run', s => est(s.flightHours))}
      {row('Fuel burned per run, kg', s => est(s.fuelKg, 0))}
      {row('Mean waiting incidents', s => est(s.meanQueue, 2))}
      {row('Peak waiting incidents', s => est(s.maxQueue, 1))}
      {row('Coverage gap (time-weighted)', s => pct(s.coverageGap), 'Share of demand-weighted points that no idle aircraft could reach in the response threshold')}
      {summaries[0]?.serviceLevel.map((_, k) => row('Responded within ' + summaries[0].serviceLevel[k].minutes + ' min', s => pct(s.serviceLevel[k].share)))}
      {row('Aborted sorties per run', s => est(s.aborts, 2))}
      {row('Multi-pickup sorties per run', s => est(s.multiPickups, 2))}
    </tbody></table></div>
}

export function SummaryNotes({ summary }: { summary: Summary }) {
  return <>
    <p className="muted">Intervals are 95 % percentile intervals from a bootstrap over replications. Response and wait times use all incidents, with those unanswered at the horizon counted as censored
      ({fmt(summary.response.censoredShare * 100, 1)}% of incidents); a quantile marked “not reached” lies beyond the observed range. Answered-only median response was {fmt(summary.response.answeredOnly.median)} min, which is biased low when incidents are censored.</p>
    {summary.serviceLevel.some(s => s.indeterminate > 0) && <p className="muted">Service-level shares exclude incidents that appeared too late in the run to be judged against the threshold (up to {fmt(Math.max(...summary.serviceLevel.map(s => s.indeterminate)), 1)} per run).</p>}
  </>
}

export function SummaryCharts({ summary, horizon }: { summary: Summary; horizon: number }) {
  const hours = (x: number) => fmt(x / 60, 0)
  return <>
    <LineChart title="Fleet state" xLabel="hours" yLabel="aircraft" formatX={hours} series={[
      { name: 'Idle', points: summary.series.map(s => [s.minute, s.idle]) }, { name: 'On mission', points: summary.series.map(s => [s.minute, s.busy]) }, { name: 'Unavailable', points: summary.series.map(s => [s.minute, s.down]) }]} />
    <LineChart title="Waiting incidents" xLabel="hours" yLabel="incidents" formatX={hours} series={[{ name: 'Mean waiting', points: summary.series.map(s => [s.minute, s.waitingIncidents]) }]} />
    <LineChart title="Coverage by idle aircraft" xLabel="hours" yLabel="share" yMax={1} formatX={hours} series={[{ name: 'Covered', points: summary.series.map(s => [s.minute, s.covered]) }]} caption={'threshold in scenario · horizon ' + fmt(horizon / 60, 0) + ' h'} />
  </>
}

export function AircraftBars({ summary }: { summary: Summary }) {
  return <><h4>Utilization by aircraft</h4><Bars rows={summary.aircraft.map(a => ({ label: a.id + ' · ' + a.type, value: a.utilization * 100, note: '(' + fmt(a.flightHours, 1) + ' h flown)' }))} format={v => fmt(v, 0) + '%'} max={100} /></>
}
export { Histogram }
