// Cleanup
// =======
// What finished work leaves behind, cleared as it goes stale: each hour
// the submons idle for ARCHIVE_DAYS archived (Submons.sweep), and each
// week the worktrees in the mons' scratch folders that hold nothing to
// keep and that nothing touched for WORKTREE_DAYS removed, their branches
// kept (Worktree.remove_stale).

import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { Answers } from "../../core/answers/answers.ts";
import * as config from "../../core/config/config.ts";
import { Disk } from "../../core/disk/disk.ts";
import { err_why } from "../../lib/err.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import { DeviceTools } from "../../core/devices/devices.ts";
import { Submon } from "./submon.ts";
import { Submons } from "./runs.ts";
import { Team } from "../../core/team/team.ts";
import { NOTE, Waits } from "../../core/waits/waits.ts";
import { size_show } from "../../lib/media.ts";
import { day_utc } from "../../lib/time.ts";
import { Worktree } from "../../core/workspace/workspace.ts";

type Left = { mon: MonId; key: string; line: string };

const FOLDERS = (n: number) => "Clean up " + n + " old scratch folder" + (n === 1 ? "" : "s") + "? Monland can't tell what in " + (n === 1 ? "it" : "them") + " is still needed.";

const FOLDERS_OPTIONS = ["Delete what isn't needed", "Keep"];

const ARCHIVE = "Archive";

const OPTIONS = [ARCHIVE, "Keep"];

const LINE = 300;

const LINES = 5;

const DAY = 24 * 3600e3;

const TICK = 3600e3;

const WEEK = 7 * DAY;

const SWEPT = "scratch swept";

const SWEEP_ROW = z.object({ key: z.string(), at: z.number() });

let MADE = false;

function opened() {
  const db = Disk.open();
  if (!MADE) {
    db.run("create table if not exists cleanup (key text primary key, at integer not null)");
    MADE = true;
  }
  return db;
}

export namespace Cleanup {

  export function start(): void {
    tick(Date.now());
    setInterval(() => tick(Date.now()), TICK).unref();
  }

  export function tick(now: number): void {
    try {
      Team.all().forEach((m) => answered(m.id));
      for (const r of Submons.sweep(now, config.section("cleanup").archive_days).filter((x) => fresh("submon " + x.submon))) {
        tell(r.mon, ["submon " + r.submon], { ...asked(r), to: "/m/" + r.mon + "/s/" + r.submon }, now);
      }
      const row = opened().query("select * from cleanup where key = ?").get(SWEPT);
      const swept = row === null ? null : Disk.row("cleanup", SWEEP_ROW, row);
      if (config.section("cleanup").worktree_days > 0 && (swept === null || now - swept.at >= WEEK)) {
        const left = scratch(now - config.section("cleanup").worktree_days * DAY).filter((l) => fresh(l.key));
        for (const mon of new Set(left.map((l) => l.mon))) {
          const told = fitted(left.filter((l) => l.mon === mon));
          const note = told.map((l) => l.line).join("\n");
          tell(mon, told.map((l) => l.key), { text: FOLDERS(told.length), note, options: FOLDERS_OPTIONS, to: "/waiting", say: note }, now);
        }
        opened().query("insert or replace into cleanup (key, at) values (?, ?)").run(SWEPT, now);
      }
    } catch (err) {
      console.error("monland: the cleanup failed: " + err_why(err));
    }
  }

  function fresh(key: string): boolean {
    return opened().query("select 1 from cleanup where key = ?").get(key) === null;
  }

  function tell(mon: MonId, keys: string[], item: Omit<Parameters<typeof Waits.put>[1], "key">, now: number): void {
    const db = opened();
    db.transaction(() => {
      Waits.put(mon, { key: keys[0], ...item }, now);
      keys.forEach((k) => db.query("insert or ignore into cleanup (key, at) values (?, ?)").run(k, now));
    }).immediate();
  }

