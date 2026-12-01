// Calendar (key 9): your Google Calendar's week, in hours, the all-day ones
// on top and a line at the time now. An event opens beside it: when, where,
// its Meet, who comes and how they answered, and Yes / Maybe / No when you
// are invited. New event makes one (with a Meet if you like) and invites
// whoever you name.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"
import { AlignLeft, CalendarCheck, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, ExternalLink, HelpCircle, MapPin, Plus, RefreshCw, Trash2, Users, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { get, post } from "@/lib/api"
import { cn } from "@/lib/utils"
import { cached, keep, weekKey } from "./cache"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"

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
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

// Google's event colours (colorId 1-11), and the accent for the rest.
const COLORS: Record<string, string> = { "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73", "5": "#f6bf26", "6": "#f4511e", "7": "#039be5", "8": "#616161", "9": "#3f51b5", "10": "#0b8043", "11": "#d50000" }
const colorOf = (e: Ev) => (e.color && COLORS[e.color]) || "var(--brand)"

export function CalendarView() {
  const [week, setWeek] = useState(() => startOfWeek(new Date()))
  const [days, setDays] = useState(() => (matchMedia("(max-width: 860px)").matches ? 1 : 7))
  const [events, setEvents] = useState<Ev[] | null>(null)
  const [isLoading, setLoading] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const openAt = (id: string, el: HTMLElement) => (setOpenId(id), setAnchor(el.getBoundingClientRect()), setDraft(null))
  const [draft, setDraft] = useState<{ start: Date; end: Date } | null>(null)
  const [now, setNow] = useState(() => new Date())
  const scroller = useRef<HTMLDivElement>(null)
  const from = days === 7 ? week : startOfDayOf(week, now)
  const range = useMemo(() => Array.from({ length: days }, (_, i) => addDays(from, i)), [from.getTime(), days]) // eslint-disable-line react-hooks/exhaustive-deps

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
  useEffect(() => {
    const t = setInterval(() => (setNow(new Date()), document.visibilityState === "visible" && void load()), 120_000)
    return () => clearInterval(t)
  }, [load])
  // Opens at the hour now (or 8:00), not at midnight.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (Math.min(new Date().getHours(), 20) - 1.5) * HOUR)
  }, [])

  const allDay = (events ?? []).filter(e => e.isAllDay)
  const timed = (events ?? []).filter(e => !e.isAllDay)
  const open = events?.find(e => e.id === openId) ?? null
  const title = days === 7
    ? `${range[0]!.toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${range[6]!.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
    : range[0]!.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })
  const step = (n: number) => setWeek(w => addDays(days === 7 ? w : startOfDayOf(w, now), n * days))

  return (
    <div className="absolute inset-0 flex min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-2">
          <Button variant="outline" size="sm" onClick={() => (setWeek(days === 7 ? startOfWeek(new Date()) : new Date()), setNow(new Date()))}>Today</Button>
          <Button variant="ghost" size="icon-sm" title="Before" onClick={() => step(-1)}><ChevronLeft /></Button>
          <Button variant="ghost" size="icon-sm" title="After" onClick={() => step(1)}><ChevronRight /></Button>
          <b className="ml-1 truncate text-[14px] font-[650] first-letter:uppercase">{title}</b>
          {isLoading && <Spinner className="ml-1 size-3.5" />}
          <span className="flex-1" />
          <div className="inline-flex rounded-lg border border-line-strong bg-surface p-0.5">
            {[1, 7].map(n => (
              <button key={n} onClick={() => (setDays(n), n === 1 && setWeek(new Date()), n === 7 && setWeek(w => startOfWeek(w)))}
                className={cn("h-6 rounded-md px-2.5 text-[12.5px] font-[550]", days === n ? "bg-text text-bg" : "text-text-muted hover:text-text")}>{n === 1 ? "Day" : "Week"}</button>
            ))}
          </div>
          <Button variant="ghost" size="icon-sm" title="Refresh" onClick={() => void load()}><RefreshCw /></Button>
          <Button size="sm" className="gap-1.5" onClick={() => {
            const s = new Date()
            s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0)
            setDraft({ start: s, end: new Date(s.getTime() + 30 * 60_000) })
            setOpenId(null)
          }}><Plus className="size-3.5" />New event</Button>
        </div>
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
                openId={openId} onOpen={openAt}
                onPick={start => (setDraft({ start, end: new Date(start.getTime() + 30 * 60_000) }), setOpenId(null))} />
            ))}
          </div>
        </div>
      </div>
      {open && anchor && (
        <EventPopover key={open.id} e={open} anchor={anchor} onClose={() => setOpenId(null)}
          onChange={e => setEvents(prev => prev?.map(x => (x.id === e.id ? e : x)) ?? null)}
          onGone={id => (setOpenId(null), setEvents(prev => prev?.filter(x => x.id !== id) ?? null))} />
      )}
      {draft && (
        <Dialog open onOpenChange={o => !o && setDraft(null)}>
          <DialogContent showCloseButton={false} className="flex max-h-[calc(100vh-64px)] w-[min(500px,calc(100vw-32px))] flex-col gap-0 overflow-hidden p-0">
            <DialogTitle className="sr-only">New event</DialogTitle>
            <NewEvent draft={draft} onClose={() => setDraft(null)} onMade={e => (setDraft(null), setEvents(prev => [...(prev ?? []), e]))} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function startOfDayOf(d: Date, _now: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

// One day's hours: its events side by side when they overlap, the line at
// now, and a click on an empty hour starts a new event there.
function DayColumn({ day, now, events, openId, onOpen, onPick }: { day: Date; now: Date; events: Ev[]; openId: string | null; onOpen: (id: string, el: HTMLElement) => void; onPick: (start: Date) => void }) {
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
  return (
    <div className="relative min-w-0 flex-1 border-l border-line"
      onClick={e => {
        if (e.target !== e.currentTarget) return
        const y = e.nativeEvent.offsetY
        const start = new Date(dayStart + Math.floor((y / HOUR) * 2) * 30 * 60_000)
        onPick(start)
      }}
      style={{ backgroundImage: `repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px ${HOUR}px)`, backgroundColor: isToday ? "var(--select)" : undefined }}>
      {placed.map(({ e, top, bottom, col, cols }) => {
        const h = Math.max(18, (bottom - top) * HOUR - 2)
        const declined = e.myResponse === "declined"
        const pending = e.myResponse === "needsAction"
        return (
          <button key={e.id} data-event onClick={ev => onOpen(e.id, ev.currentTarget)} title={e.title}
            className={cn("absolute overflow-hidden rounded-md px-1.5 py-0.5 text-left text-[11.5px] leading-tight text-white shadow-[0_1px_2px_rgb(0_0_0/0.15)] transition-[filter] hover:brightness-110",
              openId === e.id && "ring-2 ring-text ring-offset-1 ring-offset-surface", declined && "line-through opacity-50", pending && "border border-dashed border-white/70")}
            style={{ top: top * HOUR + 1, height: h, left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)`, background: pending ? `color-mix(in srgb, ${colorOf(e)} 55%, transparent)` : colorOf(e) }}>
            <b className="block truncate font-semibold">{e.title}</b>
            {h > 30 && <span className="block truncate opacity-85">{hm(new Date(e.start))} – {hm(new Date(e.end))}</span>}
            {h > 48 && e.location && <span className="block truncate opacity-75">{e.location}</span>}
          </button>
        )
      })}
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

