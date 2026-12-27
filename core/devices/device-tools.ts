import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import type { Out } from "../../protocol/model.ts";
import { CAP, clip, clip_end } from "../../lib/clip.ts";
import { err_code, err_why, misread } from "../../lib/err.ts";
import { get, parse } from "../../lib/json.ts";
import { input_parse } from "../../lib/input.ts";
import { type Bg, MOVED, type Spent } from "../../protocol/app.ts";
import { FIT, HEAD, IMAGE, image_kind, media_kind, PIXELS } from "../../lib/media.ts";
import * as Client from "./client.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import { until } from "../../lib/wait.ts";
import { DATA_DIR, DATA_NAMED, ENV, environment, from_home, MON_MARK, SUBMON_MARK, variable } from "../../lib/env.ts";

const STREAM = z.object({
  index: z.number(), codec_name: z.string(), width: z.number(), height: z.number(), sample_aspect_ratio: z.string(), avg_frame_rate: z.string(), r_frame_rate: z.string(),
  nb_frames: z.string(), duration: z.string(), side_data_list: z.array(z.object({ rotation: z.number() }).partial()),
}).partial();

type Stream = z.infer<typeof STREAM>;

const PROBE = z.object({ streams: z.array(STREAM), format: z.object({ duration: z.string(), format_name: z.string(), start_time: z.string() }).partial() }).partial();

type Probe = z.infer<typeof PROBE>;

// user: for the user to invoke, by /name in a message (its SKILL.md says
// disable-model-invocation: true), so no prompt lists it
export type Skill = { name: string; description: string; dir: string; user_only: boolean };

type Op = { s: " " | "-" | "+"; x: string };

type Box = [number, number, number, number];

// on Windows, PowerShell (pwsh, else Windows PowerShell): its output in
// UTF-8, without progress bars, its stderr read with stdout (PowerShell's
// `2>&1` wraps a program's stderr lines as errors)
export const WIN = process.platform === "win32";
const SHELL = WIN ? Bun.which("pwsh") ?? "powershell.exe" : ENV.SHELL ?? "/bin/sh";
const PWSH  = "$ProgressPreference = 'SilentlyContinue'; $OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ";

const UID = String(process.getuid?.() ?? "");
const PS  = process.platform === "darwin" ? ["ps", "-wwE", "-U", UID, "-o", "pid=,pgid=,command="] : ["ps", "-wwe", "-u", UID, "-o", "pid=,pgid=,args=", "e"];

const SHELLS = new Map<Bun.Subprocess, string>();

// the shells that outlasted their call, and what the device does when one
// starts or ends (core/devices/devices.ts; text: its report, null for one ended with its
// mon; ok: it exited 0), or when any command does (spent)
export const JOBS = { running: new Map<Bun.Subprocess, Bg>(), n: 0, changed: () => {}, ended: (_job: Bg, _text: string | null, _ok: boolean) => {}, spent: (_its: Omit<Spent, "pids">) => {} };

// jobs ended with their mon: nothing is left to tell
const KILLED = new Set<Bun.Subprocess>();

const GONE = 3000;

const CONTEXT = 3;

const SHEET = 100;

const GAP = 4;

// the containers (ffprobe's names) a seek lands exactly in; in others
// (MPEG-TS...) it may land a keyframe late, so they decode from the start
const INDEXED = /\b(mov|mp4|matroska|webm|avi)\b/;

const SPARSE = 2;

// the packets read past a range's end: a frame shows after those decoded
// before it, at most this many later
const REORDER = 16;

const CELL = 16;

export const SCRATCH = DATA_NAMED.replace(/[\\/]+$/, "") + "/scratch";

const TIMEOUT = [1, 3600];
const TIMEOUT_WRONG = { error: "the seconds to wait for the command, a whole number from " + TIMEOUT[0] + " to " + TIMEOUT[1] + " (then it moves to the background)" };

const WAIT = 60;

const EDIT = z.object({ path: z.string(), old: z.string(), new: z.string(), all: z.boolean().optional() });

type Job = { name: string; input: Record<string, unknown>; at: { $: "main" } | { $: "mon"; mon: MonId }; by: { submon: SubmonId; ask: number } | null };

const FOLDER = z.string().refine((name) => name !== "" && name !== "." && name !== ".." && path.basename(name) === name, "not a folder's name");

const JOB: z.ZodType<Job> = z.object({
  name       : z.string(),
  input      : z.record(z.string(), z.unknown()),
  cwd        : FOLDER.brand<"MonId">(),
  submon     : z.string().brand<"SubmonId">().optional(),
  task_index : z.int().optional(),
})
  .refine(({ submon, task_index }) => (submon === undefined) === (task_index === undefined), "needs submon and task_index together")
  .transform(({ name, input, cwd, submon, task_index }) => ({
    name,
    input,
    at : cwd === "main" ? { $: "main" } : { $: "mon", mon: cwd },
    by : submon === undefined || task_index === undefined ? null : { submon, ask: task_index },
  }));

type Here = { cwd: string; job: Job; signal: AbortSignal; server: { url: string; token: string } };

type DeviceTool<S extends z.ZodObject = z.ZodObject> = { name: string; input: S; run(args: z.infer<S>, here: Here): Out | Promise<Out> };

type Exec = (argv: string[], stdin?: Buffer) => Promise<{ out: Buffer; err: string; code: number }>;

type Offered = DeviceTool & { info: string };

function offered<S extends z.ZodObject>(tool: DeviceTool<S> & { info: string }): DeviceTool<S> & { info: string } {
  return tool;
}

function asked<S extends z.ZodObject>(tool: DeviceTool<S>): DeviceTool<S> {
  return tool;
}

export namespace DeviceTools {

  function at(cwd: string, p: string): string {
    return path.resolve(cwd, from_home(p));
  }

  export function mon_dir(mon: string): string {
    return path.join(from_home(SCRATCH), path.basename(mon));
  }

