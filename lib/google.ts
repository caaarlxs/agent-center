// Google: your Gmail and Calendar in the board (the Mail and Calendar views).
// The board signs in to Google on its own, with an OAuth client you create
// once in Google Cloud (Settings › Google says how): its id in the settings,
// its secret and the refresh token Google gives in the macOS keychain, never
// in a file. Each call asks Google with a short-lived access token kept in
// memory.
//
// It reads your mail and calendar, and acts only when you press a button on
// the board: archive, mark read, move to the trash, reply or write, answer an
// invitation, create or delete an event.

import { PORT, settings } from "./config"
import { exec } from "./proc"
import { saveSettings } from "./setup"

const KEYCHAIN = "agent-center.google"
// Outside /api: Google sends you back from its own site, which the API refuses (server.ts).
export const REDIRECT = `http://localhost:${PORT}/google/callback`
const SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.modify", // read, label, archive, trash, send
  "https://www.googleapis.com/auth/calendar.events", // read, answer, create, delete events
]

// ---------- the keychain ----------

const quote = (s: string) => `"${s.replace(/(["\\])/g, "\\$1")}"`
async function keep(account: string, secret: string) {
  // Through stdin, so the secret never shows in the list of running commands.
  const { code } = await exec(["security", "-i"], { input: `add-generic-password -U -s ${quote(KEYCHAIN)} -a ${quote(account)} -w ${quote(secret)}\n` })
  if (code !== 0) throw new Error("Could not keep it in the keychain")
}
async function secretOf(account: string): Promise<string | null> {
  const { code, stdout } = await exec(["security", "find-generic-password", "-s", KEYCHAIN, "-a", account, "-w"])
  return code === 0 ? stdout.trim() : null
}
const forget = (account: string) => exec(["security", "delete-generic-password", "-s", KEYCHAIN, "-a", account])

// ---------- the connection ----------

export type GoogleState = { configured: boolean; connected: boolean; email: string | null; clientId: string | null; redirect: string }

let connected: boolean | null = null
export async function googleState(): Promise<GoogleState> {
  const g = settings.google
  if (connected === null) connected = !!(g && (await secretOf("refresh")))
  return { configured: !!g?.clientId, connected: !!g?.clientId && connected, email: g?.email ?? null, clientId: g?.clientId ?? null, redirect: REDIRECT }
}

/** Keeps the OAuth client: its id in the settings, its secret in the keychain. */
export async function setupGoogle(input: { clientId?: unknown; clientSecret?: unknown }) {
  const clientId = String(input.clientId ?? "").trim()
  const clientSecret = String(input.clientSecret ?? "").trim()
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("The client ID ends in .apps.googleusercontent.com")
  if (!clientSecret && !(await secretOf("client"))) throw new Error("Paste the client secret too")
  if (clientSecret) await keep("client", clientSecret)
  if (settings.google?.clientId !== clientId) {
    await forget("refresh")
    connected = false
  }
  await saveSettings({ google: { clientId, email: settings.google?.clientId === clientId ? settings.google.email : undefined } })
  return googleState()
}

export async function disconnectGoogle() {
  const refresh = await secretOf("refresh")
  if (refresh) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST" }).catch(() => {})
  await forget("refresh")
  await forget("client")
  await saveSettings({ google: undefined })
  connected = false
  access = null
}

// The sign-in: Google's page, then back to /google/callback with a code.
const pending = new Map<string, { verifier: string; at: number }>()
const b64url = (buf: ArrayBuffer | Uint8Array) => Buffer.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf)).toString("base64url")

export async function authUrl() {
  const clientId = settings.google?.clientId
  if (!clientId) throw new Error("Set Google up in Settings first")
  const state = crypto.randomUUID()
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
  for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60_000) pending.delete(k)
  pending.set(state, { verifier, at: Date.now() })
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(settings.google?.email ? { login_hint: settings.google.email } : {}),
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}

