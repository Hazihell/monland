// Submon
// ======
// A submon's record in monhive.db, kept across server restarts. A
// submon has runs (a message it works on until it's done with it), each
// tried again (an attempt) when its holder died; the calls of Monhive's
// tools its holder had the server run; the messages sent to it not yet
// taken in; the messages that wake its mon or the submon that started
// it: that it's done once nothing is left under it, that it failed at
// once, what it says with the message tool; the schedules of a submon
// that leads submons of its own.

import type { Database } from "bun:sqlite";
import type { Out } from "./protocol/model.ts";
import { Disk } from "./Disk.ts";
import { timer_fired, timer_say, type Timer } from "./lib/timer.ts";
import { Wire, type Told } from "./Wire.ts";
import { delivery_text, type Delivery } from "./lib/delivery.ts";

// who a submon is in its mon's chat
const SUBMON = "Submon ";

export type Status = "running" | "done" | "failed" | "stopped";

// run: a new run or attempt
type Step = "ended" | "failed" | "stop" | "run";

// A submon (one its mon started with the submon tool) is a session:
// it runs on its provider's driver, as its job file says (Submons). repo:
// "" for none, its worktree then its own folder; branch: "" for none (no
// repo, or a detached worktree); account: its account at its provider (a
// Claude plan's name, "" for personal; key, an API key; chatgpt, the
// ChatGPT plan); model, effort: its own ("": the account's default);
// memory: 1 if it reads its mon's memory; write: 0 if its edit tools are
// denied; dir: its folder in Monhive's, with its log; provider_session:
// the provider's session it resumes; ack: the last of its holder's events taken in; launches: its
// holders so far; unit, sock: the latest one's systemd unit and socket, as
// named at its launch; last: its latest words; script: the name of the
// token whose script started it ("": its mon); lead: the id of the
// submon that started it ("": its mon); report: "mon" if its end
// wakes whoever started it, "none" if nothing does; ephemeral: 1 if it's
// archived once its run is over; messages: how many messages whoever started
// it has sent it, which tells which of the tasks it was given a device's
// job it started is for
export type Submon = {
  id: string; name: string; mon: string; repo: string; base: string; branch: string; worktree: string;
  provider: string; account: string; model: string; effort: string; memory: number; write: number;
  dir: string; status: Status; provider_session: string; ack: number; launches: number;
  unit: string; sock: string; last: string; made: number; at: number; archived: number;
  script: string; lead: string; report: Report; ephemeral: number; messages: number;
};

export type Report = "mon" | "none";

// message: what the run was started on; result: what the submon gave as
// its result
export type Run = { submon: string; n: number; message: string; status: Status; attempts: number; why: string; result: string; started: number; ended: number | null };

// input: its arguments as JSON; out: what it did as JSON, null while it
// runs; kept till its holder took the result, or the submon's work ended
type Called = { id: string; submon: string; tool: string; input: string; out: string | null; at: number };

// queue: taken in once the run at work ends; steer: into it now
export type Mode = "queue" | "steer";

type Say = { id: string; submon: string; text: string; mode: Mode; at: number };

// a delivery kept: into its mon's chat, or (submon) to a
// submon (a lead, of its submons and schedules; any, of the devices'
// jobs it started), which it steers or runs again
export type Kept = Delivery & { submon: string };

// what the server does once a change to the record is in: a delivery;
// stop the calls of Monhive's tools the submon still runs, its work
// over; launch the run started on the messages not taken in
export type Effect =
  | { do: "deliver"; delivery: Kept }
  | { do: "over" }
  | { do: "next" };

// a delivery about a step (about: what makes its id, the same each time the
// step is taken)
type Note = { about: string; text: string };

// whether a device's job a submon started for its latest task runs (or
// a submon's of its, for the submon's), which the server knows and the
// record doesn't
type Jobs = (submon: string) => boolean;

const NEXT: Record<Status, Partial<Record<Step, Status>>> = {
  running : { ended: "done", failed: "failed", stop: "stopped" },
  done    : { run: "running" },
  failed  : { run: "running", stop: "stopped" },
  stopped : { run: "running" },
};

