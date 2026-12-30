// Submons
// =======
// The server's side of submons (SubmonTool): each run is a
// holder's (Holders), running its provider's driver as its launch says, in
// its worktree or a folder of its own; what it tells goes into the
// submon's record (Submon); each call of Monland's tools it sends
// runs here once (Tools), its result kept till the holder took it. On
// boot the holders still running are adopted, and the submons whose
// holder is gone marked as failed, to resume; a holder of one that died
// is tried again by the server itself, and siblings started together
// launch once the first has begun to answer. When its work is over, as
// Submon decides, the mon gets one message that starts its turn
// ("[Submon name] done: …"), and one for each message it sends with
// its message tool ("… says: …"), each kept in the record till it's in the
// mon's chat, so a restart neither loses nor repeats it (one that
// reports to no one tells nothing). An ephemeral one is archived once
// its run is over and its holder gone, its provider's transcript removed
// with its folder. A lead (one started with the submon and schedule
// tools of its own, SubmonTool) is told the same way of its submons, and
// of its schedules as they come, and any submon of the devices' jobs it
// started as they end: each message steers its run at work, or starts its
// next. Stopping one stops its submons, and cancels its
// schedules; archiving one archives its submons first.

import * as fs from "node:fs";
import * as path from "node:path";
import type { Out, ToolShape } from "../../protocol/model.ts";
import { Browser, MEDIA, Setup, type Loss, Worktree } from "../../core/workspace/workspace.ts";
import { call_gist, call_parse } from "../../lib/call.ts";
import { z } from "zod";
import { Hold, Holders, type Holder } from "../../core/holders/holders.ts";
import { Limit, Model, Models } from "../../core/model/model.ts";
import { err_why } from "../../lib/err.ts";
import { Owner } from "../../core/auth/auth.ts";
import { Disk } from "../../core/disk/disk.ts";
import { Capacity } from "./capacity.ts";
import type { Vendor } from "../../lib/pick.ts";
import { LAUNCH } from "../../core/model/model.ts";
import { read_json } from "../../core/write/write.ts";
import { Submon, type Effect, type Kept, type Latest } from "./submon.ts";
import type { Delivery } from "../../lib/delivery.ts";
import { Team } from "../../core/team/team.ts";
import { type MonId, SUBMON_ID, type SubmonId } from "../../lib/ids.ts";
import * as Timer from "../../lib/timer.ts";
import { Addons, type Linking } from "../../core/addons/addons.ts";
import { Running } from "../../core/running/running.ts";
import { Tools, type By } from "../../core/tools/tools.ts";
import { Waits } from "../../core/waits/waits.ts";
import { body, posted, type Route } from "../../core/http/http.ts";
import type { Api, SubmonDetail, SubmonMode, SubmonRow, Limited } from "../../protocol/app.ts";
import { PICTURE, VIDEO } from "../../lib/media.ts";
import { clock } from "../../lib/time.ts";
import { backoff, until } from "../../lib/wait.ts";
import type { By as StoppedBy } from "../../protocol/command.ts";
import { type Calling, type Ev, type Told, Wire } from "../../protocol/hold.ts";
import { DATA_DIR } from "../../lib/env.ts";

// what became of a message: into the run at work, kept for the next run,
// a run started on it, or nothing (one with its request id came already)
type Sent = "steered" | "queued" | "started" | "again";

const WHOSE = z.object({ mon: z.string().transform((id) => id as MonId), name: z.string() });

const JOB = z.object({ whose: WHOSE.optional(), launch: LAUNCH, mcp: z.boolean(), devices: z.boolean(), skills: z.boolean(), lead: z.boolean() });

type SubmonJob = z.infer<typeof JOB>;

// what a wait on a submon sees: its state, and its latest run's result
// (done) or why it ended so (failed, stopped)
type Waited = { id: SubmonId; name: string; status: string; limited: Limited; result: string; why: string };

type Refused = { mon: MonId; submon: SubmonId; name: string; why: string };

export const DIR = path.join(DATA_DIR, "submons");

const SUB = "submon.json";

export const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const REQUEST = "send needs a request: an id of your own for this message (any new text); on a retry, the same one, so it's sent once.";

const AT = "^/api/submons/(" + SUBMON_ID + ")";
const ON_MEDIA = new RegExp(AT + "/media/([^/]+)$");
const ON_ONE = new RegExp(AT + "(?:/(say|resume|stop|archive))?$");

const PAGE = 100;
const PAGE_MOST = 1000;

// the log lines a read shows: the latest, or a page from a point
const TAIL = 10;
const LINES = 50;
const LINES_MOST = 200;
const LINE = 300;

// how long, at most, between tries to deliver a wake its mon's chat
// or submon didn't take
const REDELIVER = 60e3;

// how long, at most, the schedules' bell waits before it looks again
const BELL = 3600e3;

const DAY = 24 * 3600e3;

const AGAIN = "Your process was stopped before you were done, so the outcome of your last calls is unknown. Check what they did before doing any again, then go on with the task. The message you were working on:\n\n";

const GONE = "its holder ended before the run did";

// a submon's holder that died is tried again, this many times in this
// long at most
const RETRIES = 3;
const RETRIES_IN = 5 * 60e3;

// how long siblings wait, at most, for the first to begin to answer
const LEAD = 60e3;

// what a run tells once its model has begun to answer
const ANSWERED = new Set<Ev["k"]>(["text", "tool", "turn", "limit", "end"]);

// what a run tells once its wait is over
const GOES_ON = new Set<Ev["k"]>(["began", "text", "tool", "result", "turn", "compacted", "end"]);

// a stop doesn't wait for the unit to end, which takes up to its
// TimeoutStopSec; nothing new starts in the worktree till it has
const STOPPING = "Its holder is still stopping: try again in a few seconds.";

const SENT: Record<Sent, string> = {
  steered  : "Sent: it reaches the submon at its next step.",
  queued   : "Queued: it starts the submon's next run once this one ends.",
  started  : "Sent: the submon runs again on it, where it left off.",
  again    : "A message with this request was sent already: not sent twice.",
};

// a file of a submon's media folder, as the app asks for it; only
// pictures and videos (lib/media.ts's PICTURE, VIDEO) show in the page, the rest
// download
const FILE = /^[\w][\w.-]{0,200}$/;

