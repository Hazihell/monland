import * as fs from "node:fs";
import * as path from "node:path";
import { DeviceTools } from "../devices/devices.ts";
import { Locale } from "../locale/locale.ts";
import { sweep, UNIT_MARK } from "../service/service.ts";
import { clip } from "../../lib/clip.ts";
import { err_why } from "../../lib/err.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import type { Out } from "../../protocol/model.ts";
import { from_extension, PROTOCOL, type ExtensionTool, type FromExtension, type ToExtension, type Value } from "../../protocol/extension.ts";
import { Store, type Extension } from "./store.ts";

type Child = Bun.Subprocess<"pipe", "pipe", "pipe">;

type Under = { end: (out: Out | null) => void; over: AbortController; clock: (runs: boolean) => void };

type Run = { ext: Extension; child: Child; calls: Map<string, Under>; over: AbortController; ended: Promise<void>; stopped: string | null; unanswered: number; since: number; secrets: Set<string>; notice: string | null };

type Phase =
  | { $: "off" }
  | { $: "starting"; run: Run | null }
  | { $: "up"; run: Run }
  | { $: "down"; why: string; timer: Timer };

export type Send = (msg: ToExtension, secrets?: string[]) => void;

export type Said = Exclude<FromExtension, { $: "ready" | "pong" | "result" }>;

type Hooks = {
  settings : () => Promise<Record<string, Value>>;
  said     : (msg: Said, over: AbortSignal, send: Send) => Promise<void>;
  ended    : () => void;
  failing  : (why: string) => void;
};

export type Program = { ext: Extension; hooks: Hooks; phase: Phase; life: AbortController; ends: number; waits: Set<() => void> };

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

  export function made(ext: Extension, hooks: Hooks): Program {
    return { ext, hooks, phase: { $: "off" }, life: new AbortController(), ends: 0, waits: new Set() };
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

  export function tell(p: Program, msg: ToExtension): void {
    if ((p.phase.$ === "up" || p.phase.$ === "starting") && p.phase.run !== null) {
      write(p.phase.run, msg);
    }
  }

  export async function call(p: Program, tool: ExtensionTool, input: Record<string, unknown>, by: { mon: MonId; submon?: SubmonId; folders: string[] }, stop: AbortSignal): Promise<Out | null> {
    const program = p.ext.program;
    const fail = (text: string): Out => ({ text, fail: true });
    for (let again = tool.rerun; ; again = false) {
      const run = await up(p, stop);
      if (p.ext.program !== program && (typeof run !== "string" || p.phase.$ === "off")) {
        return null;
      }
      if (typeof run === "string") {
        return fail(run);
      }
      const out = await asked(p, run, tool, input, by, stop);
      if (out !== null) {
        return out;
      }
      if (run.stopped !== null) {
        return fail("The extension " + p.ext.id + " " + run.stopped + " during this call, so whether it ran is unknown.");
      }
      if (!again) {
        return fail("The extension " + p.ext.id + " stopped during this call, so whether it ran is unknown: check before calling it again. It is being started again.");
      }
    }
  }

  export function log(ext: Extension, lines: number): string {
    try {
      return fs.readFileSync(log_file(ext), "utf8").trimEnd().split("\n").slice(-lines).join("\n");
    } catch {
      return "";
    }
  }

  export function end_left(ext: Extension): void {
    if (LINUX) {
      sweep(ext.dir, "SIGKILL");
    }
  }

}

function turn(p: Program, phase: Phase): void {
  p.phase = phase;
  p.waits.forEach((wake) => wake());
}

