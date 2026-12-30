import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { FRESH, type Setup } from "./format.ts";
import { words_of } from "./history.ts";
import type { Item, Stage } from "./item.ts";
import { MOST, type List } from "./list.ts";
import { details } from "./title.ts";
import { each_once, type Topic } from "./topics.ts";
import { begins, type Report, type Work } from "./work.ts";

export type Whose = { mon: string; submon?: string };

export type Kept = Whose & List;

type Filed = Omit<Item, "stage" | "needs"> & { state: "open" | "doing" | "waiting" | "done"; since?: number; ask?: string; options?: string[]; stage?: unknown };

// took: names the row of Monland's old table this came from, null for none;
// seen: its mon or submon was among those there; gone: since when it isn't
type ListFile = Whose & { items: Filed[]; next: number; took: string | null; seen?: true; gone?: number; wrote?: Array<[number, string]> };

type Row = Whose & { row: Record<string, unknown> };

const GONE_MS = 7 * 864e5;
const UNCHECKED_MS = 7 * 864e5;
const VERSION = 2;
const SETUP = "formats.json";
const BACKUP = "before-tasks-db";
const NAME = /^(?:mon|submon)-[\w-]+\.json$/;
const RESULTS = ["done", "missing", "different"];
const STATES = ["open", "doing", "done"];
const WHENS = ["every", "ask", "never"];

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
const is_files = (x: unknown): boolean => every(x, (f) => is_text(f.name, f.url));
const is_part = (x: Loose): boolean => is_text(x.name, x.says) && typeof x.picture === "boolean";

const is_result = (x: unknown): boolean => is_loose(x) && RESULTS.some((r) => r === x.is) && is_text(x.proof) && is_number(x.at) && maybe(x.picture, is_text);

function is_spec(x: unknown): boolean {
  return is_loose(x) && every(x.lines, (l) => is_number(l.n) && is_text(l.text) && maybe(l.part, is_number) && maybe(l.result, is_result)) && maybe(x.not, is_text) && maybe(x.builder, is_text)
    && maybe(x.format, (f) => is_loose(f) && is_text(f.id, f.name) && every(f.parts, (p) => is_part(p) && maybe(p.none, is_text) && maybe(p.pictures, is_files)))
    && (x.$ === "asked" ? is_text(x.id) && is_number(x.since)
      : x.$ === "approved" && is_number(x.at)
        && every(x.asks, (a) => is_text(a.id, a.why) && is_number(a.since) && maybe(a.alone, (s) => is_loose(s) && is_text(s.words) && is_number(s.at)) && (a.n === null ? is_text(a.now) : is_number(a.n) && is_text_or_null(a.now)))
        && every(x.past, (c) => is_number(c.at, c.n) && is_text_or_null(c.was) && is_text_or_null(c.now)));
}

const is_check = (x: unknown): boolean => is_loose(x) && [x.changed, x.where, x.untested].every((t) => maybe(t, is_text)) && maybe(x.look, (l) => is_files([l])) && maybe(x.pictures, is_files);
const is_said = (x: unknown): boolean => every(x, (s) => is_text(s.why) && is_number(s.at) && maybe(s.request, is_text));

const is_base = (x: Loose): boolean => is_number(x.id) && is_text(x.text) && is_text_or_null(x.topic) && maybe(x.note, is_text) && maybe(x.files, is_files) && maybe(x.links, is_files) && maybe(x.spec, is_spec) && maybe(x.check, is_check) && maybe(x.said, is_said) && maybe(x.topic_at, is_number) && maybe(x.unheard, (u) => Array.isArray(u) && is_text(...(u as unknown[])));
const is_options = (x: unknown): boolean => Array.isArray(x) && x.every((o: unknown) => is_text(o));

function is_stage(x: unknown): x is Stage {
  return is_loose(x) && (x.state === "open" || (x.state === "doing" && maybe(x.since, is_number)) || (x.state === "check" && is_number(x.since))
    || (x.state === "done" && is_loose(x.closed) && (is_number(x.closed.before) || (is_number(x.closed.at) && (x.closed.by === "user" || x.closed.by === "mon") && maybe(x.closed.why, is_text) && maybe(x.closed.since, is_number)))));
}

const is_item = (x: unknown): x is Item => is_loose(x) && is_base(x) && is_stage(x.stage) && maybe(x.needs, (n) => is_loose(n) && is_number(n.since) && maybe(n.ask, is_text) && maybe(n.options, is_options));

