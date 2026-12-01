// The app's shell. /design shows the design system (every component the
// board uses, with made-up data); everything else is the board: the sidebar,
// the top bar with the view's name, the search and "Next up", the view, and
// a session's panel sliding over them from the right.
import { waitsForYou } from "@/features/jira/pipeline-board"
import { LayoutGrid, Menu, PawPrint } from "lucide-react"
import { CalendarLogo, GmailLogo } from "@/features/google/logos"
import { persistedStore } from "@/lib/store"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { mailUnread } from "@/features/google/google"
import { MotionConfig } from "motion/react"
import { useEffect, useMemo, useRef, useState } from "react"
import { yours } from "@/features/board/state"
import { toast } from "@/lib/notify"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { lazyView } from "@/lib/lazy-view"
import { get, post } from "@/lib/api"
import { live, useLive } from "@/lib/live"
import { clock } from "@/lib/format"
import { MainView } from "@/features/board/MainView"
import { useMarkSeen } from "@/features/board/seen"
import { ViewTools } from "@/features/board/Views"
import { focusComposer } from "@/features/conversation/send"
import { SearchPalette } from "@/features/search/SearchPalette"
import { PanelSlot } from "@/features/session/PanelSlot"
import { nextAfter, waitingOf } from "@/features/session/waiting"
import { openNow, openSession, useOpenSession } from "./open-session"
import { closesPanel } from "./outside"
import { useAlerts } from "@/features/alerts/useAlerts"
import { Dialogs } from "./Dialogs"
import { PetLayer } from "@/features/pets/PetLayer"
import { pets } from "@/features/pets/pets"
import { GuideDialog } from "@/features/guide/GuideDialog"
import { WhatsNew } from "@/features/guide/WhatsNew"
import { useBoardKeys } from "@/features/keys/useBoardKeys"
import { useHistoryWalk } from "./history-walk"
import { openDialog } from "./open-dialog"
import { type Update, isStale } from "./update"
import { Sidebar } from "./Sidebar"
import { VIEW_NAME, focusCard, repoFilter, sideOpen, useShownView, view, type View } from "./view-state"
import { Num } from "@/components/common/Num"
import { Anim } from "@/components/icons/animated"
import { Lightbox } from "@/components/common/Lightbox"
import { ContextMenu } from "@/features/context-menu/ContextMenu"

// The design system's page (/design), with every example: never in the board's download.
const DesignSystem = lazyView(() => import("@/design/DesignSystem").then(m => m.DesignSystem))

export function App() {
  if (location.pathname.replace(/\/$/, "").endsWith("/design")) return <DesignSystem />
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={300}>
        <Board />
        <Toaster />
        <Lightbox />
        <ContextMenu />
      </TooltipProvider>
    </MotionConfig>
  )
}

// "Next up" (F): opens what waits for you after the open one, its reply box
// ready; the canvas goes to it. Then a ticket whose pipeline waits for your answers.
export function nextUp() {
  const waiting = waitingOf(yours(live().snapshot?.cards ?? []))
  const open = openNow()
  const ticket = live().snapshot?.pipelines.find(p => p.status === "needs-info")
  if (!waiting.length && ticket) return void openDialog({ kind: "ticket", key: ticket.key })
  if (!waiting.length) return void toast("Nothing waits for you")
  if (waiting.length === 1 && waiting[0].id === open?.id) return void toast("Nothing else waits for you")
  const next = nextAfter(waiting, open?.id ?? null)
  if (!next) return
  openSession(next.id)
  focusCard(next.id)
  setTimeout(() => focusComposer(next.id), 150)
}

// Links from the page or a message open in a new window: the board never
// navigates away from itself (main.js:449-460).
function useLinksOutside() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || e.defaultPrevented || a.getAttribute("href")!.startsWith("#") || a.hasAttribute("download")) return
      e.preventDefault()
      window.open(a.href, "_blank", "noopener,noreferrer")
    }
    document.addEventListener("click", onClick)
    return () => document.removeEventListener("click", onClick)
  }, [])
}

