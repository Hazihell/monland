import type { LineChange, Spec, SpecLine, SpecWaits } from "../protocol/app.ts";

export function spec_waits(spec: Spec): SpecWaits | null {
  if (spec.$ === "asked") {
    return { since: spec.since, n: spec.lines.length, of: "line" };
  }
  return spec.asks.length === 0 ? null : { since: Math.min(...spec.asks.map((a) => a.since)), n: spec.asks.length, of: "change" };
}

export function waits_say({ n, of }: SpecWaits): string {
  return n + " " + of + (n === 1 ? "" : "s") + (of === "change" ? " asked" : "");
}

export function spec_count({ lines }: Pick<Spec, "lines">): string {
  return lines.filter((l) => l.result?.is === "done").length + " of " + lines.length;
}

type Words = Pick<SpecLine, "n" | "text">;

export type SpecVersion = { v: number; from: number; change: LineChange; lines: Words[] };

export function lines_after<L extends Words>(lines: L[], n: number, text: string | null): Array<L | Words> {
  return [...lines.filter((l) => l.n !== n), ...(text === null ? [] : [{ n, text }])].sort((a, b) => a.n - b.n);
}

export function spec_versions(spec: Extract<Spec, { $: "approved" }>): SpecVersion[] {
  const out: SpecVersion[] = [];
  let lines: Words[] = spec.lines;
  for (let k = spec.past.length - 1; k >= 0; k--) {
    const change = spec.past[k];
    lines = lines_after(lines, change.n, change.was);
    out.push({ v: k + 1, from: k === 0 ? spec.at : spec.past[k - 1].at, change, lines });
  }
  return out;
}
