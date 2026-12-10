import { HIST_BINS, MISSION_TYPES, operationModel, PERSON_STATES, REASONS, SERIES, SERIES_POINTS } from './operation'
import type { OperationRun, Reason, SeriesKey } from './operation'
import { fleet } from './mission'
import { ROLES } from './scenario'
import type { Policy, Role, Scenario } from './scenario'
import { describe, histogramQuantile, meanInterval, quantile, wilson } from './statistics'

/** Fixed partition: results do not depend on how many workers run the chunks. */
export const OPERATION_CHUNK = 20

export type TrialRow = {
  trial: number; delivered: number; complete: number; completionTime: number | null; safeTime: number | null
  elapsed: number; sorties: number; termination: OperationRun['termination']; unresolved: number
  needMedical: number; needHigher: number; lowerCare: number; higherCare: number; sheltered: number
  rescued: number; refuels: number; padWait: number; abstractMoved: number
}

export function operationChunk(scenario: Scenario, policy: Policy, from: number, to: number, model = operationModel(scenario)) {
  const assets = fleet(scenario)
  const rows: TrialRow[] = []
  const series = new Int32Array((to - from) * SERIES_POINTS * SERIES.length)
  const safeHist = new Float64Array(HIST_BINS)
  const careHist = new Float64Array(HIST_BINS)
  const blocked = new Float64Array(REASONS.length)
  const states = new Float64Array(PERSON_STATES.length)
  const roles = ROLES.map(() => ({ busy: 0, available: 0 }))
  const missions = MISSION_TYPES.map(() => ({ count: 0, minutes: 0 }))
  const terminations = { complete: 0, horizon: 0, 'no-feasible-assignment': 0 }
  let siteSums: number[] = []
  let facilitySums: number[] = []
  let selected: OperationRun | undefined
  let accountingError = 0
  for (let trial = from; trial < to; trial++) {
    const run = model(policy, trial, trial === 0)
    if (trial === 0) selected = run
    accountingError += run.accountingError
    rows.push({ trial, delivered: run.delivered, complete: run.cumulative.complete, completionTime: run.completionTime, safeTime: run.safeTime,
      elapsed: run.elapsed, sorties: run.sorties, termination: run.termination, unresolved: run.unresolved,
      needMedical: run.cumulative.needMedical, needHigher: run.cumulative.needHigher, lowerCare: run.cumulative.lowerCare,
      higherCare: run.cumulative.higherCare, sheltered: run.cumulative.sheltered, rescued: run.cumulative.rescued, refuels: run.refuels,
      padWait: run.aircraft.reduce((sum, item) => sum + item.padWait, 0), abstractMoved: run.abstractMoved })
    terminations[run.termination]++
    series.set(run.series, (trial - from) * SERIES_POINTS * SERIES.length)
    for (let i = 0; i < HIST_BINS; i++) { safeHist[i] += run.safeHist[i]; careHist[i] += run.careHist[i] }
    run.blocked.forEach((value, i) => { blocked[i] += value })
    run.states.forEach((value, i) => { states[i] += value })
    run.aircraft.forEach((item, a) => {
      const role = roles[ROLES.indexOf(assets[a].role)]
      role.busy += item.busyMinutes
      role.available += run.elapsed
      item.missions.forEach((count, type) => { missions[type].count += count; missions[type].minutes += item.missionMinutes[type] })
    })
    if (!siteSums.length) siteSums = new Array<number>(run.sites.length * 6).fill(0)
    run.sites.forEach((site, i) => {
      siteSums[i * 6] += site.waiting; siteSums[i * 6 + 1] += site.reserved
      siteSums[i * 6 + 2] += site.inTransit; siteSums[i * 6 + 3] += site.delivered
      siteSums[i * 6 + 4] += run.service.within[i]; siteSums[i * 6 + 5] += run.service.minutes[i]
    })
    // Per facility: four slot peaks, four closing occupancies, mean queue, peak queue, closing queue.
    if (!facilitySums.length) facilitySums = new Array<number>(run.facilities.length * 11).fill(0)
    run.facilities.forEach((facility, f) => {
      const values = [...facility.peak, ...facility.occupancy, facility.meanQueue, facility.peakQueue, facility.pending]
      values.forEach((value, i) => { facilitySums[f * 11 + i] += value })
    })
  }
  return { policy, from, to, rows, series, safeHist, careHist, blocked, states, roles, missions, terminations, siteSums, facilitySums,
    selected, accountingError }
}
export type OperationChunk = ReturnType<typeof operationChunk>

