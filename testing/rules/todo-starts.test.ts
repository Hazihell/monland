import { expect, test } from "bun:test";
import { FRESH, formats_of } from "../../addons/todo/format.ts";
import type { Item, Stage } from "../../addons/todo/item.ts";
import type { By, List } from "../../addons/todo/list.ts";
import { brief, label_of, taken, working, type Wanted } from "../../addons/todo/starts.ts";
import { lasted } from "../../addons/todo/dates.ts";
import { at_work, begins, by_lead, shown_of, step_of, type Work } from "../../addons/todo/work.ts";

const MON: By = { who: "mon", now: 100, stored: () => false, when: "every", formats: formats_of(FRESH, "ann") };

const item = (id: number, stage: Stage, more: Partial<Item> = {}): Item => ({ id, text: "Task " + id, topic: null, stage, ...more });

const LIST: List = {
  next: 8,
  items: [
    item(1, { state: "open" }),
    item(2, { state: "doing", since: 5 }),
    item(3, { state: "check", since: 6 }),
    item(4, { state: "done", closed: { by: "user", at: 7 } }),
    item(5, { state: "done", closed: { by: "mon", at: 7 } }),
    item(6, { state: "done", closed: { before: 7 } }),
    item(7, { state: "open" }, { needs: { since: 3 } }),
  ],
};

const go = (given: Wanted["given"], own: number | null = null) => taken(LIST, [{ name: "bo", given }], own, MON);
const why = (given: Wanted["given"], own: number | null = null): string => {
  try {
    return "taken: " + go(given, own).all[0].task;
  } catch (err) {
    return (err as Error).message;
  }
};

test("a submon goes on the task its mon names by number, or by the title of one that isn't done", () => {
  for (const [on, task] of [[1, 1], [2, 2], [3, 3], [5, 5], [7, 7], ["2", 2], ["#2", 2], [" task  2 ", 2]] as const) {
    expect(go({ on, as: "Review" })).toEqual({ list: LIST, all: [{ task, role: "Review" }] });
  }
});

test("a title of its own makes the task, and two submons given the same one share it", () => {
  const { list, all } = taken(LIST, [{ name: "a", given: { on: "Refunds  by hand", as: "Builder" } }, { name: "b", given: { on: "refunds by hand", as: "Review" } }, { name: "c", given: { on: "Task 4", as: "Fix" } }], null, MON);
  expect(all).toEqual([{ task: 8, role: "Builder" }, { task: 8, role: "Review" }, { task: 9, role: "Fix" }]);
  expect(list.items.slice(7)).toEqual([{ id: 8, text: "Refunds by hand", topic: null, stage: { state: "open" } }, { id: 9, text: "Task 4", topic: null, stage: { state: "open" } }]);
  expect(list.next).toBe(10);
});

test("the title a start gives has a title's length, and a task from before is named by the sentence that stands for its title", () => {
  expect(why({ on: "Refunds " + "a".repeat(73), as: "Review" })).toStartWith("A title is one line of at most 80 characters");
  const long = "Refunds by hand. " + "They take a day each. ".repeat(5).trim();
  const list: List = { next: 2, items: [item(1, { state: "open" }, { text: long })] };
  expect(taken(list, [{ name: "a", given: { on: "refunds by hand.", as: "Fix" } }], null, MON)).toEqual({ list, all: [{ task: 1, role: "Fix" }] });
  expect(label_of(list.items[0])).toBe("Refunds by hand.");
  expect(brief(list.items[0], "Fix")).toBe("You work on task 1 of your mon's todo list: " + long + "\nYour part: Fix.");
});

