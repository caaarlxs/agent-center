// Settings › Google: the OAuth client the board signs in with (made once in
// Google Cloud, as the steps say), then Connect, which goes to Google's page
// and comes back connected. The secret and Google's token stay in the keychain.
import { useEffect, useState } from "react"
import { Check, Copy, ExternalLink } from "lucide-react"
import { toast } from "@/lib/notify"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { get, post } from "@/lib/api"
import { type GoogleState, google, loadGoogle } from "./google"

const field = "flex flex-col gap-1 text-[12.5px] text-text-muted"
const step = "flex gap-2.5 text-[12.5px] leading-normal text-text-muted [&_b]:text-text [&_code]:rounded-[5px] [&_code]:bg-hover [&_code]:px-[5px] [&_code]:py-px [&_code]:font-mono [&_code]:text-xs [&_code]:text-text"
const num = "mt-px inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-hover text-[11px] font-bold text-text"

export function GoogleSettings() {
  const state = google.use()
  const [clientId, setClientId] = useState("")
  const [secret, setSecret] = useState("")
  const [isBusy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => void loadGoogle(), [])
  useEffect(() => void (state?.clientId && setClientId(state.clientId)), [state?.clientId])
  const redirect = state?.redirect ?? "http://localhost:7777/google/callback"

  const save = async () => {
    setBusy(true)
    try {
      const s = await post<GoogleState>("/api/google/setup", { clientId, clientSecret: secret })
      setSecret("")
      google.set(s)
      if (!s.connected) await connect()
    } catch (err) {
      toast((err as Error).message || "Could not save it")
    }
    setBusy(false)
  }
  const connect = async () => {
    try {
      location.href = (await get<{ url: string }>("/api/google/auth-url")).url
    } catch (err) {
      toast((err as Error).message)
    }
  }
  const forget = async () => {
    if (!confirm("Disconnect Google? The board forgets its access and the client secret.")) return
    await post("/api/google/disconnect").catch(() => {})
    setSecret("")
    setClientId("")
    await loadGoogle()
  }

  return (
    <li className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-[13px] py-[11px]">
      <div className="flex items-center gap-2">
        <b className="text-[13.5px] font-semibold">Gmail and Calendar</b>
        <span className="ml-auto text-xs font-semibold">
          {state?.connected ? <span className="inline-flex items-center gap-1 text-work"><Check className="size-3" />Connected{state.email ? ` · ${state.email}` : ""}</span>
            : state?.configured ? <span className="text-ask">Set up, not connected</span> : <span className="text-faint">Not connected</span>}
        </span>
      </div>
      <p className="m-0 text-[12.5px] text-text-muted">
        The Mail and Calendar views show your Google account here: read and answer mail, see your week, answer invitations and create events. The board signs in to Google with a client of your own, made once:
      </p>
      {state?.connected && state.can && (!state.can.people || !state.can.busy) && (
        <div className="flex items-center gap-3 rounded-lg border border-ask/40 bg-ask/8 px-3 py-2 text-[12.5px] text-text">
          <span className="flex-1">New: invite people by name and see when they are free. Turn on the <a className="inline-flex items-center gap-0.5 font-semibold text-brand" href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noreferrer">People API<ExternalLink className="size-3" /></a> in your Google Cloud project, then connect again so Google allows it.</span>
          <Button size="sm" onClick={() => void connect()}>Connect again</Button>
        </div>
      )}
      {!state?.connected && (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          <li className={step}><span className={num}>1</span><span>In Google Cloud, choose or create a project and enable the <b>Gmail API</b>, the <b>Google Calendar API</b> and the <b>People API</b> (to invite people by name). <a className="inline-flex items-center gap-0.5 text-brand" href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer">Gmail API<ExternalLink className="size-3" /></a> · <a className="inline-flex items-center gap-0.5 text-brand" href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank" rel="noreferrer">Calendar API<ExternalLink className="size-3" /></a> · <a className="inline-flex items-center gap-0.5 text-brand" href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noreferrer">People API<ExternalLink className="size-3" /></a></span></li>
          <li className={step}><span className={num}>2</span><span>In <b>Google Auth Platform › Branding</b>, set it up; under <b>Audience</b> choose <b>Internal</b> (only your company's accounts: no review by Google). <a className="inline-flex items-center gap-0.5 text-brand" href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Open<ExternalLink className="size-3" /></a></span></li>
          <li className={step}><span className={num}>3</span><span>In <b>Clients › Create client</b>, type <b>Web application</b>, and add this <b>Authorized redirect URI</b>:
            <span className="mt-1 flex items-center gap-1.5"><code className="select-all">{redirect}</code>
              <button type="button" className="rounded p-0.5 text-text-muted hover:bg-hover hover:text-text" title="Copy" onClick={() => void navigator.clipboard.writeText(redirect).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}</button>
            </span> <a className="inline-flex items-center gap-0.5 text-brand" href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noreferrer">Create client<ExternalLink className="size-3" /></a></span></li>
          <li className={step}><span className={num}>4</span><span>Paste its <b>Client ID</b> and <b>Client secret</b> here and press <b>Connect</b>: Google asks you to allow it, and brings you back.</span></li>
        </ol>
      )}
      <div className="grid grid-cols-2 gap-2.5 max-[620px]:grid-cols-1">
        <label className={field}>Client ID<Input value={clientId} onChange={e => setClientId(e.target.value)} placeholder="…apps.googleusercontent.com" spellCheck={false} /></label>
        <label className={field}>Client secret<Input type="password" value={secret} onChange={e => setSecret(e.target.value)} placeholder={state?.configured ? "Kept in the keychain" : "GOCSPX-…"} autoComplete="off" /></label>
      </div>
      <div className="flex items-center gap-2">
        <span className="flex-1" />
        {state?.configured && <Button variant="ghost" onClick={forget} disabled={isBusy}>Disconnect</Button>}
        {state?.configured && !state.connected && !secret && clientId === state.clientId
          ? <Button onClick={connect}>Connect</Button>
          : <Button onClick={save} disabled={isBusy || !clientId.trim() || (!secret && !state?.configured)}>{state?.connected ? "Save" : "Connect"}</Button>}
      </div>
    </li>
  )
}
