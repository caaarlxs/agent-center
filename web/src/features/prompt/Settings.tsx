import { useMemo } from "react"
import { useLive } from "@/lib/live"

// The session's permission modes, models and efforts, each with its hint,
// and the quiet pill the reply box's pickers share (ModePicker, ModelEffort).
export type Option = readonly [value: string, label: string, hint?: string]

export const MODES: readonly Option[] = [
  ["default", "Ask", "Asks for approval before each risky action"],
  ["acceptEdits", "Accept edits", "Edits files without asking; asks for the rest"],
  ["plan", "Plan", "Only researches and proposes a plan; changes nothing"],
  ["auto", "Auto", "A classifier decides what to allow without asking you"],
  ["bypassPermissions", "Bypass permissions", "Asks nothing: use it with care"],
]
// The models before the board says which Claude Code knows (useModels).
export const MODELS: readonly Option[] = [
  ["claude-fable-5-2", "Fable 5.2", "The most capable"],
  ["claude-opus-5-6", "Opus 5.6", "Very capable, for complex work"],
  ["claude-sonnet-5-6", "Sonnet 5.6", "Fast and capable"],
  ["claude-haiku-5-5", "Haiku 5.5", "The fastest and cheapest"],
]
const HINTS: Record<string, string> = Object.fromEntries(MODELS.map(([id, , hint]) => [id.split("-")[1]!, hint!]))

// The models a session can use: the newest of each family that Claude Code
// knows (the board reads them from it), with what each is good at.
export function useModels(): readonly Option[] {
  const live = useLive(l => l.snapshot?.models)
  return useMemo(() => (live?.length ? live.map(m => [m.id, m.name, HINTS[m.id.split("-")[1]!]] as Option) : MODELS), [live])
}
// The one before the newest in each family, offered apart ("Older models").
export function useOlderModels(): readonly Option[] {
  const live = useLive(l => l.snapshot?.olderModels)
  return useMemo(() => (live ?? []).map(m => [m.id, m.name] as Option), [live])
}

export const EFFORTS: readonly Option[] = [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Max"]]
// A session's model as the lists name it: without its context window ("[1m]").
export const modelKey = (model: string | null | undefined) => model?.replace(/\[[^\]]*\]$/, "") ?? ""

// The model a session uses now: the one it last answered with, unless the
// board switched it (/model) after that answer; Claude desktop's picker
// keeps its old label either way.
export function modelNow(usage: { model: string | null; modelAt?: number } | null | undefined, switched: { value: string; at: number } | null | undefined) {
  if (switched && switched.at > (usage?.modelAt ?? 0)) return switched.value
  return usage?.model ?? null
}

export const pill = "inline-flex h-[30px] items-center gap-[5px] rounded-md pr-1.5 pl-2 text-xs text-text-muted transition-colors [&_svg]:size-[13px] [&_svg]:shrink-0"
