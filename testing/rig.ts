// What the suite's tests that run Monland itself share: a Monland server of
// their own (its own data folder and port, signed in), the fake models
// (testing/fake, started by test.sh) steered as `fake` does, test repos,
// and the processes running.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Browser, BrowserContext, BrowserContextOptions } from "playwright-core";
import { z } from "zod";
import type { Launch } from "../core/model/model.ts";
import { Hold } from "../core/holders/holders.ts";
import { delivery_text } from "../lib/delivery.ts";
import { RECORD } from "../protocol/command.ts";
import { VERSION } from "../protocol/hold.ts";
import type { Put } from "../protocol/addon.ts";
import type { MonRow, State, SubmonRow } from "../protocol/app.ts";
import { get } from "../lib/json.ts";
import { sweep } from "../lib/proc.ts";
import type { Vendor } from "../lib/pick.ts";
import { claude_code } from "./fake/claude.ts";
import { ACCOUNT, EMAIL, type Order } from "./fake/server.ts";

export const ROOT = path.resolve(import.meta.dir, "..");
const CONTROL = "http://127.0.0.1:9999";
const CLI_BEFORE_FOLDERS = "Cli.ts";

type Json = Record<string, unknown>;

type Told = { seq: number; at: number; ev: Json & { k: string } };

// how a test starts its work: a submon its mon starts with the
// submon tool, on Claude Code, or (codex) on Codex
type Via = "submon" | "codex";
export const VIAS: Via[] = ["submon", "codex"];

// a shell command as the model of via calls it; outside: it writes past
// the workspace (a worktree's git folder), so Codex asks to run it outside
// its sandbox
export function shell(via: Via, command: string, outside = false): [string, unknown] {
  return via !== "codex" ? ["Bash", { command }] : ["exec_command", { cmd: command, ...(outside ? { sandbox_permissions: "require_escalated", justification: "It commits." } : {}) }];
}

// a new file as the model of via writes it
export function write(via: Via, file: string, content: string): [string, unknown] {
  return via !== "codex" ? ["Write", { file_path: file, content }] : ["apply_patch", "*** Begin Patch\n*** Add File: " + file + "\n+" + content + "\n*** End Patch\n"];
}

// a submon task's model for via: Codex's on its ChatGPT plan for codex
export function model(via: Via): Record<string, string> {
  return via === "codex" ? { model: "gpt-9-vega" } : {};
}

// the servers and devices a test file started, killed after it
// (afterAll(down)), so a failed test leaves none running
const UP: Monland[] = [];
const DEVICES: Device[] = [];

type Page = {
  status: string; limited: string | null; until: number | null; worktree: string; archived: boolean; timers: Array<{ id: string; at: string }>;
  task: string; model: string; effort: string; meter: { tokens: number; window: number } | null;
  runs: Array<{ n: number; message: string; status: string; attempts: number; why: string; result: string }>;
  messages: Array<{ id: string; heard: number }>; puts: Put[]; log: Told[];
};

export async function until<T>(what: string, f: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 20000): Promise<T> {
  const end = Date.now() + ms;
  let last = "";
  while (Date.now() < end) {
    try {
      const v = await f();
      if (v !== null && v !== undefined && v !== false) {
        return v;
      }
    } catch (err) {
      last = ": " + (err instanceof Error ? err.message : JSON.stringify(err));
    }
    await Bun.sleep(50);
  }
  throw new Error("timed out waiting for " + what + last);
}

