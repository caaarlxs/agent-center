// A ticket's release: the steps that take its PRs to staging, and then to
// prod, run by the board itself (no agent: the same commands every time, and
// nothing to pay). Each step is a merge, a tag, a branch promoted, a script
// on the data, or something only a person does. Every
// script is simulated first of all, before anything deploys (on the code of
// its PR), and waits for you to look at its report: that is your yes to the
// release. Then the deploys, and each script for real in its place. In
// staging the board merges, and runs a script you approved, on its own; what
// only a person does waits for you. In prod everything but a
// simulation waits for you, with what it is about to do (the tag it would
// push and what goes with it, the simulation's report).
//
// How each repo deploys comes from the team's <data>/pipeline/stages/deploy.json
// (DeployConfig): "merge" (a merge to the default branch deploys), "tag" (a
// version tag deploys), "promote:<branch>" (a PR from the default branch to
// that one), "merge-only" (a merge that deploys nothing by itself),
// "command:<the repo's own command>" (rehearsed with --dry-run first; {key}
// and {summary} say the ticket), "manual:<what to do>", or "skip" (nothing to deploy there: a
// repo of documents that goes to prod only). Testing a release is a stage of
// its own after it (an agent's), not a step of it.
//
// A step moves on each tick (advanceRelease): pending → waiting for you (when
// it is gated and not approved yet) → running → done, or failed. It follows a
// deploy by what GitHub says of its commit: the Actions runs and the
// deployments created since it started.

import { conflictsPrompt, parseResolved, type ConflictPr } from "./conflicts"
import type { Advice } from "./gate"
import type { PrComment } from "./github"
import type { ChecklistItem, Env, PipelineState, PlanScript, Unit } from "./pipeline"

export type StepKind = "merge" | "promote" | "tag" | "simulate" | "execute" | "manual" | "check" | "revert" | "redeploy"
export type StepStatus = "pending" | "waiting" | "running" | "done" | "failed" | "skipped"
export type Link = { label: string; url: string }
export type ReleaseStep = {
  id: string
  kind: StepKind
  title: string
  unit: string | null
  repo: string | null
  script: string | null
  status: StepStatus
  isApproved: boolean
  detail: string | null // what it found or does now, in a line
  items: string[] // what goes with it (the commits a tag takes to prod), or what to test
  links: Link[]
  value: string | null // the tag (proposed, then pushed), or the branch a promote goes to
  sha: string | null // the commit it deploys
  since: number | null // when it started: the runs and deployments since then are its own
  phase: "checks" | "deploy" | "script" | "action" | "rerun" | "conflicts" | "feedback" | "addressing" | null
  pid: number | null
  report: string | null // a script's report, in <ticket>/scripts
  error: string | null
  advice?: Advice | null // what the agent that looks at a waiting step says (lib/gate.ts)
  previous?: string | null // a tag's: the one before it, to deploy again if the release is rolled back
  runId?: number | null // a redeploy's: the run it ran again
  attempts?: number // a merge's: the times an agent took on its conflicts (lib/conflicts.ts)
  note?: StepNote | null // a person's step: the plan's why, how and done
  feedback?: Feedback | null // a merge's: what people said on its PR, and what came of it
  seenAt?: number | null // a person's step with a check: when the board last looked
  updated?: boolean // a merge's: the PR was behind its base and got its changes (GitHub's Update branch): it merges once its checks pass on that
  ours?: string[] // a tag's: the ticket's own changes since prod's version (their commits, oldest first)
  others?: string[] // a tag's: the changes of other tickets it would take to prod too
  action?: string | null // a person's step a script does: its file in <ticket>/steps (written by the build)
  simulated?: boolean // that script's simulation ended well: the step waits for you to run it for real
  scope?: "all" | "ticket" | null // a tag's, as you approved it: all it takes, or only the ticket's changes on top of prod
}
// What people said on a PR before its merge: being judged by an agent; nothing that asks for a change
// (clear); some that do (act: it waits for you); an agent making those changes; made, for you to look at.
// outcome: what the agent that made the changes did with a comment. base: the PR's head before it
// (its changes are base...head); askedAt: when you asked its reviewers to look again.
export type Outcome = { status: "applied" | "already" | "skipped"; why: string }
export type Feedback = { state: "judging" | "clear" | "act" | "addressing" | "addressed"; items: (PrComment & { why?: string; outcome?: Outcome })[]; base?: string | null; head?: string | null; askedAt?: number | null }
// A release, or a rollback of one (its steps undo the release's, the other way round).
export type Release = { env: Env; steps: ReleaseStep[]; reminders?: string[]; rollback?: boolean }
// The plan's order for a release: a unit, a script, or something a person does.
export type OrderItem = { kind: "unit" | "script" | "manual"; id: string | null; text: string | null; envs: Env[]; note?: Omit<StepNote, "id"> }
// How the board sees a person's step done by itself: a tag that exists (that one, or any above a
// version), or a PR that merged.
export type ManualCheck = { tag: { repo: string; name: string | null; above: string | null } } | { merged: string }
// A person's step as the plan explains it: why, how (in steps), how you know it is done.
// Its id (M1, M2…) is its place among the plan's steps for a person, the same in staging and prod.
export type StepNote = { id: string; why: string | null; how: string[]; done: string | null; check: ManualCheck | null }

// A repo's way to an environment: one way, or several in a row (a merge, then its own command).
type Way = string | string[]
export type DeployConfig = {
  mergeMethod: "merge" | "squash" | "rebase"
  default: Record<Env, string>
  repos: Record<string, Partial<Record<Env, Way>>>
  secrets?: Record<string, Record<string, string>> // a repo's commands' and scripts' variables ("*": every repo's): "keychain:<service>" or "gh-token" (your GitHub CLI's), read when they run
  remind?: Record<string, Partial<Record<Env, string>>> // what a person must have done before a release to an environment starts
  gates?: Partial<Record<Env, "person" | "agent">> // who answers a step that waits: you (the agent only advises), or the agent
  gateAgent?: boolean // whether an agent looks at each step that waits, and says go on or hold
  undo?: Record<string, string> // how a person undoes what a repo's own command published (a rollback says it)
  dryRun?: Record<string, string | false> // a repo's rehearsal of its command, when it is not "--dry-run" on it; false: it has none
  tag: { bump: "major" | "minor" | "patch" }
  setup: Record<string, string> // a repo's command that readies a checkout to run its scripts
  contextRepo?: string // the team's context for agents: changed only when a ticket makes a rule of it untrue
}
export const DEFAULT_CONFIG: DeployConfig = { mergeMethod: "merge", default: { staging: "merge", prod: "tag" }, repos: {}, tag: { bump: "minor" }, setup: {} }

// ---------- the steps ----------

const blank = (kind: StepKind, title: string, extra: Partial<ReleaseStep> = {}): Omit<ReleaseStep, "id"> => ({
  kind, title, unit: null, repo: null, script: null, status: "pending", isApproved: false, detail: null, items: [], links: [], value: null, sha: null, since: null, phase: null, pid: null, report: null, error: null, ...extra,
})
const prNumber = (url: string | null | undefined) => url?.split("/").pop() ?? ""

