// Commands
// ========
// The commands mons and run timers have a computer run. Each has a keeper of
// its own (keeper.ts), in a transient unit (Service), so a restart of the
// server or the device leaves it running, and a folder named by the request
// that asked for it, made once, so a request sent again starts nothing.
// command.json is written before the start, out.log is its output, end.json
// its end; told marks that its mon has it. A folder with no end.json and no
// keeper is a command cut off.

import * as fs from "node:fs";
import * as path from "node:path";
import type { z } from "zod";
import { active, command, kill, transient } from "../service/service.ts";
import { links } from "../links/links.ts";
import { read_json, write_whole } from "../write/write.ts";
import { clip } from "../../lib/clip.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { DATA_DIR } from "../../lib/env.ts";
import { until } from "../../lib/wait.ts";
import { type By, type Command, END, type End, from_keeper, type FromKeeper, RECORD, type Start, type ToKeeper } from "../../protocol/command.ts";

type Asked = Omit<Command, "state" | "since" | "unit">;

// one whose end its mon hasn't been told. pid: its shell's, once its keeper
// said it; silent: since when its keeper hasn't answered (null: it does);
// stop: who had it stopped; looks: what waits on it, told of each change
type Kept = { record: z.infer<typeof RECORD>; dir: string; end: End | null; pid: number | null; fresh: boolean; silent: number | null; stop: By | null; looks: Set<() => void> };

// changed: one started, ended or got linked to; spent: one that ended just now
type Hooks = { changed: () => void; spent: (c: Command, end: End) => void };

const TOP = path.join(DATA_DIR, "commands");
const WIN = process.platform === "win32";

// a keeper just started is tried this often, and not looked for in the
// system till FRESH ms passed, as both cost a short command its time (one
// may have ended before it was linked to)
const SOON = 10;
const FRESH = 300;

const RETRY = 5000;

// a keeper that runs but answers no one this long is ended
const SILENT = 30e3;

const STOPPING = 15e3;

const GONE = 3000;

const TIDY = 60e3;

const ALL = new Map<string, Kept>();

let hooks: Hooks = { changed: () => {}, spent: () => {} };
let limits: { days: number; gb: number } | null = null;
let tidying: Timer | null = null;

export namespace Commands {

  const LINKS = links<FromKeeper, ToKeeper>({
    what  : "command",
    sock  : (id) => {
      const c = ALL.get(id);
      return c === undefined || c.end !== null ? null : sock_of(c.dir);
    },
    hello : () => ({ $: "hello" }),
    read  : from_keeper,
    got,
    alive,
    gone,
    wait  : (n) => (n * SOON <= FRESH ? SOON : Math.min(RETRY, 10 * n)),
  });

  // at the program's start: what an earlier one left running is linked to
  // again, and what ended meanwhile is listed till told
  export function boot(on: Hooks): void {
    hooks = on;
    for (const name of folders()) {
      const dir = path.join(TOP, name);
      if (name.startsWith(".")) {
        fs.rmSync(dir, { recursive: true, force: true });
        continue;
      }
      const c = fs.existsSync(path.join(dir, "told")) ? null : found(dir);
      if (c !== null && c.end === null) {
        LINKS.adopt(c.record.id);
      }
    }
  }

  // starts it, unless its id has a folder; null: it's there, else why not
  export function begin(asked: Asked, how: Pick<Start, "argv" | "env">): string | null {
    const dir = dir_of(asked.id);
    if (ALL.has(asked.id) || fs.existsSync(dir)) {
      return ALL.has(asked.id) || found(dir) !== null ? null : "What is kept of this command can't be read: " + dir;
    }
    const unit = "monland-cmd-" + Bun.hash(dir).toString(36);
    const record = { ...asked, since: Date.now(), unit };
    fs.mkdirSync(TOP, { recursive: true, mode: 0o700 });
    const made = fs.mkdtempSync(path.join(TOP, ".new-"));
    fs.writeFileSync(path.join(made, "command.json"), JSON.stringify(record) + "\n", { mode: 0o600 });
    fs.writeFileSync(path.join(made, "start.json"), JSON.stringify({ ...how, cwd: asked.cwd, unit, sock: sock_of(dir) } satisfies Start), { mode: 0o600 });
    fs.renameSync(made, dir);
    const why = transient({ name: unit, dir }, "Monland command of " + asked.mon, [...command(), "keep", dir], {}, ["OOMPolicy=continue"]);
    if (why !== null && !active({ name: unit, dir })) {
      fs.rmSync(dir, { recursive: true, force: true });
      return "The command didn't start: " + why;
    }
    keep(dir, record, null, true);
    LINKS.link(asked.id);
    return null;
  }