export const fake = {
  // the next model call whose newest message has match gets order
  async next(match: string, order: Order): Promise<void> {
    await fetch(CONTROL + "/queue", { method: "POST", body: JSON.stringify({ ...order, match }) });
  },
  // the next part of the reply to the call whose newest message has match
  async release(match: string): Promise<void> {
    await fetch(CONTROL + "/release?match=" + encodeURIComponent(match));
  },
  // the requests whose newest message (a connector's: its tool call) has
  // match, with the first 120 characters of it, the tools offered and the
  // credential sent; model "" for a connector's
  async seen(match: string): Promise<Array<{ at: string; vendor: string; path: string; model: string; answer: string; latest: string; tools: string[]; auth: string }>> {
    const res = await fetch(CONTROL + "/log?match=" + encodeURIComponent(match));
    return ((await res.json()) as { log: Array<{ at: string; vendor: string; path: string; model: string; answer: string; latest: string; tools: string[]; auth: string }> }).log;
  },
  // what the latest model call whose newest message has match was sent,
  // message by message
  async last(match: string): Promise<Array<{ role: string; text: string }>> {
    const r = (await (await fetch(CONTROL + "/last?match=" + encodeURIComponent(match))).json()) as { log: Array<{ said: Array<{ role: string; text: string }> }> };
    return r.log[0]?.said ?? [];
  },
  async list(vendor: Vendor, own: string, models: string[] | "garbled" | null, wait = 0): Promise<void> {
    await fetch(CONTROL + "/models", { method: "POST", body: JSON.stringify({ vendor, own, models, wait }) });
  },
  // every answer to the credentials of own (Monland.own) cut from now on
  async cutting(own: string): Promise<void> {
    await fetch(CONTROL + "/cutting?own=" + own);
  },
  // the usage limits a test's order set to reset at until reset now
  async lift(until: number): Promise<void> {
    await fetch(CONTROL + "/lift?until=" + until);
  },
  // the pushes the fake push service took for the endpoint at path
  async pushes(path: string): Promise<Array<{ headers: Record<string, string>; body: string }>> {
    return ((await (await fetch(CONTROL + "/pushes?path=" + encodeURIComponent(path))).json()) as { pushes: Array<{ headers: Record<string, string>; body: string }> }).pushes;
  },
  // the whole body of the latest model call whose newest message has match
  async body(match: string): Promise<unknown> {
    const r = (await (await fetch(CONTROL + "/last?match=" + encodeURIComponent(match))).json()) as { log: Array<{ body: unknown }> };
    return r.log[0]?.body ?? null;
  },
};

// a port no other test server takes (claimed with a folder in the suite's
// temp folder, which every test file shares), below the range connections
// take theirs from
function port(): number {
  const claimed = path.join(os.tmpdir(), "ports");
  fs.mkdirSync(claimed, { recursive: true });
  for (let p = 20000; p < 32768; p++) {
    try {
      fs.mkdirSync(path.join(claimed, String(p)));
      return p;
    } catch {}
  }
  throw new Error("no port left");
}

// a mon's submon is on a task of its list, a lead's on the lead's
export const ON_A_TASK = { on: "The work at hand", as: "Builder" };
export const ON_ITS_TASK = { as: "Helper" };

// the mon's chat and summaries run on Monland's own loop, so a turn starts
// no Claude Code and a usage limit on claude-sub doesn't stop them: work
// submons (submons()) run Claude Code on claude-sub all
// the same. A test of the chat on claude-sub passes SUB.
const CHAT = "openai-api:gpt-9-vega:low:slow";
const SUB_MODEL = "claude-sub:haiku-7.1:low:slow";
export const SUB = { default_model: SUB_MODEL, summary_model: SUB_MODEL };
const CODEX_CHAT = "claude-api:haiku-7.1:low:slow";

export function claude_at(file: string, version: string): string {
  const [real] = fs.globSync("node_modules/@anthropic-ai/claude-agent-sdk-*/claude", { cwd: ROOT });
  claude_code(path.join(ROOT, real), file, version);
  return file;
}

// one server's own route to the vendors' hosts, to cut it alone
class Line {
  private readonly file: string;
  private readonly at: string;
  readonly within: string[];

  constructor(port: number, private readonly hosts: string[]) {
    this.file = path.join(os.tmpdir(), "hosts-" + port);
    this.at = "127.1." + (port >> 8) + "." + (port & 255);
    this.within = ["unshare", "--mount", "sh", "-c", "mount --bind " + this.file + " /etc/hosts && exec \"$@\"", "sh"];
    this.back();
  }

  cut(): void {
    this.named(false);
    ip("route", "add", "unreachable", this.at, "table", "local");
    Bun.spawnSync(["ss", "-K", "dst", this.at]);
  }

  back(): void {
    ip("route", "del", "unreachable", this.at, "table", "local");
    this.named(true);
  }

  // written in place, as the mounts are of the file itself
  private named(on: boolean): void {
    const others = fs.readFileSync("/etc/hosts", "utf8").split("\n").map((l) => l.split(" ").filter((name) => !this.hosts.includes(name)).join(" "));
    fs.writeFileSync(this.file, [...others, ...(on ? [this.at + " " + this.hosts.join(" ")] : []), ""].join("\n"));
  }
}

function field(page: string, name: string): string {
  return new RegExp('name="' + name + '" value="([^"]+)"').exec(page)?.[1] ?? "";
}

function ip(...args: string[]): void {
  Bun.spawnSync(["ip", ...args], { stderr: "ignore" });
}

// a Monland server on a data folder of its own, with fake sign-ins to
// Claude; root: the checkout it runs (another version's, see older())
export class Monland {
  proc: Bun.Subprocess | null = null;
  cookie = "";
  mon = "";
  readonly url: string;
  readonly home: string;
  built: string | null = null;
  under: string[] = [];
  line: Line | null = null;
  private readonly opened: BrowserContext[] = [];
  // in each of its credentials
  readonly own = tag();

