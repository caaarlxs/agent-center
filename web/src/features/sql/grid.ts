// The results of a query as the grid shows them and as you take them away:
// copied as a table (tabs, for a spreadsheet), exported as CSV, each column
// as wide as what it holds. Pure.
export type Col = { name: string; type: string }

const NUMERIC = new Set(["int2", "int4", "int8", "float4", "float8", "numeric", "money", "oid"])
export const isNumeric = (type: string) => NUMERIC.has(type)

/** A value as a cell shows it: NULL apart from an empty text. */
export const shown = (v: unknown) => (v === null || v === undefined ? { text: "NULL", isNull: true } : { text: String(v), isNull: false })

const asText = (v: unknown) => (v === null || v === undefined ? "" : String(v))

/** The rows as a table to paste in a spreadsheet: a line each, tabs between cells. */
export const toTsv = (cols: Col[], rows: unknown[][]) =>
  [cols.map(c => c.name), ...rows.map(r => r.map(v => asText(v).replace(/[\t\n\r]+/g, " ")))].map(line => line.join("\t")).join("\n")

const quote = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
/** The rows as CSV. */
export const toCsv = (cols: Col[], rows: unknown[][]) => [cols.map(c => quote(c.name)), ...rows.map(r => r.map(v => quote(asText(v))))].map(line => line.join(",")).join("\n")

const CHAR_PX = 7.4 // a character of the grid's monospace at 12px
const MIN_PX = 64
const MAX_PX = 420

/** Each column's width: its name or its longest value among the first rows, within limits. */
export function widthsOf(cols: Col[], rows: unknown[][]) {
  const sample = rows.slice(0, 200)
  return cols.map((c, i) => {
    const longest = Math.max(c.name.length + 2, ...sample.map(r => shown(r[i]).text.length))
    return Math.round(Math.min(MAX_PX, Math.max(MIN_PX, longest * CHAR_PX + 24)))
  })
}
