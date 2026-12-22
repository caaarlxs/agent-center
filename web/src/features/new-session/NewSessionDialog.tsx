// "New session" (dialogs.js NewSession): a folder (the repos and folders used
// before, filtered as you type, ↑↓ to move, or any folder with "Browse…"),
// what to ask, files and dictation, and the first turn's mode, model and effort
// (remembered), and, in a git repository, a new worktree for it. Send (⌘↵) runs
// the first turn here, headless, and opens the conversation; "Open in Claude"
// leaves it in a new session of the desktop app. `draft`: a task a session
// suggested, started from its card (its folder and prompt, in a new worktree).
// Without one, what you left here unsent comes back (new-draft.ts).
import { GitBranch } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "@/lib/notify"
import { PromptInput, PromptInputBody, PromptInputProvider, PromptInputTextarea, usePromptInputAttachments, usePromptInputController } from "@/components/ai-elements/prompt-input"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { post } from "@/lib/api"
import { persistedStore } from "@/lib/store"
import { cn } from "@/lib/utils"
import { type Repo, knownRepos } from "./repos"
import { openSession } from "@/app/open-session"
import type { NewDraft } from "@/app/open-dialog"
import { repoFilter } from "@/app/view-state"
import { AttachButton, MicButton, PickedFiles, fileErrors } from "@/features/prompt/PromptExtras"
import { ModePicker } from "@/features/prompt/ModePicker"
import { ModelEffort } from "@/features/prompt/ModelEffort"
import { MAX_BYTES, MAX_FILES, messageWith } from "@/features/prompt/files"
import { hasWhisper } from "@/features/prompt/voice"
import { modelFor } from "@/features/prompt/models"
import { useModels } from "@/features/prompt/Settings"
import { repoDot } from "@/features/session/state"
import { Anim } from "@/components/icons/animated"
import { useClientName } from "@/lib/sessions-client"
import { DRAFT_MS, draftOf, keepDraft } from "@/features/conversation/drafts"
import { keepDraftFiles, keptDraftFiles } from "@/features/prompt/draft-files"
import { NEW_KEY, forgetNewDraft, keepSetup, newSetup } from "./new-draft"

// model: none at first (the most capable); one from the main list follows its
// family's newest, one from "Older models" (pinned) stays (prompt/models.ts).
const prefs = persistedStore<{ mode: string; model: string; effort: string; pinned?: boolean }>("newPrefs", { mode: "auto", model: "", effort: "high" })
const field = "w-full rounded-md border border-line-strong bg-surface px-2.5 py-[7px] text-[13.5px] focus:border-brand focus:shadow-[0_0_0_3px_var(--brand-soft)] focus:outline-none"

const repoOf = (root: string): Repo => ({ root, name: root.split("/").pop() || root })

