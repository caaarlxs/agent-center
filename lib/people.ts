// The people you can invite: from your company's directory and your other
// contacts (Google's People API), and from the events of your own calendar
// (the people you meet). Ranked here for what you type. Pure.

export type Person = { email: string; name: string; photo: string | null; source: "directory" | "contact" | "known"; seen: number }

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
const ROOMS = /@resource\.calendar\.google\.com$|@group\.calendar\.google\.com$/
const WEIGHT: Record<Person["source"], number> = { directory: 3, known: 2, contact: 1 }
const MAX = 8

/** How well `p` matches `q`: 3 a whole word of its name or email, 2 a word's start; 0 no ("ana" is not in "mariana"). */
function matchOf(p: Person, q: string) {
  if (!q) return 1
  const words = plain(`${p.name} ${p.email.split("@")[0]}`).split(/[\s._-]+/).filter(Boolean)
  if (words.some(w => w === q)) return 3
  return words.some(w => w.startsWith(q)) || plain(p.name).startsWith(q) || plain(p.email).startsWith(q) ? 2 : 0
}

/** One row per email (its name, photo and count from wherever they are), never you; the best matches first. */
export function rankPeople(q: string, lists: Person[][], me: string): Person[] {
  const wanted = plain(q.trim())
  const byEmail = new Map<string, Person>()
  for (const p of lists.flat()) {
    const email = p.email.toLowerCase()
    if (!email.includes("@") || email === me.toLowerCase() || ROOMS.test(email)) continue
    const had = byEmail.get(email)
    byEmail.set(email, had
      ? { email, name: had.name || p.name, photo: had.photo ?? p.photo, source: WEIGHT[p.source] > WEIGHT[had.source] ? p.source : had.source, seen: Math.max(had.seen, p.seen) }
      : { ...p, email })
  }
  return [...byEmail.values()]
    .map(p => ({ p, m: matchOf(p, wanted) }))
    .filter(x => x.m > 0)
    .sort((a, b) => b.m - a.m || b.p.seen - a.p.seen || WEIGHT[b.p.source] - WEIGHT[a.p.source] || (a.p.name || a.p.email).localeCompare(b.p.name || b.p.email))
    .slice(0, MAX)
    .map(x => x.p)
}

type Met = { attendees: { email: string; name: string; isSelf?: boolean }[]; organizerEmail?: string }

/** The people of your events, each counted once per event: who you meet most comes first when nothing is typed. */
export function peopleFromEvents(events: Met[], me: string): Person[] {
  const seen = new Map<string, Person>()
  for (const e of events) {
    const here = new Map<string, string>()
    for (const a of e.attendees) if (!a.isSelf) here.set(a.email.toLowerCase(), a.name)
    if (e.organizerEmail) here.set(e.organizerEmail.toLowerCase(), here.get(e.organizerEmail.toLowerCase()) ?? "")
    for (const [email, name] of here) {
      if (email === me.toLowerCase() || ROOMS.test(email) || !email.includes("@")) continue
      const had = seen.get(email)
      seen.set(email, { email, name: had?.name || name, photo: null, source: "known", seen: (had?.seen ?? 0) + 1 })
    }
  }
  return [...seen.values()].sort((a, b) => b.seen - a.seen || a.email.localeCompare(b.email))
}
