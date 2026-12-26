import "../home.ts";
import { expect, setSystemTime, test } from "bun:test";
import { z } from "zod";
import { Disk } from "../../core/disk/disk.ts";
import { Team } from "../../core/team/team.ts";
import { Todo } from "../../features/todo/todo.ts";

Team.open();

function asked(body: unknown): Exclude<ReturnType<typeof Todo.asked>, string> {
  const change = Todo.asked(body, false);
  if (typeof change === "string") {
    throw new Error(change);
  }
  return change;
}

const plan = (whose: string) => Todo.tool(whose, { action: "add", items: [{ text: "Write the  parser\n" }, { text: "Test it", topic: "parser" }, { text: "Ship it", state: "doing" }] });

test("items added get the next ids, open unless given a state, on one line, and the answer is the whole list", () => {
  expect(plan("m1")).toEqual({ text: "Your todo list, as id|state|text:\n1|open|Write the parser\n2|open|[parser] Test it\n3|doing|Ship it", fail: false });
  expect(Todo.tool("m1", { action: "add", items: [{ text: "Tell the user" }] }).text).toEndWith("\n4|open|Tell the user");
});

test("an update changes only the fields given, and a topic of \"\" clears it", () => {
  plan("m2");
  expect(Todo.tool("m2", { action: "update", items: [{ id: 1, state: "done" }, { id: 2, topic: "", text: "Test it well" }] }).text).toBe("Your todo list, as id|state|text:\n1|done|Write the parser\n2|open|Test it well\n3|doing|Ship it");
});

test("move puts an item at a position, 1 the top; remove takes items out, and no later item gets the id of one removed", () => {
  plan("m3");
  expect(Todo.tool("m3", { action: "move", id: 3, to: 1 }).text).toBe("Your todo list, as id|state|text:\n3|doing|Ship it\n1|open|Write the parser\n2|open|[parser] Test it");
  expect(Todo.tool("m3", { action: "remove", ids: [1, 3] }).text).toBe("Your todo list, as id|state|text:\n2|open|[parser] Test it");
  expect(Todo.tool("m3", { action: "add", items: [{ text: "Next" }] }).text).toEndWith("\n4|open|Next");
  expect(Todo.tool("m3", { action: "remove", ids: [2, 4] }).text).toBe("Your todo list is empty.");
  expect(Todo.tool("m3", { action: "add", items: [{ text: "Later" }] }).text).toBe("Your todo list, as id|state|text:\n5|open|Later");
});

test("show answers the list as it is, changing nothing", () => {
  plan("m8");
  Todo.tool("m8", { action: "update", items: [{ id: 2, state: "done" }] });
  expect(Todo.tool("m8", { action: "show" })).toEqual({ text: "Your todo list, as id|state|text:\n1|open|Write the parser\n2|done|[parser] Test it\n3|doing|Ship it", fail: false });
  expect(Todo.tool("m9", { action: "show" })).toEqual({ text: "Your todo list is empty.", fail: false });
  expect(Todo.tool("m8", { action: "add", items: [{ text: "Next" }] }).text).toEndWith("\n4|open|Next");
});

test("a change refused says why and changes nothing", () => {
  plan("m4");
  const before = Todo.items("m4");
  expect(Todo.tool("m4", { action: "add", items: [{ text: "Fine" }, { text: "  " }] })).toEqual({ text: "An item needs its text.", fail: true });
  expect(Todo.tool("m4", { action: "add", items: [{ text: "x".repeat(501) }] })).toEqual({ text: "An item is one line of at most 500 characters: shorten it, or split it.", fail: true });
  expect(Todo.tool("m4", { action: "update", items: Array.from({ length: 101 }, () => ({ id: 1, state: "done" })) })).toEqual({ text: "At most 100 items a call.", fail: true });
  expect(Todo.tool("m4", { action: "remove", ids: Array.from({ length: 101 }, () => 1) })).toEqual({ text: "At most 100 items a call.", fail: true });
  expect(Todo.tool("m4", { action: "add", items: [{ text: "Fine", topic: "t".repeat(41) }] })).toEqual({ text: "A topic has at most 40 characters.", fail: true });
  expect(Todo.tool("m4", { action: "update", items: [{ id: 1, state: "done" }, { id: 9, state: "done" }] })).toEqual({ text: "No item 9.", fail: true });
  expect(Todo.tool("m4", { action: "move", id: 1, to: 4 })).toEqual({ text: "to is a position from 1 to 3.", fail: true });
  expect(Todo.tool("m4", { action: "remove", ids: [9] })).toEqual({ text: "No item 9.", fail: true });
  expect(Todo.tool("m4", { action: "add" })).toEqual({ text: "add takes items, each with its text.", fail: true });
  expect(Todo.items("m4")).toEqual(before);
});

