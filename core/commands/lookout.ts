import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { read_json, write_whole } from "../write/write.ts";
import { DATA_DIR, environment, MON_MARK, REFUSING_DIR, stop_refusing } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import { quoted } from "../../lib/shell.ts";
import { cgroup_dir, cgroup_pids, COMMAND_MARK, mark_of, running_pids, words_of } from "../../lib/proc.ts";
import type { Outside, OutsideAsk, OutsideSaid } from "../../protocol/command.ts";

const WIN = process.platform === "win32";

const READS: Record<string, string> = {
  "systemd-run" : "for a; do case $a in -h|--help|--version) reads=1;; --user|--system) ;; *) break;; esac; done",
  crontab       : "while getopts :u:T:x:lreinscVh o; do case $o in l|r|T|V|h|n) reads=1;; c) [ $# -gt 1 ] || reads=1;; esac; done",
  at            : "while getopts :q:f:u:t:o:lrdcbmMkvVh o; do case $o in l|r|d|c|V|h) reads=1;; esac; done",
  batch         : "case $1 in -V) reads=1;; esac",
};

const INSTEAD = "Run the command itself instead, as a normal shell command: one that takes long becomes a background job, goes on while Monland restarts, and tells you its end. To start it at a set time or again and again, use a timer of Monland's schedule tool (without that tool, ask your mon for one).";

const FILE = path.join(DATA_DIR, "outside.json");

const TEXTS = z.record(z.string(), z.string()).optional();
const KEPT = z.object({ first_look: z.number(), mine: z.array(z.string()), roots: z.boolean(), units: z.object({ user: TEXTS, system: TEXTS }).optional() });
type Kept = z.infer<typeof KEPT>;

type Found = Outside & { installed: number | null; file?: UnitFile; stop: () => Promise<string | null> };

type Theirs = { is: (id: string, installed: number | null, file?: UnitFile) => boolean; changed: (file?: UnitFile) => boolean };

const NOTHING: Theirs = { is: () => false, changed: () => false };

const GONE = "It no longer runs.";

const SHARED = 1500;
const LONGEST_WAIT = 1000;

const LOOK = 5000;
const ENDING = 30e3;
const KILLED = 500;

const MONLANDS = /^monland-((serve|device|tailscale)\.service$|(hold|cmd)-)/;
// (a unit named after a container is Podman's check of its health)
const COMPUTERS = /^(app-.*@|dbus-|netplan-|session-.*\.scope$|snap\.|(libpod|podman|crun|buildah)-.*\.scope$|[0-9a-f]{64})/;
const COMPUTERS_DIR = /\/generator/;
const TILL_RESTART = /^\/run\/systemd\/(system|user)\//;
const COMPUTERS_FILE = /^\/(usr\/(?!local\/)|lib\/|nix\/|snap\/|dev\/null$)/;

// (a command makes these anew each time, so they have no text to change)
const TRANSIENT = /\/systemd\/transient\//;

const UNIT_FILE = /^[\w:.\\@-]+\.(service|timer|scope|path|socket)$/;

const CRON_SPOOLS = ["/var/spool/cron", "/var/spool/cron/crontabs", "/var/at/tabs"];
const AT_SPOOLS = ["/var/spool/at", "/var/spool/cron/atjobs", "/var/at/jobs"];
const READ_AGAIN = 10e3;

