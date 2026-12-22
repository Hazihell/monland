// Setup
// =====
// A mon's setup for the new worktrees of a repo, so its submons don't
// start in a bare checkout (no dependencies, no gitignored env files). Each
// mon keeps one shell command per repo (its top folder) in monhive.db,
// set with its submon tool. When one of its submons gets a new worktree
// of that repo, the setup is armed in the submon's folder; its holder,
// before the first turn, copies the repo's gitignored files that the repo's
// .worktreeinclude names (as Claude Code does), then runs the command in
// the worktree with MONHIVE_REPO (the repo's main checkout) and
// MONHIVE_WORKTREE set, for at most MINUTES. The output's last lines go into
// the submon's log; a setup that failed is told in its first message (again
// by the next holder, if one ends before the provider has that message), so
// it can fix what it needs. A mon that starts its first submon on a repo
// with no setup is told once to agree one with the user.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { Out } from "../../protocol/model.ts";
import { Disk } from "../disk/disk.ts";
import { read_json } from "../write/write.ts";
import { DeviceTools } from "../devices/devices.ts";
import type { MonId } from "../../lib/ids.ts";
import type { Ev } from "../../protocol/hold.ts";
import { Worktree } from "./worktree.ts";

// what a holder runs: the repo's main checkout, the new worktree, the
// command ("": only the .worktreeinclude copy)
const ARMED = z.object({ repo: z.string(), worktree: z.string(), command: z.string() });

type Armed = z.infer<typeof ARMED>;

const FILE = "setup.json";

// what a failed setup tells the run's first message, kept till the run
// began
const FAILED = "setup-failed.txt";

const INCLUDE = ".worktreeinclude";

export const MINUTES = 10;

// how long the output's pipes may stay open after the command exits,
// held by something it left running
const DRAIN = 2000;

// the output kept, and the lines of it logged and told
const KEPT = 8000;
const LINES = 30;

const SCHEMA = "create table if not exists setups (mon text not null, repo text not null, command text not null, primary key (mon, repo))";
// the repos each mon was told to agree a setup for
const ASKED = "create table if not exists setup_told (mon text not null, repo text not null, primary key (mon, repo))";

const ROW = z.object({ mon: z.string(), repo: z.string(), command: z.string() });

let MADE = false;

export namespace Setup {

  function opened(): Database {
    const db = Disk.open();
    if (!MADE) {
      db.run(SCHEMA);
      db.run(ASKED);
      MADE = true;
    }
    return db;
  }

  // the mon's command for the repo's new worktrees; "": none
  function command(mon: MonId, repo: string): string {
    const row = opened().query("select * from setups where mon = ? and repo = ?").get(mon, repo);
    return row === null ? "" : read(row).command;
  }

  function read(x: unknown): z.infer<typeof ROW> {
    return Disk.row("setups", ROW, x);
  }

  // each of the mon's setups, as list shows them
  export function listed(mon: MonId): string[] {
    return opened().query("select * from setups where mon = ? order by repo").all(mon).map(read).map((r) => "Worktree setup for " + r.repo + ": " + r.command);
  }

  // the submon tool's setup action: repo's command
  // shown (no command given), set, or cleared (an empty one)
  export function tool(mon: MonId, args: { repo?: string; command?: string }): Out {
    const given = (args.repo ?? "").trim();
    if (given === "" && args.command !== undefined) {
      return { text: "A setup is for a repo: give repo with command.", fail: true };
    }
    if (given === "") {
      const all = listed(mon);
      return { text: all.length === 0 ? "You have no worktree setups. Set one with repo and command." : all.join("\n"), fail: false };
    }
    const top = Worktree.top(DeviceTools.home(given));
    if ("why" in top) {
      return { text: top.why, fail: true };
    }
    const repo = top.dir;
    const include = fs.existsSync(path.join(repo, INCLUDE)) ? " Its " + INCLUDE + "'s gitignored files are copied in first." : "";
    if (args.command === undefined) {
      const now = command(mon, repo);
      return { text: (now === "" ? "No worktree setup for " + repo + "." : "Worktree setup for " + repo + ": " + now) + include, fail: false };
    }
    const next = args.command.trim();
    if (next === "") {
      opened().query("delete from setups where mon = ? and repo = ?").run(mon, repo);
      return { text: "Cleared the worktree setup for " + repo + "." + include, fail: false };
    }
    opened().query("insert into setups (mon, repo, command) values (?, ?, ?) on conflict (mon, repo) do update set command = excluded.command").run(mon, repo, next);
    return { text: "Set: each new worktree of " + repo + " that a submon of yours gets runs this in it before its first turn, with MONHIVE_REPO=" + repo + " and MONHIVE_WORKTREE its path, for at most " + MINUTES + " minutes: " + next + include, fail: false };
  }

  // the mon, starting a submon on repo, marked as told to agree a setup
  // for it with the user: true the first time, unless it has one
  export function mark_asked(mon: MonId, repo: string): boolean {
    return command(mon, repo) === "" && opened().query("insert into setup_told (mon, repo) values (?, ?) on conflict do nothing").run(mon, repo).changes > 0;
  }

  // a mon gone: its setups with it
  export function drop(mon: MonId): void {
    opened().query("delete from setups where mon = ?").run(mon);
    opened().query("delete from setup_told where mon = ?").run(mon);
  }

