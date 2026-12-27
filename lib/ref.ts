import { md_flat } from "./md.ts";

// what goes with a message as a link: a todo item, or an address in the app
export type Ref = { id: number; label: string } | { to: string; label: string };

const LABEL = 60;

export function ref_label(text: string): string {
  const plain = md_flat(text).replace(/(?:\b(?:https?:\/\/|www\.)|(?<!\S)\/media\/)\S*/g, "").replace(/[[\]\\]/g, "").replace(/\s+/g, " ").replace(/[\s:,;]+$/, "").trim();
  return plain.length > LABEL ? plain.slice(0, LABEL - 1).trimEnd() + "…" : plain;
}

export function ref_md(mon: string, r: Ref): string {
  return "to" in r ? "[" + (r.label === "" ? r.to : r.label) + "](" + r.to + ")" : "[Todo " + r.id + (r.label === "" ? "" : ": " + r.label) + "](/m/" + mon + "/todo#" + r.id + ")";
}