const CRON_FILE = "/etc/crontab";
const CRON_DIR = "/etc/cron.d";
const CRON_SCRIPTS = ["hourly", "daily", "weekly", "monthly"].map((every) => "/etc/cron." + every);
const CRON_NAME = fs.existsSync("/etc/debian_version") ? /^[\w-]+$/ : /^[^.#].*(?<!~|\.rpm(save|orig|new))$/;
const OWNERS = [["dpkg-query", "-S"], ["rpm", "-qf", "--qf", "[%{FILENAMES}\n]"], ["pacman", "-Qo"]];

export namespace Lookout {

  let last: { at: number; got: Promise<Outside[]> } | null = null;
  let known: Outside[] = [];

  export function boot(): void {
    first_look().catch((err: unknown) => console.error("monland: " + err_why(err)));
  }

  async function first_look(): Promise<void> {
    if (read_json(FILE, KEPT) === null) {
      const at = Date.now();
      const [all, roots] = await Promise.all([look(NOTHING), roots_crontab()]);
      fs.existsSync(FILE) || write({ first_look: at, mine: all.map((f) => f.id), roots: roots !== null });
    }
    const before = read_json(FILE, KEPT)?.units;
    const unread = SCOPES.filter((scope) => before?.[scope] === undefined);
    const files = await Promise.all(unread.map(unit_files));
    const unseen = before === undefined ? [...await cron_scripts(), ...roots_containers()] : [];
    const kept = read_json(FILE, KEPT);
    if (kept !== null && (before === undefined || files.some((all) => all !== null))) {
      const old = files.flatMap((all) => all ?? []).filter((f) => f.at < kept.first_look || TILL_RESTART.test(f.file));
      const units = Object.fromEntries(unread.flatMap((scope, i) => (files[i] === null ? [] : [[scope, texts(files[i])]])));
      write({ ...kept, mine: [...new Set([...kept.mine, ...[...old, ...unseen].map((f) => f.id)])], units: { ...kept.units, ...units } });
    }
  }

  async function outside(): Promise<Found[]> {
    await first_look();
    if (read_json(FILE, KEPT)?.roots === false) {
      const roots = await roots_crontab();
      const kept = read_json(FILE, KEPT);
      if (roots !== null && kept !== null) {
        write({ ...kept, mine: [...new Set([...kept.mine, ...roots.map((f) => f.id)])], roots: true });
      }
    }
    return await look(theirs());
  }

  export async function answer(ask: OutsideAsk): Promise<OutsideSaid> {
    let why: string | null = null;
    try {
      why = ask.$ === "stop" ? await stop(ask.id) : ask.$ === "mine" ? await mine(ask.id) : null;
    } catch (err) {
      why = err_why(err);
    }
    if (ask.$ !== "list") {
      last = null;
      READ.clear();
    }
    return { rows: await listed(), why };
  }

  async function listed(): Promise<Outside[]> {
    if (last === null || Date.now() - last.at > SHARED) {
      const now = last = { at: Infinity, got: Promise.resolve(known) };
      now.got = outside().then((all) => (known = all.map(({ id, kind, name, since }) => ({ id, kind, name, since })))).catch((err: unknown) => {
        console.error("monland: " + err_why(err));
        return [];
      }).finally(() => (now.at = Date.now()));
    }
    return await Promise.race([last.got, Bun.sleep(LONGEST_WAIT).then(() => known)]);
  }

  async function stop(id: string): Promise<string | null> {
    READ.clear();
    const its = (await outside()).find((f) => f.id === id);
    return its === undefined ? GONE : await its.stop();
  }

  async function mine(id: string): Promise<null> {
    const scope = SCOPES.find((x) => id.startsWith(x + " "));
    const files = scope === undefined ? null : await unit_files(scope);
    const kept = read_json(FILE, KEPT) ?? { first_look: Date.now(), mine: [], roots: false };
    const changes = scope === undefined || files === null || kept.units?.[scope] === undefined ? {} : { [scope]: { ...kept.units[scope], ...texts(files.filter((f) => stem_of(f.name) === stem_of(id.split(" ")[1]))) } };
    known = known.filter((f) => f.id !== id);
    write({ ...kept, mine: [...new Set([...kept.mine, id])], units: kept.units && { ...kept.units, ...changes } });
    return null;
  }

  function theirs(): Theirs {
    const kept = read_json(FILE, KEPT);
    const ids = new Set(kept?.mine);
    const changed = (file?: UnitFile) => file !== undefined && ![undefined, file.text].includes(kept?.units?.[file.scope]?.[file.name]);
    return { changed, is: (id, installed, file) => kept === null || (!changed(file) && (ids.has(id) || (installed !== null && installed < kept.first_look))) };
  }

  function texts(files: UnitFile[]): Record<string, string> {
    return Object.fromEntries(files.map((f) => [f.name, f.text]));
  }

  function write(kept: Kept): void {
    write_whole(FILE, JSON.stringify(kept) + "\n");
  }

  async function look(is_theirs: Theirs): Promise<Found[]> {
    const all = await Promise.all([units("user", is_theirs), units("system", is_theirs), own_crontab(), roots_crontab(), cron_files(), cron_scripts(), at_jobs(), containers()]);
    const by_id = new Map([...all, roots_containers()].flatMap((rows) => rows ?? []).map((f) => [f.id, f]));
    return [...by_id.values()].filter((f) => !is_theirs.is(f.id, f.installed, f.file)).sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  }

}

export function refusing(env: Record<string, string | undefined>): Record<string, string | undefined> {
  if (WIN || env.PATH === undefined) {
    return env;
  }
  const own = { ...env };
  stop_refusing(own);
  const texts = { ...Object.fromEntries(Object.entries(READS).map(([tool, reads]) => [tool, refusal(tool, started(tool, reads), OWN)])), sudo: refusal("sudo", SUDO, "") };
  const here = Object.entries(texts).filter(([tool]) => Bun.which(tool, { PATH: own.PATH }) !== null);
  if (here.length === 0) {
    return own;
  }
  // (a folder for each set of tools: commands with another PATH use theirs meanwhile)
  const dir = path.join(DATA_DIR, REFUSING_DIR, here.map(([tool]) => tool).join("+"));
  here.forEach(([tool, text]) => write_changed(path.join(dir, tool), text, 0o700));
  const login = path.join(dir, ".login");
  write_changed(login, after_profile(quoted(dir)), 0o600);
  // (bash expands what BASH_ENV holds. Another user, or a snap's bash, may not open the file)
  const file = quoted(login);
  return { ...own, PATH: dir + path.delimiter + own.PATH, BASH_ENV: own.BASH_ENV || "$({ : < " + file + " && echo " + file + " || :; } 2>&-)" };
}

// a login shell's profile may set PATH anew, and bash reads this after it;
// 2>/dev/null: bash -x doesn't print it
function after_profile(dir: string): string {
  return "{ if shopt -q login_shell; then case :$PATH: in *:" + dir + ":*) ;; *) PATH=" + dir + ":$PATH;; esac; fi; } 2>/dev/null\n";
}

function write_changed(file: string, text: string, mode: number): void {
  if (tried(() => fs.readFileSync(file, "utf8")) !== text) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    write_whole(file, text, mode);
  }
}