export function mergeOperation(scenario: Scenario, parts: OperationChunk[]) {
  const chunks = [...parts].sort((a, b) => a.from - b.from)
  const rows = chunks.flatMap(chunk => chunk.rows)
  const trials = rows.length
  const selected = chunks[0].selected!
  const horizon = scenario.settings.horizon
  const add = (pick: (chunk: OperationChunk) => ArrayLike<number>) => {
    const sum = Array.from(pick(chunks[0]))
    for (const chunk of chunks.slice(1)) { const values = pick(chunk); for (let i = 0; i < sum.length; i++) sum[i] += values[i] }
    return sum
  }
  const mean = (pick: (row: TrialRow) => number) => rows.reduce((sum, row) => sum + pick(row), 0) / trials
  const completionTimes = rows.flatMap(row => row.completionTime ?? [])
  const safeTimes = rows.flatMap(row => row.safeTime ?? [])
  const completed = completionTimes.length
  const terminations = { complete: 0, horizon: 0, 'no-feasible-assignment': 0 }
  for (const chunk of chunks) for (const key of Object.keys(terminations) as (keyof typeof terminations)[]) terminations[key] += chunk.terminations[key]

  const bands = Object.fromEntries(SERIES.map(key => [key, { mean: [] as number[], p10: [] as number[], p90: [] as number[] }])) as
    Record<SeriesKey, { mean: number[]; p10: number[]; p90: number[] }>
  const column = new Float64Array(trials)
  for (let point = 0; point < SERIES_POINTS; point++) {
    SERIES.forEach((key, k) => {
      let n = 0, sum = 0
      for (const chunk of chunks) for (let t = 0; t < chunk.to - chunk.from; t++) {
        const value = chunk.series[(t * SERIES_POINTS + point) * SERIES.length + k]
        column[n++] = value
        sum += value
      }
      column.sort()
      bands[key].mean.push(sum / trials)
      bands[key].p10.push(quantile(column, .1)!)
      bands[key].p90.push(quantile(column, .9)!)
    })
  }
  const timing = (counts: number[]) => ({ counts, binMinutes: horizon / HIST_BINS,
    people: counts.reduce((a, b) => a + b, 0),
    median: histogramQuantile(counts, horizon / HIST_BINS, .5), p90: histogramQuantile(counts, horizon / HIST_BINS, .9),
    p95: histogramQuantile(counts, horizon / HIST_BINS, .95) })
  const siteSums = add(chunk => chunk.siteSums)
  const facilitySums = add(chunk => chunk.facilitySums)
  const blocked = add(chunk => chunk.blocked)
  const states = add(chunk => chunk.states)
  const total = selected.total

  return {
    policy: chunks[0].policy, selected, runs: rows, trials, completed, terminations,
    completionInterval: wilson(completed, trials),
    completion: describe(completionTimes), completionMeanInterval: meanInterval(completionTimes),
    safeCompleted: safeTimes.length, safeCompletion: describe(safeTimes),
    unresolved: describe(rows.map(row => row.unresolved))!,
    incomplete: describe(rows.map(row => total - row.complete))!,
    meanDelivered: mean(row => row.delivered), deliveredInterval: meanInterval(rows.map(row => row.delivered)),
    means: {
      total, rescued: mean(row => row.rescued), safe: mean(row => row.delivered), needMedical: mean(row => row.needMedical),
      needHigher: mean(row => row.needHigher), lowerCare: mean(row => row.lowerCare), higherCare: mean(row => row.higherCare),
      sheltered: mean(row => row.sheltered), complete: mean(row => row.complete), sorties: mean(row => row.sorties),
      refuels: mean(row => row.refuels), padWait: mean(row => row.padWait), abstractMoved: mean(row => row.abstractMoved),
    },
    states: PERSON_STATES.map((name, i) => ({ state: name, people: states[i] / trials })),
    roles: ROLES.map((role: Role, i) => {
      const busy = chunks.reduce((sum, chunk) => sum + chunk.roles[i].busy, 0)
      const available = chunks.reduce((sum, chunk) => sum + chunk.roles[i].available, 0)
      return { role, aircraft: fleet(scenario).filter(asset => asset.role === role).length, utilization: available ? busy / available : 0 }
    }),
    missions: MISSION_TYPES.map((type, i) => {
      const count = chunks.reduce((sum, chunk) => sum + chunk.missions[i].count, 0)
      const minutes = chunks.reduce((sum, chunk) => sum + chunk.missions[i].minutes, 0)
      return { type, perRun: count / trials, meanMinutes: count ? minutes / count : null }
    }),
    /** Mean person-hours spent with an unassigned or queued task, by recorded reason. */
    blocked: REASONS.map((reason: Reason, i) => ({ reason, personHours: blocked[i] / trials / 60 })),
    bands, safeTimes: timing(add(chunk => chunk.safeHist)), careTimes: timing(add(chunk => chunk.careHist)),
    siteMeans: selected.sites.map((site, i) => ({ ...site, waiting: siteSums[i * 6] / trials, reserved: siteSums[i * 6 + 1] / trials,
      inTransit: siteSums[i * 6 + 2] / trials, delivered: siteSums[i * 6 + 3] / trials,
      /** People received safe within the time threshold of their demand appearing, mean per trial. */
      within: siteSums[i * 6 + 4] / trials,
      /** Mean minutes from demand appearing to safety, over delivered people only. */
      safeMinutes: siteSums[i * 6 + 3] ? siteSums[i * 6 + 5] / siteSums[i * 6 + 3] : null })),
    facilities: selected.facilities.map((facility, f) => {
      const values = facilitySums.slice(f * 11, f * 11 + 11).map(value => value / trials)
      return { id: facility.id, name: facility.name, peak: values.slice(0, 4), occupancy: values.slice(4, 8),
        meanQueue: values[8], peakQueue: values[9], closingQueue: values[10] }
    }),
    accountingError: chunks.reduce((sum, chunk) => sum + chunk.accountingError, 0),
  }
}
export type OperationSummary = ReturnType<typeof mergeOperation>

export const chunkRanges = (total: number, size: number) =>
  Array.from({ length: Math.ceil(total / size) }, (_, i) => ({ from: i * size, to: Math.min(total, (i + 1) * size) }))

export function operationBatch(scenario: Scenario, policies: Policy[], count: number, progress: (fraction: number) => void = () => {}) {
  const model = operationModel(scenario)
  const ranges = chunkRanges(count, OPERATION_CHUNK)
  return policies.map((policy, index) => mergeOperation(scenario, ranges.map(({ from, to }, i) => {
    const chunk = operationChunk(scenario, policy, from, to, model)
    progress((index * ranges.length + i + 1) / (policies.length * ranges.length))
    return chunk
  })))
}
