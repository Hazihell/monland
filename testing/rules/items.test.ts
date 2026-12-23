import { expect, test } from "bun:test";
import { items_live, items_of, type Item } from "../../ui/src/items.ts";
import { view_act, view_body, view_copy, view_hear, view_new, view_tail } from "../../ui/src/view.ts";

type View = ReturnType<typeof view_new>;

function chat(): View {
  const v = view_new("a");
  view_hear(v, view_copy(v, 0)[0]);
  view_hear(v, { $: "view", parts: [], turn: 1 });
  return Object.assign(v, { busy: true, thinking: true });
}

function items(v: View, open: number[] = []): Item[] {
  const stored = items_of(view_body(v), new Set(open));
  return [...stored.items, ...items_live(view_tail(v), new Set(open), stored)];
}

function shown(v: View, open: number[] = []): string[] {
  return items(v, open).map(({ depth, row }) => "  ".repeat(depth) + (
    row.$ === "Work" ? "calls " + row.lines.length + ", thoughts " + row.thoughts
    : row.$ === "Line" ? "call " + row.call.head + (row.phase === undefined ? "" : " " + row.phase)
    : row.$ === "Mind" ? "thought " + (row.going ? "going" : JSON.stringify(row.body).match(/thought (\w+)/)?.[1] ?? "")
    : row.$ === "Msg" ? row.text
    : row.$
  ));
}

function key_of(v: View, open: number[], kind: Item["row"]["$"]): string | undefined {
  return items(v, open).find((i) => i.row.$ === kind)?.key;
}

function called(v: View, id: number, command: string, echo = "done"): void {
  view_hear(v, { $: "entry", id, kind: "tool", text: "shell " + JSON.stringify({ command }), tool: "shell", echo });
}

function thinks(v: View, name: string): void {
  view_hear(v, { $: "entry", kind: "mind", text: "thought " + name });
}