function started(tool: string, reads: string): string {
  return "reads=; OPTIND=1; " + reads + "; [ -n \"$reads\" ] || started=" + tool;
}

const SUDO = [
  "while getopts :C:D:g:p:R:r:T:t:U:u:ABbEeHhiKklNnPSsVv-: o; do",
  "    case $o:$OPTARG in",
  "      [elV]:*|-:edit|-:list|-:version) return;;",
  "      -:user|-:group|-:chdir|-:chroot|-:prompt|-:role|-:type|-:other-user|-:close-from|-:command-timeout|-:host)",
  "        [ $# -ge $OPTIND ] || return",
  "        shift $OPTIND; OPTIND=1;;",
  "    esac",
  "  done",
  "  shift $((OPTIND - 1))",
  "  while :; do case $1 in *=*) shift;; *) break;; esac; done",
  "  case $1 in",
  ...Object.entries(READS).map(([tool, reads]) => "    " + tool + ") shift; " + started(tool, reads) + ";;"),
  "  esac",
].join("\n");

// (a program of the user's own that has the tool's name)
const OWN = "case $real in " + quoted(os.homedir()) + "/*|/usr/local/*) started=;; esac";

function refusal(tool: string, look: string, own: string): string {
  return [
    "#!/bin/sh",
    "started=",
    "look() {",
    "  " + look,
    "}",
    "look \"$@\"",
    "real=",
    "dirs=$PATH:",
    "while [ -z \"$real\" ] && [ -n \"$dirs\" ]; do",
    "  dir=${dirs%%:*}",
    "  dirs=${dirs#*:}",
    "  case $dir in */" + REFUSING_DIR + "/*) continue;; esac",
    "  [ -f \"$dir/" + tool + "\" ] && [ -x \"$dir/" + tool + "\" ] && real=$dir/" + tool,
    "done",
    "if [ -z \"$real\" ]; then",
    "  echo '" + tool + ": not found' >&2",
    "  exit 127",
    "fi",
    own,
    "if [ -n \"$started\" ]; then",
    "  echo \"Refused, nothing was started: what $started starts runs outside Monland, where no one sees it. \"" + quoted(INSTEAD) + " >&2",
    "  exit 1",
    "fi",
    "exec \"$real\" \"$@\"",
    "",
  ].join("\n");
}

