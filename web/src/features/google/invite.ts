// Inviting people (Guests.tsx, Availability.tsx): who they are, as the board
// finds them for what you type, and when they are busy, as Google says.
import { useEffect, useRef, useState } from "react"
import { get } from "@/lib/api"
import type { Interval } from "./slots"

export type Guest = { email: string; name: string; photo: string | null; source?: "directory" | "contact" | "known"; seen?: number }
// What keeps the directory out of the search: the access not given yet, or the People API off.
export type Blocked = { why: "access" | "api-off" | "failed"; link: string | null } | null

const found = new Map<string, Promise<{ people: Guest[]; blocked: Blocked }>>()
/** The people for what is typed (asked once per text while the page is open). */
export function findPeople(q: string) {
  const key = q.trim().toLowerCase()
  if (!found.has(key)) found.set(key, get<{ people: Guest[]; blocked: Blocked }>(`/api/google/people?q=${encodeURIComponent(key)}`).catch(err => (found.delete(key), Promise.reject(err))))
  return found.get(key)!
}

export const initialsOf = (s: string) => s.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join("") || "?"
export const hueOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 11)
export const labelOf = (g: Pick<Guest, "name" | "email">) => g.name || g.email
export const isEmail = (s: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(s.trim())

// ---------- when they are busy ----------

export type Busy = { me: string | null; byEmail: Record<string, { busy: Interval[]; error?: string }> }
type Answer = { me: string | null; calendars: Record<string, { busy: { start: string; end: string }[]; error?: string }> }

/** When you and each guest are busy from `from` to `to`, asked again as they change (a moment after, so typing does not ask each time). */
export function useBusy(emails: string[], from: number, to: number, isOn: boolean) {
  const [busy, setBusy] = useState<Busy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setLoading] = useState(false)
  const key = `${[...emails].sort().join(",")}|${from}|${to}`
  const asked = useRef("")
  useEffect(() => {
    if (!isOn || !emails.length) return
    const timer = setTimeout(() => {
      asked.current = key
      setLoading(true)
      void askBusy(emails, from, to).then(
        b => asked.current === key && (setBusy(b), setError(null), setLoading(false)),
        (err: Error) => asked.current === key && (setError(err.message), setLoading(false)),
      )
    }, 250)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, isOn])
  return { busy, error, isLoading }
}

export async function askBusy(emails: string[], from: number, to: number): Promise<Busy> {
  const q = new URLSearchParams({ emails: emails.join(","), from: new Date(from).toISOString(), to: new Date(to).toISOString() })
  const r = await get<Answer>(`/api/calendar/busy?${q}`)
  const byEmail: Busy["byEmail"] = {}
  for (const [email, c] of Object.entries(r.calendars)) byEmail[email] = { busy: c.busy.map(b => ({ start: Date.parse(b.start), end: Date.parse(b.end) })), ...(c.error ? { error: c.error } : {}) }
  return { me: r.me, byEmail }
}
