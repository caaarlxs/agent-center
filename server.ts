// Agent Center: a local board of every Claude Code session and what it waits for.
//
// Sources:
//   ~/.claude/session-inbox/<id>.json  automatic state, written only by the hook
//                                      hooks/session-inbox.py (lib/sessions.ts)
//   data/board.json                    the person's own state (pins, parks, done,
//                                      canvas), written only here (lib/board.ts)
//   Claude desktop session records     titles, archived, starred (read-only, lib/desktop.ts)
//   ~/.claude/projects/*.jsonl         conversations (lib/transcript.ts, lib/search.ts)
//   ~/.claude/agent-center             messages and answers to sessions, delivered by
//                                      the bridge mod in bridge/ (lib/bridge.ts)
//   ~/organizer                        tasks, optional (lib/organizer.ts, lib/task-links.ts)
//
// The routes are in routes/; this file guards them, serves the page and starts
// the background work. Run: bun run server.ts (./install.sh puts it under launchd).

import { manifest } from "./lib/app-icon"
import { watch } from "node:fs"
import { mkdir } from "node:fs/promises"
import { resolve, sep } from "node:path"
import { loadBoard } from "./lib/board"
import { activate } from "./lib/client"
import { HOSTS, ORIGINS, PORT, SESSIONS_DIR, WEB_DIST } from "./lib/config"
import { json } from "./lib/http"
import { refreshSoon, startLive } from "./lib/live"
import { monacoFile } from "./lib/monaco"
import { stopAllCommands } from "./lib/commands"
import { stopAll as stopRuns } from "./lib/runner"
import { MAX_UPLOAD_BYTES } from "./lib/uploads"
import { deliverHere } from "./lib/deliver"
import { startReaping } from "./lib/terminal"
import { startWaking } from "./lib/wake"
import { startPipelinePoll } from "./lib/pipeline"
import { startJobsWatch } from "./lib/jobs"
import { handleRead } from "./routes/read"
import { socketData, sshSocket } from "./lib/ssh"
import { finishAuth } from "./lib/google"
import { handleSession } from "./routes/session"
import { handleUpload, handleWrite } from "./routes/write"

const forbidden = () => json({ error: "forbidden" }, 403)

// Who may call. The server listens on 127.0.0.1 only; on top of that:
// - Host must be this server's own name, so a page on another name that
//   resolves here (DNS rebinding) reads nothing.
// - On the API, a request another site starts (Origin, Sec-Fetch-Site) is
//   refused, and anything that changes state needs the x-agent-center header,
//   which a page on another site cannot add without a preflight never answered.
function isAllowed(req: Request, path: string) {
  if (!HOSTS.has(req.headers.get("host") ?? "")) return false
  if (!path.startsWith("/api/")) return true
  const origin = req.headers.get("origin")
  if (origin && !ORIGINS.has(origin)) return false
  const site = req.headers.get("sec-fetch-site")
  if (site && site !== "same-origin" && site !== "none") return false
  return req.method === "GET" || req.headers.get("x-agent-center") === "1"
}

