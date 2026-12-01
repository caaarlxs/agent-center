// The board's one open dialog, if any: set from the sidebar, a card's menu or
// a link (?dialog=new), drawn by <Dialogs />.
import type { Card } from "@/lib/api-types"
import { createStore } from "@/lib/store"

// "New session" filled in. suggestion: a task a session suggested, started
// from its card; tickets: the Jira tickets it starts from; worktreeName: the
// name of its worktree and branch.
export type NewDraft = {
  root: string | null; prompt: string; worktree: boolean; worktreeName?: string
  suggestion?: { from: string; taskId: string | null }; tickets?: string[]
}

export type OpenDialog = { kind: "new"; draft?: NewDraft } | { kind: "setup"; section?: "google" | "jira" | "look" } | { kind: "digest" } | { kind: "context" } | { kind: "pets" } | { kind: "spend" } | { kind: "help" } | { kind: "run"; card: Card } | { kind: "ticket"; key: string } | { kind: "job"; id: string } | null

export const dialog = createStore<OpenDialog>(null)
export const openDialog = (next: OpenDialog) => dialog.set(next)
export const closeDialog = () => dialog.set(null)
