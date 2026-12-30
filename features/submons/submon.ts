// Submon
// ======
// A submon's record in monland.db, kept across server restarts. A
// submon has runs (a message it works on until it's done with it), each
// tried again (an attempt) when its holder died; the calls of Monland's
// tools its holder had the server run; the messages sent to it not yet
// taken in; the messages that wake its mon or the submon that started
// it: that it's done once nothing is left under it, that it failed at
// once, what it says with the message tool; the schedules of a submon
// that leads submons of its own.

import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { SubmonDetail, SubmonMode as Mode, SubmonRun, SubmonStatus as Status } from "../../protocol/app.ts";
import type { Out } from "../../protocol/model.ts";
import { Disk } from "../../core/disk/disk.ts";
import { Team } from "../../core/team/team.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import type { AddonId, Link, LinkedRun } from "../../protocol/addon.ts";
import { timer_fired, timer_say, timer_stored, type Timer } from "../../lib/timer.ts";
import { TIMER } from "../../lib/timer-stored.ts";
import { Wire, type Told } from "../../protocol/hold.ts";
import { delivery_text, type Delivery } from "../../lib/delivery.ts";

// who a submon is in its mon's chat
const SUBMON = "Submon ";

// run: a new run or attempt
type Step = "ended" | "failed" | "stop" | "run";

export type Place = { repo: null; base: null; branch: null } | { repo: string; base: string; branch: string | null };

const ID = z.string().brand<"SubmonId">();
const MON = z.string().brand<"MonId">();
const NAMED = Disk.none(z.string());
const STATUS = z.enum(["running", "done", "failed", "stopped"]);
const REPORT = z.enum(["mon", "none"]).catch("mon");
const ADDON = z.string().brand<"AddonId">();
const LINKED = z.discriminatedUnion("$", [
  z.object({ $: z.literal("link"), addon: ADDON, key: z.string(), label: z.string(), mark: z.string().optional() }),
  z.object({ $: z.literal("owed"), addon: ADDON, given: z.record(z.string(), z.unknown()).optional() }),
]);
const LINKS = Disk.none(Disk.json(z.array(LINKED))).transform((all) => all ?? []).catch([]);

// A submon (one its mon started with the submon tool) is a session:
// it runs on its provider's driver, as its job file says (Submons). repo:
// null for none, its worktree then its own folder; branch: null for a
// detached worktree; account: its account at its provider (a Claude plan's
// name, "" for personal; key, an API key; chatgpt, the ChatGPT plan);
// model, effort: its own ("": the account's default); memory: whether it
// reads its mon's memory; write: false if its edit tools are denied; dir:
// its folder in Monland's, with its log; provider_session: the provider's
// session it resumes; ack: the last of its holder's events taken in;
// launches: its holders so far; unit, sock: the latest one's systemd unit and socket, as
// named at its launch; last: its latest words; script: the name of the
// token whose script started it (null: its mon); lead: the id of the
// submon that started it (null: its mon); report: "mon" if its end
// wakes whoever started it, "none" if nothing does; ephemeral: whether it's
// archived once its run is over; messages: how many messages whoever started
// it has sent it, which tells which of the tasks it was given a device's
// job it started is for
const SUBMON_ROW = z.object({
  id: ID, name: z.string(), mon: MON, repo: NAMED, base: z.string(), branch: NAMED, worktree: z.string(),
  provider: z.string(), account: z.string(), model: z.string(), effort: z.string(), memory: Disk.FLAG, write: Disk.FLAG,
  dir: z.string(), status: STATUS, provider_session: NAMED, ack: z.number(), launches: z.number(),
  unit: z.string(), sock: z.string(), last: z.string(), made: z.number(), at: z.number(), archived: Disk.FLAG,
  script: NAMED, lead: Disk.none(ID), report: REPORT, ephemeral: Disk.FLAG, messages: z.number(), link: LINKS,
}).transform(({ repo, base, branch, ...s }) => {
  const at: Place = repo === null ? { repo, base: null, branch: null } : { repo, base, branch };
  return { ...s, ...at };
});

export type Submon = z.infer<typeof SUBMON_ROW>;

