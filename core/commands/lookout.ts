// what runs on this computer that no command of Monland's owns, looked at
// only when asked; and the systemd-run, crontab and at that a command finds
// first, which refuse to start it

import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { read_json, write_whole } from "../write/write.ts";
import { DATA_DIR, environment, MON_MARK, REFUSING, without_refusing } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import { quoted } from "../../lib/shell.ts";
import { cgroup_dir, cgroup_pids, COMMAND_MARK, mark_of } from "../../lib/proc.ts";
import type { Outside, OutsideAsk, OutsideSaid } from "../../protocol/command.ts";

const WIN = process.platform === "win32";

// by tool, the shell lines that tell the calls which start nothing
const READS: Record<string, string> = {
  "systemd-run" : "case $1 in -h|--help|--version) reads=1;; esac",
  crontab       : "while getopts :u:T:x:lreinsc o; do case $o in l|r|T) reads=1;; esac; done",
  at            : "while getopts :q:f:u:t:o:lrdcbmMkvV o; do case $o in l|r|d|c) reads=1;; esac; done",
};

const INSTEAD = "Run the command itself instead, as a normal shell command: one that takes long becomes a background job, goes on while Monland restarts, and tells you its end. To start it at a set time or again and again, use a timer of Monland's schedule tool (without that tool, ask your mon for one).";

const FILE = path.join(DATA_DIR, "outside.json");

// at: when this computer was first looked at. What was there by then is its
// user's; mine: what ran then, and what they said is theirs since
const KEPT = z.object({ at: z.number(), mine: z.array(z.string()) });
type Kept = z.infer<typeof KEPT>;

// made: when it was put on this computer, if that is told
type Found = Outside & { made: number | null; stop: () => Promise<string | null> };

type Theirs = (id: string, made: number | null) => boolean;

const SHARED = 1500;
const PATIENT = 1000;

const LOOK = 5000;
const ENDING = 30e3;

const MONLANDS = /^monland-((serve|device|tailscale)\.service$|(hold|cmd)-)/;
// a desktop's apps, D-Bus' services, snaps, and Podman's own around its containers
const COMPUTERS = /^(app-|dbus-|snap\.|(libpod|podman|crun|buildah)-.*\.scope$|[0-9a-f]{64})/;
const COMPUTERS_DIR = /\/generator|^\/run\/systemd\/(system|user)/;
const COMPUTERS_FILE = /^\/(usr\/(?!local\/)|lib\/|nix\/|snap\/|dev\/null$)/;

const SPOOLS = ["/var/spool/cron", "/var/spool/cron/crontabs", "/var/at/tabs"];

export namespace Lookout {

  let last: { at: number; got: Promise<Outside[]> } | null = null;
  let known: Outside[] = [];

  export function boot(): void {
    first_look().catch((err: unknown) => console.error("monland: " + err_why(err)));
  }

  // till it's kept, nothing is listed
  async function first_look(): Promise<void> {
    if (read_json(FILE, KEPT) === null) {
      const at = Date.now();
      const all = await look(() => false);
      fs.existsSync(FILE) || write({ at, mine: all.map((f) => f.id) });
    }
  }

  export async function answer(ask: OutsideAsk): Promise<OutsideSaid> {
    let why: string | null = null;
    try {
      why = ask.$ === "stop" ? await stop(ask.id) : ask.$ === "mine" ? mine(ask.id) : null;
    } catch (err) {
      why = err_why(err);
    }
    if (ask.$ !== "list") {
      last = null;
    }
    return { rows: await listed(), why };
  }

  async function listed(): Promise<Outside[]> {
    if (last === null || Date.now() - last.at > SHARED) {
      const now = last = { at: Infinity, got: Promise.resolve(known) };
      now.got = look(theirs()).then((all) => (known = all.map(({ id, kind, name, since }) => ({ id, kind, name, since })))).catch((err: unknown) => {
        console.error("monland: " + err_why(err));
        return [];
      }).finally(() => (now.at = Date.now()));
    }
    // (Docker may take long to answer)
    return await Promise.race([last.got, Bun.sleep(PATIENT).then(() => known)]);
  }

  // looked at again, so only what is outside now is ever stopped
  async function stop(id: string): Promise<string | null> {
    const its = (await look(theirs())).find((f) => f.id === id);
    return its === undefined ? "It no longer runs." : await its.stop();
  }

  function mine(id: string): null {
    const kept = read_json(FILE, KEPT) ?? { at: Date.now(), mine: [] };
    known = known.filter((f) => f.id !== id);
    write({ ...kept, mine: [...new Set([...kept.mine, id])] });
    return null;
  }

  function theirs(): Theirs {
    const kept = read_json(FILE, KEPT);
    const ids = new Set(kept?.mine);
    return (id, made) => kept === null || ids.has(id) || (made !== null && made < kept.at);
  }

  function write(kept: Kept): void {
    write_whole(FILE, JSON.stringify(kept) + "\n");
  }