// each table's columns as this version makes them. A column an earlier
// version's table lacks is added to it; one it can't add (not null with no
// default) has the table rebuilt with this version's columns, its rows
// copied as far as they allow. Otherwise columns a later version added stay.
const TABLES: Record<string, string[]> = {
  submons          : ["id text primary key", "name text not null", "mon text not null", "repo text not null", "base text not null", "branch text not null", "worktree text not null", "account text not null", "model text not null", "provider text not null default ''", "effort text not null default ''", "memory integer not null default 0", "write integer not null default 1", "dir text not null", "status text not null", "provider_session text not null default ''", "ack integer not null default 0", "launches integer not null default 0", "unit text not null default ''", "sock text not null default ''", "last text not null default ''", "made integer not null", "at integer not null", "archived integer not null default 0", "script text not null default ''", "report text not null default 'mon'", "ephemeral integer not null default 0", "lead text not null default ''", "messages integer not null default 0"],
  submon_runs      : ["submon text not null", "n integer not null", "message text not null", "status text not null", "attempts integer not null default 1", "why text not null default ''", "result text not null default ''", "started integer not null", "ended integer", "primary key (submon, n)"],
  submon_messages  : ["id text primary key", "submon text not null", "text text not null", "mode text not null default 'steer'", "heard integer not null default 0", "at integer not null"],
  submon_calls     : ["id text primary key", "submon text not null", "tool text not null", "input text not null", "out text", "at integer not null"],
  submon_deliveries: ["id text primary key", "mon text not null", "text text not null", "sent integer not null default 0", "at integer not null", "submon text not null default ''"],
  submon_timers    : ["id text primary key", "submon text not null", "timer text not null"],
};

let MADE = false;

const LAST = 300;

const NOTHING = "(it said nothing)";

const LEAD_SUBMONS = "select name from submons where lead = ?1 and archived = 0 and status = 'running'";

function fit(db: Database, name: string, columns: string[]): void {
  db.run("create table if not exists " + name + " (" + columns.join(", ") + ")");
  const had = new Set((db.query("select name from pragma_table_info(?)").all(name) as { name: string }[]).map((c) => c.name));
  const missing = columns.filter((c) => !c.startsWith("primary key") && !had.has(c.split(" ")[0]));
  try {
    missing.forEach((c) => db.run("alter table " + name + " add column " + c));
  } catch (err) {
    if (!/Cannot add a/.test(String(err))) {
      throw err;
    }
    const kept = columns.map((c) => c.split(" ")[0]).filter((c) => had.has(c)).join(", ");
    db.run("drop table if exists " + name + "_new");
    db.run("create table " + name + "_new (" + columns.join(", ") + ")");
    if (kept !== "") {
      db.run("insert or ignore into " + name + "_new (" + kept + ") select " + kept + " from " + name);
    }
    db.run("drop table " + name);
    db.run("alter table " + name + "_new rename to " + name);
  }
}

export namespace Submon {

  function opened() {
    const db = Disk.open();
    if (!MADE) {
      db.transaction(() => {
        Object.entries(TABLES).forEach(([name, columns]) => fit(db, name, columns));
      })();
      MADE = true;
    }
    return db;
  }

  // what a step leads to; null: it can't happen in that status
  function next(status: Status, step: Step): Status | null {
    return NEXT[status][step] ?? null;
  }

  // who it is in its mon's wakes
  export function label(s: Pick<Submon, "name">): string {
    return SUBMON + s.name;
  }

  // a new record, its first run started on prompt
  export function add(s: Omit<Submon, "status" | "provider_session" | "ack" | "launches" | "unit" | "sock" | "last" | "made" | "at" | "archived" | "messages">, prompt: string): Submon {
    const db = opened();
    const now = Date.now();
    db.transaction(() => {
      db.query("insert into submons (id, name, mon, repo, base, branch, worktree, account, model, provider, effort, memory, write, dir, status, made, at, script, lead, report, ephemeral) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)").run(s.id, s.name, s.mon, s.repo, s.base, s.branch, s.worktree, s.account, s.model, s.provider, s.effort, s.memory, s.write, s.dir, now, now, s.script, s.lead, s.report, s.ephemeral);
      db.query("insert into submon_runs (submon, n, message, status, started) values (?, 1, ?, 'running', ?)").run(s.id, prompt, now);
    })();
    return get(s.id) as Submon;
  }

