import { Database } from "bun:sqlite";
import * as child from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import * as config from "../core/config/config.ts";
import { ClaudeSub, CODE_MIN } from "../core/model/model.ts";
import { err_why } from "../lib/err.ts";
import { gate_turns, smoke } from "./probe.ts";
import { get, text_of } from "../lib/json.ts";
import { until } from "../lib/wait.ts";
import { read_json } from "../core/write/write.ts";
import { DATA_DIR, ENV, environment } from "../lib/env.ts";

type Out = { ok: boolean; out: string; err: string };

type Surface = { tools: string[]; boundary: string; code: string };

type Entry = { version: string; text: string };

class Stop extends Error {}

const UPDATES = ENV.MONLAND_UPDATES ?? path.join(os.homedir(), ".monland-updates");
const WORK = UPDATES + "/work";
const PREVIOUS = UPDATES + "/previous";
const SNAPSHOTS = UPDATES + "/snapshots";
const LOGS = UPDATES + "/logs";
const KEPT = 5;
const PENDING = UPDATES + "/pending.json";
const ASKED = z.object({ wants: z.array(z.string()) });

const DEPLOYED = z.looseObject({ commit: z.string().optional(), at: z.string().optional() });
const REPLACED = DEPLOYED.extend({ snapshot: z.string() });
const CLI = "ops/cli.ts";

const SDK = "@anthropic-ai/claude-agent-sdk";
const REGISTRY = "https://registry.npmjs.org/" + SDK;
const CHANGELOGS = {
  sdk  : "https://raw.githubusercontent.com/anthropics/claude-agent-sdk-typescript/main/CHANGELOG.md",
  code : "https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md",
};
const UNITS = ["monland-serve", "monland-device"];
const RIG = "monland-update-rig";
const SHOWN = 25;
const WAIT = 90e3;

const HELP = `monland update check [--all]          what the Agent SDK has new, and where it touches what we rely on
monland update apply [sdk[=VERSION]] [--dry-run]
                                     bump the SDK in a worktree, test, then install and restart
monland update apply current          the same for the clone's main as it is, nothing bumped
monland update apply --resume         go on after you fixed what it stopped on
monland update rollback               put the previous binary back and restart
monland update gate [dir]             the cache test alone, on a checkout (default: this clone as checked out; with --base, that branch)
Options: --src DIR (the git clone; remembered), --bin FILE (where monland is installed), --base BRANCH (the default branch of the clone's origin)`;

function sh(cmd: string[]): Out {
  const p = Bun.spawnSync(cmd, { env: { ...environment(), GIT_TERMINAL_PROMPT: "0" }, stdout: "pipe", stderr: "pipe" });
  return { ok: p.exitCode === 0, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
}

function git(dir: string, ...args: string[]): Out {
  return sh(["git", "-C", dir, ...args]);
}

function cut(text: string, n: number): string {
  return text.length > n ? text.slice(0, n - 1) + "…" : text;
}

function stamp(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "Z").replace(/[:]/g, "");
}

function compare(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x.reduce((d, n, k) => d || n - (y[k] ?? 0), 0) || x.length - y.length;
}

function source(flag: string | undefined, branch: string | undefined): { src: string; base: string } {
  const saved = fs.existsSync(UPDATES + "/src") ? fs.readFileSync(UPDATES + "/src", "utf8").trim() : "";
  const dir = path.resolve(flag ?? ENV.MONLAND_SRC ?? (saved || process.cwd()));
  const top = git(dir, "rev-parse", "--show-toplevel");
  const base = top.ok ? (branch ?? trunk(top.out)) : null;
  if (base === null || !git(top.out, "cat-file", "-e", base + ":" + CLI).ok) {
    throw new Stop("no Monland clone at " + dir + ": give it with --src DIR (it is remembered)");
  }
  fs.mkdirSync(UPDATES, { recursive: true, mode: 0o700 });
  fs.writeFileSync(UPDATES + "/src", top.out + "\n");
  return { src: top.out, base };
}