  // it once it ended, or, still running, once ms passed since it started;
  // null: left first
  export function wait(id: string, ms: number, left: AbortSignal): Promise<Command | null> {
    const c = ALL.get(id);
    if (c === undefined) {
      return Promise.resolve(null);
    }
    return new Promise((ok) => {
      let late = false;
      const look = () => {
        if (c.end === null && !left.aborted && !(late && c.pid !== null)) {
          return;
        }
        clearTimeout(timer);
        c.looks.delete(look);
        left.removeEventListener("abort", look);
        ok(c.end === null && left.aborted ? null : shown(c));
      };
      const timer = setTimeout(() => {
        late = true;
        look();
      }, Math.max(0, c.record.since + ms - Date.now()));
      c.looks.add(look);
      left.addEventListener("abort", look);
      look();
    });
  }

  // ends it and all it started
  export function stop(id: string, by: By): void {
    const c = ALL.get(id);
    if (c === undefined || c.end !== null) {
      return;
    }
    c.stop ??= by;
    LINKS.send(id, { $: "stop", by: c.stop });
    setTimeout(() => c.end === null && kill(unit_of(c)), STOPPING).unref();
  }

  // those that run, and those whose end isn't told yet
  export function list(): Command[] {
    return [...ALL.values()].map(shown);
  }

  export function pid(id: string): number | null {
    return ALL.get(id)?.pid ?? null;
  }

  // its output so far, its middle cut out when long, and the file with all
  // of it
  export function output(id: string): { text: string; file: string } {
    const file = path.join(dir_of(id), "out.log");
    const out = clip();
    try {
      out.add(fs.readFileSync(file, "utf8"));
    } catch {}
    return { text: out.text(), file };
  }

  // its mon has its end
  export function told(id: string): void {
    LINKS.forget(id);
    ALL.delete(id);
    fs.writeFileSync(path.join(dir_of(id), "told"), "");
    tidying ??= setTimeout(tidy, TIDY).unref();
  }

  // a mon gone: all its commands left running ended, with no word of it
  export async function drop(mon: string): Promise<void> {
    const units = folders().flatMap((name) => {
      const dir = path.join(TOP, name);
      const record = fs.existsSync(path.join(dir, "told")) && !fs.existsSync(sock_of(dir)) ? null : read(path.join(dir, "command.json"), RECORD);
      return record === null || record.mon !== mon ? [] : [{ id: record.id, name: record.unit, dir, since: record.since }];
    });
    for (const u of units) {
      ALL.get(u.id)?.looks.forEach((look) => look());
      told(u.id);
      kill(u);
      over(u.dir, { since: u.since, at: Date.now(), how: { $: "stopped", by: "owner" } });
    }
    await until(() => !units.some(active), 100, GONE);
  }

  // how long ended ones are kept, and how much of them (0: no limit)
  export function limit(to: { days: number; gb: number }): void {
    limits = to;
    tidy();
  }

  function dir_of(id: string): string {
    return path.join(TOP, /^[\w-]{1,64}$/.test(id) ? id : Bun.hash(id).toString(36));
  }

  // (a unix socket's path has room for some 100 characters)
  function sock_of(dir: string): string {
    return WIN ? "\\\\.\\pipe\\monland-" + Bun.hash(dir).toString(36) : path.join(dir, "sock");
  }

  function unit_of(c: Kept): { name: string; dir: string } {
    return { name: c.record.unit, dir: c.dir };
  }

  function folders(): string[] {
    try {
      return fs.readdirSync(TOP);
    } catch {
      return [];
    }
  }

