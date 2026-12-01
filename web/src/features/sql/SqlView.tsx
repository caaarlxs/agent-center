// SQL (key 0): your Postgres databases (lib/sql.ts). At the left, the
// connection open, its saved queries and its schemas, tables and columns (a
// click puts a name in the query, ▶ shows a table's first 100 rows; what each
// holds, from the database's comments, on hover); at the right, the queries in
// tabs (Monaco, completing tables and columns; ⌘↵ runs the query or what is
// selected, ⌘S saves it, ⌘I asks Claude for one) and what each gave: a grid
// of the rows to copy or export, or the last queries. A connection is
// read-only unless you allow it to write, and then a change asks you first.
import { useEffect, useMemo, useRef, useState } from "react"
import Editor, { type Monaco, type OnMount } from "@monaco-editor/react"
import type { editor, IDisposable } from "monaco-editor"
import { AlertTriangle, Bookmark, ChevronRight, Copy, Database, Download, Eye, History, Lock, Pencil, Play, Plus, RefreshCw, Save, Search, Sparkles, Square, Table2, Trash2, Unlock, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { useMonaco, useMonacoTheme } from "@/lib/monaco"
import { cn } from "@/lib/utils"
import { ConfirmWrite } from "./ConfirmWrite"
import { ConnectionDialog } from "./ConnectionDialog"
import { type Col, isNumeric, shown, toCsv, toTsv, widthsOf } from "./grid"
import { type Confirm, type Connection, type Ran, type Result, type Saved, type Schema, askSql, cancelQuery, connections, drafts, forgetQuery, keepQuery, loadConnections, loadHistory, loadSaved, loadSchema, openId, runQuery, saved, tabsBy } from "./sql"
import { type Tab, type Tabs, added, changed, closed, isBlank, isChanged, nameFrom, tabsOf } from "./tabs"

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

// ---------- a connection's tabs (kept in this browser) ----------

const tabsFor = (id: string) => tabsOf(tabsBy.get()[id], drafts.get()[id])
const updateTabs = (id: string, change: (s: Tabs) => Tabs) => tabsBy.set({ ...tabsBy.get(), [id]: change(tabsFor(id)) })

// ---------- the side: saved queries and the schema ----------

// What the side asks of the editor (a name put in, a preview run, a saved query opened), and the schema it read.
type Insert = (text: string, run?: boolean) => void
let insertInto: Insert = () => {}
let openSaved: (q: Saved) => void = () => {}
let schemaNow: Schema[] = []

function SchemaSide({ list, open, onNew, onEdit }: { list: Connection[]; open: Connection | null; onNew: () => void; onEdit: (c: Connection) => void }) {
  const [schemas, setSchemas] = useState<Schema[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setLoading] = useState(false)
  const [q, setQ] = useState("")
  const [opened, setOpened] = useState<Set<string>>(new Set(["~saved"]))
  const kept = saved.use()
  const openConn = open?.id
  const read = (isFresh = false) => {
    if (!openConn) return
    setLoading(true)
    setError(null)
    loadSchema(openConn, isFresh).then(s => ((schemaNow = s), setSchemas(s), setOpened(o => (o.size > 1 ? o : new Set([...o, ...s.map(x => x.name)])))), (err: Error) => setError(err.message)).finally(() => setLoading(false))
  }
  useEffect(() => {
    setSchemas(null)
    saved.set([])
    if (!openConn) return
    read()
    void loadSaved(openConn).catch(() => {})
  }, [openConn]) // eslint-disable-line react-hooks/exhaustive-deps
  const words = q.trim().toLowerCase()
  const has = (text?: string) => !!text && text.toLowerCase().includes(words)
  const shownSchemas = useMemo(() => (schemas ?? []).map(s => ({ ...s, tables: s.tables.filter(t => !words || has(t.name) || has(t.comment) || t.columns.some(c => has(c.name))) })).filter(s => s.tables.length), [schemas, words]) // eslint-disable-line react-hooks/exhaustive-deps
  const shownSaved = kept.filter(x => !words || has(x.name) || has(x.text))
  const toggle = (key: string) => setOpened(o => (o.has(key) ? new Set([...o].filter(k => k !== key)) : new Set([...o, key])))
  const forget = (x: Saved) => {
    if (!confirm(`Delete the saved query “${x.name}”? Its tab, if open, stays.`)) return
    void forgetQuery(x).then(() => updateTabs(x.connectionId, s => ({ ...s, tabs: s.tabs.map(({ savedId, savedText, ...t }) => (savedId === x.id ? t : { ...t, savedId, savedText })) })), (err: Error) => toast(err.message))
  }
  const isSavedOpen = opened.has("~saved") || !!words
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
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a query, table or column" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" />
          </label>
          <Button variant="ghost" size="icon-sm" title="Read the schema again" onClick={() => read(true)}>{isLoading ? <Spinner className="size-3.5" /> : <RefreshCw />}</Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2 text-[12.5px] [scrollbar-width:thin]">
        {shownSaved.length > 0 && (
          <div className="mb-1 border-b border-line pb-1">
            <button type="button" onClick={() => toggle("~saved")} className="flex h-7 w-full items-center gap-1 rounded-md px-1.5 font-semibold hover:bg-hover">
              <ChevronRight className={cn("size-3.5 text-faint transition-transform", isSavedOpen && "rotate-90")} />Saved<span className="ml-auto text-[11px] font-normal text-faint">{shownSaved.length}</span>
            </button>
            {isSavedOpen && shownSaved.map(x => (
              <div key={x.id} className="group flex h-7 items-center gap-1.5 rounded-md pr-1 pl-5 hover:bg-hover">
                <Bookmark className="size-3.5 shrink-0 text-faint" />
                <button type="button" onClick={() => openSaved(x)} title={x.text} className="min-w-0 flex-1 truncate text-left">{x.name}</button>
                <button type="button" onClick={() => forget(x)} title="Delete this saved query"
                  className="hidden size-5 shrink-0 place-items-center rounded text-text-muted group-hover:grid hover:bg-press hover:text-bad"><Trash2 className="size-3" /></button>
              </div>
            ))}
          </div>
        )}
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
                      <button type="button" onClick={() => insertInto(key)} title={t.comment ? `${key}\n\n${t.comment}` : `Put ${key} in the query`} className="min-w-0 flex-1 truncate text-left">{t.name}</button>
                      <button type="button" onClick={() => insertInto(`select * from ${key} limit 100`, true)} title="Its first 100 rows"
                        className="hidden size-5 shrink-0 place-items-center rounded text-text-muted group-hover:grid hover:bg-press hover:text-text"><Play className="size-3" /></button>
                    </div>
                    {isTableOpen && t.columns.map(c => (
                      <button key={c.name} type="button" onClick={() => insertInto(c.name)} title={c.comment ? `${c.name} · ${c.type}\n\n${c.comment}` : `Put ${c.name} in the query`}
                        className="flex h-6 w-full items-center gap-2 rounded-md pr-2 pl-10 text-left text-[12px] hover:bg-hover">
                        <span className={cn("min-w-0 truncate", c.comment && "underline decoration-line-strong decoration-dotted underline-offset-2")}>{c.name}</span><span className="ml-auto shrink-0 font-mono text-[10.5px] text-faint">{c.type}</span>
                      </button>
                    ))}
                  </div>
                )
              })}
            </div>
          )
        })}
        {schemas && !shownSchemas.length && !shownSaved.length && <p className="m-2 text-[12px] text-faint">{words ? "Nothing matches" : "No tables"}</p>}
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
          out.push({ label: schemaDot ? t.name : `${s.name}.${t.name}`, kind: t.kind === "view" ? K.Interface : K.Struct, insertText: schemaDot ? t.name : `${s.name}.${t.name}`, range, detail: t.kind, documentation: t.comment })
          if (!schemaDot) for (const c of t.columns) out.push({ label: c.name, kind: K.Field, insertText: c.name, range, detail: `${t.name} · ${c.type}`, documentation: c.comment, sortText: `z${c.name}` })
        }
      }
      const seen = new Set<string>()
      return { suggestions: out.filter(x => !seen.has(x.label + x.detail) && seen.add(x.label + x.detail)) }
    },
  })
}

