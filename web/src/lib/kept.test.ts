import { beforeEach, describe, expect, it } from "vitest"
import { forgetAll, getKept, known } from "./kept"

describe("kept answers", () => {
  beforeEach(forgetAll)

  it("keeps the last answer of each URL", async () => {
    expect(known("/a")).toBeUndefined()
    await getKept("/a", async () => ({ n: 1 }))
    expect(known("/a")).toEqual({ n: 1 })
    await getKept("/a", async () => ({ n: 2 }))
    expect(known("/a")).toEqual({ n: 2 })
  })

  it("asks once while a question is in flight", async () => {
    let asked = 0
    const ask = () => new Promise<number>(r => setTimeout(() => r(++asked), 5))
    const [a, b] = await Promise.all([getKept("/b", ask), getKept("/b", ask)])
    expect([a, b, asked]).toEqual([1, 1, 1])
    await getKept("/b", ask)
    expect(asked).toBe(2)
  })

  it("keeps the last good answer when a question fails", async () => {
    await getKept("/c", async () => "ok")
    await expect(getKept("/c", async () => { throw new Error("down") })).rejects.toThrow("down")
    expect(known("/c")).toBe("ok")
  })
})