// What a command may say of the ticket: its key, and its title without what a shell reads.
const filled = (command: string, key: string, summary: string) =>
  command.replaceAll("{key}", key).replaceAll("{summary}", summary.replace(/["'`$\\]/g, "").replace(/\s+/g, " ").trim())
// A repo's own command (an OTA, a publish): rehearsed first, then for real. The
// rehearsal is --dry-run on the command, unless the repo says its own (deploy.json
// dryRun: a command, or false where there is none: then a person checks it first).
const commandSteps = (command: string, base: Partial<ReleaseStep>, repo: string, dryRun?: string | false): Omit<ReleaseStep, "id">[] => {
  const name = command.split(" --")[0]!.trim()
  const rehearsal = dryRun === false ? blank("manual", `${repo}: ${name} has no dry run: check what it will publish before it runs`, base)
    : blank("simulate", `${repo}: ${name} (dry run)`, { ...base, value: dryRun ?? `${command} --dry-run` })
  return [rehearsal, blank("execute", `${repo}: ${name}`, { ...base, value: command })]
}

// How a unit gets to an environment, by its repo's way (or ways, in a row) of deploying; none for "skip".
function deploySteps(u: Unit, env: Env, config: DeployConfig, key: string, summary: string): Omit<ReleaseStep, "id">[] {
  const ways = [config.repos[u.repo]?.[env] ?? config.default[env]].flat()
  const base = { unit: u.id, repo: u.repo, links: u.pr ? [{ label: `PR #${prNumber(u.pr)}`, url: u.pr }] : [] }
  return ways.flatMap(how => {
    if (how === "skip") return []
    if (how.startsWith("command:")) return commandSteps(filled(how.slice(8).trim(), key, summary), base, u.repo, config.dryRun?.[u.repo])
    if (how.startsWith("manual:")) return [blank("manual", `${u.repo}: ${how.slice(7).trim()}`, base)]
    if (how.startsWith("promote:")) return [blank("promote", `${u.repo}: release to ${how.slice(8)}`, { ...base, value: how.slice(8) })]
    if (how === "tag") return [blank("tag", `${u.repo}: tag and deploy`, base)]
    if (how === "merge-only") return [blank("merge", `${u.repo}: merge PR #${prNumber(u.pr)}`, { ...base, value: "no-deploy" })]
    return [blank("merge", `${u.repo}: merge PR #${prNumber(u.pr)} and deploy`, base)]
  })
}

// A unit's steps to an environment. A repo goes to prod once (by a tag or a
// branch, by its command): a unit whose repo already went keeps only its merge.
function unitSteps(u: Unit, env: Env, config: DeployConfig, state: PipelineState, released: Set<string>) {
  // A repo's own command (an OTA) goes once too: it ships the repo, whatever unit brought it.
  const isOnce = (kind: StepKind) => kind !== "merge"
  const steps = deploySteps(u, env, config, state.key, state.summary ?? "").filter(s => !isOnce(s.kind) || !released.has(u.repo))
  released.add(u.repo)
  return steps
}

// Whether a merge took a unit there: by its PR (a new PR is new work, even under an id
// used before); a step that names no PR, by the unit's id.
type Merged = Pick<ReleaseStep, "unit"> & { links?: Link[] }
const prOfStep = (s: Merged) => s.links?.find(l => l.label.startsWith("PR #"))?.url ?? null
export const tookUnit = (steps: Merged[], u: Pick<Unit, "id" | "pr">) => steps.some(s => (prOfStep(s) ? prOfStep(s) === u.pr : s.unit === u.id))

// The steps of a release to an environment: its scripts simulated first;
// then the plan's order (else its units, then its scripts), each script for
// real in its place, a repo released to prod once.
// The units and scripts an environment does not run yet (all of them, before a fix's release).
function notYetIn(state: PipelineState, env: Env) {
  const before = (state.deployed?.[env]?.steps ?? []).filter(s => s.status === "done")
  // A unit is there once a step of its own went (a merge in staging, a tag or a command in prod).
  const took = before.filter(s => s.unit && s.kind !== "simulate")
  // A script that ran there (one you skipped is left for later: lib/release.ts laterIn).
  const ran = new Set((state.deployed?.[env]?.steps ?? []).filter(s => s.kind === "execute" && s.script && s.status === "done").map(s => s.script))
  const done = new Set(before.filter(s => s.kind === "manual" && !s.unit).map(s => s.title))
  return { units: (state.units ?? []).filter(u => !tookUnit(took, u)), scripts: (state.scripts ?? []).filter(x => !ran.has(x.id)), manualDone: done }
}

// The notes of the plan's steps for a person, each with its id.
const NO_NOTE = { why: null, how: [], done: null, check: null }
export const notesOf = (order: OrderItem[]) =>
  new Map(order.filter(o => o.kind === "manual" && o.text).map((o, i) => [o, { ...NO_NOTE, ...o.note, id: `M${i + 1}` } as StepNote]))
// The plan's step for a person with that id: its text and note.
export const manualStep = (order: OrderItem[], id: string) => [...notesOf(order)].find(([, n]) => n.id === id)?.[0]

// What a step is part of: a script, a unit (its merge, its command), or a step a person does.
// What you leave for later, or out, goes by it.
export const itemOf = (s: Pick<ReleaseStep, "script" | "unit" | "title"> & { note?: StepNote | null }) =>
  s.script ? `script:${s.script}` : s.unit ? `unit:${s.unit}` : `manual:${s.note?.id ?? s.title}`
// What an environment still lacks that you skipped in a release there: left for later, yours to send or leave out.
export function laterIn(state: PipelineState, env: Env, config: DeployConfig): ReleaseStep[] {
  const skipped = new Set((state.deployed?.[env]?.steps ?? []).filter(s => s.status === "skipped").map(itemOf))
  return skipped.size ? releaseSteps(state, env, config).filter(s => skipped.has(itemOf(s))) : []
}
// A release's steps, as items: what each is, and its steps' titles.
export function itemsOf(steps: ReleaseStep[]) {
  const by = new Map<string, ReleaseStep[]>()
  for (const s of steps) by.set(itemOf(s), [...(by.get(itemOf(s)) ?? []), s])
  return [...by].map(([key, of]) => ({ key, title: of[0]!.unit ? `${of[0]!.repo}: ${of.length} step${of.length === 1 ? "" : "s"}` : of[0]!.title, steps: of.map(s => s.title) }))
}

// only: the items to send (what you chose of what was left for later); what you left out of an
// environment never goes there; in prod, a unit or script staging still lacks starts left out.
export function releaseSteps(state: PipelineState, env: Env, config: DeployConfig, only?: string[]): ReleaseStep[] {
  // What this environment runs already (a release before a fix): only the rest goes.
  const { units, scripts, manualDone } = notYetIn(state, env)
  const asUnit = (u: { id: string }) => ({ kind: "unit" as const, id: u.id, text: null, envs: [] })
  const planned: OrderItem[] = state.order?.length ? state.order
    : [...units.map(asUnit), ...scripts.map(x => ({ kind: "script" as const, id: x.id, text: null, envs: [] }))]
  // A fix's new units and scripts, which the plan's order does not know, go after it.
  const order: OrderItem[] = [...planned, ...units.filter(u => !planned.some(o => o.kind === "unit" && o.id === u.id)).map(asUnit),
    ...scripts.filter(x => !planned.some(o => o.kind === "script" && o.id === x.id)).map(x => ({ kind: "script" as const, id: x.id, text: null, envs: [] }))]
  const simulations: Omit<ReleaseStep, "id">[] = []
  const steps: Omit<ReleaseStep, "id">[] = []
  const released = new Set<string>()
  const notes = notesOf(order)
  for (const item of order) {
    if (item.envs.length && !item.envs.includes(env)) continue
    // What a person did there for an earlier release is done.
    if (item.kind === "manual" && item.text && !manualDone.has(item.text)) steps.push(blank("manual", item.text, { note: notes.get(item) ?? null }))
    const u = item.kind === "unit" ? units.find(x => x.id === item.id) : undefined
    if (u) steps.push(...unitSteps(u, env, config, state, released))
    const x = item.kind === "script" ? scripts.find(s => s.id === item.id) : undefined
    if (x && (!x.envs.length || x.envs.includes(env))) {
      // Its unit may already run there (a fix's script after its merge): its repo is the unit's all the same.
      const repo = (state.units ?? []).find(v => v.id === x.unit)?.repo ?? null
      simulations.push(blank("simulate", `${x.title}: simulate`, { unit: x.unit, repo, script: x.id }))
      steps.push(blank("execute", `${x.title}: run for real`, { unit: x.unit, repo, script: x.id }))
    }
  }
  const out = new Set(state.leftOut?.[env] ?? [])
  const notInStaging = env === "prod" ? new Set(laterIn(state, "staging", config).map(itemOf).filter(k => !k.startsWith("manual:"))) : new Set<string>()
  return [...simulations, ...steps].filter(s => !out.has(itemOf(s)) && (!only || only.includes(itemOf(s))))
    .map((s, i) => ({ ...s, id: `R${i + 1}`, ...(!only && notInStaging.has(itemOf(s)) ? { status: "skipped" as const, detail: "Not in staging: left out of prod" } : {}) }))
}

// ---------- rolling back ----------

// The steps that undo a release, the other way round: each merge reverted
// (its deploy runs again on the code before), a tag's deploy run again for the
// tag before; what the board cannot undo (a release PR to a branch, a repo's
// own command, data a script changed) said, for a person to do.
export function rollbackSteps(release: Release, config: DeployConfig): ReleaseStep[] {
  const undo = (s: ReleaseStep): Omit<ReleaseStep, "id">[] => {
    const base = { unit: s.unit, repo: s.repo, links: s.links }
    if (s.kind === "merge") return [blank("revert", `${s.repo}: revert ${s.links[0]?.label ?? "its merge"}`, { ...base, sha: s.sha, value: s.value })]
    // A tag the board did not push (the commit was already in prod): nothing to undo.
    if (s.kind === "tag" && !s.value) return []
    if (s.kind === "tag") return [s.previous ? blank("redeploy", `${s.repo}: deploy ${s.previous} again`, { ...base, value: s.previous }) : blank("manual", `${s.repo}: deploy the version before ${s.value} again, by hand`, base)]
    if (s.kind === "promote") return [blank("manual", `${s.repo}: roll ${s.value} back by hand (promote its deployment before)`, base)]
    if (s.kind === "execute" && s.script) return [blank("manual", `${s.title}: its data stays changed; undo it by hand if it must be (every record is in ${s.report})`, base)]
    if (s.kind === "execute") return [blank("manual", `${s.repo}: undo what "${s.value}" published, by hand${config.undo?.[s.repo ?? ""] ? ` (${config.undo[s.repo!]})` : ""}`, base)]
    return []
  }
  // A merge that went is undone even if its deploy failed or you skipped past it (it has a commit).
  return release.steps.filter(s => s.status === "done" || (s.kind === "merge" && !!s.sha)).reverse().flatMap(undo).map((s, i) => ({ ...s, id: `R${i + 1}` }))
}

// What waits for you before it starts: in prod, every step but a simulation;
// in staging, what only a person does and the check (a script for real was
// approved with its simulation). A simulation waits for you once it ends.
// A script for real whose simulation was skipped was approved by nobody: it waits for you too.
// (A script's rehearsal is its simulation; a command's, its dry run in the same repo.)
const rehearsalOf = (step: ReleaseStep, steps: ReleaseStep[]) =>
  steps.find(s => s.kind === "simulate" && s.repo === step.repo && (step.script ? s.script === step.script : !s.script))
export const isGated = (step: ReleaseStep, env: Env, steps: ReleaseStep[] = []) => step.kind !== "simulate" && (env === "prod" || step.kind === "manual" || step.kind === "check"
  || (step.kind === "execute" && !!rehearsalOf(step, steps) && rehearsalOf(step, steps)!.status !== "done"))

// The next version after the latest vX.Y.Z tag.
export function nextTag(tags: string[], bump: DeployConfig["tag"]["bump"]) {
  const versions = tags.map(t => t.trim().match(/^v(\d+)\.(\d+)\.(\d+)$/)).filter(Boolean).map(m => [+m![1]!, +m![2]!, +m![3]!] as const)
  if (!versions.length) return null
  const [a, b, c] = [...versions].sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]).at(-1)!
  const next = bump === "major" ? [a + 1, 0, 0] : bump === "minor" ? [a, b + 1, 0] : [a, b, c + 1]
  return { latest: `v${a}.${b}.${c}`, next: `v${next.join(".")}` }
}

// ---------- a deploy ----------

type Run = { name: string; status: string; conclusion: string; url: string; createdAt: string }
type Deployment = { environment: string; state: string; url: string; createdAt: string }
const NO_DEPLOY_MS = 15 * 60_000
const BAD_RUN = ["failure", "cancelled", "timed_out", "startup_failure", "action_required"]
const BAD_DEPLOY = ["failure", "error", "inactive"]
const OPEN_DEPLOY = ["pending", "queued", "in_progress", ""]

// Where a deploy is, by the runs and deployments of its commit since it
// started: none yet, one at work, one failed, or all done.
export function deployState(runs: Run[], deployments: Deployment[], since: number, now: number): Pick<ReleaseStep, "status" | "detail" | "links"> {
  const isOwn = (at: string) => Date.parse(at) >= since - 60_000
  const own = [...runs.filter(r => isOwn(r.createdAt)).map(r => ({ name: r.name, url: r.url, isBad: BAD_RUN.includes(r.conclusion), isOpen: r.status !== "completed" })),
    ...deployments.filter(d => isOwn(d.createdAt)).map(d => ({ name: d.environment, url: d.url, isBad: BAD_DEPLOY.includes(d.state), isOpen: OPEN_DEPLOY.includes(d.state) }))]
  const links = own.filter(o => o.url).map(o => ({ label: o.name, url: o.url }))
  if (!own.length) return now - since > NO_DEPLOY_MS
    ? { status: "waiting", detail: "No deploy showed up on GitHub: check it, then go on", links }
    : { status: "running", detail: "Waiting for the deploy to start", links }
  const bad = own.find(o => o.isBad)
  if (bad) return { status: "failed", detail: `${bad.name} failed`, links }
  const open = own.find(o => o.isOpen)
  if (open) return { status: "running", detail: `Deploying: ${open.name}`, links }
  return { status: "done", detail: `Deployed: ${own.map(o => o.name).join(", ")}`, links }
}

// ---------- a script's report ----------

// A CSV, quotes and all.
function rowsOf(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let isQuoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (isQuoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++
      else if (ch === '"') isQuoted = false
      else cell += ch
    } else if (ch === '"') isQuoted = true
    else if (ch === ",") row.push(cell), (cell = "")
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++
      row.push(cell), rows.push(row), (row = []), (cell = "")
    } else cell += ch
  }
  if (cell || row.length) row.push(cell), rows.push(row)
  return rows.filter(r => r.some(c => c))
}

