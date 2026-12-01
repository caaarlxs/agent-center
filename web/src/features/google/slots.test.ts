import { describe, expect, it } from "vitest"
import { findSlot, isBusy } from "./slots"

const at = (s: string) => new Date(s).getTime() // local times
const MIN = 60_000

describe("isBusy", () => {
  it("is a person with something in that time, touching ends aside", () => {
    const busy = [{ start: at("2026-12-02T10:00"), end: at("2026-12-02T11:00") }]
    expect(isBusy(busy, at("2026-12-02T10:30"), at("2026-12-02T11:30"))).toBe(true)
    expect(isBusy(busy, at("2026-12-02T11:00"), at("2026-12-02T11:30"))).toBe(false)
    expect(isBusy(busy, at("2026-12-02T09:30"), at("2026-12-02T10:00"))).toBe(false)
  })
})

describe("findSlot", () => {
  const now = at("2026-12-02T08:00") // a Wednesday
  it("is the first time everyone is free, in working hours", () => {
    const ana = [{ start: at("2026-12-02T09:00"), end: at("2026-12-02T10:30") }]
    const luis = [{ start: at("2026-12-02T10:30"), end: at("2026-12-02T11:15") }]
    expect(findSlot([ana, luis], at("2026-12-02T09:00"), 30 * MIN, { now })).toBe(at("2026-12-02T11:15"))
  })
  it("starts no earlier than now, on the next quarter", () => {
    expect(findSlot([[]], at("2026-12-02T09:00"), 30 * MIN, { now: at("2026-12-02T09:07") })).toBe(at("2026-12-02T09:15"))
  })
  it("goes to the next working day when today is full, and skips the weekend", () => {
    const fullFriday = [{ start: at("2026-12-04T09:00"), end: at("2026-12-04T19:00") }]
    expect(findSlot([fullFriday], at("2026-12-04T09:00"), 60 * MIN, { now: at("2026-12-04T08:00") })).toBe(at("2026-12-07T09:00"))
  })
  it("never ends after the working day", () => {
    expect(findSlot([[]], at("2026-12-02T18:45"), 30 * MIN, { now })).toBe(at("2026-12-03T09:00"))
  })
  it("is nothing when there is no room in the days it looks at", () => {
    const always = [{ start: at("2026-12-01T00:00"), end: at("2026-12-31T00:00") }]
    expect(findSlot([always], at("2026-12-02T09:00"), 30 * MIN, { now, days: 5 })).toBeNull()
  })
})
