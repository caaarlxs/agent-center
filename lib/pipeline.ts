// A ticket taken from Jira to done by agents, one stage at a time; each stage
// a session of its own, shown in the Pipeline view only and put away once it
// ends. Refine: an agent reads the ticket (a snapshot the board writes for
// it), the code and the docs, and decides whether another agent could build
// it without asking anything. Plan: from the refinement, the work in units,
// one a repo and a PR, each with its branch, files, tests and order. Build:
// one session that hands each unit to a subagent, in order, and opens a
// draft PR per unit (it never merges nor deploys). Review: an agent reads
// the PRs against the refinement and the plan and leaves its findings; the
// blockers and majors go back to Build, on the same branches. Staging and
// Prod: no agent, the board itself takes the PRs there step by step (see
// lib/release.ts), and waits for you wherever it matters. What
// only a person decides goes to Jira as questions, each with a proposal; with the
// answers (here or in Jira) the stage goes on. Each stage keeps one session per
// ticket: every run of it (answers, a fix, Run again, Send back) goes on in it,
// with all it knew. Send back takes a ticket to an earlier stage from anywhere.
//
// The agent only reads and leaves its result in files; the board does the
// writing in Jira (comments, labels, and the statuses of jira.json: see
// jira-flow.ts), and only on tickets assigned to you.
// The stages' instructions are not here: they belong to the team, in
// <data>/pipeline/stages (refine.md, plan.md, build.md, review.md, environment.md, jira.md).
//
// The agents run clean: none of your settings, hooks, CLAUDE.md or
// connectors (they would cost tokens on every call, and the Jira one could
// write), each stage on its own model and effort.
//
// Each ticket keeps its state in <data>/pipeline/<KEY>/: state.json,
// ticket.md (the snapshot), and each stage's result: <stage>.md and <stage>.json.
// Starting over clears that and the labels, and keeps the comments: the
// questions and answers are context for the next run.

import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { openSync } from "node:fs"
import { appendFile, cp, mkdir, readFile, rename, rm } from "node:fs/promises"
import { basename, join } from "node:path"
import { DATA_DIR } from "./config"
import { writeJsonAtomic } from "./files"
import { componentsOf, descendantsOf, myName, relateTickets, assignToMe, attachTo, commentOn, createIssue, confluenceIds, confluencePage, createSubtask, issueState, remoteLinks, type ConfluencePage, labelTicket, moveToStatus, openStatuses, ticket, type Ticket, type TicketComment } from "./jira"
import { flowOf, followInJira, type Event as JiraEvent } from "./jira-flow"
import { scopeLines, scopeOf, storiesOf, type TreeTicket } from "./scope"
import { anchorOf, componentsFor, decidedForAgent, edited, newDescription, proposalsIn, ticketsOfYours, waitsOn, withProposals, type Edit, type Proposal } from "./proposals"
import { archiveOf, cleanupSteps, keptAfter, leftoversOf, wantedBranches, worktreesIn, type Archive, type Clone, type Found, type Kept as KeptBranch, type Leftover } from "./cleanup"
import { JIRA_MAX, evidenceType, filesIn, forJira, keptFiles, type EvidenceFile } from "./evidence"
import { debtIn, merged as debtMerged, ticketOf as debtTicket, type DebtEntry, type DebtItem } from "./debt"
import { claudeBinary, running } from "./launch"
import { claudeEnv } from "./proc"
import { applyAction } from "./board"
import { sessionContext, sessionSpend, type Spend } from "./usage"
import { sentBackSince } from "./sent-back"
import { questionAbout } from "./ask-about"
export { sentBackSince }
import { activityOf, timeSpent, type SlowStep } from "./activity"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { exec } from "./proc"
import { overLimits, prChecks, reposClean, type Check } from "./checks"
import { forgetPr, prStates, scenarioOf } from "./stage-extras"
import { asResult, byPerson, canFix, drafts, findingIn, forAgent, keepFound, nextId, readFound, saveImage, writeFound, type PersonFinding } from "./findings"
import { conflictsPrompt, parseResolved } from "./conflicts"
import { canJudge, gatePrompt, parseAdvice } from "./gate"
import { pendingComments } from "./github"
import { newestOf } from "./models"
import { chatPrompt, partIn, partPrompt, stepsForYou, stepsHash, type YourPart } from "./your-part"
import { readdir } from "node:fs/promises"
import { DEFAULT_CONFIG, tookUnit, advanceRelease, approveStep, releaseSteps, retryStep, rollbackSteps, skipStep, unskipStep, addressStep, relookStep, laterIn, itemOf, itemsOf, stopRelease, type DeployConfig, type OrderItem, type ManualCheck, manualStep, seenDone, type Ops, type Release, type ReleaseStep } from "./release"

export type Stage = "refine" | "plan" | "build" | "review" | "staging" | "test" | "prod" | "smoke"
const STAGE_NAMES: Stage[] = ["refine", "plan", "build", "review", "staging", "test", "prod", "smoke"]
export const isStage = (v: unknown): v is Stage => STAGE_NAMES.includes(v as Stage)
// The stages the board runs itself: a release to an environment.
export type AgentStage = Exclude<Stage, Env>
const isRelease = (stage: Stage): stage is Env => stage === "staging" || stage === "prod"
// context: why it is asked and what the answer changes, for a person.
export type Question = { id: string; question: string; proposal: string; context?: string }
// A unit of work: one repo, one PR.
export type Unit = { id: string; repo: string; subtask: string | null; subtasks?: string[]; branch: string; title: string; dependsOn: string[]; status?: "done" | "failed"; pr?: string | null }
// An item of the plan's to-do list: what gets done, in plain words, and its unit.
export type ChecklistItem = { id: string; text: string; unit: string | null }
// A script a plan runs on the data (a backfill, a migration): its unit, the
// command, when it runs and where. It simulates unless EXECUTE=true, and
// leaves a report of every record it touches (REPORT=<file.csv>).
export type Env = "staging" | "prod"
export type PlanScript = { id: string; unit: string | null; title: string; command: string; when: string; envs: Env[] }
// What a review found in a unit's PR: how bad, where, and how to fix it.
export type Severity = "blocker" | "major" | "minor"
// plain: what it means for a person who has not seen the code (who it happens to, what they see or lose,
// what the fix changes); detail and fix are for the agent that fixes it.
export type Finding = { id: string; unit: string | null; severity: Severity; file: string | null; line: number | null; title: string; detail: string; fix: string; plain?: string | null }
// What a test (in staging) or a smoke check (in prod) found of each criterion.
// untested: the test could not try it (no data, no device), which is no failure: a person checks it by hand.
// summary: what it tried, expected and found, in plain words; evidence: the technical detail.
// blocker: why a criterion went untried, in words shared by every criterion it stops; unblock: what lets it be tried.
export type TestResult = { id: string; criterion: string; status: "pass" | "fail" | "untested"; evidence: string; summary?: string; files?: EvidenceFile[]; ticket?: string | null /* the ticket of the scope its criterion is of */; blocker?: string; unblock?: string; by?: "person" /* a finding a person added (findings.ts) */ }
// A rule of the team's context (its repo) that the ticket makes untrue: the file and the words.
// quote: the words of today it makes untrue; null for a new code rule, which says what it proposes instead.
export type ContextImpact = { file: string; quote: string | null; why: string; proposal: string | null }
export type Result = { jira?: string[]; verdict: "ready" | "needs-info"; questions: Question[]; units: Unit[]; checklist: ChecklistItem[]; findings: Finding[]; fixed: string[]; scripts: PlanScript[]; order: OrderItem[]; results: TestResult[]; contextImpact: ContextImpact[]; debt: DebtItem[]; tickets?: unknown }
export type PipelineStatus = "running" | "needs-info" | "ready" | "failed"
// kept: what the run left, to see each pass of a stage apart (a plan's or a build's units, a review's findings, a test's results).
// asked: the questions a run left for you, each with your answer once you gave it (none: its proposal, taken).
export type Asked = Question & { answer?: string; isProposal?: boolean }
export type Kept = { units?: Unit[]; checklist?: ChecklistItem[]; findings?: Finding[]; results?: TestResult[]; release?: Release; asked?: Asked[]; fixing?: Fixing; time?: SlowStep[] }
// cause: why it ran, in a word or two (Sent back, Your answers…); base: what its session had spent
// before it (a stage's session goes on run after run: a run's spend is what it added).
export type Run = { n: number; stage: Stage; sessionId: string | null; startedAt: number; endedAt: number | null; status: PipelineStatus; questions: number; units: number; findings?: number; error: string | null; spend?: Spend | null; kept?: Kept; cause?: string | null; base?: Spend | null }
// What a person wrote in Jira since the last run read the ticket.
export type News = { comments: { author: string; at: number; body: string }[] }
export type PipelineState = {
  key: string
  leftOut?: Partial<Record<Env, string[]>> // what you left out of an environment for good, by item (lib/release.ts itemOf)
  summary?: string // the ticket's title, when the run started
  stage: Stage
  status: PipelineStatus
  sessionId: string | null
  pid?: number | null // the stage's process, on its own: it outlives a restart of the board
  runs: number
  startedAt: number
  endedAt: number | null
  askedAt: number | null // when the questions went to Jira
  questions: Question[]
  units?: Unit[] // the plan's, once it is ready (then the build's)
  checklist?: ChecklistItem[] // the plan's to-do list
  scripts?: PlanScript[] // the plan's scripts on the data
  order?: OrderItem[] // the plan's order for a release
  release?: Release | null // the release at hand (staging, then prod), or its rollback
  deployed?: Partial<Record<Env, Release>> // each release that ended, to roll back
  results?: TestResult[] // the last test's (or smoke check's), criterion by criterion
  contextImpact?: ContextImpact[] // the refinement's: what of the team's context the ticket changes
  checks?: Check[] // what the board checked of the last run, by itself
  checked?: string[] // the items of it the build marked done
  findings?: Finding[] // the last review's
  fixed?: string[] // the findings a build fixed since
  fixes?: string[] // the [Fix] sub-tasks a failed test opened in Jira
  fixOf?: Record<string, string> // the one open for each criterion that failed
  scope?: TreeTicket[] // everything under it assigned to you: the same piece of work (scope.ts)
  proposals?: Proposal[] // tickets the stages proposed, for you to create (proposals.ts)
  local?: boolean // a ticket not yours (an epic of the team) run for what of it is yours: nothing is written on it
  auto?: boolean // runs on by itself, stage after stage, until the review (autoNext)
  error: string | null
  history?: Run[] // every run since the last start over, the latest last
  threads?: Record<string, Turn[]> // what a person asked the agent about a question, result or finding of this run (askPipeline)
  fixing?: Fixing | null // what a build after a review or a failed test fixes, until the next test
  publishedRun?: number // the run whose end is already in Jira (a restart in the middle never writes it twice)
  sessions?: Partial<Record<AgentStage, string>> // each stage's own session: every run of it goes on in it, with all it knew
  cause?: string | null // why this run, in a word or two (shown in the runs)
  base?: Spend | null // what this run's session had spent when it started
  readAt?: number // when the last run read the ticket: what people wrote after it is news
  news?: News | null // what people wrote in Jira since then, for you to send it back with
  autoFixes?: number // the fixes a pipeline on its own started since the plan (a few, then it waits for you)
  backNote?: string | null // what you wrote when you sent it back: what the stages after it work on, not the plan's list
  time?: SlowStep[] // where this run's time went: its steps of a minute or more (activity.ts), once it ended
  found?: PersonFinding[] // what people found in staging or prod (findings.ts): read from found.json for the board, never saved here
}
export type Fixing = { from: "review" | "test"; ids: string[] }
// One question to the agent about what it left, and its answer (null while it thinks).
export type Turn = { q: string; a: string | null; at: number; error?: string | null; session?: string | null }

export const MARK = "🤖 Agent Center"
// The first words of a stage's prompt: they tell its session from yours.
export const TAG = "[Pipeline]"
export const pipelineKeyOf = (prompt?: string | null) => (prompt?.startsWith(`${TAG} `) ? (prompt.slice(TAG.length + 1).match(/^[A-Z][A-Z0-9]+-\d+/)?.[0] ?? null) : null)
export const LABELS = { on: "agent", needsInfo: "agent-needs-info", ready: "agent-ready", planned: "agent-planned", built: "agent-built", reviewed: "agent-reviewed", staging: "agent-staging", tested: "agent-tested", prod: "agent-prod", live: "agent-live" }
const ROOT = join(DATA_DIR, "pipeline")
export const STAGES_DIR = join(ROOT, "stages")
const POLL_MS = 3 * 60_000
const COMMENT_CHARS = 9_500
const PAGE_CHARS = 40_000 // a Confluence page, in the snapshot
const MAX_PAGES = 5

const dirOf = (key: string) => join(ROOT, key)
const isKey = (key: string) => /^[A-Z][A-Z0-9]+-\d+$/.test(key)

// How every agent works, whatever its stage: for the next agent, not for a person.
export const AS_AGENT = `Trabajas sin una persona delante:
- No narres entre pasos ni escribas un mensaje final: tu resultado son los ficheros.
- Escribe para el siguiente agente: listas, campos y rutas, sin prosa ni repeticiones.
- Lee solo lo que necesitas: \`git grep -n\` y rangos de líneas (\`git show <ref>:<fichero> | sed -n 'a,bp'\`), no ficheros enteros.
- El resumen (\`<etapa>.summary.md\`) es lo único para una persona, y va a Jira: lo que debe saber, en 300 palabras como máximo.
- Lo que lee una persona va en lenguaje normal, sin jerga ni nombres de campos (y si un término técnico hace falta, lo explicas en la misma frase): el resumen, cada pregunta y su \`context\` (por qué lo preguntas y qué cambia según la respuesta), el \`summary\` de cada resultado de un test (qué probaste, qué esperabas, qué pasó y por qué importa), y el \`title\` y el \`plain\` de cada hallazgo. El detalle técnico va en \`evidence\`, \`detail\` y \`fix\`.
- En lo que lee una persona no nombres lo que solo se ve en el código: ficheros, funciones, campos, ids de unidad (U1) o de criterio (CA3). Di lo que es: «el aviso por WhatsApp», «la tabla de cifras del teaser».`

// Each stage: its verb in the prompt, what its comments say, the label it
// leaves when it is done (and the ones it takes off), its model and effort,
// whether it writes in the repos, and what it asks the agent.
// model: the family; each run takes its newest model Claude Code knows (lib/models.ts).
type StageDef = { verb: string; title: string; done: string; label: string; unlabel: string[]; model: "opus" | "sonnet"; effort: string; writes: boolean; brief: (key: string, dir: string) => string }
const STAGE: Record<AgentStage, StageDef> = {
  refine: {
    verb: "refinar", title: "Refinamiento", done: "refinado: listo para planificar", label: LABELS.ready, unlabel: [LABELS.planned, LABELS.built, LABELS.reviewed], model: "opus", effort: "high", writes: false,
    brief: (key, dir) => `Eres la etapa 1 del pipeline: refinar el ticket ${key}.

1. Lee ${join(STAGES_DIR, "refine.md")} y ${join(STAGES_DIR, "environment.md")}, y síguelos.
2. El ticket entero (descripción, comentarios, padre, hijos y links) está en ${join(dir, "ticket.md")}. Las respuestas a preguntas anteriores están en sus comentarios: no vuelvas a preguntar lo que ya está respondido.
3. Escribe el refinamiento en ${join(dir, "refine.md")} y el resumen en ${join(dir, "refine.summary.md")}.
4. Escribe al final ${join(dir, "refine.json")}: {"verdict": "ready" | "needs-info", "questions": [{"id": "Q1", "question": "...", "context": "...", "proposal": "..."}]}. Solo preguntas de PRODUCTO; las técnicas las decides tú.`,
  },
  plan: {
    verb: "planificar", title: "Plan", done: "planificado: listo para construir", label: LABELS.planned, unlabel: [LABELS.ready, LABELS.built, LABELS.reviewed], model: "opus", effort: "medium", writes: false,
    brief: (key, dir) => `Eres la etapa 2 del pipeline: planificar el ticket ${key}, ya refinado.

1. Lee ${join(STAGES_DIR, "plan.md")} y ${join(STAGES_DIR, "environment.md")}, y síguelos. Si el ticket cambia datos que ya existen, lee también ${join(STAGES_DIR, "scripts.md")}.
2. El refinamiento aprobado está en ${join(dir, "refine.md")}. El ticket, al día, en ${join(dir, "ticket.md")}: sus comentarios mandan.
3. Escribe el plan en ${join(dir, "plan.md")} y el resumen en ${join(dir, "plan.summary.md")}.
4. Escribe al final ${join(dir, "plan.json")}: {"verdict": "ready" | "needs-info", "questions": [...], "units": [{"id": "U1", "repo": "...", "subtasks": ["PP-...", "PP-..."], "branch": "...", "title": "...", "dependsOn": []}], "checklist": [{"id": "C1", "text": "...", "unit": "U1"}], "scripts": [{"id": "S1", "unit": "U1", "title": "...", "command": "...", "when": "...", "envs": ["staging", "prod"]}], "release": [{"step": "manual", "text": "...", "why": "...", "how": ["...", "..."], "done": "...", "check": null, "envs": ["staging"]}, {"step": "unit", "id": "U1"}, {"step": "script", "id": "S1"}]}.`,
  },
  build: {
    verb: "construir", title: "Construcción", done: "construido: PRs abiertas", label: LABELS.built, unlabel: [LABELS.ready, LABELS.planned, LABELS.reviewed], model: "opus", effort: "high", writes: true,
    brief: (key, dir) => `Eres la etapa 3 del pipeline: construir el ticket ${key}, ya planificado.

1. Lee ${join(STAGES_DIR, "build.md")} y ${join(STAGES_DIR, "environment.md")}, y síguelos. Si plan.json tiene \`scripts\`, lee también ${join(STAGES_DIR, "scripts.md")}.
2. El plan está en ${join(dir, "plan.md")} y ${join(dir, "plan.json")}; el refinamiento, en ${join(dir, "refine.md")}; el ticket, en ${join(dir, "ticket.md")}.
3. Trabaja en ${join(dir, "work")}. Lo que ya hizo un run anterior está en ${join(dir, "build.progress.json")}: no lo repitas. Marca las tareas de la checklist del plan en ${join(dir, "build.checklist.json")} en cuanto estén hechas.
4. Si existe ${join(dir, "review.fix.json")}, la revisión ya pasó: este run arregla solo los hallazgos que lista (\`{"fix": ["F1"]}\`; detalle en ${join(dir, "review.md")}), en las mismas ramas y PRs. Sigue la sección "Arreglar la revisión" de build.md.
   Si existe ${join(dir, "test.fix.json")}, el test en staging falló y las PRs de antes ya están mergeadas y desplegadas: este run arregla solo los criterios que lista (cada uno con lo que encontró el test, su [Fix] en Jira y lo que una persona preguntó sobre él; el informe, en ${join(dir, "test.md")}). Abre PRs nuevas desde la rama por defecto, una por repo que cambias, con rama \`fix/${key}-<criterio>\`; cada unidad nueva con id X1, X2… y en \`subtasks\` las [Fix] de los criterios que arregla. Escribe un test que reproduzca cada fallo antes de arreglarlo. Un criterio con \`found\` lo encontró una persona: mira sus capturas (\`images\`, con Read) y sus enlaces (\`links\`; los de Figma, con el MCP de Figma), y deja la pantalla como dicen. En build.json lista también las unidades de antes, tal cual.
5. Escribe el resumen en ${join(dir, "build.summary.md")} y al final ${join(dir, "build.json")}: {"verdict": "ready" | "needs-info", "questions": [...], "units": [{"id": "U1", "repo": "...", "title": "...", "branch": "...", "status": "done" | "failed", "pr": "https://github.com/..." | null}], "fixed": ["F1"]}. Todas las unidades, también las que no tocas.`,
  },
  review: {
    verb: "revisar", title: "Revisión", done: "revisado", label: LABELS.reviewed, unlabel: [LABELS.ready, LABELS.planned, LABELS.built], model: "opus", effort: "high", writes: false,
    brief: (key, dir) => `Eres la etapa 4 del pipeline: revisar las PRs del ticket ${key}, ya construido.

1. Lee ${join(STAGES_DIR, "review.md")} y ${join(STAGES_DIR, "environment.md")}, y síguelos. Si plan.json tiene \`scripts\`, lee también ${join(STAGES_DIR, "scripts.md")}.
2. Las PRs están en ${join(dir, "build.json")}; el plan, en ${join(dir, "plan.md")}; el refinamiento y sus criterios de aceptación, en ${join(dir, "refine.md")}; el ticket, en ${join(dir, "ticket.md")}. El código de cada unidad está en su worktree de ${join(dir, "work")}: léelo, no lo cambies.
   Si existe ${join(dir, "test.fix.json")}, esto es un arreglo de lo que falló en staging: revisa solo las unidades nuevas (X1, X2…) contra los criterios que lista; las de antes ya están mergeadas y desplegadas.
3. Si existe ${join(dir, "review.json.prev")}, es la revisión anterior: comprueba primero que sus hallazgos están arreglados. Lo que el board ya ha comprobado de cada PR (borrador, rama, base, checks de CI, tests borrados o desactivados) está en ${join(dir, "checks.json")}: no lo repitas; cada aviso que tenga es un hallazgo que confirmas o descartas.
4. Escribe los hallazgos en ${join(dir, "review.md")} y el resumen en ${join(dir, "review.summary.md")}.
5. Escribe al final ${join(dir, "review.json")}: {"verdict": "ready" | "needs-info", "questions": [...], "findings": [{"id": "F1", "unit": "U1", "severity": "blocker" | "major" | "minor", "file": "ruta", "line": 12, "title": "...", "plain": "...", "detail": "...", "fix": "..."}]}.`,
  },
  test: {
    verb: "probar", title: "Prueba en staging", done: "probado en staging", label: LABELS.tested, unlabel: [], model: "opus", effort: "high", writes: false,
    brief: (key, dir) => `Eres la etapa de prueba del pipeline: probar el ticket ${key} en staging, ya desplegado.

1. Lee ${join(STAGES_DIR, "test.md")} y ${join(STAGES_DIR, "environment.md")}, y síguelos.
2. Los criterios de aceptación y el plan de verificación están en ${join(dir, "refine.md")}; el plan, en ${join(dir, "plan.md")}; lo desplegado, en ${join(dir, "build.json")}.
3. Solo staging. Nunca prod: ni con STAGE=prod, ni con sus tablas, ni con sus URLs.
   Si existe ${join(dir, "retest.json")}, este test sigue a un arreglo o a un cambio: sigue la sección "Después de un arreglo o un cambio" de test.md.
   Si existe ${join(dir, "not-deployed.md")}, lo que lista no está en staging: sus criterios van como untested, nunca como fail.
4. Escribe el informe en ${join(dir, "test.md")} y el resumen en ${join(dir, "test.summary.md")}.
5. Escribe al final ${join(dir, "test.json")}: {"verdict": "ready" | "needs-info", "questions": [...], "results": [{"id": "T1", "criterion": "...", "status": "pass" | "fail" | "untested", "summary": "...", "evidence": "...", "files": [{"path": "evidence/T1-desktop.png", "caption": "..."}]}]}. Guarda la evidencia de cada criterio en ${join(dir, "evidence")}.`,
  },
  smoke: {
    verb: "comprobar", title: "Comprobación en prod", done: "comprobado en prod", label: LABELS.live, unlabel: [], model: "opus", effort: "medium", writes: false,
    brief: (key, dir) => `Eres la última etapa del pipeline: comprobar el ticket ${key} en prod, ya desplegado.

1. Lee ${join(STAGES_DIR, "smoke.md")} y ${join(STAGES_DIR, "environment.md")}, y síguelos.
2. Los criterios de aceptación están en ${join(dir, "refine.md")}; la prueba de staging, en ${join(dir, "test.md")}. Si existe ${join(dir, "not-deployed.md")}, lo que lista no está en prod: sus criterios van como untested, nunca como fail.
3. Solo lectura: en prod no creas, cambias ni borras nada.
4. Escribe el informe en ${join(dir, "smoke.md")} y el resumen en ${join(dir, "smoke.summary.md")}.
5. Escribe al final ${join(dir, "smoke.json")}: {"verdict": "ready" | "needs-info", "questions": [...], "results": [{"id": "P1", "criterion": "...", "status": "pass" | "fail" | "untested", "summary": "...", "evidence": "...", "files": [{"path": "evidence/P1-desktop.png", "caption": "..."}]}]}. Guarda la evidencia de cada criterio en ${join(dir, "evidence")}.`,
  },
}
export const verbOf = (stage: AgentStage) => STAGE[stage].verb