async function tokenCall(body: Record<string, string>) {
  const clientId = settings.google?.clientId
  const secret = await secretOf("client")
  if (!clientId || !secret) throw new Error("Set Google up in Settings first")
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: secret, ...body }),
    signal: AbortSignal.timeout(15_000),
  })
  const json: any = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error_description || json.error || `Google answered ${res.status}`)
  return json as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string }
}

/** Google's answer to the sign-in: the code is changed for tokens, kept. */
export async function finishAuth(url: URL) {
  const error = url.searchParams.get("error")
  if (error) throw new Error(error === "access_denied" ? "You did not allow it" : error)
  const state = url.searchParams.get("state") ?? ""
  const code = url.searchParams.get("code") ?? ""
  const p = pending.get(state)
  if (!p || !code) throw new Error("This sign-in expired: start it again from the board")
  pending.delete(state)
  const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: p.verifier })
  if (!t.refresh_token) throw new Error("Google gave no refresh token: remove the board's access at myaccount.google.com/permissions and connect again")
  await keep("refresh", t.refresh_token)
  access = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 }
  connected = true
  let email: string | undefined
  try {
    email = JSON.parse(Buffer.from(t.id_token!.split(".")[1]!, "base64url").toString("utf8")).email
  } catch {}
  await saveSettings({ google: { clientId: settings.google!.clientId, email } })
}

let access: { token: string; until: number } | null = null
async function accessToken() {
  if (access && access.until > Date.now()) return access.token
  const refresh = await secretOf("refresh")
  if (!refresh) throw new Error("Connect Google in Settings")
  try {
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: refresh })
    access = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 }
    return access.token
  } catch (err) {
    if (/invalid_grant|expired|revoked/i.test(String(err))) {
      connected = false
      await forget("refresh")
      throw new Error("Google's access expired: connect again in Settings")
    }
    throw err
  }
}

async function api(url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status === 204) return null
  const json: any = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.error?.message || `Google answered ${res.status}`)
  return json
}

// ---------- Gmail ----------

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
const headerOf = (headers: { name: string; value: string }[] | undefined, name: string) => headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value ?? ""

export type ThreadRow = { id: string; subject: string; from: string; snippet: string; date: number; isUnread: boolean; isStarred: boolean; count: number; hasAttachment: boolean; labels: string[] }

const FOLDERS: Record<string, { labelIds?: string; q?: string }> = {
  inbox: { labelIds: "INBOX" },
  unread: { labelIds: "INBOX", q: "is:unread" },
  starred: { labelIds: "STARRED" },
  sent: { labelIds: "SENT" },
  all: {},
}

// Gmail counts what each user asks for per minute (a thread read costs 10 of
// 15,000): a thread is asked for again only when it changed (its historyId,
// which the list gives for free), the same list asked twice at once is asked
// once, and no more than a few threads are asked for at a time.
const CACHE_MAX = 600
const rowCache = new Map<string, { historyId: string; row: ThreadRow }>()
const fullCache = new Map<string, { historyId: string; value: Awaited<ReturnType<typeof readThread>> }>()
const latestHistory = new Map<string, string>() // a thread's historyId, as the last list said
const trim = <K, V>(m: Map<K, V>) => {
  while (m.size > CACHE_MAX) m.delete(m.keys().next().value as K)
}
const forgetThread = (id: string) => (rowCache.delete(id), fullCache.delete(id), latestHistory.delete(id))

async function inBatches<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!)
    }
  }))
  return out
}

const listsInFlight = new Map<string, Promise<{ threads: ThreadRow[]; nextPageToken: string | null }>>()

