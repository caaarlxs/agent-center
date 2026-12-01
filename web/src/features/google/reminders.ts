// A meeting about to start, told 10 minutes before and again 1 minute before:
// a note on the board with Join (its Meet) or Open, and a notification of
// the Mac when you are in another window. The next two hours of the calendar
// are read every two minutes while Google is connected; each reminder is told
// once, whatever number of board pages are open (the ones told are kept in
// this browser for a day). Setup turns them off.
import { get } from "@/lib/api"
import { toast } from "@/lib/notify"
import { load, keep, persistedStore } from "@/lib/store"
import { canNotify, showNotice, sound } from "@/features/alerts/prefs"
import { chime } from "@/features/alerts/chime"
import { type Ev, type Reminder, LATE_MS, dueReminders } from "./meeting-times"

export const meetingReminders = persistedStore<"on" | "off">("meetingReminders", "on")

const KEPT_MS = 86_400_000
const AHEAD_MS = 2 * 3600_000
const READ_EVERY = 120_000
const CHECK_EVERY = 15_000

// The reminders told, shared by every page of the board in this browser.
const TOLD = "meetingsTold"
const toldNow = () => Object.fromEntries(Object.entries(load<Record<string, number>>(TOLD, {})).filter(([, at]) => Date.now() - at < KEPT_MS))

function tell(r: Reminder) {
  const title = r.event.title
  const when = r.minutes <= 1 ? "starts in 1 minute" : `starts in ${r.minutes} minutes`
  const go = r.event.meet ?? r.event.link
  if (sound.get() === "on") chime("ask")
  if ((document.hidden || !document.hasFocus()) && canNotify()) return void showNotice(title, when[0]!.toUpperCase() + when.slice(1))
  toast(`“${title}” ${when}`, { icon: "📅", duration: r.minutes <= 1 ? 30_000 : 12_000, action: go ? { label: r.event.meet ? "Join" : "Open", onClick: () => window.open(go, "_blank", "noreferrer") } : undefined })
}

let events: Ev[] = []
let readAt = 0
let watching = false

/** Once, with Google connected: reads what is coming and tells you before each meeting. */
export function watchMeetings(isConnected: () => boolean) {
  if (watching) return
  watching = true
  const check = async () => {
    if (meetingReminders.get() !== "on" || !isConnected()) return
    const now = Date.now()
    if (now - readAt > READ_EVERY) {
      readAt = now
      const to = new Date(now + AHEAD_MS).toISOString()
      events = (await get<{ events: Ev[] }>(`/api/calendar/events?from=${encodeURIComponent(new Date(now - LATE_MS).toISOString())}&to=${encodeURIComponent(to)}`).catch(() => ({ events }))).events
    }
    const told = toldNow()
    for (const r of dueReminders(events, Date.now(), new Set(Object.keys(told)))) {
      for (const k of r.marks) told[k] = Date.now()
      keep(TOLD, told) // first, so another page does not tell it too
      tell(r)
    }
  }
  void check()
  setInterval(() => void check(), CHECK_EVERY)
}
