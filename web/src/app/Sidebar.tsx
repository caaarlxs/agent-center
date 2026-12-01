// The rail at the left (open, with each one's name, or folded to icons; your
// choice is kept): the board's sections (Sessions, Tickets,
// Pipeline, Mail, Calendar, SSH), each with what waits there, and at its foot
// the 5-hour limit as a ring (a click: the limits, what the sessions take in
// memory and the sent files), the session you customize the board from, the
// general context, the alerts, Settings and the guide. Each section's own
// views and tools are in the top bar (App.tsx TopBar).
import { appIcon } from "@/lib/app-icon"
import { jiraSetup, loadJira } from "@/features/jira/jira"
import { mailUnread, watchGoogle } from "@/features/google/google"
import { BellOff, BookText, CalendarDays, CircleHelp, Mail, PanelLeftClose, PanelLeftOpen, Paperclip, TerminalSquare, Ticket, Volume2, VolumeX, Workflow } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { yours } from "@/features/board/state"
import { toast } from "@/lib/notify"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Snapshot } from "@/lib/api-types"
import { post } from "@/lib/api"
import { bytesText, memText, MEMORY_DETAIL, MEMORY_LISTED, MEMORY_WARN } from "@/lib/format"
import { useLive } from "@/lib/live"
import { useNow } from "@/lib/now"
import { createStore, persistedStore } from "@/lib/store"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"
import { notify, sound, speech, toggleNotify, toggleSound, toggleSpeech } from "@/features/alerts/prefs"
import { Limits } from "@/features/limits/Limits"
import { limitRows } from "@/features/limits/pace"
import { usePipelineCounts } from "@/features/jira/pipeline-seen"
import { waitsForYou } from "@/features/jira/pipeline-board"
import { CustomizeButton } from "./CustomizeButton"
import { openDialog } from "./open-dialog"
import { openSession } from "./open-session"
import { view, type View } from "./view-state"
import { Mem } from "@/components/common/Num"
import { Anim } from "@/components/icons/animated"

// The views that show your sessions: one section, the last one used.
export const SESSION_VIEWS: View[] = ["inbox", "board", "canvas", "tiers"]
export const isSessionView = (v: View) => SESSION_VIEWS.includes(v)
export const lastSessionView = persistedStore<View>("lastSessionView", "inbox")

// Open (each one's name beside its icon) or folded to icons; kept in this browser.
export const railOpen = persistedStore("railOpen", false)
const RAIL_W = "56px"
const OPEN_W = "216px"
const widthOf = (isOpen: boolean) => (isOpen ? OPEN_W : RAIL_W)
// The limits' detail, open in the rail: the rail widens over the page for it
// (its place in the layout stays), with names, and folds back when it closes.
const limitsDetail = createStore(false)
const DETAIL_W = "300px"
// Both hooks always, in the same order: an `||` would skip the second one when the first is true.
const useWide = () => {
  const isOpen = railOpen.use()
  const isDetail = limitsDetail.use()
  return isOpen || isDetail
}

// The look of a rail button, folded (an icon) or open (the icon and its name).
export const railLook = (isOpen: boolean, isOn = false) =>
  cn("relative shrink-0 rounded-[10px] text-text-muted transition-[background-color,color,transform] duration-100 hover:bg-hover hover:text-text active:scale-[0.97] [&_svg]:size-[18px] [&_svg]:shrink-0",
    isOpen ? "flex h-9 w-full items-center gap-2.5 px-2.5 text-left text-[13px] font-medium" : "grid size-10 place-items-center",
    isOn && "bg-surface text-text shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line")

// A rail button: an icon (its name beside it on hover), or, open, the icon
// and its name; the section open, raised.
function RailButton({ label, name, isOn, onClick, children, badge, className, wide }: { label: ReactNode; name?: string; isOn?: boolean; onClick?: () => void; children: ReactNode; badge?: ReactNode; className?: string; wide?: ReactNode }) {
  const isOpen = useWide()
  const button = (
    <button type="button" onClick={onClick} aria-label={name ?? (typeof label === "string" ? label : undefined)} aria-current={isOn ? "page" : undefined}
      className={cn(railLook(isOpen, isOn), className)}>
      {isOn && <i aria-hidden className={cn("absolute top-2 bottom-2 w-[3px] rounded-r-full bg-brand", isOpen ? "-left-2.5" : "-left-2")} />}
      {children}
      {isOpen && <span className="min-w-0 flex-1 truncate">{wide ?? label}</span>}
      {badge}
    </button>
  )
  if (isOpen) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>{label}</TooltipContent>
    </Tooltip>
  )
}

