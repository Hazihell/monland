import { expect, test } from "bun:test";
import { formats_of, FRESH } from "../../addons/todo/format.ts";
import type { Item } from "../../addons/todo/item.ts";
import { changed, heard, list_said, told, unheard, type Args, type List } from "../../addons/todo/list.ts";
import { brief } from "../../addons/todo/starts.ts";
import { each_once, offered, type Topic } from "../../addons/todo/topics.ts";
import { meanwhile, rewritten, typed_over, words_of } from "../../addons/todo/written.ts";

const LONG = "Refund mails go out in Dutch only, also to guests who booked in English. Send them in the language of the booking.";

const by = (who: "mon" | "user", topics: string[] = []) => ({ who, now: 5, stored: () => false, when: "every" as const, formats: formats_of(FRESH, "ann"), topics });
const change = (list: List, who: "mon" | "user", body: object, topics?: string[]) => changed(list, body as Args, by(who, topics));
const none: List = { items: [], next: 1 };
const one = (item: Partial<Item>): List => ({ items: [{ id: 1, text: "Refund mails", topic: null, stage: { state: "open" }, ...item }], next: 2 });

test("a title over 80 characters is refused to the user as to the mon, never cut", () => {
  expect(() => change(none, "user", { action: "add", items: [{ text: LONG }] })).toThrow("A title has at most 80 characters: the rest goes in Details.");
  expect(() => change(none, "mon", { action: "add", items: [{ text: LONG }] })).toThrow("at most 80 characters");
  expect(change(none, "user", { action: "add", items: [{ text: "Refund mails", note: LONG }] }).items).toMatchObject([{ text: "Refund mails", note: LONG }]);
});

test("a task with a long title from before takes any other change, by the user and by its mon", () => {
  const long = one({ text: LONG });
  expect(change(long, "user", { action: "update", items: [{ id: 1, topic: "Mails" }] }).items[0]).toMatchObject({ text: LONG, topic: "Mails" });
  expect(change(long, "mon", { action: "update", items: [{ id: 1, state: "doing", note: "Two mails." }] }).items[0]).toMatchObject({ text: LONG, note: "Two mails." });
});

test("the user's title for a long text from before leaves the details as they wrote them", () => {
  const item = change(one({ text: LONG }), "user", { action: "update", items: [{ id: 1, text: "Refund mails go out in Dutch only.", note: "In the language of the booking." }] }).items[0];
  expect(item).toMatchObject({ text: "Refund mails go out in Dutch only.", note: "In the language of the booking." });
});

test("a topic typed with other capitals or spaces is the one the list or its history has, from the form and from the tool, also within one call", () => {
  for (const who of ["user", "mon"] as const) {
    const made = change(none, who, { action: "add", items: [{ text: "One", topic: " booking  APP" }, { text: "Two", topic: "Garden" }, { text: "Three", topic: "garden" }] }, ["Booking app", "Office"]);
    expect(made.items.map((i) => i.topic)).toEqual(["Booking app", "Garden", "Garden"]);
    expect(change(made, who, { action: "update", items: [{ id: 2, topic: "OFFICE" }] }, ["Booking app", "Office", "Garden"]).items[1].topic).toBe("Office");
  }
});

const TOPICS: Topic[] = [{ name: "Booking app" }, { name: "Office" }, { name: "Website" }, { name: "Post office", past: true }, { name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }];

test("the topics of the list are offered, the last used first, six at most, and typing narrows them, with the history's too and one to make", () => {
  expect(offered("", TOPICS)).toEqual({ shown: ["Booking app", "Office", "Website", "A", "B", "C"], fresh: null });
  expect(offered(" off", TOPICS)).toEqual({ shown: ["Office", "Post office"], fresh: "off" });
  expect(offered("office", TOPICS)).toEqual({ shown: ["Booking app", "Office", "Website", "A", "B", "C"], fresh: null });
  expect(offered("D", TOPICS)).toEqual({ shown: ["D", "Booking app", "Office", "Website", "A", "B"], fresh: null });
  expect(offered("Garden", TOPICS)).toEqual({ shown: [], fresh: "Garden" });
  expect(offered("o", Array.from({ length: 9 }, (_, k) => ({ name: "Topic " + k }))).shown).toHaveLength(5);
});

test("a topic spelled in two ways is one, as it was last used, and past only when no task of the list has it", () => {
  expect(each_once([{ name: "Office" }, { name: "Garden", past: true }, { name: "OFFICE", past: true }, { name: "garden" }, { name: "Boats", past: true }, { name: "boats", past: true }])).toEqual([{ name: "Office" }, { name: "Garden" }, { name: "Boats", past: true }]);
});