  function folder(at: Job["at"]): string {
    return at.$ === "main" ? "main" : at.mon;
  }

  export const TOOLS: Offered[] = [
    offered({
      name: "shell",
      info: "Run a command with the device's shell ($SHELL -c), stdout and stderr together, and return its output, then its exit code and time, as (exit 0 in 0.4 s); output past " + CAP + " characters keeps its head and tail. Each call is a new shell. The call waits until the command and everything holding its output end, up to timeout seconds. A command still running then moves to the background as a job: the call returns its output so far, its pid and its log file, and when it ends, its exit code and output reach you as a new message from a job, starting \"[Job id]\" (Jobs running lists those at work, and a later call can end one by its pid; stopping your turn leaves them running). So run builds and tests in the call, however long they take, and never sleep a fixed time to wait for something. Start only a server that never ends detached (&, with its own output file). Stopping the device kills every process the calls started.",
      input: z.object({ command: z.string(), timeout: z.int(TIMEOUT_WRONG).min(TIMEOUT[0], TIMEOUT_WRONG).max(TIMEOUT[1], TIMEOUT_WRONG).describe("Seconds to wait here, " + TIMEOUT[0] + " to " + TIMEOUT[1] + " (default " + WAIT + "): then the command moves to the background and reports back when it ends.").optional() }),
      run: (args, here) => shell(here.job, args.command, (args.timeout ?? WAIT) * 1e3, here.signal),
    }),
    offered({
      name: "read",
      info: "Read a text file. offset: the first line to show (from 1); limit: how many lines; at: the character of the first line to start from. It ends saying the lines shown, as [lines 4-7 of 15]; output past " + CAP + " characters comes in pages, saying where to go on. An image file (png, jpeg, gif, webp) comes as the picture, scaled to fit " + FIT + " px, or max_side px if given (a GIF shows its first frame; view_video plays it).",
      input: z.object({ path: z.string(), offset: z.int().optional(), limit: z.int().optional(), at: z.int().optional(), max_side: z.int().optional() }),
      run: (args, here) => read_file(at(here.cwd, args.path), args),
    }),
    offered({
      name: "write",
      info: "Write a whole file, making its directories. Answers a unified diff of what changed (a new file: all its lines added).",
      input: z.object({ path: z.string(), content: z.string() }),
      run: (args, here) => write(at(here.cwd, args.path), args.path, args.content),
    }),
    offered({
      name: "view_video",
      info: "See part of a video (any file ffmpeg opens: mp4, mkv, webm, mov, avi, gif...) as ONE image: a grid of its frames, row by row, each stamped with its frame number (top) and time (bottom), fitting " + FIT + " px, or max_side px. It also answers a line on the whole video (duration, fps, frames, size). start and end: the range, ends included, in frames from 0 (or seconds, with unit \"second\"); by default the whole video. step: take every step-th frame; by default the one that gives at most 16. Each frame gets smaller as more share the sheet: past about 25 they get hard to read, and " + SHEET + " is the most. For a long stretch, raise step, narrow the range, or call again on the next range. Needs ffmpeg and ffprobe on the device.",
      input: z.object({ path: z.string(), start: z.number().optional(), end: z.number().optional(), unit: z.enum(["frame", "second"]).optional(), step: z.int().optional(), max_side: z.int().optional() }),
      run: (args, here) => video(at(here.cwd, args.path), args, runner(here)),
    }),
    offered({
      name: "host",
      info: "Put files of this device in the chat's media store and answer a markdown line per file: ![name](/media/…) for images (png, jpeg, gif, webp, svg), video (mp4, webm, mov), audio (mp3, m4a, aac, ogg, opus, wav) and small HTML/CSS pages (html; no scripts: none run), [name](/media/…) for any other file (a pdf, a zip), a link to download. Nothing shows until you put that line in your reply, where the user should see it.",
      input: z.object({ paths: z.array(z.string()).min(1) }),
      run: (args, here) => host(args.paths, here),
    }),
    offered({
      name: "edit",
      info: "Replace text in files: the edits in order, each on its file as the edits before it left it. old must match exactly, whitespace included, and only once, unless all is true, which replaces every match. If any edit fails, no file is changed. Answers a unified diff of each file.",
      input: z.object({ edits: z.array(EDIT).min(1) }),
      run: (args, here) => edit(here.cwd, args.edits),
    }),
  ];

  const ASKED: DeviceTool[] = [
    asked({
      name: "run",
      input: z.object({ command: z.string(), env: z.record(z.string(), z.string()), tag: z.string() }),
      run: (args, here) => shell(here.job, args.command, 0, here.signal, { env: { ...args.env, MONLAND_URL: here.server.url }, tag: args.tag }),
    }),
    asked({ name: "skills", input: z.object({}), run: () => ({ text: JSON.stringify(skills(os.homedir())), fail: false }) }),
    asked({ name: "skill", input: z.object({ name: z.string() }), run: (args) => skill(os.homedir(), args.name) }),
    asked({ name: "drop", input: z.object({ mon: z.string() }), run: (args) => drop(args.mon) }),
  ];

  const BY_NAME = new Map([...TOOLS, ...ASKED].map((t) => [t.name, t]));

  export async function run(request: unknown, signal: AbortSignal, server: { url: string; token: string }): Promise<Out> {
    const read = JOB.safeParse(request);
    if (!read.success) {
      return { text: "This device can't read the server's request: " + misread(read.error) + ".", fail: true };
    }
    const job = read.data;
    const tool = BY_NAME.get(job.name);
    if (tool === undefined) {
      return { text: "No tool " + job.name + ".", fail: true };
    }
    const args = input_parse(job.name, tool.input, job.input);
    if (typeof args === "string") {
      return { text: args, fail: true };
    }
    const cwd = mon_dir(folder(job.at));
    try {
      fs.mkdirSync(cwd, { recursive: true });
      return await tool.run(args, { cwd, job, signal, server });
    } catch (err) {
      return { text: err_why(err), fail: true };
    }
  }

