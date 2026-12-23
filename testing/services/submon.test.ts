import { DIR } from "../home.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Disk } from "../../core/disk/disk.ts";
import { Submon } from "../../features/submons/submons.ts";
import type { SubmonId } from "../../lib/ids.ts";
import type { Timer } from "../../lib/timer.ts";
import { delivery_text } from "../../lib/delivery.ts";
import type { Ev } from "../../protocol/hold.ts";
import { submon_id, mon_id, timer_id } from "../ids.ts";

let made = 0;

type Effect = ReturnType<typeof Submon.apply>[number];

// no device runs a job for any submon
const none = (): boolean => false;

// a submon's record, as the submon tool makes it; lead: the id of the
// lead that started it (null: its mon)
function submon(name = "s" + ++made, report: Submon["report"] = "mon", lead: SubmonId | null = null, mon = mon_id("mon1")): Submon {
  const id = submon_id(crypto.randomUUID().slice(0, 8));
  return Submon.add({ id, name, mon, repo: null, base: null, branch: null, worktree: "/scratch/mon1/submons/" + name, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: true, write: true, dir: path.join(DIR, "submons", id), script: null, lead, report, ephemeral: false }, "the task");
}

function told(s: Submon, seq: number, ev: Ev): Effect[] {
  return Submon.apply(s.id, { seq, at: 1000 + seq, ev }, none);
}

function woke(fx: Effect[]): string[] {
  return fx.flatMap((f) => (f.do === "deliver" ? [f.delivery.text] : []));
}

// whom each wake goes to: a submon's id, null for the mon's chat
function to(fx: Effect[]): Array<string | null> {
  return fx.flatMap((f) => (f.do === "deliver" ? [f.delivery.submon] : []));
}

// the wakes from s not yet delivered: whom each goes to (null for the
// mon's chat) and what it says
function from(s: Submon): Array<{ submon: string | null; text: string }> {
  return Submon.unsent().filter((w) => w.text.startsWith(delivery_text("submon", s.name, ""))).map(({ submon, text }) => ({ submon, text }));
}

// a wake schedule as the schedule tool makes one, due at at
function timer(id: string, at: number, cron: string | null = null): Timer {
  return { id: timer_id(id), $: "wake", text: "Check on the submons.", at: new Date(at).toISOString(), cron, zone: "UTC" };
}

test("a run that ends badly fails, saying why", () => {
  const s = submon("broke");
  expect(woke(told(s, 1, { k: "end", ok: false, text: "Claude Code process terminated by signal SIGKILL" }))).toEqual([delivery_text("submon", "broke", "failed: Claude Code process terminated by signal SIGKILL")]);
  expect(Submon.run(s.id)).toMatchObject({ status: "failed", why: "Claude Code process terminated by signal SIGKILL" });
});

test("a run that ends well is done, its last reply its result, and wakes its mon with it", () => {
  const s = submon("scout");
  told(s, 1, { k: "text", text: "Looking." });
  expect(woke(told(s, 2, { k: "end", ok: true, text: "Found 3 files." }))).toEqual([delivery_text("submon", "scout", "done: Found 3 files.")]);
  expect(Submon.run(s.id)).toMatchObject({ status: "done", result: "Found 3 files." });
});

test("a run at work is tried again on a new holder, its attempts counted; one over is not", () => {
  const s = submon("again");
  expect(Submon.retry(s.id)).toMatchObject({ n: 1, status: "running", attempts: 2 });
  expect(Submon.get(s.id)?.status).toBe("running");
  told(s, 1, { k: "end", ok: true, text: "ok" });
  expect(Submon.retry(s.id)).toBeNull();
  expect(Submon.run(s.id)?.attempts).toBe(2);
});

test("an event told again, or one older than the last taken, changes nothing", () => {
  const s = submon();
  told(s, 1, { k: "text", text: "first" });
  told(s, 2, { k: "end", ok: true, text: "ok" });
  expect(told(s, 2, { k: "end", ok: true, text: "ok" })).toEqual([]);
  expect(told(s, 1, { k: "text", text: "late" })).toEqual([]);
  expect(Submon.get(s.id)).toMatchObject({ status: "done", last: "first", ack: 2 });
});