test("a long title from before stands in the form's details, whole and once, for the user to title it", () => {
  const shown = (item: Partial<Item>) => words_of(told(one(item).items)[0]);
  expect(shown({ text: "Refund mails", note: "In two languages.", topic: "Mails" })).toEqual({ text: "Refund mails", note: "In two languages.", topic: "Mails" });
  expect(shown({ text: LONG.replaceAll(".", ","), note: "Two mails." })).toEqual({ text: "", note: LONG.replaceAll(".", ",") + "\n\nTwo mails.", topic: "" });
  expect(shown({ text: LONG, needs: { since: 1 } })).toEqual({ text: "", note: LONG, topic: "" });
});

test("only what the user rewrote is sent, and only what its mon changed of that since stands against it", () => {
  const was = { text: "Refund mails", note: "In two languages.", topic: "Mails" };
  const wrote = rewritten(was, { text: "Refund mails ", note: "In three languages.", topic: "" });
  expect(wrote).toEqual({ note: "In three languages.", topic: "" });
  const left = [{ ...was, note: "In three languages.", topic: "" }];
  expect(meanwhile(was, wrote, { ...was, text: "Refunds" }, left)).toEqual({});
  expect(meanwhile(was, wrote, { ...was, note: "In English." }, left)).toEqual({ note: "In English." });
  expect(meanwhile(was, wrote, { ...was, note: "In three languages." }, left)).toEqual({});
});

test("a mon that writes over words of the user's it hasn't read is given them first, once", () => {
  const written = change(one({ note: "In two languages." }), "user", { action: "update", items: [{ id: 1, note: "In three languages." }] }).items;
  const over = [{ id: 1, note: "In English." }];
  expect(unheard(written, over)?.text).toContain("The user wrote the details of 1, and you haven't read it yet:\nIn three languages.");
  expect(unheard(written, [{ id: 1, topic: "Mails" }])).toBeNull();
  expect(unheard(heard(written, 1), over)).toBeNull();
  const again = change({ items: heard(written, 1), next: 2 }, "mon", { action: "update", items: over }).items;
  expect(again[0].note).toBe("In English.");
  expect(unheard(again, [{ id: 1, note: "" }])).toBeNull();
});

test("a mon is given only the words it writes over, and the rest of the user's still count as unread", () => {
  const list = change(one({}), "user", { action: "update", items: [{ id: 1, text: "Refund mails in English", note: "Not to guests of last year." }] }).items;
  const first = unheard(list, [{ id: 1, text: "Refunds" }]);
  expect(first?.text).toContain("Refund mails in English");
  expect(first?.text).not.toContain("Not to guests of last year.");
  expect(unheard(first?.items ?? [], [{ id: 1, text: "Refunds" }])).toBeNull();
  expect(unheard(first?.items ?? [], [{ id: 1, note: "All guests." }])?.text).toContain("Not to guests of last year.");
});

test("a mon sees in its list where the user wrote details it hasn't read, and who works on a task gets them", () => {
  const { items } = change(one({}), "user", { action: "update", items: [{ id: 1, note: "Only for guests of 2026." }] });
  expect(list_said(told(items), true)).toEndWith("\n1|open|Refund mails (new details from the user)");
  expect(list_said(told(heard(items, 1)), true)).toEndWith("\n1|open|Refund mails");
  expect(list_said(told(change({ items, next: 2 }, "user", { action: "update", items: [{ id: 1, note: "" }] }).items), true)).toEndWith("\n1|open|Refund mails");
  expect(brief(items[0], "Builder")).toBe("You work on task 1 of your mon's todo list: Refund mails\nIts details: Only for guests of 2026.\nYour part: Builder.");
});

test("what the user types on during a save starts from what they saw: a title the mon changed meanwhile isn't theirs to write over", () => {
  const was = { text: "Refund mails", note: "In two languages.", topic: "" };
  const now = { ...was, note: "In three languages." };
  const stands = { text: "Refund mails by Friday", note: "In three languages.", topic: "Mails" };
  const wrote = { note: "In three languages." };
  const typed = typed_over(now, { was, now: { ...now, text: "Refund mails to guests" } }, { stands, wrote });
  expect(typed).toEqual({ now: { text: "Refund mails to guests", note: "In three languages.", topic: "Mails" }, was: { text: "Refund mails", note: "In three languages.", topic: "Mails" } });
  expect(meanwhile(typed.was, rewritten(typed.was, typed.now), stands, [typed.now])).toEqual({ text: "Refund mails by Friday" });
  expect(typed_over(now, { was, now: { ...now, note: "In three languages. And Frisian." } }, { stands, wrote })).toEqual({ now: { ...stands, note: "In three languages. And Frisian." }, was: stands });
});
