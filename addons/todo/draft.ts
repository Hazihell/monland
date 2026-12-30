import { useState } from "react";
import { NOTHING, type Words } from "./written.ts";

// was: what the task said as the user began on it
type Draft = { now: Words; was: Words };

const place = (mon: string, id: number | "new") => "monland.todo." + mon + "." + id;

function is_words(x: unknown): x is Words {
  return typeof x === "object" && x !== null && "text" in x && "note" in x && "topic" in x && [x.text, x.note, x.topic].every((y) => typeof y === "string");
}

function kept(at: string): Draft | null {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(at) ?? "null");
    return typeof x === "object" && x !== null && "now" in x && "was" in x && is_words(x.now) && is_words(x.was) ? { now: x.now, was: x.was } : null;
  } catch {
    return null;
  }
}

// what the user typed, on this device till it is sent or cancelled
export function useDraft(mon: string, id: number | "new", first: Words = NOTHING): [Draft, (next: Draft | null) => void, boolean] {
  const at = place(mon, id);
  const [draft, setDraft] = useState(() => kept(at));
  const set = (next: Draft | null) => {
    next === null ? localStorage.removeItem(at) : localStorage.setItem(at, JSON.stringify(next));
    setDraft(next);
  };
  return [draft ?? { now: first, was: first }, set, draft !== null];
}