// A press on empty space outside the panel closes it, and does nothing else.
// A press on anything with its own action (a button, a link, another card,
// a note, a toast's close) does that action and the panel stays; the
// sidebar, menus, dialogs and the search palette keep it too (outside.ts).
// A press on a dialog's backdrop is the dialog's: it closes the dialog, and
// the panel behind it stays.
function useCloseOnOutside(isOpen: boolean) {
  useEffect(() => {
    if (!isOpen) return
    const swallow = (e: Event) => (e.preventDefault(), e.stopPropagation())
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element) || !closesPanel(e.target)) return
      swallow(e) // no mousedown follows: no drag, no focus
      window.addEventListener("click", swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener("click", swallow, true), 600)
      openSession(null)
    }
    window.addEventListener("pointerdown", onDown, true)
    return () => window.removeEventListener("pointerdown", onDown, true)
  }, [isOpen])
}

// The tab's title counts what asks you, or marks what is new (main.js:347-352).
function useTabTitle(asking: number, unread: number) {
  useEffect(() => void (document.title = asking ? `(${asking}) Agent Center` : unread ? "• Agent Center" : "Agent Center"), [asking, unread])
}

// A link can open a session or a view: ?open=<id>, ?view=inbox|board|canvas|tiers.
function useLinkedOpen() {
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const id = params.get("open")
    const linked = params.get("view") as View | null
    if (linked && linked in VIEW_NAME) view.set(linked)
    if (id) (openSession(id), focusCard(id))
    if (!id && !linked) return
    params.delete("open")
    params.delete("view")
    history.replaceState(null, "", `${location.pathname}${params.size ? `?${params}` : ""}`)
  }, [])
  // The service worker forwards a click on a notification (sw.js).
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    const onMessage = (e: MessageEvent) => e.data?.open && (openSession(e.data.open), focusCard(e.data.open))
    navigator.serviceWorker.addEventListener("message", onMessage)
    return () => navigator.serviceWorker.removeEventListener("message", onMessage)
  }, [])
}

// The server does not answer. A short drop (a restart) stays quiet; after a
// few seconds the page says so, and that what it shows may be old.
function Offline() {
  const lostAt = useLive(l => l.lostAt)
  const hasData = useLive(l => !!l.snapshot)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!lostAt) return
    const timer = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(timer)
  }, [lostAt])
  if (!lostAt || Date.now() - lostAt < 4000) return null
  return (
    <div role="alert" className="shrink-0 bg-bad-soft px-5 py-2 text-[12.5px] leading-normal text-bad">
      <strong>The server is not responding{hasData ? ` since ${clock(lostAt)}` : ""}.</strong>
      {hasData ? " What you see may be out of date." : ""} macOS restarts it on its own; the page retries every few seconds. If it stays down, check{" "}
      <code className="font-mono text-[11.5px]">~/organizer/agent-center/logs/server.log</code>.
    </div>
  )
}

// After a `git pull` (main.js:801-833): one click brings what runs old code
// up to date, then the page reloads once the server answers again.
function UpdateBanner() {
  const update = useLive(l => l.snapshot?.update as Update | undefined)
  const loaded = useRef<Update | null>(null)
  const [isBusy, setBusy] = useState(false)
  if (update && loaded.current === null) loaded.current = update
  if (!isStale(update, loaded.current)) return null
  const run = async () => {
    setBusy(true)
    try {
      const res = await post<{ ok: boolean; isRestarting?: boolean; needsRestart?: boolean }>("/api/update")
      if (res.needsRestart) return void (setBusy(false), toast("Restart the server to finish"))
      if (res.isRestarting) await serverBack()
      location.reload()
    } catch (err) {
      setBusy(false)
      toast((err as Error).message || "Could not update")
    }
  }
  return (
    <div role="status" className="flex shrink-0 items-center gap-3 bg-brand-soft px-5 py-1.5 text-[12.5px] text-text">
      <span>A newer version of Agent Center is on disk.</span>
      <Button className="h-[26px]" disabled={isBusy} onClick={run}>{isBusy ? "Updating…" : "Update"}</Button>
    </div>
  )
}

// The server restarting: answered again, or given up after half a minute.
async function serverBack() {
  await new Promise(r => setTimeout(r, 800))
  for (let i = 0; i < 60; i++) {
    if (await get("/api/update").then(() => true, () => false)) return
    await new Promise(r => setTimeout(r, 500))
  }
}