function thoughts(v: View, open: number[] = []): Record<string, string> {
  const all = items(v, open);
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

test("a run of finished calls and thoughts is one item that counts them, and opened lists them in the order they came", () => {
  const v = chat();
  view_hear(v, { $: "entry", id: 2, kind: "user", text: "Go." });
  thinks(v, "one");
  called(v, 3, "ls");
  thinks(v, "two");
  thinks(v, "three");
  called(v, 4, "pwd");
  view_hear(v, { $: "entry", id: 5, kind: "reply", text: "Done." });

  expect(shown(v)).toEqual(["Go.", "calls 2, thoughts 3", "Done."]);
  expect(shown(v, [3])).toEqual(["Go.", "calls 2, thoughts 3", "  thought one", "  call ls", "  thought two", "  thought three", "  call pwd", "Done."]);
});

test("thoughts with no call by them stay items of their own, and one call with a thought by it is a run", () => {
  const v = chat();
  view_hear(v, { $: "entry", id: 2, kind: "user", text: "Go." });
  thinks(v, "one");
  thinks(v, "two");
  view_hear(v, { $: "entry", id: 3, kind: "reply", text: "Done." });
  called(v, 4, "ls");
  thinks(v, "three");

  expect(shown(v)).toEqual(["Go.", "thought one", "thought two", "Done.", "calls 1, thoughts 1"]);
});

test("a reply, a message of the user's and a notice each end a run", () => {
  const v = chat();
  const run = (id: number) => {
    called(v, id, "ls");
    thinks(v, "one");
  };
  run(2);
  view_hear(v, { $: "entry", id: 3, kind: "reply", text: "First." });
  run(4);
  view_hear(v, { $: "entry", id: 5, kind: "user", text: "Go on." });
  run(6);
  view_hear(v, { $: "entry", kind: "note", text: "Asked again." });
  run(7);

  expect(shown(v)).toEqual(["calls 1, thoughts 1", "First.", "calls 1, thoughts 1", "Go on.", "calls 1, thoughts 1", "Cap", "calls 1, thoughts 1"]);
});

test("what goes on stays out of the run, and joins it as it ends: a thought once the model goes on, a call once it has its result", () => {
  const v = chat();
  called(v, 2, "ls");
  called(v, 3, "pwd");
  view_hear(v, { $: "delta", kind: "mind", text: "thought one", fresh: true });
  expect(shown(v)).toEqual(["calls 2, thoughts 0", "thought going"]);

  view_hear(v, { $: "delta", kind: "tool", text: "shell {\"command\":\"id\"}", fresh: true });
  expect(shown(v)).toEqual(["calls 2, thoughts 1", "call id typing"]);

  thinks(v, "one");
  view_hear(v, { $: "live", live: [{ kind: "tool", text: "shell {\"command\":\"id\"}", of: "c1" }] });
  expect(shown(v)).toEqual(["calls 2, thoughts 1", "call id running"]);

  called(v, 4, "id");
  view_hear(v, { $: "live", live: [] });
  expect(shown(v)).toEqual(["calls 3, thoughts 1"]);
});

test("an open run stays open and the same item, its thoughts too, as a thought and a call join it, live and then stored, and as older messages load above", () => {
  const v = chat();
  view_hear(v, { $: "view", parts: [[2, 2]], turn: 4 });
  view_hear(v, { $: "know", nodes: {}, whole: { 2: { kind: "user", text: "Before." }, 3: { kind: "reply", text: "Long ago." } } });
  view_hear(v, { $: "entry", id: 4, kind: "user", text: "Go." });
  thinks(v, "one");
  called(v, 5, "ls");
  const head = key_of(v, [5], "Work");
  view_hear(v, { $: "delta", kind: "mind", text: "thought two", fresh: true });
  const goes = items(v, [5]).at(-1)?.key;
  view_hear(v, { $: "delta", kind: "reply", text: "Done." });
  const streamed = thoughts(v, [5]);
  expect(shown(v, [5]).slice(1)).toEqual(["Go.", "calls 1, thoughts 2", "  thought one", "  call ls", "  thought two", "Done."]);
  expect([key_of(v, [5], "Work"), streamed["thought two"]]).toEqual([head, goes]);

  thinks(v, "two");
  view_hear(v, { $: "live", live: [] });
  called(v, 6, "pwd");
  view_act(v, { $: "Open", id: 2, n: 2 });

  expect(shown(v, [5])).toEqual(["Box", "  Before.", "  Long ago.", "Go.", "calls 2, thoughts 2", "  thought one", "  call ls", "  thought two", "  call pwd"]);
  expect([key_of(v, [5], "Work"), thoughts(v, [5])]).toEqual([head, streamed]);
});

test("an open run stays open as a command from before it, that ran on in the background, ends and joins it", () => {
  const v = chat();
  called(v, 2, "make", "(moved to the background after 60 s as job j1, pid 7)");
  called(v, 3, "ls");
  called(v, 4, "pwd");
  Object.assign(v, { bg: [{ device: "", id: "j1" }] });
  expect(shown(v, [3])).toEqual(["call make running", "calls 2, thoughts 0", "  call ls", "  call pwd"]);

  Object.assign(v, { bg: [] });

  expect(shown(v, [3])).toEqual(["calls 3, thoughts 0", "  call make", "  call ls", "  call pwd"]);
});

test("with thinking off, a run counts its calls alone", () => {
  const v = chat();
  Object.assign(v, { thinking: false });
  thinks(v, "one");
  called(v, 2, "ls");
  thinks(v, "two");
  called(v, 3, "pwd");
  view_hear(v, { $: "entry", id: 4, kind: "reply", text: "First." });
  thinks(v, "three");
  called(v, 5, "id");
  view_hear(v, { $: "entry", id: 6, kind: "reply", text: "Done." });

  expect(shown(v, [2])).toEqual(["calls 2, thoughts 0", "  call ls", "  call pwd", "First.", "call id", "Done."]);
});
