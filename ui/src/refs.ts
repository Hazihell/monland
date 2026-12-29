import "./renamed.ts";
import { create } from "zustand";
import type { Piece } from "../../protocol/addon.ts";
import { parse } from "../../lib/json.ts";
import { base_of } from "../../lib/places.ts";
import { ref_label, type Ref } from "../../lib/ref.ts";

const KEY = "monland.refs.";

// what a version kept whose list was the app's own: only the item's number
type Old = { id: number; label: string };

function kept(mon: string): Array<Ref | Old> {
  const refs = parse(sessionStorage.getItem(KEY + mon));
  return Array.isArray(refs) ? refs as Array<Ref | Old> : [];
}

function stored(): Record<string, Ref[]> {
  return Object.fromEntries(Object.keys(sessionStorage).filter((k) => k.startsWith(KEY)).map((k) => {
    const mon = k.slice(KEY.length);
    return [mon, kept(mon).filter((r) => "to" in r)];
  }));
}

export const useRefs = create<Record<string, Ref[]>>(stored);

function put(mon: string, refs: Ref[]): void {
  if (refs.length === 0) {
    sessionStorage.removeItem(KEY + mon);
  } else {
    sessionStorage.setItem(KEY + mon, JSON.stringify(refs));
  }
  useRefs.setState({ [mon]: refs });
}

// needs: the addon whose page stands in that list's place
export function refs_moved(mon: string, needs: Piece): void {
  const refs = kept(mon);
  if (refs.some((r) => !("to" in r))) {
    put(mon, refs.map((r) => ("to" in r ? r : { to: base_of(needs, mon) + "#" + r.id, label: r.label, name: needs.name + " " + r.id })));
  }
}

const DRAFT = "monland.draft.";

// what is typed in each mon's box
export const useDrafts = create<Record<string, string | undefined>>(() => Object.fromEntries(Object.entries(sessionStorage).filter(([k]) => k.startsWith(DRAFT)).map(([k, text]) => [k.slice(DRAFT.length), String(text)])));

export function draft_set(mon: string, text: string): void {
  sessionStorage.setItem(DRAFT + mon, text);
  useDrafts.setState({ [mon]: text });
}

export type Said = { to: string; text: string; name?: string };

// words: go after what is typed
export function ref_add(mon: string, w: Said, words?: string): void {
  const now = useRefs.getState()[mon] ?? [];
  if (!now.some((r) => r.to === w.to)) {
    put(mon, [...now, { to: w.to, label: ref_label(w.text), ...(w.name === undefined ? {} : { name: ref_label(w.name) }) }]);
  }
  const typed = useDrafts.getState()[mon] ?? "";
  if (words !== undefined && !("\n" + typed + "\n").includes("\n" + words + "\n")) {
    draft_set(mon, typed.trim() === "" ? words : typed + (typed.endsWith("\n") ? "" : "\n") + words);
  }
}

export function ref_drop(mon: string, ref: Ref): void {
  put(mon, (useRefs.getState()[mon] ?? []).filter((r) => r.to !== ref.to));
}

export function refs_clear(mon: string): void {
  put(mon, []);
}
