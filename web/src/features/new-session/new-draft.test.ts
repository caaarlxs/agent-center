import { describe, expect, it } from "vitest"
import { keptSetup } from "./new-draft"

describe("keptSetup", () => {
  it("is the folder and worktree you left, for three days", () => {
    const now = Date.parse("2026-12-01T12:00:00Z")
    expect(keptSetup({ root: "/r", worktree: true, at: now - 3600_000 }, now)).toEqual({ root: "/r", worktree: true })
    expect(keptSetup({ root: "/r", worktree: true, at: now - 4 * 86400_000 }, now)).toBeNull()
    expect(keptSetup(null, now)).toBeNull()
  })
})