type Said = { ok: boolean; out: string; bytes: string; err: string };

async function said(cmd: string[], ms = LOOK, input?: string): Promise<Said> {
  try {
    const proc = Bun.spawn(cmd, { env: { ...environment(), LC_ALL: "C" }, stdin: input === undefined ? "ignore" : Buffer.from(input, "latin1"), stdout: "pipe", stderr: "pipe", timeout: ms, windowsHide: true });
    const late = "It hasn't ended after " + ms / 1000 + " s.";
    // (a sudo that hangs is root's, so it can't be killed)
    const got = await Promise.race([Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited]), Bun.sleep(ms + KILLED)]);
    if (got === undefined) {
      proc.unref();
      return { ok: false, out: "", bytes: "", err: late };
    }
    const [out, err, code] = got;
    const why = proc.signalCode !== null ? late : cmd[0] + " failed (" + code + ").";
    return { ok: code === 0, out: Buffer.from(out).toString("utf8"), bytes: Buffer.from(out).toString("latin1"), err: err.trim() || why };
  } catch {
    return { ok: false, out: "", bytes: "", err: cmd[0] + " isn't here." };
  }
}

async function done(cmd: string[], input?: string): Promise<string | null> {
  const got = await said(cmd, ENDING, input);
  return got.ok ? null : got.err;
}

function shown(bytes: string): string {
  return Buffer.from(bytes, "latin1").toString("utf8");
}

const as_root = () => (process.getuid?.() === 0 ? [] : ["sudo", "-n"]);

const SCOPES = ["user", "system"] as const;
type Scope = typeof SCOPES[number];

type Unit = Record<"Id" | "Names" | "ActiveState" | "SubState" | "UnitFileState" | "TriggeredBy" | "FragmentPath" | "DropInPaths" | "ControlGroup" | "InactiveExitTimestamp", string>;

const ASKED = "Id,Names,ActiveState,SubState,UnitFileState,TriggeredBy,FragmentPath,DropInPaths,ControlGroup,InactiveExitTimestamp";

const DIRS = new Map<Scope, string[]>();

// null: systemd is here but didn't say
async function unit_dirs(scope: Scope): Promise<string[] | null> {
  const known = DIRS.get(scope);
  if (known !== undefined) {
    return known;
  }
  const got = await said(["systemctl", "--" + scope, "show", "-p", "UnitPath", "--value"]);
  const dirs = words(got.out).filter((dir) => !COMPUTERS_DIR.test(dir) && !COMPUTERS_FILE.test(dir));
  if (got.ok) {
    DIRS.set(scope, dirs);
  }
  return got.ok || Bun.which("systemctl", { PATH: environment().PATH ?? "" }) === null ? dirs : null;
}

type UnitFile = { id: string; scope: Scope; name: string; file: string; at: number; text: string };