export function threads(opts: { folder?: string; q?: string; pageToken?: string }) {
  const f = FOLDERS[opts.folder ?? "inbox"] ?? FOLDERS.inbox!
  const q = [f.q, opts.q].filter(Boolean).join(" ")
  const params = new URLSearchParams({ maxResults: "30", ...(f.labelIds ? { labelIds: f.labelIds } : {}), ...(q ? { q } : {}), ...(opts.pageToken ? { pageToken: opts.pageToken } : {}) })
  const key = params.toString()
  const flying = listsInFlight.get(key)
  if (flying) return flying
  const p = (async () => {
    const list = await api(`${GMAIL}/threads?${params}`)
    const items: { id: string; historyId: string }[] = (list.threads ?? []).map((t: any) => ({ id: t.id, historyId: String(t.historyId ?? "") }))
    for (const t of items) latestHistory.set(t.id, t.historyId)
    trim(latestHistory)
    const rows = await inBatches(items, 6, async t => {
      const kept = rowCache.get(t.id)
      if (kept && kept.historyId === t.historyId) return kept.row
      try {
        const row = await threadRow(t.id)
        rowCache.set(t.id, { historyId: t.historyId, row })
        trim(rowCache)
        return row
      } catch {
        return kept?.row ?? null // Google said no (its limit): what it said last
      }
    })
    return { threads: rows.filter(Boolean) as ThreadRow[], nextPageToken: list.nextPageToken ?? null }
  })().finally(() => listsInFlight.delete(key))
  listsInFlight.set(key, p)
  return p
}

async function threadRow(id: string): Promise<ThreadRow> {
  const t = await api(`${GMAIL}/threads/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`)
  const msgs: any[] = t.messages ?? []
  const first = msgs[0]
  const last = msgs[msgs.length - 1]
  const labels = [...new Set(msgs.flatMap(m => m.labelIds ?? []))] as string[]
  // Who wrote: the last one not from you, as Gmail shows.
  const fromOthers = [...msgs].reverse().find(m => !(m.labelIds ?? []).includes("SENT")) ?? last
  return {
    id,
    subject: headerOf(first?.payload?.headers, "Subject") || "(no subject)",
    from: nameOf(headerOf(fromOthers?.payload?.headers, "From")),
    snippet: decodeEntities(last?.snippet ?? ""),
    date: Number(last?.internalDate ?? 0),
    isUnread: labels.includes("UNREAD"),
    isStarred: labels.includes("STARRED"),
    count: msgs.length,
    hasAttachment: msgs.some(m => hasParts(m.payload)),
    labels,
  }
}
const hasParts = (p: any): boolean => !!p && ((p.filename && p.body?.attachmentId) || (p.parts ?? []).some(hasParts))
const nameOf = (from: string) => from.replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") || from
const decodeEntities = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")

function decodePart(data: string, contentType: string) {
  const bytes = Buffer.from(data, "base64url")
  const charset = /charset="?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8"
  try {
    return new TextDecoder(charset as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes)
  } catch {
    return bytes.toString("utf8")
  }
}

// The message's HTML (or its text) and its attachments, from its parts.
function bodyOf(payload: any) {
  let html = ""
  let text = ""
  const files: { name: string; size: number; id: string; mime: string; cid: string | null }[] = []
  const walk = (p: any) => {
    if (!p) return
    const type = (p.mimeType ?? "").toLowerCase()
    const ct = headerOf(p.headers, "Content-Type")
    // An image the HTML shows (cid:…) has a Content-ID, and sometimes no name.
    const cid = headerOf(p.headers, "Content-ID").replace(/^<|>$/g, "") || null
    if (p.body?.attachmentId && (p.filename || cid)) files.push({ name: p.filename || cid || "image", size: p.body.size ?? 0, id: p.body.attachmentId, mime: type, cid })
    else if (type === "text/html" && p.body?.data && !html) html = decodePart(p.body.data, ct)
    else if (type === "text/plain" && p.body?.data && !text) text = decodePart(p.body.data, ct)
    for (const c of p.parts ?? []) walk(c)
  }
  walk(payload)
  return { html, text, files }
}

// A thread whole: from the cache while the list says it has not changed.
const threadsInFlight = new Map<string, ReturnType<typeof readThread>>()
export async function thread(id: string) {
  if (!/^[0-9a-f]+$/i.test(id)) throw new Error("not a thread id")
  const kept = fullCache.get(id)
  if (kept && latestHistory.get(id) === kept.historyId) return kept.value
  const flying = threadsInFlight.get(id)
  if (flying) return flying
  const p = readThread(id).finally(() => threadsInFlight.delete(id))
  threadsInFlight.set(id, p)
  try {
    return await p
  } catch (err) {
    if (kept) return kept.value // Google said no (its limit): what it said last
    throw err
  }
}

