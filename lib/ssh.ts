// SSH Center: the machines you connect to with ssh, saved as favorites, and a
// terminal on each one in the page itself. The page speaks to a WebSocket
// (/api/ssh/socket?id=<favorite>); behind it `ssh` runs in a pseudo-terminal
// (Bun's), so it asks for passwords, draws full-screen programs and resizes
// as a Terminal window would. Your ~/.ssh (config, keys, known_hosts) applies
// as it does in a terminal: the board never sees or keeps a password.
//
// Only a saved favorite can be connected to, by its id: the socket never runs
// a command the page sends, only types into the ssh it started.

import { join } from "node:path"
import type { ServerWebSocket } from "bun"
import { DATA_DIR } from "./config"
import { readJson, writeJsonAtomic } from "./files"

const FILE = join(DATA_DIR, "ssh.json")

export type SshFavorite = { id: string; name: string; target: string; port?: number }

// user@host, host, or a Host alias of ~/.ssh/config: nothing ssh would read as an option.
const TARGET = /^(?:[A-Za-z0-9._-]+@)?(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])$/
export const isTarget = (t: string) => TARGET.test(t) && !t.startsWith("-")

let cache: SshFavorite[] | null = null

export async function favorites(): Promise<SshFavorite[]> {
  if (cache) return cache
  try {
    const raw = await readJson(FILE)
    cache = Array.isArray(raw?.favorites) ? raw.favorites.filter((f: SshFavorite) => f && typeof f.id === "string" && isTarget(f.target)) : []
  } catch {
    cache = []
  }
  return cache!
}

async function save(list: SshFavorite[]) {
  cache = list
  await writeJsonAtomic(FILE, { favorites: list }, { pretty: true })
}

export async function saveFavorite(input: { id?: unknown; name?: unknown; target?: unknown; port?: unknown }): Promise<SshFavorite> {
  const target = String(input.target ?? "").trim()
  if (!isTarget(target)) throw new Error("Write it as user@host (or a Host of your ~/.ssh/config)")
  const port = input.port === undefined || input.port === null || input.port === "" ? undefined : Number(input.port)
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error("The port is a number from 1 to 65535")
  const name = String(input.name ?? "").trim().slice(0, 80) || target
  const list = [...(await favorites())]
  const id = typeof input.id === "string" && list.some(f => f.id === input.id) ? input.id : crypto.randomUUID().slice(0, 8)
  const fav: SshFavorite = { id, name, target, ...(port && port !== 22 ? { port } : {}) }
  const at = list.findIndex(f => f.id === id)
  if (at >= 0) list[at] = fav
  else list.push(fav)
  await save(list)
  return fav
}

export async function removeFavorite(id: unknown) {
  await save((await favorites()).filter(f => f.id !== id))
}

// ---------- The terminals ----------

// Bun's pseudo-terminal (Bun.spawn's `terminal`), newer than the bun-types installed.
type Pty = { write(data: string | Uint8Array): void; resize(cols: number, rows: number): void }
type PtyProc = { terminal?: Pty; exited: Promise<number>; kill(): void }
const spawnPty = (cmd: string[], opts: { env: Record<string, string | undefined>; terminal: { cols: number; rows: number; data(t: Pty, bytes: Uint8Array): void } }) =>
  (Bun.spawn as unknown as (cmd: string[], opts: unknown) => PtyProc)(cmd, opts)

const sizeOf = (v: string | null, min: number, max: number, dflt: number) => {
  const n = Number(v)
  return Number.isInteger(n) && n >= min && n <= max ? n : dflt
}

// The WebSocket's data, when `id` is a favorite; null otherwise.
export async function socketData(url: URL) {
  const id = url.searchParams.get("id") ?? ""
  if (!(await favorites()).some(f => f.id === id)) return null
  return { id, cols: sizeOf(url.searchParams.get("cols"), 10, 500, 100), rows: sizeOf(url.searchParams.get("rows"), 5, 200, 30) }
}

type Data = { id: string; cols: number; rows: number; proc?: PtyProc }

export const sshSocket = {
  // A page that went without a word (sleep, a dropped network) stops answering
  // Bun's pings: its socket closes, and its ssh with it.
  idleTimeout: 120,
  async open(ws: ServerWebSocket<Data>) {
    const fav = (await favorites()).find(f => f.id === ws.data.id)
    if (!fav) return ws.close(1008, "not a favorite")
    if (ws.readyState !== 1) return // gone before it started
    const args = ["ssh", "-o", "ServerAliveInterval=30", ...(fav.port ? ["-p", String(fav.port)] : []), "--", fav.target]
    const proc = spawnPty(args, {
      env: { ...process.env, TERM: "xterm-256color", LANG: process.env.LANG || "en_US.UTF-8" },
      terminal: {
        cols: ws.data.cols,
        rows: ws.data.rows,
        data(_t, bytes) {
          if (ws.readyState === 1) ws.sendBinary(bytes)
          else proc.kill() // the page is gone: the ssh goes too
        },
      },
    })
    ws.data.proc = proc
    console.log(`ssh: started ${fav.target}`)
    proc.exited.then(code => {
      if (ws.readyState !== 1) return
      ws.send(JSON.stringify({ exit: code }))
      ws.close(1000, "ssh ended")
    })
  },
  // Text: a control message (resize); binary: keys typed.
  message(ws: ServerWebSocket<Data>, msg: string | Buffer) {
    const term = ws.data.proc?.terminal
    if (!term) return
    if (typeof msg === "string") {
      try {
        const m = JSON.parse(msg)
        if (m.resize) term.resize(sizeOf(String(m.resize.cols), 10, 500, ws.data.cols), sizeOf(String(m.resize.rows), 5, 200, ws.data.rows))
        else if (typeof m.input === "string") term.write(m.input)
      } catch {}
      return
    }
    term.write(msg)
  },
  close(ws: ServerWebSocket<Data>) {
    ws.data.proc?.kill()
  },
}