async function unit_files(scope: Scope): Promise<UnitFile[] | null> {
  const dirs = await unit_dirs(scope);
  const all = dirs?.flatMap((dir) => (tried(() => fs.readdirSync(dir)) ?? []).filter((name) => UNIT_FILE.test(name) && !not_outside(name)).flatMap((name): UnitFile[] => {
    const file = path.join(dir, name);
    const at = tried(() => COMPUTERS_FILE.test(fs.realpathSync(file)) ? null : fs.lstatSync(file).ctimeMs);
    return at === null ? [] : [{ id: unit_id(scope, name, at), scope, name, file, at, text: TRANSIENT.test(file) ? "" : text_of_unit(file, dirs) }];
  }));
  // (the first folder's is the one that counts)
  return all === undefined ? null : [...new Map(all.reverse().map((f) => [f.name, f])).values()];
}

function text_of_unit(file: string, dirs: string[]): string {
  const added = dirs.map((dir) => path.join(dir, path.basename(file) + ".d")).flatMap((dir) => (tried(() => fs.readdirSync(dir)) ?? []).filter((name) => name.endsWith(".conf")).sort().map((name) => path.join(dir, name)));
  return hash_of([file, ...added]);
}

function hash_of(files: string[]): string {
  return Bun.hash(files.map((file) => tried(() => fs.readFileSync(file, "latin1")) ?? tried(() => String(fs.statSync(file).ctimeMs)) ?? "").join("\0")).toString(36);
}

const template_of = (name: string) => name.replace(/@.*\./, "@.");

// (a timer and the service it starts have one)
const stem_of = (name: string) => template_of(name).replace(/\.\w+$/, "");

function not_outside(name: string): boolean {
  return MONLANDS.test(name) || COMPUTERS.test(name);
}

function tried<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

// (systemd-run counts its names from 1 again at each start of the computer)
function unit_id(scope: Scope, name: string, at: number | null): string {
  return scope + " " + name + (/^run-u\d+\./.test(name) ? " " + at : "");
}

async function units(scope: Scope, is_theirs: Theirs): Promise<Found[]> {
  const files = new Map((await unit_files(scope))?.map((f) => [f.name, f]));
  const file = (name: string) => files.get(name) ?? files.get(template_of(name));
  const installed = (name: string) => file(name)?.at ?? null;
  const id = (name: string) => unit_id(scope, name, installed(name));
  const theirs = (name: string) => is_theirs.is(id(name), installed(name), file(name));
  const names = [...files.keys()].filter((name) => !theirs(name)).map((name) => name.replace("@.", "@*."));
  if (names.length === 0) {
    return [];
  }
  const got = await said(["env", "TZ=UTC", "systemctl", "--" + scope, "show", "-p", ASKED, "--", ...names]);
  const own = tried(() => fs.readFileSync("/proc/self/cgroup", "utf8")) ?? "";
  const running = got.out.split("\n\n").map(unit_of).filter((u) => runs(u) && !own.includes("/" + u.Id) && !COMPUTERS_FILE.test(u.FragmentPath) && !words(u.Names).some(not_outside) && (!u.Id.endsWith(".scope") || of_a_command(u)));
  const packaged = await a_packages(running.map((u) => u.FragmentPath));
  const all = running.filter((_, i) => !packaged[i]);
  const triggers = (u: Unit) => words(u.TriggeredBy).filter((name) => files.has(name));
  const alone = all.filter((u) => !triggers(u).some((name) => (theirs(name) && !is_theirs.changed(file(u.Id))) || all.some((t) => t.Id === name)));
  return alone.map((u) => ({
    id        : id(u.Id),
    kind      : u.Id.endsWith(".timer") ? "timer" : "service",
    name      : u.Id,
    since     : Date.parse(u.InactiveExitTimestamp.replace(/^\w+ /, "")) || null,
    installed : installed(u.Id),
    file      : file(u.Id),
    stop      : () => stop_unit(scope, u, all.filter((x) => words(x.TriggeredBy).join() === u.Id).map((x) => x.Id), triggers(u).filter(theirs)),
  }));
}

// (systemd quotes a word that has a space or a backslash in it)
function words(list: string): string[] {
  return [...list.matchAll(/"((?:\\.|[^"\\])*)"|\S+/g)].map(([whole, inner]) => (inner === undefined ? whole : inner.replace(/\\(.)/g, "$1")));
}

