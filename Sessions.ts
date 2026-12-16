// Sessions
// ========
// The server's side of subagents (Subagents), each a session: each run is
// a holder's (Holders), running its provider's driver as its job file says,
// in its worktree or a folder of its own; what it tells goes into the
// session's record (Session); each call of Montroop's tools it sends
// runs here once (Tools), its result kept till the holder took it. On
// boot the holders still running are adopted, and the sessions whose
// holder is gone marked as failed, to resume; a holder of one that died
// is tried again by the server itself, and siblings started together
// launch once the first has begun to answer. When its work is over, as
// Session decides, the agent gets one message that starts its turn
// ("[Subagent name] done: …"), and one for each message it sends with
// its message tool ("… says: …"), each kept in the record till it's in the
// agent's chat, so a restart neither loses nor repeats it (one that
// reports to no one tells nothing). An ephemeral one is archived once
// its run is over and its holder gone, its provider's transcript removed
// with its folder. A lead (one started with the subagent and schedule
// tools of its own, Subagents) is told the same way of its workers, and
// of its schedules as they come, and any subagent of the devices' jobs it
// started as they end: each message steers its run at work, or starts its
// next. Stopping one stops its workers, and cancels its
// schedules; archiving one archives its workers first.

import * as fs from "node:fs";
import * as path from "node:path";
import type { Out } from "./Agent.ts";
import type { Vendor } from "./AskAI.ts";
import { Browser, MEDIA } from "./Browser.ts";
import { call_gist, call_parse } from "./Call.ts";
import * as config from "./Config.ts";
import { Hold } from "./Hold.ts";
import { Holders, type Holder } from "./Holders.ts";
import { Limit } from "./Limit.ts";
import { err_why } from "./Err.ts";
import { get, parse, rec, str, text_of } from "./Json.ts";
import { Owner } from "./Owner.ts";
import { Room } from "./Room.ts";
import { Setup } from "./Setup.ts";
import { LABELS, Pick } from "./Pick.ts";
import { Providers } from "./Providers.ts";
import type { Job } from "./Driver.ts";
import type { Spec } from "./Machine.ts";
import { Session, type Effect, type Kept, type Mode, type Run } from "./Session.ts";
import type { Wake } from "./Wake.ts";
import { Team } from "./Team.ts";
import * as Timer from "./Timer.ts";
import { Todo } from "./Todo.ts";
import { Tools, type By } from "./Tools.ts";
import { clock, PICTURE, VIDEO, type SessionPage, type SessionRow, type Waits } from "./View.ts";
import { Wire, type Ev, type Told } from "./Wire.ts";
import { type Loss, Worktree } from "./Worktree.ts";

// what became of a message: into the run at work, kept for the next run,
// a run started on it, or nothing (one with its request id came already)
type Sent = "steered" | "queued" | "started" | "again";

// a subagent's job, fixed at its start: the job its holders run (its
// context's resume and its tools set at each launch), whether it gets the
// devices' MCP tools, the devices' tools and the skill tool (one started
// before those two were options gets them), and whether it leads: the
// subagent and schedule tools of its own
type Sub = { job: Omit<Job, "dir" | "tools">; mcp: boolean; devices?: boolean; skills?: boolean; lead?: boolean };

// what a wait on a subagent sees: its state, and its latest run's result
// (done) or why it ended so (failed, stopped)
type Waited = { id: string; name: string; status: string; waits: Waits; result: string; why: string };

type Refused = { agent: string; session: string; name: string; why: string };

export const DIR = path.join(config.DIR, "sessions");

const SUB = "sub.json";

export const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const REQUEST = "send needs a request: an id of your own for this message (any new text); on a retry, the same one, so it's sent once.";

const PAGE = 100;
const PAGE_MOST = 1000;

// the log lines a read shows: the latest, or a page from a point
const TAIL = 10;
const LINES = 50;
const LINES_MOST = 200;
const LINE = 300;

// how long, at most, between tries to deliver a wake its agent's chat
// or subagent didn't take
const REDELIVER = 60e3;

// how long, at most, the schedules' bell waits before it looks again
const BELL = 3600e3;

const DAY = 24 * 3600e3;

const AGAIN = "Your process was stopped before you were done, so the outcome of your last calls is unknown. Check what they did before doing any again, then go on with the task. The message you were working on:\n\n";

const GONE = "its holder ended before the run did";

// a subagent's holder that died is tried again, this many times in this
// long at most
const RETRIES = 3;
const RETRIES_IN = 5 * 60e3;

// how long siblings wait, at most, for the first to begin to answer
const LEAD = 60e3;

// what a run tells once its model has begun to answer
const ANSWERED = new Set<Ev["k"]>(["text", "tool", "turn", "limit", "end"]);

// what a run tells once a usage limit's wait is over
const GOES_ON = new Set<Ev["k"]>(["began", "text", "tool", "result", "turn", "compacted", "end"]);

// a stop doesn't wait for the unit to end, which takes up to its
// TimeoutStopSec; nothing new starts in the worktree till it has
const STOPPING = "Its holder is still stopping: try again in a few seconds.";

const SENT: Record<Sent, string> = {
  steered  : "Sent: it reaches the subagent at its next step.",
  queued   : "Queued: it starts the subagent's next run once this one ends.",
  started  : "Sent: the subagent runs again on it, where it left off.",
  again    : "A message with this request was sent already: not sent twice.",
};

// a file of a session's media folder, as the app asks for it; only
// pictures and videos (View's PICTURE, VIDEO) show in the page, the rest
// download
const FILE = /^[\w][\w.-]{0,200}$/;

// what each session's log told lately, once known, as far as seq: its
// latest line; the reset of the usage limit it waits on (null: none; a
// new holder waits on none till it says so) and whether it's extra
// usage's; the tokens of its latest
// request (null: none yet) and the window its provider told it measures
// them against (null: none told)
type Lately = { seq: number; last: string; until: number | null; extra: boolean; used: number | null; window: number | null };
const LATELY = new Map<string, Lately>();

