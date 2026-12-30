import { expect, test } from "bun:test";
import { not_right } from "../../addons/todo/check.ts";
import { formats_of, FRESH } from "../../addons/todo/format.ts";
import { changed, item_said, named, told, waits_of, works_of, type Args, type List } from "../../addons/todo/list.ts";
import type { Work } from "../../addons/todo/work.ts";

const PICTURE = "/media/00000000000000a1.png";
const CHECK = { changed: "Guests change the dates.", where: "Open any booking." };

// one mon's list, on which a submon changed code for the items 7 to 9
class Tasks {
  list: List = { items: [], next: 1 };

  by(who: "mon" | "user", now: number, body: Args): this {
    this.list = changed(this.list, body, { who, now, stored: (url) => url === PICTURE, when: "every", formats: formats_of(FRESH, "ann"), coded: (id) => id >= 7 });
    return this;
  }

  set(who: "mon" | "user", now: number, x: object): this {
    return this.by(who, now, { action: "update", items: [{ id: 1, ...x }] });
  }

  wrong(why: string, now: number, request?: string): this {
    this.list = { ...this.list, items: this.list.items.map((i) => (i.id === 1 ? not_right(i, why, now, request) : i)) };
    return this;
  }

  get first() {
    return told(this.list.items)[0];
  }

  get waits() {
    return waits_of(told(this.list.items));
  }
}

const one = () => new Tasks().by("mon", 1, { action: "add", items: [{ text: "Change a booking", state: "doing" }] });
const released = () => one().set("mon", 100, { state: "check", check: CHECK });

test("a released task waits to be checked with what changed, where to look and what wasn't tested, that last only if something wasn't", () => {
  const card = { key: "1", text: "Change a booking", mark: "#1", since: 100, name: "Todo 1", path: "/1", check: true, done: "done", undone: "undone", answered: "not_right" };
  expect(released().waits).toEqual([{ ...card, note: "Guests change the dates.\n\nOpen any booking." }]);
  const look = { name: "Open a booking", url: "https://example.com/booking" };
  expect(one().set("mon", 100, { state: "check", check: { ...CHECK, look, untested: "Paid in cash." } }).waits[0]).toMatchObject({ look, note: "Guests change the dates.\n\n**Not tested.** Paid in cash." });
});

test.each([
  ["without saying what changed", undefined, "To set it check, say in check what changed"],
  ["with nothing changed", { changed: " ", where: "Here." }, "To set it check, say in check what changed"],
  ["without where to look", { changed: "The dates." }, "To set it check, say in check what changed"],
  ["with more than fits a card", { ...CHECK, changed: "a".repeat(801) }, "changed has at most 800 characters"],
  ["with a link that isn't one", { changed: "The dates.", look: { name: "Look", url: "javascript:alert(1)" } }, "look has a name"],
  ["with a link to another site written as a page of the app's", { changed: "The dates.", look: { name: "Look", url: "//example.com" } }, "look has a name"],
  ["with a picture that isn't there", { ...CHECK, pictures: [{ name: "Now", url: "/media/00000000000000b2.png" }] }, "pictures are at most 6"],
])("a mon can't set a task to check %s", (_, check, says) => {
  const tasks = one();
  expect(() => tasks.set("mon", 100, { state: "check", ...(check === undefined ? {} : { check }) })).toThrow(says);
  expect(tasks.first.state).toBe("doing");
});

test("work that went through To check is closed by the user alone, also once it is worked on again", () => {
  const closes = "Only the user closes what went through To check";
  expect(() => released().set("mon", 200, { state: "done" })).toThrow(closes);
  expect(() => released().wrong("The price is old.", 200).set("mon", 300, { state: "done", why: "Fixed." })).toThrow(closes);
  expect(released().set("user", 200, { state: "done" }).first).toMatchObject({ state: "done", closed: { by: "user", at: 200, since: 100 } });
});

test("a mon removes neither what went through To check nor work with changed code, the user removes both", () => {
  const gone = (who: "mon" | "user", id: number) => released().by("mon", 100, { action: "add", items: ["b", "c", "d", "e", "f", "g"].map((text) => ({ text })) }).by(who, 200, { action: "remove", ids: [id] }).list.items.map((i) => i.id);
  expect(() => gone("mon", 1)).toThrow("Item 1 went through To check, so only the user closes or removes it.");
  expect(() => gone("mon", 7)).toThrow("A submon changed code for 7");
  expect([gone("mon", 2), gone("user", 1), gone("user", 7)]).toEqual([[1, 3, 4, 5, 6, 7], [2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6]]);
});

test("the user's reason stands whole on the card, however long", () => {
  const why = "It is old. ".repeat(360).trim();
  expect(released().wrong(why, 200).set("mon", 300, { state: "check", check: CHECK }).waits[0].note).toBe("**You said.** " + why + "\n\nGuests change the dates.\n\nOpen any booking.");
});

test("a Done taken back is to check again, since when it was", () => {
  expect(released().set("user", 200, { state: "done" }).set("user", 300, { state: "open" }).first).toMatchObject({ state: "check", since: 100, check: CHECK });
});

