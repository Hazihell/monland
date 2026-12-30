import type { Shown } from "./item.ts";
import { one_line } from "./line.ts";
import { details_after, is_title } from "./title.ts";

// what the user writes of a task
export type Words = { text: string; note: string; topic: string };

export type Meanwhile = Partial<Words>;

export const NOTHING: Words = { text: "", note: "", topic: "" };

const FIELDS = ["text", "note", "topic"] as const;

// a long text from before stands in the details, for the user to give a title
export function words_of({ text, note, ask, topic }: Shown): Words {
  const under = details_after(ask, note) ?? "";
  return { text: is_title(text) ? text : "", note: is_title(text) || under.includes(text) ? under : [text, under].filter((x) => x !== "").join("\n\n"), topic: topic ?? "" };
}

export const is_same = (a: Words, b: Words): boolean => FIELDS.every((f) => a[f] === b[f]);

// what the user typed on while the rest was sent, on what stands since
export function typed_over(sent: Words, now: Words, stands: Words): Words {
  const left = (f: keyof Words) => (now[f] === sent[f] ? stands[f] : now[f]);
  return { text: left("text"), note: left("note"), topic: left("topic") };
}

const tidy = ({ text, note, topic }: Words): Words => ({ text: one_line(text), note: note.trim(), topic: one_line(topic) });

export function rewritten(was: Words, now: Words): Meanwhile {
  const [before, after] = [tidy(was), tidy(now)];
  return Object.fromEntries(FIELDS.filter((f) => before[f] !== after[f]).map((f) => [f, after[f]]));
}

// what stands there now of the fields the user rewrote, where that is neither
// what they started from nor what they wrote
export function meanwhile(was: Words, wrote: Meanwhile, stands: Words): Meanwhile {
  const [before, now] = [tidy(was), tidy(stands)];
  return Object.fromEntries(FIELDS.filter((f) => wrote[f] !== undefined && now[f] !== before[f] && now[f] !== wrote[f]).map((f) => [f, now[f]]));
}
