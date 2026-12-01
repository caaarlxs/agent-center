import { describe, expect, it } from "vitest"
import { STARTER, added, changed, closed, freeName, isBlank, isChanged, nameFrom, tabsOf } from "./tabs"

describe("tabs", () => {
  it("starts with one tab, holding the draft written before tabs", () => {
    const s = tabsOf(undefined, "select 1")
    expect(s.tabs).toHaveLength(1)
    expect(s.tabs[0]).toMatchObject({ name: "Query 1", text: "select 1" })
    expect(s.open).toBe(s.tabs[0]!.id)
    expect(tabsOf(undefined).tabs[0]!.text).toBe(STARTER)
  })

  it("keeps what was kept, and opens the first tab when the open one is gone", () => {
    const kept = { tabs: [{ id: "a", name: "A", text: "x" }], open: "zz" }
    expect(tabsOf(kept)).toEqual({ ...kept, open: "a" })
  })

  it("names a new tab with the first free number", () => {
    expect(freeName([{ id: "a", name: "Query 1", text: "" }, { id: "b", name: "Query 3", text: "" }])).toBe("Query 2")
  })

  it("opens a new tab, saved or not", () => {
    const s = added(tabsOf(undefined), { name: "Deals", text: "select 2", savedId: "q1" })
    expect(s.tabs).toHaveLength(2)
    expect(s.tabs[1]).toMatchObject({ name: "Deals", text: "select 2", savedId: "q1", savedText: "select 2" })
    expect(s.open).toBe(s.tabs[1]!.id)
  })

  it("closes a tab and opens the one beside it; the last one leaves a fresh tab", () => {
    let s = added(added(tabsOf(undefined)))
    const [a, b, c] = s.tabs
    s = { ...s, open: b!.id }
    expect(closed(s, b!.id)).toEqual({ tabs: [a, c], open: c!.id })
    expect(closed({ tabs: [a, b], open: b!.id }, b!.id).open).toBe(a!.id)
    expect(closed({ tabs: [a, b], open: a!.id }, b!.id).open).toBe(a!.id)
    const fresh = closed({ tabs: [a!], open: a!.id }, a!.id)
    expect(fresh.tabs).toHaveLength(1)
    expect(fresh.tabs[0]!.id).not.toBe(a!.id)
  })

  it("tells a saved tab changed, and a blank one", () => {
    const t = { id: "a", name: "A", text: "select 1", savedId: "q", savedText: "select 1" }
    expect(isChanged(t)).toBe(false)
    expect(isChanged(changed({ tabs: [t], open: "a" }, "a", { text: "select 2" }).tabs[0]!)).toBe(true)
    expect(isChanged({ id: "b", name: "B", text: "x" })).toBe(false)
    expect(isBlank({ id: "b", name: "B", text: STARTER })).toBe(true)
    expect(isBlank({ id: "b", name: "B", text: "  " })).toBe(true)
    expect(isBlank({ id: "b", name: "B", text: "select 1" })).toBe(false)
  })

  it("names a tab after a question", () => {
    expect(nameFrom("deals won")).toBe("deals won")
    expect(nameFrom("how many deals did each owner win this month")).toBe("how many deals did each own…")
  })
})
