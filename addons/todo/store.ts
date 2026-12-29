import * as fs from "node:fs";
import type { Item } from "./item.ts";
import type { List } from "./list.ts";

export type Whose = { mon: string; submon?: string };

// took: names the row of Monland's old table this came from, null for none;
// seen: its mon or submon was among those there; gone: since when it isn't
export type Kept = Whose & List & { took: string | null; seen?: true; gone?: number };

type Row = Whose & { row: Record<string, unknown> };

const GONE_MS = 7 * 864e5;
const NAME = /^(?:mon|submon)-[\w-]+\.json$/;
const RESULTS = ["done", "missing", "different"];
const STATES = ["open", "doing", "done"];

export const id_of = ({ mon, submon }: Whose): string => submon ?? mon;

const file_of = ({ mon, submon }: Whose): string => (submon === undefined ? "mon-" + mon : "submon-" + submon) + ".json";

function write(name: string, x: object): void {
  const file = fs.openSync(name + ".new", "w", 0o600);
  try {
    // writeSync ends early, with no error, once the disk is full
    fs.writeFileSync(file, JSON.stringify(x));
    fs.fsyncSync(file);
  } finally {
    fs.closeSync(file);
  }
  fs.renameSync(name + ".new", name);
}

type Loose = Record<string, unknown>;

const is_loose = (x: unknown): x is Loose => typeof x === "object" && x !== null && !Array.isArray(x);
const every = (x: unknown, fits: (one: Loose) => boolean): boolean => Array.isArray(x) && x.every((one) => is_loose(one) && fits(one));
const is_text = (...all: unknown[]): boolean => all.every((x) => typeof x === "string");
const is_text_or_null = (x: unknown): boolean => x === null || typeof x === "string";
const is_number = (...all: unknown[]): boolean => all.every((x) => typeof x === "number");
const maybe = (x: unknown, fits: (x: unknown) => boolean): boolean => x === undefined || fits(x);

const is_result = (x: unknown): boolean => is_loose(x) && RESULTS.some((r) => r === x.is) && is_text(x.proof) && is_number(x.at) && maybe(x.picture, is_text);

function is_spec(x: unknown): boolean {
  return is_loose(x) && every(x.lines, (l) => is_number(l.n) && is_text(l.text) && maybe(l.result, is_result)) && maybe(x.not, is_text)
    && (x.$ === "asked" ? is_text(x.id) && is_number(x.since)
      : x.$ === "approved" && is_number(x.at)
        && every(x.asks, (a) => is_text(a.id, a.why) && is_number(a.since) && (a.n === null ? is_text(a.now) : is_number(a.n) && is_text_or_null(a.now)))
        && every(x.past, (c) => is_number(c.at, c.n) && is_text_or_null(c.was) && is_text_or_null(c.now)));
}

function is_item(x: Loose): boolean {
  return is_number(x.id) && is_text(x.text) && is_text_or_null(x.topic) && maybe(x.note, is_text) && maybe(x.files, (all) => every(all, (f) => is_text(f.name, f.url))) && maybe(x.spec, is_spec)
    && (x.state === "waiting" ? is_number(x.since) && maybe(x.options, (all) => Array.isArray(all) && all.every((o: unknown) => typeof o === "string")) : STATES.some((s) => s === x.state));
}

const is_items = (x: unknown): x is Item[] => every(x, is_item);

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const is_kept = (x: unknown): x is Kept => is_loose(x) && is_text(x.mon) && maybe(x.submon, is_text) && is_number(x.next) && is_text_or_null(x.took) && is_items(x.items);

// names a list's items and its next id, however they are kept
const mark_of = (items: unknown, next: unknown): string => Bun.hash(JSON.stringify([items, next])).toString(36);

const ALL = new Map<string, Kept>();
const UNREADABLE = new Set<string>();

function hide(id: string): void {
  console.error("This version can't read the list of " + id + ", so it stays as it is.");
  ALL.delete(id);
  UNREADABLE.add(id);
}

export function load(): void {
  for (const name of fs.readdirSync(".").filter((n) => NAME.test(n))) {
    const x = parsed(fs.readFileSync(name, "utf8"));
    if (is_kept(x)) {
      ALL.set(id_of(x), x);
    } else {
      hide(name.replace(/^\w+-|\.json$/g, ""));
    }
  }
}

export function kept(): Kept[] {
  return [...ALL.values()];
}

export function read(whose: Whose): Kept {
  if (UNREADABLE.has(id_of(whose))) {
    throw new Error("A later version of Monland wrote this todo list and this one can't read it, so it can't be shown or changed.");
  }
  return ALL.get(id_of(whose)) ?? { ...whose, items: [], next: 1, took: null };
}

export function save(x: Kept): void {
  write(file_of(x), x);
  ALL.set(id_of(x), x);
}

// Each row is taken once. One an earlier Monland changed since is the newer
// list, so it takes the place of the one here; what only this one had is laid
// aside
export function adopt(rows: Row[]): void {
  for (const { mon, submon, row } of rows) {
    const whose = submon === undefined ? { mon } : { mon, submon };
    const items = typeof row.items === "string" ? parsed(row.items) : undefined;
    const took = mark_of(items, row.next);
    const was = ALL.get(id_of(whose));
    if (was?.took === took || UNREADABLE.has(id_of(whose))) {
      continue;
    }
    const here = was === undefined ? null : mark_of(was.items, was.next);
    if (was !== undefined && here !== took && here !== was.took) {
      const aside = "aside-" + Date.now() + "-" + file_of(whose);
      write(aside, was);
      console.error("An earlier Monland changed the list of " + id_of(whose) + " since: that one is used now, and the one here is kept in " + aside);
    }
    if (is_items(items) && typeof row.next === "number") {
      save({ ...whose, items, next: Math.max(row.next, was?.next ?? 1), took });
    } else {
      write(file_of(whose), { ...whose, items: row.items, next: row.next, took });
      hide(id_of(whose));
    }
  }
}

// a list goes a week after its mon or submon, as a backup put back can bring
// them again; one whose mon was never there stays
export function sweep(here: Set<string>, now: number): void {
  for (const x of kept()) {
    const { gone, ...rest } = x;
    if (here.has(id_of(x))) {
      (gone !== undefined || x.seen !== true) && save({ ...rest, seen: true });
    } else if (gone === undefined) {
      x.seen === true && save({ ...x, gone: now });
    } else if (now - gone > GONE_MS) {
      fs.rmSync(file_of(x), { force: true });
      ALL.delete(id_of(x));
    }
  }
}