async function readThread(id: string) {
  const t = await api(`${GMAIL}/threads/${id}?format=full`)
  const messages = (t.messages ?? []).map((m: any) => {
    const h = m.payload?.headers
    return {
      id: m.id,
      from: headerOf(h, "From"),
      to: headerOf(h, "To"),
      cc: headerOf(h, "Cc"),
      date: Number(m.internalDate ?? 0),
      subject: headerOf(h, "Subject"),
      messageId: headerOf(h, "Message-ID") || headerOf(h, "Message-Id"),
      references: headerOf(h, "References"),
      isUnread: (m.labelIds ?? []).includes("UNREAD"),
      isSent: (m.labelIds ?? []).includes("SENT"),
      ...bodyOf(m.payload),
    }
  })
  const value = { id, subject: messages[0]?.subject || "(no subject)", messages, labels: [...new Set((t.messages ?? []).flatMap((m: any) => m.labelIds ?? []))] as string[] }
  const historyId = String(t.historyId ?? "")
  fullCache.set(id, { historyId, value })
  latestHistory.set(id, historyId)
  trim(fullCache)
  return value
}

export async function attachment(messageId: string, attachmentId: string) {
  if (!/^[0-9a-f]+$/i.test(messageId) || !/^[\w-]+$/.test(attachmentId)) throw new Error("not an attachment")
  const a = await api(`${GMAIL}/messages/${messageId}/attachments/${attachmentId}`)
  return Buffer.from(a.data ?? "", "base64url")
}

const MODIFY: Record<string, { add?: string[]; remove?: string[] }> = {
  archive: { remove: ["INBOX"] },
  inbox: { add: ["INBOX"] },
  read: { remove: ["UNREAD"] },
  unread: { add: ["UNREAD"] },
  star: { add: ["STARRED"] },
  unstar: { remove: ["STARRED"] },
}

export async function actOnThread(id: unknown, action: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f]+$/i.test(id)) throw new Error("not a thread id")
  forgetThread(id) // it changes: asked for again next time
  if (action === "trash") return api(`${GMAIL}/threads/${id}/trash`, { method: "POST" })
  if (action === "untrash") return api(`${GMAIL}/threads/${id}/untrash`, { method: "POST" })
  const m = MODIFY[String(action)]
  if (!m) throw new Error("not an action")
  return api(`${GMAIL}/threads/${id}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: m.add ?? [], removeLabelIds: m.remove ?? [] }) })
}

export async function unreadCount() {
  const l = await api(`${GMAIL}/labels/INBOX`)
  return Number(l.threadsUnread ?? 0)
}

// A header's words outside ASCII, as RFC 2047 says.
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`)
const oneLine = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ").trim()
const addresses = (s: unknown) =>
  oneLine(s)
    .split(/[,;]/)
    .map(a => a.trim())
    .filter(Boolean)

