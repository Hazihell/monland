// Remote
// ======
// The script door's CLI (Script): `troop message`, `troop notify` and
// `troop subagent`, each one call of the token's mon's tool, as a client of
// the server at TROOP_URL (by default this computer's device's, else this
// computer's), signed in with TROOP_TOKEN (Token). A text given as - is read
// from stdin. 0: done; 1: the server said no, or the subagent waited on
// failed or was stopped; 2: not a command.

import * as fs from "node:fs";
import * as Client from "./Client.ts";
import { get, list, str } from "./Json.ts";

type Said = { status: number; body: unknown };

// how long one wait asks for, in s (the server answers by WAIT_MOST)
const WAIT = 50;

// the flags a command takes a value after; the rest stand alone
const VALUED = ["--brief", "--name", "--model", "--effort", "--context", "--repo", "--base", "--branch", "--report", "--url", "--after", "--n", "--why"];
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
  const token = process.env.TROOP_TOKEN ?? "";
  if (token === "") {
    throw new Error("no TROOP_TOKEN: make one with `troop token create --agent <mon>`, or in the app's settings");
  }
  let res: Response;
  try {
    res = await fetch(base + p, { method, headers: { ...Client.auth(token), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    throw new Error("can't reach the server at " + base + " (TROOP_URL): " + (err instanceof Error ? err.message : String(err)), { cause: err });
  }
  const got: unknown = await res.json().catch(() => null);
  return { status: res.status, body: got };
}

// a call's answer told: its text on stdout, or why not on stderr; 0: done
function told(said: Said): number {
  if (said.status !== 200) {
    console.error("troop: " + (str(get(said.body, "error")) ?? "HTTP " + said.status));
    return 1;
  }
  console.log(str(get(said.body, "text")) ?? "");
  return 0;
}

// a subagent started, waited on till its run is over: its result on
// stdout, or why it failed or stopped on stderr
async function waited(id: string): Promise<number> {
  for (;;) {
    const said = await call("GET", "/api/script/subagent/" + id + "?wait=" + WAIT);
    const status = str(get(said.body, "status"));
    if (said.status !== 200 || status === undefined) {
      return told(said);
    }
    if (status !== "running") {
      const ok = status === "done";
      (ok ? console.log : console.error)(ok ? str(get(said.body, "result")) ?? "" : "troop: " + str(get(said.body, "name")) + " " + status + ": " + (str(get(said.body, "why")) ?? ""));
      return ok ? 0 : 1;
    }
  }
}

// the subagent tool's start, of one task, from flags
async function start(flags: Map<string, string>): Promise<number> {
  const brief = flags.get("--brief");
  if (brief === undefined) {
    return 2;
  }
  const task: Record<string, unknown> = { task: brief === "-" ? text("-") : fs.readFileSync(brief, "utf8") };
  for (const [flag, key] of [["--name", "name"], ["--model", "model"], ["--effort", "effort"], ["--repo", "repo"], ["--base", "base"], ["--branch", "branch"], ["--report", "report"]]) {
    if (flags.has(flag)) {
      task[key] = flags.get(flag);
    }
  }
  const context = flags.get("--context");
  if (context !== undefined) {
    task.context = context === "bare" ? [] : context.split(",").map((p) => p.trim()).filter((p) => p !== "");
  }
  if (flags.has("--no-write")) {
    task.write = false;
  }
  if (flags.has("--ephemeral")) {
    task.ephemeral = true;
  }
  const said = await call("POST", "/api/script/subagent", { action: "start", tasks: [task] });
  const id = str(get(list(get(said.body, "started"))[0], "id"));
  if (!flags.has("--wait") || said.status !== 200 || id === undefined) {
    return told(said);
  }
  console.error(str(get(said.body, "text")) ?? "");
  return await waited(id);
}

// argv: the words after troop
export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const got = read(rest);
  if (got === null) {
    return 2;
  }
  const { words, flags } = got;
  try {
    if (cmd === "message" && words.length === 2) {
      return told(await call("POST", "/api/script/message", { agent: words[0], text: text(words[1]) }));
    }
    if (cmd === "notify" && words.length === 1) {
      return told(await call("POST", "/api/script/notify", { text: text(words[0]), url: flags.get("--url") ?? "" }));
    }
    if (cmd !== "subagent") {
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
    return args === undefined ? 2 : told(await call("POST", "/api/script/subagent", { action, ...args }));
  } catch (err) {
    console.error("troop: " + (err instanceof Error ? err.message : String(err)));
    return 1;
  }
}