// Clean: no user settings (your model, effort, hooks, plugins and CLAUDE.md
// come from there), no connectors; its model and effort; and, for a stage
// that writes, the repos' folder too.
// What no agent may do, enforced by Claude Code itself (the rest is checked
// after the run, and only warned of: an agent always gets to finish): merge,
// force a push, push to a default branch, or run anything for real or on
// prod. The stages that only read keep out of the repos; only the test in
// staging may reach AWS.
const NEVER = ["Bash(gh pr merge:*)", "Bash(git push --force:*)", "Bash(git push -f:*)", "Bash(git push origin master:*)", "Bash(git push origin main:*)",
  "Bash(git push origin HEAD:master:*)", "Bash(git push origin HEAD:main:*)", "Bash(EXECUTE=true:*)", "Bash(STAGE=prod:*)"]
const deniedFor = (stage: AgentStage, root: string) => [
  ...NEVER,
  ...(STAGE[stage].writes ? [] : ["Bash(git push:*)", "Bash(git commit:*)", "Bash(gh pr create:*)", `Edit(/${join(root, "repos")}/**)`, `Write(/${join(root, "repos")}/**)`]),
  ...(stage === "test" ? [] : ["Bash(aws:*)"]),
]
// The test in staging loads its test data and cleans it up with this script
// (<data>/pipeline/fixtures), run from its folder; its IAM user can write only that data.
const FIXTURES = "Bash(python3 fixtures.py:*)"
// The other stages only read the catalog: what it has, a scenario checked, the users' real contexts (nothing written).
const FIXTURES_READ = ["Bash(python3 fixtures.py catalog:*)", "Bash(python3 fixtures.py plan:*)", "Bash(python3 fixtures.py contexts:*)"]
// Figma, for the stages that read a design (not the check in prod), when the ticket
// links one: the team's Figma connection (stages/figma-mcp.json), with only the
// tools that read; the ones that write in Figma are denied.
const FIGMA_STAGES: AgentStage[] = ["refine", "plan", "build", "review", "test"]
const FIGMA_READ = ["whoami", "get_design_context", "get_metadata", "get_screenshot", "get_variable_defs", "get_figjam", "get_libraries", "search_design_system", "get_code_connect_map", "get_motion_context", "download_assets"]
const FIGMA_WRITE = ["use_figma", "generate_figma_design", "create_new_file", "upload_assets", "add_code_connect_map", "send_code_connect_mappings", "generate_diagram", "generate_image",
  "create_generative_plugin", "update_generative_plugin", "create_shader", "update_shader", "export_video", "html_to_figma", "send_code_to_figma", "weave_run_tool", "weave_run_model", "weave_upload_asset", "weave_cancel_tool_run"]
const figmaTools = (names: string[]) => names.map(n => `mcp__figma__${n}`)
export const linksFigma = (text: string) => /figma\.com\/(design|file|proto|board|make)\//.test(text)

export const argsFor = (stage: AgentStage, root = ROOT, opts: { figma?: boolean } = {}) => {
  const s = STAGE[stage]
  const figma = !!opts.figma && FIGMA_STAGES.includes(stage)
  const allowed = [...(stage === "test" ? [FIXTURES] : ["refine", "plan", "build", "review"].includes(stage) ? FIXTURES_READ : []), ...(figma ? figmaTools(FIGMA_READ) : [])]
  return ["--setting-sources", "project,local", "--strict-mcp-config", "--model", newestOf(s.model), "--effort", s.effort, ...(s.writes ? ["--add-dir", join(root, "repos")] : []),
    "--disallowedTools", ...deniedFor(stage, root), ...(figma ? figmaTools(FIGMA_WRITE) : []),
    ...(allowed.length ? ["--allowedTools", ...allowed] : []), ...(figma ? ["--mcp-config", join(root, "stages", "figma-mcp.json")] : [])]
}

const listOf = (v: unknown): any[] => (Array.isArray(v) ? v : [])
// A plan's units; a build's also say how each went and its PR.
// Every sub-task a unit covers (its "subtasks", and the single "subtask" of before), each once.
const subtasksIn = (u: any): string[] => [...new Set([...listOf(u.subtasks), u.subtask].filter(k => typeof k === "string" && k.trim()).map((k: string) => k.trim()))]
const unitsIn = (v: unknown, isBuild: boolean): Unit[] =>
  listOf(v)
    .filter(u => typeof u?.repo === "string" && u.repo.trim() && typeof u?.title === "string" && u.title.trim())
    .map((u, i) => ({ id: String(u.id ?? `U${i + 1}`), repo: u.repo.trim(), subtask: typeof u.subtask === "string" && u.subtask ? u.subtask : null, subtasks: subtasksIn(u),
      branch: String(u.branch ?? ""), title: u.title.trim(), dependsOn: listOf(u.dependsOn).map(String),
      ...(isBuild ? { status: u.status === "done" ? ("done" as const) : ("failed" as const), pr: typeof u.pr === "string" && u.pr ? u.pr : null } : {}) }))

const SEVERITIES: Severity[] = ["blocker", "major", "minor"]
const textOf = (v: unknown) => (typeof v === "string" ? v.trim() : "")
const findingsIn = (v: unknown): Finding[] =>
  listOf(v)
    .filter(f => textOf(f?.title))
    .map((f, i) => ({ id: String(f.id ?? `F${i + 1}`), unit: textOf(f.unit) || null, severity: SEVERITIES.includes(f.severity) ? f.severity : "minor",
      file: textOf(f.file) || null, line: Number.isInteger(f.line) ? f.line : null, title: textOf(f.title), detail: textOf(f.detail), fix: textOf(f.fix), ...(textOf(f.plain) ? { plain: textOf(f.plain) } : {}) }))
const ENVS: Env[] = ["staging", "prod"]
const scriptsIn = (v: unknown): PlanScript[] =>
  listOf(v)
    .filter(x => textOf(x?.title) && textOf(x?.command))
    .map((x, i) => ({ id: String(x.id ?? `S${i + 1}`), unit: textOf(x.unit) || null, title: textOf(x.title), command: textOf(x.command), when: textOf(x.when),
      envs: ENVS.filter(e => listOf(x.envs).includes(e)) }))
const orderIn = (v: unknown): OrderItem[] =>
  listOf(v)
    .filter(x => ["unit", "script", "manual"].includes(x?.step) && (x.step === "manual" ? textOf(x.text) : textOf(x.id)))
    .map(x => ({ kind: x.step, id: textOf(x.id) || null, text: textOf(x.text) || null, envs: ENVS.filter(e => listOf(x.envs).includes(e)),
      ...(x.step === "manual" ? { note: { why: textOf(x.why) || null, how: listOf(x.how).map(textOf).filter(Boolean), done: textOf(x.done) || null, check: checkIn(x.check) } } : {}) }))
// A check the board can run itself: a tag in a GitHub repo (by name, or any above a version), or a PR merged.
const REPO = /^[\w.-]+\/[\w.-]+$/
const VERSION = /^v?\d+\.\d+\.\d+$/
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/
export function checkIn(v: any): ManualCheck | null {
  if (PR_URL.test(textOf(v?.merged))) return { merged: textOf(v.merged) }
  const repo = textOf(v?.tag?.repo), name = textOf(v?.tag?.name), above = textOf(v?.tag?.above)
  return REPO.test(repo) && (VERSION.test(name) || VERSION.test(above)) ? { tag: { repo, name: VERSION.test(name) ? name : null, above: VERSION.test(above) ? above : null } } : null
}
const resultsIn = (v: unknown): TestResult[] =>
  listOf(v)
    .filter(r => textOf(r?.criterion))
    .map((r, i) => ({ id: String(r.id ?? `T${i + 1}`), criterion: textOf(r.criterion), status: r.status === "pass" || r.status === "untested" ? (r.status as TestResult["status"]) : ("fail" as const), evidence: textOf(r.evidence), ...(textOf(r.summary) ? { summary: textOf(r.summary) } : {}), ...(/^[A-Z][A-Z0-9]+-\d+$/.test(textOf(r.ticket)) ? { ticket: textOf(r.ticket) } : {}), files: filesIn(r.files), ...blockerOf(r) }))
// Why an untried criterion went untried, and what lets it be tried: only on one that went untried.
const blockerOf = (r: any) => (r?.status === "untested" && textOf(r.blocker) ? { blocker: textOf(r.blocker), ...(textOf(r.unblock) ? { unblock: textOf(r.unblock) } : {}) } : {})
// Only with the words it makes untrue: else it is no impact at all.
const impactIn = (v: unknown): ContextImpact[] =>
  listOf(v).filter(x => textOf(x?.file) && (textOf(x?.quote) || textOf(x?.proposal)))
    .map(x => ({ file: textOf(x.file), quote: textOf(x.quote) || null, why: textOf(x.why), proposal: textOf(x.proposal) || null }))
// The repos an impact asks to change: a repo's own rules go by its name
// ("deale-frontend/docs/rules/…"); the rest is the team's context.
export const impactRepos = (impacts: ContextImpact[], repos: string[], contextRepo: string) => [
  ...new Set(impacts.map(i => repos.find(r => r !== contextRepo && i.file.startsWith(`${r}/`)) ?? contextRepo)),
]
// The criteria a test (or a smoke check) found failing.
export const failing = (results: TestResult[] | undefined) => (results ?? []).filter(r => r.status === "fail")
// The criteria it could not try: they wait for a person before prod.
export const untried = (results: TestResult[] | undefined) => (results ?? []).filter(r => r.status === "untested")
// Criteria a person checked by hand: they pass, saying so.
export const checkedByHand = (results: TestResult[], ids: string[], on: string) =>
  results.map(r => (r.status === "untested" && ids.includes(r.id) ? { ...r, status: "pass" as const, evidence: `Comprobado a mano el ${on}. ${r.evidence}`.trim() } : r))
// The findings that stop a ticket: they go back to Build.
export const blocking = (findings: Finding[] | undefined) => (findings ?? []).filter(f => f.severity !== "minor")
// The findings a build after a review fixes: the ones you chose, else the
// ones that stop the ticket.
export const toFixNow = (findings: Finding[] | undefined, chosen?: string[]) =>
  (chosen ? (findings ?? []).filter(f => chosen.includes(f.id)) : blocking(findings)).map(f => f.id)
// What a build after a failed test fixes (test.fix.json): the criteria you chose, else
// every one that failed; each with what the test found, its [Fix] and what a person asked about it.
// A finding of a person (findings.ts) comes with what it says, its images and its links.
export const testFix = (state: Pick<PipelineState, "results" | "fixOf" | "threads">, chosen?: string[], found: PersonFinding[] = [], dir = "") =>
  failing(state.results).filter(r => !chosen || chosen.includes(r.id)).map(r => {
    const f = found.find(x => x.id === r.id)
    return {
      id: r.id, criterion: r.criterion, summary: r.summary ?? null, evidence: r.evidence, subtask: state.fixOf?.[r.id] ?? null,
      asked: (state.threads?.[`result:${r.id}`] ?? []).filter(t => t.a).map(t => ({ q: t.q, a: t.a })),
      ...(f ? { found: forAgent(f, dir) } : {}),
    }
  })
// A build fixes what failed in the test, or (staging, prod or its check done) what a person found there.
const FIXES_FAILS: Stage[] = ["staging", "prod", "smoke"]
export const fixesTest = (state: Pick<PipelineState, "stage" | "status" | "results"> | null) =>
  !!state && (state.stage === "test" || (FIXES_FAILS.includes(state.stage) && state.status === "ready" && failing(state.results).length > 0))
// A test (or a check in prod) of only what is new (retest.json): after a fix of a failed test, what
// was fixed and what failed or was not tried before; after a Send back, the change you asked for.
// Either way, the repos the last release took there; the criteria it does not test keep their result.
export function retestOf(state: Pick<PipelineState, "fixing" | "results" | "units" | "release" | "history" | "backNote">, stage: "test" | "smoke" = "test") {
  const repos = [...new Set(releasedUnits(state).map(u => u.repo))]
  if (stage === "test" && state.fixing?.from === "test") {
    const fixed = state.fixing.ids
    const before = (state.results ?? []).filter(r => r.status !== "pass" && !fixed.includes(r.id)).map(r => r.id)
    return { fixed, before, repos }
  }
  if (sentBackSince(state, stage)) return { change: state.backNote ?? "Lo que dice sent-back.md", repos }
  return null
}
// A test of only what is new keeps the results of before it did not test again.
export const withEarlier = (earlier: TestResult[], now: TestResult[]) => [...earlier.filter(r => !now.some(n => n.id === r.id)), ...now]
// The results of the last test that ended, unless a refinement or a plan ran after it (its criteria may have changed).
export function earlierResults(state: Pick<PipelineState, "stage" | "history" | "runs">): TestResult[] {
  const runs = (state.history ?? []).filter(r => r.n < state.runs)
  const last = runs.findLast(r => r.stage === state.stage && r.status === "ready" && r.kept?.results)
  return last && !runs.some(r => r.n > last.n && (r.stage === "refine" || r.stage === "plan")) ? last.kept!.results! : []
}

// The [Fix] sub-tasks of what fails now (all of them, before a test has results).
export const fixesNow = (state: Pick<PipelineState, "results" | "fixOf" | "fixes" | "fixing">) => {
  if (state.fixing?.from === "review") return []
  const ids = state.fixing?.from === "test" ? state.fixing.ids : state.results?.length && state.fixOf ? failing(state.results).map(r => r.id) : null
  return ids ? ids.map(id => state.fixOf?.[id]).filter((k): k is string => !!k) : (state.fixes ?? [])
}
// The units a build moves in Jira: after a review, the ones its chosen findings are in; else the ones staging does not run yet.
export const unitsNow = (state: Pick<PipelineState, "units" | "deployed" | "fixing" | "findings">) => {
  if (state.fixing?.from !== "review") return unshipped(state)
  const ins = new Set((state.findings ?? []).filter(f => state.fixing!.ids.includes(f.id)).map(f => f.unit))
  return (state.units ?? []).filter(u => ins.has(u.id))
}
// The units a release to staging took there: the ones with a step that went.
export const releasedUnits = (state: Pick<PipelineState, "units" | "release">) => {
  const went = new Set((state.release?.steps ?? []).filter(s => s.status === "done").map(s => s.unit))
  return (state.units ?? []).filter(u => went.has(u.id))
}
// The units staging does not run yet: the ones a build after a failed test adds.
export const unshipped = (state: Pick<PipelineState, "units" | "deployed">) => {
  const merged = (state.deployed?.staging?.steps ?? []).filter(s => s.kind === "merge" && s.status === "done")
  return (state.units ?? []).filter(u => !tookUnit(merged, u))
}

// The to-do items the build marked done (build.checklist.json: {"done": [...]} or a list).
export function checkedIn(text: string | null): string[] {
  try {
    const data = text ? JSON.parse(text) : null
    return listOf(Array.isArray(data) ? data : data?.done).map(String)
  } catch {
    return []
  }
}

// What a build left undone: the units without a PR, or none at all.
export function unbuilt(units: Unit[]): string | null {
  if (!units.length) return "The build left no units"
  const left = units.filter(u => u.status !== "done" || !u.pr).map(u => u.id)
  return left.length ? `No PR for ${left.join(", ")}` : null
}

