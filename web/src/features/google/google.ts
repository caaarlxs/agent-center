// Google (lib/google.ts on the server): whether it is connected, and how many
// threads wait unread in your inbox (the sidebar's count on Mail).
import { get } from "@/lib/api"
import { createStore } from "@/lib/store"
import { forgetAll, warmUp } from "./cache"
import { watchMeetings } from "./reminders"

// can: what the access allows beyond mail and calendar (lib/google.ts): finding people to invite, and when they are free.
export type GoogleState = { configured: boolean; connected: boolean; email: string | null; clientId: string | null; redirect: string; can?: { people: boolean; busy: boolean } }
export const google = createStore<GoogleState | null>(null)
export const loadGoogle = () => get<GoogleState>("/api/google").then(google.set, () => google.set(null))

export const mailUnread = createStore(0)
export const loadUnread = () => get<{ unread: number }>("/api/mail/unread").then(r => mailUnread.set(r.unread), () => {})

/** Google's page again, for the access the board asks for now; it comes back here connected. */
export async function reconnectGoogle() {
  location.href = (await get<{ url: string }>("/api/google/auth-url")).url
}

let polling = false
/** Once: the state now, the unread count every two minutes while connected, and the meeting reminders. */
export function watchGoogle() {
  if (polling) return
  polling = true
  const tick = async () => {
    await loadGoogle()
    const g = google.get()
    if (g?.connected) {
      await loadUnread()
      // What Mail and Calendar open with, asked for before you open them (cache.ts).
      void warmUp()
    } else if (g) forgetAll()
  }
  void tick()
  watchMeetings(() => !!google.get()?.connected) // 10 minutes and 1 minute before each meeting
  setInterval(() => document.visibilityState === "visible" && google.get()?.connected && void loadUnread(), 120_000)
  setInterval(() => document.visibilityState === "visible" && google.get()?.connected && void warmUp(), 300_000)
}

// Dates as a mail list shows them: the time today, the day this week, the date before.
export function shortDate(ms: number) {
  const d = new Date(ms)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  if (now.getTime() - ms < 6 * 86_400_000) return d.toLocaleDateString(undefined, { weekday: "short" })
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })
}
