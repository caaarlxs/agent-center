// Which model a new session takes (pure: tested on its own). A model picked
// from the main list follows its family: when Claude Code brings a newer one,
// that one is taken. One picked from "Older models" stays as it is.

export type Pick = { model: string; pinned?: boolean }
type Option = readonly [string, string, string?]

export const familyOf = (id: string) => /^claude-([a-z]+)-/.exec(id)?.[1] ?? null

export function modelFor(pick: Pick, newest: readonly Option[], fallback = newest[0]?.[0] ?? "") {
  if (!pick.model) return fallback
  if (pick.pinned) return pick.model
  const family = familyOf(pick.model)
  return newest.find(([id]) => familyOf(id) === family)?.[0] ?? pick.model
}

// The older models to offer: those not already in the main list.
export const olderOnly = (older: readonly Option[], newest: readonly Option[]) => older.filter(([id]) => !newest.some(([n]) => n === id))
