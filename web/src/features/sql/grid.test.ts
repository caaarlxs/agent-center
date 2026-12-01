import { describe, expect, it } from "vitest"
import { isNumeric, shown, toCsv, toTsv, widthsOf } from "./grid"

const cols = [{ name: "id", type: "int8" }, { name: "name", type: "text" }, { name: "meta", type: "jsonb" }]
const rows = [["1", "Ana, \"la\" jefa", '{"a":1}'], ["22", null, null]]

describe("the results as text", () => {
  it("copies as a table to paste in a sheet: tabs, a line each, empty for null", () => {
    expect(toTsv(cols, rows)).toBe('id\tname\tmeta\n1\tAna, "la" jefa\t{"a":1}\n22\t\t')
  })
  it("exports as CSV: quoted where it must be", () => {
    expect(toCsv(cols, rows)).toBe('id,name,meta\n1,"Ana, ""la"" jefa","{""a"":1}"\n22,,')
  })
  it("shows null apart from an empty text", () => {
    expect(shown(null)).toEqual({ text: "NULL", isNull: true })
    expect(shown("")).toEqual({ text: "", isNull: false })
    expect(shown(true)).toEqual({ text: "true", isNull: false })
  })
})

describe("the columns", () => {
  it("are as wide as what they hold, within limits", () => {
    const w = widthsOf(cols, [["1", "x".repeat(200), "{}"]])
    expect(w[0]).toBeGreaterThanOrEqual(64)
    expect(w[1]).toBe(420)
    expect(w[2]).toBeLessThan(w[1]!)
  })
  it("numbers are told apart, to align them right", () => {
    expect(isNumeric("int8")).toBe(true)
    expect(isNumeric("numeric")).toBe(true)
    expect(isNumeric("text")).toBe(false)
    expect(isNumeric("int4[]")).toBe(false)
  })
})
