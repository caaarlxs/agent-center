// When a meeting is due a reminder: 10 minutes before and 1 minute before,
// each told once (reminders.ts tells them). Pure.

export type Ev = { id: string; title: string; start: string; isAllDay: boolean; myResponse: string | null; meet: string | null; link: string }
export type Reminder = { key: string; marks: string[]; event: Ev; minutes: number }

const LEADS = [10, 1] as const
export const LATE_MS = 30_000 // a minute reminder still told this long after the start

const keyOf = (e: Ev, lead: number) => `${e.id}:${e.start}:${lead}`

/** The reminders due now: the nearest lead each meeting has reached and not told yet (it marks the farther ones too). */
export function dueReminders(events: Ev[], now: number, told: Set<string>): Reminder[] {
  const due: Reminder[] = []
  for (const e of events) {
    if (e.isAllDay || e.myResponse === "declined") continue
    const left = Date.parse(e.start) - now
    if (Number.isNaN(left) || left < -LATE_MS) continue
    const lead = LEADS.findLast(l => left <= l * 60_000)
    if (lead === undefined || told.has(keyOf(e, lead))) continue
    due.push({ key: keyOf(e, lead), marks: LEADS.filter(l => l >= lead).map(l => keyOf(e, l)), event: e, minutes: Math.max(1, Math.round(left / 60_000)) })
  }
  return due
}