test("what the user closed isn't opened again by its mon", () => {
  for (const state of ["open", "doing", "waiting", "check"]) {
    expect(() => released().set("user", 200, { state: "done" }).set("mon", 300, { state, check: CHECK })).toThrow(state === "check" ? "The user closed 1" : /The user closed 1|check is for an item set check/);
  }
});

test("a Not right puts the task back to work with the user's words, which stand on top once it is to check again", () => {
  const tasks = released().wrong("  Show the price before. ", 200);
  expect(tasks.first).toMatchObject({ state: "doing", since: 200, said: [{ why: "Show the price before.", at: 200 }] });
  expect(tasks.waits).toEqual([]);
  tasks.set("mon", 300, { state: "check", check: { ...CHECK, changed: "The price stands above." } });
  expect(tasks.waits[0].note).toBe("**You said.** Show the price before.\n\nThe price stands above.\n\nOpen any booking.");
});

test("a Not right can come late, for a task that is done, and says nothing twice when it is sent again", () => {
  const tasks = released().set("user", 200, { state: "done" }).wrong("It is gone again.", 300, "r1");
  expect(tasks.first.state).toBe("doing");
  tasks.set("mon", 400, { state: "check", check: CHECK }).wrong("It is gone again.", 500, "r1");
  expect(tasks.first).toMatchObject({ state: "check", said: [{ why: "It is gone again.", at: 300 }] });
});

test("a Not right needs its reason, and a task that is there to check", () => {
  expect(() => released().wrong(" ", 200)).toThrow("Say what isn't right, in at most 4000 characters.");
  expect(() => one().wrong("Old.", 200)).toThrow("being worked on again");
});

test("a question about a task to check waits on the user first, and it is to check again after the answer", () => {
  const tasks = released().set("mon", 200, { state: "waiting", need: "Which card?" });
  expect(tasks.waits).toMatchObject([{ asks: "Which card?" }]);
  expect(tasks.set("mon", 300, { state: "check", check: CHECK }).waits).toMatchObject([{ check: true, since: 100 }]);
});

test("a mon closes what has nothing to see, and says why when a submon changed code for it", () => {
  expect(one().set("mon", 200, { state: "done" }).first.state).toBe("done");
  const tasks = new Tasks();
  tasks.list = { items: [], next: 7 };
  tasks.by("mon", 1, { action: "add", items: [{ text: "Tidy the tests" }] });
  const close = (more: object) => tasks.by("mon", 200, { action: "update", items: [{ id: 7, state: "done", ...more }] });
  expect(() => close({})).toThrow("say in why, in one line, why there is nothing for the user to check");
  close({ why: "Only tests changed." });
  expect(tasks.first).toMatchObject({ state: "done", closed: { by: "mon", at: 200, why: "Only tests changed." } });
  expect(item_said(named(told(tasks.list.items), 7))).toContain("Only tests changed.");
});

test("a hundred tasks wait to be checked at most, set so or added so, and leave room for as many open ones", () => {
  const some = (n: number, x: object = {}) => ({ action: "add" as const, items: Array.from({ length: n }, () => ({ text: "Task", ...x })) });
  const full = () => new Tasks().by("mon", 1, some(100, { state: "check", check: CHECK })).by("mon", 1, some(100));
  expect(full().list.items).toHaveLength(200);
  const says = "The user has 100 items to check, and 100 is the most";
  expect(() => full().by("mon", 2, some(1, { state: "check", check: CHECK }))).toThrow("The list keeps at most 100 items");
  expect(() => new Tasks().by("mon", 1, some(100, { state: "check", check: CHECK })).by("mon", 2, some(1, { state: "check", check: CHECK }))).toThrow(says);
  expect(() => full().by("mon", 2, { action: "update", items: [{ id: 101, state: "check", check: CHECK }] })).toThrow(says);
});

test("a reason is only for setting a task done", () => {
  expect(() => one().set("mon", 100, { why: "Only research." })).toThrow("why goes with setting an item done.");
  expect(() => one().set("mon", 100, { state: "done" }).set("mon", 200, { state: "done", why: "Only research." })).toThrow("why goes with setting an item done.");
});

test("what is worked on tells who works on it and since when, what failed, or no one", () => {
  const tasks = new Tasks().by("mon", 1, { action: "add", items: [{ text: "Bookings", state: "doing" }, { text: "Search", state: "doing" }, { text: "Bank", state: "doing" }, { text: "Later" }] });
  const run = (submon: string, role: string, since: number, status: Work["status"]): Work => ({ submon, name: submon, role, status, from: since, since, spent: 0 });
  const works = new Map([[1, [run("s1", "Builder", 10, "done"), run("s2", "Review", 20, "running")]], [2, [run("s3", "Builder", 30, "failed")]]]);
  expect(works_of(told(tasks.list.items, { works })).map(({ text, by }) => ({ text, by }))).toEqual([
    { text: "Bookings", by: [{ text: "Review", submon: "s2", at: 20 }] },
    { text: "Search", by: [{ text: "Builder", submon: "s3", at: 30, failed: true }] },
    { text: "Bank", by: [] },
  ]);
});
