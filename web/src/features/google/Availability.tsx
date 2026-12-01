// When the guests of a new event are free, read with the week it shows
// (invite.ts useBusy): whether each is free at the event's time, the colour
// each has on the grid, and Find a time, the next moment everyone is free for
// as long as the event lasts (slots.ts).
import type { Free } from "./Guests"
import { type Busy, askBusy, hueOf } from "./invite"
import { findSlot, isBusy } from "./slots"

const QUARTER = 15 * 60_000
const LOOK_DAYS = 14

/** Whether a person is free from `start` to `end`, as `busy` says. */
export function freeOf(busy: Busy | null, email: string, start: number, end: number): Free | undefined {
  const c = busy?.byEmail[email.toLowerCase()]
  if (!c) return undefined
  if (c.error) return "unknown"
  return isBusy(c.busy, start, end) ? "busy" : "free"
}

/** A guest's colour on the grid: the same hue as their initials, brighter. */
export const laneColor = (email: string) => `hsl(${hueOf(email.toLowerCase())} 70% 58%)`

/**
 * The next start when everyone (you too) is free for `length`: from the event
 * on, or after it when it is free already (so pressing again goes on to the
 * next). Null when none is free in the next two weeks.
 */
export async function findTime(emails: string[], start: number, length: number): Promise<number | null> {
  const from = Math.max(Date.now(), start)
  const all = await askBusy(emails, from, from + LOOK_DAYS * 86_400_000)
  const lists = Object.values(all.byEmail).filter(c => !c.error).map(c => c.busy)
  const isFreeNow = start >= Date.now() && !lists.some(l => isBusy(l, start, start + length))
  return findSlot(lists, isFreeNow ? start + QUARTER : from, length)
}