  private constructor(readonly dir: string, readonly port: number, public root: string) {
    this.url = "http://127.0.0.1:" + port;
    this.home = path.dirname(dir);
  }

  get cli(): string {
    const cli = path.join(this.root, "ops/cli.ts");
    return fs.existsSync(cli) ? cli : path.join(this.root, CLI_BEFORE_FOLDERS);
  }

  private get program(): string[] {
    return this.built === null ? ["bun", this.cli] : [this.built];
  }

  // more: config.json's settings beyond the suite's own; root: the checkout
  // the server runs from; keys: its API keys (keys.json); over: the hosts it
  // has a line of its own to (line); under: what its programs run under (Load)
  static async up(more: Json = {}, root = ROOT, keys: Json = {}, over: string[] = [], under: string[] = []): Promise<Monland> {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "monland-"));
    const k = new Monland(path.join(home, ".monland"), port(), root);
    k.under = under;
    UP.push(k);
    k.line = over.length > 0 ? new Line(k.port, over) : null;
    // sign-ins and a key of its own, as the fake keeps a usage limit per credential
    const own = k.own;
    claude_signed(path.join(k.home, ".claude"), path.join(k.home, ".claude.json"), own);
    chatgpt_signed(path.join(k.dir, "chatgpt.json"), own);
    fs.writeFileSync(path.join(k.dir, "config.json"), JSON.stringify({ owner: "tester@example.com", vendors: "claude-sub,openai-api", default_model: CHAT, summary_model: CHAT, ...more }));
    fs.writeFileSync(path.join(k.dir, "keys.json"), JSON.stringify({ openai: "sk-proj-test-" + own, ...keys }));
    await k.start();
    await k.login();
    const mons = (await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string }> };
    k.mon = mons.mons[0].id;
    return k;
  }

  // a server for work via: for codex, one whose submons on gpt-9-vega run
  // Codex on its ChatGPT plan, its chat on an API key of another vendor's,
  // so a usage limit Codex meets leaves the chat be
  static async on(via: Via, more: Json = {}, over: string[] = []): Promise<Monland> {
    return via !== "codex" ? await Monland.up(more, ROOT, {}, over) : await Monland.up({ vendors: "claude-sub,claude-api,openai-sub", default_model: CODEX_CHAT, summary_model: CODEX_CHAT, ...more }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() }, over);
  }

  env(): Record<string, string> {
    return { ...(process.env as Record<string, string>), HOME: this.home, MONLAND_DIR: this.dir };
  }

  // a server started on this data folder; up: once it serves
  spawn(): Bun.Subprocess {
    const log = fs.openSync(path.join(this.home, "serve.log"), "a");
    const proc = Bun.spawn([...(this.line?.within ?? []), ...this.under, ...this.program, "serve", String(this.port)], { cwd: this.home, env: this.env(), stdio: ["ignore", log, log] });
    fs.closeSync(log);
    return proc;
  }

  async start(): Promise<void> {
    this.proc = this.spawn();
    await until("the server on " + this.port, () => this.up());
  }

  async up(): Promise<boolean> {
    return (await fetch(this.url + "/").catch(() => null))?.status === 200;
  }

  async context(browser: Browser, options?: BrowserContextOptions): Promise<BrowserContext> {
    const ctx = await browser.newContext(options);
    this.opened.push(ctx);
    return ctx;
  }

  async crash(sig: "SIGKILL" | "SIGTERM" = "SIGKILL"): Promise<void> {
    const p = this.proc;
    this.proc = null;
    p?.kill(sig);
    await p?.exited;
  }

  async kill(sig?: "SIGKILL" | "SIGTERM"): Promise<void> {
    await this.crash(sig);
    await Promise.all(this.opened.splice(0).map((ctx) => ctx.close()));
  }

  code(): string {
    const out = Bun.spawnSync([...this.program, "serve", "login"], { env: this.env() }).stdout.toString();
    return /\b(\d{6})\b/.exec(out)?.[1] ?? out;
  }

  async login(): Promise<void> {
    const code = this.code();
    const res = await fetch(this.url + "/auth", { method: "POST", body: new URLSearchParams({ code }), redirect: "manual" });
    this.cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("monland=")) ?? "";
    if (this.cookie === "") {
      throw new Error("sign-in failed: " + res.status + " " + code);
    }
  }

  // a computer asks to be let in: its request, the code it shows, and its key
  async asks(what = "the device attic-pc"): Promise<{ t: string; code: string; key: string }> {
    const key = crypto.randomUUID().repeat(2);
    const res = await fetch(this.url + "/api/login", { method: "POST", body: JSON.stringify({ key, what }) });
    const { ticket, code } = z.object({ ticket: z.string(), code: z.string() }).parse(await res.json());
    return { t: ticket, code, key };
  }

  async let_in(t: string, code: string): Promise<void> {
    await this.answer(await (await fetch(this.url + "/auth?t=" + t, { headers: this.person() })).text(), code);
  }

  async let_in_typed(code: string): Promise<void> {
    const add = await (await fetch(this.url + "/auth", { headers: this.person() })).text();
    await this.answer(await (await fetch(this.url + "/auth", { method: "POST", headers: this.person(), body: new URLSearchParams({ key: field(add, "key"), code }) })).text(), code);
  }

  private async answer(question: string, pick: string): Promise<void> {
    await fetch(this.url + "/auth", { method: "POST", headers: this.person(), body: new URLSearchParams({ request: field(question, "request"), key: field(question, "key"), pick }) });
  }

  private person(): Record<string, string> {
    return { cookie: this.cookie, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  }

  async api(method: string, p: string, body?: unknown): Promise<{ status: number; json: Json }> {
    const res = await fetch(this.url + p, { method, headers: { cookie: this.cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: unknown = { text };
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json: json as Json };
  }

  link(more = "", headers: Record<string, string> = {}): WebSocket {
    const wire = /WIRE = (\d+)/.exec(fs.readFileSync(path.join(this.root, "protocol/app.ts"), "utf8"))?.[1] ?? "";
    return new WebSocket(this.url.replace("http", "ws") + "/ws?wire=" + wire + more, { headers: { cookie: this.cookie, ...headers } } as unknown as string[]);
  }

  // the mon's chat state as the app is told it as it opens
  async state(): Promise<State> {
    const ws = this.link("&mon=" + this.mon);
    try {
      return await new Promise<State>((ok) => {
        ws.onmessage = (m) => {
          const msg: unknown = String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : null;
          if (get(msg, "$") === "state") {
            ok(msg as State);
          }
        };
      });
    } finally {
      ws.close();
    }
  }

  async team(): Promise<MonRow[]> {
    const ws = this.link();
    try {
      return await new Promise<MonRow[]>((ok) => {
        ws.onmessage = (m) => {
          const msg: unknown = String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : null;
          if (get(msg, "$") === "team") {
            ok(get(msg, "mons") as MonRow[]);
          }
        };
      });
    } finally {
      ws.close();
    }
  }

  async listed(mon = this.mon): Promise<SubmonRow[]> {
    return (await this.team()).find((m) => m.id === mon)?.submons ?? [];
  }

  // a message from the owner into a mon's chat, as the app sends one
  async tell(text: string, mon = this.mon): Promise<void> {
    const res = await fetch(this.url + "/api/act?$=say&id=" + crypto.randomUUID() + "&sizes=&mon=" + mon, { method: "POST", headers: { cookie: this.cookie }, body: text });
    if (res.status !== 200) {
      throw new Error("tell: " + res.status + " " + await res.text());
    }
  }

  // a device of this server's: monland device in a home of its own, signed in,
  // once the server has used it; mcp: the MCP servers it runs; skills: its
  // skills, by name, each with its description
  async device(name: string, mcp: Json = {}, skills: Record<string, string> = {}): Promise<Device> {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "device-"));
    for (const [skill, description] of Object.entries(skills)) {
      fs.mkdirSync(path.join(home, ".agents", "skills", skill), { recursive: true });
      fs.writeFileSync(path.join(home, ".agents", "skills", skill, "SKILL.md"), "---\nname: " + skill + "\ndescription: " + description + "\n---\n");
    }
    fs.mkdirSync(path.join(home, ".config", "monland"), { recursive: true });
    fs.mkdirSync(path.join(home, ".monland"), { recursive: true });
    fs.writeFileSync(path.join(home, ".monland", "config.json"), JSON.stringify({ mcp }));
    fs.writeFileSync(path.join(home, ".config", "monland", "device.json"), JSON.stringify({ name, work: path.join(home, "work") }));
    const d = new Device(home, this);
    let out = "";
    void (async () => {
      for await (const chunk of d.start().stdout.pipeThrough(new TextDecoderStream())) {
        out += chunk;
      }
    })();
    const [, t, a, b] = await until("its sign-in", () => /auth\?t=(\S+)\s+(\d{3}) (\d{3})/.exec(out));
    await this.let_in(t, a + b);
    await until("the server using " + name, () => d.used());
    return d;
  }

  // a second device on of's sign-in, under another name, as a copy of its
  // config makes one, once the server has used it
  async twin(of: Device, name: string): Promise<Device> {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "device-"));
    const conf = JSON.parse(fs.readFileSync(path.join(of.home, ".config", "monland", "device.json"), "utf8")) as Json;
    fs.mkdirSync(path.join(home, ".config", "monland"), { recursive: true });
    fs.writeFileSync(path.join(home, ".config", "monland", "device.json"), JSON.stringify({ ...conf, name, work: path.join(home, "work") }));
    const d = new Device(home, this);
    d.start();
    await until("the server using " + name, () => d.used());
    return d;
  }

  async turn_report(said_with: string): Promise<string> {
    const asked = async (what: Promise<unknown>) => JSON.stringify(await Promise.race([what.catch(String), Bun.sleep(3000).then(() => "no answer in 3 s")]));
    const [said, turn, calls] = await Promise.all([
      asked(chat(this).then((all) => all.slice(all.findIndex((m) => m.text.includes(said_with))))),
      asked(this.state().then(({ busy, wait, queue }) => ({ busy, wait, queue }))),
      asked(fake.seen(said_with).then((all) => all.map(({ at, answer }) => ({ at, answer })))),
    ]);
    return ["chat: " + said, "turn: " + turn, "model calls: " + calls, "serve.log: " + fs.readFileSync(path.join(this.home, "serve.log"), "utf8").slice(-2000)].join("\n");
  }

  // a submon or several its mon starts in one call of the submon tool, each
  // on its task's options, by default on claude-sub's haiku-7.1
  async submons(...tasks: Json[]): Promise<Submon[]> {
    const t = tag();
    await fake.next(t + ": start", { what: "tool", calls: [["submon", { action: "start", tasks: tasks.map((task) => ({ model: "haiku-7.1", todo: ON_A_TASK, ...task })) }]] });
    await this.tell(t + ": start");
    return await Promise.all(tasks.map(async (task) => {
      const row = await until("submon " + String(task.name), async () => (await this.listed()).find((x) => x.name === task.name)).catch(async (err: unknown) => {
        throw new Error((err as Error).message + "\n" + await this.turn_report(t), { cause: err });
      });
      const s = new Submon(this, row.id, row.name);
      s.worktree = (await s.page()).worktree;
      return s;
    }));
  }

  // a submon its mon starts on repo, from main (codex: on Codex, the
  // server one of on("codex"))
  async work(via: Via, name: string, prompt: string, repo: string, more: Json = {}): Promise<Submon> {
    return (await this.submons({ task: prompt, name, repo, base: "main", ...model(via), ...more }))[0];
  }
}

