import "./renamed.ts";
import { create } from "zustand";
import { parse } from "../../lib/json.ts";
import { ref_label, type Ref } from "../../lib/ref.ts";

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

export function ref_key(r: Ref): string {
  return "to" in r ? r.to : "ref" + r.id;
}

export type Said = ({ id: number } | { to: string }) & { text: string };

export function ref_add(mon: string, w: Said, answer?: string): void {
  const now = useRefs.getState()[mon] ?? [];
  const label = ref_label(w.text);
  const ref: Ref = "to" in w ? { to: w.to, label } : { id: w.id, label };
  if (!now.some((r) => ref_key(r) === ref_key(ref))) {
    put(mon, [...now, ref]);
  }
  if (answer !== undefined) {
    useAnswer.setState({ [mon]: answer });
  }
}

export function ref_drop(mon: string, ref: Ref): void {
  put(mon, (useRefs.getState()[mon] ?? []).filter((r) => ref_key(r) !== ref_key(ref)));
}

export function refs_clear(mon: string): void {
  put(mon, []);
}
