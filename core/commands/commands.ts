import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { z } from "zod";
import { active, AFTER_MONLAND, command, kill, pids_of, readings, transient } from "../service/service.ts";
import { links } from "../links/links.ts";
import { read_json, write_whole } from "../write/write.ts";
import { clip } from "../../lib/clip.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { DATA_DIR } from "../../lib/env.ts";
import { plain } from "../../lib/plain.ts";
import { cgroup_remove, end_all, going_down, group_pids, group_reading, port_of, process_runs, spent, words_of, type Reading } from "../../lib/proc.ts";
import { until } from "../../lib/wait.ts";
import { Last } from "./last.ts";
import { Room } from "./room.ts";
import { BEGAN, HOLDS } from "./keeper.ts";
import { SHOWN } from "./meter.ts";
import { folder_of } from "./within.ts";
import { type At, type By, type Command, END, type End, from_keeper, type FromKeeper, type Going, type Part, type Ran, RECORD, type Start, type ToKeeper } from "../../protocol/command.ts";
export { Lookout, refusing } from "./lookout.ts";
export { SHOWN } from "./meter.ts";
export { Last } from "./last.ts";
export { Room } from "./room.ts";
export { type Choice, stopped_by, within, type Within } from "./within.ts";

type Asked = Omit<Command, "state" | "since" | "unit">;

type How = Pick<Start, "argv" | "env">;

type Kept = { record: z.infer<typeof RECORD>; dir: string; end: End | null; left: boolean; told: boolean; pid: number | null; waits: boolean; began: number | null; fresh: boolean; silent_since: number | null; stopped_by: By | null; most: number | undefined; waiters: Set<() => void> };

export type Use = { id: string; cpu: number; memory: number; most?: number; last: string };

type Hooks = { changed: () => void; ended: (c: Command, end: End) => void; left_gone?: (c: Command, stopped: By | null) => void; unstopped?: (c: Command, by: By, names: string[]) => void; again?: (c: Asked) => How };

// (one folder for both, and a device on the server's computer would take the server's for its own)
const DEVICE = path.join(DATA_DIR, "commands");
export const WITHIN = path.join(DATA_DIR, "submon-commands");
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

const OWED = "owes-start";
const REVIVES = "revives";
// a computer that goes down ends its programs one by one, Monland within this of the first
const GOING_DOWN = 10e3;

// what even a small file takes on the disk
const BLOCK = 4096;

// how often what can't be watched is looked at: a user has only so many watches
const UNWATCHED = 1000;

const APART = 250;
const RECENT = 10e3;

const PART = 64 * 1024;
const LINE = 300;

const ALL = new Map<string, Kept>();

let was: { at: number; by: Map<string, Reading> } | null = null;
let top = DEVICE;
let hooks: Hooks = { changed: () => {}, ended: () => {} };
let limits: { days: number; gb: number } | null = null;
let tidying: Timer | null = null;

export namespace Commands {

