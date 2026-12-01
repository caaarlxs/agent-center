import { expect, test } from "bun:test"
import { cellOf, connectionOf, typeName, withLimit } from "../lib/sql"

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