// the branch the clone's origin names as its default, as a local branch
function trunk(src: string): string {
  const head = git(src, "symbolic-ref", "--short", "refs/remotes/origin/HEAD");
  if (!head.ok) {
    throw new Stop("the clone at " + src + " has no default branch for origin: give it with --base BRANCH, or run git remote set-head origin --auto");
  }
  return head.out.replace(/^origin\//, "");
}

async function fetched(url: string, accept = "*/*"): Promise<Response> {
  const res = await fetch(url, { headers: { accept }, signal: AbortSignal.timeout(30e3) });
  if (!res.ok) {
    throw new Error(url + ": HTTP " + res.status);
  }
  return res;
}

async function json(url: string): Promise<unknown> {
  return (await fetched(url, "application/vnd.npm.install-v1+json")).json();
}

async function text(url: string): Promise<string> {
  return (await fetched(url)).text();
}

type Part = { lines: string[]; available: boolean; reasons: string[] };

// the version of the Claude Code claude-sub runs here, which updates apart
// from the SDK
function installed(): string {
  try {
    const bin = ClaudeSub.bin();
    return Bun.spawnSync([bin, "--version"], { stdout: "pipe", stderr: "pipe", timeout: 10e3 }).stdout.toString().trim() || "? at " + bin;
  } catch (err) {
    return err_why(err);
  }
}

async function surface(version: string): Promise<Surface> {
  const dir = UPDATES + "/sdk/" + version;
  if (!fs.existsSync(dir + "/package/package.json")) {
    const res = await fetch(REGISTRY + "/-/claude-agent-sdk-" + version + ".tgz", { signal: AbortSignal.timeout(120e3) });
    if (!res.ok) {
      throw new Error("the SDK " + version + " tarball: HTTP " + res.status);
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + ".tgz", Buffer.from(await res.arrayBuffer()));
    const tar = sh(["tar", "-xzf", dir + ".tgz", "-C", dir]);
    fs.rmSync(dir + ".tgz", { force: true });
    if (!tar.ok) {
      throw new Error("tar: " + tar.err);
    }
  }
  const read = (f: string) => (fs.existsSync(dir + "/package/" + f) ? fs.readFileSync(dir + "/package/" + f, "utf8") : "");
  const types = read("sdk.d.ts") + read("core.d.ts");
  const tools = [...(/BUILTIN_TOOL_NAMES: readonly \[([^\]]*)\]/.exec(types)?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const pkg: unknown = JSON.parse(read("package.json"));
  return { tools, boundary: /"(__[A-Z_]*BOUNDARY__)"/.exec(read("sdk.mjs"))?.[1] ?? "?", code: text_of(get(pkg, "claudeCodeVersion"), "?") };
}

function changes(md: string, lo: string, hi: string): Entry[] {
  let version = "";
  return md.split("\n").flatMap((l): Entry[] => {
    const head = /^## (\d+\.\d+\.\d+)/.exec(l);
    version = head?.[1] ?? version;
    return head === null && l.startsWith("- ") && compare(version, lo) > 0 && compare(version, hi) <= 0 ? [{ version, text: l.slice(2) }] : [];
  });
}

function relied_on(src: string, base: string): Array<[string, RegExp]> {
  const code = git(src, "show", base + ":core/model/claude-sub.ts").out;
  const words = (names: string[]) => new RegExp("\\b(?:" + names.join("|") + ")\\b");
  const env = [...new Set(code.match(/\b(?:CLAUDE_|ANTHROPIC_|DISABLE_|MCP_|FORCE_)[A-Z0-9_]+\b/g) ?? [])];
  const options = [...new Set([...code.matchAll(/^ {6,8}([a-z]+[A-Z]\w*|[A-Z]\w+) +:/gm)].map((m) => m[1]))];
  const denied = [...code.matchAll(/const (?:MORE|WEB|TOOLS) += \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/"(\w+)"/g)].map((n) => n[1]));
  return [
    ["boundary", /SYSTEM_PROMPT_DYNAMIC_BOUNDARY|dynamic boundary|system prompt/i],
    ["cache", /cache_control|cache control|prompt cach|cache ttl|cache.?creation|cache.?read|cache breakpoint/i],
    ["permissions", /permission ?mode|permissionMode|dontAsk|don't ask|deny rule|disallowedTools|allowedTools|canUseTool/i],
    ["env", words(env)],
    ["options", words(options)],
    ["tools", new RegExp("BUILTIN_TOOL_NAMES|built-in .{0,30}tools?|\\b(?:added|renamed|removed) (?:the )?`?\\w+`? tool\\b|`(?:" + denied.join("|") + ")`", "i")],
  ];
}

async function sdk_lines(src: string, base: string, target: string | undefined, all: boolean): Promise<Part> {
  const pkg: unknown = JSON.parse(git(src, "show", base + ":package.json").out);
  const pinned = text_of(get(get(pkg, "dependencies"), SDK), "?");
  const meta = await json(REGISTRY);
  const latest = text_of(get(get(meta, "dist-tags"), "latest"));
  const to = target ?? latest;
  const here = installed();
  const runs = /^\d+\.\d+\.\d+/.exec(here)?.[0];
  const old = runs !== undefined && compare(runs, CODE_MIN) < 0 ? ["the Claude Code here is " + runs + ", older than the " + CODE_MIN + " Monland needs"] : [];
  if (compare(to, pinned) <= 0) {
    return { lines: ["  pinned " + pinned + " is the latest"], available: false, reasons: old };
  }
  const [from, next] = [await surface(pinned), await surface(to)];
  const behind = Object.keys(get(meta, "versions") ?? {}).filter((v) => compare(v, pinned) > 0 && compare(v, to) <= 0).length;
  const out = ["  pinned " + pinned + " (made for Claude Code " + from.code + "), " + to + " is " + behind + " releases on (made for Claude Code " + next.code + "); claude-sub runs the Claude Code on this computer: " + here];
  // the Claude Code changes up to the newer of the one the SDK is made for and the one that runs
  const code_to = runs !== undefined && compare(runs, next.code) > 0 ? runs : next.code;
  const added = next.tools.filter((t) => !from.tools.includes(t));
  const gone = from.tools.filter((t) => !next.tools.includes(t));
  out.push("  built-in tools we deny: " + (added.length + gone.length === 0 ? "same " + next.tools.length : (added.length > 0 ? "new " + added.join(", ") + " (denied from the start: ClaudeSub denies every built-in but WebSearch and ToolSearch)" : "") + (gone.length > 0 ? " gone " + gone.join(", ") : "")));
  out.push("  system prompt boundary: " + (from.boundary === next.boundary ? "same" : "CHANGED " + from.boundary + " -> " + next.boundary));
  const [sdk, code] = await Promise.all([text(CHANGELOGS.sdk), text(CHANGELOGS.code)]);
  const watch = relied_on(src, base);
  const all_entries = [...changes(sdk, pinned, to).map((e) => ({ ...e, from: "SDK" })), ...changes(code, from.code, code_to).map((e) => ({ ...e, from: "Claude Code" }))];
  const hits = all_entries.flatMap((e) => {
    const tags = watch.filter(([, re]) => re.test(e.text)).map(([tag]) => tag);
    return tags.length === 0 ? [] : [{ ...e, tags }];
  });
  const is_sharp = (h: { tags: string[] }) => h.tags.includes("env") || h.tags.includes("boundary");
  const sharp = hits.filter(is_sharp);
  hits.sort((x, y) => Number(is_sharp(y)) - Number(is_sharp(x)));
  out.push("  changelog entries on what we rely on: " + hits.length + " of " + all_entries.length + " (" + sharp.length + " on the env vars we set or the system prompt, which the cache test can't see)");
  for (const h of hits.slice(0, all ? hits.length : SHOWN)) {
    out.push("    " + h.from + " " + h.version + " [" + h.tags.join(",") + "] " + cut(h.text, 200));
  }
  if (hits.length > SHOWN && !all) {
    out.push("    … " + (hits.length - SHOWN) + " more: --all");
  }
  out.push("  read the rest: " + CHANGELOGS.sdk.replace("raw.githubusercontent.com", "github.com").replace("/main/", "/blob/main/") + " and " + CHANGELOGS.code.replace("raw.githubusercontent.com", "github.com").replace("/main/", "/blob/main/"));
  const reasons = [
    ...(from.boundary === next.boundary ? [] : ["the SDK's system prompt boundary changed"]),
    ...(gone.length > 0 ? ["the SDK dropped built-in tools: " + gone.join(", ")] : []),
    ...(sharp.length > 0 ? [sharp.length + " SDK changelog entries on the env vars we set or the system prompt"] : []),
    ...old,
  ];
  return { lines: out, available: true, reasons };
}

async function check(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { src: { type: "string" }, base: { type: "string" }, sdk: { type: "string" }, all: { type: "boolean" } } });
  const { src, base } = source(values.src, values.base);
  const sdk = await sdk_lines(src, base, values.sdk, values.all === true).catch((err: unknown) => ({ lines: ["  could not check the SDK: " + err_why(err)], available: false, reasons: ["the SDK could not be checked"] }));
  const verdict = sdk.reasons.length > 0 ? "NEEDS A LOOK on our side: " + sdk.reasons.join("; ") : sdk.available ? "update available, and nothing in it needs work on our side that these checks can see: `monland update apply --dry-run` tests it, `monland update apply` deploys it" : "up to date";
  console.log("monland update check: " + verdict + "\n\nAgent SDK\n" + sdk.lines.join("\n"));
  return 0;
}

