// Remote
// ======
// The CLI of scripts' calls (Scripts): `monland message`, `monland notify` and
// `monland submon`, each one call of the token's mon's tool, and `monland
// addon`, a call of an addon's command, as a client of the server at
// MONLAND_URL (by default this computer's device's, else this computer's),
// signed in with MONLAND_TOKEN (Token). A text given as - is read from stdin.
// 0: done; 1: the server said no, or the submon waited on failed or was
// stopped; 2: not a command. An addon's command also has 3: its time limit;
// 4: no server, or one in trouble; 10 to 99: the addon's own.

import * as fs from "node:fs";
import { Client } from "../../core/devices/devices.ts";
import { err_why } from "../../lib/err.ts";
import { get, list, str } from "../../lib/json.ts";
import { ENV } from "../../lib/env.ts";
import { COMMAND_S, LATE_EXIT } from "../../protocol/addon.ts";

type Said = { status: number; body: unknown };

class NoServer extends Error {}

const NO_SERVER_EXIT = 4;

// how long one wait asks for, in s (the server answers by WAIT_MOST)
const WAIT = 50;

// the flags a command takes a value after; the rest stand alone
const VALUED = ["--task", "--name", "--model", "--effort", "--parts", "--repo", "--base", "--branch", "--report", "--url", "--after", "--n", "--why"];
const ALONE = ["--wait", "--ephemeral", "--no-write", "--queue", "--force"];

// a command's words, and its flags; null: a flag it doesn't know, or one
// with no value
function read(argv: string[]): { words: string[]; flags: Map<string, string> } | null {
  const words: string[] = [];
  const flags = new Map<string, string>();
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    if (VALUED.includes(a) && k + 1 < argv.length) {
      flags.set(a, argv[++k]);
    } else if (ALONE.includes(a)) {
      flags.set(a, "");
    } else if (a.startsWith("--")) {
      return null;
    } else {
      words.push(a);
    }
  }
  return { words, flags };
}

// a text given, - for stdin
function text(given: string): string {
  return given === "-" ? fs.readFileSync(0, "utf8") : given;
}

