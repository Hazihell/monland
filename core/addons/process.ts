import * as fs from "node:fs";
import * as path from "node:path";
import { DeviceTools } from "../devices/devices.ts";
import { Locale } from "../locale/locale.ts";
import { sweep, UNIT_MARK } from "../../lib/proc.ts";
import { clip } from "../../lib/clip.ts";
import { err_why } from "../../lib/err.ts";
import { from_addon, PROTOCOL, type AddonTool, type CalledOut, type FromAddon, type Linked, type Starts, type ToAddon, type Value } from "../../protocol/addon.ts";
import type { Adopted } from "./adopted.ts";
import { Store, type Addon } from "./store.ts";

type Child = Bun.Subprocess<"pipe", "pipe", "pipe">;

// unanswered: it was handed the call, and never said how it went
type Ran = { out: CalledOut | null; unanswered: boolean };

type Under = { end: (out: CalledOut | null) => void; over: AbortController; clock: (runs: boolean) => void };

type Run = { addon: Addon; child: Child; calls: Map<string, Under>; links: Map<string, (out: Linked) => void>; over: AbortController; ended: Promise<void>; stopped: string | null; unanswered: number; since: number; secrets: Set<string>; notice: string | null };

type Phase =
  | { $: "off" }
  | { $: "starting"; run: Run | null }
  | { $: "up"; run: Run }
  | { $: "down"; why: string; timer: Timer };

type By = Pick<Extract<ToAddon, { $: "call" }>, "mon" | "submon" | "folders" | "until">;
type Called = Pick<AddonTool, "name" | "rerun" | "timeout">;

export type Send = (msg: ToAddon, secrets?: string[]) => void;

export type Said = Exclude<FromAddon, { $: "ready" | "pong" | "result" | "linked" }>;

type Hooks = {
  settings : () => Promise<Record<string, Value>>;
  said     : (msg: Said, over: AbortSignal, send: Send) => Promise<void>;
  old      : () => Adopted | null;
  up       : (took: Adopted | null) => void;
  ended    : () => void;
  failing  : (why: string) => void;
};

export type Program = { addon: Addon; hooks: Hooks; phase: Phase; life: AbortController; ends: number; waits: Set<() => void> };

const WIN = process.platform === "win32";
const LINUX = process.platform === "linux";

const READY_MS = 30e3;
const PING_MS  = 20e3;
const QUIET    = 2;
const STOP_MS  = 5e3;
const UP_MS    = 30e3;
// shorter than UP_MS, so a call that waits meanwhile still gets its answer
const TRIED_MS = 10e3;

const LAST_MS  = 200;

// a secret saved on stdout may be read after the line on stderr that shows it
const LOG_MS   = 50;

const AGAIN_MS  = 1e3;
const AGAIN_MOST = 60e3;
const STEADY_MS = 60e3;
const FAILING   = 3;

const LINE_MOST = 16 * 2 ** 20;
const LOG_MOST  = 2 ** 20;
const PIECE     = 2 ** 14;
const BUSY_MS   = 5;
const TAIL      = 600;

const MASKED_LEAST = 4;

const LIVE = new Set<Run>();
process.on("exit", () => LIVE.forEach((run) => signal(run, "SIGTERM")));

export namespace Programs {

  export function made(addon: Addon, hooks: Hooks): Program {
    return { addon, hooks, phase: { $: "off" }, life: new AbortController(), ends: 0, waits: new Set() };
  }

  export function start(p: Program, main: string): void {
    if (p.phase.$ === "down") {
      clearTimeout(p.phase.timer);
    }
    const starting: Phase = { $: "starting", run: null };
    turn(p, starting);
    void p.hooks.settings().then((settings) => {
      if (p.phase === starting) {
        starting.run = launch(p, main, settings);
      }
    }).catch((err: unknown) => {
      if (p.phase === starting) {
        down(p, main, "couldn't start: " + err_why(err));
      }
    });
  }

  export async function stop(p: Program, why: "off" | "update" | "remove"): Promise<void> {
    const phase = p.phase;
    if (phase.$ === "down") {
      clearTimeout(phase.timer);
    }
    turn(p, why === "update" && phase.$ !== "off" ? { $: "starting", run: null } : { $: "off" });
    p.life.abort();
    p.life = new AbortController();
    p.ends = 0;
    const run = phase.$ === "starting" || phase.$ === "up" ? phase.run : null;
    if (run !== null) {
      run.stopped = { off: "was turned off", update: "was updated", remove: "was removed" }[why];
      write(run, { $: "stop", why });
      const timer = setTimeout(() => signal(run, "SIGKILL"), STOP_MS);
      await run.ended;
      clearTimeout(timer);
    }
  }

