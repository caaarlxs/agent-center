// What you left in "New session" without sending it: the text and the files
// (kept as a session's reply box keeps them: conversation/drafts.ts and
// prompt/draft-files.ts, under one key of their own), and the folder and
// worktree picked. It is all there when you open "New session" again, for
// three days, and gone once you send or open the session.
import { DRAFT_MS, keepDraft } from "@/features/conversation/drafts"
import { keepDraftFiles } from "@/features/prompt/draft-files"
import { persistedStore } from "@/lib/store"

export const NEW_KEY = "new-session"
type Setup = { root: string | null; worktree: boolean; at: number }
const setup = persistedStore<Setup | null>("newDraft", null)

/** The folder and worktree kept, while they are younger than a draft lives. */
export const keptSetup = (s: Setup | null, now = Date.now()) => (s && now - s.at < DRAFT_MS ? { root: s.root, worktree: s.worktree } : null)
export const newSetup = () => keptSetup(setup.get())
export const keepSetup = (root: string | null, worktree: boolean) => setup.set({ root, worktree, at: Date.now() })

/** Sent or opened: nothing more to keep. */
export function forgetNewDraft() {
  setup.set(null)
  keepDraft(NEW_KEY, "")
  void keepDraftFiles(NEW_KEY, [])
}
