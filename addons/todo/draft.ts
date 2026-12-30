import { useEffect } from "react";
import { keep_here, kept_here, useKept } from "./device.ts";
import { NOTHING, rewritten, type Words } from "./written.ts";

// was: what the task said as the user began on it
type Draft = { now: Words; was: Words };
// unanswered: the saves of it that no answer came to yet, so any may stand
type Saves = { unanswered: Words[] };

// begun: when, null till then: one cancelled and begun anew is another. latest:
// as it is by now, for who waited since the page was drawn
type Begun = Draft & Saves & { begun: number };
type Kept = Draft & Saves & { begun: number | null; set: (next: (Draft & Partial<Saves>) | null) => void; latest: () => Begun | null };

function is_words(x: unknown): x is Words {
  return typeof x === "object" && x !== null && "text" in x && "note" in x && "topic" in x && [x.text, x.note, x.topic].every((y) => typeof y === "string");
}

function draft_of(text: string | null): Begun | null {
  try {
    const x: unknown = JSON.parse(text ?? "null");
    return typeof x === "object" && x !== null && "now" in x && "was" in x && "begun" in x && is_words(x.now) && is_words(x.was) && typeof x.begun === "number" ? { now: x.now, was: x.was, begun: x.begun, unanswered: "unanswered" in x && Array.isArray(x.unanswered) ? x.unanswered.filter(is_words) : [] } : null;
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
      left !== null && Object.keys(rewritten(left.was, left.now, left.unanswered)).length === 0 && keep_here(at, null);
    };
    tidy();
    return tidy;
  }, [at]);
  const latest = () => draft_of(kept_here(at));
  const set: Kept["set"] = (next) => {
    const { begun = Date.now(), unanswered = [] } = latest() ?? {};
    keep_here(at, next === null ? null : JSON.stringify({ begun, unanswered, ...next }));
  };
  return { ...(draft ?? { now: first, was: first, begun: null, unanswered: [] }), set, latest };
}
