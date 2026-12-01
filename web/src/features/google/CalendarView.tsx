// Calendar (key 9): your Google Calendar's week, in hours, the all-day ones
// on top and a line at the time now; or its month, each day with its events
// (a day's number opens its week). An event opens beside it: when, where,
// its Meet, who comes and how they answered, and Yes / Maybe / No when you
// are invited. New event (or a click on an empty hour) makes one in a panel
// beside the week (EventPanel.tsx): it sits on the week as you set it, to
// drag to another time or day and stretch from its bottom edge, and the
// guests' busy times are drawn on the week, a colour each, so the free time
// shows at a glance.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { AlignLeft, CalendarCheck, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, ExternalLink, HelpCircle, MapPin, Plus, RefreshCw, Trash2, Users, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { get, post } from "@/lib/api"
import { persistedStore } from "@/lib/store"
import { cn } from "@/lib/utils"
import { cached, keep, weekKey } from "./cache"
import { freeOf, laneColor } from "./Availability"
import { type Draft, EventPanel } from "./EventPanel"
import { google } from "./google"
import { type Busy, type Guest, labelOf, useBusy } from "./invite"

type Ev = {
  id: string; title: string; start: string; end: string; isAllDay: boolean; location: string; description: string
  meet: string | null; link: string; status: string; myResponse: string | null; isOrganizer: boolean; organizer: string
  attendees: { email: string; name: string; response: string; isSelf: boolean; isOrganizer: boolean }[]; color: string | null
}

const HOUR = 48 // px per hour
const DAY_MS = 86_400_000
const startOfWeek = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)) // Monday
  return x
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
const hm = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
const QUARTER = 15 * 60_000
const dayStartOf = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime()

// Google's event colours (colorId 1-11), and the accent for the rest.
const COLORS: Record<string, string> = { "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73", "5": "#f6bf26", "6": "#f4511e", "7": "#039be5", "8": "#616161", "9": "#3f51b5", "10": "#0b8043", "11": "#d50000" }
const colorOf = (e: Ev) => (e.color && COLORS[e.color]) || "var(--brand)"

