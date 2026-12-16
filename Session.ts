// Session
// =======
// A subagent's record in montroop.db, kept across server restarts. A
// session has runs (a message it works on until it's done with it), each
// tried again (an attempt) when its holder died; the calls of Montroop's
// tools its holder had the server run; the messages sent to it not yet
// taken in; the messages that wake its agent or the subagent that started
// it: that it's done once nothing is left under it, that it failed at
// once, what it says with the message tool; the schedules of a subagent
// that leads workers of its own.

import type { Database } from "bun:sqlite";
import type { Out } from "./Agent.ts";
import { Owner } from "./Owner.ts";
import { timer_fired, timer_say, type Timer } from "./Timer.ts";
import { SUBAGENT } from "./View.ts";
import { Wire, type Told } from "./Wire.ts";
import { wake_text, type Wake } from "./Wake.ts";

export type Status = "running" | "done" | "failed" | "stopped";

// run: a new run or attempt
type Step = "ended" | "failed" | "stop" | "run";

// A subagent (one its agent started with the subagent tool) is a session:
// it runs on its provider's driver, as its job file says (Sessions). repo:
// "" for none, its worktree then its own folder; branch: "" for none (no
// repo, or a detached worktree); account: its account at its provider (a
// Claude plan's name, "" for personal; key, an API key; chatgpt, the
// ChatGPT plan); model, effort: its own ("": the account's default);
// memory: 1 if it reads its agent's memory; write: 0 if its edit tools are
// denied; dir: its folder in Montroop's, with its log; sdk: the
// provider's session it resumes; ack: the last of its holder's events taken in; launches: its
// holders so far; unit, sock: the latest one's systemd unit and socket, as
// named at its launch; last: its latest words; script: the name of the
// token whose script started it ("": its agent); parent: the id of the
// subagent that started it ("": its agent); report: "agent" if its end
// wakes whoever started it, "none" if nothing does; ephemeral: 1 if it's
// archived once its run is over; asks: how many messages whoever started
// it has sent it, which tells which of the tasks it was given a device's
// job it started is for
export type Session = {
  id: string; name: string; agent: string; repo: string; base: string; branch: string; worktree: string;
  provider: string; account: string; model: string; effort: string; memory: number; write: number;
  dir: string; status: Status; sdk: string; ack: number; launches: number;
  unit: string; sock: string; last: string; made: number; at: number; archived: number;
  script: string; parent: string; report: Report; ephemeral: number; asks: number;
};

export type Report = "agent" | "none";

// report: what the session gave as the run's result
export type Run = { session: string; n: number; prompt: string; status: Status; attempts: number; why: string; report: string; started: number; ended: number | null };

// input: its arguments as JSON; out: what it did as JSON, null while it
// runs; kept till its holder took the result, or the session's work ended
type Called = { id: string; session: string; tool: string; input: string; out: string | null; at: number };

// queue: taken in once the run at work ends; steer: into it now
export type Mode = "queue" | "steer";

type Say = { id: string; session: string; text: string; mode: Mode; at: number };

// a wake kept to deliver: into its agent's chat, or (session) to a
// subagent (a lead, of its workers and schedules; any, of the devices'
// jobs it started), which it steers or runs again
export type Kept = Wake & { session: string };

// what the server does once a change to the record is in: deliver a wake;
// stop the calls of Montroop's tools the session still runs, its work
// over; launch the run started on the messages not taken in
export type Effect =
  | { do: "wake"; wake: Kept }
  | { do: "over" }
  | { do: "next" };

// a wake about a step (about: what makes its id, the same each time the
// step is taken)
type Note = { about: string; text: string };

// whether a device's job a session started for its latest task runs (or
// a worker's of its, for the worker's), which the server knows and the
// record doesn't
type Jobs = (session: string) => boolean;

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
  work_sessions   : ["id text primary key", "name text not null", "agent text not null", "repo text not null", "base text not null", "branch text not null", "worktree text not null", "account text not null", "model text not null", "provider text not null default ''", "effort text not null default ''", "memory integer not null default 0", "write integer not null default 1", "dir text not null", "status text not null", "sdk text not null default ''", "ack integer not null default 0", "launches integer not null default 0", "unit text not null default ''", "sock text not null default ''", "last text not null default ''", "made integer not null", "at integer not null", "archived integer not null default 0", "script text not null default ''", "report text not null default 'agent'", "ephemeral integer not null default 0", "parent text not null default ''", "asks integer not null default 0"],
  work_runs       : ["session text not null", "n integer not null", "prompt text not null", "status text not null", "attempts integer not null default 1", "why text not null default ''", "report text not null default ''", "started integer not null", "ended integer", "primary key (session, n)"],
  work_says       : ["id text primary key", "session text not null", "text text not null", "mode text not null default 'steer'", "heard integer not null default 0", "at integer not null"],
  work_calls      : ["id text primary key", "session text not null", "tool text not null", "input text not null", "out text", "at integer not null"],
  work_wakes      : ["id text primary key", "agent text not null", "text text not null", "sent integer not null default 0", "at integer not null", "session text not null default ''"],
  work_timers     : ["id text primary key", "session text not null", "timer text not null"],
};

