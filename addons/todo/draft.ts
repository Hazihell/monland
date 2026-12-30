import { useEffect } from "react";
import { keep_here, kept_here, useKept } from "./device.ts";
import { NOTHING, rewritten, type Words } from "./written.ts";

// was: what the task said as the user began on it
type Draft = { now: Words; was: Words };

// latest: as it is by now, for who waited since the page was drawn
type Kept = Draft & { begun: boolean; set: (next: Draft | null) => void; latest: () => Draft | null };

function is_words(x: unknown): x is Words {
  return typeof x === "object" && x !== null && "text" in x && "note" in x && "topic" in x && [x.text, x.note, x.topic].every((y) => typeof y === "string");
}

function draft_of(text: string | null): Draft | null {
  try {
    const x: unknown = JSON.parse(text ?? "null");
    return typeof x === "object" && x !== null && "now" in x && "was" in x && is_words(x.now) && is_words(x.was) ? { now: x.now, was: x.was } : null;
  } catch {
    return null;
  }
}

// what the user typed, on this device till it is sent or cancelled: the same
// in every window
export function useDraft(mon: string, id: number | "new", first: Words = NOTHING): Kept {
  const at = mon + "." + id;
  const draft = draft_of(useKept(at));
  useEffect(() => {
    const tidy = () => {
      const left = draft_of(kept_here(at));
      left !== null && Object.keys(rewritten(left.was, left.now)).length === 0 && keep_here(at, null);
    };
    tidy();
    return tidy;
  }, [at]);
  return { ...(draft ?? { now: first, was: first }), begun: draft !== null, set: (next) => keep_here(at, next === null ? null : JSON.stringify(next)), latest: () => draft_of(kept_here(at)) };
}
