// The SQL client (the SQL section): your Postgres databases, each a
// connection kept in the data folder (its password in the macOS keychain,
// never in a file), reached straight or through an SSH tunnel the board opens
// itself (as `ssh -L` would: through a host of your ~/.ssh/config). A
// connection is read-only unless you allow it to write: each query runs in a
// transaction that Postgres keeps read-only, and is rolled back. A query with
// no limit of its own shows 1000 rows at most; one may run 60 seconds; one
// running can be cancelled. One that may write asks you first when the query
// changes data (insert, delete, drop…). The schemas, tables and columns (with
// what each holds, from the database's own comments), the last queries of each
// connection and the ones you save are kept for the page.

import { SQL } from "bun"
import { stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { DATA_DIR } from "./config"
import { readJson, writeJsonAtomic } from "./files"
import { exec } from "./proc"

export type Tunnel = { via: string; host: string; port: number }
export type SslMode = "prefer" | "require" | "disable"
export type Connection = { id: string; name: string; host: string; port: number; database: string; user: string; ssl: SslMode; tunnel: Tunnel | null; canWrite: boolean; context: string | null }
export type Column = { name: string; type: string; comment?: string }
export type Result = { columns: Column[]; rows: unknown[][]; count: number; command: string; ms: number; isTruncated: boolean; statements: number }
export type SchemaTree = { name: string; tables: { name: string; kind: "table" | "view"; comment?: string; columns: Column[] }[] }[]
/** A query to confirm before it runs: what it changes, and the statements that change every row (no WHERE). */
export type Confirm = { writes: string[]; everyRow: string[] }
export type Saved = { id: string; connectionId: string; name: string; text: string; at: number }

const FILE = join(DATA_DIR, "sql-connections.json")
const HISTORY = join(DATA_DIR, "sql-history.json")
const SAVED = join(DATA_DIR, "sql-saved.json")
const KEYCHAIN = "agent-center.sql"
const ROWS = 1000
const TIMEOUT_MS = 60_000
const TUNNEL_IDLE_MS = 15 * 60_000
const SCHEMA_MS = 10 * 60_000
const HISTORY_KEPT = 100

// ---------- a connection, as the page sends it ----------

const HOST = /^[A-Za-z0-9.-]{1,253}$/
const SSH_HOST = /^(?!-)[A-Za-z0-9_.-]+(@[A-Za-z0-9.-]+)?$/ // a ~/.ssh/config alias, or user@host; never an option
const NAME = /^[\w.$-]{1,63}$/
const portOf = (v: unknown) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error("A port is a number from 1 to 65535")
  return n
}

/** A connection from what the page sends, checked: nothing in it reaches a shell or ssh as an option. */
export function connectionOf(input: any, id?: string): Connection {
  const name = String(input?.name ?? "").trim().slice(0, 60)
  if (!name) throw new Error("Give the connection a name")
  const host = String(input?.host ?? "").trim()
  if (!HOST.test(host)) throw new Error("The host is a name like db.example.com or localhost")
  const database = String(input?.database ?? "").trim()
  const user = String(input?.user ?? "").trim()
  if (!NAME.test(database) || !NAME.test(user)) throw new Error("The database and the user are plain names")
  const via = String(input?.tunnel?.via ?? "").trim()
  let tunnel: Tunnel | null = null
  if (via) {
    if (!SSH_HOST.test(via)) throw new Error("Go through a host of your ~/.ssh/config (like bastion) or user@host")
    const remote = String(input.tunnel.host ?? "").trim()
    if (!HOST.test(remote)) throw new Error("The database's host, as the SSH host sees it, is a name like db.internal")
    tunnel = { via, host: remote, port: portOf(input.tunnel.port ?? 5432) }
  }
  const ssl: SslMode = ["prefer", "require", "disable"].includes(input?.ssl) ? input.ssl : "prefer"
  const folder = String(input?.context ?? "").trim()
  const context = folder ? resolve(folder.replace(/^~(?=\/|$)/, homedir())) : null
  return { context, id: id ?? (typeof input?.id === "string" && /^[\w-]{6,40}$/.test(input.id) ? input.id : crypto.randomUUID().slice(0, 12)), name, host, port: portOf(input?.port ?? 5432), database, user, ssl, tunnel, canWrite: input?.canWrite === true }
}