test("a list keeps at most 100 items, each up to 500 characters, whatever their bytes", () => {
  expect(Todo.tool("m5", { action: "add", items: [{ text: "語".repeat(500) }] }).fail).toBe(false);
  Todo.tool("m5", { action: "add", items: Array.from({ length: 98 }, (_, k) => ({ text: "Item " + k })) });
  expect(Todo.tool("m5", { action: "add", items: [{ text: "One" }, { text: "Two" }] })).toEqual({ text: "The list keeps at most 100 items: remove done ones first.", fail: true });
  expect(Todo.tool("m5", { action: "add", items: [{ text: "One" }] }).fail).toBe(false);
});

test("the context's block holds the open and doing items, none done, and nothing once none is left", () => {
  plan("m6");
  Todo.tool("m6", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(Todo.block("m6").text).toBe("Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):\n2|open|[parser] Test it\n3|doing|Ship it\n\n");
  Todo.tool("m6", { action: "update", items: [{ id: 2, state: "done" }, { id: 3, state: "done" }] });
  expect(Todo.block("m6").text).toBe("");
});

test("each mon and each submon has a list of its own, and a dropped one is gone", () => {
  plan("m7");
  Todo.tool("s7", { action: "add", items: [{ text: "Its own" }] });
  expect(Todo.items("m7").map((i) => i.text)).toEqual(["Write the parser", "Test it", "Ship it"]);
  expect(Todo.items("s7")).toEqual([{ id: 1, text: "Its own", state: "open", topic: null }]);
  Todo.drop("s7");
  expect(Todo.items("s7")).toEqual([]);
  expect(Todo.items("m7")).toHaveLength(3);
});

test("an item waiting on the user says since when, from the moment it turned waiting until it stops", () => {
  setSystemTime(new Date("2026-03-01T10:00:00Z"));
  Todo.tool("w1", { action: "add", items: [{ text: "Approve the release", state: "waiting" }, { text: "Pick a name" }] });
  setSystemTime(new Date("2026-03-01T11:00:00Z"));
  Todo.tool("w1", { action: "update", items: [{ id: 1, text: "Approve the release, v2" }, { id: 2, state: "waiting" }] });
  expect(Todo.items("w1")).toEqual([
    { id: 1, text: "Approve the release, v2", state: "waiting", topic: null, since: Date.parse("2026-03-01T10:00:00Z") },
    { id: 2, text: "Pick a name", state: "waiting", topic: null, since: Date.parse("2026-03-01T11:00:00Z") },
  ]);
  Todo.tool("w1", { action: "update", items: [{ id: 1, state: "open" }] });
  setSystemTime();
  expect(Todo.items("w1")[0]).toEqual({ id: 1, text: "Approve the release, v2", state: "open", topic: null });
});

test("a note is optional, at most 2000 characters, \"\" or null clears it, and only show gives it back, under a waiting item", () => {
  expect(Todo.tool("w2", { action: "add", items: [{ text: "Answer the question", state: "waiting" }] }).fail).toBe(false);
  expect(Todo.tool("w2", { action: "add", items: [{ text: "Too long", state: "waiting", note: "x".repeat(2001) }] })).toEqual({ text: "A note has at most 2000 characters.", fail: true });
  const added = Todo.tool("w2", { action: "add", items: [{ text: "Merge PR 18", state: "waiting", note: "  Tests pass.\n\n- one\n- two\n" }, { text: "Later", note: "Not now." }] });
  expect(added.text).toBe("Your todo list, as id|state|text:\n1|waiting|Answer the question\n2|waiting|Merge PR 18\n3|open|Later");
  expect(Todo.tool("w2", { action: "add", items: [{ text: "Long", note: "y".repeat(2000) }] }).fail).toBe(false);
  expect(Todo.block("w2").text).toBe("Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):\n1|waiting|Answer the question\n2|waiting|Merge PR 18\n3|open|Later\n4|open|Long\n\n");
  expect(Todo.tool("w2", { action: "show" }).text).toBe("Your todo list, as id|state|text:\n1|waiting|Answer the question\n2|waiting|Merge PR 18\n  Tests pass.\n\n  - one\n  - two\n3|open|Later\n4|open|Long");
  Todo.tool("w2", { action: "update", items: [{ id: 2, note: "" }] });
  expect(Todo.tool("w2", { action: "show" }).text).toBe("Your todo list, as id|state|text:\n1|waiting|Answer the question\n2|waiting|Merge PR 18\n3|open|Later\n4|open|Long");
  Todo.tool("w2", { action: "update", items: [{ id: 2, note: "Tests pass." }] });
  Todo.tool("w2", asked({ action: "update", items: [{ id: 2, note: null }] }));
  expect(Todo.tool("w2", { action: "show" }).text).toBe("Your todo list, as id|state|text:\n1|waiting|Answer the question\n2|waiting|Merge PR 18\n3|open|Later\n4|open|Long");
});

test("a submon's list takes no waiting items, and says why", () => {
  const refused = "todo didn't run: its input doesn't match its schema.\n✖ A submon's list has no waiting items: a submon reports what needs the user, and its mon lists that.\n  → at items[0].state";
  expect(Todo.asked({ action: "add", items: [{ text: "Ask", state: "waiting" }] }, true)).toBe(refused);
  expect(Todo.asked({ action: "update", items: [{ id: 1, state: "waiting" }] }, true)).toBe(refused);
  expect(Todo.asked({ action: "update", items: [{ id: 1, state: "waiting" }] }, false)).toEqual({ action: "update", items: [{ id: 1, state: "waiting" }] });
});

test("a waiting item takes up to 4 answers of one line, at most 80 characters each, [] or null clears them, and they go once it stops waiting", () => {
  expect(Todo.tool("o1", { action: "add", items: [{ text: "Which database?", state: "waiting", options: ["  Postgres\n", "SQLite", "y".repeat(80)] }, { text: "Ship it" }] }).fail).toBe(false);
  expect(Todo.items("o1")[0]).toMatchObject({ options: ["Postgres", "SQLite", "y".repeat(80)] });
  Todo.tool("o1", { action: "update", items: [{ id: 1, options: [] }] });
  expect(Todo.items("o1")[0]).not.toHaveProperty("options");
  Todo.tool("o1", { action: "update", items: [{ id: 1, options: ["SQLite"] }] });
  Todo.tool("o1", asked({ action: "update", items: [{ id: 1, options: null }] }));
  expect(Todo.items("o1")[0]).not.toHaveProperty("options");
  Todo.tool("o1", { action: "update", items: [{ id: 1, options: ["Postgres"] }] });
  Todo.tool("o1", { action: "update", items: [{ id: 1, state: "open" }] });
  expect(Todo.items("o1")[0]).toEqual({ id: 1, text: "Which database?", state: "open", topic: null });
  Todo.tool("o1", { action: "update", items: [{ id: 1, state: "waiting" }] });
  expect(Todo.items("o1")[0]).not.toHaveProperty("options");
});

test("answers that break the limits, or for an item that won't be waiting, are refused and change nothing", () => {
  Todo.tool("o2", { action: "add", items: [{ text: "Which database?", state: "waiting", options: ["Postgres"] }, { text: "Ship it" }] });
  const before = Todo.items("o2");
  const limits = { text: "options are at most 4 answers, each one line of at most 80 characters.", fail: true };
  expect(Todo.tool("o2", { action: "update", items: [{ id: 1, options: ["a", "b", "c", "d", "e"] }] })).toEqual(limits);
  expect(Todo.tool("o2", { action: "update", items: [{ id: 1, options: ["y".repeat(81)] }] })).toEqual(limits);
  expect(Todo.tool("o2", { action: "update", items: [{ id: 1, options: ["Postgres", " \n "] }] })).toEqual(limits);
  const waiting = { text: "Options are for a waiting item.", fail: true };
  expect(Todo.tool("o2", { action: "update", items: [{ id: 2, options: ["Now"] }] })).toEqual(waiting);
  expect(Todo.tool("o2", { action: "update", items: [{ id: 1, state: "done", options: ["Postgres"] }] })).toEqual(waiting);
  expect(Todo.tool("o2", { action: "add", items: [{ text: "Pick one", options: ["A", "B"] }] })).toEqual(waiting);
  expect(Todo.items("o2")).toEqual(before);
});

test("a list with an item in a state this version doesn't know shows as empty and takes no change, so a later version finds it as it left it", () => {
  plan("m-later");
  const kept = () => Disk.open().query("select items, next from todos where whose = 'm-later'").get();
  Disk.open().run("update todos set items = json_set(items, '$[0].state', 'blocked') where whose = 'm-later'");
  const was = kept();

  expect(Todo.items("m-later")).toEqual([]);
  expect(Todo.change("m-later", { action: "add", items: [{ text: "Ship it" }] })).toBe("A later version of Monland wrote this todo list and this one can't read it, so it can't be shown or changed.");
  expect(kept()).toEqual(was);
});

test("a change keeps what a later version wrote beside an item's fields", () => {
  plan("m-more");
  Disk.open().run("update todos set items = json_set(items, '$[0].due', '2027-01-01') where whose = 'm-more'");
  Todo.tool("m-more", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(Todo.items("m-more")[0]).toEqual({ id: 1, text: "Write the parser", state: "done", topic: null, due: "2027-01-01" } as ReturnType<typeof Todo.items>[number]);
});

type Item = ReturnType<typeof Todo.items>[number];
type Approved = Extract<NonNullable<Item["spec"]>, { $: "approved" }>;

const item = (whose: string, id = 1) => Todo.items(whose).find((i) => i.id === id);

const calls = (whose: string, body: object) => Todo.tool(whose, asked(body));

const refused = (whose: string, body: object) => {
  const before = Todo.items(whose);
  const out = calls(whose, body);
  expect(out.fail).toBe(true);
  expect(Todo.items(whose)).toEqual(before);
  return out.text;
};

const waits = (whose: string, id = 1) => {
  const spec = item(whose, id)?.spec;
  return spec?.$ === "asked" ? spec.id : "no spec waits";
};

const approved = (whose: string, id = 1): Approved => {
  const spec = item(whose, id)?.spec;
  if (spec?.$ !== "approved") {
    throw new Error("its spec isn't approved");
  }
  return spec;
};

const says = (whose: string, id: string, yes: boolean, on = 1) => Todo.answer(whose, { item: on, id, yes });

const LINES = ["Open fills the screen.", "Close returns to the chat.", "Done hands the page back."];

const texts = (whose: string) => approved(whose).lines.map((l) => l.n + " " + l.text);

function agreed(whose: string): void {
  calls(whose, { action: "add", items: [{ text: "Sign in on the phone", state: "doing", spec: { lines: LINES } }] });
  says(whose, waits(whose), true);
}

const YES = "The user approved this spec, so its lines change only by their yes: ask for each change with asks.";

test("a new spec waits for the user: its item is told as waiting till their yes, then as what it was, and the yes is told as theirs", () => {
  setSystemTime(new Date("2026-03-01T10:00:00Z"));
  const added = calls("p1", { action: "add", items: [{ text: "Sign in on the phone", state: "doing", spec: { lines: ["Open  fills the screen.\n", LINES[1]], not: "speed" } }] });
  expect(added).toEqual({ text: "Your todo list, as id|state|text:\n1|waiting|Sign in on the phone (spec: 0 of 2 done)", fail: false });
  expect(item("p1")).toMatchObject({ state: "waiting", since: Date.parse("2026-03-01T10:00:00Z"), spec: { $: "asked", lines: [{ n: 1, text: LINES[0] }, { n: 2, text: LINES[1] }], not: "speed" } });

  const out = says("p1", waits("p1"), true);
  setSystemTime();
  expect(typeof out === "string" ? out : out.said).toBe("I approve the spec, go ahead: [Todo 1: Sign in on the phone](/m/p1/todo#1)");
  expect(item("p1")).toEqual({ id: 1, text: "Sign in on the phone", state: "doing", topic: null, spec: { $: "approved", at: Date.parse("2026-03-01T10:00:00Z"), lines: [{ n: 1, text: LINES[0] }, { n: 2, text: LINES[1] }], not: "speed", asks: [], past: [] } });
});

test("an item its mon set waiting for the yes stops waiting with it, one with a question of its own waits on, and one ticked meanwhile is open again", () => {
  calls("p2", { action: "add", items: [{ text: "Sign in", state: "waiting", spec: { lines: LINES } }, { text: "Which name?", state: "waiting", options: ["Ann", "Bo"], spec: { lines: LINES } }, { text: "Sign out", spec: { lines: LINES } }] });
  calls("p2", { action: "update", items: [{ id: 3, state: "done" }] });
  [1, 2, 3].forEach((id) => says("p2", waits("p2", id), true, id));
  expect(item("p2", 1)?.state).toBe("open");
  expect(item("p2", 1)).not.toHaveProperty("since");
  expect(item("p2", 2)).toMatchObject({ state: "waiting", options: ["Ann", "Bo"] });
  expect(item("p2", 3)?.state).toBe("open");
});

test("an answer to a changed line leaves what its item waits on the user for", () => {
  agreed("p4");
  calls("p4", { action: "update", items: [{ id: 1, state: "waiting", note: "Which name?", asks: [{ line: 1, text: "Open works.", why: "Shorter." }] }] });
  says("p4", approved("p4").asks[0].id, true);
  expect(item("p4")).toMatchObject({ state: "waiting", note: "Which name?" });
});

test("the context carries a spec's count and none of its lines, and show with an item's id gives it whole", () => {
  agreed("p3");
  calls("p3", { action: "update", items: [{ id: 1, note: "For the phone.", results: [{ line: 1, result: "done", proof: "It did." }, { line: 2, result: "different", proof: "It closed\nthe chat too." }], asks: [{ line: 3, text: null, why: "Close does it." }, { text: "Back closes it.", why: "It was left out." }] }] });
  expect(Todo.block("p3").text).toBe("Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):\n1|waiting|Sign in on the phone (spec: 1 of 3 done)\n\n");
  expect(calls("p3", { action: "show", id: 1 }).text).toBe(`1|waiting|Sign in on the phone (spec: 1 of 3 done)
For the phone.
spec, approved by the user, as line|result|text:
1|done|Open fills the screen.
  proof: It did.
2|different|Close returns to the chat.
  proof: It closed
  the chat too.
3|unchecked|Done hands the page back.
  asked of the user, no yes yet: take it out (why: Close does it.)
new line
  asked of the user, no yes yet: Back closes it. (why: It was left out.)`);
  expect(calls("p3", { action: "show", id: 2 })).toEqual({ text: "No item 2.", fail: true });
});

test("no field a mon sends approves its spec, and no action of its tool is a yes", () => {
  const sly = { $: "approved", at: 1, approved: true, yes: true, asks: [], past: [], lines: LINES };
  calls("b1", { action: "add", items: [{ text: "Sign in", spec: sly, approved: true, yes: true, at: 1 }], yes: true });
  calls("b1", { action: "update", items: [{ id: 1, spec: sly, state: "doing" }] });
  calls("b1", { action: "update", items: [{ id: 1, state: "open" }] });
  expect(item("b1")).toMatchObject({ state: "waiting", spec: { $: "asked" } });
  for (const action of ["answer", "approve", "yes"]) {
    expect(Todo.asked({ action, item: 1, id: waits("b1"), yes: true }, false)).toBeString();
  }
});

test("an approved line stays as it is through every action of a mon's: written over, taken off and put back, in one call or two, its item removed", () => {
  agreed("b2");
  const spec = approved("b2");
  const other = { lines: ["Something else."] };
  expect(refused("b2", { action: "update", items: [{ id: 1, spec: other }] })).toBe(YES);
  expect(refused("b2", { action: "update", items: [{ id: 1, spec: null }] })).toBe(YES);
  expect(refused("b2", { action: "update", items: [{ id: 1, spec: null }, { id: 1, spec: other }] })).toBe(YES);
  expect(refused("b2", { action: "update", items: [{ id: 1, asks: [], spec: other }] })).toBe(YES);
  expect(refused("b2", { action: "remove", ids: [1] })).toBe("The user approved the spec of item 1, so only they remove it, in the app: set it done instead.");
  calls("b2", { action: "update", items: [{ id: 1, state: "done", text: "Sign in" }] });
  expect(refused("b2", { action: "remove", ids: [1] })).toContain("only they remove it");
  calls("b2", { action: "update", items: [{ id: 1, asks: [{ line: 1, text: "Something else.", why: "Easier." }], results: [{ line: 2, result: "done", proof: "It did." }] }] });
  expect(texts("b2")).toEqual(["1 " + LINES[0], "2 " + LINES[1], "3 " + LINES[2]]);
  expect(approved("b2")).toMatchObject({ at: spec.at, past: [] });
});

test("a spec taken off before the yes, or removed with its item by the user, comes back only as one that waits, and an old yes is not to it", () => {
  calls("b3", { action: "add", items: [{ text: "Sign in", spec: { lines: LINES } }] });
  const first = waits("b3");
  calls("b3", { action: "update", items: [{ id: 1, spec: null }, { id: 1, spec: { lines: LINES } }] });
  expect(waits("b3")).not.toBe(first);
  expect(says("b3", first, true)).toBe("The spec changed since you read it: read it again.");
  expect(says("b3", waits("b3"), true)).not.toBeString();

  Todo.change("b3", asked({ action: "remove", ids: [1] }), "owner");
  calls("b3", { action: "add", items: [{ text: "Sign in", spec: { lines: LINES } }] });
  expect(item("b3", 2)).toMatchObject({ state: "waiting", spec: { $: "asked" } });
  expect(says("b3", first, true, 1)).toBe("Item 1 has no spec any more.");
});

test("a yes is to what the user read: to a spec or a change its mon wrote anew meanwhile, or to another item's, it does nothing", () => {
  calls("b4", { action: "add", items: [{ text: "Sign in", spec: { lines: LINES } }, { text: "Sign out", spec: { lines: LINES } }] });
  const read = waits("b4");
  calls("b4", { action: "update", items: [{ id: 1, spec: { lines: [...LINES, "It costs 5 euro."] } }] });
  expect(says("b4", read, true)).toBe("The spec changed since you read it: read it again.");
  expect(says("b4", waits("b4"), true, 2)).toBe("The spec changed since you read it: read it again.");
  expect(waits("b4")).not.toBe(read);

  says("b4", waits("b4"), true);
  const ask = (text: string) => {
    calls("b4", { action: "update", items: [{ id: 1, asks: [{ line: 1, text, why: "Clearer." }] }] });
    return approved("b4").asks[0].id;
  };
  const harmless = ask("Open fills the whole screen.");
  expect(ask("Open fills the whole screen.")).toBe(harmless);
  ask("Open does nothing.");
  expect(says("b4", harmless, true)).toBe("This change isn't asked for any more.");
  expect(texts("b4")[0]).toBe("1 " + LINES[0]);
});

test("a yes to a spec does nothing once its mon wrote its item's text, note or files anew; its state, or the user's own edit, leaves the yes good", () => {
  calls("b5", { action: "add", items: [{ text: "Sign in", note: "Free.", spec: { lines: LINES } }] });
  for (const anew of [{ text: "Sign in and pay" }, { note: "It costs 5 euro." }]) {
    const read = waits("b5");
    calls("b5", { action: "update", items: [{ id: 1, ...anew }] });
    expect(says("b5", read, true)).toBe("The spec changed since you read it: read it again.");
  }
  const read = waits("b5");
  calls("b5", { action: "update", items: [{ id: 1, state: "doing", text: "Sign in and pay" }] });
  Todo.change("b5", asked({ action: "update", items: [{ id: 1, text: "Pay" }] }), "owner");
  expect(says("b5", read, true)).not.toBeString();
});

test("a spec's lines lose what a reader can't see, and keep what joins an emoji", () => {
  calls("b6", { action: "add", items: [{ text: "Sign in", spec: { lines: ["It is\u200b fr\u202eee\u2066.\u0000", "A family \u{1f468}\u200d\u{1f469} \u2764\ufe0f."] } }] });
  expect(item("b6")?.spec?.lines.map((l) => l.text)).toEqual(["It is free.", "A family \u{1f468}\u200d\u{1f469} \u2764\ufe0f."]);
});

test("a change to a line holds the old wording till the yes, which keeps the version before and drops the line's result; a no keeps the line", () => {
  setSystemTime(new Date("2026-03-01T10:00:00Z"));
  agreed("c1");
  calls("c1", { action: "update", items: [{ id: 1, results: [{ line: 1, result: "done", proof: "It did." }, { line: 2, result: "done", proof: "It did too." }], asks: [{ line: 1, text: "Open fills the window.", why: "Tablets." }, { line: 2, text: "Close closes.", why: "Shorter." }] }] });
  expect(texts("c1")[0]).toBe("1 " + LINES[0]);
  expect(item("c1")?.state).toBe("waiting");
  const [one, two] = approved("c1").asks;

  setSystemTime(new Date("2026-03-01T12:00:00Z"));
  const yes = says("c1", one.id, true);
  expect(typeof yes === "string" ? yes : yes.said).toBe("Yes, change line 1 of [Todo 1: Sign in on the phone](/m/c1/todo#1) to: Open fills the window.");
  expect(item("c1")?.state).toBe("waiting");
  const no = says("c1", two.id, false);
  setSystemTime();
  expect(typeof no === "string" ? no : no.said).toBe("No, keep line 2 as it is: [Todo 1: Sign in on the phone](/m/c1/todo#1)");
  expect(item("c1")?.state).toBe("doing");
  const now = approved("c1");
  expect(now.lines.map((l) => [l.text, l.result?.is])).toEqual([["Open fills the window.", undefined], [LINES[1], "done"], [LINES[2], undefined]]);
  expect(now).toMatchObject({ at: Date.parse("2026-03-01T10:00:00Z"), asks: [], past: [{ at: Date.parse("2026-03-01T12:00:00Z"), n: 1, was: LINES[0], now: "Open fills the window." }] });
  expect(says("c1", one.id, true)).toBe("This change isn't asked for any more.");
});

test("a line is added and taken out only by a yes too, and no later line gets the number of one taken out", () => {
  agreed("c2");
  const yes = (asks: object[]) => {
    calls("c2", { action: "update", items: [{ id: 1, asks }] });
    const before = texts("c2");
    const out = says("c2", approved("c2").asks[0].id, true);
    return [before.length, typeof out === "string" ? out : out.said];
  };
  expect(yes([{ line: 3, text: null, why: "Not needed." }])).toEqual([3, "Yes, take line 3 out: [Todo 1: Sign in on the phone](/m/c2/todo#1)"]);
  expect(yes([{ text: "Back closes it.", why: "Left out." }])).toEqual([2, "Yes, add line 4 to [Todo 1: Sign in on the phone](/m/c2/todo#1): Back closes it."]);
  expect(texts("c2")).toEqual(["1 " + LINES[0], "2 " + LINES[1], "4 Back closes it."]);
});

test("a change asked for on an item that is done brings it back, waiting on the user", () => {
  agreed("c3");
  calls("c3", { action: "update", items: [{ id: 1, state: "done" }] });
  calls("c3", { action: "update", items: [{ id: 1, asks: [{ line: 1, text: "Open works.", why: "Shorter." }] }] });
  expect(item("c3")?.state).toBe("waiting");
  Todo.change("c3", asked({ action: "update", items: [{ id: 1, state: "done" }] }), "owner");
  expect(item("c3")?.state).toBe("done");
});

test("what a spec, a change, a result or a file lacks is said, and nothing changes", () => {
  calls("e1", { action: "add", items: [{ text: "Sign in" }] });
  const on = (what: object) => refused("e1", { action: "update", items: [{ id: 1, ...what }] });
  expect(on({ spec: { lines: [] } })).toBe("A spec has 1 to 60 lines.");
  expect(on({ spec: { lines: ["One.", " "] } })).toBe("A spec's line needs its text.");
  expect(on({ spec: { lines: ["x".repeat(501)] } })).toBe("A spec's line has at most 500 characters.");
  expect(on({ asks: [{ line: 1, text: "x", why: "y" }] })).toBe("This item has no spec: give it one with spec.");
  expect(on({ files: [{ name: "a.md", url: "https://example.com/a.md" }] })).toBe("A file's url is its /media/ link in the media store: https://example.com/a.md isn't there.");
  calls("e1", { action: "update", items: [{ id: 1, spec: { lines: LINES } }] });
  expect(on({ results: [{ line: 1, result: "done", proof: "It did." }] })).toBe("This spec waits for the user's yes: until then change it with spec, and record results after it.");
  says("e1", waits("e1"), true);
  expect(on({ results: [{ line: 1, result: "done", proof: " " }] })).toBe("A result needs its proof in words, at most 1000 characters.");
  expect(on({ results: [{ line: 9, result: "done", proof: "It did." }] })).toBe("The spec has no line 9.");
  expect(on({ results: [{ line: 1, result: "done", proof: "It did.", picture: "/media/ki/0123456789abcdef.png" }] })).toBe("A result's picture is the /media/ link of an image in the media store.");
  expect(on({ asks: [{ line: 1, why: "y" }] })).toBe("A change to a line needs its new text, or null to take the line out.");
  expect(on({ asks: [{ line: 1, text: "x", why: "" }] })).toBe("A change to a line says why, in at most 500 characters.");
  expect(on({ asks: [{ line: 1, text: LINES[0], why: "y" }] })).toBe("Line 1 already says that.");
  expect(on({ asks: [1, 1].map((line) => ({ line, text: "x", why: "y" })) })).toBe("Line 1 is asked for twice.");
  expect(on({ asks: ["y", "z"].map((why) => ({ text: "Back closes it.", why })) })).toBe("The same new line is asked for twice.");
  expect(on({ asks: [1, 2, 3].map((line) => ({ line, text: null, why: "y" })) })).toBe("A spec keeps at least one line.");
});

const STORED = z.array(z.object({ items: Disk.json(z.array(z.object({ state: z.string(), since: z.number().optional() }))) }));

test("a list with specs keeps each item in a state the version before specs knows, so that one still reads it", () => {
  calls("u1", { action: "add", items: [{ text: "Sign in", spec: { lines: LINES } }, { text: "Sign out", state: "doing", spec: { lines: LINES } }, { text: "Rest", state: "waiting" }] });
  const [{ items }] = STORED.parse(Disk.open().query("select items from todos where whose = 'u1'").all());
  expect(items.map((i) => [i.state, typeof i.since])).toEqual([["open", "undefined"], ["doing", "undefined"], ["waiting", "number"]]);
});