  export function get(id: string): Submon | null {
    return (opened().query("select * from submons where id = ?").get(id) as Submon | null) ?? null;
  }

  // a mon's submons not archived, or everyone's, newest first
  export function list(mon: string | null): Submon[] {
    return opened().query("select * from submons where (? is null or mon = ?) and archived = 0 order by made desc").all(mon, mon) as Submon[];
  }

  // no fields: only at moves on, so the app sees a change to what it shows
  export function set(id: string, fields: Partial<Pick<Submon, "launches" | "unit" | "sock" | "archived">>): void {
    const keys = Object.keys(fields) as Array<keyof typeof fields>;
    opened().query("update submons set " + [...keys.map((k) => k + " = ?"), "at = max(at + 1, ?)"].join(", ") + " where id = ?").run(...keys.map((k) => fields[k] ?? null), Date.now(), id);
  }

  export function runs(id: string): Run[] {
    return opened().query("select * from submon_runs where submon = ? order by n").all(id) as Run[];
  }

  // what its first run was started on
  export function task(id: string): string {
    return (opened().query("select message from submon_runs where submon = ? order by n limit 1").get(id) as { message: string } | null)?.message ?? "";
  }

  export function run(id: string): Run | null {
    return (opened().query("select * from submon_runs where submon = ? order by n desc limit 1").get(id) as Run | null) ?? null;
  }

  // one event of its holder's taken into the record with its ack, in one
  // transaction: what the server does after it, none for one taken already
  export function apply(id: string, told: Told, jobs: Jobs): Effect[] {
    const db = opened();
    return db.transaction(() => {
      const s = get(id);
      if (s === null || told.seq <= s.ack) {
        return [];
      }
      const out = taken(db, s, told, jobs);
      // at: later with each change, so the app sees each one
      db.query("update submons set ack = ?, at = max(at + 1, ?) where id = ?").run(told.seq, Date.now(), id);
      return out;
    })();
  }

  function taken(db: Database, s: Submon, { seq, ev }: Told, jobs: Jobs): Effect[] {
    const live = s.status === "running";
    if (ev.k === "began") {
      db.query("update submons set provider_session = ? where id = ?").run(ev.sdk, s.id);
    } else if (ev.k === "text") {
      db.query("update submons set last = ? where id = ?").run(ev.text.trim().slice(-LAST), s.id);
    } else if (ev.k === "heard") {
      db.query("update submon_messages set heard = 1 where id = ?").run(ev.id);
    } else if (ev.k === "end") {
      // a submon's result is its last reply
      if (ev.ok && live) {
        db.query("update submon_runs set result = ? where submon = ? and n = (select max(n) from submon_runs where submon = ?)").run(ev.text, s.id, s.id);
      }
      const to = step(db, s.id, ev.ok ? "ended" : "failed", ev.ok ? "" : ev.text);
      if (to === null) {
        return [{ do: "over" }];
      }
      const woke = noted(db, s, String(seq), to, ev.text, jobs);
      const missed = unheard(s.id);
      const next = missed.length > 0 && rerun(db, s.id, missed.map((say) => say.text).join("\n\n"), missed.map((say) => say.id)) !== null;
      return [{ do: "over" }, ...woke, ...(next ? [{ do: "next" as const }] : []), ...settled(db, s.lead, jobs)];
    }
    return [];
  }

