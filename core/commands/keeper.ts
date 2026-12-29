// It starts with every command, so it loads no zod and no env.ts.

import * as fs from "node:fs";
import type * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { err_why } from "../../lib/err.ts";
import { by_line, get, list, parse, rec, str, text_of } from "../../lib/json.ts";
import { end_all, UNIT_MARK, unit_others } from "../../lib/proc.ts";
import type { By, End, FromKeeper, Start } from "../../protocol/command.ts";
import { Last, metered, number, unit_spending, WHENS } from "./last.ts";

type Keeping = { since: number | null; conn: net.Socket | null; proc: Bun.Subprocess | null; end: End | null; stopped: By | null };

const MOST = 50e6;
const HEAD = 10e6;
const TAIL = 20e6;

const LINGER = 5000;

export const STOP = 10e3;

export const SHOWN = 2000;
export const MEASURED = 5000;

export const BEGAN = "began";
export const HOLDS = "holds";

const LEFT = 5000;

const WIN = process.platform === "win32";

export async function keep(dir: string): Promise<never> {
  const start = started(dir);
  const others = unit_others(start.unit);
  const out = logged(path.join(dir, "out.log"));
  const k: Keeping = { since: null, conn: null, proc: null, end: null, stopped: null };
  const acked = Promise.withResolvers<null>();
  const halted = Promise.withResolvers<null>();
  const data = path.dirname(path.dirname(dir));
  const turn = start.line === undefined ? null : (await import("./room.ts")).Room.join(data, start.key, start.line, { waits: () => {}, holds: (text) => {
    mark_holds(dir, text);
    welcome();
  } });
  const tell = (msg: FromKeeper) => k.conn?.write(JSON.stringify(msg) + "\n");
  const welcome = () => tell({ $: "welcome", pid: k.proc?.pid ?? null, waits: turn !== null && k.since === null, since: k.since ?? undefined });
  const stop = (by: By) => {
    k.stopped ??= by;
    kill_tree(k.proc);
    void end_all(others, STOP).then(() => halted.resolve(null));
  };
  // (SIGTERM is the computer going down)
  process.on("SIGINT", () => stop("mon"));
  const heard = (sock: net.Socket, msg: unknown) => {
    const kind = get(msg, "$");
    if (kind === "hello") {
      k.conn?.destroy();
      k.conn = sock;
      welcome();
      if (k.end !== null) {
        tell({ $: "end", end: k.end });
      }
    } else if (sock === k.conn && kind === "start") {
      turn?.start();
    } else if (sock === k.conn && kind === "ack") {
      acked.resolve(null);
    } else if (sock === k.conn && kind === "stop") {
      stop(get(msg, "by") === "mon" ? "mon" : "owner");
    }
  };
  // (within.ts loads this file at every start, and has no need of node:net's 4 ms)
  const server = (await import("node:net")).createServer((sock) => {
    sock.setEncoding("utf8");
    sock.on("data", by_line((line) => heard(sock, parse(line))));
    sock.on("error", () => {});
    sock.on("close", () => {
      k.conn = k.conn === sock ? null : k.conn;
    });
  });
  await new Promise<void>((ok) => server.listen(start.sock, ok));

  if (turn !== null) {
    await Promise.race([turn.come, halted.promise]);
  }
  const since = k.since = Date.now();
  const meter = metered(unit_spending(start.unit));
  const looks = [setTimeout(meter.look, SHOWN), setInterval(meter.look, MEASURED)];
  let how: End["how"] = { $: "exit", code: 127 };
  if (k.stopped === null) {
    if (turn !== null) {
      mark_began(dir);
    }
    try {
      const proc = Bun.spawn(start.argv, { cwd: start.cwd, env: { ...start.env, [UNIT_MARK]: start.unit }, stdin: "ignore", stdout: "pipe", stderr: WIN ? "pipe" : "ignore", detached: !WIN, windowsHide: true });
      k.proc = proc;
      const ended = Promise.all([proc.stdout, proc.stderr].map((stream) => read(stream, out.add))).then(() => proc.exited);
      if (turn !== null) {
        welcome();
      }
      await Promise.race([ended, halted.promise]);
      how = exit_of(proc);
    } catch (err) {
      out.add(Buffer.from(err_why(err) + "\n"));
    }
  }
  if (k.stopped !== null) {
    await halted.promise;
    how = { $: "stopped", by: k.stopped };
  }
  const took = k.proc?.resourceUsage()?.cpuTime.total;
  const cpu = took === undefined ? undefined : Number(took);
  const at = Date.now();
  const quick = at - since < SHOWN;
  looks.forEach(clearTimeout);
  quick || meter.look();
  turn?.over();
  k.end = { since, at, how, unsaved: !out.whole(), pid: k.proc?.pid, cpu, ...(k.proc === null && k.stopped !== null ? { unstarted: true } : {}), ...(quick ? {} : { used: meter.used(at - since, cpu ?? 0) }) };
  await save(path.join(dir, "end.json"), k.end);
  tell({ $: "end", end: k.end });
  if (k.proc !== null) {
    quick ? Last.forget(data, start.key) : Last.ended(data, start.key, dir);
  }
  if (k.conn !== null) {
    await Promise.race([acked.promise, Bun.sleep(LINGER)]);
  }
  while (others().length > 0) {
    await Bun.sleep(LEFT);
  }
  server.close();
  fs.rmSync(start.sock, { force: true });
  process.exit(0);
}