type Out = { result?: Result; error?: string }
type Held = { query: string; confirm: Confirm; tabId: string }
const pathOf = (connectionId: string, tabId: string) => `sql/${connectionId}/${tabId}.sql`

function QueryPane({ c, onEdit }: { c: Connection; onEdit: () => void }) {
  const monacoState = useMonaco()
  const { theme } = useMonacoTheme()
  const ed = useRef<editor.IStandaloneCodeEditor | null>(null)
  const mon = useRef<Monaco | null>(null)
  tabsBy.use()
  const s = tabsFor(c.id)
  const tab = s.tabs.find(t => t.id === s.open)!
  const [outs, setOuts] = useState<Record<string, Out>>({})
  const [runningTab, setRunningTab] = useState<string | null>(null)
  const [held, setHeld] = useState<Held | null>(null)
  const [view, setView] = useState<"results" | "history">("results")
  const [ran, setRan] = useState<Ran[]>([])
  const [naming, setNaming] = useState<{ tabId: string; isSave: boolean } | null>(null)
  const [isAsking, setAsking] = useState(false)
  const isRunning = !!runningTab
  const update = (change: (s: Tabs) => Tabs) => updateTabs(c.id, change)
  const out = outs[tab.id]

  useEffect(() => void loadHistory(c.id).then(setRan, () => {}), [c.id])

  // A query sent: held to be sure when it would change data; its rows, or why it failed, go to its tab.
  const send = async (query: string, tabId: string, isSure = false) => {
    if (runningTab) return
    setRunningTab(tabId)
    setView("results")
    try {
      const r = await runQuery(c.id, query, isSure)
      if ("confirm" in r) setHeld({ query, confirm: r.confirm, tabId })
      else setOuts(o => ({ ...o, [tabId]: { result: r } }))
    } catch (err) {
      setOuts(o => ({ ...o, [tabId]: { error: (err as Error).message } }))
    }
    setRunningTab(null)
    void loadHistory(c.id).then(setRan, () => {})
  }
  const run = (text?: string) => {
    const e = ed.current
    const selected = e?.getModel()?.getValueInRange(e.getSelection()!) ?? ""
    const query = (text ?? (selected.trim() ? selected : e?.getValue() ?? "")).trim()
    if (query) void send(query, tab.id)
  }

  // Saving: a tab saved before keeps its name; a new one is named first (its name, in place, is what you type).
  const save = async (t: Tab, name?: string) => {
    if (!t.savedId && name === undefined) return setNaming({ tabId: t.id, isSave: true })
    try {
      const q = await keepQuery({ id: t.savedId, connectionId: c.id, name: name ?? t.name, text: t.text })
      update(x => changed(x, t.id, { name: q.name, savedId: q.id, savedText: q.text }))
      toast(`Saved: ${q.name}`)
    } catch (err) {
      toast((err as Error).message)
    }
  }
  const named = (t: Tab, name: string) => {
    const isSave = naming?.isSave
    setNaming(null)
    const clean = name.trim()
    if (!clean) return
    if (isSave || t.savedId) return void save(t, clean)
    update(x => changed(x, t.id, { name: clean }))
  }

  const dropModel = (tabId: string) => mon.current?.editor.getModels().find((m: editor.ITextModel) => m.uri.path.endsWith(`/${tabId}.sql`))?.dispose()
  const close = (t: Tab) => {
    if (isChanged(t) && !confirm(`Close “${t.name}” without saving its changes?`)) return
    update(x => closed(x, t.id))
    setOuts(({ [t.id]: _, ...rest }) => rest)
    setTimeout(() => dropModel(t.id), 0)
  }
  const openTab = (t: Partial<Tab>) => {
    const blank = isBlank(tab) && !tab.savedId ? tab : null
    update(x => {
      const next = added(x, t)
      return blank ? { tabs: next.tabs.filter(y => y.id !== blank.id), open: next.open } : next
    })
    if (blank) setTimeout(() => dropModel(blank.id), 0)
  }

  // Claude's query for your question: in this tab when it has nothing yet, in a new one otherwise (yours stays as it was).
  const answered = (sql: string, question: string) => {
    if (isBlank(tab) && !tab.savedId) {
      ed.current?.setValue(sql)
      if (/^Query \d+$/.test(tab.name)) update(x => changed(x, tab.id, { name: nameFrom(question) }))
    } else update(x => added(x, { name: nameFrom(question), text: sql }))
    ed.current?.focus()
  }
  const startAsk = () => setAsking(true)

  // Monaco's keys call the latest of these.
  const latest = useRef({ run, save: () => save(tab), startAsk })
  latest.current = { run, save: () => save(tab), startAsk }

  // What the side asks: a name where the cursor is, a preview run at once, a saved query in its tab.
  useEffect(() => {
    insertInto = (text, isRun) => {
      const e = ed.current
      if (!e) return
      if (isRun) {
        e.setValue(text)
        return latest.current.run(text)
      }
      e.executeEdits("schema", [{ range: e.getSelection()!, text, forceMoveMarkers: true }])
      e.focus()
    }
    openSaved = q => {
      const there = tabsFor(c.id).tabs.find(t => t.savedId === q.id)
      if (there) update(x => ({ ...x, open: there.id }))
      else openTab({ name: q.name, text: q.text, savedId: q.id, savedText: q.text })
    }
    return () => void ((insertInto = () => {}), (openSaved = () => {}))
  })

  const onMount: OnMount = (e, monaco) => {
    ed.current = e
    mon.current = monaco
    completeWith(monaco)
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => latest.current.run())
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void latest.current.save())
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI, () => latest.current.startAsk())
    e.focus()
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Button size="sm" className="gap-1.5" disabled={isRunning} onClick={() => run()} title="Run the query, or what is selected (⌘↵)"><Play className="size-3.5" />Run<span className="text-[11px] opacity-70">⌘↵</span></Button>
        {isRunning && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void cancelQuery(c.id)}><Square className="size-3" />Cancel</Button>}
        {isRunning && <Spinner className="size-3.5" />}
        <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => void save(tab)} title={tab.savedId ? "Save the changes (⌘S)" : "Save this query, with a name (⌘S)"}><Save className="size-3.5" />Save</Button>
        <Button size="sm" variant={isAsking ? "secondary" : "ghost"} className="gap-1.5" onClick={() => (isAsking ? setAsking(false) : startAsk())} title="Ask Claude for a query (⌘I)"><Sparkles className="size-3.5" />Ask Claude</Button>
        <span className="flex-1" />
        <button type="button" onClick={onEdit} title={c.canWrite ? "This connection can write: each change asks you first" : "Read-only: Postgres refuses any change"}
          className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold", c.canWrite ? "bg-bad/15 text-bad" : "bg-work/12 text-work")}>
          {c.canWrite ? <Unlock className="size-3.5" /> : <Lock className="size-3.5" />}{c.canWrite ? "Can write" : "Read-only"}
        </button>
        <span className="truncate text-[12px] text-faint" title={`${c.user}@${c.host}:${c.port}/${c.database}${c.tunnel ? ` via ${c.tunnel.via}` : ""}`}>{c.database}{c.tunnel ? ` · via ${c.tunnel.via}` : ""}</span>
      </div>
      {isAsking && <AskBar c={c} current={isBlank(tab) ? "" : tab.text} onAnswer={answered} onClose={() => (setAsking(false), ed.current?.focus())} />}
      <TabBar s={s} naming={naming?.tabId ?? null} onOpen={id => update(x => ({ ...x, open: id }))} onClose={close} onNew={() => update(x => added(x))}
        onRename={t => setNaming({ tabId: t.id, isSave: false })} onNamed={named} onStopNaming={() => setNaming(null)} />
      <div className="relative h-[38%] min-h-[120px] shrink-0 border-b border-line">
        {monacoState.ready ? (
          <Editor theme={theme} language="sql" path={pathOf(c.id, tab.id)} defaultValue={tab.text} onMount={onMount}
            onChange={v => updateTabs(c.id, x => changed(x, x.open, { text: v ?? "" }))}
            options={{ fontSize: 13, minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false, wordWrap: "on", tabSize: 2, quickSuggestions: true, padding: { top: 8 } }} />
        ) : <div className="grid h-full place-items-center text-[12px] text-text-muted">{monacoState.error ? `The editor could not load: ${monacoState.error}` : "Loading the editor…"}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1">
        {(["results", "history"] as const).map(t => (
          <button key={t} type="button" onClick={() => setView(t)} className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium", view === t ? "bg-surface text-text shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-text-muted hover:text-text")}>
            {t === "results" ? <Table2 className="size-3.5" /> : <History className="size-3.5" />}{t === "results" ? "Results" : "History"}
          </button>
        ))}
        <span className="flex-1" />
        {view === "results" && out?.result && <Status r={out.result} />}
        {view === "results" && out?.result && out.result.columns.length > 0 && <ResultActions r={out.result} name={tab.name} />}
      </div>
      <div className="relative min-h-0 flex-1">
        {view === "history" ? <HistoryList ran={ran} onPick={text => (ed.current?.setValue(text), setView("results"), ed.current?.focus())} /> : <ResultBody out={out} isWaiting={runningTab === tab.id && !out} />}
      </div>
      {held && (
        <ConfirmWrite query={held.query} confirm={held.confirm} database={c.database} onClose={() => setHeld(null)}
          onRun={() => {
            const h = held
            setHeld(null)
            void send(h.query, h.tabId, true)
          }} />
      )}
    </div>
  )
}

