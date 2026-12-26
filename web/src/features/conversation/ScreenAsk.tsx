// A choice Claude Code asks on its screen only (lib/screen-ask.ts on the
// server): a model switch after its safeguards flagged a message, say. Read
// from the session's terminal while it waits, each option a button.
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { get, post } from "@/lib/api"
import { toast } from "@/lib/notify"

export type ScreenAsk = { title: string | null; text: string; options: { n: number; label: string; hint: string | null }[]; chosen: number }

const EVERY_MS = 2000
const at = (id: string) => `/api/sessions/${encodeURIComponent(id)}/screenask`

/** The choice the session asks on its screen, while `isAsking`. */
export function useScreenAsk(id: string, isAsking: boolean) {
  const [ask, setAsk] = useState<ScreenAsk | null>(null)
  useEffect(() => {
    if (!isAsking) return void setAsk(null)
    let alive = true
    const read = () => get<{ ask: ScreenAsk | null }>(at(id)).then(r => alive && setAsk(r.ask), () => {})
    void read()
    const timer = setInterval(read, EVERY_MS)
    return () => ((alive = false), clearInterval(timer))
  }, [id, isAsking])
  return { ask, clear: () => setAsk(null) }
}

export function ScreenAskCard({ sessionId, ask, onAnswered, className, disc }: { sessionId: string; ask: ScreenAsk; onAnswered: () => void; className: string; disc: React.ReactNode }) {
  const [busy, setBusy] = useState<number | null>(null)
  const pick = (n: number, label: string) => {
    setBusy(n)
    post(at(sessionId), { n, label }).then(onAnswered, (err: Error) => toast(err.message || "Could not answer")).finally(() => setBusy(null))
  }
  return (
    <div className={className}>
      <p className="m-0 flex items-baseline gap-2 font-semibold">{disc}{ask.title?.replace(/^Ask\s*·\s*/, "") || "Claude asks"}</p>
      {ask.text && <p className="mt-2 text-xs/[1.5] text-text-muted">{ask.text}</p>}
      <div className="mt-2.5 flex flex-col gap-1.5">
        {ask.options.map(o => (
          <Button key={o.n} variant="outline" disabled={busy !== null} onClick={() => pick(o.n, o.label)}
            className="h-auto flex-col items-start gap-0.5 py-2 text-left whitespace-normal">
            <span>{o.label}</span>
            {o.hint && <span className="text-[11.5px] font-normal text-text-muted">{o.hint}</span>}
          </Button>
        ))}
      </div>
    </div>
  )
}
