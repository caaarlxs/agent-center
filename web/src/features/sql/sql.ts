// The SQL section's data (lib/sql.ts on the server): the connections, the
// one open, what you wrote for each (kept in this browser), and the calls.
import { get, post } from "@/lib/api"
import { createStore, persistedStore } from "@/lib/store"
import type { Col } from "./grid"

export type SslMode = "prefer" | "require" | "disable"
export type Tunnel = { via: string; host: string; port: number }
export type Connection = { id: string; name: string; host: string; port: number; database: string; user: string; ssl: SslMode; tunnel: Tunnel | null; canWrite: boolean; hasPassword?: boolean }
export type Schema = { name: string; tables: { name: string; kind: "table" | "view"; columns: Col[] }[] }
export type Result = { columns: Col[]; rows: unknown[][]; count: number; command: string; ms: number; isTruncated: boolean; statements: number }
export type Ran = { text: string; at: number; ms: number; rows: number; error?: string }

export const connections = createStore<Connection[] | null>(null)
export const openId = persistedStore<string | null>("sqlConnection", null)
// What you wrote for each connection, kept as you type.
export const drafts = persistedStore<Record<string, string>>("sqlDrafts", {})

export const loadConnections = () =>
  get<{ connections: Connection[] }>("/api/sql/connections").then(r => {
    connections.set(r.connections)
    if (!r.connections.some(c => c.id === openId.get())) openId.set(r.connections[0]?.id ?? null)
    return r.connections
  })

export const loadSchema = (id: string, isFresh = false) => get<{ schemas: Schema[] }>(`/api/sql/schema?id=${encodeURIComponent(id)}${isFresh ? "&fresh=1" : ""}`).then(r => r.schemas)
export const loadHistory = (id: string) => get<{ history: Ran[] }>(`/api/sql/history?id=${encodeURIComponent(id)}`).then(r => r.history)
export const runQuery = (id: string, text: string) => post<Result>("/api/sql/query", { id, text })
export const cancelQuery = (id: string) => post<{ cancelled: boolean }>("/api/sql/cancel", { id })
export const testConnection = (connection: Partial<Connection>, password: string) => post<{ version: string }>("/api/sql/test", { connection, password })
export const saveConnection = (connection: Partial<Connection>, password: string) => post<{ connection: Connection }>("/api/sql/save", { connection, password }).then(async r => (await loadConnections(), r.connection))
export const deleteConnection = (id: string) => post("/api/sql/delete", { id }).then(loadConnections)