const is_filed = (x: Loose): boolean => is_base(x) && (x.state === "waiting" ? is_number(x.since) && maybe(x.ask, is_text) && maybe(x.options, is_options) : STATES.some((s) => s === x.state));

const is_version = (x: Loose): boolean => is_number(x.n, x.at) && is_loose(x.format) && is_text(x.format.id, x.format.name, x.format.use) && every(x.format.parts, is_part)
  && (x.format.mons === "all" || (Array.isArray(x.format.mons) && x.format.mons.every((m: unknown) => is_text(m))));

const is_setup = (x: unknown): x is Setup => is_loose(x) && WHENS.some((w) => w === x.when) && every(x.formats, (f) => is_loose(f.now) && is_version(f.now) && every(f.past, is_version));

const is_items = (x: unknown): x is Filed[] => every(x, is_filed);

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const is_file = (x: unknown): x is ListFile => is_loose(x) && is_text(x.mon) && maybe(x.submon, is_text) && is_number(x.next) && is_text_or_null(x.took) && is_items(x.items)
  && maybe(x.wrote, (w) => Array.isArray(w) && w.every((one: unknown) => Array.isArray(one) && is_number(one[0]) && is_text(one[1])));

const mark_of = (x: unknown): string => Bun.hash(JSON.stringify(x)).toString(36);

// the version before knows no ask: it stands over the note there
function filed({ stage, needs, ...rest }: Item): Filed {
  const { state } = stage;
  const { ask } = needs ?? {};
  return { ...rest, ...(ask === undefined ? {} : { note: details(ask, rest.note) }), ...(needs !== undefined && state !== "done" ? { state: "waiting", ...needs } : { state: state === "check" ? "done" : state }), stage };
}

// what the version before changed of an item is in its state, and the stage is
// as this one left it
function unfiled({ state, since, ask, options, stage, ...rest }: Filed, now: number): Item {
  // it wrote other details over the question, which may be an old one by now:
  // it stands among them, no longer as what is asked
  const lost = ask !== undefined && rest.note?.includes(ask) !== true;
  const all = lost ? { ...rest, note: details(rest.note ?? ask, ask) } : rest;
  const was = is_stage(stage) ? stage : null;
  switch (state) {
    case "waiting": return { ...all, stage: was?.state === "doing" ? was : { state: "open" }, needs: { since: since ?? now, ...(ask === undefined || lost ? {} : { ask }), ...(options === undefined ? {} : { options }) } };
    case "done": return { ...all, stage: was?.state === "done" || was?.state === "check" ? was : { state, closed: { before: now } } };
    default: return { ...all, stage: was?.state === state ? was : { state } };
  }
}

const TABLES = [
  "create table if not exists lists (id text primary key, mon text not null, submon text, next integer not null, took text, as_took integer not null default 0, seen integer not null default 0, gone integer)",
  "create table if not exists tasks (list text not null, id integer not null, pos integer not null, closed integer, words text, body text not null, primary key (list, id))",
  "create index if not exists tasks_closed on tasks (list, closed, id) where closed is not null",
  "create table if not exists works (submon text primary key, list text not null, task integer not null, name text not null, role text not null, lead text, made integer not null)",
  "create index if not exists works_task on works (list, task)",
  "create table if not exists work_runs (submon text not null, run integer not null, status text not null, began integer not null, spent integer not null, at integer not null, line text, ok integer, report text, primary key (submon, run))",
];

type ListRow = { id: string; mon: string; submon: string | null; next: number; took: string | null; as_took: number; seen: number; gone: number | null };
type TaskRow = { id: number; pos: number; body: string };
type WorkRow = { submon: string; list: string; task: number; name: string; role: string; lead: string | null; branch: string | null; made: number };
type RunRow = { submon: string; run: number; status: Work["status"]; began: number; spent: number; at: number; line: string | null; ok: number | null; report: string | null };

const UNREADABLE = new Set<string>();
let SET: Setup | null = FRESH;
let DB: Database;

function hide(id: string): void {
  console.error("This version can't read the list of " + id + ", so it stays as it is.");
  UNREADABLE.add(id);
}

function row_of(id: string): ListRow | undefined {
  return DB.query<ListRow, [string]>("select * from lists where id = ?").get(id) ?? undefined;
}

