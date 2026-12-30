import { expect, test } from "bun:test";
import { found_in, lit, looked_at, terms_of, words_of, type Looked, type Past } from "../../addons/todo/history.ts";
import type { Item } from "../../addons/todo/item.ts";

const TASK: Item = {
  id: 7, text: "Guests cancel a stay", topic: "Booking", stage: { state: "done", closed: { by: "user", at: 5 } },
  note: "The owner gets a mail. Café refunds go by hand.\n- ask Bo first",
  links: [{ name: "PR 74: Bookings", url: "https://example.com/74" }],
  files: [{ name: "Plan of the mails", url: "/media/00000000000000a1.png" }],
  spec: { $: "approved", at: 1, asks: [], past: [], lines: [
    { n: 1, text: "A stay can be cancelled.", result: { is: "done", proof: "Tried on a phone. The money came back.", at: 3 } },
    { n: 6, text: "The mail says if a refund is due." },
  ] },
};

const REPORTS = [{ role: "Review", line: "2 faults", report: "A stay after midnight lands a day off. The mail keeps the old price." }];

const finds = (search: string) => found_in(TASK, REPORTS, terms_of(search));

test("a search says where the words are that the title lacks: the line, the result, the sentence of the note, the file, the topic, the link, what a submon said", () => {
  expect(finds("refund due")).toEqual({ place: "Spec, line 6", text: "The mail says if a refund is due." });
  expect(finds("money")).toEqual({ place: "Result of line 1", text: "The money came back." });
  expect(finds("CAFE")).toEqual({ place: "Details", text: "Café refunds go by hand." });
  expect(finds("bo")).toEqual({ place: "Topic", text: "Booking" });
  expect(finds("faults")).toEqual({ place: "Review", text: "2 faults" });
  expect(finds("old price")).toEqual({ place: "Review", text: "The mail keeps the old price." });
  expect(finds("bookings")).toEqual({ place: "Link", text: "PR 74: Bookings" });
  expect(finds("plan guests")).toEqual({ place: "File", text: "Plan of the mails" });
});

test("a search the title answers, its number too, or none, points at nothing", () => {
  expect(finds("#7")).toBeUndefined();
  expect(finds("STAY  cancel")).toBeUndefined();
  expect(finds("  ")).toBeUndefined();
});

test("what a search goes through has every text of a task, without accents or capitals", () => {
  const words = words_of(TASK, REPORTS);
  ["guests cancel", "booking", "cafe refunds", "refund is due", "the money came back", "plan of the mails", "2 faults", "lands a day off"].forEach((text) => expect(words).toContain(text));
});

test("the words searched for are marked in the text as it is written, accents and all", () => {
  const marked = (text: string, search: string) => lit(text, terms_of(search)).map((p) => (p.hit ? "[" + p.text + "]" : p.text)).join("");
  expect(marked("Café refunds, refund by hand", "refund cafe")).toBe("[Café] [refund]s, [refund] by hand");
  expect(marked("Cafe\u0301 first", "café")).toBe("[Cafe\u0301] first");
  expect(marked("🎉 Ready", "ready")).toBe("🎉 [Ready]");
  expect(marked("Nothing here", "")).toBe("Nothing here");
});

const done = (id: number, at: number, text = "Task " + id): Past => ({ id, text, closed: { by: "mon", at } });
const PAGE = { tasks: [done(3, 30), done(2, 20), done(1, 10)], more: true };

test("rows looked at stay done as newer ones push them out of the newest page, and those stand over them", () => {
  const now = looked_at(PAGE, { tasks: [done(5, 50), done(4, 40), done(3, 30)], more: true, seen: [[3, done(3, 30)], [2, done(2, 20)], [1, done(1, 10)]] });
  expect(now).toEqual({ tasks: [done(5, 50), done(4, 40), done(3, 30), done(2, 20), done(1, 10)], more: true });
});

test("a row looked at keeps its place as it is renamed out of the search, put back on the list or done anew, and goes only once its task is removed", () => {
  const now = looked_at(PAGE, { tasks: [done(1, 60)], more: false, seen: [[3, done(3, 30, "Renamed")], [2, { id: 2, text: "Task 2" }], [1, done(1, 60)]] });
  expect(now).toEqual({ tasks: [done(3, 30, "Renamed"), { ...done(2, 20), open: true }, done(1, 10)], more: false });
  expect(looked_at(PAGE, { tasks: [done(1, 10)], more: false, seen: [[3, null], [2, null], [1, done(1, 10)]] }).tasks).toEqual([done(1, 10)]);
});

test("more done since than one page brings leave none out: they take the place of the rows looked at, which are under them", () => {
  const now = { tasks: [done(9, 90), done(8, 80)], more: true, seen: [[3, done(3, 30)], [2, done(2, 20)], [1, done(1, 10)]] } satisfies Looked;
  expect(looked_at({ ...PAGE, more: false }, now)).toEqual({ tasks: [done(9, 90), done(8, 80)], more: true });
  expect(looked_at({ tasks: [], more: false }, { ...now, seen: [] })).toEqual({ tasks: [done(9, 90), done(8, 80)], more: true });
});

test("rows that came while the newest were asked for stay, and an empty page fills", () => {
  expect(looked_at(PAGE, { tasks: [done(3, 30)], more: true, seen: [[3, done(3, 30)]] }).tasks).toEqual(PAGE.tasks);
  expect(looked_at({ tasks: [], more: false }, { tasks: [done(1, 10)], more: false, seen: [] })).toEqual({ tasks: [done(1, 10)], more: false });
});
