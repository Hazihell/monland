import * as child from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Options, Query, SDKMessage, SDKRateLimitInfo, SDKUserMessage, SpawnOptions, SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import * as Prompts from "./Prompts.ts";
import { AskAI, type Ask, type End, type Event, type Img, type Try } from "./AskAI.ts";
import { Agent, BUSY, TOO_LONG, type Emit } from "./Agent.ts";
import { Anthropic } from "./Anthropic.ts";
import { LIMIT, Limit, type Off } from "./Limit.ts";
import { live_push, type Live } from "./View.ts";
import * as config from "./Config.ts";
import { err_why } from "./Err.ts";
import { get, parse, text_of } from "./Json.ts";
import { HELD, MCP } from "./Wire.ts";

export const SUMS = 4;

// not WebFetch: except on a few docs sites, it hands Claude a second
// model's answer about the page (fetched by this computer), not the page
const WEB = ["WebSearch"];

// ToolSearch keeps the claude.ai connectors' tool definitions (~140k
// tokens with four of them) out of every call until Claude looks one up;
// Montroop's own tools stay loaded, by alwaysLoad in mcp()
const TOOLS = [...WEB, "ToolSearch"];

const MORE = ["Task", "DesignSync"];

// what every Claude Code of Montroop's runs with, a mon's or a submon's,
// beside the user's own settings: no updater (many sessions at once would
// each update the one binary) and no session title asked of its model
// (Montroop names its sessions)
export const CODE_ENV = {
  CLAUDE_AGENT_SDK_CLIENT_APP        : "montroop",
  DISABLE_AUTOUPDATER                : "1",
  CLAUDE_CODE_DISABLE_TERMINAL_TITLE : "1",
};

// the oldest Claude Code that takes its settings over stdin (settingsDelivery)
export const CODE_MIN = "2.1.327";

// the switches in the owner's Claude Code settings that turn its traffic
// beyond the model calls off, which hold for a mon's as for their own
const QUIET = ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_TELEMETRY", "DO_NOT_TRACK", "DISABLE_ERROR_REPORTING"];

// what else turns off what Claude Code does beyond calling the model; its
// prompt cache pinned to an hour (CLAUDE_CODE_PROMPT_CACHE_TTL comes
// before its own choice, which is an hour on a plan but 5 minutes under
// extra usage), as is our mark (inbox): the API refuses a 1h
// mark after a 5m one
const ENV = {
  CLAUDE_CODE_PROMPT_CACHE_TTL             : "1h",
  CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL    : "1h", // its side requests too
  CLAUDE_CODE_DISABLE_AUTO_MEMORY          : "1",
  CLAUDE_CODE_DISABLE_ATTACHMENTS          : "1", // "@path" in a message stays text
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS     : "1",
  DISABLE_AUTO_COMPACT                     : "1",
  CLAUDE_CODE_NO_MODEL_FALLBACK            : "1",
  CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK     : "1",
  CLAUDE_CODE_MAX_OUTPUT_TOKENS            : "128000",
  MCP_TIMEOUT                              : "60000", // connecting to Montroop's tools, whose list takes up to 5 s
  ...CODE_ENV,
};

// Claude Code's model slots, its side jobs' too: all the picked model
const MODEL_SLOTS = ["ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_SMALL_FAST_MODEL"];

const HOUR = { type: "ephemeral", ttl: "1h" };

const OUTLASTS_CLAUDE_CODES_MCP_TIMEOUT = 1e8;

const OFF = ["server_error", "overloaded", "billing_error", "account_on_hold", "oauth_org_not_allowed", "verification_required", "model_not_found"];

const BUSY_ERRORS = ["server_error", "overloaded"];

// the personal folder's files every other account's folder links to, so
// all of them run on the owner's one set of global settings
const SHARED = ["settings.json", "CLAUDE.md", "rules", "skills", "agents", "hooks", "commands", "output-styles"];

const NO_BIN = "Claude Code isn't here: install it (curl -fsSL https://claude.ai/install.sh | bash), or set claude in config.json to its path.";

const DIED = "Claude Code ended early";

const OVERAGE = "usage limit: extra usage";

const STEERING = "new messages came in; they follow, each saying who sent it";

