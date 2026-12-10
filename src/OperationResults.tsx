import { useState } from 'react'
import type { ReactNode } from 'react'
import { BarList, Histogram, LineChart } from './Charts'
import { Segmented } from './Fields'
import type { OperationSummary } from './model/batch'
import { SERIES_POINTS } from './model/operation'
import type { SeriesKey } from './model/operation'
import { hasMedicalDemand } from './model/scenario'
import type { Scenario } from './model/scenario'
import { roleLabel } from './Setup'
import { count, format, percent, reasonLabel, stateLabel } from './ui'

export type Section = 'summary' | 'service' | 'study' | 'charts' | 'resources' | 'run'

export default function OperationResults({ batch, scenario, time, section, setSection, service, study }: {
  batch: OperationSummary; scenario: Scenario; time: number; section: Section; setSection: (section: Section) => void
  service: ReactNode; study: ReactNode
}) {
  const { horizon } = scenario.settings
  return <>
    <div className="section-tabs"><Segmented label="Result section" value={section} onChange={setSection}
      options={[['summary', 'Outcome'], ['service', 'Reach vs service'], ['study', 'Fleets'], ['charts', 'Over time'], ['resources', 'Resources'], ['run', 'Trial 1']]} /></div>
    {section === 'service' && service}
    {/* Kept mounted so a running comparison survives looking at other sections. */}
    <div className="study-pane" hidden={section !== 'study'}>{study}</div>
    {section === 'summary' && <Summary batch={batch} scenario={scenario} />}
    {section === 'charts' && <Charts batch={batch} horizon={horizon} time={time} />}
    {section === 'resources' && <Resources batch={batch} />}
    {section === 'run' && <Run batch={batch} />}
  </>
}

const interval = (value: { low: number; high: number } | null, digits = 1) => value ? format(value.low, digits) + '–' + format(value.high, digits) : '—'

function Summary({ batch, scenario }: { batch: OperationSummary; scenario: Scenario }) {
  const { means, trials } = batch
  const medical = hasMedicalDemand(scenario)
  const funnel: [string, number][] = [
    ['Rescued from immediate danger', means.rescued], ['Received at a safe location', means.safe],
    ...(medical ? [['Require medical care', means.needMedical], ['Reached lower-level care', means.lowerCare], ['Require higher-level care', means.needHigher],
      ['Reached higher-level care', means.higherCare]] as [string, number][] : []),
    ...(scenario.medical.shelterMove !== 'none' || means.sheltered ? [['Sheltered', means.sheltered]] as [string, number][] : []),
    ['Completed their required pathway', means.complete],
  ]
  const stuck = (names: string[]) => batch.states.filter(item => names.includes(item.state)).reduce((sum, item) => sum + item.people, 0)
  return <>
    <div className="tiles">
      <div className="stat"><strong>{percent(batch.completed / trials)}</strong><span>Operations fully completed</span></div>
      <div className="stat"><strong>{format(batch.completion?.mean)}</strong><span>Mean completion, min*</span></div>
    </div>
    <p className="muted">{batch.completed}/{trials} trials · 95 % interval {percent(batch.completionInterval.low)}–{percent(batch.completionInterval.high)} · everyone safe in {batch.safeCompleted}/{trials}.</p>
    <p className="scope">Completion: every person is {scenario.medical.shelterMove === 'none' ? 'at a safe reception site' : 'sheltered'}{medical && ' or, for medical cases, has finished the lower-level care period without escalation or has been admitted to higher-level care'} by the horizon.</p>

    <h3>People, mean per run of {count(means.total)}</h3>
    <BarList title="Pathway stages reached" unit="people (cumulative)" max={Math.max(1, means.total)} rows={funnel.map(([label, value]) => ({ label, value }))} />
    <div className="table-scroll"><table><tbody>
      <tr><th>Awaiting primary rescue at the horizon</th><td>{format(stuck(['waiting', 'assigned']))}</td></tr>
      <tr><th>Awaiting medical transfer at the horizon</th><td>{format(stuck(['awaitingMedicalTransfer', 'awaitingAdvancedTransfer', 'assignedTransfer']))}</td></tr>
      <tr><th>Not received safely (mean · P90)</th><td>{format(batch.unresolved.mean)} · {format(batch.unresolved.p90)}</td></tr>
      <tr><th>Pathway incomplete (mean · P90)</th><td>{format(batch.incomplete.mean)} · {format(batch.incomplete.p90)}</td></tr>
    </tbody></table></div>

    <h3>Times</h3>
    <div className="table-scroll"><table><thead><tr><th>Minutes</th><th>n</th><th>Mean</th><th>P50</th><th>P90</th><th>P95</th></tr></thead><tbody>
      <tr><th>Operation complete*</th><td>{batch.completed}</td><td>{format(batch.completion?.mean)}</td><td>{format(batch.completion?.median)}</td><td>{format(batch.completion?.p90)}</td><td>{format(batch.completion?.p95)}</td></tr>
      <tr><th>Everyone safe*</th><td>{batch.safeCompleted}</td><td>{format(batch.safeCompletion?.mean)}</td><td>{format(batch.safeCompletion?.median)}</td><td>{format(batch.safeCompletion?.p90)}</td><td>{format(batch.safeCompletion?.p95)}</td></tr>
      <tr><th>Person to safety†</th><td>{count(batch.safeTimes.people)}</td><td>—</td><td>{format(batch.safeTimes.median)}</td><td>{format(batch.safeTimes.p90)}</td><td>{format(batch.safeTimes.p95)}</td></tr>
      {medical && <tr><th>Patient to required care†</th><td>{count(batch.careTimes.people)}</td><td>—</td><td>{format(batch.careTimes.median)}</td><td>{format(batch.careTimes.p90)}</td><td>{format(batch.careTimes.p95)}</td></tr>}
    </tbody></table></div>
    <p className="muted">*Successful trials only. 95 % interval of mean completion: {interval(batch.completionMeanInterval)} min.
      †Only people who reached that stage, pooled over trials, to a resolution of {format(batch.safeTimes.binMinutes)} min.
      {medical && ' Required care is reached on admission to higher-level care, or for lower-level patients when the care period ends without escalation. These are model times, not clinical predictions.'}</p>
    <p className="muted">Terminations: {batch.terminations.complete} complete · {batch.terminations.horizon} horizon · {batch.terminations['no-feasible-assignment']} nothing further feasible. A run can be complete and still stop at the horizon with aircraft returning.</p>
  </>
}

