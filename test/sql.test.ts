import { expect, test } from "bun:test"
import { cellOf, connectionOf, typeName, withLimit, writesOf } from "../lib/sql"
import { answerOf, schemaText } from "../lib/sql-ask"

test("a query with no limit of its own gets one more row than shown, to tell there are more", () => {
  expect(withLimit("select * from analytics.dim_deals", 1000)).toEqual({ text: "select * from analytics.dim_deals\nLIMIT 1001", isLimited: true })
  expect(withLimit("  WITH x AS (select 1) select * from x order by 1 ;  \n", 50).text).toBe("WITH x AS (select 1) select * from x order by 1\nLIMIT 51")
  expect(withLimit("-- the deals\nselect 1", 10).isLimited).toBe(true)
})

test("a query keeps what it says: its own limit, a write, several statements, a lock", () => {
  for (const q of ["select * from t limit 5", "select * from t LIMIT ALL", "update t set a = 1", "select 1; select 2", "select * from t for update", "explain select 1", "show search_path"])
    expect(withLimit(q, 1000)).toEqual({ text: q, isLimited: false })
})

test("a column's type by name, from Postgres's number for it", () => {
  expect(typeName(23)).toBe("int4")
  expect(typeName(1184)).toBe("timestamptz")
  expect(typeName(1009)).toBe("text[]")
  expect(typeName(424242)).toBe("424242")
})

test("each value as the page shows it", () => {
  expect(cellOf(null, 25)).toBeNull()
  expect(cellOf(new Date("2026-01-02T03:04:05.000Z"), 1184)).toBe("2026-01-02T03:04:05.000Z")
  expect(cellOf(new Date("2026-01-02T00:00:00.000Z"), 1082)).toBe("2026-01-02")
  expect(cellOf({ n: 1 }, 3802)).toBe('{"n":1}')
  expect(cellOf(["a", "b"], 1009)).toBe('["a","b"]')
  expect(cellOf(12n, 20)).toBe("12")
  expect(cellOf(new Uint8Array([1, 255]), 17)).toBe("\\x01ff")
  expect(cellOf(true, 16)).toBe(true)
  expect(cellOf(4.5, 701)).toBe(4.5)
})

test("a connection as the page sends it: checked, an SSH tunnel only with a host to go through", () => {
  const c = connectionOf({ name: " Analytics ", host: "db.example.com", port: "5432", database: "analytics", user: "me", ssl: "require", tunnel: { via: "bastion", host: "db.internal", port: 5432 } })
  expect(c).toMatchObject({ name: "Analytics", host: "db.example.com", port: 5432, database: "analytics", user: "me", ssl: "require", canWrite: false, tunnel: { via: "bastion", host: "db.internal", port: 5432 } })
  expect(c.id).toMatch(/^[\w-]{6,}$/)
  expect(connectionOf({ name: "x", host: "h", port: 5432, database: "d", user: "u", tunnel: { via: "" } }).tunnel).toBeNull()
  expect(() => connectionOf({ name: "x", host: "h; rm -rf /", port: 5432, database: "d", user: "u" })).toThrow()
  expect(() => connectionOf({ name: "x", host: "h", port: 5432, database: "d", user: "u", tunnel: { via: "-oProxyCommand=evil", host: "h", port: 1 } })).toThrow()
  expect(() => connectionOf({ name: "", host: "h", port: 5432, database: "d", user: "u" })).toThrow()
})

test("writesOf finds what a query changes, and the UPDATEs and DELETEs with no WHERE", () => {
  expect(writesOf("select * from t")).toEqual({ writes: [], everyRow: [] })
  expect(writesOf("with x as (select 1) select * from x; show search_path; explain select 1")).toEqual({ writes: [], everyRow: [] })
  expect(writesOf("delete from t")).toEqual({ writes: ["DELETE"], everyRow: ["DELETE"] })
  expect(writesOf("update t set a = 1 where id = 2; drop table u;")).toEqual({ writes: ["UPDATE", "DROP"], everyRow: [] })
  expect(writesOf("with gone as (delete from t where a returning *) select * from gone").writes).toEqual(["DELETE"])
  expect(writesOf("explain analyze update t set a = 1").writes).toEqual(["UPDATE"])
  expect(writesOf("explain update t set a = 1").writes).toEqual([])
  expect(writesOf("select * into copy_t from t").writes).toEqual(["SELECT INTO"])
  expect(writesOf("insert into t values (1)").writes).toEqual(["INSERT"])
  expect(writesOf("truncate t; create table z (a int); alter table z add b int").writes).toEqual(["TRUNCATE", "CREATE", "ALTER"])
})

test("writesOf reads past comments and quoted text", () => {
  expect(writesOf("-- delete from t\nselect 'drop table x; delete' as a /* update */").writes).toEqual([])
  expect(writesOf(`select "update" from t`).writes).toEqual([])
  expect(writesOf("select $$; delete from t$$").writes).toEqual([])
  expect(writesOf("select updated_at, deleted from t").writes).toEqual([])
})

test("schemaText gives each table a line, its comment and columns, and fewer details when it is long", () => {
  const tree = [{ name: "analytics", tables: [{ name: "dim_deals", kind: "table" as const, comment: "One row per deal", columns: [{ name: "id", type: "int8", comment: "The deal" }, { name: "stage", type: "text" }] }] }]
  expect(schemaText(tree)).toBe("analytics.dim_deals -- One row per deal\n  id int8 -- The deal\n  stage text")
  expect(schemaText(tree, 62)).toBe("analytics.dim_deals -- One row per deal\n  id int8, stage text")
  expect(schemaText(tree, 45)).toBe("analytics.dim_deals -- One row per deal")
})

test("answerOf takes the SQL block and the note after it", () => {
  expect(answerOf("```sql\nselect 1\n```\nAssumes UTC.")).toEqual({ sql: "select 1", note: "Assumes UTC." })
  expect(answerOf("I cannot tell which table")).toEqual({ sql: "", note: "I cannot tell which table" })
})