function snapshot(): string {
  const data = DATA_DIR;
  const dir = SNAPSHOTS + "/" + stamp();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const skip = (name: string) => /^claude-/.test(name) || name === "lock" || name === "server.pid" || /^monland\.db/.test(name);
  // extensions: what addons were called, in a data folder the new version has not started on yet
  const left_out = /^(?:addons|extensions)[\\/][^\\/]+[\\/]data[\\/]nobackup$/;
  for (const name of fs.readdirSync(data).filter((n) => !skip(n))) {
    // a held turn's socket lives only as long as its holder: nothing to restore
    fs.cpSync(path.join(data, name), path.join(dir, name), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, filter: (from) => !left_out.test(path.relative(data, from)) && !fs.lstatSync(from).isSocket() });
  }
  const db = path.join(data, "monland.db");
  if (fs.existsSync(db)) {
    const from = new Database(db, { readonly: true });
    from.run("VACUUM INTO '" + path.join(dir, "monland.db").replace(/'/g, "''") + "'");
    from.close();
    const copy = new Database(path.join(dir, "monland.db"), { readonly: true });
    const check = copy.query("pragma integrity_check").get();
    copy.close();
    if (get(check, "integrity_check") !== "ok") {
      throw new Stop("the backup of monland.db failed its integrity check: " + JSON.stringify(check));
    }
  }
  for (const old of fs.readdirSync(SNAPSHOTS).sort().slice(0, -KEPT)) {
    fs.rmSync(path.join(SNAPSHOTS, old), { recursive: true, force: true });
  }
  return dir;
}

function logged(file: string, title: string, cmd: string[], cwd: string): void {
  console.log("==> " + title);
  const fd = fs.openSync(file, "a");
  fs.writeSync(fd, "\n$ " + cmd.join(" ") + "\n");
  const p = child.spawnSync(cmd[0], cmd.slice(1), { cwd, stdio: ["ignore", fd, fd] });
  fs.closeSync(fd);
  if (p.status !== 0) {
    const tail = fs.readFileSync(file, "utf8").trim().split("\n").slice(-30).join("\n");
    throw new Stop(title + " failed (" + (p.error ? err_why(p.error) : "exit " + p.status) + "); the end of " + file + ":\n" + tail);
  }
}

function engine(): string {
  const bin = Bun.which("podman") ?? Bun.which("docker");
  if (bin === null) {
    throw new Stop("the test rig needs podman or docker");
  }
  return bin;
}

async function rig(log: string, work: string): Promise<void> {
  const docker = engine();
  const stop = () => sh([docker, "rm", "-f", RIG]);
  const context = fs.mkdtempSync(path.join(os.tmpdir(), "monland-rig-"));
  for (const f of ["package.json", "bun.lock", "addons"]) {
    fs.cpSync(path.join(work, f), path.join(context, f), { recursive: true, filter: (from) => path.basename(from) !== "node_modules" });
  }
  try {
    logged(log, "test rig: build the image", [docker, "build", "-t", RIG, "-f", "testing/Containerfile", context], work);
  } finally {
    fs.rmSync(context, { recursive: true, force: true });
  }
  stop();
  try {
    logged(log, "test rig: start", [docker, "run", "-d", "--name", RIG, "--network", "none", "-v", work + ":/src:ro,z", RIG], work);
    const told = await until(() => {
      const { out, err } = sh([docker, "logs", RIG]);
      return (out + err).includes("rig up") ? "up" : sh([docker, "inspect", "-f", "{{.State.Running}}", RIG]).out !== "true" && "down";
    }, 1000, 240e3);
    if (told !== "up") {
      throw new Stop("the test rig did not come up: " + sh([docker, "logs", RIG]).err.split("\n").slice(-15).join("\n"));
    }
  } finally {
    stop();
  }
}

function gate_asked(args: string[]): number {
  const { values, positionals: [dir] } = parseArgs({ args, allowPositionals: true, options: { src: { type: "string" }, base: { type: "string" } } });
  if (dir !== undefined) {
    if (values.src !== undefined || values.base !== undefined) {
      throw new Stop("gate takes a checkout, or a clone's branch (--src, --base), not both");
    }
    return gate(dir);
  }
  const { src, base } = source(values.src, values.base ?? "HEAD");
  return values.base === undefined ? gate(src) : gate_branch(src, base);
}

function gate_branch(src: string, base: string): number {
  // a stop ends the command under way, and the worktree still goes
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {});
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "monland-gate-"));
  try {
    const made = git(src, "worktree", "add", "--detach", dir, base);
    if (!made.ok) {
      throw new Stop("git worktree add: " + made.err);
    }
    const installed = sh(["bun", "install", "--frozen-lockfile", "--cwd", dir]);
    if (!installed.ok) {
      throw new Stop("bun install: " + installed.err);
    }
    return gate(dir);
  } finally {
    git(src, "worktree", "remove", "--force", dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function gate(dir: string): number {
  const d = path.resolve(dir);
  if (!fs.existsSync(path.join(d, CLI)) || !fs.existsSync(d + "/node_modules")) {
    throw new Stop(d + " is no Monland checkout with its dependencies installed (bun install)");
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "monland-gate-"));
  try {
    const env = { ...environment(), MONLAND_DIR: tmp, MONLAND_CLAUDE: config.section("programs").claude, MONLAND_GATE: d };
    const compiled = /^(\/\$bunfs|B:\\~BUN)/.test(Bun.main);
    const bun = compiled ? Bun.which("bun") : process.execPath;
    if (bun === null) {
      throw new Stop("the cache gate imports the candidate's code: it needs bun");
    }
    return child.spawnSync(bun, [path.join(d, CLI), "update", "gate"], { env, stdio: "inherit", timeout: 600e3 }).status ?? 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function units_of(bin: string): string[] {
  if (process.platform !== "linux" || Bun.which("systemctl") === null) {
    return [];
  }
  return UNITS.filter((u) => /\bpath=(.+?) ; argv/.exec(sh(["systemctl", "--user", "show", "-p", "ExecStart", u]).out)?.[1] === bin);
}

function local_site(): string {
  const port = /\bargv\[\]=\S+ serve (\d+)/.exec(sh(["systemctl", "--user", "show", "-p", "ExecStart", "monland-serve"]).out)?.[1] ?? "8788";
  return "http://127.0.0.1:" + port;
}

async function serving(): Promise<string> {
  const site = local_site();
  const build = await until(async () => {
    const page = await fetch(site, { signal: AbortSignal.timeout(5e3) }).then((r) => r.text()).catch(() => "");
    return /data-build="([^"]+)"/.exec(page)?.[1] ?? null;
  }, 1000, WAIT);
  if (build === null) {
    throw new Stop("the server at " + site + " did not answer in " + WAIT / 1000 + " s");
  }
  return build;
}

async function restart(units: string[]): Promise<void> {
  for (const u of units) {
    console.log("==> restart " + u);
    const r = sh(["systemctl", "--user", "restart", u]);
    if (!r.ok) {
      throw new Stop("systemctl restart " + u + ": " + r.err);
    }
    if (u === "monland-serve") {
      await serving();
    }
  }
  await Bun.sleep(8e3);
  for (const u of units) {
    const state = sh(["systemctl", "--user", "is-active", u]).out;
    if (state !== "active") {
      throw new Stop(u + " is " + state + " after the restart: `journalctl --user -u " + u + " -n 30`");
    }
  }
}

function install(from: string, to: string): void {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to + ".new");
  fs.chmodSync(to + ".new", 0o755);
  fs.renameSync(to + ".new", to);
}