// what an earlier version made and none reads now: a subagent's
// questions, and the calls it parked for the owner's approval
const GONE = ["work_questions", "work_asks"];

let MADE = false;

const LAST = 300;

const NOTHING = "(it said nothing)";

const WORKERS = "select name from work_sessions where parent = ?1 and archived = 0 and status = 'running'";

// what an earlier version left: its tables none reads now, and a session
// it had waiting on the owner's approval, at work again
function gone(db: Database): void {
  GONE.forEach((name) => db.run("drop table if exists " + name));
  for (const name of ["work_sessions", "work_runs"]) {
    if (db.query("select 1 from sqlite_master where type = 'table' and name = ?").get(name) !== null) {
      db.run("update " + name + " set status = 'running' where status = 'waiting'");
    }
  }
}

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

export namespace Session {

  function opened() {
    const db = Owner.open();
    if (!MADE) {
      db.transaction(() => {
        gone(db);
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

  // who it is in its agent's wakes
  export function label(s: Pick<Session, "name">): string {
    return SUBAGENT + s.name;
  }

  // a new record, its first run started on prompt
  export function add(s: Omit<Session, "status" | "sdk" | "ack" | "launches" | "unit" | "sock" | "last" | "made" | "at" | "archived" | "asks">, prompt: string): Session {
    const db = opened();
    const now = Date.now();
    db.transaction(() => {
      db.query("insert into work_sessions (id, name, agent, repo, base, branch, worktree, account, model, provider, effort, memory, write, dir, status, made, at, script, parent, report, ephemeral) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)").run(s.id, s.name, s.agent, s.repo, s.base, s.branch, s.worktree, s.account, s.model, s.provider, s.effort, s.memory, s.write, s.dir, now, now, s.script, s.parent, s.report, s.ephemeral);
      db.query("insert into work_runs (session, n, prompt, status, started) values (?, 1, ?, 'running', ?)").run(s.id, prompt, now);
    })();
    return Session.get(s.id) as Session;
  }

  export function get(id: string): Session | null {
    return (opened().query("select * from work_sessions where id = ?").get(id) as Session | null) ?? null;
  }

  // an agent's sessions not archived, or everyone's, newest first
  export function list(agent: string | null): Session[] {
    return opened().query("select * from work_sessions where (? is null or agent = ?) and archived = 0 order by made desc").all(agent, agent) as Session[];
  }

  // no fields: only at moves on, so the app sees a change to what it shows
  export function set(id: string, fields: Partial<Pick<Session, "launches" | "unit" | "sock" | "archived">>): void {
    const keys = Object.keys(fields) as Array<keyof typeof fields>;
    opened().query("update work_sessions set " + [...keys.map((k) => k + " = ?"), "at = max(at + 1, ?)"].join(", ") + " where id = ?").run(...keys.map((k) => fields[k] ?? null), Date.now(), id);
  }

  export function runs(id: string): Run[] {
    return opened().query("select * from work_runs where session = ? order by n").all(id) as Run[];
  }

  // what its first run was started on
  export function task(id: string): string {
    return (opened().query("select prompt from work_runs where session = ? order by n limit 1").get(id) as { prompt: string } | null)?.prompt ?? "";
  }

  export function run(id: string): Run | null {
    return (opened().query("select * from work_runs where session = ? order by n desc limit 1").get(id) as Run | null) ?? null;
  }

  // one event of its holder's taken into the record with its ack, in one
  // transaction: what the server does after it, none for one taken already
  export function apply(id: string, told: Told, jobs: Jobs): Effect[] {
    const db = opened();
    return db.transaction(() => {
      const s = Session.get(id);
      if (s === null || told.seq <= s.ack) {
        return [];
      }
      const out = taken(db, s, told, jobs);
      // at: later with each change, so the app sees each one
      db.query("update work_sessions set ack = ?, at = max(at + 1, ?) where id = ?").run(told.seq, Date.now(), id);
      return out;
    })();
  }

  function taken(db: Database, s: Session, { seq, ev }: Told, jobs: Jobs): Effect[] {
    const live = s.status === "running";
    if (ev.k === "began") {
      db.query("update work_sessions set sdk = ? where id = ?").run(ev.sdk, s.id);
    } else if (ev.k === "text") {
      db.query("update work_sessions set last = ? where id = ?").run(ev.text.trim().slice(-LAST), s.id);
    } else if (ev.k === "heard") {
      db.query("update work_says set heard = 1 where id = ?").run(ev.id);
    } else if (ev.k === "end") {
      // a subagent's result is its last reply
      if (ev.ok && live) {
        db.query("update work_runs set report = ? where session = ? and n = (select max(n) from work_runs where session = ?)").run(ev.text, s.id, s.id);
      }
      const to = step(db, s.id, ev.ok ? "ended" : "failed", ev.ok ? "" : ev.text);
      if (to === null) {
        return [{ do: "over" }];
      }
      const woke = noted(db, s, String(seq), to, ev.text, jobs);
      const unheard = Session.unheard(s.id);
      const next = unheard.length > 0 && rerun(db, s.id, unheard.map((say) => say.text).join("\n\n"), unheard.map((say) => say.id)) !== null;
      return [{ do: "over" }, ...woke, ...(next ? [{ do: "next" as const }] : []), ...settled(db, s.parent, jobs)];
    }
    return [];
  }

  // a step taken by the session and its latest run; the status it's in
  // now, or null if the step can't happen in the one it was in. Out of
  // work, the calls it sent are forgotten; stopped, the messages it
  // hadn't taken in are dropped; failed, its schedules are cancelled
  function step(db: Database, id: string, by: Step, why = ""): Status | null {
    const s = Session.get(id);
    const to = s === null ? null : next(s.status, by);
    if (to === null) {
      return null;
    }
    const now = Date.now();
    const end = to === "running" ? null : now;
    db.query("update work_sessions set status = ?, at = max(at + 1, ?) where id = ?").run(to, now, id);
    db.query("update work_runs set status = ?, why = case when ? = '' then why else ? end, ended = ? where session = ? and n = (select max(n) from work_runs where session = ?)").run(to, why, why, end, id, id);
    if (to !== "running") {
      db.query("delete from work_calls where session = ?").run(id);
    }
    if (to === "stopped") {
      db.query("update work_says set heard = -1 where session = ? and heard = 0").run(id);
    }
    if (to === "failed") {
      db.query("delete from work_timers where session = ?").run(id);
    }
    return to;
  }

  // a wake message kept to send, in the transaction of the step it tells,
  // to whoever started it: done once nothing is left under it (settled),
  // failed or stopped at once, a failed one naming its workers still at
  // work; one that reports to no one wakes no one
  function noted(db: Database, s: Session, about: string, to: Status, text: string, jobs: Jobs): Effect[] {
    if (to === "done") {
      return settled(db, s.id, jobs);
    }
    if (s.report === "none") {
      return [];
    }
    const left = to === "failed" ? (db.query(WORKERS + " order by made, name").all(s.id) as Array<{ name: string }>).map((w) => w.name) : [];
    return kept(db, { id: "session " + s.id + " " + about, agent: s.agent, session: s.parent, text: wake_text("subagent", s.name, to + ": " + Wire.clip(text.trim() || NOTHING) + (left.length === 0 ? "" : "\n\nIts workers still at work: " + left.join(", ") + ".")) });
  }

  // its done wake, once per run, kept once its run is done and nothing is
  // left under it (busy, and no device's job it started for its latest
  // task runs: the run its report starts tells instead)
  function settled(db: Database, id: string, jobs: Jobs): Effect[] {
    const s = Session.get(id);
    const run = Session.run(id);
    if (s === null || run === null || s.status !== "done" || s.report === "none" || busy(db, id) || jobs(id)) {
      return [];
    }
    return kept(db, { id: "session " + id + " done " + run.n + "." + run.attempts, agent: s.agent, session: s.parent, text: wake_text("subagent", s.name, "done: " + Wire.clip(run.report.trim() || NOTHING)) });
  }

  // whether a worker of its is at work, a wake waits for it, a message to
  // it isn't taken in, or it has a schedule
  function busy(db: Database, id: string): boolean {
    const row = db.query("select exists (" + WORKERS + ") or exists (select 1 from work_wakes where session = ?1 and sent = 0) or exists (select 1 from work_says where session = ?1 and heard = 0) or exists (select 1 from work_timers where session = ?1) as busy").get(id) as { busy: number };
    return row.busy === 1;
  }

  function kept(db: Database, wake: Kept): Effect[] {
    const fresh = db.query("insert or ignore into work_wakes (id, agent, session, text, at) values (?, ?, ?, ?, ?)").run(wake.id, wake.agent, wake.session, wake.text, Date.now()).changes > 0;
    return fresh ? [{ do: "wake", wake }] : [];
  }

  // a message it sends whoever started it, kept to deliver; call: its tool
  // call's id, so a call taken again keeps it once
  export function message(id: string, call: string, text: string): Effect[] {
    const s = Session.get(id);
    return s === null ? [] : kept(opened(), { id: "session " + id + " message " + call, agent: s.agent, session: s.parent, text: wake_text("subagent", s.name, "says: " + Wire.clip(text.trim())) });
  }

  // a message from whoever started it: a new task, after which a device's
  // job it started for one before keeps no word of the new one back
  export function asked(id: string): void {
    opened().query("update work_sessions set asks = asks + 1 where id = ?").run(id);
  }

  // the report of a device's job it started, kept to deliver to it (key:
  // what makes it kept once)
  export function report(id: string, key: string, text: string): Effect[] {
    const s = Session.get(id);
    return s === null ? [] : kept(opened(), { id: key, agent: s.agent, session: id, text });
  }

  // the server's own step out of work (its holder gone or never started,
  // or stopped), with the wake that tells its agent, if any, and its
  // lead's done if that left nothing under it; a stop with no note (a
  // stopped lead stopping its workers first) tells the lead nothing; null:
  // it can't be taken now
  export function move(id: string, by: "failed" | "stop", why: string, note: Note | null, jobs: Jobs): Effect[] | null {
    const db = opened();
    return db.transaction(() => {
      const s = Session.get(id);
      const to = s === null ? null : step(db, id, by, why);
      if (s === null || to === null) {
        return null;
      }
      return [{ do: "over" as const }, ...(note === null ? [] : noted(db, s, note.about, to, note.text, jobs)), ...(by === "failed" || note !== null ? settled(db, s.parent, jobs) : [])];
    })();
  }

  // a new run (prompt) or, without, the latest run tried again; says: the
  // messages it starts on, taken in as a queued one is. null: the session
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
      const s = Session.get(id);
      const run = Session.run(id);
      if (s === null || run === null || s.status !== "running") {
        return null;
      }
      db.query("update work_sessions set unit = '', sock = '', at = max(at + 1, ?) where id = ?").run(Date.now(), id);
      db.query("update work_runs set attempts = attempts + 1, why = '' where session = ? and n = ?").run(id, run.n);
      return Session.run(id);
    })();
  }

  function rerun(db: Database, id: string, prompt: string | null, says: string[]): Run | null {
    const s = Session.get(id);
    const run = Session.run(id);
    if (s === null || run === null || next(s.status, "run") === null) {
      return null;
    }
    const now = Date.now();
    // its holder not launched yet: its unit and socket are named at launch
    db.query("update work_sessions set status = 'running', unit = '', sock = '', at = max(at + 1, ?) where id = ?").run(now, id);
    if (prompt === null) {
      db.query("update work_runs set status = 'running', attempts = attempts + 1, why = '', ended = null where session = ? and n = ?").run(id, run.n);
    } else {
      db.query("insert into work_runs (session, n, prompt, status, started) values (?, ?, ?, 'running', ?)").run(id, run.n + 1, prompt, now);
    }
    const heard = db.query("update work_says set heard = 1, mode = 'queue' where id = ?");
    says.forEach((say) => heard.run(say));
    return Session.run(id);
  }

  export function call(id: string): Called | null {
    return (opened().query("select * from work_calls where id = ?").get(id) as Called | null) ?? null;
  }

  // the calls its holder sent that run or ran
  export function calls(session: string): Called[] {
    return opened().query("select * from work_calls where session = ?").all(session) as Called[];
  }

  // a call its holder sent, once; false: it came already, or the session
  // is out of work
  export function calling(c: Omit<Called, "out">): boolean {
    return opened().query("insert or ignore into work_calls (id, session, tool, input, at) select ?, ?, ?, ?, ? where exists (select 1 from work_sessions where id = ? and status = 'running')").run(c.id, c.session, c.tool, c.input, c.at, c.session).changes > 0;
  }

  export function called(id: string, out: Out): void {
    opened().query("update work_calls set out = ? where id = ?").run(JSON.stringify(out), id);
  }

  export function took(id: string): void {
    opened().query("delete from work_calls where id = ?").run(id);
  }

  // a message for the session; false: one with that id came already
  export function say(s: Say): boolean {
    return opened().query("insert or ignore into work_says (id, session, text, mode, at) values (?, ?, ?, ?, ?)").run(s.id, s.session, s.text, s.mode, s.at).changes > 0;
  }

  export function unsay(id: string): void {
    opened().query("delete from work_says where id = ?").run(id);
  }

  // every message sent to the session; heard: 1 taken in by it, 0 not
  // yet, -1 dropped (it was stopped first)
  export function says(session: string): Array<Say & { heard: number }> {
    return opened().query("select id, session, text, mode, heard, at from work_says where session = ? order by at").all(session) as Array<Say & { heard: number }>;
  }

  export function unheard(session: string): Say[] {
    return opened().query("select id, session, text, mode, at from work_says where session = ? and heard = 0 order by at").all(session) as Say[];
  }

  export function unsent(): Kept[] {
    return opened().query("select id, agent, session, text from work_wakes where sent = 0 order by at").all() as Kept[];
  }

  // whether a wake is still to deliver
  export function owed(id: string): boolean {
    return opened().query("select 1 from work_wakes where id = ? and sent = 0").get(id) !== null;
  }

  // whether a wake about the session (its end, a message of its) is still
  // to deliver to whoever started it
  export function untold(id: string): boolean {
    return opened().query("select 1 from work_wakes where substr(id, 1, length(?1)) = ?1 and sent = 0").get("session " + id + " ") !== null;
  }

  // the repos of every record, archived or not
  export function repos(): string[] {
    return (opened().query("select distinct repo from work_sessions where repo != ''").all() as Array<{ repo: string }>).map((r) => r.repo);
  }

  export function sent(id: string): void {
    opened().query("update work_wakes set sent = 1 where id = ?").run(id);
  }

  // a subagent's schedules, soonest first
  export function timers(session: string): Timer[] {
    const rows = opened().query("select timer from work_timers where session = ?").all(session) as Array<{ timer: string }>;
    return rows.map((r) => JSON.parse(r.timer) as Timer).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  export function timed(session: string, t: Timer): void {
    opened().query("insert into work_timers (id, session, timer) values (?, ?, ?)").run(t.id, session, JSON.stringify(t));
  }

  // false: the subagent has no such schedule
  export function untimed(session: string, id: string): boolean {
    return opened().query("delete from work_timers where session = ? and id = ?").run(session, id).changes > 0;
  }

  // when the next schedule of any subagent comes; null: none
  export function next_due(): number | null {
    const all = (opened().query("select timer from work_timers").all() as Array<{ timer: string }>).map((r) => Date.parse((JSON.parse(r.timer) as Timer).at));
    return all.length === 0 ? null : Math.min(...all);
  }

  // the schedules due at at, each kept as its next time (or gone) and its
  // wake kept to deliver, in one transaction; a wake taken already isn't
  // kept twice
  export function due(at: number): Effect[] {
    const db = opened();
    return db.transaction(() => {
      const rows = db.query("select id, session, timer from work_timers").all() as Array<{ id: string; session: string; timer: string }>;
      return rows.flatMap((r) => {
        const t = JSON.parse(r.timer) as Timer;
        const s = Session.get(r.session);
        if (Date.parse(t.at) > at || s === null) {
          return [];
        }
        const next = timer_fired(t, at, true);
        if (next === null) {
          db.query("delete from work_timers where id = ?").run(r.id);
        } else {
          db.query("update work_timers set timer = ? where id = ?").run(JSON.stringify(next), r.id);
        }
        return kept(db, { id: "timer " + t.id + " " + t.at, agent: s.agent, session: s.id, text: timer_say(t, at) });
      });
    })();
  }

  // a subagent stood down: its schedules cancelled and the wakes not yet
  // delivered to it dropped; how many schedules it had
  export function quiet(session: string): number {
    const db = opened();
    return db.transaction(() => {
      db.query("update work_wakes set sent = 1 where session = ? and sent = 0").run(session);
      return db.query("delete from work_timers where session = ?").run(session).changes;
    })();
  }

}
