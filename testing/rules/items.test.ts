import { expect, test } from "bun:test";
import { items_of } from "../../ui/src/items.ts";
import { view_body, view_copy, view_hear, view_new, view_tail } from "../../ui/src/view.ts";

type View = ReturnType<typeof view_new>;

function chat(): View {
  const v = view_new("a");
  view_hear(v, view_copy(v, 0)[0]);
  view_hear(v, { $: "view", parts: [], turn: 1 });
  return Object.assign(v, { busy: true, thinking: true });
}

function thoughts(v: View): Record<string, string> {
  const body = items_of(view_body(v), new Set());
  const live = items_of(view_tail(v), new Set(), body.seen);
  const all = [...body.items, ...live.items];
  expect(new Set(all.map((i) => i.key)).size).toBe(all.length);
  return Object.fromEntries(all.flatMap(({ key, row }) => (row.$ === "Mind" ? [[JSON.stringify(row.body).match(/thought \w+/)?.[0] ?? "", key]] : [])));
}

test("a thought stays the same item when messages before it fold, and each has a key of its own", () => {
  const v = chat();
  for (const [k, name] of ["one", "two", "three"].entries()) {
    view_hear(v, { $: "entry", id: 2 + 2 * k, kind: "user", text: "Go." });
    view_hear(v, { $: "entry", kind: "mind", text: "thought " + name });
    view_hear(v, { $: "entry", id: 3 + 2 * k, kind: "reply", text: "Done." });
  }
  view_hear(v, { $: "delta", kind: "mind", text: "thought four", fresh: true });
  const { "thought one": _, ...rest } = thoughts(v);
  expect(Object.keys(rest)).toEqual(["thought two", "thought three", "thought four"]);

  view_hear(v, { $: "view", parts: [[2, 2], [4, 1], [5, 1], [6, 1], [7, 1]], turn: 6 });

  expect(thoughts(v)).toEqual(rest);
});

test("a thought that streams in keeps its key as it lands, whatever its answer logs before it", () => {
  const v = chat();
  view_hear(v, { $: "entry", id: 2, kind: "user", text: "Go." });
  view_hear(v, { $: "delta", kind: "mind", text: "thought one", fresh: true });
  view_hear(v, { $: "delta", kind: "mind", text: "thought two", fresh: true });
  view_hear(v, { $: "delta", kind: "reply", text: "x".repeat(5000) });
  view_hear(v, { $: "delta", kind: "mind", text: "thought three", fresh: true });
  view_hear(v, { $: "delta", kind: "tool", text: "web_search herons", fresh: true });
  view_hear(v, { $: "delta", kind: "mind", text: "thought four", fresh: true });
  const streamed = thoughts(v);
  expect(Object.keys(streamed)).toEqual(["thought one", "thought two", "thought three", "thought four"]);

  view_hear(v, { $: "entry", id: 3, kind: "note", text: "The box is back." });
  expect(thoughts(v)).toEqual(streamed);

  view_hear(v, { $: "entry", kind: "mind", text: "thought one" });
  view_hear(v, { $: "live", live: [] });
  view_hear(v, { $: "entry", kind: "mind", text: "" });
  view_hear(v, { $: "entry", kind: "note", text: "Asked again." });
  view_hear(v, { $: "entry", kind: "mind", text: "thought two" });
  view_hear(v, { $: "entry", id: 4, kind: "reply", text: "x".repeat(5000), pages: 2 });
  view_hear(v, { $: "entry", kind: "mind", text: "thought three" });
  view_hear(v, { $: "entry", id: 6, kind: "tool", text: "web_search herons", tool: "web_search" });
  view_hear(v, { $: "entry", kind: "mind", text: "thought four" });

  expect(thoughts(v)).toEqual(streamed);
});

test("a thought that streams on without its start, its server restarted, keeps its key, then and as it lands", () => {
  const v = chat();
  view_hear(v, { $: "entry", id: 2, kind: "user", text: "Go." });
  view_hear(v, { $: "delta", kind: "mind", text: "thought one starts ", fresh: true });
  const streamed = thoughts(v);

  view_hear(v, { $: "live", live: [{ kind: "mind", text: "and thought one ends" }] });
  expect(thoughts(v)).toEqual(streamed);

  view_hear(v, { $: "entry", kind: "mind", text: "thought one starts and thought one ends" });
  view_hear(v, { $: "live", live: [] });
  expect(thoughts(v)).toEqual(streamed);
});

test("a thought a page has only the end of, opened after the server restarted, keeps its key as it lands", () => {
  const v = chat();
  view_hear(v, { $: "entry", id: 2, kind: "user", text: "Go." });
  view_hear(v, { $: "live", live: [{ kind: "mind", text: "and thought one ends" }] });
  const streamed = thoughts(v);

  view_hear(v, { $: "entry", kind: "mind", text: "thought one starts and thought one ends" });
  view_hear(v, { $: "live", live: [] });

  expect(thoughts(v)).toEqual(streamed);
});

test("a thought an answer asked again repeats word for word keeps its key as it lands", () => {
  const v = chat();
  view_hear(v, { $: "entry", id: 2, kind: "user", text: "Go." });
  view_hear(v, { $: "delta", kind: "mind", text: "thought one", fresh: true });
  view_hear(v, { $: "live", live: [] });
  view_hear(v, { $: "delta", kind: "mind", text: "thought one", fresh: true });
  const streamed = thoughts(v);

  view_hear(v, { $: "entry", kind: "mind", text: "thought one" });
  view_hear(v, { $: "live", live: [] });

  expect(thoughts(v)).toEqual(streamed);
});