/** Writes and sends a message: a new one, or a reply in its thread. */
export async function send(input: { to?: unknown; cc?: unknown; subject?: unknown; body?: unknown; threadId?: unknown; inReplyTo?: unknown; references?: unknown }) {
  const to = addresses(input.to)
  const cc = addresses(input.cc)
  if (!to.length) throw new Error("Write who it goes to")
  if (!to.concat(cc).every(a => /@/.test(a))) throw new Error("An address is not an email")
  const subject = oneLine(input.subject)
  const body = String(input.body ?? "")
  if (!body.trim()) throw new Error("Write the message")
  const lines = [
    `To: ${to.join(", ")}`,
    ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
    `Subject: ${word(subject)}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${oneLine(input.inReplyTo)}`, `References: ${oneLine(`${oneLine(input.references)} ${oneLine(input.inReplyTo)}`)}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ]
  const raw = Buffer.from(lines.join("\r\n"), "utf8").toString("base64url")
  const threadId = typeof input.threadId === "string" && /^[0-9a-f]+$/i.test(input.threadId) ? input.threadId : undefined
  if (threadId) forgetThread(threadId)
  return api(`${GMAIL}/messages/send`, { method: "POST", body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }) })
}

// ---------- Calendar ----------

const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary"

export type CalEvent = {
  id: string; title: string; start: string; end: string; isAllDay: boolean; location: string; description: string
  meet: string | null; link: string; status: string; myResponse: string | null; isOrganizer: boolean; organizer: string
  attendees: { email: string; name: string; response: string; isSelf: boolean; isOrganizer: boolean }[]; color: string | null
}

const eventOf = (e: any): CalEvent => {
  const self = (e.attendees ?? []).find((a: any) => a.self)
  return {
    id: e.id,
    title: e.summary || "(no title)",
    start: e.start?.dateTime ?? e.start?.date,
    end: e.end?.dateTime ?? e.end?.date,
    isAllDay: !e.start?.dateTime,
    location: e.location ?? "",
    description: e.description ?? "",
    meet: e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p: any) => p.entryPointType === "video")?.uri ?? null,
    link: e.htmlLink,
    status: e.status,
    myResponse: self?.responseStatus ?? null,
    isOrganizer: !!e.organizer?.self,
    organizer: e.organizer?.displayName || e.organizer?.email || "",
    attendees: (e.attendees ?? []).map((a: any) => ({ email: a.email, name: a.displayName ?? "", response: a.responseStatus, isSelf: !!a.self, isOrganizer: !!a.organizer })),
    color: e.colorId ?? null,
  }
}

export async function events(from: string, to: string) {
  if (isNaN(Date.parse(from)) || isNaN(Date.parse(to))) throw new Error("from and to are dates")
  const params = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250" })
  const r = await api(`${CAL}/events?${params}`)
  return (r.items ?? []).filter((e: any) => e.status !== "cancelled").map(eventOf) as CalEvent[]
}

const isEventId = (id: unknown): id is string => typeof id === "string" && /^[\w-]+$/.test(id)

export async function respond(id: unknown, response: unknown) {
  if (!isEventId(id)) throw new Error("not an event")
  if (!["accepted", "declined", "tentative"].includes(String(response))) throw new Error("accepted, declined or tentative")
  const e = await api(`${CAL}/events/${id}`)
  const attendees = (e.attendees ?? []).map((a: any) => (a.self ? { ...a, responseStatus: response } : a))
  if (!attendees.some((a: any) => a.self)) throw new Error("You are not invited to this one")
  return eventOf(await api(`${CAL}/events/${id}?sendUpdates=all`, { method: "PATCH", body: JSON.stringify({ attendees }) }))
}

export async function createEvent(input: { title?: unknown; start?: unknown; end?: unknown; isAllDay?: unknown; location?: unknown; description?: unknown; attendees?: unknown; meet?: unknown }) {
  const title = oneLine(input.title)
  if (!title) throw new Error("Give it a title")
  const start = String(input.start ?? "")
  const end = String(input.end ?? "")
  if (isNaN(Date.parse(start)) || isNaN(Date.parse(end)) || Date.parse(end) < Date.parse(start)) throw new Error("It ends before it starts")
  const attendees = addresses(input.attendees)
  if (!attendees.every(a => /@/.test(a))) throw new Error("A guest is not an email")
  const when = input.isAllDay
    ? { start: { date: start.slice(0, 10) }, end: { date: end.slice(0, 10) } }
    : { start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(end).toISOString() } }
  const body = {
    summary: title,
    ...when,
    ...(input.location ? { location: oneLine(input.location) } : {}),
    ...(input.description ? { description: String(input.description) } : {}),
    ...(attendees.length ? { attendees: attendees.map(email => ({ email })) } : {}),
    ...(input.meet ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
  }
  return eventOf(await api(`${CAL}/events?conferenceDataVersion=1&sendUpdates=all`, { method: "POST", body: JSON.stringify(body) }))
}

export async function deleteEvent(id: unknown) {
  if (!isEventId(id)) throw new Error("not an event")
  await api(`${CAL}/events/${id}?sendUpdates=all`, { method: "DELETE" })
}