function number_of(sql: string, ...given: string[]): number {
  return DB.query<{ n: number | null }, string[]>(sql).get(...given)?.n ?? 0;
}

const whose_of = ({ mon, submon }: ListRow): Whose => (submon === null ? { mon } : { mon, submon });

function rows(where: string, ...given: Array<string | number>): Item[] {
  return DB.query<TaskRow, Array<string | number>>("select body from tasks where list = ?1 and " + where).all(...given).map(({ body }) => parsed(body)).filter(is_item);
}

function put(list: string, was: Item[], now: Item[]): void {
  const ids = JSON.stringify([...was, ...now].map((i) => i.id));
  const had = new Map(DB.query<TaskRow, [string, string]>("select id, pos, body from tasks where list = ? and id in (select value from json_each(?))").all(list, ids).map((r) => [r.id, r]));
  const places = now.flatMap((i) => had.get(i.id)?.pos ?? []).sort((a, b) => a - b);
  const last = number_of("select max(pos) as n from tasks where list = ?", list);
  now.forEach((item, k) => {
    const pos = places.at(k) ?? last + 1 + k;
    const body = JSON.stringify(item);
    const is = had.get(item.id);
    if (is?.pos !== pos || is.body !== body) {
      const closed = item.stage.state !== "done" ? null : "at" in item.stage.closed ? item.stage.closed.at : item.stage.closed.before;
      DB.query("insert or replace into tasks (list, id, pos, closed, words, body) values (?, ?, ?, ?, ?, ?)").run(list, item.id, pos, closed, closed === null ? null : words_of(item, reports(list, item.id)), body);
    }
  });
  was.filter((i) => !now.some((x) => x.id === i.id)).forEach((i) => {
    DB.query("delete from tasks where list = ? and id = ?").run(list, i.id);
    drop_works("list = ? and task = ?", list, i.id);
  });
}

function drop_works(where: string, ...given: Array<string | number>): void {
  DB.query("delete from work_runs where submon in (select submon from works where " + where + ")").run(...given);
  DB.query("delete from works where " + where).run(...given);
}

// a list the way the version before reads it, for as long as someone may go
// back to it: wrote tells, item by item, what that one changed since
function file(id: string, most = MOST): ListFile {
  const { next, took, seen, gone, ...row } = row_of(id) as ListRow;
  const items = rows("id in (select id from tasks where list = ?1 order by closed is not null, closed desc, id desc limit max(?2, (select count(*) from tasks where list = ?1 and closed is null))) order by pos", id, most).map(filed);
  return { ...whose_of({ ...row, next, took, seen, gone }), items, next, took, ...(seen === 0 ? {} : { seen: true as const }), ...(gone === null ? {} : { gone }), wrote: items.map((i) => [i.id, mark_of(i)]) };
}

function put_list(whose: Whose, next: number, more: Partial<Pick<ListRow, "took" | "as_took" | "seen" | "gone">>): void {
  const id = id_of(whose);
  const { took = null, seen = 0, gone = null } = row_of(id) ?? {};
  const now = { took, as_took: 0, seen, gone, ...more };
  DB.query("insert or replace into lists (id, mon, submon, next, took, as_took, seen, gone) values (?, ?, ?, ?, ?, ?, ?, ?)").run(id, whose.mon, whose.submon ?? null, next, now.took, now.as_took, now.seen, now.gone);
}

const is_as_written = ({ items, wrote = [] }: ListFile): boolean => items.length === wrote.length && items.every((i, k) => i.id === wrote[k][0] && mark_of(i) === wrote[k][1]);

// whether the list changed by it
function taken(x: ListFile): boolean {
  const { mon, submon, items, next, wrote = [], took, seen, gone } = x;
  const whose: Whose = submon === undefined ? { mon } : { mon, submon };
  const id = id_of(whose);
  const is = row_of(id);
  if (is === undefined) {
    put_list(whose, next, { took, as_took: took === mark_of([items, next]) ? 1 : 0, seen: seen === true ? 1 : 0, gone: gone ?? null });
    put(id, [], items.map((i) => unfiled(i, Date.now())));
    return true;
  }
  const marks = new Map(wrote);
  const same = (i: Filed) => marks.get(i.id) === mark_of(i);
  if (next <= is.next && is_as_written(x)) {
    return false;
  }
  const was = rows("(closed is null or id in (select value from json_each(?2)))", id, JSON.stringify([...marks.keys(), ...items.map((i) => i.id)]));
  const here = items.flatMap((i) => (same(i) ? was.filter((w) => w.id === i.id) : [unfiled(i, Date.now())]));
  // a done one it removed from a full list, to make room, stays, in the history
  // or to check
  const left = was.filter((w) => !items.some((i) => i.id === w.id) && (!marks.has(w.id) || ((w.stage.state === "done" || w.stage.state === "check") && wrote.length >= MOST)));
  put(id, was, [...here, ...left]);
  put_list(whose, Math.max(next, is.next), {});
  return true;
}

