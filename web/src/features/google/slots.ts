// Find a time: the first moment everyone is free for as long as the event
// lasts, in working hours (9:00 to 19:00, Monday to Friday), from a time on.
// Pure: the busy times come from Google (/api/calendar/busy).

export type Interval = { start: number; end: number }

const STEP = 15 * 60_000
export const WORK = { from: 9, to: 19 } // hours of the working day

/** True when something in `busy` overlaps the time from `start` to `end` (ends touching do not). */
export const isBusy = (busy: Interval[], start: number, end: number) => busy.some(b => b.start < end && b.end > start)

/** The first start, a quarter of an hour apart, when no one in `lists` is busy; null in none of the next `days` days. */
export function findSlot(lists: Interval[][], from: number, length: number, o: { now?: number; days?: number } = {}): number | null {
  const now = o.now ?? Date.now()
  let t = Math.ceil(Math.max(from, now) / STEP) * STEP
  const until = t + (o.days ?? 14) * 86_400_000
  while (t < until) {
    const d = new Date(t)
    const dayFrom = new Date(d.getFullYear(), d.getMonth(), d.getDate(), WORK.from).getTime()
    const dayTo = new Date(d.getFullYear(), d.getMonth(), d.getDate(), WORK.to).getTime()
    const isWeekend = d.getDay() === 0 || d.getDay() === 6
    if (isWeekend || t + length > dayTo) {
      t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, WORK.from).getTime()
      continue
    }
    if (t < dayFrom) {
      t = dayFrom
      continue
    }
    // Busy: on to the end of whatever is in the way.
    const blocking = lists.flat().filter(b => b.start < t + length && b.end > t)
    if (!blocking.length) return t
    t = Math.ceil(Math.max(...blocking.map(b => b.end)) / STEP) * STEP
  }
  return null
}
