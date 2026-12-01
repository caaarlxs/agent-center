// Google (lib/google.ts on the server): whether it is connected, and how many
// threads wait unread in your inbox (the sidebar's count on Mail).
import { get } from "@/lib/api"
import { createStore } from "@/lib/store"
import { forgetAll, warmUp } from "./cache"

export type GoogleState = { configured: boolean; connected: boolean; email: string | null; clientId: string | null; redirect: string }
export const google = createStore<GoogleState | null>(null)
export const loadGoogle = () => get<GoogleState>("/api/google").then(google.set, () => google.set(null))

export const mailUnread = createStore(0)
export const loadUnread = () => get<{ unread: number }>("/api/mail/unread").then(r => mailUnread.set(r.unread), () => {})

let polling = false
/** Once: the state now, and the unread count every two minutes while connected. */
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
