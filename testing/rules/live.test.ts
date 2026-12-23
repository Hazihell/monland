import { expect, test } from "bun:test";
import { live_land } from "../../lib/live.ts";
import type { Live } from "../../protocol/app.ts";

function left(live: Live[], kind: Live["kind"], text: string): Live[] {
  live_land(live, kind, text);
  return live;
}

const A = 'search {"query":"a"}';
const B = 'search {"query":"b"}';

test("a part now whole leaves what streams in, with the wordless thought before it, and what came after it stays", () => {
  const after: Live = { kind: "reply", text: "Two." };
  expect(left([{ kind: "mind", text: "" }, { kind: "mind", text: "One." }, after], "mind", "One.")).toEqual([after]);
  expect(left([{ kind: "reply", text: "One, two \n" }, { kind: "tool", text: B }], "reply", "One, two\n[cut off: stopped]")).toEqual([{ kind: "tool", text: B }]);
});

test("a call now whole is the one with its input, however that is spaced, not one like it that is still being written", () => {
  expect(left([{ kind: "tool", text: 'search {"query": "a"}' }, { kind: "tool", text: B }], "tool", A)).toEqual([{ kind: "tool", text: B }]);
  expect(left([{ kind: "tool", text: A }, { kind: "tool", text: "search " }], "tool", A)).toEqual([{ kind: "tool", text: "search " }]);
});

test("of two calls alike, one now whole leaves the other", () => {
  expect(left([{ kind: "tool", text: A }, { kind: "tool", text: A }], "tool", A)).toEqual([{ kind: "tool", text: A }]);
});

test("a part asked again after a try cut off leaves nothing of either try", () => {
  expect(left([{ kind: "tool", text: 'search {"qu' }, { kind: "tool", text: A }], "tool", A)).toEqual([]);
  expect(left([{ kind: "reply", text: "The eaThe early one." }], "reply", "The early one.")).toEqual([]);
});

test("a part whose start this server never heard leaves only its own kind", () => {
  const reply: Live = { kind: "reply", text: "Two." };
  expect(left([reply], "mind", "One and one.")).toEqual([reply]);
  expect(left([{ kind: "mind", text: "and one." }, reply], "mind", "One and one.")).toEqual([reply]);
});