async function route(req: Request, server: Bun.Server): Promise<Response | undefined> {
  const url = new URL(req.url)
  const path = url.pathname
  if (!isAllowed(req, path)) return forbidden()

  // SSH Center's terminal (lib/ssh.ts): a WebSocket to an ssh of a favorite.
  // A browser always sends Origin on one, so another site cannot open it.
  if (path === "/api/ssh/socket") {
    if (!req.headers.get("origin")) return forbidden()
    const data = await socketData(url)
    if (!data) return json({ error: "not a favorite" }, 404)
    return server.upgrade(req, { data }) ? undefined : json({ error: "a WebSocket only" }, 400)
  }

  if (path.startsWith("/api/")) {
    if (req.method === "GET") return (await handleRead(url)) ?? json({ error: "not found" }, 404)
    if (req.method !== "POST") return json({ error: "method not allowed" }, 405)
    const raw = await handleUpload(req, path)
    if (raw) return raw
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const global = await handleWrite(path, body)
    if (global) return global
    const session = path.match(/^\/api\/sessions\/([\w-]+)\/(\w+)$/)
    return session ? handleSession(session[1]!, session[2]!, body) : json({ error: "not found" }, 404)
  }

  // Google's sign-in comes back here (lib/google.ts), from Google's own site.
  if (path === "/google/callback") {
    let message = ""
    try {
      await finishAuth(url)
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
    }
    const page = message
      ? `<p style="color:#c2410c">Could not connect Google: ${message.replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`)}</p><p><a href="/">Back to the board</a></p>`
      : `<p>Google is connected. Back to the board…</p><script>try{localStorage.setItem("ac.view",JSON.stringify("mail"))}catch(e){}location.replace("/")</script>`
    return new Response(`<!doctype html><meta charset="utf-8"><title>Agent Center</title><body style="font:14px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0">${page}`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
  }

  // The code editor, downloaded on first use (lib/monaco.ts).
  if (path.startsWith("/vendor/monaco/")) {
    const asset = await monacoFile(path.slice("/vendor/monaco".length))
    return asset ? new Response(asset, { headers: { "cache-control": "max-age=86400" } }) : new Response("Not found", { status: 404 })
  }

  // The manifest names the icon chosen in Settings (lib/app-icon.ts).
  if (path === "/manifest.webmanifest") {
    const body = await manifest()
    if (body) return new Response(JSON.stringify(body), { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } })
  }

  // The page: the web app (web/, built into web/dist). Its files have hashed
  // names: kept; any other path is one of its own routes, answered with its
  // index. /next was its address while it replaced the classic page.
  if (path === "/next" || path.startsWith("/next/")) return Response.redirect(`${url.origin}${path.slice("/next".length) || "/"}${url.search}`, 302)
  const rel = decodeURIComponent(path)
  const file = resolve(WEB_DIST, `.${rel}`)
  if (!file.startsWith(WEB_DIST + sep) && file !== WEB_DIST) return new Response("Not found", { status: 404 })
  const asset = Bun.file(file)
  if (rel !== "/" && (await asset.exists()))
    return new Response(asset, { headers: { "cache-control": rel.startsWith("/assets/") ? "max-age=31536000, immutable" : "no-cache" } })
  if (/\.\w+$/.test(rel) && rel !== "/index.html") return new Response("Not found", { status: 404 })
  const index = Bun.file(resolve(WEB_DIST, "index.html"))
  if (await index.exists()) return new Response(index, { headers: { "cache-control": "no-cache" } })
  return new Response(BUILDING_PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } })
}

// Before the page is built (a fresh clone, or the pull that brought it): a
// page that builds it with Update and reloads when it is ready.
const BUILDING_PAGE = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>Agent Center</title>
<body style="font:14px/1.5 -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0">
<div style="max-width:420px;text-align:center"><b>Agent Center is building its page</b><p id="m">This takes about a minute the first time.</p></div>
<script>
fetch("/api/update",{method:"POST",headers:{"x-agent-center":"1","content-type":"application/json"},body:"{}"})
  .then(r=>r.json()).then(r=>{if(r.error)throw new Error(r.error);setTimeout(()=>location.reload(),r.isRestarting?2500:300)})
  .catch(e=>{document.getElementById("m").textContent="Could not build it: "+e.message+". In a terminal, in the Agent Center folder: ./install.sh"})
</script>`

await loadBoard()
await mkdir(SESSIONS_DIR, { recursive: true })
watch(SESSIONS_DIR, refreshSoon)
startLive()
startWaking(activate, deliverHere)
startReaping()
startPipelinePoll()
startJobsWatch()

Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0, // the SSE stream stays open
  maxRequestBodySize: MAX_UPLOAD_BYTES + 1024 * 1024, // a file sent from the board
  fetch: route,
  websocket: sshSocket as never,
  error(err) {
    console.error(err)
    return json({ error: "internal error" }, 500)
  },
})

// Going down (launchd stop, Ctrl-C): the projects started with "Run" and the
// commands started with "▶" go too.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => void Promise.all([stopRuns(), stopAllCommands()]).finally(() => process.exit(0)))

console.log(`agent-center on http://localhost:${PORT}`)