// The agent's <stage>.json: a verdict, the questions when it needs info, and
// a plan's units.
export function parseResult(text: string, stage: Stage): Result {
  const data = JSON.parse(text)
  if (data?.verdict !== "ready" && data?.verdict !== "needs-info") throw new Error(`${stage}.json has no verdict`)
  const questions: Question[] = listOf(data.questions)
    .filter(q => typeof q?.question === "string" && q.question.trim())
    .map((q, i) => ({ id: String(q.id ?? `Q${i + 1}`), question: q.question.trim(), proposal: String(q.proposal ?? "").trim(), ...(textOf(q.context) ? { context: textOf(q.context) } : {}) }))
  if (data.verdict === "needs-info" && !questions.length) throw new Error(`${stage}.json needs info but asks nothing`)
  const units = unitsIn(data.units, stage === "build")
  const checklist: ChecklistItem[] = listOf(data.checklist)
    .filter(c => typeof c?.text === "string" && c.text.trim())
    .map((c, i) => ({ id: String(c.id ?? `C${i + 1}`), text: c.text.trim(), unit: typeof c.unit === "string" && c.unit ? c.unit : null }))
  if (stage === "plan" && data.verdict === "ready" && !units.length) throw new Error("plan.json is ready but has no units")
  return { verdict: data.verdict, questions, units, checklist, findings: findingsIn(data.findings), fixed: listOf(data.fixed).map(String), scripts: scriptsIn(data.scripts), order: orderIn(data.release), results: resultsIn(data.results), contextImpact: impactIn(data.contextImpact), debt: debtIn(data.debt), tickets: data.tickets, ...(Array.isArray(data.jira) ? { jira: data.jira.map(String) } : {}) }
}

// The questions in Jira (Markdown, shown formatted): each under its own title, its context,
// and its proposal set apart; a rule between them.
export const questionsComment = (key: string, questions: Question[], stage: AgentStage) =>
  `${MARK} · ${STAGE[stage].title} de ${key}\n\nAntes de implementar faltan **${questions.length} ${questions.length === 1 ? "decisión" : "decisiones"}**. Cada una trae una propuesta: si vale, basta con responder "ok" (o "ok a todas").\n\n` +
  questions.map(q => `---\n\n### ${q.id}. ${q.question}${q.context ? `\n\n${q.context}` : ""}\n\n**Propuesta**\n\n${q.proposal || "—"}`).join("\n\n")

// Your answers, for the agent: each with what you talked over with it about the question first.
export function answersWhy(state: Pick<PipelineState, "runs" | "questions" | "threads">, answers: Record<string, string>) {
  const talk = (id: string) => (state.threads?.[questionAbout(state.runs, id)] ?? []).filter(t => t.a).map(t => `  - La persona preguntó: ${t.q}\n    Respondiste: ${t.a}`).join("\n")
  return `Te han contestado las preguntas (también están en ticket.md):\n\n` + state.questions.map(q => {
    const said = talk(q.id)
    return `${q.id}. ${q.question}\n→ ${answers[q.id]?.trim() || `${q.proposal || "—"} (tu propuesta, aceptada)`}${said ? `\n  Lo que hablasteis antes en una copia de tu sesión:\n${said}` : ""}`
  }).join("\n\n") + `\n\nSi algo sigue sin estar claro, pregunta otra vez (needs-info); si no, sigue.`
}

// Your answers: a question left blank takes its proposal.
export const answersComment = (questions: Question[], answers: Record<string, string>) =>
  `Respuestas a las preguntas del pipeline\n\n` +
  questions.map(q => `${q.id}. ${q.question}\n→ ${answers[q.id]?.trim() || q.proposal || "—"}`).join("\n\n")

// What a person wrote, not the board: its marked comments, its answers, the PRs it links.
const BOARD_WORDS = [MARK, "Respuestas a las preguntas del pipeline", "PR: ", "PRs:"]
export const isPersons = (c: TicketComment) => !BOARD_WORDS.some(w => c.body.trimStart().startsWith(w))
// A person wrote in the ticket after the questions.
export const answeredAfter = (comments: TicketComment[], since: number) =>
  comments.some(c => c.at > since && isPersons(c))
// What people wrote since the last run read the ticket.
export const newsOf = (comments: TicketComment[], since: number): News | null => {
  const found = comments.filter(c => c.at > since && isPersons(c)).map(c => ({ author: c.author, at: c.at, body: c.body }))
  return found.length ? { comments: found } : null
}

const date = (at: number) => (at ? new Date(at).toISOString().slice(0, 10) : "—")

// The ticket as the agent reads it: all of it, its parent, its sub-tasks
// (each whole) and its links.
const subtasksLine = (c: Ticket) => (c.children?.length ? `\n\nSubtareas:\n${c.children.map(g => `- ${g.key} · ${g.summary} (${g.status})`).join("\n")}` : "")
export function snapshotOf(t: Ticket, parent: Ticket | null, children: Ticket[], pages: ConfluencePage[] = []): string {
  const parts = [
    `# ${t.key} · ${t.summary}`,
    `Tipo: ${t.type ?? "—"} · Estado: ${t.status} · Prioridad: ${t.priority ?? "—"} · Asignado: ${t.assignee ?? "nadie"} · Reporter: ${t.reporter ?? "—"}`,
    `## Descripción\n\n${t.description || "(sin descripción)"}`,
    `## Comentarios\n\n${t.comments.length ? t.comments.map(c => `**${c.author} · ${date(c.at)}**\n\n${c.body}`).join("\n\n---\n\n") : "(ninguno)"}`,
  ]
  if (t.parent) parts.push(`## Padre: ${t.parent.key} · ${t.parent.summary}\n\n${parent?.description || "(sin descripción)"}`)
  if (children.length) parts.push(`## Hijos\n\n${children.map(c => `### ${c.key} · ${c.summary} (${c.status})\n\n${c.description || "(sin descripción)"}${subtasksLine(c)}`).join("\n\n")}`)
  if (t.links.length) parts.push(`## Links\n\n${t.links.map(l => `- ${l.how} ${l.ticket.key} · ${l.ticket.summary} (${l.ticket.status})`).join("\n")}`)
  for (const p of pages) parts.push(`## Confluence: ${p.title} (versión ${p.version})\n\n${p.url}\n\n${p.md.slice(0, PAGE_CHARS)}${p.md.length > PAGE_CHARS ? "\n\n(…recortado)" : ""}`)
  return parts.join("\n\n") + "\n"
}

// ---------- the state ----------

// A state.json, with its run in the history (a state from before the history has none).
export async function stateIn<S extends PipelineState>(dir: string): Promise<S | null> {
  try {
    return withRun(JSON.parse(await readFile(join(dir, "state.json"), "utf8"))) as S
  } catch {
    return null
  }
}
const stateOf = (key: string) => stateIn(dirOf(key))
// The state with its run in the history: added the first time, then kept up to date.
export const withScripts = (before: PlanScript[] = [], now: PlanScript[]) => [...before.filter(x => !now.some(n => n.id === x.id)), ...now]
// A build's unit keeps what the plan said of it that the build does not say: its sub-tasks (Jira follows
// them) and what it depends on.
export const withUnits = (before: Unit[] = [], now: Unit[]) => [...before.filter(u => !now.some(n => n.id === u.id)), ...now.map(n => {
  const was = before.find(b => b.id === n.id)
  return was ? { ...n, subtask: n.subtask ?? was.subtask, subtasks: n.subtasks?.length ? n.subtasks : was.subtasks, dependsOn: n.dependsOn?.length ? n.dependsOn : was.dependsOn } : n
})]

// What a build did in its own pass: after a review, the units its fixed findings
// were in; after a failed test, its new units (staging runs the rest); else all.
const builtNow = (s: PipelineState) => {
  const units = s.units ?? []
  const fixedIn = new Set((s.findings ?? []).filter(f => s.fixed?.includes(f.id)).map(f => f.unit))
  if (fixedIn.size) return units.filter(u => fixedIn.has(u.id))
  return s.deployed?.staging ? unshipped(s) : units
}
// What a run that ended left, by its stage.
const leftBy = (s: PipelineState): Kept | undefined => {
  // A release to an environment, once it ended (well, or not): its steps, as they went.
  if (isRelease(s.stage)) return s.status !== "running" && s.release?.env === s.stage ? { release: s.release } : undefined
  if (s.status !== "ready" && s.status !== "needs-info") return undefined
  if (s.stage === "plan") return { units: s.units ?? [], ...(s.checklist ? { checklist: s.checklist } : {}) }
  if (s.stage === "build") return { units: builtNow(s), ...(s.fixing ? { fixing: s.fixing } : {}) }
  if (s.stage === "review") return { findings: s.findings ?? [] }
  if (s.stage === "test" || s.stage === "smoke") return { results: s.results ?? [] }
  return undefined
}
// And the questions it asked you, whatever its stage.
const keptOf = (s: PipelineState): Kept | undefined => {
  const left = leftBy(s)
  const time = s.time?.length ? { time: s.time } : {}
  const kept = left || s.time?.length ? { ...left, ...time } : undefined
  return s.status === "needs-info" && s.questions.length ? { ...kept, asked: s.questions } : kept
}
// Your answers, kept in the run that asked: a question left blank took its proposal.
export const withAnswers = (history: Run[], n: number, questions: Question[], answers: Record<string, string>): Run[] =>
  history.map(r => r.n !== n ? r : { ...r, kept: { ...r.kept, asked: questions.map(q => {
    const answer = answers[q.id]?.trim()
    return answer ? { ...q, answer } : { ...q, answer: q.proposal, isProposal: true }
  }) } })
export function withRun(s: PipelineState): PipelineState {
  const kept = keptOf(s)
  const run: Run = { n: s.runs, stage: s.stage, sessionId: s.sessionId, startedAt: s.startedAt, endedAt: s.endedAt, status: s.status, questions: s.questions.length, units: s.units?.length ?? 0, ...(s.stage === "review" ? { findings: s.findings?.length ?? 0 } : {}), error: s.error, ...(kept ? { kept } : {}), ...(s.cause ? { cause: s.cause } : {}), ...(s.base ? { base: s.base } : {}) }
  return { ...s, history: [...(s.history ?? []).filter(r => r.n !== s.runs), run].sort((a, b) => a.n - b.n) }
}
const save = (s: PipelineState) => writeJsonAtomic(join(dirOf(s.key), "state.json"), withRun(s), { pretty: true })
// One writer of a ticket's state at a time: what reads it, waits and writes it back
// (a stage's end, a release's tick, your Stop auto or step) takes its turn, so none undoes another.
const locks = new Map<string, Promise<unknown>>()
export function locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
  locks.set(key, next.catch(() => {}))
  return next
}
// The tickets a start is under way on (it reads Jira a while before it says so): a second start waits for none.
const starting = new Set<string>()
const readText = (path: string) => readFile(path, "utf8").catch(() => null)
const jsonOf = (text: string | null): any => {
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return null
  }
}
// Each run with what its session spent, read from its transcript (only what
// was added since the last look): never saved, so it is always the session's own.
// A session that goes on run after run: each run's is what it added, up to where the next one started.
export const withSpend = async <S extends PipelineState>(s: S): Promise<S> => {
  const history = s.history ?? []
  const totals = new Map(await Promise.all([...new Set(history.map(r => r.sessionId).filter((id): id is string => !!id))].map(async id => [id, await sessionSpend(id)] as const)))
  return { ...s, history: history.map(r => ({ ...r, spend: r.sessionId ? spentIn(r, history, totals.get(r.sessionId) ?? null) : null })) }
}
export function spentIn(r: Run, history: Run[], total: Spend | null): Spend | null {
  const next = history.find(x => x.n > r.n && x.sessionId === r.sessionId && x.base)
  return minus(next?.base ?? total, r.base ?? null)
}
const minus = (a: Spend | null, b: Spend | null): Spend | null =>
  a && b ? { ...a, input: a.input - b.input, output: a.output - b.output, cacheRead: a.cacheRead - b.cacheRead, cacheWrite: a.cacheWrite - b.cacheWrite, cost: a.cost - b.cost } : a

// The state and each stage's document, for the ticket's view. A run whose
// session is gone without a result (the board restarted) is a failed one.
export async function pipelineOf(key: string) {
  if (!isKey(key)) throw new Error("Not a ticket key")
  let state = await stateOf(key)
  // A run from before the stages ran on their own: gone with the board that started it.
  if (state?.status === "running" && !state.pid && state.sessionId && !running.has(state.sessionId) && !(await readText(join(dirOf(key), `${state.stage}.json`)))) {
    state = { ...state, status: "failed", error: "The session ended without a result", endedAt: Date.now() }
    await save(state)
  }
  // A stage's document, and its summary in plain words (the build has only its summary).
  const read = (stage: Stage, end: string) => (state ? readText(join(dirOf(key), `${stage}${end}`)) : Promise.resolve(null))
  const docOf = async (stage: Stage) => ({ [stage]: await read(stage, ".md") })
  const summaries = Object.fromEntries(await Promise.all(SUMMED.map(async stage => [stage, await read(stage, ".summary.md")] as const)))
  // What runs put aside left: their folders, and the branches you kept when one went.
  const putAside = (await archivesOf(key)).length + (await keptBranchesOf(key)).length
  const urls = (state?.units ?? []).map(u => u.pr).filter((p): p is string => !!p)
  const fixes = await prFixes(key, urls)
  const prs = await prStates(urls, releaseOps.sh)
  const scenario = state ? scenarioOf(jsonOf(await readText(join(dirOf(key), "scenario.json")))) : null
  const stageDocs = Object.assign({}, ...(await Promise.all(SUMMED.map(docOf))))
  return { putAside, docs: await runDocs(key), files: await ticketFiles(key), state: state && (await forBoard(state)), ...stageDocs, summaries, prs, fixes, scenario, preview: await previewOf(state), yourPart: await yourPartOf(state), later: await laterOf(state), steps: await stepScriptsOf(key) }
}

// A state as the board shows it: with what each run spent and what people found (found.json).
const forBoard = async (s: PipelineState): Promise<PipelineState> => ({ ...(await withSpend(s)), found: await readFound(dirOf(s.key)) })

// The scripts of a person's steps the build left (<ticket>/steps/<id>.sh, lib/release.ts), by step id:
// the board shows them with the commands to run them by hand.
export type StepScripts = { dir: string; scripts: Record<string, string> }
export async function stepScriptsOf(key: string): Promise<StepScripts> {
  const names = (await readdir(join(dirOf(key), "steps")).catch(() => [] as string[])).filter(n => /^M\d+\.sh$/.test(n))
  return { dir: dirOf(key), scripts: Object.fromEntries(await Promise.all(names.map(async n => [n.replace(/\.sh$/, ""), (await readText(join(dirOf(key), "steps", n))) ?? ""] as const))) }
}

// What the running stage does now: its session's steps and subagents, and,
// while it builds, how far each unit got (build.progress.json).
export async function pipelineActivity(key: string) {
  if (!isKey(key)) throw new Error("Not a ticket key")
  const state = await stateOf(key)
  if (state?.status !== "running" || !state.sessionId) return { steps: [], helpers: [], units: [], checked: [] }
  return { ...(await activityOf(state.sessionId, state.startedAt)), ...(await buildProgress(dirOf(key))) }
}

// How far a build got: each unit (build.progress.json) and the to-dos it marked done.
export async function buildProgress(dir: string) {
  const progress = await readText(join(dir, "build.progress.json"))
  let units: Unit[] = []
  try {
    const data = progress ? JSON.parse(progress) : null
    units = unitsIn(Array.isArray(data) ? data : data?.units, true)
  } catch {}
  return { units, checked: checkedIn(await readText(join(dir, "build.checklist.json"))) }
}

// ---------- the stage ----------

// A ticket that takes in more (its scope): all of it is one piece of work.
const asScope = (scope: TreeTicket[] = []) =>
  scope.length ? `\n\nEl trabajo es todo el alcance de ticket.md («Tu alcance»): esos tickets son una sola pieza de trabajo, con un solo resultado. Si es grande, reparte con subagentes a tu criterio y junta tú el resultado.` : ""
// What every prompt of a stage ends with: what it asks, the scope, how agents work, and no Jira.
const askOf = (key: string, dir: string, stage: AgentStage, scope: TreeTicket[], why: string | null = null) =>
  `${STAGE[stage].brief(key, dir)}${asScope(scope)}${why ? `\n\nPor qué esta etapa ahora:\n${why}` : ""}\n\n${AS_AGENT}\n\nNo escribas en Jira${STAGE[stage].writes ? "" : " ni en los repos"}: el board publica lo que dejas en tus ficheros.`
const promptFor = (key: string, dir: string, stage: AgentStage, scope: TreeTicket[] = [], why: string | null = null) =>
  `${TAG} ${key} · ${STAGE[stage].verb}\n\n${askOf(key, dir, stage, scope, why)}`
// The same stage again, in its own session: it knows the ticket, the code and what it decided;
// it reads what changed and redoes only that.
export const continuePrompt = (key: string, dir: string, stage: AgentStage, scope: TreeTicket[] = [], why: string | null = null) => `${TAG} ${key} · ${STAGE[stage].verb} (continúa)

Vuelves a la etapa de ${STAGE[stage].title.toLowerCase()} de ${key}. Es la misma conversación de tus runs anteriores: ya conoces el ticket, el código y lo que decidiste, y por qué.

Por qué vuelves:
${why ?? "Las etapas de antes han vuelto a pasar o el ticket ha cambiado: revisa qué cambia."}

Antes de nada:
- Lee otra vez ${join(dir, "ticket.md")}: el board lo acaba de escribir al día (comentarios, respuestas, alcance).
- Tus ficheros del último run están con .prev (${stage}.json.prev, ${stage}.md.prev, ${stage}.summary.md.prev). Parte de ellos: rehaz solo lo que cambia y mantén lo que sigue valiendo. Los de las etapas de antes pueden haber cambiado también.
- Escribe otra vez todos tus ficheros de salida, enteros.

Lo que pide tu etapa, por si lo necesitas:
${askOf(key, dir, stage, scope)}`

// Runs a stage; whatever fails before the session starts leaves a failed state.
// Run on its own: each stage, once done, starts the next, until the review (the
// PRs done). A stage that asks waits for the answers, then goes on; a release is
// always started by a person.
// On its own it also fixes what a review or a test found (a few times since the plan, then it
// waits for you), and tests staging once deployed (and checks prod). It stops where a person
// decides: a question, a release, a criterion nobody could try, a run that failed.
const AUTO_NEXT: Partial<Record<Stage, AgentStage>> = { refine: "plan", plan: "build", build: "review", staging: "test", prod: "smoke" }
export const AUTO_FIXES = 2
export const autoNext = (state: PipelineState): AgentStage | null => {
  if (!state.auto || state.status !== "ready") return null
  const hasToFix = (state.stage === "review" && blocking(state.findings).length > 0) || (state.stage === "test" && failing(state.results).length > 0)
  if (hasToFix) return (state.autoFixes ?? 0) < AUTO_FIXES ? "build" : null
  return AUTO_NEXT[state.stage] ?? null
}

// A ticket taken out of the pipeline meanwhile stays out.
const run = (key: string, runs: number, stage: AgentStage, auto?: boolean, why?: Why) =>
  runStage(key, runs, stage, auto, why).catch(async err => (await stateOf(key)) && save({ ...(await fresh(key, runs, stage)), status: "failed", error: String(err?.message ?? err), endedAt: Date.now() }))
const EMPTY = (key: string, runs: number, stage: Stage): PipelineState =>
  ({ key, stage, status: "running", sessionId: null, runs, startedAt: Date.now(), endedAt: null, askedAt: null, questions: [], error: null })
// A new run, with the ticket's history so far.
const fresh = async (key: string, runs: number, stage: Stage): Promise<PipelineState> => {
  const prev = await stateOf(key)
  // The plan's units and to-do list, and the review's findings, stay with the ticket for the stages after it.
  return { ...EMPTY(key, runs, stage), summary: prev?.summary, history: prev?.history ?? [], sessions: prev?.sessions, readAt: prev?.readAt, backNote: prev?.backNote, news: prev?.news, order: prev?.order,
    autoFixes: stage === "refine" || stage === "plan" ? 0 : prev?.autoFixes, units: prev?.units, checklist: prev?.checklist, checked: prev?.checked, scripts: prev?.scripts, contextImpact: prev?.contextImpact,
    release: prev?.release, deployed: prev?.deployed, fixes: prev?.fixes, fixOf: prev?.fixOf, threads: prev?.threads, leftOut: prev?.leftOut, fixing: ["refine", "plan", "test", "smoke"].includes(stage) ? null : prev?.fixing, results: stage === "test" || stage === "smoke" ? byPerson(prev?.results) : prev?.results, scope: prev?.scope, auto: prev?.auto, local: prev?.local, proposals: prev?.proposals,
    ...(stage === "review" ? {} : { findings: prev?.findings, fixed: stage === "build" ? [] : prev?.fixed }) }
}
// A stage's session is the pipeline's, not yours: once it ends it leaves the
// board (its log stays a click away in the ticket), and never goes to Claude desktop.
export const putAway = (id: string) => void applyAction(id, [id], "archive", {}).catch(() => {})