function Folders({ root, onPick }: { root: string | null; onPick: (root: string) => void }) {
  // The last list at once (kept since the board started), then a fresh one.
  const repos = knownRepos.use()?.repos ?? null
  // a folder chosen with "Browse…" (or the suggested task's)
  const [picked, setPicked] = useState<Repo | null>(() => (root ? repoOf(root) : null))
  const [filter, setFilter] = useState("")
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const pickFirst = (list: Repo[]) => !root && list[0] && onPick(repoFilter.get() ?? list[0].root)
    const kept = knownRepos.get()?.repos
    if (kept) pickFirst(kept)
    knownRepos.load().then(res => !kept && pickFirst(res.repos), () => knownRepos.get() ?? knownRepos.set({ repos: [] }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const all = [...(picked && !(repos ?? []).some(r => r.root === picked.root) ? [picked] : []), ...(repos ?? [])]
  const matches = (r: Repo, q: string) => `${r.name} ${r.root}`.toLowerCase().includes(q.toLowerCase())
  const shown = all.filter(r => !filter || matches(r, filter))
  const browse = () =>
    post<{ folder: string | null }>("/api/pick-folder").then(res => {
      if (!res.folder) return
      setPicked(repoOf(res.folder))
      setFilter("")
      onPick(res.folder)
    }, (err: Error) => toast(err.message || "Could not open the folder picker"))
  return (
    <>
      <div className="flex gap-2">
        <input className={field} placeholder="Filter folders…" value={filter} autoFocus
          onChange={e => {
            setFilter(e.target.value)
            const first = all.find(r => matches(r, e.target.value)) // the first match is picked
            if (first) onPick(first.root)
          }}
          onKeyDown={e => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
            e.preventDefault()
            const i = shown.findIndex(r => r.root === root)
            const next = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]
            if (next) (onPick(next.root), requestAnimationFrame(() => list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" })))
          }} />
        <Button type="button" variant="outline" className="h-[34px] shrink-0" onClick={browse} title="Pick any folder on the Mac with the system picker"><Anim.Search size={14} />Browse…</Button>
      </div>
      <div ref={list} role="listbox" className="flex max-h-[260px] flex-col gap-px overflow-y-auto rounded-[10px] border border-line p-1">
        {!repos && <p className="m-2 text-text-muted">Loading folders…</p>}
        {shown.map(r => (
          <button type="button" key={r.root} role="option" aria-selected={root === r.root} onClick={() => onPick(r.root)}
            className={cn("flex h-[34px] shrink-0 items-center gap-[9px] rounded-[7px] px-[9px] text-left",
              root === r.root ? "bg-brand-soft shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--brand)_40%,transparent)]" : "hover:bg-hover")}>
            <i className="size-[9px] shrink-0 rounded-[3px]" style={{ background: repoDot(r.name) }} />
            <b className="shrink-0 font-semibold">{r.name}</b><span className="min-w-0 truncate text-xs text-text-muted">{r.root}</span>
          </button>
        ))}
      </div>
    </>
  )
}

// The prompt with its tools, the explanation and the two ways to start.
// The draft left here: its files back in the box, and the text kept as you type and once more on closing.
function useNewDraft(isKept: boolean) {
  const { textInput } = usePromptInputController()
  const { files, add } = usePromptInputAttachments()
  const latest = useRef(textInput.value)
  latest.current = textInput.value
  const isDone = useRef(false) // sent: nothing to keep
  useEffect(() => {
    if (isKept && !files.length) void keptDraftFiles(NEW_KEY, DRAFT_MS).then(kept => kept.length && add(kept))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!isKept) return
    const timer = setTimeout(() => !isDone.current && keepDraft(NEW_KEY, textInput.value), 300)
    return () => clearTimeout(timer)
  }, [isKept, textInput.value])
  useEffect(() => () => void (isKept && !isDone.current && keepDraft(NEW_KEY, latest.current)), [isKept])
  return () => ((isDone.current = true), forgetNewDraft())
}

function Prompt({ root, draft, onClose }: { root: string | null; draft?: NewDraft; onClose: () => void }) {
  const where = useClientName()
  const saved = prefs.use()
  const newest = useModels()
  const chosen = { mode: saved.mode, effort: saved.effort, model: modelFor(saved, newest) }
  const defaults = { model: newest[0]![0], effort: "high" } // Reset goes to the most capable model Claude Code knows
  const { textInput } = usePromptInputController()
  const { files } = usePromptInputAttachments()
  const [isSending, setSending] = useState(false)
  const [isWhisper, setWhisper] = useState(false)
  const [worktree, setWorktree] = useState(draft ? !!draft.worktree : !!newSetup()?.worktree)
  useEffect(() => void hasWhisper().then(setWhisper), [])
  const isKept = !draft
  const done = useNewDraft(isKept)
  useEffect(() => void (isKept && keepSetup(root, worktree)), [isKept, root, worktree])
  const hasContent = !!textInput.value.trim() || files.length > 0
  const launch = async (send: boolean) => {
    if (!root || isSending) return
    setSending(true)
    try {
      // The session has no id yet: its files wait in a folder of their own.
      const prompt = await messageWith(`new-${crypto.randomUUID().slice(0, 8)}`, textInput.value.trim(), files)
      const isWorktree = send && worktree
      const res = await post<{ ok: boolean; id?: string }>("/api/new", { folder: root, prompt, send, ...chosen, worktree: isWorktree, worktreeName: isWorktree ? draft?.worktreeName : undefined, suggestion: send ? draft?.suggestion : undefined, tickets: send ? draft?.tickets : undefined })
      if (isKept) done()
      onClose()
      if (res.id) (toast(isWorktree ? "Session created in a new worktree: Claude is working" : "Session created: Claude is working"), setTimeout(() => openSession(res.id!), 600))
      else toast("New session opened in Claude")
    } catch (err) {
      setSending(false)
      toast((err as Error).message || "Could not create the session")
    }
  }
  return (
    <div className="composer-box flex flex-col gap-2.5">
      <PromptInput multiple maxFiles={MAX_FILES} maxFileSize={MAX_BYTES} onError={fileErrors} onSubmit={() => void launch(hasContent)}>
        <PickedFiles />
        <PromptInputBody>
          {/* Enter writes a new line here; ⌘↵ sends. */}
          <PromptInputTextarea rows={4} className="min-h-24" placeholder={isWhisper ? "What you want Claude to do (optional) — or dictate it" : "What you want Claude to do (optional)"}
            onKeyDown={e => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (e.metaKey || e.ctrlKey) e.currentTarget.form?.requestSubmit()
              else document.execCommand("insertText", false, "\n")
            }} />
        </PromptInputBody>
        <div data-align="block-end" className="order-last flex w-full min-w-0 flex-wrap items-center gap-0.5 pt-1 pr-1.5 pb-1.5 pl-2">
          <AttachButton />
          <MicButton />
          <span className="mx-1.5 h-[18px] w-px shrink-0 bg-line" />
          <ModePicker value={chosen.mode} onPick={mode => prefs.set({ ...prefs.get(), mode })} />
          <span className="mx-1 h-[18px] w-px shrink-0 bg-line" />
          <ModelEffort model={chosen.model} effort={chosen.effort} defaults={defaults} title="Model and effort for the first turn"
            onModel={(model, pinned) => prefs.set({ ...prefs.get(), model, pinned })} onEffort={effort => prefs.set({ ...prefs.get(), effort })} />
          <label className="inline-flex cursor-pointer items-center gap-[5px] rounded-[7px] px-2 py-[3px] text-xs text-text-muted select-none hover:bg-hover"
            title="Runs in a new git worktree of the folder (.claude/worktrees), on a branch of its own, as Claude desktop does: your checkout is left as it is. Only when you send.">
            <input type="checkbox" className="m-0 accent-brand" checked={worktree} onChange={e => setWorktree(e.target.checked)} /><GitBranch className="size-[13px]" />Worktree
          </label>
        </div>
      </PromptInput>
      <div className="mt-1 flex items-center gap-2">
        <span className="flex-1 text-xs text-text-muted">
          {hasContent
            ? `Send: the first turn runs here, headless, with this mode, model and effort, and the session shows up at once. Open it in ${where} when you want.`
            : `Without a prompt, it opens in ${where} for you to write there.`}
        </span>
        <Button type="button" variant="outline" onClick={() => launch(false)} disabled={!root || isSending}>Open in {where}</Button>
        <Button type="button" onClick={() => launch(true)} disabled={!root || !hasContent || isSending}>{isSending ? "Launching…" : "Send"} <Kbd>⌘↵</Kbd></Button>
      </div>
    </div>
  )
}

export function NewSessionDialog({ draft, onClose }: { draft?: NewDraft; onClose: () => void }) {
  const [root, setRoot] = useState<string | null>(draft ? (draft.root ?? null) : (newSetup()?.root ?? null))
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent showCloseButton={false} className="gap-2.5 [&>*]:min-w-0">
        <DialogTitle className="mb-1">{draft?.tickets?.length ? `Start from ${draft.tickets.join(", ")}` : draft?.suggestion ? "Start the suggested task" : "New session"}</DialogTitle>
        <Folders root={root} onPick={setRoot} />
        <PromptInputProvider initialInput={draft ? (draft.prompt ?? "") : draftOf(NEW_KEY)} onFilesChange={draft ? undefined : files => void keepDraftFiles(NEW_KEY, files)}>
          <Prompt root={root} draft={draft} onClose={onClose} />
        </PromptInputProvider>
      </DialogContent>
    </Dialog>
  )
}