// a device's home, and its scratch folder, where its jobs run
class Device {
  readonly scratch: string;
  proc: Bun.Subprocess<"ignore", "pipe", "ignore"> | null = null;

  constructor(readonly home: string, readonly k: Monland) {
    DEVICES.push(this);
    this.scratch = path.join(home, ".monland", "scratch");
  }

  // monland device run in its home, on its server (signed in once it was)
  start(): Bun.Subprocess<"ignore", "pipe", "ignore"> {
    const conf = path.join(this.home, ".config");
    this.proc = Bun.spawn([...this.k.under, "bun", this.k.cli, "device", this.k.url], { cwd: this.home, env: { ...process.env as Record<string, string>, HOME: this.home, MONLAND_DIR: path.join(this.home, ".monland"), XDG_CONFIG_HOME: conf }, stdio: ["ignore", "pipe", "ignore"] });
    return this.proc;
  }

  async kill(): Promise<void> {
    this.proc?.kill("SIGKILL");
    await this.proc?.exited;
    this.proc = null;
  }

  end(): void {
    this.proc?.kill("SIGKILL");
    const top = path.join(this.home, ".monland", "commands");
    for (const name of fs.existsSync(top) ? fs.readdirSync(top) : []) {
      sweep(RECORD.parse(JSON.parse(fs.readFileSync(path.join(top, name, "command.json"), "utf8"))).unit, "SIGKILL");
    }
  }