function Charts({ batch, horizon, time }: { batch: OperationSummary; horizon: number; time: number }) {
  const [spread, setSpread] = useState(true)
  const x = Array.from({ length: SERIES_POINTS }, (_, i) => i * horizon / (SERIES_POINTS - 1))
  const line = (name: string, key: SeriesKey) => ({ name, values: batch.bands[key].mean,
    ...(spread ? { low: batch.bands[key].p10, high: batch.bands[key].p90 } : {}) })
  const note = 'Mean of ' + batch.trials + ' trials' + (spread ? ', shading P10–P90' : '')
  return <>
    <label className="check"><input type="checkbox" checked={spread} onChange={event => setSpread(event.target.checked)} />Show P10–P90 spread across trials</label>
    <LineChart title="Cumulative rescue" unit="people" x={x} cursor={time} note={note} series={[line('Rescued', 'rescued'), line('Safe', 'safe'), line('Complete', 'complete')]} />
    <LineChart title="Cumulative arrivals at medical care" unit="people" x={x} cursor={time} note={note} series={[line('Lower level', 'lowerCare'), line('Higher level', 'higherCare')]} />
    <LineChart title="Transport demand" unit="people waiting" x={x} cursor={time} note={note} series={[line('Primary rescue', 'awaitingRescue'), line('Medical transfer', 'awaitingTransfer')]} />
    <LineChart title="Medical occupancy" unit="places in use" x={x} cursor={time} note={note} series={[line('Lower level', 'lowerOccupancy'), line('Higher level', 'higherOccupancy')]} />
    <Histogram title="Time to safe reception" counts={batch.safeTimes.counts} binMinutes={batch.safeTimes.binMinutes} trials={batch.trials} />
    <Histogram title="Time to required medical care" counts={batch.careTimes.counts} binMinutes={batch.careTimes.binMinutes} trials={batch.trials} />
  </>
}

