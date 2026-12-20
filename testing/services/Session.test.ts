import { DIR } from "../home.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Disk } from "../../Disk.ts";
import { Session, type Effect, type Report } from "../../Session.ts";
import type { Timer } from "../../lib/timer.ts";
import { wake_text } from "../../lib/wake.ts";
import type { Ev } from "../../Wire.ts";

let made = 0;

// no device runs a job for any session
const none = (): boolean => false;

// a subagent's record, as the subagent tool makes it; parent: the lead
// that started it ("": its agent)
function session(name = "s" + ++made, report: Report = "agent", parent = ""): Session {
  const id = crypto.randomUUID().slice(0, 8);
  return Session.add({ id, name, agent: "agent1", repo: "", base: "", branch: "", worktree: "/scratch/agent1/sessions/" + name, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 1, write: 1, dir: path.join(DIR, "sessions", id), script: "", parent, report, ephemeral: 0 }, "the task");
}

function told(s: Session, seq: number, ev: Ev): Effect[] {
  return Session.apply(s.id, { seq, at: 1000 + seq, ev }, none);
}

function woke(fx: Effect[]): string[] {
  return fx.flatMap((f) => (f.do === "wake" ? [f.wake.text] : []));
}

// whom each wake goes to: a subagent's id, "" for the agent's chat
function to(fx: Effect[]): string[] {
  return fx.flatMap((f) => (f.do === "wake" ? [f.wake.session] : []));
}

// the wakes from s not yet delivered: whom each goes to ("" for the
// agent's chat) and what it says
function from(s: Session): Array<{ session: string; text: string }> {
  return Session.unsent().filter((w) => w.text.startsWith(wake_text("subagent", s.name, ""))).map(({ session, text }) => ({ session, text }));
}

// a wake schedule as the schedule tool makes one, due at at
function timer(id: string, at: number, cron: string | null = null): Timer {
  return { id, text: "Check on the workers.", at: new Date(at).toISOString(), cron, zone: "UTC" };
}

test("a run that ends badly fails, saying why", () => {
  const s = session("broke");
  expect(woke(told(s, 1, { k: "end", ok: false, text: "Claude Code process terminated by signal SIGKILL" }))).toEqual([wake_text("subagent", "broke", "failed: Claude Code process terminated by signal SIGKILL")]);
  expect(Session.run(s.id)).toMatchObject({ status: "failed", why: "Claude Code process terminated by signal SIGKILL" });
});

test("a run that ends well is done, its last reply its result, and wakes its agent with it", () => {
  const s = session("scout");
  told(s, 1, { k: "text", text: "Looking." });
  expect(woke(told(s, 2, { k: "end", ok: true, text: "Found 3 files." }))).toEqual([wake_text("subagent", "scout", "done: Found 3 files.")]);
  expect(Session.run(s.id)).toMatchObject({ status: "done", report: "Found 3 files." });
});

test("a run at work is tried again on a new holder, its attempts counted; one over is not", () => {
  const s = session("again");
  expect(Session.retry(s.id)).toMatchObject({ n: 1, status: "running", attempts: 2 });
  expect(Session.get(s.id)?.status).toBe("running");
  told(s, 1, { k: "end", ok: true, text: "ok" });
  expect(Session.retry(s.id)).toBeNull();
  expect(Session.run(s.id)?.attempts).toBe(2);
});

test("an event told again, or one older than the last taken, changes nothing", () => {
  const s = session();
  told(s, 1, { k: "text", text: "first" });
  told(s, 2, { k: "end", ok: true, text: "ok" });
  expect(told(s, 2, { k: "end", ok: true, text: "ok" })).toEqual([]);
  expect(told(s, 1, { k: "text", text: "late" })).toEqual([]);
  expect(Session.get(s.id)).toMatchObject({ status: "done", last: "first", ack: 2 });
});

test("one that reports to no one never wakes its agent: not as it ends, or is stopped", () => {
  const s = session("quiet", "none");
  expect(woke(told(s, 1, { k: "end", ok: true, text: "Done." }))).toEqual([]);
  expect(Session.run(s.id)).toMatchObject({ status: "done", report: "Done." });
  const stopped = session("hushed", "none");
  expect(woke(Session.move(stopped.id, "stop", "", { about: "stop 1.1", text: "by the user." }, none) ?? [])).toEqual([]);
});

test("a usage limit wakes no one, for an agent's subagent or a lead's worker, and it stays at work", () => {
  const s = session("spent");
  const w = session("spent-worker", "agent", session("spent-lead").id);
  expect([...woke(told(s, 1, { k: "limit", until: Date.now() + 2 * 3600e3 })), ...woke(told(w, 1, { k: "limit", until: Date.now() + 2 * 3600e3 }))]).toEqual([]);
  expect([...from(s), ...from(w)]).toEqual([]);
  expect([Session.get(s.id)?.status, Session.get(w.id)?.status]).toEqual(["running", "running"]);
});