// what each submon's log told lately, once known, as far as seq: its
// latest line and whether it is a tool call without a title; the reset of
// the usage limit it waits on (null: none; a new holder waits on none till
// it says so) and whether it's extra usage's; the tokens of its latest request
// (null: none yet) and the window its provider told it measures them
// against (null: none told)
type Lately = { seq: number; last: string; tool: boolean; offline: boolean; until: number | null; extra: boolean; used: number | null; window: number | null };
const LATELY = new Map<SubmonId, Lately>();

// the server's stand-ins for its runs' waits on usage limits (stand_in),
// by submon
const STANDS = new Map<SubmonId, AbortController>();

// the wakes being delivered
const SENDING = new Set<string>();
// the calls of Monland's tools running here, by id, with their submon
const CALLS = new Map<string, { submon: SubmonId; stop: AbortController }>();
// the times each submon's holder was tried again lately
const TRIED = new Map<SubmonId, number[]>();
// the submons whose worktree waits for their holder to end, to be removed
const TIDYING = new Set<SubmonId>();
// the ephemeral submons waiting for their holder to end, to be archived
const REAPING = new Set<SubmonId>();
// the siblings started with a submon, launched once it has begun to
// answer
const FOLLOW = new Map<SubmonId, SubmonId[]>();
// the bell for the next schedule due
let RING: ReturnType<typeof setTimeout> | undefined;
// the server's: its tools; wake, a message into a mon's chat once (id:
// its act), false if it didn't take it; change, a submon's row changed
const HOOKS = { tools: null as Tools | null, wake: (_: Delivery) => Promise.resolve(false), change: () => {} };

export namespace Submons {

  function holder(s: Submon): Holder {
    return { id: s.id, dir: s.dir, unit: s.unit, sock: s.sock };
  }

  // at the server's start, before it takes requests, once the mons'
  // chats are open: the wake messages not yet in a chat are sent again;
  // the devices' requests of calls a server before this one ran are kept for
  // their devices; a stopped submon's holder still running (its server
  // killed midway) is stopped
  export function boot(tools: Tools, wake: (w: Delivery) => Promise<boolean>, change: () => void): void {
    HOOKS.tools = tools;
    HOOKS.wake = wake;
    HOOKS.change = change;
    Capacity.sample();
    Holders.boot({ holder: held, told: of_submon(told, () => {}), welcome: of_submon(welcome, undefined), gone: of_submon(gone, undefined), call: of_submon(call, undefined), took: (_, c) => Submon.took(c), mine: (id) => Submon.id_of(id) !== null });
    Submon.unsent().forEach(deliver);
    lost().forEach(deliver);
    ring();
    for (const s of Submon.list(null)) {
      if (s.status === "running") {
        Submon.calls(s.id).filter((c) => c.out === null).forEach((c) => void Tools.adopt(tools, s.mon, { id: c.id, name: c.tool, args: c.input }, { as: "submon", id: s.id }));
        Holders.adopt(s.id);
        const { until, extra } = lately(s);
        if (until !== null && until > Date.now()) {
          stand_in(s.id, until, extra);
        }
      } else if (stopping(s)) {
        Holders.stop(holder(s));
      }
      if (s.status !== "running") {
        tidy(s.id, true);
        reap(s.id);
      }
    }
  }

  function lost(): Kept[] {
    const known = Submon.known();
    const folders = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((id) => new RegExp("^" + SUBMON_ID + "$").test(id) && !known.has(id)) : [];
    return folders.flatMap((id) => {
      const dir = path.join(DIR, id);
      const sub = job_in(dir);
      const { whose = null, launch } = typeof sub === "string" ? {} : sub;
      if (whose !== null && Team.get(whose.mon) === null) {
        return [];
      }
      const task = launch === undefined ? "" : "\nIts task: " + Wire.clip(launch.context.task) + "\nIts folder: " + launch.cwd;
      return Submon.lost(id, whose, "the computer went off before its record was on the disk, so it isn't in your list, and what it did isn't known. Look at what is left before you start it again." + task + "\nIts files: " + dir);
    }).flatMap((f) => (f.do === "deliver" ? [f.delivery] : []));
  }

  function of_submon<A extends unknown[], R>(run: (id: SubmonId, ...args: A) => R, or: R): (id: string, ...args: A) => R {
    return (holder, ...args) => {
      const id = Submon.id_of(holder);
      return id === null ? or : run(id, ...args);
    };
  }

  function told(id: SubmonId, t: Told): () => void {
    const fx = take(id, t);
    return () => {
      after(id, fx);
      if (ANSWERED.has(t.ev.k)) {
        release(id);
      }
    };
  }

  // whether a holder told to stop (a stopped submon's, or one with no socket,
  // whose start failed) may still work in its worktree. One whose run ended is
  // not waited for: what it left running and ignores SIGTERM can go on beside
  // the next run till it's killed (Service's UNIT_STOP)
  function stopping(s: Submon): boolean {
    return (s.status === "stopped" || s.sock === "") && Holders.alive(holder(s));
  }

  // a live submon's holder, to link to
  function held(id: string): { holder: Holder; ack: number } | null {
    const s = Submon.get(id);
    return s === null || s.status !== "running" ? null : { holder: holder(s), ack: s.ack };
  }

  // a run's holder started on its first message, resuming the submon's
  // Claude Code session if it has one; one whose earlier holders never
  // began one gets the submon's first message before it; its unit and
  // socket named in the record. null: started; else why not, and with
  // about, its mon is told
  function launch(s: Submon, message: string, about: string | null): string | null {
    const launches = s.launches + 1;
    const h = Holders.named({ id: s.id, dir: s.dir, n: launches });
    Submon.set(s.id, { launches, unit: h.unit, sock: h.sock });
    LATELY.set(s.id, { ...lately(s), until: null, offline: false });
    const first = s.launches > 0 && s.provider_session === null ? Submon.task(s.id) : message;
    const text = first === message ? message : first + "\n\n" + message;
    const why = start_holder(s, h, text);
    if (why !== null) {
      // its unit may run all the same: stopped, and nothing to link to
      Holders.stop(h);
      Submon.set(s.id, { sock: "" });
      after(s.id, Submon.move(s.id, "failed", why, about === null ? null : { about, text: why }, jobs) ?? []);
      return why;
    }
    tell_addons(s.id, "start");
    HOOKS.change();
    return null;
  }

  function tell_addons(id: SubmonId, of: "start" | "end"): void {
    const s = Submon.get(id);
    const links = s === null ? [] : Submon.links(s);
    const run = links.length === 0 ? undefined : Submon.latest_news(id, of);
    run !== undefined && Addons.ran(links, run);
  }