  // null for one that can't be read too, as after the computer lost power
  function read<T>(file: string, schema: z.ZodType<T>): T | null {
    try {
      return read_json(file, schema);
    } catch (err) {
      console.error("monland: " + err_why(err));
      return null;
    }
  }

  function keep(dir: string, record: Kept["record"], end: End | null, fresh: boolean): Kept {
    const c: Kept = { record, dir, end, pid: null, fresh, silent: null, stop: null, looks: new Set() };
    ALL.set(record.id, c);
    return c;
  }

  function found(dir: string): Kept | null {
    const record = read(path.join(dir, "command.json"), RECORD);
    return record === null ? null : keep(dir, record, read(path.join(dir, "end.json"), END), false);
  }

  function shown(c: Kept): Command {
    return { ...c.record, state: c.end === null ? { $: "running", since: c.record.since } : { ...c.end, $: "ended" } };
  }

  function got(id: string, msg: FromKeeper): void {
    const c = ALL.get(id);
    if (c === undefined) {
      return;
    }
    if (msg.$ === "welcome") {
      c.pid = msg.pid;
      c.silent = null;
      if (c.stop !== null) {
        LINKS.send(id, { $: "stop", by: c.stop });
      }
      changed(c);
    } else {
      LINKS.send(id, { $: "ack" });
      ended(c, msg.end);
    }
  }

  function alive(id: string): boolean {
    const c = ALL.get(id);
    if (c === undefined) {
      return false;
    }
    c.silent ??= Date.now();
    const quiet = Date.now() - c.silent;
    if (c.fresh && c.pid === null && quiet < FRESH) {
      return !fs.existsSync(path.join(c.dir, "end.json"));
    }
    if (quiet > SILENT) {
      kill(unit_of(c));
      return false;
    }
    return active(unit_of(c));
  }

  // its keeper is gone: its saved end, or it was cut off
  function gone(id: string): void {
    const c = ALL.get(id);
    if (c === undefined || c.end !== null) {
      return;
    }
    const cut: End = { since: c.record.since, at: Date.now(), how: c.stop === null ? { $: "cut" } : { $: "stopped", by: c.stop } };
    ended(c, over(c.dir, cut));
  }

  // the end a command whose keeper is gone had: the one saved, else end
  function over(dir: string, end: End): End {
    ["start.json", "sock"].forEach((name) => fs.rmSync(path.join(dir, name), { force: true }));
    const file = path.join(dir, "end.json");
    const saved = read(file, END);
    if (saved === null) {
      write_whole(file, JSON.stringify(end) + "\n", 0o600);
    }
    return saved ?? end;
  }

  function ended(c: Kept, end: End): void {
    c.end = end;
    hooks.spent(shown(c), end);
    changed(c);
  }

  function changed(c: Kept): void {
    [...c.looks].forEach((look) => look());
    hooks.changed();
  }

  // the ended ones past the limits removed, oldest first; one not told yet
  // stays, and so does one that left something running
  function tidy(): void {
    clearTimeout(tidying ?? undefined);
    tidying = null;
    if (limits === null) {
      return;
    }
    const { days, gb } = limits;
    const kept = folders().flatMap((name) => {
      const dir = path.join(TOP, name);
      const [told, end, log] = ["told", "end.json", "out.log"].map((file) => fs.statSync(path.join(dir, file), { throwIfNoEntry: false }));
      return told === undefined || end === undefined ? [] : [{ dir, at: end.mtimeMs, size: log?.size ?? 0 }];
    }).sort((a, b) => b.at - a.at);
    let size = 0;
    for (const c of kept) {
      size += c.size;
      if ((days > 0 && Date.now() - c.at > days * 864e5) || (gb > 0 && size > gb * 1e9)) {
        remove(c.dir);
      }
    }
  }

  function remove(dir: string): void {
    try {
      const unit = fs.existsSync(sock_of(dir)) ? read(path.join(dir, "command.json"), RECORD)?.unit : undefined;
      if (unit === undefined || !active({ name: unit, dir })) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (err) {
      console.error("monland: the command kept in " + dir + " can't be removed: " + (err_code(err) ?? err_why(err)));
    }
  }

}