// A count on a rail icon: what asks you (amber), what is new (brand), agents at work (green).
function Badge({ tone, children }: { tone: "ask" | "new" | "work"; children: ReactNode }) {
  const isOpen = useWide()
  return (
    <span className={cn("inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums", isOpen ? "shrink-0" : "absolute -top-0.5 -right-0.5 ring-2 ring-side",
      tone === "ask" ? "bg-ask text-surface" : tone === "work" ? "bg-work text-surface" : "bg-brand text-brand-text")}>{children}</span>
  )
}
const count = (n: number) => (n > 99 ? "99+" : String(n))

// A row under the limits (.side-uploads): icon, words, a number on the right.
const sideRow = (isSlim: boolean) =>
  cn("relative mx-0.5 mt-1.5 flex h-[30px] shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] text-text-muted transition-colors duration-[120ms] hover:bg-hover hover:text-text",
    isSlim && "justify-center gap-0 px-0")
const TONE_TEXT = { ask: "text-ask hover:text-ask", bad: "text-bad hover:text-bad", run: "text-run hover:text-run", "": "" }

const PRESSURE: Record<string, string> = { warning: "Memory low", critical: "Out of memory" } // the Mac's, as macOS rates it
const line = (i: { label: string; cwd: string | null; bytes: number }) => `• ${i.label}${i.cwd ? ` · ${i.cwd}` : ""} · ${memText(i.bytes)}`

// The sessions together (their processes and what they started); open, the
// ones that take the most, each a click from its conversation; and the
// commands left running unused, to stop all at once.
function SessionsMemory({ cards, isSlim }: { cards: Snapshot["cards"]; isSlim: boolean }) {
  const memory = useLive(l => l.snapshot?.memory)
  const [isOpen, setOpen] = useState(false)
  const [isSure, setSure] = useState(false) // "Stop them" asks once more
  if (!memory?.total) return null
  const heavy = cards.filter(c => (c.memory?.total ?? 0) >= MEMORY_LISTED).sort((a, b) => b.memory!.total - a.memory!.total)
  const isTense = memory.pressure !== "normal" || heavy.some(c => c.memory!.total >= MEMORY_WARN)
  const forgotten = cards.flatMap(c => (c.memory?.items ?? []).filter(i => i.isForgotten).map(i => ({ ...i, session: c.title })))
  const forgottenBytes = forgotten.reduce((sum, i) => sum + i.bytes, 0)
  const stopForgotten = async () => {
    if (!isSure) return (setSure(true), void setTimeout(() => setSure(false), 4000))
    setSure(false)
    try {
      const res = await post<{ ok: boolean; stopped: number }>("/api/memory/stopforgotten")
      toast(`Stopped ${res.stopped} of ${forgotten.length}`)
    } catch (err) {
      toast((err as Error).message || "Could not stop them")
    }
  }
  return (
    <div className="flex flex-col">
      <button className={cn(sideRow(isSlim), isTense && TONE_TEXT.run)} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}
        title="Memory your sessions and what they started take on this Mac (Activity Monitor's Memory column). Click to see which">
        <Anim.Gauge size={14} />
        {!isSlim && <span>Sessions</span>}
        {!isSlim && PRESSURE[memory.pressure] && <span className="text-[10.5px] font-semibold whitespace-nowrap text-bad">{PRESSURE[memory.pressure]}</span>}
        <span className={cn("ml-auto text-[11.5px] text-faint tabular-nums", isTense && "text-run", isSlim && "absolute -bottom-0.5 ml-0 text-[9.5px]")}><Mem bytes={memory.total} /></span>
      </button>
      {!isSlim && forgotten.length > 0 && (
        <div className="mx-0.5 mt-0.5 flex items-center gap-2 py-1 pr-2.5 pl-8 text-[11.5px] text-run"
          title={`Up for hours and idle for over 30 min:\n${forgotten.map(i => `${line(i)} (${i.session})`).join("\n")}`}>
          <span className="min-w-0 flex-1 truncate">{forgotten.length} left running, unused · {memText(forgottenBytes)}</span>
          <button className={cn("shrink-0 text-brand underline underline-offset-2", isSure && "font-semibold text-bad")} onClick={stopForgotten}>{isSure ? "Sure? Stop them" : "Stop them"}</button>
        </div>
      )}
      {!isSlim && isOpen && (
        <ul className="mx-0.5 mt-0.5 flex max-h-[220px] flex-col overflow-auto">
          {heavy.map(c => (
            <li key={c.id}>
              <button onClick={() => openSession(c.id)} title={c.memory!.items.filter(i => i.bytes >= MEMORY_DETAIL).map(line).join("\n")}
                className={cn("flex h-[26px] w-full items-center gap-2 rounded-[7px] pr-2.5 pl-8 text-left text-xs text-text-muted hover:bg-hover hover:text-text", c.memory!.total >= MEMORY_WARN && "text-run")}>
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className={cn("shrink-0 text-[11.5px] text-faint tabular-nums", c.memory!.total >= MEMORY_WARN && "text-run")}>{memText(c.memory!.total)}</span>
              </button>
            </li>
          ))}
          {!heavy.length && <li className="px-2.5 py-1 text-[11.5px] text-text-muted">No session takes 100 MB</li>}
        </ul>
      )}
    </div>
  )
}