  // whether a server has run a job on it since forget()
  used(): boolean {
    return fs.existsSync(path.join(this.scratch, "main"));
  }

  forget(): void {
    fs.rmSync(path.join(this.scratch, "main"), { recursive: true, force: true });
  }
}

export class Submon {
  worktree = "";

  constructor(readonly k: Monland, readonly id: string, readonly name: string) {}

  // the start of a wake it sends its mon
  woke(body: string): string {
    return delivery_text("submon", this.name, body);
  }

  get dir(): string {
    return path.join(this.k.dir, "submons", this.id);
  }

  async page(): Promise<Page> {
    const r = await this.k.api("GET", "/api/submons/" + this.id + "?n=1000");
    if (r.status !== 200) {
      throw new Error("session " + this.id + ": " + r.status);
    }
    return r.json as unknown as Page;
  }

  async status(want: string, ms?: number): Promise<Page> {
    return await until(this.name + " " + want, async () => {
      const p = await this.page();
      return p.status === want ? p : null;
    }, ms);
  }

  async say(text: string, request: string, mode = "steer"): Promise<{ status: number; json: Json }> {
    return await this.k.api("POST", "/api/submons/" + this.id + "/say", { text, request, mode });
  }

  // what its holder logged, read with the server down too
  logged(): ReturnType<typeof Hold.told> {
    return Hold.told(this.dir);
  }

