import { describe, expect, test } from "bun:test"
import { HOME } from "../lib/config"
import { endingIn, isListed, isMade, mentions, placesOf } from "../lib/session-files"

describe("endingIn", () => {
  test("finds a file named by a path relative to a folder above the session's", () => {
    const paths = ["/Users/x/deale/compliance/iso/qalea/pendientes.html", "/Users/x/deale/compliance/iso/qalea/compliance/iso/qalea/pendientes.html", "/Users/x/other/pendientes.html"]
    expect(endingIn(paths, "compliance/iso/qalea/pendientes.html")).toEqual(paths.slice(0, 2))
    expect(endingIn(paths, "./qalea/pendientes.html")).toEqual(paths.slice(0, 2))
  })
  test("never for an absolute path, nor a part of a file's name", () => {
    expect(endingIn(["/a/b/c.md"], "/b/c.md")).toEqual([])
    expect(endingIn(["/a/bc.md"], "c.md")).toEqual([])
  })
})

describe("isListed", () => {
  test("lists what was sent or published, and the documents it wrote, never its code or notes", () => {
    expect(isListed({ path: "/r/a.ts", source: "sent", at: 0 })).toBe(true)
    expect(isListed({ path: "/r/pendientes.html", source: "written", at: 0 })).toBe(true)
    expect(isListed({ path: "/r/informe.pdf", source: "written", at: 0 })).toBe(true)
    expect(isListed({ path: "/r/src/app.ts", source: "written", at: 0 })).toBe(false)
    expect(isListed({ path: "/Users/x/.claude/projects/p/memory/a.md", source: "written", at: 0 })).toBe(false)
    expect(isListed({ path: "/tmp/out.md", source: "written", at: 0 })).toBe(false)
    expect(isListed({ path: "/r/notes.md", source: "mentioned", at: 0 })).toBe(false)
  })
})

describe("the scratchpad", () => {
  const written = (path: string) => isListed({ path, source: "written", at: 0 })
  const LONG = "/private/tmp/claude-501/-Users-x-repo/8e3aff81-34bd-4286-a55a-863d5dd56714"
  test("its documents are listed, in either form of its path", () => {
    expect(written(`${LONG}/scratchpad/informe.md`)).toBe(true)
    expect(written("/private/tmp/claude-501/s/887613128421/scratchpad/charts/sales.png")).toBe(true)
    expect(written("/tmp/claude-501/s/887613128421/scratchpad/informe.md")).toBe(true)
    expect(isMade({ path: `${LONG}/scratchpad/informe.md`, source: "mentioned", at: 1000 }, 1000)).toBe(true)
  })
  test("its code and notes, and the rest of /tmp, stay out", () => {
    expect(written(`${LONG}/scratchpad/run.py`)).toBe(false)
    expect(written(`${LONG}/scratchpad/.claude/plan.md`)).toBe(false)
    expect(written(`${LONG}/tasks/out.txt`)).toBe(false)
    expect(written("/tmp/scratchpad/out.md")).toBe(false)
  })
})

describe("isMade", () => {
  test("lists a document the session only named when it changed around then or after: one a script made", () => {
    const named = { path: "/r/pendientes.html", source: "mentioned" as const, at: 1_000_000_000 }
    expect(isMade(named, named.at - 60_000)).toBe(true)
    expect(isMade(named, named.at + 3_600_000)).toBe(true)
    expect(isMade(named, named.at - 86_400_000)).toBe(false) // an old README it only quoted
    expect(isMade({ ...named, path: "/r/src/app.ts" }, named.at)).toBe(false)
  })
})

describe("what an answer names", () => {
  test("paths in backticks, absolute, ~/ or relative, and link targets; never a URL", () => {
    expect(mentions("Lo he escrito en `compliance/iso/2026-12-15 Informe.pdf` y `~/x/a.md`, mira [esto](docs/b.html) y `https://a.com/c.pdf`")).toEqual(["compliance/iso/2026-12-15 Informe.pdf", "~/x/a.md", "docs/b.html"])
  })
  test("a relative path is looked for from the session's folder and each one above it, up to home", () => {
    const home = HOME
    expect(placesOf("compliance/a.pdf", `${home}/deale/compliance/ev`)).toEqual([`${home}/deale/compliance/ev/compliance/a.pdf`, `${home}/deale/compliance/compliance/a.pdf`, `${home}/deale/compliance/a.pdf`, `${home}/compliance/a.pdf`])
    expect(placesOf("/abs/a.pdf", `${home}/deale`)).toEqual(["/abs/a.pdf"])
  })
})
