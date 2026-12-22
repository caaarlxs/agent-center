// The models a session can use: the newest of each family that the Claude
// Code in use knows (a new one shows up once Claude Code brings it), and the
// one before it in each family, offered apart ("Older models"). Read from its
// binary once per version, a piece at a time, so the board never holds the
// whole file.

import { realpath } from "node:fs/promises"
import { claudeBinary } from "./launch"

export type Model = { id: string; name: string }

const FAMILIES = ["fable", "opus", "sonnet", "haiku"] // the most capable first
// The binary keeps some ids run together with the next word
// ("claude-sonnet-5-6tier"): a letter may follow, a digit or a dash may not.
const ID = /claude-(fable|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?![\d-])/g

/** The model ids a text names: no dated ones (claude-opus-4-20250514), no longer names (claude-opus-5-5-latest). */
export function idsIn(text: string): Set<string> {
  return new Set([...text.matchAll(ID)].map(m => m[0]))
}

const versionOf = (id: string) => {
  const [, , major, minor] = /^claude-(\w+)-(\d+)(?:-(\d+))?$/.exec(id) ?? []
  return [Number(major ?? 0), Number(minor ?? 0)] as const
}
const newer = (a: string, b: string) => {
  const [x, y] = [versionOf(a), versionOf(b)]
  return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1]
}

/** "claude-fable-5-2" as the app names it: "Fable 5.2". */
export function modelName(id: string): string {
  const m = /^claude-(\w+)-(\d+)(?:-(\d+))?$/.exec(id)
  if (!m) return id
  return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`
}

// Each family's versions, the newest first.
function byFamily(ids: Iterable<string>) {
  const out = new Map<string, string[]>()
  for (const id of new Set(ids)) out.set(id.split("-")[1]!, [...(out.get(id.split("-")[1]!) ?? []), id])
  for (const list of out.values()) list.sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))
  return out
}
// The version at `rank` of each family (0: the newest), the most capable first.
const atRank = (ids: Iterable<string>, rank: number): Model[] => {
  const families = byFamily(ids)
  return FAMILIES.flatMap(f => {
    const id = families.get(f)?.[rank]
    return id ? [{ id, name: modelName(id) }] : []
  })
}

/** The newest of each family, the most capable first. */
export const newestModels = (ids: Iterable<string>) => atRank(ids, 0)
/** The one before the newest in each family: older ones may be retired. */
export const olderModels = (ids: Iterable<string>) => atRank(ids, 1)

const CHUNK = 8 << 20
const OVERLAP = 64 // an id cut between two pieces is read whole in the next

async function idsInFile(path: string): Promise<Set<string>> {
  const file = Bun.file(path)
  const out = new Set<string>()
  for (let at = 0; at < file.size; at += CHUNK) {
    const text = Buffer.from(await file.slice(Math.max(0, at - OVERLAP), at + CHUNK).arrayBuffer()).toString("latin1")
    for (const id of idsIn(text)) out.add(id)
  }
  return out
}

export type Installed = { models: Model[]; older: Model[] }
let known: ({ path: string } & Installed) | null = null

/** The models of the Claude Code in use; none when it cannot be read. Keyed by
 * the binary itself: ~/.local/bin/claude stays the same link across updates. */
export async function installed(): Promise<Installed> {
  const bin = await claudeBinary()
  const path = await realpath(bin).catch(() => bin)
  if (known?.path === path) return { models: known.models, older: known.older }
  const ids = await idsInFile(path).catch(() => new Set<string>())
  known = { path, models: newestModels(ids), older: olderModels(ids) }
  return { models: known.models, older: known.older }
}
export const installedModels = async () => (await installed()).models

// What the board runs on its own (the Jira pipeline) before Claude Code was read.
const FALLBACK: Record<string, string> = { fable: "claude-fable-5-2", opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6", haiku: "claude-haiku-5-5" }

/** The newest model of a family, as last read (the board reads it at start). */
export const newestOf = (family: "fable" | "opus" | "sonnet" | "haiku") =>
  known?.models.find(m => m.id.startsWith(`claude-${family}-`))?.id ?? FALLBACK[family]!