// What the open tab's query gave: its rows, what it did, or why it failed.
function ResultBody({ out, isWaiting }: { out: Out | undefined; isWaiting: boolean }) {
  if (isWaiting) return <div className="flex justify-center p-6"><Spinner /></div>
  if (out?.error) return (
    <div className="m-3 flex gap-2 rounded-lg border border-bad/40 bg-bad/8 p-3 text-[12.5px] text-text">
      <AlertTriangle className="mt-px size-4 shrink-0 text-bad" /><pre className="m-0 font-mono text-[12px] whitespace-pre-wrap">{out.error}</pre>
    </div>
  )
  const r = out?.result
  if (!r) return <p className="m-3 text-[12.5px] text-faint">Write a query and press ⌘↵, or ask Claude for one (⌘I). A click on a table puts its name in it; ▶ shows its first rows.</p>
  return r.columns.length ? <Grid r={r} /> : <p className="m-3 text-[12.5px] text-text-muted">{r.command} {r.count} · done in {r.ms} ms</p>
}

// Your question for Claude, in your words; its query goes to a tab, and what it assumes stays under the question.
function AskBar({ c, current, onAnswer, onClose }: { c: Connection; current: string; onAnswer: (sql: string, question: string) => void; onClose: () => void }) {
  const [question, setQuestion] = useState("")
  const [isBusy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; isError?: boolean } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // The field takes the keys once it shows (Monaco lets go of them after its own key).
  useEffect(() => void requestAnimationFrame(() => input.current?.focus()), [])
  const ask = async () => {
    const q = question.trim()
    if (!q || isBusy) return
    setBusy(true)
    setNote(null)
    try {
      const r = await askSql(c.id, q, current)
      onAnswer(r.sql, q)
      setQuestion("")
      setNote(r.note ? { text: r.note } : null)
    } catch (err) {
      setNote({ text: (err as Error).message, isError: true })
    }
    setBusy(false)
  }
  return (
    <div className="shrink-0 border-b border-line bg-brand-soft/40">
      <form onSubmit={e => (e.preventDefault(), void ask())} className="flex items-center gap-2 px-3 py-2">
        <Sparkles className="size-4 shrink-0 text-brand" />
        <input ref={input} autoFocus value={question} onChange={e => setQuestion(e.target.value)} disabled={isBusy}
          onKeyDown={e => e.key === "Escape" && (e.preventDefault(), onClose())}
          placeholder={c.context ? "What do you want to know? Claude reads the project to write the query" : "What do you want to know?"}
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint disabled:opacity-60" />
        {isBusy ? <span className="flex shrink-0 items-center gap-2 text-[12px] text-text-muted"><Spinner className="size-3.5" />{c.context ? "Reading the project…" : "Writing it…"}</span>
          : <Button size="sm" type="submit" disabled={!question.trim()}>Ask</Button>}
        <Button size="icon-sm" variant="ghost" type="button" title="Close (Esc)" onClick={onClose}><X /></Button>
      </form>
      {note && <p className={cn("m-0 px-9 pb-2 text-[12px] whitespace-pre-wrap", note.isError ? "text-bad" : "text-text-muted")}>{note.text}</p>}
    </div>
  )
}

