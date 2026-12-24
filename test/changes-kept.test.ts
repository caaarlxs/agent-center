import { afterAll, describe, expect, it } from "bun:test"
import { mkdtemp, rm, writeFile, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { changesKept, changesOf } from "../lib/changes"

const dir = await mkdtemp(join(tmpdir(), "ac-kept-"))
const git = (...args: string[]) => Bun.spawnSync(["git", "-C", dir, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } })
git("init", "-q", "-b", "main")
await writeFile(join(dir, "a.txt"), "one\n")
git("add", ".")
git("commit", "-qm", "first")
afterAll(() => rm(dir, { recursive: true, force: true }))

describe("changesKept", () => {
  let reads = 0
  const read = (cwd: string) => (reads++, changesOf(cwd))

  it("reads the diff again only when the repository moved", async () => {
    await writeFile(join(dir, "a.txt"), "two\n")
    const first = await changesKept(dir, read)
    expect(first?.files.map(f => f.path)).toEqual(["a.txt"])
    expect(reads).toBe(1)

    expect(await changesKept(dir, read)).toBe(first)
    expect(reads).toBe(1)

    // The same file edited again: its status line is the same, its size not.
    await writeFile(join(dir, "a.txt"), "three!\n")
    const again = await changesKept(dir, read)
    expect(reads).toBe(2)
    expect(again?.files[0].hunks[0].lines.some(l => l.text === "three!")).toBe(true)

    // Same size, newer time.
    await writeFile(join(dir, "a.txt"), "four!!\n")
    await utimes(join(dir, "a.txt"), new Date(), new Date(Date.now() + 5000))
    await changesKept(dir, read)
    expect(reads).toBe(3)

    // A new file, then a commit.
    await writeFile(join(dir, "b.txt"), "new\n")
    expect((await changesKept(dir, read))?.files.map(f => f.path).sort()).toEqual(["a.txt", "b.txt"])
    git("add", ".")
    git("commit", "-qm", "second")
    await changesKept(dir, read)
    expect(reads).toBe(5)
  })

  it("asks once while a read is in flight", async () => {
    await writeFile(join(dir, "c.txt"), "c\n")
    const before = reads
    await Promise.all([changesKept(dir, read), changesKept(dir, read)])
    expect(reads - before).toBe(1)
  })
})

describe("pathsOf", () => {
  it("reads every kind of status line", async () => {
    const { pathsOf } = await import("../lib/changes")
    const status = [
      "1 .M N... 100644 100644 100644 abc abc a b.txt",
      "2 R. N... 100644 100644 100644 abc abc R100 new name.txt", "old.txt",
      "? new dir/c.txt",
      "",
    ].join("\0")
    expect(pathsOf(status)).toEqual(["a b.txt", "new name.txt", "new dir/c.txt"])
  })
})