function Resources({ batch }: { batch: OperationSummary }) {
  const names = { primary: 'Primary rescue', medical: 'Medical transfer', shelter: 'Shelter transfer' }
  const busiest = [...batch.facilities].sort((a, b) => b.meanQueue - a.meanQueue || (a.id < b.id ? -1 : 1)).slice(0, 12)
  return <>
    <BarList title="Aircraft utilization by role" unit="share of run time busy" max={1}
      rows={batch.roles.filter(role => role.aircraft).map(role => ({ label: roleLabel[role.role] + ' (' + role.aircraft + ')', value: role.utilization, text: percent(role.utilization) }))} />
    <h3>Transport sorties per run</h3>
    <div className="table-scroll"><table><thead><tr><th>Type</th><th>Back and refuelled</th><th>Mean min</th></tr></thead><tbody>
      {batch.missions.map(item => <tr key={item.type}><th>{names[item.type]}</th><td>{format(item.perRun)}</td><td>{format(item.meanMinutes)}</td></tr>)}
      <tr><th>Abstract moves (people)</th><td>{format(batch.means.abstractMoved)}</td><td>not flown</td></tr>
    </tbody></table></div>
    <p className="muted">Counted and timed from dispatch to the end of turnaround; playback counts deliveries instead.</p>
    <p className="muted">{format(batch.means.sorties)} sorties · {format(batch.means.refuels)} refuels · {format(batch.means.padWait)} aircraft-minutes holding for a landing place per run.</p>
    <BarList title="Why tasks waited" unit="person-hours per run" rows={batch.blocked.filter(item => item.personHours > .005).map(item => ({ label: reasonLabel[item.reason], value: item.personHours }))} />
    {batch.blocked.every(item => item.personHours <= .005) && <p className="muted">No recorded waiting.</p>}
    <h3>Facility occupancy and queues</h3>
    {!busiest.length ? <p className="muted">No receiving facilities.</p> : <div className="table-scroll"><table>
      <thead><tr><th>Facility</th><th title="Mean of per-run peaks: reception / shelter / lower care / higher care">Peak R/S/L/H</th><th>Mean queue</th><th>Peak queue</th></tr></thead>
      <tbody>{busiest.map(item => <tr key={item.id}><th>{item.name}</th><td>{item.peak.map(value => format(value, 0)).join('/')}</td><td>{format(item.meanQueue)}</td><td>{format(item.peakQueue)}</td></tr>)}</tbody>
    </table></div>}
    <p className="muted">Queues count people awaiting triage or onward transport at a facility, averaged over the horizon. Up to 12 facilities with the longest queues.</p>
  </>
}

function Run({ batch }: { batch: OperationSummary }) {
  const run = batch.selected
  const termination = { complete: 'All pathways complete', horizon: 'Horizon reached', 'no-feasible-assignment': 'Nothing further feasible' }
  return <>
    <div className="stat"><strong>{run.delivered} / {run.total}</strong><span>People received safely by run end</span></div>
    <p className="muted">{termination[run.termination]} · {run.total - run.cumulative.complete} pathways incomplete · {run.sorties} sorties · {format(run.elapsed)} min elapsed
      {run.activeAircraft > 0 ? ' · ' + run.activeAircraft + ' aircraft still active' : ''}</p>
    <h3>Person states at the horizon</h3>
    <p className="muted">Includes discharges after the operation ended, so it can differ from the last playback frame.</p>
    <div className="table-scroll"><table><tbody>{run.states.map((value, i) => value > 0 && <tr key={i}><th>{stateLabel[batch.states[i].state]}</th><td>{value}</td></tr>)}</tbody></table></div>
    <h3>Aircraft</h3>
    <div className="table-scroll"><table><thead><tr><th>Aircraft</th><th>Role</th><th>P/M/S</th><th>Busy</th></tr></thead>
      <tbody>{run.aircraft.slice(0, 100).map(item => <tr key={item.id}><th>{item.id}</th><td>{roleLabel[item.role]}</td><td>{item.missions.join('/')}</td><td>{percent(item.utilization)}</td></tr>)}</tbody></table></div>
    <h3>Rescue origins</h3>
    <div className="table-scroll"><table><thead><tr><th>Origin</th><th>Waiting</th><th>Assigned</th><th>Aboard</th><th>Safe</th></tr></thead>
      <tbody>{run.sites.slice(0, 100).map(site => <tr key={site.id}><th>{site.name}</th><td>{site.waiting}</td><td>{site.reserved}</td><td>{site.inTransit}</td><td>{site.delivered}</td></tr>)}</tbody></table></div>
  </>
}