const countBy = (rows: string[][], col: number) => rows.reduce<Record<string, number>>((n, r) => (r[col] ? { ...n, [r[col]!]: (n[r[col]!] ?? 0) + 1 } : n), {})
const said = (counts: Record<string, number>) => Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ")

// A report (scripts.md: id, action, reason, before, after, result, error):
// how many records, by action and by result, and its first rows.
export function reportOf(text: string, keep = 50) {
  const [head = [], ...rows] = rowsOf(text)
  const col = (name: string) => head.indexOf(name)
  const actions = countBy(rows, col("action"))
  const results = countBy(rows, col("result"))
  const outcome = Object.keys(results).filter(k => k !== "simulated").length ? ` · ${said(results)}` : ""
  return { head, total: rows.length, actions, results, rows: rows.slice(0, keep), text: `${rows.length} records${rows.length ? `: ${said(actions)}` : ""}${outcome}` }
}

// ---------- running a release ----------

export type Sh = (cmd: string[], options?: { cwd?: string; timeoutMs?: number }) => Promise<{ ok: boolean; out: string; err: string }>
// What a release does to the world, so that a test can stand in for it.
export type Ops = {
  sh: Sh
  now: () => number
  spawn: (cwd: string, line: string, env: Record<string, string>, log: string, exit: string) => Promise<number>
  isAlive: (pid: number) => boolean
  readText: (path: string) => Promise<string | null>
  exists: (path: string) => boolean
  secret: (name: string) => Promise<string | null> // from the keychain
  agent: (dir: string, prompt: string, log: string) => Promise<number> // an agent on its own process, that may push to a PR's branch
  prComments?: (url: string) => Promise<PrComment[] | null> // what people said on a PR (lib/github.ts pendingComments)
  judge?: (dir: string, prompt: string, log: string) => Promise<number> // a read-only agent, on its own process
  isFixing?: (key: string, url: string) => Promise<boolean> // an agent a person sent to the PR's conflicts (Resolve conflicts) is at work
}
// tested: the commit staging ran of each repo (its merge), which is what goes to prod.
// run: the release's run of the ticket: what its agents leave goes in files of their own (a step's id repeats release after release).
export type Ctx = { key: string; run?: number; summary: string; dir: string; repos: string; stages: string; tested?: Record<string, string>; config: DeployConfig; units: Unit[]; scripts: PlanScript[]; checklist: ChecklistItem[] }
type Patch = Partial<ReleaseStep>