function unit_of(text: string): Unit {
  const told = Object.fromEntries(text.trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  return { Id: "", Names: "", ActiveState: "", SubState: "", UnitFileState: "", TriggeredBy: "", FragmentPath: "", DropInPaths: "", ControlGroup: "", InactiveExitTimestamp: "", ...told };
}

function runs(u: Unit): boolean {
  const ended = u.SubState === "elapsed" || (u.SubState === "exited" && pids(u).length === 0);
  return ["active", "activating", "reloading"].includes(u.ActiveState) && !ended;
}

function pids({ ControlGroup }: Unit): number[] {
  const dir = ControlGroup === "" ? null : cgroup_dir(ControlGroup);
  return dir === null ? [] : cgroup_pids(dir);
}

// a desktop makes a scope for each app and terminal, and a command may open a
// window of an app the user has open: only one that is a command's as a whole
// got out of Monland
function of_a_command(u: Unit): boolean {
  const all = pids(u);
  return all.length > 0 && all.every((pid) => mark_of(pid, MON_MARK) !== null || mark_of(pid, COMMAND_MARK) !== null);
}

// (without ignore-requirements, what needs it would be stopped with it)
async function stop_unit(scope: Scope, { Id, UnitFileState, FragmentPath, DropInPaths }: Unit, started: string[], starters: string[]): Promise<string | null> {
  const sudo = scope === "system" ? as_root() : [];
  const ctl = [...sudo, "systemctl", "--" + scope];
  const why = await done([...ctl, "stop", "--job-mode=ignore-requirements", "--", Id, ...started]);
  if (why !== null) {
    return why + (sudo.length > 0 ? " It is the whole computer's: in a terminal, sudo systemctl stop " + Id : "");
  }
  const files = [FragmentPath, ...words(DropInPaths)];
  const enabled = UnitFileState.startsWith("enabled");
  if (enabled && files.some((file) => /^\s*Also\s*=/m.test(fs.readFileSync(file, "utf8")))) {
    return "It ended, but starts again with the computer: its file names others to disable with it (Also=).";
  }
  return (enabled ? await done([...ctl, "disable", "--quiet", "--", Id]) : null) ?? (starters.length === 0 ? null : "It ended, but " + starters.join(", ") + " can start it again.");
}

const READ = new Map<string, { key: string; rows: Promise<Found[] | null> }>();

// (cron logs every read of a crontab)
async function when_changed(what: string, paths: string[], read: () => Promise<Found[] | null>): Promise<Found[] | null> {
  const changed = paths.map((file) => tried(() => fs.statSync(file).ctimeMs) ?? "").join(" ").trim();
  const key = changed || String(Math.floor(Date.now() / READ_AGAIN));
  const last = READ.get(what);
  const rows = last?.key === key ? last.rows : read();
  READ.set(what, { key, rows });
  const got = await rows;
  if (got === null) {
    READ.delete(what);
  }
  return got;
}

async function own_crontab(): Promise<Found[] | null> {
  return await when_changed("crontab", CRON_SPOOLS, () => crontab([]));
}

let sudo_refused = false;

// (a sudo that says no, or hangs, isn't asked again till Monland restarts)
async function roots_crontab(): Promise<Found[] | null> {
  if (as_root().length === 0 || sudo_refused) {
    return null;
  }
  if (!CRON_SPOOLS.some((dir) => fs.existsSync(dir))) {
    return [];
  }
  return await when_changed("root's crontab", CRON_SPOOLS, async () => {
    const rows = await crontab(as_root());
    sudo_refused = rows === null;
    return rows;
  });
}

async function crontab(as: string[]): Promise<Found[] | null> {
  const got = await said([...as, "crontab", "-l"]);
  if (!got.ok) {
    return got.err.includes("no crontab for") ? [] : null;
  }
  return cron_lines(got.bytes, as.length > 0 ? "root's " : "", (line) => stop_in_crontab(as, line));
}

function cron_lines(text: string, file: string, stop: (line: string) => Promise<string | null>): Found[] {
  const lines = text.split("\n").filter((line) => /^\s*-?[\d*@~]/.test(line));
  return lines.map((line) => ({ id: "cron " + file + shown(line), kind: "cron", name: shown(line).trim(), since: null, installed: null, stop: () => stop(line) }));
}

async function stop_in_crontab(as: string[], line: string): Promise<string | null> {
  const got = await said([...as, "crontab", "-l"]);
  if (!got.ok) {
    return got.err;
  }
  const text = without(line, got.bytes);
  return text === null ? GONE : await replaced(as, got.bytes, text, "crontab -l", ["crontab", "-"]);
}

// (a slow sudo, or one given up on, may go on only after the user has changed the text)
async function replaced(as: string[], was: string, text: string, read: string, write: string[]): Promise<string | null> {
  const sum = await said(["cksum"], LOOK, was);
  const checked = "[ \"$(" + read + " | cksum)\" = \"$1\" ] || { echo 'It was changed meanwhile.' >&2; exit 1; }; shift; exec \"$@\"";
  return sum.ok ? await done([...as, "sh", "-c", checked, "sh", sum.out.trim(), ...write], text) : sum.err;
}

function without(line: string, text: string): string | null {
  const lines = text.split("\n");
  const day = new Date().toLocaleDateString("sv-SE");
  return lines.includes(line) ? lines.map((x) => (x === line ? "# stopped in Monland " + day + ": " + x : x)).join("\n") : null;
}

async function cron_files(): Promise<Found[]> {
  const names = (tried(() => fs.readdirSync(CRON_DIR)) ?? []).filter((name) => CRON_NAME.test(name));
  const files = [CRON_FILE, ...names.map((name) => path.join(CRON_DIR, name))];
  const read = files.flatMap((file) => {
    const rows = cron_lines(tried(() => fs.readFileSync(file, "latin1")) ?? "", file + " ", (line) => stop_in_file(file, line));
    return rows.length > 0 ? [{ file, rows }] : [];
  });
  const packaged = await a_packages(read.map(({ file }) => file));
  return read.flatMap(({ rows }, i) => (packaged[i] ? rows.map((row) => ({ ...row, installed: 0 })) : rows));
}

async function cron_scripts(): Promise<Found[]> {
  const files = CRON_SCRIPTS.flatMap((dir) => (tried(() => fs.readdirSync(dir)) ?? []).filter((name) => CRON_NAME.test(name)).map((name) => path.join(dir, name)));
  const run = files.flatMap((file) => {
    const stat = tried(() => fs.statSync(file));
    return stat?.isFile() === true && (stat.mode & 0o111) !== 0 ? [{ file, installed: stat.ctimeMs }] : [];
  });
  const packaged = await a_packages(run.map(({ file }) => file));
  return run.filter((_, i) => !packaged[i]).map(({ file, installed }) => ({ id: "cron " + file + " " + hash_of([file]), kind: "cron", name: file, since: null, installed, stop: () => roots_done(["chmod", "a-x", file]) }));
}

async function roots_done(cmd: string[]): Promise<string | null> {
  const why = await done([...as_root(), ...cmd]);
  return why === null ? null : why + " It is the whole computer's: in a terminal, sudo " + cmd.join(" ");
}

const PACKAGED = new Set<string>();

// (a package's files have whole seconds, one edited since doesn't; only a yes
// is kept, as a package manager at work may not answer)
async function a_packages(files: string[]): Promise<boolean[]> {
  const kept = files.map((file) => {
    const real = tried(() => fs.realpathSync(file));
    const stat = tried(() => fs.statSync(file));
    return real === null || stat === null || stat.mtimeMs % 1000 !== 0 ? null : { real, key: real + " " + stat.ctimeMs };
  });
  const unknown = kept.filter((f) => f !== null).filter((f) => !PACKAGED.has(f.key));
  if (unknown.length > 0) {
    const got = await Promise.all(OWNERS.map((owner) => said([...owner, ...unknown.map((f) => f.real)])));
    const lines = got.flatMap(({ out }) => out.split("\n"));
    // (dpkg: "package: file", rpm: the package's files, pacman: "file is owned by package")
    const owned = (file: string) => lines.some((line) => line === file || line.endsWith(": " + file) || line.startsWith(file + " is owned by "));
    unknown.filter((f) => owned(f.real)).forEach((f) => PACKAGED.add(f.key));
  }
  return kept.map((f) => f !== null && PACKAGED.has(f.key));
}

async function stop_in_file(file: string, line: string): Promise<string | null> {
  const was = fs.readFileSync(file, "latin1");
  const text = without(line, was);
  if (text === null) {
    return GONE;
  }
  const why = await replaced(as_root(), was, text, "cat " + quoted(file), ["tee", file]);
  return why === null ? null : why + " It is the whole computer's: its line is in " + file;
}

async function at_jobs(): Promise<Found[] | null> {
  return await when_changed("at", AT_SPOOLS, async () => {
    const got = await said(["atq"]);
    if (!got.ok) {
      return null;
    }
    // (one in the queue = runs already, which atrm doesn't end)
    const jobs = [...got.out.matchAll(/^(\d+)\t(.+):\d\d \d{4} [^=\s] \S+$/gm)];
    const rows = await Promise.all(jobs.map(async ([, n, when]): Promise<Found | null> => {
      const text = await said(["at", "-c", n]);
      if (!text.ok) {
        return null;
      }
      const command = text.out.split(/^\}$/m).at(-1)?.split("\n").filter((line) => line !== "" && !line.includes("DELIMITER")).join("; ") ?? "";
      const name = (command || "at job " + n) + ", " + when;
      // (its number alone may be another job's later)
      return { id: "at " + n + " " + Bun.hash(name).toString(36), kind: "at", name, since: null, installed: null, stop: () => done(["atrm", n]) };
    }));
    const read = rows.filter((row) => row !== null);
    return read.length === rows.length ? read : null;
  });
}

