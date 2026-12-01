// A connection to a Postgres database, new or changed: where it is, who you
// are, TLS, and (when the database is only reachable through another
// machine) the SSH host to go through, as `ssh -L` would. The password goes to
// the macOS keychain; left empty when editing, the one kept stays. Test tries
// it before you keep it. Read-only unless you allow it to write. The project
// folder (a dbt repo, its docs) is where Ask Claude reads how the data is made.
import { useState } from "react"
import { AlertTriangle, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/notify"
import { cn } from "@/lib/utils"
import { type Connection, type SslMode, deleteConnection, openId, saveConnection, testConnection } from "./sql"

const label = "flex flex-col gap-1 text-[12px] font-semibold text-text-muted"

export function ConnectionDialog({ c, onClose }: { c: Connection | null; onClose: () => void }) {
  const [name, setName] = useState(c?.name ?? "")
  const [host, setHost] = useState(c?.host ?? "")
  const [port, setPort] = useState(String(c?.port ?? 5432))
  const [database, setDatabase] = useState(c?.database ?? "")
  const [user, setUser] = useState(c?.user ?? "")
  const [password, setPassword] = useState("")
  const [ssl, setSsl] = useState<SslMode>(c?.ssl ?? "prefer")
  const [isTunnel, setTunnel] = useState(!!c?.tunnel)
  const [via, setVia] = useState(c?.tunnel?.via ?? "")
  const [remoteHost, setRemoteHost] = useState(c?.tunnel?.host ?? "")
  const [remotePort, setRemotePort] = useState(String(c?.tunnel?.port ?? 5432))
  const [canWrite, setCanWrite] = useState(c?.canWrite ?? false)
  const [context, setContext] = useState(c?.context ?? "")
  const [busy, setBusy] = useState<"test" | "save" | null>(null)
  const [tested, setTested] = useState<{ ok: boolean; text: string } | null>(null)

  // Through a tunnel, the database's host is the one the SSH host sees; the board connects to the tunnel's end.
  const draft = (): Partial<Connection> => ({
    id: c?.id, name, host: isTunnel ? "localhost" : host, port: Number(isTunnel ? 5432 : port), database, user, ssl, canWrite, context: context.trim() || null,
    tunnel: isTunnel ? { via, host: remoteHost, port: Number(remotePort) } : null,
  })
  const test = async () => {
    setBusy("test")
    setTested(null)
    try {
      setTested({ ok: true, text: (await testConnection(draft(), password)).version })
    } catch (err) {
      setTested({ ok: false, text: (err as Error).message })
    }
    setBusy(null)
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy("save")
    try {
      const saved = await saveConnection(draft(), password)
      openId.set(saved.id)
      toast(c ? "Connection saved" : `Connected: ${saved.name}`)
      onClose()
    } catch (err) {
      toast((err as Error).message)
    }
    setBusy(null)
  }
  const remove = async () => {
    if (!c || !confirm(`Delete the connection “${c.name}”? Its password leaves the keychain; the database is not touched.`)) return
    await deleteConnection(c.id).catch((err: Error) => toast(err.message))
    onClose()
  }

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="w-[min(520px,calc(100vw-32px))]">
        <DialogTitle>{c ? `Edit “${c.name}”` : "New connection"}</DialogTitle>
        <form onSubmit={save} className="flex flex-col gap-3">
          <label className={label}>Name<Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Analytics" className="h-8 text-[13px] font-normal" /></label>
          <label className="flex items-center gap-2 text-[12.5px] text-text-muted">
            <input type="checkbox" checked={isTunnel} onChange={e => setTunnel(e.target.checked)} />Through an SSH host (as <code className="rounded bg-hover px-1 font-mono text-[11.5px]">ssh -L</code> does)
          </label>
          {isTunnel ? (
            <div className="grid grid-cols-[1fr_2fr_88px] gap-2">
              <label className={label}>SSH host<Input value={via} onChange={e => setVia(e.target.value)} placeholder="bastion" className="h-8 font-mono text-[12.5px] font-normal" /></label>
              <label className={label}>Database host, from there<Input value={remoteHost} onChange={e => setRemoteHost(e.target.value)} placeholder="db.internal.example.com" className="h-8 font-mono text-[12.5px] font-normal" /></label>
              <label className={label}>Port<Input value={remotePort} onChange={e => setRemotePort(e.target.value)} inputMode="numeric" className="h-8 font-mono text-[12.5px] font-normal" /></label>
            </div>
          ) : (
            <div className="grid grid-cols-[1fr_88px] gap-2">
              <label className={label}>Host<Input value={host} onChange={e => setHost(e.target.value)} placeholder="localhost" className="h-8 font-mono text-[12.5px] font-normal" /></label>
              <label className={label}>Port<Input value={port} onChange={e => setPort(e.target.value)} inputMode="numeric" className="h-8 font-mono text-[12.5px] font-normal" /></label>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <label className={label}>Database<Input value={database} onChange={e => setDatabase(e.target.value)} className="h-8 font-mono text-[12.5px] font-normal" /></label>
            <label className={label}>User<Input value={user} onChange={e => setUser(e.target.value)} autoComplete="off" className="h-8 font-mono text-[12.5px] font-normal" /></label>
            <label className={label}>Password<Input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password"
              placeholder={c?.hasPassword ? "kept" : ""} className="h-8 font-mono text-[12.5px] font-normal" /></label>
          </div>
          <label className={label}>TLS
            <select value={ssl} onChange={e => setSsl(e.target.value as SslMode)} className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] font-normal">
              <option value="prefer">When the server takes it</option>
              <option value="require">Always</option>
              <option value="disable">Never</option>
            </select>
          </label>
          <label className={label}>Project folder, for Ask Claude
            <Input value={context} onChange={e => setContext(e.target.value)} placeholder="~/code/analytics" className="h-8 font-mono text-[12.5px] font-normal" />
          </label>
          <label className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-[12.5px]", canWrite ? "border-bad/50 bg-bad/8 text-text" : "border-line text-text-muted")}>
            <input type="checkbox" className="mt-0.5" checked={canWrite} onChange={e => setCanWrite(e.target.checked)} />
            <span>Allow it to write. Off, Postgres refuses any change from here (insert, update, delete, create…). On, each change asks you first.</span>
          </label>
          {tested && (
            <p className={cn("m-0 flex items-start gap-2 rounded-md px-2.5 py-2 text-[12px]", tested.ok ? "bg-work/10 text-work" : "bg-bad/10 text-bad")}>
              {tested.ok ? <Check className="mt-px size-3.5 shrink-0" /> : <AlertTriangle className="mt-px size-3.5 shrink-0" />}<span className="min-w-0 break-words">{tested.ok ? `Connected: ${tested.text}` : tested.text}</span>
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            {c && <Button type="button" variant="ghost" className="text-bad hover:text-bad" onClick={remove}>Delete</Button>}
            <span className="flex-1" />
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => void test()}>{busy === "test" && <Spinner className="size-3.5" />}Test</Button>
            <Button type="submit" disabled={!!busy || !name.trim()}>{busy === "save" && <Spinner className="size-3.5" />}{c ? "Save" : "Connect"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