function keep_previous(bin: string, snap: string, commit: string): void {
  fs.mkdirSync(PREVIOUS, { recursive: true, mode: 0o700 });
  const now = UPDATES + "/current.json";
  if (fs.existsSync(bin)) {
    const kept = PREVIOUS + "/monland";
    fs.rmSync(kept + ".new", { force: true });
    try {
      fs.linkSync(bin, kept + ".new");
    } catch {
      fs.copyFileSync(bin, kept + ".new");
    }
    fs.renameSync(kept + ".new", kept);
    fs.writeFileSync(PREVIOUS + "/info.json", JSON.stringify({ ...read_json(now, DEPLOYED), snapshot: snap }));
  }
  fs.writeFileSync(now, JSON.stringify({ commit, at: new Date().toISOString() }));
}

function bin_path(flag: string | undefined): string {
  return path.resolve(flag ?? ENV.MONLAND_INSTALL ?? path.join(os.homedir(), ".local/bin/monland"));
}

async function rollback(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { bin: { type: "string" } } });
  const bin = bin_path(values.bin);
  if (!fs.existsSync(PREVIOUS + "/monland")) {
    throw new Stop("no previous binary kept yet (" + PREVIOUS + "/monland): nothing was deployed with `monland update apply`");
  }
  const info = read_json(PREVIOUS + "/info.json", REPLACED);
  install(PREVIOUS + "/monland", bin);
  fs.writeFileSync(UPDATES + "/current.json", JSON.stringify({ commit: info?.commit, at: info?.at }));
  console.log("put back " + bin + " from " + PREVIOUS + "/monland" + (info?.commit === undefined ? "" : " (commit " + info.commit.slice(0, 9) + ", deployed " + text_of(info.at) + ")"));
  const units = units_of(bin);
  await restart(units);
  if (units.length === 0) {
    console.log("no systemd service runs " + bin + ": restart yours");
  }
  console.log("data: a snapshot from before the update is in " + (info?.snapshot ?? SNAPSHOTS) + " (monland.db is a consistent backup); the rollback leaves ~/.monland as it is");
  return 0;
}