  async function read_file(file: string, args: { offset?: number; limit?: number; at?: number; max_side?: number }): Promise<Out> {
    const kind = image_kind(head(file));
    const data = kind === null ? null : fs.readFileSync(file);
    const shown = data === null || kind === null ? null : await image(data, kind, side(args.max_side));
    if (shown !== null) {
      return shown;
    }
    if (data?.includes(0)) {
      return { text: "Not a readable " + String(kind) + " (" + data.length + " bytes).", fail: true };
    }
    return read(file, args.offset ?? 1, args.limit ?? Infinity, args.at ?? 0);
  }

  async function drop(given: string): Promise<Out> {
    const mon = path.basename(given);
    if (mon === "main" || mon === "jobs" || mon === "") {
      return { text: "Not a mon's folder: " + mon, fail: true };
    }
    await halt(mon);
    fs.rmSync(mon_dir(mon), { recursive: true, force: true });
    return { text: "Removed " + mon_dir(mon) + ".", fail: false };
  }

  // ms: how long the call waits for it before it moves to the background
  // as a job; its: a run timer's tag, which makes it a job at once, and
  // its own variables
  async function shell({ at, by }: Job, command: string, ms: number, signal: AbortSignal, its: { env?: Record<string, string>; tag?: string } = {}): Promise<Out> {
    if (at.$ === "main") {
      return { text: "Not a mon's folder: main", fail: true };
    }
    const mon = at.mon;
    SHELLS.forEach((_, p) => group_may_hold_job(p) || SHELLS.delete(p));
    const cwd = mon_dir(mon);
    const start = performance.now();
    const proc = spawn_in_group_marked(cwd, command, mon, by?.submon ?? null, its.env ?? {});
    tell_spent(proc, mon, by?.submon ?? null);
    const out = clip();
    SHELLS.set(proc, mon);
    const readers = decoded_output(proc);
    const end_group = () => {
      if (!WIN || group_may_hold_job(proc)) {
        kill(-proc.pid);
      }
      readers.forEach((r) => {
        r.cancel().catch(() => undefined);
      });
    };
    signal.addEventListener("abort", end_group, { once: true });
    const jobs = path.join(path.dirname(cwd), "jobs");
    const log = { file: path.join(jobs, "." + crypto.randomUUID() + ".log"), ok: true };
    try {
      fs.mkdirSync(jobs, { recursive: true });
      fs.writeFileSync(log.file, "");
    } catch {
      log.ok = false;
    }
    const add = (str: string) => {
      out.add(str);
      try {
        if (log.ok) {
          fs.appendFileSync(log.file, str);
        }
      } catch {
        log.ok = false;
      }
    };
    const read = read_into(readers, { add }).then(() => proc.exited);
    const ended = its.tag !== undefined ? "late" : await within(read, ms);
    signal.removeEventListener("abort", end_group);
    const shown = () => {
      const text = (WIN ? out.text().replace(/\r\n/g, "\n") : out.text()).replace(/\n$/, "");
      return text === "" ? "" : text + "\n";
    };
    const took = () => (performance.now() - start) / 1000;
    if (ended === "late" && !signal.aborted) {
      const job: Bg = { id: job_id(jobs), mon, command, since: Date.now(), ...(its.tag === undefined ? {} : { tag: its.tag }), ...(by === null ? {} : { submon: by.submon, task_index: by.ask }) };
      const spool = log.file;
      log.file = path.join(jobs, job.id + ".log");
      try {
        fs.renameSync(spool, log.file);
      } catch {
        log.ok = false;
      }
      const where = () => "output in " + log.file + (log.ok ? "" : " (incomplete: it couldn't be written)");
      JOBS.running.set(proc, job);
      JOBS.changed();
      void read.then(() => {
        JOBS.running.delete(proc);
        JOBS.ended(job, KILLED.delete(proc) ? null : exit(proc) + " in " + Math.round(took()) + " s, " + where() + fenced(shown()), exit(proc) === "exit 0");
      });
      return { text: shown() + MOVED + Math.round(took()) + " s as job " + job.id + ", pid " + proc.pid + ", " + where() + "; it reports back when it ends)", fail: false };
    }
    fs.rm(log.file, { force: true }, () => {});
    await proc.exited;
    const status = signal.aborted ? "stopped" : exit(proc);
    return { text: shown() + "(" + status + " in " + took().toFixed(1) + " s)", fail: status !== "exit 0" };
  }

  // the next job id on this device: one no log in jobs has, across restarts
  function job_id(jobs: string): string {
    JOBS.n ||= Math.max(0, ...fs.readdirSync(jobs).map((f) => Number(/^j(\d+)\.log$/.exec(f)?.[1] ?? 0)));
    for (;;) {
      const id = "j" + ++JOBS.n;
      try {
        fs.writeFileSync(path.join(jobs, id + ".log"), "", { flag: "wx" });
        return id;
      } catch (err) {
        if (err_code(err) !== "EEXIST") {
          return id;
        }
      }
    }
  }

