import { md_flat } from "./md.ts";

const LABEL = 60;

export function ref_label(text: string): string {
  const plain = md_flat(text).replace(/(?:\b(?:https?:\/\/|www\.)|(?<!\S)\/media\/)\S*/g, "").replace(/[[\]\\]/g, "").replace(/\s+/g, " ").replace(/[\s:,;]+$/, "").trim();
  return plain.length > LABEL ? plain.slice(0, LABEL - 1).trimEnd() + "…" : plain;
}
