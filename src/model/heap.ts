/** Binary min-heap ordered by (time, rank, order). The three keys are unique per queued event. */
export type Event<T> = { time: number; rank: number; order: number; data: T }

const before = <T>(a: Event<T>, b: Event<T>) =>
  a.time < b.time || (a.time === b.time && (a.rank < b.rank || (a.rank === b.rank && a.order < b.order)))

export class EventQueue<T> {
  private items: Event<T>[] = []
  get next() { return this.items[0] }
  push(event: Event<T>) {
    const items = this.items
    let i = items.push(event) - 1
    while (i) {
      const parent = (i - 1) >> 1
      if (!before(event, items[parent])) break
      items[i] = items[parent]
      i = parent
    }
    items[i] = event
  }
  pop() {
    const items = this.items
    const first = items[0]
    const last = items.pop()!
    if (items.length) {
      let i = 0
      for (;;) {
        let child = 2 * i + 1
        if (child >= items.length) break
        if (child + 1 < items.length && before(items[child + 1], items[child])) child++
        if (!before(items[child], last)) break
        items[i] = items[child]
        i = child
      }
      items[i] = last
    }
    return first
  }
}
