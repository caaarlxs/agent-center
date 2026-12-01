// A query that changes data, held before it runs (on a connection allowed to
// write): what it changes, a warning when an UPDATE or DELETE has no WHERE
// (every row), and the query itself. It runs only on a click on Run it; Enter
// and Esc leave it.
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { Confirm } from "./sql"

export function ConfirmWrite({ query, confirm, database, onRun, onClose }: { query: string; confirm: Confirm; database: string; onRun: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="w-[min(560px,calc(100vw-32px))]">
        <DialogTitle className="flex items-center gap-2"><AlertTriangle className="size-4.5 text-bad" />This query changes {database}</DialogTitle>
        <div className="flex flex-wrap gap-1.5">
          {confirm.writes.map(w => <span key={w} className="rounded-md bg-bad/12 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-bad">{w}</span>)}
        </div>
        {confirm.everyRow.length > 0 && (
          <p className="m-0 rounded-md border border-bad/40 bg-bad/8 px-3 py-2 text-[12.5px] text-text">
            {confirm.everyRow.join(" and ")} with no WHERE: it changes every row of its table.
          </p>
        )}
        <pre className="m-0 max-h-[240px] overflow-auto rounded-md border border-line bg-side p-3 font-mono text-[12px] whitespace-pre-wrap">{query}</pre>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" autoFocus onClick={onClose}>Cancel</Button>
          <Button className="bg-bad text-white hover:bg-bad/90" onClick={onRun}>Run it</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