const slugOf = (url: string | null | undefined) => url?.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? null
const prOf = (step: ReleaseStep, ctx: Ctx) => ctx.units.find(u => u.id === step.unit)?.pr ?? null
const cloneOf = (step: ReleaseStep, ctx: Ctx) => `${ctx.repos}/${step.repo}`
const must = async (ops: Ops, cmd: string[], options?: { cwd?: string; timeoutMs?: number }) => {
  const r = await ops.sh(cmd, options)
  if (!r.ok) throw new Error(r.err || `${cmd.slice(0, 3).join(" ")} failed`)
  return r.out
}
const jsonOf = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
const lines = (text: string) => text.split("\n").map(l => l.trim()).filter(Boolean)
const defaultBranch = async (slug: string, ops: Ops) => (await ops.sh(["gh", "repo", "view", slug, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"])).out || "master"

// A PR's checks, all told: none yet is pending (they have not started); one that
// needs a person or did not start is a failure, not a wait.
const FAILED_CHECKS = ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"]
const PASSED_CHECKS = ["SUCCESS", "NEUTRAL", "SKIPPED"]
export function rollupOf(checks: { conclusion?: string; state?: string; status?: string }[]): "pass" | "pending" | "fail" {
  const states = checks.map(c => (c.conclusion || c.state || c.status || "").toUpperCase())
  if (states.some(s => FAILED_CHECKS.includes(s))) return "fail"
  return states.length && states.every(s => PASSED_CHECKS.includes(s)) ? "pass" : "pending"
}

// What a step waiting for you shows: what it is about to do.
async function prepare(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops): Promise<Patch> {
  if (step.kind === "check") return { items: ctx.checklist.map(c => c.text) }
  if (step.kind === "execute") {
    const sim = release.steps.find(s => s.kind === "simulate" && s.script === step.script)
    return { detail: sim?.detail ? `Simulation: ${sim.detail}` : null, report: sim?.report ?? null }
  }
  if (step.kind === "tag") return prepareTag(step, ctx, ops)
  if (step.kind === "manual") return prepareManual(step, release, ctx, ops)
  if (step.kind === "promote") return preparePromote(step, ctx, ops)
  return {}
}

// A tag: what staging tested goes to prod, not what the default branch has now (other tickets may have
// merged since). Never a commit prod already runs (a later version has it: tagging it takes prod back),
// and never over changes prod runs that the default branch lacks (a hotfix): those go to the default
// branch first, so staging tests them with the rest. The changes it takes are the ticket's or other
// tickets'; you choose to take all, or only the ticket's on top of prod's version.
const commitsIn = (out: string) => lines(out).map(l => (l.includes("\t") ? { sha: l.slice(0, l.indexOf("\t")), subject: l.slice(l.indexOf("\t") + 1) } : { sha: "", subject: l }))
export const isTicketChange = (subject: string, key: string, prs: number[]) =>
  subject.includes(key) || prs.includes(Number(subject.match(/#(\d+)/)?.[1] ?? NaN))
async function prepareTag(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const clone = cloneOf(step, ctx)
  const git = (...args: string[]) => ops.sh(["git", "-C", clone, ...args])
  await ops.sh(["git", "-C", clone, "fetch", "-q", "--tags", "origin"], { timeoutMs: 60_000 })
  const tag = nextTag(lines((await git("tag", "--list", "v*")).out), ctx.config.tag.bump)
  const tested = ctx.tested?.[step.repo ?? ""]
  const sha = tested ?? (await must(ops, ["git", "-C", clone, "rev-parse", "origin/HEAD"]))
  if (!tag) return { sha, detail: "No vX.Y.Z tag yet: write the first one" }
  const isOnLine = (await git("merge-base", "--is-ancestor", tag.latest, sha)).ok
  const stop = isOnLine ? null : await offTheLine(sha, tag.latest, git)
  if (stop) return { sha, ...stop }
  const base = isOnLine ? tag.latest : (await must(ops, ["git", "-C", clone, "merge-base", tag.latest, sha]))
  const all = commitsIn((await git("log", "--first-parent", "--format=%H%x09%s", `${base}..${sha}`, "-n", "50")).out)
  // A change prod already runs (picked into its release line) does not go again.
  const commits: typeof all = []
  for (const c of all) if (!(await isInProd(c.sha, tag.latest, git))) commits.push(c)
  const prs = ctx.units.filter(u => u.repo === step.repo && u.pr).map(u => Number(u.pr!.split("/").pop()))
  const isOurs = (c: { subject: string }) => isTicketChange(c.subject, ctx.key, prs)
  const others = commits.filter(c => !isOurs(c)).map(c => c.subject)
  const ours = commits.filter(isOurs).map(c => c.sha).reverse()
  // Nothing prod lacks: done. Changes none of which reads as the ticket's still wait for you (never taken as done).
  if (!commits.length) return { sha, value: null, status: "done", detail: `Already in prod: ${tag.latest} has every change` }
  const line = isOnLine ? "" : ` (prod is a release line of picked changes: only ${ctx.key}'s is how it goes)`
  const what = others.length ? `: ${ours.length} of ${ctx.key}, ${others.length} of other tickets` : ""
  return { sha, value: step.value ?? tag.next, previous: tag.latest, items: commits.map(c => c.subject), ours, others,
    detail: `${commits.length} change${commits.length === 1 ? "" : "s"} not in ${tag.latest} go to prod${what}${line}${tested ? "" : " (staging's commit unknown: the default branch's head)"}` }
}
// Prod off the default branch's line: it already has the commit (a later version does), or it runs
// changes the default branch lacks (a hotfix), or it is a release line of picked changes (each also on it: go on).
async function offTheLine(sha: string, latest: string, git: (...args: string[]) => Promise<{ ok: boolean; out: string }>): Promise<Patch | null> {
  if ((await git("merge-base", "--is-ancestor", sha, latest)).ok) {
    const more = Number((await git("rev-list", "--count", `${sha}..${latest}`)).out) || 0
    return { value: null, status: "done", detail: `Already in prod: ${latest} has it, with ${more} change${more === 1 ? "" : "s"} more` }
  }
  const hotfix = lines((await git("log", "--cherry-mark", "--right-only", "--no-merges", "--format=%m%x09%s", `${sha}...${latest}`, "-n", "50")).out)
    .filter(l => l.startsWith("+")).map(l => l.slice(2))
  return hotfix.length ? { status: "failed", error: `Prod runs ${latest}, with changes the default branch lacks (${hotfix.join("; ")}). Merge them into the default branch first, so staging tests them with the rest; then Retry` } : null
}
// Whether prod's version already has a change: every commit of it (a PR's, for a merge) has its copy there.
async function isInProd(sha: string, latest: string, git: (...args: string[]) => Promise<{ ok: boolean; out: string }>) {
  if (!sha) return false
  const parents = (await git("rev-list", "--parents", "-n", "1", sha)).out.trim().split(/\s+/)
  const [head, limit] = parents.length > 2 ? [parents[2]!, parents[1]!] : [sha, `${sha}^`]
  const marks = lines((await git("cherry", latest, head, limit)).out)
  return marks.length > 0 && marks.every(m => m.startsWith("-"))
}

// Only the ticket's changes, on top of prod's version, in a worktree of their own: the commit to tag.
async function ticketOnly(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<string> {
  const clone = cloneOf(step, ctx)
  const dir = `${ctx.dir}/release/${step.repo}-${step.value}`
  await ops.sh(["git", "-C", clone, "worktree", "remove", "--force", dir])
  await must(ops, ["git", "-C", clone, "worktree", "add", "--detach", dir, step.previous!])
  try {
    for (const c of step.ours ?? []) {
      const isMerge = (await ops.sh(["git", "-C", clone, "rev-list", "--parents", "-n", "1", c])).out.trim().split(/\s+/).length > 2
      const picked = await ops.sh(["git", "-C", dir, "cherry-pick", ...(isMerge ? ["-m", "1"] : []), c])
      if (!picked.ok) {
        await ops.sh(["git", "-C", dir, "cherry-pick", "--abort"])
        throw new Error(`${ctx.key}'s changes do not go on ${step.previous} by themselves (${c.slice(0, 8)} conflicts): deploy all, or do it by hand`)
      }
    }
    return await must(ops, ["git", "-C", dir, "rev-parse", "--verify", "HEAD"])
  } finally {
    await ops.sh(["git", "-C", clone, "worktree", "remove", "--force", dir])
  }
}

// A person's step a script does (<ticket>/steps/<id>.sh, written by the build as build.md says): the
// board simulates it when the step comes (DRY_RUN=1: it only reads, and says what it would do), and
// runs it for real once you approve (DRY_RUN=0). What has no tool (an approval of Meta, the stores)
// stays a person's, with the plan's note.
const actionOf = (step: ReleaseStep, ctx: Ctx, ops: Ops) => (step.note?.id && ops.exists(`${ctx.dir}/steps/${step.note.id}.sh`) ? `${step.note.id}.sh` : null)
// Its script, if the build left one: simulated now, once.
async function prepareManual(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops): Promise<Patch> {
  const action = actionOf(step, ctx, ops)
  return action && !step.simulated ? { action, ...(await startAction({ ...step, action }, release, ctx, ops, "simulate")) } : { action }
}
async function startAction(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops, mode: "simulate" | "execute"): Promise<Patch> {
  const name = `${step.action!.replace(/\.sh$/, "")}-${release.env}-${mode}`
  const base = `${ctx.dir}/scripts/${name}`
  const pid = await ops.spawn(ctx.dir, `bash steps/${step.action}`, { STAGE: release.env, DRY_RUN: mode === "simulate" ? "1" : "0" }, `${base}.log`, `${base}.exit`)
  return { status: "running", phase: "action", pid, report: `${name}.log`, since: ops.now(), detail: mode === "simulate" ? "Simulating" : "Running for real" }
}
async function checkAction(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const base = `${ctx.dir}/scripts/${step.report!.replace(/\.log$/, "")}`
  const exit = await ops.readText(`${base}.exit`)
  if (exit === null) return ops.isAlive(step.pid ?? 0) ? {} : { status: "failed", phase: null, error: "The script stopped before it ended" }
  const log = lines((await ops.readText(`${base}.log`)) ?? "")
  const detail = log.at(-1) ?? "Done"
  if (exit.trim() !== "0") return { status: "failed", phase: null, pid: null, detail, error: `Exit ${exit.trim()}: ${log.slice(-3).join(" · ")}` }
  return step.report!.endsWith("-simulate.log") ? { status: "waiting", phase: null, pid: null, simulated: true, detail } : { status: "done", phase: null, pid: null, detail }
}

// A release PR: the commits it takes to the target, and how many of them staging did not test.
async function preparePromote(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const slug = slugOf(prOf(step, ctx))
  if (!slug) return { detail: "No PR to tell the repo by" }
  const head = await defaultBranch(slug, ops)
  const out = lines((await ops.sh(["gh", "api", `repos/${slug}/compare/${step.value}...${head}`, "--jq", ".total_commits, (.commits[] | .commit.message | split(\"\\n\")[0])"])).out)
  // It takes the default branch's head: what merged there after staging's commit was not tested.
  const tested = ctx.tested?.[step.repo ?? ""]
  const untested = tested ? Number((await ops.sh(["gh", "api", `repos/${slug}/compare/${tested}...${head}`, "--jq", ".ahead_by"])).out) || 0 : null
  const note = untested === null ? " (staging's commit unknown)" : untested ? `: ${untested} of them merged after staging's test` : ""
  return { items: out.slice(1).slice(-30), detail: `${out[0] ?? "?"} commits go from ${head} to ${step.value}${note}` }
}

// Where a script runs: a checkout of what the environment runs, once its
// repo is deployed; before that, of what is about to be (in staging, its PR's
// branch; in prod, what staging runs).
async function checkout(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops) {
  const clone = cloneOf(step, ctx)
  await must(ops, ["git", "-C", clone, "fetch", "-q", "--tags", "origin"], { timeoutMs: 60_000 })
  const shipped = release.steps.find(s => s.repo === step.repo && ["merge", "tag", "promote"].includes(s.kind) && s.status === "done")
  const branch = ctx.units.find(u => u.id === step.unit)?.branch
  const ref = shipped?.kind === "tag" ? shipped.value!
    : shipped?.kind === "promote" ? `origin/${shipped.value}`
    : !shipped && release.env === "staging" && branch ? `origin/${branch}` : "origin/HEAD"
  const path = `${ctx.dir}/release/${step.repo}`
  if (ops.exists(path)) await must(ops, ["git", "-C", path, "checkout", "-q", "--detach", ref])
  else await must(ops, ["git", "-C", clone, "worktree", "add", "-q", "--detach", path, ref])
  return path
}
// Readies a checkout for its scripts (once): the repo's own way, else its venv or its packages.
// Ready once its packages installed (.venv/.ready): a venv whose install failed is made again.
// Its Python is the repo's (.python-version, else the runtime its serverless.yml deploys), not
// whichever python3 is newest on the Mac: a package may have no build yet for that one.
const PY_PICK = `V=$(cut -d. -f1,2 .python-version 2>/dev/null); [ -z "$V" ] && V=$(grep -m1 -oE 'python3\\.[0-9]+' serverless.yml 2>/dev/null | sed 's/python//'); PY=python3; if [ -n "$V" ]; then PY=$(command -v python$V || ls -d "$HOME"/.pyenv/versions/$V*/bin/python 2>/dev/null | tail -1); [ -z "$PY" ] && PY=python3; fi`
const PY_SETUP = `if [ -f requirements.txt ] && [ ! -f .venv/.ready ]; then ${PY_PICK}; rm -rf .venv && "$PY" -m venv .venv && .venv/bin/pip install -q --disable-pip-version-check -r requirements.txt && touch .venv/.ready; fi`
const NODE_SETUP = `if [ -f package.json ] && [ ! -d node_modules ]; then if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else npm ci; fi; fi`
// What a command needs ready: a Python one, the repo's venv; a Node one, its packages; any other, both.
// (A Python script in a repo that also deploys with Node needs no npm.)
export const setupFor = (command: string) =>
  /^(python3?|\.venv\/bin\/)/.test(command.trim()) ? PY_SETUP : /^(npm|npx|pnpm|node|yarn)\b/.test(command.trim()) ? NODE_SETUP : `${PY_SETUP}; ${NODE_SETUP}`

// A repo's own command runs in its clone, on its default branch, up to date
// (its own checks may refuse anything else), with its secrets.
async function startCommand(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops): Promise<Patch> {
  const clone = cloneOf(step, ctx)
  const slug = slugOf(prOf(step, ctx))
  const branch = slug ? await defaultBranch(slug, ops) : "master"
  await must(ops, ["git", "-C", clone, "checkout", "-q", branch])
  await must(ops, ["git", "-C", clone, "pull", "-q", "--ff-only"], { timeoutMs: 60_000 })
  const env: Record<string, string> = { STAGE: release.env, ...(await secretsOf(step.repo!, ctx, ops)) }
  const mode = step.kind === "execute" ? "execute" : "simulate"
  const base = `${ctx.dir}/scripts/${step.repo}-${release.env}-${mode}`
  const pid = await ops.spawn(clone, `${ctx.config.setup[step.repo!] ?? setupFor(step.value!)} && ${step.value}`, env, `${base}.log`, `${base}.exit`)
  return { status: "running", phase: "script", pid, report: `${step.repo}-${release.env}-${mode}.csv`, since: ops.now(), detail: mode === "execute" ? "Running" : "Dry run" }
}

// A repo's variables for what runs in it (a private library's token to install it, an API key):
// every repo's ("*"), then its own; from the keychain, or the GitHub CLI's token.
async function secretsOf(repo: string, ctx: Ctx, ops: Ops): Promise<Record<string, string>> {
  const env: Record<string, string> = {}
  for (const [name, from] of Object.entries({ ...ctx.config.secrets?.["*"], ...ctx.config.secrets?.[repo] })) {
    const value = from === "gh-token" ? (await ops.sh(["gh", "auth", "token"])).out.trim() || null : from.startsWith("keychain:") ? await ops.secret(from.slice(9)) : from
    if (!value) throw new Error(from === "gh-token" ? `${name}: the GitHub CLI has no token (gh auth login), then retry` : `${name} is not in the keychain (${from.slice(9)}): add it, then retry`)
    env[name] = value
  }
  return env
}

async function startScript(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops): Promise<Patch> {
  if (!step.script && step.value) return startCommand(step, release, ctx, ops)
  const script = ctx.scripts.find(x => x.id === step.script)
  if (!script || !step.repo) throw new Error("The plan has no such script, or no repo for it")
  const cwd = await checkout(step, release, ctx, ops)
  const mode = step.kind === "execute" ? "execute" : "simulate"
  const base = `${ctx.dir}/scripts/${script.id}-${release.env}-${mode}`
  const report = `${script.id}-${release.env}-${mode}.csv`
  const env: Record<string, string> = { ...(await secretsOf(step.repo, ctx, ops)), STAGE: release.env, REPORT: `${ctx.dir}/scripts/${report}`, ...(mode === "execute" ? { EXECUTE: "true" } : {}) }
  const pid = await ops.spawn(cwd, `${ctx.config.setup[step.repo] ?? setupFor(script.command)} && ${script.command}`, env, `${base}.log`, `${base}.exit`)
  return { status: "running", phase: "script", pid, report, since: ops.now(), detail: mode === "execute" ? "Running for real" : "Simulating" }
}

async function checkScript(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const base = `${ctx.dir}/scripts/${step.report!.replace(/\.csv$/, "")}`
  const exit = await ops.readText(`${base}.exit`)
  if (exit === null) return ops.isAlive(step.pid ?? 0) ? {} : { status: "failed", error: "The script stopped before it ended" }
  const report = await ops.readText(`${ctx.dir}/scripts/${step.report}`)
  // A command leaves no report: its last line says what it did.
  const last = lines((await ops.readText(`${base}.log`)) ?? "").at(-1) ?? "Done"
  const detail = !step.script ? last : report ? reportOf(report).text : "No report: the script does not follow scripts.md"
  // A simulation waits for you to look at it; that is your yes to the release.
  if (exit.trim() === "0") return { status: step.kind === "simulate" ? "waiting" : "done", detail }
  const log = lines((await ops.readText(`${base}.log`)) ?? "").slice(-3).join(" · ")
  return { status: "failed", detail, error: `Exit ${exit.trim()}${log ? `: ${log}` : ""}` }
}

async function checkDeploy(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const slug = slugOf(prOf(step, ctx))
  if (!slug || !step.sha) return { status: "waiting", detail: "The commit it deploys is unknown: check it, then go on" }
  const runs: Run[] = jsonOf((await ops.sh(["gh", "run", "list", "-R", slug, "--commit", step.sha, "--json", "name,status,conclusion,url,createdAt", "-L", "20"])).out) ?? []
  const found: { id: number; environment: string; created_at: string }[] = jsonOf((await ops.sh(["gh", "api", `repos/${slug}/deployments?sha=${step.sha}`, "--jq", "[.[] | {id, environment, created_at}]"])).out) ?? []
  const deployments = await Promise.all(found.map(async d => {
    const s = jsonOf((await ops.sh(["gh", "api", `repos/${slug}/deployments/${d.id}/statuses?per_page=1`, "--jq", ".[0] // {} | {state, target_url}"])).out) ?? {}
    return { environment: d.environment, state: s.state ?? "", url: s.target_url ?? "", createdAt: d.created_at }
  }))
  return deployState(runs, deployments, step.since ?? 0, ops.now())
}

// A merge: the PR ready and merged, then its deploy followed. A PR with
// conflicts goes to an agent first (lib/conflicts.ts); one GitHub has not
// weighed yet waits a tick.
async function merge(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops): Promise<Patch> {
  const url = prOf(step, ctx)
  if (!url) throw new Error("The unit has no PR")
  const view = async () => jsonOf(await must(ops, ["gh", "pr", "view", url, "--json", "state,isDraft,mergeable,headRefName,headRefOid,baseRefName,mergeCommit,mergedAt,statusCheckRollup"])) ?? {}
  // The agent you sent to its conflicts is at work: it waits for it, never a second one on the branch.
  if (await ops.isFixing?.(ctx.key, url)) return { detail: "An agent resolves its conflicts (Resolve conflicts): waiting for it" }
  let pr = await view()
  // Closed on GitHub (someone saw it is not needed): nothing to merge, and an agent's push would not reach it.
  if (pr.state === "CLOSED") throw new Error(`PR #${prNumber(url)} was closed on GitHub: Skip this step if it is not needed, or reopen the PR and Retry`)
  // What people said on it comes first: what asks for a change waits for you (or an agent makes it).
  const heard = pr.state === "MERGED" ? null : await feedback(step, ctx, ops, { url, head: pr.headRefName, base: pr.baseRefName, at: pr.headRefOid ?? null })
  if (heard) return heard
  if (pr.state !== "MERGED" && pr.mergeable === "CONFLICTING") return resolveConflicts(step, release, ctx, ops, { url, repo: step.repo ?? "", head: pr.headRefName, base: pr.baseRefName })
  if (pr.state !== "MERGED" && pr.mergeable === "UNKNOWN") return { detail: "GitHub is working out whether it merges" }
  const hold = pr.state === "MERGED" ? null : await holdOf(step, url, pr, ops)
  if (hold) return hold
  if (pr.state !== "MERGED") {
    if (pr.isDraft) await must(ops, ["gh", "pr", "ready", url])
    await must(ops, ["gh", "pr", "merge", url, `--${ctx.config.mergeMethod}`], { timeoutMs: 60_000 })
    pr = await view()
  }
  // A merge that deploys nothing (the repo's own command does) is done once merged.
  if (step.value === "no-deploy") return { status: "done", sha: pr.mergeCommit?.oid ?? null, detail: "Merged" }
  return { status: "running", phase: "deploy", sha: pr.mergeCommit?.oid ?? null, since: pr.mergedAt ? Date.parse(pr.mergedAt) : ops.now(), detail: "Merged: waiting for the deploy" }
}

// What holds an open PR's merge now. One behind its base (it waited while others merged) gets their
// changes first, so what reaches the environment was checked together, never for the first time there.
// One an agent pushed to (its conflicts) or that got its base merges only once its checks pass.
async function holdOf(step: ReleaseStep, url: string, pr: { baseRefName?: string; headRefOid?: string; statusCheckRollup?: { conclusion?: string; state?: string; status?: string }[] }, ops: Ops): Promise<Patch | null> {
  const behind = await behindOf(url, pr, ops)
  if (behind > 0) {
    await must(ops, ["gh", "api", "-X", "PUT", `repos/${slugOf(url)}/pulls/${prNumber(url)}/update-branch`])
    return { updated: true, detail: `${behind} change${behind === 1 ? "" : "s"} of ${pr.baseRefName} brought in: waiting for the PR's checks` }
  }
  if (!((step.attempts ?? 0) > 0 || step.feedback?.state === "addressed" || step.updated)) return null
  const rollup = rollupOf(pr.statusCheckRollup ?? [])
  const what = step.updated ? `once ${pr.baseRefName} was brought in` : "on the commit that resolved the conflicts"
  if (rollup === "fail") throw new Error(`The checks failed ${what}: look at the PR, then Retry`)
  if (rollup === "pending") return { detail: step.updated ? `Up to date with ${pr.baseRefName}: waiting for the PR's checks` : "Conflicts resolved: waiting for the PR's checks" }
  return null
}
// How many commits of its base a PR lacks (GitHub's compare of its base with its head).
async function behindOf(url: string, pr: { baseRefName?: string; headRefOid?: string }, ops: Ops) {
  if (!pr.baseRefName || !pr.headRefOid) return 0
  const out = await ops.sh(["gh", "api", `repos/${slugOf(url)}/compare/${pr.baseRefName}...${pr.headRefOid}`, "--jq", ".behind_by"])
  return out.ok ? Number(out.out.trim()) || 0 : 0
}
// Once only: conflicts again after an agent resolved them are yours (Retry hands them over again).
const answerOf = (step: ReleaseStep, ctx: Ctx) => `${ctx.dir}/conflicts/${ctx.run ?? 0}-${step.id}-${step.attempts ?? 0}.json`
// ---------- what people said on a PR ----------

const feedbackFile = (step: ReleaseStep, ctx: Ctx, what: "judge" | "fix") => `${ctx.dir}/feedback/${ctx.run ?? 0}-${step.id}-${what}.json`
const listed = (items: Feedback["items"]) => items.map((c, i) => `${i}. ${c.author ?? "?"}${c.path ? ` (${c.path})` : ""}: ${c.body.replace(/\s+/g, " ").slice(0, 1500)}`).join("\n")
export const judgePrompt = (key: string, url: string, items: Feedback["items"], answer: string) => `[Pipeline] ${key} · comentarios de la PR

Antes de mergear ${url}, mira lo que dijeron las personas en ella:

${listed(items)}

Para cada comentario, decide si pide un cambio en el código o en la PR antes de mergear. No lo piden: una aprobación ("LGTM", "todo ok"), un agradecimiento, una pregunta ya respondida, una sugerencia marcada como opcional, una nota para más adelante, un comentario del propio pipeline. Si dudas, sí lo pide.

Escribe ${answer}: {"act": [{"i": 0, "why": "…"}]}, solo con los que piden un cambio (i: su número; why: qué piden, en una frase en español). Ninguno: {"act": []}. Solo lee: no cambies nada más.`
export const addressPrompt = (key: string, pr: { url: string; head: string; base: string }, items: Feedback["items"], clone: string, answer: string) => `[Pipeline] ${key} · aplicar los comentarios de la PR

Las personas que revisaron ${pr.url} piden estos cambios antes de mergearla:

${listed(items)}

1. En ${clone}, trae la rama ${pr.head} y aplica los cambios que piden, todos, cada uno con criterio: lo que ya está hecho en la rama no lo repitas, y lo que no tenga sentido técnico no lo apliques y di por qué. Solo esos.
2. Pasa los tests y los checks del repo que tocan lo que cambias.
3. Haz un commit y push a ${pr.head}. Nunca a ${pr.base}, nunca force push, nunca merges.
4. No contestes ni resuelvas nada en GitHub: eso lo decide la persona.
5. Escribe ${answer}: {"resolved": true | false, "reason": "…", "items": [{"i": 0, "status": "applied" | "already" | "skipped", "why": "…"}]}: en reason, el commit y los checks que pasan; en items, qué hiciste con cada comentario, por su número (applied: aplicado; already: ya estaba; skipped: no aplicado), en una o dos frases en español. Lo que pide una decisión de producto, no lo decidas tú: skipped, y resolved false.`

async function feedback(step: ReleaseStep, ctx: Ctx, ops: Ops, pr: { url: string; head: string; base: string; at: string | null }): Promise<Patch | null> {
  const fb = step.feedback
  // Looked at and clear, or yours to merge as it is (you approved it): on to the merge.
  if (fb?.state === "clear" || (fb && step.isApproved && fb.state !== "addressing")) return null
  if (fb?.state === "addressing") {
    const answer = feedbackFile(step, ctx, "fix")
    const pid = await ops.agent(ctx.dir, addressPrompt(ctx.key, pr, fb.items, cloneOf(step, ctx), answer), answer.replace(/\.json$/, ".log"))
    return { status: "running", phase: "addressing", pid, feedback: { ...fb, base: pr.at, head: pr.head }, detail: `An agent makes the ${fb.items.length === 1 ? "change" : `${fb.items.length} changes`} the comments ask for` }
  }
  if (fb || !ops.prComments || !ops.judge) return null
  const items = (await ops.prComments(pr.url)) ?? []
  if (!items.length) return { feedback: { state: "clear", items: [] } }
  const answer = feedbackFile(step, ctx, "judge")
  const pid = await ops.judge(ctx.dir, judgePrompt(ctx.key, pr.url, items, answer), answer.replace(/\.json$/, ".log"))
  return { status: "running", phase: "feedback", pid, feedback: { state: "judging", items }, detail: `${items.length} comment${items.length === 1 ? "" : "s"} on its PR: an agent looks at them` }
}
// The agent that judged the comments: none asks for a change, it merges; some do, it waits for you.
async function checkFeedback(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const fb = step.feedback!
  const text = await ops.readText(feedbackFile(step, ctx, "judge"))
  if (text === null && ops.isAlive(step.pid ?? 0)) return {}
  const act = text === null ? null : listOfJson(text)
  // No answer: every comment is yours to look at.
  const asks = act === null ? fb.items.map(c => ({ ...c, why: "The agent gave no answer: look at it" })) : act.flatMap(a => (fb.items[a.i] ? [{ ...fb.items[a.i]!, why: a.why }] : []))
  if (!asks.length) return { status: "pending", phase: null, pid: null, feedback: { ...fb, state: "clear" }, detail: "The comments on its PR ask for no change" }
  return { status: "waiting", phase: null, pid: null, feedback: { state: "act", items: asks }, items: asks.map(c => `${c.author ?? "?"}: ${c.why ?? c.body.slice(0, 200)}`),
    detail: `${asks.length} comment${asks.length === 1 ? " asks" : "s ask"} for a change on its PR` }
}
const listOfJson = (text: string): { i: number; why: string }[] | null => {
  try {
    const act = JSON.parse(text)?.act
    return Array.isArray(act) ? act.filter(a => Number.isInteger(a?.i)).map(a => ({ i: a.i, why: typeof a.why === "string" ? a.why.trim() : "" })) : null
  } catch {
    return null
  }
}
// What the agent did with each comment, by its number: its own list, else the lines of its reason
// that start with one ("3: aplicado. …").
const STATUS: Record<string, Outcome["status"]> = { applied: "applied", aplicado: "applied", already: "already", "ya estaba": "already", skipped: "skipped", "no aplicado": "skipped" }
export function outcomesIn(text: string): Map<number, Outcome> {
  const out = new Map<number, Outcome>()
  let data: any = null
  try { data = JSON.parse(text) } catch {}
  for (const x of Array.isArray(data?.items) ? data.items : [])
    if (Number.isInteger(x?.i) && STATUS[String(x.status)]) out.set(x.i, { status: STATUS[String(x.status)]!, why: String(x.why ?? "").trim() })
  if (out.size) return out
  for (const line of String(data?.reason ?? text).split("\n")) {
    const m = line.match(/^\s*(\d+)\s*[:.]\s*(aplicado|ya estaba|no aplicado|applied|already|skipped)\b[.:,]?\s*(.*)$/i)
    if (m) out.set(Number(m[1]), { status: STATUS[m[2]!.toLowerCase()]!, why: m[3]!.trim() })
  }
  return out
}
const summed = (items: Feedback["items"]) => {
  const n = (st: Outcome["status"]) => items.filter(i => i.outcome?.status === st).length
  return [n("applied") && `${n("applied")} applied`, n("already") && `${n("already")} already done`, n("skipped") && `${n("skipped")} not applied`].filter(Boolean).join(", ")
}
// The agent that made the changes: pushed, for you to look at before the merge; or why not.
async function checkAddressing(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const text = await ops.readText(feedbackFile(step, ctx, "fix"))
  if (text === null) return ops.isAlive(step.pid ?? 0) ? {} : { status: "failed", pid: null, phase: null, error: "The agent stopped without an answer: make the changes by hand, then Retry" }
  const answer = parseResolved(text)
  const outcomes = outcomesIn(text)
  const items = step.feedback!.items.map((c, i) => (outcomes.has(i) ? { ...c, outcome: outcomes.get(i)! } : c))
  const done = summed(items)
  return answer.resolved
    ? { status: "waiting", pid: null, phase: null, isApproved: false, feedback: { ...step.feedback!, state: "addressed", items }, detail: done ? `Changes pushed: ${done}` : `Changes pushed: ${answer.reason}` }
    : { status: "failed", pid: null, phase: null, feedback: { ...step.feedback!, items }, error: `The comments were not addressed: ${answer.reason}` }
}
// "Look at the comments again": the PR's comments read and judged anew (after changes, or new comments).
export function relookStep(release: Release, id: string): Release {
  const step = release.steps.find(s => s.id === id)
  if (!current(release, id) || step?.kind !== "merge" || step.status !== "waiting" || !step.feedback) throw new Error("No comments to look at again on that step")
  return withStep(release, id, { status: "pending", phase: null, pid: null, feedback: null, isApproved: false, detail: null, items: [] })
}
// "Address the comments": the agent goes on the PR's branch.
export function addressStep(release: Release, id: string): Release {
  const step = release.steps.find(s => s.id === id)
  if (!current(release, id) || step?.feedback?.state !== "act") throw new Error("No comments wait on that step")
  return withStep(release, id, { status: "pending", feedback: { ...step.feedback, state: "addressing" } })
}

async function resolveConflicts(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops, pr: ConflictPr): Promise<Patch> {
  if ((step.attempts ?? 0) >= 1) throw new Error(`Conflicts with ${pr.base} again after an agent took them on: resolve them by hand, then Retry`)
  const next = { ...step, attempts: (step.attempts ?? 0) + 1 }
  const answer = answerOf(next, ctx)
  const pid = await ops.agent(ctx.dir, conflictsPrompt(ctx.key, `el merge del release de ${ctx.key} a ${release.env}`, pr, { dir: ctx.dir, clone: cloneOf(step, ctx), stages: ctx.stages, answer }), answer.replace(/\.json$/, ".log"))
  return { status: "running", phase: "conflicts", pid, attempts: next.attempts, detail: `Conflicts with ${pr.base}: an agent resolves them` }
}
async function checkConflicts(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const text = await ops.readText(answerOf(step, ctx))
  if (text === null) return ops.isAlive(step.pid ?? 0) ? {} : { status: "failed", pid: null, error: "The agent stopped without an answer: resolve the conflicts by hand, then Retry" }
  const answer = parseResolved(text)
  return answer.resolved ? { status: "pending", phase: null, pid: null, detail: `Conflicts resolved: ${answer.reason}` } : { status: "failed", pid: null, error: `Conflicts not resolved: ${answer.reason}` }
}

async function tag(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const clone = cloneOf(step, ctx)
  const name = step.value ?? ""
  if (!/^v\d+\.\d+\.\d+$/.test(name)) throw new Error(`${name || "No tag"} is not a vX.Y.Z version`)
  if (!step.sha) throw new Error("No commit to tag")
  if (lines((await ops.sh(["git", "-C", clone, "tag", "--list", "v*"])).out).includes(name)) {
    const at = (await ops.sh(["git", "-C", clone, "rev-list", "-n", "1", name])).out
    if (at !== step.sha) throw new Error(`${name} is already there, on another commit`)
    return { status: "running", phase: "deploy", since: ops.now(), detail: `${name} was there already, on this commit: waiting for the deploy` }
  }
  const isAlone = step.scope === "ticket" && !!step.others?.length && !!step.ours?.length
  const sha = isAlone ? await ticketOnly(step, ctx, ops) : step.sha
  await must(ops, ["git", "-C", clone, "tag", name, sha])
  await must(ops, ["git", "-C", clone, "push", "origin", name], { timeoutMs: 60_000 })
  return { sha, status: "running", phase: "deploy", since: ops.now(), detail: isAlone ? `${name} pushed with only ${ctx.key}'s ${step.ours!.length} change${step.ours!.length === 1 ? "" : "s"}: waiting for the deploy` : `${name} pushed: waiting for the deploy` }
}

// A promote: a PR from the default branch to the target (the one there, or a new one).
async function promote(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const slug = slugOf(prOf(step, ctx))
  if (!slug) throw new Error("No PR to tell the repo by")
  const head = await defaultBranch(slug, ops)
  const open = jsonOf((await ops.sh(["gh", "pr", "list", "-R", slug, "--base", step.value!, "--head", head, "--state", "open", "--json", "url"])).out)?.[0]?.url
  const url = open ?? (await must(ops, ["gh", "pr", "create", "-R", slug, "--base", step.value!, "--head", head, "--title", `Release ${ctx.key}: ${ctx.summary}`, "--body", `Release of ${ctx.key}, from Agent Center.`]))
  return { status: "running", phase: "checks", since: ops.now(), links: [...step.links, { label: `Release PR #${prNumber(url)}`, url }], value: step.value, detail: "Waiting for the release checks" }
}

const NO_CHECKS_MS = 5 * 60_000
async function checkPromote(step: ReleaseStep, ops: Ops): Promise<Patch> {
  const url = step.links.find(l => l.label.startsWith("Release PR"))?.url
  if (!url) return { status: "failed", error: "The release PR is gone" }
  const pr = jsonOf(await must(ops, ["gh", "pr", "view", url, "--json", "state,statusCheckRollup,mergeCommit,mergedAt"])) ?? {}
  if (pr.state !== "MERGED") {
    const checks = pr.statusCheckRollup ?? []
    const rollup = rollupOf(checks)
    if (rollup === "fail") return { status: "failed", error: "A release check failed (or needs a person)" }
    if (rollup === "pending" && !(checks.length === 0 && ops.now() - (step.since ?? ops.now()) > NO_CHECKS_MS)) return {}
    await must(ops, ["gh", "pr", "merge", url, "--merge"], { timeoutMs: 60_000 })
    return { phase: "deploy", since: ops.now(), detail: "Merged: waiting for the deploy", ...(await mergedSha(url, ops)) }
  }
  return { phase: "deploy", since: pr.mergedAt ? Date.parse(pr.mergedAt) : ops.now(), sha: pr.mergeCommit?.oid ?? null }
}
const mergedSha = async (url: string, ops: Ops) => ({ sha: jsonOf(await must(ops, ["gh", "pr", "view", url, "--json", "mergeCommit"]))?.mergeCommit?.oid ?? null })

// A merge undone: GitHub's revert PR of it, merged; then its deploy, like a merge's.
async function revert(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const url = prOf(step, ctx)
  if (!url) throw new Error("The unit has no PR")
  const id = jsonOf(await must(ops, ["gh", "pr", "view", url, "--json", "id"]))?.id
  const out = jsonOf(await must(ops, ["gh", "api", "graphql", "-f", "query=mutation($id: ID!) { revertPullRequest(input: {pullRequestId: $id}) { revertPullRequest { url } } }", "-f", `id=${id}`]))
  const revertUrl: string | undefined = out?.data?.revertPullRequest?.revertPullRequest?.url
  if (!revertUrl) throw new Error("GitHub made no revert PR")
  await must(ops, ["gh", "pr", "merge", revertUrl, `--${ctx.config.mergeMethod}`], { timeoutMs: 60_000 })
  const pr = jsonOf(await must(ops, ["gh", "pr", "view", revertUrl, "--json", "state,mergeCommit,mergedAt"])) ?? {}
  const links = [...step.links, { label: `Revert PR #${prNumber(revertUrl)}`, url: revertUrl }]
  if (step.value === "no-deploy") return { status: "done", links, detail: "Reverted" }
  return { status: "running", phase: "deploy", links, sha: pr.mergeCommit?.oid ?? null, since: pr.mergedAt ? Date.parse(pr.mergedAt) : ops.now(), detail: "Reverted: waiting for the deploy" }
}

// A tag's deploy run again for the tag before: its last good run, rerun.
async function redeploy(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const slug = slugOf(prOf(step, ctx))
  if (!slug || !step.value) throw new Error("No repo or no tag to deploy again")
  const runs = jsonOf((await ops.sh(["gh", "run", "list", "-R", slug, "--branch", step.value, "--status", "success", "-L", "1", "--json", "databaseId"])).out) ?? []
  const runId = runs[0]?.databaseId
  if (!runId) throw new Error(`No good deploy of ${step.value} to run again`)
  await must(ops, ["gh", "run", "rerun", String(runId), "-R", slug])
  return { status: "running", phase: "rerun", runId, since: ops.now(), detail: `Deploying ${step.value} again` }
}

async function checkRerun(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  const slug = slugOf(prOf(step, ctx))!
  const run = jsonOf((await ops.sh(["gh", "run", "view", String(step.runId), "-R", slug, "--json", "status,conclusion,attempt,url"])).out) ?? {}
  const links = run.url ? [...step.links.filter(l => l.label !== "Deploy run"), { label: "Deploy run", url: run.url }] : step.links
  if (run.status !== "completed") return { links }
  return run.conclusion === "success" ? { status: "done", links, detail: `${step.value} deployed again` } : { status: "failed", links, error: `The deploy of ${step.value} ended in ${run.conclusion}` }
}

function start(step: ReleaseStep, release: Release, ctx: Ctx, ops: Ops): Promise<Patch> {
  if (step.kind === "merge") return merge(step, release, ctx, ops)
  if (step.kind === "revert") return revert(step, ctx, ops)
  if (step.kind === "redeploy") return redeploy(step, ctx, ops)
  if (step.kind === "tag") return tag(step, ctx, ops)
  if (step.kind === "promote") return promote(step, ctx, ops)
  if (step.kind === "simulate" || step.kind === "execute") return startScript(step, release, ctx, ops)
  if (step.kind === "manual" && step.action) return startAction(step, release, ctx, ops, "execute")
  return Promise.resolve({ status: "done" })
}

function check(step: ReleaseStep, ctx: Ctx, ops: Ops): Promise<Patch> {
  if (step.phase === "action") return checkAction(step, ctx, ops)
  if (step.phase === "script") return checkScript(step, ctx, ops)
  if (step.phase === "checks") return checkPromote(step, ops)
  if (step.phase === "rerun") return checkRerun(step, ctx, ops)
  if (step.phase === "conflicts") return checkConflicts(step, ctx, ops)
  if (step.phase === "feedback") return checkFeedback(step, ctx, ops)
  if (step.phase === "addressing") return checkAddressing(step, ctx, ops)
  return checkDeploy(step, ctx, ops)
}

// ---------- a person's step the board sees done ----------

const semver = (t: string) => t.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number) ?? null
const compare = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!
// What the board found that says it is done (its tag exists; its PR merged), or null.
export async function seenDone(check: ManualCheck, sh: Sh): Promise<string | null> {
  if ("merged" in check) {
    const pr = await sh(["gh", "pr", "view", check.merged, "--json", "state", "--jq", ".state"], { timeoutMs: 30_000 })
    return pr.ok && pr.out.trim() === "MERGED" ? `Done: PR #${prNumber(check.merged)} is merged` : null
  }
  const { repo, name, above } = check.tag
  const tags = await sh(["gh", "api", "--paginate", `repos/${repo}/tags`, "--jq", ".[].name"], { timeoutMs: 30_000 })
  if (!tags.ok) return null
  const all = lines(tags.out)
  const floor = above ? semver(above) : null
  const found = name ? all.find(t => t === name) : floor ? all.filter(t => semver(t) && compare(semver(t)!, floor) > 0).sort((a, b) => compare(semver(a)!, semver(b)!))[0] : undefined
  return found ? `Done: ${found} is on ${repo}` : null
}
const SEE_MS = 60_000
// A person's step the board can check, and has not looked at in a while.
const isToSee = (step: ReleaseStep, now: number) => step.kind === "manual" && !!step.note?.check && (step.status === "pending" || step.status === "waiting") && now - (step.seenAt ?? 0) >= SEE_MS
async function see(step: ReleaseStep, ops: Ops): Promise<Patch> {
  const found = await seenDone(step.note!.check!, ops.sh).catch(() => null)
  return found ? { status: "done", detail: found, seenAt: ops.now() } : { seenAt: ops.now() }
}

const isOver = (s: ReleaseStep) => s.status === "done" || s.status === "skipped"
const withStep = (release: Release, id: string, patch: Patch): Release => ({ ...release, steps: release.steps.map(s => (s.id === id ? { ...s, ...patch } : s)) })
const MOVES_A_TICK = 8

// Takes a release as far as it goes now: each step that can go on, until one
// waits (for you, or for GitHub), fails, or the release is done.
export async function advanceRelease(release: Release, ctx: Ctx, ops: Ops): Promise<{ release: Release; isDone: boolean; failed: string | null }> {
  for (let i = 0; i < MOVES_A_TICK; i++) {
    const step = release.steps.find(s => !isOver(s))
    if (!step) return { release, isDone: true, failed: null }
    // A person's step already done (its tag exists, its PR merged) goes by itself.
    if (isToSee(step, ops.now())) {
      release = withStep(release, step.id, await see(step, ops))
      if (isOver(release.steps.find(s => s.id === step.id)!)) continue
    }
    if (step.status === "waiting" || step.status === "failed") return { release, isDone: false, failed: step.status === "failed" ? step.id : null }
    let patch: Patch
    try {
      patch = step.status === "pending" && isGated(step, release.env, release.steps) && !step.isApproved
        ? { status: "waiting", ...(await prepare(step, release, ctx, ops)) }
        : step.status === "pending" ? await start(step, release, ctx, ops) : await check(step, ctx, ops)
    } catch (err) {
      patch = { status: "failed", error: (err as Error).message }
    }
    release = withStep(release, step.id, patch)
    const now = release.steps.find(s => s.id === step.id)!
    if (!isOver(now)) return { release, isDone: false, failed: now.status === "failed" ? now.id : null }
  }
  return { release, isDone: !release.steps.some(s => !isOver(s)), failed: null }
}

// Your answers to a step: go on (with the tag you chose), again, or past it.
const current = (release: Release, id: string) => release.steps.find(s => !isOver(s))?.id === id
export function approveStep(release: Release, id: string, value?: string, scope: "all" | "ticket" = "all"): Release {
  if (!current(release, id)) throw new Error("That step does not wait for you")
  const step = release.steps.find(s => s.id === id)!
  if (step.status !== "waiting" && step.status !== "pending") throw new Error("That step does not wait for you")
  // "Go on" past a deploy nobody saw: you checked it. A simulation you looked at is done.
  if (step.phase === "deploy") return withStep(release, id, { status: "done", detail: "Checked by you" })
  if (step.phase === "script" && step.status === "waiting") return withStep(release, id, { status: "done" })
  return withStep(release, id, { status: "pending", isApproved: true, ...(value?.trim() ? { value: value.trim() } : {}), ...(step.kind === "tag" ? { scope } : {}) })
}
export function retryStep(release: Release, id: string): Release {
  const step = release.steps.find(s => s.id === id)
  if (!current(release, id) || step!.status !== "failed") throw new Error("That step has not failed")
  const isTaken = step!.kind === "tag" && /already there/.test(step!.error ?? "")
  return withStep(release, id, { status: "pending", error: null, phase: null, pid: null, advice: null, attempts: 0, ...(isTaken ? { value: null, isApproved: false } : {}) })
}
// You stop a release: the step at hand fails (what it started, its pid, ends), to Retry, Skip or roll back.
export function stopRelease(release: Release): { release: Release; pid: number | null } {
  const step = release.steps.find(s => s.status !== "done" && s.status !== "skipped")
  if (!step) throw new Error("The release is over")
  return { release: withStep(release, step.id, { status: "failed", error: "Stopped by you", pid: null, phase: null }), pid: step.pid ?? null }
}
// A step you left out, back in: only while the release has not got past it.
export function unskipStep(release: Release, id: string): Release {
  const at = release.steps.findIndex(s => !isOver(s))
  const i = release.steps.findIndex(s => s.id === id)
  if (i < 0 || release.steps[i]!.status !== "skipped" || at < 0 || i < at) throw new Error("The release got past that step")
  return withStep(release, id, { status: "pending" })
}
// Past a step: the one at hand (it failed, or waits for you), or one still to come, left out of this release.
export function skipStep(release: Release, id: string): Release {
  const step = release.steps.find(s => s.id === id)
  if (!step || !(current(release, id) || step.status === "pending")) throw new Error("Only the step at hand, or one still to come, can be skipped")
  return withStep(release, id, { status: "skipped" })
}