// ---------- what a query is sent as, and what it gives back ----------

const SINGLE = /^\s*(--[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*(select|with)\b/i

/** The query with a limit of one row more than shown (to tell there are more), when it is one SELECT with none of its own. */
export function withLimit(text: string, rows: number) {
  const body = text.trim().replace(/[\s;]+$/, "")
  const isOne = !body.includes(";")
  if (!isOne || !SINGLE.test(body) || /\blimit\s+(\d+|all)\b/i.test(body) || /\bfor\s+(update|share|no key update|key share)\b/i.test(body)) return { text, isLimited: false }
  return { text: `${body}\nLIMIT ${rows + 1}`, isLimited: true }
}

// The text with its comments and quoted parts blanked, so a word in them is not read as a command.
const bare = (text: string) =>
  text.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$/g, " ")

const READS = new Set(["select", "with", "show", "explain", "values", "table", "fetch", "set", "reset", "begin", "commit", "rollback", "end", "declare", "close", "discard", "listen", "unlisten", "prepare", "deallocate"])
const DML = /\b(insert|update|delete|merge)\b/i

/** What a query would change: the command of each statement that writes (UPDATE, DROP…), and the UPDATEs and DELETEs with no WHERE. */
export function writesOf(text: string): Confirm {
  const writes: string[] = []
  const everyRow: string[] = []
  for (const statement of bare(text).split(";").map(t => t.trim()).filter(Boolean)) {
    const first = statement.match(/^\(*\s*(\w+)/)?.[1]?.toLowerCase() ?? ""
    const inner = first === "with" || first === "explain" ? statement.match(DML)?.[1]?.toLowerCase() : undefined
    const isExplainOnly = first === "explain" && !/^explain\s*(\(\s*)?analy[sz]e\b/i.test(statement)
    const command = inner && !isExplainOnly ? inner : first === "select" && /\binto\s+(?!strict\b)\w/i.test(statement) ? "select into" : READS.has(first) ? null : first
    if (!command) continue
    const name = command.toUpperCase()
    if (!writes.includes(name)) writes.push(name)
    if ((command === "update" || command === "delete") && !/\bwhere\b/i.test(statement)) everyRow.push(name)
  }
  return { writes, everyRow }
}

const TYPES: Record<number, string> = {
  16: "bool", 17: "bytea", 18: "char", 19: "name", 20: "int8", 21: "int2", 23: "int4", 25: "text", 26: "oid", 114: "json", 142: "xml",
  700: "float4", 701: "float8", 790: "money", 869: "inet", 1000: "bool[]", 1005: "int2[]", 1007: "int4[]", 1009: "text[]", 1015: "varchar[]",
  1016: "int8[]", 1042: "bpchar", 1043: "varchar", 1082: "date", 1083: "time", 1114: "timestamp", 1184: "timestamptz", 1186: "interval",
  1266: "timetz", 1700: "numeric", 2950: "uuid", 3802: "jsonb", 3807: "jsonb[]", 2951: "uuid[]", 1231: "numeric[]",
}
/** A column's type by name, from Postgres's number for it. */
export const typeName = (oid: number) => TYPES[oid] ?? String(oid)

/** A value as the page shows it: dates as text, bigints and binary as text, JSON and arrays as JSON. */
export function cellOf(v: unknown, oid: number): unknown {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return oid === 1082 ? v.toISOString().slice(0, 10) : v.toISOString()
  if (typeof v === "bigint") return v.toString()
  if (v instanceof Uint8Array) return `\\x${Buffer.from(v).toString("hex")}`
  if (typeof v === "object") return JSON.stringify(v)
  return v
}

// ---------- the connections, kept ----------

let saved: Connection[] | null = null
const load = async () => (saved ??= ((await readJson(FILE).catch(() => null)) as Connection[] | null) ?? [])

async function keep(account: string, secret: string) {
  // Through stdin, so the password never shows in the list of running commands.
  const q = (s: string) => `"${s.replace(/(["\\])/g, "\\$1")}"`
  const { code } = await exec(["security", "-i"], { input: `add-generic-password -U -s ${q(KEYCHAIN)} -a ${q(account)} -w ${q(secret)}\n` })
  if (code !== 0) throw new Error("Could not keep the password in the keychain")
}
async function passwordOf(id: string) {
  const { code, stdout } = await exec(["security", "find-generic-password", "-s", KEYCHAIN, "-a", id, "-w"])
  return code === 0 ? stdout.replace(/\n$/, "") : ""
}

/** The connections, without their passwords (whether each has one). */
export async function connections() {
  const list = await load()
  return Promise.all(list.map(async c => ({ ...c, hasPassword: !!(await passwordOf(c.id)) })))
}

/** A connection kept (new, or changed): its password to the keychain when one is given. */
export async function saveConnection(input: any, password: unknown) {
  const list = await load()
  const c = connectionOf(input)
  if (c.context && !(await stat(c.context).then(s => s.isDirectory(), () => false))) throw new Error(`${c.context} is not a folder on this Mac`)
  if (typeof password === "string" && password) await keep(c.id, password)
  saved = [...list.filter(x => x.id !== c.id), c]
  await writeJsonAtomic(FILE, saved, { pretty: true })
  await close(c.id) // the next query connects as it says now
  return c
}

export async function deleteConnection(id: unknown) {
  if (typeof id !== "string") throw new Error("Which connection?")
  await close(id)
  saved = (await load()).filter(c => c.id !== id)
  await writeJsonAtomic(FILE, saved, { pretty: true })
  await exec(["security", "delete-generic-password", "-s", KEYCHAIN, "-a", id])
}

// ---------- SSH tunnels ----------

type Open = { proc: ReturnType<typeof Bun.spawn>; port: number; key: string; usedAt: number }
const tunnels = new Map<string, Open>()

async function freePort() {
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
  const { port } = server
  server.stop(true)
  return port
}

const canReach = (port: number) =>
  Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {}, open(s) { s.end() } } }).then(() => true, () => false)

