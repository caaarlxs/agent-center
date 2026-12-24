// Where each session panel tab reads its data: the same URL for the tab and
// for asking ahead (on hover of the tab, or when a session opens), so the
// tab finds the answer kept (lib/kept.ts) and draws it at once.
import type { Tab } from "@/app/open-session"
import { prefetch } from "@/lib/kept"

const at = (id: string, what: string) => `/api/sessions/${encodeURIComponent(id)}/${what}`

export const TAB_URL: Partial<Record<Tab, (id: string) => string>> = {
  changes: id => at(id, "changes"),
  commits: id => at(id, "commits"),
  prs: id => at(id, "prs"),
  files: id => at(id, "files"),
  tasks: id => at(id, "tasks"),
  trace: id => at(id, "trace"),
}

/** Asks for a tab's data ahead. */
export const prefetchTab = (tab: Tab, id: string) => {
  const url = TAB_URL[tab]?.(id)
  if (url) prefetch(url)
}
