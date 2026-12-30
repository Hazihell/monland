import type { Item } from "./item.ts";

// spent: in ms, by its runs that are over; since: when the latest run began, or
// ended; line: its result in its own words, ok whether that is good; says: the
// step it is at, or how its report begins
export type Work = { submon: string; name: string; role: string; under?: string; status: "running" | "done" | "failed" | "stopped"; from: number; since: number; spent: number; line?: string; ok?: boolean; says?: string };

export type Report = Pick<Work, "role" | "line"> & { report?: string };

const NOTHING = /^(?:#|```|[-*_\s|:]*$)/;

// how a report begins, without its headings
export function begins(report: string): string | undefined {
  const line = report.split("\n").find((l) => !NOTHING.test(l.trim()));
  return line === undefined ? undefined : /^.*?[.!?](?=\s|$)/.exec(line.trim())?.[0] ?? line.trim();
}

export const is_running = (w: Work): boolean => w.status === "running";

// what a task's row says of who works on it: those at work, or the one that
// failed last, with nothing since
export function at_work(work: Work[]): Work[] {
  const now = work.filter(is_running);
  const last = work.reduce<Work | null>((so_far, w) => (so_far === null || w.since >= so_far.since ? w : so_far), null);
  return now.length > 0 ? now : last?.status === "failed" ? [last] : [];
}

// a lead's submons stand under it
export function by_lead(work: Work[]): Work[] {
  const under = (w: Work) => work.filter((x) => x.under === w.submon);
  return work.filter((w) => !work.some((x) => x.submon === w.under)).flatMap((w) => [{ ...w, under: undefined }, ...under(w)]);
}

const MOST = 5;

// the latest, and any that runs: earlier says how many are left out
export function shown_of(rows: Work[]): { earlier: number; shown: Work[] } {
  const from = rows.length > MOST ? rows.length - MOST : 0;
  const shown = rows.filter((w, k) => k >= from || is_running(w));
  return { earlier: rows.length - shown.length, shown };
}

// where it is in its own steps
export function step_of(steps: Item[]): string | undefined {
  const at = steps.find((i) => i.stage.state === "doing") ?? steps.find((i) => i.stage.state === "open");
  const done = steps.filter((i) => i.stage.state === "done").length;
  return steps.length === 0 ? undefined : at === undefined ? "All " + steps.length + " steps done" : "Step " + (done + 1) + " of " + steps.length + ": " + at.text;
}