// The top bar (main.js:727-750): the view's name and the repo you filter by,
// the search, and "Next up" with how many things wait for you.
function TopBar({ waiting, onSearch }: { waiting: number; onSearch: () => void }) {
  const shown = useShownView()
  const hasData = useLive(l => !!l.snapshot)
  const chosen = repoFilter.use()
  const repoName = useLive(l => (chosen ? l.snapshot?.repos.find(r => r.root === chosen)?.name : undefined))
  return (
    <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line bg-side pr-5 pl-2 max-[860px]:gap-2 max-[860px]:pr-3">
      <Button variant="ghost" size="icon-sm" className="min-[861px]:hidden" onClick={() => sideOpen.set(!sideOpen.get())} title="Menu"><Menu /></Button>
      <Tabs shown={shown} repoName={repoName} />
      <button onClick={onSearch} title="Search all conversations (⌘K or /)"
        className="ml-auto flex h-8 w-[min(340px,34vw)] cursor-text items-center gap-[7px] rounded-md border border-line-strong bg-surface px-2.5 text-left text-[13.5px] text-faint transition-[border-color,box-shadow] duration-[120ms] hover:border-brand focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] focus-visible:outline-none max-[860px]:w-auto max-[860px]:flex-1">
        <Anim.Search size={15} />
        <span className="min-w-0 flex-1 truncate">Search…</span>
        <Kbd className="max-[1080px]:hidden">⌘K</Kbd>
      </button>
      {hasData && <ViewTools view={shown} />}
      <Button variant="outline" className="gap-1.5" onClick={nextUp}
        title={waiting ? `Open what waits for you next: ${waiting} (approvals, questions, then what is new) · F` : "Nothing waits for you · F"}>
        Next up
        {waiting > 0 && <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] bg-ask px-[5px] text-[11px] font-bold text-surface tabular-nums"><Num value={waiting} /></span>}
        <Kbd className="opacity-70">F</Kbd>
      </Button>
      <PetsButton />
      <Button className="size-8 px-0 min-[861px]:hidden" onClick={() => openDialog({ kind: "new" })} title="New session (N)"><Anim.Plus size={15} /></Button>
    </header>
  )
}

// The top bar's tabs, at its left, as a browser's: the board (the view you
// were on, and the repo you filter by), Gmail and Calendar. The one open
// joins the page below it.
const lastBoardView = persistedStore<View>("lastBoardView", "inbox")
const isGoogle = (v: View) => v === "mail" || v === "calendar"
function Tabs({ shown, repoName }: { shown: View; repoName?: string }) {
  const unread = mailUnread.use()
  const last = lastBoardView.use()
  useEffect(() => void (!isGoogle(shown) && lastBoardView.set(shown)), [shown])
  const board = isGoogle(shown) ? last : shown
  const tab = (isOn: boolean, onClick: () => void, title: string, children: ReactNode) => (
    <button type="button" role="tab" aria-selected={isOn} onClick={onClick} title={title}
      className={cn("group relative -mb-px flex h-[42px] max-w-[240px] min-w-0 items-center gap-2 rounded-t-[10px] border border-b-0 px-3.5 text-[13px] whitespace-nowrap transition-colors duration-100",
        isOn ? "z-[1] border-line bg-background font-[650] text-text shadow-[0_-1px_2px_rgb(0_0_0/0.04)]" : "border-transparent font-medium text-text-muted hover:bg-hover hover:text-text",
        "max-[860px]:px-2.5")}>
      {/* What lies under the open tab: the bar's line, hidden there. */}
      {isOn && <i aria-hidden className="absolute inset-x-0 -bottom-px h-px bg-background" />}
      {children}
    </button>
  )
  return (
    <nav role="tablist" aria-label="Board, Gmail and Calendar" className="flex min-w-0 items-end gap-1 self-end">
      {tab(!isGoogle(shown), () => view.set(board), VIEW_NAME[board], (
        <>
          <LayoutGrid className="size-4 shrink-0 text-brand" />
          <span className="truncate">{VIEW_NAME[board]}</span>
          {repoName && !isGoogle(shown) && (
            <span role="button" tabIndex={0} className="inline-flex items-center gap-1 truncate text-[12.5px] font-medium text-text-muted hover:text-text" onClick={e => (e.stopPropagation(), repoFilter.set(null))}
              title="You only see this repo. Click to see all">
              <span className="text-faint">/</span>{repoName}<Anim.X size={11} className="opacity-55" />
            </span>
          )}
        </>
      ))}
      {tab(shown === "mail", () => view.set("mail"), "Gmail (8)", (
        <>
          <GmailLogo className="h-[13px] w-[17px] shrink-0" />
          <span className="max-[1080px]:hidden">Gmail</span>
          {unread > 0 && <span className="inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-[9px] bg-[#ea4335] px-1 text-[10.5px] font-bold text-white tabular-nums">{unread > 99 ? "99+" : unread}</span>}
        </>
      ))}
      {tab(shown === "calendar", () => view.set("calendar"), "Calendar (9)", (
        <>
          <CalendarLogo className="size-[17px] shrink-0" />
          <span className="max-[1080px]:hidden">Calendar</span>
        </>
      ))}
    </nav>
  )
}