// The Confluence pages the ticket and its parent link to (in their text or as
// Jira's remote links), as they are now: the first few.
export async function linkedPages(t: Ticket, parent: Ticket | null): Promise<ConfluencePage[]> {
  const remote = await remoteLinks(t.key).catch(() => [])
  const ids = confluenceIds([t.description, ...t.comments.map(c => c.body), parent?.description, ...remote]).slice(0, MAX_PAGES)
  return (await Promise.all(ids.map(id => confluencePage(id).catch(() => null)))).filter(Boolean) as ConfluencePage[]
}

// The team's pages every stage reads (jira.json's contextPages: the system's
// map), into the ticket's context/ folder, as they are now.
export async function writeContextPages(dir: string) {
  const ids = jsonOf(await readText(join(STAGES_DIR, "jira.json")))?.contextPages
  if (!Array.isArray(ids)) return
  await mkdir(join(dir, "context"), { recursive: true })
  for (const id of ids.slice(0, MAX_PAGES)) {
    const page = await confluencePage(String(id)).catch(() => null)
    if (page) await Bun.write(join(dir, "context", `${page.title.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.md`), `# ${page.title} (versión ${page.version})\n\n${page.url}\n\n${page.md}\n`)
  }
}

// The ticket, its parent and its children, each whole.
export async function ticketWithFamily(key: string) {
  const t = await ticket(key)
  const [parent, children] = await Promise.all([
    t.parent ? ticket(t.parent.key).catch(() => null) : null,
    Promise.all(t.children.slice(0, 30).map(c => ticket(c.key).catch(() => null))).then(all => all.filter(Boolean) as Ticket[]),
  ])
  return { t, parent, children }
}

// What the agent reads: the ticket with its family, its scope (everything under it assigned to
// you, the ones deeper than its children whole too), your answers kept here (a ticket not
// yours), the team's pages, and the tickets you already created or dismissed.
const MAX_DEEPER = 20
async function writeInputs(key: string, dir: string) {
  const [{ t, parent, children }, tree] = await Promise.all([ticketWithFamily(key), descendantsOf(key).catch(() => [])])
  const scope = scopeOf(tree)
  const deeper = await Promise.all(scope.filter(s => !children.some(c => c.key === s.key)).slice(0, MAX_DEEPER).map(s => ticket(s.key).catch(() => null)))
  const answers = await readText(join(dir, "answers.md"))
  await Bun.write(join(dir, "ticket.md"), snapshotOf(t, parent, children, await linkedPages(t, parent)) + scopeSection(t, scope, deeper.filter((d): d is Ticket => !!d)) + (answers ? `\n## Respuestas\n\n${answers}\n` : ""))
  await writeContextPages(dir)
  const before = await stateOf(key)
  await writeJsonAtomic(join(dir, "proposals.json"), decidedForAgent(before?.proposals), { pretty: true })
  return { t, scope, before }
}
// The scope, for the agent: which tickets are the work, and the deeper ones whole.
const scopeSection = (t: Ticket, scope: TreeTicket[], deeper: Ticket[]) =>
  scope.length ? `\n## Tu alcance\n\nEstos tickets son el trabajo, todos juntos (los demás son contexto):\n\n${scopeLines(t, scope)}\n${deeper.map(d => `\n### ${d.key} · ${d.summary} (${d.status})\n\n${d.description || "(sin descripción)"}\n`).join("")}` : ""

// Why a run: a word or two for the runs list, and what the agent is told.
export type Why = { cause: string; text: string | null }
// The session a stage goes on in: its own, else (a ticket from before) its last run's; only one whose
// transcript is there. Past MAX_CONTEXT it starts anew: every step re-reads all of it (slower, and
// dearer), and what is done is in the ticket's files (build.json, build.progress.json, the plan).
const MAX_CONTEXT = 300_000
export async function sessionToResume(state: Pick<PipelineState, "sessions" | "history"> | null, stage: AgentStage, sizeOf: (id: string) => Promise<number | null> = sessionContext): Promise<string | null> {
  const id = state?.sessions?.[stage] ?? [...(state?.history ?? [])].reverse().find(r => r.stage === stage && r.sessionId)?.sessionId ?? null
  const size = id ? await sizeOf(id).catch(() => null) : null
  return id && size !== null && size < MAX_CONTEXT ? id : null
}
async function runStage(key: string, runs: number, stage: AgentStage, auto?: boolean, why?: Why) {
  const dir = dirOf(key)
  await mkdir(dir, { recursive: true })
  for (const f of [`${stage}.json`, `${stage}.md`, `${stage}.summary.md`]) await rename(join(dir, f), join(dir, `${f}.prev`)).catch(() => {})
  const readAt = Date.now()
  const { t, scope, before } = await writeInputs(key, dir)
  const resumed = await sessionToResume(before, stage)
  const started: PipelineState = { ...(await fresh(key, runs, stage)), summary: t.summary, scope, readAt, news: null, cause: why?.cause ?? null, ...(auto === undefined ? {} : { auto }) }
  const state = stage === "build" ? { ...started, ...(await inJira("build-started", started)) } : started
  await save(state)
  const id = resumed ?? randomUUID()
  const base = resumed ? await sessionSpend(resumed) : null
  // Figma, when what the stage reads links a design and the team set Figma up.
  const figma = linksFigma(`${await readText(join(dir, "ticket.md")) ?? ""}${await readText(join(dir, "found.json")) ?? ""}`) && existsSync(join(STAGES_DIR, "figma-mcp.json"))
  const prompt = resumed ? continuePrompt(key, dir, stage, scope, why?.text ?? null) : promptFor(key, dir, stage, scope, why?.text ?? null)
  const pid = await spawnStage(dir, id, prompt, stage, () => void watch(), figma, !!resumed)
  await locked(key, async () => {
    const now = await stateOf(key)
    await save({ ...state, auto: now?.auto ?? state.auto, sessionId: id, pid, base, sessions: { ...state.sessions, [stage]: id } })
  })
  await applyAction(id, [id], "tickets", { started: [key] })
}

// A stage's session, started on its own (its own process group, its output to
// <stage>.log), so restarting the board never stops it: the board learns it
// ended by watching its process, not by being its parent.
export async function spawnStage(dir: string, id: string, prompt: string, stage: AgentStage, onExit: () => void, figma = false, resume = false): Promise<number> {
  const log = openSync(join(dir, `${stage}.log`), "a")
  // The test in staging reads and writes AWS as its own IAM user, limited to the test data.
  const aws: Record<string, string> = stage === "test" ? { AWS_PROFILE: "deale-staging-agent", AWS_DEFAULT_PROFILE: "deale-staging-agent" } : {}
  const proc = spawn(await claudeBinary(), ["-p", ...(resume ? ["--resume", id] : ["--session-id", id]), "--output-format", "stream-json", "--verbose", "--permission-mode", "auto", ...argsFor(stage, ROOT, { figma }), "--", prompt],
    { cwd: dir, env: claudeEnv({ AGENT_CENTER_LAUNCH: "1", ...aws }), detached: true, stdio: ["ignore", log, log] })
  if (!proc.pid) throw new Error("Claude Code did not start")
  proc.on("exit", onExit)
  proc.unref()
  return proc.pid
}

export const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0), true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM"
  }
}

// The runs whose process has ended: their result goes to Jira (or they
// failed), and their session is put away. Every few seconds, at once when a
// process the board started ends, and when the board starts.
const ending = new Set<string>()
// A stage the board marked at work but whose agent never started (the board
// restarted while it read the ticket) fails after a while, so it can run again.
const NO_AGENT_MS = 3 * 60_000
export const isStuck = (state: Pick<PipelineState, "status" | "pid" | "stage" | "startedAt">, now = Date.now()) =>
  state.status === "running" && !state.pid && !isRelease(state.stage) && now - state.startedAt > NO_AGENT_MS
async function watch() {
  for (const state of await pipelines()) {
    if (isStuck(state) && !starting.has(state.key) && !ending.has(state.key))
      await locked(state.key, async () => { const now = await stateOf(state.key); if (now && isStuck(now)) await save({ ...now, status: "failed", error: "The agent never started (the board restarted): run it again", endedAt: Date.now() }) })
    if (state.status === "running" && isRelease(state.stage)) void tickRelease(state.key)
    if (state.status !== "running" || !state.pid || isAlive(state.pid) || ending.has(state.key)) continue
    ending.add(state.key)
    await locked(state.key, () => finish(state.key))
      .catch(async err => locked(state.key, async () => {
        const now = await stateOf(state.key)
        if (now) await save({ ...now, status: "failed", error: String(err?.message ?? err), endedAt: Date.now() })
      }))
      .finally(() => (ending.delete(state.key), state.sessionId && putAway(state.sessionId)))
  }
}

// The stage ended: its questions go to Jira, or the ticket is ready for the next.
async function finish(key: string) {
  const dir = dirOf(key)
  const state = await stateOf(key)
  if (!state || isRelease(state.stage)) return // taken out of the pipeline, or a release
  const stage = STAGE[state.stage]
  const text = await readText(join(dir, `${state.stage}.json`))
  if (!text) throw new Error(`The agent left no ${state.stage}.json`)
  const result = parseResult(text, state.stage)
  await keepDoc(dir, state)
  // Where its time went, read once now: the transcripts' tails move on with the next pass.
  const time = state.sessionId ? await timeSpent(state.sessionId, state.startedAt, Date.now()).catch(() => []) : []
  if (result.verdict === "needs-info") {
    // The questions are the reporter's to answer: Jira tells them.
    const reporter = state.local ? null : await ticket(key).then(t => t.reporterId, () => null)
    if (state.publishedRun !== state.runs && !state.local) {
      await commentOn(key, questionsComment(key, result.questions, state.stage), reporter ? [reporter] : [])
      await save({ ...state, publishedRun: state.runs })
    }
    if (!state.local) await labelTicket(key, [LABELS.needsInfo], [stage.label])
    await save({ ...state, publishedRun: state.runs, status: "needs-info", questions: result.questions, proposals: withProposals(state.proposals, proposalsIn(result.tickets, state.runs, state.stage), state.stage), askedAt: Date.now(), endedAt: Date.now(), time })
    return
  }
  const checks = await checksAfter(state, result)
  await writeJsonAtomic(join(dir, "checks.json"), { stage: state.stage, checks }, { pretty: true })
  // A build is done only with a PR for every unit; else it shows what it did and failed.
  const left = state.stage === "build" ? unbuilt(result.units) : null
  if (left) return void (await save({ ...state, status: "failed", error: left, units: result.units, checks, endedAt: Date.now() }))
  // Jira gets the summary for people; the whole document, cut, only when there is none.
  const md = (await readText(join(dir, `${state.stage}.summary.md`))) ?? (await readText(join(dir, `${state.stage}.md`))) ?? ""
  const prs = result.units.filter(u => u.pr).map(u => `- ${u.repo}: ${u.pr}`).join("\n")
  // A test's files stay only where they are; they go to Jira with its comment, for QA.
  const shown = { ...result, results: result.results.map(r => ({ ...r, files: keptFiles(dir, r.files ?? []) })) }
  // Once a run: a restart in the middle of an end does not write it to Jira again.
  const isNew = state.publishedRun !== state.runs && !state.local
  const attached = isNew && (state.stage === "test" || state.stage === "smoke") ? await attachEvidence(key, dir, shown.results, result.jira ?? [], state.stage === "smoke" ? 4 : JIRA_MAX) : { line: "", checks: [] }
  if (isNew) {
    await commentOn(key, `${MARK} · ${key} ${stage.done}\n\n${prodWarning(state.stage, result)}${attached.line}${prs ? `${prs}\n\n` : ""}${md.slice(0, COMMENT_CHARS)}${md.length > COMMENT_CHARS ? "\n\n(…recortado)" : ""}`)
    await save({ ...state, publishedRun: state.runs })
  }
  if (!state.local) await labelTicket(key, [stage.label], [LABELS.needsInfo, ...stage.unlabel])
  const checklist = state.stage === "plan" ? result.checklist : state.checklist
  // A build may add scripts on the data (a fix that needs one): they join the plan's, by id.
  const scripts = state.stage === "plan" ? result.scripts : state.stage === "build" && result.scripts.length ? withScripts(state.scripts, result.scripts) : state.scripts
  const order = state.stage === "plan" ? result.order : state.order
  const checked = state.stage === "build" ? checkedIn(await readText(join(dir, "build.checklist.json"))) : state.checked
  // Only a plan and a build leave units; the stages after them keep theirs.
  // A build after a fix may list only its new units: the ones before stay, each as its last build left it.
  const units = state.stage === "plan" ? result.units : state.stage === "build" ? withUnits(state.units, result.units) : state.units
  const found = state.stage === "review" ? { findings: result.findings, fixed: [] } : state.stage === "build" ? { fixed: result.fixed } : {}
  // What it did not try again (only what is new, or not all of it) keeps its result of before.
  const tested = state.stage === "test" || state.stage === "smoke" ? { results: keepFound(earlierResults(state), byPerson(state.results), shown.results) } : {}
  const context = state.stage === "refine" ? { contextImpact: result.contextImpact } : {}
  const proposals = withProposals(state.proposals, proposalsIn(result.tickets, state.runs, state.stage), state.stage)
  const done: PipelineState = { ...state, publishedRun: state.runs, status: "ready", questions: [], proposals, units, checklist, checked, scripts, order, ...(state.stage === "smoke" ? { backNote: null } : {}), ...found, ...tested, ...context, checks: withJira([...checks, ...attached.checks], state.checks), endedAt: Date.now(), time }
  await recordDebt(key, result.debt)
  await settle({ ...done, checks: withJira([...(done.checks ?? []), ...graveDebt(result.debt)], []) })
  if (state.stage === "smoke" && !failing(done.results).length && !untried(done.results).length) void closePipeline(key).catch(err => console.error(`close ${key}:`, err))
  // Saved first: it explains the findings this review left.
  if (state.stage === "review") void explainFindings(key).catch(err => console.error(`explain ${key}:`, err))
  // A test or a check that left criteria untried without saying why: grouped by why.
  if (state.stage === "test" || state.stage === "smoke") void groupUntried(key).catch(err => console.error(`group ${key}:`, err))
  // A plan done: the guide to what a person does by hand, from it.
  if (state.stage === "plan") void writeYourPart(key).catch(err => console.error(`your part ${key}:`, err))
}

// Each run's document, apart (runs/<n>-<stage>.md), to read each pass of a stage.
async function keepDoc(dir: string, state: PipelineState) {
  const text = (await readText(join(dir, `${state.stage}.md`))) ?? (await readText(join(dir, `${state.stage}.summary.md`)))
  if (text === null) return
  await mkdir(join(dir, "runs"), { recursive: true })
  await Bun.write(join(dir, "runs", `${state.runs}-${state.stage}.md`), text)
}
// The stages that leave a document and a summary.
const SUMMED: Stage[] = ["refine", "plan", "build", "review", "test", "smoke"]
// The runs that left a document: the passes there is something to read of.
const runDocs = async (key: string) =>
  (await readdir(join(dirOf(key), "runs")).catch(() => [] as string[])).map(f => Number(f.split("-")[0])).filter(n => n > 0)
export async function runDoc(key: string, n: number) {
  const run = (await stateOf(key))?.history?.find(r => r.n === n)
  if (!isKey(key) || !run) throw new Error("No such run")
  return readText(join(dirOf(key), "runs", `${n}-${run.stage}.md`))
}

// ---------- a PR's conflicts, on your click (lib/conflicts.ts) ----------

// An agent's files on a PR of the ticket: its answer, its pid while it works, its log.
const fixFiles = (key: string, url: string) => {
  const [, repo = "", n = ""] = url.match(/github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/) ?? []
  const base = join(dirOf(key), "conflicts", `pr-${repo}-${n}`)
  return { answer: `${base}.json`, pid: `${base}.pid`, log: `${base}.log` }
}
// A PR of the ticket with conflicts: an agent merges its base into it and pushes, or says why not.
// The merge stays with whoever merges it (a release's step, or the person its step names).
export async function resolvePr(key: string, url: string) {
  const unit = (await stateOf(key))?.units?.find(u => u.pr === url)
  if (!isKey(key) || !unit) throw new Error("That PR is not this ticket's")
  const files = fixFiles(key, url)
  if ((await prFixOf(files)).status === "running") throw new Error("An agent is on it already")
  // The release's own agent on the same PR (its merge met the conflicts).
  if ((await stateOf(key))?.release?.steps.some(s => s.phase === "conflicts" && s.status === "running" && s.links.some(l => l.url === url))) throw new Error("The release's agent is on it already")
  const pr = jsonOf((await releaseOps.sh(["gh", "pr", "view", url, "--json", "state,mergeable,headRefName,baseRefName"])).out)
  if (pr?.state !== "OPEN" || pr.mergeable !== "CONFLICTING") throw new Error("GitHub sees no conflicts in it")
  await rm(files.answer, { force: true })
  settled.delete(files.answer)
  const prompt = conflictsPrompt(key, "su merge", { url, repo: unit.repo, head: pr.headRefName, base: pr.baseRefName }, { dir: dirOf(key), clone: join(ROOT, "repos", unit.repo), stages: STAGES_DIR, answer: files.answer })
  await Bun.write(files.pid, String(await releaseOps.agent(dirOf(key), prompt, files.log)))
  forgetPr(url)
}
// A draft PR of the ticket that a person merges (a step of theirs): out of draft, for them to review it.
export async function readyPr(key: string, url: string) {
  if (!isKey(key) || !(await stateOf(key))?.units?.some(u => u.pr === url)) throw new Error("That PR is not this ticket's")
  const r = await releaseOps.sh(["gh", "pr", "ready", url])
  if (!r.ok) throw new Error(r.err || "GitHub did not take it")
  forgetPr(url)
}
// What the agent on a PR did: at work, resolved (and pushed), or not, and why; none: no agent took it.
export type PrFix = { status: "running" | "resolved" | "failed"; reason: string | null }
async function prFixOf(files: ReturnType<typeof fixFiles>): Promise<PrFix | { status: null }> {
  const [answer, pid] = await Promise.all([readText(files.answer), readText(files.pid)])
  if (answer !== null) {
    const r = parseResolved(answer)
    return { status: r.resolved ? "resolved" : "failed", reason: r.reason }
  }
  if (!pid) return { status: null }
  return isAlive(Number(pid)) ? { status: "running", reason: null } : { status: "failed", reason: "The agent stopped without an answer" }
}
// A PR an agent resolved is read again from GitHub the first time its answer is read.
const settled = new Set<string>()
const prFixes = async (key: string, urls: string[]) =>
  Object.fromEntries((await Promise.all(urls.map(async url => {
    const files = fixFiles(key, url)
    const fix = await prFixOf(files)
    if (fix.status === "resolved" && !settled.has(files.answer)) (settled.add(files.answer), forgetPr(url))
    return [url, fix] as const
  }))).filter(([, f]) => f.status !== null))

// ---------- findings in plain words ----------