// what this version wrote isn't what was there before it
const is_ours = (name: string): boolean => {
  const x = parsed(fs.readFileSync(name, "utf8"));
  return is_file(x) && x.wrote !== undefined && is_as_written(x);
};

function back_up(names: string[]): void {
  fs.mkdirSync(BACKUP, { recursive: true, mode: 0o700 });
  for (const name of names.filter((n) => !is_ours(n))) {
    fs.copyFileSync(name, BACKUP + "/" + name + ".new");
    fs.renameSync(BACKUP + "/" + name + ".new", BACKUP + "/" + name);
  }
}

// before there was To check a mon closed what it had released, and the user
// never said it was right
function to_check(now: number): void {
  for (const row of DB.query<ListRow, []>("select * from lists where submon is null").all()) {
    const was = rows("id in (select id from tasks where list = ?1 and closed >= ?2 and json_extract(body, '$.stage.closed.by') = 'mon' order by closed desc limit ?3) order by pos", row.id, now - UNCHECKED_MS, MOST);
    if (was.length > 0) {
      put(row.id, was, was.map((i) => ({ ...i, stage: { state: "check", since: i.stage.state === "done" && "at" in i.stage.closed ? i.stage.closed.at : now }, check: {} })));
      write(file_of(whose_of(row)), file(row.id));
    }
  }
}

export const in_one = (change: () => void): void => DB.transaction(change).immediate();

export function load(): void {
  if (fs.existsSync(SETUP)) {
    const x = parsed(fs.readFileSync(SETUP, "utf8"));
    SET = is_setup(x) ? x : null;
    SET === null && console.error("This version can't read " + SETUP + ", so it stays as it is, and specs have the format they come with.");
  }
  const names = fs.readdirSync(".").filter((n) => NAME.test(n));
  DB = new Database("tasks.db", { create: true, strict: true });
  const moved = number_of("select user_version as n from pragma_user_version");
  if (moved === 0 && names.length > 0) {
    back_up([...names, SETUP].filter((name) => fs.existsSync(name)));
  }
  in_one(() => {
    TABLES.forEach((made) => DB.run(made));
    number_of("select count(*) as n from pragma_table_info('works') where name = 'branch'") === 0 && DB.run("alter table works add column branch text");
    for (const name of names) {
      const text = fs.readFileSync(name, "utf8");
      const x = parsed(text);
      const id = name.replace(/^\w+-|\.json$/g, "");
      if (!is_file(x)) {
        row_of(id) === undefined && hide(id);
      } else if (taken(x) || JSON.stringify(file(id)) !== text) {
        write(name, file(id));
      }
    }
    if (moved < VERSION) {
      to_check(Date.now());
      DB.run("pragma user_version = " + VERSION);
    }
  });
  for (const { id } of DB.query<ListRow, []>("select * from lists").all()) {
    rows("closed is null", id).length < number_of("select count(*) as n from tasks where list = ? and closed is null", id) && hide(id);
  }
}

export function setup(): Setup {
  return SET ?? FRESH;
}

export function set_up(x: Setup): void {
  if (SET === null) {
    throw new Error("A later version of Monland wrote the formats and this one can't read them, so they can't be changed.");
  }
  write(SETUP, x);
  SET = x;
}

export function submons_kept(): Whose[] {
  return DB.query<ListRow, []>("select * from lists where submon is not null").all().map(whose_of);
}

export const is_readable = (whose: Whose): boolean => !UNREADABLE.has(id_of(whose));

