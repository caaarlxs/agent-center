import { describe, expect, it } from "vitest"
import { dueReminders } from "./meeting-times"

const now = Date.parse("2026-12-01T10:00:00Z")
const ev = (id: string, startsIn: number, more: object = {}) => ({ id, title: id, start: new Date(now + startsIn).toISOString(), isAllDay: false, myResponse: "accepted", meet: null, link: "", ...more })
const MIN = 60_000

describe("dueReminders", () => {
  it("tells you 10 minutes before a meeting, and again 1 minute before", () => {
    expect(dueReminders([ev("a", 10 * MIN)], now, new Set()).map(r => [r.key, r.minutes])).toEqual([[`a:${new Date(now + 10 * MIN).toISOString()}:10`, 10]])
    expect(dueReminders([ev("a", 60_000)], now, new Set()).map(r => r.minutes)).toEqual([1])
    expect(dueReminders([ev("a", 11 * MIN)], now, new Set())).toEqual([])
  })
  it("tells each once, and the 1-minute one stands for both when the page opens late", () => {
    const at = new Date(now + 4 * MIN).toISOString()
    expect(dueReminders([ev("a", 4 * MIN)], now, new Set([`a:${at}:10`]))).toEqual([])
    const late = dueReminders([ev("a", 30_000)], now, new Set())
    expect(late.map(r => r.minutes)).toEqual([1])
    expect(late[0]!.marks).toContain(`a:${new Date(now + 30_000).toISOString()}:10`)
  })
  it("leaves out all-day events, declined ones, and those already started", () => {
    expect(dueReminders([ev("d", 5 * MIN, { isAllDay: true }), ev("n", 5 * MIN, { myResponse: "declined" }), ev("s", -2 * MIN)], now, new Set())).toEqual([])
  })
})