test("one that reports to no one never wakes its mon: not as it ends, or is stopped", () => {
  const s = submon("quiet", "none");
  expect(woke(told(s, 1, { k: "end", ok: true, text: "Done." }))).toEqual([]);
  expect(Submon.run(s.id)).toMatchObject({ status: "done", result: "Done." });
  const stopped = submon("hushed", "none");
  expect(woke(Submon.move(stopped.id, "stop", "", { about: "stop 1.1", text: "by the user." }, none) ?? [])).toEqual([]);
});

test("a usage limit wakes no one, for a mon's submon or a lead's submon, and it stays at work", () => {
  const s = submon("spent");
  const w = submon("spent-sub", "mon", submon("spent-lead").id);
  expect([...woke(told(s, 1, { k: "limit", until: Date.now() + 2 * 3600e3 })), ...woke(told(w, 1, { k: "limit", until: Date.now() + 2 * 3600e3 }))]).toEqual([]);
  expect([...from(s), ...from(w)]).toEqual([]);
  expect([Submon.get(s.id)?.status, Submon.get(w.id)?.status]).toEqual(["running", "running"]);
});

test("the messages a run didn't take in start the next run on them when it ends", () => {
  const s = submon("busy");
  Submon.say({ id: s.id + "/r1", submon: s.id, text: "Also do A.", mode: "queue", at: 1 });
  Submon.say({ id: s.id + "/r2", submon: s.id, text: "And B.", mode: "steer", at: 2 });
  const fx = told(s, 1, { k: "end", ok: true, text: "First part done." });
  expect(fx.map((f) => f.do)).toContain("next");
  expect(woke(fx)).toEqual([]);
  expect(Submon.run(s.id)).toMatchObject({ n: 2, message: "Also do A.\n\nAnd B.", status: "running" });
  expect(Submon.unheard(s.id)).toEqual([]);
  expect(woke(told(s, 2, { k: "end", ok: true, text: "A and B done." }))).toEqual([delivery_text("submon", "busy", "done: A and B done.")]);
});

test("a stop drops the messages not taken in", () => {
  const s = submon();
  Submon.say({ id: s.id + "/r1", submon: s.id, text: "Later.", mode: "queue", at: 1 });
  Submon.move(s.id, "stop", "", null, none);
  expect(Submon.get(s.id)?.status).toBe("stopped");
  expect(Submon.says(s.id).map((x) => x.heard)).toEqual([-1]);
});

test("the server's own step out of work is taken once", () => {
  const s = submon("lost");
  const note = { about: "gone 1.1", text: "its holder ended before the run did: send it a message to go on" };
  expect(woke(Submon.move(s.id, "failed", "its holder ended before the run did", note, none) ?? [])).toEqual([delivery_text("submon", "lost", "failed: its holder ended before the run did: send it a message to go on")]);
  expect(Submon.move(s.id, "failed", "its holder ended before the run did", note, none)).toBeNull();
});

test("a submon at work can't start another run; a done one runs again as its next run, a failed one tries its run again", () => {
  const s = submon();
  expect(Submon.again(s.id, "More.")).toBeNull();
  told(s, 1, { k: "end", ok: true, text: "ok" });
  expect(Submon.again(s.id, "More.")).toMatchObject({ n: 2, message: "More.", attempts: 1, status: "running" });
  told(s, 2, { k: "end", ok: false, text: "boom" });
  expect(Submon.again(s.id, null)).toMatchObject({ n: 2, attempts: 2, why: "", status: "running" });
});

test("an event and the wake it makes are taken together, or neither is", () => {
  const s = submon("brink");
  const db = Disk.open();
  db.run("create trigger no_wake before insert on submon_deliveries begin select raise(abort, 'no wake'); end");
  expect(() => told(s, 1, { k: "end", ok: true, text: "ok" })).toThrow("no wake");
  expect(Submon.get(s.id)).toMatchObject({ status: "running", ack: 0 });
  db.run("drop trigger no_wake");
  expect(woke(told(s, 1, { k: "end", ok: true, text: "ok" }))).toEqual([delivery_text("submon", "brink", "done: ok")]);
});