// A review's findings without their explanation for a person (a review from before, or one
// that left it out): a small agent writes it from the review, the refinement and the plan.
const explaining = new Set<string>()
export const explainPrompt = (key: string, dir: string, ids: string[]) => `${TAG} ${key} · explicar hallazgos

Eres quien explica a una persona del equipo, que decide pero no ha visto el código, los hallazgos de una revisión.

Lee ${join(dir, "review.json")} (los hallazgos ${ids.join(", ")}), y lo que necesites de ${join(dir, "refine.md")} y ${join(dir, "plan.md")}.

Para cada uno escribe:
- "title": qué falla, en una frase corta: lo que le pasa a un usuario o a los datos.
- "plain": 2-4 frases en lenguaje de producto: a quién le pasa, en qué situación, qué ve o qué se pierde, y qué cambia el arreglo.

Términos técnicos generales sí (migración, cola, caché). Nada que solo se ve en el código: ficheros, funciones, campos, ids de unidad (U1) o de criterio (CA3). Si hace falta uno, lo explicas en la misma frase. En español.

Escribe ${join(dir, "review.plain.json")}: {"F1": {"title": "…", "plain": "…"}}. Solo lee: no cambies nada más.`
export async function explainFindings(key: string) {
  const state = await stateOf(key)
  const ids = (state?.findings ?? []).filter(f => !f.plain).map(f => f.id)
  if (!state || !ids.length || explaining.has(key)) return
  explaining.add(key)
  const dir = dirOf(key)
  const out = join(dir, "review.plain.json")
  await rm(out, { force: true })
  const args = ["-p", "--permission-mode", "auto", "--setting-sources", "project,local", "--strict-mcp-config", "--model", newestOf("sonnet"), "--effort", "low",
    "--disallowedTools", ...NEVER, "Bash(git push:*)", "Bash(git commit:*)", "Bash(gh pr create:*)", "Bash(aws:*)", `Edit(/${join(ROOT, "repos")}/**)`, `Write(/${join(ROOT, "repos")}/**)`, "--", explainPrompt(key, dir, ids)]
  const proc = spawn(await claudeBinary(), args, { cwd: dir, env: claudeEnv({ AGENT_CENTER_LAUNCH: "1" }), stdio: "ignore" })
  proc.on("exit", () => void withPlain(key, out).finally(() => explaining.delete(key)))
}
// Its explanations into the findings it wrote them for (a review run since keeps its own).
const withPlain = (key: string, path: string) => locked(key, async () => {
  const plain = jsonOf(await readText(path)) as Record<string, { title?: string; plain?: string }> | null
  const state = await stateOf(key)
  if (!plain || !state?.findings) return
  await save({ ...state, findings: plainFindings(state.findings, plain) })
})
export const plainFindings = (findings: Finding[], plain: Record<string, { title?: string; plain?: string }>) =>
  findings.map(f => (f.plain || !plain[f.id]?.plain ? f : { ...f, plain: textOf(plain[f.id]!.plain), title: textOf(plain[f.id]!.title) || f.title }))

// ---------- your part (lib/your-part.ts) ----------

const writingPart = new Set<string>()
const partErrors = new Map<string, string>()
const PART_MS = 20 * 60_000
const partFile = (key: string) => join(dirOf(key), "your-part.json")
const youDo = async (state: PipelineState) => stepsForYou(await withOrder(state), await deployConfig())
// The guide, whether an agent writes it now, and whether the plan changed its steps since.
export async function yourPartOf(state: PipelineState | null) {
  if (!state) return null
  const steps = await youDo(state)
  const part = jsonOf(await readText(partFile(state.key))) as YourPart | null
  if (!steps.length && !part) return null
  return { part, isWriting: writingPart.has(state.key), isStale: !!part && part.from !== stepsHash(steps), error: partErrors.get(state.key) ?? null }
}
// An agent writes it (again); false when a person has nothing to do.
export async function writeYourPart(key: string) {
  const state = await stateOf(key)
  if (!state || writingPart.has(key)) return true
  const steps = await youDo(state)
  if (!steps.length) return false
  writingPart.add(key)
  partErrors.delete(key)
  const dir = dirOf(key)
  const out = join(dir, "your-part.draft.json")
  await rm(out, { force: true })
  const args = ["-p", "--permission-mode", "auto", "--setting-sources", "project,local", "--strict-mcp-config", "--model", newestOf("opus"), "--effort", "medium",
    "--disallowedTools", ...NEVER, "Bash(git push:*)", "Bash(git commit:*)", "Bash(gh pr create:*)", "Bash(aws:*)", `Edit(/${join(ROOT, "repos")}/**)`, `Write(/${join(ROOT, "repos")}/**)`, "--", partPrompt(TAG, key, dir, steps, out, await myName().catch(() => null))]
  const proc = spawn(await claudeBinary(), args, { cwd: dir, env: claudeEnv({ AGENT_CENTER_LAUNCH: "1" }), stdio: "ignore" })
  const timer = setTimeout(() => proc.kill(), PART_MS)
  proc.on("exit", () => void partWritten(key, out, stepsHash(steps)).finally(() => (clearTimeout(timer), writingPart.delete(key))))
  return true
}
async function partWritten(key: string, out: string, from: string) {
  const part = partIn(jsonOf(await readText(out)), from, Date.now())
  if (!part) return void partErrors.set(key, "The agent wrote no guide: write it again")
  await writeJsonAtomic(partFile(key), part, { pretty: true })
  await rm(out, { force: true })
}
// A chat on one step of the guide (by the plan's id, or a section's place): where it starts and its first message.
export async function chatOnPart(key: string, step: string | null, section: number | null) {
  const state = await stateOf(key)
  if (!state) throw new Error("No such ticket in the pipeline")
  const part = jsonOf(await readText(partFile(key))) as YourPart | null
  const steps = await youDo(state)
  const chosen = section !== null ? part?.sections[section] : part?.sections.find(s => s.step === step)
  const id = chosen?.step ?? step
  const plan = steps.find(s => s.id === id)
  if (!chosen && !plan) throw new Error("No such step")
  const dir = dirOf(key)
  return { dir, prompt: chatPrompt(key, dir, chosen ?? { step: id, title: plan!.text.length > 80 ? `${plan!.text.slice(0, 79)}…` : plan!.text }, plan?.text ?? null) }
}

// ---------- what a test could not try, by why ----------

// A test (or a check in prod) from before its criteria said why they went untried: an agent puts
// them in groups, each with the reason they share and what lets them be tried.
const grouping = new Set<string>()
export const groupPrompt = (key: string, dir: string, stage: "test" | "smoke", ids: string[], out: string) => `${TAG} ${key} · agrupar lo no probado

La ${stage === "test" ? "prueba en staging" : "comprobación en prod"} de ${key} dejó sin probar estos criterios: ${ids.join(", ")}. Su evidencia está en ${join(dir, `${stage}.md`)} y en ${join(dir, "state.json")} ("results").

Agrúpalos por el motivo por el que no se pudieron probar. Los que comparten motivo van juntos. Pocos grupos: los que de verdad son distintos.

Escribe ${out}: {"groups": [{"blocker": "…", "unblock": "…", "ids": ["…"]}]}
- blocker: el motivo, en una frase corta para una persona del equipo ("La pantalla nueva de la web no está en staging").
- unblock: lo que lo desbloquea, en una frase, como una acción ("Desplegar la web en staging", "Dar al agente de test lectura de los logs de staging").
- Cada id va en un solo grupo.

Español claro, sin jerga ni nombres de ficheros. Solo lee: no cambies nada más que ${out}.`
export async function groupUntried(key: string) {
  const state = await stateOf(key)
  const stage = state?.stage === "test" || state?.stage === "smoke" ? state.stage : null
  const ids = (state?.results ?? []).filter(r => r.status === "untested" && !r.blocker).map(r => r.id)
  if (!state || !stage || !ids.length || grouping.has(key)) return
  grouping.add(key)
  const dir = dirOf(key)
  const out = join(dir, `${stage}.groups.json`)
  await rm(out, { force: true })
  const args = ["-p", "--permission-mode", "auto", "--setting-sources", "project,local", "--strict-mcp-config", "--model", newestOf("sonnet"), "--effort", "low",
    "--disallowedTools", ...NEVER, "Bash", "Edit(/" + join(ROOT, "repos") + "/**)", "--", groupPrompt(key, dir, stage, ids, out)]
  const proc = spawn(await claudeBinary(), args, { cwd: dir, env: claudeEnv({ AGENT_CENTER_LAUNCH: "1" }), stdio: "ignore" })
  proc.on("exit", () => void withGroups(key, out).finally(() => grouping.delete(key)))
}
const withGroups = (key: string, path: string) => locked(key, async () => {
  const groups = listOf(jsonOf(await readText(path))?.groups)
  const state = await stateOf(key)
  if (!groups.length || !state?.results) return
  await save({ ...state, results: groupedResults(state.results, groups) })
})
// Each untried criterion without a reason takes its group's (a test run since keeps its own).
export const groupedResults = (results: TestResult[], groups: { blocker?: unknown; unblock?: unknown; ids?: unknown }[]) =>
  results.map(r => {
    const g = groups.find(g => listOf(g.ids).includes(r.id) && textOf(g.blocker))
    return r.status !== "untested" || r.blocker || !g ? r : { ...r, blocker: textOf(g.blocker), ...(textOf(g.unblock) ? { unblock: textOf(g.unblock) } : {}) }
  })

// ---------- the team's code debt (debt.ts) ----------

const DEBT = join(ROOT, "debt.json")
export const debtRegister = async (): Promise<DebtEntry[]> => jsonOf(await readText(DEBT)) ?? []
async function recordDebt(key: string, items: DebtItem[]) {
  if (!items.length) return
  await writeJsonAtomic(DEBT, debtMerged(await debtRegister(), items, key, Date.now()), { pretty: true })
}
// A point of debt that is a security or data-loss risk: a warning in the ticket that saw it.
const graveDebt = (items: DebtItem[]): Check[] =>
  items.filter(d => d.kind === "debt" && d.severity === "blocker").map((d, i) => ({ id: `debt-${i + 1}`, label: `Grave debt in ${d.repo}`, status: "warn" as const, detail: `${d.file}${d.line ? `:${d.line}` : ""}: ${d.note}` }))

// Points of debt you chose: into one Jira ticket (jira.json debtIssue), or dismissed, or open again.
export async function actOnDebt(keys: string[], action: "ticket" | "dismiss" | "reopen") {
  const register = await debtRegister()
  const chosen = register.filter(e => keys.includes(e.key))
  if (!chosen.length) throw new Error("No such debt")
  let jira: string | null = null
  if (action === "ticket") {
    const conf = jsonOf(await readText(join(STAGES_DIR, "jira.json")))?.debtIssue
    if (!conf?.project || !conf?.typeId) throw new Error("jira.json has no debtIssue (project, typeId, labels)")
    jira = await createIssue({ project: conf.project, typeId: conf.typeId, labels: conf.labels ?? ["deuda-tecnica"], ...debtTicket(chosen) })
  }
  const status = action === "ticket" ? "ticketed" : action === "dismiss" ? "dismissed" : "open"
  const next = register.map(e => (keys.includes(e.key) ? { ...e, status, jira: action === "ticket" ? jira : action === "reopen" ? null : e.jira } as DebtEntry : e))
  await writeJsonAtomic(DEBT, next, { pretty: true })
  return { jira }
}

// A stage done: Jira follows it, and a pipeline that runs on its own starts the next stage.
async function settle(done: PipelineState) {
  const event = done.stage === "build" ? "built" : done.stage === "test" ? "tested" : null
  const saved: PipelineState = event ? { ...done, ...(await inJira(event, done)) } : done
  await save(saved)
  goOnAlone(saved)
}
// A pipeline on its own starts what comes next; a fix it starts counts (a few, then it waits for you).
function goOnAlone(state: PipelineState) {
  const next = autoNext(state)
  if (!next) return
  const isFix = next === "build" && (state.stage === "review" || state.stage === "test")
  const counted = isFix ? save({ ...state, autoFixes: (state.autoFixes ?? 0) + 1 }) : Promise.resolve()
  void counted.then(() => startPipeline(state.key, false, next)).catch(err => console.error(`auto ${state.key} → ${next}:`, err))
}

// A test's files that go to Jira (evidence.ts forJira): a few, never one Jira already has as it
// is (evidence/.attached.json keeps what went, by its content); the line that names them in the
// comment, and a warning if Jira refused.
async function attachEvidence(key: string, dir: string, results: TestResult[], picked: string[], max: number) {
  const record = join(dir, "evidence", ".attached.json")
  const sent: Record<string, number> = jsonOf(await readText(record)) ?? {}
  const hashes = new Map(await Promise.all(results.flatMap(r => (r.files ?? []).map(async f => [f.name, Number(Bun.hash(await Bun.file(join(dir, "evidence", f.name)).arrayBuffer()))] as const))))
  const names = forJira(picked, results, n => sent[n] === hashes.get(n), max)
  const all = new Set(results.flatMap(r => (r.files ?? []).map(f => f.name))).size
  const rest = all > names.length ? ` (el resto, ${all - names.length}, en el board)` : ""
  if (!names.length) return { line: all ? `Evidencia: ${all} ficheros en el board.\n\n` : "", checks: [] as Check[] }
  try {
    await attachTo(key, names.map(n => join(dir, "evidence", n)))
    await writeJsonAtomic(record, { ...sent, ...Object.fromEntries(names.map(n => [n, hashes.get(n)!])) }, { pretty: true })
    return { line: `Evidencia adjunta: ${names.join(", ")}${rest}\n\n`, checks: [] as Check[] }
  } catch (err) {
    return { line: "", checks: [{ id: "evidence", label: "The evidence did not go to Jira", status: "warn" as const, detail: String((err as Error)?.message ?? err) }] }
  }
}

// One file of a test's evidence, as what it is.
export async function pipelineEvidence(key: string, name: string) {
  const type = evidenceType(name)
  if (!isKey(key) || !type) throw new Error("Not a file of the evidence")
  // A job's (lib/jobs.ts) lives with the jobs.
  const file = Bun.file(join(/^JOB-\d+$/.test(key) ? join(ROOT, "jobs", key) : dirOf(key), "evidence", name))
  return (await file.exists()) ? { body: await file.arrayBuffer(), type } : null
}

// A check in prod that failed, on top of its comment: the story is already done in Jira.
export const prodWarning = (stage: Stage, result: Pick<Result, "results">) => {
  const failed = stage === "smoke" ? failing(result.results) : []
  return failed.length ? `⚠️ El check de prod ha fallado (${failed.map(r => r.id).join(", ")}). La Historia ya está en Finalizada: decide si hay que deshacer el release a prod.\n\n` : ""
}

// ---------- the ticket's status in Jira (lib/jira-flow.ts) ----------

const JIRA = { issue: issueState, assign: assignToMe, open: openStatuses, move: moveToStatus, comment: commentOn, createSubtask }
// The Jira warnings of before, kept under the new checks unless a new one replaces them.
const withJira = (checks: Check[], before: Check[] = [], jira: Check[] = before.filter(c => c.id.startsWith("jira-"))) => {
  const ids = new Set(checks.map(c => c.id))
  return [...checks, ...jira.filter(c => !ids.has(c.id))]
}
// After what just happened, the statuses it moves (with jira.json; none without):
// what it could not move is a warning in the ticket's checks.
async function inJira(event: JiraEvent, state: PipelineState): Promise<Partial<PipelineState>> {
  const flow = flowOf(await readText(join(STAGES_DIR, "jira.json")))
  if (!flow) return {}
  // A build after a failed test moves only its own sub-tasks (the ones in staging stay
  // done), and only the [Fix] of the criteria that fail now.
  const isFixing = event === "build-started" || event === "built" || event === "in-staging"
  const now = isFixing ? { ...state, units: event === "in-staging" ? releasedUnits(state) : unitsNow(state), fixes: fixesNow(state) } : state
  const out = await followInJira(event, { ...now, stories: storiesFor(state) }, flow, JIRA).catch(err => ({ checks: [{ id: "jira-flow", label: "Jira did not answer", status: "warn" as const, detail: String(err?.message ?? err) }], fixes: undefined, fixOf: undefined }))
  const kept = (state.checks ?? []).filter(c => !c.id.startsWith("jira-"))
  return { checks: withJira([...kept, ...out.checks], state.checks), ...(out.fixes ? { fixes: out.fixes } : {}), ...(out.fixOf ? { fixOf: out.fixOf } : {}) }
}

// The stories that move in Jira: with a scope that takes in tickets of their own (an epic's
// stories), each of yours (the ticket too when yours); else the ticket itself, as always.
const storiesFor = (state: PipelineState) =>
  state.scope?.some(t => t.kind !== "subtask") ? storiesOf({ key: state.key, isMine: !state.local }, state.scope) : undefined

