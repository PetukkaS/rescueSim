import type { OperationRun, Segment } from './operation'
import type { Point } from './scenario'

function latest<T>(items: readonly T[], time: number, at: (item: T) => number) {
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (at(items[mid]) <= time) lo = mid + 1
    else hi = mid
  }
  return items[lo - 1]
}

/** Index of the last move that has started by `time`, or -1. */
function latestIndex(moves: readonly { start: number }[], time: number) {
  let lo = 0, hi = moves.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (moves[mid].start <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

export function interpolate(from: Point, to: Point, fraction: number): Point {
  if (fraction <= 0) return from
  if (fraction >= 1) return to
  const rad = Math.PI / 180
  const cartesian = (point: Point) => {
    const lat = point.lat * rad, lon = point.lon * rad
    return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
  }
  const a = cartesian(from), b = cartesian(to)
  const angle = Math.atan2(Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]),
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
  if (angle < 1e-10) return from
  const x = Math.sin((1 - fraction) * angle), y = Math.sin(fraction * angle)
  const [u, v, w] = a.map((value, i) => value * x + b[i] * y)
  return { lat: Math.atan2(w, Math.hypot(u, v)) / rad, lon: Math.atan2(v, u) / rad }
}

const missionEnds = new WeakMap<Segment[], Record<Segment['task'], number[]>>()
/** Delivery times per mission type of one aircraft, computed once so a frame does not rescan its history. */
function endsOf(segments: Segment[]) {
  let ends = missionEnds.get(segments)
  if (!ends) {
    missionEnds.set(segments, ends = { primary: [], medical: [], shelter: [] })
    for (const segment of segments) if (segment.state === 'unloading') ends[segment.task].push(segment.end)
  }
  return ends
}
const countUntil = (times: number[], time: number) => {
  let lo = 0, hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (times[mid] <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function traceFrame(run: OperationRun, time: number) {
  const trace = run.trace!
  const aircraft = trace.aircraft.map(item => {
    const step = latest(item.segments, time, segment => segment.start)
    if (!step || time >= step.end) {
      const { lat, lon } = step?.to ?? item.origin
      return { id: item.id, lat, lon, state: 'available' as const, load: 0, fuel: step?.fuelEnd ?? 1 }
    }
    const progress = (time - step.start) / (step.end - step.start)
    const point = step.flight ? interpolate(step.from, step.to, progress) : step.from
    const fuel = step.state === 'refueling' ? step.fuelStart : step.fuelStart + progress * (step.fuelEnd - step.fuelStart)
    return { id: item.id, lat: point.lat, lon: point.lon, state: step.state, load: step.load, fuel,
      task: step.task, siteId: step.siteId, destinationId: step.destinationId }
  })
  const sites = trace.sites.map(item => latest(item.snapshots, time, snapshot => snapshot.time)!)
  const delivered = latest(trace.deliveries, time, event => event.time)!.delivered
  const at = <T extends { time: number }>(items: readonly T[]) => latest(items, time, item => item.time)
  const facilities = trace.facilities.map(item => ({ id: item.id, name: item.name, ...at(item.snapshots)! }))
  const series = at(trace.series)?.values
  const states = at(trace.states)?.values
  const blocked = at(trace.blocked)?.people
  // Moves are recorded in start order and last equally long, so the active ones are contiguous.
  const abstract: typeof trace.abstract = []
  for (let i = latestIndex(trace.abstract, time); i >= 0 && time < trace.abstract[i].end; i--) abstract.push(trace.abstract[i])
  // Active missions are drawn from origin to destination; completed ones are counted from recorded segments.
  const active: { id: string; task: Segment['task']; from: Point; to: Point }[] = []
  const completed = { primary: 0, medical: 0, shelter: 0 }
  for (const item of trace.aircraft) {
    const ends = endsOf(item.segments)
    for (const task of ['primary', 'medical', 'shelter'] as const) completed[task] += countUntil(ends[task], time)
    const current = latest(item.segments, time, segment => segment.start)
    if (!current || time >= current.end || current.returning) continue
    active.push({ id: item.id, task: current.task, from: current.pickupPoint, to: current.dropPoint })
  }
  return { time, sampled: trace.sampled, truncatedAt: trace.truncatedAt, aircraft, sites, delivered, facilities, series, states, blocked, abstract, active, completed }
}
