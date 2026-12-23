import { describe, expect, it } from "vitest"
import { modelFor, olderOnly } from "./models"

const newest = [["claude-fable-5-2", "Fable 5.2"], ["claude-opus-5-6", "Opus 5.6"], ["claude-sonnet-5-6", "Sonnet 5.6"]] as const
const older = [["claude-fable-5-1", "Fable 5.1"], ["claude-opus-5-5", "Opus 5.5"], ["claude-opus-5-6", "Opus 5.6"]] as const

describe("modelFor", () => {
  it("follows the family's newest for a model picked from the main list (or kept from before)", () => {
    expect(modelFor({ model: "claude-fable-5-1" }, newest)).toBe("claude-fable-5-2")
    expect(modelFor({ model: "claude-opus-5-5", pinned: false }, newest)).toBe("claude-opus-5-6")
  })
  it("keeps a model picked from the older ones", () => expect(modelFor({ model: "claude-opus-5-5", pinned: true }, newest)).toBe("claude-opus-5-5"))
  it("takes the most capable when none was picked, and keeps a family it does not know", () => {
    expect(modelFor({ model: "" }, newest)).toBe("claude-fable-5-2")
    expect(modelFor({ model: "claude-haiku-5-5" }, newest)).toBe("claude-haiku-5-5")
  })
})

describe("olderOnly", () => {
  it("leaves out what the main list has", () => expect(olderOnly(older, newest).map(([id]) => id)).toEqual(["claude-fable-5-1", "claude-opus-5-5"]))
})
