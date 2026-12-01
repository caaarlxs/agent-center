// SQL (key 0): your Postgres databases (lib/sql.ts). At the left, the
// connection open and its schemas, tables and columns (a click puts a
// table's name in the query, ▶ shows its first 100 rows); at the right, the
// query (Monaco, completing tables and columns; ⌘↵ runs it, or what is
// selected) and what it gave: a grid of the rows to copy or export, or the
// last queries. A connection is read-only unless you allow it to write.
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Editor, { type Monaco, type OnMount } from "@monaco-editor/react"
import type { editor, IDisposable } from "monaco-editor"
import { AlertTriangle, ChevronRight, Copy, Database, Download, Eye, History, Lock, Pencil, Play, Plus, RefreshCw, Search, Square, Table2, Unlock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { useMonaco, useMonacoTheme } from "@/lib/monaco"
import { cn } from "@/lib/utils"
import { ConnectionDialog } from "./ConnectionDialog"
import { type Col, isNumeric, shown, toCsv, toTsv, widthsOf } from "./grid"
import { type Connection, type Ran, type Result, type Schema, cancelQuery, connections, drafts, loadConnections, loadHistory, loadSchema, openId, runQuery } from "./sql"

export function SqlView() {
  const list = connections.use()
  const id = openId.use()
  const [editing, setEditing] = useState<Connection | "new" | null>(null)
  useEffect(() => void loadConnections().catch((err: Error) => toast(err.message)), [])
  const open = list?.find(c => c.id === id) ?? null
  if (!list) return <div className="grid h-full place-items-center"><Spinner /></div>
  return (
    <div className="absolute inset-0 flex min-h-0">
      <SchemaSide list={list} open={open} onNew={() => setEditing("new")} onEdit={c => setEditing(c)} />
      {open ? <QueryPane key={open.id} c={open} onEdit={() => setEditing(open)} /> : (
        <div className="grid flex-1 place-items-center">
          <div className="flex max-w-sm flex-col items-center gap-3 text-center">
            <Database className="size-8 text-faint" />
            <p className="m-0 text-[13px] text-text-muted">Connect a Postgres database, straight or through an SSH host of your ~/.ssh/config, and query it here.</p>
            <Button onClick={() => setEditing("new")}><Plus className="size-4" />Add a connection</Button>
          </div>
        </div>
      )}
      {editing && <ConnectionDialog c={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

// ---------- the schema at the left ----------

// The tables to put in a query, and the table whose rows to see: shared by the side and the editor.
type Insert = (text: string, run?: boolean) => void
let insertInto: Insert = () => {}
let schemaNow: Schema[] = []

function SchemaSide({ list, open, onNew, onEdit }: { list: Connection[]; open: Connection | null; onNew: () => void; onEdit: (c: Connection) => void }) {
  const [schemas, setSchemas] = useState<Schema[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setLoading] = useState(false)
  const [q, setQ] = useState("")
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const read = useCallback((isFresh = false) => {
    if (!open) return
    setLoading(true)
    setError(null)
    loadSchema(open.id, isFresh).then(s => ((schemaNow = s), setSchemas(s), setOpened(o => (o.size ? o : new Set(s.map(x => x.name))))), (err: Error) => setError(err.message)).finally(() => setLoading(false))
  }, [open])
  useEffect(() => (setSchemas(null), setOpened(new Set()), read()), [read])
  const words = q.trim().toLowerCase()
  const shownSchemas = useMemo(() => (schemas ?? []).map(s => ({ ...s, tables: s.tables.filter(t => !words || t.name.toLowerCase().includes(words) || t.columns.some(c => c.name.toLowerCase().includes(words))) })).filter(s => s.tables.length), [schemas, words])
  const toggle = (key: string) => setOpened(o => (o.has(key) ? new Set([...o].filter(k => k !== key)) : new Set([...o, key])))
  return (
    <aside className="flex w-[264px] shrink-0 flex-col border-r border-line bg-side">
      <div className="flex items-center gap-1 border-b border-line p-2">
        <select value={open?.id ?? ""} onChange={e => openId.set(e.target.value)} aria-label="Connection"
          className="h-8 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] font-medium">
          {list.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          {!list.length && <option value="">No connection</option>}
        </select>
        {open && <Button variant="ghost" size="icon-sm" title="Edit this connection" onClick={() => onEdit(open)}><Pencil /></Button>}
        <Button variant="ghost" size="icon-sm" title="Add a connection" onClick={onNew}><Plus /></Button>
      </div>
      {open && (
        <div className="flex items-center gap-1 px-2 pt-2">
          <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line px-2 focus-within:border-brand">
            <Search className="size-3.5 shrink-0 text-faint" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a table or column" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" />
          </label>
          <Button variant="ghost" size="icon-sm" title="Read the schema again" onClick={() => read(true)}>{isLoading ? <Spinner className="size-3.5" /> : <RefreshCw />}</Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2 text-[12.5px] [scrollbar-width:thin]">
        {error && <p className="m-2 rounded-md bg-bad/10 p-2 text-[12px] text-bad">{error}</p>}
        {!schemas && !error && open && <div className="flex justify-center p-4"><Spinner /></div>}
        {shownSchemas.map(s => {
          const isOpen = opened.has(s.name) || !!words
          return (
            <div key={s.name}>
              <button type="button" onClick={() => toggle(s.name)} className="flex h-7 w-full items-center gap-1 rounded-md px-1.5 font-semibold hover:bg-hover">
                <ChevronRight className={cn("size-3.5 text-faint transition-transform", isOpen && "rotate-90")} />{s.name}<span className="ml-auto text-[11px] font-normal text-faint">{s.tables.length}</span>
              </button>
              {isOpen && s.tables.map(t => {
                const key = `${s.name}.${t.name}`
                const isTableOpen = opened.has(key)
                return (
                  <div key={key}>
                    <div className="group flex h-7 items-center gap-1 rounded-md pr-1 pl-4 hover:bg-hover">
                      <button type="button" onClick={() => toggle(key)} className="grid size-4 place-items-center text-faint"><ChevronRight className={cn("size-3 transition-transform", isTableOpen && "rotate-90")} /></button>
                      {t.kind === "view" ? <Eye className="size-3.5 shrink-0 text-faint" /> : <Table2 className="size-3.5 shrink-0 text-faint" />}
                      <button type="button" onClick={() => insertInto(key)} title={`Put ${key} in the query`} className="min-w-0 flex-1 truncate text-left">{t.name}</button>
                      <button type="button" onClick={() => insertInto(`select * from ${key} limit 100`, true)} title="Its first 100 rows"
                        className="hidden size-5 shrink-0 place-items-center rounded text-text-muted group-hover:grid hover:bg-press hover:text-text"><Play className="size-3" /></button>
                    </div>
                    {isTableOpen && t.columns.map(c => (
                      <button key={c.name} type="button" onClick={() => insertInto(c.name)} title={`Put ${c.name} in the query`}
                        className="flex h-6 w-full items-center gap-2 rounded-md pr-2 pl-10 text-left text-[12px] hover:bg-hover">
                        <span className="min-w-0 truncate">{c.name}</span><span className="ml-auto shrink-0 font-mono text-[10.5px] text-faint">{c.type}</span>
                      </button>
                    ))}
                  </div>
                )
              })}
            </div>
          )
        })}
        {schemas && !shownSchemas.length && <p className="m-2 text-[12px] text-faint">{words ? "Nothing matches" : "No tables"}</p>}
      </div>
    </aside>
  )
}

// ---------- the query and its results ----------

let completion: IDisposable | null = null
// Tables and columns to complete with, from the schema the side read.
function completeWith(monaco: Monaco) {
  completion?.dispose()
  completion = monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: [".", " "],
    provideCompletionItems(model: editor.ITextModel, position: { lineNumber: number; column: number }) {
      const word = model.getWordUntilPosition(position)
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn }
      const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1)
      const schemaDot = before.match(/([\w$]+)\.$/)?.[1]
      const K = monaco.languages.CompletionItemKind
      const out: any[] = []
      for (const s of schemaNow) {
        if (schemaDot && schemaDot !== s.name) continue
        if (!schemaDot) out.push({ label: s.name, kind: K.Module, insertText: s.name, range, detail: "schema" })
        for (const t of s.tables) {
          out.push({ label: schemaDot ? t.name : `${s.name}.${t.name}`, kind: t.kind === "view" ? K.Interface : K.Struct, insertText: schemaDot ? t.name : `${s.name}.${t.name}`, range, detail: t.kind })
          if (!schemaDot) for (const c of t.columns) out.push({ label: c.name, kind: K.Field, insertText: c.name, range, detail: `${t.name} · ${c.type}`, sortText: `z${c.name}` })
        }
      }
      const seen = new Set<string>()
      return { suggestions: out.filter(x => !seen.has(x.label + x.detail) && seen.add(x.label + x.detail)) }
    },
  })
}

function QueryPane({ c, onEdit }: { c: Connection; onEdit: () => void }) {
  const monacoState = useMonaco()
  const { theme } = useMonacoTheme()
  const ed = useRef<editor.IStandaloneCodeEditor | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isRunning, setRunning] = useState(false)
  const [tab, setTab] = useState<"results" | "history">("results")
  const [ran, setRan] = useState<Ran[]>([])
  const runningRef = useRef(false)

  const run = useCallback(async (text?: string) => {
    const e = ed.current
    const selected = e?.getModel()?.getValueInRange(e.getSelection()!) ?? ""
    const query = (text ?? (selected.trim() ? selected : e?.getValue() ?? "")).trim()
    if (!query || runningRef.current) return
    runningRef.current = true
    setRunning(true)
    setError(null)
    setTab("results")
    try {
      setResult(await runQuery(c.id, query))
    } catch (err) {
      setError((err as Error).message)
    }
    runningRef.current = false
    setRunning(false)
    void loadHistory(c.id).then(setRan, () => {})
  }, [c.id])
  useEffect(() => void loadHistory(c.id).then(setRan, () => {}), [c.id])

  // A table or column from the side: where the cursor is; a preview runs at once.
  useEffect(() => {
    insertInto = (text, isRun) => {
      const e = ed.current
      if (!e) return
      if (isRun) {
        e.setValue(text)
        return void run(text)
      }
      e.executeEdits("schema", [{ range: e.getSelection()!, text, forceMoveMarkers: true }])
      e.focus()
    }
    return () => void (insertInto = () => {})
  }, [run])

  const onMount: OnMount = (e, monaco) => {
    ed.current = e
    completeWith(monaco)
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => void run())
    e.focus()
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Button size="sm" className="gap-1.5" disabled={isRunning} onClick={() => void run()} title="Run the query, or what is selected (⌘↵)"><Play className="size-3.5" />Run<span className="text-[11px] opacity-70">⌘↵</span></Button>
        {isRunning && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void cancelQuery(c.id)}><Square className="size-3" />Cancel</Button>}
        {isRunning && <Spinner className="size-3.5" />}
        <span className="flex-1" />
        <button type="button" onClick={onEdit} title={c.canWrite ? "This connection can write: queries are committed" : "Read-only: Postgres refuses any change"}
          className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold", c.canWrite ? "bg-bad/15 text-bad" : "bg-work/12 text-work")}>
          {c.canWrite ? <Unlock className="size-3.5" /> : <Lock className="size-3.5" />}{c.canWrite ? "Can write" : "Read-only"}
        </button>
        <span className="truncate text-[12px] text-faint" title={`${c.user}@${c.host}:${c.port}/${c.database}${c.tunnel ? ` via ${c.tunnel.via}` : ""}`}>{c.database}{c.tunnel ? ` · via ${c.tunnel.via}` : ""}</span>
      </div>
      <div className="relative h-[38%] min-h-[120px] shrink-0 border-b border-line">
        {monacoState.ready ? (
          <Editor theme={theme} language="sql" defaultValue={drafts.get()[c.id] ?? "select *\nfrom \nlimit 100"} onMount={onMount}
            onChange={v => drafts.set({ ...drafts.get(), [c.id]: v ?? "" })}
            options={{ fontSize: 13, minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false, wordWrap: "on", tabSize: 2, quickSuggestions: true, padding: { top: 8 } }} />
        ) : <div className="grid h-full place-items-center text-[12px] text-text-muted">{monacoState.error ? `The editor could not load: ${monacoState.error}` : "Loading the editor…"}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1">
        {(["results", "history"] as const).map(t => (
          <button key={t} type="button" onClick={() => setTab(t)} className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium", tab === t ? "bg-surface text-text shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-text-muted hover:text-text")}>
            {t === "results" ? <Table2 className="size-3.5" /> : <History className="size-3.5" />}{t === "results" ? "Results" : "History"}
          </button>
        ))}
        <span className="flex-1" />
        {tab === "results" && result && !error && <Status r={result} />}
        {tab === "results" && result && !error && result.columns.length > 0 && <ResultActions r={result} name={c.name} />}
      </div>
      <div className="relative min-h-0 flex-1">
        {tab === "history" ? <HistoryList ran={ran} onPick={text => (ed.current?.setValue(text), setTab("results"), ed.current?.focus())} />
          : error ? (
            <div className="m-3 flex gap-2 rounded-lg border border-bad/40 bg-bad/8 p-3 text-[12.5px] text-text">
              <AlertTriangle className="mt-px size-4 shrink-0 text-bad" /><pre className="m-0 font-mono text-[12px] whitespace-pre-wrap">{error}</pre>
            </div>
          )
          : result ? (result.columns.length ? <Grid r={result} /> : <p className="m-3 text-[12.5px] text-text-muted">{result.command} {result.count} · done in {result.ms} ms</p>)
          : <p className="m-3 text-[12.5px] text-faint">Write a query and press ⌘↵. A click on a table puts its name in it; ▶ shows its first rows.</p>}
      </div>
    </div>
  )
}

function Status({ r }: { r: Result }) {
  return (
    <span className="mr-2 text-[11.5px] text-text-muted tabular-nums">
      {r.rows.length.toLocaleString()} {r.rows.length === 1 ? "row" : "rows"}{r.isTruncated && <span className="text-ask"> (the first {r.rows.length.toLocaleString()}: add a LIMIT for more)</span>} · {r.ms} ms{r.statements > 1 && ` · the last of ${r.statements} statements`}
    </span>
  )
}

function ResultActions({ r, name }: { r: Result; name: string }) {
  const copy = () => void navigator.clipboard.writeText(toTsv(r.columns, r.rows)).then(() => toast("Copied: paste it in a spreadsheet"), () => toast("Could not copy"))
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([toCsv(r.columns, r.rows)], { type: "text/csv" }))
    const a = Object.assign(document.createElement("a"), { href: url, download: `${name.replace(/[^\w-]+/g, "-")}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.csv` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" onClick={copy} title="Copy the rows as a table (for a spreadsheet)"><Copy className="size-3.5" />Copy</Button>
      <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" onClick={exportCsv} title="Save the rows as a CSV file"><Download className="size-3.5" />CSV</Button>
    </>
  )
}

// ---------- the grid ----------

const ROW_H = 26
const NUM_W = 52

// The rows: only those in view are drawn, so thousands scroll at once. A click
// picks a cell; ⌘C copies it.
function Grid({ r }: { r: Result }) {
  const box = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(400)
  const [picked, setPicked] = useState<[number, number] | null>(null)
  const widths = useMemo(() => widthsOf(r.columns, r.rows), [r])
  const total = NUM_W + widths.reduce((a, b) => a + b, 0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => setHeight(el.clientHeight))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    setPicked(null)
    if (box.current) box.current.scrollTop = 0
  }, [r])
  const first = Math.max(0, Math.floor(top / ROW_H) - 8)
  const last = Math.min(r.rows.length, Math.ceil((top + height) / ROW_H) + 8)
  const onKey = (e: React.KeyboardEvent) => {
    if (!picked || !(e.metaKey || e.ctrlKey) || e.key !== "c") return
    e.preventDefault()
    void navigator.clipboard.writeText(shown(r.rows[picked[0]]?.[picked[1]]).text).then(() => toast("Cell copied"))
  }
  return (
    <div ref={box} tabIndex={0} onKeyDown={onKey} onScroll={e => setTop(e.currentTarget.scrollTop)} className="absolute inset-0 overflow-auto font-mono text-[12px] outline-none">
      <div style={{ width: total, height: (r.rows.length + 1) * ROW_H }} className="relative">
        <div className="sticky top-0 z-[2] flex border-b border-line bg-side" style={{ height: ROW_H }}>
          <span className="sticky left-0 z-[1] shrink-0 border-r border-line bg-side" style={{ width: NUM_W }} />
          {r.columns.map((c, i) => (
            <span key={i} title={`${c.name} · ${c.type}`} className={cn("flex shrink-0 items-center gap-1.5 truncate border-r border-line px-2 font-sans text-[12px] font-semibold", isNumeric(c.type) && "justify-end")} style={{ width: widths[i] }}>
              <span className="truncate">{c.name}</span><span className="shrink-0 font-mono text-[10px] font-normal text-faint">{c.type}</span>
            </span>
          ))}
        </div>
        {r.rows.slice(first, last).map((row, k) => {
          const at = first + k
          return (
            <div key={at} className={cn("absolute left-0 flex border-b border-line/60", at % 2 && "bg-hover/30")} style={{ top: (at + 1) * ROW_H, height: ROW_H, width: total }}>
              <span className="sticky left-0 z-[1] shrink-0 border-r border-line bg-side pr-2 text-right leading-[26px] text-faint tabular-nums" style={{ width: NUM_W }}>{at + 1}</span>
              {row.map((v, i) => {
                const s = shown(v)
                const isPicked = picked?.[0] === at && picked?.[1] === i
                return (
                  <span key={i} onClick={() => setPicked([at, i])} title={s.text.length > 40 ? s.text.slice(0, 2000) : undefined}
                    className={cn("shrink-0 cursor-default truncate border-r border-line/60 px-2 leading-[26px]", isNumeric(r.columns[i]!.type) && "text-right tabular-nums", s.isNull && "text-faint italic", isPicked && "bg-brand-soft outline outline-1 -outline-offset-1 outline-brand")}
                    style={{ width: widths[i] }}>{s.text}</span>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function HistoryList({ ran, onPick }: { ran: Ran[]; onPick: (text: string) => void }) {
  if (!ran.length) return <p className="m-3 text-[12.5px] text-faint">The queries you run show here.</p>
  return (
    <ul className="absolute inset-0 m-0 list-none overflow-y-auto p-1">
      {ran.map(h => (
        <li key={`${h.at}-${h.text.slice(0, 20)}`}>
          <button type="button" onClick={() => onPick(h.text)} className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-left hover:bg-hover" title="Put it back in the editor">
            <code className={cn("min-w-0 flex-1 truncate font-mono text-[12px]", h.error && "text-bad")}>{h.text.replace(/\s+/g, " ")}</code>
            <span className="shrink-0 text-[11px] text-faint tabular-nums">{h.error ? "failed" : `${h.rows} rows · ${h.ms} ms`} · {new Date(h.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export type { Col }
