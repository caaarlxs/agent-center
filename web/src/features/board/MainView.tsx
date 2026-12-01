// What the board's main area shows: the view chosen (Inbox, Board, Canvas,
// Tiers; keys 1 2 3 4), its own tools at the top, and a skeleton until the
// first snapshot. The canvas needs room: in a window under 860 px the inbox
// stands in for it (main.js:111-135).
import { lazy, Suspense, useRef, useSyncExternalStore } from "react"
import { useLive } from "@/lib/live"
import { repoFilter } from "@/app/view-state"
import { cn } from "@/lib/utils"
import { lazyView } from "@/lib/lazy-view"
import { useIsDots } from "@/lib/board-style"
import type { View } from "./order"
import { useFlip } from "./flip"
import { GoogleGate } from "@/features/google/Gate"
import { dragging, groupBy, showDone, useBoardCards, view as viewStore, whereTo } from "./state"
import { Board, Inbox, Tiers, useViewCards } from "./Views"

const NARROW = "(max-width: 860px)"
const useNarrow = () =>
  useSyncExternalStore(
    l => {
      const mq = matchMedia(NARROW)
      mq.addEventListener("change", l)
      return () => mq.removeEventListener("change", l)
    },
    () => matchMedia(NARROW).matches,
  )

// The view the window shows (the canvas falls back to the inbox when narrow).
export function useShownView(): View {
  const chosen = viewStore.use()
  const isNarrow = useNarrow()
  return isNarrow && chosen === "canvas" ? "inbox" : chosen
}

// The Tickets view (Jira) loads the first time it shows.
const Tickets = lazyView(() => import("@/features/jira/Tickets").then(m => m.Tickets))
const PipelineView = lazyView(() => import("@/features/jira/PipelineView").then(m => m.PipelineView))

// SSH Center: xterm.js loads the first time it shows.
const SshCenter = lazyView(() => import("@/features/ssh/SshCenter").then(m => m.SshCenter))
// SQL: Monaco and the grid load the first time it shows.
const SqlView = lazyView(() => import("@/features/sql/SqlView").then(m => m.SqlView))

// Mail and Calendar (Google): they load the first time they show.
const MailView = lazyView(() => import("@/features/google/MailView").then(m => m.MailView))
const CalendarView = lazyView(() => import("@/features/google/CalendarView").then(m => m.CalendarView))

// React Flow and the canvas load the first time the canvas shows.
const Canvas = lazyView(() => import("@/features/canvas/Canvas").then(m => m.Canvas))

// The canvas's field of dots, behind the board, the tiers and the pipeline too (Dots style);
// its shader loads only then, and nothing stands in for it meanwhile.
const DotField = lazy(() => import("@/features/canvas/Backdrop").then(m => ({ default: m.Backdrop })))

export const VIEW_TITLE: Record<View, string> = { inbox: "Inbox", board: "Board", canvas: "Canvas", tiers: "Tiers", tickets: "Tickets", pipeline: "Pipeline", ssh: "SSH Center", mail: "Mail", calendar: "Calendar", sql: "SQL" }

export function MainView() {
  const view = useShownView()
  const hasData = useLive(l => !!l.snapshot)
  const allCards = useBoardCards()
  const cards = useViewCards(allCards)
  const isDragging = !!dragging.use()
  const root = useRef<HTMLDivElement>(null)
  const hasField = useIsDots() && (view === "board" || view === "tiers" || view === "pipeline")
  const scope = `${view}|${groupBy.use()}|${repoFilter.use()}|${showDone.use()}|${hasData}`
  // The canvas runs its own (Canvas.tsx), once React Flow has drawn.
  useFlip(root, scope, whereTo, view !== "canvas")
  if (view === "canvas" && hasData) return <Canvas />
  if (view === "ssh") return <SshCenter />
  if (view === "sql") return <SqlView />
  if (view === "mail") return <GoogleGate what="mail"><MailView /></GoogleGate>
  if (view === "calendar") return <GoogleGate what="calendar"><CalendarView /></GoogleGate>
  return (
    <div ref={root} className={cn("absolute inset-0 flex flex-col", isDragging && "is-dragging")}>
      {hasField && <Suspense fallback={null}><DotField /></Suspense>}
      <div className="relative min-h-0 flex-1 overflow-auto">
        {!hasData ? (
          <div className="flex max-w-[900px] flex-col gap-2.5 p-5">
            {[1, 2, 3, 4, 5].map(i => <i key={i} className="block h-[52px] animate-shimmer rounded-[9px] bg-[linear-gradient(90deg,var(--hover),var(--press),var(--hover))] bg-[length:200%_100%]" />)}
          </div>
        ) : view === "canvas" ? null : view === "board" ? <Board cards={cards} /> : view === "tiers" ? <Tiers cards={cards} /> : view === "tickets" ? <Tickets cards={allCards} /> : view === "pipeline" ? <PipelineView /> : <Inbox cards={cards} />}
      </div>
    </div>
  )
}
