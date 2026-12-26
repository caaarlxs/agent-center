import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { keysTo, screenAskOf } from "../lib/screen-ask"

const modelSwitch = readFileSync(join(import.meta.dir, "fixtures/screen-model-switch.txt"), "utf8")

describe("screenAskOf", () => {
  it("reads Claude Code's model switch question", () => {
    const ask = screenAskOf(modelSwitch)!
    expect(ask.title).toBe("Ask · Model switch")
    expect(ask.text).toStartWith("Opus 5.6's safeguards flagged this message.")
    expect(ask.text).toEndWith("You can change this later in /config.")
    expect(ask.options).toEqual([
      { n: 1, label: "Switch automatically", hint: "Continue on Opus 4.8 now, and switch without asking from now on" },
      { n: 2, label: "Stay on Opus 5.6", hint: "Stop here without switching, and ask me each time a message is flagged" },
    ])
    expect(ask.chosen).toBe(1)
  })

  it("finds none on a screen that waits for a message", () => {
    expect(screenAskOf("⏺ Done.\n\n────────────\n❯ \n────────────\n  ? for shortcuts")).toBeNull()
    expect(screenAskOf("")).toBeNull()
  })

  it("reads a list whose chosen option is not the first", () => {
    const ask = screenAskOf("──────────────\n Pick one\n   1. A\n ❯ 2. B\n   3. C\n Enter to confirm · Esc to cancel")!
    expect(ask.chosen).toBe(2)
    expect(keysTo(ask, 1)).toEqual(["Up", "Enter"])
    expect(keysTo(ask, 3)).toEqual(["Down", "Enter"])
    expect(keysTo(ask, 2)).toEqual(["Enter"])
  })
})