  // a command waiting, see gate(), let go (the server may be down)
  open(gate: string): void {
    fs.writeFileSync(path.join(this.worktree, gate), "");
  }

  // its holder's process, while one runs
  holder(): number | null {
    return procs().find((p) => p.cmd.includes(" hold " + this.dir))?.pid ?? null;
  }
}

// a checkout of the last commit whose holders spoke the wire's version
// before this one's (Wire's VERSION), so a test can start its server and
// holders; made once per test file
let OLDER: string | null = null;
export function older(): string {
  OLDER ??= checkout(git(ROOT, "log", "--reverse", "--format=%H", "-S", "export const VERSION = " + VERSION + ";", "--", "protocol/hold.ts", "Wire.ts").split("\n")[0] + "^");
  return OLDER;
}

export function last_before_requests(): string {
  return checkout(git(ROOT, "log", "--reverse", "--format=%H", "--diff-filter=A", "--", "core/auth/requests.ts").split("\n")[0] + "^");
}

let UNLISTED: string | null = null;
export function last_before_submon_commands(): string {
  UNLISTED ??= checkout(git(ROOT, "log", "--reverse", "--format=%H", "--diff-filter=A", "--", "core/commands/within.ts").split("\n")[0] + "^");
  return UNLISTED;
}

export function last_before_addons(): string {
  const dir = checkout(git(ROOT, "log", "-1", "--format=%H", "--diff-filter=D", "--", "core/extensions/store.ts") + "^");
  fs.symlinkSync(path.join(ROOT, "addons/browser/node_modules"), path.join(dir, "extensions/browser/node_modules"));
  return dir;
}

export function last_before_links(): string {
  return checkout(git(ROOT, "log", "--reverse", "--format=%H", "--diff-filter=A", "--", "core/addons/links.ts").split("\n")[0] + "^");
}

function checkout(commit: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "older-"));
  const r = Bun.spawnSync(["sh", "-c", "git -C \"$1\" archive \"$2\" | tar -x -C \"$3\"", "sh", ROOT, commit, dir], { stderr: "pipe" });
  if (r.exitCode !== 0 || commit === "^") {
    throw new Error("no checkout of " + commit + ": " + r.stderr.toString());
  }
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
  fs.mkdirSync(path.join(dir, "ui"), { recursive: true });
  fs.symlinkSync(path.join(ROOT, "ui", "dist"), path.join(dir, "ui", "dist"));
  return dir;
}

export async function down(): Promise<void> {
  DEVICES.splice(0).forEach((d) => d.end());
  await Promise.all(UP.splice(0).map((k) => k.kill()));
}

// a Claude Code config folder signed in to the fake's account, with the
// account in its global config (global) as `claude auth login` keeps it:
// without it, Claude Code fetches it while its first requests go out,
// which then lack it
function claude_signed(dir: string, global: string, own: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-test-" + own, refreshToken: "sk-ant-ort01-test-" + own, expiresAt: 4102444800000, scopes: ["user:inference", "user:profile", "user:sessions:claude_code", "user:mcp_servers"], subscriptionType: "max" } }));
  fs.writeFileSync(global, JSON.stringify({ oauthAccount: { accountUuid: ACCOUNT, emailAddress: EMAIL, organizationUuid: ACCOUNT } }));
}

// whether a Claude Code on home's personal Claude sign-in (signed,
// Monland.up) asked the fake for its feature flags
export async function flags_asked(home: string): Promise<boolean> {
  const own = (JSON.parse(fs.readFileSync(path.join(home, ".claude", ".credentials.json"), "utf8")) as { claudeAiOauth: { accessToken: string } }).claudeAiOauth.accessToken;
  return (await fake.seen("")).some((x) => x.path.startsWith("/api/eval/") && x.auth === "Bearer " + own);
}

// another Claude account's folder (Config.claude_dir), signed in
export function account_signed(dir: string, own = crypto.randomUUID().slice(0, 8)): string {
  claude_signed(dir, path.join(dir, ".claude.json"), own);
  return dir;
}