test("a record from an earlier version's tables opens with today's columns, its rows and unknown columns kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-"));
  const db = new Database(path.join(dir, "monland.db"));
  db.run("create table submons (id text primary key, name text not null, mon text not null, repo text not null, base text not null, branch text not null, worktree text not null, account text not null, model text not null, dir text not null, status text not null, provider_session text not null default '', ack integer not null default 0, launches integer not null default 0, last text not null default '', made integer not null, at integer not null, legacy integer not null default 0)");
  db.run("create table submon_runs (submon text not null, n integer not null, message text not null, status text not null, attempts integer not null default 1, why text not null default '', started integer not null, ended integer, primary key (submon, n))");
  db.run("create table submon_calls (id text primary key, submon text not null, input text not null, out text, at integer not null)");
  db.run("insert into submons values ('a1d5e551', 'old', 'mon1', '/repo', 'main', 'old', '/repo-old', '', '', '/old', 'done', '', 3, 2, 'old words', 1, 1, 7)");
  db.run("insert into submon_runs values ('a1d5e551', 1, 'the old message', 'done', 1, '', 1, 1)");
  db.run("insert into submon_calls values ('c1', 'a1d5e551', '{}', null, 1)");
  db.close();
  const read = "import { Submon } from './features/submons/submons.ts'; console.log(JSON.stringify({ s: Submon.get('a1d5e551'), runs: Submon.runs('a1d5e551'), calls: Submon.calls('a1d5e551') }))";
  const out = Bun.spawnSync(["bun", "-e", read], { cwd: path.resolve(import.meta.dir, "../.."), env: { ...process.env, MONLAND_DIR: dir } });
  const got = JSON.parse(out.stdout.toString()) as { s: Record<string, unknown>; runs: Record<string, unknown>[]; calls: unknown[] };
  expect(got.s).toMatchObject({ name: "old", status: "done", ack: 3, launches: 2, archived: false, effort: "", memory: false, write: true });
  const after = new Database(path.join(dir, "monland.db"));
  expect(after.query("select legacy from submons").all()).toEqual([{ legacy: 7 }]);
  after.close();
  expect(got.runs).toMatchObject([{ n: 1, message: "the old message", result: "" }]);
  expect(got.calls).toEqual([]);
});

test("a lead's submon reports to the lead, not to their mon, as it ends or is stopped", () => {
  const lead = submon("lead");
  const w = submon("sub", "mon", lead.id);
  const fx = told(w, 1, { k: "end", ok: true, text: "Merged." });
  expect([woke(fx), to(fx)]).toEqual([[delivery_text("submon", "sub", "done: Merged.")], [lead.id]]);
  expect(Submon.again(w.id, "Once more.")).not.toBeNull();
  expect(to(Submon.move(w.id, "stop", "", { about: "stop 2.1", text: "by the user." }, none) ?? [])).toEqual([lead.id]);
});

test("a lead done while a submon of its runs, a schedule of its is kept or a wake waits for it says nothing; once its last submon that reports to no one ends, its done comes, with its last reply, once", () => {
  const lead = submon("boss");
  const [w1, w2] = [submon("hand-1", "none", lead.id), submon("hand-2", "none", lead.id)];
  told(lead, 1, { k: "end", ok: true, text: "Handed out." });
  told(w1, 1, { k: "end", ok: true, text: "One." });
  expect(from(lead)).toEqual([]);
  told(w2, 1, { k: "end", ok: false, text: "boom" });
  expect(from(lead)).toEqual([{ submon: null, text: delivery_text("submon", "boss", "done: Handed out.") }]);
  Submon.again(w1.id, "Again.");
  told(w1, 2, { k: "end", ok: true, text: "Two." });
  expect(from(lead)).toHaveLength(1);

  const ticking = submon("ticking");
  Submon.timed(ticking.id, timer("k1" + ticking.id.slice(0, 4), Date.now() + 3600e3));
  told(ticking, 1, { k: "end", ok: true, text: "Scheduled." });
  const woken = submon("woken");
  told(submon("reporter", "mon", woken.id), 1, { k: "end", ok: true, text: "Reported." });
  told(woken, 1, { k: "end", ok: true, text: "Waiting." });
  expect([...from(ticking), ...from(woken)]).toEqual([]);
});

