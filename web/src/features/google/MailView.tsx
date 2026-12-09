// Mail (key 8): your Gmail. The list on the left (Inbox, Unread, Starred,
// Sent, All, and a search in Gmail's own words), the thread on the right,
// with Reply, Reply all, Archive, Star, Mark unread and Trash. A message's
// HTML shows in a frame of its own, with no scripts, and its remote images
// only when you ask (they tell the sender you read it).
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { Archive, ArrowLeft, ExternalLink, Image as ImageIcon, Inbox, Mail, MailOpen, Paperclip, PenSquare, RefreshCw, Reply, ReplyAll, Search, Send, Star, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { get, post } from "@/lib/api"
import { cn } from "@/lib/utils"
import { google, loadUnread, shortDate } from "./google"
import { cached, fetchThread, keep, listKey, readAhead, threadKey } from "./cache"

type Row = { id: string; subject: string; from: string; snippet: string; date: number; isUnread: boolean; isStarred: boolean; count: number; hasAttachment: boolean; labels: string[] }
type Msg = { id: string; from: string; to: string; cc: string; date: number; subject: string; messageId: string; references: string; isUnread: boolean; isSent: boolean; html: string; text: string; files: { name: string; size: number; id: string; mime: string; cid: string | null }[] }
type Thread = { id: string; subject: string; messages: Msg[]; labels: string[] }

const FOLDERS = [
  { key: "inbox", label: "Inbox" },
  { key: "unread", label: "Unread" },
  { key: "starred", label: "Starred" },
  { key: "sent", label: "Sent" },
  { key: "all", label: "All mail" },
]

const nameOf = (from: string) => from.replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") || from
const emailOf = (from: string) => /<([^>]+)>/.exec(from)?.[1] ?? from.trim()
const initials = (s: string) => nameOf(s).split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "?"
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
const size = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`)

export function MailView() {
  const me = google.use()?.email ?? ""
  const [folder, setFolder] = useState("inbox")
  const [query, setQuery] = useState("")
  const [searched, setSearched] = useState("")
  // The list opens with what it showed last (cache.ts), then Google's answer.
  const [rows, setRows] = useState<Row[] | null>(() => cached<{ threads: Row[] }>(listKey("inbox", ""))?.threads ?? null)
  const [next, setNext] = useState<string | null>(() => cached<{ nextPageToken: string | null }>(listKey("inbox", ""))?.nextPageToken ?? null)
  const [isLoading, setLoading] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [isComposing, setComposing] = useState(false)

  const shownKey = useRef("")
  const load = useCallback(async (page?: string) => {
    const key = listKey(folder, searched)
    shownKey.current = key
    if (!page) {
      const kept = cached<{ threads: Row[]; nextPageToken: string | null }>(key)
      setRows(kept?.threads ?? null)
      setNext(kept?.nextPageToken ?? null)
    }
    setLoading(true)
    try {
      const q = new URLSearchParams({ folder, ...(searched ? { q: searched } : {}), ...(page ? { page } : {}) })
      const r = await get<{ threads: Row[]; nextPageToken: string | null }>(`/api/mail/threads?${q}`)
      if (shownKey.current !== key) return // another folder or search meanwhile
      setRows(prev => (page && prev ? [...prev, ...r.threads] : r.threads))
      setNext(r.nextPageToken)
      if (!page) {
        keep(key, r, { persist: !searched })
        void readAhead(r.threads.map(t => t.id), folder === "inbox" && !searched ? 8 : 3)
      }
    } catch (err) {
      toast((err as Error).message)
      setRows(prev => prev ?? [])
    }
    setLoading(false)
  }, [folder, searched])
  useEffect(() => void load(), [load])
  // Every two minutes while it shows, the list again.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 120_000)
    return () => clearInterval(t)
  }, [load])

  const patch = (id: string, change: Partial<Row> | null) =>
    setRows(prev => {
      const next = prev && (change ? prev.map(r => (r.id === id ? { ...r, ...change } : r)) : prev.filter(r => r.id !== id))
      // What is kept changes with it: going back shows it as you left it.
      const key = listKey(folder, searched)
      const kept = cached<{ threads: Row[]; nextPageToken: string | null }>(key)
      if (next && kept) keep(key, { ...kept, threads: next }, { persist: !searched })
      return next
    })
  const act = async (id: string, action: string) => {
    const leaves = (action === "archive" && folder === "inbox") || (action === "archive" && folder === "unread") || action === "trash"
    if (leaves) {
      patch(id, null)
      if (openId === id) setOpenId(null)
    } else if (action === "read" || action === "unread") patch(id, { isUnread: action === "unread" })
    else if (action === "star" || action === "unstar") patch(id, { isStarred: action === "star" })
    try {
      await post("/api/mail/act", { id, action })
      void loadUnread()
      if (leaves) toast(action === "trash" ? "Moved to the trash" : "Archived")
    } catch (err) {
      toast((err as Error).message)
      void load()
    }
  }

  const open = (r: Row) => {
    setOpenId(r.id)
    setComposing(false)
    if (r.isUnread) void act(r.id, "read")
  }

  return (
    <div className="absolute inset-0 flex min-h-0">
      <aside className={cn("flex w-[380px] shrink-0 flex-col border-r border-line bg-surface max-[960px]:w-full", (openId || isComposing) && "max-[960px]:hidden")}>
        <div className="flex shrink-0 flex-col gap-2 border-b border-line p-2.5">
          <div className="flex items-center gap-1.5">
            <form className="relative flex-1" onSubmit={e => (e.preventDefault(), setSearched(query.trim()))}>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
              <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search mail (from:ana has:attachment…)" className="h-8 pl-8 text-[12.5px]" />
              {searched && <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-faint hover:text-text" title="Clear the search" onClick={() => (setQuery(""), setSearched(""))}><X className="size-3.5" /></button>}
            </form>
            <Button variant="ghost" size="icon-sm" title="Refresh" onClick={() => void load()}>{isLoading ? <Spinner className="size-3.5" /> : <RefreshCw />}</Button>
            <Button size="sm" className="gap-1.5" onClick={() => (setComposing(true), setOpenId(null))}><PenSquare className="size-3.5" />Write</Button>
          </div>
          <div className="flex gap-0.5 overflow-x-auto">
            {FOLDERS.map(f => (
              <button key={f.key} onClick={() => setFolder(f.key)}
                className={cn("h-6 shrink-0 rounded-md px-2 text-[12px] font-[550] transition-colors", folder === f.key ? "bg-brand-soft text-brand" : "text-text-muted hover:bg-hover hover:text-text")}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {rows === null ? (
            <div className="flex flex-col gap-2 p-3">{[1, 2, 3, 4, 5, 6].map(i => <i key={i} className="skeleton block h-[58px] rounded-[9px]" />)}</div>
          ) : rows.length === 0 ? (
            <div className="grid place-items-center p-10 text-center text-[13px] text-text-muted"><div><Inbox className="mx-auto mb-2 size-6 opacity-50" />{searched ? "Nothing found." : "Nothing here. Enjoy it."}</div></div>
          ) : (
            <>
              {rows.map(r => (
                <div key={r.id} role="button" tabIndex={0} onClick={() => open(r)} onKeyDown={e => e.key === "Enter" && open(r)}
                  className={cn("group relative flex cursor-pointer gap-2.5 border-b border-line px-3 py-2.5 transition-colors hover:bg-hover", openId === r.id && "bg-select")}>
                  {r.isUnread && <i className="absolute top-1/2 left-1 size-1.5 -translate-y-1/2 rounded-full bg-brand" />}
                  <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ background: `hsl(${hue(r.from)} 45% 48%)` }}>{initials(r.from)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className={cn("min-w-0 flex-1 truncate text-[13px]", r.isUnread ? "font-[650] text-text" : "text-text-muted")}>{r.from}{r.count > 1 && <span className="ml-1 text-[11.5px] font-normal text-faint">{r.count}</span>}</span>
                      <span className={cn("shrink-0 text-[11.5px] tabular-nums", r.isUnread ? "font-semibold text-text" : "text-faint")}>{shortDate(r.date)}</span>
                    </span>
                    <span className={cn("block truncate text-[12.5px]", r.isUnread ? "font-semibold text-text" : "text-text")}>{r.subject}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{r.snippet}</span>
                      {r.hasAttachment && <Paperclip className="size-3 shrink-0 text-faint" />}
                      {r.isStarred && <Star className="size-3 shrink-0 fill-ask text-ask" />}
                    </span>
                  </span>
                  <span className="absolute top-1.5 right-2 hidden gap-0.5 rounded-md bg-surface p-0.5 shadow-[var(--shadow)] group-hover:flex">
                    {(folder === "inbox" || folder === "unread") && <Button variant="ghost" size="icon-xs" title="Archive" onClick={e => (e.stopPropagation(), void act(r.id, "archive"))}><Archive /></Button>}
                    <Button variant="ghost" size="icon-xs" title={r.isUnread ? "Mark read" : "Mark unread"} onClick={e => (e.stopPropagation(), void act(r.id, r.isUnread ? "read" : "unread"))}>{r.isUnread ? <MailOpen /> : <Mail />}</Button>
                    <Button variant="ghost" size="icon-xs" title="Trash" onClick={e => (e.stopPropagation(), void act(r.id, "trash"))}><Trash2 /></Button>
                  </span>
                </div>
              ))}
              {next && <div className="p-3 text-center"><Button variant="outline" size="sm" disabled={isLoading} onClick={() => void load(next)}>More</Button></div>}
            </>
          )}
        </div>
      </aside>
      <section className={cn("relative flex min-w-0 flex-1 flex-col bg-background", !openId && !isComposing && "max-[960px]:hidden")}>
        {isComposing ? (
          <Compose onClose={() => setComposing(false)} onSent={() => (setComposing(false), folder === "sent" && void load())} />
        ) : openId ? (
          <ThreadView key={openId} id={openId} me={me} row={rows?.find(r => r.id === openId)} onBack={() => setOpenId(null)} act={action => act(openId, action)} />
        ) : (
          <div className="grid flex-1 place-items-center text-center text-[13px] text-text-muted"><div><Mail className="mx-auto mb-2 size-7 opacity-40" />Choose a message to read it.</div></div>
        )}
      </section>
    </div>
  )
}

function ThreadView({ id, me, row, onBack, act }: { id: string; me: string; row?: Row; onBack: () => void; act: (action: string) => void }) {
  const [t, setT] = useState<Thread | null>(() => cached<Thread>(threadKey(id)) ?? null)
  const [error, setError] = useState("")
  const [reply, setReply] = useState<"reply" | "all" | null>(null)
  const [showImages, setShowImages] = useState(true)
  // Shown at once when read ahead (cache.ts), and asked again behind.
  const load = useCallback(() => fetchThread<Thread>(id).then(setT, err => !cached(threadKey(id)) && setError((err as Error).message)), [id])
  useEffect(() => void load(), [load])
  if (error) return <div className="p-6 text-[13px] text-bad">{error}</div>
  if (!t) return <div className="grid flex-1 place-items-center"><Spinner /></div>
  const isInbox = t.labels.includes("INBOX")
  const isStarred = row?.isStarred ?? t.labels.includes("STARRED")
  const hasImages = t.messages.some(m => /(src=|url\()["']?https?:/i.test(m.html))
  return (
    <>
      <header className="flex shrink-0 items-center gap-1 border-b border-line px-3 py-2">
        <Button variant="ghost" size="icon-sm" className="min-[961px]:hidden" onClick={onBack} title="Back"><ArrowLeft /></Button>
        {isInbox && <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => act("archive")}><Archive className="size-3.5" />Archive</Button>}
        <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => act(isStarred ? "unstar" : "star")}><Star className={cn("size-3.5", isStarred && "fill-ask text-ask")} />{isStarred ? "Starred" : "Star"}</Button>
        <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => act("unread")}><Mail className="size-3.5" />Unread</Button>
        <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => act("trash")}><Trash2 className="size-3.5" />Trash</Button>
        <span className="flex-1" />
        {hasImages && <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setShowImages(s => !s)} title="Remote images tell the sender you opened it"><ImageIcon className="size-3.5" />{showImages ? "Hide images" : "Show images"}</Button>}
        <a className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-muted hover:bg-hover hover:text-text" href={`https://mail.google.com/mail/u/${encodeURIComponent(me)}/#all/${id}`} target="_blank" rel="noreferrer">Gmail<ExternalLink className="size-3" /></a>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5 max-[640px]:px-3">
        <h2 className="m-0 mb-4 text-[18px] font-[650] tracking-[-0.01em]">{t.subject}</h2>
        <div className="flex flex-col gap-3">
          {t.messages.map((m, i) => <MessageCard key={m.id} m={m} isOpen={i === t.messages.length - 1 || m.isUnread} showImages={showImages} />)}
        </div>
        <div className="mt-4">
          {reply ? (
            <ReplyBox t={t} me={me} mode={reply} onClose={() => setReply(null)} onSent={() => (setReply(null), void load())} />
          ) : (
            <div className="flex gap-2">
              <Button variant="outline" className="gap-1.5" onClick={() => setReply("reply")}><Reply className="size-3.5" />Reply</Button>
              <Button variant="outline" className="gap-1.5" onClick={() => setReply("all")}><ReplyAll className="size-3.5" />Reply all</Button>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function MessageCard({ m, isOpen: startsOpen, showImages }: { m: Msg; isOpen: boolean; showImages: boolean }) {
  const [isOpen, setOpen] = useState(startsOpen)
  return (
    <article className="rounded-[10px] border border-line bg-surface">
      <button type="button" className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left" onClick={() => setOpen(o => !o)}>
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold text-white" style={{ background: `hsl(${hue(nameOf(m.from))} 45% 48%)` }}>{initials(m.from)}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <b className="truncate text-[13px] font-semibold">{nameOf(m.from)}</b>
            <span className="truncate text-[11.5px] text-faint">{emailOf(m.from)}</span>
            <span className="ml-auto shrink-0 text-[11.5px] text-faint">{new Date(m.date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
          </span>
          <span className="block truncate text-[12px] text-text-muted">{isOpen ? `To ${m.to}${m.cc ? ` · Cc ${m.cc}` : ""}` : (m.text || m.html.replace(/<[^>]+>/g, " ")).slice(0, 160)}</span>
        </span>
      </button>
      {isOpen && (
        <div className="border-t border-line px-3.5 py-3">
          {m.html ? <MailFrame html={withInlineImages(m)} showImages={showImages} /> : <pre className="m-0 font-sans text-[13px] leading-relaxed whitespace-pre-wrap">{m.text}</pre>}
          {attachmentsOf(m).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {attachmentsOf(m).map(f => (
                <a key={f.id} href={`/api/mail/attachment?m=${m.id}&a=${encodeURIComponent(f.id)}&name=${encodeURIComponent(f.name)}`}
                  className="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[12px] hover:border-line-strong hover:bg-hover">
                  <Paperclip className="size-3.5 shrink-0 text-faint" /><span className="truncate">{f.name}</span><span className="shrink-0 text-faint">{size(f.size)}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  )
}

// The images a message carries in itself (cid:…), from the board, which asks Gmail.
const inlineUrl = (m: Msg, f: Msg["files"][number]) => `${location.origin}/api/mail/attachment?m=${m.id}&a=${encodeURIComponent(f.id)}&inline=1&mime=${encodeURIComponent(f.mime)}`
function withInlineImages(m: Msg) {
  return m.html.replace(/(["'(])cid:([^"')\s]+)/gi, (all, open: string, cid: string) => {
    const f = m.files.find(x => x.cid && x.cid.toLowerCase() === decodeURIComponent(cid).toLowerCase())
    return f ? `${open}${inlineUrl(m, f)}` : all
  })
}
// The attachments to list: not the images the message shows inside it.
const attachmentsOf = (m: Msg) => m.files.filter(f => !(f.cid && m.html.toLowerCase().includes(`cid:${f.cid.toLowerCase()}`)))

// A message's HTML: in a frame with no scripts, links opening outside, remote
// images only when asked, its height that of what it shows.
function MailFrame({ html, showImages }: { html: string; showImages: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(120)
  const csp = `default-src 'none'; style-src 'unsafe-inline' ${showImages ? "https: http:" : ""}; font-src ${showImages ? "https: data:" : "data:"}; img-src data: ${location.origin} ${showImages ? "https: http:" : ""}`
  // Mail is drawn light, as Gmail draws it: a message's own rules for a dark
  // system (prefers-color-scheme: dark) would turn its text pale on the white
  // page, so they never apply here, nor its color-scheme meta.
  const light = html
    .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, "(max-width: 0px)")
    .replace(/<meta[^>]+name=["']?(?:color-scheme|supported-color-schemes)["']?[^>]*>/gi, "")
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>:root{color-scheme:light}html,body{height:auto!important;min-height:0!important;overflow:hidden}body{display:flow-root}html,body{margin:0;padding:0;}body{padding:18px 22px!important;box-sizing:border-box}html,body{background:#fff;color:#1c1c1a;font:14px/1.5 -apple-system,system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:2px solid #ddd;color:#555}</style></head><body>${light}</body></html>`
  // Its height is that of the message's body, measured when it loads and when
  // what it shows changes size (an image arriving), never from its own height:
  // a message sized to its window (height:100%) would grow it without end.
  const observer = useRef<ResizeObserver | null>(null)
  const fit = () => {
    const d = ref.current?.contentDocument
    if (!d?.body || d.URL !== "about:srcdoc") return // not the message yet (about:blank)
    const measure = () => {
      const h = Math.min(20_000, Math.max(60, Math.ceil(d.body.getBoundingClientRect().height)))
      setHeight(old => (Math.abs(old - h) > 1 ? h : old))
    }
    measure()
    // Watched from the frame's own window: one of this page cannot see into it.
    const RO = (d.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver
    if (!RO) return
    observer.current?.disconnect()
    observer.current = new RO(measure)
    observer.current.observe(d.body)
  }
  // A message often loads before React listens for it: measured on its load,
  // and on a few beats after it shows (images, fonts), whichever comes first.
  useEffect(() => {
    const frame = ref.current
    frame?.addEventListener("load", fit)
    const beats = [0, 100, 300, 800, 2000].map(ms => setTimeout(fit, ms))
    return () => (frame?.removeEventListener("load", fit), beats.forEach(clearTimeout), observer.current?.disconnect())
  }, [html, showImages]) // eslint-disable-line react-hooks/exhaustive-deps
  // The frame is white as mail expects; its corners and edge go with the card.
  return <iframe ref={ref} title="Message" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} className="w-full rounded-md border-0 bg-white [color-scheme:light]" style={{ height }} />
}

function ReplyBox({ t, me, mode, onClose, onSent }: { t: Thread; me: string; mode: "reply" | "all"; onClose: () => void; onSent: () => void }) {
  const last = [...t.messages].reverse().find(m => !m.isSent) ?? t.messages[t.messages.length - 1]!
  const mine = (a: string) => emailOf(a).toLowerCase() === me.toLowerCase()
  const split = (s: string) => s.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(x => x.trim()).filter(Boolean)
  const to0 = last.isSent ? split(last.to) : [last.from]
  const all = mode === "all" ? [...split(last.to), ...split(last.cc)].filter(a => !mine(a) && !to0.some(x => emailOf(x) === emailOf(a))) : []
  const [to, setTo] = useState(to0.map(emailOf).join(", "))
  const [cc, setCc] = useState(all.map(emailOf).join(", "))
  const [body, setBody] = useState("")
  const [isSending, setSending] = useState(false)
  const subject = /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setSending(true)
    try {
      const quoted = `\n\nOn ${new Date(last.date).toLocaleString()}, ${nameOf(last.from)} wrote:\n${(last.text || last.html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "")).trim().split("\n").map(l => `> ${l}`).join("\n")}`
      await post("/api/mail/send", { to, cc, subject, body: body + quoted, threadId: t.id, inReplyTo: last.messageId, references: last.references })
      toast("Sent")
      onSent()
    } catch (err) {
      toast((err as Error).message)
    }
    setSending(false)
  }
  return (
    <form onSubmit={send} className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-3">
      <div className="flex items-center gap-2 text-[12.5px] text-text-muted"><span className="w-6">To</span><Input value={to} onChange={e => setTo(e.target.value)} className="h-7 text-[12.5px]" /></div>
      {(mode === "all" || cc) && <div className="flex items-center gap-2 text-[12.5px] text-text-muted"><span className="w-6">Cc</span><Input value={cc} onChange={e => setCc(e.target.value)} className="h-7 text-[12.5px]" /></div>}
      <textarea autoFocus value={body} onChange={e => setBody(e.target.value)} rows={7} placeholder="Write your reply…"
        onKeyDown={e => e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.currentTarget.form?.requestSubmit()}
        className="w-full resize-y rounded-md border border-line-strong bg-background px-2.5 py-2 text-[13.5px] leading-normal outline-none focus:border-brand" />
      <div className="flex items-center gap-2">
        <span className="text-[11.5px] text-faint">⌘↩ to send</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onClose}>Discard</Button>
        <Button type="submit" className="gap-1.5" disabled={isSending || !body.trim() || !to.trim()}>{isSending ? <Spinner className="size-3.5" /> : <Send className="size-3.5" />}Send</Button>
      </div>
    </form>
  )
}

function Compose({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [to, setTo] = useState("")
  const [cc, setCc] = useState("")
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  const [isSending, setSending] = useState(false)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setSending(true)
    try {
      await post("/api/mail/send", { to, cc, subject, body })
      toast("Sent")
      onSent()
    } catch (err) {
      toast((err as Error).message)
    }
    setSending(false)
  }
  const line = "flex items-center gap-2 border-b border-line px-4 py-1.5 text-[12.5px] text-text-muted"
  const bare = "h-8 flex-1 border-0 bg-transparent text-[13px] text-text outline-none"
  return (
    <form onSubmit={send} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center border-b border-line px-4 py-2.5"><b className="text-[14px]">New message</b><span className="flex-1" /><Button type="button" variant="ghost" size="icon-sm" onClick={onClose} title="Close"><X /></Button></header>
      <label className={line}><span className="w-12">To</span><input autoFocus className={bare} value={to} onChange={e => setTo(e.target.value)} placeholder="ana@company.com, …" /></label>
      <label className={line}><span className="w-12">Cc</span><input className={bare} value={cc} onChange={e => setCc(e.target.value)} /></label>
      <label className={line}><span className="w-12">Subject</span><input className={bare} value={subject} onChange={e => setSubject(e.target.value)} /></label>
      <textarea value={body} onChange={e => setBody(e.target.value)} placeholder="Write…" onKeyDown={e => e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.currentTarget.form?.requestSubmit()}
        className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 text-[13.5px] leading-relaxed outline-none" />
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <span className="text-[11.5px] text-faint">⌘↩ to send</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onClose}>Discard</Button>
        <Button type="submit" className="gap-1.5" disabled={isSending || !to.trim() || !body.trim()}>{isSending ? <Spinner className="size-3.5" /> : <Send className="size-3.5" />}Send</Button>
      </footer>
    </form>
  )
}
