// The guests of a new event, as Google Calendar asks for them: each one a
// chip (their photo or initials, a dot for whether they are free then), and
// a field that finds people as you type: your company's directory, the
// people you write to, and the people you meet (who you meet most first, when
// nothing is typed yet). ↑↓ and Enter pick; an email typed whole (or pasted,
// several at once) goes in as it is; Backspace on an empty field takes the
// last one out.
import { useEffect, useMemo, useRef, useState } from "react"
import { Check, ExternalLink, Mail, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { reconnectGoogle } from "./google"
import { type Blocked, type Guest, findPeople, hueOf, initialsOf, isEmail, labelOf } from "./invite"

export type Free = "free" | "busy" | "unknown"

export function Avatar({ g, size = 28 }: { g: Pick<Guest, "email" | "name" | "photo">; size?: number }) {
  const [isBroken, setBroken] = useState(false)
  if (g.photo && !isBroken) return <img src={g.photo} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white" style={{ width: size, height: size, fontSize: size * 0.38, background: `hsl(${hueOf(g.email)} 42% 46%)` }}>
      {initialsOf(labelOf(g))}
    </span>
  )
}

const DOT: Record<Free, string> = { free: "bg-work", busy: "bg-bad", unknown: "bg-faint" }
const FREE_TEXT: Record<Free, string> = { free: "free then", busy: "busy then", unknown: "their calendar is not shared with you" }