// The folder of files sent to sessions: amber from 500 MB, red from 1 GB, time to empty it.
function SentFiles({ isSlim }: { isSlim: boolean }) {
  const bytes = useLive(l => l.snapshot?.uploadsBytes) ?? 0
  const tone = bytes >= 1e9 ? "bad" : bytes >= 5e8 ? "ask" : ""
  const open = () => post("/api/uploads/open").catch(() => toast("Could not open the folder"))
  return (
    <button className={cn(sideRow(isSlim), TONE_TEXT[tone])} title="Open the sent files folder in Finder" onClick={open}>
      <Paperclip className="size-3.5 shrink-0" />
      {!isSlim && <span>Sent files</span>}
      <span className={cn("ml-auto text-[11.5px] text-faint tabular-nums", tone && "text-current", isSlim && "absolute -bottom-0.5 ml-0 text-[9.5px]")}>{bytesText(bytes)}</span>
    </button>
  )
}

// The 5-hour limit, as a ring: how much is used, in the colour of its pace.
// A click unfolds the limits, the memory the sessions take and the sent
// files in the rail itself (LimitsDetail), the rail widening for them.
const RING = { ok: "var(--text-muted)", ask: "var(--ask)", bad: "var(--bad)" }
function LimitsRing() {
  const limits = useLive(l => l.snapshot?.limits)
  const memory = useLive(l => l.snapshot?.memory)
  const now = useNow()
  const isOpen = limitsDetail.use()
  const rows = limits?.windows.length ? limitRows(limits, now) : []
  const five = rows.find(r => r.kind === "five_hour") ?? rows[0]
  const isTense = memory && memory.pressure !== "normal"
  const label = five ? `${five.label}: ${five.pct}% used${five.left ? `, resets in ${five.left}` : ""}${rows.filter(r => r !== five).map(r => ` · ${r.label}: ${r.pct}%`).join("")}` : "Limits, memory and sent files"
  return (
    <RailButton label={label} isOn={isOpen} onClick={() => limitsDetail.set(!isOpen)}
      wide={five ? <span className="flex flex-col leading-tight"><span>{five.label}: {five.pct}%</span>{five.left && <span className="text-[11px] text-faint">Resets in {five.left}</span>}</span> : "Limits and memory"}>
      {five ? (
        <span className={cn("grid size-[30px] shrink-0 place-items-center rounded-full text-[10px] font-bold tabular-nums transition-transform duration-300", five.tone === "bad" ? "text-bad" : five.tone === "ask" ? "text-ask" : "text-text-muted", isOpen && "rotate-[360deg] scale-110")}
          style={{ background: `radial-gradient(circle, var(--side) 11px, transparent 11.5px), conic-gradient(${RING[five.tone]} ${Math.min(100, five.pct)}%, var(--line-strong) 0)` }}>
          {five.pct}
        </span>
      ) : <Anim.Gauge size={18} />}
      {isTense && <i className="absolute top-1 right-1 size-2 rounded-full bg-run ring-2 ring-side" />}
    </RailButton>
  )
}

// The limits' detail, unfolding above the ring: a spring for its height, its
// parts rising in one after another.
function LimitsDetail({ cards }: { cards: Snapshot["cards"] }) {
  const isOpen = limitsDetail.use()
  const isStill = useReducedMotion()
  const part = (i: number) => ({ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0, transition: { delay: isStill ? 0 : 0.06 + i * 0.05, duration: 0.24 } } })
  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <motion.div key="limits" className="w-full overflow-hidden"
          initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
          transition={isStill ? { duration: 0 } : { height: { type: "spring", stiffness: 300, damping: 32 }, opacity: { duration: 0.18 } }}>
          <div className="flex max-h-[calc(100vh-330px)] flex-col overflow-y-auto pb-2 [scrollbar-width:thin]">
            <motion.div {...part(0)}><Limits /></motion.div>
            <motion.div {...part(1)}><SessionsMemory cards={cards} isSlim={false} /></motion.div>
            <motion.div {...part(2)}><SentFiles isSlim={false} /></motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// The alerts, together: notifications, the chime and reading aloud (Settings › Alerts has more).