export function CalendarView() {
  // The day the view is built around: its week, or its month.
  const [week, setWeek] = useState(() => new Date())
  const view = calView.use()
  const [events, setEvents] = useState<Ev[] | null>(null)
  const [isLoading, setLoading] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const openAt = (id: string, el: HTMLElement) => (setOpenId(id), setAnchor(el.getBoundingClientRect()))
  // The event being made, and its guests: drawn on the week while the panel is open.
  const [draft, setDraft] = useState<Draft | null>(null)
  const [guests, setGuests] = useState<Guest[]>([])
  const draftRef = useRef(draft)
  draftRef.current = draft
  const newDraft = (start: number) => (setDraft({ start, end: start + 30 * 60_000, isAllDay: false, title: draftRef.current?.title ?? "" }), setOpenId(null))
  const closeDraft = () => (setDraft(null), setGuests([]))
  const [now, setNow] = useState(() => new Date())
  const scroller = useRef<HTMLDivElement>(null)
  // The week of `week`, or the weeks its month covers (from the Monday before the 1st to the Sunday after its last day).
  const first = new Date(week.getFullYear(), week.getMonth(), 1)
  const from = startOfWeek(view === "week" ? week : first)
  const count = view === "week" ? 7 : Math.ceil(((first.getDay() + 6) % 7 + new Date(week.getFullYear(), week.getMonth() + 1, 0).getDate()) / 7) * 7
  const range = useMemo(() => Array.from({ length: count }, (_, i) => addDays(from, i)), [from.getTime(), count]) // eslint-disable-line react-hooks/exhaustive-deps

  // What is kept follows what you change (an answer, an event made or deleted).
  const shownKey = useRef("")
  useEffect(() => void (events && shownKey.current && keep(shownKey.current, events, { persist: true })), [events])
  const load = useCallback(async () => {
    // The week (or day) opens with what it showed last (cache.ts), then Google's answer.
    const key = weekKey(range[0]!, range.length)
    shownKey.current = key
    setEvents(cached<Ev[]>(key) ?? null)
    setLoading(true)
    try {
      const to = addDays(range[range.length - 1]!, 1)
      const r = await get<{ events: Ev[] }>(`/api/calendar/events?from=${encodeURIComponent(range[0]!.toISOString())}&to=${encodeURIComponent(to.toISOString())}`)
      keep(key, r.events, { persist: true })
      if (shownKey.current !== key) return // you went to another week meanwhile
      setEvents(r.events)
    } catch (err) {
      toast((err as Error).message)
      setEvents(e => e ?? [])
    }
    setLoading(false)
  }, [range])
  useEffect(() => void load(), [load])
  // The guests' busy times, for the days in view.
  const canBusy = !!google.use()?.can?.busy
  const viewFrom = range[0]!.getTime()
  const viewTo = addDays(range[range.length - 1]!, 1).getTime()
  const { busy, error: busyError, isLoading: isBusyLoading } = useBusy(guests.map(g => g.email), viewFrom, viewTo, !!draft && !draft.isAllDay && guests.length > 0 && canBusy)
  // The event moved to a day out of view (Find a time, a date typed): the view goes there, and to its hour.
  useEffect(() => {
    if (!draft) return
    if (draft.start < viewFrom || draft.start >= viewTo) setWeek(new Date(draft.start))
    const timer = setTimeout(() => document.querySelector("[data-ghost]")?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.start])
  // Dragged on the week: the whole event (it keeps its length), or its end.
  const dragDraft = (e: React.PointerEvent<HTMLElement>, part: "move" | "end") => {
    const d0 = draftRef.current
    if (!d0 || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const length = d0.end - d0.start
    const timeAt = (x: number, y: number) => {
      const col = [...document.querySelectorAll<HTMLElement>("[data-day]")].find(c => {
        const r = c.getBoundingClientRect()
        return x >= r.left && x < r.right
      })
      return col ? Number(col.dataset.day) + ((y - col.getBoundingClientRect().top) / HOUR) * 3_600_000 : null
    }
    const grab = (timeAt(e.clientX, e.clientY) ?? d0.start) - d0.start
    const move = (ev: PointerEvent) => {
      const t = timeAt(ev.clientX, ev.clientY)
      const d = draftRef.current
      if (t === null || !d) return
      if (part === "move") {
        const start = Math.round((t - grab) / QUARTER) * QUARTER
        if (start !== d.start) setDraft({ ...d, start, end: start + length })
      } else {
        const end = Math.max(d.start + QUARTER, Math.round(t / QUARTER) * QUARTER)
        if (end !== d.end) setDraft({ ...d, end })
      }
    }
    const up = () => (el.removeEventListener("pointermove", move), el.removeEventListener("pointerup", up), el.removeEventListener("pointercancel", up))
    el.addEventListener("pointermove", move)
    el.addEventListener("pointerup", up)
    el.addEventListener("pointercancel", up)
  }
  useEffect(() => {
    const t = setInterval(() => (setNow(new Date()), document.visibilityState === "visible" && void load()), 120_000)
    return () => clearInterval(t)
  }, [load])
  // The week opens at the hour now (or 8:00), not at midnight: at first, and back from the month.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (Math.min(new Date().getHours(), 20) - 1.5) * HOUR)
  }, [view])

  const allDay = (events ?? []).filter(e => e.isAllDay)
  const timed = (events ?? []).filter(e => !e.isAllDay)
  const open = events?.find(e => e.id === openId) ?? null
  const title = view === "week"
    ? `${range[0]!.toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${range[6]!.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
    : first.toLocaleDateString(undefined, { month: "long", year: "numeric" })
  const step = (n: number) => setWeek(w => (view === "week" ? addDays(w, n * 7) : new Date(w.getFullYear(), w.getMonth() + n, 1)))
  const openWeek = (d: Date) => (calView.set("week"), setWeek(d))

  return (
    <div className="absolute inset-0 flex min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-2">
          <Button variant="outline" size="sm" onClick={() => (setWeek(new Date()), setNow(new Date()))}>Today</Button>
          <Button variant="ghost" size="icon-sm" title="Before" onClick={() => step(-1)}><ChevronLeft /></Button>
          <Button variant="ghost" size="icon-sm" title="After" onClick={() => step(1)}><ChevronRight /></Button>
          <b className="ml-1 truncate text-[14px] font-[650] first-letter:uppercase">{title}</b>
          {isLoading && <Spinner className="ml-1 size-3.5" />}
          <span className="flex-1" />
          <div className="inline-flex rounded-lg border border-line-strong bg-surface p-0.5">
            {(["week", "month"] as const).map(v => (
              <button key={v} onClick={() => {
                calView.set(v)
                // To the month of the week in view: today's when today is in it, else its middle day's.
                if (v === "month") setWeek(w => (startOfWeek(w).getTime() === startOfWeek(new Date()).getTime() ? new Date() : addDays(startOfWeek(w), 3)))
              }}
                className={cn("h-6 rounded-md px-2.5 text-[12.5px] font-[550]", view === v ? "bg-text text-bg" : "text-text-muted hover:text-text")}>{v === "week" ? "Week" : "Month"}</button>
            ))}
          </div>
          <Button variant="ghost" size="icon-sm" title="Refresh" onClick={() => void load()}><RefreshCw /></Button>
          {!draft && <Button size="sm" className="gap-1.5" onClick={() => {
            const s = new Date()
            s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0)
            newDraft(s.getTime())
          }}><Plus className="size-3.5" />New event</Button>}
        </div>
        {view === "month" ? (
          <MonthGrid days={range} month={first.getMonth()} now={now} events={events ?? []} draft={draft} onOpen={openAt} onWeek={openWeek}
            onPick={d => {
              const dr = draftRef.current
              // A day picked: the event being made moves there at its time; else a new one, at 9:00.
              if (dr) setDraft({ ...dr, start: dr.start - dayStartOf(dr.start) + d.getTime(), end: dr.end - dayStartOf(dr.start) + d.getTime() })
              else newDraft(new Date(d).setHours(9, 0, 0, 0))
            }} />
        ) : (<>
        {/* The days' heads, and the all-day events under them. */}
        <div className="flex shrink-0 overflow-y-hidden border-b border-line bg-surface [scrollbar-gutter:stable]">
          <div className="w-14 shrink-0" />
          {range.map(d => {
            const today = sameDay(d, now)
            const these = allDay.filter(e => new Date(e.start + "T00:00") <= d && d < new Date(e.end + "T00:00"))
            return (
              <div key={d.toISOString()} className="min-w-0 flex-1 border-l border-line px-1 pt-1.5 pb-1">
                <div className="flex items-baseline gap-1.5 px-1">
                  <span className={cn("text-[11px] font-semibold uppercase", today ? "text-brand" : "text-faint")}>{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
                  <span className={cn("inline-flex size-6 items-center justify-center rounded-full text-[14px] font-[650] tabular-nums", today && "bg-brand text-brand-text")}>{d.getDate()}</span>
                </div>
                <div className="mt-1 flex flex-col gap-0.5">
                  {draft?.isAllDay && d.getTime() >= dayStartOf(draft.start) && d.getTime() <= dayStartOf(draft.end) && (
                    <span data-ghost className="truncate rounded border-2 border-dashed border-brand bg-brand/20 px-1.5 text-[11.5px] font-semibold text-text">{draft.title || "(No title)"}</span>
                  )}
                  {these.map(e => (
                    <button key={e.id} data-event onClick={ev => openAt(e.id, ev.currentTarget)} className="truncate rounded px-1.5 py-px text-left text-[11.5px] font-medium text-white" style={{ background: colorOf(e) }}>{e.title}</button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <div className="relative flex" style={{ height: 24 * HOUR }}>
            <div className="w-14 shrink-0">
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="relative text-right text-[10.5px] text-faint tabular-nums" style={{ height: HOUR }}>
                  {h > 0 && <span className="absolute -top-2 right-2">{new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" })}</span>}
                </div>
              ))}
            </div>
            {range.map(d => (
              <DayColumn key={d.toISOString()} day={d} now={now} events={timed.filter(e => sameDay(new Date(e.start), d) || (new Date(e.start) < d && new Date(e.end) > d))}
                openId={openId} onOpen={openAt} draft={draft && !draft.isAllDay ? draft : null} guests={draft ? guests : []} busy={draft ? busy : null} onDrag={dragDraft}
                onPick={start => {
                  const d = draftRef.current
                  // With an event being made, a click moves it there (it keeps its length).
                  if (d && !d.isAllDay) setDraft({ ...d, start: start.getTime(), end: start.getTime() + (d.end - d.start) })
                  else newDraft(start.getTime())
                }} />
            ))}
          </div>
        </div>
        </>)}
      </div>
      {open && anchor && (
        <EventPopover key={open.id} e={open} anchor={anchor} onClose={() => setOpenId(null)}
          onChange={e => setEvents(prev => prev?.map(x => (x.id === e.id ? e : x)) ?? null)}
          onGone={id => (setOpenId(null), setEvents(prev => prev?.filter(x => x.id !== id) ?? null))} />
      )}
      {draft && (
        <EventPanel<Ev> draft={draft} onDraft={setDraft} guests={guests} onGuests={setGuests} busy={busy} isBusyLoading={isBusyLoading} busyError={busyError}
          onClose={closeDraft} onMade={e => (closeDraft(), setEvents(prev => [...(prev ?? []), e]))} />
      )}
    </div>
  )
}

const calView = persistedStore<"week" | "month">("calView", "week")
const MONTH_SHOWN = 3 // events a day shows in the month; the rest: "+N more", its week

// The month: a week a row, each day with its events (all-day first, then by
// time), the one being made among them. A click on a day makes an event
// there (or moves the one being made); its number, or "+N more", opens its week.
function MonthGrid({ days, month, now, events, draft, onOpen, onPick, onWeek }: {
  days: Date[]; month: number; now: Date; events: Ev[]; draft: Draft | null
  onOpen: (id: string, el: HTMLElement) => void; onPick: (day: Date) => void; onWeek: (day: Date) => void
}) {
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7))
  const of = (d: Date) => {
    const dayEnd = addDays(d, 1).getTime()
    return events
      .filter(e => (e.isAllDay ? new Date(e.start + "T00:00") <= d && d < new Date(e.end + "T00:00") : new Date(e.start).getTime() < dayEnd && new Date(e.end).getTime() > d.getTime() && (sameDay(new Date(e.start), d) || new Date(e.start) < d)))
      .sort((a, b) => Number(b.isAllDay) - Number(a.isAllDay) || a.start.localeCompare(b.start))
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-7 border-b border-line bg-surface">
        {days.slice(0, 7).map(d => <span key={d.getDay()} className="border-l border-line px-2 py-1.5 text-[11px] font-semibold text-faint uppercase first:border-l-0">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>)}
      </div>
      <div className="grid min-h-0 flex-1" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
        {weeks.map(w => (
          <div key={w[0]!.toISOString()} className="grid min-h-0 grid-cols-7 border-b border-line last:border-b-0">
            {w.map(d => {
              const list = of(d)
              const isToday = sameDay(d, now)
              const isOther = d.getMonth() !== month
              const hasDraft = !!draft && dayStartOf(draft.start) === d.getTime()
              const room = MONTH_SHOWN - Number(hasDraft)
              const shown = list.slice(0, list.length > room + 1 ? room : room + 1)
              const more = list.length - shown.length
              return (
                <div key={d.toISOString()} onClick={e => e.target === e.currentTarget && onPick(d)}
                  className={cn("flex min-h-0 min-w-0 cursor-pointer flex-col gap-px overflow-hidden border-l border-line px-1 pt-1 pb-0.5 first:border-l-0 hover:bg-hover/40", isOther && "bg-side/60", isToday && "bg-[var(--select)]")}>
                  <button type="button" onClick={() => onWeek(d)} title="Open its week"
                    className={cn("mb-0.5 inline-flex size-6 shrink-0 items-center justify-center self-start rounded-full text-[12.5px] font-[650] tabular-nums hover:bg-hover", isToday && "bg-brand text-brand-text hover:bg-brand", isOther && !isToday && "text-faint")}>{d.getDate()}</button>
                  {hasDraft && (
                    <span data-ghost className="truncate rounded border-2 border-dashed border-brand bg-brand/20 px-1 text-[11.5px] leading-[16px] font-semibold">{draft!.isAllDay ? "" : `${hm(new Date(draft!.start))} `}{draft!.title || "(No title)"}</span>
                  )}
                  {shown.map(e => e.isAllDay ? (
                    <button key={e.id} data-event onClick={ev => onOpen(e.id, ev.currentTarget)} title={e.title}
                      className="truncate rounded px-1.5 text-left text-[11.5px] leading-[18px] font-medium text-white" style={{ background: colorOf(e) }}>{e.title}</button>
                  ) : (
                    <button key={e.id} data-event onClick={ev => onOpen(e.id, ev.currentTarget)} title={`${hm(new Date(e.start))} – ${hm(new Date(e.end))} · ${e.title}`}
                      className={cn("flex min-w-0 items-center gap-1.5 rounded px-1 text-left text-[11.5px] leading-[18px] hover:bg-hover", e.myResponse === "declined" && "text-faint line-through")}>
                      <i className="size-2 shrink-0 rounded-full" style={{ background: colorOf(e) }} />
                      <span className="shrink-0 text-text-muted tabular-nums">{hm(new Date(e.start))}</span>
                      <span className="min-w-0 truncate font-medium">{e.title}</span>
                    </button>
                  ))}
                  {more > 0 && <button type="button" onClick={() => onWeek(d)} className="self-start rounded px-1 text-[11px] font-semibold text-text-muted hover:bg-hover hover:text-text">+{more} more</button>}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

// One day's hours: its events side by side when they overlap, the line at
// now, and a click on an empty hour starts a new event there.
function DayColumn({ day, now, events, openId, onOpen, onPick, draft, guests, busy, onDrag }: {
  day: Date; now: Date; events: Ev[]; openId: string | null; onOpen: (id: string, el: HTMLElement) => void; onPick: (start: Date) => void
  draft: Draft | null; guests: Guest[]; busy: Busy | null; onDrag: (e: React.PointerEvent<HTMLElement>, part: "move" | "end") => void
}) {
  const dayStart = day.getTime()
  const placed = useMemo(() => {
    const items = events
      .map(e => ({ e, top: Math.max(0, (new Date(e.start).getTime() - dayStart) / 3_600_000), bottom: Math.min(24, (new Date(e.end).getTime() - dayStart) / 3_600_000) }))
      .sort((a, b) => a.top - b.top || b.bottom - a.bottom)
    // Columns within each group of events that overlap.
    const out: { e: Ev; top: number; bottom: number; col: number; cols: number }[] = []
    let group: typeof out = []
    let groupEnd = -1
    const flush = () => {
      const cols = Math.max(1, ...group.map(g => g.col + 1))
      group.forEach(g => (g.cols = cols))
      out.push(...group)
      group = []
    }
    for (const it of items) {
      if (it.top >= groupEnd && group.length) flush()
      const used = new Set(group.filter(g => g.bottom > it.top).map(g => g.col))
      let col = 0
      while (used.has(col)) col++
      group.push({ ...it, col, cols: 1 })
      groupEnd = Math.max(groupEnd, it.bottom)
    }
    if (group.length) flush()
    return out
  }, [events, dayStart])
  const isToday = sameDay(day, now)
  const nowTop = ((now.getTime() - dayStart) / 3_600_000) * HOUR
  const dayEnd = dayStart + DAY_MS
  const hourOf = (t: number) => (Math.min(dayEnd, Math.max(dayStart, t)) - dayStart) / 3_600_000
  // Each guest's busy times this day, a colour each.
  const lanes = guests.map((g, i) => ({ g, i, color: laneColor(g.email), blocks: (busy?.byEmail[g.email.toLowerCase()]?.busy ?? []).filter(b => b.end > dayStart && b.start < dayEnd) }))
  const ghost = draft && draft.end > dayStart && draft.start < dayEnd ? { top: hourOf(draft.start), bottom: hourOf(draft.end) } : null
  const isClash = !!draft && guests.some(g => freeOf(busy, g.email, draft.start, draft.end) === "busy")
  const gutter = lanes.some(l => l.blocks.length) ? guests.length * 6 + 2 : 0 // room at the right for the guests' bars
  return (
    <div data-day={dayStart} className="relative min-w-0 flex-1 border-l border-line"
      onClick={e => {
        if (e.target !== e.currentTarget) return
        const y = e.nativeEvent.offsetY
        const start = new Date(dayStart + Math.floor((y / HOUR) * 2) * 30 * 60_000)
        onPick(start)
      }}
      style={{ backgroundImage: `repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px ${HOUR}px)`, backgroundColor: isToday ? "var(--select)" : undefined }}>
      {/* The guests' busy times, behind the events: a hatch in each one's colour. */}
      {lanes.flatMap(({ g, color, blocks }) => blocks.map(b => (
        <i key={`${g.email}-${b.start}`} className="pointer-events-none absolute right-0 left-0"
          style={{ top: hourOf(b.start) * HOUR, height: Math.max(2, (hourOf(b.end) - hourOf(b.start)) * HOUR), background: `repeating-linear-gradient(135deg, color-mix(in srgb, ${color} 17%, transparent) 0 4px, transparent 4px 9px)` }} />
      )))}
      {placed.map(({ e, top, bottom, col, cols }) => {
        const h = Math.max(18, (bottom - top) * HOUR - 2)
        const declined = e.myResponse === "declined"
        const pending = e.myResponse === "needsAction"
        return (
          <button key={e.id} data-event onClick={ev => onOpen(e.id, ev.currentTarget)} title={e.title}
            className={cn("absolute overflow-hidden rounded-md px-1.5 py-0.5 text-left text-[11.5px] leading-tight text-white shadow-[0_1px_2px_rgb(0_0_0/0.15)] transition-[filter] hover:brightness-110",
              openId === e.id && "ring-2 ring-text ring-offset-1 ring-offset-surface", declined && "line-through opacity-50", pending && "border border-dashed border-white/70")}
            style={{ top: top * HOUR + 1, height: h, left: `calc((100% - ${gutter}px) * ${col / cols} + 2px)`, width: `calc((100% - ${gutter}px) / ${cols} - 4px)`, background: pending ? `color-mix(in srgb, ${colorOf(e)} 55%, transparent)` : colorOf(e) }}>
            <b className="block truncate font-semibold">{e.title}</b>
            {h > 30 && <span className="block truncate opacity-85">{hm(new Date(e.start))} – {hm(new Date(e.end))}</span>}
            {h > 48 && e.location && <span className="block truncate opacity-75">{e.location}</span>}
          </button>
        )
      })}
      {/* Who is busy: a bar each at the right edge, over the events. */}
      {lanes.flatMap(({ g, i, color, blocks }) => blocks.map(b => (
        <i key={`${g.email}-bar-${b.start}`} title={`${labelOf(g)} · busy ${hm(new Date(b.start))} – ${hm(new Date(b.end))}`}
          className="absolute z-[2] w-[4px] rounded-full ring-1 ring-surface"
          style={{ right: 2 + i * 6, top: hourOf(b.start) * HOUR + 1, height: Math.max(4, (hourOf(b.end) - hourOf(b.start)) * HOUR - 2), background: color }} />
      )))}
      {/* The event being made: drag it to move it, its bottom edge to stretch it. */}
      {ghost && draft && (
        <div data-ghost onPointerDown={e => onDrag(e, "move")} onClick={e => e.stopPropagation()}
          className={cn("absolute right-1 left-1 z-[3] cursor-grab touch-none overflow-hidden rounded-md border-2 px-1.5 py-0.5 text-[11.5px] leading-tight shadow-pop select-none active:cursor-grabbing",
            isClash ? "border-bad bg-[color-mix(in_srgb,var(--bad)_22%,var(--surface))]" : "border-brand bg-[color-mix(in_srgb,var(--brand)_24%,var(--surface))]")}
          style={{ top: ghost.top * HOUR + 1, height: Math.max(20, (ghost.bottom - ghost.top) * HOUR - 2) }}>
          <b className="block truncate font-semibold">{draft.title || "(No title)"}</b>
          <span className="block truncate text-text-muted tabular-nums">{hm(new Date(draft.start))} – {hm(new Date(draft.end))}</span>
          <i onPointerDown={e => onDrag(e, "end")} className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize" />
        </div>
      )}
      {isToday && nowTop >= 0 && nowTop <= 24 * HOUR && (
        <div className="pointer-events-none absolute right-0 left-0 z-[1] h-0.5 bg-bad" style={{ top: nowTop }}><i className="absolute -top-[3px] -left-1 size-2 rounded-full bg-bad" /></div>
      )}
    </div>
  )
}

const RESPONSE_TEXT: Record<string, string> = { accepted: "Going", declined: "Not going", tentative: "Maybe", needsAction: "Awaiting" }
const RESPONSE_BADGE: Record<string, { icon: typeof Check; className: string }> = {
  accepted: { icon: Check, className: "bg-work text-white" },
  declined: { icon: X, className: "bg-bad text-white" },
  tentative: { icon: HelpCircle, className: "bg-ask text-white" },
}
const RSVP = [
  { key: "accepted", label: "Yes", icon: Check, on: "bg-work text-white border-work" },
  { key: "tentative", label: "Maybe", icon: HelpCircle, on: "bg-ask text-white border-ask" },
  { key: "declined", label: "No", icon: X, on: "bg-bad text-white border-bad" },
]
const initialsOf = (s: string) => s.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join("") || "?"
const hueOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 11)
const meetCode = (url: string) => url.replace(/^https?:\/\/meet\.google\.com\//, "").split("?")[0] ?? ""

// One row of the card: an icon in its own column, what it says beside it.
function Line({ icon: Icon, children }: { icon: typeof Clock; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[20px_1fr] items-start gap-3">
      <Icon className="mt-[3px] size-4 text-faint" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

// An event, in a card beside it on the grid (as Google Calendar shows one):
// its colour, title and time; the call; Yes / Maybe / No when invited; who
// comes, with how they answered; the description. Esc or a click outside closes it.
function EventPopover({ e, anchor, onClose, onChange, onGone }: { e: Ev; anchor: DOMRect; onClose: () => void; onChange: (e: Ev) => void; onGone: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; side: "right" | "left" } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [allGuests, setAllGuests] = useState(false)
  const W = 400
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 400
    const right = anchor.right + 10
    const side = right + W <= innerWidth - 12 ? "right" : "left"
    const left = side === "right" ? right : Math.max(12, anchor.left - W - 10)
    const top = Math.min(Math.max(64, anchor.top - 12), innerHeight - h - 12)
    setPos({ left, top: Math.max(12, top), side })
  }, [anchor, allGuests])
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && (ev.stopPropagation(), onClose())
    const onDown = (ev: MouseEvent) => {
      const t = ev.target as Element
      if (!ref.current?.contains(t) && !t.closest?.("[data-event]")) onClose()
    }
    window.addEventListener("keydown", onKey, true)
    window.addEventListener("mousedown", onDown, true)
    return () => (window.removeEventListener("keydown", onKey, true), window.removeEventListener("mousedown", onDown, true))
  }, [onClose])

  const start = new Date(e.start)
  const end = new Date(e.end)
  const day = start.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })
  const minutes = Math.round((end.getTime() - start.getTime()) / 60_000)
  const length = minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`
  const answer = async (response: string) => {
    setBusy(response)
    try {
      onChange((await post<{ event: Ev }>("/api/calendar/respond", { id: e.id, response })).event)
    } catch (err) {
      toast((err as Error).message)
    }
    setBusy(null)
  }
  const remove = async () => {
    if (!confirm(`Delete “${e.title}”?${e.attendees.length > 1 ? " Its guests are told." : ""}`)) return
    try {
      await post("/api/calendar/delete", { id: e.id })
      toast("Event deleted")
      onGone(e.id)
    } catch (err) {
      toast((err as Error).message)
    }
  }
  const counts = e.attendees.reduce<Record<string, number>>((c, a) => ((c[a.response] = (c[a.response] ?? 0) + 1), c), {})
  const summary = [counts.accepted && `${counts.accepted} yes`, counts.tentative && `${counts.tentative} maybe`, counts.declined && `${counts.declined} no`, counts.needsAction && `${counts.needsAction} awaiting`].filter(Boolean).join(" · ")
  // You first, then the organizer, then who said yes, maybe, nothing, no.
  const ORDER: Record<string, number> = { accepted: 0, tentative: 1, needsAction: 2, declined: 3 }
  const guests = [...e.attendees].sort((a, b) => Number(b.isOrganizer) - Number(a.isOrganizer) || (ORDER[a.response] ?? 2) - (ORDER[b.response] ?? 2))
  const shown = allGuests ? guests : guests.slice(0, 6)
  const urlIn = /(https?:\/\/[^\s<>"]+)/
  const color = colorOf(e)

  return (
    <div ref={ref} role="dialog" aria-label={e.title}
      className={cn("fixed z-40 flex max-h-[calc(100vh-24px)] flex-col overflow-hidden rounded-[14px] border border-line bg-raised shadow-pop", pos ? "animate-in fade-in-0 zoom-in-[0.97] [animation-duration:140ms] [animation-timing-function:var(--ease-out)]" : "invisible")}
      style={{ width: W, left: pos?.left ?? 0, top: pos?.top ?? 0, transformOrigin: pos?.side === "left" ? "right top" : "left top" }}>
      <i aria-hidden className="h-1.5 shrink-0" style={{ background: color }} />
      <div className="flex shrink-0 items-center justify-end gap-0.5 px-2 pt-1.5">
        <a className="inline-flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-hover hover:text-text" href={e.link} target="_blank" rel="noreferrer" title="Open in Google Calendar"><ExternalLink className="size-4" /></a>
        {e.isOrganizer && <Button variant="ghost" size="icon-sm" title="Delete" onClick={remove}><Trash2 /></Button>}
        <Button variant="ghost" size="icon-sm" title="Close (Esc)" onClick={onClose}><X /></Button>
      </div>
      <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-0.5 pb-5">
        <div className="grid grid-cols-[20px_1fr] items-start gap-3">
          <i className="mt-[7px] size-3.5 rounded-[4px]" style={{ background: color }} />
          <div className="min-w-0">
            <h3 className="m-0 text-[19px] leading-snug font-[650] tracking-[-0.015em]">{e.title}</h3>
            <p className="mt-1 mb-0 text-[13px] text-text-muted first-letter:uppercase">
              {day}{!e.isAllDay && <> · <span className="text-text tabular-nums">{hm(start)} – {hm(end)}</span> <span className="text-faint">({length})</span></>}
            </p>
          </div>
        </div>

        {e.meet && (
          <Line icon={Video}>
            <a href={e.meet} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand px-3.5 text-[13.5px] font-semibold text-brand-text shadow-[0_1px_2px_rgb(0_0_0/0.15)] transition-[filter] hover:brightness-110">
              <Video className="size-4" />Join with Google Meet
            </a>
            <div className="mt-1 font-mono text-[11.5px] text-faint">{meetCode(e.meet)}</div>
          </Line>
        )}

        {e.location && (
          <Line icon={MapPin}>
            <span className="text-[13px]">{urlIn.test(e.location) ? <a className="break-all text-brand hover:underline" href={urlIn.exec(e.location)![1]} target="_blank" rel="noreferrer">{e.location}</a> : e.location}</span>
          </Line>
        )}

        {e.myResponse && !e.isOrganizer && (
          <Line icon={CalendarCheck}>
            <div className="text-[12px] font-semibold text-text-muted">Going?</div>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {RSVP.map(r => {
                const isOn = e.myResponse === r.key
                return (
                  <button key={r.key} disabled={!!busy} onClick={() => answer(r.key)}
                    className={cn("inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border text-[13px] font-[550] transition-colors",
                      isOn ? r.on : "border-line-strong text-text-muted hover:bg-hover hover:text-text")}>
                    {busy === r.key ? <Spinner className="size-3.5" /> : <r.icon className="size-3.5" />}{r.label}
                  </button>
                )
              })}
            </div>
          </Line>
        )}

        {e.attendees.length > 0 && (
          <Line icon={Users}>
            <div className="flex items-baseline gap-2">
              <span className="text-[13px] font-semibold">{e.attendees.length} guests</span>
              <span className="truncate text-[12px] text-faint">{summary}</span>
            </div>
            <ul className="mt-2 flex list-none flex-col gap-1.5 p-0">
              {shown.map(a => {
                const badge = RESPONSE_BADGE[a.response]
                const label = a.name || a.email
                return (
                  <li key={a.email} className="flex items-center gap-2.5" title={`${a.email} · ${RESPONSE_TEXT[a.response] ?? a.response}`}>
                    <span className="relative shrink-0">
                      <span className="inline-flex size-7 items-center justify-center rounded-full text-[10.5px] font-bold text-white" style={{ background: `hsl(${hueOf(a.email)} 42% 46%)` }}>{initialsOf(a.name || a.email)}</span>
                      {badge && <span className={cn("absolute -right-0.5 -bottom-0.5 inline-flex size-3.5 items-center justify-center rounded-full ring-2 ring-raised", badge.className)}><badge.icon className="size-2.5" strokeWidth={3} /></span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-[13px]", a.response === "declined" && "text-faint line-through")}>{label}{a.isSelf && <span className="text-faint"> · you</span>}</span>
                      {a.isOrganizer && <span className="block text-[11px] text-faint">Organizer</span>}
                    </span>
                  </li>
                )
              })}
            </ul>
            {guests.length > 6 && (
              <button className="mt-1.5 text-[12px] font-medium text-brand hover:underline" onClick={() => setAllGuests(v => !v)}>
                {allGuests ? "Show fewer" : `Show all ${guests.length}`}
              </button>
            )}
          </Line>
        )}

        {e.description && (
          <Line icon={AlignLeft}>
            <div className="text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-text-muted [&_a]:text-brand [&_a]:hover:underline"
              // Google's description is HTML it wrote (links, line breaks); only those are kept.
              dangerouslySetInnerHTML={{ __html: safeDescription(e.description) }} />
          </Line>
        )}

        {e.organizer && e.isOrganizer === false && !e.attendees.length && (
          <Line icon={CalendarDays}><span className="text-[12.5px] text-text-muted">From {e.organizer}</span></Line>
        )}
      </div>
    </div>
  )
}

// Text with Google's own <a>, <br>, <b>, <i>, <ul>/<li>; everything else as text.
function safeDescription(html: string) {
  const esc = (s: string) => s.replace(/&(?!(?:[a-z]+|#\d+);)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  const tokens: string[] = []
  const kept = html.replace(/<a\s[^>]*href="(https?:[^"]+)"[^>]*>(.*?)<\/a>/gis, (_, href: string, text: string) => {
    tokens.push(`<a href="${href.replace(/"/g, "&quot;")}" target="_blank" rel="noreferrer">${esc(text.replace(/<[^>]+>/g, ""))}</a>`)
    return `\uE000${tokens.length - 1}\uE000`
  })
  const text = kept.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<li>/gi, "• ").replace(/<[^>]+>/g, "")
  const linked = esc(text).replace(/(^|\s)(https?:\/\/[^\s<]+)/g, (_, pre: string, url: string) => `${pre}<a href="${url.replace(/"/g, "&quot;")}" target="_blank" rel="noreferrer">${url}</a>`)
  return linked.replace(/\uE000(\d+)\uE000/g, (_, i: string) => tokens[Number(i)]!)
}