  // a step taken by the submon and its latest run; the status it's in
  // now, or null if the step can't happen in the one it was in. Out of
  // work, the calls it sent are forgotten; stopped, the messages it
  // hadn't taken in are dropped; failed, its schedules are cancelled
  function step(db: Database, id: string, by: Step, why = ""): Status | null {
    const s = get(id);
    const to = s === null ? null : next(s.status, by);
    if (to === null) {
      return null;
    }
    const now = Date.now();
    const end = to === "running" ? null : now;
    db.query("update submons set status = ?, at = max(at + 1, ?) where id = ?").run(to, now, id);
    db.query("update submon_runs set status = ?, why = case when ? = '' then why else ? end, ended = ? where submon = ? and n = (select max(n) from submon_runs where submon = ?)").run(to, why, why, end, id, id);
    if (to !== "running") {
      db.query("delete from submon_calls where submon = ?").run(id);
    }
    if (to === "stopped") {
      db.query("update submon_messages set heard = -1 where submon = ? and heard = 0").run(id);
    }
    if (to === "failed") {
      db.query("delete from submon_timers where submon = ?").run(id);
    }
    return to;
  }

  // a wake message kept to send, in the transaction of the step it tells,
  // to whoever started it: done once nothing is left under it (settled),
  // failed or stopped at once, a failed one naming its submons still at
  // work; one that reports to no one wakes no one
  function noted(db: Database, s: Submon, about: string, to: Status, text: string, jobs: Jobs): Effect[] {
    if (to === "done") {
      return settled(db, s.id, jobs);
    }
    if (s.report === "none") {
      return [];
    }
    const left = to === "failed" ? (db.query(LEAD_SUBMONS + " order by made, name").all(s.id) as Array<{ name: string }>).map((w) => w.name) : [];
    return kept(db, { id: "submon " + s.id + " " + about, mon: s.mon, submon: s.lead, text: delivery_text("submon", s.name, to + ": " + Wire.clip(text.trim() || NOTHING) + (left.length === 0 ? "" : "\n\nIts submons still at work: " + left.join(", ") + ".")) });
  }

  // its done wake, once per run, kept once its run is done and nothing is
  // left under it (busy, and no device's job it started for its latest
  // task runs: the run its report starts tells instead)
  function settled(db: Database, id: string, jobs: Jobs): Effect[] {
    const s = get(id);
    const latest = run(id);
    if (s === null || latest === null || s.status !== "done" || s.report === "none" || busy(db, id) || jobs(id)) {
      return [];
    }
    return kept(db, { id: "submon " + id + " done " + latest.n + "." + latest.attempts, mon: s.mon, submon: s.lead, text: delivery_text("submon", s.name, "done: " + Wire.clip(latest.result.trim() || NOTHING)) });
  }

  // whether a submon of its is at work, a wake waits for it, a message to
  // it isn't taken in, or it has a schedule
  function busy(db: Database, id: string): boolean {
    const row = db.query("select exists (" + LEAD_SUBMONS + ") or exists (select 1 from submon_deliveries where submon = ?1 and sent = 0) or exists (select 1 from submon_messages where submon = ?1 and heard = 0) or exists (select 1 from submon_timers where submon = ?1) as busy").get(id) as { busy: number };
    return row.busy === 1;
  }

  function kept(db: Database, delivery: Kept): Effect[] {
    const fresh = db.query("insert or ignore into submon_deliveries (id, mon, submon, text, at) values (?, ?, ?, ?, ?)").run(delivery.id, delivery.mon, delivery.submon, delivery.text, Date.now()).changes > 0;
    return fresh ? [{ do: "deliver", delivery }] : [];
  }

  // a message it sends whoever started it, kept to deliver; call: its tool
  // call's id, so a call taken again keeps it once
  export function message(id: string, call: string, text: string): Effect[] {
    const s = get(id);
    return s === null ? [] : kept(opened(), { id: "submon " + id + " message " + call, mon: s.mon, submon: s.lead, text: delivery_text("submon", s.name, "says: " + Wire.clip(text.trim())) });
  }

  // a message from whoever started it: a new task, after which a device's
  // job it started for one before keeps no word of the new one back
  export function asked(id: string): void {
    opened().query("update submons set messages = messages + 1 where id = ?").run(id);
  }

