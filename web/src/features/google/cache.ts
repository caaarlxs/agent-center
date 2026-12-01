// What Mail and Calendar last showed, kept so they open at once: the list and
// the week from here, while the board asks Google again behind and puts what
// changed in place (stale while revalidate). In memory for everything (a
// thread read); in this browser too for the lists and the weeks, so a reload
// opens at once as well. Never the messages themselves: those stay in memory.
import { get } from "@/lib/api"

const PREFIX = "ac.gcache."
const MAX_KEPT = 24 // lists and weeks kept in this browser
const mem = new Map<string, unknown>()

export function cached<T>(key: string): T | undefined {
  if (mem.has(key)) return mem.get(key) as T
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (raw) {
      const value = JSON.parse(raw).value as T
      mem.set(key, value)
      return value
    }
  } catch {}
  return undefined
}

export function keep(key: string, value: unknown, { persist = false } = {}) {
  mem.set(key, value)
  if (!persist) return
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), value }))
    // The oldest go once there are too many.
    const keys = Object.keys(localStorage).filter(k => k.startsWith(PREFIX))
    if (keys.length > MAX_KEPT)
      keys
        .map(k => ({ k, at: (() => { try { return JSON.parse(localStorage.getItem(k)!).at as number } catch { return 0 } })() }))
        .sort((a, b) => a.at - b.at)
        .slice(0, keys.length - MAX_KEPT)
        .forEach(({ k }) => localStorage.removeItem(k))
  } catch {}
}

/** Everything kept goes: another Google account, or disconnected. */
export function forgetAll() {
  mem.clear()
  try {
    Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).forEach(k => localStorage.removeItem(k))
  } catch {}
}

// The keys, shared by the views and the warm-up below.
export const listKey = (folder: string, q: string) => `mail:${folder}:${q}`
export const threadKey = (id: string) => `thread:${id}`
export const weekKey = (from: Date, days: number) => `cal:${from.toISOString().slice(0, 10)}:${days}`

// ---------- the warm-up ----------
// With Google connected, the inbox, its first threads and this week are asked
// for before you open them: when the page opens, and every five minutes after.

type Rows = { threads: { id: string }[]; nextPageToken: string | null }
const threadsInFlight = new Map<string, Promise<unknown>>()

/** A thread, from Google, kept; asked once at a time. */
export function fetchThread<T>(id: string): Promise<T> {
  const flying = threadsInFlight.get(id)
  if (flying) return flying as Promise<T>
  const p = get<T>(`/api/mail/thread?id=${id}`).then(
    t => (keep(threadKey(id), t), threadsInFlight.delete(id), t),
    err => (threadsInFlight.delete(id), Promise.reject(err)),
  )
  threadsInFlight.set(id, p)
  return p
}

/** The first threads of a list, read ahead (those not read yet), a few at a time. */
export async function readAhead(ids: string[], n = 8) {
  for (const id of ids.slice(0, n).filter(id => !mem.has(threadKey(id)))) await fetchThread(id).catch(() => {})
}

const startOfWeek = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

export async function warmUp() {
  try {
    const rows = await get<Rows>("/api/mail/threads?folder=inbox")
    keep(listKey("inbox", ""), rows, { persist: true })
    void readAhead(rows.threads.map(t => t.id))
  } catch {}
  try {
    const from = startOfWeek(new Date())
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7)
    const r = await get<{ events: unknown[] }>(`/api/calendar/events?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`)
    keep(weekKey(from, 7), r.events, { persist: true })
  } catch {}
}