test("a start that names no task, one that isn't there or one the user closed is refused with what to do", () => {
  const HOW = "say which task, as todo: {on: 94 or a title, as: \"Review\"}.";
  expect(why(undefined)).toBe(HOW);
  expect(why({ as: "Review" })).toBe(HOW);
  expect(why({ on: 40, as: "Review" })).toBe("there is no task 40 in the list. Give the number of one that is, or a title for a new one.");
  expect(why({ on: 4, as: "Review" })).toBe("the user closed 4. Give a title for a new task.");
  expect(why({ on: 6, as: "Review" })).toBe("the user closed 6. Give a title for a new task.");
  expect(why({ on: 1, as: "A review of every line that the builder wrote" })).toBe("as is its part in a word or two, such as Review.");
});

test("a lead's submon goes on the lead's task unless it names another, and on none the user closed", () => {
  expect(why({ as: "Fix" }, 2)).toBe("taken: 2");
  expect(why({ on: 1, as: "Fix" }, 2)).toBe("taken: 1");
  expect(why({ as: "Fix" }, 4)).toBe("the user closed 4. Give a title for a new task.");
});

test("what becomes of a task as a submon starts on it, or is started again by a message", () => {
  const after = (id: number, again: boolean) => LIST.items.filter((i) => i.id === id).map((i) => working(i, again, 50))[0];
  const doing = { state: "doing", since: 50 };
  expect([1, 2, 3, 4, 5, 6].map((id) => after(id, false).stage)).toEqual([doing, { state: "doing", since: 5 }, doing, { state: "done", closed: { by: "user", at: 7 } }, doing, { state: "done", closed: { before: 7 } }] as Stage[]);
  expect([1, 2, 3, 4, 5].map((id) => after(id, true).stage)).toEqual([doing, { state: "doing", since: 5 }, { state: "check", since: 6 }, { state: "done", closed: { by: "user", at: 7 } }, { state: "done", closed: { by: "mon", at: 7 } }] as Stage[]);
  expect(after(7, false)).toEqual({ ...LIST.items[6], stage: doing } as Item);
});

test("a submon is told its task, its part and the approved lines, and nothing of a spec that waits for its yes or of what was found", () => {
  const lines = [{ n: 1, text: "It opens.", part: 0, result: { is: "missing", proof: "It didn't.", at: 4 } as const }, { n: 3, text: "It closes.", part: 0 }];
  const format = { id: "f", name: "Plan", parts: [{ name: "Goal", says: "", picture: false, pictures: [{ name: "Home", url: "/media/00000000000000a1.png" }] }, { name: "Risks", says: "", picture: false, none: "There are none." }] };
  const spec = { lines, format, not: "speed", builder: "Mind the door." };
  expect(brief(item(1, { state: "open" }, { spec: { $: "approved", at: 1, past: [], asks: [{ id: "a", since: 2, why: "Shorter.", n: 1, now: "Opens." }], ...spec } }), "Review")).toBe([
    "You work on task 1 of your mon's todo list: Task 1", "Your part: Review.",
    "Its spec, approved by the user, as line|text:", "Goal:", "picture: Home /media/00000000000000a1.png", "1|It opens.", "3|It closes.", "Risks:", "doesn't apply: There are none.", "not part of it: speed", "for the builder:\nMind the door.",
  ].join("\n"));
  expect(brief(item(1, { state: "open" }, { spec: { $: "asked", id: "s", since: 1, ...spec } }), "Fix")).toBe("You work on task 1 of your mon's todo list: Task 1\nYour part: Fix.");
});

const work = (submon: string, status: Work["status"], since: number, from = 1): Work => ({ submon, name: submon, role: "Fix", status, from, since, spent: 0 });

test("who a task's row tells of: those at work, else the one that failed last, unless one was started since", () => {
  const names = (...all: Work[]) => at_work(all).map((w) => w.submon);
  expect(names(work("a", "failed", 9), work("b", "running", 2), work("c", "running", 3))).toEqual(["b", "c"]);
  expect(names(work("a", "done", 2), work("b", "failed", 3))).toEqual(["b"]);
  expect(names(work("a", "failed", 2), work("b", "done", 3))).toEqual(["a"]);
  expect(names(work("a", "failed", 2), work("b", "done", 5, 3))).toEqual([]);
  expect(names(work("a", "failed", 2), { ...work("b", "done", 5), again: 3 })).toEqual([]);
  expect(names(work("a", "failed", 2), work("b", "failed", 4))).toEqual(["b"]);
  expect(names()).toEqual([]);
});

