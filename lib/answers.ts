import type { Asked, Reply, Waiting } from "../protocol/app.ts";

export type Asking = Extract<Waiting, { $: "put" | "own" }>;

// what is approved on a page of its own, or answered with a Yes of
// Monland's, is never answered in a message
export function takes_answer(w: Waiting): w is Asking {
  return w.$ === "own" ? w.options !== undefined : w.$ === "put" && w.needs === undefined && w.open === undefined;
}

// how many still want the user: one answered waits on its mon
export function wanting(waiting: Waiting[]): number {
  return waiting.filter((w) => !("sent" in w) || w.sent === undefined).length;
}

export function asked_of(w: Asking): Asked {
  return { addon: w.$ === "own" ? null : w.addon, key: w.key };
}

export function asked_name({ addon, key }: Asked): string {
  return (addon ?? "") + "/" + key;
}

export function same_answer(a: Reply, b: Reply): boolean {
  return a.pick === b.pick && (a.words ?? "").trim() === (b.words ?? "").trim();
}

export function answer_said({ pick = "", words = "" }: Reply, between: string): string {
  return [pick, words.trim()].filter((part) => part !== "").join(between);
}