function launch(p: Program, main: string, settings: Record<string, Value>): Run {
  const { cmd, env } = Store.bun(["--no-install", path.join(p.ext.code, main)]);
  const data = path.join(p.ext.dir, "data");
  const child = Bun.spawn(cmd, { cwd: data, env: { ...env, [UNIT_MARK]: p.ext.dir }, stdin: "pipe", stdout: "pipe", stderr: "pipe", detached: !WIN, windowsHide: true });
  const run: Run = { ext: p.ext, child, calls: new Map(), over: new AbortController(), ended: child.exited.then(() => ended()), stopped: null, unanswered: 0, since: Date.now(), secrets: new Set(), notice: null };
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
  const refused: string[] = [];
  const heard = (line: string) => {
    run.unanswered = 0;
    const msg = from_extension(line);
    if (msg.$ === "refused") {
      refused.push("refused: " + msg.why);
      const call = msg.id === null ? undefined : run.calls.get(msg.id);
      if (call !== undefined) {
        call.end({ text: "The extension " + p.ext.id + "'s answer was wrong: " + msg.why, fail: true });
      } else if (msg.id !== null) {
        write(run, { $: "answer", id: msg.id, ok: false, why: msg.why });
      }
    } else if (msg.$ === "ready") {
      clearTimeout(late);
      if (p.phase.$ === "starting" && p.phase.run === run) {
        turn(p, { $: "up", run });
      }
    } else if (msg.$ === "notice") {
      run.notice = msg.text;
    } else if (msg.$ === "result") {
      run.calls.get(msg.id)?.end(msg.out);
    } else if (msg.$ !== "pong" && !run.over.signal.aborted) {
      void hear(p, run, msg);
    }
  };
  let [tail, held] = ["", 0];
  const read = Promise.all([
    lines(child.stdout, LINE_MOST, (all) => {
      all.forEach(heard);
      if (refused.length > 0) {
        note(p.ext, refused.splice(0).join("\n"));
      }
    }, () => end("sent a line over " + LINE_MOST / 2 ** 20 + " MB")).catch((err: unknown) => end(err_why(err))),
    lines(child.stderr, LOG_MOST, (all) => {
      const said = all.join("\n");
      held += said.length;
      setTimeout(() => {
        held -= said.length;
        const shown = hidden(run, said);
        tail = (tail + "\n" + shown).slice(-TAIL);
        note(p.ext, shown);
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
    p.hooks.ended();
    if (p.phase === over) {
      const how = why ?? (child.signalCode === null ? "exited with code " + child.exitCode : "was killed by " + child.signalCode);
      p.ends = Date.now() - run.since > STEADY_MS ? 0 : p.ends;
      down(p, main, how + (tail.trim() === "" ? "" : ": " + tail.trim()));
    }
  };
  write(run, { $: "hello", protocol: PROTOCOL, data, settings, saved: Object.keys(p.ext.state.saved), user: Locale.now() });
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
  note(p.ext, "It " + why);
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
      return "The extension " + p.ext.id + " is off.";
    }
    if (Date.now() >= till) {
      return "The extension " + p.ext.id + " isn't running" + (p.phase.$ === "down" ? ": it " + p.phase.why : " yet") + ". Monland goes on trying to start it.";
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

async function asked(p: Program, run: Run, tool: ExtensionTool, input: Record<string, unknown>, by: { mon: MonId; submon?: SubmonId; folders: string[] }, stop: AbortSignal): Promise<Out | null> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<Out | null>();
  const over = new AbortController();
  const cancel = (text: string) => {
    write(run, { $: "cancel", id });
    resolve({ text, fail: true });
  };
  const stopped = () => cancel("Stopped.");
  let [timer, open]: [Timer | undefined, number] = [undefined, 1];
  const clock = (runs: boolean) => {
    open += runs ? -1 : 1;
    clearTimeout(timer);
    if (open === 0 && !over.signal.aborted) {
      timer = setTimeout(() => cancel("The extension " + p.ext.id + " didn't answer within " + tool.timeout + " s; the call was cancelled."), tool.timeout * 1e3);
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
  if (out === null) {
    return null;
  }
  const text = clip();
  text.add(out.text);
  return { ...out, text: text.text() };
}

function write(run: Run, msg: ToExtension): void {
  if (msg.$ === "answer") {
    keep(run, msg.value);
  } else if (msg.$ === "hello" || msg.$ === "settings") {
    Store.settings(run.ext).filter((f) => f.$ === "secret").forEach((f) => keep(run, msg.settings[f.key]));
  }
  try {
    void run.child.stdin.write(JSON.stringify(msg) + "\n");
    void run.child.stdin.flush();
  } catch {}
}

function signal({ ext, child }: Run, sig: "SIGTERM" | "SIGKILL"): void {
  if (WIN) {
    DeviceTools.kill(child.pid);
    return;
  }
  try {
    process.kill(-child.pid, sig);
  } catch {}
  if (LINUX) {
    sweep(ext.dir, sig);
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

function log_file(ext: Extension): string {
  return path.join(ext.dir, "log");
}

function note(ext: Extension, text: string): void {
  const [file, at] = [log_file(ext), new Date().toISOString()];
  try {
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_MOST) {
      fs.renameSync(file, file + ".1");
    }
    fs.appendFileSync(file, text.split("\n").map((line) => at + " " + line + "\n").join(""), { mode: 0o600 });
  } catch (err) {
    console.error("monland: extension " + ext.id + ": its log can't be written: " + err_why(err));
  }
}
