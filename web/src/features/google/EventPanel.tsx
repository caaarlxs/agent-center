// A new event, made beside the week (as Google Calendar does it): the week
// stays in view, the event sits on it as you set it (CalendarView draws it,
// and you drag it there), and the guests' busy times are drawn on the week
// too, a colour each. Here: its title, when, the guests (Guests.tsx), each
// with their colour and whether they are free then, Find a time, a Meet,
// where, and a description.
import { useEffect, useRef, useState, type FormEvent } from "react"
import { Sparkles, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { post } from "@/lib/api"
import { cn } from "@/lib/utils"
import { findTime, freeOf, laneColor } from "./Availability"
import { google, reconnectGoogle } from "./google"
import { Avatar, type Free, GuestPicker } from "./Guests"
import { type Busy, type Guest, labelOf } from "./invite"

export type Draft = { start: number; end: number; isAllDay: boolean; title: string }

const DAY_MS = 86_400_000
const localInput = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
const FREE_WORD: Record<Free, string> = { free: "Free", busy: "Busy", unknown: "Not shared" }
const FREE_TONE: Record<Free, string> = { free: "text-work", busy: "text-bad", unknown: "text-faint" }

export function EventPanel<E>({ draft, onDraft, guests, onGuests, busy, isBusyLoading, busyError, onClose, onMade }: {
  draft: Draft; onDraft: (d: Draft) => void; guests: Guest[]; onGuests: (g: Guest[]) => void
  busy: Busy | null; isBusyLoading: boolean; busyError: string | null; onClose: () => void; onMade: (e: E) => void
}) {
  const g = google.use()
  const [location, setLocation] = useState("")
  const [description, setDescription] = useState("")
  const [meet, setMeet] = useState(true)
  const [isSaving, setSaving] = useState(false)
  const [isFinding, setFinding] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const title = useRef<HTMLInputElement>(null)
  useEffect(() => title.current?.focus(), [])
  useEffect(() => setNote(null), [draft.start, draft.end, guests.length])
  const length = Math.max(15 * 60_000, draft.end - draft.start)
  const set = (change: Partial<Draft>) => onDraft({ ...draft, ...change })
  const isPlanning = guests.length > 0 && !draft.isAllDay
  const free = (email: string) => (isPlanning ? freeOf(busy, email, draft.start, draft.end) : undefined)
  const me = g?.email ?? ""
  const clashes = [...(me && free(me) === "busy" ? ["you"] : []), ...guests.filter(x => free(x.email) === "busy").map(labelOf)]

  const save = async (ev: FormEvent) => {
    ev.preventDefault()
    setSaving(true)
    try {
      const body = draft.isAllDay
        ? { start: localInput(draft.start).slice(0, 10), end: localInput(Math.max(draft.end, draft.start) + DAY_MS).slice(0, 10), isAllDay: true }
        : { start: new Date(draft.start).toISOString(), end: new Date(draft.end).toISOString() }
      const r = await post<{ event: E }>("/api/calendar/create", { title: draft.title, ...body, attendees: guests.map(x => x.email).join(", "), location, description, meet: meet && !draft.isAllDay })
      toast(guests.length ? `Event created, ${guests.length === 1 ? "1 guest" : `${guests.length} guests`} invited` : "Event created")
      onMade(r.event)
    } catch (err) {
      toast((err as Error).message)
    }
    setSaving(false)
  }
  const find = async () => {
    setFinding(true)
    try {
      const at = await findTime(guests.map(x => x.email), draft.start, length)
      if (at === null) setNote("No time free for everyone in the next two weeks")
      else set({ start: at, end: at + length })
    } catch (err) {
      setNote((err as Error).message)
    }
    setFinding(false)
  }

  const label = "flex flex-col gap-1 text-[12px] font-semibold text-text-muted"
  const status = note ? { text: note, tone: "text-text-muted" }
    : busyError ? { text: busyError, tone: "text-bad" }
    : !isPlanning || !busy ? null
    : clashes.length ? { text: `Busy then: ${clashes.join(", ")}`, tone: "text-bad" }
    : { text: "Everyone is free then", tone: "text-work" }
  return (
    <form onSubmit={save} onKeyDown={e => e.key === "Escape" && !e.defaultPrevented && (e.preventDefault(), onClose())}
      className="flex h-full min-h-0 w-[360px] max-w-[100vw] shrink-0 flex-col border-l border-line bg-surface max-[860px]:absolute max-[860px]:inset-y-0 max-[860px]:right-0 max-[860px]:z-20 max-[860px]:shadow-pop">
      <header className="flex items-center border-b border-line px-4 py-2.5">
        <b className="text-[14px]">New event</b><span className="flex-1" />
        <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} title="Close (Esc)"><X /></Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
        <Input ref={title} value={draft.title} onChange={e => set({ title: e.target.value })} placeholder="Add a title" className="h-9 text-[14px] font-semibold" />
        <div className="grid grid-cols-2 gap-2">
          <label className={label}>Starts<Input type={draft.isAllDay ? "date" : "datetime-local"} value={draft.isAllDay ? localInput(draft.start).slice(0, 10) : localInput(draft.start)}
            onChange={e => {
              const at = new Date(draft.isAllDay ? `${e.target.value}T00:00` : e.target.value).getTime()
              if (!Number.isNaN(at)) set({ start: at, end: at + length })
            }} className="h-8 text-[12.5px]" /></label>
          <label className={label}>Ends<Input type={draft.isAllDay ? "date" : "datetime-local"} value={draft.isAllDay ? localInput(draft.end).slice(0, 10) : localInput(draft.end)}
            onChange={e => {
              const at = new Date(draft.isAllDay ? `${e.target.value}T00:00` : e.target.value).getTime()
              if (!Number.isNaN(at)) set({ end: Math.max(at, draft.start + (draft.isAllDay ? 0 : 15 * 60_000)) })
            }} className="h-8 text-[12.5px]" /></label>
        </div>
        <label className="-mt-1 flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" checked={draft.isAllDay} onChange={e => set({ isAllDay: e.target.checked })} />All day</label>

        <div className={label}>Guests<GuestPicker value={guests} onChange={onGuests} freeOf={isPlanning && busy ? email => free(email) : undefined} /></div>
        {isPlanning && (
          <div className="-mt-1 flex flex-col gap-1.5">
            {g?.can && !g.can.busy ? (
              <div className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong px-2.5 py-2 text-[12px] text-text-muted">
                <span className="flex-1">See on the week when they are free.</span>
                <Button type="button" size="sm" variant="outline" onClick={() => void reconnectGoogle()}>Connect again</Button>
              </div>
            ) : (
              <>
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {guests.map(x => {
                    const f = free(x.email)
                    return (
                      <li key={x.email} className="flex items-center gap-2 rounded-md px-1 py-0.5 text-[12.5px]" title={x.email}>
                        <i className="h-4 w-1 shrink-0 rounded-full" style={{ background: laneColor(x.email) }} />
                        <Avatar g={x} size={20} />
                        <span className="min-w-0 flex-1 truncate">{labelOf(x)}</span>
                        {f && <span className={cn("shrink-0 text-[11.5px] font-medium", FREE_TONE[f])}>{FREE_WORD[f]}</span>}
                      </li>
                    )
                  })}
                </ul>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={isFinding} onClick={() => void find()}>
                    {isFinding ? <Spinner className="size-3.5" /> : <Sparkles className="size-3.5" />}Find a time
                  </Button>
                  {isBusyLoading && !busy && <Spinner className="size-3.5" />}
                  {status && <span className={cn("min-w-0 text-[11.5px] leading-snug", status.tone)}>{status.text}</span>}
                </div>
              </>
            )}
          </div>
        )}

        {!draft.isAllDay && <label className="flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" checked={meet} onChange={e => setMeet(e.target.checked)} /><Video className="size-3.5" />Add a Google Meet</label>}
        <label className={label}>Where<Input value={location} onChange={e => setLocation(e.target.value)} placeholder="Office, a room, an address…" className="h-8 text-[12.5px] font-normal" /></label>
        <label className={label}>Description<textarea value={description} onChange={e => setDescription(e.target.value)} rows={4} className="resize-y rounded-md border border-line-strong bg-background px-2.5 py-2 text-[12.5px] font-normal text-text outline-none focus:border-brand" /></label>
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <span className="text-[11.5px] text-faint">{guests.length ? "Guests get an invitation" : ""}</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={isSaving || !draft.title.trim()}>{isSaving && <Spinner className="size-3.5" />}Create</Button>
      </footer>
    </form>
  )
}
