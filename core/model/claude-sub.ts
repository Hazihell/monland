import * as child from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Options, Query, SDKMessage, SDKRateLimitInfo, SDKUserMessage, SpawnOptions, SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { Prompts } from "../team/team.ts";
import { type Ask, broke, BUSY, type Emit, type End, type Event, type Img, TOO_LONG, type ModelCall, type Done, type Login, type Plan, type SignInState } from "../../protocol/model.ts";
import { Api } from "./api.ts";
import { Anthropic, LIGHT_LINE } from "./anthropic.ts";
import { LIMIT, Limit, type Off } from "./limit.ts";
import { Reach } from "./reach.ts";
import type { Live } from "../../protocol/app.ts";
import { live_push } from "../../lib/live.ts";
import * as config from "../config/config.ts";
import { err_why } from "../../lib/err.ts";
import { get, parse, text_of } from "../../lib/json.ts";
import { day_utc } from "../../lib/time.ts";
import { MCP_PREFIX, MCP } from "../../protocol/hold.ts";
import { environment } from "../../lib/env.ts";
import type { Model } from "../../lib/pick.ts";
import { Listing } from "./listing.ts";

const SUMS = 4;

const LIST_SETTLE = 2e3;

// not WebFetch: except on a few docs sites, it hands Claude a second
// model's answer about the page (fetched by this computer), not the page
const WEB = ["WebSearch"];

// ToolSearch keeps the claude.ai connectors' tool definitions (~140k
// tokens with four of them) out of every call until Claude looks one up;
// Monland's own tools stay loaded, by alwaysLoad in mcp()
const TOOLS = [...WEB, "ToolSearch"];

const MORE = ["Task", "DesignSync"];

// what every Claude Code of Monland's runs with, a mon's or a submon's,
// beside the user's own settings: no updater (many sessions at once would
// each update the one binary) and no session title asked of its model
// (Monland names its sessions)
export const CODE_ENV = {
  CLAUDE_AGENT_SDK_CLIENT_APP        : "monland",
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
  MCP_TIMEOUT                              : "60000", // connecting to Monland's tools, whose list takes up to 5 s
  ...CODE_ENV,
};

// Claude Code's model slots, its side jobs' too: all the picked model, but
// for an alias, which these slots are what resolves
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

const LINK = /^(https:\/\/\S+)\r?\n/m;

const LINK_WAIT = 30e3;

const CODE_WAIT = 60e3;

// what `claude auth login` runs to open its page: nothing, as it opens on
// the user's own device
const NO_BROWSER = "true";

