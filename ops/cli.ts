#!/usr/bin/env bun

import * as fs from "node:fs";
import * as path from "node:path";
import { err_why } from "../lib/err.ts";
import type { Part } from "../core/service/service.ts";
import { VERSION } from "../lib/version.ts";

if (process.argv[2] === "keep" && process.argv[3] !== undefined) {
  await (await import("../core/commands/keeper.ts")).keep(process.argv[3]);
}
if (process.argv[2] === "within" && process.argv.length === 7) {
  const [job, cwd, shell, line] = process.argv.slice(3);
  await (await import("../core/commands/within.ts")).run_within(job, cwd, shell, line);
}

const SET = /^--env=(MONLAND_DIR|XDG_CONFIG_HOME)=(.+)$/;
// "--account NAME" reads as NAME, the argument of `monland serve claude login`
const ARGS = process.argv.slice(2).filter((a) => !SET.test(a) && a !== "--account");
const SETS = process.argv.slice(2).filter((a) => SET.test(a));
for (const a of SETS) {
  const m = SET.exec(a);
  if (m !== null) {
    process.env[m[1]] = m[2];
  }
}
const WEB  = /^https?:\/\//;
const URL_ = ARGS.find((a) => WEB.test(a));
const FLAGS = ["-d", "-f", "--service"];
const HELPS = ["--help", "-h", "help"];
const REST = ARGS.filter((a) => !WEB.test(a) && !FLAGS.includes(a) && !HELPS.includes(a));
const FLAG = new Set(ARGS.filter((a) => FLAGS.includes(a)));

// after the --env= given, which it reads
const { BadSetting, DATA_DIR, ENV, MON_MARK, SUBMON_MARK, take, without_refusing } = await import("../lib/env.ts").catch((err: unknown) => fail(err_why(err)));
unset("MONLAND_SERVICE", "MONLAND_SUPERVISOR");
if (process.env.PATH !== undefined) {
  process.env.PATH = without_refusing(process.env.PATH);
}

type Cmd = {
  use: string;
  about: string;
  kids?: Cmd[];
  arg?: RegExp;
  need?: boolean;
  url?: boolean;
  follow?: boolean;
  run?: (arg?: string) => unknown;
};

const PORT = /^\d+$/;

async function serve_free(): Promise<void> {
  const Service = await import("../core/service/service.ts");
  const file = DATA_DIR + "/server.pid";
  const pid = Number(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : 0);
  const up = pid > 0 && Service.ours("serve", [pid]).length > 0;
  if (up && Service.running("serve") === null) {
    fail("a Monland server runs here already (pid " + pid + "), not as monland serve -d's service: stop it first.");
  }
}

function fail(why: string): never {
  console.error("monland: " + why);
  process.exit(1);
}

const WIN  = process.platform === "win32";
const BUN  = /^bun(\.exe)?$/i.test(path.basename(process.execPath));

function unset(...names: string[]): void {
  names.forEach(take);
}

function unmark_from_parent_shell(): void {
  unset(MON_MARK, SUBMON_MARK, "INVOCATION_ID");
}

function refused(err: unknown): never {
  if (err instanceof BadSetting) {
    fail(err.message);
  }
  throw err;
}

// on Windows a running monland.exe can't be replaced, only renamed: the
// installer leaves the one it replaced as monland.exe.old (or .old-<n>),
// removed here once it no longer runs (one still running stays till a
// later start). Only those names: any other file beside it is the user's
if (WIN && !BUN) {
  const dir = path.dirname(process.execPath);
  const leaf = path.basename(process.execPath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const old = new RegExp("^" + leaf + "\\.old(-[0-9]+)?$", "i");
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => old.test(f));
  } catch {}
  for (const f of files) {
    try {
      if (fs.lstatSync(path.join(dir, f)).isFile()) {
        fs.rmSync(path.join(dir, f));
      }
    } catch {}
  }
}

async function run_here(part: Part): Promise<void> {
  not_by_sudo(part);
  const Service = await import("../core/service/service.ts");
  if (ENV.MONLAND_SERVICE === undefined) {
    Service.foreground(part);
  } else {
    Service.served(part);
  }
}

function service(part: Part, run: (arg?: string) => unknown): Cmd[] {
  return [
    { use: "-d", about: "the same, as a service that starts at login", arg: part === "serve" ? PORT : undefined, url: part === "device", run: (arg) => { not_by_sudo(part + " -d"); return run(arg); } },
    { use: "stop", about: "stop and remove that service", run: async () => { unmark_from_parent_shell(); await (await import("../core/service/service.ts")).stop(part); } },
    { use: "logs [-f]", about: "its output (-f: keep following)", follow: true, run: async () => (await import("../core/service/service.ts")).logs(part, FLAG.has("-f")) },
  ];
}

