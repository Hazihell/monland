import { expect, setSystemTime, test } from "bun:test";
import { formats_of, FRESH } from "../../addons/todo/format.ts";
import type { Shown } from "../../addons/todo/item.ts";
import { answered, changed, item_said, list_said, named, next_said, state_of, text_of, told, type Args, type List } from "../../addons/todo/list.ts";
import { STATE_MOST } from "../../protocol/addon.ts";
import { feature } from "../spec.ts";

type Out = { text: string; fail: boolean };

const LISTS = new Map<string, List>();
const list = (whose: string): List => LISTS.get(whose) ?? { items: [], next: 1 };
const items = (whose: string): Shown[] => told(list(whose).items);

function tried(run: () => string): Out {
  try {
    return { text: run(), fail: false };
  } catch (err) {
    return { text: err instanceof Error ? err.message : String(err), fail: true };
  }
}

function change(whose: string, body: object, who: "mon" | "user"): void {
  LISTS.set(whose, changed(list(whose), body as Args, { who, now: Date.now(), stored: () => false, when: "every", formats: formats_of(FRESH, whose) }));
}

function calls(whose: string, body: object): Out {
  return tried(() => {
    change(whose, body, "mon");
    const { action, id } = body as Args;
    return action === "show" && id !== undefined ? item_said(named(items(whose), id)) : list_said(items(whose), action === "show");
  });
}

function says(whose: string, id: string, yes: boolean | undefined, on = 1, words?: string): Out {
  return tried(() => {
    const out = answered(list(whose), whose, { item: on, id, yes, words }, Date.now());
    LISTS.set(whose, out.list);
    return out.told;
  });
}

const block = (whose: string) => text_of(items(whose), "todo__list");

const plan = (whose: string) => calls(whose, { action: "add", items: [{ text: "Write the  parser\n" }, { text: "Test it", topic: "parser" }, { text: "Ship it", state: "doing" }] });

test("items added get the next ids, open unless given a state, on one line, and the answer is the whole list", () => {
  expect(plan("m1")).toEqual({ text: "Your todo list, as id|state|title:\n1|open|Write the parser\n2|open|[parser] Test it\n3|doing|Ship it", fail: false });
  expect(calls("m1", { action: "add", items: [{ text: "Tell the user" }] }).text).toEndWith("\n4|open|Tell the user");
});

test("an update changes only the fields given, and a topic of \"\" clears it", () => {
  plan("m2");
  expect(calls("m2", { action: "update", items: [{ id: 1, state: "done" }, { id: 2, topic: "", text: "Test it well" }] }).text).toBe("Your todo list, as id|state|title:\n1|done|Write the parser\n2|open|Test it well\n3|doing|Ship it");
});

test("move puts an item at a position, 1 the top; remove takes items out, and no later item gets the id of one removed", () => {
  plan("m3");
  expect(calls("m3", { action: "move", id: 3, to: 1 }).text).toBe("Your todo list, as id|state|title:\n3|doing|Ship it\n1|open|Write the parser\n2|open|[parser] Test it");
  expect(calls("m3", { action: "remove", ids: [1, 3] }).text).toBe("Your todo list, as id|state|title:\n2|open|[parser] Test it");
  expect(calls("m3", { action: "add", items: [{ text: "Next" }] }).text).toEndWith("\n4|open|Next");
  expect(calls("m3", { action: "remove", ids: [2, 4] }).text).toBe("Your todo list is empty.");
  expect(calls("m3", { action: "add", items: [{ text: "Later" }] }).text).toBe("Your todo list, as id|state|title:\n5|open|Later");
});

test("show answers the list as it is, changing nothing", () => {
  plan("m8");
  calls("m8", { action: "update", items: [{ id: 2, state: "done" }] });
  expect(calls("m8", { action: "show" })).toEqual({ text: "Your todo list, as id|state|title:\n1|open|Write the parser\n2|done|[parser] Test it\n3|doing|Ship it", fail: false });
  expect(calls("m9", { action: "show" })).toEqual({ text: "Your todo list is empty.", fail: false });
  expect(calls("m8", { action: "add", items: [{ text: "Next" }] }).text).toEndWith("\n4|open|Next");
});

test("a change refused says why and changes nothing", () => {
  plan("m4");
  const before = items("m4");
  expect(calls("m4", { action: "add", items: [{ text: "Fine" }, { text: "  " }] })).toEqual({ text: "An item needs its text.", fail: true });
  expect(calls("m4", { action: "add", items: [{ text: "x".repeat(81) }] })).toEqual({ text: "A title is one line of at most 80 characters: the rest goes in the details (note), and what you need from the user in need.", fail: true });
  expect(calls("m4", { action: "update", items: Array.from({ length: 101 }, () => ({ id: 1, state: "done" })) })).toEqual({ text: "At most 100 items a call.", fail: true });
  expect(calls("m4", { action: "remove", ids: Array.from({ length: 101 }, () => 1) })).toEqual({ text: "At most 100 items a call.", fail: true });
  expect(calls("m4", { action: "add", items: [{ text: "Fine", topic: "t".repeat(41) }] })).toEqual({ text: "A topic has at most 40 characters.", fail: true });
  expect(calls("m4", { action: "update", items: [{ id: 1, state: "done" }, { id: 9, state: "done" }] })).toEqual({ text: "No item 9.", fail: true });
  expect(calls("m4", { action: "move", id: 1, to: 4 })).toEqual({ text: "to is a position from 1 to 3.", fail: true });
  expect(calls("m4", { action: "remove", ids: [9] })).toEqual({ text: "No item 9.", fail: true });
  expect(calls("m4", { action: "add" })).toEqual({ text: "add takes items, each with its text.", fail: true });
  expect(items("m4")).toEqual(before);
});