type Made = Omit<Submon, "repo" | "base" | "branch" | "status" | "provider_session" | "ack" | "launches" | "unit" | "sock" | "last" | "made" | "at" | "archived" | "messages" | "link"> & Place & { link?: Submon["link"] };

export type Report = Submon["report"];

const RUN = { n: z.number(), message: z.string() };
const RAN = { attempts: z.number(), why: z.string(), result: z.string(), started: z.number(), resumed: z.number().nullable() };
const RUN_ROW: z.ZodType<SubmonRun> = z.discriminatedUnion("status", [
  z.object({ ...RUN, status: z.literal("running"), ...RAN, ended: z.null() }),
  z.object({ ...RUN, status: z.enum(["done", "failed", "stopped"]), ...RAN, ended: z.number() }),
]);
const LATEST_ROW = z.object({ ...RUN, ...RAN });

export type Latest = z.infer<typeof LATEST_ROW>;

// out: what it did, null while it runs; kept till its holder took the
// result, or the submon's work ended
const CALL_ROW = z.object({ id: z.string(), submon: ID, tool: z.string(), input: Disk.json(z.record(z.string(), z.unknown()).catch({})), out: Disk.json(z.unknown().transform((x) => Wire.out(x))).nullable(), at: z.number() });

type Called = z.infer<typeof CALL_ROW>;

type Say = { id: string; submon: SubmonId; text: string; mode: Mode; at: number };

type Sent = SubmonDetail["messages"][number];

const SAY_ROW: z.ZodType<Sent> = z.object({ id: z.string(), text: z.string(), mode: z.enum(["queue", "steer", "answer"]).catch("steer"), heard: z.literal([-1, 0, 1]).catch(1), at: z.number() });

const TIMER_ROW = z.object({ id: z.string(), mon: MON, submon: ID, timer: Disk.json(TIMER) });

// a delivery kept: into its mon's chat (submon null), or to a
// submon (a lead, of its submons and schedules; any, of the devices'
// jobs it started), which it steers or runs again
const DELIVERY_ROW = z.object({ id: z.string(), mon: MON, submon: Disk.none(ID), text: z.string() });

export type Kept = Delivery & z.infer<typeof DELIVERY_ROW>;

const ID_ROW = z.object({ id: ID });
const SETTLES_ROW = z.object({ name: z.string(), mon: MON, lead: Disk.none(ID), report: REPORT, status: STATUS.nullable().catch(null), ran: STATUS.nullable().catch(null) });
const MESSAGES_ROW = z.object({ messages: z.number() });
const NAME_ROW = z.object({ name: z.string() });
const MESSAGE_ROW = z.object({ message: z.string() });
const REPO_ROW = z.object({ repo: z.string() });
const WORKTREE_ROW = z.object({ worktree: z.string() });