  // of one just started: why it didn't come up; null: it did
  export async function came_up(p: Program): Promise<string | null> {
    const till = Date.now() + TRIED_MS;
    while (p.phase.$ === "starting") {
      if (Date.now() >= till) {
        return "wasn't ready within " + TRIED_MS / 1e3 + " s";
      }
      await turned(p, till);
    }
    return p.phase.$ === "down" ? p.phase.why : null;
  }

  export function masked(p: Program, text: string): string {
    const run = p.phase.$ === "up" || p.phase.$ === "starting" ? p.phase.run : null;
    return run === null ? text : hidden(run, text);
  }

  export function tell(p: Program, msg: ToAddon): void {
    if ((p.phase.$ === "up" || p.phase.$ === "starting") && p.phase.run !== null) {
      write(p.phase.run, msg);
    }
  }

  export async function call(...asked: Parameters<typeof ran>): Promise<CalledOut | null> {
    return (await ran(...asked)).out;
  }

  export async function ran(p: Program, tool: Called, input: Record<string, unknown>, by: By, stop: AbortSignal): Promise<Ran> {
    const program = p.addon.program;
    let unanswered = false;
    const fail = (text: string): Ran => ({ out: { text, fail: true }, unanswered });
    for (let again = tool.rerun; ; again = false) {
      const run = await up(p, stop);
      if (p.addon.program !== program && (typeof run !== "string" || p.phase.$ === "off")) {
        return { out: null, unanswered };
      }
      if (typeof run === "string") {
        return fail(run);
      }
      const got = await asked(p, run, tool, input, by, stop);
      if (got.out !== null) {
        return got;
      }
      unanswered = true;
      if (run.stopped !== null) {
        return fail("The addon " + p.addon.id + " " + run.stopped + " during this call, so whether it ran is unknown.");
      }
      if (!again) {
        return fail("The addon " + p.addon.id + " stopped during this call, so whether it ran is unknown: check before calling it again. It is being started again.");
      }
    }
  }

  export async function link(p: Program, asked: Starts, till: number, stop: AbortSignal): Promise<Linked> {
    while (p.phase.$ === "starting" && !stop.aborted && Date.now() < till) {
      await turned(p, till, stop);
    }
    if (p.phase.$ !== "up" || stop.aborted) {
      return null;
    }
    const { run } = p.phase;
    const id = crypto.randomUUID();
    const { promise, resolve } = Promise.withResolvers<Linked>();
    const none = () => resolve(null);
    const timer = setTimeout(none, till - Date.now());
    stop.addEventListener("abort", none, { once: true });
    run.links.set(id, resolve);
    write(run, { $: "link", id, ...asked });
    const out = await promise;
    run.links.delete(id);
    stop.removeEventListener("abort", none);
    clearTimeout(timer);
    return out !== null && "links" in out && out.links.length !== asked.starts.length ? null : out;
  }

  export function noted(p: Program, text: string): void {
    note(p.addon, text);
  }

  export function log(addon: Addon, lines: number): string {
    try {
      return fs.readFileSync(log_file(addon), "utf8").trimEnd().split("\n").slice(-lines).join("\n");
    } catch {
      return "";
    }
  }

  export function end_left(addon: Addon): void {
    if (LINUX) {
      sweep(addon.dir, "SIGKILL");
    }
  }

}

function turn(p: Program, phase: Phase): void {
  p.phase = phase;
  p.waits.forEach((wake) => wake());
}