  async function look(is_theirs: Theirs): Promise<Found[]> {
    const all = await Promise.all([units("user", is_theirs), units("system", is_theirs), cron(), at_jobs(), containers("docker"), containers("podman")]);
    const by_id = new Map(all.flat().map((f) => [f.id, f]));
    return [...by_id.values()].filter((f) => !is_theirs(f.id, f.made)).sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  }

}

// env, with the refusing tools first in its PATH
export function refusing(env: Record<string, string | undefined>): Record<string, string | undefined> {
  if (WIN || env.PATH === undefined) {
    return env;
  }
  const dir = path.join(DATA_DIR, REFUSING);
  for (const [tool, reads] of Object.entries(READS)) {
    const [file, text] = [path.join(dir, tool), refusal(tool, reads)];
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      write_whole(file, text, 0o700);
    }
  }
  return { ...env, PATH: dir + path.delimiter + without_refusing(env.PATH) };
}

function refusal(tool: string, reads: string): string {
  return [
    "#!/bin/sh",
    reads,
    "if [ -z \"$reads\" ]; then",
    "  echo " + quoted("Refused, nothing was started: what " + tool + " starts runs outside Monland, where no one sees it. " + INSTEAD) + " >&2",
    "  exit 1",
    "fi",
    "dirs=$PATH:",
    "while [ -n \"$dirs\" ]; do",
    "  dir=${dirs%%:*}",
    "  dirs=${dirs#*:}",
    "  case $dir in */" + REFUSING + ") continue;; esac",
    "  [ -x \"$dir/" + tool + "\" ] && exec \"$dir/" + tool + "\" \"$@\"",
    "done",
    "echo '" + tool + ": not found' >&2",
    "exit 127",
    "",
  ].join("\n");
}

type Said = { ok: boolean; out: string; err: string };

// null: this computer has no such program
async function said(cmd: string[], ms = LOOK, input?: string): Promise<Said | null> {
  try {
    const proc = Bun.spawn(cmd, { env: { ...environment(), LC_ALL: "C" }, stdin: input === undefined ? "ignore" : Buffer.from(input), stdout: "pipe", stderr: "pipe", timeout: ms, windowsHide: true });
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    return { ok: code === 0, out, err: err.trim() };
  } catch {
    return null;
  }
}

// null: done, else why not
async function done(cmd: string[], input?: string): Promise<string | null> {
  const got = await said(cmd, ENDING, input);
  return got?.ok === true ? null : got === null ? cmd[0] + " isn't here." : got.err || "It hasn't ended after " + ENDING / 1000 + " s.";
}

type Scope = "user" | "system";

type Unit = Record<"Id" | "ActiveState" | "SubState" | "UnitFileState" | "TriggeredBy" | "FragmentPath" | "ControlGroup" | "InactiveExitTimestamp", string>;

const ASKED = "Id,ActiveState,SubState,UnitFileState,TriggeredBy,FragmentPath,ControlGroup,InactiveExitTimestamp";

const DIRS = new Map<Scope, string[]>();

async function unit_dirs(scope: Scope): Promise<string[]> {
  const known = DIRS.get(scope);
  if (known !== undefined) {
    return known;
  }
  const got = await said(["systemctl", "--" + scope, "show", "-p", "UnitPath", "--value"]);
  const dirs = (got?.out ?? "").split(/\s+/).filter((dir) => dir !== "" && !COMPUTERS_DIR.test(dir) && !COMPUTERS_FILE.test(dir));
  if (got?.ok === true) {
    DIRS.set(scope, dirs);
  }
  return dirs;
}

// by name, when each unit's file that is not the computer's own came
function unit_files(dir: string): Array<[string, number]> {
  try {
    return fs.readdirSync(dir).filter((name) => /\.(service|timer|scope)$/.test(name) && !MONLANDS.test(name) && !COMPUTERS.test(name)).flatMap((name): Array<[string, number]> => {
      const file = path.join(dir, name);
      return COMPUTERS_FILE.test(fs.realpathSync(file)) ? [] : [[name, fs.lstatSync(file).ctimeMs]];
    });
  } catch {
    return [];
  }
}

async function units(scope: Scope, is_theirs: Theirs): Promise<Found[]> {
  const files = new Map((await unit_dirs(scope)).flatMap(unit_files));
  const id = (name: string) => scope + " " + name;
  const made = (name: string) => files.get(name) ?? files.get(name.replace(/@.*\./, "@.")) ?? null;
  const theirs = (name: string) => is_theirs(id(name), made(name));
  const names = [...files.keys()].filter((name) => !theirs(name)).map((name) => name.replace("@.", "@*."));
  if (names.length === 0) {
    return [];
  }
  const got = await said(["env", "TZ=UTC", "systemctl", "--" + scope, "show", "-p", ASKED, "--", ...names]);
  const own = own_cgroup();
  const all = (got?.out ?? "").split("\n\n").map(unit_of).filter((u) => runs(u) && !own.includes("/" + u.Id) && (!u.Id.endsWith(".scope") || of_a_command(u)));
  const timers = (u: Unit) => u.TriggeredBy.split(" ").filter((name) => files.has(name));
  // a timer stands for the service it starts
  const alone = all.filter((u) => !timers(u).some((name) => theirs(name) || all.some((t) => t.Id === name)));
  return alone.map((u) => ({
    id    : id(u.Id),
    kind  : u.Id.endsWith(".timer") ? "timer" : "service",
    name  : u.Id,
    since : Date.parse(u.InactiveExitTimestamp.replace(/^\w+ /, "")) || null,
    made  : made(u.Id),
    stop  : () => stop_unit(scope, u, all.filter((x) => timers(x).includes(u.Id)).map((x) => x.Id)),
  }));
}