export function mark_began(dir: string): void {
  try {
    fs.writeFileSync(path.join(dir, BEGAN), "");
  } catch {}
}

export function mark_holds(dir: string, text: string): void {
  fs.writeFileSync(path.join(dir, HOLDS + ".new"), text, { mode: 0o600 });
  fs.renameSync(path.join(dir, HOLDS + ".new"), path.join(dir, HOLDS));
}

export function exit_of(proc: Bun.Subprocess): Extract<End["how"], { $: "exit" }> {
  const signal = proc.signalCode;
  return signal === null ? { $: "exit", code: proc.exitCode ?? 1 } : { $: "exit", code: 128 + (typeof signal === "string" ? os.constants.signals[signal] : signal), signal: String(signal) };
}

function started(dir: string): Start {
  const file = path.join(dir, "start.json");
  const x = parse(fs.readFileSync(file, "utf8"));
  fs.rmSync(file);
  const [env, line] = [get(x, "env"), get(x, "line")];
  const needs = number(get(line, "needs"));
  return {
    key  : text_of(get(x, "key")),
    ...(line === undefined ? {} : { line: { id: text_of(get(line, "id")), when: WHENS.find((w) => w === get(line, "when")) ?? "room", stays: get(line, "stays") === true, mon: text_of(get(line, "mon")), submon: str(get(line, "submon")), ...(needs === null ? {} : { needs }) } }),
    argv : list(get(x, "argv")).map((word) => text_of(word)),
    cwd  : text_of(get(x, "cwd")),
    env  : rec(env) ? Object.fromEntries(Object.entries(env).map(([name, value]) => [name, text_of(value)])) : {},
    unit : text_of(get(x, "unit")),
    sock : text_of(get(x, "sock")),
  };
}

function kill_tree(proc: Bun.Subprocess | null): void {
  if (proc === null || proc.exitCode !== null || proc.signalCode !== null) {
    return;
  }
  if (WIN) {
    Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(proc.pid)], { windowsHide: true });
    return;
  }
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {}
}

async function read(stream: ReadableStream<Uint8Array> | undefined, add: (chunk: Uint8Array) => void): Promise<void> {
  for await (const chunk of stream ?? []) {
    add(chunk);
  }
}

export function logged(file: string): { add: (chunk: Uint8Array) => void; whole: () => boolean } {
  let fd: number | null = null;
  let size = 0;
  let cut = 0;
  let mark = Buffer.alloc(0);
  try {
    fd = fs.openSync(file, "w+", 0o600);
  } catch {}
  const shorten = (to: number) => {
    const tail = Buffer.alloc(TAIL);
    fs.readSync(to, tail, 0, TAIL, size - TAIL);
    cut += size - HEAD - mark.length - TAIL;
    mark = cut_mark(cut);
    fs.ftruncateSync(to, HEAD);
    put(to, mark, HEAD);
    put(to, tail, HEAD + mark.length);
    size = HEAD + mark.length + TAIL;
  };
  const add = (chunk: Uint8Array) => {
    if (fd === null) {
      return;
    }
    try {
      put(fd, chunk, size);
      size += chunk.length;
      if (size > MOST) {
        shorten(fd);
      }
    } catch {
      fs.closeSync(fd);
      fd = null;
    }
  };
  return { add, whole: () => fd !== null };
}

export function copied(from: string, to: string): void {
  const { size } = fs.statSync(from);
  if (size <= MOST) {
    fs.copyFileSync(from, to);
    fs.chmodSync(to, 0o600);
    return;
  }
  const [read, write] = [fs.openSync(from, "r"), fs.openSync(to, "w", 0o600)];
  try {
    const [head, tail] = [Buffer.alloc(HEAD), Buffer.alloc(TAIL)];
    fs.readSync(read, head, 0, HEAD, 0);
    fs.readSync(read, tail, 0, TAIL, size - TAIL);
    const mark = cut_mark(size - HEAD - TAIL);
    put(write, head, 0);
    put(write, mark, HEAD);
    put(write, tail, HEAD + mark.length);
  } finally {
    fs.closeSync(read);
    fs.closeSync(write);
  }
}

function cut_mark(bytes: number): Buffer<ArrayBuffer> {
  return Buffer.from("\n[... " + bytes + " bytes not kept ...]\n");
}

function put(to: number, bytes: Uint8Array, at: number): void {
  for (let done = 0; done < bytes.length; ) {
    done += fs.writeSync(to, bytes, done, bytes.length - done, at + done);
  }
}

// tried again on a full disk: with no end.json the command counts as cut
async function save(file: string, end: End): Promise<void> {
  for (;;) {
    try {
      fs.writeFileSync(file + ".new", JSON.stringify(end) + "\n");
      fs.renameSync(file + ".new", file);
      return;
    } catch {
      await Bun.sleep(1000);
    }
  }
}