// what the server does once a change to the record is in: a delivery;
// stop the calls of Monland's tools the submon still runs, its work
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
type Jobs = (submon: SubmonId) => boolean;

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
  submons          : ["id text primary key", "name text not null", "mon text not null", "repo text not null", "base text not null", "branch text not null", "worktree text not null", "account text not null", "model text not null", "provider text not null default ''", "effort text not null default ''", "memory integer not null default 0", "write integer not null default 1", "dir text not null", "status text not null", "provider_session text not null default ''", "ack integer not null default 0", "launches integer not null default 0", "unit text not null default ''", "sock text not null default ''", "last text not null default ''", "made integer not null", "at integer not null", "archived integer not null default 0", "script text not null default ''", "report text not null default 'mon'", "ephemeral integer not null default 0", "lead text not null default ''", "messages integer not null default 0", "link text not null default ''"],
  submon_runs      : ["submon text not null", "n integer not null", "message text not null", "status text not null", "attempts integer not null default 1", "why text not null default ''", "result text not null default ''", "started integer not null", "ended integer", "resumed integer", "primary key (submon, n)"],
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
  const had = new Set(db.query("select name from pragma_table_info(?)").all(name).map((c) => NAME_ROW.parse(c).name));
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
      }).immediate();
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

  // a new record, its first run started on message
  export function add(s: Made, message: string): Submon {
    const db = opened();
    const now = Date.now();
    db.transaction(() => {
      db.query("insert into submons (id, name, mon, repo, base, branch, worktree, account, model, provider, effort, memory, write, dir, status, made, at, script, lead, report, ephemeral, link) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?)").run(s.id, s.name, s.mon, s.repo ?? "", s.base ?? "", s.branch ?? "", s.worktree, s.account, s.model, s.provider, s.effort, s.memory, s.write, s.dir, now, now, s.script ?? "", s.lead ?? "", s.report, s.ephemeral, link_text(s.link ?? []));
      db.query("insert into submon_runs (submon, n, message, status, started) values (?, 1, ?, 'running', ?)").run(s.id, message, now);
    })();
    return read(db.query("select * from submons where id = ?").get(s.id));
  }

  function link_text(link: Submon["link"]): string {
    return link.length === 0 ? "" : JSON.stringify(link);
  }

  export function links(s: Submon): Link[] {
    return s.link.flatMap((l) => (l.$ === "link" ? [{ addon: l.addon, key: l.key, label: l.label, mark: l.mark }] : []));
  }

  function linked(since: number): Submon[] {
    return Disk.readable(opened().query("select * from submons s where link != '' and exists (select 1 from submon_runs where submon = s.id and (ended is null or ended >= ?)) order by made").all(since), read);
  }

  export function owed_links(addon: AddonId): Array<{ mon: MonId; by: SubmonId | null; submon: SubmonId; name: string; given?: Record<string, unknown> }> {
    return linked(0).flatMap(({ id, mon, lead, name, link }) => link.flatMap((l) => (l.$ === "owed" && l.addon === addon ? [{ mon, by: lead, submon: id, name, given: l.given }] : [])));
  }

  export function take_link(id: SubmonId, addon: AddonId, link: Link | null): void {
    const s = get(id);
    if (s !== null) {
      const now = s.link.flatMap((l): Submon["link"] => (l.$ !== "owed" || l.addon !== addon ? [l] : link === null ? [] : [{ $: "link", ...link }]));
      opened().query("update submons set link = ?, at = max(at + 1, ?) where id = ?").run(link_text(now), Date.now(), id);
    }
  }

  export function linked_runs(addon: AddonId, of: { since: number } | { submon: SubmonId }): LinkedRun[] {
    const since = "since" in of ? of.since : 0;
    return linked(since).filter((s) => !("submon" in of) || s.id === of.submon).flatMap((s) => {
      const link = links(s).find((l) => l.addon === addon);
      return link === undefined ? [] : Disk.readable([s.id], runs).flat().flatMap((run) => [run_started(s.id, run), ...run_ended(s.id, run)]).filter((run) => run.at >= since).map((run) => ({ ...run, ...on_branch(s), key: link.key }));
    }).sort((a, b) => a.at - b.at);
  }

  function run_started(submon: SubmonId, { n, started, resumed }: SubmonRun): Omit<LinkedRun, "key"> {
    return { submon, run: n, at: resumed ?? started, status: "running" };
  }

  const on_branch = (s: Submon | null) => (s?.branch == null ? {} : { branch: s.branch });

  export function latest_news(id: SubmonId, of: "start" | "end"): Omit<LinkedRun, "key"> | undefined {
    const all = Disk.readable([id], runs).flat();
    const news = of === "start" ? all.slice(-1).map((run) => run_started(id, run))[0] : all.flatMap((run) => run_ended(id, run)).at(-1);
    return news && { ...news, ...on_branch(get(id)) };
  }

  function run_ended(submon: SubmonId, run: SubmonRun): Array<Omit<LinkedRun, "key">> {
    return run.ended === null ? [] : [{ submon, run: run.n, at: run.ended, status: run.status, ...(run.result === "" ? {} : { result: Wire.clip(run.result) }), ...(run.why === "" ? {} : { why: Wire.clip(run.why) }) }];
  }

  function read(x: unknown): Submon {
    return Disk.row("submons", SUBMON_ROW, x);
  }

  export function id_of(id: string): SubmonId | null {
    const row = opened().query("select id from submons where id = ?").get(id);
    return row === null ? null : ID_ROW.parse(row).id;
  }

  export function get(id: string): Submon | null {
    const row = opened().query("select * from submons where id = ?").get(id);
    return row === null ? null : read(row);
  }

  export function readable(id: SubmonId): Submon | null {
    return Disk.readable(opened().query("select * from submons where id = ?").all(id), read)[0] ?? null;
  }

  export function who(mon: MonId, id?: SubmonId): string {
    return [Team.get(mon)?.name, id === undefined ? undefined : readable(id)?.name].filter((name) => name !== undefined).join(", ");
  }

  // a mon's submons not archived, or everyone's, newest first, those this
  // version can't read left out
  export function list(mon: MonId | null): Submon[] {
    return Disk.readable(opened().query("select * from submons where (? is null or mon = ?) and archived = 0 order by made desc").all(mon, mon), read);
  }

  // a lead's submons not archived, those this version can't read left out
  export function led_by(lead: SubmonId): Submon[] {
    return Disk.readable(opened().query("select * from submons where lead = ? and archived = 0 order by made desc").all(lead), read);
  }

  // the names a mon's submons not archived have, or a lead's, those this
  // version can't read too
  export function names(mon: MonId, lead: SubmonId | null): string[] {
    return opened().query("select name from submons where mon = ? and (? is null or lead = ?) and archived = 0").all(mon, lead, lead).map((x) => NAME_ROW.parse(x).name);
  }

  export function worktrees(): string[] {
    return opened().query("select worktree from submons where archived = 0").all().map((x) => WORKTREE_ROW.parse(x).worktree);
  }

  // no fields: only at moves on, so the app sees a change to what it shows
  export function set(id: SubmonId, fields: Partial<Pick<Submon, "launches" | "unit" | "sock" | "archived">>): void {
    const keys = Object.keys(fields) as Array<keyof typeof fields>;
    opened().query("update submons set " + [...keys.map((k) => k + " = ?"), "at = max(at + 1, ?)"].join(", ") + " where id = ?").run(...keys.map((k) => fields[k] ?? null), Date.now(), id);
  }

  function read_run(x: unknown): SubmonRun {
    return Disk.row("submon_runs", RUN_ROW, x);
  }

  export function runs(id: SubmonId): SubmonRun[] {
    return opened().query("select * from submon_runs where submon = ? order by n").all(id).map(read_run);
  }

  // what its first run was started on
  export function task(id: SubmonId): string {
    const row = opened().query("select message from submon_runs where submon = ? order by n limit 1").get(id);
    return row === null ? "" : MESSAGE_ROW.parse(row).message;
  }

  function latest_row(id: SubmonId): unknown {
    return opened().query("select * from submon_runs where submon = ? order by n desc limit 1").get(id);
  }

  export function run(id: SubmonId): SubmonRun | null {
    const row = latest_row(id);
    return row === null ? null : read_run(row);
  }

  // its latest run without its status, which is the submon's own: one in a
  // status only a later version knows holds up nothing
  export function latest(id: SubmonId): Latest | null {
    const row = latest_row(id);
    return row === null ? null : Disk.row("submon_runs", LATEST_ROW, row);
  }

  // one event of its holder's taken into the record with its ack, in one
  // transaction: what the server does after it, none for one taken already
  export function apply(id: SubmonId, told: Told, jobs: Jobs): Effect[] {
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
    }).immediate();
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
      return [{ do: "over" }, ...woke, ...(next ? [{ do: "next" as const }] : []), ...(s.lead === null ? [] : settled(db, s.lead, jobs))];
    }
    return [];
  }

  // a step taken by the submon and its latest run; the status it's in
  // now, or null if the step can't happen in the one it was in. Out of
  // work, the calls it sent are forgotten; stopped, the messages it
  // hadn't taken in are dropped; failed, its schedules are cancelled
  function step(db: Database, id: SubmonId, by: Step, why = ""): Status | null {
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
    const left = to === "failed" ? db.query(LEAD_SUBMONS + " order by made, name").all(s.id).map((x) => NAME_ROW.parse(x).name) : [];
    return kept(db, { id: "submon " + s.id + " " + about, mon: s.mon, submon: s.lead, text: delivery_text("submon", s.name, to + ": " + Wire.clip(text.trim() || NOTHING) + (left.length === 0 ? "" : "\n\nIts submons still at work: " + left.join(", ") + ".")) });
  }

  // its done wake, once per run, kept once its run is done and nothing is
  // left under it (busy, and no device's job it started for its latest
  // task runs: the run its report starts tells instead). In a status this
  // version doesn't know, it's done if its run is
  function settled(db: Database, id: SubmonId, jobs: Jobs): Effect[] {
    const row = db.query("select s.name, s.mon, s.lead, s.report, s.status, r.status as ran from submons s join submon_runs r on r.submon = s.id where s.id = ? order by r.n desc limit 1").get(id);
    const s = row === null ? null : Disk.row("submons", SETTLES_ROW, row);
    const last = latest(id);
    if (s === null || last === null || (s.status ?? s.ran) !== "done" || s.report === "none" || busy(db, id) || jobs(id)) {
      return [];
    }
    return kept(db, { id: "submon " + id + " done " + last.n + "." + last.attempts, mon: s.mon, submon: s.lead, text: delivery_text("submon", s.name, "done: " + Wire.clip(last.result.trim() || NOTHING)) });
  }

  // whether a submon of its is at work, a wake waits for it, a message to
  // it isn't taken in, or it has a schedule
  function busy(db: Database, id: SubmonId): boolean {
    return db.query("select 1 where exists (" + LEAD_SUBMONS + ") or exists (select 1 from submon_deliveries where submon = ?1 and sent = 0) or exists (select 1 from submon_messages where submon = ?1 and heard = 0) or exists (select 1 from submon_timers where submon = ?1)").get(id) !== null;
  }

  function kept(db: Database, delivery: Kept): Effect[] {
    const fresh = db.query("insert or ignore into submon_deliveries (id, mon, submon, text, at) values (?, ?, ?, ?, ?)").run(delivery.id, delivery.mon, delivery.submon ?? "", delivery.text, Date.now()).changes > 0;
    return fresh ? [{ do: "deliver", delivery }] : [];
  }

  // a message it sends whoever started it, kept to deliver; call: its tool
  // call's id, so a call taken again keeps it once
  export function message(id: SubmonId, { call, text }: { call: string; text: string }): Effect[] {
    const s = get(id);
    return s === null ? [] : kept(opened(), { id: "submon " + id + " message " + call, mon: s.mon, submon: s.lead, text: delivery_text("submon", s.name, "says: " + Wire.clip(text.trim())) });
  }

  // a message from whoever started it: a new task, after which a device's
  // job it started for one before keeps no word of the new one back
  export function asked(id: SubmonId): void {
    opened().query("update submons set messages = messages + 1 where id = ?").run(id);
  }

  export function task_index(id: SubmonId): number {
    const row = opened().query("select messages from submons where id = ?").get(id);
    return row === null ? 0 : MESSAGES_ROW.parse(row).messages;
  }

  // the report of a device's job it started, kept to deliver to it or, where
  // to is null, its mon (key: what makes it kept once)
  export function report(id: SubmonId, { key, text }: { key: string; text: string }, to: SubmonId | null = id): Effect[] {
    const s = get(id);
    return s === null ? [] : kept(opened(), { id: key, mon: s.mon, submon: to, text });
  }

  export function lost(id: string, whose: { mon: MonId; name: string } | null, text: string): Effect[] {
    return kept(opened(), { id: "lost " + id, mon: whose?.mon ?? Team.first().id, submon: null, text: delivery_text("submon", whose?.name ?? id, "lost: " + text) });
  }

  export function known(): Set<string> {
    return new Set(opened().query("select id from submons").all().map((x) => z.object({ id: z.string() }).parse(x).id));
  }

  export function mark_told(id: SubmonId, keys: string[]): void {
    const s = get(id);
    const db = opened();
    s !== null && db.transaction(() => keys.forEach((key) => db.query("insert or ignore into submon_deliveries (id, mon, submon, text, sent, at) values (?, ?, ?, '', 1, ?)").run(key, s.mon, id, Date.now())))();
  }

  export function told(key: string): boolean {
    return opened().query("select 1 from submon_deliveries where id = ? and sent = 1").get(key) !== null;
  }

  // its done, once what it waited for is stopped: a device's job can be a moment behind
  export function settle(id: SubmonId): Effect[] {
    const db = opened();
    return db.transaction(() => settled(db, id, () => false)).immediate();
  }

  // the server's own step out of work (its holder gone or never started,
  // or stopped), with the wake that tells its mon, if any, and its
  // lead's done if that left nothing under it; a stop with no note (a
  // stopped lead stopping its submons first) tells the lead nothing; null:
  // it can't be taken now
  export function move(id: SubmonId, by: "failed" | "stop", why: string, note: Note | null, jobs: Jobs): Effect[] | null {
    const db = opened();
    return db.transaction(() => {
      const s = get(id);
      const to = s === null ? null : step(db, id, by, why);
      if (s === null || to === null) {
        return null;
      }
      return [{ do: "over" as const }, ...(note === null ? [] : noted(db, s, note.about, to, note.text, jobs)), ...(s.lead !== null && (by === "failed" || note !== null) ? settled(db, s.lead, jobs) : [])];
    }).immediate();
  }

  // a new run (message) or, without, the latest run tried again; says: the
  // messages it starts on, taken in as a queued one is. null: the submon
  // is at work, or has none
  export function again(id: SubmonId, message: string | null, says: string[] = []): SubmonRun | null {
    const db = opened();
    return db.transaction(() => rerun(db, id, message, says)).immediate();
  }

  // its latest run tried again on a new holder while it's at work (its
  // holder gone); null: it can't be now
  export function retry(id: SubmonId): SubmonRun | null {
    const db = opened();
    return db.transaction(() => {
      const s = get(id);
      const last = latest(id);
      if (s === null || last === null || s.status !== "running") {
        return null;
      }
      db.query("update submons set unit = '', sock = '', at = max(at + 1, ?) where id = ?").run(Date.now(), id);
      db.query("update submon_runs set status = 'running', attempts = attempts + 1, why = '', ended = null where submon = ? and n = ?").run(id, last.n);
      return run(id);
    }).immediate();
  }

  function rerun(db: Database, id: SubmonId, message: string | null, says: string[]): SubmonRun | null {
    const s = get(id);
    const last = latest(id);
    if (s === null || last === null || next(s.status, "run") === null) {
      return null;
    }
    const now = Date.now();
    // its holder not launched yet: its unit and socket are named at launch
    db.query("update submons set status = 'running', unit = '', sock = '', at = max(at + 1, ?) where id = ?").run(now, id);
    if (message === null) {
      db.query("update submon_runs set status = 'running', attempts = attempts + 1, why = '', ended = null, resumed = ? where submon = ? and n = ?").run(now, id, last.n);
    } else {
      db.query("insert into submon_runs (submon, n, message, status, started) values (?, ?, ?, 'running', ?)").run(id, last.n + 1, message, now);
    }
    const heard = db.query("update submon_messages set heard = 1, mode = 'queue' where id = ?");
    says.forEach((say) => heard.run(say));
    return run(id);
  }

  function read_call(x: unknown): Called {
    return Disk.row("submon_calls", CALL_ROW, x);
  }

  export function call(id: string): Called | null {
    const row = opened().query("select * from submon_calls where id = ?").get(id);
    return row === null ? null : read_call(row);
  }

  // the calls its holder sent that run or ran
  export function calls(submon: SubmonId): Called[] {
    return opened().query("select * from submon_calls where submon = ?").all(submon).map(read_call);
  }

  // a call its holder sent, once; false: it came already, or the submon
  // is out of work
  export function calling(c: Omit<Called, "out">): boolean {
    return opened().query("insert or ignore into submon_calls (id, submon, tool, input, at) select ?, ?, ?, ?, ? where exists (select 1 from submons where id = ? and status = 'running')").run(c.id, c.submon, c.tool, JSON.stringify(c.input), c.at, c.submon).changes > 0;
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

  function read_say(x: unknown): Sent {
    return Disk.row("submon_messages", SAY_ROW, x);
  }

  // every message sent to the submon; heard: 1 taken in by it, 0 not
  // yet, -1 dropped (it was stopped first)
  export function says(submon: SubmonId): Sent[] {
    return opened().query("select * from submon_messages where submon = ? order by at").all(submon).map(read_say);
  }

  export function unheard(submon: SubmonId): Sent[] {
    return opened().query("select * from submon_messages where submon = ? and heard = 0 order by at").all(submon).map(read_say);
  }

  export function unsent(): Kept[] {
    return opened().query("select * from submon_deliveries where sent = 0 order by at").all().map((x) => Disk.row("submon_deliveries", DELIVERY_ROW, x));
  }

  // whether a wake is still to deliver
  export function owed(id: string): boolean {
    return opened().query("select 1 from submon_deliveries where id = ? and sent = 0").get(id) !== null;
  }

  // whether a wake about the submon (its end, a message of its) is still
  // to deliver to whoever started it
  export function untold(id: SubmonId): boolean {
    return opened().query("select 1 from submon_deliveries where substr(id, 1, length(?1)) = ?1 and sent = 0").get("submon " + id + " ") !== null;
  }

  // the repos of every record, archived or not
  export function repos(): string[] {
    return opened().query("select distinct repo from submons where repo != ''").all().map((x) => REPO_ROW.parse(x).repo);
  }

  export function sent(id: string): void {
    opened().query("update submon_deliveries set sent = 1 where id = ?").run(id);
  }

  // a submon's schedules, soonest first
  export function timers(submon: SubmonId): Timer[] {
    return all_timers(submon).map((r) => r.timer).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  // whether it has a schedule, one this version can't read too
  export function scheduled(submon: SubmonId): boolean {
    return opened().query("select 1 from submon_timers where submon = ?").get(submon) !== null;
  }

  function all_timers(submon: SubmonId | null): Array<z.infer<typeof TIMER_ROW>> {
    const rows = opened().query("select t.id, t.submon, t.timer, s.mon from submon_timers t join submons s on s.id = t.submon where ? is null or t.submon = ? order by t.rowid").all(submon, submon);
    return Disk.readable(rows, (x) => Disk.row("submon_timers", TIMER_ROW, x));
  }

  export function timed(submon: SubmonId, t: Timer): void {
    opened().query("insert into submon_timers (id, submon, timer) values (?, ?, ?)").run(t.id, submon, JSON.stringify(timer_stored(t)));
  }

  // false: the submon has no such schedule
  export function untimed(submon: SubmonId, id: string): boolean {
    return opened().query("delete from submon_timers where submon = ? and id = ?").run(submon, id).changes > 0;
  }

  // when the next schedule of any submon comes; null: none
  export function next_due(): number | null {
    const all = all_timers(null).map((r) => Date.parse(r.timer.at));
    return all.length === 0 ? null : Math.min(...all);
  }

  // the schedules due at at, each kept as its next time (or gone) and its
  // wake kept to deliver, in one transaction; a wake taken already isn't
  // kept twice
  export function due(at: number): Effect[] {
    const db = opened();
    return db.transaction(() => all_timers(null).filter((r) => Date.parse(r.timer.at) <= at).flatMap(({ id, mon, submon, timer }) => {
      const next = timer_fired(timer, at, true);
      if (next === null) {
        db.query("delete from submon_timers where id = ?").run(id);
      } else {
        db.query("update submon_timers set timer = ? where id = ?").run(JSON.stringify(timer_stored(next)), id);
      }
      return kept(db, { id: "timer " + timer.id + " " + timer.at, mon, submon, text: timer_say(timer, at) });
    })).immediate();
  }

  // a submon stood down: its schedules cancelled and the wakes not yet
  // delivered to it dropped; how many schedules it had
  export function quiet(submon: SubmonId): number {
    const db = opened();
    return db.transaction(() => {
      db.query("update submon_deliveries set sent = 1 where submon = ? and sent = 0").run(submon);
      return db.query("delete from submon_timers where submon = ?").run(submon).changes;
    })();
  }

}