// the code claude.ai's page shows: Claude Code's, then its state
const CODE = /^[^\s#]+#[^\s#]+$/;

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

type Turned = { $: "end"; end: End } | { $: "cut"; end: End } | { $: "limit"; until: number | null; text: string; extra: boolean } | { $: "steered" };

type Wait = { imp: boolean; n: number; go: () => void };

class Died extends Error {}

const LOADED = { sdk: null as Promise<Sdk> | null };

const SLOTS = { busy: 0, waits: [] as Wait[], n: 0 };

export namespace ClaudeSub {

  // the Claude Code it runs: config.json's, else the one installed on this
  // computer's PATH (Monland carries none of its own)
  export function bin(): string {
    const found = Bun.which(config.section("programs").claude || "claude");
    if (found === null) {
      throw new Error(config.section("programs").claude === "" ? NO_BIN : "Claude Code isn't at " + config.section("programs").claude + ", where claude in config.json points: install it there, or point claude at it.");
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

  function sign_in(account: string): string {
    return "claude-sub" + named(account) + " is not signed in, or its sign-in ended: sign in again in Monland's Settings, or with `" + login_cmd(account) + "` on the server";
  }

  function named(account: string): string {
    return account === "" || account === config.PERSONAL ? "" : " (account " + account + ")";
  }

  function login_cmd(account: string): string {
    return "monland serve claude login" + (named(account) === "" ? "" : " --account " + account);
  }

  // a browser sign-in's end is unknown on macOS, where Claude Code keeps it
  // in the keychain
  function sign_in_state(dir: string): SignInState {
    if (!config.claude_signed(dir)) {
      return { $: "out" };
    }
    const oauth = config.config_field(dir + "/.credentials.json", "claudeAiOauth");
    const end = get(oauth, "refreshTokenExpiresAt");
    const at = typeof end === "number" ? end : null;
    if (get(oauth, "loginEnded") != null || (at !== null && at <= Date.now())) {
      return { $: "ended", ended: at };
    }
    // Claude Code empties the tokens when a refresh is refused
    return get(oauth, "refreshToken") === "" ? { $: "out" } : { $: "in", ends: at };
  }

  export const sign_ins: Plan = {
    name     : "Claude",
    accounts : config.claude_accounts,
    state    : (account) => sign_in_state(config.claude_dir(account)),
    login,
  };

  // a family its aliases name (opus, default) comes as the model each
  // stands for, which has no row of its own while it's an alias's. Claude
  // Code (2.1.354) may answer before it has read the models its account got
  // since its last run, so it's asked again once it has had time to
  export const listing: Listing = {
    account  : (claude) => claude || config.PERSONAL,
    accounts : config.claude_accounts,
    stamp    : (account) => {
      const dir = config.claude_dir(account);
      return config.claude_signed(dir) ? Listing.stamp(Listing.program(bin()), config.claude_owner(dir)) : null;
    },
    label    : Anthropic.label,
    id       : (label) => (/\d/.test(label) ? Anthropic.id(label) : label),
    alias    : (family) => family,
    light    : LIGHT_LINE,
    refused  : (why) => why.includes("issue with the selected model"),
    list     : async (account, signal) => {
      const { query } = await sdk();
      const dir = config.claude_dir(account);
      const abortController = new AbortController();
      signal.addEventListener("abort", () => abortController.abort(), { once: true });
      const box = inbox();
      const q = query({ prompt: box.read(), options: { abortController, env: env(dir), cwd: dir, tools: [], settingSources: [], persistSession: false, settings: { disableClaudeAiConnectors: true }, settingsDelivery: "initialize", pathToClaudeCodeExecutable: bin() } });
      try {
        await q.initializationResult();
        await Bun.sleep(LIST_SETTLE);
        const rows = (await q.reinitialize()).models.map((row) => ({ ...row, id: row.resolvedModel ?? row.value }));
        const models = new Map(rows.map((row): [string, Model] => [row.id, { label: Anthropic.label(row.id), name: /\d/.test(row.displayName) ? row.displayName : Anthropic.label(row.id), id: row.id, speeds: ["slow"], efforts: row.supportsEffort === true ? row.supportedEffortLevels ?? null : [], effort: null, window: null }]));
        return { models: [...models.values()], latest: Object.fromEntries(rows.filter((row) => row.value !== row.id).map((row) => [row.value, Anthropic.label(row.id)])) };
      } finally {
        box.close();
        q.close();
      }
    },
  };

  async function login(account: string): Promise<Login> {
    const run = Bun.spawn([bin(), "auth", "login", "--claudeai"], { env: { ...env(config.claude_dir(account)), BROWSER: NO_BROWSER }, stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true });
    let [out, err] = ["", ""];
    const { promise: link, resolve: found } = Promise.withResolvers<string | null>();
    void (async () => {
      for await (const text of run.stdout.pipeThrough(new TextDecoderStream())) {
        out += text;
        const url = LINK.exec(out)?.[1];
        if (url !== undefined) {
          found(url);
        }
      }
    })();
    void (async () => {
      for await (const text of run.stderr.pipeThrough(new TextDecoderStream())) {
        err += text;
      }
    })();
    void run.exited.then(() => found(null));
    const wait = setTimeout(() => found(null), LINK_WAIT);
    const url = await link;
    clearTimeout(wait);
    if (url === null) {
      run.kill();
      throw new Error(run.exitCode === null ? "Claude Code gave no sign-in link in " + LINK_WAIT / 1e3 + " s." : "Claude Code ended before giving a sign-in link: " + (err.trim() || "exit " + run.exitCode) + ".");
    }
    const code = async (text: string): Promise<Done> => {
      if (!CODE.test(text.trim())) {
        return { ok: false, why: "That isn't the whole code: copy all of it, with the # in the middle." };
      }
      void run.stdin.write(text.trim() + "\n");
      void run.stdin.flush();
      const exit = await Promise.race([run.exited, Bun.sleep(CODE_WAIT).then(() => null)]);
      return exit === 0 ? { ok: true } : { ok: false, why: err.trim().split("\n").at(-1) || (exit === null ? "Claude Code didn't finish signing in in " + CODE_WAIT / 1e3 + " s." : "Claude Code's sign-in failed (exit " + exit + ").") };
    };
    return { url, code, cancel: () => run.kill() };
  }

  function env(dir: string): Record<string, string | undefined> {
    const own = home(dir);
    return { ...bare_env(), ...quiet(dir), ...ENV, ...own };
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

  // what runs Claude Code on an account's folder: nothing for the personal
  // one, its own default; another's made private, with the personal
  // folder's SHARED files linked in where it has none of its own
  export function home(dir: string): Record<string, string> {
    if (dir === config.CLAUDE_HOME) {
      return {};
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
    return { CLAUDE_CONFIG_DIR: dir };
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
    return Object.fromEntries(Object.entries(environment()).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_|FORCE_PROMPT_CACHING)/.test(k)));
  }


  // args: login, logout or status, then an account's name (none: personal)
  export async function cli(args: string[]): Promise<void> {
    const account = args[1] ?? config.PERSONAL;
    const dir = config.claude_dir(account);
    if (args[0] === "status") {
      return await status(account, dir);
    }
    const cmd = args[0] === "logout" ? ["logout"] : ["login", "--claudeai"];
    const run = Bun.spawn([bin(), "auth", ...cmd], { env: env(dir), stdio: ["inherit", "inherit", "inherit"] });
    process.exitCode = await run.exited;
  }

  async function status(account: string, dir: string): Promise<void> {
    const run = Bun.spawn([bin(), "auth", "status"], { env: env(dir), stdio: ["ignore", "pipe", "inherit"] });
    const out = await new Response(run.stdout).text();
    await run.exited;
    const st = parse(out);
    if (st === null) {
      console.log(out.trim());
      process.exitCode = run.exitCode ?? 1;
      return;
    }
    const s = sign_in_state(dir);
    const on = get(st, "loggedIn") === true && s.$ !== "ended";
    const type = get(st, "subscriptionType");
    const plan = type ? " (" + text_of(type) + " plan)" : "";
    const again = " Sign in again in Monland's Settings, or with `" + login_cmd(account) + "` here.";
    console.log(
      on ? "Signed in to Claude" + named(account) + " as " + text_of(get(st, "email"), "an account") + plan + "; sign-in in " + dir + "." + (s.$ === "in" && s.ends !== null ? " It ends " + day_utc(s.ends) + "." : "") :
      s.$ === "ended" ? "Not signed in to Claude" + named(account) + ": its sign-in ended" + (s.ended === null ? "." : " " + day_utc(s.ended) + ".") + again :
      "Not signed in to Claude" + named(account) + ".",
    );
    process.exitCode = on ? 0 : 1;
  }

  export function ask(ask: Ask, on: (ev: Event) => void): ModelCall {
    const abort = new AbortController();
    const limit = Limit.make(ask, on, abort.signal);
    const wake = () => limit.poke();
    const stop = () => abort.abort();
    const done = run(ask, on, abort.signal, limit)
      .catch((err: unknown) => broke(err_why(err)))
      .then((end) => (abort.signal.aborted || end === null ? broke("stopped") : end))
      // its watch for the connection (Reach) ends with it
      .finally(stop);
    return { wake, stop, done };
  }

  function options(ask: Ask, builtin: readonly string[], boundary: string): Options {
    const deny = [...builtin, ...MORE].filter((t) => !TOOLS.includes(t));
    const dir = config.claude_dir(account(ask));
    return {
      abortController        : new AbortController(),
      env                    : { ...env(dir), ...(ask.model.startsWith("claude-") ? Object.fromEntries(MODEL_SLOTS.map((slot) => [slot, ask.model])) : {}) },
      cwd                    : dir,
      model                  : ask.model,
      effort                 : ask.effort === null ? undefined : ask.effort as Options["effort"],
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

  function mcp(server: string): Parameters<Query["setMcpServers"]>[0] {
    return server ? { [MCP]: { type: "http", url: url(server), alwaysLoad: true, timeout: OUTLASTS_CLAUDE_CODES_MCP_TIMEOUT } } : {};
  }

  function url(server: string): string {
    return server + "?prefix=" + MCP_PREFIX;
  }


  function slot(ask: Ask, signal: AbortSignal): Promise<boolean> {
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
      grant();
    });
  }

  function grant(): void {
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

  function free(): void {
    SLOTS.busy -= 1;
    grant();
  }

  function start(sdk: Sdk, bin: string, ask: Ask, patient: boolean): Code {
    const box = inbox();
    let gone = () => {};
    const exit = new Promise<void>((ok) => (gone = ok));
    if (patient) {
      void exit.then(free);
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
      PostToolBatch : [{ hooks: [() => Promise.resolve(after_tools(code, ask))] }],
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

  function close(code: Code): Promise<void> {
    code.box.close();
    try {
      code.q.close();
    } catch {}
    if (code.proc === null || code.proc.exitCode !== null || code.proc.signalCode !== null) {
      code.gone();
    }
    return code.exit;
  }

  function read(code: Code): Promise<IteratorResult<SDKMessage>> {
    const next = code.q.next().catch((err: unknown) => {
      throw new Died(err_why(err));
    });
    next.catch(() => {});
    return next;
  }

  async function connect(code: Code, server: string, signal: AbortSignal): Promise<string | null> {
    if (server === "") {
      return null;
    }
    const out = await Api.unless_stopped(code.q.setMcpServers(mcp(server)), signal);
    const err = out?.errors?.[MCP];
    return err === undefined ? null : "claude-sub couldn't reach Monland's tools: " + err;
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
    Limit.note(Limit.key(ask), on && bills ? reset(info) ?? Date.now() + LIMIT : null);
    if (!on) {
      Limit.lift(Limit.key(ask));
    }
  }

  export function windows(msg: Extract<SDKMessage, { type: "result" }>): Array<[string, number]> {
    return Object.entries(msg.modelUsage).flatMap(([model, { contextWindow }]) => (contextWindow > 0 ? [[model, contextWindow]] : []));
  }

  function off(ask: Ask, off: Off, acted: boolean): End {
    if (ask.patient !== true) {
      console.error(ask.model + ": " + off.why.slice(0, 300));
    }
    return { ok: false, text: off.say, why: off.why, acted, failure: off.limit };
  }

  async function run(ask: Ask, on: (ev: Event) => void, signal: AbortSignal, limit: Limit): Promise<End | null> {
    const binary = bin();
    const sdk_found = await sdk();
    const seen: Live[] = [];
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
          return off(ask, guarded, acted.v);
        }
        if (signal.aborted) {
          continue;
        }
        if (code === null) {
          const patient = ask.patient === true;
          if (patient && !(await slot(ask, signal))) {
            return null;
          }
          code = start(sdk_found, binary, ask, patient);
          const fail = await connect(code, ask.server, signal);
          if (fail !== null) {
            return { ok: false, text: fail, failure: { $: "down", off: false } };
          }
          if (signal.aborted) {
            return null;
          }
          // Claude Code passes on no note of its tools' list: Monland gives them
          // in the first message
          const notes = ask.server === "" ? [] : await Api.notes(url(ask.server), signal);
          await first_message(code, ask, notes);
        } else {
          await go_on(code, ask, lead);
        }
        let got: Turned | null;
        try {
          got = await turn(code, ask, limit, emit, log, signal, acted, seen);
        } catch (err) {
          if (!died_before_saying(err, said, signal) || tries > 0) {
            throw err;
          }
          tries += 1;
          void close(code);
          code = null;
          continue;
        }
        if (got === null) {
          return null;
        }
        if (got.$ === "steered") {
          lead = [];
          continue;
        }
        if (got.$ === "end") {
          return got.end;
        }
        const keep_code_across_wait = acted.v;
        if (!keep_code_across_wait) {
          void close(code);
          code = null;
        }
        if (got.$ === "cut") {
          if (!await Reach.waited_out(limit, acted.v)) {
            return got.end;
          }
          lead = [Prompts.prompt("reconnected")];
          continue;
        }
        lead = [Prompts.prompt("go-on")];
        limit.n += 1;
        const hit = await Limit.hit(limit, got.until, acted.v, got.text, got.extra);
        if (hit !== null) {
          return off(ask, hit, acted.v);
        }
      }
      return null;
    } finally {
      if (code !== null) {
        void close(code);
      }
      if (signal.aborted) {
        Api.fail("stopped", seen).entries.forEach((e) => on({ $: "Entry", ...e }));
      }
    }
  }

  // a new Claude Code's message: the call's blocks and every message steered
  // into the call so far (Api.steered)
  async function first_message(code: Code, ask: Ask, notes: string[]): Promise<void> {
    await Api.steered(ask);
    const blocks = Api.noted(ask.blocks, notes).filter((b) => b.text !== "");
    const taken = Api.taken(ask);
    code.box.put([...blocks.map((b) => b.text), ...taken.map((say) => say.text)], [...(ask.imgs ?? []), ...taken.flatMap((say) => say.imgs)], blocks.slice(0, -1).findLastIndex((b) => b.mark));
  }

  // a kept Claude Code's turn goes on (after a wait: lead), with
  // the messages steered in since, in one message: two would start two turns
  async function go_on(code: Code, ask: Ask, lead: string[]): Promise<void> {
    const say = await Api.steered(ask);
    const texts = [...lead.map((text) => Prompts.labeled({ text, imgs: [], from: Prompts.sender("app") })), ...(say === null ? [] : [say.text])];
    code.box.put(texts.length === 0 ? [Prompts.labeled({ text: Prompts.prompt("continue"), imgs: [], from: Prompts.sender("app") })] : texts, say?.imgs ?? []);
  }

  function died_before_saying(err: unknown, said: boolean, signal: AbortSignal): boolean {
    return err instanceof Died && !said && !signal.aborted;
  }

  // after a batch of tool calls, before the next request, the turn stops,
  // the tools' results in: under extra usage (a limit), or for steered
  // messages, which go on it in our words (go_on), not Claude Code's
  function after_tools(code: Code, ask: Ask): SyncHookJSONOutput {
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

  // Claude Code gives no HTTP status for a request that got no answer, or
  // lost it midway
  export function unanswered(msg: SDKMessage): boolean {
    if (msg.type === "result") {
      return msg.subtype === "success" && msg.is_error && msg.terminal_reason === "api_error" && typeof msg.api_error_status !== "number";
    }
    return msg.type === "system" && msg.subtype === "api_retry" && msg.error_status === null;
  }

  async function turn(code: Code, ask: Ask, limit: Limit, emit: Emit, log: (ev: Event) => void, signal: AbortSignal, acted: { v: boolean }, seen: Live[]): Promise<Turned | null> {
    const stopped = new Promise<"stop">((ok) => (signal.aborted ? ok("stop") : signal.addEventListener("abort", () => ok("stop"), { once: true })));
    let info: SDKRateLimitInfo | null = null;
    let hit = false;
    let err: string | undefined;
    [code.over, code.cut] = [false, null];
    for (;;) {
      const r = await Promise.race([read(code), stopped]);
      if (r === "stop") {
        return null;
      }
      if (r.done) {
        throw new Died(DIED);
      }
      const msg = r.value;
      if (msg.type === "stream_event" && msg.parent_tool_use_id === null) {
        const ev = Anthropic.event(msg.event);
        Anthropic.live(ev, emit);
        const used = ev.type === "message_start" ? Anthropic.used(ev.message.usage) : null;
        if (used !== null) {
          Api.cached(ask, used);
        }
        // each whole block had its message before this: what is left was cut off
        if (ev.type === "message_stop" && seen.length > 0) {
          seen.length = 0;
          log({ $: "Again", again: null });
        }
      }
      if (msg.type === "system" && unanswered(msg)) {
        void Reach.watch(limit);
      }
      if (msg.type === "rate_limit_event") {
        info = msg.rate_limit_info;
        note(info, ask);
        code.over ||= info.isUsingOverage === true;
      }
      if (msg.type === "assistant" && msg.error === undefined) {
        Anthropic.entries(msg.message.content).forEach((e) => log({ $: "Entry", ...e }));
        acted.v ||= msg.message.content.some((b) => b.type === "tool_use" && !TOOLS.includes(b.name));
        seen.length = 0;
      }
      if (msg.type === "assistant" && msg.error === "authentication_failed") {
        await settle(code);
        const whose = { provider: "claude", account: ask.account ?? config.PERSONAL };
        return { $: "end", end: { ok: false, text: sign_in(account(ask)), acted: acted.v, failure: { $: "signed_out", whose } } };
      }
      hit ||= msg.type === "assistant" && msg.error === "rate_limit";
      err = msg.type === "assistant" ? msg.error ?? err : err;
      if (msg.type === "user" && Array.isArray(msg.message.content)) {
        backs(msg.message.content).forEach((e) => log({ $: "Entry", ...e }));
      }
      if (msg.type !== "result") {
        continue;
      }
      windows(msg).forEach(([model, tokens]) => ask.window?.(ask.vendor, model, tokens));
      const ok = msg.subtype === "success" && !msg.is_error;
      const why = msg.subtype === "success" ? msg.result : msg.errors.join("; ");
      if (limit_ended(ok && code.cut !== "over", hit, code.over, info)) {
        return { $: "limit", until: info && reset(info), text: why, extra: extra(hit, code.over, info) };
      }
      if (ok && code.cut === "steer") {
        return { $: "steered" };
      }
      if (!ok) {
        const said = (err ? err + ": " : "") + (why || msg.subtype);
        if (ask.patient !== true) {
          console.error("claude-sub: " + said.slice(0, 300));
        }
        const text = BUSY_ERRORS.includes(err ?? "") ? BUSY : Api.said(said);
        return { $: unanswered(msg) ? "cut" : "end", end: { ok: false, text, why: said, acted: acted.v, long: TOO_LONG.test(why), failure: { $: "down", off: err !== undefined && OFF.includes(err) } } };
      }
      return { $: "end", end: { ok: true, text: msg.result.trim() } };
    }
  }

  async function settle(code: Code): Promise<void> {
    for (;;) {
      const r = await read(code);
      if (r.done || r.value.type === "result") {
        return;
      }
    }
  }

  function backs(content: unknown[]): Array<{ kind: "echo"; text: string; of: string }> {
    const results = content.filter((b) => get(b, "type") === "tool_result");
    return results.map((b) => ({ kind: "echo", text: (get(b, "is_error") ? "error: " : "") + (Api.show(get(b, "content")) || "(no output)"), of: text_of(get(b, "tool_use_id")) }));
  }

}

// the messages Claude Code reads, as they come; closed: it ends. A put's
// text `mark` (-1: none) ends a cache entry, an hour's (ENV): the view's
// mark (Prefix.view_blocks), so a turn reads the view the turn before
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