  function fenced(text: string): string {
    const fence = "`".repeat(Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
    return text === "" ? "" : "\n" + fence + "\n" + text + fence;
  }

  function exit(proc: Bun.Subprocess): string {
    return proc.signalCode ? "killed by " + proc.signalCode : "exit " + String(proc.exitCode);
  }

  function spawn_in_group_marked(cwd: string, command: string, mon: MonId, submon: SubmonId | null, env: Record<string, string>): Bun.Subprocess<"ignore", "pipe", "pipe" | "ignore"> {
    const argv = WIN ? [SHELL, "-NoProfile", "-NonInteractive", "-Command", PWSH + command] : [SHELL, "-c", "exec 2>&1\n" + command];
    return Bun.spawn(argv, {
      cwd,
      env         : { ...environment(), ...env, MONLAND_MARK: MARK, ...whose(mon, submon) },
      stdin       : "ignore",
      stdout      : "pipe",
      stderr      : WIN ? "pipe" : "ignore",
      detached    : !WIN,
      windowsHide : true,
    });
  }

  function decoded_output(proc: Bun.Subprocess<"ignore", "pipe", "pipe" | "ignore">): ReadableStreamDefaultReader<string>[] {
    const streams = [proc.stdout, ...(WIN && proc.stderr instanceof ReadableStream ? [proc.stderr] : [])];
    return streams.map((s) => s.pipeThrough(new TextDecoderStream()).getReader());
  }

  async function read_into(readers: ReadableStreamDefaultReader<string>[], sink: { add: (str: string) => void }): Promise<void> {
    await Promise.all(readers.map(async (reader) => {
      try {
        for (let got = await reader.read(); !got.done; got = await reader.read()) {
          sink.add(got.value);
        }
      } catch {}
    }));
  }

  async function within<T>(go: Promise<T>, ms: number): Promise<T | "late"> {
    let timer: Timer | undefined;
    const late = new Promise<"late">((ok) => (timer = setTimeout(() => ok("late"), ms)));
    try {
      return await Promise.race([go, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  function group_may_hold_job(proc: Bun.Subprocess): boolean {
    const ended = proc.exitCode !== null || proc.signalCode !== null;
    // Windows has no groups, and an ended shell's id may be reused
    return !ended || (!WIN && !alive(proc.pid) && alive(-proc.pid));
  }

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return err_code(err) === "EPERM";
    }
  }

  export function kill(pid: number): void {
    try {
      if (WIN) {
        Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(Math.abs(pid))], { windowsHide: true });
      } else {
        process.kill(pid, "SIGKILL");
      }
    } catch {}
  }

  export function end(): void {
    sweep(null);
  }

  // its background jobs too, which then report nothing
  async function halt(mon: string): Promise<void> {
    await until(() => (sweep(mon) ?? 0) === 0, 100, GONE);
  }

  function sweep(mon: string | null): number | null {
    if (mon !== null) {
      JOBS.running.forEach((job, proc) => job.mon === mon && KILLED.add(proc));
    }
    for (const [proc, who] of SHELLS) {
      if ((mon === null || who === mon) && group_may_hold_job(proc)) {
        kill(-proc.pid);
      }
    }
    if (WIN) {
      return null; // no ps: a process that left its shell's tree lives on
    }
    const marks = ["MONLAND_MARK=" + MARK, ...(mon === null ? [] : [MON_MARK + "=" + mon])];
    const found = ps_lines().filter((words) => marks.every((m) => words.includes(m)));
    found.forEach((words) => kill(Number(words[0])));
    return found.length;
  }

  export function end_orphans(): void {
    if (WIN) {
      return;
    }
    const mark = "MONLAND_MARK=" + DIR + ":";
    const lines = ps_lines();
    // this process may be one a job started, its mark in its environment
    const own = lines.find((words) => Number(words[0]) === process.pid)?.[1];
    for (const [pid, group, ...words] of lines) {
      const by = Number(words.find((w) => w.startsWith(mark))?.slice(mark.length));
      // a container started again may give this process a dead one's pid
      if (by > 0 && (by === process.pid || !alive(by)) && group !== own) {
        kill(-Number(group));
        kill(Number(pid));
      }
    }
  }

  function ps_lines(): string[][] {
    return Bun.spawnSync(PS).stdout.toString().split("\n").map((line) => line.trim().split(/\s+/));
  }

  function read(file: string, offset: number, limit: number, at: number): Out {
    const data = fs.readFileSync(file);
    if (data.includes(0)) {
      return { text: "A binary file of " + data.length + " bytes.", fail: true };
    }
    const lines = data.toString("utf8").replace(/\n$/, "").split("\n");
    const from  = Math.max(1, offset);
    const rows  = lines.slice(from - 1, from - 1 + limit);
    if (rows.length === 0) {
      return { text: "No lines from line " + from + ": the file has " + lines.length + ".", fail: true };
    }
    const text  = rows.join("\n");
    const end   = clip_end(text, at);
    const whole = end === text.length;
    const head  = text.slice(0, end).split("\n");
    const next  = from + head.length - 1;
    const col   = head[head.length - 1].length;
    const last  = whole ? from + rows.length - 1 : col === 0 ? next - 1 : next;
    const go    = whole ? "" : "; go on with offset " + next + (col === 0 ? "" : ", at " + col);
    const shown = "\n[lines " + from + "-" + last + " of " + lines.length + go + "]";
    return { text: text.slice(at, end).replace(/\n$/, "") + shown, fail: false };
  }

  function head(file: string): Buffer {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(HEAD);
      return buf.subarray(0, fs.readSync(fd, buf, 0, HEAD, 0));
    } finally {
      fs.closeSync(fd);
    }
  }

  function side(max: number | undefined): number {
    return max !== undefined && max >= 1 && max < FIT ? max : FIT;
  }

  async function image(data: Buffer, kind: string, side: number): Promise<Out | null> {
    const size = await new Bun.Image(data).metadata().catch(() => null);
    if (size === null) {
      return null;
    }
    const { width: w0, height: h0 } = size;
    if (w0 * h0 > PIXELS) {
      return { text: "An image of " + w0 + "x" + h0 + ": too many pixels to open.", fail: true };
    }
    const k = Math.min(1, side / Math.max(w0, h0));
    const kinds = kind === "image/jpeg" ? ["jpeg"] : ["png", "webp", "jpeg"];
    const smaller = ([w, h]: [number, number]): [number, number] => [Math.max(1, Math.round(w * 0.75)), Math.max(1, Math.round(h * 0.75))];
    for (let [w, h] = [Math.max(1, Math.round(w0 * k)), Math.max(1, Math.round(h0 * k))]; ; [w, h] = smaller([w, h])) {
      for (const as of kinds) {
        const out = await encoded(data, w, h, as);
        if (out === null) {
          return null;
        }
        if (k === 1 && w === w0 && kind !== "image/gif" && data.length <= IMAGE) {
          return image_as_is(data, kind, w0, h0);
        }
        if (out.length <= IMAGE || w * h <= 64) {
          return image_scaled(out, as, [w, h], [w0, h0]);
        }
      }
    }
  }

