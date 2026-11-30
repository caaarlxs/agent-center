// SSH Center's open terminals: one per favorite, kept while you go to other
// views, so a connection does not drop when you look at the board. Each is an
// xterm.js terminal speaking to /api/ssh/socket (lib/ssh.ts on the server).
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"
import { createStore } from "@/lib/store"

export type ConnState = "connecting" | "open" | "closed"
export type Conn = { id: string; term: Terminal; fit: FitAddon; el: HTMLDivElement; ws: WebSocket | null; state: ConnState }

const conns = new Map<string, Conn>()
// What the view draws: the open ones in order, and each one's state.
export const openConns = createStore<{ id: string; state: ConnState }[]>([])
export const activeConn = createStore<string | null>(null)

const publish = () => openConns.set([...conns.values()].map(c => ({ id: c.id, state: c.state })))
export const connOf = (id: string) => conns.get(id)

const THEME = {
  background: "#16161a",
  foreground: "#e6e6ea",
  cursor: "#e6e6ea",
  selectionBackground: "#3a3d4a",
  black: "#1d1d20", red: "#ff6b6b", green: "#5ad18b", yellow: "#f2c94c", blue: "#6ea8ff", magenta: "#c38bff", cyan: "#5ccfe6", white: "#d0d0d6",
  brightBlack: "#6b6b75", brightRed: "#ff8787", brightGreen: "#7ee2a4", brightYellow: "#ffd970", brightBlue: "#8fbcff", brightMagenta: "#d4a8ff", brightCyan: "#82dcef", brightWhite: "#ffffff",
}

function dial(c: Conn) {
  c.state = "connecting"
  publish()
  const proto = location.protocol === "https:" ? "wss" : "ws"
  const size = c.term.cols && c.term.rows ? `&cols=${c.term.cols}&rows=${c.term.rows}` : ""
  const ws = new WebSocket(`${proto}://${location.host}/api/ssh/socket?id=${encodeURIComponent(c.id)}${size}`)
  ws.binaryType = "arraybuffer"
  c.ws = ws
  ws.onopen = () => {
    c.state = "open"
    publish()
    sendSize(c)
  }
  ws.onmessage = e => {
    if (typeof e.data === "string") {
      try {
        const m = JSON.parse(e.data)
        if ("exit" in m) c.term.write(`\r\n\x1b[2m[ssh ended${m.exit ? ` with code ${m.exit}` : ""}]\x1b[0m\r\n`)
      } catch {}
      return
    }
    c.term.write(new Uint8Array(e.data as ArrayBuffer))
  }
  ws.onclose = () => {
    if (c.ws !== ws) return
    c.ws = null
    if (c.state === "open") c.term.write("\r\n\x1b[2m[disconnected · Reconnect to connect again]\x1b[0m\r\n")
    else c.term.write("\r\n\x1b[31m[could not connect]\x1b[0m\r\n")
    c.state = "closed"
    publish()
  }
}

const enc = new TextEncoder()
function sendSize(c: Conn) {
  if (c.ws?.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify({ resize: { cols: c.term.cols, rows: c.term.rows } }))
}

/** Opens (or shows) the terminal of favorite `id`. */
export function connect(id: string) {
  let c = conns.get(id)
  if (!c) {
    const el = document.createElement("div")
    el.className = "h-full w-full"
    const term = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 10000,
      macOptionIsMeta: true,
      allowProposedApi: false,
      theme: THEME,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    c = { id, term, fit, el, ws: null, state: "connecting" }
    const conn = c
    term.onData(d => conn.ws?.readyState === WebSocket.OPEN && conn.ws.send(enc.encode(d)))
    term.onBinary(d => conn.ws?.readyState === WebSocket.OPEN && conn.ws.send(Uint8Array.from(d, ch => ch.charCodeAt(0))))
    term.onResize(() => sendSize(conn))
    conns.set(id, c)
    activeConn.set(id)
    publish()
    return c // dialed once the view has drawn it and knows its size (show)
  }
  if (c.state === "closed") {
    c.term.reset()
    dial(c)
  }
  activeConn.set(id)
  return c
}

/** Puts the terminal into `host`, sizes it, and dials it the first time. */
export function show(c: Conn, host: HTMLElement) {
  if (c.el.parentElement !== host) {
    host.replaceChildren(c.el)
    if (!c.term.element) c.term.open(c.el)
  }
  try {
    c.fit.fit()
  } catch {}
  if (!c.ws && c.state === "connecting") dial(c)
  c.term.focus()
}

export function refit(id: string | null) {
  const c = id ? conns.get(id) : undefined
  if (!c?.term.element) return
  try {
    c.fit.fit()
  } catch {}
}

/** Ends the connection and closes its terminal. */
export function disconnect(id: string) {
  const c = conns.get(id)
  if (!c) return
  const ws = c.ws
  c.ws = null
  ws?.close()
  c.term.dispose()
  c.el.remove()
  conns.delete(id)
  if (activeConn.get() === id) activeConn.set(conns.keys().next().value ?? null)
  publish()
}