// The tunnel of a connection, opened once and kept while it is used.
async function tunnelOf(c: Connection & { tunnel: Tunnel }) {
  const key = `${c.tunnel.via}|${c.tunnel.host}|${c.tunnel.port}`
  const open = tunnels.get(c.id)
  if (open && open.key === key && open.proc.exitCode === null) return (open.usedAt = Date.now()), open.port
  if (open) open.proc.kill()
  const port = await freePort()
  const proc = Bun.spawn(["ssh", "-N", "-o", "ExitOnForwardFailure=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=30",
    "-L", `127.0.0.1:${port}:${c.tunnel.host}:${c.tunnel.port}`, "--", c.tunnel.via], { stdout: "ignore", stderr: "pipe", stdin: "ignore" })
  for (const end = Date.now() + 20_000; Date.now() < end; await Bun.sleep(250)) {
    if (proc.exitCode !== null) {
      const why = (await new Response(proc.stderr as ReadableStream).text()).trim().split("\n").pop()
      throw new Error(`The SSH tunnel through ${c.tunnel.via} did not open${why ? `: ${why}` : ""}`)
    }
    if (await canReach(port)) {
      tunnels.set(c.id, { proc, port, key, usedAt: Date.now() })
      return port
    }
  }
  proc.kill()
  throw new Error(`The SSH tunnel through ${c.tunnel.via} took too long to open`)
}

// Tunnels nobody used for a while close; all of them when the board stops.
setInterval(() => {
  for (const [id, t] of tunnels) if (Date.now() - t.usedAt > TUNNEL_IDLE_MS) void close(id)
}, 60_000).unref?.()
process.on("exit", () => tunnels.forEach(t => t.proc.kill()))

// ---------- the clients ----------

const clients = new Map<string, SQL>()
const running = new Map<string, number>() // connection → the backend running its query, to cancel it

async function close(id: string) {
  const client = clients.get(id)
  clients.delete(id)
  schemas.delete(id)
  await client?.close().catch(() => {})
  tunnels.get(id)?.proc.kill()
  tunnels.delete(id)
}

async function connectionById(id: unknown) {
  const c = (await load()).find(x => x.id === id)
  if (!c) throw new Error("No such connection")
  return c
}

const isSslRefused = (err: unknown) => /ssl|tls|certificate/i.test(String((err as Error)?.message ?? err))