// a long-lived sign-in, as `claude setup-token` prints it
const TOKEN = /^sk-ant-oat\d+-[\w-]+$/;

const DAY = 864e5;

// how soon before a browser sign-in's end it's told
const WEEK = 7 * DAY;

type Sdk = typeof import("@anthropic-ai/claude-agent-sdk");

type Code = {
  q    : Query;
  box  : ReturnType<typeof inbox>;
  proc : child.ChildProcess | null;
  exit : Promise<void>;
  gone : () => void;
  over : boolean;
  cut  : "over" | "steer" | null;
};

type Out = Partial<End> & { limit?: { until: number | null; text: string; extra: boolean }; steered?: boolean };

type Wait = { imp: boolean; n: number; go: () => void };

class Died extends Error {}

const LOADED = { sdk: null as Promise<Sdk> | null };

const SLOTS = { busy: 0, waits: [] as Wait[], n: 0 };

export namespace ClaudeSub {

  // the Claude Code it runs: config.json's, else the one installed on this
  // computer's PATH (Montroop carries none of its own)
  export function bin(): string {
    const found = Bun.which(config.CLAUDE || "claude");
    if (found === null) {
      throw new Error(config.CLAUDE === "" ? NO_BIN : "Claude Code isn't at " + config.CLAUDE + ", where claude in config.json points: install it there, or point claude at it.");
    }
    return found;
  }

  export function sdk(): Promise<Sdk> {
    LOADED.sdk ??= import("@anthropic-ai/claude-agent-sdk").catch((err: unknown) => {
      LOADED.sdk = null;
      throw err;
    });
    return LOADED.sdk;
  }

  // an ask's Claude account ("": personal), whose sign-in Claude Code
  // runs with and whose usage limits it's under
  function account(ask: { account?: string }): string {
    return ask.account === undefined || ask.account === config.PERSONAL ? "" : ask.account;
  }

  export function sign_in(account: string): string {
    return "claude-sub" + named(account) + " is not signed in, or its sign-in expired: run `" + login(account, true) + "` on the server for a sign-in that lasts a year, or `" + login(account, false) + "` to sign in in the browser";
  }

  // what tells that an account's browser sign-in ends within a week (null:
  // it doesn't)
  export function ending(account: string): string | null {
    const s = config.claude_sign_in(config.claude_dir(account));
    if (s.kind !== "browser" || s.ends === null || s.ends - Date.now() > WEEK) {
      return null;
    }
    const days = Math.ceil((s.ends - Date.now()) / DAY);
    return "Claude's browser sign-in" + named(account) + " ends in " + days + (days === 1 ? " day" : " days") + ", on " + day(s.ends) + ": `" + login(account, true) + "` on the server signs it in for a year";
  }

  function named(account: string): string {
    return account === "" || account === config.PERSONAL ? "" : " (account " + account + ")";
  }

  function login(account: string, token: boolean): string {
    return "troop serve claude login" + (token ? " --token" : "") + (named(account) === "" ? "" : " --account " + account);
  }

  function day(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
  }

  export function env(dir: string): Record<string, string | undefined> {
    const own = ClaudeSub.home(dir);
    return { ...ClaudeSub.bare_env(), ...quiet(dir), ...ENV, ...own };
  }

  // the QUIET switches in the settings of an account's folder, which a
  // mon's Claude Code, on none of the user's settings, doesn't read itself
  function quiet(dir: string): Record<string, string> {
    const file = path.join(dir, "settings.json");
    const env = get(parse(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null), "env");
    return Object.fromEntries(QUIET.flatMap((k) => {
      const v = get(env, k);
      return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? [[k, String(v)]] : [];
    }));
  }

