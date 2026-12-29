import type { Asked, Reply, Waiting } from "../protocol/app.ts";

export type Asking = Extract<Waiting, { $: "put" | "own" }>;

export function takes_answer(w: Waiting): w is Asking {
  return w.$ === "own" ? w.options !== undefined : w.$ === "put" && w.needs === undefined && w.open === undefined;
}

export const NOT_RIGHT = "Not right";

export function is_check(w: Waiting): boolean {
  return w.$ === "put" && w.check === true;
}

function unanswered(w: Waiting): boolean {
  return !("sent" in w) || w.sent === undefined;
}

export function wanting(waiting: Waiting[]): number {
  return waiting.filter((w) => unanswered(w) && !is_check(w)).length;
}

export function to_check(waiting: Waiting[]): number {
  return waiting.filter((w) => unanswered(w) && is_check(w)).length;
}

// a check's one answer is Not right, with why
export function answers_it(w: Asking, { pick, words = "" }: Reply): boolean {
  return is_check(w) ? pick === NOT_RIGHT && words.trim() !== "" : (pick === undefined ? words.trim() !== "" : w.options?.includes(pick) === true);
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
