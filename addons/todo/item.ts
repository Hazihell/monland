import type { Format, Part } from "./format.ts";
import type { Work } from "./work.ts";

export type State = "open" | "doing" | "waiting" | "check" | "done";

export type File = { name: string; url: string };

export type Result = { is: "done" | "missing" | "different"; proof: string; picture?: string; at: number };

// n: the line's own for good: one taken out leaves its number unused, one
// added gets the next; part: which of its format's it is in, from 0
export type Line = { n: number; text: string; part?: number; result?: Result };

// n null: a line to add; now null: one to take out
export type Ask = { id: string; since: number; why: string; alone?: { words: string; at: number } } & ({ n: number; now: string | null } | { n: null; now: string; part?: number });

// was null: a line added; now null: one taken out
export type Change = { at: number; n: number; part?: number; was: string | null; now: string | null };

// none: why it doesn't apply
export type Filled = Part & { pictures?: File[]; none?: string };

// the format as it was when the spec was written; one from before there were
// formats has none
type Followed = Pick<Format, "id" | "name"> & { parts: Filled[] };

// builder: notes for who builds it
type Lines = { lines: Line[]; not?: string; format?: Followed; builder?: string };

// id: names what the user reads, so a yes is to that and nothing written since
export type Asked = Lines & { $: "asked"; id: string; since: number };

// past: each change since the first yes, oldest first
export type Approved = Lines & { $: "approved"; at: number; asks: Ask[]; past: Change[] };

export type Spec = Asked | Approved;

// before: from a list of files, which kept no time: done some time before it
// was taken over
// why: in the mon's words, why the user has nothing to check; since: when it
// began to wait for the check the user closed it with
type Closed = { by: "user" | "mon"; at: number; why?: string; since?: number } | { before: number };

// what the user is told to judge a task by; none of it for one from before
// there was To check
export type Check = { changed?: string; where?: string; look?: File; untested?: string; pictures?: File[] };

// request: the answer it came with, which may come again
type Said = { why: string; at: number; request?: string };

export type Stage = { state: "open" } | { state: "doing"; since?: number } | { state: "check"; since: number } | { state: "done"; closed: Closed };

// since: when it began to wait on the user
type Needs = { since: number; ask?: string; options?: string[] };

// needs stands beside the stage, which is still there after the answer
// check: it went through To check, so only the user closes it; said: each time
// they found it not right; topic_at: when it got its topic; unheard: what the
// user wrote of it that its mon hasn't read
export type Item = { id: number; text: string; topic: string | null; stage: Stage; needs?: Needs; note?: string; files?: File[]; links?: File[]; spec?: Spec; check?: Check; said?: Said[]; topic_at?: number; unheard?: Array<"text" | "note"> };

export type Stand = { says: string; asks: "line" | "change" | null; unapproved?: true };

export const READS = { line: "Read and approve", change: "Read and answer" };

// what the mon and the screens are given: waiting, whatever its stage, while it
// needs the user. less: the note, files and spec left out, too much to send at
// each change, but for how the spec stands and who is at work. untitled: text
// is what stands in for its title. unread: the user wrote its note,
// and its mon hasn't read it
export type Shown = Omit<Item, "stage" | "needs"> & { state: State; since?: number; closed?: Closed; ask?: string; options?: string[]; work?: Work[]; untitled?: true; unread?: true; less?: { stand: Stand | null } };

export function closed_why(closed: Closed | undefined): string | undefined {
  return closed !== undefined && "at" in closed ? closed.why : undefined;
}

export function spec_waits(spec: Spec): number | null {
  return spec.$ === "asked" ? spec.since : spec.asks.length === 0 ? null : Math.min(...spec.asks.map((a) => a.since));
}

export function asked_ids(spec: Spec | undefined): string[] {
  return spec === undefined ? [] : spec.$ === "asked" ? [spec.id] : spec.asks.map((a) => a.id);
}

export function spec_count({ lines }: Lines): string {
  return lines.filter((l) => l.result?.is === "done").length + " of " + lines.length;
}

export function spec_stand(spec: Spec, over: boolean): Stand {
  const many = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");
  if (spec.$ === "asked") {
    const says = many(spec.lines.length, "line");
    return over ? { says, asks: null, unapproved: true } : { says, asks: "line" };
  }
  return over || spec.asks.length === 0 ? { says: spec_count(spec) + " done", asks: null } : { says: many(spec.asks.length, "change") + " asked", asks: "change" };
}

type Words = Pick<Line, "n" | "text" | "part">;

export type Version = { v: number; from: number; change: Change; lines: Words[] };

export function in_part(part: number | undefined): { part?: number } {
  return part === undefined ? {} : { part };
}

export function lines_after<L extends Words>(lines: L[], { n, part }: Pick<Line, "n" | "part">, text: string | null): Array<L | Words> {
  return [...lines.filter((l) => l.n !== n), ...(text === null ? [] : [{ n, text, ...in_part(part) }])].sort((a, b) => a.n - b.n);
}

export function by_part<L extends { part?: number }>({ format }: Pick<Lines, "format">, all: L[]): Array<{ part: Filled | null; all: L[] }> {
  return format === undefined ? [{ part: null, all }] : format.parts.map((part, k) => ({ part, all: all.filter((x) => (x.part ?? 0) === k) }));
}

export function spec_versions(spec: Approved): Version[] {
  const out: Version[] = [];
  let lines: Words[] = spec.lines;
  for (let k = spec.past.length - 1; k >= 0; k--) {
    const change = spec.past[k];
    lines = lines_after(lines, change, change.was);
    out.push({ v: k + 1, from: k === 0 ? spec.at : spec.past[k - 1].at, change, lines });
  }
  return out;
}
