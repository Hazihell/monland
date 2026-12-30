import type { Shown } from "./item.ts";
import { one_line } from "./line.ts";
import { details_after, is_title } from "./title.ts";

// what the user writes of a task
export type Words = { text: string; note: string; topic: string };

export type Meanwhile = Partial<Words>;

export type Saved = { stands: Words; wrote: Meanwhile };

export const NOTHING: Words = { text: "", note: "", topic: "" };

const FIELDS = ["text", "note", "topic"] as const;

// a long text from before stands in the details, for the user to give a title
export function words_of({ text, note, ask, topic }: Shown): Words {
  const under = details_after(ask, note) ?? "";
  return { text: is_title(text) ? text : "", note: is_title(text) || under.includes(text) ? under : [text, under].filter((x) => x !== "").join("\n\n"), topic: topic ?? "" };
}

export const is_same = (a: Words, b: Words): boolean => FIELDS.every((f) => a[f] === b[f]);

const each = (of: (f: keyof Words) => string): Words => ({ text: of("text"), note: of("note"), topic: of("topic") });

// what the user typed on while the rest was added
export const typed_since = (sent: Words, now: Words): Words => each((f) => (now[f] === sent[f] ? "" : now[f]));

// what the user typed on while the rest was saved, on what stands since: a
// field that was none of it still began from what the user saw
export function typed_over(sent: Words, next: { was: Words; now: Words }, { stands, wrote }: Saved): { was: Words; now: Words } {
  const typed = (f: keyof Words) => next.now[f] !== sent[f];
  return { now: each((f) => (typed(f) ? next.now[f] : stands[f])), was: each((f) => (typed(f) && wrote[f] === undefined ? next.was[f] : stands[f])) };
}

const tidy = ({ text, note, topic }: Words): Words => ({ text: one_line(text), note: note.trim(), topic: one_line(topic) });

export function rewritten(was: Words, now: Words, unanswered: Words[] = []): Meanwhile {
  const [after, ...before] = [now, was, ...unanswered].map(tidy);
  return Object.fromEntries(FIELDS.filter((f) => before.some((b) => b[f] !== after[f])).map((f) => [f, after[f]]));
}

// what stands there now of the fields the user rewrote, where that is neither
// what they started from nor what stands once words of theirs are written
export function meanwhile(was: Words, wrote: Meanwhile, stands: Words, written: Words[]): Meanwhile {
  const [before, now, ...own] = [was, stands, ...written].map(tidy);
  return Object.fromEntries(FIELDS.filter((f) => wrote[f] !== undefined && now[f] !== before[f] && own.every((o) => now[f] !== o[f])).map((f) => [f, now[f]]));
}
