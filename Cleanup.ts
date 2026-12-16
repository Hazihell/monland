// Cleanup
// =======
// What finished work leaves behind, cleared as it goes stale: each hour
// the subagents idle for ARCHIVE_DAYS archived (Sessions.sweep), and each
// week the worktrees in the agents' scratch folders that hold nothing to
// keep and that nothing touched for WORKTREE_DAYS removed, their branches
// kept (Worktree.retire). What it can't clear (a subagent archiving would
// lose work of, an old folder that is no worktree) its agent is told of
// once, as a waiting item on its todo list.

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
import { Worktree } from "./Worktree.ts";

// what an agent is told of once: key, what it's known by ("session <id>",
// "folder <path>"); line, its line in the item's note
type Left = { agent: string; key: string; line: string };

// each kind's item, of how many it names
const KINDS = {
  submons : (n: number) => n + " finished submon" + (n === 1 ? "" : "s") + " not archived: archiving would delete work kept nowhere else",
  folders : (n: number) => n + " old scratch folder" + (n === 1 ? "" : "s") + " kept: only a clean worktree whose work is on a remote is removed",
};

const TOPIC = "Cleanup";

const LINE = 300;

const DAY = 24 * 3600e3;

const TICK = 3600e3;

const WEEK = 7 * DAY;

// the key of when the scratch folders were last swept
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
      tell("submons", Sessions.sweep(now, config.ARCHIVE_DAYS).map((r) => ({ agent: r.agent, key: "session " + r.session, line: r.name + ": " + r.why })), now);
      const swept = opened().query("select at from cleanup where key = ?").get(SWEPT) as { at: number } | null;
      if (config.WORKTREE_DAYS > 0 && (swept === null || now - swept.at >= WEEK)) {
        tell("folders", scratch(now - config.WORKTREE_DAYS * DAY), now);
        opened().query("insert or replace into cleanup (key, at) values (?, ?)").run(SWEPT, now);
      }
    } catch (err) {
      console.error("troop: the cleanup failed: " + err_why(err));
    }
  }

  // one waiting item per agent of what it wasn't told of yet, as many as
  // its note has room for, each kept as told with it; none while its
  // list refuses it (full), to try again
  function tell(kind: keyof typeof KINDS, left: Left[], now: number): void {
    const db = opened();
    const fresh = left.filter((l) => db.query("select 1 from cleanup where key = ?").get(l.key) === null);
    for (const agent of new Set(fresh.map((l) => l.agent))) {
      let room = NOTE + 1;
      const told = fresh.filter((l) => l.agent === agent).map((l) => ({ ...l, line: l.line.length > LINE ? l.line.slice(0, LINE - 1) + "…" : l.line })).filter((l) => {
        room -= l.line.length + 1;
        return room >= 0;
      });
      db.transaction(() => {
        const item = { text: KINDS[kind](told.length), state: "waiting", topic: TOPIC, note: told.map((l) => l.line).join("\n") };
        if (typeof Todo.change(agent, { action: "add", items: [item] }) !== "string") {
          told.forEach((l) => db.query("insert or ignore into cleanup (key, at) values (?, ?)").run(l.key, now));
        }
      })();
    }
  }

  // each agent's scratch folder swept: its worktrees that hold nothing to
  // keep and nothing touched since before removed, and what's no worktree,
  // untouched since then and with no worktree of its own, left to tell;
  // what a subagent works in is left alone. The subagents' repos forget
  // the worktrees whose folders are gone
  function scratch(before: number): Left[] {
    const owned = Session.list(null).map((s) => s.worktree);
    const left = Team.all().flatMap((a) => candidates(Machine.agent_dir(a.id)).filter((c) => !owned.some((w) => mine(w, c))).flatMap((c): Left[] => {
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
      return [{ agent: a.id, key: "folder " + c, line: c + ": " + (repo ? "a clone, not a worktree" : "no git repository") + ", untouched since " + new Date(at).toISOString().slice(0, 10) }];
    }));
    Session.repos().filter((r) => fs.existsSync(r)).forEach(Worktree.prune);
    return left;
  }

  // the folders an agent's scratch folder holds, those of its sessions
  // folder and of each worktree's nest among them
  function candidates(dir: string): string[] {
    const sessions = path.join(dir, "sessions");
    const top = [...folders(dir).filter((c) => c !== sessions), ...folders(sessions)];
    const nests = top.filter((c) => c.endsWith(".worktrees"));
    return [...top.filter((c) => !nests.includes(c)), ...nests.flatMap(folders)];
  }

  function folders(dir: string): string[] {
    return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)) : [];
  }

  // whether a subagent's worktree is c, or in c, or c is in it or its nest
  function mine(worktree: string, c: string): boolean {
    return [worktree, worktree + ".worktrees"].some((w) => c === w || c.startsWith(w + path.sep)) || worktree.startsWith(c + path.sep);
  }

}