// of a mon's done ones, those ids name; a submon's list has them all
export function read(whose: Whose, ids: number[] = []): Kept {
  if (!is_readable(whose)) {
    throw new Error("A later version of Monland wrote this todo list and this one can't read it, so it can't be shown or changed.");
  }
  const id = id_of(whose);
  const items = whose.submon !== undefined ? rows("true order by pos", id) : rows("(closed is null or id in (select value from json_each(?2))) order by pos", id, JSON.stringify(ids));
  return { ...whose, items, next: row_of(id)?.next ?? 1 };
}

export function save(was: Kept, now: Kept): void {
  in_one(() => {
    put_list(now, now.next, {});
    put(id_of(now), was.items, now.items);
    write(file_of(now), file(id_of(now)));
  });
}

export function done_many(whose: Whose): number {
  return number_of("select count(*) as n from tasks where list = ? and closed is not null", id_of(whose));
}

export function done_last(whose: Whose, most: number, terms: string[] = [], after = { at: Number.MAX_SAFE_INTEGER, id: 0 }): Item[] {
  return rows("closed is not null and (closed, id) < (?4, ?5) and not exists (select 1 from json_each(?2) where instr('#' || tasks.id || char(10) || words, value) = 0) order by closed desc, id desc limit ?3", id_of(whose), JSON.stringify(terms), most, after.at, after.id);
}

// of all a mon's tasks, the last used first
export function topics(mon: string): Topic[] {
  return each_once(DB.query<{ name: string; past: number }, [string]>("select json_extract(body, '$.topic') as name, min(closed is not null) as past from tasks where list = ? and name is not null group by name order by max(coalesce(json_extract(body, '$.topic_at'), 0)) desc, max(id) desc").all(mon)
    .map(({ name, past }) => ({ name, ...(past === 1 ? { past: true } : {}) })));
}

type On = { mon: string; task: number; role: string };

export function reports(mon: string, task: number): Report[] {
  return DB.query<RunRow & { role: string }, [string, number]>("select w.role, r.* from works w join work_runs r using (submon) where w.list = ? and w.task = ? order by w.made, w.rowid, r.run").all(mon, task)
    .map(({ role, line, report }) => ({ role, ...(line === null ? {} : { line }), ...(report === null ? {} : { report }) }));
}

export function task_of(submon: string): On | null {
  const row = DB.query<WorkRow, [string]>("select * from works where submon = ?").get(submon);
  return row === null ? null : { mon: row.list, task: row.task, role: row.role };
}

export function team_of({ mon, task }: Omit<On, "role">): string[] {
  return DB.query<WorkRow, [string, number]>("select * from works where list = ? and task = ?").all(mon, task).map((w) => w.submon);
}

// those of a mon's tasks that began, by task, in the order they did
export function works(mon: string, tasks: number[]): Map<number, Work[]> {
  const ids = JSON.stringify(tasks);
  const by = new Map<string, RunRow[]>();
  DB.query<RunRow, [string, string]>("select r.* from work_runs r join works w using (submon) where w.list = ? and w.task in (select value from json_each(?)) order by r.run").all(mon, ids).forEach((r) => by.set(r.submon, [...by.get(r.submon) ?? [], r]));
  const out = new Map<number, Work[]>();
  for (const { submon, task, name, role, lead, made } of DB.query<WorkRow, [string, string]>("select * from works where list = ? and task in (select value from json_each(?)) order by made, rowid").all(mon, ids)) {
    const all = by.get(submon) ?? [];
    const last = all.at(-1);
    if (last === undefined) {
      continue;
    }
    const { status, line, ok, report, at, began } = last;
    const says = report === null ? undefined : begins(report);
    out.set(task, [...out.get(task) ?? [], {
      submon, name, role, status, from: made, ...(began === made ? {} : { again: began }), since: at, spent: all.reduce((sum, r) => sum + r.spent, 0),
      ...(lead === null ? {} : { under: lead }), ...(line === null || status === "running" ? {} : { line, ok: ok === 1 }), ...(says === undefined ? {} : { says }),
    }]);
  }
  return out;
}

export function put_work(submon: string, { mon, task, name, role, lead }: On & { name: string; lead: string | null }, now: number): void {
  DB.query("insert or ignore into works (submon, list, task, name, role, lead, made) values (?, ?, ?, ?, ?, ?, ?)").run(submon, mon, task, name, role, lead, now);
}

export function is_coded(mon: string, task: number): boolean {
  return number_of("select count(*) as n from works where list = ? and task = ? and branch is not null", mon, String(task)) > 0;
}