  // an answer has told the mon; Archive waits for the submon to go
  function answered(mon: MonId): void {
    Answers.waiting(mon).filter((w) => w.$ === "own").filter((w) => w.sent !== undefined && w.sent.pick !== ARCHIVE).forEach((w) => Waits.done(mon, w.key));
  }

  function asked(r: { name: string; submon: SubmonId; why: string }): { text: string; note: string; options: string[] } {
    const at = Submons.at_stake(r.submon);
    const ask = "Archive submon " + r.name + "? ";
    const files = at.entries?.reduce((n, e) => n + e.files, 0) ?? 0;
    if (at.plain && at.commits === 0 && at.entries !== null && files === 0) {
      return { text: ask + "Its folder isn't in git, so archiving deletes it, though it holds no file.", note: "", options: OPTIONS };
    }
    if (at.commits === null || at.entries === null || at.commits + files === 0) {
      return { text: ask + "Monland couldn't tell what archiving it would delete.", note: clipped(r.why, NOTE), options: OPTIONS };
    }
    const commits = at.commits > 0 ? [count(at.commits, "commit")] : [];
    const held = [...commits, ...(files > 0 ? [count(files, "file") + " (" + size_show(at.entries.reduce((n, e) => n + e.bytes, 0)) + ")"] : [])].join(" and ");
    const lines = [...commits.map((c) => c + " not pushed"), ...at.entries.toSorted((a, b) => b.bytes - a.bytes).map((e) => e.path + ": " + (e.path.endsWith("/") ? count(e.files, "file") + ", " : "") + size_show(e.bytes))];
    const shown = lines.length > LINES ? [...lines.slice(0, LINES - 1), "and " + (lines.length - LINES + 1) + " more"] : lines;
    return { text: ask + "It holds " + held + " kept nowhere else.", note: shown.map((l) => clipped(l, LINE)).join("\n"), options: OPTIONS };
  }

  function count(n: number, what: string): string {
    return n + " " + what + (n === 1 ? "" : "s");
  }

  function clipped(line: string, most: number): string {
    return line.length > most ? line.slice(0, most - 1) + "…" : line;
  }

  // the first lines, each clipped to LINE, that one note has room for
  function fitted(left: Left[]): Left[] {
    let room = NOTE + 1;
    return left.map((l) => ({ ...l, line: clipped(l.line, LINE) })).filter((l) => (room -= l.line.length + 1) >= 0);
  }

  // a worktree removed; an old folder that is no worktree, to tell
  function swept(mon: MonId, c: string, before: number): Left[] {
    const git = path.join(c, ".git");
    const repo = fs.existsSync(git);
    if (repo && fs.statSync(git).isFile()) {
      Worktree.remove_stale(c, before);
      return [];
    }
    const at = fs.statSync(c).mtimeMs;
    if (at >= before || (repo && Worktree.linked(c))) {
      return [];
    }
    return [{ mon, key: "folder " + c, line: c + ": " + (repo ? "a clone, not a worktree" : "not a git worktree") + ", untouched since " + day_utc(at) }];
  }

  function scratch(before: number): Left[] {
    const owned = Submon.worktrees();
    const left = Team.all().flatMap((a) => candidates(DeviceTools.mon_dir(a.id)).filter((c) => !owned.some((w) => overlaps(w, c))).flatMap((c) => swept(a.id, c, before)));
    Submon.repos().filter((r) => fs.existsSync(r)).forEach(Worktree.prune);
    return left;
  }

  function candidates(dir: string): string[] {
    const submons_dir = path.join(dir, "submons");
    const top = [...folders(dir).filter((c) => c !== submons_dir), ...folders(submons_dir)];
    const nests = top.filter((c) => c.endsWith(".worktrees"));
    return [...top.filter((c) => !nests.includes(c)), ...nests.flatMap(folders)];
  }

  function folders(dir: string): string[] {
    return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)) : [];
  }

  function overlaps(worktree: string, c: string): boolean {
    return [worktree, worktree + ".worktrees"].some((w) => c === w || c.startsWith(w + path.sep)) || worktree.startsWith(c + path.sep);
  }

}
