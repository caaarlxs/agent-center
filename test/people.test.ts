import { expect, test } from "bun:test"
import { type Person, peopleFromEvents, rankPeople } from "../lib/people"

const p = (email: string, name = "", source: Person["source"] = "directory", seen = 0): Person => ({ email, name, photo: null, source, seen })

test("the people that match what you type: names and emails by their start, the closest first", () => {
  const list = [p("ana.garcia@example.com", "Ana García"), p("juan@example.com", "Juan Anaya"), p("mariana@x.com", "Mariana Ruiz", "contact"), p("bob@example.com", "Bob")]
  expect(rankPeople("ana", [list], "me@example.com").map(x => x.email)).toEqual(["ana.garcia@example.com", "juan@example.com"])
  expect(rankPeople("garc", [list], "me@example.com").map(x => x.email)).toEqual(["ana.garcia@example.com"])
  expect(rankPeople("Á", [[p("alvaro@example.com", "Álvaro")]], "").map(x => x.email)).toEqual(["alvaro@example.com"]) // accents aside
})

test("one row per email, the fullest kept; you never; who you meet most first among equals", () => {
  const known = [p("luis@example.com", "", "known", 9), p("lucia@example.com", "", "known", 2)]
  const dir = [p("luis@example.com", "Luis Pérez", "directory"), p("me@example.com", "Me Myself")]
  const out = rankPeople("lu", [dir, known], "me@example.com")
  expect(out.map(x => [x.email, x.name])).toEqual([["luis@example.com", "Luis Pérez"], ["lucia@example.com", ""]])
  expect(out[0]!.seen).toBe(9)
})

test("nothing typed: the people you meet most", () => {
  expect(rankPeople("", [[p("a@x.com", "", "known", 1), p("b@x.com", "", "known", 5)]], "").map(x => x.email)).toEqual(["b@x.com", "a@x.com"])
})

test("the people in your events: each attendee and organizer, counted, never rooms or you", () => {
  const events = [
    { attendees: [{ email: "ana@example.com", name: "Ana" }, { email: "me@example.com", name: "", isSelf: true }, { email: "c_188@resource.calendar.google.com", name: "Sala" }], organizerEmail: "boss@example.com" },
    { attendees: [{ email: "ana@example.com", name: "" }], organizerEmail: "me@example.com" },
  ]
  expect(peopleFromEvents(events, "me@example.com")).toEqual([
    { email: "ana@example.com", name: "Ana", photo: null, source: "known", seen: 2 },
    { email: "boss@example.com", name: "", photo: null, source: "known", seen: 1 },
  ])
})
