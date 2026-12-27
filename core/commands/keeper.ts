// `monland keep DIR`: runs one command, saves its output and its end in DIR,
// and outlives the server and the device that asked for it. It starts with
// every command, so it loads nothing it can do without: no zod, no env.ts.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { err_why } from "../../lib/err.ts";
import { by_line, get, list, parse, rec, text_of } from "../../lib/json.ts";
import { end_all, UNIT_MARK, unit_others } from "../../lib/proc.ts";
import type { By, End, FromKeeper, Start } from "../../protocol/command.ts";

type Keeping = { conn: net.Socket | null; proc: Bun.Subprocess | null; end: End | null; stopped: By | null };

// out.log past MOST keeps its first HEAD bytes and its last TAIL
const MOST = 50e6;
const HEAD = 10e6;
const TAIL = 20e6;

// how long its reader has to take the end in: it's saved anyway
const LINGER = 5000;

const STOP = 10e3;

// how often what the command left running is looked at
const LEFT = 5000;

const WIN = process.platform === "win32";

export async function keep(dir: string): Promise<never> {
  const start = started(dir);
  const others = unit_others(start.unit);
  const out = output(path.join(dir, "out.log"));
  const k: Keeping = { conn: null, proc: null, end: null, stopped: null };
  const acked = Promise.withResolvers<null>();
  const halted = Promise.withResolvers<null>();
  const tell = (msg: FromKeeper) => k.conn?.write(JSON.stringify(msg) + "\n");
  const heard = (sock: net.Socket, msg: unknown) => {
    const kind = get(msg, "$");
    if (kind === "hello") {
      k.conn?.destroy();
      k.conn = sock;
      tell({ $: "welcome", pid: k.proc?.pid ?? null });
      if (k.end !== null) {
        tell({ $: "end", end: k.end });
      }
    } else if (sock === k.conn && kind === "ack") {
      acked.resolve(null);
    } else if (sock === k.conn && kind === "stop") {
      k.stopped ??= get(msg, "by") === "mon" ? "mon" : "owner";
      kill_tree(k.proc);
      void end_all(others, STOP).then(() => halted.resolve(null));
    }
  };
  const server = net.createServer((sock) => {
    sock.setEncoding("utf8");
    sock.on("data", by_line((line) => heard(sock, parse(line))));
    sock.on("error", () => {});
    sock.on("close", () => {
      k.conn = k.conn === sock ? null : k.conn;
    });
  });
  await new Promise<void>((ok) => server.listen(start.sock, ok));

  const since = Date.now();
  let how: End["how"];
  try {
    const proc = Bun.spawn(start.argv, { cwd: start.cwd, env: { ...start.env, [UNIT_MARK]: start.unit }, stdin: "ignore", stdout: "pipe", stderr: WIN ? "pipe" : "ignore", detached: !WIN, windowsHide: true });
    k.proc = proc;
    const ended = Promise.all([proc.stdout, proc.stderr].map((stream) => read(stream, out.add))).then(() => proc.exited);
    await Promise.race([ended, halted.promise]);
    const signal = proc.signalCode;
    how = signal === null ? { $: "exit", code: proc.exitCode ?? 1 } : { $: "exit", code: 128 + (typeof signal === "string" ? os.constants.signals[signal] : signal), signal: String(signal) };
  } catch (err) {
    out.add(Buffer.from(err_why(err) + "\n"));
    how = { $: "exit", code: 127 };
  }
  if (k.stopped !== null) {
    await halted.promise;
    how = { $: "stopped", by: k.stopped };
  }
  const cpu = k.proc?.resourceUsage()?.cpuTime.total;
  k.end = { since, at: Date.now(), how, unsaved: !out.whole(), pid: k.proc?.pid, cpu: cpu === undefined ? undefined : Number(cpu) };
  await save(path.join(dir, "end.json"), k.end);
  tell({ $: "end", end: k.end });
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

function started(dir: string): Start {
  const file = path.join(dir, "start.json");
  const x = parse(fs.readFileSync(file, "utf8"));
  fs.rmSync(file);
  const env = get(x, "env");
  return {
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

// once a write fails (a full disk) the command goes on, and the rest of its
// output is dropped
function output(file: string): { add: (chunk: Uint8Array) => void; whole: () => boolean } {
  let fd: number | null = null;
  let size = 0;
  let cut = 0;
  let mark = Buffer.alloc(0);
  try {
    fd = fs.openSync(file, "w+", 0o600);
  } catch {}
  const put = (to: number, bytes: Uint8Array, at: number) => {
    for (let done = 0; done < bytes.length; ) {
      done += fs.writeSync(to, bytes, done, bytes.length - done, at + done);
    }
  };
  const shorten = (to: number) => {
    const tail = Buffer.alloc(TAIL);
    fs.readSync(to, tail, 0, TAIL, size - TAIL);
    cut += size - HEAD - mark.length - TAIL;
    mark = Buffer.from("\n[... " + cut + " bytes not kept ...]\n");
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

// tried again while it can't be written (a full disk): with no end.json the
// command would be told as cut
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