// What the board checks of a run by itself (lib/checks.ts): the repos left
// as they were by the stages that only read; each PR of a build; the team's
// context changed only where the refinement said; the run's time and cost.
async function checksAfter(state: PipelineState, result: Result): Promise<Check[]> {
  const repos = join(ROOT, "repos")
  const dirs = (await readdir(repos, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory()).map(d => join(repos, d.name))
  const contextRepo = (await deployConfig()).contextRepo
  const spend = state.sessionId ? await sessionSpend(state.sessionId) : null
  const checks: Check[] = []
  if (state.stage !== "build") checks.push(...(await reposClean(dirs, releaseOps.sh)))
  if (state.stage === "build") for (const u of result.units) checks.push(...(await prChecks(u, releaseOps.sh)))
  if (state.stage === "plan" && contextRepo) {
    const hasUnit = result.units.some(u => u.repo === contextRepo)
    const asked = impactRepos(state.contextImpact ?? [], dirs.map(d => basename(d)), contextRepo)
    const isAsked = asked.includes(contextRepo)
    checks.push(hasUnit === isAsked ? { id: "context", label: hasUnit ? `${contextRepo} changes, as the refinement asked` : `${contextRepo} stays as it is`, status: "ok", detail: null }
      : { id: "context", label: hasUnit ? `${contextRepo} changes, but the refinement found no rule it makes untrue` : `The refinement found rules of ${contextRepo} to change, and the plan has no unit for them`, status: "warn", detail: null })
    for (const repo of asked.filter(r => r !== contextRepo && !result.units.some(u => u.repo === r)))
      checks.push({ id: `rules-${repo}`, label: `The refinement found rules of ${repo} to change, and the plan has no unit in ${repo}`, status: "warn", detail: null })
  }
  checks.push(...overLimits(Date.now() - state.startedAt, spend?.cost ?? 0))
  return checks
}

// The stage a start runs: the one asked for, else the ticket's own (again).
// Planning needs the refinement done; building, the plan (or a review, to
// fix what it found); reviewing, the build; staging, a review with nothing
// to fix; prod, staging.
const NEEDS: Partial<Record<Stage, [Stage[], string]>> = {
  plan: [["refine"], "Plan needs the refinement done first"],
  build: [["plan", "review", "test"], "Build needs the plan done first"],
  review: [["build"], "Review needs the build done first"],
  staging: [["review"], "Staging needs a review with nothing to fix"],
  test: [["staging"], "The test needs staging deployed first"],
  prod: [["test"], "Prod needs staging tested first"],
  smoke: [["prod"], "The check in prod needs prod deployed first"],
}
export function stageToRun(state: PipelineState | null, asked?: Stage, pendingIn: Env[] = []): Stage {
  const stage = asked ?? state?.stage ?? "refine"
  // Something staging does not run yet (a script a fix added): it goes there again from its test.
  if (stage === "staging" && state?.stage === "test" && state.status === "ready" && pendingIn.includes("staging")) return stage
  const need = NEEDS[stage]
  const isBlocked = (state: PipelineState) => (stage === "staging" && blocking(state.findings).length > 0) || (stage === "prod" && failing(state.results).length + untried(state.results).length > 0)
  const isAfter = (prev: Stage) => state?.stage === prev && state.status === "ready" && !isBlocked(state)
  // After a rollback, the ticket can be built again (staging or prod runs the code from before it).
  const isRolledBack = stage === "build" && !!state?.release?.rollback && isRelease(state.stage) && state.status === "failed"
  const isFixingFails = stage === "build" && state?.stage !== "test" && fixesTest(state)
  if (need && state?.stage !== stage && !need[0].some(isAfter) && !isRolledBack && !isFixingFails) throw new Error(need[1])
  return stage
}

// Starts the pipeline on a ticket of yours (or runs a stage again); taking
// it, when you ask, makes it yours first. A build after a review fixes what
// it found (review.fix.json): the findings you chose, else what stops the ticket.
// On a ticket not yours with children assigned to you (mine), it runs only those, and writes nothing on it.
export async function startPipeline(key: string, take = false, asked?: Stage, chosen?: string[], auto?: boolean, mine = false) {
  if (!isKey(key)) throw new Error("Not a ticket key")
  if (starting.has(key)) throw new Error("It is starting already")
  starting.add(key)
  try {
    return await startNow(key, take, asked, chosen, auto, mine)
  } finally {
    starting.delete(key)
  }
}
async function startNow(key: string, take: boolean, asked?: Stage, chosen?: string[], auto?: boolean, mine = false) {
  const state = await stateOf(key)
  if (state?.status === "running") throw new Error("A stage already runs on this ticket")
  const stage = stageToRun(state, asked, await pendingEnvs(state))
  const local = await takeOn(key, state, take, mine)
  const waiting = stage === "prod" ? drafts(await readFound(dirOf(key)), state?.results).length : 0
  if (waiting) throw new Error(`${waiting} finding${waiting > 1 ? "s wait" : " waits"}: fix ${waiting > 1 ? "them" : "it"} or delete ${waiting > 1 ? "them" : "it"} first`)
  if (isRelease(stage)) return startRelease(state!, stage)
  const fixing = await writeFixes(key, state, stage, chosen)
  if (stage === "test" || stage === "smoke") await Promise.all([writeRetest(key, state, stage), writeNotDeployed(key, state, stage)])
  // At work at once, so the board shows it; the run then reads the ticket (it takes a while) and starts the agent.
  await save({ ...(await fresh(key, (state?.runs ?? 0) + 1, stage)), summary: state?.summary, ...(fixing === undefined ? {} : { fixing }), ...(local ? { local } : {}) })
  void run(key, (state?.runs ?? 0) + 1, stage, auto, whyStart(state, stage))
}
// Why a stage starts: again after a run that did not end, to fix what a review or a test
// found, or (no word) the next stage.
export function whyStart(state: PipelineState | null, stage: AgentStage): Why | undefined {
  if (state?.stage === stage && state.status === "failed")
    return { cause: "Run again", text: `Tu último run no terminó (${state.error ?? "sin motivo"}). Sigue donde lo dejaste: lo que ya está hecho, no lo repitas.` }
  // After a Send back to an earlier stage, the next ones (plan, build) work on that change too.
  if ((stage === "plan" || stage === "build") && state && !state.fixing && sentBackSince(state, stage) && state.stage !== "review" && state.stage !== "test")
    return { cause: "After the change", text: (backWhy(state!, stage, state!.backNote ?? "").text ?? "").replace("Te devuelven a esta etapa.", "Una etapa de antes ha vuelto a pasar por un cambio que pidió una persona (sent-back.md): rehaz solo lo que ese cambio toca.") }
  if (stage === "build" && state?.stage === "review") return { cause: "Fix the review", text: "La revisión encontró hallazgos: arregla los de review.fix.json." }
  if (stage === "build" && fixesTest(state)) return { cause: "Fix the test", text: "Lo que falló en staging o en prod (en el test o lo que encontró una persona): arregla los criterios de test.fix.json." }
  if (stage === "review" && state?.stage === "build" && state.fixing?.from === "review") return { cause: "Review the fix", text: newWorkText(state, `ha arreglado los hallazgos ${state.fixing.ids.join(", ")} de tu revisión anterior (review.fix.json)`) }
  if (stage === "review" && state?.stage === "build" && sentBackSince(state, "review")) return { cause: "Review the change", text: newWorkText(state, `ha hecho el cambio que pidió una persona al devolver el ticket (${join(dirOf(state.key), "sent-back.md")})`) }
  if ((stage === "test" || stage === "smoke") && state && retestOf(state, stage)) return { cause: stage === "test" ? "Test what changed" : "Check what changed", text: `Esta vez pruebas solo lo nuevo: lee ${join(dirOf(state.key), "retest.json")} y sigue la sección "Después de un arreglo o un cambio" de ${join(STAGES_DIR, "test.md")}. Los criterios que no pruebas conservan su resultado de antes: el board los junta.` }
  return undefined
}
// A review after a build that changed little (a fix, a change a person asked for): only what
// changed since the last review, not the PRs again.
export function newWorkText(state: Pick<PipelineState, "fixing" | "units" | "findings" | "history" | "deployed">, what: string) {
  const last = [...(state.history ?? [])].reverse().find(r => r.stage === "review" && r.status === "ready")
  const since = last?.endedAt ? new Date(last.endedAt).toISOString() : null
  const units = unitsNow(state as PipelineState).map(u => `${u.id} (${u.pr ?? u.branch})`).join(", ") || "las que cambian"
  return `La construcción ${what}, en ${units}.

Revisa solo lo nuevo:
- Los commits de esas PRs posteriores a tu revisión${since ? ` (terminó el ${since}; \`gh pr view <url> --json commits\` y \`git diff <último commit que revisaste>..HEAD\` en su worktree)` : ""}.
- Comprueba que lo nuevo hace lo que se pidió, y que no rompe nada de alrededor (quién llama a lo que cambia, sus tests).
- Lo que ya revisaste y no ha cambiado no lo revises otra vez: sus hallazgos de antes que no se arreglaban ahora (los minor) se quedan como estaban, con el mismo id y título.
- En review.json deja todos los hallazgos: los de antes que siguen y los nuevos que encuentres en lo nuevo.`
}

// Whose the ticket is: yours (taken first when you ask, and labelled, which checks it is yours),
// or someone else's run for what of it is yours (local: nothing written on it).
async function takeOn(key: string, state: PipelineState | null, take: boolean, mine: boolean) {
  const local = state ? !!state.local : mine && (await onlyYours(key))
  if (local) return true
  if (take) await assignToMe(key)
  await labelTicket(key, [LABELS.on], [])
  return false
}

// A test after a fix tests deep what the fix is about, and the rest quickly (retest.json); any other, all of it.
async function writeRetest(key: string, state: PipelineState | null, stage: "test" | "smoke") {
  const retest = state ? retestOf(state, stage) : null
  const ids = retest && "fixed" in retest ? [...(retest.fixed ?? []), ...(retest.before ?? [])] : []
  const findings = (await readFound(dirOf(key))).filter(f => ids.includes(f.id)).map(f => forAgent(f, dirOf(key)))
  if (retest) await writeJsonAtomic(join(dirOf(key), "retest.json"), { ...retest, ...(findings.length ? { findings } : {}) }, { pretty: true })
  else await rename(join(dirOf(key), "retest.json"), join(dirOf(key), "retest.json.prev")).catch(() => {})
}

// A ticket not yours runs for what under it is assigned to you (its scope); one of yours runs as always.
async function onlyYours(key: string) {
  const t = await ticket(key)
  if (t.isMine) return false
  if (!scopeOf(await descendantsOf(key)).length) throw new Error(`Nothing under ${key} is assigned to you`)
  return true
}

// A job's work (lib/jobs.ts) taken on by the pipeline where it ended: its
// files, the ticket at that stage and done, waiting at the next one's door.
// Only on a ticket of yours (the label checks it) and not in the pipeline yet;
// a build is followed in Jira as if the pipeline had built it.
const ADOPTED = /^((refine|plan|build)(\.summary)?\.(md|json)|build\.(progress|checklist)\.json|ticket\.md|context|work)$/
export const ADOPTS: AgentStage[] = ["refine", "plan", "build"]
export const isAdopted = (name: string) => ADOPTED.test(name) && name !== "work"
export async function adoptJob(key: string, from: string, stage: AgentStage, fields: Partial<PipelineState>) {
  if (!isKey(key)) throw new Error("Not a ticket key")
  if (!ADOPTS.includes(stage)) throw new Error("Only a refinement, a plan or a build goes on in the pipeline")
  if (await stateOf(key)) throw new Error(`${key} is already in the pipeline: start it over there first`)
  await labelTicket(key, [LABELS.on, STAGE[stage].label], [])
  const dir = dirOf(key)
  await mkdir(dir, { recursive: true })
  // A build's worktrees move with git (jobs.ts), not as files.
  for (const f of await readdir(from)) if (isAdopted(f)) await cp(join(from, f), join(dir, f), { recursive: true })
  const done: PipelineState = { ...EMPTY(key, 1, stage), ...fields, stage, status: "ready", endedAt: Date.now() }
  await save(stage === "build" ? { ...done, ...(await inJira("built", done)) } : done)
}

// Criteria the test could not try, checked by you by hand: they pass, and once
// nothing is failing or left to check, the story is ready for prod in Jira.
export const checkByHand = (key: string, ids: string[]) => locked(key, () => checkNow(key, ids))
async function checkNow(key: string, ids: string[]) {
  const state = await stateOf(key)
  if (!state || (state.stage !== "test" && state.stage !== "smoke") || state.status !== "ready") throw new Error("No test that ended on this ticket")
  const results = checkedByHand(state.results ?? [], ids, new Date().toISOString().slice(0, 10))
  const checked: PipelineState = { ...state, results }
  const isClear = state.stage === "test" && !failing(results).length && !untried(results).length
  await save(isClear ? { ...checked, ...(await inJira("tested", checked)) } : checked)
}

// A build fixes what the review found (review.fix.json) or what the test found
// (test.fix.json); any other stage, neither (the ones of before are put aside).
async function writeFixes(key: string, state: PipelineState | null, stage: Stage, chosen?: string[]) {
  const from = stage === "build" && state?.stage === "review" ? "review" : stage === "build" && fixesTest(state) ? "test" : null
  const found = await readFound(dirOf(key))
  const fix = from === "test" ? testFix(state!, chosen, found, dirOf(key)) : []
  if (from === "test" && !fix.length) throw new Error("Nothing failed to fix")
  const aside = (f: string) => rename(join(dirOf(key), f), join(dirOf(key), `${f}.prev`)).catch(() => {})
  // The review of a fix, and a build run again, keep what the fix is about.
  const keeps = stage === "review" || (stage === "build" && state?.stage === "build")
  if (!keeps) for (const f of ["review", "test"] as const) if (f !== from) await aside(`${f}.fix.json`)
  // A build that starts anew leaves the last one's progress (it would skip "done" units).
  if (stage === "build" && state?.stage !== "build") for (const f of ["build.progress.json", "build.checklist.json"]) await aside(f)
  if (from === "review") await writeJsonAtomic(join(dirOf(key), "review.fix.json"), { fix: toFixNow(state!.findings, chosen) }, { pretty: true })
  if (from === "test") await writeJsonAtomic(join(dirOf(key), "test.fix.json"), { fix }, { pretty: true })
  // What this build fixes (none for a build that starts anew; the same for a build run again).
  if (stage !== "build") return undefined
  if (from === "review") return { from, ids: toFixNow(state!.findings, chosen) } as Fixing
  if (from === "test") return { from, ids: fix.map(f => f.id) } as Fixing
  return state?.stage === "build" ? state.fixing ?? null : null
}

// Stop running on its own: the stage at work ends, and the next waits for you.
export const stopAuto = (key: string) => locked(key, async () => {
  const state = await stateOf(key)
  if (state) await save({ ...state, auto: false })
})

// Stop the agent at work: its process group ends, and the stage fails, to run again.
// A release stops at the step at hand: what that step started ends, and the release fails there.
const endGroup = (pid: number | null | undefined) => {
  if (pid) try { process.kill(-pid, "SIGTERM") } catch { try { process.kill(pid, "SIGTERM") } catch {} }
}
export const stopPipeline = (key: string) => locked(key, async () => {
  const state = await stateOf(key)
  if (state?.status !== "running") throw new Error("Nothing runs on this ticket")
  if (isRelease(state.stage) && state.release) {
    const stopped = stopRelease(state.release)
    endGroup(stopped.pid)
    await save({ ...state, release: stopped.release, status: "failed", error: "Stopped by you", endedAt: Date.now() })
    return
  }
  endGroup(state.pid)
  await save({ ...state, status: "failed", error: "Stopped by you", endedAt: Date.now() })
})

// ---------- findings of a person (findings.ts) ----------

// The stories a finding can be of: yours under the ticket (Jira, as it is now), else the ticket.
async function storiesNow(key: string, state: PipelineState) {
  const scope = scopeOf(await descendantsOf(key))
  const stories = storiesOf({ key, isMine: !state.local }, scope).map(s => s.key)
  const ofTicket = stories.filter(k => k !== key)
  return { scope, stories: ofTicket.length ? ofTicket : stories }
}
export async function findingStories(key: string) {
  const state = await stateOf(key)
  if (!state) throw new Error("Not a ticket of the pipeline")
  const { scope, stories } = await storiesNow(key, state)
  return stories.map(k => ({ key: k, summary: scope.find(t => t.key === k)?.summary ?? state.summary ?? "" }))
}
// Add one, or change or delete one not in the test yet. Never while a stage runs.
export const saveFinding = (key: string, id: string | null, input: unknown) => locked(key, async () => {
  const state = await stateOf(key)
  if (!state) throw new Error("Not a ticket of the pipeline")
  const finding = findingIn(input, (await storiesNow(key, state)).stories)
  const found = await readFound(dirOf(key))
  if (!id) {
    const taken = [...found.map(f => f.id), ...(state.results ?? []).map(r => r.id)]
    return writeFound(dirOf(key), [...found, { ...finding, id: nextId(finding.story, taken), at: Date.now() }])
  }
  if (!drafts(found, state.results).some(f => f.id === id)) throw new Error(`${id} is in the test already: it can no longer change`)
  await writeFound(dirOf(key), found.map(f => (f.id === id ? { ...f, ...finding } : f)))
})
export const deleteFinding = (key: string, id: string) => locked(key, async () => {
  const state = await stateOf(key)
  const found = await readFound(dirOf(key))
  if (!drafts(found, state?.results).some(f => f.id === id)) throw new Error(`${id} is in the test already: it can no longer go`)
  await writeFound(dirOf(key), found.filter(f => f.id !== id))
})
export async function findingImage(key: string, type: string, body: ArrayBuffer) {
  if (!isKey(key) || !(await stateOf(key))) throw new Error("Not a ticket of the pipeline")
  return saveImage(dirOf(key), type, body)
}
// Fix with build: the findings you chose go into the test as criteria that fail; in Jira, a [Fix]
// under each one's story (with its images) and the story reopened; then a build fixes them.
export async function fixFindings(key: string, ids: string[]) {
  await fileFindings(key, ids)
  await startPipeline(key, false, "build", ids)
}
const fileFindings = (key: string, ids: string[]) => locked(key, async () => {
  const state = await stateOf(key)
  if (!state) throw new Error("Not a ticket of the pipeline")
  const refusal = canFix(state)
  if (refusal) throw new Error(refusal)
  const chosen = (await readFound(dirOf(key))).filter(f => ids.includes(f.id))
  if (!chosen.length) throw new Error("No finding chosen")
  const fails = chosen.map(asResult)
  const { scope } = await storiesNow(key, state)
  const filed: PipelineState = { ...state, scope, results: withEarlier(state.results ?? [], fails) }
  const jira = state.local ? {} : await inJira("tested", { ...filed, results: fails })
  const attached = await attachFindings(key, chosen, jira.fixOf ?? {})
  await save({ ...filed, ...jira, checks: withJira([...(jira.checks ?? filed.checks ?? []), ...attached], []) })
})
// Each finding's images, on its [Fix]; what Jira refuses, a warning.
async function attachFindings(key: string, found: PersonFinding[], fixOf: Record<string, string>): Promise<Check[]> {
  const checks: Check[] = []
  for (const f of found.filter(f => fixOf[f.id] && f.images.length)) {
    try {
      await attachTo(fixOf[f.id]!, f.images.map(n => join(dirOf(key), "evidence", n)))
    } catch (err) {
      checks.push({ id: `jira-found-${f.id}`, label: `The images of ${f.id} did not go to Jira`, status: "warn", detail: String((err as Error)?.message ?? err) })
    }
  }
  return checks
}

// ---------- sending it back ----------

// Back to an earlier stage (refine, plan or build), from wherever it waits: the stage goes on in
// its own session with what you say and what people wrote since, and then the ones after it,
// as always (on its own, if it runs so). What runs in staging or prod stays: the change goes in new PRs.
export const BACK: AgentStage[] = ["refine", "plan", "build"]
const BEFORE: Partial<Record<AgentStage, AgentStage>> = { plan: "refine", build: "plan" }
export function backRefusal(state: PipelineState | null, stage: Stage): string | null {
  if (!state) return "Not a ticket of the pipeline"
  if (!BACK.includes(stage as AgentStage)) return "It goes back to Refine, Plan or Build"
  if (state.status === "running") return "A stage runs: wait for it to end, or stop it"
  const need = BEFORE[stage as AgentStage]
  if (need && !(state.history ?? []).some(r => r.stage === need && r.status === "ready")) return `${STAGE[stage as AgentStage].title} needs ${STAGE[need].title.toLowerCase()} done first`
  return null
}
export function backWhy(state: PipelineState, stage: AgentStage, note: string): Why {
  const said = note.trim() ? `Lo que dice la persona que te devuelve aquí:\n${note.trim()}` : "La persona no ha dicho nada más: mira qué ha cambiado en ticket.md."
  const news = state.news?.comments.length ? `\n\nLo escrito en Jira desde tu último run (también en ticket.md):\n${state.news.comments.map(c => `- ${c.author}, ${date(c.at)}: ${c.body.replace(/\s+/g, " ").slice(0, 600)}`).join("\n")}` : ""
  const envs = (Object.keys(state.deployed ?? {}) as Env[])
  const shipped = envs.length && stage !== "refine"
    ? `\n\nYa está desplegado en ${envs.join(" y ")}. Sus PRs están mergeadas: no las toques. Lo que cambia va en unidades nuevas, con ids que no existían, ramas nuevas desde la rama por defecto y PRs nuevas. En plan.json/build.json lista también las unidades de antes, tal cual.`
    : ""
  return { cause: `Sent back${note.trim() ? `: ${note.trim().slice(0, 60)}` : ""}`, text: `Te devuelven a esta etapa.\n\n${said}${news}${shipped}` }
}
export async function sendBack(key: string, stage: Stage, note = "") {
  if (!isKey(key)) throw new Error("Not a ticket key")
  if (starting.has(key)) throw new Error("It is starting already")
  starting.add(key)
  try {
    const state = await stateOf(key)
    const refusal = backRefusal(state, stage)
    if (refusal || !state) throw new Error(refusal ?? "Not a ticket of the pipeline")
    const to = stage as AgentStage
    // What a review or a test asked to fix is not this: it starts from what you say.
    const aside = (f: string) => rename(join(dirOf(key), f), join(dirOf(key), `${f}.prev`)).catch(() => {})
    for (const f of ["review.fix.json", "test.fix.json", ...(to === "build" ? ["build.progress.json", "build.checklist.json"] : [])]) await aside(f)
    if (!state.local && state.status === "needs-info") await labelTicket(key, [], [LABELS.needsInfo]).catch(() => {})
    const why = backWhy(state, to, note)
    await Bun.write(join(dirOf(key), "sent-back.md"), `# Devuelto a ${STAGE[to].title.toLowerCase()} · ${new Date().toISOString().slice(0, 16)}\n\n${note.trim() || "(sin nota)"}\n`)
    await save({ ...(await fresh(key, state.runs + 1, to)), summary: state.summary, fixing: null, autoFixes: 0, backNote: noteText(note) })
    void run(key, state.runs + 1, to, undefined, why)
  } finally {
    starting.delete(key)
  }
}

