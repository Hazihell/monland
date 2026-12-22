import "../home.ts";
import { expect, setSystemTime, test } from "bun:test";
import { Disk } from "../../core/disk/disk.ts";
import { Todo } from "../../features/todo/todo.ts";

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
  expect(Todo.change("m-later", { action: "add", items: [{ text: "Ship it" }] })).toBe("A later version of Monhive wrote this todo list and this one can't read it, so it can't be shown or changed.");
  expect(kept()).toEqual(was);
});

test("a change keeps what a later version wrote beside an item's fields", () => {
  plan("m-more");
  Disk.open().run("update todos set items = json_set(items, '$[0].due', '2027-01-01') where whose = 'm-more'");
  Todo.tool("m-more", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(Todo.items("m-more")[0]).toEqual({ id: 1, text: "Write the parser", state: "done", topic: null, due: "2027-01-01" } as ReturnType<typeof Todo.items>[number]);
});