// a ChatGPT sign-in, as `monland serve chatgpt login` keeps it, its account
// own
function chatgpt_signed(file: string, own: string): void {
  const jwt = (claims: object) => [{ alg: "none" }, { exp: Math.floor(Date.now() / 1e3) + 10 * 86400, ...claims }].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".fake";
  const auth = { "https://api.openai.com/auth": { chatgpt_account_id: own, chatgpt_plan_type: "plus" } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: jwt({ email: EMAIL, ...auth }), access_token: jwt(auth), refresh_token: "rt_" + own, account_id: own }, last_refresh: new Date().toISOString() }));
}

// a data folder signed in to Claude and ChatGPT and keyed for both APIs,
// each credential its own, as the fake keeps a usage limit per credential;
// it's the home of what runs on it too (hold), so the personal Claude
// account's folder is its .claude
export function signed(dir: string): string {
  const own = crypto.randomUUID().slice(0, 8);
  claude_signed(path.join(dir, ".claude"), path.join(dir, ".claude.json"), own);
  fs.writeFileSync(path.join(dir, "keys.json"), JSON.stringify({ anthropic: "sk-ant-api03-test-" + own, openai: "sk-proj-test-" + own }));
  chatgpt_signed(path.join(dir, "chatgpt.json"), own);
  return dir;
}

// a holder run on launch by hand, its first message (given: none, the
// launch's blocks are its context), no server linked to it but what
// meanwhile does: what it told, each with when, once its run is over; dir:
// the folder of a holder before it, whose run it goes on with, its stderr
// in its file stderr; env: its variables beyond the suite's and its home's
// (home); more: its start's fields beyond these
export async function hold(home: string, launch: Omit<Launch, "dir">, message: string, meanwhile = (_dir: string) => Promise.resolve(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-")), env: Record<string, string> = {}, more: object = {}): Promise<ReturnType<typeof Hold.told>> {
  const ends = () => Hold.told(dir).filter((x) => x.ev.k === "end").length;
  const before = ends();
  fs.writeFileSync(path.join(dir, "start.json"), JSON.stringify({ launch, message, tools: launch.tools, sock: path.join(dir, "hold.sock"), ...more }));
  const p = Bun.spawn(["bun", path.join(ROOT, "ops/cli.ts"), "hold", dir], { env: { ...process.env, MONLAND_DIR: home, HOME: home, ...env }, stdio: ["ignore", "ignore", Bun.file(path.join(dir, "stderr"))] });
  await meanwhile(dir);
  // with no server to take what it told, it would wait a minute to exit
  await until("its run over", () => ends() > before, 25000);
  p.kill("SIGKILL");
  await p.exited;
  return Hold.told(dir);
}

// a link to the holder in dir, once it listens: its socket file is there
// a moment before that
export function connect(dir: string, socket: Bun.SocketHandler<undefined>): Promise<Bun.Socket> {
  return until("its socket", () => Bun.connect({ unix: path.join(dir, "hold.sock"), socket }));
}

// what the server sends a holder: its hello, then msgs
export async function tell(dir: string, ...msgs: object[]): Promise<void> {
  const c = await connect(dir, { data: () => {} });
  c.write([{ $: "hello", ack: 0 }, ...msgs].map((m) => JSON.stringify(m) + "\n").join(""));
}

// a text of the test's own, so the fake's orders reach only its calls
export function tag(): string {
  return crypto.randomUUID().slice(0, 8);
}

// a shell command that runs till its session is let go (open), then prints
// name-done: a session at work for as long as the test needs
export function gate(name: string): string {
  return "until [ -f " + name + " ]; do sleep 0.05; done; echo " + name + "-done";
}

// whether a gate()'s command runs
export function waiting(name: string): boolean {
  return waiting_pids(name).length > 0;
}

export function waiting_pids(name: string): number[] {
  return running(new RegExp("until \\[ -f " + name + " \\]"));
}

// every process running (the suite has a process namespace of its own)
export function procs(): Array<{ pid: number; ppid: number; cmd: string }> {
  return fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d)).flatMap((d) => {
    try {
      const stat = fs.readFileSync("/proc/" + d + "/stat", "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const cmd = fs.readFileSync("/proc/" + d + "/cmdline", "utf8").replaceAll("\0", " ").trim();
      return state === "Z" ? [] : [{ pid: Number(d), ppid: Number(ppid), cmd }];
    } catch {
      return [];
    }
  });
}

// SIGKILLed; none found fails the test (process.kill(0) would kill the suite)
export function kill(pid: number | null | undefined): void {
  if (pid === null || pid === undefined || pid <= 0) {
    throw new Error("no such process");
  }
  process.kill(pid, "SIGKILL");
}

function running(pattern: RegExp): number[] {
  return procs().filter((p) => pattern.test(p.cmd)).map((p) => p.pid);
}

export function git(dir: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe" });
  return (r.stdout.toString() + r.stderr.toString()).trim();
}