  const LINKS = links<FromKeeper, ToKeeper>({
    what  : "command",
    sock  : (id) => {
      const c = ALL.get(id);
      return c === undefined || (c.end !== null && !c.left) ? null : sock_of(c.dir);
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
      if (name.startsWith(".")) {
        fs.rmSync(path.join(top, name), { recursive: true, force: true });
      } else {
        adopt(name);
      }
    }
  }

  export function boot_within(on: Hooks): void {
    top = WITHIN;
    fs.mkdirSync(top, { recursive: true, mode: 0o700 });
    const looked = () => folders().filter((name) => !name.startsWith(".")).forEach(adopt);
    const polled = () => void setInterval(looked, UNWATCHED).unref();
    try {
      fs.watch(top, (_, name) => {
        if (name !== null && !name.startsWith(".")) {
          adopt(name);
        }
      }).on("error", polled);
    } catch {
      polled();
    }
    boot(on);
  }

  function adopt(name: string): void {
    const dir = path.join(top, name);
    if (revived(dir)) {
      return;
    }
    const told = fs.existsSync(path.join(dir, "told"));
    if (!fs.existsSync(dir) || (told && !keeper_left(dir)) || [...ALL.values()].some((c) => c.dir === dir)) {
      return;
    }
    const c = found(dir, told);
    if (c === null) {
      close(dir, () => void settle(dir, { since: Date.now(), at: Date.now(), how: { $: "cut" } }));
    } else if (c.end === null || c.left) {
      LINKS.link(c.record.id);
    } else {
      changed();
    }
  }

  // starts it, unless its id has a folder; null: it's there, else why not
  export function begin(asked: Asked, how: How): string | null {
    const dir = dir_of(asked.id);
    if (ALL.has(asked.id) || fs.existsSync(dir)) {
      return ALL.has(asked.id) || found(dir) !== null ? null : "What is kept of this command can't be read: " + dir;
    }
    const record = { ...asked, since: Date.now(), unit: "monland-cmd-" + Bun.hash(dir).toString(36) };
    fs.mkdirSync(top, { recursive: true, mode: 0o700 });
    const made = fs.mkdtempSync(path.join(top, ".new-"));
    written(made, dir, record, how);
    fs.renameSync(made, dir);
    // so a power loss leaves it whole, with no wait for the disk
    const fd = fs.openSync(path.join(dir, "command.json"), "r+");
    fs.fsync(fd, () => fs.closeSync(fd));
    const why = started_keeper(dir, record);
    if (why !== null) {
      fs.rmSync(dir, { recursive: true, force: true });
      return "The command didn't start: " + why;
    }
    keep(dir, record, null, true);
    LINKS.link(asked.id);
    return null;
  }

  function written(to: string, dir: string, record: Kept["record"], how: How): void {
    const { id, mon, submon, when = "now", needs, stays, cwd, unit } = record;
    const start: Start = { ...how, cwd, unit, sock: sock_of(dir), key: Last.key_of(cwd, record.command), ...(when === "now" ? {} : { line: { id, mon, submon, when, needs, stays } }) };
    write_whole(path.join(to, "start.json"), JSON.stringify(start), 0o600);
    write_whole(path.join(to, "command.json"), JSON.stringify(record) + "\n", 0o600);
  }

  function started_keeper(dir: string, { mon, unit }: Kept["record"]): string | null {
    const why = transient({ name: unit, dir }, "Monland command of " + mon, [...command(), "keep", dir], {}, ["Delegate=yes", "OOMPolicy=continue", AFTER_MONLAND]);
    return why === null || active({ name: unit, dir }) ? null : why;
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
      const { mon, submon } = c.record;
      const held = () => c.waits && [...ALL.values()].some(({ record }) => record.mon === mon && record.submon === submon && holds(record.id) !== null);
      const look = () => {
        if (c.end === null && !left.aborted && !held() && !(late && (c.pid !== null || c.waits))) {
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
    if (c === undefined || (c.end !== null && !c.left)) {
      return;
    }
    c.stopped_by ??= by;
    if (shell_ended(c)) {
      end(c);
      return;
    }
    LINKS.send(id, { $: "stop", by: c.stopped_by });
    setTimeout(() => (c.end === null || (c.left && c.end.unstopped === undefined)) && end(c), STOPPING).unref();
  }

  export function start(id: string): void {
    LINKS.send(id, { $: "start" });
  }

  export function list(): Command[] {
    return [...ALL.values()].filter((c) => !c.told).map(shown);
  }

  export function left(): Command[] {
    return [...ALL.values()].filter((c) => c.left).map(shown);
  }

  export function going(uses: Use[]): Going[] {
    const by = new Map(uses.map((use) => [use.id, use]));
    return [...ALL.values()].filter(live).flatMap((kept) => {
      const { state, since, ...c } = shown(kept);
      const { cpu = 0, memory = 0, most, last = "" } = by.get(c.id) ?? {};
      const end = kept.end ?? (shell_ended(kept) ? read(path.join(kept.dir, "end.json"), END) : null);
      return { ...c, since: state.since, ...asked_at(c, since, state), waits: state.$ === "waiting", ...(end === null ? {} : { left: true, unstopped: end.unstopped !== undefined }), port: c.stays === true || end !== null ? port_of(pids(c.id)) : undefined, cpu, memory, most, last };
    });
  }

  export function ran({ state, since, ...c }: Command): Ran | null {
    if (state.$ !== "ended" || (state.left === true && state.unstopped !== undefined)) {
      return null;
    }
    const { at, how, used, unstarted } = state;
    return { ...c, since: state.since, ...asked_at(c, since, state), waits: unstarted, at, how, used: used === undefined ? undefined : { cpu: Math.min(1, used.cores / os.availableParallelism()), memory: used.memory } };
  }

  function asked_at({ when = "now" }: Pick<Command, "when">, asked: number, state: Command["state"]): { asked?: number } {
    const waited = state.$ === "waiting" || (state.$ === "ended" && state.unstarted === true) || state.since - asked >= SHOWN;
    return when !== "now" && waited ? { asked } : {};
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

  export async function uses(): Promise<Use[]> {
    if (was === null || Date.now() - was.at > RECENT) {
      was = measured();
      await Bun.sleep(APART);
    }
    const [then, now] = [was, was = measured()];
    const whole = Math.max(1, now.at - then.at) * 1000 * os.availableParallelism();
    return [...now.by].map(([id, { cpu, memory }]) => {
      const before = then.by.get(id);
      const most = raised(id, memory);
      return { id, cpu: before === undefined ? 0 : Math.min(1, spent(before.cpu, cpu) / whole), memory, most, last: last_line(id) };
    });
  }

  // its keeper looks less often, and outlives this
  function raised(id: string, memory: number): number | undefined {
    const c = ALL.get(id);
    if (c?.most !== undefined && memory > c.most) {
      c.most = memory;
      LINKS.send(id, { $: "most", memory });
    }
    return c?.most;
  }

  function measured(): { at: number; by: Map<string, Reading> } {
    const all = [...ALL.values()].filter(live);
    const units = readings(all.filter((c) => c.record.group === undefined).map(unit_of));
    const by = new Map<string, Reading>();
    for (const { record: { id, unit, group } } of all) {
      const got = group === undefined ? units.get(unit) : group_reading(id, group);
      if (got !== undefined && got !== null) {
        by.set(id, got);
      }
    }
    return { at: Date.now(), by };
  }

  function last_line(id: string): string {
    const lines = plain(part(id, {})?.text ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
    return (lines.at(-1) ?? "").slice(0, LINE);
  }

  export function part(id: string, { from, before }: At): Part | null {
    let fd: number | null = null;
    try {
      fd = fs.openSync(path.join(dir_of(id), "out.log"), "r");
      const { size } = fs.fstatSync(fd);
      const to = Math.min(size, before ?? (from !== undefined && from <= size ? from + PART : size));
      const start = from !== undefined && from <= size ? from : Math.max(0, to - PART);
      const bytes = Buffer.alloc(Math.max(0, to - start));
      const got = bytes.subarray(0, fs.readSync(fd, bytes, 0, bytes.length, start));
      const [skip, end] = [start === from ? 0 : whole_from(got), whole_to(got)];
      return { from: start + skip, to: start + end, size, text: got.toString("utf8", skip, end) };
    } catch {
      return null;
    } finally {
      if (fd !== null) {
        fs.closeSync(fd);
      }
    }
  }

  function pids(id: string): number[] {
    const c = ALL.get(id);
    return c === undefined || !live(c) || c.waits ? [] : c.record.group === undefined ? pids_of(unit_of(c)) : group_pids(id, c.record.group);
  }

  export function programs(id: string): string[] {
    return pids(id).flatMap((pid) => {
      const words = words_of(pid);
      return words.length === 0 || (words.at(-2) === "keep" && words.at(-1) === ALL.get(id)?.dir) ? [] : [path.basename(words[0])];
    });
  }

  export function owe_start(id: string): void {
    fs.writeFileSync(path.join(dir_of(id), OWED), "");
  }

  export function owes_start(id: string): boolean {
    return ALL.get(id)?.record.when !== undefined && fs.existsSync(path.join(dir_of(id), OWED));
  }

  export function start_told(id: string): void {
    fs.rmSync(path.join(dir_of(id), OWED), { force: true });
  }

  export function holds(id: string): string | null {
    const c = ALL.get(id);
    const file = path.join(dir_of(id), HOLDS);
    return c?.end === null && c.waits && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  }

  export function holds_told(id: string): void {
    fs.rmSync(path.join(dir_of(id), HOLDS), { force: true });
  }

  export function started(id: string): boolean {
    return ALL.has(id) || fs.existsSync(dir_of(id));
  }

  export function told(id: string): void {
    if (!started(id)) {
      return;
    }
    const c = ALL.get(id);
    if (c?.left === true) {
      c.told = true;
    } else {
      LINKS.forget(id);
      ALL.delete(id);
    }
    close(dir_of(id));
    tidying ??= setTimeout(tidy, TIDY).unref();
  }

  export async function drop(mons: string[]): Promise<void> {
    if (mons.length === 0) {
      return;
    }
    const units = folders().flatMap((name) => {
      const dir = path.join(top, name);
      const over = fs.existsSync(path.join(dir, "told")) && ![sock_of(dir), path.join(dir, REVIVES)].some((file) => fs.existsSync(file));
      const record = over ? null : read(path.join(dir, "command.json"), RECORD);
      return record === null || !mons.includes(record.mon) ? [] : [{ id: record.id, name: record.unit, dir, since: record.since }];
    });
    units.forEach((u) => fs.rmSync(path.join(u.dir, REVIVES), { force: true }));
    units.forEach(kill);
    for (const u of units) {
      const c = ALL.get(u.id);
      const end: End = { since: u.since, at: Date.now(), how: { $: "stopped", by: "owner" } };
      if (c !== undefined) {
        [c.end, c.left] = [end, false];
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
    return path.join(top, folder_of(id));
  }

  // (a unix socket's path has room for some 100 characters)
  function sock_of(dir: string): string {
    return WIN ? "\\\\.\\pipe\\monland-" + Bun.hash(dir).toString(36) : path.join(dir, "sock");
  }

  function end(c: Kept): void {
    const { id, group } = c.record;
    if (group === undefined) {
      kill(unit_of(c));
    } else {
      void end_all(() => group_pids(id, group), STOPPING, group.cgroup).then((unstopped) => {
        if (unstopped.length > 0) {
          const file = path.join(c.dir, "end.json");
          const saved = read(file, END) ?? { since: c.record.since, at: Date.now(), how: how_of(c, false) };
          write_whole(file, JSON.stringify({ ...saved, unstopped }) + "\n", 0o600);
          changed();
        }
      });
    }
  }

  function how_of({ stopped_by }: Kept, restart: boolean): End["how"] {
    return stopped_by !== null ? { $: "stopped", by: stopped_by } : { $: "cut", ...(restart ? { restart } : {}) };
  }

  function group_runs({ id, group }: Kept["record"], dir: string): boolean {
    return group !== undefined && (group_pids(id, group).length > 0 || read(path.join(dir, "end.json"), END)?.unstopped?.some(process_runs) === true);
  }

  function live(c: Kept): boolean {
    return c.end === null || c.left;
  }

  // (a keeper's socket goes with it. On Windows it is no file)
  function keeper_left(dir: string): boolean {
    return !WIN && top !== WITHIN && fs.existsSync(sock_of(dir));
  }

  function shell_ended(c: Kept): boolean {
    return c.record.group !== undefined && fs.existsSync(path.join(c.dir, "end.json"));
  }

  function unit_of(c: Kept): { name: string; dir: string } {
    return { name: c.record.unit, dir: c.dir };
  }

  function folders(of = top): string[] {
    try {
      return fs.readdirSync(of, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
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
    const began = marked_at(dir, BEGAN);
    const c: Kept = { record, dir, end, left: false, told: false, pid: null, waits: (record.when ?? "now") !== "now" && began === null, began, fresh, silent_since: null, stopped_by: null, most: undefined, waiters: new Set() };
    ALL.set(record.id, c);
    return c;
  }

  function found(dir: string, told = false): Kept | null {
    const record = read(path.join(dir, "command.json"), RECORD);
    if (record === null) {
      return null;
    }
    const end = read(path.join(dir, "end.json"), END);
    const c = keep(dir, record, group_runs(record, dir) ? null : end, false);
    c.most = end?.used?.memory;
    c.told = told;
    c.left = c.end !== null && keeper_left(dir);
    c.stopped_by = c.end?.how.$ === "stopped" ? c.end.how.by : null;
    return c;
  }

  function shown(c: Kept): Command {
    const since = c.began ?? c.record.since;
    return { ...c.record, state: c.end === null ? { $: c.waits ? "waiting" : "running", since } : { ...c.end, since, $: "ended", ...(c.left ? { left: true } : {}) } };
  }

  function got(id: string, msg: FromKeeper): void {
    const c = ALL.get(id);
    if (c === undefined) {
      return;
    }
    if (msg.$ === "welcome") {
      c.pid = msg.pid;
      c.waits = msg.waits === true;
      c.began = (c.record.when ?? "now") === "now" ? null : msg.since ?? null;
      c.silent_since = null;
      if (c.stopped_by !== null) {
        LINKS.send(id, { $: "stop", by: c.stopped_by });
      }
      changed();
    } else if (msg.$ === "most") {
      c.most = msg.memory;
    } else {
      LINKS.send(id, { $: "ack" });
      // (an earlier version's keeper doesn't say; it is one of these pids itself)
      c.left = msg.left ?? pids_of(unit_of(c)).length > 1;
      if (msg.left === undefined && c.left && msg.end.how.$ === "stopped") {
        end(c);
      }
      if (c.end === null) {
        ended(c, msg.end);
        return;
      }
      const { unstopped } = msg.end;
      if (unstopped !== undefined && c.end.unstopped === undefined) {
        c.end = { ...c.end, unstopped };
        hooks.unstopped?.(shown(c), c.stopped_by ?? "owner", unstopped);
      }
      changed();
    }
  }

  function alive(id: string): boolean {
    const c = ALL.get(id);
    if (c === undefined) {
      return false;
    }
    if (c.end !== null) {
      return keeper_left(c.dir) && active(unit_of(c));
    }
    const { group } = c.record;
    if (group !== undefined) {
      if (!shell_ended(c) && process_runs(group.keeper)) {
        return true;
      }
      if (!group_runs(c.record, c.dir)) {
        return false;
      }
      if (!shell_ended(c)) {
        end(c);
      }
      const its = read(path.join(c.dir, "end.json"), END);
      if (its?.unstopped !== undefined && its.said !== true && (its.how.$ !== "cut" || c.stopped_by !== null)) {
        hooks.unstopped?.(shown(c), its.how.$ === "stopped" ? its.how.by : c.stopped_by ?? "owner", its.unstopped);
      }
      return true;
    }
    c.silent_since ??= Date.now();
    const quiet = Date.now() - c.silent_since;
    if (c.fresh && c.pid === null && quiet < FRESH) {
      return !fs.existsSync(path.join(c.dir, "end.json")) || keeper_left(c.dir);
    }
    if (quiet > SILENT) {
      kill(unit_of(c));
      return false;
    }
    return active(unit_of(c));
  }

  function gone(id: string): void {
    const c = ALL.get(id);
    if (c === undefined) {
      return;
    }
    if (c.end !== null) {
      over(c, c.end);
      return;
    }
    const { since, group } = c.record;
    const left = shell_ended(c);
    const restart = since < Date.now() - os.uptime() * 1000;
    if (restart && c.record.stays === true && c.stopped_by === null && !fs.existsSync(path.join(c.dir, "end.json")) && again(c.record, c.dir)) {
      return;
    }
    const how = how_of(c, restart || (c.record.stays !== true && going_down()));
    const told = settle(c.dir, { since: c.began ?? since, at: Date.now(), how, ...(c.waits ? { unstarted: true } : {}) });
    if (group?.cgroup !== undefined) {
      cgroup_remove(group.cgroup);
    }
    if (c.record.stays === true && told.how.$ === "cut") {
      const revives = path.join(c.dir, REVIVES);
      fs.writeFileSync(revives, "");
      setTimeout(() => fs.rmSync(revives, { force: true }), GOING_DOWN).unref();
    }
    ended(c, left ? { ...told, at: Date.now(), how: c.stopped_by === null ? told.how : how } : told);
  }

  function over(c: Kept, { how, ...end }: End): void {
    c.left = false;
    fs.rmSync(sock_of(c.dir), { force: true });
    const by = how.$ === "stopped" ? null : c.stopped_by;
    if (by !== null) {
      c.end = { ...end, at: Date.now(), how: { $: "stopped", by } };
      write_whole(path.join(c.dir, "end.json"), JSON.stringify(c.end) + "\n", 0o600);
    }
    hooks.left_gone?.(shown(c), by);
    if (c.told) {
      told(c.record.id);
    }
    changed();
  }

  // one that stays on, cut while the computer went down: this Monland, still
  // up then, took it for a command that something killed
  function revived(dir: string, tried = false): boolean {
    const cut = marked_at(dir, REVIVES);
    if (cut === null) {
      return false;
    }
    if (cut >= Date.now() - os.uptime() * 1000) {
      fs.rmSync(path.join(dir, REVIVES), { force: true });
      return false;
    }
    const record = read(path.join(dir, "command.json"), RECORD);
    try {
      return record !== null && again(record, dir);
    } catch (err) {
      if (!tried) {
        console.error("monland: the command kept in " + dir + " didn't start again yet: " + err_why(err));
      }
      setTimeout(() => revived(dir, true) || adopt(path.basename(dir)), RETRY).unref();
      return true;
    }
  }

  function again(before: Kept["record"], dir: string): boolean {
    const how = hooks.again?.(before);
    if (how === undefined) {
      return false;
    }
    const record = { ...before, since: Date.now() };
    written(dir, dir, record, how);
    [sock_of(dir), ...["end.json", "told", BEGAN, HOLDS, REVIVES].map((name) => path.join(dir, name))].forEach((file) => fs.rmSync(file, { force: true }));
    const why = started_keeper(dir, record);
    if (why !== null) {
      console.error("monland: command " + record.id + " didn't start again: " + why);
      return false;
    }
    keep(dir, record, null, true);
    LINKS.link(record.id);
    return true;
  }

  function marked_at(dir: string, mark: string): number | null {
    return fs.statSync(path.join(dir, mark), { throwIfNoEntry: false })?.mtimeMs ?? null;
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
    // its holder's end can reach it before this server's word of who stopped it
    c.end = end.how.$ === "stopped" && c.stopped_by !== null ? { ...end, how: { $: "stopped", by: c.stopped_by } } : end;
    hooks.ended(shown(c), end);
    changed();
  }

  function changed(): void {
    [...ALL.values()].flatMap((x) => [...x.waiters]).forEach((look) => look());
    hooks.changed();
  }

  function tidy(): void {
    clearTimeout(tidying ?? undefined);
    tidying = null;
    Room.tidy(DATA_DIR);
    if (limits === null) {
      return;
    }
    const { days, gb } = limits;
    const kept = [DEVICE, WITHIN].flatMap((of) => folders(of).map((name) => path.join(of, name))).flatMap((dir) => {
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

function whole_from(bytes: Buffer): number {
  const at = bytes.subarray(0, 4).findIndex((b) => (b & 0xc0) !== 0x80);
  return Math.max(0, at);
}

function whole_to(bytes: Buffer): number {
  for (let back = 1; back <= Math.min(4, bytes.length); back++) {
    const b = bytes[bytes.length - back];
    if ((b & 0xc0) !== 0x80) {
      const long = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
      return long > back ? bytes.length - back : bytes.length;
    }
  }
  return bytes.length;
}
