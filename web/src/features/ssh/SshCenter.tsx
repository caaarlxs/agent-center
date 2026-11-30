// SSH Center (key 7): the machines you ssh into, saved as favorites, and a
// terminal on each in the page. Connections stay open while you go to other
// views (connections.ts); the favorites live on the server (lib/ssh.ts).
import { useEffect, useRef, useState, type FormEvent } from "react"
import { Plus, Plug, Server, Star, Trash2, X, RotateCw, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { get, post } from "@/lib/api"
import { createStore } from "@/lib/store"
import { cn } from "@/lib/utils"
import { activeConn, connOf, connect, disconnect, openConns, refit, show, type ConnState } from "./connections"

export type SshFavorite = { id: string; name: string; target: string; port?: number }

const favs = createStore<SshFavorite[] | null>(null)
const loadFavs = () => get<{ favorites: SshFavorite[] }>("/api/ssh").then(r => favs.set(r.favorites)).catch(() => favs.set([]))

const DOT: Record<ConnState, string> = { connecting: "bg-ask animate-pulse", open: "bg-run", closed: "bg-faint" }
const label = (f: SshFavorite) => `${f.target}${f.port ? `:${f.port}` : ""}`

export function SshCenter() {
  const list = favs.use()
  const open = openConns.use()
  const active = activeConn.use()
  const [editing, setEditing] = useState<SshFavorite | "new" | null>(null)
  useEffect(() => void loadFavs(), [])
  const stateOf = (id: string) => open.find(c => c.id === id)?.state

  return (
    <div className="absolute inset-0 flex min-h-0 max-[860px]:flex-col">
      <aside className="flex w-[270px] shrink-0 flex-col border-r border-line bg-surface max-[860px]:w-auto max-[860px]:max-h-[40%] max-[860px]:border-r-0 max-[860px]:border-b">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
          <Star className="size-3.5 text-ask" />
          <span className="text-[12.5px] font-[650]">Favorites</span>
          <Button variant="ghost" size="icon-sm" className="ml-auto" title="Add a machine" onClick={() => setEditing("new")}><Plus /></Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-1.5">
          {editing === "new" && <FavoriteForm onDone={() => setEditing(null)} />}
          {list?.length === 0 && editing !== "new" && (
            <p className="px-2 py-3 text-[12.5px] text-text-muted">No machines yet. Add one with <b>+</b>: user@host, as you would type it after <code>ssh</code>.</p>
          )}
          {list?.map(f =>
            editing !== "new" && editing?.id === f.id ? (
              <FavoriteForm key={f.id} initial={f} onDone={() => setEditing(null)} />
            ) : (
              <div key={f.id} role="button" tabIndex={0} onClick={() => connect(f.id)} onKeyDown={e => e.key === "Enter" && connect(f.id)}
                className={cn("group flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 transition-colors hover:bg-hover", active === f.id && stateOf(f.id) && "bg-press")}
                title={`Connect: ssh ${f.port ? `-p ${f.port} ` : ""}${f.target}`}>
                <span className="relative">
                  <Server className="size-4 text-text-muted" />
                  {stateOf(f.id) && <span className={cn("absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-surface", DOT[stateOf(f.id)!])} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{f.name}</span>
                  <span className="block truncate font-mono text-[11.5px] text-text-muted">{label(f)}</span>
                </span>
                <span className="hidden gap-0.5 group-hover:flex">
                  <Button variant="ghost" size="icon-xs" title="Edit" onClick={e => (e.stopPropagation(), setEditing(f))}><Pencil /></Button>
                  <Button variant="ghost" size="icon-xs" title="Remove from favorites" onClick={e => {
                    e.stopPropagation()
                    if (!confirm(`Remove ${f.name} from favorites?`)) return
                    disconnect(f.id)
                    post<{ favorites: SshFavorite[] }>("/api/ssh/remove", { id: f.id }).then(r => favs.set(r.favorites))
                  }}><Trash2 /></Button>
                </span>
              </div>
            ),
          )}
        </div>
      </aside>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#16161a]">
        {open.length > 0 && (
          <div className="flex h-9 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-white/10 bg-[#1d1d20] px-1.5">
            {open.map(c => {
              const f = list?.find(x => x.id === c.id)
              return (
                <div key={c.id} onClick={() => connect(c.id)}
                  className={cn("group flex h-8 cursor-pointer items-center gap-2 rounded-t-md px-3 text-[12.5px] text-white/60 hover:text-white", active === c.id && "bg-[#16161a] text-white")}>
                  <span className={cn("size-1.5 rounded-full", DOT[c.state])} />
                  <span className="max-w-[180px] truncate">{f?.name ?? c.id}</span>
                  <button className="rounded p-0.5 opacity-50 hover:bg-white/10 hover:opacity-100" title="Disconnect and close" onClick={e => (e.stopPropagation(), disconnect(c.id))}><X className="size-3" /></button>
                </div>
              )
            })}
          </div>
        )}
        {active && connOf(active) ? <TerminalHost id={active} state={open.find(c => c.id === active)?.state} /> : <Empty hasFavorites={!!list?.length} />}
      </section>
    </div>
  )
}

function TerminalHost({ id, state }: { id: string; state?: ConnState }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const c = connOf(id)
    if (!c || !host.current) return
    show(c, host.current)
    const ro = new ResizeObserver(() => refit(id))
    ro.observe(host.current)
    return () => ro.disconnect()
  }, [id])
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={host} className="absolute inset-0 py-2 pl-3 pr-1" />
      {state === "closed" && (
        <Button size="sm" className="absolute right-4 bottom-4 gap-1.5" onClick={() => {
          connect(id)
          const c = connOf(id)
          if (c && host.current) show(c, host.current)
        }}><RotateCw className="size-3.5" />Reconnect</Button>
      )}
    </div>
  )
}

function Empty({ hasFavorites }: { hasFavorites: boolean }) {
  return (
    <div className="grid flex-1 place-items-center p-6 text-center text-white/55">
      <div>
        <Plug className="mx-auto mb-3 size-7 opacity-60" />
        <p className="text-[13.5px]">{hasFavorites ? "Choose a machine on the left to connect." : "Add a machine to connect to it here."}</p>
        <p className="mt-1 text-[12px] text-white/35">Your ~/.ssh (config, keys, known_hosts) applies, as in a terminal.</p>
      </div>
    </div>
  )
}

function FavoriteForm({ initial, onDone }: { initial?: SshFavorite; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? "")
  const [target, setTarget] = useState(initial?.target ?? "")
  const [port, setPort] = useState(initial?.port ? String(initial.port) : "")
  const [error, setError] = useState("")
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      const r = await post<{ favorites: SshFavorite[]; error?: string }>("/api/ssh/save", { id: initial?.id, name, target, port })
      favs.set(r.favorites)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <form onSubmit={submit} className="mb-1.5 flex flex-col gap-1.5 rounded-md border border-line bg-background p-2">
      <Input autoFocus placeholder="user@host" value={target} onChange={e => setTarget(e.target.value)} className="h-8 font-mono text-[12.5px]" />
      <div className="flex gap-1.5">
        <Input placeholder="Name (optional)" value={name} onChange={e => setName(e.target.value)} className="h-8 text-[12.5px]" />
        <Input placeholder="22" inputMode="numeric" value={port} onChange={e => setPort(e.target.value)} className="h-8 w-16 text-[12.5px]" title="Port" />
      </div>
      {error && <p className="text-[12px] text-bad">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" size="sm" disabled={!target.trim()}><Star className="size-3.5" />{initial ? "Save" : "Add"}</Button>
      </div>
    </form>
  )
}
