// A choice Claude Code asks on its screen that reaches the board by no other
// way: no permission nor question the bridge mod hands over (a model switch
// after its safeguards flagged a message, say). Read from the screen of a
// session in the board's tmux, so the panel shows it and answers it.
// Pure: lib/terminal.ts reads the screen and presses the keys.

export type ScreenOption = { n: number; label: string; hint: string | null }
export type ScreenAsk = { title: string | null; text: string; options: ScreenOption[]; chosen: number }

const RULE = /^\s*─{10,}\s*$/
const OPTION = /^\s*(❯\s+)?(\d+)\.\s+(.+?)\s*$/
const FOOTER = /enter to (select|confirm)/i
// An option that opens a field to write in, on the screen only.
const WRITE_IN = /^Type something/i

/** The choice at the bottom of the screen, or null when there is none. */
export function screenAskOf(screen: string): ScreenAsk | null {
  const lines = screen.replace(/\s+$/, "").split("\n")
  const footer = lines.findLastIndex(l => FOOTER.test(l))
  if (footer < 0) return null
  const rule = lines.slice(0, footer).findLastIndex(l => RULE.test(l))
  const block = lines.slice(rule + 1, footer)
  const first = block.findIndex(l => OPTION.test(l))
  if (first < 0) return null

  const head = block.slice(0, first).map(l => l.trim()).filter(Boolean)
  const isText = (l: string) => l.startsWith("│")
  const title = head.find(l => !isText(l)) ?? null
  const text = head.filter(isText).map(l => l.replace(/^│\s?/, "")).join(" ").replace(/\s+/g, " ").trim()

  const options: ScreenOption[] = []
  let chosen = 0
  for (const line of block.slice(first)) {
    const m = line.match(OPTION)
    if (m) {
      options.push({ n: Number(m[2]), label: m[3]!, hint: null })
      if (m[1]) chosen = Number(m[2])
      continue
    }
    const last = options.at(-1)
    const more = line.trim()
    if (last && more) last.hint = last.hint ? `${last.hint} ${more}` : more
  }
  const shown = options.filter(o => !WRITE_IN.test(o.label))
  return shown.length ? { title, text, options: shown, chosen: chosen || shown[0]!.n } : null
}

/** The keys that move from the chosen option to option `n` and pick it. */
export const keysTo = (ask: ScreenAsk, n: number) => {
  const steps = n - ask.chosen
  return [...Array<string>(Math.abs(steps)).fill(steps > 0 ? "Down" : "Up"), "Enter"]
}