  // the report of a device's job it started, kept to deliver to it (key:
  // what makes it kept once)
  export function report(id: string, key: string, text: string): Effect[] {
    const s = get(id);
    return s === null ? [] : kept(opened(), { id: key, mon: s.mon, submon: id, text });
  }

  // the server's own step out of work (its holder gone or never started,
  // or stopped), with the wake that tells its mon, if any, and its
  // lead's done if that left nothing under it; a stop with no note (a
  // stopped lead stopping its submons first) tells the lead nothing; null:
  // it can't be taken now
  export function move(id: string, by: "failed" | "stop", why: string, note: Note | null, jobs: Jobs): Effect[] | null {
    const db = opened();
    return db.transaction(() => {
      const s = get(id);
      const to = s === null ? null : step(db, id, by, why);
      if (s === null || to === null) {
        return null;
      }
      return [{ do: "over" as const }, ...(note === null ? [] : noted(db, s, note.about, to, note.text, jobs)), ...(by === "failed" || note !== null ? settled(db, s.lead, jobs) : [])];
    })();
  }

  // a new run (prompt) or, without, the latest run tried again; says: the
  // messages it starts on, taken in as a queued one is. null: the submon
  // is at work, or has none
  export function again(id: string, prompt: string | null, says: string[] = []): Run | null {
    const db = opened();
    return db.transaction(() => rerun(db, id, prompt, says))();
  }

  // its latest run tried again on a new holder while it's at work (its
  // holder gone); null: it can't be now
  export function retry(id: string): Run | null {
    const db = opened();
    return db.transaction(() => {
      const s = get(id);
      const latest = run(id);
      if (s === null || latest === null || s.status !== "running") {
        return null;
      }
      db.query("update submons set unit = '', sock = '', at = max(at + 1, ?) where id = ?").run(Date.now(), id);
      db.query("update submon_runs set attempts = attempts + 1, why = '' where submon = ? and n = ?").run(id, latest.n);
      return run(id);
    })();
  }

  function rerun(db: Database, id: string, prompt: string | null, says: string[]): Run | null {
    const s = get(id);
    const latest = run(id);
    if (s === null || latest === null || next(s.status, "run") === null) {
      return null;
    }
    const now = Date.now();
    // its holder not launched yet: its unit and socket are named at launch
    db.query("update submons set status = 'running', unit = '', sock = '', at = max(at + 1, ?) where id = ?").run(now, id);
    if (prompt === null) {
      db.query("update submon_runs set status = 'running', attempts = attempts + 1, why = '', ended = null where submon = ? and n = ?").run(id, latest.n);
    } else {
      db.query("insert into submon_runs (submon, n, message, status, started) values (?, ?, ?, 'running', ?)").run(id, latest.n + 1, prompt, now);
    }
    const heard = db.query("update submon_messages set heard = 1, mode = 'queue' where id = ?");
    says.forEach((say) => heard.run(say));
    return run(id);
  }

  export function call(id: string): Called | null {
    return (opened().query("select * from submon_calls where id = ?").get(id) as Called | null) ?? null;
  }

  // the calls its holder sent that run or ran
  export function calls(submon: string): Called[] {
    return opened().query("select * from submon_calls where submon = ?").all(submon) as Called[];
  }

  // a call its holder sent, once; false: it came already, or the submon
  // is out of work
  export function calling(c: Omit<Called, "out">): boolean {
    return opened().query("insert or ignore into submon_calls (id, submon, tool, input, at) select ?, ?, ?, ?, ? where exists (select 1 from submons where id = ? and status = 'running')").run(c.id, c.submon, c.tool, c.input, c.at, c.submon).changes > 0;
  }

  export function called(id: string, out: Out): void {
    opened().query("update submon_calls set out = ? where id = ?").run(JSON.stringify(out), id);
  }

  export function took(id: string): void {
    opened().query("delete from submon_calls where id = ?").run(id);
  }

  // a message for the submon; false: one with that id came already
  export function say(s: Say): boolean {
    return opened().query("insert or ignore into submon_messages (id, submon, text, mode, at) values (?, ?, ?, ?, ?)").run(s.id, s.submon, s.text, s.mode, s.at).changes > 0;
  }

