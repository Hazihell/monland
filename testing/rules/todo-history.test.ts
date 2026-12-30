import { expect, test } from "bun:test";
import { found_in, lit, terms_of, words_of } from "../../addons/todo/history.ts";
import type { Item } from "../../addons/todo/item.ts";

const TASK: Item = {
  id: 7, text: "Guests cancel a stay", topic: "Booking", stage: { state: "done", closed: { by: "user", at: 5 } },
  note: "The owner gets a mail. Café refunds go by hand.\n- ask Bo first",
  files: [{ name: "Plan of the mails", url: "/media/00000000000000a1.png" }],
  spec: { $: "approved", at: 1, asks: [], past: [], lines: [
    { n: 1, text: "A stay can be cancelled.", result: { is: "done", proof: "Tried on a phone. The money came back.", at: 3 } },
    { n: 6, text: "The mail says if a refund is due." },
  ] },
};

const finds = (search: string) => found_in(TASK, terms_of(search));

test("a search says where the words are that the title lacks: the line, the result, the sentence of the note, the file, the topic", () => {
  expect(finds("refund due")).toEqual({ place: "Spec, line 6", text: "The mail says if a refund is due." });
  expect(finds("money")).toEqual({ place: "Result of line 1", text: "The money came back." });
  expect(finds("CAFE")).toEqual({ place: "Note", text: "Café refunds go by hand." });
  expect(finds("bo")).toEqual({ place: "Topic", text: "Booking" });
  expect(finds("plan guests")).toEqual({ place: "File", text: "Plan of the mails" });
});

test("a search the title answers, or none, points at nothing", () => {
  expect(finds("STAY  cancel")).toBeUndefined();
  expect(finds("  ")).toBeUndefined();
});

test("what a search goes through has every text of a task, without accents or capitals", () => {
  const words = words_of(TASK);
  ["guests cancel", "booking", "cafe refunds", "refund is due", "the money came back", "plan of the mails"].forEach((text) => expect(words).toContain(text));
});

test("the words searched for are marked in the text as it is written, accents and all", () => {
  const marked = (text: string, search: string) => lit(text, terms_of(search)).map((p) => (p.hit ? "[" + p.text + "]" : p.text)).join("");
  expect(marked("Café refunds, refund by hand", "refund cafe")).toBe("[Café] [refund]s, [refund] by hand");
  expect(marked("Cafe\u0301 first", "café")).toBe("[Cafe\u0301] first");
  expect(marked("🎉 Ready", "ready")).toBe("🎉 [Ready]");
  expect(marked("Nothing here", "")).toBe("Nothing here");
});