  // its holder on its launch, in its folder (a worktree on no
  // branch made again, and set up again, if its last run's end removed
  // it). null: started; else why not
  function start_holder(s: Submon, h: Holder, message: string): string | null {
    const sub = job_in(s.dir);
    if (typeof sub === "string") {
      return sub;
    }
    if (s.repo === null) {
      fs.mkdirSync(s.worktree, { recursive: true });
    } else if (s.branch === null && !fs.existsSync(s.worktree)) {
      const why = Worktree.detach({ repo: s.repo, base: s.base, dir: s.worktree });
      if (why !== null) {
        return why;
      }
      Setup.arm(s.mon, { repo: s.repo, worktree: s.worktree, dir: s.dir });
    }
    const launch = { ...sub.launch, context: { ...sub.launch.context, resume: s.provider_session ?? "", run: [Addons.block(s.id)] }, dropped: Addons.replaced(), whose: { mon: s.mon, submon: s.id, who: Submon.who(s.mon, s.id) } };
    return Holders.launch(h, "Monland submon " + s.name, { launch, message, tools: kit_of(s, sub), seq: s.ack });
  }

  // Monland's tools a submon is offered, as its record says
  function kit_of(s: Submon, sub: SubmonJob): ToolShape[] {
    return HOOKS.tools === null ? [] : Tools.kit(HOOKS.tools, s.mon, { memory: s.memory, mcp: sub.mcp, write: s.write, devices: sub.devices, skills: sub.skills, message: s.report === "mon", lead: sub.lead });
  }

  // a submon's record, or why it can't be read
  function job_in(dir: string): SubmonJob | string {
    try {
      return read_json(path.join(dir, SUB), JOB) ?? "its record is gone: no " + SUB + " in " + dir;
    } catch (err) {
      return "its record can't be read: " + err_why(err);
    }
  }