// a repo with one commit on main, pushed to a bare origin beside it
export function repo(): string {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "repo-"));
  const dir = path.join(top, "app");
  git(top, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(top, "init", "-q", "-b", "main", "app");
  fs.writeFileSync(path.join(dir, "README.md"), "# Test app\n");
  for (const [k, v] of [["user.email", "test@example.com"], ["user.name", "test"]]) {
    git(dir, "config", k, v);
  }
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "start");
  git(dir, "remote", "add", "origin", path.join(top, "origin.git"));
  git(dir, "push", "-q", "origin", "main");
  return dir;
}

// a mon's chat as the app shows it: each message's kind and text
export async function chat(k: Monland, mon = k.mon): Promise<Array<{ kind: string; text: string }>> {
  const meta = (await k.api("GET", "/api/tree?mon=" + mon)).json as { count: number };
  if (meta.count === 0) {
    return [];
  }
  const keys = Array.from({ length: meta.count }, (_, i) => "-1." + i).join(",");
  const cards = (await k.api("GET", "/api/tree?mon=" + mon + "&get=" + keys)).json as unknown as Array<{ k?: string; t: string } | null>;
  return cards.flatMap((c) => (c === null ? [] : [{ kind: c.k ?? "", text: c.t }]));
}

// its messages from the one that starts with first on: none while that one
// isn't there yet, as a message told as a turn ends is logged a moment later
export async function since(k: Monland, first: string, mon = k.mon): Promise<Array<{ kind: string; text: string }>> {
  const all = await chat(k, mon);
  const at = all.findIndex((m) => m.text.startsWith(first));
  return at < 0 ? [] : all.slice(at);
}

const SAVED = z.looseObject({ timers: z.array(z.looseObject({ id: z.string(), at: z.string(), run: z.looseObject({ failed: z.number(), owed: z.string().nullable() }) })) });

function saved(k: Monland): { file: string; view: z.infer<typeof SAVED> } {
  const file = path.join(k.dir, "mons", k.mon, "chat.json");
  return { file, view: SAVED.parse(JSON.parse(fs.readFileSync(file, "utf8"))) };
}

export function timers(k: Monland): z.infer<typeof SAVED>["timers"] {
  return saved(k).view.timers;
}

// a run timer the mon schedules with its schedule tool, on device box,
// its cron yearly so it comes only when a test makes it due
export async function scheduled(k: Monland, t: string, command: string, more: Json = {}): Promise<string> {
  await fake.next(t + ": schedule", { what: "tool", calls: [["schedule", { action: "run", cron: "0 0 1 1 *", zone: "UTC", device: "box", command, ...more }]] });
  await k.tell(t + ": schedule");
  return (await until("its timer", () => timers(k).at(0))).id;
}

// a timer of the mon's due now: the server killed, the timer's time set
// past in its saved chat, and the server started again, which runs what
// came due while it was down (the time it set)
export async function due(k: Monland, id: string): Promise<string> {
  await k.kill();
  const { file, view } = saved(k);
  const at = new Date(Date.now() - 1000).toISOString();
  view.timers = view.timers.map((x) => (x.id === id ? { ...x, at } : x));
  fs.writeFileSync(file, JSON.stringify(view));
  await k.start();
  return at;
}

// how many messages in a mon's chat start with text
export async function said(k: Monland, text: string, mon = k.mon): Promise<number> {
  return (await chat(k, mon)).filter((m) => m.text.startsWith(text)).length;
}

export async function token(k: Monland, name: string, mon = k.mon): Promise<{ secret: string; id: string }> {
  const r = await k.api("POST", "/api/tokens", { mon: mon, name });
  return { secret: String(r.json.secret), id: String(r.json.id) };
}

export async function script_call(k: Monland, secret: string, method: string, p: string, body?: Json): Promise<{ status: number; json: Json }> {
  const res = await fetch(k.url + p, { method, headers: { ...(secret === "" ? {} : { authorization: "Bearer " + secret }), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: z.record(z.string(), z.unknown()).catch({}).parse(await res.json().catch(() => null)) };
}

const OLD = /\b(?:sub)?agents?\b|\bextensions?\b|\bworkers?\b|monhive|montroop|\btroop\b/gi;

const KEPT = [
  /\bAI agents?\b/g,
  /AGENTS\.md|\.agents\/skills|agent-browser|Agent SDK/g,
  /(?<![\w.])~?\/[^\s"'`\\,]+/g,
];

export function old_words(text: string): string[] {
  const left = KEPT.reduce((t, kept) => t.replace(kept, ""), text.replace(/<chat>[\s\S]*?<\/chat>/g, ""));
  return [...left.matchAll(OLD)].map((m) => left.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40));
}