function AlertsMenu() {
  const isRailOpen = useWide()
  const isSound = sound.use() === "on"
  const notifyState = notify.use()
  const speechMode = speech.use().mode
  const isAny = isSound || notifyState === "on" || speechMode !== "off"
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Alerts" className={railLook(isRailOpen)}>
              {isAny ? <Anim.Bell size={18} /> : <BellOff />}
              {isRailOpen && <span className="min-w-0 flex-1 truncate">Alerts</span>}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>Alerts</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-72">
        <DropdownMenuLabel>When a session finishes or asks you</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={notifyState === "on"} disabled={notifyState === "blocked"} onSelect={e => (e.preventDefault(), toggleNotify())}>
          {notifyState === "blocked" ? "Notifications: blocked by Chrome" : "macOS notification, in another window"}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={isSound} onSelect={e => (e.preventDefault(), toggleSound())}>
          <span className="flex items-center gap-2">{isSound ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}A chime</span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={speechMode !== "off"} onSelect={e => (e.preventDefault(), toggleSpeech())}>
          <span className="flex items-center gap-2"><Anim.AudioLines size={14} />The Mac reads it aloud</span>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Sidebar() {
  const hasJira = !!jiraSetup.use()
  // The pipeline shows only where a team set it up (its stages' instructions).
  const hasPipeline = useLive(l => l.snapshot?.features?.pipeline === true)
  useEffect(() => void loadJira(), [])
  // Mail and Calendar (Google): the unread count, once it is connected.
  const mailCount = mailUnread.use()
  useEffect(watchGoogle, [])
  const cards = yours(useLive(l => l.snapshot?.cards) ?? [])
  const needsYou = useLive(l => l.snapshot?.pipelines.filter(waitsForYou).length) ?? 0
  const pipelines = useLive(l => l.snapshot?.pipelines)
  const jobs = useLive(l => l.snapshot?.jobs)
  const agents = usePipelineCounts(useMemo(() => [...(pipelines ?? []), ...(jobs ?? [])], [pipelines, jobs]))
  const version = useLive(l => l.snapshot?.version) // the commit the board runs
  const isConnected = useLive(l => l.isConnected)
  const shown = view.use()
  const last = lastSessionView.use()
  useEffect(() => void (isSessionView(shown) && lastSessionView.set(shown)), [shown])
  const open = cards.filter(c => c.column !== "done")
  const asking = open.filter(c => c.column === "asking").length
  const unread = open.filter(c => c.isUnread).length
  const go = (v: View) => () => view.set(v)
  const isOpen = useWide()
  const isDetail = limitsDetail.use()
  const width = widthOf(railOpen.use()) // its place in the layout; the detail widens it over the page
  useEffect(() => document.documentElement.style.setProperty("--side-w", width), [width])
  // The detail closes on a click outside the rail, or Esc.
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!isDetail) return
    const onDown = (e: PointerEvent) => !panel.current?.contains(e.target as Node) && limitsDetail.set(false)
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && limitsDetail.set(false)
    addEventListener("pointerdown", onDown, true)
    addEventListener("keydown", onKey)
    return () => (removeEventListener("pointerdown", onDown, true), removeEventListener("keydown", onKey))
  }, [isDetail])
  return (
    <aside data-sidebar className="relative z-40 h-full shrink-0" style={{ width }}>
    <div ref={panel} className={cn("absolute inset-y-0 left-0 flex flex-col gap-1 overflow-x-hidden border-r border-line bg-side py-3 transition-[width,box-shadow] duration-[380ms] ease-[cubic-bezier(0.32,0.72,0,1)]", isOpen ? "items-stretch px-2.5" : "items-center", isDetail && "shadow-pop")}
      style={{ width: isDetail ? DETAIL_W : width }}>
      <div className={cn("mb-2 flex h-10 items-center gap-2.5", isOpen ? "px-2.5" : "justify-center")} title={isConnected ? `Agent Center · live${version ? ` · ${version.commit}` : ""}` : "Agent Center · reconnecting…"}>
        <span className="relative shrink-0"><BrandMark /><i className={cn("absolute -right-1 -bottom-1 size-[7px] rounded-full ring-2 ring-side", isConnected ? "bg-work" : "bg-faint")} /></span>
        {isOpen && <b className="truncate text-sm font-[650] tracking-[-0.01em]">Agent Center</b>}
      </div>
      <nav aria-label="Sections" className={cn("flex flex-col gap-1", isOpen ? "items-stretch" : "items-center")}>
        <RailButton name="Sessions" label={<>Sessions <span className="text-faint">1–4</span></>} isOn={isSessionView(shown)} onClick={go(isSessionView(shown) ? shown : isSessionView(last) ? last : "inbox")}
          badge={asking > 0 ? <Badge tone="ask">{count(asking)}</Badge> : unread > 0 ? <Badge tone="new">{count(unread)}</Badge> : undefined}>
          <Anim.LayoutGrid size={18} />
        </RailButton>
        {hasJira && <RailButton name="Tickets" label={<>Tickets <span className="text-faint">5</span></>} isOn={shown === "tickets"} onClick={go("tickets")}><Ticket /></RailButton>}
        {hasJira && hasPipeline && (
          <RailButton name="Pipeline" label={<>Pipeline <span className="text-faint">6</span></>} isOn={shown === "pipeline"} onClick={go("pipeline")}
            badge={needsYou > 0 ? <Badge tone="ask">{count(needsYou)}</Badge> : agents.toRead > 0 ? <Badge tone="new">{count(agents.toRead)}</Badge> : agents.working > 0 ? <Badge tone="work">{count(agents.working)}</Badge> : undefined}>
            <Workflow />
          </RailButton>
        )}
        <RailButton name="Mail" label={<>Mail <span className="text-faint">8</span></>} isOn={shown === "mail"} onClick={go("mail")} badge={mailCount > 0 ? <Badge tone="new">{count(mailCount)}</Badge> : undefined}><Mail /></RailButton>
        <RailButton name="Calendar" label={<>Calendar <span className="text-faint">9</span></>} isOn={shown === "calendar"} onClick={go("calendar")}><CalendarDays /></RailButton>
        <RailButton name="SSH Center" label={<>SSH Center <span className="text-faint">7</span></>} isOn={shown === "ssh"} onClick={go("ssh")}><TerminalSquare /></RailButton>
      </nav>
      <span className="flex-1" />
      <div className={cn("flex flex-col gap-1", isOpen ? "items-stretch" : "items-center")}>
        <LimitsDetail cards={cards} />
        <LimitsRing />
        <CustomizeButton isSlim={!isOpen} />
        <RailButton name="General context" wide="General context" label="General context: ~/.claude/CLAUDE.md, what Claude reads in every session" onClick={() => openDialog({ kind: "context" })}><BookText /></RailButton>
        <AlertsMenu />
        <RailButton label="Settings" onClick={() => openDialog({ kind: "setup" })}><Anim.Settings size={18} /></RailButton>
        <RailButton name="Guide" label={<>Guide <span className="text-faint">?</span></>} onClick={() => openDialog({ kind: "help" })}><CircleHelp /></RailButton>
        <RailButton name={railOpen.get() ? "Fold the rail" : "Open the rail"} label={railOpen.get() ? "Fold to icons" : "Show the names"} onClick={() => (limitsDetail.set(false), railOpen.set(!railOpen.get()))}>
          {railOpen.get() ? <PanelLeftClose /> : <PanelLeftOpen />}
        </RailButton>
      </div>
    </div>
    </aside>
  )
}

