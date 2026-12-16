// Cleanup
// =======
// What finished work leaves behind, cleared as it goes stale: each hour
// the subagents idle for ARCHIVE_DAYS archived (Sessions.sweep), and each
// week the worktrees in the agents' scratch folders that hold nothing to
// keep and that nothing touched for WORKTREE_DAYS removed, their branches
// kept (Worktree.retire). What it can't clear its agent is told of once, as
// waiting items on its todo list: each subagent archiving would lose work
// of in one of its own, the old folders that are no worktree in one.

import * as fs from "node:fs";
import * as path from "node:path";
import * as config from "./Config.ts";
import { err_why } from "./Err.ts";
import { Machine } from "./Machine.ts";
import { Owner } from "./Owner.ts";
import { Session } from "./Session.ts";
import { Sessions } from "./Sessions.ts";
import { Team } from "./Team.ts";
import { NOTE, Todo } from "./Todo.ts";
import { size_show } from "./View.ts";
import { Worktree } from "./Worktree.ts";

type Left = { agent: string; key: string; line: string };

const FOLDERS = (n: number) => n + " old scratch folder" + (n === 1 ? "" : "s") + " kept: only a clean worktree whose work is on a remote is removed";

const TOPIC = "Cleanup";

const OPTIONS = ["Archive", "Keep"];

const LINE = 300;

// the lines of a submon's note
const LINES = 5;

const DAY = 24 * 3600e3;

const TICK = 3600e3;

const WEEK = 7 * DAY;

const SWEPT = "scratch swept";

let MADE = false;

function opened() {
  const db = Owner.open();
  if (!MADE) {
    db.run("create table if not exists cleanup (key text primary key, at integer not null)");
    MADE = true;
  }
  return db;
}

export namespace Cleanup {

  export function start(): void {
    Cleanup.tick(Date.now());
    setInterval(() => Cleanup.tick(Date.now()), TICK).unref();
  }

  export function tick(now: number): void {
    try {
      for (const r of Sessions.sweep(now, config.ARCHIVE_DAYS).filter((x) => fresh("session " + x.session))) {
        tell(r.agent, ["session " + r.session], asked(r), now);
      }
      const swept = opened().query("select at from cleanup where key = ?").get(SWEPT) as { at: number } | null;
      if (config.WORKTREE_DAYS > 0 && (swept === null || now - swept.at >= WEEK)) {
        const left = scratch(now - config.WORKTREE_DAYS * DAY).filter((l) => fresh(l.key));
        for (const agent of new Set(left.map((l) => l.agent))) {
          const told = fitted(left.filter((l) => l.agent === agent));
          tell(agent, told.map((l) => l.key), { text: FOLDERS(told.length), note: told.map((l) => l.line).join("\n") }, now);
        }
        opened().query("insert or replace into cleanup (key, at) values (?, ?)").run(SWEPT, now);
      }
    } catch (err) {
      console.error("troop: the cleanup failed: " + err_why(err));
    }
  }

  function fresh(key: string): boolean {
    return opened().query("select 1 from cleanup where key = ?").get(key) === null;
  }

  // a waiting item on agent's list, and its keys kept so it's told once
  function tell(agent: string, keys: string[], item: { text: string; note: string; options?: string[] }, now: number): void {
    const db = opened();
    db.transaction(() => {
      if (typeof Todo.change(agent, { action: "add", items: [{ ...item, state: "waiting", topic: TOPIC }] }) !== "string") {
        keys.forEach((k) => db.query("insert or ignore into cleanup (key, at) values (?, ?)").run(k, now));
      }
    })();
  }

  // whether to archive a submon archiving would lose work of: what, and how
  // big, the biggest of it in the note
  function asked(r: { name: string; session: string; why: string }): { text: string; note: string; options: string[] } {
    const at = Sessions.at_stake(r.session);
    const ask = "Archive submon " + r.name + "? ";
    const files = at.entries?.reduce((n, e) => n + e.files, 0) ?? 0;
    if (at.plain && at.entries !== null && files === 0) {
      return { text: ask + "Its folder isn't in git, so archiving deletes it, though it holds no file.", note: "", options: OPTIONS };
    }
    if (at.commits === null || at.entries === null || at.commits + files === 0) {
      return { text: ask + "Montroop couldn't tell what archiving it would delete.", note: clipped(r.why, NOTE), options: OPTIONS };
    }
    const commits = at.commits > 0 ? [count(at.commits, "commit")] : [];
    const held = [...commits, ...(files > 0 ? [count(files, "file") + " (" + size_show(at.entries.reduce((n, e) => n + e.bytes, 0)) + ")"] : [])].join(" and ");
    const lines = [...commits.map((c) => c + " not pushed"), ...at.entries.toSorted((a, b) => b.bytes - a.bytes).map((e) => e.path + ": " + (e.path.endsWith("/") ? count(e.files, "file") + ", " : "") + size_show(e.bytes))];
    const shown = lines.length > LINES ? [...lines.slice(0, LINES - 1), "and " + (lines.length - LINES + 1) + " more"] : lines;
    return { text: ask + (at.plain ? "Its folder isn't in git, so archiving deletes its " + held + "." : "It holds " + held + " kept nowhere else."), note: shown.map((l) => clipped(l, LINE)).join("\n"), options: OPTIONS };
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

  // a worktree retired; an old folder that is no worktree, to tell
  function swept(agent: string, c: string, before: number): Left[] {
    const git = path.join(c, ".git");
    const repo = fs.existsSync(git);
    if (repo && fs.statSync(git).isFile()) {
      Worktree.retire(c, before);
      return [];
    }
    const at = fs.statSync(c).mtimeMs;
    if (at >= before || (repo && Worktree.linked(c))) {
      return [];
    }
    return [{ agent, key: "folder " + c, line: c + ": " + (repo ? "a clone, not a worktree" : "not a git worktree") + ", untouched since " + new Date(at).toISOString().slice(0, 10) }];
  }

  function scratch(before: number): Left[] {
    const owned = Session.list(null).map((s) => s.worktree);
    const left = Team.all().flatMap((a) => candidates(Machine.agent_dir(a.id)).filter((c) => !owned.some((w) => overlaps(w, c))).flatMap((c) => swept(a.id, c, before)));
    Session.repos().filter((r) => fs.existsSync(r)).forEach(Worktree.prune);
    return left;
  }

  function candidates(dir: string): string[] {
    const sessions = path.join(dir, "sessions");
    const top = [...folders(dir).filter((c) => c !== sessions), ...folders(sessions)];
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
