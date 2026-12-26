import "./renamed.ts";
import { create } from "zustand";
import { parse } from "../../lib/json.ts";
import { ref_label } from "../../lib/ref.ts";

type Ref = { id: number; label: string };

const KEY = "monland.refs.";

function stored(): Record<string, Ref[]> {
  return Object.fromEntries(Object.keys(sessionStorage).filter((k) => k.startsWith(KEY)).map((k) => {
    const refs = parse(sessionStorage.getItem(k));
    return [k.slice(KEY.length), Array.isArray(refs) ? (refs as Ref[]) : []];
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

export const useAnswer = create<Record<string, string | undefined>>(() => ({}));

export function answer_taken(mon: string): void {
  useAnswer.setState({ [mon]: undefined });
}

export function ref_add(mon: string, w: { id: number; text: string }, answer?: string): void {
  const now = useRefs.getState()[mon] ?? [];
  if (!now.some((r) => r.id === w.id)) {
    put(mon, [...now, { id: w.id, label: ref_label(w.text) }]);
  }
  if (answer !== undefined) {
    useAnswer.setState({ [mon]: answer });
  }
}

export function ref_drop(mon: string, id: number): void {
  put(mon, (useRefs.getState()[mon] ?? []).filter((r) => r.id !== id));
}

export function refs_clear(mon: string): void {
  put(mon, []);
}