  function encoded(data: Buffer, w: number, h: number, as: string): Promise<Uint8Array | null> {
    const fit = new Bun.Image(data).resize(w, h);
    return (as === "png" ? fit.png() : as === "webp" ? fit.webp({ quality: 85 }) : fit.jpeg({ quality: 85 })).bytes().catch(() => null);
  }

  function image_as_is(data: Buffer, kind: string, w0: number, h0: number): Out {
    return { text: "[image " + w0 + "x" + h0 + "]", fail: false, imgs: [{ type: kind, data: data.toString("base64") }] };
  }

  function image_scaled(out: Uint8Array, as: string, [w, h]: [number, number], [w0, h0]: [number, number]): Out {
    const how = w === w0 && h === h0 ? "" : ", scaled from " + w0 + "x" + h0;
    return { text: "[image " + w + "x" + h + how + "]", fail: false, imgs: [{ type: "image/" + as, data: Buffer.from(out).toString("base64") }] };
  }

  async function video(file: string, input: { path: string; start?: number; end?: number; unit?: "frame" | "second"; step?: number; max_side?: number }, exec: Exec): Promise<Out> {
    const [ffmpeg, ffprobe] = ["ffmpeg", "ffprobe"].map((bin) => Bun.which(bin, { PATH: variable("PATH") ?? "" }));
    if (ffmpeg === null || ffprobe === null) {
      return { text: "view_video needs ffmpeg and ffprobe, which aren't installed on this device. Install ffmpeg (e.g. apt install ffmpeg / brew install ffmpeg / winget install ffmpeg) and try again.", fail: true };
    }
    const probed = await video_probe(ffprobe, file, input.path, exec);
    if ("text" in probed) {
      return probed;
    }
    const { json, stream } = probed;
    const sec    = input.unit === "second";
    const [s0, s1] = [input.start ?? 0, input.end ?? Infinity];
    const { times, whole } = await frame_times(ffprobe, file, stream.index, Number(json.format?.start_time) || 0, sec, s1, exec);
    const fps    = rate(stream.avg_frame_rate) || rate(stream.r_frame_rate);
    const secs   = Number(stream.duration ?? json.format?.duration);
    const nb     = Number(stream.nb_frames) > 0 ? Number(stream.nb_frames) : times !== null && whole ? times.length : 0;
    const total  = nb > 0 ? nb + " frames (0-" + (nb - 1) + ")" : secs > 0 && fps > 0 ? "about " + Math.round(secs * fps) + " frames" : "frame count unknown";
    const turned = Math.abs(Number(stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation) || 0) % 180 === 90;
    const [sa, sb] = (stream.sample_aspect_ratio ?? "").split(":").map(Number);
    const wide   = Number(stream.width) * (sa > 0 && sb > 0 ? sa / sb : 1);
    const [w0, h0] = turned ? [Number(stream.height), wide] : [wide, Number(stream.height)];
    const about  = input.path + ": " + (secs > 0 ? +secs.toFixed(3) + " s, " : "") + +fps.toFixed(3) + " fps, " + total + ", " + Math.round(w0) + "x" + Math.round(h0) + ", " + String(stream.codec_name);
    if (sec && times === null && !(fps > 0)) {
      return { text: about + "\nIts frame times are unknown: give start and end in frames.", fail: true };
    }
    const frame  = (t: number, last: boolean) => (!sec ? Math.round(t) : times === null ? Math.round(t * fps) : last ? times.filter((x) => x <= t + 1e-6).length - 1 : times.filter((x) => x < t - 1e-6).length);
    const start  = frame(s0, false);
    const most   = nb > 0 ? nb - 1 : times !== null ? times.length - 1 : Infinity;
    const end    = Math.min(input.end !== undefined ? frame(s1, true) : most === Infinity ? start + 15 * (input.step || 1) : most, most);
    const step   = input.step ?? Math.max(1, Math.ceil((end - start + 1) / 16));
    const why    = !(s0 >= 0) ? "start must be 0 or more" : start > most ? "start is past the last frame" : !(end >= start) ? "end must not be before start" : !(step >= 1) ? "step must be 1 or more" : "";
    if (why !== "") {
      return { text: about + "\n" + why + ".", fail: true };
    }
    const count = Math.floor((end - start) / step) + 1;
    if (count > SHEET) {
      return { text: about + "\n" + count + " frames: at most " + SHEET + " fit one sheet. Raise step, narrow the range, or call again on consecutive ranges.", fail: true };
    }
    const layout = sheet_layout(count, w0, h0, side(input.max_side));
    if (typeof layout === "string") {
      return { text: about + "\n" + layout, fail: true };
    }
    const { cols, rows, w, h } = layout;
    const font  = Math.max(10, Math.round(Math.min(h / 10, w / 8)));
    const label = ":fontsize=" + font + ":fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=2:x=2";
    const takes = Array.from({ length: count }, (_, i) => start + i * step);
    const { seeks, at, apart } = seek_plan(times, json.format?.format_name ?? "", takes);
    const known = times ?? [];
    const from  = (f: number) => (at(f) > 0 ? ["-ss", at(f).toFixed(6)] : []);
    const hms   = (t: number) => new Date(Math.max(0, t) * 1000).toISOString().slice(11, 23);
    const out   = ["-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"];
    const fit   = "scale=" + w + ":" + h + ",setsar=1";
    const grid  = "tile=" + cols + "x" + rows + ":nb_frames=" + count + ":padding=" + GAP + ":margin=" + GAP + ":color=white";
    const sheet = async (stamp: boolean) => {
      const marks = (n: string, t: string) => (stamp ? ",drawtext=text='" + n + "'" + label + ":y=2,drawtext=text='" + t + "'" + label + ":y=h-th-4" : "");
      if (apart) {
        const shots: Buffer[] = [];
        for (const f of takes) {
          const one = await exec([ffmpeg, "-v", "error", ...from(f), "-i", file, "-map", "0:" + stream.index, "-vf", fit + marks(String(f), hms(known[f]).replaceAll(":", "\\:")), ...out]);
          if (one.code !== 0 || one.out.length === 0) {
            return one;
          }
          shots.push(one.out);
        }
        return exec([ffmpeg, "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-i", "pipe:0", "-vf", grid, ...out], Buffer.concat(shots));
      }
      const first = seeks ? 0 : start;
      const which = "select='between(n," + first + "," + (end - start + first) + ")*not(mod(n-" + first + "," + step + "))',";
      const marked = marks("%{eif\\:n*" + step + "+" + start + "\\:d}", "%{pts\\:hms\\:" + at(start) + "}");
      return exec([ffmpeg, "-v", "error", ...from(start), "-i", file, "-map", "0:" + stream.index, "-vf", which + fit + marked + "," + grid, ...out]);
    };
    let made    = await sheet(true);
    let note    = "";
    if (made.code !== 0 && /drawtext|font/i.test(made.err)) {
      made = await sheet(false);
      note = "; this ffmpeg can't draw text, so they are unstamped: " + takes.map((f) => f + (times === null ? "" : " (" + hms(times[f]) + ")")).join(", ");
    }
    if (made.code !== 0 || made.out.length === 0) {
      return { text: about + "\nffmpeg: " + (made.err.trim() || "no frame in that range"), fail: true };
    }
    const range = "frames " + start + "-" + takes[count - 1] + (step > 1 ? " every " + step : "");
    const text  = about + "\nSheet: " + range + ", " + count + " frames in " + cols + "x" + rows + ", row by row" + note + ".";
    return { text, fail: false, imgs: [{ type: "image/jpeg", data: made.out.toString("base64") }] };
  }

