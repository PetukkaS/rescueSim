/**
 * Resilience of a rescue system to a disaster, from one run: how the backlog of people who have appeared but not yet been delivered
 * builds and clears. All measures use persons delivered by direct or onward trips; persons in transit or waiting are in the backlog.
 */
import type { RunResult } from '../multimodal/engine'

export interface Resilience {
  peakBacklog: number; peakAtMinute: number
  /** Persons waiting, integrated over time, in person-hours. */
  backlogPersonHours: number
  deliveredShare: number
  /** Minutes after the first appearance until 50% and 90% of all persons were delivered; null when never reached. */
  minutesTo50: number | null; minutesTo90: number | null
  /** First minute after the peak at which the backlog fell to 10% of the peak or below; null when it never did. */
  clearedAt: number | null
  /** Persons delivered in each hour (hourly throughput), index 0 is the first hour of the run. */
  hourlyDelivered: number[]
  /** Cumulative delivered and appeared at the end of each hour. */
  deliveredCum: number[]; appearedCum: number[]
}

export function resilience(r: RunResult, stepMinutes = 60): Resilience {
  const steps = Math.ceil(r.horizon / stepMinutes)
  const appeared = new Float64Array(steps + 1), delivered = new Float64Array(steps + 1)
  for (const o of r.outcomes) { const k = Math.min(steps, Math.ceil(o.minute / stepMinutes)); appeared[k] += o.people }
  for (const t of r.trips) if (t.kind !== 'to-transfer' && t.completedAt <= r.horizon) delivered[Math.min(steps, Math.ceil(t.completedAt / stepMinutes))] += t.persons
  const appearedCum: number[] = [], deliveredCum: number[] = [], hourly: number[] = []
  let a = 0, d = 0, peak = 0, peakAt = 0, area = 0
  const backlog: number[] = []
  a = appeared[0]; d = delivered[0]
  for (let k = 1; k <= steps; k++) {
    a += appeared[k]; d += delivered[k]
    appearedCum.push(a); deliveredCum.push(d); hourly.push(delivered[k])
    const b = a - d
    backlog.push(b); area += b * stepMinutes / 60
    if (b > peak) { peak = b; peakAt = k * stepMinutes }
  }
  const total = r.totals.people
  const firstAppear = r.outcomes.length ? Math.min(...r.outcomes.map(o => o.minute)) : 0
  const reach = (share: number) => { const k = deliveredCum.findIndex(x => total > 0 && x >= share * total); return k < 0 ? null : (k + 1) * stepMinutes - firstAppear }
  let cleared: number | null = null
  for (let k = Math.round(peakAt / stepMinutes); k < backlog.length; k++) if (backlog[k] <= .1 * peak) { cleared = (k + 1) * stepMinutes; break }
  return { peakBacklog: peak, peakAtMinute: peakAt, backlogPersonHours: area, deliveredShare: total ? r.totals.delivered / total : 1, minutesTo50: reach(.5), minutesTo90: reach(.9), clearedAt: peak > 0 ? cleared : 0,
    hourlyDelivered: hourly, deliveredCum, appearedCum }
}