test("the messages a run didn't take in start the next run on them when it ends", () => {
  const s = session("busy");
  Session.say({ id: s.id + "/r1", session: s.id, text: "Also do A.", mode: "queue", at: 1 });
  Session.say({ id: s.id + "/r2", session: s.id, text: "And B.", mode: "steer", at: 2 });
  const fx = told(s, 1, { k: "end", ok: true, text: "First part done." });
  expect(fx.map((f) => f.do)).toContain("next");
  expect(woke(fx)).toEqual([]);
  expect(Session.run(s.id)).toMatchObject({ n: 2, prompt: "Also do A.\n\nAnd B.", status: "running" });
  expect(Session.unheard(s.id)).toEqual([]);
  expect(woke(told(s, 2, { k: "end", ok: true, text: "A and B done." }))).toEqual([wake_text("subagent", "busy", "done: A and B done.")]);
});

test("a stop drops the messages not taken in", () => {
  const s = session();
  Session.say({ id: s.id + "/r1", session: s.id, text: "Later.", mode: "queue", at: 1 });
  Session.move(s.id, "stop", "", null, none);
  expect(Session.get(s.id)?.status).toBe("stopped");
  expect(Session.says(s.id).map((x) => x.heard)).toEqual([-1]);
});

test("the server's own step out of work is taken once", () => {
  const s = session("lost");
  const note = { about: "gone 1.1", text: "its holder ended before the run did: send it a message to go on" };
  expect(woke(Session.move(s.id, "failed", "its holder ended before the run did", note, none) ?? [])).toEqual([wake_text("subagent", "lost", "failed: its holder ended before the run did: send it a message to go on")]);
  expect(Session.move(s.id, "failed", "its holder ended before the run did", note, none)).toBeNull();
});

test("a session at work can't start another run; a done one runs again as its next run, a failed one tries its run again", () => {
  const s = session();
  expect(Session.again(s.id, "More.")).toBeNull();
  told(s, 1, { k: "end", ok: true, text: "ok" });
  expect(Session.again(s.id, "More.")).toMatchObject({ n: 2, prompt: "More.", attempts: 1, status: "running" });
  told(s, 2, { k: "end", ok: false, text: "boom" });
  expect(Session.again(s.id, null)).toMatchObject({ n: 2, attempts: 2, why: "", status: "running" });
});

test("an event and the wake it makes are taken together, or neither is", () => {
  const s = session("brink");
  const db = Disk.open();
  db.run("create trigger no_wake before insert on work_wakes begin select raise(abort, 'no wake'); end");
  expect(() => told(s, 1, { k: "end", ok: true, text: "ok" })).toThrow("no wake");
  expect(Session.get(s.id)).toMatchObject({ status: "running", ack: 0 });
  db.run("drop trigger no_wake");
  expect(woke(told(s, 1, { k: "end", ok: true, text: "ok" }))).toEqual([wake_text("subagent", "brink", "done: ok")]);
});

test("a record from an earlier version's tables opens with today's columns, its rows and unknown columns kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-"));
  const db = new Database(path.join(dir, "montroop.db"));
  db.run("create table work_sessions (id text primary key, name text not null, agent text not null, repo text not null, base text not null, branch text not null, worktree text not null, account text not null, model text not null, dir text not null, status text not null, sdk text not null default '', ack integer not null default 0, launches integer not null default 0, last text not null default '', made integer not null, at integer not null, legacy integer not null default 0)");
  db.run("create table work_runs (session text not null, n integer not null, prompt text not null, status text not null, attempts integer not null default 1, why text not null default '', started integer not null, ended integer, primary key (session, n))");
  db.run("create table work_calls (id text primary key, session text not null, input text not null, out text, at integer not null)");
  db.run("insert into work_sessions values ('a1d5e551', 'old', 'agent1', '/repo', 'main', 'old', '/repo-old', '', '', '/old', 'done', '', 3, 2, 'old words', 1, 1, 7)");
  db.run("insert into work_runs values ('a1d5e551', 1, 'the old prompt', 'done', 1, '', 1, 1)");
  db.run("insert into work_calls values ('c1', 'a1d5e551', '{}', null, 1)");
  db.close();
  const read = "import { Session } from './Session.ts'; console.log(JSON.stringify({ s: Session.get('a1d5e551'), runs: Session.runs('a1d5e551'), calls: Session.calls('a1d5e551') }))";
  const out = Bun.spawnSync(["bun", "-e", read], { cwd: path.resolve(import.meta.dir, "../.."), env: { ...process.env, TROOP_DIR: dir } });
  const got = JSON.parse(out.stdout.toString()) as { s: Record<string, unknown>; runs: Record<string, unknown>[]; calls: unknown[] };
  expect(got.s).toMatchObject({ name: "old", status: "done", ack: 3, launches: 2, archived: 0, legacy: 7, effort: "", memory: 0, write: 1 });
  expect(got.runs).toMatchObject([{ n: 1, prompt: "the old prompt", report: "" }]);
  expect(got.calls).toEqual([]);
});