  async function video_probe(ffprobe: string, file: string, shown: string, exec: Exec): Promise<{ json: Probe; stream: Stream } | Out> {
    const entries = "stream=index,codec_name,width,height,sample_aspect_ratio,avg_frame_rate,r_frame_rate,nb_frames,duration:stream_side_data=rotation:format=duration,format_name,start_time";
    const probe = await exec([ffprobe, "-v", "error", "-select_streams", "V:0", "-show_entries", entries, "-of", "json", file]);
    if (probe.code !== 0) {
      return { text: "ffprobe: " + probe.err.trim(), fail: true };
    }
    const read = PROBE.safeParse(parse(probe.out.toString()));
    if (!read.success) {
      return { text: "ffprobe's answer can't be read: " + misread(read.error) + ".", fail: true };
    }
    const json   = read.data;
    const stream = json.streams?.[0];
    if (stream === undefined || !((stream.width ?? 0) > 0 && (stream.height ?? 0) > 0)) {
      return { text: "No video stream in " + shown + ".", fail: true };
    }
    return { json, stream };
  }

  async function frame_times(ffprobe: string, file: string, index: number | undefined, zero: number, sec: boolean, s1: number, exec: Exec): Promise<{ times: number[] | null; whole: boolean }> {
    const upto   = s1 === Infinity ? [] : ["-read_intervals", sec ? "%+" + (s1 + 1) : "%+#" + (Math.round(s1) + 1 + REORDER)];
    const packs  = await exec([ffprobe, "-v", "error", "-select_streams", String(index), ...upto, "-show_entries", "packet=pts_time", "-of", "csv=p=0", file]);
    const lines  = packs.out.toString().split("\n").filter((l) => l.trim() !== "");
    const read   = packs.code === 0 && lines.length > 0 && lines.every((l) => Number.isFinite(parseFloat(l)));
    const sorted = read ? lines.map((l) => parseFloat(l) - zero).sort((a, b) => a - b) : null;
    const whole  = upto.length === 0 || (sec ? sorted !== null && sorted[sorted.length - 1] < s1 + 0.5 : lines.length < Math.round(s1) + 1 + REORDER);
    const times  = sorted === null || whole ? sorted : sec ? sorted.filter((t) => t <= s1 + 0.5) : sorted.slice(0, sorted.length - REORDER);
    return { times, whole };
  }

  function sheet_layout(count: number, w0: number, h0: number, side: number): { cols: number; rows: number; w: number; h: number } | string {
    const fits  = (c: number) => Math.min((side - GAP * (c + 1)) / (c * w0), (side - GAP * (Math.ceil(count / c) + 1)) / (Math.ceil(count / c) * h0));
    let cols    = 1;
    for (let c = 2; c <= count; c++) {
      cols = fits(c) > fits(cols) ? c : cols;
    }
    const rows  = Math.ceil(count / cols);
    const k     = Math.min(1, fits(cols));
    const [w, h] = [2 * Math.floor((w0 * k) / 2), 2 * Math.floor((h0 * k) / 2)];
    if (Math.min(w, h) < CELL) {
      return "max_side " + side + " is too small for " + count + " frames (each under " + CELL + " px): raise max_side or take fewer frames.";
    }
    return { cols, rows, w, h };
  }

  function seek_plan(times: number[] | null, format: string, takes: number[]): { seeks: boolean; at: (f: number) => number; apart: boolean } {
    const seeks = times !== null && INDEXED.test(format);
    const known = times ?? [];
    const at    = (f: number) => (seeks && f > 0 ? (known[f - 1] + known[f]) / 2 : 0);
    const count = takes.length;
    const apart = seeks && count > 1 && (known[takes[count - 1]] - known[takes[0]]) / (count - 1) > SPARSE;
    return { seeks, at, apart };
  }