function NewEvent({ draft, onClose, onMade }: { draft: { start: Date; end: Date }; onClose: () => void; onMade: (e: Ev) => void }) {
  const [title, setTitle] = useState("")
  const [start, setStart] = useState(localInput(draft.start))
  const [end, setEnd] = useState(localInput(draft.end))
  const [isAllDay, setAllDay] = useState(false)
  const [guests, setGuests] = useState("")
  const [location, setLocation] = useState("")
  const [description, setDescription] = useState("")
  const [meet, setMeet] = useState(true)
  const [isSaving, setSaving] = useState(false)
  useEffect(() => (setStart(localInput(draft.start)), setEnd(localInput(draft.end))), [draft])
  const save = async (ev: FormEvent) => {
    ev.preventDefault()
    setSaving(true)
    try {
      const s = new Date(start)
      const e = new Date(end)
      const body = isAllDay
        ? { start: localInput(s).slice(0, 10), end: localInput(new Date(Math.max(e.getTime(), s.getTime()) + DAY_MS)).slice(0, 10), isAllDay: true }
        : { start: s.toISOString(), end: e.toISOString() }
      const r = await post<{ event: Ev }>("/api/calendar/create", { title, ...body, attendees: guests, location, description, meet: meet && !isAllDay })
      toast(guests.trim() ? "Event created, guests invited" : "Event created")
      onMade(r.event)
    } catch (err) {
      toast((err as Error).message)
    }
    setSaving(false)
  }
  const label = "flex flex-col gap-1 text-[12px] font-semibold text-text-muted"
  return (
    <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center border-b border-line px-4 py-2.5"><b className="text-[14px]">New event</b><span className="flex-1" /><Button type="button" variant="ghost" size="icon-sm" onClick={onClose} title="Close"><X /></Button></header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3.5">
        <Input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" className="h-9 text-[14px] font-semibold" />
        <label className="flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" checked={isAllDay} onChange={e => setAllDay(e.target.checked)} />All day</label>
        <div className="grid grid-cols-2 gap-2">
          <label className={label}>Starts<Input type={isAllDay ? "date" : "datetime-local"} value={isAllDay ? start.slice(0, 10) : start} onChange={e => {
            const v = isAllDay ? `${e.target.value}T00:00` : e.target.value
            const length = new Date(end).getTime() - new Date(start).getTime()
            setStart(v)
            setEnd(localInput(new Date(new Date(v).getTime() + Math.max(length, 0))))
          }} className="h-8 text-[12.5px]" /></label>
          <label className={label}>Ends<Input type={isAllDay ? "date" : "datetime-local"} value={isAllDay ? end.slice(0, 10) : end} onChange={e => setEnd(isAllDay ? `${e.target.value}T00:00` : e.target.value)} className="h-8 text-[12.5px]" /></label>
        </div>
        <label className={label}>Guests<Input value={guests} onChange={e => setGuests(e.target.value)} placeholder="ana@company.com, luis@company.com" className="h-8 text-[12.5px] font-normal" /></label>
        {!isAllDay && <label className="flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" checked={meet} onChange={e => setMeet(e.target.checked)} /><Video className="size-3.5" />Add a Google Meet</label>}
        <label className={label}>Where<Input value={location} onChange={e => setLocation(e.target.value)} placeholder="Office, a room, an address…" className="h-8 text-[12.5px] font-normal" /></label>
        <label className={label}>Description<textarea value={description} onChange={e => setDescription(e.target.value)} rows={4} className="resize-y rounded-md border border-line-strong bg-background px-2.5 py-2 text-[12.5px] font-normal text-text outline-none focus:border-brand" /></label>
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <span className="text-[11.5px] text-faint">{guests.trim() ? "Guests get an invitation" : ""}</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={isSaving || !title.trim()}>{isSaving && <Spinner className="size-3.5" />}Create</Button>
      </footer>
    </form>
  )
}