  export function unsay(id: string): void {
    opened().query("delete from submon_messages where id = ?").run(id);
  }

  // every message sent to the submon; heard: 1 taken in by it, 0 not
  // yet, -1 dropped (it was stopped first)
  export function says(submon: string): Array<Say & { heard: number }> {
    return opened().query("select id, submon, text, mode, heard, at from submon_messages where submon = ? order by at").all(submon) as Array<Say & { heard: number }>;
  }

  export function unheard(submon: string): Say[] {
    return opened().query("select id, submon, text, mode, at from submon_messages where submon = ? and heard = 0 order by at").all(submon) as Say[];
  }

  export function unsent(): Kept[] {
    return opened().query("select id, mon, submon, text from submon_deliveries where sent = 0 order by at").all() as Kept[];
  }

  // whether a wake is still to deliver
  export function owed(id: string): boolean {
    return opened().query("select 1 from submon_deliveries where id = ? and sent = 0").get(id) !== null;
  }

  // whether a wake about the submon (its end, a message of its) is still
  // to deliver to whoever started it
  export function untold(id: string): boolean {
    return opened().query("select 1 from submon_deliveries where substr(id, 1, length(?1)) = ?1 and sent = 0").get("submon " + id + " ") !== null;
  }

  // the repos of every record, archived or not
  export function repos(): string[] {
    return (opened().query("select distinct repo from submons where repo != ''").all() as Array<{ repo: string }>).map((r) => r.repo);
  }

  export function sent(id: string): void {
    opened().query("update submon_deliveries set sent = 1 where id = ?").run(id);
  }

  // a submon's schedules, soonest first
  export function timers(submon: string): Timer[] {
    const rows = opened().query("select timer from submon_timers where submon = ?").all(submon) as Array<{ timer: string }>;
    return rows.map((r) => JSON.parse(r.timer) as Timer).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  export function timed(submon: string, t: Timer): void {
    opened().query("insert into submon_timers (id, submon, timer) values (?, ?, ?)").run(t.id, submon, JSON.stringify(t));
  }

  // false: the submon has no such schedule
  export function untimed(submon: string, id: string): boolean {
    return opened().query("delete from submon_timers where submon = ? and id = ?").run(submon, id).changes > 0;
  }

  // when the next schedule of any submon comes; null: none
  export function next_due(): number | null {
    const all = (opened().query("select timer from submon_timers").all() as Array<{ timer: string }>).map((r) => Date.parse((JSON.parse(r.timer) as Timer).at));
    return all.length === 0 ? null : Math.min(...all);
  }

  // the schedules due at at, each kept as its next time (or gone) and its
  // wake kept to deliver, in one transaction; a wake taken already isn't
  // kept twice
  export function due(at: number): Effect[] {
    const db = opened();
    return db.transaction(() => {
      const rows = db.query("select id, submon, timer from submon_timers").all() as Array<{ id: string; submon: string; timer: string }>;
      return rows.flatMap((r) => {
        const t = JSON.parse(r.timer) as Timer;
        const s = get(r.submon);
        if (Date.parse(t.at) > at || s === null) {
          return [];
        }
        const next = timer_fired(t, at, true);
        if (next === null) {
          db.query("delete from submon_timers where id = ?").run(r.id);
        } else {
          db.query("update submon_timers set timer = ? where id = ?").run(JSON.stringify(next), r.id);
        }
        return kept(db, { id: "timer " + t.id + " " + t.at, mon: s.mon, submon: s.id, text: timer_say(t, at) });
      });
    })();
  }

  // a submon stood down: its schedules cancelled and the wakes not yet
  // delivered to it dropped; how many schedules it had
  export function quiet(submon: string): number {
    const db = opened();
    return db.transaction(() => {
      db.query("update submon_deliveries set sent = 1 where submon = ? and sent = 0").run(submon);
      return db.query("delete from submon_timers where submon = ?").run(submon).changes;
    })();
  }

}