  // a new worktree of repo, made for a submon of mon's
  // whose folder is dir: its setup armed for its holder, if it has any
  export function arm(mon: MonId, { repo, worktree, dir }: { repo: string; worktree: string; dir: string }): void {
    const armed: Armed = { repo, worktree, command: command(mon, repo) };
    if (armed.command !== "" || fs.existsSync(path.join(repo, INCLUDE))) {
      fs.writeFileSync(path.join(dir, FILE), JSON.stringify(armed) + "\n", { mode: 0o600 });
    }
  }

  // in the holder, before the run's first turn: the setup armed in its
  // folder dir done, and disarmed, each step told; what the first message
  // starts with, "" for nothing (none armed, or it went well). A holder
  // that dies midway leaves it armed, so the next one runs it again; one
  // that dies after it failed, before the provider had its first message,
  // leaves the failure to tell again
  export async function run(dir: string, emit: (ev: Ev) => void): Promise<string> {
    const [armed = null] = Disk.readable([path.join(dir, FILE)], (file) => read_json(file, ARMED));
    if (armed === null) {
      return told(dir);
    }
    fs.rmSync(path.join(dir, FAILED), { force: true });
    emit({ k: "setup", ok: null, text: armed.command });
    const copy = included(armed);
    const ran = armed.command === "" ? { why: null, out: "" } : await shell(armed);
    const out = last([copy, ran.out].filter((t) => t !== "").join("\n"));
    const why = ran.why ?? (copy === "" ? null : "copying the files " + INCLUDE + " names failed");
    const note = why === null ? "" : "The setup of your worktree failed (" + why + "). Your mon sets it to run in each new worktree of " + armed.repo + (armed.command === "" ? "" : ": " + armed.command) + "\nIts last lines:\n" + (out || "(none)") + "\n\nFix what your task needs of it (dependencies, env files) before you go on.";
    if (note !== "") {
      fs.writeFileSync(path.join(dir, FAILED), note, { mode: 0o600 });
    }
    fs.rmSync(path.join(dir, FILE), { force: true });
    emit({ k: "setup", ok: why === null, text: out });
    return note;
  }

  // the run in dir began, or its model answered: its first message, with a
  // failure told, is the provider's now
  export function taken(dir: string): void {
    fs.rmSync(path.join(dir, FAILED), { force: true });
  }

  // a failure a holder before this one told, its run not begun yet
  function told(dir: string): string {
    try {
      return fs.readFileSync(path.join(dir, FAILED), "utf8");
    } catch {
      return "";
    }
  }

  // the repo's untracked, gitignored files that its .worktreeinclude
  // names, copied into the worktree unless there already; "" when all
  // went well, else what failed
  export function included({ repo, worktree }: Omit<Armed, "command">): string {
    const list = path.join(repo, INCLUDE);
    if (!fs.existsSync(list)) {
      return "";
    }
    const named = git(repo, ["ls-files", "-z", "--others", "--ignored", "--exclude-from=" + list], "");
    const ignored = named.ok && named.out !== "" ? git(repo, ["check-ignore", "-z", "--stdin"], named.out) : named;
    if (!ignored.ok) {
      return "git couldn't list the files " + INCLUDE + " names: " + ignored.out;
    }
    const failed: string[] = [];
    for (const rel of ignored.out.split("\0").filter((f) => f !== "")) {
      const to = path.join(worktree, rel);
      try {
        if (!fs.existsSync(to)) {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.cpSync(path.join(repo, rel), to, { preserveTimestamps: true });
        }
      } catch (err) {
        failed.push(rel + ": " + String(err));
      }
    }
    return failed.join("\n");
  }

  // git in dir on input; check-ignore exits 1 when it found none
  function git(dir: string, args: string[], input: string): { ok: boolean; out: string } {
    const p = Bun.spawnSync(["git", "-C", dir, ...args], { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const ok = p.exitCode === 0 || (args[0] === "check-ignore" && p.exitCode === 1);
    return { ok, out: ok ? p.stdout.toString() : p.stderr.toString().trim() };
  }

  // the command run with the user's shell in the worktree, its errors on
  // its output's one pipe so their lines keep their order, in a process
  // group of its own, killed whole when it exits or runs out of time; why:
  // how it failed, null if it didn't
  function shell(a: Armed): Promise<{ why: string | null; out: string }> {
    return new Promise((done) => {
      let out = "";
      let why: string | null = null;
      const p = spawn("/bin/sh", ["-c", "exec \"$0\" -c \"$1\" 2>&1", process.env.SHELL || "/bin/sh", a.command], { cwd: a.worktree, env: { ...process.env, MONHIVE_REPO: a.repo, MONHIVE_WORKTREE: a.worktree }, detached: true, stdio: ["ignore", "pipe", "ignore"] });
      p.stdout.on("data", (b: Buffer) => void (out = (out + b.toString("utf8")).slice(-KEPT)));
      const kill = () => {
        try {
          if (p.pid !== undefined) {
            process.kill(-p.pid, "SIGKILL");
          }
        } catch {}
      };
      const finish = () => {
        clearTimeout(timer);
        p.stdout.destroy();
        done({ why, out });
      };
      const timer = setTimeout(() => {
        why = "it was stopped after " + MINUTES + " minutes";
        kill();
      }, MINUTES * 60e3);
      p.on("error", (err) => {
        why = "it couldn't start: " + String(err);
        finish();
      });
      p.on("exit", (code, signal) => {
        clearTimeout(timer);
        why ??= code === 0 ? null : code !== null ? "it exited with " + code : "it was killed by " + String(signal);
        kill();
        setTimeout(finish, DRAIN).unref();
      });
      p.on("close", finish);
    });
  }

  // the last LINES lines of what it printed
  function last(text: string): string {
    return text.trimEnd().split("\n").slice(-LINES).join("\n");
  }

}
