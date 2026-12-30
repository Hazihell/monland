import { create } from "zustand";
import { parse } from "../../lib/json.ts";
import { storage_put, useMonland } from "./monland.ts";

type Fold = "open" | "closed";
export type Folds = Partial<Record<string, Fold>>;

const KEY = "monland.folds";

function stored(): Folds {
  return Object.fromEntries(Object.entries(parse(localStorage.getItem(KEY)) ?? {}).filter((x): x is [string, Fold] => x[1] === "open" || x[1] === "closed"));
}

export const useFolds = create<Folds>(stored);

function keep(folds: Folds): void {
  useFolds.setState(folds, true);
  storage_put(KEY, JSON.stringify(folds));
}

export function useFold(name: string): [Fold | undefined, (open: boolean) => void] {
  return [useFolds((s) => s[name]), (open) => keep({ ...stored(), [name]: open ? "open" : "closed" })];
}

// a name's last word is whose it is: a submon's is forgotten here once it is archived, but not while someone looks
const greeted = useMonland.subscribe(({ greeted: sure, team }) => {
  if (sure) {
    greeted();
    const here = new Set<string>(["ended", "deleted", ...team.flatMap((m) => [m.id, ...(m.submons ?? []).map((w) => w.id)])]);
    storage_put(KEY, JSON.stringify(Object.fromEntries(Object.entries(stored()).filter(([name]) => here.has(name.slice(name.lastIndexOf(" ") + 1))))));
  }
});