function not_by_sudo(cmd: string): void {
  const user = ENV.SUDO_USER;
  if (!WIN && process.getuid?.() === 0 && user !== undefined) {
    fail("Run `monland " + cmd + "` without sudo. To give your mons admin rights, set up passwordless sudo for " + user + ".");
  }
}

function plan(name: "claude" | "chatgpt", about: string): Cmd {
  const cli = async (word: string, account?: string) => {
    const mod = name === "claude" ? (await import("../core/model/model.ts")).ClaudeSub : (await import("../core/model/model.ts")).ChatGPT;
    await mod.cli(account === undefined ? [word] : [word, account]).catch((err: unknown) => fail(err_why(err)));
  };
  // Claude: one account per sign-in, personal unless named
  const [use, arg, of] = name === "claude" ? [" [--account name]", /^[a-z0-9-]{1,24}$/, " (an account: personal unless named)"] : ["", undefined, ""];
  return { use: name, about, kids: [
    { use: "login" + use, about: "sign in" + of, arg, run: (account) => cli("login", account) },
    { use: "logout" + use, about: "sign out", arg, run: (account) => cli("logout", account) },
    { use: "status" + use, about: "who it's signed in as", arg, run: (account) => cli("status", account) },
  ] };
}

const TREE: Cmd = { use: "monland", about: "Monland: open your server's address in a browser to chat", kids: [
  { use: "device [url]", about: "this computer as a device of a server", url: true, run: async () => { await run_here("device"); await (await import("../core/devices/devices.ts")).run(URL_); }, kids: service("device", async () => {
    unmark_from_parent_shell();
    const Service = await import("../core/service/service.ts");
    const admin = Service.admin("device");
    await (await import("../core/devices/devices.ts")).signin(URL_);
    await Service.start("device", [], admin);
  }) },
  { use: "serve [port]", about: "your Monland server (port 8788)", arg: PORT, run: async (port) => { await run_here("serve"); await (await import("./serve.ts")).serve(Number(port ?? 8788)); }, kids: [
    ...service("serve", async (port) => {
      unmark_from_parent_shell();
      await serve_free();
      const Service = await import("../core/service/service.ts");
      await Service.start("serve", port === undefined ? [] : [port], Service.admin("serve"));
    }),
    { use: "login", about: "a code that signs a browser in", run: async () => { (await import("../core/auth/auth.ts")).Owner.cli(); } },
    { use: "logins", about: "the browsers and devices signed in", run: async () => (await import("../core/auth/auth.ts")).Owner.logins(), kids: [
      { use: "revoke <n>|--all", about: "sign one out, or all", arg: /^(\d+|--all)$/, need: true, run: async (n) => (await import("../core/auth/auth.ts")).Owner.logins(n).catch((err: unknown) => fail(err_why(err))) },
    ] },
    plan("claude", "your Claude plan (claude-sub)"),
    plan("chatgpt", "your ChatGPT plan (openai-sub)"),
  ] },
  { use: "hold <dir>", about: "a submon's holder (the server starts it)", arg: /^[/~]/, need: true, run: async (dir) => (await import("../core/holders/holders.ts")).Hold.main(dir ?? "") },
  { use: "keep <dir>", about: "a command's keeper (the device starts it)" },
  { use: "message <mon> <text>", about: "a script's message to a mon (as MONLAND_TOKEN's mon, at MONLAND_URL; - reads stdin)" },
  { use: "notify <text> [--url U]", about: "a script's notification to your browsers" },
  { use: "submon", about: "a script's submons, as its token's mon's", kids: [
    { use: "start --task <file|->", about: "start one; --name, --model, --effort, --parts bare|view,pins,devices,skills,mcp,browser, --repo, --base, --branch, --no-write, --report none|mon, --ephemeral, --wait (print its result once done)" },
    { use: "send <name> <text> [--queue]", about: "a message to it (- reads stdin)" },
    { use: "read <name> [--after N] [--n N]", about: "its state, result and latest lines" },
    { use: "stop <name> [--why W]", about: "stop it" },
    { use: "list", about: "the mon's submons" },
    { use: "archive <name> [--force]", about: "remove its folder, keep its record" },
  ] },
  { use: "addon <addon> <command>", about: "a script's call of a command an addon has for scripts (a mon's addon tool lists them); --<input> <text>, @file or - (stdin), --timeout <s> (60, at most 300); exits 1 refused or failed, 3 out of time, 4 no server, 10 and up as the addon says" },
  { use: "token", about: "the tokens scripts sign in with, each acting as one mon (on the server's computer)", kids: [
    { use: "create --mon <mon> [--name N]", about: "make one, shown only then" },
    { use: "list", about: "the tokens" },
    { use: "revoke <id>", about: "revoke one" },
  ] },
  { use: "update", about: "bump the Agent SDK in your Monland clone, test it and deploy it (`monland update help`)" },
  { use: "version", about: "this Monland's version", run: () => console.log("monland " + VERSION) },
  { use: "help", about: "this" },
] };