test("a lead done whose last submon, one that reports to no one, is stopped by the user reports its done then", () => {
  const lead = submon("overseer");
  const w = submon("silent", "none", lead.id);
  told(lead, 1, { k: "end", ok: true, text: "Waiting on silent." });
  expect(from(lead)).toEqual([]);
  Submon.move(w.id, "stop", "", { about: "stop 1.1", text: "by the user." }, none);
  expect(from(lead)).toEqual([{ submon: null, text: delivery_text("submon", "overseer", "done: Waiting on silent.") }]);
});

test("a lead that fails reports at once, naming its submons still at work, and its schedules are cancelled", () => {
  const lead = submon("fallen");
  submon("fa", "mon", lead.id);
  submon("fb", "none", lead.id);
  told(submon("fc", "none", lead.id), 1, { k: "end", ok: true, text: "Over." });
  Submon.timed(lead.id, timer("f1" + lead.id.slice(0, 4), Date.now() + 3600e3));
  expect(woke(told(lead, 1, { k: "end", ok: false, text: "boom" }))).toEqual([delivery_text("submon", "fallen", "failed: boom\n\nIts submons still at work: fa, fb.")]);
  expect(Submon.timers(lead.id)).toEqual([]);
});

test("a lead's schedule due wakes it once, at the time it was due, and a cron one is kept for its next time", () => {
  const lead = submon("ticker");
  const at = Date.UTC(2020, 0, 6, 12, 0);
  Submon.timed(lead.id, timer("t1" + lead.id.slice(0, 4), at));
  Submon.timed(lead.id, timer("t2" + lead.id.slice(0, 4), at, "0 * * * *"));
  Submon.timed(lead.id, timer("t3" + lead.id.slice(0, 4), at + 7200e3));

  const fx = Submon.due(at + 1000).filter((f) => f.do === "deliver" && f.delivery.submon === lead.id);
  expect(woke(fx).toSorted()).toEqual(["[Timer t1" + lead.id.slice(0, 4) + "]\nCheck on the submons.", "[Timer t2" + lead.id.slice(0, 4) + "]\nCheck on the submons."]);
  expect(Submon.timers(lead.id).map((t) => [t.id, t.at])).toEqual([["t2" + lead.id.slice(0, 4), "2020-01-06T13:00:00.000Z"], ["t3" + lead.id.slice(0, 4), "2020-01-06T14:00:00.000Z"]]);
  expect(woke(Submon.due(at + 2000).filter((f) => f.do === "deliver" && f.delivery.submon === lead.id))).toEqual([]);
});

test("a cron schedule that came due keeps what a later version wrote beside its fields", () => {
  const lead = submon("later-ticker");
  const id = "l1" + lead.id.slice(0, 4);
  Submon.timed(lead.id, timer(id, Date.UTC(2020, 0, 6, 12, 0), "0 * * * *"));
  Disk.open().query("update submon_timers set timer = json_set(timer, '$.quiet', 'nights') where id = ?").run(id);
  Submon.due(Date.UTC(2020, 0, 6, 12, 0, 1));
  expect(Disk.open().query("select timer ->> 'at' as at, timer ->> 'quiet' as quiet from submon_timers where id = ?").get(id)).toEqual({ at: "2020-01-06T13:00:00.000Z", quiet: "nights" });
});

test("a lead stood down has its schedules cancelled and the wakes not yet delivered to it dropped", () => {
  const lead = submon("standing");
  const w = submon("helper", "mon", lead.id);
  const [wake] = told(w, 1, { k: "end", ok: true, text: "Done." }).flatMap((f) => (f.do === "deliver" ? [f.delivery] : []));
  Submon.timed(lead.id, timer("q1" + lead.id.slice(0, 4), Date.now() + 3600e3));

  expect(Submon.quiet(lead.id)).toBe(1);
  expect(Submon.timers(lead.id)).toEqual([]);
  expect(Submon.owed(wake.id)).toBe(false);
  expect(Submon.unsent().map((x) => x.id)).not.toContain(wake.id);
});