// Pets, at the right of the top bar: the packs waiting to be opened on it.
function PetsButton() {
  const packs = pets.use()?.packs ?? 0
  return (
    <Button variant="outline" className="relative size-8 px-0" onClick={() => openDialog({ kind: "pets" })}
      title={packs ? `Pets: ${packs} pack${packs > 1 ? "s" : ""} to open` : "Pets: your collection, and the one out on the board"}>
      <PawPrint className="size-4" />
      {packs > 0 && (
        <span className="absolute -top-1.5 -right-1.5 inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-[9px] bg-brand px-1 text-[10.5px] font-bold text-white tabular-nums shadow-[0_0_0_2px_var(--background)]">
          <Num value={packs} />
        </span>
      )}
    </Button>
  )
}

// Before the first snapshot: five shimmering bars.
function Skeleton() {
  return (
    <div className="flex max-w-[900px] flex-col gap-2.5 p-5">
      {[1, 2, 3, 4, 5].map(i => <i key={i} className="skeleton block h-[52px] rounded-[9px]" />)}
    </div>
  )
}

function Board() {
  const open = useOpenSession()
  const all = useLive(l => l.snapshot?.cards)
  const cards = useMemo(() => all && yours(all), [all])
  const repos = useLive(l => l.snapshot?.repos)
  const canRun = useLive(l => !!l.snapshot?.canRunCommands)
  const waiting = useMemo(() => waitingOf(cards ?? []), [cards])
  const needsYou = useLive(l => l.snapshot?.pipelines.filter(p => p.status === "needs-info").length) ?? 0
  const [isSearching, setSearching] = useState(false)
  useAlerts()
  useMarkSeen()
  useLinksOutside()
  useCloseOnOutside(!!open)
  useLinkedOpen()
  useHistoryWalk()
  const notDone = (cards ?? []).filter(c => c.column !== "done")
  // What asks you: the conversations that ask, and the pipeline's tickets that wait for you.
  const ticketsWaiting = useLive(l => l.snapshot?.pipelines.filter(waitsForYou).length) ?? 0
  useTabTitle(notDone.filter(c => c.column === "asking").length + ticketsWaiting, notDone.filter(c => c.isUnread).length)
  // "Run" on shell blocks shows only while Setup allows it.
  useEffect(() => void document.documentElement.classList.toggle("can-run", canRun), [canRun])
  // A repo that left the board stops filtering it.
  useEffect(() => {
    const chosen = repoFilter.get()
    if (repos && chosen && !repos.some(r => r.root === chosen)) repoFilter.set(null)
  }, [repos])

  // Every shortcut of the board (features/keys).
  useBoardKeys({ nextUp, toggleSearch: () => setSearching(s => !s), openSearch: () => setSearching(true), isSearching })

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <Sidebar />
      <main className="relative flex min-w-0 flex-1 flex-col">
        <TopBar waiting={waiting.length + needsYou} onSearch={() => setSearching(true)} />
        <Offline />
        <UpdateBanner />
        <div className="relative min-h-0 flex-1">{cards ? <MainView /> : <Skeleton />}</div>
      </main>
      <PanelSlot open={open} />
      <SearchPalette open={isSearching} onOpenChange={setSearching} />
      <Dialogs />
      <GuideDialog />
      <WhatsNew />
      <PetLayer />
    </div>
  )
}