// A client for the connection: through its tunnel when it has one; with TLS
// when the server takes it (prefer), must (require) or never (disable).
// A test (a connection not kept yet) brings its own password and keeps no client.
async function clientOf(c: Connection, test?: { password: string }): Promise<SQL> {
  const known = clients.get(c.id)
  if (known && !test) return known
  const port = c.tunnel ? await tunnelOf(c as Connection & { tunnel: Tunnel }) : c.port
  const base = { hostname: c.tunnel ? "127.0.0.1" : c.host, port, database: c.database, username: c.user, password: test ? test.password : await passwordOf(c.id), max: 4, idleTimeout: 120, connectionTimeout: 15 }
  const tries = c.ssl === "disable" ? [false] : c.ssl === "require" ? [true] : [true, false]
  let last: unknown
  for (const tls of tries) {
    const client = new SQL({ ...base, tls: tls ? { rejectUnauthorized: false } : false })
    try {
      await client.unsafe("select 1")
      if (!test) clients.set(c.id, client)
      return client
    } catch (err) {
      last = err
      await client.close().catch(() => {})
      if (!isSslRefused(err)) break
    }
  }
  throw last
}

/** Whether a connection, as typed (not kept yet), reaches its database: its server's version. */
export async function testConnection(input: any, password: unknown) {
  const c = connectionOf(input, `test-${crypto.randomUUID().slice(0, 8)}`)
  const pass = typeof password === "string" && password ? password : input?.id ? await passwordOf(String(input.id)) : ""
  try {
    const client = await clientOf(c, { password: pass })
    const [{ version }] = await client.unsafe("select version() as version")
    await client.close()
    return { version: String(version).split(",")[0] }
  } finally {
    await close(c.id)
  }
}

// ---------- queries ----------

type Ran = { text: string; at: number; ms: number; rows: number; error?: string }
async function remember(id: string, ran: Ran) {
  const all = ((await readJson(HISTORY).catch(() => null)) as Record<string, Ran[]> | null) ?? {}
  all[id] = [ran, ...(all[id] ?? []).filter(r => r.text !== ran.text)].slice(0, HISTORY_KEPT)
  await writeJsonAtomic(HISTORY, all)
}
export async function history(id: unknown) {
  const all = ((await readJson(HISTORY).catch(() => null)) as Record<string, Ran[]> | null) ?? {}
  return typeof id === "string" ? (all[id] ?? []) : []
}

// One result set, as the page shows it.
function resultOf(set: any, isLimited: boolean): Omit<Result, "ms" | "statements"> {
  const cols: { name: string; type: number }[] = set?.columns ?? []
  const all: unknown[][] = Array.from(set ?? [])
  const isTruncated = isLimited && all.length > ROWS
  const rows = (isTruncated ? all.slice(0, ROWS) : all).map(r => r.map((v, i) => cellOf(v, cols[i]?.type ?? 25)))
  return { columns: cols.map(c => ({ name: c.name, type: typeName(c.type) })), rows, count: Number(set?.count ?? rows.length), command: String(set?.command ?? ""), isTruncated }
}

/**
 * A query on a connection: read-only unless it may write, 60 s at most, its rows (1000 at most when it has no limit).
 * One that would change data on a connection that may write runs only once you are sure; until then, what it changes.
 */