test("a report's first words are its first sentence, past headings and rules", () => {
  expect(begins("# Review\n\n---\n**Two faults.** The mail keeps the old price.\nMore")).toBe("**Two faults.** The mail keeps the old price.");
  expect(begins("Version 2.1 works. All of it.")).toBe("Version 2.1 works.");
  expect(begins("- all done\n- twice")).toBe("all done");
  expect(begins("1. The dates are wrong. The mail too.\n2. More")).toBe("The dates are wrong.");
  expect(begins("See e.g. the mail. It is old.")).toBe("See e.g. the mail.");
  expect(begins("**Fixed. All of it works.**")).toBe("**Fixed. All of it works.**");
  expect(begins("\n```\n")).toBeUndefined();
});

test("where a submon is in its own steps", () => {
  const steps = (...states: Array<"open" | "doing" | "done">) => states.map((state, k) => item(k + 1, state === "done" ? { state, closed: { by: "mon", at: 1 } } : { state }));
  expect(step_of(steps("done", "open", "doing", "open"))).toBe("Step 2 of 4: Task 3");
  expect(step_of(steps("done", "open"))).toBe("Step 2 of 2: Task 2");
  expect(step_of(steps("done", "done"))).toBe("All 2 steps done");
  expect(step_of([])).toBeUndefined();
});

test("a lead's submons stand under it, in the order they began, and one whose lead isn't on the task stands alone", () => {
  const on = (submon: string, under?: string): Work => ({ submon, name: submon, role: "Fix", status: "done", from: 1, since: 2, spent: 1, ...(under === undefined ? {} : { under }) });
  expect(by_lead([on("lead"), on("alone"), on("a", "lead"), on("lost", "gone"), on("b", "lead")]).map((w) => [w.submon, w.under])).toEqual([["lead", undefined], ["a", "lead"], ["b", "lead"], ["alone", undefined], ["lost", undefined]]);
});

test("of more than five submons the older ones are counted, but one that runs is always shown", () => {
  const all = (n: number, runs: number) => Array.from({ length: n }, (_, k): Work => ({ submon: "s" + (k + 1), name: "s", role: "Fix", status: k + 1 === runs ? "running" : "done", from: k, since: k, spent: 1 }));
  expect(shown_of(all(5, 0)).earlier).toBe(0);
  const { earlier, shown } = shown_of(all(9, 2));
  expect([earlier, shown.map((w) => w.submon)]).toEqual([3, ["s2", "s5", "s6", "s7", "s8", "s9"]]);
});

test("a lead is never counted away from its submons, nor is the latest one that ended", () => {
  const on = (submon: string, since: number, under?: string): Work => ({ submon, name: submon, role: "Fix", status: "done", from: since, since, spent: 1, ...(under === undefined ? {} : { under }) });
  const names = (rows: Work[]) => shown_of(rows).shown.map((w) => w.submon);
  expect(names([on("lead", 1), ...[2, 3, 4, 5, 6, 7].map((k) => on("s" + k, k, "lead"))])).toEqual(["lead", "s3", "s4", "s5", "s6", "s7"]);
  expect(names([on("lead", 1), on("late", 9, "lead"), ...[2, 3, 4, 5, 6].map((k) => on("s" + k, k))])).toEqual(["lead", "late", "s3", "s4", "s5", "s6"]);
});

test("how long a submon worked is told in hours and minutes", () => {
  expect([20e3, 12 * 60e3, 100 * 60e3, 120 * 60e3].map(lasted)).toEqual(["< 1 min", "12 min", "1 h 40 min", "2 h"]);
});