test("a record a later version left in a status this one doesn't know is refused, saying so, and the mon's others are still listed", () => {
  const mon = mon_id("later1");
  const [s, other] = [submon("later", "mon", null, mon), submon("today", "mon", null, mon)];
  Disk.open().query("update submons set status = 'paused' where id = ?").run(s.id);

  expect(() => Submon.get(s.id)).toThrow("this version can't read the row " + s.id + " of submons: status \"paused\"");
  expect(Submon.list(mon).map((x) => x.id)).toEqual([other.id]);
});

test("a run a later version left in a status this one doesn't know is refused, saying so, and holds up neither its submon's end nor its next run", () => {
  const s = submon("later-run");
  Disk.open().query("update submon_runs set status = 'paused' where submon = ?").run(s.id);
  expect(() => Submon.runs(s.id)).toThrow("this version can't read the row " + s.id + " of submon_runs: status \"paused\"");

  expect(told(s, 1, { k: "end", ok: true, text: "Done." }).map((f) => f.do)).toEqual(["over", "deliver"]);
  Disk.open().query("update submon_runs set status = 'paused' where submon = ?").run(s.id);
  expect(Submon.task(s.id)).toBe("the task");
  expect(Submon.again(s.id, "And the tests.")).toMatchObject({ n: 2, message: "And the tests." });
  expect(Submon.get(s.id)?.status).toBe("running");
});

test("a submon's end is taken in though its lead's record can't be read", () => {
  const lead = submon("later-lead");
  const w = submon("later-sub", "mon", lead.id);
  Disk.open().query("update submons set status = 'paused' where id = ?").run(lead.id);
  told(w, 1, { k: "end", ok: true, text: "Merged." });
  expect(Submon.get(w.id)?.status).toBe("done");
});

test("a lead whose status this version doesn't know is told done, once its run is, as the last submon under it ends, though that one reports to no one", () => {
  const over = submon("later-boss");
  const at_work = submon("later-busy-boss");
  const [hand, other] = [submon("later-hand", "none", over.id), submon("later-other", "none", at_work.id)];
  expect(woke(told(over, 1, { k: "end", ok: true, text: "Handed out." }))).toEqual([]);
  Disk.open().query("update submons set status = 'paused' where id in (?, ?)").run(over.id, at_work.id);
  expect(woke(told(hand, 1, { k: "end", ok: true, text: "Merged." }))).toEqual([delivery_text("submon", "later-boss", "done: Handed out.")]);
  expect(woke(told(other, 1, { k: "end", ok: true, text: "Merged." }))).toEqual([]);
});

test("messages a later version kept in a mode this one doesn't know, or taken in some way it doesn't, hold up no end: the one not taken in runs its submon again", () => {
  const s = submon("later-mode");
  Submon.say({ id: s.id + "/m1", submon: s.id, text: "And the tests.", mode: "steer", at: 1 });
  Submon.say({ id: s.id + "/m2", submon: s.id, text: "And the docs.", mode: "steer", at: 2 });
  Disk.open().query("update submon_messages set mode = 'urgent' where id = ?").run(s.id + "/m1");
  Disk.open().query("update submon_messages set heard = 2 where id = ?").run(s.id + "/m2");
  expect(told(s, 1, { k: "end", ok: true, text: "Done." }).map((f) => f.do)).toEqual(["over", "next"]);
  expect(Submon.run(s.id)).toMatchObject({ n: 2, message: "And the tests.", status: "running" });
});

test("events are taken in while another process writes to the database, each waiting its turn", async () => {
  const s = submon("busy");
  const writer = Bun.spawn(["bun", "-e", `
    const db = new (require("bun:sqlite").Database)(process.argv[1]);
    db.run("pragma busy_timeout = 10000");
    db.run("create table if not exists other (n)");
    console.log("writes");
    for (;;) {
      db.run("insert into other values (1)");
      await Bun.sleep(1);
    }
  `, path.join(DIR, "monland.db")], { stdout: "pipe" });
  await writer.stdout.getReader().read();
  try {
    for (let seq = 1; seq <= 5000; seq++) {
      told(s, seq, { k: "text", text: "line " + seq });
    }
  } finally {
    writer.kill();
    await writer.exited;
  }
  expect(Submon.get(s.id)).toMatchObject({ ack: 5000, last: "line 5000" });
});