export async function runQuery(id: unknown, text: unknown, isSure = false): Promise<Result | { confirm: Confirm }> {
  const c = await connectionById(id)
  const query = String(text ?? "").trim()
  if (!query) throw new Error("Write a query first")
  const confirm = writesOf(query)
  if (c.canWrite && !isSure && confirm.writes.length) return { confirm }
  if (running.has(c.id)) throw new Error("A query is running on this connection: wait for it, or cancel it")
  const client = await clientOf(c)
  const conn = await client.reserve()
  const started = performance.now()
  try {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid")
    running.set(c.id, Number(pid))
    await conn.unsafe(c.canWrite ? "BEGIN" : "BEGIN READ ONLY")
    await conn.unsafe(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`)
    const { text: sent, isLimited } = withLimit(query, ROWS)
    const res: any = await conn.unsafe(sent).values()
    await conn.unsafe(c.canWrite ? "COMMIT" : "ROLLBACK")
    // Several statements: one result set each; the last one shows.
    const sets = res?.columns ? [res] : Array.from(res as any[])
    const ms = Math.round(performance.now() - started)
    const out = { ...resultOf(sets.at(-1), isLimited), ms, statements: sets.length }
    void remember(c.id, { text: query, at: Date.now(), ms, rows: out.count })
    return out
  } catch (err) {
    await conn.unsafe("ROLLBACK").catch(() => {})
    void remember(c.id, { text: query, at: Date.now(), ms: Math.round(performance.now() - started), rows: 0, error: (err as Error).message })
    throw err
  } finally {
    running.delete(c.id)
    conn.release()
  }
}

/** The query running on a connection, stopped by Postgres (from another of its connections). */
export async function cancelQuery(id: unknown) {
  const c = await connectionById(id)
  const pid = running.get(c.id)
  if (!pid) return false
  await (await clientOf(c)).unsafe(`select pg_cancel_backend(${pid})`)
  return true
}

// ---------- the schema ----------

const schemas = new Map<string, { at: number; tree: SchemaTree }>()

/** The schemas of a connection, their tables and views, and their columns (Postgres's own schemas left out). */
export async function schemaOf(id: unknown, isFresh = false): Promise<SchemaTree> {
  const c = await connectionById(id)
  const kept = schemas.get(c.id)
  if (kept && !isFresh && Date.now() - kept.at < SCHEMA_MS) return kept.tree
  // From the catalog: materialized views too, partitions left out, and each one's comment (dbt's descriptions, when it keeps them).
  const rows: any[] = await (await clientOf(c)).unsafe(`
    select n.nspname as s, r.relname as t, r.relkind as k, a.attname as col, format_type(a.atttypid, a.atttypmod) as type,
      obj_description(r.oid, 'pg_class') as tc, col_description(r.oid, a.attnum) as cc
    from pg_class r
    join pg_namespace n on n.oid = r.relnamespace
    join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    where r.relkind in ('r', 'v', 'm', 'p', 'f') and not r.relispartition
      and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
      and has_schema_privilege(n.oid, 'USAGE')
    order by n.nspname, r.relname, a.attnum`)
  const tree: SchemaTree = []
  for (const r of rows) {
    if (tree.at(-1)?.name !== r.s) tree.push({ name: r.s, tables: [] })
    const schema = tree.at(-1)!
    if (schema.tables.at(-1)?.name !== r.t) schema.tables.push({ name: r.t, kind: r.k === "v" || r.k === "m" ? "view" : "table", ...(r.tc ? { comment: r.tc } : {}), columns: [] })
    schema.tables.at(-1)!.columns.push({ name: r.col, type: r.type, ...(r.cc ? { comment: r.cc } : {}) })
  }
  schemas.set(c.id, { at: Date.now(), tree })
  return tree
}

// ---------- the queries you save ----------

const savedAll = async () => ((await readJson(SAVED).catch(() => null)) as Saved[] | null) ?? []

/** The queries saved for a connection, the last one changed first. */
export async function savedQueries(connectionId: unknown) {
  return (await savedAll()).filter(q => q.connectionId === connectionId).sort((a, b) => b.at - a.at)
}

/** A query saved (new, or changed when it brings the id of one saved). */
export async function saveQuery(input: any): Promise<Saved> {
  const c = await connectionById(input?.connectionId)
  const name = String(input?.name ?? "").trim().slice(0, 80)
  const text = String(input?.text ?? "")
  if (!name) throw new Error("Give the query a name")
  if (!text.trim()) throw new Error("The query is empty")
  const all = await savedAll()
  const id = typeof input?.id === "string" && all.some(q => q.id === input.id) ? input.id : crypto.randomUUID().slice(0, 12)
  const q: Saved = { id, connectionId: c.id, name, text, at: Date.now() }
  await writeJsonAtomic(SAVED, [...all.filter(x => x.id !== id), q], { pretty: true })
  return q
}

export async function deleteQuery(id: unknown) {
  await writeJsonAtomic(SAVED, (await savedAll()).filter(q => q.id !== id), { pretty: true })
}

/** The connection, for Claude's question (lib/sql-ask.ts). */
export const connectionFor = connectionById
