import { create } from "zustand";
import { parse } from "../../Json.ts";
import * as Md from "../../Md.ts";
import type * as View from "../../View.ts";

// a mon's todo items its next message links, kept per mon in this tab
// till it is sent
type Ref = { id: number; label: string };

const KEY = "montroop.refs.";
const LABEL = 60;

function stored(): Record<string, Ref[]> {
  return Object.fromEntries(Object.keys(sessionStorage).filter((k) => k.startsWith(KEY)).map((k) => {
    const refs = parse(sessionStorage.getItem(k));
    return [k.slice(KEY.length), Array.isArray(refs) ? (refs as Ref[]) : []];
  }));
}

export const useRefs = create<Record<string, Ref[]>>(stored);

function put(agent: string, refs: Ref[]): void {
  if (refs.length === 0) {
    sessionStorage.removeItem(KEY + agent);
  } else {
    sessionStorage.setItem(KEY + agent, JSON.stringify(refs));
  }
  useRefs.setState({ [agent]: refs });
}

// the item's text as a link's words: no link, url or bracket in it
function label_of(text: string): string {
  const plain = Md.md_flat(text).replace(/\b(?:https?:\/\/|www\.)\S*/g, "").replace(/[[\]\\]/g, "").replace(/\s+/g, " ").replace(/[\s:,;]+$/, "").trim();
  return plain.length > LABEL ? plain.slice(0, LABEL - 1).trimEnd() + "…" : plain;
}

export function ref_add(agent: string, w: View.Waiting): void {
  const now = useRefs.getState()[agent] ?? [];
  if (!now.some((r) => r.id === w.id)) {
    put(agent, [...now, { id: w.id, label: label_of(w.text) }]);
  }
}

export function ref_drop(agent: string, id: number): void {
  put(agent, (useRefs.getState()[agent] ?? []).filter((r) => r.id !== id));
}

export function refs_clear(agent: string): void {
  put(agent, []);
}

export function ref_md(agent: string, r: Ref): string {
  return "[Todo " + r.id + (r.label === "" ? "" : ": " + r.label) + "](/a/" + agent + "/todo#" + r.id + ")";
}