const key = (c: Cmd) => c.use.split(" ")[0];

function rows(c: Cmd, head: string, depth: number): [string, string][] {
  return [["  ".repeat(depth) + head, c.about], ...(c.kids ?? []).flatMap((k) => rows(k, k.use, depth + 1))];
}

const words = REST[0] === "-v" || REST[0] === "--version" ? ["version", ...REST.slice(1)] : [...REST];
const help = ARGS.some((a) => HELPS.includes(a)) || ARGS.length === 0;
let cmd = TREE;
const trail = ["monland"];
while (words.length > 0) {
  const next = cmd.kids?.find((k) => key(k) === words[0]);
  if (next === undefined) {
    break;
  }
  cmd = next;
  trail.push(key(next));
  words.shift();
}
const part = trail[1] === "device" || trail[1] === "serve" ? trail[1] : null;
const daemon = FLAG.has("-d") ? cmd.kids?.find((k) => key(k) === "-d") : undefined;
if (daemon !== undefined) {
  cmd = daemon;
  trail.push("-d");
}

if (ENV.MONLAND_SUPERVISOR !== undefined) {
  (await import("../core/service/service.ts")).watch(ENV.MONLAND_SUPERVISOR, part ?? undefined);
}

const service_run = FLAG.has("--service") && trail.length === 2 && FLAG.size === 1 ? part : null;
const arg = words[0];
const fits =
  cmd.run !== undefined &&
  words.length <= (cmd.arg ? 1 : 0) &&
  (arg === undefined ? !cmd.need : cmd.arg?.test(arg) === true) &&
  (URL_ === undefined || cmd.url === true) &&
  [...FLAG].every((f) => (f === "-d" && daemon !== undefined) || (f === "-f" && cmd.follow === true) || (f === "--service" && service_run !== null)) &&
  (SETS.length === 0 || service_run !== null);

// a script's commands read their own arguments, a text of any words
const scripted = ["message", "notify", "submon", "addon", "token"].includes(process.argv[2]) ? TREE.kids?.find((k) => key(k) === process.argv[2]) : undefined;
if (scripted !== undefined) {
  const raw = process.argv.slice(2);
  const asked = HELPS.includes(raw[1] ?? "") || (scripted.kids !== undefined && HELPS.includes(raw[2] ?? ""));
  const code = asked || raw.length === 1 ? 2 : raw[0] === "token" ? (await import("../features/scripts/scripts.ts").catch(refused)).Tokens.cli(raw.slice(1)) : await (await import("../features/scripts/scripts.ts").catch(refused)).Remote.main(raw);
  if (code === 2) {
    const all = rows(scripted, "monland " + scripted.use, 0);
    const width = Math.max(31, ...all.map(([use]) => use.length + 2));
    console.log(all.map(([use, about]) => use.padEnd(width) + about).join("\n"));
  }
  process.exit(asked ? 0 : code);
}

if (REST[0] === "update") {
  process.exit(await (await import("./update.ts").catch(refused)).update(help ? ["help"] : ARGS.slice(ARGS.indexOf("update") + 1)));
} else if (help || !fits) {
  const head = trail.length === 1 ? TREE.use : [...trail.slice(0, -1), cmd.use].join(" ");
  const all = rows(cmd, head, 0);
  const width = Math.max(31, ...all.map(([use]) => use.length + 2));
  console.log(all.map(([use, about]) => use.padEnd(width) + about).join("\n"));
  process.exitCode = help ? 0 : 2;
} else if (service_run !== null) {
  await (await import("../core/service/service.ts")).supervise(service_run, REST.slice(1).concat(URL_ ?? []));
} else {
  await Promise.resolve(cmd.run?.(arg)).catch(refused);
}
