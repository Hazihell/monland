import type { LineChange, Spec, SpecLine, SpecStand } from "../protocol/app.ts";

export function spec_waits(spec: Spec): number | null {
  return spec.$ === "asked" ? spec.since : spec.asks.length === 0 ? null : Math.min(...spec.asks.map((a) => a.since));
}

export function spec_count({ lines }: Pick<Spec, "lines">): string {
  return lines.filter((l) => l.result?.is === "done").length + " of " + lines.length;
}

export function spec_stand(spec: Spec, over: boolean): SpecStand {
  const many = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");
  if (spec.$ === "asked") {
    return { says: many(spec.lines.length, "line"), asks: over ? null : "line" };
  }
  return over || spec.asks.length === 0 ? { says: spec_count(spec) + " done", asks: null } : { says: many(spec.asks.length, "change") + " asked", asks: "change" };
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
