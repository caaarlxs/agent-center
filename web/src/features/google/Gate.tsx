// Mail and Calendar before Google is connected: what they show, and the way
// to connect it (Settings › Google). Once connected, the view itself.
import type { ReactNode } from "react"
import { CalendarDays, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { openDialog } from "@/app/open-dialog"
import { google } from "./google"

export function GoogleGate({ what, children }: { what: "mail" | "calendar"; children: ReactNode }) {
  const state = google.use()
  if (state === null) return <div className="absolute inset-0 grid place-items-center"><Spinner /></div>
  if (state.connected) return <>{children}</>
  const Icon = what === "mail" ? Mail : CalendarDays
  return (
    <div className="absolute inset-0 grid place-items-center p-6">
      <div className="flex max-w-[420px] flex-col items-center gap-3 text-center">
        <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-brand-soft text-brand"><Icon className="size-6" /></span>
        <b className="text-[16px] font-[650]">{what === "mail" ? "Your Gmail, here" : "Your Google Calendar, here"}</b>
        <p className="m-0 text-[13px] leading-relaxed text-text-muted">
          {what === "mail"
            ? "Read your inbox, answer, archive and write mail without leaving the board."
            : "See your week, join calls, answer invitations and create events without leaving the board."}
          {" "}Connect your Google account once in Settings{state.configured ? ": it is set up, it only needs you to sign in." : "."}
        </p>
        <Button onClick={() => openDialog({ kind: "setup", section: "google" })}>{state.configured ? "Connect Google" : "Set up Google"}</Button>
      </div>
    </div>
  )
}