// the server's stand-ins for its runs' waits on usage limits (stand_in),
// by session
const STANDS = new Map<string, AbortController>();

// the wakes being delivered
const SENDING = new Set<string>();
// the calls of Montroop's tools running here, by id, with their session
const CALLS = new Map<string, { session: string; stop: AbortController }>();
// the times each subagent's holder was tried again lately
const TRIED = new Map<string, number[]>();
// the subagents whose worktree waits for their holder to end, to be removed
const TIDYING = new Set<string>();
// the ephemeral subagents waiting for their holder to end, to be archived
const REAPING = new Set<string>();
// the siblings started with a subagent, launched once it has begun to
// answer
const FOLLOW = new Map<string, string[]>();
// the bell for the next schedule due
let RING: ReturnType<typeof setTimeout> | undefined;
// the server's: its tools; wake, a message into an agent's chat once (id:
// its act), false if it didn't take it; change, a session's row changed
const HOOKS = { tools: null as Tools | null, wake: (_: Wake) => Promise.resolve(false), change: () => {} };

export namespace Sessions {

  function holder(s: Session): Holder {
    return { id: s.id, dir: s.dir, unit: s.unit, sock: s.sock };
  }

  // at the server's start, before it takes requests, once the agents'
  // chats are open: the wake messages not yet in a chat are sent again;
  // the devices' jobs of calls a server before this one ran are kept for
  // their devices; a stopped session's holder still running (its server
  // killed midway) is stopped
  export function boot(tools: Tools, wake: (w: Wake) => Promise<boolean>, change: () => void): void {
    HOOKS.tools = tools;
    HOOKS.wake = wake;
    HOOKS.change = change;
    Room.sample();
    Holders.boot({ held, told: (id, t) => {
      const fx = take(id, t);
      return () => {
        after(id, fx);
        if (ANSWERED.has(t.ev.k)) {
          release(id);
        }
      };
    }, welcome, gone, call, took: (_, c) => Session.took(c), mine: (id) => Session.get(id) !== null });
    Todo.watch((id) => {
      if (Session.get(id) !== null) {
        Session.set(id, {});
        Holders.send(id, { $: "context", text: Todo.block(id).text });
        HOOKS.change();
      }
    });
    Session.unsent().forEach(deliver);
    ring();
    for (const s of Session.list(null)) {
      if (s.status === "running") {
        Session.calls(s.id).filter((c) => c.out === null).forEach((c) => Tools.adopt(tools, s.agent, c.tool, args_of(c.input), c.id, { as: "subagent", id: s.id }));
        Holders.adopt(s.id);
        const { until, extra } = lately(s);
        if (until !== null && until > Date.now()) {
          stand_in(s.id, until, extra);
        }
      } else if (s.status === "stopped" && Holders.alive(holder(s))) {
        Holders.stop(holder(s));
      }
      if (s.status !== "running") {
        tidy(s.id, true);
        reap(s.id);
      }
    }
  }

  // a live session's holder, to link to
  function held(id: string): { holder: Holder; ack: number } | null {
    const s = Session.get(id);
    return s === null || s.status !== "running" ? null : { holder: holder(s), ack: s.ack };
  }

  // a run's holder started on its first message, resuming the session's
  // Claude Code session if it has one; one whose earlier holders never
  // began one gets the session's first message before it; its unit and
  // socket named in the record. null: started; else why not, and with
  // about, its agent is told
  function launch(s: Session, prompt: string, about: string | null): string | null {
    const launches = s.launches + 1;
    const h = Holders.named(s.id, s.dir, launches);
    Session.set(s.id, { launches, unit: h.unit, sock: h.sock });
    LATELY.set(s.id, { ...lately(s), until: null });
    const first = s.launches > 0 && s.sdk === "" ? Session.runs(s.id)[0]?.prompt ?? prompt : prompt;
    const text = first === prompt ? prompt : first + "\n\n" + prompt;
    const why = start_holder(s, h, text);
    if (why !== null) {
      after(s.id, Session.move(s.id, "failed", why, about === null ? null : { about, text: why }, jobs) ?? []);
      return why;
    }
    HOOKS.change();
    return null;
  }

  // its holder on its job, in its folder (a worktree on no
  // branch made again, and set up again, if its last run's end removed
  // it). null: started; else why not
  function start_holder(s: Session, h: Holder, prompt: string): string | null {
    const sub = job_of(s);
    if (typeof sub === "string") {
      return sub;
    }
    if (place(s) === "folder") {
      fs.mkdirSync(s.worktree, { recursive: true });
    }
    if (place(s) === "detached" && !fs.existsSync(s.worktree)) {
      const why = Worktree.detach(s.repo, s.base, s.worktree);
      if (why !== null) {
        return why;
      }
      Setup.arm(s.agent, s.repo, s.worktree, s.dir);
    }
    const job = { ...sub.job, context: { ...sub.job.context, resume: s.sdk, run: [Todo.block(s.id)] }, tools: [] };
    return Holders.launch(h, "Montroop subagent " + s.name, { job, prompt, tools: kit_of(s, sub) });
  }

  // Montroop's tools a subagent is offered, as its job says
  function kit_of(s: Session, sub: Sub): Spec[] {
    return HOOKS.tools === null ? [] : Tools.kit(HOOKS.tools, s.agent, { memory: s.memory === 1, mcp: sub.mcp, write: s.write === 1, devices: sub.devices !== false, skills: sub.skills !== false, message: s.report === "agent", lead: sub.lead === true });
  }

  // a subagent's job, or why it can't be read
  function job_of(s: Session): Sub | string {
    try {
      return JSON.parse(fs.readFileSync(path.join(s.dir, SUB), "utf8")) as Sub;
    } catch (err) {
      return "its job can't be read: " + err_why(err);
    }
  }

