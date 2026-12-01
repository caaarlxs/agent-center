// A query written by Claude from your question (the SQL section's Ask): it
// knows the connection's tables and columns, with what each holds when the
// database keeps comments on them (dbt writes its descriptions there), and,
// when the connection names the folder of the project that builds the
// database (a dbt repo, its docs), it reads there what the question needs:
// where each fact lives and how it is worked out. Headless, only reading
// tools, no hooks, nothing saved. It writes the query; you run it.

import { DATA_DIR } from "./config"
import { claudeBinary } from "./launch"
import { claudeEnv, exec } from "./proc"
import { type SchemaTree, connectionFor, schemaOf } from "./sql"

const TIMEOUT_MS = 240_000
const SCHEMA_CHARS = 120_000
const COMMENT_CHARS = 160
const QUESTION_CHARS = 4000
const QUERY_CHARS = 20_000

const oneLine = (text: string, chars: number) => {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > chars ? `${flat.slice(0, chars)}…` : flat
}

/** The tables as Claude reads them: one line each, its columns (with their comments while they fit), then fewer details until the whole fits. */
export function schemaText(tree: SchemaTree, chars = SCHEMA_CHARS) {
  const render = (detail: 2 | 1 | 0) =>
    tree.flatMap(s => s.tables.map(t => {
      const head = `${s.name}.${t.name}${t.kind === "view" ? " (view)" : ""}${t.comment ? ` -- ${oneLine(t.comment, COMMENT_CHARS)}` : ""}`
      if (detail === 0) return head
      const cols = t.columns.map(c => `${c.name} ${c.type}${detail === 2 && c.comment ? ` -- ${oneLine(c.comment, COMMENT_CHARS)}` : ""}`)
      return `${head}\n  ${cols.join(detail === 2 ? "\n  " : ", ")}`
    })).join("\n")
  for (const detail of [2, 1, 0] as const) {
    const text = render(detail)
    if (text.length <= chars || detail === 0) return text.slice(0, chars)
  }
  return ""
}

export const promptFor = (o: { name: string; database: string; schema: string; question: string; current: string; hasProject: boolean; canWrite: boolean }) => `You write PostgreSQL for a person who asks about their database "${o.name}" (database ${o.database}).

Rules:
- Answer with ONE query in a \`\`\`sql block, then at most three short lines in the person's language: what it assumes, or a doubt worth checking. Nothing before the block.
- Use only tables and columns that exist (below). Qualify each table with its schema. Prefer the modelled, documented tables (marts, dimensions, facts) over raw or staging ones when they answer the question.
- ${o.canWrite ? "Only change data (INSERT, UPDATE, DELETE, DDL) when the question plainly asks for it." : "The connection is read-only: write a query that only reads."}
- Readable SQL: lower-case keywords, one clause per line, CTEs for steps, a LIMIT on a plain list of rows.
${o.hasProject ? `- The folder you are in holds the project that builds this database (models, their docs, notes for agents). Read what this question needs to know where each fact lives and how it is worked out (CLAUDE.md, a model's .yml, the SQL of a model, known pitfalls such as duplicated rows). Be quick: a few reads, not the whole project.\n` : ""}
${o.current.trim() ? `The query in the editor now (the question may be about it, e.g. to change or fix it):\n\`\`\`sql\n${o.current.slice(0, QUERY_CHARS)}\n\`\`\`\n\n` : ""}The tables (schema.table -- what it holds; then its columns):
${o.schema}

The question:
${o.question}`

/** The SQL and the note after it, from Claude's answer. */
export function answerOf(text: string): { sql: string; note: string } {
  const block = text.match(/```(?:sql|postgres(?:ql)?)?\s*\n([\s\S]*?)```/i)
  if (!block) return { sql: "", note: text.trim() }
  return { sql: block[1]!.trim(), note: text.slice(block.index! + block[0].length).trim() }
}

/** A query for the question, on the connection (the one in the editor given, to change). */
export async function askSql(id: unknown, question: unknown, current: unknown) {
  const c = await connectionFor(id)
  const q = String(question ?? "").trim().slice(0, QUESTION_CHARS)
  if (!q) throw new Error("Ask something first")
  const schema = schemaText(await schemaOf(c.id))
  const hasProject = !!c.context
  const prompt = promptFor({ name: c.name, database: c.database, schema, question: q, current: String(current ?? ""), hasProject, canWrite: c.canWrite })
  const tools = hasProject ? "Read,Grep,Glob" : ""
  const { code, stdout, stderr } = await exec(
    [
      await claudeBinary(), "-p", "--output-format", "json", "--model", "sonnet", "--tools", tools,
      ...(hasProject ? ["--allowedTools", tools] : []),
      "--no-session-persistence", "--settings", JSON.stringify({ disableAllHooks: true }),
    ],
    { cwd: c.context || DATA_DIR, env: claudeEnv(), input: prompt, timeoutMs: TIMEOUT_MS },
  )
  if (code === null) throw new Error("Claude took too long: ask something narrower")
  let result = ""
  try {
    const out = JSON.parse(stdout)
    if (out.is_error) throw new Error(String(out.result || "Claude could not answer"))
    result = String(out.result ?? "")
  } catch (err) {
    throw err instanceof SyntaxError ? new Error(stderr.trim().split("\n").pop() || "Claude could not answer") : err
  }
  const answer = answerOf(result)
  if (!answer.sql) throw new Error(answer.note || "Claude wrote no query")
  return answer
}
