import { describe, expect, it } from "vitest"
import { followsAfter, movesUp } from "./follow"

const box = (scrollTop: number) => ({ scrollTop, scrollHeight: 1000, clientHeight: 400 }) // end at 600

describe("movesUp", () => {
  it("is a wheel turn up or a key that goes up", () => {
    expect(movesUp({ deltaY: -3 })).toBe(true)
    expect(movesUp({ deltaY: 3 })).toBe(false)
    expect(movesUp({ key: "PageUp" })).toBe(true)
    expect(movesUp({ key: " ", shiftKey: true })).toBe(true)
    expect(movesUp({ key: " " })).toBe(false)
    expect(movesUp({ key: "ArrowDown" })).toBe(false)
  })
})

describe("followsAfter", () => {
  it("stops on any move up, however small", () => expect(followsAfter(true, box(595), 600)).toBe(false))
  it("follows again at the end", () => expect(followsAfter(false, box(600), 580)).toBe(true))
  it("keeps following when shrinking content leaves you at the end", () => expect(followsAfter(true, { scrollTop: 500, scrollHeight: 900, clientHeight: 400 }, 600)).toBe(true))
  it("does not follow again on the way down, before the end", () => expect(followsAfter(false, box(590), 500)).toBe(false))
})