test("a lead's worker reports to the lead, not to their agent, as it ends or is stopped", () => {
  const lead = session("lead");
  const w = session("worker", "agent", lead.id);
  const fx = told(w, 1, { k: "end", ok: true, text: "Merged." });
  expect([woke(fx), to(fx)]).toEqual([[wake_text("subagent", "worker", "done: Merged.")], [lead.id]]);
  expect(Session.again(w.id, "Once more.")).not.toBeNull();
  expect(to(Session.move(w.id, "stop", "", { about: "stop 2.1", text: "by the user." }, none) ?? [])).toEqual([lead.id]);
});

test("a lead done while a worker of its runs, a schedule of its is kept or a wake waits for it says nothing; once its last worker that reports to no one ends, its done comes, with its last reply, once", () => {
  const lead = session("boss");
  const [w1, w2] = [session("hand-1", "none", lead.id), session("hand-2", "none", lead.id)];
  told(lead, 1, { k: "end", ok: true, text: "Handed out." });
  told(w1, 1, { k: "end", ok: true, text: "One." });
  expect(from(lead)).toEqual([]);
  told(w2, 1, { k: "end", ok: false, text: "boom" });
  expect(from(lead)).toEqual([{ session: "", text: wake_text("subagent", "boss", "done: Handed out.") }]);
  Session.again(w1.id, "Again.");
  told(w1, 2, { k: "end", ok: true, text: "Two." });
  expect(from(lead)).toHaveLength(1);

  const ticking = session("ticking");
  Session.timed(ticking.id, timer("k1" + ticking.id.slice(0, 4), Date.now() + 3600e3));
  told(ticking, 1, { k: "end", ok: true, text: "Scheduled." });
  const woken = session("woken");
  told(session("reporter", "agent", woken.id), 1, { k: "end", ok: true, text: "Reported." });
  told(woken, 1, { k: "end", ok: true, text: "Waiting." });
  expect([...from(ticking), ...from(woken)]).toEqual([]);
});

test("a lead done whose last worker, one that reports to no one, is stopped by the user reports its done then", () => {
  const lead = session("overseer");
  const w = session("silent", "none", lead.id);
  told(lead, 1, { k: "end", ok: true, text: "Waiting on silent." });
  expect(from(lead)).toEqual([]);
  Session.move(w.id, "stop", "", { about: "stop 1.1", text: "by the user." }, none);
  expect(from(lead)).toEqual([{ session: "", text: wake_text("subagent", "overseer", "done: Waiting on silent.") }]);
});

test("a lead that fails reports at once, naming its workers still at work, and its schedules are cancelled", () => {
  const lead = session("fallen");
  session("fa", "agent", lead.id);
  session("fb", "none", lead.id);
  told(session("fc", "none", lead.id), 1, { k: "end", ok: true, text: "Over." });
  Session.timed(lead.id, timer("f1" + lead.id.slice(0, 4), Date.now() + 3600e3));
  expect(woke(told(lead, 1, { k: "end", ok: false, text: "boom" }))).toEqual([wake_text("subagent", "fallen", "failed: boom\n\nIts workers still at work: fa, fb.")]);
  expect(Session.timers(lead.id)).toEqual([]);
});

test("a lead's schedule due wakes it once, at the time it was due, and a cron one is kept for its next time", () => {
  const lead = session("ticker");
  const at = Date.UTC(2020, 0, 6, 12, 0);
  Session.timed(lead.id, timer("t1" + lead.id.slice(0, 4), at));
  Session.timed(lead.id, timer("t2" + lead.id.slice(0, 4), at, "0 * * * *"));
  Session.timed(lead.id, timer("t3" + lead.id.slice(0, 4), at + 7200e3));

  const fx = Session.due(at + 1000).filter((f) => f.do === "wake" && f.wake.session === lead.id);
  expect(woke(fx).toSorted()).toEqual(["[Timer t1" + lead.id.slice(0, 4) + "]\nCheck on the workers.", "[Timer t2" + lead.id.slice(0, 4) + "]\nCheck on the workers."]);
  expect(Session.timers(lead.id).map((t) => [t.id, t.at])).toEqual([["t2" + lead.id.slice(0, 4), "2020-01-06T13:00:00.000Z"], ["t3" + lead.id.slice(0, 4), "2020-01-06T14:00:00.000Z"]]);
  expect(woke(Session.due(at + 2000).filter((f) => f.do === "wake" && f.wake.session === lead.id))).toEqual([]);
});

test("a lead stood down has its schedules cancelled and the wakes not yet delivered to it dropped", () => {
  const lead = session("standing");
  const w = session("helper", "agent", lead.id);
  const [wake] = told(w, 1, { k: "end", ok: true, text: "Done." }).flatMap((f) => (f.do === "wake" ? [f.wake] : []));
  Session.timed(lead.id, timer("q1" + lead.id.slice(0, 4), Date.now() + 3600e3));

  expect(Session.quiet(lead.id)).toBe(1);
  expect(Session.timers(lead.id)).toEqual([]);
  expect(Session.owed(wake.id)).toBe(false);
  expect(Session.unsent().map((x) => x.id)).not.toContain(wake.id);
});
