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

type Kept = { record: z.infer<typeof RECORD>; dir: string; end: End | null; pid: number | null; fresh: boolean; silent_since: number | null; stopped_by: By | null; waiters: Set<() => void> };

type Hooks = { changed: () => void; ended: (c: Command, end: End) => void };

const TOP = path.join(DATA_DIR, "commands");
const WIN = process.platform === "win32";

// till FRESH a new keeper is only tried, not looked for in systemd, whose
// answer costs a short command more than the try
const SOON = 10;
const FRESH = 300;

const RETRY = 5000;

const SILENT = 30e3;

const STOPPING = 15e3;

const GONE = 3000;

const TIDY = 60e3;

// what even a small file takes on the disk
const BLOCK = 4096;

const ALL = new Map<string, Kept>();

let hooks: Hooks = { changed: () => {}, ended: () => {} };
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

  export function boot(on: Hooks): void {
    hooks = on;
    for (const name of folders()) {
      const dir = path.join(TOP, name);
      if (name.startsWith(".")) {
        fs.rmSync(dir, { recursive: true, force: true });
        continue;
      }
      if (fs.existsSync(path.join(dir, "told"))) {
        continue;
      }
      const c = found(dir);
      if (c === null) {
        close(dir, () => void settle(dir, { since: Date.now(), at: Date.now(), how: { $: "cut" } }));
      } else if (c.end === null) {
        LINKS.link(c.record.id);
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
    // so a power loss leaves it whole, with no wait for the disk
    const fd = fs.openSync(path.join(dir, "command.json"), "r+");
    fs.fsync(fd, () => fs.closeSync(fd));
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
        c.waiters.delete(look);
        left.removeEventListener("abort", look);
        ok(c.end === null && left.aborted ? null : shown(c));
      };
      const timer = setTimeout(() => {
        late = true;
        look();
      }, Math.max(0, c.record.since + ms - Date.now()));
      c.waiters.add(look);
      left.addEventListener("abort", look);
      look();
    });
  }

  export function stop(id: string, by: By): void {
    const c = ALL.get(id);
    if (c === undefined || c.end !== null) {
      return;
    }
    c.stopped_by ??= by;
    LINKS.send(id, { $: "stop", by: c.stopped_by });
    setTimeout(() => c.end === null && kill(unit_of(c)), STOPPING).unref();
  }

  export function list(): Command[] {
    return [...ALL.values()].map(shown);
  }

  export function pid(id: string): number | null {
    return ALL.get(id)?.pid ?? null;
  }

  export function output(id: string): { text: string; file: string } {
    const file = path.join(dir_of(id), "out.log");
    const out = clip();
    try {
      out.add(fs.readFileSync(file, "utf8"));
    } catch {}
    return { text: out.text(), file };
  }

  export function started(id: string): boolean {
    return ALL.has(id) || fs.existsSync(dir_of(id));
  }

  export function told(id: string): void {
    if (!started(id)) {
      return;
    }
    LINKS.forget(id);
    ALL.delete(id);
    close(dir_of(id));
    tidying ??= setTimeout(tidy, TIDY).unref();
  }

  export async function drop(mons: string[]): Promise<void> {
    if (mons.length === 0) {
      return;
    }
    const units = folders().flatMap((name) => {
      const dir = path.join(TOP, name);
      const record = fs.existsSync(path.join(dir, "told")) && !fs.existsSync(sock_of(dir)) ? null : read(path.join(dir, "command.json"), RECORD);
      return record === null || !mons.includes(record.mon) ? [] : [{ id: record.id, name: record.unit, dir, since: record.since }];
    });
    units.forEach(kill);
    for (const u of units) {
      const c = ALL.get(u.id);
      const end: End = { since: u.since, at: Date.now(), how: { $: "stopped", by: "owner" } };
      if (c !== undefined) {
        c.end = end;
        c.waiters.forEach((look) => look());
      }
      told(u.id);
      close(u.dir, () => {
        settle(u.dir, end);
        fs.rmSync(sock_of(u.dir), { force: true });
      });
    }
    await until(() => !units.some(active), 100, GONE);
  }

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
      return fs.readdirSync(TOP, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  function read<T>(file: string, schema: z.ZodType<T>): T | null {
    try {
      return read_json(file, schema);
    } catch (err) {
      console.error("monland: " + err_why(err));
      return null;
    }
  }

  function keep(dir: string, record: Kept["record"], end: End | null, fresh: boolean): Kept {
    const c: Kept = { record, dir, end, pid: null, fresh, silent_since: null, stopped_by: null, waiters: new Set() };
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
      c.silent_since = null;
      if (c.stopped_by !== null) {
        LINKS.send(id, { $: "stop", by: c.stopped_by });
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
    c.silent_since ??= Date.now();
    const quiet = Date.now() - c.silent_since;
    if (c.fresh && c.pid === null && quiet < FRESH) {
      return !fs.existsSync(path.join(c.dir, "end.json"));
    }
    if (quiet > SILENT) {
      kill(unit_of(c));
      return false;
    }
    return active(unit_of(c));
  }

  function gone(id: string): void {
    const c = ALL.get(id);
    if (c === undefined || c.end !== null) {
      return;
    }
    const cut: End = { since: c.record.since, at: Date.now(), how: c.stopped_by === null ? { $: "cut" } : { $: "stopped", by: c.stopped_by } };
    ended(c, settle(c.dir, cut));
  }

  function settle(dir: string, end: End): End {
    const file = path.join(dir, "end.json");
    const saved = read(file, END);
    if (saved !== null) {
      // its keeper may still run, for what the command left running
      return saved;
    }
    ["start.json", "sock"].forEach((name) => fs.rmSync(path.join(dir, name), { force: true }));
    write_whole(file, JSON.stringify(end) + "\n", 0o600);
    return end;
  }

  // marks that no one is to hear of it any more; on a full disk it stays
  // unmarked, and is told again after a restart
  function close(dir: string, first = () => {}): void {
    try {
      first();
      fs.writeFileSync(path.join(dir, "told"), "");
    } catch (err) {
      console.error("monland: " + dir + ": " + err_why(err));
    }
  }

  function ended(c: Kept, end: End): void {
    c.end = end;
    hooks.ended(shown(c), end);
    changed(c);
  }

  function changed(c: Kept): void {
    [...c.waiters].forEach((look) => look());
    hooks.changed();
  }

  function tidy(): void {
    clearTimeout(tidying ?? undefined);
    tidying = null;
    if (limits === null) {
      return;
    }
    const { days, gb } = limits;
    const kept = folders().flatMap((name) => {
      const dir = path.join(TOP, name);
      const [told, end, ...more] = ["told", "end.json", "out.log", "command.json", "."].map((file) => fs.statSync(path.join(dir, file), { throwIfNoEntry: false }));
      const size = [end, ...more].reduce((n, s) => n + Math.ceil((s?.size ?? 0) / BLOCK) * BLOCK, 0);
      return told === undefined || end === undefined ? [] : [{ dir, at: end.mtimeMs, size }];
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
