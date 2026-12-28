import { md_flat } from "./md.ts";

// name: what the page it leads to calls it, such as "Bird 2"
export type Ref = { to: string; label: string; name?: string };

const LABEL = 60;

export function ref_label(text: string): string {
  const plain = md_flat(text).replace(/(?:\b(?:https?:\/\/|www\.)|(?<!\S)\/media\/)\S*/g, "").replace(/[[\]\\]/g, "").replace(/\s+/g, " ").replace(/[\s:,;]+$/, "").trim();
  return plain.length > LABEL ? plain.slice(0, LABEL - 1).trimEnd() + "…" : plain;
}

export function ref_md({ to, label, name }: Ref): string {
  return "[" + ([name, label].filter((part) => part !== undefined && part !== "").join(": ") || to) + "](" + to + ")";
}
