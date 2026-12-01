// The SQL section's data (lib/sql.ts on the server): the connections, the
// one open, the tabs of each (kept in this browser), the queries saved, and
// the calls.
import { get, post } from "@/lib/api"
import { createStore, persistedStore } from "@/lib/store"
import type { Col } from "./grid"
import type { Tabs } from "./tabs"

export type SslMode = "prefer" | "require" | "disable"
export type Tunnel = { via: string; host: string; port: number }
export type Connection = { id: string; name: string; host: string; port: number; database: string; user: string; ssl: SslMode; tunnel: Tunnel | null; canWrite: boolean; context?: string | null; hasPassword?: boolean }
export type Schema = { name: string; tables: { name: string; kind: "table" | "view"; comment?: string; columns: (Col & { comment?: string })[] }[] }
export type Result = { columns: Col[]; rows: unknown[][]; count: number; command: string; ms: number; isTruncated: boolean; statements: number }
// A query that would change data, held until you are sure: what it changes.
export type Confirm = { writes: string[]; everyRow: string[] }
export type Saved = { id: string; connectionId: string; name: string; text: string; at: number }
export type Ran = { text: string; at: number; ms: number; rows: number; error?: string }

export const connections = createStore<Connection[] | null>(null)
export const openId = persistedStore<string | null>("sqlConnection", null)
// What you wrote before tabs, read once into each connection's first tab.
export const drafts = persistedStore<Record<string, string>>("sqlDrafts", {})
// The tabs of each connection, kept as you type.
export const tabsBy = persistedStore<Record<string, Tabs>>("sqlTabs", {})
// The queries saved for the connection open.
export const saved = createStore<Saved[]>([])

export const loadConnections = () =>
  get<{ connections: Connection[] }>("/api/sql/connections").then(r => {
    connections.set(r.connections)
    if (!r.connections.some(c => c.id === openId.get())) openId.set(r.connections[0]?.id ?? null)
    return r.connections
  })

export const loadSchema = (id: string, isFresh = false) => get<{ schemas: Schema[] }>(`/api/sql/schema?id=${encodeURIComponent(id)}${isFresh ? "&fresh=1" : ""}`).then(r => r.schemas)
export const loadHistory = (id: string) => get<{ history: Ran[] }>(`/api/sql/history?id=${encodeURIComponent(id)}`).then(r => r.history)
export const runQuery = (id: string, text: string, isSure = false) => post<Result | { confirm: Confirm }>("/api/sql/query", { id, text, isSure })
export const loadSaved = (id: string) => get<{ saved: Saved[] }>(`/api/sql/saved?id=${encodeURIComponent(id)}`).then(r => (saved.set(r.saved), r.saved))
export const keepQuery = (query: Partial<Saved>) => post<{ query: Saved }>("/api/sql/keep", { query }).then(async r => (await loadSaved(r.query.connectionId), r.query))
export const forgetQuery = (q: Saved) => post("/api/sql/forget", { id: q.id }).then(() => loadSaved(q.connectionId))
export const askSql = (id: string, question: string, current: string) => post<{ sql: string; note: string }>("/api/sql/ask", { id, question, current })
export const cancelQuery = (id: string) => post<{ cancelled: boolean }>("/api/sql/cancel", { id })
export const testConnection = (connection: Partial<Connection>, password: string) => post<{ version: string }>("/api/sql/test", { connection, password })
export const saveConnection = (connection: Partial<Connection>, password: string) => post<{ connection: Connection }>("/api/sql/save", { connection, password }).then(async r => (await loadConnections(), r.connection))
export const deleteConnection = (id: string) => post("/api/sql/delete", { id }).then(loadConnections)
