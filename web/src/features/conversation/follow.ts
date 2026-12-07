// Whether the conversation keeps following its end. It stops the moment you
// move up (wheel, keys, scroll bar), not once you are some way up: answers
// arrive many times a second and each would pull you back down before a
// small move counted. It follows again once you reach the end yourself.
// Pure: tested on its own.

// Closer than this to the end counts as at the end (zoom leaves fractions).
export const AT_END_PX = 2

const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"])

// A wheel turn or a key that moves the conversation up.
export const movesUp = (e: { deltaY?: number; key?: string; shiftKey?: boolean }) =>
  (e.deltaY ?? 0) < 0 || (!!e.key && UP_KEYS.has(e.key)) || (e.key === " " && !!e.shiftKey)

// After a scroll: `top` now, `last` before it. Up and away from the end
// (the scroll bar dragged, a swipe) stops it; at the end it follows again.
// Content that shrinks lowers `top` too, but leaves you at the end.
export function followsAfter(isFollowing: boolean, el: { scrollTop: number; scrollHeight: number; clientHeight: number }, last: number) {
  const fromEnd = el.scrollHeight - el.scrollTop - el.clientHeight
  if (fromEnd < AT_END_PX) return true
  if (el.scrollTop < last) return false
  return isFollowing
}
