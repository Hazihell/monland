import { useEffect, useRef, useState } from "react";
import { keep_here } from "./device.ts";
import { is_same, NOTHING, type Words } from "./written.ts";

// was: what the task said as the user began on it
type Draft = { now: Words; was: Words };

// latest: as it is by now, for who waited since the page was drawn
type Kept = Draft & { begun: boolean; set: (next: Draft | null) => void; latest: () => Words };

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

// what the user typed, on this device till it is sent or cancelled: the same
// in every window
export function useDraft(mon: string, id: number | "new", first: Words = NOTHING): Kept {
  const at = place(mon, id);
  const [draft, setDraft] = useState(() => kept(at));
  const last = useRef(draft);
  const show = (next: Draft | null) => {
    last.current = next;
    setDraft(next);
  };
  useEffect(() => {
    const hears = ({ key }: StorageEvent) => (key === at || key === null) && show(kept(at));
    window.addEventListener("storage", hears);
    return () => window.removeEventListener("storage", hears);
  }, [at]);
  const set = (next: Draft | null) => {
    const left = next === null || is_same(next.now, next.was) ? null : next;
    show(left);
    keep_here(at, left === null ? null : JSON.stringify(left));
  };
  return { ...(draft ?? { now: first, was: first }), begun: draft !== null, set, latest: () => last.current?.now ?? first };
}