function unit_of(text: string): Unit {
  const told = Object.fromEntries(text.trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  return { Id: "", ActiveState: "", SubState: "", UnitFileState: "", TriggeredBy: "", FragmentPath: "", ControlGroup: "", InactiveExitTimestamp: "", ...told };
}

function runs({ ActiveState, SubState }: Unit): boolean {
  return ["active", "activating", "reloading"].includes(ActiveState) && !["exited", "elapsed"].includes(SubState);
}

function own_cgroup(): string {
  try {
    return fs.readFileSync("/proc/self/cgroup", "utf8");
  } catch {
    return "";
  }
}

// a desktop makes a scope for each app and terminal: only one with a command's
// process in it got out of Monland
function of_a_command({ ControlGroup }: Unit): boolean {
  const dir = cgroup_dir(ControlGroup);
  return dir !== null && cgroup_pids(dir).some((pid) => mark_of(pid, MON_MARK) !== null || mark_of(pid, COMMAND_MARK) !== null);
}

// (without ignore-requirements, what needs it would be stopped with it)
async function stop_unit(scope: Scope, { Id, UnitFileState, FragmentPath }: Unit, started: string[]): Promise<string | null> {
  const sudo = scope === "system" && process.getuid?.() !== 0;
  const ctl = [...(sudo ? ["sudo", "-n"] : []), "systemctl", "--" + scope];
  const why = await done([...ctl, "stop", "--job-mode=ignore-requirements", "--", Id, ...started]);
  if (why !== null) {
    return why + (sudo ? " It is the whole computer's: in a terminal, sudo systemctl stop " + Id : "");
  }
  if (!UnitFileState.startsWith("enabled")) {
    return null;
  }
  // disabling it would disable those too
  if (/^\s*Also\s*=/m.test(fs.readFileSync(FragmentPath, "utf8"))) {
    return "It ended, but starts again with the computer: its file names others to disable with it (Also=).";
  }
  return await done([...ctl, "disable", "--quiet", "--", Id]);
}

let crontab: { spool: string; lines: string[] } | null = null;

// (cron logs every read of a crontab, so it's read only once it changed)
async function cron(): Promise<Found[]> {
  const spool = SPOOLS.map((dir) => fs.statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? "").join(" ").trim();
  if (spool === "" || spool !== crontab?.spool) {
    const got = await said(["crontab", "-l"]);
    crontab = { spool, lines: got?.ok === true ? got.out.split("\n").filter((line) => /^\s*[\d*@]/.test(line)) : [] };
  }
  return crontab.lines.map((line) => ({ id: "cron " + line, kind: "cron", name: line.trim(), since: null, made: null, stop: () => stop_line(line) }));
}

async function stop_line(line: string): Promise<string | null> {
  const got = await said(["crontab", "-l"]);
  if (got?.ok !== true) {
    return got?.err ?? "crontab isn't here.";
  }
  const day = new Date().toLocaleDateString("sv-SE");
  return await done(["crontab", "-"], got.out.split("\n").map((x) => (x === line ? "# stopped in Monland " + day + ": " + x : x)).join("\n"));
}

async function at_jobs(): Promise<Found[]> {
  const got = await said(["atq"]);
  // (one in the queue = runs already, which atrm doesn't end)
  const jobs = [...(got?.out ?? "").matchAll(/^(\d+)\t(.+):\d\d \d{4} [^=\s] \S+$/gm)];
  return await Promise.all(jobs.map(async ([, n, when]): Promise<Found> => {
    const text = (await said(["at", "-c", n]))?.out ?? "";
    const command = text.split(/^\}$/m).at(-1)?.split("\n").filter((line) => line !== "" && !line.includes("DELIMITER")).join("; ") ?? "";
    return { id: "at " + n, kind: "at", name: (command || "at job " + n) + ", " + when, since: null, made: null, stop: () => done(["atrm", n]) };
  }));
}

async function containers(program: "docker" | "podman"): Promise<Found[]> {
  const got = await said([program, "ps", "--no-trunc", "--format", "{{.ID}}\t{{.Names}}\t{{.CreatedAt}}"]);
  const rows = got?.ok === true ? got.out.trim().split("\n").map((line) => line.split("\t")).filter((row) => row.length === 3) : [];
  return rows.map(([container, name, created]) => {
    const [, day, time, zone] = /^(\S+) ([\d:]+)\S* ([+-]\d{4})/.exec(created) ?? [];
    const since = Date.parse(day + "T" + time + zone) || null;
    return { id: "container " + name, kind: "container", name, since, made: since, stop: () => done([program, "stop", container]) };
  });
}