// what it says that is new: null for one that came before, or comes late
export function put_run({ submon, run, status, at, branch, report }: { submon: string; run: number; status: Work["status"]; at: number; branch?: string; report?: string }): "first" | "again" | "over" | null {
  const none = number_of("select count(*) as n from work_runs where submon = ?", submon) === 0;
  const is = DB.query<RunRow, [string, number]>("select * from work_runs where submon = ? and run = ?").get(submon, run);
  const ran = is?.status === "running";
  if (is !== null && (at < is.at || (at === is.at && !ran) || (ran && status === "running"))) {
    return null;
  }
  const over = status !== "running";
  DB.query("insert or replace into work_runs (submon, run, status, began, spent, at, line, ok, report) values (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(submon, run, status, over ? is?.began ?? at : at, (is?.spent ?? 0) + (over && ran ? at - is.began : 0), at, is?.line ?? null, is?.ok ?? null, report ?? null);
  none && DB.query("update works set made = ?, branch = ? where submon = ?").run(at, branch ?? null, submon);
  return over ? "over" : none ? "first" : "again";
}

export function put_result(submon: string, { line, ok }: { line: string; ok: boolean }): void {
  DB.query("update work_runs set line = ?2, ok = ?3 where submon = ?1 and run = (select max(run) from work_runs where submon = ?1)").run(submon, line, ok ? 1 : 0);
}

// what a submon said of a task that is over is found in its history too
export function reword(mon: string, item: Item): void {
  DB.query("update tasks set words = ? where list = ? and id = ? and closed is not null").run(words_of(item, reports(mon, item.id)), mon, item.id);
}

export function running(): Array<{ submon: string; run: number; at: number }> {
  return DB.query<{ submon: string; run: number; at: number }, []>("select submon, run, at from work_runs where status = 'running'").all();
}

export function last_run(): number {
  return number_of("select max(at) as n from work_runs");
}

// Each row is taken once. One an earlier Monland changed since is the newer
// list, so it takes the place of the one here, but for its history; what only
// this one had is laid aside
export function adopt(old: Row[]): void {
  for (const { mon, submon, row } of old) {
    const whose = submon === undefined ? { mon } : { mon, submon };
    const id = id_of(whose);
    const items = typeof row.items === "string" ? parsed(row.items) : undefined;
    const took = mark_of([items, row.next]);
    const was = row_of(id);
    if (was?.took === took || UNREADABLE.has(id)) {
      continue;
    }
    if (was?.as_took === 0) {
      const aside = "aside-" + Date.now() + "-" + file_of(whose);
      write(aside, file(id, Number.MAX_SAFE_INTEGER));
      console.error("An earlier Monland changed the list of " + id + " since: that one is used now, and the one here is kept in " + aside);
    }
    if (is_items(items) && typeof row.next === "number") {
      const next = Math.max(row.next, was?.next ?? 1);
      in_one(() => {
        put(id, read(whose, items.map((i) => i.id)).items, items.map((i) => unfiled(i, Date.now())));
        put_list(whose, next, { took, as_took: 1 });
        write(file_of(whose), file(id));
      });
    } else {
      in_one(() => {
        drop(id);
        write(file_of(whose), { ...whose, items: row.items, next: row.next, took });
      });
      hide(id);
    }
  }
}

function drop(id: string): void {
  drop_works("list = ?", id);
  DB.query("delete from tasks where list = ?").run(id);
  DB.query("delete from lists where id = ?").run(id);
}

// a list goes a week after its mon or submon, as a backup put back can bring
// them again; one whose mon was never there stays
export function sweep(here: Set<string>, now: number): void {
  for (const row of DB.query<ListRow, []>("select * from lists").all()) {
    const { id, seen, gone, as_took } = row;
    const is = here.has(id);
    if (UNREADABLE.has(id)) {
      continue;
    }
    if (!is && gone !== null && now - gone > GONE_MS) {
      fs.rmSync(file_of(whose_of(row)), { force: true });
      in_one(() => drop(id));
    } else if (is ? gone !== null || seen === 0 : gone === null && seen === 1) {
      in_one(() => {
        put_list(whose_of(row), row.next, { as_took, seen: 1, gone: is ? null : now });
        write(file_of(whose_of(row)), file(id));
      });
    }
  }
}