async function bump_sdk(log: string, word: string): Promise<string> {
  const meta = await json(REGISTRY);
  const explicit = word.includes("=");
  const to = explicit ? word.split("=")[1] : text_of(get(get(meta, "dist-tags"), "latest"));
  const pinned = text_of(get(get(JSON.parse(fs.readFileSync(WORK + "/package.json", "utf8")), "dependencies"), SDK));
  if (explicit ? compare(to, pinned) === 0 : compare(to, pinned) <= 0) {
    return "";
  }
  logged(log, "bump the Agent SDK " + pinned + " -> " + to, ["bun", "add", "--exact", SDK + "@" + to], WORK);
  git(WORK, "add", "package.json", "bun.lock");
  git(WORK, "commit", "-m", "Update the Agent SDK to " + to);
  return "SDK " + pinned + " -> " + to + "; ";
}

function unfinished(): boolean {
  return fs.existsSync(WORK) && (git(WORK, "status", "--porcelain", "--untracked-files=no").out !== "");
}

async function apply(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { src: { type: "string" }, bin: { type: "string" }, base: { type: "string" }, "dry-run": { type: "boolean" }, resume: { type: "boolean" }, discard: { type: "boolean" } } });
  const { src, base } = source(values.src, values.base);
  const bin = bin_path(values.bin);
  const resumed = values.resume === true;
  const asked = (resumed ? read_json(PENDING, ASKED) : null) ?? { wants: positionals.length === 0 ? ["sdk"] : positionals };
  const sdk_word = asked.wants.find((w) => w === "sdk" || w.startsWith("sdk="));
  if (asked.wants.some((w) => w !== "current" && w !== sdk_word)) {
    throw new Stop("apply takes sdk[=VERSION] or current, not " + asked.wants.join(" "));
  }
  if (!resumed && unfinished() && values.discard !== true) {
    throw new Stop("an earlier attempt waits in " + WORK + " with unfinished work: `monland update apply --resume` goes on with it, --discard drops it");
  }
  fs.mkdirSync(LOGS, { recursive: true, mode: 0o700 });
  const log = LOGS + "/" + stamp() + ".log";
  for (const old of fs.readdirSync(LOGS).sort().slice(0, -KEPT)) {
    fs.rmSync(path.join(LOGS, old), { force: true });
  }
  console.log("log: " + log);
  const units = units_of(bin);
  if (values.bin === undefined && units.length === 0 && values["dry-run"] !== true && process.platform === "linux") {
    throw new Stop("no systemd user service runs " + bin + " (monland serve -d, monland device -d), so nothing could be restarted onto the new build: nothing was changed. --bin FILE installs somewhere else.");
  }

  let note = resumed ? "resumed " + asked.wants.join(" ") + "; " : "";
  if (resumed) {
    if (!fs.existsSync(WORK)) {
      throw new Stop("nothing to resume: no " + WORK);
    }
    if (git(WORK, "status", "--porcelain", "--untracked-files=no").out !== "") {
      throw new Stop(WORK + " has uncommitted changes: commit them, or discard them, then --resume");
    }
  } else {
    if (fs.existsSync(WORK)) {
      const earlier = git(WORK, "rev-parse", "--abbrev-ref", "HEAD").out;
      console.log("    removing the earlier attempt in " + WORK + (earlier.startsWith("update/") ? " (its branch " + earlier + " stays unless it is in " + base + ")" : ""));
      git(src, "worktree", "remove", "--force", WORK);
      fs.rmSync(WORK, { recursive: true, force: true });
      git(src, "worktree", "prune");
      git(src, "branch", "-d", earlier);
    }
    fs.writeFileSync(PENDING, JSON.stringify(asked));
    const made = git(src, "worktree", "add", "--no-track", "-b", "update/" + stamp(), WORK, base);
    if (!made.ok) {
      throw new Stop("git worktree add: " + made.err);
    }
  }
  if (sdk_word !== undefined) {
    note += await bump_sdk(log, sdk_word);
  }
  if (!resumed && note === "" && !asked.wants.includes("current")) {
    git(src, "worktree", "remove", "--force", WORK);
    console.log("nothing to update (`monland update apply current` rebuilds and deploys " + base + " as it is)");
    return 0;
  }
  const commit = git(WORK, "rev-parse", "HEAD").out;

  logged(log, "bun install", ["bun", "install", "--frozen-lockfile"], WORK);
  logged(log, "bun run check", ["bun", "run", "check"], WORK);
  await rig(log, WORK);
  logged(log, "bun run build", ["bun", "run", "build"], WORK);
  console.log("==> cache gate (real claude-sub turns on the plan, in no chat)");
  const gated = gate(WORK);
  if (gated !== 0) {
    throw new Stop("the cache gate failed: nothing was deployed. The candidate is in " + WORK + " (commit " + commit.slice(0, 9) + ").");
  }
  if (values["dry-run"] === true) {
    console.log("dry run: all passed, nothing deployed. Candidate: " + WORK + " (commit " + commit.slice(0, 9) + ")");
    return 0;
  }

  // only a deploy can harm the data, so a dry run takes no snapshot
  console.log("==> snapshot ~/.monland (claude-<name>, the other Claude accounts' sign-ins, left out)");
  const snap = snapshot();
  console.log("    " + snap);
  const was = fs.existsSync(bin);
  keep_previous(bin, snap, commit);
  install(WORK + "/monland", bin);
  console.log("==> installed " + bin + " (commit " + commit.slice(0, 9) + ")");
  try {
    await restart(units);
    console.log("==> smoke: a real turn on a scratch server of the installed binary");
    await smoke(bin);
  } catch (err) {
    console.error("monland update: the deployed build failed: " + err_why(err));
    if (was) {
      console.error("rolling back");
      await rollback(["--bin", bin]).catch((e: unknown) => console.error("rollback failed: " + err_why(e) + "\nby hand: cp " + PREVIOUS + "/monland " + bin + " && systemctl --user restart monland-serve monland-device"));
    }
    return 1;
  }
  const main = git(src, "rev-parse", "--abbrev-ref", "HEAD").out === base && git(src, "status", "--porcelain", "--untracked-files=no").out === "";
  const merged = main && commit !== git(src, "rev-parse", base).out ? git(src, "merge", "--ff-only", commit).ok : commit === git(src, "rev-parse", base).out;
  console.log("deployed " + (note || base + " as it is; ") + "commit " + commit.slice(0, 9) + ". " + (merged ? base + " has it." : "Merge it into " + base + ": git merge --ff-only " + commit.slice(0, 9)));
  console.log("Back out: `monland update rollback` (if monland won't start: " + PREVIOUS + "/monland update rollback). Data snapshot: " + snap);
  return 0;
}

export async function update(args: string[]): Promise<number> {
  const [sub = "check", ...rest] = args;
  try {
    switch (sub) {
      case "check":
        return await check(rest);
      case "apply":
        return await apply(rest);
      case "rollback":
        return await rollback(rest);
      case "gate":
        return ENV.MONLAND_GATE === undefined ? gate_asked(rest) : await gate_turns(ENV.MONLAND_GATE);
      default:
        console.log(HELP);
        return sub === "help" ? 0 : 2;
    }
  } catch (err) {
    console.error("monland update: " + (err instanceof Stop ? err.message : err_why(err)));
    return 1;
  }
}
