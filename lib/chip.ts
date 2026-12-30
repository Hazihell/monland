import { MON_ID, SUBMON_ID } from "./ids.ts";
import { md_spans, spans_text, type Span } from "./md.ts";
import { media_kind, store_file } from "./media.ts";

export type Chip = { $: "picture" | "file" | "link" | "mon" | "submon" | "skill"; label: string; to: string };

const MON    = new RegExp("^/m/" + MON_ID + "$");
const SUBMON = new RegExp("^/m/" + MON_ID + "/s/" + SUBMON_ID + "$");
const PAGE   = new RegExp("^/m/" + MON_ID + "/(?!s/)");
const SKILL  = /^\/skill\/[a-z0-9-]{1,64}$/;

export function chip_of(s: Span): Chip | null {
  if ((s.$ !== "Link" && s.$ !== "Pict") || s.t !== "" || (s.$ === "Link" && s.x.some((x) => x.$ === "Pict"))) {
    return null;
  }
  const to = s.k;
  const text = s.$ === "Pict" ? s.x : spans_text(s.x);
  const label = (text === to ? "" : text.trim()) || (to.split("/").pop() ?? "");
  if (store_file(to)) {
    return { $: "file", label, to };
  }
  if (s.$ === "Pict") {
    return media_kind(to) === "image" ? { $: "picture", label, to } : null;
  }
  if (MON.test(to)) {
    return /^@./.test(label) ? { $: "mon", label: label.slice(1), to } : null;
  }
  if (SUBMON.test(to)) {
    return /^\S+$/.test(label) ? { $: "submon", label, to } : null;
  }
  if (SKILL.test(to)) {
    return "/skill" + label === to ? { $: "skill", label: label.slice(1), to } : null;
  }
  return PAGE.test(to) ? { $: "link", label, to } : null;
}

// in the message box's text a chip is one character, blank and as wide as the
// chip is drawn: its block of 64 says which chip, its place there how wide
const FIRST  = 0x100000;
const WIDTHS = 64;
const CHAR   = /([\u{100000}-\u{10F9FF}])/u;

export const CHIPS_MOST = 1000;

export function chip_char(id: number, quarters: number): string {
  return String.fromCodePoint(FIRST + id * WIDTHS + quarters - 1);
}

type Cut = { at: number; text: string; id: number | null };

export function chips_cut(text: string): Cut[] {
  let at = 0;
  return text.split(CHAR).map((part, k) => {
    const cut = { at, text: part, id: k % 2 === 0 ? null : Math.floor(((part.codePointAt(0) ?? 0) - FIRST) / WIDTHS) };
    at += part.length;
    return cut;
  }).filter((cut) => cut.text !== "");
}

export function chip_md({ $, label, to }: Chip): string {
  const sign = $ === "mon" ? "@" : $ === "skill" ? "/" : "";
  return to === "" ? label : (media_kind(to) === null ? "[" : "![") + sign + label + "](" + to + ")";
}

export function chips_md(text: string, chips: Partial<Record<number, Chip>>): string {
  return chips_cut(text).map((cut) => {
    const chip = cut.id === null ? undefined : chips[cut.id];
    return cut.id === null ? cut.text : chip === undefined ? "" : chip_md(chip);
  }).join("");
}

const LINK = /!?\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\([^()\s]+\)/g;

// only a link a chip writes as it stands becomes one, so nothing pasted changes
export function chips_read(text: string): Array<string | Chip> {
  const parts: Array<string | Chip> = [];
  let at = 0;
  for (const { 0: md, index } of text.matchAll(LINK)) {
    const [span] = md_spans(md);
    const chip = span.$ === "Pict" && media_kind(span.k) !== "image" && media_kind(span.k) !== null ? { $: "file" as const, label: span.x, to: span.k } : chip_of(span);
    if (chip !== null && chip_md(chip) === md) {
      parts.push(text.slice(at, index), chip);
      at = index + md.length;
    }
  }
  return [...parts, text.slice(at)].filter((part) => part !== "");
}