// What you wrote, without the lines that name the files you attached.
export const noteText = (note: string) => note.split(/\n*Attached (?:image|images|file|files) \(/)[0]!.trim() || null

// ---------- asking the agent about what it left ----------

// About one thing the run left: a question it asked, a test's result, a review's finding.
// A step: one a person does in the release, as the plan wrote it (its text, for it has no id of its own there).
const ABOUT_WORDS = { question: "la pregunta", result: "el resultado", finding: "el hallazgo", step: "el paso manual del despliegue" } as const
export const isAbout = (about: string) => /^(question|result|finding|step):[\w.-]{1,40}$/.test(about)
export const askPrompt = (key: string, about: string, text: string, step?: string) => {
  const [kind, of] = about.split(":") as [keyof typeof ABOUT_WORDS, string]
  // A question's key carries its run (ask-about.ts): the agent knows it by its id.
  const id = kind === "question" ? of.split(".").at(-1)! : of
  return `${TAG} ${key} · pregunta

Una persona del equipo te pregunta sobre ${ABOUT_WORDS[kind]} ${step ? `«${step}»` : id} de lo que dejaste: «${text}».

Contéstale en español, en lenguaje claro y en 150 palabras como máximo. Sin jerga: si usas un término técnico, explícalo en la misma frase. Si no lo sabes, dilo. No cambies nada: solo lee.`
}
// The agent answers in the run's own session, forked (the run's stays as it was); a
// follow-up goes on in that fork. It only reads: no edits, no scripts, no AWS.
const askArgs = (stage: Stage) => ["--setting-sources", "project,local", "--strict-mcp-config", "--model", newestOf(isRelease(stage) ? "opus" : STAGE[stage].model), "--effort", "low",
  "--disallowedTools", ...NEVER, "Edit", "Write", "NotebookEdit", "Bash(git push:*)", "Bash(git commit:*)", "Bash(gh pr create:*)", "Bash(aws:*)", "Bash(python3 fixtures.py:*)", "Bash(rm:*)"]
const ASK_MS = 5 * 60_000

// Why a question cannot be asked now, or null. One a time; one left waiting by a
// restart of the board lets the next go after a while.
// The session that wrote what it is about: a finding, the last review's; a result, the last
// test's (or check in prod); a question, the run that asked it (the one at hand).
export function sessionOf(state: Pick<PipelineState, "sessionId" | "history">, about: string): string | null {
  const kind = about.split(":")[0]
  const by = kind === "finding" ? ["review"] : kind === "result" ? ["test", "smoke"] : kind === "step" ? ["plan"] : null
  return by ? ([...(state.history ?? [])].reverse().find(r => by.includes(r.stage) && r.sessionId)?.sessionId ?? null) : state.sessionId
}
export function askRefusal(state: Pick<PipelineState, "sessionId" | "status" | "threads" | "history"> | null, about: string, q: string, now = Date.now()): string | null {
  if (!state || !sessionOf(state, about)) return "No run to ask about"
  // A release runs no agent: a step of it can be asked about while it goes.
  if (state.status === "running" && !about.startsWith("step:")) return "The agent is still at work: ask once it ends"
  if (!isAbout(about) || !q || q.length > 2000) return "Nothing to ask"
  const last = state.threads?.[about]?.at(-1)
  return last && last.a === null && !last.error && now - last.at < ASK_MS ? "It is still answering the last question" : null
}

export async function askPipeline(key: string, about: string, text: string) {
  const state = await stateOf(key)
  const q = text.trim()
  const refusal = askRefusal(state, about, q)
  const session = state && sessionOf(state, about)
  if (refusal || !state || !session) throw new Error(refusal ?? "No run to ask about")
  const step = about.startsWith("step:") ? manualStep((await withOrder(state)).order ?? [], about.slice(5))?.text : undefined
  if (about.startsWith("step:") && !step) throw new Error("The plan has no such step")
  const turns = state.threads?.[about] ?? []
  const from = turns.at(-1)?.session ?? null
  await save({ ...state, threads: { ...state.threads, [about]: [...turns, { q, a: null, at: Date.now() }] } })
  const args = ["-p", "--resume", from ?? session, ...(from ? [] : ["--fork-session"]), "--output-format", "json", "--permission-mode", "auto", ...askArgs(state.stage), "--", askPrompt(key, about, q, step ?? undefined)]
  const proc = spawn(await claudeBinary(), args, { cwd: dirOf(key), env: claudeEnv({ AGENT_CENTER_LAUNCH: "1" }), stdio: ["ignore", "pipe", "pipe"] })
  let out = ""
  proc.stdout?.on("data", d => (out += d))
  const timer = setTimeout(() => proc.kill(), ASK_MS)
  proc.on("exit", () => void answered(key, about, out).finally(() => clearTimeout(timer)))
}

// Its answer into the thread (or why there is none); its fork, for the next question.
async function answered(key: string, about: string, out: string) {
  const state = await stateOf(key)
  const turns = state?.threads?.[about]
  if (!state || !turns?.length) return
  const data = jsonOf(out.trim().split("\n").at(-1) ?? null)
  const answer = typeof data?.result === "string" && !data.is_error ? data.result.trim() : null
  const turn = { ...turns.at(-1)!, a: answer, session: data?.session_id ?? turns.at(-1)!.session ?? null, error: answer ? null : "The agent gave no answer: ask again" }
  await save({ ...state, threads: { ...state.threads, [about]: [...turns.slice(0, -1), turn] } })
}

// ---------- the release ----------

// How the team's repos deploy (stages/deploy.json), over the defaults.
async function deployConfig(): Promise<DeployConfig> {
  const text = await readText(join(STAGES_DIR, "deploy.json"))
  const data = text ? JSON.parse(text) : {}
  return { ...DEFAULT_CONFIG, ...data, default: { ...DEFAULT_CONFIG.default, ...data.default }, tag: { ...DEFAULT_CONFIG.tag, ...data.tag } }
}

// The plan's order for a release: the state's, or plan.json's for a plan from before the state kept it.
const withOrder = async (state: PipelineState): Promise<PipelineState> =>
  state.order?.length ? state : { ...state, order: orderIn(jsonOf(await readText(join(dirOf(state.key), "plan.json")))?.release) }

// A release to an environment: its steps, from the plan; or, when it failed (or you stopped it),
// the same one again from that step. A rollback that went is no release to go on with: a new one starts.
// only: the items you chose of what was left for later there.
async function startRelease(state: PipelineState, env: Env, only?: string[]) {
  const failedStep = !only && state.stage === env && state.release && !state.release.rollback ? state.release.steps.find(s => s.status === "failed") : undefined
  const resumed = failedStep ? retryStep(state.release!, failedStep.id) : null
  const ordered = await withOrder(state)
  const release = resumed ?? { env, steps: releaseSteps(ordered, env, await deployConfig(), only) }
  const next = resumed ? state : { ...(await fresh(state.key, state.runs + 1, env)), summary: state.summary }
  await save({ ...next, order: ordered.order, stage: env, status: "running", error: null, endedAt: null, release })
  void tickRelease(state.key)
}

// Node and pnpm as your terminal has them: the board runs from launchd, without your shell's nvm.
// nvm's default version (its alias, else the newest), and pnpm's own folder.
export function toolDirs(home = process.env.HOME ?? "", list = (d: string) => { try { return readdirSync(d) } catch { return [] as string[] } }, read = (f: string) => { try { return readFileSync(f, "utf8").trim() } catch { return "" } }) {
  const versions = list(join(home, ".nvm", "versions", "node")).filter(v => /^v\d/.test(v)).sort((a, b) => Bun.semver.order(a.slice(1), b.slice(1)))
  const alias = read(join(home, ".nvm", "alias", "default")).replace(/^v/, "")
  const node = versions.filter(v => !alias || v.slice(1) === alias || v.slice(1).startsWith(`${alias}.`)).at(-1) ?? versions.at(-1)
  return [...(node ? [join(home, ".nvm", "versions", "node", node, "bin")] : []), join(home, "Library", "pnpm")].filter(d => list(d).length)
}

const releaseOps: Ops = {
  sh: async (cmd, options) => {
    const r = await exec(cmd, { cwd: options?.cwd, timeoutMs: options?.timeoutMs ?? 20_000 })
    return { ok: r.code === 0, out: r.stdout.trim(), err: r.stderr.trim() }
  },
  now: Date.now,
  // A script runs on its own, like a stage: a restart of the board does not stop it.
  spawn: async (cwd, line, env, log, exit) => {
    await mkdir(join(log, ".."), { recursive: true })
    // A retry starts clean: an exit left by the last try would end this one at once.
    await rm(exit, { force: true })
    const out = openSync(log, "a")
    const proc = spawn("/bin/zsh", ["-lc", `${line}; echo $? > ${JSON.stringify(exit)}`],
      { cwd, env: { ...process.env, ...env, PATH: [`${cwd}/.venv/bin`, `${cwd}/node_modules/.bin`, ...toolDirs(), process.env.PATH].join(":") }, detached: true, stdio: ["ignore", out, out] })
    if (!proc.pid) throw new Error("The script did not start")
    proc.unref()
    return proc.pid
  },
  isAlive,
  readText,
  exists: existsSync,
  secret: async name => (await exec(["security", "find-generic-password", "-s", name, "-w"])).stdout.trim() || null,
  // The agent that resolves a PR's conflicts (lib/conflicts.ts): a build's
  // limits (it may push to the PR's branch, never merge), on its own process;
  // its session, the pipeline's.
  prComments: pendingComments,
  judge: (dir, prompt, log) => mkdir(join(log, ".."), { recursive: true }).then(() => spawnGate(dir, prompt, log)),
  isFixing: async (key, url) => (await prFixOf(fixFiles(key, url))).status === "running",
  agent: async (dir, prompt, logPath) => {
    await mkdir(join(logPath, ".."), { recursive: true })
    const log = openSync(logPath, "a")
    const tagged = `${TAG} ${dir.split("/").pop()} · resolver conflictos\n\n${prompt}`
    const proc = spawn(await claudeBinary(), ["-p", "--permission-mode", "auto", ...argsFor("build"), "--", tagged], { cwd: dir, env: claudeEnv({ AGENT_CENTER_LAUNCH: "1" }), detached: true, stdio: ["ignore", log, log] })
    if (!proc.pid) throw new Error("Claude Code did not start")
    proc.unref()
    return proc.pid
  },
}

// The commit staging ran of each repo (its last merge there): what goes to prod.
export const testedIn = (state: Pick<PipelineState, "deployed">) =>
  Object.fromEntries((state.deployed?.staging?.steps ?? []).filter(s => s.kind === "merge" && s.status === "done" && s.repo && s.sha).map(s => [s.repo!, s.sha!]))

// Takes a ticket's release as far as it goes now; done, it goes to Jira.
const ticking = new Set<string>()
async function tickRelease(key: string) {
  if (ticking.has(key)) return
  ticking.add(key)
  try {
    await locked(key, () => tickNow(key))
  } catch (err) {
    console.error(`release ${key}:`, err)
  } finally {
    ticking.delete(key)
  }
}
// Each release to an environment adds to what it runs (a fix's release takes only the new units).
export const shippedWith = (before: Release | undefined, release: Release): Release =>
  // What went, and what you skipped there (left for later: laterIn).
  ({ ...release, steps: [...(before?.steps ?? []).filter(s => s.status === "done" || s.status === "skipped" || !!s.sha), ...release.steps] })
async function tickNow(key: string) {
  {
    const state = await stateOf(key)
    if (!state?.release || state.status !== "running" || !isRelease(state.stage)) return
    const ctx = { key, run: state.runs, summary: state.summary ?? key, dir: dirOf(key), repos: join(ROOT, "repos"), stages: STAGES_DIR, tested: testedIn(state), config: await deployConfig(), units: state.units ?? [], scripts: state.scripts ?? [], checklist: state.checklist ?? [] }
    const advanced = await advanceRelease(state.release, ctx, releaseOps)
    const { isDone, failed } = advanced
    const release = await judged(state, advanced.release, ctx.config)
    const step = failed ? release.steps.find(s => s.id === failed) : undefined
    if (!isDone) return void (await save({ ...state, release, ...(step ? { status: "failed", error: `${step.title}: ${step.error ?? step.detail ?? "failed"}`, endedAt: Date.now() } : {}) }))
    // The release is saved as ended first; Jira after, and what it refuses is a warning (a release never hangs on it).
    // On a ticket not yours (local), nothing is written on it.
    const jira = async (what: string, call: () => Promise<unknown>): Promise<Check[]> => state.local ? [] : call().then(() => [], (err: Error) => [{ id: `jira-release-${what}`, label: `Jira did not take the release's ${what}`, status: "warn" as const, detail: err?.message ?? String(err) }])
    // Rolled back, the environment runs the code from before the ticket: it waits for new PRs.
    if (release.rollback) {
      const { [release.env]: _undone, ...deployed } = state.deployed ?? {}
      const back: PipelineState = { ...state, release, deployed, status: "failed", error: `Rolled back: ${release.env} runs the code from before ${key}`, endedAt: Date.now() }
      await save(back)
      const warned = [...(await jira("comment", () => commentOn(key, releaseComment(key, release)))), ...(await jira("label", () => labelTicket(key, [], [LABELS[release.env]])))]
      return void (warned.length && (await save({ ...back, checks: withJira([...(back.checks ?? []), ...warned], back.checks) })))
    }
    const live: PipelineState = { ...state, release, deployed: { ...state.deployed, [release.env]: shippedWith(state.deployed?.[release.env], release) }, status: "ready", endedAt: Date.now() }
    await save(live)
    const warned = [...(await jira("comment", () => commentOn(key, releaseComment(key, release)))),
      ...(await jira("label", () => labelTicket(key, [LABELS[release.env]], [LABELS.needsInfo, LABELS.ready, LABELS.planned, LABELS.built, LABELS.reviewed, ...(release.env === "prod" ? [LABELS.staging] : [])])))]
    const moved = await inJira(release.env === "staging" ? "in-staging" : "in-prod", live)
    const after: PipelineState = { ...live, ...moved, checks: withJira([...(moved.checks ?? live.checks ?? []), ...warned], live.checks) }
    await save(after)
    goOnAlone(after)
  }
}

// The step that waits, looked at by an agent (lib/gate.ts) once: started,
// then read when it answers. Where the team lets it decide (gates), its go
// is the yes; its hold, or a person's gate, waits for you.
async function judged(state: PipelineState, release: Release, config: DeployConfig): Promise<Release> {
  const step = release.steps.find(s => s.status === "waiting")
  if (!step || !config.gateAgent || !canJudge(step)) return release
  const dir = dirOf(state.key)
  const answer = join(dir, "gates", `${state.runs}-${step.id}.json`)
  const set = (advice: ReleaseStep["advice"]) => ({ ...release, steps: release.steps.map(s => (s.id === step.id ? { ...s, advice } : s)) })
  if (!step.advice) {
    await mkdir(join(dir, "gates"), { recursive: true })
    const pid = await spawnGate(dir, gatePrompt(state.key, dir, release.env, step, answer), join(dir, "gates", `${state.runs}-${step.id}.log`))
    return set({ verdict: "running", reason: null, pid })
  }
  if (step.advice.verdict !== "running") return release
  const text = await readText(answer)
  if (text === null) return isAlive(step.advice.pid ?? 0) ? release : set({ verdict: "hold", reason: "The agent stopped without an answer" })
  const advice = parseAdvice(text)
  const next = set(advice)
  return advice.verdict === "go" && config.gates?.[release.env] === "agent" ? approveStep(next, step.id, step.value ?? undefined) : next
}

// The agent that looks at a step: clean like a stage, only reads, on its own process.
async function spawnGate(dir: string, prompt: string, logPath: string): Promise<number> {
  const log = openSync(logPath, "a")
  const args = ["-p", "--permission-mode", "auto", "--setting-sources", "project,local", "--strict-mcp-config", "--model", newestOf("opus"), "--effort", "low",
    "--disallowedTools", ...NEVER, "Bash(git push:*)", "Bash(git commit:*)", "Bash(gh pr create:*)", "Bash(aws:*)", `Edit(/${join(ROOT, "repos")}/**)`, `Write(/${join(ROOT, "repos")}/**)`, "--", prompt]
  const proc = spawn(await claudeBinary(), args, { cwd: dir, env: claudeEnv({ AGENT_CENTER_LAUNCH: "1" }), detached: true, stdio: ["ignore", log, log] })
  if (!proc.pid) throw new Error("Claude Code did not start")
  proc.unref()
  return proc.pid
}

const MARKS = { done: "✓", skipped: "–", failed: "✗", pending: "·", waiting: "·", running: "·" }
export const releaseComment = (key: string, release: Release) =>
  `${MARK} · ${key} ${release.rollback ? "revertido en" : "en"} ${release.env}\n\n` + release.steps.map(s => `${MARKS[s.status]} ${s.title}${s.value && s.kind === "tag" ? ` (${s.value})` : ""}${s.detail ? `: ${s.detail}` : ""}`).join("\n")

// Undoing what a release did to an environment (lib/release.ts rollbackSteps),
// once it ended: after a test or a check that failed, or a release that broke.
export async function rollBackPipeline(key: string, env: Env) {
  const state = await stateOf(key)
  if (!state) throw new Error("Not a ticket of the pipeline")
  if (state.status === "running") throw new Error("A stage runs: wait for it to end")
  const deployed = state.deployed?.[env] ?? (state.release?.env === env && !state.release.rollback ? state.release : null)
  if (!deployed) throw new Error(`Nothing was deployed to ${env}`)
  const release: Release = { env, rollback: true, steps: rollbackSteps(deployed, await deployConfig()) }
  if (!release.steps.length) throw new Error(`Nothing to undo in ${env}`)
  await save({ ...(await fresh(key, state.runs + 1, env)), summary: state.summary, stage: env, status: "running", release })
  void tickRelease(key)
}

// You, on the step at hand: go on (a tag of your own, if you write one), past it.
// The people who commented on a merge's PR, asked to look at it again (a re-review on GitHub: they are told).
export async function rereviewPipeline(key: string, id: string) {
  const state = await stateOf(key)
  const step = state?.release?.steps.find(s => s.id === id)
  const url = step?.links.find(l => l.label.startsWith("PR #"))?.url
  const me = (await releaseOps.sh(["gh", "api", "user", "--jq", ".login"])).out
  const who = [...new Set((step?.feedback?.items ?? []).map(c => c.author).filter((a): a is string => !!a && a !== me && !a.endsWith("[bot]")))]
  const [, owner, repo, n] = url?.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/) ?? []
  if (!step || !n || !who.length) throw new Error("No one to ask on that step's PR")
  const r = await releaseOps.sh(["gh", "api", "-X", "POST", `repos/${owner}/${repo}/pulls/${n}/requested_reviewers`, ...who.flatMap(w => ["-f", `reviewers[]=${w}`])])
  if (!r.ok) throw new Error(r.err || "GitHub did not take it")
  await locked(key, async () => {
    const now = (await stateOf(key))!
    await save({ ...now, release: now.release && { ...now.release, steps: now.release.steps.map(s => (s.id === id && s.feedback ? { ...s, feedback: { ...s.feedback, askedAt: Date.now() } } : s)) } })
  })
  forgetPr(url!)
  return who
}

// only: approve a tag with only the ticket's changes on top of prod (lib/release.ts).
export async function stepPipeline(key: string, id: string, action: "approve" | "only" | "skip" | "unskip" | "address" | "relook", value?: string) {
  await locked(key, async () => {
    const state = await stateOf(key)
    if (!state?.release || !isRelease(state.stage)) throw new Error("No release on this ticket")
    const release = action === "approve" || action === "only" ? approveStep(state.release, id, value, action === "only" ? "ticket" : "all") : action === "unskip" ? unskipStep(state.release, id) : action === "address" ? addressStep(state.release, id) : action === "relook" ? relookStep(state.release, id) : skipStep(state.release, id)
    await save({ ...state, release, status: "running", error: null, endedAt: null })
  })
  void tickRelease(key)
}

// A script's report (or its log), as it left it.
// A document of the ticket's folder an agent names (plan.md, refine.md, ticket.md, sent-back.md…):
// its own files, never deeper, never another ticket's.
const DOC = /^[\w.-]+\.(md|json)$/
export async function ticketFiles(key: string): Promise<string[]> {
  if (!isKey(key)) return []
  return (await readdir(dirOf(key)).catch(() => [] as string[])).filter(f => DOC.test(f) && f !== "state.json").sort()
}
export async function pipelineFile(key: string, name: string) {
  if (!isKey(key) || !DOC.test(name) || name === "state.json") throw new Error("Not a document of the ticket")
  return readText(join(dirOf(key), name))
}

export async function pipelineReport(key: string, file: string) {
  if (!isKey(key) || !/^[\w.-]+-(staging|prod)-(simulate|execute)\.(csv|log)$/.test(file) || file.includes("..")) throw new Error("Not a report")
  return readText(join(dirOf(key), "scripts", file))
}

// The pipeline is on only where a team set it up: its stages' instructions.
export const isPipelineOn = () => existsSync(join(STAGES_DIR, "refine.md"))

// The steps a release would take, before you start it.
// The environments with something of the ticket they do not run yet: after a test, staging (a script a fix added).
// What only a person does there (a plan's note for staging, once it was tested) brings no release back.
// What you left for later there brings no release back either: it waits for your choice (laterPipeline).
async function pendingEnvs(state: PipelineState | null): Promise<Env[]> {
  if (state?.stage !== "test" || state.status !== "ready") return []
  const [ordered, config] = [await withOrder(state), await deployConfig()]
  const later = new Set(laterIn(ordered, "staging", config).map(itemOf))
  return releaseSteps(ordered, "staging", config).some(s => s.kind !== "manual" && !later.has(itemOf(s))) ? ["staging"] : []
}

// ---------- what you left for later ----------