async function call(method: "GET" | "POST", p: string, body?: object): Promise<Said> {
  const base = Client.server(undefined, Client.read());
  const token = ENV.MONLAND_TOKEN ?? "";
  if (token === "") {
    throw new Error("no MONLAND_TOKEN: make one with `monland token create --mon <mon>`, or in the app's settings");
  }
  let res: Response;
  try {
    res = await fetch(base + p, { method, headers: { ...Client.auth(token), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    throw new NoServer("can't reach the server at " + base + " (MONLAND_URL): " + err_why(err), { cause: err });
  }
  const got: unknown = await res.json().catch(() => null);
  return { status: res.status, body: got };
}

// a call's answer told: its text on stdout, or why not on stderr; 0: done
function told(said: Said): number {
  if (said.status !== 200) {
    console.error("monland: " + (str(get(said.body, "error")) ?? "HTTP " + said.status));
    return 1;
  }
  console.log(str(get(said.body, "text")) ?? "");
  return 0;
}

// a submon started, waited on till its run is over: its result on
// stdout, or why it failed or stopped on stderr
async function waited(id: string): Promise<number> {
  for (;;) {
    const said = await call("GET", "/api/script/submon/" + id + "?wait=" + WAIT);
    const status = str(get(said.body, "status"));
    if (said.status !== 200 || status === undefined) {
      return told(said);
    }
    if (status !== "running") {
      const ok = status === "done";
      (ok ? console.log : console.error)(ok ? str(get(said.body, "result")) ?? "" : "monland: " + str(get(said.body, "name")) + " " + status + ": " + (str(get(said.body, "why")) ?? ""));
      return ok ? 0 : 1;
    }
  }
}

// the submon tool's start, of one task, from flags
async function start(flags: Map<string, string>): Promise<number> {
  const task_file = flags.get("--task");
  if (task_file === undefined) {
    return 2;
  }
  const task: Record<string, unknown> = { task: task_file === "-" ? text("-") : fs.readFileSync(task_file, "utf8") };
  for (const [flag, key] of [["--name", "name"], ["--model", "model"], ["--effort", "effort"], ["--repo", "repo"], ["--base", "base"], ["--branch", "branch"], ["--report", "report"]]) {
    if (flags.has(flag)) {
      task[key] = flags.get(flag);
    }
  }
  const parts = flags.get("--parts");
  if (parts !== undefined) {
    task.parts = parts === "bare" ? [] : parts.split(",").map((p) => p.trim()).filter((p) => p !== "");
  }
  if (flags.has("--no-write")) {
    task.write = false;
  }
  if (flags.has("--ephemeral")) {
    task.ephemeral = true;
  }
  const said = await call("POST", "/api/script/submon", { action: "start", tasks: [task] });
  const id = str(get(list(get(said.body, "started"))[0], "id"));
  if (!flags.has("--wait") || said.status !== 200 || id === undefined) {
    return told(said);
  }
  console.error(str(get(said.body, "text")) ?? "");
  return await waited(id);
}

async function given(value: string): Promise<string> {
  return value === "-" ? await Bun.stdin.text() : value.startsWith("@") ? await Bun.file(value.slice(1)).text() : value;
}

async function addon([id, command, ...rest]: string[]): Promise<number> {
  const flags = new Map<string, string>();
  for (let k = 0; k < rest.length; k += 2) {
    const name = /^--([\w-]+)$/.exec(rest[k])?.[1];
    if (name === undefined || k + 1 === rest.length || flags.has(name)) {
      return 2;
    }
    flags.set(name, rest[k + 1]);
  }
  const s = Number(flags.get("timeout") ?? COMMAND_S.unless_said);
  if (!/^[a-z][a-z0-9-]*$/.test(id) || !/^[a-z][a-z0-9_]*$/.test(command) || !(s > 0 && s <= COMMAND_S.most)) {
    return 2;
  }
  flags.delete("timeout");
  const till = Date.now() + s * 1e3;
  setTimeout(() => {
    console.error("monland: " + id + " " + command + " took over " + s + " s.");
    process.exit(LATE_EXIT);
  }, s * 1e3);
  const args: Record<string, string> = {};
  for (const [name, value] of flags) {
    args[name] = await given(value);
  }
  const said = await call("POST", "/api/script/" + id + "__" + command + "?timeout=" + Math.max(1, till - Date.now()) / 1e3, args);
  return told(said) === 0 ? 0 : said.status >= 500 ? NO_SERVER_EXIT : Number(get(said.body, "exit") ?? 1);
}

// argv: the words after monland
export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === "addon") {
    return rest.length < 2 ? 2 : await addon(rest).catch((err: unknown) => {
      console.error("monland: " + err_why(err));
      return err instanceof NoServer ? NO_SERVER_EXIT : 1;
    });
  }
  const got = read(rest);
  if (got === null) {
    return 2;
  }
  const { words, flags } = got;
  try {
    if (cmd === "message" && words.length === 2) {
      return told(await call("POST", "/api/script/message", { mon: words[0], text: text(words[1]) }));
    }
    if (cmd === "notify" && words.length === 1) {
      return told(await call("POST", "/api/script/notify", { text: text(words[0]), url: flags.get("--url") ?? "" }));
    }
    if (cmd !== "submon") {
      return 2;
    }
    const [action, name, said] = words;
    const n = (flag: string) => (flags.has(flag) ? Number(flags.get(flag)) : undefined);
    const body: Record<string, Record<string, unknown> | undefined> = {
      list    : words.length === 1 ? {} : undefined,
      read    : words.length === 2 ? { name, after: n("--after"), n: n("--n") } : undefined,
      stop    : words.length === 2 ? { name, why: flags.get("--why") ?? "" } : undefined,
      archive : words.length === 2 ? { name, force: flags.has("--force") } : undefined,
      send    : words.length === 3 ? { name, text: text(said), mode: flags.has("--queue") ? "queue" : "steer", request: crypto.randomUUID() } : undefined,
    };
    if (action === "start" && words.length === 1) {
      return await start(flags);
    }
    const args = Object.hasOwn(body, action) ? body[action] : undefined;
    return args === undefined ? 2 : told(await call("POST", "/api/script/submon", { action, ...args }));
  } catch (err) {
    console.error("monland: " + err_why(err));
    return 1;
  }
}
