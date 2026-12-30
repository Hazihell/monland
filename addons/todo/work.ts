import type { Item } from "./item.ts";
import { first_sentence } from "./title.ts";

// again: when its latest run began, if it had others; spent: in ms, by its runs that are over; since: when the latest run began, or
// ended; line: its result in its own words, ok whether that is good; says: the
// step it is at, or how its report begins
export type Work = { submon: string; name: string; role: string; under?: string; status: "running" | "done" | "failed" | "stopped"; from: number; again?: number; since: number; spent: number; line?: string; ok?: boolean; says?: string };

export type Report = Pick<Work, "role" | "line"> & { report?: string };

const NOTHING = /^(?:#|```|[-*_\s|:]*$)/;
const POINT = /^(?:\d{1,3}[.)]|[-*+])\s+/;

// how a report begins, without its headings
export function begins(report: string): string | undefined {
  const line = report.split("\n").find((l) => !NOTHING.test(l.trim()));
  return line === undefined ? undefined : first_sentence(line.trim().replace(POINT, ""));
}

export const is_running = (w: Work): boolean => w.status === "running";

// what a task's row says of who works on it: those at work, or the one that
// failed last, with none started since
export function at_work(work: Work[]): Work[] {
  const now = work.filter(is_running);
  const failed = work.filter((w) => w.status === "failed" && !work.some((x) => (x.again ?? x.from) > w.since)).sort((a, b) => b.since - a.since);
  return now.length > 0 ? now : failed.slice(0, 1);
}

// a lead's submons stand under it
export function by_lead(work: Work[]): Work[] {
  const under = (w: Work) => work.filter((x) => x.under === w.submon);
  return work.filter((w) => !work.some((x) => x.submon === w.under)).flatMap((w) => [{ ...w, under: undefined }, ...under(w)]);
}

const MOST = 5;

// the latest, any that runs, and the leads of these: earlier says how many are
// left out
export function shown_of(rows: Work[]): { earlier: number; shown: Work[] } {
  const latest = [...rows].sort((a, b) => b.since - a.since).slice(0, MOST);
  const some = rows.filter((w) => latest.includes(w) || is_running(w));
  const shown = rows.filter((w) => some.includes(w) || some.some((x) => x.under === w.submon));
  return { earlier: rows.length - shown.length, shown };
}

// where it is in its own steps
export function step_of(steps: Item[]): string | undefined {
  const at = steps.find((i) => i.stage.state === "doing") ?? steps.find((i) => i.stage.state === "open");
  const done = steps.filter((i) => i.stage.state === "done").length;
  return steps.length === 0 ? undefined : at === undefined ? "All " + steps.length + " steps done" : "Step " + (done + 1) + " of " + steps.length + ": " + at.text;
}