function launch(p: Program, main: string, settings: Record<string, Value>): Run {
  const { cmd, env } = Store.bun(["--no-install", path.join(p.addon.code, main)]);
  const data = path.join(p.addon.dir, "data");
  const child = Bun.spawn(cmd, { cwd: data, env: { ...env, [UNIT_MARK]: p.addon.dir }, stdin: "pipe", stdout: "pipe", stderr: "pipe", detached: !WIN, windowsHide: true });
  const run: Run = { addon: p.addon, child, calls: new Map(), links: new Map(), over: new AbortController(), ended: child.exited.then(() => ended()), stopped: null, unanswered: 0, since: Date.now(), secrets: new Set(), notice: null };
  LIVE.add(run);
  let why: string | null = null;
  const end = (because: string) => {
    why ??= because;
    signal(run, "SIGKILL");
  };
  const late = setTimeout(() => end("wasn't ready within " + READY_MS / 1e3 + " s"), READY_MS);
  const watch = setInterval(() => {
    if (run.unanswered === QUIET) {
      end("didn't answer for " + QUIET * PING_MS / 1e3 + " s");
    }
    run.unanswered += 1;
    write(run, { $: "ping" });
  }, PING_MS);
  const old = p.hooks.old();
  const refused: string[] = [];
  const heard = (line: string) => {
    run.unanswered = 0;
    const msg = from_addon(line);
    if (msg.$ === "refused") {
      refused.push("refused: " + msg.why);
      const call = msg.id === null ? undefined : run.calls.get(msg.id);
      const link = msg.id === null ? undefined : run.links.get(msg.id);
      if (link !== undefined) {
        link(null);
      } else if (call !== undefined) {
        call.end({ text: "The addon " + p.addon.id + "'s answer was wrong: " + msg.why, fail: true });
      } else if (msg.id !== null) {
        write(run, { $: "answer", id: msg.id, ok: false, why: msg.why });
      }
    } else if (msg.$ === "ready") {
      clearTimeout(late);
      if (p.phase.$ === "starting" && p.phase.run === run) {
        turn(p, { $: "up", run });
        p.hooks.up(old);
      }
    } else if (msg.$ === "notice") {
      run.notice = msg.text;
    } else if (msg.$ === "result") {
      run.calls.get(msg.id)?.end(msg.out);
    } else if (msg.$ === "linked") {
      run.links.get(msg.id)?.(msg.out);
    } else if (msg.$ !== "pong" && !run.over.signal.aborted) {
      void hear(p, run, msg);
    }
  };
  let [tail, held] = ["", 0];
  const read = Promise.all([
    lines(child.stdout, LINE_MOST, (all) => {
      all.forEach(heard);
      if (refused.length > 0) {
        note(p.addon, refused.splice(0).join("\n"));
      }
    }, () => end("sent a line over " + LINE_MOST / 2 ** 20 + " MB")).catch((err: unknown) => end(err_why(err))),
    lines(child.stderr, LOG_MOST, (all) => {
      const said = all.join("\n");
      held += said.length;
      setTimeout(() => {
        held -= said.length;
        const shown = hidden(run, said);
        tail = (tail + "\n" + shown).slice(-TAIL);
        note(p.addon, shown);
      }, LOG_MS);
      return held > LOG_MOST ? Bun.sleep(LOG_MS) : undefined;
    }).then(() => Bun.sleep(LOG_MS)).catch(() => {}),
  ]);
  const ended = async () => {
    clearTimeout(late);
    clearInterval(watch);
    signal(run, "SIGKILL");
    LIVE.delete(run);
    const over: Phase = { $: "starting", run: null };
    if (run.stopped === null) {
      turn(p, over);
    }
    await Promise.race([read, Bun.sleep(LAST_MS)]);
    run.over.abort();
    run.calls.forEach((call) => call.end(null));
    run.links.forEach((end) => end(null));
    p.hooks.ended();
    if (p.phase === over) {
      const how = why ?? (child.signalCode === null ? "exited with code " + child.exitCode : "was killed by " + child.signalCode);
      p.ends = Date.now() - run.since > STEADY_MS ? 0 : p.ends;
      down(p, main, how + (tail.trim() === "" ? "" : ": " + tail.trim()));
    }
  };
  write(run, { $: "hello", protocol: PROTOCOL, data, settings, saved: Object.keys(p.addon.state.saved), user: Locale.now(), ...(old === null ? {} : { old: old.old }) });
  return run;
}

async function hear(p: Program, run: Run, msg: Said): Promise<void> {
  if (msg.$ === "save") {
    keep(run, msg.value);
  }
  const id = "call" in msg ? msg.call : undefined;
  const call = id === undefined ? undefined : run.calls.get(id);
  if ("id" in msg && id !== undefined && call === undefined) {
    write(run, { $: "answer", id: msg.id, ok: false, why: "That call is over." });
    return;
  }
  call?.clock(false);
  await p.hooks.said(msg, call?.over.signal ?? run.over.signal, (to, secrets = []) => {
    secrets.forEach((secret) => keep(run, secret));
    write(run, to);
  });
  call?.clock(true);
}

function keep(run: Run, secret: unknown): void {
  const parts = typeof secret === "string" ? secret.split(/\r?\n/) : [];
  for (const part of parts.filter((x) => x.length >= MASKED_LEAST)) {
    const forms = [part, encodeURIComponent(part.toWellFormed()), new URLSearchParams([["", part]]).toString().slice(1), JSON.stringify(part).slice(1, -1)];
    forms.forEach((form) => run.secrets.add(form));
  }
}

function hidden(run: Run, text: string): string {
  return [...run.secrets].sort((a, b) => b.length - a.length).reduce((shown, secret) => shown.replaceAll(secret, "***"), text);
}

function down(p: Program, main: string, why: string): void {
  note(p.addon, "It " + why);
  const wait = Math.min(AGAIN_MOST, AGAIN_MS * 2 ** p.ends);
  p.ends += 1;
  turn(p, { $: "down", why, timer: setTimeout(() => Programs.start(p, main), wait) });
  if (p.ends === FAILING) {
    p.hooks.failing(why);
  }
}

