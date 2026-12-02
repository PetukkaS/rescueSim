import type { OperationRun } from './operation'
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
    return { id: item.id, lat: point.lat, lon: point.lon, state: step.state, load: step.load, fuel }
  })
  const sites = trace.sites.map(item => latest(item.snapshots, time, snapshot => snapshot.time)!)
  const delivered = latest(trace.deliveries, time, event => event.time)!.delivered
  return { aircraft, sites, delivered }
}
