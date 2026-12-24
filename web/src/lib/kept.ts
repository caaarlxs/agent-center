// The last answer of each GET the page made, kept for this visit, so a view
// that shows again (a session panel tab, back from another) draws what it had
// at once, then asks again in the background. One question in flight per URL:
// a prefetch (hover, a session opened) and the click share it. The newest
// MAX answers are kept.
import { get } from "./api"

const MAX = 200
const kept = new Map<string, unknown>()
const flying = new Map<string, Promise<unknown>>()

/** The last answer for the URL, if any. */
export const known = <T>(url: string) => kept.get(url) as T | undefined

/** The answer for the URL, asked once while it is in flight, and kept. */
export function getKept<T>(url: string, ask: (url: string) => Promise<T> = get): Promise<T> {
  const now = flying.get(url)
  if (now) return now as Promise<T>
  const p = ask(url).then(
    v => {
      kept.delete(url)
      kept.set(url, v)
      if (kept.size > MAX) kept.delete(kept.keys().next().value!)
      return v
    },
  ).finally(() => flying.delete(url))
  flying.set(url, p)
  return p
}

/** Asks for it ahead, so it is there when the view shows; a failure is the view's to tell. */
export const prefetch = (url: string) => void getKept(url).catch(() => {})

/** For the tests: nothing kept. */
export const forgetAll = () => (kept.clear(), flying.clear())