export function GuestPicker({ value, onChange, freeOf }: { value: Guest[]; onChange: (guests: Guest[]) => void; freeOf?: (email: string) => Free | undefined }) {
  const [text, setText] = useState("")
  const [isOpen, setOpen] = useState(false)
  const [rows, setRows] = useState<Guest[]>([])
  const [blocked, setBlocked] = useState<Blocked>(null)
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const chosen = useMemo(() => new Set(value.map(g => g.email.toLowerCase())), [value])

  // What matches, a moment after you stop typing (at once with nothing typed).
  useEffect(() => {
    if (!isOpen) return
    let alive = true
    const timer = setTimeout(() => void findPeople(text).then(r => alive && (setRows(r.people), setBlocked(r.blocked), setAt(0)), () => {}), text ? 140 : 0)
    return () => ((alive = false), clearTimeout(timer))
  }, [text, isOpen])

  const typed = text.trim().replace(/[,;]$/, "")
  const shown = rows.filter(g => !chosen.has(g.email.toLowerCase()))
  // An email typed whole that no row has: it goes in as it is.
  const loose: Guest | null = isEmail(typed) && !chosen.has(typed.toLowerCase()) && !shown.some(g => g.email.toLowerCase() === typed.toLowerCase()) ? { email: typed, name: "", photo: null } : null
  const options = loose ? [...shown, loose] : shown

  const add = (gs: Guest[]) => {
    const fresh = gs.filter(g => !chosen.has(g.email.toLowerCase()))
    if (fresh.length) onChange([...value, ...fresh.filter((g, i) => fresh.findIndex(x => x.email.toLowerCase() === g.email.toLowerCase()) === i)])
    setText("")
    setAt(0)
    input.current?.focus()
  }
  const remove = (email: string) => onChange(value.filter(g => g.email !== email))
  useEffect(() => void list.current?.querySelector(`[data-at="${at}"]`)?.scrollIntoView({ block: "nearest" }), [at])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      setOpen(true)
      if (options.length) setAt(a => (a + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length)
    } else if ((e.key === "Enter" || e.key === "Tab") && isOpen && options[at] && (text || e.key === "Enter")) {
      e.preventDefault()
      add([options[at]!])
    } else if ((e.key === "," || e.key === ";" || e.key === " ") && isEmail(typed)) {
      e.preventDefault()
      add([{ email: typed, name: "", photo: null }])
    } else if (e.key === "Backspace" && !text && value.length) remove(value.at(-1)!.email)
    else if (e.key === "Escape" && isOpen) (e.preventDefault(), e.stopPropagation(), setOpen(false))
  }
  // Several emails pasted at once (a list from a mail): each goes in.
  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const emails = e.clipboardData.getData("text").match(/[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+/g)
    if (!emails || emails.length < 2) return
    e.preventDefault()
    add(emails.map(email => ({ email, name: "", photo: null })))
  }

  return (
    <div className="relative">
      <div onClick={() => input.current?.focus()}
        className={cn("flex min-h-8 cursor-text flex-wrap items-center gap-1 rounded-md border border-line-strong bg-background px-1.5 py-1 transition-shadow", isOpen && "border-brand shadow-[0_0_0_3px_var(--brand-soft)]")}>
        {value.map(g => {
          const free = freeOf?.(g.email)
          return (
            <span key={g.email} title={`${g.email}${free ? ` · ${FREE_TEXT[free]}` : ""}`}
              className="group inline-flex h-6 max-w-[220px] items-center gap-1.5 rounded-full border border-line bg-surface py-0 pr-1 pl-0.5 text-[12px] font-medium text-text">
              <span className="relative">
                <Avatar g={g} size={20} />
                {free && <i className={cn("absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-surface", DOT[free])} />}
              </span>
              <span className="truncate">{labelOf(g)}</span>
              <button type="button" onClick={e => (e.stopPropagation(), remove(g.email))} aria-label={`Remove ${labelOf(g)}`}
                className="inline-grid size-4 shrink-0 place-items-center rounded-full text-faint hover:bg-hover hover:text-text"><X className="size-3" /></button>
            </span>
          )
        })}
        <input ref={input} value={text} onChange={e => (setText(e.target.value), setOpen(true))} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown} onPaste={onPaste} role="combobox" aria-expanded={isOpen} aria-controls="guest-options" aria-label="Add guests"
          placeholder={value.length ? "" : "Add guests"} className="h-6 min-w-[140px] flex-1 bg-transparent px-1 text-[12.5px] outline-none placeholder:text-faint" />
      </div>
      {isOpen && (options.length > 0 || blocked) && (
        <div ref={list} id="guest-options" role="listbox" onMouseDown={e => e.preventDefault()}
          className="absolute top-[calc(100%+4px)] right-0 left-0 z-50 max-h-[268px] overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-pop">
          {options.map((g, i) => (
            <button key={g.email} type="button" role="option" aria-selected={i === at} data-at={i} onMouseEnter={() => setAt(i)} onClick={() => add([g])}
              className={cn("flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left", i === at && "bg-hover")}>
              {g === loose ? <span className="inline-grid size-7 shrink-0 place-items-center rounded-full bg-hover text-text-muted"><Mail className="size-3.5" /></span> : <Avatar g={g} />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{g === loose ? `Invite ${g.email}` : labelOf(g)}</span>
                {g !== loose && g.name && <span className="block truncate text-[11.5px] text-text-muted">{g.email}</span>}
              </span>
              {!!g.seen && <span className="shrink-0 text-[11px] text-faint tabular-nums" title="Events you share">{g.seen}×</span>}
              {i === at && <Check className="size-3.5 shrink-0 text-faint" />}
            </button>
          ))}
          {blocked && blocked.why !== "failed" && (
            <div className="mt-1 flex items-center gap-2 border-t border-line px-2 pt-2 pb-1 text-[11.5px] text-text-muted">
              <span className="flex-1">{blocked.why === "access" ? "To find anyone in your company, Google needs to allow it once." : "The People API is off in your Google Cloud project."}</span>
              {blocked.why === "access"
                ? <button type="button" onClick={() => void reconnectGoogle()} className="shrink-0 font-semibold text-brand hover:underline">Connect again</button>
                : <a href={blocked.link ?? "#"} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-brand hover:underline">Turn it on<ExternalLink className="size-3" /></a>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