// The tabs: a click opens one, a double click names it, the middle button or × closes it; a dot marks changes not saved.
function TabBar({ s, naming, onOpen, onClose, onNew, onRename, onNamed, onStopNaming }: {
  s: Tabs; naming: string | null; onOpen: (id: string) => void; onClose: (t: Tab) => void; onNew: () => void
  onRename: (t: Tab) => void; onNamed: (t: Tab, name: string) => void; onStopNaming: () => void
}) {
  return (
    <div className="flex h-9 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-line bg-side px-2 [scrollbar-width:none]">
      {s.tabs.map(t => {
        const isOpen = t.id === s.open
        return (
          <div key={t.id} role="tab" aria-selected={isOpen} onClick={() => onOpen(t.id)} onDoubleClick={() => onRename(t)} onAuxClick={e => e.button === 1 && onClose(t)}
            className={cn("group -mb-px flex h-8 max-w-[220px] shrink-0 cursor-default items-center gap-1.5 rounded-t-md border border-b-0 pr-1 pl-2.5 text-[12px]",
              isOpen ? "border-line bg-background text-text" : "border-transparent text-text-muted hover:bg-hover hover:text-text")}>
            {t.savedId && <Bookmark className="size-3 shrink-0 text-faint" />}
            {naming === t.id ? (
              <input autoFocus defaultValue={/^Query \d+$/.test(t.name) && !t.savedId ? "" : t.name} placeholder="Name it, then Enter" onFocus={e => e.currentTarget.select()}
                onKeyDown={e => (e.key === "Enter" ? onNamed(t, e.currentTarget.value) : e.key === "Escape" && onStopNaming())} onBlur={onStopNaming}
                className="h-6 w-[150px] rounded border border-brand bg-surface px-1.5 text-[12px] outline-none" />
            ) : <span className="truncate">{t.name}</span>}
            {isChanged(t) && <span className="size-1.5 shrink-0 rounded-full bg-text-muted" title="Changes not saved" />}
            <button type="button" onClick={e => (e.stopPropagation(), onClose(t))} title="Close"
              className={cn("grid size-5 shrink-0 place-items-center rounded text-faint hover:bg-press hover:text-text", !isOpen && "invisible group-hover:visible")}><X className="size-3" /></button>
          </div>
        )
      })}
      <button type="button" onClick={onNew} title="A new query" className="mb-1 grid size-7 shrink-0 place-items-center rounded-md text-text-muted hover:bg-hover hover:text-text"><Plus className="size-3.5" /></button>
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
