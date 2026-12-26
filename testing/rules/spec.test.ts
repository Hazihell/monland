import { expect, test } from "bun:test";
import { Diff } from "../../lib/diff.ts";
import { spec_versions } from "../../lib/spec.ts";

test("each yes leaves the version before it as it was, with its dates and what changed, newest first", () => {
  const spec = {
    $: "approved" as const, at: 10, asks: [],
    lines: [{ n: 1, text: "One, again." }, { n: 3, text: "Three." }],
    past: [{ at: 20, n: 1, was: "One.", now: "One, again." }, { at: 30, n: 3, was: null, now: "Three." }, { at: 40, n: 2, was: "Two.", now: null }],
  };
  const read = spec_versions(spec).map((v) => [v.v, v.from, v.change.at, v.change.n, v.lines.map((l) => l.n + " " + l.text)]);
  expect(read).toEqual([
    [3, 30, 40, 2, ["1 One, again.", "2 Two.", "3 Three."]],
    [2, 20, 30, 3, ["1 One, again.", "2 Two."]],
    [1, 10, 20, 1, ["1 One.", "2 Two."]],
  ]);
});

test("the new words of a line are marked, and the ones it lost, not the spaces around them", () => {
  const { was, now } = Diff.words("Text goes only into the field the user tapped, also when switching fields.", "Text goes only into the field the user tapped or the page moved the cursor to, also when switching fields.");
  expect(was).toEqual([{ text: "Text goes only into the field the user tapped, also when switching fields.", own: false }]);
  expect(now).toEqual([
    { text: "Text goes only into the field the user tapped ", own: false },
    { text: "or the page moved the cursor to", own: true },
    { text: ", also when switching fields.", own: false },
  ]);
  expect(Diff.words("It never opens by itself.", "It opens by itself.").was).toEqual([{ text: "It ", own: false }, { text: "never", own: true }, { text: " opens by itself.", own: false }]);
});