// The app's mark: the icon chosen in Settings (lib/app-icon.ts) without its
// tile; the halftone one drawn again on a coarser grid, in the brand colour,
// so it reads at the sidebar's size.
const MARK = (() => {
  const out: { x: number; y: number; r: number; o: number }[] = []
  for (let j = -3; j <= 3; j++)
    for (let i = -3; i <= 3; i++) {
      const d = Math.hypot(i, j) / 3.4
      if (d > 1) continue
      const light = Math.max(0, 1 - Math.hypot((i + 1.4) / 3.4, (j + 1.6) / 3.4) * 0.75)
      out.push({ x: 10 + i * 2.6, y: 10 + j * 2.6, r: Math.max(0.35, 1.25 * Math.sqrt(1 - d * d) * (0.4 + 0.6 * light)), o: 0.45 + 0.55 * light })
    }
  return out
})()
function BrandMark() {
  const icon = appIcon.use() ?? "halftone"
  if (icon !== "halftone") return <img src={`/icons/${icon}-mark.svg`} alt="" className="size-5 flex-none" />
  return (
    <svg viewBox="0 0 20 20" className="size-5 flex-none text-brand" aria-hidden>
      {MARK.map(m => <circle key={`${m.x}-${m.y}`} cx={m.x} cy={m.y} r={m.r} fill="currentColor" opacity={m.o} />)}
    </svg>
  )
}