async function up(p: Program, stop: AbortSignal): Promise<Run | string> {
  const till = Date.now() + UP_MS;
  while (p.phase.$ !== "up") {
    if (stop.aborted) {
      return "Stopped.";
    }
    if (p.phase.$ === "off") {
      return "The addon " + p.addon.id + " is off.";
    }
    if (Date.now() >= till) {
      return "The addon " + p.addon.id + " isn't running" + (p.phase.$ === "down" ? ": it " + p.phase.why : " yet") + ". Monland goes on trying to start it.";
    }
    await turned(p, till, stop);
  }
  return p.phase.run;
}

async function turned(p: Program, till: number, stop?: AbortSignal): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<null>();
  const wake = () => resolve(null);
  const timer = setTimeout(wake, till - Date.now());
  p.waits.add(wake);
  stop?.addEventListener("abort", wake, { once: true });
  await promise;
  stop?.removeEventListener("abort", wake);
  p.waits.delete(wake);
  clearTimeout(timer);
}

async function asked(p: Program, run: Run, tool: Called, input: Record<string, unknown>, by: By, stop: AbortSignal): Promise<Ran> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<CalledOut | null>();
  const over = new AbortController();
  let unanswered = false;
  const cancel = (text: string) => {
    write(run, { $: "cancel", id });
    unanswered = true;
    resolve({ text, fail: true });
  };
  const stopped = () => cancel("Stopped.");
  let [timer, open]: [Timer | undefined, number] = [undefined, 1];
  const clock = (runs: boolean) => {
    open += runs ? -1 : 1;
    clearTimeout(timer);
    if (open === 0 && !over.signal.aborted) {
      timer = setTimeout(() => cancel("The addon " + p.addon.id + " didn't answer within " + tool.timeout + " s; the call was cancelled."), tool.timeout * 1e3);
    }
  };
  clock(true);
  run.calls.set(id, { end: resolve, over, clock });
  stop.addEventListener("abort", stopped, { once: true });
  write(run, { $: "call", id, tool: tool.name, input, ...by });
  const out = await promise;
  run.calls.delete(id);
  clearTimeout(timer);
  over.abort();
  stop.removeEventListener("abort", stopped);
  const for_script = by.until !== undefined;
  if (out === null || for_script) {
    return { out, unanswered };
  }
  const text = clip();
  text.add(out.text);
  return { out: { ...out, text: text.text() }, unanswered };
}

function write(run: Run, msg: ToAddon): void {
  if (msg.$ === "answer") {
    keep(run, msg.value);
  } else if (msg.$ === "hello" || msg.$ === "settings") {
    Store.settings(run.addon).filter((f) => f.$ === "secret").forEach((f) => keep(run, msg.settings[f.key]));
  }
  try {
    void run.child.stdin.write(JSON.stringify(msg) + "\n");
    void run.child.stdin.flush();
  } catch {}
}

function signal({ addon, child }: Run, sig: "SIGTERM" | "SIGKILL"): void {
  if (WIN) {
    DeviceTools.kill(child.pid);
    return;
  }
  try {
    process.kill(-child.pid, sig);
  } catch {}
  if (LINUX) {
    sweep(addon.dir, sig);
  }
}

async function* pieces(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  for await (const chunk of stream) {
    for (let at = 0; at < chunk.length; at += PIECE) {
      yield chunk.subarray(at, at + PIECE);
    }
  }
}

// on gets the lines read at once, and holds up the next while it waits; a
// flood is read at most half the time, as the chats share this thread;
// long: a line past most, of which on gets what came so far
async function lines(stream: ReadableStream<Uint8Array>, most: number, on: (all: string[]) => Promise<void> | void, long = () => {}): Promise<void> {
  const text = new TextDecoder();
  let [rest, busy] = ["", 0];
  for await (const piece of pieces(stream)) {
    const from = performance.now();
    const parts = text.decode(piece, { stream: true }).split("\n");
    parts[0] = rest + parts[0];
    rest = parts.pop() ?? "";
    if (rest.length > most) {
      long();
      parts.push(rest);
      rest = "";
    }
    const all = parts.filter((line) => line.trim() !== "");
    const held = all.length > 0 ? on(all) : undefined;
    busy += performance.now() - from;
    await held;
    if (busy > BUSY_MS) {
      await Bun.sleep(busy);
      busy = 0;
    }
  }
  if (rest.trim() !== "") {
    await on([rest]);
  }
}

function log_file(addon: Addon): string {
  return path.join(addon.dir, "log");
}

function note(addon: Addon, text: string): void {
  const [file, at] = [log_file(addon), new Date().toISOString()];
  try {
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_MOST) {
      fs.renameSync(file, file + ".1");
    }
    fs.appendFileSync(file, text.split("\n").map((line) => at + " " + line + "\n").join(""), { mode: 0o600 });
  } catch (err) {
    console.error("monland: addon " + addon.id + ": its log can't be written: " + err_why(err));
  }
}