async function containers(): Promise<Found[]> {
  const [docker, podman] = await Promise.all((["docker", "podman"] as const).map(containers_of));
  // (docker may be podman by another name)
  return [...docker, ...podman.filter(({ container }) => !docker.some((d) => d.container === container))].map(({ found }) => found);
}

// (a setuid program is root's too, but whoever ran it chose its words)
function runs_as_root(pid: number): boolean {
  return /^Uid:\t0\t0\t/m.test(tried(() => fs.readFileSync("/proc/" + pid + "/status", "utf8")) ?? "");
}

// (podman lists a user only their own. Each of root's has a conmon beside it, whose words all may read)
function roots_containers(): Found[] {
  if (process.getuid?.() === 0) {
    return [];
  }
  return running_pids().flatMap((pid): Found[] => {
    const all = words_of(pid);
    const after = (flag: string) => all[all.indexOf(flag, 1) + 1];
    if (path.basename(all.at(0) ?? "") !== "conmon" || !all.includes("-c") || !all.includes("-n") || !all.some((word) => word.includes("/libpod/")) || !/^[0-9a-f]{64}$/.test(after("-c")) || !runs_as_root(pid)) {
      return [];
    }
    return [{ id: "root's podman " + after("-n"), kind: "container", name: after("-n"), since: null, installed: null, stop: () => roots_done(["podman", "stop", after("-c")]) }];
  });
}

async function containers_of(program: "docker" | "podman"): Promise<Array<{ container: string; found: Found }>> {
  const got = await said([program, "ps", "--no-trunc", "--format", "{{.ID}}\t{{.Names}}\t{{.CreatedAt}}"]);
  const rows = got.ok ? got.out.trim().split("\n").map((line) => line.split("\t")).filter((row) => row.length === 3) : [];
  return rows.map(([container, name, created]) => {
    const [, day, time, zone] = /^(\S+) ([\d:]+)\S* ([+-]\d{4})/.exec(created) ?? [];
    const since = Date.parse(day + "T" + time + zone) || null;
    return { container, found: { id: program + " " + name, kind: "container", name, since, installed: since, stop: () => done([program, "stop", container]) } };
  });
}
