import type { Item } from "./item.ts";

type Found = { place: string; text: string };

export type Past = Pick<Item, "id" | "text"> & { closed: Extract<Item["stage"], { state: "done" }>["closed"]; found?: Found };

const ACCENTS = /\p{M}/gu;

function folded(text: string): string {
  return text.normalize("NFD").replace(ACCENTS, "").toLowerCase();
}

export function terms_of(search: string): string[] {
  return [...new Set(folded(search).split(/\s+/).filter((t) => t !== ""))];
}

const sentences = (place: string, text: string): Found[] => text.split(/(?<=[.!?])\s+|\n+/).filter((t) => t.trim() !== "").map((t) => ({ place, text: t.trim() }));

function places(item: Item): Found[] {
  const { note = "", spec, files = [], topic } = item;
  return [
    ...(topic === null ? [] : [{ place: "Topic", text: topic }]),
    ...(spec?.lines ?? []).map((l) => ({ place: "Spec, line " + l.n, text: l.text })),
    ...(spec?.lines ?? []).flatMap((l) => sentences("Result of line " + l.n, l.result?.proof ?? "")),
    ...sentences("Note", note),
    ...files.map((f) => ({ place: "File", text: f.name })),
  ];
}

export function words_of(item: Item): string {
  return folded([item.text, ...places(item).map((p) => p.text)].join("\n"));
}

// where the words a title lacks are
export function found_in(item: Item, terms: string[]): Found | undefined {
  const lacks = terms.filter((t) => !folded(item.text).includes(t));
  const has = ({ text }: Found) => lacks.filter((t) => folded(text).includes(t)).length;
  const all = places(item);
  const most = Math.max(0, ...all.map(has));
  return most === 0 ? undefined : all.find((p) => has(p) === most);
}

export function lit(text: string, terms: string[]): Array<{ text: string; hit: boolean }> {
  const chars = Array.from(text);
  const from = chars.flatMap((c, at) => Array.from({ length: folded(c).length }, () => at));
  const plain = chars.map(folded).join("");
  const hit = new Set<number>();
  for (const t of terms) {
    for (let at = plain.indexOf(t); at >= 0; at = plain.indexOf(t, at + t.length)) {
      from.slice(at, at + t.length).forEach((c) => hit.add(c));
    }
  }
  const out: Array<{ text: string; hit: boolean }> = [];
  chars.forEach((c, at) => {
    const last = out.at(-1);
    const on = hit.has(at) || (last?.hit === true && folded(c) === "");
    last?.hit === on ? last.text += c : out.push({ text: c, hit: on });
  });
  return out;
}