const ENVS_BOTH: Env[] = ["staging", "prod"]
// What each environment lacks that you skipped there, as items a person reads at once: code (what
// it delivers, its repo and PR), a script, or a step of yours (its title in Your part, and when);
// each with what the release would do. None while something runs.
export type LaterItem = { key: string; kind: "code" | "script" | "yours"; title: string; repo: string | null; pr: string | null; when: string | null; does: string[] }
const shortened = (text: string) => (text.length > 90 ? `${text.slice(0, text.lastIndexOf(" ", 88))}…` : text)
const withoutRepo = (title: string, repo: string | null) => {
  const plain = repo && title.startsWith(`${repo}: `) ? title.slice(repo.length + 2) : title
  // An action reads as one ("Merge PR #85…"); a command stays as it is typed ("pnpm update:preview").
  return /^(merge|release|tag|deploy|revert|run)\b/.test(plain) ? plain.charAt(0).toUpperCase() + plain.slice(1) : plain
}
export function laterItems(state: Pick<PipelineState, "units" | "scripts">, steps: ReleaseStep[], part: YourPart | null): LaterItem[] {
  return itemsOf(steps).map(({ key }) => {
    const own = steps.filter(s => itemOf(s) === key)
    const [kind, id] = key.split(":") as ["unit" | "script" | "manual", string]
    if (kind === "unit") {
      const u = (state.units ?? []).find(x => x.id === id)
      return { key, kind: "code" as const, title: u?.title ?? own[0]!.title, repo: u?.repo ?? own[0]!.repo, pr: u?.pr ?? null, when: null, does: own.map(s => withoutRepo(s.title, s.repo)) }
    }
    if (kind === "script") {
      const x = (state.scripts ?? []).find(v => v.id === id)
      return { key, kind: "script" as const, title: x?.title ?? own[0]!.title, repo: own[0]!.repo, pr: null, when: x?.when || null, does: own.map(s => withoutRepo(s.title, s.repo)) }
    }
    const section = part?.sections.find(sec => sec.step === id)
    return { key, kind: "yours" as const, title: section?.title ?? shortened(own[0]!.title), repo: null, pr: null, when: section?.when ?? null, does: [own[0]!.title] }
  })
}
async function laterOf(state: PipelineState | null) {
  if (!state || state.status === "running") return null
  const [ordered, config] = [await withOrder(state), await deployConfig()]
  const part = jsonOf(await readText(partFile(state.key))) as YourPart | null
  return Object.fromEntries(ENVS_BOTH.map(env => [env, laterItems(state, laterIn(ordered, env, config), part)])) as Record<Env, LaterItem[]>
}
// What you chose of it: sent there now (a release with only that), or left out of it for good.
export async function laterPipeline(key: string, env: Env, keys: string[], action: "deploy" | "leave") {
  const state = await stateOf(key)
  if (!state || state.status === "running") throw new Error("Wait for what runs now to end")
  const later = new Set(laterIn(await withOrder(state), env, await deployConfig()).map(itemOf))
  if (!keys.length || keys.some(k => !later.has(k))) throw new Error("That is not left for later")
  if (action === "deploy") return startRelease(state, env, keys)
  await locked(key, async () => {
    const now = (await stateOf(key))!
    await save({ ...now, leftOut: { ...now.leftOut, [env]: [...new Set([...(now.leftOut?.[env] ?? []), ...keys])] } })
  })
}
// What the environment a test or a check looks at does not run (left for later, or out): its criteria are not to be tried.
async function writeNotDeployed(key: string, state: PipelineState | null, stage: "test" | "smoke") {
  const env: Env = stage === "test" ? "staging" : "prod"
  const file = join(dirOf(key), "not-deployed.md")
  if (!state) return
  const [ordered, config] = [await withOrder({ ...state, leftOut: {} }), await deployConfig()]
  const away = new Set([...laterIn(ordered, env, config).map(itemOf), ...(state.leftOut?.[env] ?? [])])
  const steps = releaseSteps(ordered, env, config).filter(s => away.has(itemOf(s)))
  if (!steps.length) return void (await rm(file, { force: true }))
  await Bun.write(file, `# Lo que ${env} no tiene de ${key}\n\nUna persona lo dejó fuera de ${env}. Sus criterios no se pueden probar ahí: van como untested, nunca como fail.\n\n${steps.map(s => `- ${s.title}`).join("\n")}\n`)
}
async function previewOf(state: PipelineState | null) {
  if (!state || state.status !== "ready") return null
  const toStaging = state.stage === "test" && (await pendingEnvs(state)).includes("staging")
  const env: Env | null = state.stage === "review" && !blocking(state.findings).length ? "staging" : toStaging ? "staging" : state.stage === "test" && !failing(state.results).length && !untried(state.results).length ? "prod" : null
  if (!env) return null
  const config = await deployConfig()
  // What a person must have done first, for the repos this release takes there.
  const reminders = [...new Set((state.units ?? []).map(u => config.remind?.[u.repo]?.[env]).filter((r): r is string => !!r))]
  return { env, steps: await Promise.all(releaseSteps(await withOrder(state), env, config).map(seenBefore)), reminders }
}
// A person's step the board sees done already shows done before the release starts.
// What it found stays a minute: the board asks for the preview often.
const seen = new Map<string, { at: number; found: string | null }>()
async function seenBefore(step: ReleaseStep): Promise<ReleaseStep> {
  const check = step.note?.check
  if (!check) return step
  const id = JSON.stringify(check)
  const last = seen.get(id)
  const isFresh = !!last && Date.now() - last.at < 60_000
  const found = isFresh ? last!.found : await seenDone(check, releaseOps.sh).catch(() => null)
  if (!isFresh) seen.set(id, { at: Date.now(), found })
  return found ? { ...step, status: "done", detail: found } : step
}

// Your answers, written here: to Jira, and the stage again.
export async function answerPipeline(key: string, answers: Record<string, string>) {
  if (starting.has(key)) throw new Error("It is starting already")
  starting.add(key)
  try {
    const state = await stateOf(key)
    if (state?.status !== "needs-info" || isRelease(state.stage)) throw new Error("This ticket waits for no answers")
    // A ticket not yours keeps them here (ticket.md reads them); one of yours, in Jira.
    if (state.local) await appendFile(join(dirOf(key), "answers.md"), `${answersComment(state.questions, answers)}\n\n`)
    else {
      await commentOn(key, answersComment(state.questions, answers))
      await labelTicket(key, [], [LABELS.needsInfo])
    }
    const next = await fresh(key, state.runs + 1, state.stage)
    await save({ ...next, summary: state.summary, history: withAnswers(next.history ?? [], state.runs, state.questions, answers) })
    void run(key, state.runs + 1, state.stage, undefined, { cause: "Your answers", text: answersWhy(state, answers) })
  } finally {
    starting.delete(key)
  }
}

// From zero: no state, no labels; the comments stay as context.
export async function resetPipeline(key: string) {
  if (!isKey(key)) throw new Error("Not a ticket key")
  const state = await stateOf(key)
  if (state?.status === "running") throw new Error("A stage runs: wait for it to end")
  const live = Object.keys(state?.deployed ?? {})
  if (live.length) throw new Error(`It runs in ${live.join(" and ")}: starting over would lose its rollback. Send it back to a stage instead`)
  if (!state?.local) await labelTicket(key, [], Object.values(LABELS))
  await rename(dirOf(key), `${dirOf(key)}.old-${Date.now()}`).catch(() => {})
}

// Out of the pipeline: the agent at work stops, the labels go (on a ticket of
// yours) and the run is put aside (<key>.removed-<ts>, nothing deleted).
// Jira's statuses, the PRs and the code stay as they are.
// Close a ticket: it leaves the pipeline, and what it left on this Mac goes (its worktrees and
// releases' checkouts, its local branches GitHub has, its runs put aside); a short record of it
// stays (closed/: its state, documents, evidence, scripts' reports). The code, its PRs and Jira
// stay as they are, but for the pipeline's labels. A branch with commits GitHub lacks stays, said.
// An agent at work stops first; a release at work does not: wait for it, or stop it.
export async function closePipeline(key: string): Promise<{ warnings: string[] }> {
  if (!isKey(key)) throw new Error("Not a ticket key")
  if (starting.has(key)) throw new Error(`${key} is starting: wait a moment`)
  const at = Date.now()
  const state = await locked(key, async () => {
    const state = await stateOf(key)
    if (!state) throw new Error(`${key} is not in the pipeline`)
    if (state.status === "running") await stopToClose(state)
    await rename(dirOf(key), join(ROOT, `${key}.removed-${at}`))
    return state
  })
  const found = await foundFor(key)
  const record = found.archives.find(a => a.at === at)!
  const all = leftoversOf(found)
  const { picked, kept } = closingOf(all, record.name)
  const failed = await runCleanup(picked, found)
  await keepBranches(key, keptAfter(all, picked))
  await slim(record.path)
  await mkdir(CLOSED, { recursive: true })
  await rename(record.path, join(CLOSED, `${key}-${at}`))
  const labels = state.local ? [] : await labelTicket(key, [], Object.values(LABELS)).then(() => [], (err: Error) => [`${key}: its labels stay in Jira (${err.message})`])
  return { warnings: [...kept.map(l => `${l.label} stays: ${l.warn}`), ...failed, ...labels] }
}
const CLOSED = join(ROOT, "closed")
// What a close removes: everything left but its own record and a branch with commits GitHub lacks.
export const closingOf = (all: Leftover[], record: string) => ({
  picked: all.filter(l => l.id !== `run:${record}` && l.isPicked),
  kept: all.filter(l => l.kind === "branch" && !l.isPicked),
})
// A closed ticket's record keeps what it said and showed, not the code it worked on nor its logs.
async function slim(dir: string) {
  await Promise.all(["work", "release"].map(d => rm(join(dir, d), { recursive: true, force: true })))
  const logs = (await readdir(dir).catch(() => [] as string[])).filter(f => f.endsWith(".log"))
  await Promise.all(logs.map(f => rm(join(dir, f), { force: true })))
}
// Its agent stops, and it is put aside as stopped: nothing reads it as at work any more.
async function stopToClose(state: PipelineState) {
  if (isRelease(state.stage)) throw new Error(`A release is at work on ${state.key}: wait for it to end, or stop it`)
  if (!state.pid) throw new Error(`${state.key} is starting: wait a moment`)
  endGroup(state.pid)
  await save({ ...state, status: "failed", error: "Closed", endedAt: Date.now() })
}
// The tickets closed, the latest first: what each was and where it got.
export async function closedTickets() {
  const names = await readdir(CLOSED).catch(() => [] as string[])
  const found = await Promise.all(names.map(async name => {
    const m = name.match(/^([A-Z][A-Z0-9]+-\d+)-(\d+)$/)
    if (!m) return null
    const state = jsonOf(await readText(join(CLOSED, name, "state.json"))) as PipelineState | null
    return { key: m[1]!, at: Number(m[2]), summary: state?.summary ?? null, stage: state?.stage ?? null, deployed: Object.keys(state?.deployed ?? {}) }
  }))
  return found.filter((c): c is NonNullable<typeof c> => !!c).sort((a, b) => b.at - a.at)
}

// ---------- tickets the stages propose (proposals.ts) ----------

// A proposed ticket, created by you: yours, and linked to a ticket of yours (a
// sub-task goes inside it). A link Jira refuses is a warning: the ticket stays.
export const createProposed = (key: string, id: string) => locked(key, async () => {
  const state = await stateOf(key)
  const p = state?.proposals?.find(x => x.id === id)
  if (!state || p?.status !== "proposed") throw new Error("No such proposal")
  if (waitsOn(p, state.status === "needs-info" ? state.questions.map(q => q.id) : [])) throw new Error(`It waits for your answer to ${p.question}`)
  const anchor = anchorOf(p, ticketsOfYours(state))
  if (!anchor) throw new Error("No ticket of yours to link it to")
  const { created, warning } = await createInJira(p, anchor, newDescription(p, key))
  await save({ ...state, proposals: state.proposals!.map(x => (x.id === id ? { ...x, status: "created" as const, created } : x)) })
  return { created, anchor, warning }
})
// In Jira, as jira.json says: a sub-task inside the ticket of yours, else a ticket linked to it.
// A ticket of its own, as jira.json's newIssue says. A project that needs a component (PP
// does) gets the proposal's, else the anchor's, else newIssue's.
type NewIssueConf = { project?: string; types?: Record<string, string>; labels?: string[]; components?: string[] } | undefined
async function newIssueOf(p: Proposal, anchor: string, description: string, conf: NewIssueConf) {
  const typeId = conf?.types?.[p.kind]
  if (!conf?.project || !typeId) throw new Error(`jira.json has no newIssue type for ${p.kind}`)
  const components = componentsFor(p, await componentsOf(anchor).catch(() => []), conf.components ?? [])
  return { project: conf.project, typeId, summary: p.summary, description, labels: conf.labels ?? [], priority: p.priority, components }
}
async function createInJira(p: Proposal, anchor: string, description: string) {
  const conf = jsonOf(await readText(join(STAGES_DIR, "jira.json")))
  if (p.kind === "subtask") {
    if (!conf?.subtaskType) throw new Error("jira.json has no subtaskType")
    return { created: await createSubtask(anchor, p.summary, conf.subtaskType, description, p.priority), warning: null }
  }
  const created = await createIssue(await newIssueOf(p, anchor, description, conf?.newIssue))
  const warning = await relateTickets(created, anchor).then(() => null, (err: Error) => `${created} is not linked to ${anchor}: ${err.message}`)
  return { created, warning }
}
// Your changes to a proposal before you create it.
export const editProposed = (key: string, id: string, edit: Edit) => locked(key, async () => {
  const state = await stateOf(key)
  const p = state?.proposals?.find(x => x.id === id)
  if (!state || !p) throw new Error("No such proposal")
  const next = edited(p, edit)
  await save({ ...state, proposals: state.proposals!.map(x => (x.id === id ? next : x)) })
})
export const dismissProposed = (key: string, id: string) => locked(key, async () => {
  const state = await stateOf(key)
  if (!state?.proposals?.some(x => x.id === id && x.status === "proposed")) throw new Error("No such proposal")
  await save({ ...state, proposals: state.proposals.map(x => (x.id === id ? { ...x, status: "dismissed" as const } : x)) })
})

// ---------- what a ticket leaves once out (cleanup.ts) ----------

const archivesOf = async (key: string): Promise<Archive[]> => {
  const names = await readdir(ROOT).catch(() => [] as string[])
  const found = names.flatMap(name => {
    const a = archiveOf(name, key)
    return a ? [{ name, path: join(ROOT, name), at: a.at }] : []
  })
  return Promise.all(found.map(async a => ({ ...a, state: jsonOf(await readText(join(a.path, "state.json"))) as PipelineState | null })))
}
const KEPT = join(ROOT, "kept-branches.json")
const keptBranchesOf = async (key: string): Promise<KeptBranch[]> => jsonOf(await readText(KEPT))?.[key] ?? []
async function keepBranches(key: string, kept: KeptBranch[]) {
  const all = jsonOf(await readText(KEPT)) ?? {}
  await writeJsonAtomic(KEPT, { ...all, [key]: kept.length ? kept : undefined }, { pretty: true })
}
async function cloneOf(key: string, repo: string, archives: Archive[], kept: KeptBranch[]): Promise<Clone> {
  const sh = (cmd: string[]) => releaseOps.sh(cmd, { cwd: join(ROOT, "repos", repo) })
  const worktrees = worktreesIn((await sh(["git", "worktree", "list", "--porcelain"])).out).map(w => ({ ...w, exists: existsSync(w.path) }))
  const local = (await sh(["git", "for-each-ref", "--format=%(refname:short)", "refs/heads"])).out.split("\n").filter(Boolean)
  const branches = await Promise.all(wantedBranches(key, archives, repo, local, kept).map(async name => ({ name, unpushed: Number((await sh(["git", "rev-list", "--count", name, "--not", "--remotes"])).out) || 0 })))
  return { repo, worktrees, branches }
}
async function foundFor(key: string): Promise<Found> {
  if (!isKey(key)) throw new Error("Not a ticket key")
  const [archives, kept] = await Promise.all([archivesOf(key), keptBranchesOf(key)])
  const repos = (await readdir(join(ROOT, "repos"), { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory()).map(d => d.name)
  return { key, liveDir: dirOf(key), live: await stateOf(key), archives, kept, clones: await Promise.all(repos.map(r => cloneOf(key, r, archives, kept))) }
}
// A kept branch deleted by hand meanwhile is forgotten.
export async function leftovers(key: string) {
  const found = await foundFor(key)
  const items = leftoversOf(found)
  const kept = (found.kept ?? []).filter(k => items.some(i => i.id === `branch:${k.repo}:${k.branch}`))
  if (kept.length !== found.kept?.length) await keepBranches(key, kept)
  return items
}
// Only what you picked, and only if it is still left now; what fails is said, the rest goes on.
export async function cleanUp(key: string, ids: string[]) {
  const found = await foundFor(key)
  const all = leftoversOf(found)
  const picked = all.filter(l => ids.includes(l.id))
  if (!picked.length) throw new Error("Nothing of that is left")
  await keepBranches(key, keptAfter(all, picked))
  return { failed: await runCleanup(picked, found) }
}
// What was picked goes: worktrees, their branches, the runs put aside; what fails is said, the rest goes on.
async function runCleanup(picked: Leftover[], found: Found): Promise<string[]> {
  const failed: string[] = []
  for (const step of cleanupSteps(picked, join(ROOT, "repos"), found.archives)) {
    if ("remove" in step) await rm(step.remove, { recursive: true, force: true }).catch((err: Error) => failed.push(`${basename(step.remove)}: ${err.message}`))
    else {
      const r = await releaseOps.sh(step.cmd, { cwd: step.cwd })
      if (!r.ok) failed.push(`${basename(step.cwd)}: ${step.cmd.slice(1, 3).join(" ")} ${step.cmd.at(-1)}: ${r.err}`)
    }
  }
  // A worktree whose folder went with its run: git forgets it too.
  for (const repo of new Set(picked.filter(l => l.kind === "worktree").map(l => l.id.split(":")[1]!))) await releaseOps.sh(["git", "worktree", "prune"], { cwd: join(ROOT, "repos", repo) })
  return failed
}

// Every ticket in the pipeline (not the runs started over), the latest first.
export async function pipelines(): Promise<PipelineState[]> {
  const paths = await Array.fromAsync(new Bun.Glob("*/state.json").scan({ cwd: ROOT })).catch(() => [] as string[])
  const states = await Promise.all(paths.map(p => p.split("/")[0]!).filter(isKey).map(stateOf))
  return Promise.all(states.filter((s): s is PipelineState => !!s).sort((a, b) => b.startedAt - a.startedAt).map(forBoard))
}

// Answers written in Jira (by you or anyone): the stage goes on with them. On a ticket
// that waits for nothing of Jira, what people wrote since its last run is news: the card
// says so, for you to send it back (a person decides where it goes).
async function poll() {
  for (const state of await pipelines()) {
    if (state.local || state.status === "running") continue
    try {
      const t = await ticket(state.key)
      if (state.status === "needs-info" && state.askedAt && !isRelease(state.stage)) {
        if (!answeredAfter(t.comments, state.askedAt)) continue
        await labelTicket(state.key, [], [LABELS.needsInfo])
        void run(state.key, state.runs + 1, state.stage as AgentStage, undefined, { cause: "Answers in Jira", text: "Han contestado en Jira a tus preguntas: están en los comentarios de ticket.md de después de tu pregunta. Si algo sigue sin estar claro, pregunta otra vez (needs-info); si no, sigue." })
        continue
      }
      await noteNews(state.key, t.comments)
    } catch {}
  }
}
const noteNews = (key: string, comments: TicketComment[]) => locked(key, async () => {
  const state = await stateOf(key)
  if (!state || state.status === "running") return
  const news = newsOf(comments, readAtOf(state))
  if ((news?.comments.length ?? 0) !== (state.news?.comments.length ?? 0)) await save({ ...state, news })
})
// When the last run read the ticket (a ticket from before: its last agent run's start).
const readAtOf = (state: PipelineState) =>
  state.readAt ?? [...(state.history ?? [])].reverse().find(r => !isRelease(r.stage) && r.status !== "running")?.startedAt ?? state.startedAt
const WATCH_MS = 10_000
export const startPipelinePoll = () => {
  void watch()
  setInterval(() => void watch(), WATCH_MS)
  setInterval(() => void poll(), POLL_MS)
}