  // a subagent made (Subagents), its job written in its folder
  export function subagent(s: Parameters<typeof Session.add>[0], sub: Sub, task: string): Session {
    fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(s.dir, SUB), JSON.stringify(sub) + "\n", { mode: 0o600 });
    return Session.add(s, task);
  }

  // subagents made together launched: the first now, the rest once it has
  // begun to answer, so they find its view in the prompt cache; the first
  // that can't start lets the rest go at once
  export function begin(ids: string[]): void {
    const [lead, ...rest] = ids;
    const s = lead === undefined ? null : Session.get(lead);
    if (s === null) {
      return;
    }
    FOLLOW.set(s.id, rest);
    setTimeout(() => release(s.id), LEAD).unref();
    const run = Session.run(s.id);
    if (launch(s, run?.prompt ?? "", null) !== null) {
      release(s.id);
    }
  }

  // the siblings that waited for id launched
  function release(id: string): void {
    const rest = FOLLOW.get(id) ?? [];
    FOLLOW.delete(id);
    rest.forEach(next_run);
  }

  // whether a subagent's holder may be tried again now, counted if so
  function retry(id: string): boolean {
    const now = Date.now();
    const tried = (TRIED.get(id) ?? []).filter((at) => now - at < RETRIES_IN);
    TRIED.set(id, tried.length < RETRIES ? [...tried, now] : tried);
    return tried.length < RETRIES;
  }

  // the holder is gone, its log taken in: a run it left unfinished
  // failed, to resume, or a subagent's at work tried again; a run the
  // record started whose holder never launched (the server stopped first)
  // launches
  function gone(id: string, was: Holder): void {
    const now = Session.get(id);
    const run = Session.run(id);
    if (now !== null && run !== null && now.status === "running") {
      const again = now.unit === was.unit && now.unit !== "" && retry(id) ? Session.retry(id) : null;
      const s = again === null ? null : Session.get(id);
      if (now.unit === "") {
        next_run(id);
      } else if (s !== null && again !== null) {
        launch(s, prompt_of(s, again), "launch " + attempt(again));
      } else if (now.unit === was.unit) {
        after(id, Session.move(id, "failed", GONE, { about: "gone " + attempt(run), text: GONE + ": send it a message to go on" }, jobs) ?? []);
      }
    }
    STANDS.get(id)?.abort();
    release(id);
    tidy(id, false);
    reap(id);
    HOOKS.change();
  }

  // a link's first message: the holder catches up with its todo list and
  // the messages it hasn't taken in
  function welcome(id: string): void {
    Holders.send(id, { $: "context", text: Todo.block(id).text });
    Session.unheard(id).filter((say) => say.mode !== "queue").forEach((say) => Holders.send(id, { $: "say", id: say.id, text: say.text }));
  }

  // a call of Montroop's tools its holder sent, run once: its result sent
  // as soon as it's in, and again each time the holder tells the call
  // again till it took it. One a server before this one started runs
  // again, as Tools.held_call says
  function call(id: string, c: string, tool: string, input: Record<string, unknown>): void {
    const s = Session.get(id);
    const kept = Session.call(c);
    if (s === null || HOOKS.tools === null || CALLS.has(c)) {
      return;
    }
    if (kept !== null && kept.out !== null) {
      Holders.send(id, { $: "result", id: c, out: Wire.out(JSON.parse(kept.out)) });
      return;
    }
    // a tool a subagent's options leave out is refused here too
    const sub = job_of(s);
    const offered = typeof sub !== "string" && kit_of(s, sub).some((t) => t.name === tool);
    if (!offered) {
      Holders.send(id, { $: "result", id: c, out: { text: "No tool " + tool + ".", fail: true } });
      return;
    }
    if (kept === null && !Session.calling({ id: c, session: id, tool, input: JSON.stringify(input), at: Date.now() })) {
      return;
    }
    const stop = new AbortController();
    CALLS.set(c, { session: id, stop });
    void Tools.held_call(HOOKS.tools, s.agent, tool, input, c, kept !== null, stop.signal, { as: "subagent", id }).catch((err: unknown) => ({ text: err_why(err), fail: true })).then((out) => {
      CALLS.delete(c);
      Session.called(c, out);
      Holders.send(id, { $: "result", id: c, out });
    });
  }

  function args_of(input: string): Record<string, unknown> {
    const x = parse(input);
    return rec(x) ? x : {};
  }

  // one event taken into the record, once: what's left to do after it
  function take(id: string, told: Told): Effect[] {
    const fx = Session.apply(id, told, jobs);
    // one not read yet is read from its log, which has the event already
    const known = LATELY.get(id);
    if (known !== undefined) {
      LATELY.set(id, lately_after(known, told));
    }
    const ev = told.ev;
    if (ev.k === "lifted") {
      Limit.lift(ev.key);
    } else if (ev.k === "limit") {
      stand_in(id, ev.until, ev.extra === true);
    } else if (GOES_ON.has(ev.k)) {
      STANDS.get(id)?.abort();
    }
    return fx;
  }

  // a run's wait on a usage limit till until, as one of the server's own:
  // what wakes the waits on its account, or has the service asked whether
  // its limit is gone, has the run ask again (extra: one for extra usage,
  // which only its reset ends)
  function stand_in(id: string, until: number, extra: boolean): void {
    STANDS.get(id)?.abort();
    const s = Session.get(id);
    if (s === null) {
      return;
    }
    const stop = new AbortController();
    STANDS.set(id, stop);
    const ask = () => Holders.send(id, { $: "lifted" });
    void Limit.wait(account(s), until - Date.now(), stop.signal, { probe: ask, extra }).then(() => {
      if (STANDS.get(id) === stop) {
        STANDS.delete(id);
      }
      if (!stop.signal.aborted) {
        ask();
      }
    });
  }

  // what a change to the record leaves to do, done once it's in
  function after(id: string, fx: Effect[]): void {
    for (const f of fx) {
      if (f.do === "wake") {
        deliver(f.wake);
      } else if (f.do === "over") {
        [...CALLS.values()].filter((c) => c.session === id).forEach((c) => c.stop.abort());
      } else {
        next_run(id);
      }
    }
    tidy(id, true);
    reap(id);
    HOOKS.change();
  }

  // an ephemeral one archived once its run is over, no device's job it
  // started runs (its report starts its next), and its holder has ended
  // (looked at again each second till it has), its provider's
  // transcript removed: nothing resumes it. One whose branch has work found
  // nowhere else is left as it is
  function reap(id: string): void {
    const s = Session.get(id);
    if (s === null || s.ephemeral === 0 || s.archived !== 0 || s.status === "running" || REAPING.has(id) || (HOOKS.tools !== null && Tools.bg(HOOKS.tools, (j) => j.session === id).length > 0)) {
      return;
    }
    if (Holders.alive(holder(s))) {
      REAPING.add(id);
      setTimeout(() => {
        REAPING.delete(id);
        reap(id);
      }, 1000).unref();
      return;
    }
    const sub = job_of(s);
    const why = archive(id, false);
    if (why !== null) {
      console.error("troop: ephemeral subagent " + s.name + " not archived: " + why);
    } else if (typeof sub !== "string" && s.sdk !== "") {
      Providers.forget(sub.job.account, s.dir, s.sdk);
    }
  }

  // a worktree on no branch removed once its run is over and its holder
  // has ended; wait: a holder still ending (a stop doesn't wait for it) is
  // looked at again each second till it has
  function tidy(id: string, wait: boolean): void {
    const s = Session.get(id);
    if (s === null || s.status === "running" || place(s) !== "detached" || !fs.existsSync(s.worktree)) {
      return;
    }
    if (!Holders.alive(holder(s))) {
      TIDYING.delete(id);
      unmake(s, false);
    } else if (wait && !TIDYING.has(id)) {
      TIDYING.add(id);
      setTimeout(() => {
        TIDYING.delete(id);
        tidy(id, true);
      }, 1000).unref();
    }
  }

  // where it works: a folder of its own, a worktree on no branch, or one
  // on its own branch
  function place(s: Session): "folder" | "detached" | "branch" {
    return s.repo === "" ? "folder" : s.branch === "" ? "detached" : "branch";
  }

  // its folder or worktree (and branch) removed; null: done, else why not
  function unmake(s: Session, force: boolean): string | null {
    if (place(s) === "folder") {
      fs.rmSync(s.worktree, { recursive: true, force: true });
      return null;
    }
    return Worktree.remove(s.repo, s.base, s.branch, s.worktree, force);
  }

  // the holder of the run the record started on the messages the last
  // one didn't take in
  function next_run(id: string): void {
    const s = Session.get(id);
    const run = Session.run(id);
    if (s !== null && run !== null && s.status === "running") {
      launch(s, prompt_of(s, run), "launch " + attempt(run));
    }
  }

  // what a run's holder starts on: a run tried again on a Claude Code
  // session is told it was cut off
  function prompt_of(s: Session, run: Run): string {
    return run.attempts > 1 && s.sdk !== "" ? AGAIN + run.prompt : run.prompt;
  }

  function attempt(run: { n: number; attempts: number }): string {
    return run.n + "." + run.attempts;
  }

  // into the agent's chat, unless it's there already, or to a lead;
  // marked sent once it is. One not taken is tried again, less
  // often each time, while the server runs and its agent is there, and at
  // its next boot
  function deliver(w: Kept): void {
    if (!SENDING.has(w.id)) {
      SENDING.add(w.id);
      redeliver(w, 0);
    }
  }

  function redeliver(w: Kept, tries: number): void {
    const took = w.session !== "" ? Promise.resolve(woken(w)) : Owner.act_get(w.id) === null ? HOOKS.wake(w).catch(() => false) : Promise.resolve(true);
    void took.then((ok) => {
      if (ok) {
        Session.sent(w.id);
      }
      if (ok || Team.get(w.agent) === null) {
        SENDING.delete(w.id);
      } else {
        setTimeout(() => redeliver(w, tries + 1), Math.min(REDELIVER, 1000 * 2 ** tries)).unref();
      }
    });
  }

  // a wake to a subagent, as a message from its request: false, to try
  // again (its holder still stopping, or no room for a new run); one it
  // can't take any more (stood down, archived) is dropped
  function woken(w: Kept): boolean {
    const s = Session.get(w.session);
    if (s === null || s.archived !== 0 || !Session.owed(w.id)) {
      return true;
    }
    if (s.status !== "running" && Room.refused(Room.now(s.agent)) !== null) {
      return false;
    }
    const sent = say(s.id, w.text, w.id, "steer", null, "launch " + w.id);
    return typeof sent === "string" || sent.why !== STOPPING;
  }

  function ring(): void {
    clearTimeout(RING);
    const next = Session.next_due();
    if (next !== null) {
      RING = setTimeout(fire, Math.min(BELL, Math.max(0, next - Date.now())));
      RING.unref();
    }
  }

  function fire(): void {
    Session.due(Date.now()).forEach((f) => f.do === "wake" && deliver(f.wake));
    ring();
    HOOKS.change();
  }

  // a subagent's message to whoever started it (its message tool), kept
  // once per call
  export function message(id: string, call: string, text: string): Out {
    if (text.trim() === "") {
      return { text: "Say something.", fail: true };
    }
    after(id, Session.message(id, call, text));
    return { text: "Sent.", fail: false };
  }

  // the report of a device's job a subagent started, to it, as a message
  // that steers its run at work or starts its next (key: what makes it
  // taken once); false: it can't take one (gone, archived, stopped or
  // failed)
  export function report(id: string, key: string, text: string): boolean {
    const s = Session.get(id);
    if (s === null || s.archived !== 0 || s.status === "stopped" || s.status === "failed") {
      return false;
    }
    after(id, Session.report(id, key, text));
    return true;
  }

  // whether a device's job the subagent started for its latest task runs,
  // or one a worker of its started for the worker's
  function jobs(id: string): boolean {
    const s = Session.get(id);
    return s !== null && HOOKS.tools !== null && (Tools.bg(HOOKS.tools, (j) => j.session === id && j.ask === s.asks).length > 0 || workers(s).some((w) => jobs(w.id)));
  }

  // which of its tasks a device's job the subagent starts now is for
  export function asks(id: string): number {
    return Session.get(id)?.asks ?? 0;
  }

  // a lead's schedule kept, or why not
  export function schedule(id: string, timer: Timer.Timer | string): Out {
    if (typeof timer === "string") {
      return { text: timer, fail: true };
    }
    if (Session.timers(id).length >= Timer.TIMERS) {
      return { text: "You have " + Timer.TIMERS + " schedules, the most kept: cancel one first.", fail: true };
    }
    Session.timed(id, timer);
    ring();
    HOOKS.change();
    return { text: "Scheduled " + timer.id + ": " + Timer.timer_when(timer) + ".", fail: false };
  }

  export function schedules(id: string): Out {
    const lines = Session.timers(id).map(Timer.timer_line);
    return { text: lines.length === 0 ? "No schedules." : lines.join("\n"), fail: false };
  }

  export function unschedule(id: string, timer: string): Out {
    if (!Session.untimed(id, timer)) {
      return { text: "No schedule " + timer + ".", fail: true };
    }
    ring();
    HOOKS.change();
    return { text: "Cancelled " + timer + ".", fail: false };
  }

  // a message to a session: into its run if one is at work (steer), or
  // kept for its next run (queue), else it starts the next; request: the
  // caller's id for it, so a retry sends it once; about: a wake's, with no
  // caller to tell, whoever started it is told of a run that can't start;
  // none: a message from whoever started it, a new task
  function say(id: string, text: string, request: string, mode: Mode, floor: string | null, about: string | null = null): Sent | { why: string } {
    const s = Session.get(id);
    if (s === null || s.archived !== 0) {
      return { why: "No subagent " + id + "." };
    }
    if (text.trim() === "") {
      return { why: "Say something." };
    }
    const live = s.status === "running";
    const key = id + "/" + request;
    const said = Session.says(id).find((say) => say.id === key);
    if (said !== undefined && (live || said.heard !== 0)) {
      return "again";
    }
    if (floor !== null) {
      return { why: floor };
    }
    if (!live && Holders.alive(holder(s))) {
      return { why: STOPPING };
    }
    const fresh = Session.say({ id: key, session: id, text, mode, at: Date.now() });
    if (fresh && about === null) {
      Session.asked(id);
    }
    if (live) {
      if (mode === "steer") {
        Holders.send(id, { $: "say", id: key, text });
      }
      return mode === "steer" ? "steered" : "queued";
    }
    const why = Session.again(id, text, [key]) === null ? Session.label(s) + " can't take a message now." : launch(s, text, about);
    if (why !== null) {
      Session.unsay(key);
    }
    return why === null ? "started" : { why };
  }

  // the session's latest run tried again where it stopped (its holder
  // gone, or stopped)
  function resume(id: string): string | null {
    const s = Session.get(id);
    const last = Session.run(id);
    if (s === null || last === null || s.archived !== 0) {
      return "No subagent " + id + ".";
    }
    if (s.status === "done" || s.status === "running") {
      return Session.label(s) + " is " + s.status + ": nothing to resume.";
    }
    if (Holders.alive(holder(s))) {
      return STOPPING;
    }
    const run = Session.again(id, null);
    return run === null ? Session.label(s) + " can't be resumed now." : launch(s, prompt_of(s, run), null);
  }

  // its holder and everything it started killed (the whole unit), its
  // browser closed; the messages it didn't take in are dropped with it; a
  // lead's workers stopped first and its schedules cancelled (one whose run
  // is over stands down so too). by: the user, or its agent stopping a
  // lead's worker: whoever started it is told who; why: for its record
  function stop(id: string, by: "user" | "agent" | null, why = ""): string | null {
    const s = Session.get(id);
    const run = Session.run(id);
    if (s === null || run === null) {
      return "No subagent " + id + ".";
    }
    const below = workers(s).filter((w) => stop(w.id, null, "its lead " + s.name + " was stopped") === null).length + Session.quiet(id);
    const who = by === "user" ? "the user" : by === "agent" && s.parent !== "" ? Team.get(s.agent)?.name ?? "its agent" : null;
    const fx = Session.move(id, "stop", why, who === null ? null : { about: "stop " + attempt(run), text: "by " + who + ". " + kept(s) + ": send it a message to go on." }, jobs);
    if (fx === null) {
      HOOKS.change();
      return below > 0 ? null : Session.label(s) + " is " + s.status + " already.";
    }
    Holders.stop(holder(s));
    void Browser.close(s.dir);
    tidy(id, true);
    after(id, fx);
    return null;
  }

  // the subagents a lead started, not archived
  function workers(s: Session): Session[] {
    return Session.list(s.agent).filter((x) => x.parent === s.id);
  }

  // its worktree and branch removed, the record kept, its schedules
  // cancelled; a lead's workers archived first; force: even with work found
  // nowhere else
  function archive(id: string, force: boolean): string | null {
    const s = Session.get(id);
    if (s === null || s.archived !== 0) {
      return "No subagent " + id + ".";
    }
    const busy = [s, ...workers(s)].find((x) => x.status === "running");
    if (busy !== undefined) {
      return Session.label(busy) + " is " + busy.status + ": stop it first.";
    }
    for (const w of workers(s)) {
      const why = archive(w.id, force);
      if (why !== null) {
        return "Its worker " + w.name + " isn't archived: " + why;
      }
    }
    if (Holders.alive(holder(s))) {
      return STOPPING;
    }
    const why = unmake(s, force);
    if (why !== null) {
      return why;
    }
    void Browser.forget(s.dir);
    Session.quiet(id);
    ring();
    Session.set(id, { archived: 1 });
    Todo.drop(id);
    Holders.forget(holder(s));
    LATELY.delete(id);
    TRIED.delete(id);
    HOOKS.change();
    return null;
  }

  // each subagent its agent started, with its workers, archived once
  // none of them was at work (a run, its holder, a device's job it
  // started, a schedule, a wake from or to it not yet delivered) for days
  // before now; one archiving would lose work of is left, with why; days
  // 0: none
  export function sweep(now: number, days: number): Refused[] {
    if (days === 0) {
      return [];
    }
    const owed = new Set(Session.unsent().map((w) => w.session));
    return Session.list(null).filter((s) => s.parent === "").flatMap((s) => {
      const all = family(s);
      const busy = all.some((x) => x.status === "running" || Holders.alive(holder(x)) || Session.timers(x.id).length > 0 || Session.untold(x.id) || owed.has(x.id) || (HOOKS.tools !== null && Tools.bg(HOOKS.tools, (j) => j.session === x.id).length > 0));
      if (busy || Math.max(...all.map((x) => x.at)) > now - days * DAY) {
        return [];
      }
      const folder = all.find((x) => place(x) === "folder");
      const why = folder === undefined ? archive(s.id, false) : (folder === s ? "its" : "its worker " + folder.name + "'s") + " folder isn't a git worktree, so archiving would delete it";
      return why === null ? [] : [{ agent: s.agent, session: s.id, name: s.name, why }];
    });
  }

  // what archiving a subagent and its workers would delete that's kept
  // nowhere else, a worker's under its name; plain: one of them works in a
  // folder that is no worktree, all of which goes; null: not checkable
  export function at_stake(id: string): { commits: number | null; entries: Loss[] | null; plain: boolean } {
    const s = Session.get(id);
    const all = s === null ? [] : family(s);
    const each = all.map((x) => {
      const under = x === s ? "" : x.name + "/";
      const lost = place(x) === "folder" ? { commits: 0, entries: Worktree.contents(x.worktree) } : Worktree.lost(x.repo, x.base, x.branch, x.worktree);
      return { commits: lost.commits, entries: lost.entries?.map((e) => ({ ...e, path: under + e.path })) ?? null };
    });
    return {
      commits : each.some((x) => x.commits === null) ? null : each.reduce((n, x) => n + (x.commits ?? 0), 0),
      entries : each.some((x) => x.entries === null) ? null : each.flatMap((x) => x.entries ?? []),
      plain   : all.some((x) => place(x) === "folder"),
    };
  }

  function family(s: Session): Session[] {
    return [s, ...workers(s).flatMap(family)];
  }

  // what the session told, after seq, at most n; or with before, the
  // last n before it
  function log(id: string, after: number, n: number, before: number | null): Told[] {
    const s = Session.get(id);
    const all = s === null ? [] : Hold.told(s.dir);
    return before === null ? all.filter((t) => t.seq > after).slice(0, n) : all.filter((t) => t.seq < before).slice(-n || all.length);
  }

  // the subagent as the app shows it
  export function row(s: Session): SessionRow {
    const told = lately(s);
    const run = Session.run(s.id);
    const waits: Waits = s.status === "running" && told.until !== null ? "limit" : null;
    const ended = run?.ended ?? null;
    const models = Pick.models([vendor(s)], LABELS).map(([, m]) => m);
    const model = models.find((m) => m.id === s.model || m.label === s.model);
    // one Claude Code names on its own (opus, its default): the least window
    const window = told.window ?? model?.window ?? Math.min(...models.map((m) => m.window));
    const next = Session.timers(s.id)[0];
    return {
      id: s.id, name: s.name, agent: s.agent, parent: s.parent, branch: s.branch, task: line(Session.task(s.id), LINE), model: model?.label ?? s.model, effort: s.effort, script: s.script,
      status: s.status, waits, until: waits === "limit" ? told.until : null, meter: told.used === null ? null : { tokens: told.used, window },
      last: told.last, started: run?.started ?? s.made, ended, at: s.at, untold: ended !== null && Session.untold(s.id), next: next === undefined ? null : Date.parse(next.at),
    };
  }

  // the vendor it runs at
  function vendor(s: Session): Vendor {
    return s.provider === "openai" ? (s.account === "key" ? "openai-api" : "openai-sub") : s.account === "key" ? "claude-api" : "claude-sub";
  }

  function account(s: Session): { vendor: Vendor; account: string } {
    return { vendor: vendor(s), account: s.account };
  }

  // what its log told lately, read from it the first time
  function lately(s: Session): Lately {
    const known = LATELY.get(s.id) ?? Hold.told(s.dir).reduce(lately_after, { seq: 0, last: line(s.last, LINE), until: null, extra: false, used: null, window: null });
    LATELY.set(s.id, known);
    return known;
  }

  function lately_after(l: Lately, t: Told): Lately {
    if (t.seq <= l.seq) {
      return l;
    }
    const last = latest_of(t.ev);
    return { seq: t.seq, last: last === "" ? l.last : last, until: t.ev.k === "limit" ? t.ev.until : GOES_ON.has(t.ev.k) ? null : l.until, extra: t.ev.k === "limit" ? t.ev.extra === true : l.extra, used: t.ev.k === "used" ? t.ev.tokens : l.used, window: t.ev.k === "used" && t.ev.window !== undefined ? t.ev.window : l.window };
  }

  // the session's page, with a page of its log (log)
  function page(s: Session, after: number, n: number, before: number | null): SessionPage {
    return {
      ...row(s),
      base      : s.base,
      worktree  : s.worktree,
      archived  : s.archived !== 0,
      runs      : Session.runs(s.id).map(({ n: k, prompt, status, attempts, why, report, started, ended }) => ({ n: k, prompt, status, attempts, why, report, started, ended })),
      says      : Session.says(s.id).map(({ id, text, mode, heard, at }) => ({ id, text, mode, heard, at })),
      timers    : Session.timers(s.id),
      todo      : Todo.items(s.id),
      media     : media(s),
      log       : log(s.id, after, n, before),
    };
  }

  // the session's media files, oldest first
  function media(s: Session): string[] {
    const dir = path.join(s.dir, MEDIA);
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => FILE.test(f) && fs.statSync(path.join(dir, f)).isFile()) : [];
    return names.map((f) => ({ f, at: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => a.at - b.at).map(({ f }) => f);
  }

  // a subagent of agent's once its run is over, or ms on, or the waiter
  // gone (as it is then); null: agent has no such subagent, archived or not
  export async function waited(agent: string, id: string, ms: number, signal: AbortSignal): Promise<Waited | null> {
    const end = Date.now() + ms;
    for (;;) {
      const s = Session.get(id);
      if (s === null || s.agent !== agent) {
        return null;
      }
      const run = Session.run(id);
      if (s.status !== "running" || Date.now() >= end || signal.aborted) {
        return { id, name: s.name, status: s.status, waits: row(s).waits, result: s.status === "done" ? run?.report ?? "" : "", why: run?.why ?? "" };
      }
      await Bun.sleep(200);
    }
  }

  // what the subagent tool does but start, by name: on all the agent's
  // subagents, its leads' workers too, or on a lead's own workers
  export function act(agent: string, args: Record<string, unknown>, by: By): Out {
    const arg = (k: string) => (args[k] === undefined || args[k] === null ? "" : text_of(args[k]).trim());
    const ok = (text: string): Out => ({ text, fail: false });
    const no = (text: string): Out => ({ text, fail: true });
    const lead = by.as === "subagent" ? by.id : null;
    const all = Session.list(agent);
    const mine = (lead === null ? all : all.filter((x) => x.parent === lead)).map(row);
    const action = arg("action");
    const actions = ["start", "send", "read", "stop", "list", "archive", ...(lead === null ? ["setup"] : [])];
    if (!actions.includes(action)) {
      return no("action is " + actions.slice(0, -1).join(", ") + " or " + actions.at(-1) + ".");
    }
    if (action === "setup") {
      return Setup.tool(agent, args);
    }
    if (action === "list") {
      const tops = mine.filter((x) => !mine.some((y) => y.id === x.parent));
      const lines = (x: SessionRow, depth: number): string[] => [
        "  ".repeat(depth) + x.name + (depth > 0 ? " (" + mine.find((y) => y.id === x.parent)?.name + "'s worker)" : "") + ": " + x.status + (x.branch === "" ? "" : ", branch " + x.branch) + (x.next === null ? "" : ", its next schedule " + clock(x.next)) + used(x.id, ", ") + (x.last === "" ? "" : ", last: " + line(x.last, 80)),
        ...mine.filter((y) => y.parent === x.id).flatMap((y) => lines(y, depth + 1)),
      ];
      const rows = mine.length === 0 ? ["You have no subagents."] : tops.flatMap((x) => lines(x, 0));
      return ok([...rows, ...(lead === null ? Setup.listed(agent) : []), "This computer: " + Room.said(Room.now(agent, lead)) + "."].join("\n"));
    }
    const s = mine.find((x) => x.name === arg("name"));
    if (s === undefined) {
      return no("You have no subagent " + JSON.stringify(arg("name")) + ". Yours: " + (mine.map((x) => x.name).join(", ") || "none") + ".");
    }
    switch (action) {
      case "send": {
        const mode = arg("mode") || "steer";
        if (arg("request") === "") {
          return no(REQUEST);
        }
        if (mode !== "steer" && mode !== "queue") {
          return no("mode is steer or queue.");
        }
        // one done or stopped starts a new run
        const floor = s.status === "running" ? null : Room.refused(Room.now(agent, lead));
        const sent = say(s.id, arg("text"), arg("request"), mode, floor);
        return typeof sent !== "string" ? no(sent.why) : ok(SENT[sent] + " You get a message when it's done or needs you: don't wait for it.");
      }
      case "read": {
        const record = Session.get(s.id);
        return record === null ? no("No subagent " + s.name + ".") : ok(read(record, args.after === undefined ? null : Number(args.after) || 0, Number(args.n) || LINES));
      }
      case "stop": {
        const why = stop(s.id, lead === null ? "agent" : null, arg("why"));
        const record = Session.get(s.id);
        if (why !== null || record === null) {
          return no(why ?? "No subagent " + s.name + ".");
        }
        const idle = record.status === s.status ? "Its workers are stopped and its schedules cancelled; it was " + s.status + " already. " : "";
        return ok("Stopped " + s.name + ". " + idle + kept(record) + ": send it a message to go on, or archive it.");
      }
      default: {
        const why = archive(s.id, args.force === true);
        const record = Session.get(s.id);
        return why !== null || record === null ? no(why ?? "No subagent " + s.name + ".") : ok("Archived " + s.name + ": " + ({ folder: "its folder is", detached: "its worktree is", branch: "its worktree and branch are" }[place(record)]) + " removed, its record kept.");
      }
    }
  }

  // what its processes use, after lead; "": not measured
  function used(id: string, lead: string): string {
    const u = Room.used(id);
    return u === null ? "" : lead + u;
  }

  // what a stopped one keeps
  function kept(s: Session): string {
    return { folder: "Its folder stays", detached: "Its worktree goes with its run (a new run makes it again)", branch: "Its worktree and branch stay" }[place(s)];
  }

  function line(text: string, most: number): string {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > most ? flat.slice(0, most) + "…" : flat;
  }

  // what a logged event says, "" for nothing
  function body_of(ev: Ev): string {
    return ev.k === "text" ? ev.text :
      ev.k === "tool" ? ev.name + " " + ev.input :
      ev.k === "result" ? (ev.error ? "error: " : "") + ev.text :
      ev.k === "turn" || ev.k === "end" ? ev.text :
      ev.k === "limit" ? "waits for a usage limit, till " + clock(ev.until) :
      ev.k === "setup" ? (ev.ok === null ? "sets up its worktree" + (ev.text === "" ? "" : ": " + ev.text) : ev.ok ? "its worktree is set up" : "its worktree's setup failed: " + ev.text) :
      "";
  }

  // what an event shows as the session's latest line in the app; "": none
  function latest_of(ev: Ev): string {
    return line(ev.k === "tool" ? ev.name + " " + call_gist(call_parse(ev.name + " " + ev.input)) : body_of(ev), LINE);
  }

  // a logged event as a line
  function said(t: Told): string {
    const body = body_of(t.ev);
    return t.seq + " " + t.ev.k + (body === "" ? "" : ": " + line(body, LINE));
  }

  // what a read shows: its state, its report, and
  // the log's latest lines, or n of them after a point
  function read(s: Session, after: number | null, n: number): string {
    const p = page(s, 0, Infinity, null);
    const run = p.runs.at(-1) ?? null;
    const all = p.log.filter((t) => !["began", "heard", "compacted", "used", "lifted"].includes(t.ev.k));
    const shown = after === null ? all.slice(-TAIL) : all.filter((t) => t.seq > after).slice(0, Math.min(Math.max(1, n), LINES_MOST));
    const more = after !== null && shown.length > 0 && all.at(-1) !== shown.at(-1);
    const where = { folder: "Folder " + p.worktree, detached: "Worktree " + p.worktree + " at " + p.base + ", on no branch", branch: "Branch " + p.branch + " from " + p.base + ", worktree " + p.worktree }[place(s)];
    const how = " Model " + s.model + (s.effort === "" ? "" : ", effort " + s.effort) + ".";
    const head = Session.label(s) + ": " + p.status + (run === null ? "" : ", run " + run.n + (run.attempts > 1 ? " (attempt " + run.attempts + ")" : "")) + used(s.id, ", ") + ". " + where + ", media " + path.join(s.dir, MEDIA) + "." + how;
    const lead = s.parent === "" ? null : Session.get(s.parent);
    const below = workers(s);
    const lines = [
      head,
      ...(lead === null ? [] : ["Started by " + Session.label(lead) + "."]),
      ...(below.length === 0 ? [] : ["Its workers: " + below.map((w) => w.name + " (" + w.status + ")").join(", ") + "."]),
      ...p.timers.map((t) => "Its schedule " + Timer.timer_line(t)),
      ...(run !== null && run.report !== "" ? ["Result: " + run.report] : run !== null && run.why !== "" ? ["Why it " + run.status + ": " + run.why] : []),
      "",
      (after === null ? "Its latest lines" : "Its lines after " + after) + ":",
      ...(shown.length === 0 ? ["(none)"] : shown.map(said)),
      ...(more ? ["(more: read with after=" + shown.at(-1)?.seq + ")"] : after === null && all.length > TAIL ? ["(earlier lines: read with after=0)"] : []),
    ];
    return lines.join("\n");
  }

  export async function http(req: Request, p: string): Promise<Response> {
    const url = new URL(req.url);
    const file = /^\/api\/sessions\/([0-9a-f]{8})\/media\/([^/]+)$/.exec(p);
    if (file !== null) {
      const s = Session.get(file[1]);
      let name = "";
      try {
        name = decodeURIComponent(file[2]);
      } catch {}
      const at = s === null || !FILE.test(name) ? null : Bun.file(path.join(s.dir, MEDIA, name));
      const kept: Record<string, string> = PICTURE.test(name) || VIDEO.test(name) ? {} : { "content-type": "application/octet-stream", "content-disposition": "attachment" };
      return at !== null && (await at.exists()) ? new Response(at, { headers: { "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", ...kept } }) : new Response("not found", { status: 404 });
    }
    const m = /^\/api\/sessions(?:\/([0-9a-f]{8})(?:\/(say|resume|stop|archive|todo))?)?$/.exec(p);
    if (m === null) {
      return Response.json({ error: "No such subagent call." }, { status: 404 });
    }
    const [, id, act] = m;
    const out = (why: string | null, more: object = {}) => {
      const s = Session.get(id);
      return Response.json(why === null ? { ...(s === null ? {} : row(s)), ...more } : { error: why }, { status: why === null ? 200 : 409 });
    };
    if (req.method === "GET" && act === undefined) {
      if (id === undefined) {
        return Response.json(Session.list(url.searchParams.get("agent")).map(row));
      }
      const s = Session.get(id);
      const after = Number(url.searchParams.get("after") ?? 0) || 0;
      const before = url.searchParams.has("before") ? Number(url.searchParams.get("before")) || Infinity : null;
      const asked = Number(url.searchParams.get("n") ?? PAGE);
      const n = Math.min(Math.max(0, Number.isNaN(asked) ? PAGE : asked), PAGE_MOST);
      return s === null ? Response.json({ error: "No subagent " + id + "." }, { status: 404 }) : Response.json(page(s, after, n, before));
    }
    if (req.method !== "POST") {
      return new Response("a subagent act is a POST", { status: 405 });
    }
    if (!Owner.browser(req)) {
      return Response.json({ error: "Change a subagent in the web app: a device can't." }, { status: 403 });
    }
    if (id === undefined) {
      return Response.json({ error: "A subagent is started with its agent's subagent tool." }, { status: 405 });
    }
    const body: unknown = await req.json().catch(() => null);
    const text = (k: string) => str(get(body, k)) ?? "";
    switch (act) {
      case "say": {
        const sent = say(id, text("text"), text("request") || crypto.randomUUID(), text("mode") === "queue" ? "queue" : "steer", null);
        return typeof sent === "string" ? out(null, { sent: SENT[sent] }) : out(sent.why);
      }
      case "todo": {
        const s = Session.get(id);
        const items = s === null || s.archived !== 0 ? "No subagent " + id + "." : Todo.change(id, rec(body) ? body : {}, true);
        return typeof items === "string" ? out(items) : out(null, { todo: items });
      }
      case "resume":
        return out(resume(id));
      case "stop":
        return out(stop(id, "user"));
      default:
        return out(archive(id, get(body, "force") === true));
    }
  }

}
