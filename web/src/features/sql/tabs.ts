// The tabs of a connection's queries, as plain data: each one its text and,
// once saved, the saved query it is (and the text saved, to tell a change).
// Kept in this browser (sql.ts), one list per connection.

export type Tab = { id: string; name: string; text: string; savedId?: string; savedText?: string }
export type Tabs = { tabs: Tab[]; open: string }

export const STARTER = "select *\nfrom \nlimit 100"

const newId = () => Math.random().toString(36).slice(2, 10)

/** A name not taken yet: Query 1, Query 2… */
export function freeName(tabs: Tab[], base = "Query") {
  const taken = new Set(tabs.map(t => t.name))
  for (let n = 1; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/** The tabs of a connection: what was kept, or one tab (with the draft written before tabs, when there is one). */
export function tabsOf(kept: Tabs | undefined, draft?: string): Tabs {
  if (kept?.tabs.length) return kept.tabs.some(t => t.id === kept.open) ? kept : { ...kept, open: kept.tabs[0]!.id }
  // A fixed id, so the page reads the same tab until it is kept.
  const tab = { id: "first", name: "Query 1", text: draft ?? STARTER }
  return { tabs: [tab], open: tab.id }
}

/** A new tab, open: with a text and a name, or a fresh one. */
export function added(s: Tabs, tab: Partial<Tab> = {}): Tabs {
  const t: Tab = { id: newId(), name: tab.name ?? freeName(s.tabs), text: tab.text ?? STARTER, ...(tab.savedId ? { savedId: tab.savedId, savedText: tab.savedText ?? tab.text } : {}) }
  return { tabs: [...s.tabs, t], open: t.id }
}

/** The tabs without one; the one beside it opens when it was the open one, and a fresh one when it was the last. */
export function closed(s: Tabs, id: string): Tabs {
  const at = s.tabs.findIndex(t => t.id === id)
  if (at < 0) return s
  const tabs = s.tabs.filter(t => t.id !== id)
  if (!tabs.length) return added({ tabs: [], open: "" }, { name: "Query 1" })
  return { tabs, open: s.open === id ? tabs[Math.min(at, tabs.length - 1)]!.id : s.open }
}

/** One tab changed. */
export const changed = (s: Tabs, id: string, change: Partial<Tab>): Tabs => ({ ...s, tabs: s.tabs.map(t => (t.id === id ? { ...t, ...change } : t)) })

/** Whether a saved tab has changes not saved. */
export const isChanged = (t: Tab) => !!t.savedId && t.text !== t.savedText

/** Whether a tab has nothing of its own yet (empty, or the starter text). */
export const isBlank = (t: Tab) => !t.text.trim() || t.text === STARTER

/** A tab's name from a question: its first words. */
export const nameFrom = (question: string) => {
  const flat = question.replace(/\s+/g, " ").trim()
  return flat.length > 28 ? `${flat.slice(0, 27).trimEnd()}…` : flat || "Query"
}