  // a submon made (SubmonTool), its record written in its folder
  export function add(s: Parameters<typeof Submon.add>[0], sub: Omit<SubmonJob, "whose">, task: string, texts: Linking["texts"]): Submon {
    fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(s.dir, SUB), JSON.stringify({ ...sub, whose: { mon: s.mon, name: s.name } }) + "\n", { mode: 0o600 });
    void Disk.wrote(path.join(s.dir, SUB));
    void Disk.wrote(s.dir);
    return Disk.open().transaction(() => {
      texts.forEach((text) => Addons.brief(s.mon, s.id, text));
      return Submon.add(s, task);
    })();
  }

  // submons made together launched: the first now, the rest once it has
  // begun to answer, so they find its view in the prompt cache; the first
  // that can't start lets the rest go at once
  export function begin(ids: SubmonId[]): void {
    const [lead, ...rest] = ids;
    const s = lead === undefined ? null : Submon.get(lead);
    if (s === null) {
      return;
    }
    FOLLOW.set(s.id, rest);
    setTimeout(() => release(s.id), LEAD).unref();
    const run = Submon.latest(s.id);
    if (launch(s, run?.message ?? "", null) !== null) {
      release(s.id);
    }
  }

  // the siblings that waited for id launched
  function release(id: SubmonId): void {
    const rest = FOLLOW.get(id) ?? [];
    FOLLOW.delete(id);
    rest.forEach(next_run);
  }

  // whether a submon's holder may be tried again now, counted if so
  function retry(id: SubmonId): boolean {
    const now = Date.now();
    const tried = (TRIED.get(id) ?? []).filter((at) => now - at < RETRIES_IN);
    TRIED.set(id, tried.length < RETRIES ? [...tried, now] : tried);
    return tried.length < RETRIES;
  }

  // the holder is gone, its log taken in: a run it left unfinished
  // failed, to resume, or a submon's at work tried again; a run the
  // record started whose holder never launched (the server stopped first)
  // launches
  function gone(id: SubmonId, was: Holder): void {
    const now = Submon.get(id);
    const run = Submon.latest(id);
    if (now !== null && run !== null && now.status === "running") {
      const again = now.unit === was.unit && now.unit !== "" && retry(id) ? Submon.retry(id) : null;
      const s = again === null ? null : Submon.get(id);
      if (now.unit === "") {
        next_run(id);
      } else if (s !== null && again !== null) {
        launch(s, prompt_of(s, again), "launch " + attempt(again));
      } else if (now.unit === was.unit) {
        after(id, Submon.move(id, "failed", GONE, { about: "gone " + attempt(run), text: GONE + ": send it a message to go on" }, jobs) ?? []);
      }
    }
    STANDS.get(id)?.abort();
    release(id);
    tidy(id, false);
    reap(id);
    HOOKS.change();
  }

  function context(id: SubmonId): string {
    return Addons.block(id).text;
  }

  export const LINKS = {
    owed  : Submon.owed_links,
    taken : (...link: Parameters<typeof Submon.take_link>) => {
      Submon.take_link(...link);
      HOOKS.change();
    },
    runs  : Submon.linked_runs,
  };

  export function tell_context(id: SubmonId): void {
    Submon.set(id, {});
    Holders.send(id, { $: "context", text: context(id) });
    HOOKS.change();
  }

  // a link's first message: the holder catches up with what the addons put
  // for it and the messages it hasn't taken in
  function welcome(id: SubmonId): void {
    Holders.send(id, { $: "context", text: context(id) });
    Submon.unheard(id).filter((say) => say.mode !== "queue").forEach((say) => Holders.send(id, { $: "say", id: say.id, text: say.text }));
  }

  // a call of Monland's tools its holder sent, run once: its result sent
  // as soon as it's in, and again each time the holder tells the call
  // again till it took it. One a server before this one started runs
  // again, as Tools.held_call says
  function call(id: SubmonId, { id: c, tool, input }: Calling): void {
    const s = Submon.get(id);
    const kept = Submon.call(c);
    if (s === null || HOOKS.tools === null || CALLS.has(c)) {
      return;
    }
    if (kept !== null && kept.out !== null) {
      Holders.send(id, { $: "result", id: c, out: kept.out });
      return;
    }
    // a tool a submon's options leave out is refused here too
    const sub = job_in(s.dir);
    const offered = typeof sub !== "string" && kit_of(s, sub).some((t) => t.name === tool);
    if (!offered) {
      Holders.send(id, { $: "result", id: c, out: { text: "No tool " + tool + ".", fail: true } });
      return;
    }
    if (kept === null && !Submon.calling({ id: c, submon: id, tool, input, at: Date.now() })) {
      return;
    }
    const stop = new AbortController();
    CALLS.set(c, { submon: id, stop });
    void Tools.held_call(HOOKS.tools, s.mon, { id: c, name: tool, args: input }, kept !== null, stop.signal, { as: "submon", id }).catch((err: unknown) => ({ text: err_why(err), fail: true })).then((out) => {
      CALLS.delete(c);
      Submon.called(c, out);
      Holders.send(id, { $: "result", id: c, out });
    });
  }

  // one event taken into the record, once: what's left to do after it
  function take(id: SubmonId, told: Told): Effect[] {
    const fx = Submon.apply(id, { ...told, ev: why_ended(id, told.ev) }, jobs);
    // one not read yet is read from its log, which has the event already
    const known = LATELY.get(id);
    if (known !== undefined) {
      LATELY.set(id, lately_after(known, told));
    }
    const ev = told.ev;
    if (ev.k === "window") {
      Models.learn(ev.vendor, ev.model, ev.tokens);
    } else if (ev.k === "lifted") {
      Limit.lift(ev.key);
    } else if (ev.k === "limit") {
      stand_in(id, ev.until, ev.extra === true);
    } else if (GOES_ON.has(ev.k)) {
      STANDS.get(id)?.abort();
    }
    return fx;
  }

  function why_ended(id: SubmonId, ev: Ev): Ev {
    const s = Submon.get(id);
    if (s === null || ev.k !== "end" || ev.ok) {
      return ev;
    }
    const at = vendor(s);
    return { ...ev, text: Models.why(ev.text, [{ vendor: at, model: s.model, name: Models.label(at, s.model) }], s.account) };
  }

  // a run's wait on a usage limit till until, as one of the server's own:
  // what wakes the waits on its account, or has the service asked whether
  // its limit is gone, has the run ask again (extra: one for extra usage,
  // which only its reset ends)
  function stand_in(id: SubmonId, until: number, extra: boolean): void {
    STANDS.get(id)?.abort();
    const s = Submon.get(id);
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
  function after(id: SubmonId, fx: Effect[]): void {
    for (const f of fx) {
      if (f.do === "deliver") {
        deliver(f.delivery);
      } else if (f.do === "over") {
        [...CALLS.values()].filter((c) => c.submon === id).forEach((c) => c.stop.abort());
        tell_addons(id, "end");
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
  function reap(id: SubmonId): void {
    const s = Submon.get(id);
    if (s === null || !s.ephemeral || s.archived || s.status === "running" || REAPING.has(id) || (HOOKS.tools !== null && Tools.bg(HOOKS.tools, (j) => j.submon === id).length > 0)) {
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
    const sub = job_in(s.dir);
    const why = archive(id, false);
    if (why !== null) {
      console.error("monland: ephemeral submon " + s.name + " not archived: " + why);
    } else if (typeof sub !== "string" && s.provider_session !== null) {
      Model.forget(sub.launch.account, { dir: s.dir, sdk: s.provider_session });
    }
  }

  // a worktree on no branch removed once its run is over and its holder
  // has ended; wait: a holder still ending (a stop doesn't wait for it) is
  // looked at again each second till it has
  function tidy(id: SubmonId, wait: boolean): void {
    const s = Submon.get(id);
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
  function place(s: Submon): "folder" | "detached" | "branch" {
    return s.repo === null ? "folder" : s.branch === null ? "detached" : "branch";
  }

  // its folder or worktree (and branch) removed; null: done, else why not
  function unmake(s: Submon, force: boolean): string | null {
    if (s.repo === null) {
      fs.rmSync(s.worktree, { recursive: true, force: true });
      return null;
    }
    return Worktree.remove({ repo: s.repo, base: s.base, branch: s.branch, dir: s.worktree }, force);
  }

  // the holder of the run the record started on the messages the last
  // one didn't take in
  function next_run(id: SubmonId): void {
    const s = Submon.get(id);
    const run = Submon.latest(id);
    if (s !== null && run !== null && s.status === "running") {
      launch(s, prompt_of(s, run), "launch " + attempt(run));
    }
  }

  // what a run's holder starts on: a run tried again on a Claude Code
  // submon is told it was cut off
  function prompt_of(s: Submon, run: Latest): string {
    return run.attempts > 1 && s.provider_session !== null ? AGAIN + run.message : run.message;
  }

  function attempt(run: Latest): string {
    return run.n + "." + run.attempts;
  }

  // into the mon's chat, unless it's there already, or to a lead;
  // marked sent once it is. One not taken is tried again, less
  // often each time, while the server runs and its mon is there, and at
  // its next boot
  function deliver(w: Kept): void {
    if (!SENDING.has(w.id)) {
      SENDING.add(w.id);
      redeliver(w, 0);
    }
  }

  function redeliver(w: Kept, tries: number): void {
    const { submon } = w;
    const took = submon !== null ? Promise.try(() => woken(w, submon)) : Owner.act_get(w.id) === null ? HOOKS.wake(w) : Promise.resolve(true);
    void took.catch(() => false).then((ok) => {
      if (ok) {
        Submon.sent(w.id);
      }
      if (ok || Team.get(w.mon) === null) {
        SENDING.delete(w.id);
      } else {
        setTimeout(() => redeliver(w, tries + 1), backoff(tries, REDELIVER)).unref();
      }
    });
  }

  // a wake to a submon, as a message from its request: false, to try
  // again (its holder still stopping, no room for a new run, or a record
  // this version can't read); one it can't take any more (stood down,
  // archived) is dropped
  function woken(w: Kept, submon: SubmonId): boolean {
    const s = Submon.get(submon);
    if (s === null || s.archived || !Submon.owed(w.id)) {
      return true;
    }
    if (s.status !== "running" && Capacity.refused(Capacity.now(s.mon)) !== null) {
      return false;
    }
    const sent = say(s.id, { id: w.id, text: w.text, mode: "steer" }, null, "launch " + w.id);
    return typeof sent === "string" || sent.why !== STOPPING;
  }

  function ring(): void {
    clearTimeout(RING);
    const next = Submon.next_due();
    if (next !== null) {
      RING = setTimeout(fire, Math.min(BELL, Math.max(0, next - Date.now())));
      RING.unref();
    }
  }

  function fire(): void {
    Submon.due(Date.now()).forEach((f) => f.do === "deliver" && deliver(f.delivery));
    ring();
    HOOKS.change();
  }

  // a submon's message to whoever started it (its message tool), kept
  // once per call
  export function message(id: SubmonId, { call, text }: { call: string; text: string }): Out {
    if (text.trim() === "") {
      return { text: "Say something.", fail: true };
    }
    after(id, Submon.message(id, { call, text }));
    return { text: "Sent.", fail: false };
  }

  // the report of a device's job a submon started, to it, as a message
  // that steers its run at work or starts its next (key: what makes it
  // taken once); false: it can't take one (gone, archived, stopped or
  // failed)
  export function report(id: SubmonId, { key, text }: { key: string; text: string }): boolean {
    if (Submon.told(key)) {
      return true;
    }
    const s = Submon.readable(id);
    if (s === null || s.archived || s.status === "stopped" || s.status === "failed") {
      return false;
    }
    after(id, Submon.report(id, { key, text }));
    return true;
  }

  // what a Stop couldn't end of its commands, to it, or up to the first above
  // it where it can't take it or that one did it
  export function unstopped(id: SubmonId, by: StoppedBy, message: { key: string; text: string }): void {
    const above = (submon: SubmonId) => Submon.get(submon)?.lead ?? null;
    let to = by === "mon" ? above(id) : id;
    while (to !== null && !report(to, message)) {
      to = above(to);
    }
    if (to === null) {
      after(id, Submon.report(id, message, null));
    }
  }

  // whether a device's job the submon started for its latest task runs,
  // or one a submon of its started for the submon's
  function jobs(id: SubmonId): boolean {
    const task = Submon.task_index(id);
    return HOOKS.tools !== null && (Tools.bg(HOOKS.tools, (j) => j.submon === id && j.task_index === task).length > 0 || Submon.led_by(id).some((w) => jobs(w.id)));
  }

  // a lead's schedule kept, or why not
  export function schedule(id: SubmonId, timer: Timer.Timer | string): Out {
    if (typeof timer === "string") {
      return { text: timer, fail: true };
    }
    if (Submon.timers(id).length >= Timer.TIMERS) {
      return { text: "You have " + Timer.TIMERS + " schedules, the most kept: cancel one first.", fail: true };
    }
    Submon.timed(id, timer);
    ring();
    HOOKS.change();
    return { text: "Scheduled " + timer.id + ": " + Timer.timer_when(timer) + ".", fail: false };
  }

  export function schedules(id: SubmonId): Out {
    const lines = Submon.timers(id).map(Timer.timer_line);
    return { text: lines.length === 0 ? "No schedules." : lines.join("\n"), fail: false };
  }

  export function unschedule(id: SubmonId, timer: string): Out {
    if (!Submon.untimed(id, timer)) {
      return { text: "No schedule " + timer + ".", fail: true };
    }
    ring();
    HOOKS.change();
    return { text: "Cancelled " + timer + ".", fail: false };
  }

  // a message to a submon: into its run if one is at work (steer), or
  // kept for its next run (queue), else it starts the next; request: the
  // caller's id for it, so a retry sends it once; about: a wake's, with no
  // caller to tell, whoever started it is told of a run that can't start;
  // none: a message from whoever started it, a new task
  function say(id: SubmonId, { id: request, text, mode }: { id: string; text: string; mode: SubmonMode }, floor: string | null, about: string | null = null): Sent | { why: string } {
    const s = Submon.get(id);
    if (s === null || s.archived) {
      return { why: "No submon " + id + "." };
    }
    if (text.trim() === "") {
      return { why: "Say something." };
    }
    const live = s.status === "running";
    const key = id + "/" + request;
    const said = Submon.says(id).find((say) => say.id === key);
    if (said !== undefined && (live || said.heard !== 0)) {
      return "again";
    }
    if (floor !== null) {
      return { why: floor };
    }
    if (stopping(s)) {
      return { why: STOPPING };
    }
    const fresh = Submon.say({ id: key, submon: id, text, mode, at: Date.now() });
    if (fresh && about === null) {
      Submon.asked(id);
    }
    if (live) {
      if (mode === "steer") {
        Holders.send(id, { $: "say", id: key, text });
      }
      return mode === "steer" ? "steered" : "queued";
    }
    const why = Submon.again(id, text, [key]) === null ? Submon.label(s) + " can't take a message now." : launch(s, text, about);
    if (why !== null) {
      Submon.unsay(key);
    }
    return why === null ? "started" : { why };
  }

  // the submon's latest run tried again where it stopped (its holder
  // gone, or stopped)
  function resume(id: SubmonId): string | null {
    const s = Submon.get(id);
    const last = Submon.latest(id);
    if (s === null || last === null || s.archived) {
      return "No submon " + id + ".";
    }
    if (s.status === "done" || s.status === "running") {
      return Submon.label(s) + " is " + s.status + ": nothing to resume.";
    }
    if (stopping(s)) {
      return STOPPING;
    }
    const run = Submon.again(id, null);
    return run === null ? Submon.label(s) + " can't be resumed now." : launch(s, prompt_of(s, run), null);
  }

  // its holder and everything it started killed (the whole unit), and the
  // commands it runs on devices, its browser closed; the messages it didn't
  // take in are dropped with it; a lead's submons stopped first and its
  // schedules cancelled (one whose run is over stands down so too). by: who
  // did it, as whoever started it is told (null: not told); owner: the user
  // is behind it, as its commands say; why: for its record
  function stop(id: SubmonId, by: "user" | "mon" | null, why = "", owner = by === "user"): string | null {
    const s = Submon.get(id);
    const run = Submon.latest(id);
    if (s === null || run === null) {
      return "No submon " + id + ".";
    }
    const below = Submon.led_by(s.id).filter((w) => stop(w.id, null, "its lead " + s.name + " was stopped", owner) === null).length + Submon.quiet(id) + stop_commands(id, owner ? "owner" : "mon");
    const who = by === "user" ? "the user" : by === "mon" && s.lead !== null ? Team.get(s.mon)?.name ?? "its mon" : null;
    const fx = Submon.move(id, "stop", why, who === null ? null : { about: "stop " + attempt(run), text: "by " + who + ". " + kept(s) + ": send it a message to go on." }, jobs);
    if (fx === null) {
      after(id, who !== null && below > 0 ? Submon.settle(id) : []);
      return below > 0 ? null : Submon.label(s) + " is " + s.status + " already.";
    }
    Holders.stop(holder(s));
    void Browser.close(s.dir);
    tidy(id, true);
    after(id, fx);
    return null;
  }

  function stop_commands(id: SubmonId, by: StoppedBy): number {
    const ids = Running.stoppable(id);
    Submon.mark_told(id, ids.flatMap(Running.told_keys));
    return ids.filter((command) => Running.stop(command, by) === null).length;
  }

  // a submon a lead started whose record this version can't read, by name
  function unread_under(s: Submon): string | undefined {
    const read = new Set(Submon.led_by(s.id).map((w) => w.name));
    return Submon.names(s.mon, s.id).find((name) => !read.has(name));
  }

  // its worktree and branch removed, the record kept, its schedules
  // cancelled; a lead's submons archived first; force: even with work found
  // nowhere else
  function archive(id: SubmonId, force: boolean): string | null {
    const s = Submon.get(id);
    if (s === null || s.archived) {
      return "No submon " + id + ".";
    }
    const busy = [s, ...Submon.led_by(s.id)].find((x) => x.status === "running");
    if (busy !== undefined) {
      return Submon.label(busy) + " is " + busy.status + ": stop it first.";
    }
    const unread = unread_under(s);
    if (unread !== undefined) {
      return "A later version of Monland wrote its submon " + unread + " and this one can't read it, so neither is archived.";
    }
    for (const w of Submon.led_by(s.id)) {
      const why = archive(w.id, force);
      if (why !== null) {
        return "Its submon " + w.name + " isn't archived: " + why;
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
    Submon.quiet(id);
    ring();
    Submon.set(id, { archived: true });
    Waits.done(s.mon, "submon " + id);
    Addons.drop(id);
    Holders.forget(holder(s));
    LATELY.delete(id);
    TRIED.delete(id);
    HOOKS.change();
    return null;
  }

  // each submon its mon started, with its submons, archived once
  // none of them was at work (a run, its holder, a device's job it
  // started, a schedule, a wake from or to it not yet delivered) for days
  // before now; one archiving would lose work of is left, with why; days
  // 0: none
  export function sweep(now: number, days: number): Refused[] {
    if (days === 0) {
      return [];
    }
    const owed = new Set(Submon.unsent().map((w) => w.submon));
    return Submon.list(null).filter((s) => s.lead === null).flatMap((s) => {
      const all = family(s);
      const busy = all.some((x) => x.status === "running" || unread_under(x) !== undefined || Holders.alive(holder(x)) || Submon.scheduled(x.id) || Submon.untold(x.id) || owed.has(x.id) || (HOOKS.tools !== null && Tools.bg(HOOKS.tools, (j) => j.submon === x.id).length > 0));
      if (busy || Math.max(...all.map((x) => x.at)) > now - days * DAY) {
        return [];
      }
      const folder = all.find((x) => place(x) === "folder");
      const why = folder === undefined ? archive(s.id, false) : (folder === s ? "its" : "its submon " + folder.name + "'s") + " folder isn't a git worktree, so archiving would delete it";
      return why === null ? [] : [{ mon: s.mon, submon: s.id, name: s.name, why }];
    });
  }

  export function at_stake(id: SubmonId): { commits: number | null; entries: Loss[] | null; plain: boolean } {
    const s = Submon.get(id);
    const all = s === null ? [] : family(s);
    const each = all.map((x) => {
      const under = x === s ? "" : x.name + "/";
      const lost = x.repo === null ? { commits: 0, entries: Worktree.contents(x.worktree) } : Worktree.lost({ repo: x.repo, base: x.base, branch: x.branch, dir: x.worktree });
      return { commits: lost.commits, entries: lost.entries?.map((e) => ({ ...e, path: under + e.path })) ?? null };
    });
    return {
      commits : each.some((x) => x.commits === null) ? null : each.reduce((n, x) => n + (x.commits ?? 0), 0),
      entries : each.some((x) => x.entries === null) ? null : each.flatMap((x) => x.entries ?? []),
      plain   : all.some((x) => place(x) === "folder"),
    };
  }

  function family(s: Submon): Submon[] {
    return [s, ...Submon.led_by(s.id).flatMap(family)];
  }

  // what the submon told, after seq, at most n; or with before, the
  // last n before it
  function log(id: SubmonId, after: number, n: number, before: number | null): Told[] {
    const s = Submon.get(id);
    const all = s === null ? [] : Hold.told(s.dir);
    return before === null ? all.filter((t) => t.seq > after).slice(0, n) : all.filter((t) => t.seq < before).slice(-n || all.length);
  }

  // the submon as the app shows it
  export function row(s: Submon): SubmonRow {
    const told = lately(s);
    const [run = null] = Disk.readable([s.id], Submon.run);
    const waits: Limited = s.status !== "running" ? null : told.offline ? "offline" : told.until !== null ? "limit" : null;
    const ended = run?.ended ?? null;
    const window = told.window ?? Models.window_of(vendor(s), s.model);
    const next = Submon.timers(s.id)[0];
    return {
      id: s.id, name: s.name, mon: s.mon, lead: s.lead ?? "", branch: s.branch ?? "", link: Submon.links(s).at(0) ?? null, task: line(Submon.task(s.id), LINE), model: Models.label(vendor(s), s.model), effort: s.effort, script: s.script ?? "",
      status: s.status, limited: waits, until: waits === "limit" ? told.until : null, meter: told.used === null || window === null ? null : { tokens: told.used, window },
      last: told.last, tool: told.tool, started: run?.started ?? s.made, ended, at: s.at, untold: ended !== null && Submon.untold(s.id), next: next === undefined ? null : Date.parse(next.at),
    };
  }

  // the vendor it runs at
  function vendor(s: Submon): Vendor {
    return s.provider === "openai" ? (s.account === "key" ? "openai-api" : "openai-sub") : s.account === "key" ? "claude-api" : "claude-sub";
  }

  function account(s: Submon): { vendor: Vendor; account: string } {
    return { vendor: vendor(s), account: s.account };
  }

  // what its log told lately, read from it the first time
  function lately(s: Submon): Lately {
    const known = LATELY.get(s.id) ?? Hold.told(s.dir).reduce(lately_after, { seq: 0, last: line(s.last, LINE), tool: false, offline: false, until: null, extra: false, used: null, window: null });
    LATELY.set(s.id, known);
    return known;
  }

  function lately_after(l: Lately, t: Told): Lately {
    if (t.seq <= l.seq) {
      return l;
    }
    const { last, tool } = latest_of(t.ev);
    return { seq: t.seq, last: last === "" ? l.last : last, tool: last === "" ? l.tool : tool, offline: t.ev.k === "offline" ? t.ev.on : GOES_ON.has(t.ev.k) ? false : l.offline, until: t.ev.k === "limit" ? t.ev.until : GOES_ON.has(t.ev.k) ? null : l.until, extra: t.ev.k === "limit" ? t.ev.extra === true : l.extra, used: t.ev.k === "used" ? t.ev.tokens : l.used, window: t.ev.k === "used" && t.ev.window !== undefined ? t.ev.window : l.window };
  }

  // the submon's page, with a page of its log (log)
  function page(s: Submon, after: number, n: number, before: number | null): SubmonDetail {
    return {
      ...row(s),
      base      : s.base ?? "",
      worktree  : s.worktree,
      archived  : s.archived,
      runs      : Submon.runs(s.id),
      messages      : Submon.says(s.id),
      timers    : Submon.timers(s.id).map(Timer.timer_stored),
      puts      : Addons.puts(s.id),
      links     : Submon.links(s),
      media     : media(s),
      log       : log(s.id, after, n, before),
    };
  }

  // the submon's media files, oldest first
  function media(s: Submon): string[] {
    const dir = path.join(s.dir, MEDIA);
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => FILE.test(f) && fs.statSync(path.join(dir, f)).isFile()) : [];
    return names.map((f) => ({ f, at: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => a.at - b.at).map(({ f }) => f);
  }

  // a submon of mon's once its run is over, or ms on, or the waiter
  // gone (as it is then); null: mon has no such submon, archived or not
  export async function waited(mon: MonId, id: string, ms: number, signal: AbortSignal): Promise<Waited | null> {
    await until(() => Submon.get(id)?.status !== "running", 200, Submon.get(id)?.mon === mon ? ms : 0, signal);
    const s = Submon.get(id);
    if (s === null || s.mon !== mon) {
      return null;
    }
    const run = Submon.latest(s.id);
    return { id: s.id, name: s.name, status: s.status, limited: row(s).limited, result: s.status === "done" ? run?.result ?? "" : "", why: run?.why ?? "" };
  }

  // what the submon tool does but start, by name: on all the mon's
  // submons, its leads' submons too, or on a lead's own submons
  export function act(mon: MonId, args: { action: "send" | "read" | "stop" | "list" | "archive" | "setup"; name?: string; text?: string; mode?: "steer" | "queue"; request?: string; after?: number; n?: number; why?: string; force?: boolean; repo?: string; command?: string }, by: By): Out {
    const arg = (k: "name" | "text" | "request" | "why") => (args[k] ?? "").trim();
    const ok = (text: string): Out => ({ text, fail: false });
    const no = (text: string): Out => ({ text, fail: true });
    const lead = by.as === "submon" ? by.id : null;
    const all = Submon.list(mon);
    const mine = (lead === null ? all : all.filter((x) => x.lead === lead)).map(row);
    const { action } = args;
    if (action === "setup") {
      return Setup.tool(mon, args);
    }
    if (action === "list") {
      const tops = mine.filter((x) => !mine.some((y) => y.id === x.lead));
      const lines = (x: SubmonRow, depth: number): string[] => [
        "  ".repeat(depth) + x.name + (depth > 0 ? " (" + mine.find((y) => y.id === x.lead)?.name + "'s submon)" : "") + ": " + x.status + (x.branch === "" ? "" : ", branch " + x.branch) + (x.next === null ? "" : ", its next schedule " + clock(x.next)) + used(x.id) + (x.last === "" ? "" : ", last: " + line(x.last, 80)),
        ...mine.filter((y) => y.lead === x.id).flatMap((y) => lines(y, depth + 1)),
      ];
      const rows = mine.length === 0 ? ["You have no submons."] : tops.flatMap((x) => lines(x, 0));
      return ok([...rows, ...(lead === null ? Setup.listed(mon) : []), "This computer: " + Capacity.said(Capacity.now(mon, lead)) + "."].join("\n"));
    }
    const s = mine.find((x) => x.name === arg("name"));
    if (s === undefined) {
      return no("You have no submon " + JSON.stringify(arg("name")) + ". Yours: " + (mine.map((x) => x.name).join(", ") || "none") + ".");
    }
    switch (action) {
      case "send": {
        const mode = args.mode ?? "steer";
        if (arg("request") === "") {
          return no(REQUEST);
        }
        // one done or stopped starts a new run
        const floor = s.status === "running" ? null : Capacity.refused(Capacity.now(mon, lead));
        const sent = say(s.id, { id: arg("request"), text: arg("text"), mode }, floor);
        return typeof sent !== "string" ? no(sent.why) : ok(SENT[sent] + " You get a message when it's done or needs you: don't wait for it.");
      }
      case "read": {
        const record = Submon.get(s.id);
        return record === null ? no("No submon " + s.name + ".") : ok(read(record, args.after ?? null, args.n || LINES));
      }
      case "stop": {
        const why = stop(s.id, lead === null ? "mon" : null, arg("why"));
        const record = Submon.get(s.id);
        if (why !== null || record === null) {
          return no(why ?? "No submon " + s.name + ".");
        }
        const idle = record.status === s.status ? "What it had running is stopped and its timers cancelled; it was " + s.status + " already. " : "";
        const unread = unread_under(record);
        const left = unread === undefined ? "" : "Its submon " + unread + " may still be at work: a later version of Monland wrote it and this one can't read it. ";
        return ok("Stopped " + s.name + ". " + idle + left + kept(record) + ": send it a message to go on, or archive it.");
      }
      default: {
        const why = archive(s.id, args.force === true);
        const record = Submon.get(s.id);
        return why !== null || record === null ? no(why ?? "No submon " + s.name + ".") : ok("Archived " + s.name + ": " + ({ folder: "its folder is", detached: "its worktree is", branch: "its worktree and branch are" }[place(record)]) + " removed, its record kept.");
      }
    }
  }

  function used(id: SubmonId): string {
    const u = Capacity.used(id);
    return u === null ? "" : ", " + u;
  }

  // what a stopped one keeps
  function kept(s: Submon): string {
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
      ev.k === "offline" ? (ev.on ? "waits for the connection to its AI service" : "the connection is back") :
      ev.k === "setup" ? (ev.ok === null ? "sets up its worktree" + (ev.text === "" ? "" : ": " + ev.text) : ev.ok ? "its worktree is set up" : "its worktree's setup failed: " + ev.text) :
      "";
  }

  // what an event shows as the submon's latest line in the app; "": none
  function latest_of(ev: Ev): Pick<Lately, "last" | "tool"> {
    if (ev.k !== "tool") {
      return { last: line(body_of(ev), LINE), tool: false };
    }
    const call = call_parse(ev.name + " " + ev.input);
    const tool = !call.run?.title;
    return { last: line((tool ? call.name + " " : "") + call_gist(call), LINE), tool };
  }

  // a logged event as a line
  function said(t: Told): string {
    const body = body_of(t.ev);
    return t.seq + " " + t.ev.k + (body === "" ? "" : ": " + line(body, LINE));
  }

  // what a read shows: its state, its report, and
  // the log's latest lines, or n of them after a point
  function read(s: Submon, after: number | null, n: number): string {
    const p = page(s, 0, Infinity, null);
    const run = p.runs.at(-1) ?? null;
    const all = p.log.filter((t) => !["began", "heard", "compacted", "used", "window", "lifted"].includes(t.ev.k));
    const shown = after === null ? all.slice(-TAIL) : all.filter((t) => t.seq > after).slice(0, Math.min(Math.max(1, n), LINES_MOST));
    const more = after !== null && shown.length > 0 && all.at(-1) !== shown.at(-1);
    const where = { folder: "Folder " + p.worktree, detached: "Worktree " + p.worktree + " at " + p.base + ", on no branch", branch: "Branch " + p.branch + " from " + p.base + ", worktree " + p.worktree }[place(s)];
    const how = " Model " + s.model + (s.effort === "" ? "" : ", effort " + s.effort) + ".";
    const head = Submon.label(s) + ": " + p.status + (run === null ? "" : ", run " + run.n + (run.attempts > 1 ? " (attempt " + run.attempts + ")" : "")) + used(s.id) + ". " + where + ", media " + path.join(s.dir, MEDIA) + "." + how;
    const lead = s.lead === null ? null : Submon.readable(s.lead);
    const below = Submon.led_by(s.id);
    const lines = [
      head,
      ...(lead === null ? [] : ["Started by " + Submon.label(lead) + "."]),
      ...(below.length === 0 ? [] : ["Its submons: " + below.map((w) => w.name + " (" + w.status + ")").join(", ") + "."]),
      ...p.timers.map((t) => "Its schedule " + Timer.timer_line(Timer.timer_read(t))),
      ...(run !== null && run.result !== "" ? ["Result: " + run.result] : run !== null && run.why !== "" ? ["Why it " + run.status + ": " + run.why] : []),
      "",
      (after === null ? "Its latest lines" : "Its lines after " + after) + ":",
      ...(shown.length === 0 ? ["(none)"] : shown.map(said)),
      ...(more ? ["(more: read with after=" + shown.at(-1)?.seq + ")"] : after === null && all.length > TAIL ? ["(earlier lines: read with after=0)"] : []),
    ];
    return lines.join("\n");
  }

  export const ROUTES: Route[] = [
    posted(new RegExp(AT + "/say$"), body(z.object({ text: z.string(), request: z.string().min(1).optional(), mode: z.enum(["queue", "steer"]).default("steer") })), (sent, req, p) => acted(req, p, (id) => {
      const out = say(id, { id: sent.request ?? crypto.randomUUID(), text: sent.text, mode: sent.mode }, null);
      return typeof out === "string" ? answer(id, null, { sent: SENT[out] }) : answer(id, out.why);
    }), http),
    posted(new RegExp(AT + "(?:/archive)?$"), body(z.object({ force: z.boolean().default(false) }).prefault({})), ({ force }, req, p) => acted(req, p, (id) => answer(id, archive(id, force))), http),
    { path: /^\/api\/submons\//, run: http },
  ];

  function acted(req: Request, p: string, run: (id: SubmonId) => Response): Response {
    if (!Owner.browser(req)) {
      return Response.json({ error: "Change a submon in the web app: a device can't." }, { status: 403 });
    }
    const name = p.split("/")[3];
    const id = Submon.id_of(name);
    return id === null ? Response.json({ error: "No submon " + name + "." }, { status: 409 }) : run(id);
  }

  function answer(id: SubmonId, why: string | null, more: object = {}): Response {
    const s = Submon.get(id);
    return Response.json(why === null ? { ...(s === null ? {} : row(s)), ...more } : { error: why }, { status: why === null ? 200 : 409 });
  }

  async function http(req: Request, p: string): Promise<Response> {
    const url = new URL(req.url);
    const file = ON_MEDIA.exec(p);
    if (file !== null) {
      const s = Submon.get(file[1]);
      let name = "";
      try {
        name = decodeURIComponent(file[2]);
      } catch {}
      const at = s === null || !FILE.test(name) ? null : Bun.file(path.join(s.dir, MEDIA, name));
      const kept: Record<string, string> = PICTURE.test(name) || VIDEO.test(name) ? {} : { "content-type": "application/octet-stream", "content-disposition": "attachment" };
      return at !== null && (await at.exists()) ? new Response(at, { headers: { "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", ...kept } }) : new Response("not found", { status: 404 });
    }
    const m = ON_ONE.exec(p);
    if (m === null) {
      return Response.json({ error: "No such submon call." }, { status: 404 });
    }
    const [, name, act] = m;
    if (req.method === "GET" && act === undefined) {
      const s = Submon.get(name);
      const after = Number(url.searchParams.get("after") ?? 0) || 0;
      const before = url.searchParams.has("before") ? Number(url.searchParams.get("before")) || Infinity : null;
      const asked = Number(url.searchParams.get("n") ?? PAGE);
      const n = Math.min(Math.max(0, Number.isNaN(asked) ? PAGE : asked), PAGE_MOST);
      return s === null ? Response.json({ error: "No submon " + name + "." }, { status: 404 }) : Response.json(page(s, after, n, before) satisfies Api["/api/submons/:id"]);
    }
    if (req.method !== "POST" || (act !== "resume" && act !== "stop")) {
      return new Response("a submon act is a POST", { status: 405 });
    }
    return acted(req, p, (id) => answer(id, act === "resume" ? resume(id) : stop(id, "user")));
  }

}