  // what runs Claude Code on an account's folder: its long-lived token if
  // it keeps one; for the personal one nothing else, its own default;
  // another's made private, with the personal folder's SHARED files
  // linked in where it has none of its own
  export function home(dir: string): Record<string, string> {
    const s = config.claude_sign_in(dir);
    const token: Record<string, string> = s.kind === "token" ? { CLAUDE_CODE_OAUTH_TOKEN: s.token } : {};
    if (dir === config.CLAUDE_HOME) {
      return token;
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    for (const name of SHARED) {
      const own = path.join(config.CLAUDE_HOME, name);
      const at = path.join(dir, name);
      if (fs.existsSync(own) && !exists(at)) {
        try {
          fs.symlinkSync(own, at);
        } catch {}
      }
    }
    return { CLAUDE_CONFIG_DIR: dir, ...token };
  }

  // a file there, even a link to none
  function exists(file: string): boolean {
    try {
      fs.lstatSync(file);
      return true;
    } catch {
      return false;
    }
  }

  // this process's environment without what would steer Claude Code
  export function bare_env(): Record<string, string | undefined> {
    return Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_|FORCE_PROMPT_CACHING)/.test(k)));
  }


  // args: login, token (a long-lived sign-in), logout or status, then an
  // account's name (none: personal)
  export async function cli(args: string[]): Promise<void> {
    const account = args[1] ?? config.PERSONAL;
    const dir = config.claude_dir(account);
    if (args[0] === "status") {
      return await status(account, dir);
    }
    if (args[0] === "token") {
      return await keep(account, dir);
    }
    if (args[0] === "logout" && config.claude_sign_in(dir).kind === "token") {
      config.claude_keep(dir, null);
      console.log("Removed its long-lived token.");
    }
    const cmd = args[0] === "logout" ? ["logout"] : ["login", "--claudeai"];
    const run = Bun.spawn([ClaudeSub.bin(), "auth", ...cmd], { env: { ...ClaudeSub.env(dir), CLAUDE_CODE_OAUTH_TOKEN: undefined }, stdio: ["inherit", "inherit", "inherit"] });
    process.exitCode = await run.exited;
  }

  async function status(account: string, dir: string): Promise<void> {
    const run = Bun.spawn([ClaudeSub.bin(), "auth", "status"], { env: ClaudeSub.env(dir), stdio: ["ignore", "pipe", "inherit"] });
    const out = await new Response(run.stdout).text();
    await run.exited;
    let st: unknown = null;
    try {
      st = JSON.parse(out);
    } catch {
      console.log(out.trim());
      process.exitCode = run.exitCode ?? 1;
      return;
    }
    const s = config.claude_sign_in(dir);
    const on = get(st, "loggedIn") === true && (s.kind !== "token" || get(st, "authMethod") === "oauth_token");
    const type = get(st, "subscriptionType");
    const plan = type ? " (" + text_of(type) + " plan)" : "";
    const where = "; sign-in in " + dir + ".";
    const soon = ClaudeSub.ending(account);
    console.log(
      !on ? "Not signed in to Claude" + named(account) + (s.kind !== "ended" ? "." : ": its browser sign-in ended" + (s.ended === null ? "" : " " + day(s.ended)) + ". Sign in again with `" + login(account, true) + "`, for a year, or `" + login(account, false) + "`, in the browser.") :
      s.kind === "token" ? "Signed in to Claude" + named(account) + " with a long-lived token, kept since " + day(s.since) + where + " It can't tell the account's email or plan, and runs without its claude.ai connectors." :
      "Signed in to Claude" + named(account) + " as " + text_of(get(st, "email"), "an account") + plan + where + (s.kind === "browser" && s.ends !== null ? " Its browser sign-in ends " + day(s.ends) + "." : "") + (soon === null ? "" : "\n" + soon + "."),
    );
    process.exitCode = on ? 0 : 1;
  }

  // a long-lived token kept as the account's sign-in: in a terminal, the
  // one `claude setup-token` makes there, pasted; else read from stdin
  async function keep(account: string, dir: string): Promise<void> {
    const token = (process.stdin.isTTY ? await setup(dir) : await Bun.stdin.text()).trim();
    if (token.startsWith("sk-ant-api")) {
      throw new Error("that's an API key, not a sign-in: set it as the Anthropic key in Settings, for claude-api. Nothing was saved.");
    }
    if (!TOKEN.test(token)) {
      throw new Error("that isn't a token `claude setup-token` makes (sk-ant-oat01-...). Nothing was saved.");
    }
    config.claude_keep(dir, token);
    await status(account, dir);
  }

  async function setup(dir: string): Promise<string> {
    console.log("Claude Code signs you in in the browser, then prints a token that lasts a year: paste it here.");
    const run = Bun.spawn([ClaudeSub.bin(), "setup-token"], { env: { ...ClaudeSub.env(dir), CLAUDE_CODE_OAUTH_TOKEN: undefined }, stdio: ["inherit", "inherit", "inherit"] });
    if (await run.exited !== 0) {
      throw new Error("claude setup-token failed. Nothing was saved.");
    }
    return prompt("Token:") ?? "";
  }

  export function ask(ask: Ask, on: (ev: Event) => void): Try {
    const end = AskAI.end("");
    const abort = new AbortController();
    const limit = Limit.make(ask, on, abort.signal);
    const wake = () => limit.poke();
    const stop = () => {
      end.text = "stopped";
      abort.abort();
    };
    const done = ClaudeSub.run(ask, on, abort.signal, limit).then(
      (out) => abort.signal.aborted || Object.assign(end, out),
      (err: unknown) => (end.text ||= err_why(err)),
    ).then(() => {
      end.ok = end.ok && !abort.signal.aborted;
      return end;
    });
    return { wake, stop, done };
  }

  function options(ask: Ask, builtin: readonly string[], boundary: string): Options {
    const deny = [...builtin, ...MORE].filter((t) => !TOOLS.includes(t));
    const dir = config.claude_dir(account(ask));
    return {
      abortController        : new AbortController(),
      env                    : { ...ClaudeSub.env(dir), ...Object.fromEntries(MODEL_SLOTS.map((slot) => [slot, ask.model])) },
      cwd                    : dir,
      model                  : ask.model,
      effort                 : ask.effort === "" ? undefined : ask.effort as Options["effort"],
      thinking               : { type: "adaptive", display: "summarized" },
      systemPrompt           : [ask.system, boundary, ...(ask.own === undefined || ask.own === "" ? [] : [ask.own])],
      tools                  : TOOLS,
      disallowedTools        : deny,
      canUseTool             : (_, input) => Promise.resolve({ behavior: "allow", updatedInput: input }),
      mcpServers             : {},
      strictMcpConfig        : false,
      settingSources         : [],
      plugins                : [],
      skills                 : [],
      persistSession         : false,
      settingsDelivery       : "initialize",
      includePartialMessages : true,
      settings               : {
        disableBundledSkills      : true,
        disableWorkflows          : true,
        disableRemoteControl      : true,
        disableClaudeAiConnectors : false,
        enableArtifact            : false,
        permissions               : { deny },
      },
    };
  }

  export function mcp(server: string): Parameters<Query["setMcpServers"]>[0] {
    return server ? { [MCP]: { type: "http", url: ClaudeSub.url(server), alwaysLoad: true, timeout: OUTLASTS_CLAUDE_CODES_MCP_TIMEOUT } } : {};
  }

  export function url(server: string): string {
    return server + "?prefix=" + HELD;
  }


  export function slot(ask: Ask, signal: AbortSignal): Promise<boolean> {
    return new Promise((ok) => {
      if (signal.aborted) {
        return ok(false);
      }
      const off = () => {
        SLOTS.waits = SLOTS.waits.filter((w) => w !== wait);
        ok(false);
      };
      const wait: Wait = { imp: ask.yields !== undefined, n: SLOTS.n++, go: () => (signal.removeEventListener("abort", off), ok(true)) };
      signal.addEventListener("abort", off, { once: true });
      SLOTS.waits.push(wait);
      ClaudeSub.grant();
    });
  }

  export function grant(): void {
    SLOTS.waits.sort((a, b) => Number(a.imp) - Number(b.imp) || a.n - b.n);
    while (SLOTS.busy < SUMS) {
      const wait = SLOTS.waits.shift();
      if (wait === undefined) {
        return;
      }
      SLOTS.busy += 1;
      wait.go();
    }
  }

  export function free(): void {
    SLOTS.busy -= 1;
    ClaudeSub.grant();
  }

  export function start(sdk: Sdk, bin: string, ask: Ask, patient: boolean): Code {
    const box = inbox();
    let gone = () => {};
    const exit = new Promise<void>((ok) => (gone = ok));
    if (patient) {
      void exit.then(ClaudeSub.free);
    }
    const code = { box, proc: null, exit, gone, over: false, cut: null } as Omit<Code, "q"> as Code;
    const spawn = (o: SpawnOptions) => {
      const proc = child.spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      code.proc = proc;
      proc.once("exit", gone);
      proc.once("error", () => proc.pid === undefined && gone());
      return proc;
    };
    const hooks = {
      PostToolBatch : [{ hooks: [() => Promise.resolve(ClaudeSub.after_tools(code, ask))] }],
    };
    const all = { ...options(ask, sdk.BUILTIN_TOOL_NAMES, sdk.SYSTEM_PROMPT_DYNAMIC_BOUNDARY), pathToClaudeCodeExecutable: bin, spawnClaudeCodeProcess: spawn, hooks };
    try {
      code.q = sdk.query({ prompt: box.read(), options: all });
    } catch (err) {
      gone();
      throw err;
    }
    return code;
  }

  export function close(code: Code): Promise<void> {
    code.box.close();
    try {
      code.q.close();
    } catch {}
    if (code.proc === null || code.proc.exitCode !== null || code.proc.signalCode !== null) {
      code.gone();
    }
    return code.exit;
  }

  export function read(code: Code): Promise<IteratorResult<SDKMessage>> {
    const next = code.q.next().catch((err: unknown) => {
      throw new Died(err_why(err));
    });
    next.catch(() => {});
    return next;
  }

  export async function connect(code: Code, server: string, signal: AbortSignal): Promise<string | null> {
    if (server === "") {
      return null;
    }
    const out = await Agent.unless_stopped(code.q.setMcpServers(ClaudeSub.mcp(server)), signal);
    const err = out?.errors?.[MCP];
    return err === undefined ? null : "claude-sub couldn't reach Montroop's tools: " + err;
  }

  // when a limit Claude Code told resets (ms since 1970; null: not told).
  // It tells seconds
  export function reset(info: SDKRateLimitInfo): number | null {
    const at = info.resetsAt;
    return typeof at === "number" && at > 0 ? (at < 1e12 ? at * 1e3 : at) : null;
  }

  export function note(info: SDKRateLimitInfo, ask: Ask): void {
    const bills = info.isUsingOverage === true || info.overageStatus === "allowed" || info.overageStatus === "allowed_warning";
    const on = info.status === "rejected" || info.isUsingOverage === true;
    Limit.note(Limit.key(ask), on && bills ? ClaudeSub.reset(info) ?? Date.now() + LIMIT : null);
    if (!on) {
      Limit.lift(Limit.key(ask));
    }
  }

  export function off(ask: Ask, off: Off, acted: boolean): Partial<End> {
    if (ask.patient !== true) {
      console.error(ask.model + ": " + off.why.slice(0, 300));
    }
    return { text: off.say, why: off.why, stop: "down", off: true, acted, until: off.until, limits: off.limits, extra: off.extra };
  }

  export async function run(ask: Ask, on: (ev: Event) => void, signal: AbortSignal, limit: Limit): Promise<Partial<End>> {
    const bin = ClaudeSub.bin();
    const sdk = await ClaudeSub.sdk();
    let seen: Live[] = [];
    let said = false;
    const emit: Emit = (kind, text, fresh) => {
      said = true;
      live_push(seen, kind, text, fresh);
      on({ $: "Delta", kind, text, fresh });
    };
    const log = (ev: Event) => {
      said = true;
      on(ev);
    };
    const acted = { v: false };
    let code: Code | null = null;
    let lead: string[] = [];
    try {
      for (let tries = 0; !signal.aborted; ) {
        const guarded = await Limit.guard(limit, Limit.key(ask), acted.v);
        if (guarded !== null) {
          return ClaudeSub.off(ask, guarded, acted.v);
        }
        if (signal.aborted) {
          continue;
        }
        if (code === null) {
          const patient = ask.patient === true;
          if (patient && !(await ClaudeSub.slot(ask, signal))) {
            return {};
          }
          code = ClaudeSub.start(sdk, bin, ask, patient);
          const fail = await ClaudeSub.connect(code, ask.server, signal);
          if (fail !== null) {
            return { text: fail, stop: "down" };
          }
          if (signal.aborted) {
            return {};
          }
          // Claude Code passes on no note of its tools' list: Montroop gives them
          // in the first message
          const notes = ask.server === "" ? [] : await Agent.notes(ClaudeSub.url(ask.server), signal);
          await ClaudeSub.first_message(code, ask, notes);
        } else {
          await ClaudeSub.go_on(code, ask, lead);
        }
        let got: Out | null;
        try {
          got = await ClaudeSub.turn(code, ask, emit, log, signal, acted, () => (seen = []));
        } catch (err) {
          if (!ClaudeSub.died_before_saying(err, said, signal) || tries > 0) {
            throw err;
          }
          tries += 1;
          void ClaudeSub.close(code);
          code = null;
          continue;
        }
        if (got?.steered === true) {
          lead = [];
          continue;
        }
        if (got === null || got.limit === undefined) {
          return got === null ? {} : { ...got, acted: acted.v };
        }
        lead = [Prompts.prompt("go-on")];
        limit.n += 1;
        const keep_code_across_limit = acted.v;
        if (!keep_code_across_limit) {
          void ClaudeSub.close(code);
          code = null;
        }
        const off = await Limit.hit(limit, got.limit.until, acted.v, got.limit.text, got.limit.extra);
        if (off !== null) {
          return ClaudeSub.off(ask, off, acted.v);
        }
      }
      return {};
    } finally {
      if (code !== null) {
        void ClaudeSub.close(code);
      }
      if (signal.aborted) {
        Agent.fail("stopped", seen).entries.forEach((e) => on({ $: "Entry", ...e }));
      }
    }
  }

  // a new Claude Code's message: the call's blocks and every message steered
  // into the call so far (AskAI.steered)
  export async function first_message(code: Code, ask: Ask, notes: string[]): Promise<void> {
    await AskAI.steered(ask);
    const blocks = Agent.noted(ask.blocks, notes).filter((b) => b.text !== "");
    const taken = AskAI.taken(ask);
    code.box.put([...blocks.map((b) => b.text), ...taken.map((say) => say.text)], [...(ask.imgs ?? []), ...taken.flatMap((say) => say.imgs)], blocks.slice(0, -1).findLastIndex((b) => b.mark));
  }

  // a kept Claude Code's turn goes on (after a limit's reset: lead), with
  // the messages steered in since, in one message: two would start two turns
  export async function go_on(code: Code, ask: Ask, lead: string[]): Promise<void> {
    const say = await AskAI.steered(ask);
    const texts = [...lead.map((text) => AskAI.labeled({ text, imgs: [], from: Prompts.sender("app") })), ...(say === null ? [] : [say.text])];
    code.box.put(texts.length === 0 ? [AskAI.labeled({ text: Prompts.prompt("continue"), imgs: [], from: Prompts.sender("app") })] : texts, say?.imgs ?? []);
  }

  export function died_before_saying(err: unknown, said: boolean, signal: AbortSignal): boolean {
    return err instanceof Died && !said && !signal.aborted;
  }

  // after a batch of tool calls, before the next request, the turn stops,
  // the tools' results in: under extra usage (a limit), or for steered
  // messages, which go on it in our words (go_on), not Claude Code's
  export function after_tools(code: Code, ask: Ask): SyncHookJSONOutput {
    code.cut = code.over ? "over" : ask.steer?.pending() === true ? "steer" : null;
    return code.cut === null ? {} : { continue: false, stopReason: code.cut === "over" ? OVERAGE : STEERING };
  }

  // whether what a limit stopped is extra usage, not a refusal
  export function extra(hit: boolean, over: boolean, info: SDKRateLimitInfo | null): boolean {
    return over && !hit && info?.status !== "rejected";
  }

  export function limit_ended(whole: boolean, hit: boolean, over: boolean, info: SDKRateLimitInfo | null): boolean {
    return !whole && (hit || over || info?.status === "rejected");
  }

  export async function turn(code: Code, ask: Ask, emit: Emit, log: (ev: Event) => void, signal: AbortSignal, acted: { v: boolean }, fresh: () => void): Promise<Out | null> {
    const stopped = new Promise<"stop">((ok) => (signal.aborted ? ok("stop") : signal.addEventListener("abort", () => ok("stop"), { once: true })));
    let info: SDKRateLimitInfo | null = null;
    let hit = false;
    let err: string | undefined;
    [code.over, code.cut] = [false, null];
    for (;;) {
      const r = await Promise.race([ClaudeSub.read(code), stopped]);
      if (r === "stop") {
        return null;
      }
      if (r.done) {
        throw new Died(DIED);
      }
      const msg = r.value;
      if (msg.type === "stream_event" && msg.parent_tool_use_id === null) {
        Anthropic.live(msg.event, emit);
        const used = msg.event.type === "message_start" ? Anthropic.used(msg.event.message.usage ?? {}) : null;
        if (used !== null) {
          Agent.cached(ask, used.read, used.write, used.input);
        }
      }
      if (msg.type === "rate_limit_event") {
        info = msg.rate_limit_info;
        ClaudeSub.note(info, ask);
        code.over ||= info.isUsingOverage === true;
      }
      if (msg.type === "assistant" && msg.error === undefined) {
        Anthropic.entries(msg.message.content).forEach((e) => log({ $: "Entry", ...e }));
        acted.v ||= msg.message.content.some((b) => b.type === "tool_use" && !TOOLS.includes(b.name));
        fresh();
      }
      if (msg.type === "assistant" && msg.error === "authentication_failed") {
        await ClaudeSub.settle(code);
        return { text: sign_in(account(ask)) };
      }
      hit ||= msg.type === "assistant" && msg.error === "rate_limit";
      err = msg.type === "assistant" ? msg.error ?? err : err;
      if (msg.type === "user" && Array.isArray(msg.message.content)) {
        ClaudeSub.backs(msg.message.content).forEach((e) => log({ $: "Entry", ...e }));
      }
      if (msg.type !== "result") {
        continue;
      }
      const ok = msg.subtype === "success" && !msg.is_error;
      const why = msg.subtype === "success" ? msg.result : msg.errors.join("; ");
      if (ClaudeSub.limit_ended(ok && code.cut !== "over", hit, code.over, info)) {
        return { limit: { until: info && ClaudeSub.reset(info), text: why, extra: ClaudeSub.extra(hit, code.over, info) } };
      }
      if (ok && code.cut === "steer") {
        return { steered: true };
      }
      if (!ok) {
        const said = (err ? err + ": " : "") + (why || msg.subtype);
        if (ask.patient !== true) {
          console.error("claude-sub: " + said.slice(0, 300));
        }
        return { text: BUSY_ERRORS.includes(err ?? "") ? BUSY : Agent.said(said), why: said, stop: "down", off: err !== undefined && OFF.includes(err), long: TOO_LONG.test(why) };
      }
      return { ok: true, text: msg.result.trim() };
    }
  }

  export async function settle(code: Code): Promise<void> {
    for (;;) {
      const r = await ClaudeSub.read(code);
      if (r.done || r.value.type === "result") {
        return;
      }
    }
  }

  export function backs(content: unknown[]): Array<{ kind: "echo"; text: string; of: string }> {
    const results = content.filter((b) => get(b, "type") === "tool_result");
    return results.map((b) => ({ kind: "echo", text: (get(b, "is_error") ? "error: " : "") + (AskAI.show(get(b, "content")) || "(no output)"), of: text_of(get(b, "tool_use_id")) }));
  }

}

// the messages Claude Code reads, as they come; closed: it ends. A put's
// text `mark` (-1: none) ends a cache entry, an hour's (ENV): the view's
// mark (AskAI.view_blocks), so a turn reads the view the turn before
// cached. One only: a request takes four, and Claude Code marks
// three of its own: our system prompt's shared part, before the
// boundary, its own part (ClaudeSub.options), and its last message
function inbox() {
  const queue: SDKUserMessage[] = [];
  let wake = () => {};
  let shut = false;
  const push = (content: unknown[]) => {
    queue.push({ type: "user", message: { role: "user", content: content as Exclude<SDKUserMessage["message"]["content"], string> }, parent_tool_use_id: null });
    wake();
  };
  const put = (texts: string[], imgs: Img[], mark = -1) => push(Anthropic.content(texts, imgs).map((b, k) => (k === mark ? { ...b, cache_control: HOUR } : b)));
  const close = () => {
    shut = true;
    wake();
  };
  async function* read(): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        yield next;
      }
      if (shut) {
        return;
      }
      await new Promise<void>((ok) => (wake = ok));
    }
  }
  return { put, close, read };
}