  // a frame rate as ffprobe gives it ("30000/1001"); 0 if none
  function rate(text: unknown): number {
    const [a, b = 1] = String(text).split("/").map(Number);
    return a > 0 && b > 0 ? a / b : 0;
  }

  function runner({ job: { at, by }, signal }: Here): Exec {
    const [mon, submon] = [at.$ === "main" ? null : at.mon, by?.submon ?? null];
    const env = { ...environment(), ...whose(mon, submon) };
    return async (argv, stdin) => {
      const proc = Bun.spawn(argv, { env, stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe", signal });
      tell_spent(proc, mon, submon);
      const [out, err] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text()]);
      return { out: Buffer.from(out), err, code: await proc.exited };
    };
  }

  function tell_spent(proc: Bun.Subprocess, mon: MonId | null, submon: SubmonId | null): void {
    const start = performance.now();
    mon !== null && void proc.exited.then(() => JOBS.spent({ pid: proc.pid, mon, submon: submon ?? undefined, cpu: Number(proc.resourceUsage()?.cpuTime.total ?? 0), ms: performance.now() - start }));
  }

  function whose(mon: MonId | null, submon: SubmonId | null): Record<string, string | undefined> {
    return { [MON_MARK]: mon ?? undefined, [SUBMON_MARK]: submon ?? undefined };
  }

  async function host(paths: string[], here: Here): Promise<Out> {
    const lines: string[] = [];
    let fail = false;
    for (const p of paths) {
      const out = await host_one(at(here.cwd, p), p, here.server.url + "/api/media?who=" + encodeURIComponent(folder(here.job.at)) + "&name=", here.server.token, here.signal);
      fail ||= "error" in out;
      const stored = "error" in out ? "" : out.url;
      lines.push("error" in out ? out.error : (media_kind(stored) === null ? "" : "!") + "[" + path.basename(p).replace(/[[\]\\\n]/g, "") + "](" + stored + ")");
    }
    return { text: lines.join("\n"), fail };
  }

  async function host_one(file: string, shown: string, url: string, token: string, signal: AbortSignal): Promise<{ url: string } | { error: string }> {
    if (signal.aborted) {
      return { error: "Stopped." };
    }
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile()) {
      return { error: stat === undefined ? "No file " + shown + "." : shown + " is not a file." };
    }
    try {
      const res = await fetch(url + encodeURIComponent(path.basename(file)), { method: "POST", headers: Client.auth(token), body: Bun.file(file), signal });
      const out: unknown = await res.json().catch(() => null);
      if (typeof out === "object" && out !== null && "url" in out && typeof out.url === "string") {
        return { url: out.url };
      }
      return { error: typeof out === "object" && out !== null && "error" in out && typeof out.error === "string" ? out.error : "HTTP " + res.status };
    } catch (err) {
      return { error: signal.aborted ? "Stopped." : "Can't reach the server: " + err_why(err) };
    }
  }

  function write(file: string, shown: string, content: string): Out {
    const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return { text: text_diff(shown, was, content), fail: false };
  }

  function edit(cwd: string, edits: Array<z.infer<typeof EDIT>>): Out {
    const files = new Map<string, { shown: string; was: string; text: string }>();
    for (const [k, e] of edits.entries()) {
      const file  = at(cwd, e.path);
      const known = files.get(file);
      const was   = known?.was ?? (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
      const text  = known?.text ?? was ?? "";
      const count = e.old === "" ? 0 : text.split(e.old).length - 1;
      const why   = was === null ? "no such file" : count === 0 ? "old was not found" : count > 1 && e.all !== true ? "old matches " + count + " times; give more context, or all" : "";
      if (why !== "" || was === null) {
        return { text: "Edit " + (k + 1) + " (" + e.path + "): " + why + ". No file was changed.", fail: true };
      }
      files.set(file, { shown: known?.shown ?? e.path, was, text: text.split(e.old).join(e.new) });
    }
    for (const [file, f] of files) {
      fs.writeFileSync(file, f.text);
    }
    const diffs = [...files.values()].map((f) => text_diff(f.shown, f.was, f.text));
    return { text: diffs.join("\n"), fail: false };
  }

  function skills(home: string): Skill[] {
    const found = new Map<string, Skill>();
    const root = home + "/.agents/skills";
    let names: string[] = [];
    try {
      names = fs.readdirSync(root).sort();
    } catch {}
    for (const name of names) {
      const file = path.join(root, name, "SKILL.md");
      let head: unknown = null;
      try {
        head = skill_head(file);
      } catch {}
      const [named, description] = [get(head, "name"), get(head, "description")];
      const ok = typeof named === "string" && /^[a-z0-9-]{1,64}$/.test(named) && typeof description === "string" && description.trim() !== "";
      if (ok && !found.has(named)) {
        found.set(named, { name: named, description: description.trim().replace(/\s+/g, " ").slice(0, 1024), dir: path.dirname(file), user_only: get(head, "disable-model-invocation") === true });
      }
    }
    return [...found.values()];
  }

  function skill(home: string, name: string): Out {
    const skill = skills(home).find((s) => s.name === name);
    if (skill === undefined) {
      return { text: "No skill " + name + " here.", fail: true };
    }
    const text = fs.readFileSync(skill.dir + "/SKILL.md", "utf8");
    return { text: "Skill " + name + ", in " + skill.dir + " (its other files are there):\n\n" + text, fail: false };
  }

  export function nap(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((ok) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        ok();
      };
      const timer = setTimeout(done, signal.aborted ? 0 : ms);
      signal.addEventListener("abort", done, { once: true });
    });
  }

}

const DIR = Bun.hash(path.resolve(DATA_DIR)).toString(36);
const MARK = DIR + ":" + process.pid;