test("a list keeps at most 100 items, each with a title of up to 80 characters, whatever their bytes", () => {
  expect(calls("m5", { action: "add", items: [{ text: "語".repeat(80) }] }).fail).toBe(false);
  calls("m5", { action: "add", items: Array.from({ length: 98 }, (_, k) => ({ text: "Item " + k })) });
  expect(calls("m5", { action: "add", items: [{ text: "One" }, { text: "Two" }] })).toEqual({ text: "The list keeps at most 100 items: finish or remove some first.", fail: true });
  expect(calls("m5", { action: "add", items: [{ text: "One" }] }).fail).toBe(false);
});

test("the fullest list there can be still fits what an addon may show", () => {
  const items = Array.from({ length: 100 }, (_, k): Shown => ({ id: k + 1, text: "水".repeat(500), topic: "水".repeat(40), note: "水".repeat(3000), state: "waiting", ask: "水".repeat(500), since: Date.now(), options: Array.from({ length: 4 }, () => "水".repeat(80)) }));
  const state = state_of(items);
  expect(state.items.length).toBe(100);
  expect(Buffer.byteLength(JSON.stringify(state))).toBeLessThan(STATE_MOST);
});

test("the context's block holds the open and doing items, none done, and nothing once none is left", () => {
  plan("m6");
  calls("m6", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(block("m6")).toBe("Your todo list's open, doing and waiting items, as id|state|title, done ones left out (the tool todo__list changes it):\n2|open|[parser] Test it\n3|doing|Ship it");
  calls("m6", { action: "update", items: [{ id: 2, state: "done" }, { id: 3, state: "done" }] });
  expect(block("m6")).toBe("");
});

test("an item waiting on the user says since when, from the moment it turned waiting until it stops", () => {
  setSystemTime(new Date("2026-03-01T10:00:00Z"));
  calls("w1", { action: "add", items: [{ text: "Approve the release", state: "waiting", need: "Yes or no?" }, { text: "Pick a name" }] });
  setSystemTime(new Date("2026-03-01T11:00:00Z"));
  calls("w1", { action: "update", items: [{ id: 1, text: "Approve the release, v2" }, { id: 2, state: "waiting", need: "Yes or no?" }] });
  expect(items("w1")).toEqual([
    { id: 1, text: "Approve the release, v2", state: "waiting", topic: null, ask: "Yes or no?", since: Date.parse("2026-03-01T10:00:00Z") },
    { id: 2, text: "Pick a name", state: "waiting", topic: null, ask: "Yes or no?", since: Date.parse("2026-03-01T11:00:00Z") },
  ]);
  calls("w1", { action: "update", items: [{ id: 1, state: "open" }] });
  setSystemTime();
  expect(items("w1")[0]).toEqual({ id: 1, text: "Approve the release, v2", state: "open", topic: null });
});

test("a note is optional, at most 3000 characters, \"\" or null clears it, and only show gives it back, under a waiting item", () => {
  expect(calls("w2", { action: "add", items: [{ text: "Answer the question", state: "waiting", need: "Yes or no?" }] }).fail).toBe(false);
  expect(calls("w2", { action: "add", items: [{ text: "Too long", state: "waiting", need: "Yes or no?", note: "x".repeat(3001) }] })).toEqual({ text: "A note has at most 3000 characters.", fail: true });
  const added = calls("w2", { action: "add", items: [{ text: "Merge PR 18", state: "waiting", need: "Yes or no?", note: "  Tests pass.\n\n- one\n- two\n" }, { text: "Later", note: "Not now." }] });
  expect(added.text).toBe("Your todo list, as id|state|title:\n1|waiting|Answer the question (needs: Yes or no?)\n2|waiting|Merge PR 18 (needs: Yes or no?)\n3|open|Later");
  expect(calls("w2", { action: "add", items: [{ text: "Long", note: "y".repeat(3000) }] }).fail).toBe(false);
  expect(block("w2")).toBe("Your todo list's open, doing and waiting items, as id|state|title, done ones left out (the tool todo__list changes it):\n1|waiting|Answer the question (needs: Yes or no?)\n2|waiting|Merge PR 18 (needs: Yes or no?)\n3|open|Later\n4|open|Long");
  expect(calls("w2", { action: "show" }).text).toBe("Your todo list, as id|state|title:\n1|waiting|Answer the question (needs: Yes or no?)\n2|waiting|Merge PR 18 (needs: Yes or no?)\n  Tests pass.\n\n  - one\n  - two\n3|open|Later\n4|open|Long");
  calls("w2", { action: "update", items: [{ id: 2, note: "" }] });
  expect(calls("w2", { action: "show" }).text).toBe("Your todo list, as id|state|title:\n1|waiting|Answer the question (needs: Yes or no?)\n2|waiting|Merge PR 18 (needs: Yes or no?)\n3|open|Later\n4|open|Long");
  calls("w2", { action: "update", items: [{ id: 2, note: "Tests pass." }] });
  calls("w2", { action: "update", items: [{ id: 2, note: null }] });
  expect(calls("w2", { action: "show" }).text).toBe("Your todo list, as id|state|title:\n1|waiting|Answer the question (needs: Yes or no?)\n2|waiting|Merge PR 18 (needs: Yes or no?)\n3|open|Later\n4|open|Long");
});

test("a waiting item takes up to 4 answers of one line, at most 80 characters each, [] or null clears them, and they go once it stops waiting", () => {
  expect(calls("o1", { action: "add", items: [{ text: "Which database?", state: "waiting", need: "Yes or no?", options: ["  Postgres\n", "SQLite", "y".repeat(80)] }, { text: "Ship it" }] }).fail).toBe(false);
  expect(items("o1")[0]).toMatchObject({ options: ["Postgres", "SQLite", "y".repeat(80)] });
  calls("o1", { action: "update", items: [{ id: 1, options: [] }] });
  expect(items("o1")[0]).not.toHaveProperty("options");
  calls("o1", { action: "update", items: [{ id: 1, options: ["SQLite"] }] });
  calls("o1", { action: "update", items: [{ id: 1, options: null }] });
  expect(items("o1")[0]).not.toHaveProperty("options");
  calls("o1", { action: "update", items: [{ id: 1, options: ["Postgres"] }] });
  calls("o1", { action: "update", items: [{ id: 1, state: "open" }] });
  expect(items("o1")[0]).toEqual({ id: 1, text: "Which database?", state: "open", topic: null });
  calls("o1", { action: "update", items: [{ id: 1, state: "waiting", need: "Yes or no?" }] });
  expect(items("o1")[0]).not.toHaveProperty("options");
});

test("answers that break the limits, or for an item that won't be waiting, are refused and change nothing", () => {
  calls("o2", { action: "add", items: [{ text: "Which database?", state: "waiting", need: "Yes or no?", options: ["Postgres"] }, { text: "Ship it" }] });
  const before = items("o2");
  const limits = { text: "options are at most 4 answers, each one line of at most 80 characters.", fail: true };
  expect(calls("o2", { action: "update", items: [{ id: 1, options: ["a", "b", "c", "d", "e"] }] })).toEqual(limits);
  expect(calls("o2", { action: "update", items: [{ id: 1, options: ["y".repeat(81)] }] })).toEqual(limits);
  expect(calls("o2", { action: "update", items: [{ id: 1, options: ["Postgres", " \n "] }] })).toEqual(limits);
  const waiting = { text: "Options are for a waiting item.", fail: true };
  expect(calls("o2", { action: "update", items: [{ id: 2, options: ["Now"] }] })).toEqual(waiting);
  expect(calls("o2", { action: "update", items: [{ id: 1, state: "done", options: ["Postgres"] }] })).toEqual(waiting);
  expect(calls("o2", { action: "add", items: [{ text: "Pick one", options: ["A", "B"] }] })).toEqual(waiting);
  expect(items("o2")).toEqual(before);
});

const LONG = "Refunds are shown twice on the card of a guest who paid by link. Merge [PR 12](https://example.com/pr/12) before Friday? It is small.";

const store = (whose: string, ...all: object[]) => LISTS.set(whose, { items: all.map((x, k) => ({ id: k + 1, topic: null, stage: { state: "open" }, ...x }) as List["items"][number]), next: all.length + 1 });

test("a mon that sets an item waiting says what it needs, on a line of its own that stays till the item stops waiting", () => {
  calls("t1", { action: "add", items: [{ text: "Refunds shown twice" }] });
  refused("t1", { action: "update", items: [{ id: 1, state: "waiting" }] });
  refused("t1", { action: "update", items: [{ id: 1, need: "Merge PR 12?" }] });
  expect(calls("t1", { action: "update", items: [{ id: 1, state: "waiting", need: " Merge\nPR 12? " }] }).text).toEndWith("\n1|waiting|Refunds shown twice (needs: Merge PR 12?)");
  calls("t1", { action: "update", items: [{ id: 1, note: "It is small." }] });
  expect(item("t1")).toMatchObject({ text: "Refunds shown twice", ask: "Merge PR 12?", note: "It is small." });
  calls("t1", { action: "update", items: [{ id: 1, state: "doing" }] });
  expect(item("t1")).not.toHaveProperty("ask");
});

test("a long text from before stands as its first sentence, whole in the details over the note it had, and the mon is told which lack a title", () => {
  store("t2", { text: LONG, note: "Seen by Bo." }, { text: "Dig" }, { text: "See fig. 3 of v2, due Dec. 5. Then [a. Better way](https://example.com) of 80 characters and more, all in one sentence." });
  expect(item("t2")).toMatchObject({ text: "Refunds are shown twice on the card of a guest who paid by link.", note: LONG + "\n\nSeen by Bo." });
  expect(item("t2", 3)?.text).toBe("See fig. 3 of v2, due Dec. 5.");
  expect(block("t2")).toEndWith("Write each its title (text, at most 80 characters): 1, 3.");
});

test("a question from before is shown whole till it is answered, and none of its words go", () => {
  store("t3", { text: LONG, note: "Seen by Bo.", needs: { since: 5, options: ["Yes"] } });
  expect(item("t3")).toMatchObject({ state: "waiting", text: LONG, note: "Seen by Bo." });
  change("t3", { action: "update", items: [{ id: 1, state: "done" }] }, "user");
  expect(item("t3")).toMatchObject({ state: "done", text: "Refunds are shown twice on the card of a guest who paid by link.", note: LONG + "\n\nSeen by Bo." });
  change("t3", { action: "update", items: [{ id: 1, state: "open" }] }, "user");
  calls("t3", { action: "update", items: [{ id: 1, text: "Refunds shown twice" }] });
  expect(item("t3")).toMatchObject({ state: "waiting", text: "Refunds shown twice", ask: LONG, options: ["Yes"], note: LONG + "\n\nSeen by Bo." });
  calls("t3", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(item("t3")).toMatchObject({ state: "done", text: "Refunds shown twice", note: LONG + "\n\nSeen by Bo." });
});

test("an item without a title yet takes any other change, its long text or first sentence said again too, and loses no word to one", () => {
  store("t4", { text: LONG, note: "n".repeat(2000) }, { text: LONG.replaceAll(".", ","), needs: { since: 5 } });
  calls("t4", { action: "update", items: [{ id: 1, state: "doing", text: LONG }, { id: 2, state: "open", text: LONG.replaceAll(".", ",") }] });
  expect(items("t4").map((i) => [i.state, i.note?.length])).toEqual([["doing", LONG.length + 2002], ["open", LONG.length]]);
  calls("t4", { action: "update", items: [{ id: 1, note: "Shorter." }] });
  expect(item("t4")?.note).toBe(LONG + "\n\nShorter.");
  calls("t4", { action: "update", items: [{ id: 1, text: "Refunds shown twice", note: "New details." }] });
  expect(item("t4")).toMatchObject({ text: "Refunds shown twice", note: LONG + "\n\nNew details." });
});

test("a long text of the user's own is kept, for the mon to give it its title", () => {
  change("t5", { action: "add", items: [{ text: LONG }] }, "user");
  expect(item("t5")).toMatchObject({ text: "Refunds are shown twice on the card of a guest who paid by link.", note: LONG, untitled: true });
});

test("the user's long text mended is the text they mended, with what the list didn't show of it, and a short one is its title", () => {
  const [first, rest] = ["Ask Ana about teh invoices of the hotel in Lisbon that she said she would send me before the end of the month.", " She has them all."];
  const mended = first.replace("teh", "the");
  change("t6", { action: "add", items: [{ text: first + rest }] }, "user");
  change("t6", { action: "update", items: [{ id: 1, text: mended }] }, "user");
  expect(item("t6")).toMatchObject({ text: mended, note: mended + rest, untitled: true });
  change("t6", { action: "update", items: [{ id: 1, text: "Ask Ana about the invoices" }] }, "user");
  expect(item("t6")).toMatchObject({ text: "Ask Ana about the invoices", note: mended + rest });
});

test("the user's long text mended past 500 characters with what the list didn't show of it is refused", () => {
  const first = "Ask Ana about the invoices of the hotel in Lisbon that she said she would send me before the end of the month.";
  store("t9", { text: first + " She has them all in a box, says Bo.".repeat(10) });
  expect(() => change("t9", { action: "update", items: [{ id: 1, text: first.replace("month.", "month, and about those of the hotel in Porto too.") }] }, "user")).toThrow("at most 500 characters");
});

test("a question asked after the user ticked the one before done is a new one, with none of its answers", () => {
  store("t10", { text: "Refund page", needs: { since: 1, ask: "Deploy it?", options: ["Yes", "No"] } });
  change("t10", { action: "update", items: [{ id: 1, state: "done" }] }, "user");
  refused("t10", { action: "update", items: [{ id: 1, state: "waiting" }] });
  calls("t10", { action: "update", items: [{ id: 1, state: "waiting", need: "Which colour?" }] });
  expect(item("t10")).toMatchObject({ state: "waiting", ask: "Which colour?" });
  expect(item("t10")?.options).toBeUndefined();
  expect(item("t10")?.since).toBeGreaterThan(1);
});

test("a question the user ticked done waits on them again, with its answers, once they take that back; one its mon closed doesn't", () => {
  setSystemTime(5);
  calls("t7", { action: "add", items: [1, 2].map((n) => ({ text: "Refund page " + n, state: "waiting", need: "Which bank pays?", options: ["Ours", "Theirs"] })) });
  change("t7", { action: "update", items: [{ id: 1, state: "done" }] }, "user");
  calls("t7", { action: "update", items: [{ id: 2, state: "done" }] });
  expect(items("t7").map((i) => i.state)).toEqual(["done", "done"]);
  setSystemTime(9);
  change("t7", { action: "update", items: [{ id: 1, state: "open" }, { id: 2, state: "open" }] }, "user");
  expect(items("t7")).toEqual([{ id: 1, text: "Refund page 1", topic: null, state: "waiting", since: 5, ask: "Which bank pays?", options: ["Ours", "Theirs"] }, { id: 2, text: "Refund page 2", topic: null, state: "open" }]);
  setSystemTime();
});

type Approved = Extract<NonNullable<Shown["spec"]>, { $: "approved" }>;

const item = (whose: string, id = 1) => items(whose).find((i) => i.id === id);

const refused = (whose: string, body: object) => {
  const before = items(whose);
  const out = calls(whose, body);
  expect(out.fail).toBe(true);
  expect(items(whose)).toEqual(before);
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

const LINES = ["Open fills the screen.", "Close returns to the chat.", "Done hands the page back."];

const texts = (whose: string) => approved(whose).lines.map((l) => l.n + " " + l.text);

function agreed(whose: string): void {
  calls(whose, { action: "add", items: [{ text: "Sign in on the phone", state: "doing", spec: feature(LINES) }] });
  says(whose, waits(whose), true);
}

const YES = "The user approved this spec, so its lines change only by their yes: ask for each change with asks.";

test("a new spec waits for the user: its item is told as waiting till their yes, then as what it was, and the yes is told as theirs", () => {
  setSystemTime(new Date("2026-03-01T10:00:00Z"));
  const added = calls("p1", { action: "add", items: [{ text: "Sign in on the phone", state: "doing", spec: feature(["Open  fills the screen.\n", LINES[1]], { not: "speed" }) }] });
  expect(added).toEqual({ text: "Your todo list, as id|state|title:\n1|waiting|Sign in on the phone (spec: 0 of 2 done)", fail: false });
  expect(item("p1")).toMatchObject({ state: "waiting", since: Date.parse("2026-03-01T10:00:00Z"), spec: { $: "asked", lines: [{ n: 1, text: LINES[0] }, { n: 2, text: LINES[1] }], not: "speed" } });

  const out = says("p1", waits("p1"), true);
  setSystemTime();
  expect(out.text).toBe("I approve the spec, go ahead: [Todo 1: Sign in on the phone](/m/p1/todo#1)");
  expect(item("p1")).toMatchObject({ id: 1, text: "Sign in on the phone", state: "doing", since: Date.parse("2026-03-01T10:00:00Z"), topic: null, spec: { $: "approved", at: Date.parse("2026-03-01T10:00:00Z"), lines: [{ n: 1, text: LINES[0] }, { n: 2, text: LINES[1] }], not: "speed", asks: [], past: [] } });
});

test("an item its mon set waiting for the yes stops waiting with it, one with a question of its own waits on, and one ticked meanwhile is open again", () => {
  calls("p2", { action: "add", items: [{ text: "Sign in", state: "waiting", spec: feature(LINES) }, { text: "Refund page", state: "waiting", need: "Which bank pays the refunds?", spec: feature(LINES) }, { text: "Sign out", spec: feature(LINES) }] });
  calls("p2", { action: "update", items: [{ id: 3, state: "done" }] });
  [1, 2, 3].forEach((id) => says("p2", waits("p2", id), true, id));
  expect(item("p2", 1)?.state).toBe("open");
  expect(item("p2", 1)).not.toHaveProperty("since");
  expect(item("p2", 2)).toMatchObject({ state: "waiting", ask: "Which bank pays the refunds?" });
  expect(item("p2", 3)?.state).toBe("open");
});

test("an answer to a changed line leaves what its item waits on the user for", () => {
  agreed("p4");
  calls("p4", { action: "update", items: [{ id: 1, state: "waiting", need: "Yes or no?", note: "Which name?", asks: [{ line: 1, text: "Open works.", why: "Shorter." }] }] });
  says("p4", approved("p4").asks[0].id, true);
  expect(item("p4")).toMatchObject({ state: "waiting", note: "Which name?" });
});

test("the context carries a spec's count and none of its lines, and show with an item's id gives it whole", () => {
  agreed("p3");
  calls("p3", { action: "update", items: [{ id: 1, note: "For the phone.", results: [{ line: 1, result: "done", proof: "It did." }, { line: 2, result: "different", proof: "It closed\nthe chat too." }], asks: [{ line: 3, text: null, why: "Close does it." }, { part: "How it works", text: "Back closes it.", why: "It was left out." }] }] });
  expect(block("p3")).toBe("Your todo list's open, doing and waiting items, as id|state|title, done ones left out (the tool todo__list changes it):\n1|waiting|Sign in on the phone (spec: 1 of 3 done)");
  expect(calls("p3", { action: "show", id: 1 }).text).toBe(`1|waiting|Sign in on the phone (spec: 1 of 3 done)
For the phone.
spec, in the format Feature, approved by the user, as line|result|text:
How it works:
1|done|Open fills the screen.
  proof: It did.
2|different|Close returns to the chat.
  proof: It closed
  the chat too.
3|unchecked|Done hands the page back.
  asked of the user, no yes yet: take it out (why: Close does it.)
new line
  asked of the user, no yes yet: Back closes it. (why: It was left out.)
Architecture:
doesn't apply: Nothing new runs.
Design:
doesn't apply: Nothing new shows.`);
  expect(calls("p3", { action: "show", id: 2 })).toEqual({ text: "No item 2.", fail: true });
});

test("no field a mon sends approves its spec", () => {
  const sly = { $: "approved", at: 1, approved: true, yes: true, asks: [], past: [], ...feature(LINES), lines: LINES };
  calls("b1", { action: "add", items: [{ text: "Sign in", spec: sly, approved: true, yes: true, at: 1 }], yes: true });
  calls("b1", { action: "update", items: [{ id: 1, spec: sly, state: "doing" }] });
  calls("b1", { action: "update", items: [{ id: 1, state: "open" }] });
  expect(item("b1")).toMatchObject({ state: "waiting", spec: { $: "asked" } });
});

test("an approved line stays as it is through every action of a mon's: written over, taken off and put back, in one call or two, its item removed", () => {
  agreed("b2");
  const spec = approved("b2");
  const other = feature(["Something else."]);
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
  calls("b3", { action: "add", items: [{ text: "Sign in", spec: feature(LINES) }] });
  const first = waits("b3");
  calls("b3", { action: "update", items: [{ id: 1, spec: null }, { id: 1, spec: feature(LINES) }] });
  expect(waits("b3")).not.toBe(first);
  expect(says("b3", first, true).text).toBe("The spec changed since you read it: read it again.");
  expect(says("b3", waits("b3"), true).fail).toBe(false);

  change("b3", { action: "remove", ids: [1] }, "user");
  calls("b3", { action: "add", items: [{ text: "Sign in", spec: feature(LINES) }] });
  expect(item("b3", 2)).toMatchObject({ state: "waiting", spec: { $: "asked" } });
  expect(says("b3", first, true, 1).text).toBe("Item 1 has no spec any more.");
});

test("a yes is to what the user read: to a spec or a change its mon wrote anew meanwhile, or to another item's, it does nothing", () => {
  calls("b4", { action: "add", items: [{ text: "Sign in", spec: feature(LINES) }, { text: "Sign out", spec: feature(LINES) }] });
  const read = waits("b4");
  calls("b4", { action: "update", items: [{ id: 1, spec: feature([...LINES, "It costs 5 euro."]) }] });
  expect(says("b4", read, true).text).toBe("The spec changed since you read it: read it again.");
  expect(says("b4", waits("b4"), true, 2).text).toBe("The spec changed since you read it: read it again.");
  expect(waits("b4")).not.toBe(read);

  says("b4", waits("b4"), true);
  const ask = (text: string) => {
    calls("b4", { action: "update", items: [{ id: 1, asks: [{ line: 1, text, why: "Clearer." }] }] });
    return approved("b4").asks[0].id;
  };
  const harmless = ask("Open fills the whole screen.");
  expect(ask("Open fills the whole screen.")).toBe(harmless);
  ask("Open does nothing.");
  expect(says("b4", harmless, true).text).toBe("This change isn't asked for any more.");
  expect(texts("b4")[0]).toBe("1 " + LINES[0]);
});

test("a yes to a spec does nothing once its mon wrote its item's text, note or files anew; its state, or the user's own edit, leaves the yes good", () => {
  calls("b5", { action: "add", items: [{ text: "Sign in", note: "Free.", spec: feature(LINES) }] });
  for (const anew of [{ text: "Sign in and pay" }, { note: "It costs 5 euro." }]) {
    const read = waits("b5");
    calls("b5", { action: "update", items: [{ id: 1, ...anew }] });
    expect(says("b5", read, true).text).toBe("The spec changed since you read it: read it again.");
  }
  const read = waits("b5");
  calls("b5", { action: "update", items: [{ id: 1, state: "doing", text: "Sign in and pay" }] });
  change("b5", { action: "update", items: [{ id: 1, text: "Pay" }] }, "user");
  expect(says("b5", read, true).fail).toBe(false);
});

test("a spec's lines lose what a reader can't see, and keep what joins an emoji", () => {
  calls("b6", { action: "add", items: [{ text: "Sign in", spec: feature(["It is\u200b fr\u202eee\u2066.\u0000", "A family \u{1f468}\u200d\u{1f469} \u2764\ufe0f."]) }] });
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
  expect(yes.text).toBe("Yes, change line 1 of [Todo 1: Sign in on the phone](/m/c1/todo#1) to: Open fills the window.");
  expect(item("c1")?.state).toBe("waiting");
  const no = says("c1", two.id, false);
  setSystemTime();
  expect(no.text).toBe("No, keep line 2 as it is: [Todo 1: Sign in on the phone](/m/c1/todo#1)");
  expect(item("c1")?.state).toBe("doing");
  const now = approved("c1");
  expect(now.lines.map((l) => [l.text, l.result?.is])).toEqual([["Open fills the window.", undefined], [LINES[1], "done"], [LINES[2], undefined]]);
  expect(now).toMatchObject({ at: Date.parse("2026-03-01T10:00:00Z"), asks: [], past: [{ at: Date.parse("2026-03-01T12:00:00Z"), n: 1, was: LINES[0], now: "Open fills the window." }] });
  expect(says("c1", one.id, true).text).toBe("This change isn't asked for any more.");
});

test("a line is added and taken out only by a yes too, and no later line gets the number of one taken out", () => {
  agreed("c2");
  const yes = (asks: object[]) => {
    calls("c2", { action: "update", items: [{ id: 1, asks }] });
    const before = texts("c2");
    const out = says("c2", approved("c2").asks[0].id, true);
    return [before.length, out.text];
  };
  expect(yes([{ line: 3, text: null, why: "Not needed." }])).toEqual([3, "Yes, take line 3 out: [Todo 1: Sign in on the phone](/m/c2/todo#1)"]);
  expect(yes([{ part: "How it works", text: "Back closes it.", why: "Left out." }])).toEqual([2, "Yes, add line 4 to [Todo 1: Sign in on the phone](/m/c2/todo#1): Back closes it."]);
  expect(texts("c2")).toEqual(["1 " + LINES[0], "2 " + LINES[1], "4 Back closes it."]);
});

const ASKS = [{ line: 1, text: "Open fills the window.", why: "Tablets." }, { line: 3, text: null, why: "Not needed." }, { part: "How it works", text: "Back closes it.", why: "Left out." }];

function asks_three(whose: string): string[] {
  agreed(whose);
  calls(whose, { action: "update", items: [{ id: 1, asks: ASKS }] });
  return approved(whose).asks.map((a) => a.id);
}

test("what the user writes beside a yes reaches the mon as a note, and the line gets the wording asked for and no more", () => {
  const [change, out, add] = asks_three("x1");
  const note = "\nMy note beside the yes, no part of the spec: Tablets first.\nThen phones.";
  expect(says("x1", change, true, 1, " Tablets first.\nThen phones.\n").text).toBe("Yes, change line 1 of [Todo 1: Sign in on the phone](/m/x1/todo#1) to: Open fills the window." + note);
  expect(says("x1", out, true, 1, "Tablets first.\nThen phones.").text).toBe("Yes, take line 3 out: [Todo 1: Sign in on the phone](/m/x1/todo#1)" + note);
  expect(says("x1", add, true, 1, "Tablets first.\nThen phones.").text).toBe("Yes, add line 4 to [Todo 1: Sign in on the phone](/m/x1/todo#1): Back closes it." + note);
  expect(texts("x1")).toEqual(["1 Open fills the window.", "2 " + LINES[1], "4 Back closes it."]);
});

test("what the user writes beside a no reaches the mon as the reason, and the lines stay", () => {
  const [change, out, add] = asks_three("x2");
  const why = "\nWhy, or what to do instead: Say it shorter.";
  expect(says("x2", change, false, 1, "Say it shorter.").text).toBe("No, keep line 1 as it is: [Todo 1: Sign in on the phone](/m/x2/todo#1)" + why);
  expect(says("x2", out, false, 1, "Say it shorter.").text).toBe("No, keep line 3 as it is: [Todo 1: Sign in on the phone](/m/x2/todo#1)" + why);
  expect(says("x2", add, false, 1, "Say it shorter.").text).toBe("No, don't add this line to [Todo 1: Sign in on the phone](/m/x2/todo#1): Back closes it." + why);
  expect(texts("x2")).toEqual(LINES.map((l, k) => k + 1 + " " + l));
  expect(approved("x2").asks).toEqual([]);
});

test("what the user writes alone answers nothing: the mon is told so, the spec and its asks stay, and a yes, a no or more words can follow", () => {
  const [change, out, add] = asks_three("x3");
  const no_yes = "\nThis is neither a yes nor a no: nothing in the spec changes, and your ask still waits for my answer. My words: Does it turn?";
  setSystemTime(new Date("2026-03-01T10:00:00Z"));
  expect(says("x3", change, undefined, 1, "Does it turn?\n").text).toBe("About line 1 of [Todo 1: Sign in on the phone](/m/x3/todo#1), which you ask to change to: Open fills the window." + no_yes);
  expect(says("x3", out, undefined, 1, "Does it turn?").text).toBe("About line 3 of [Todo 1: Sign in on the phone](/m/x3/todo#1), which you ask to take out" + no_yes);
  expect(says("x3", add, undefined, 1, "Does it turn?").text).toBe("About the line you ask to add to [Todo 1: Sign in on the phone](/m/x3/todo#1): Back closes it." + no_yes);
  expect(texts("x3")).toEqual(LINES.map((l, k) => k + 1 + " " + l));
  expect(approved("x3")).toMatchObject({ past: [], asks: [change, out, add].map((id) => ({ id, alone: { words: "Does it turn?", at: Date.parse("2026-03-01T10:00:00Z") } })) });
  expect(item("x3")?.state).toBe("waiting");

  setSystemTime(new Date("2026-03-01T12:00:00Z"));
  says("x3", change, undefined, 1, "And on a tablet?");
  setSystemTime();
  expect(approved("x3").asks.map((a) => a.alone?.words)).toEqual(["And on a tablet?", "Does it turn?", "Does it turn?"]);
  expect(approved("x3").asks[0].alone?.at).toBe(Date.parse("2026-03-01T12:00:00Z"));
  expect(says("x3", change, true).fail).toBe(false);
  expect(says("x3", out, false).fail).toBe(false);
  expect(texts("x3")[0]).toBe("1 Open fills the window.");
});

test("words are refused with nothing in them, over 4000 characters, to an ask asked anew with other wording, and alone to a spec not approved yet", () => {
  agreed("x4");
  const ask = (text: string) => {
    calls("x4", { action: "update", items: [{ id: 1, asks: [{ line: 1, text, why: "Clearer." }] }] });
    return approved("x4").asks[0].id;
  };
  const old = ask("Open fills the window.");
  expect(says("x4", old, undefined, 1, " \n").text).toBe("Say yes or no, or write something.");
  expect(says("x4", old, true, 1, "x".repeat(4001)).text).toBe("What you write has at most 4000 characters.");
  expect(says("x4", old, undefined, 1, "x".repeat(4000)).fail).toBe(false);
  ask("Open fills the glass.");
  for (const yes of [true, false, undefined]) {
    expect(says("x4", old, yes, 1, "Fine.").text).toBe("This change isn't asked for any more.");
  }
  expect(texts("x4")[0]).toBe("1 " + LINES[0]);
  expect(approved("x4").asks).toHaveLength(1);
  expect(approved("x4").asks[0]).not.toHaveProperty("alone");

  calls("x5", { action: "add", items: [{ text: "Sign in", spec: feature(LINES) }] });
  expect(says("x5", waits("x5"), undefined, 1, "Fine.").fail).toBe(true);
  expect(item("x5")?.spec?.$).toBe("asked");
});

test("a change asked for on an item that is done brings it back, waiting on the user", () => {
  agreed("c3");
  calls("c3", { action: "update", items: [{ id: 1, state: "done" }] });
  calls("c3", { action: "update", items: [{ id: 1, asks: [{ line: 1, text: "Open works.", why: "Shorter." }] }] });
  expect(item("c3")?.state).toBe("waiting");
  change("c3", { action: "update", items: [{ id: 1, state: "done" }] }, "user");
  expect(item("c3")?.state).toBe("done");
});

test("what a spec, a change, a result or a file lacks is said, and nothing changes", () => {
  calls("e1", { action: "add", items: [{ text: "Sign in" }] });
  const on = (what: object) => refused("e1", { action: "update", items: [{ id: 1, ...what }] });
  expect(on({ spec: feature(Array.from({ length: 61 }, (_, k) => "Line " + k)) })).toBe("A spec has 1 to 60 lines.");
  expect(on({ spec: feature(["One.", " "]) })).toBe("A spec's line needs its text.");
  expect(on({ spec: feature(["x".repeat(501)]) })).toBe("A spec's line has at most 500 characters.");
  expect(on({ asks: [{ line: 1, text: "x", why: "y" }] })).toBe("This item has no spec: give it one with spec.");
  expect(on({ files: [{ name: "a.md", url: "https://example.com/a.md" }] })).toBe("A file's url is its /media/ link in the media store: https://example.com/a.md isn't there.");
  calls("e1", { action: "update", items: [{ id: 1, spec: feature(LINES) }] });
  expect(on({ results: [{ line: 1, result: "done", proof: "It did." }] })).toBe("This spec waits for the user's yes: until then change it with spec, and record results after it.");
  says("e1", waits("e1"), true);
  expect(on({ results: [{ line: 1, result: "done", proof: " " }] })).toBe("A result needs its proof in words, at most 1000 characters.");
  expect(on({ results: [{ line: 9, result: "done", proof: "It did." }] })).toBe("The spec has no line 9.");
  expect(on({ results: [{ line: 1, result: "done", proof: "It did.", picture: "/media/ki/0123456789abcdef.png" }] })).toBe("A result's picture is the /media/ link of an image in the media store.");
  expect(on({ asks: [{ line: 1, why: "y" }] })).toBe("A change to a line needs its new text, or null to take the line out.");
  expect(on({ asks: [{ line: 1, text: "x", why: "" }] })).toBe("A change to a line says why, in at most 500 characters.");
  expect(on({ asks: [{ line: 1, text: LINES[0], why: "y" }] })).toBe("Line 1 already says that.");
  expect(on({ asks: [1, 1].map((line) => ({ line, text: "x", why: "y" })) })).toBe("Line 1 is asked for twice.");
  expect(on({ asks: ["y", "z"].map((why) => ({ part: "Design", text: "Back closes it.", why })) })).toBe("The same new line is asked for twice.");
  expect(on({ asks: [1, 2, 3].map((line) => ({ line, text: null, why: "y" })) })).toBe("The part How it works keeps at least one line.");
});

function told_next(whose: string, body: object): string {
  const was = items(whose);
  expect(calls(whose, body).fail).toBe(false);
  return next_said(whose, was, items(whose));
}

const CARD = "\nThe user reads and approves on the item's page. Lead them there with its card: this link on a line of its own in your message. A yes in the chat approves nothing, so point them to the card then.\n";

test("a mon that asks for a yes is told the link that is the item's card, once for each thing asked, and nothing when it asks for none", () => {
  expect(told_next("n1", { action: "add", items: [{ text: "Buy bread" }] })).toBe("");
  expect(told_next("n1", { action: "add", items: [{ text: "Sign in **fast**", spec: feature(LINES) }, { text: "Sign out", spec: feature(LINES) }] })).toBe(CARD + "[Todo 2: Sign in fast](/m/n1/todo/2)\n[Todo 3: Sign out](/m/n1/todo/3)");
  expect(told_next("n1", { action: "update", items: [{ id: 2, topic: "door" }] })).toBe("");
  says("n1", waits("n1", 2), true, 2);
  const asks = [{ line: 1, text: "Open fills the window.", why: "Tablets." }];
  expect(told_next("n1", { action: "update", items: [{ id: 2, asks }] })).toBe(CARD + "[Todo 2: Sign in fast](/m/n1/todo/2)");
  expect(told_next("n1", { action: "update", items: [{ id: 2, asks }] })).toBe("");
  expect(told_next("n1", { action: "update", items: [{ id: 2, asks: [] }] })).toBe("");
});

test("a mon that sets an approved spec done is told which lines nobody checked, and that one who didn't build it checks them", () => {
  agreed("n2");
  calls("n2", { action: "update", items: [{ id: 1, results: [{ line: 2, result: "done", proof: "It did." }] }] });
  expect(told_next("n2", { action: "update", items: [{ id: 1, state: "done" }] })).toBe("\nNot checked yet in the spec of item 1: line 1, 3. Have a submon that didn't build it check them, and record what it finds with results.");
  expect(told_next("n2", { action: "update", items: [{ id: 1, topic: "door" }] })).toBe("");
  calls("n2", { action: "update", items: [{ id: 1, state: "doing", results: [1, 3].map((line) => ({ line, result: "done", proof: "It did." })) }] });
  expect(told_next("n2", { action: "update", items: [{ id: 1, state: "done" }] })).toBe("");
});