// a SKILL.md's YAML frontmatter, from its first 64 KB; a regular file only,
// so a FIFO or device can't hang the device. Lenient like Claude Code: a
// plain value with ": " in it is read as text, not dropped.
function skill_head(file: string): unknown {
  if (!fs.statSync(file).isFile()) {
    return null;
  }
  const buf = Buffer.alloc(65536);
  const fd = fs.openSync(file, "r");
  const size = fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  const text = buf.toString("utf8", 0, size).replace(/^\uFEFF/, "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?(\n|$)/);
  if (m === null) {
    return null;
  }
  try {
    return Bun.YAML.parse(m[1]);
  } catch {
    return Bun.YAML.parse(m[1].replace(/^([A-Za-z0-9_-]+):[ \t]+([^\s"'[{|>&*!%@`#].*?)[ \t]*$/gm, (_, key: string, value: string) => key + ": " + JSON.stringify(value)));
  }
}

function text_diff(file: string, was: string, now: string): string {
  const [a, b] = [text_lines(was), text_lines(now)];
  const ops = lines_diff(a, b);
  const at  : [number, number][] = [];
  let [i, j] = [0, 0];
  for (const op of ops) {
    at.push([i, j]);
    i += op.s === "+" ? 0 : 1;
    j += op.s === "-" ? 0 : 1;
  }
  const keys  = ops.flatMap((op, k) => (op.s === " " ? [] : [k]));
  const hunks : [number, number][] = [];
  for (const k of keys) {
    const top = hunks[hunks.length - 1];
    if (top !== undefined && k - top[1] <= 2 * CONTEXT) {
      top[1] = k + 1;
    } else {
      hunks.push([k, k + 1]);
    }
  }
  if (hunks.length === 0) {
    return file + " is unchanged.";
  }
  const out = clip();
  out.add("--- " + file + "\n+++ " + file);
  for (const [lo, hi] of hunks) {
    const a    = Math.max(0, lo - CONTEXT);
    const b    = Math.min(ops.length, hi + CONTEXT);
    const run  = ops.slice(a, b);
    const olds = run.filter((op) => op.s !== "+").length;
    const news = run.filter((op) => op.s !== "-").length;
    const head = "@@ -" + (at[a][0] + (olds === 0 ? 0 : 1)) + "," + olds + " +" + (at[a][1] + (news === 0 ? 0 : 1)) + "," + news + " @@";
    out.add("\n" + head + run.map((op) => "\n" + op.s + op.x.replace(/\n$/, "")).join(""));
  }
  return out.text();
}

function lines_diff(a: string[], b: string[]): Op[] {
  const [in_a, in_b] = [new Set(a), new Set(b)];
  const ia    = a.flatMap((x, i) => (in_b.has(x) ? [i] : []));
  const ib    = b.flatMap((x, j) => (in_a.has(x) ? [j] : []));
  const pairs = lines_match(ia.map((i) => a[i]), ib.map((j) => b[j]), [0, ia.length, 0, ib.length], []);
  const ops   : Op[] = [];
  let [i, j] = [0, 0];
  for (const [p, q] of pairs) {
    ops_push(ops, "-", a, i, ia[p]);
    ops_push(ops, "+", b, j, ib[q]);
    ops.push({ s: " ", x: a[ia[p]] });
    [i, j] = [ia[p] + 1, ib[q] + 1];
  }
  ops_push(ops, "-", a, i, a.length);
  return ops_push(ops, "+", b, j, b.length);
}

function ops_push(ops: Op[], s: Op["s"], xs: string[], i: number, j: number): Op[] {
  for (let k = i; k < j; k++) {
    ops.push({ s, x: xs[k] });
  }
  return ops;
}

function lines_match(a: string[], b: string[], box: Box, pairs: [number, number][]): [number, number][] {
  let [a0, a1, b0, b1] = box;
  let tail = 0;
  for (; a0 < a1 && b0 < b1 && a[a0] === b[b0]; a0++, b0++) {
    pairs.push([a0, b0]);
  }
  for (; a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]; a1--, b1--) {
    tail++;
  }
  if (a0 < a1 && b0 < b1) {
    const [x, u, y, v] = box_snake(a, b, [a0, a1, b0, b1]);
    lines_match(a, b, [a0, x, b0, y], pairs);
    for (let k = 0; k < u - x; k++) {
      pairs.push([x + k, y + k]);
    }
    lines_match(a, b, [u, a1, v, b1], pairs);
  }
  for (let k = 0; k < tail; k++) {
    pairs.push([a1 + k, b1 + k]);
  }
  return pairs;
}

function text_lines(text: string): string[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  return lines.map((l) => (l.endsWith("\n") ? l : l + "\n\\ No newline at end of file"));
}

function box_snake(a: string[], b: string[], [a0, a1, b0, b1]: Box): Box {
  const [n, m] = [a1 - a0, b1 - b0];
  const delta = n - m;
  const off   = n + m + 1;
  const vf    = new Int32Array(2 * off + 1);
  const vb    = new Int32Array(2 * off + 1);
  for (let d = 0; ; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && vf[off + k - 1] < vf[off + k + 1]) ? vf[off + k + 1] : vf[off + k - 1] + 1;
      const x0 = x;
      while (x < n && x - k < m && a[a0 + x] === b[b0 + x - k]) {
        x++;
      }
      vf[off + k] = x;
      const c = delta - k;
      if (delta % 2 !== 0 && Math.abs(c) < d && x + vb[off + c] >= n) {
        return [a0 + x0, a0 + x, b0 + x0 - k, b0 + x - k];
      }
    }
    for (let c = -d; c <= d; c += 2) {
      let x = c === -d || (c !== d && vb[off + c - 1] < vb[off + c + 1]) ? vb[off + c + 1] : vb[off + c - 1] + 1;
      const x0 = x;
      while (x < n && x - c < m && a[a1 - 1 - x] === b[b1 - 1 - x + c]) {
        x++;
      }
      vb[off + c] = x;
      const k = delta - c;
      if (delta % 2 === 0 && Math.abs(k) <= d && x + vf[off + k] >= n) {
        return [a1 - x, a1 - x0, b1 - x + c, b1 - x0 + c];
      }
    }
  }
}
