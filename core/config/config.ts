import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import type { SettingFrom as From } from "../../protocol/app.ts";
import { BadSetting, DATA_DIR, ENV, from_home, take, variable } from "../../lib/env.ts";
import { err_code, err_why } from "../../lib/err.ts";
import type { DeviceName } from "../../lib/ids.ts";
import { get, list as items, parse, rec } from "../../lib/json.ts";
import { is_vendor, LABELS, VENDORS, Pick, type Fall, type Offer, type Vendor } from "../../lib/pick.ts";
import { write_whole } from "../write/write.ts";

type Profiles = Record<string, string[]>;

// each part of the program's settings, read by section(); programs, media
// and chatgpt stay as they were at the start
type Config = {
  models   : { offer: Offer; default_model: Pick; summary_model: Pick };
  memory   : { summary_context: number };
  chat     : { after: string; thinking: boolean };
  cleanup  : { archive_days: number; worktree_days: number };
  // off: the MCP servers switched off in Settings, for every mon
  mcp      : { off: string[]; notes: { env: string | null; file: string | null } };
  keys     : Record<string, string>;
  // the claude, codex and agent-browser run ("": the one on PATH)
  programs : { claude: string; codex: string; agent_browser: string };
  media    : { max: number };
  chatgpt  : { file: string };
};

export type McpReach =
  | { $: "stdio"; command: string; args: string[]; env: Record<string, string>; cwd: string }
  | { $: "http"; url: string; headers: Record<string, string> };

// defer: its tools wait behind ToolSearch, but for those in keep
export type McpServer = { name: string; device: DeviceName; timeout: number; defer: boolean; keep: string[] } & McpReach;

const LINE = 4096;
const NAME = 60;
const PROFILES = 50;
const RANKS = 20;
export const PROFILE_NEEDS = "a name (up to " + NAME + " characters, no \":\") and one to " + RANKS + " models";

const TEXT = z.union([z.string(), z.number()], "needs text or a number").nullish();
const PLACE = z.string("needs a path, as text").nullish();
const NAMES = "needs a list of names";

const FILE = z.object({
  vendors         : TEXT,
  models          : TEXT,
  default_model   : TEXT,
  summary_model   : TEXT,
  summary_context : TEXT,
  thinking        : TEXT,
  archive_days    : TEXT,
  worktree_days   : TEXT,
  after           : TEXT,
  chatgpt         : PLACE,
  claude          : PLACE,
  codex           : PLACE,
  agent_browser   : PLACE,
  media_mb        : TEXT.refine((mb) => mb === undefined || mb === null || Number(mb) > 0, "needs a number of MB, more than 0"),
  profiles        : z.unknown().transform((x, ctx): Profiles | null => {
    const profiles = profiles_of(x);
    if (profiles === null && x !== null) {
      ctx.addIssue("needs, for each profile, " + PROFILE_NEEDS + ", and at most " + PROFILES + " profiles");
    }
    return profiles;
  }).optional(),
  mcp             : z.unknown().optional(),
  mcp_off         : z.array(z.string(NAMES), NAMES).nullish(),
});

export type File = z.infer<typeof FILE>;

type SettingKey = "vendors" | "models" | "default_model" | "summary_model" | "summary_context" | "thinking" | "archive_days" | "worktree_days" | "after";

type TextKey = SettingKey | "chatgpt" | "claude" | "codex" | "agent_browser" | "media_mb";

type Setting = { key: SettingKey; def: string; server_only: boolean };

const FILE_PATH = DATA_DIR + "/config.json";
const KEYS_PATH = DATA_DIR + "/keys.json";
export const FILES = [FILE_PATH, KEYS_PATH];

export const SETTINGS: Setting[] = [
  { key: "vendors",         def: "claude-api",                        server_only: false },
  { key: "models",          def: LABELS.join(),                       server_only: false },
  { key: "default_model",   def: "claude-api:sonnet-5.6:medium:slow", server_only: false },
  { key: "summary_model",   def: "claude-api:sonnet-5.6:medium:slow", server_only: false },
  { key: "summary_context", def: "4",                                 server_only: false },
  { key: "thinking",        def: "off",                               server_only: false },
  { key: "archive_days",    def: "3",                                 server_only: false },
  { key: "worktree_days",   def: "14",                                server_only: false },
  { key: "after",           def: "",                                  server_only: true },
];

const DEFAULT_MODEL: Record<Vendor, string> = {
  "claude-sub" : "sonnet-5.6",
  "openai-sub" : "gpt-6.2-sol",
  "claude-api" : "sonnet-5.6",
  "openai-api" : "gpt-6.2-sol",
};

const NONE = "Not signed in and no API key: sign in with `monhive serve claude login` (or `monhive serve chatgpt login`) on the server, or set a key in Settings";

export const VARS: Record<string, string> = {
  anthropic       : "ANTHROPIC_API_KEY",
  openai          : "OPENAI_API_KEY",
};

// the home Claude Code is run with (Bun's os.homedir() keeps the one
// this process started with)
const HOME = ENV.HOME || os.homedir();

// the personal Claude account's folder: Claude Code's own default, run
// with no CLAUDE_CONFIG_DIR, its global config beside it (~/.claude.json)
export const CLAUDE_HOME = path.join(HOME, ".claude");

// the Claude account a mon takes unless set to another: CLAUDE_HOME's
export const PERSONAL = "personal";

// another Claude account's name, its sign-in in DATA_DIR/claude-<name>
const ACCOUNT = /^[a-z0-9][a-z0-9-]{0,23}$/;

// Codex's home for the ChatGPT sign-in's work (CODEX_HOME): its own
// config, instructions and threads; the sign-in stays chatgpt's file
export const CODEX_HOME = DATA_DIR + "/codex";

// the settings that variables set, over config.json's
const FROM_ENV = config_env();
const ENV_KEYS: Record<string, string> = Object.fromEntries(Object.entries(VARS).map(([name, v]) => [name, (take(v) ?? "").trim()]));

const STARTED = file_of(config_text(FILE_PATH));

const KEYS = config_keys(keys_read());

const FIXED: Omit<Config, "models" | "memory" | "chat" | "cleanup" | "mcp"> = {
  keys     : KEYS,
  programs : { claude: place(STARTED, "claude"), codex: place(STARTED, "codex"), agent_browser: place(STARTED, "agent_browser") },
  media    : { max: Number(given(STARTED, "media_mb") ?? 1024) * 2 ** 20 },
  chatgpt  : { file: place(STARTED, "chatgpt") || DATA_DIR + "/chatgpt.json" },
};

const MCP_NOTES: Config["mcp"]["notes"] = {
  env  : config_mcp_some(take("MONHIVE_MCP"))
    ? "MONHIVE_MCP is set, but monhive serve runs no MCP servers, so they are left out: put them in the mcp of a device's own ~/.monhive/config.json (for this computer, run monhive device beside the server)."
    : null,
  file : config_mcp_some(STARTED.mcp)
    ? "monhive serve runs no MCP servers: the mcp in " + FILE_PATH + " runs only on a Monhive device that reads this file (monhive device beside the server)."
    : null,
};

let FOLLOWED = config_usable().join();

let KEPT: string[] = [];

export const RELOADED = new Set<() => void>();

let CONFIG = config_make(STARTED);

export function section<K extends keyof Config>(name: K): Config[K] {
  return CONFIG[name];
}

function variable_of(key: string): string {
  return "MONHIVE_" + key.toUpperCase();
}

function config_env(): File {
  const { mcp: _mcp, mcp_off: _off, ...keys } = FILE.shape;
  const set = Object.fromEntries(Object.keys(keys).flatMap((key) => {
    const text = variable(variable_of(key));
    return text === undefined ? [] : [[key, key === "profiles" ? parse(text) ?? text : text]];
  }));
  return config_parse(set, variable_of);
}

function config_parse(x: unknown, named: (key: string) => string): File {
  const got = FILE.safeParse(x);
  if (!got.success) {
    const { path: [key], message } = got.error.issues[0];
    throw new BadSetting(String(key), named(String(key)) + " " + message);
  }
  return got.data;
}

function given(file: File, key: TextKey): string | undefined {
  return (FROM_ENV[key] ?? file[key] ?? undefined)?.toString();
}

function place(file: File, key: TextKey): string {
  return from_home(given(file, key) ?? "");
}

// what sets a setting, by its variable's name; null: none does
export function config_set_by(key: SettingKey | "profiles"): string | null {
  return FROM_ENV[key] === undefined ? null : variable_of(key);
}

export function config_from(file: File, key: SettingKey | "profiles"): From {
  return config_set_by(key) !== null ? "env" : file[key] !== undefined && file[key] !== null ? "file" : "default";
}

export function config_value(file: File, key: SettingKey): string {
  return given(file, key) ?? config_default(file, key);
}

export function config_default(file: File, key: SettingKey): string {
  const def = SETTINGS.find((s) => s.key === key)?.def ?? "";
  switch (key) {
    case "vendors": {
      const usable = config_usable();
      return [...usable, ...config_named(file).filter((v) => !usable.includes(v))].join() || def;
    }
    case "default_model":
    case "summary_model": {
      return config_default_pick(file) ?? def;
    }
    default: {
      return def;
    }
  }
}

function config_default_pick(file: File): string | null {
  const usable = config_usable();
  const offered = config_value(file, "vendors").split(",").map((v) => v.trim());
  const models = config_value(file, "models").split(",").map((m) => m.trim());
  const model = (v: Vendor) => (models.includes(DEFAULT_MODEL[v]) ? DEFAULT_MODEL[v] : Pick.models([v], models)[0]?.[1].label);
  const order = [...usable, ...VENDORS.filter((v) => !usable.includes(v))].filter((v) => offered.includes(v));
  const vendor = order.find((v) => model(v) !== undefined);
  return vendor === undefined ? null : Pick.text({ vendor, model: model(vendor), effort: "medium", speed: "slow" });
}

function config_named(file: File): Vendor[] {
  const falls = Object.values(FROM_ENV.profiles ?? file.profiles ?? {}).flat();
  const named = [given(file, "default_model") ?? "", given(file, "summary_model") ?? "", ...falls].map((text) => Pick.fields(text).vendor.trim());
  return VENDORS.filter((v) => named.includes(v) || KEPT.includes(v));
}

export function config_keep(vendors: string[]): void {
  if (vendors.join() === KEPT.join()) {
    return;
  }
  KEPT = vendors;
  try {
    config_reload();
  } catch (err) {
    console.error("monhive: " + err_why(err));
  }
}

// the vendors that can be asked here, in the order a default takes
// them: claude-sub signed in, openai-sub signed in, claude-api and
// openai-api with a key. Claude Code keeps its sign-in in its config dir:
// .credentials.json, or (macOS, in the keychain) only its account in its
// global config, .claude.json (beside the default folder, ~/.claude.json)
function config_usable(): Vendor[] {
  const claude = claude_signed(CLAUDE_HOME) || claude_accounts().length > 1;
  const chatgpt = typeof config_field(FIXED.chatgpt.file, "tokens", "refresh_token") === "string";
  const has: Record<Vendor, boolean> = { "claude-sub": claude, "openai-sub": chatgpt, "claude-api": KEYS.anthropic !== "", "openai-api": KEYS.openai !== "" };
  return Object.keys(has).filter(is_vendor).filter((v) => has[v]);
}

export function config_field(file: string, ...keys: string[]): unknown {
  let at: unknown;
  try {
    at = parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  return keys.reduce(get, at);
}

export function claude_signed(dir: string): boolean {
  const global = dir === CLAUDE_HOME ? HOME + "/.claude.json" : dir + "/.claude.json";
  return config_field(dir + "/.credentials.json", "claudeAiOauth") != null || config_field(global, "oauthAccount") != null;
}

// a Claude account's folder ("" or PERSONAL: CLAUDE_HOME)
export function claude_dir(account: string): string {
  if (account === "" || account === PERSONAL) {
    return CLAUDE_HOME;
  }
  if (!ACCOUNT.test(account)) {
    throw new Error("a Claude account's name is 1 to 24 lowercase letters, digits and dashes: " + account);
  }
  return DATA_DIR + "/claude-" + account;
}

// personal and the other Claude accounts signed in here
export function claude_accounts(): string[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(DATA_DIR);
  } catch {}
  const named = files.flatMap((f) => {
    const name = /^claude-(.+)$/.exec(f)?.[1];
    return name !== undefined && ACCOUNT.test(name) && claude_signed(DATA_DIR + "/" + f) ? [name] : [];
  });
  return [PERSONAL, ...named.sort()];
}

export function config_none(): string | null {
  return config_usable().length === 0 ? NONE : null;
}

export function config_follow(): boolean {
  const now = config_usable().join();
  if (now === FOLLOWED) {
    return false;
  }
  FOLLOWED = now;
  try {
    config_reload();
    return true;
  } catch (err) {
    console.error("monhive: the sign-ins changed, but " + err_why(err));
    return false;
  }
}

export function config_key_from(name: string, kept: Record<string, string>): From {
  return ENV_KEYS[name] ? "env" : kept[name] ? "file" : "default";
}

export function file_of(text: string | null): File {
  return config_parse(config_raw(text), (key) => "config.json's " + key);
}

function config_raw(text: string | null): Record<string, unknown> {
  const json = text === null ? {} : config_json(FILE_PATH, text);
  if (!rec(json)) {
    throw new BadSetting("config.json", "config.json is no JSON object");
  }
  return json;
}

function config_text(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err_code(err) === "ENOENT") {
      return null;
    }
    throw new BadSetting(path.basename(file), path.basename(file) + " can't be read (" + (err_code(err) ?? String(err)) + ")");
  }
}

// not the parser's why: it may quote a secret
function config_json(file: string, text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BadSetting(path.basename(file), path.basename(file) + " is no JSON");
  }
}

export function config_make(file: File): Config {
  const offer: Offer = {
    vendors : config_vendors(file),
    models  : config_value(file, "models").split(",").map((m) => m.trim()),
  };
  offer.profiles = config_profiles(file, offer);
  return {
    ...FIXED,
    models  : { offer, default_model: config_run(file, "default_model", offer), summary_model: config_run(file, "summary_model", offer) },
    memory  : { summary_context: config_whole(file, "summary_context", "of KB from 1 to 128", 1, 128) * 1000 },
    chat    : { after: config_value(file, "after"), thinking: config_on(file, "thinking") },
    cleanup : { archive_days: config_whole(file, "archive_days", "of days (0: never)"), worktree_days: config_whole(file, "worktree_days", "of days (0: never)") },
    mcp     : { off: file.mcp_off ?? [], notes: MCP_NOTES },
  };
}

// config.json with these changed, a null one gone, whatever else it holds
// kept as it was; settings of it are in use once config_reload reads them
export function config_save(changes: Partial<File>): void {
  const next = { ...config_raw(config_text(FILE_PATH)), ...changes };
  const kept = Object.fromEntries(Object.entries(next).filter(([key, value]) => !(key in changes) || value !== null));
  const mode = fs.existsSync(FILE_PATH) ? fs.statSync(FILE_PATH).mode & 0o777 : 0o600;
  write_whole(FILE_PATH, JSON.stringify(kept, null, 2) + "\n", mode);
}

// a setting's name in an error: its variable's, where that sets it
function shown(key: SettingKey): string {
  return config_set_by(key) ?? key;
}

function config_whole(file: File, key: SettingKey, of: string, least = 0, most = Infinity): number {
  const text = config_value(file, key);
  const n = Number(text);
  if (!/^\d+$/.test(text.trim()) || n < least || n > most) {
    throw new BadSetting(key, shown(key) + " is no whole number " + of + ": " + text.trim());
  }
  return n;
}

function config_on(file: File, key: SettingKey): boolean {
  const text = config_value(file, key);
  if (text !== "on" && text !== "off") {
    throw new BadSetting(key, shown(key) + " is neither on nor off: " + text);
  }
  return text === "on";
}

function config_run(file: File, key: SettingKey, offer: Offer): Pick {
  const pick = Pick.parse(shown(key), config_value(file, key), offer);
  if (typeof pick === "string") {
    throw new BadSetting(key, pick);
  }
  return pick;
}

// profiles by name, each its models as text; null: they aren't
export function profiles_of(x: unknown): Profiles | null {
  if (!rec(x) || Object.keys(x).length > PROFILES) {
    return null;
  }
  const line = (t: unknown): t is string => typeof t === "string" && t.trim() !== "" && t.length <= LINE && !/[\x00-\x1f\x7f]/.test(t);
  const out: Array<[string, string[]]> = [];
  for (const [name, list] of Object.entries(x)) {
    const key = name.trim();
    if (!line(key) || key.length > NAME || key.includes(":") || key === "__proto__" || out.some(([k]) => k === key) || !Array.isArray(list) || list.length === 0 || list.length > RANKS || !list.every(line)) {
      return null;
    }
    out.push([key, list.map((m) => m.trim())]);
  }
  return Object.fromEntries(out);
}

function config_profiles(file: File, offer: Offer): Record<string, Fall[]> {
  return Object.fromEntries(Object.entries(FROM_ENV.profiles ?? file.profiles ?? {}).map(([name, list]) => {
    const what = "profile " + JSON.stringify(name);
    if (LABELS.includes(name)) {
      throw new BadSetting("profiles", what + " is no name (none of a model, no \":\") with a list of models");
    }
    return [name, list.map((text) => {
      const fall = Pick.parse_fall(what, text, offer);
      if (typeof fall === "string") {
        throw new BadSetting("profiles", fall);
      }
      return fall;
    })];
  }));
}

function config_vendors(file: File): Vendor[] {
  const list = config_value(file, "vendors").split(",").map((v) => v.trim());
  const bad = list.find((v) => !is_vendor(v));
  if (bad !== undefined) {
    throw new BadSetting("vendors", shown("vendors") + " can't offer " + bad);
  }
  return list.filter(is_vendor);
}

export function config_mcp_prefix(device: DeviceName): string {
  return device.replace(/[^A-Za-z0-9-]/g, "-");
}

function config_mcp_some(raw: unknown): boolean {
  if (typeof raw === "string") {
    try {
      return raw.trim() !== "" && config_mcp_some(JSON.parse(raw));
    } catch {
      return true;
    }
  }
  const all = get(raw, "mcpServers") ?? raw;
  return typeof all === "object" && all !== null && Object.keys(all).length > 0;
}

export function config_mcp(raw: unknown, device: DeviceName, notes: string[] = []): McpServer[] {
  const all = get(raw, "mcpServers") ?? raw;
  if (!rec(all)) {
    throw new Error("mcp must be an object of servers by name");
  }
  return Object.entries(all).flatMap(([name, server]) => {
    try {
      return [config_server(name, server, device)];
    } catch (err) {
      notes.push(err_why(err) + ", so it is left out");
      return [];
    }
  });
}

function config_server(name: string, s: unknown, device: DeviceName): McpServer {
  const bad = (why: string) => new Error("mcp server " + JSON.stringify(name) + " " + why);
  const strs = (list: unknown, what: string): string[] => {
    if (list !== undefined && (!Array.isArray(list) || list.some((x) => typeof x !== "string"))) {
      throw bad("needs " + what + " as a list of strings");
    }
    return items(list).map(String);
  };
  const map = (obj: unknown, what: string): Record<string, string> => {
    if (obj !== undefined && (typeof obj !== "object" || obj === null || Array.isArray(obj) || Object.values(obj).some((x) => typeof x !== "string"))) {
      throw bad("needs " + what + " as an object of strings");
    }
    return Object.fromEntries(Object.entries(rec(obj) ? obj : {}).map(([k, v]) => [k, String(v)]));
  };
  if (!/^[A-Za-z0-9-]+(_[A-Za-z0-9-]+)*$/.test(name)) {
    throw bad("needs a name of letters, digits, - and single _s inside (its tools are named <server>__<tool>)");
  }
  if (!rec(s)) {
    throw bad("must be an object");
  }
  const type = s.type ?? (s.url === undefined ? "stdio" : "http");
  const timeout = s.timeout ?? 600;
  if (typeof timeout !== "number" || !(timeout > 0)) {
    throw bad("needs timeout as seconds, more than 0");
  }
  if (s.device !== undefined) {
    throw bad("has \"device\", which a device's own config.json doesn't take (its servers run on it)");
  }
  if (s.defer !== undefined && typeof s.defer !== "boolean") {
    throw bad("needs defer as true or false");
  }
  const server = { name: config_mcp_prefix(device) + "_" + name, device, timeout, defer: s.defer === true, keep: strs(s.keep, "keep") };
  if (type === "stdio") {
    if (typeof s.command !== "string" || s.command === "" || (s.cwd !== undefined && typeof s.cwd !== "string")) {
      throw bad("needs a command (and cwd, if any, as a string)");
    }
    return { ...server, $: "stdio", command: s.command, args: strs(s.args, "args"), env: map(s.env, "env"), cwd: typeof s.cwd === "string" ? s.cwd : "" };
  }
  if (type === "http") {
    if (typeof s.url !== "string" || s.url === "") {
      throw bad("needs a url");
    }
    return { ...server, $: "http", url: s.url, headers: map(s.headers, "headers") };
  }
  throw bad("has type " + JSON.stringify(type) + "; Monhive runs stdio and http (streamable HTTP) servers");
}

function config_keys(kept: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.keys(VARS).map((name) => [name, ENV_KEYS[name] || kept[name] || ""]));
}

export function config_reload(): void {
  const next = config_make(file_of(config_text(FILE_PATH)));
  Object.assign(KEYS, config_keys(keys_read()));
  CONFIG = next;
  RELOADED.forEach((f) => f());
}

export type Snapshot = { file: string | null; keys: string | null; version: string };

export function config_snapshot(): Snapshot {
  const file = config_text(FILE_PATH);
  const keys = config_text(KEYS_PATH);
  const hash = crypto.createHash("sha256").update((file ?? "\u0001none") + "\0" + (keys ?? "\u0001none"));
  return { file, keys, version: hash.digest("hex").slice(0, 32) };
}

function keys_read(): Record<string, string> {
  return keys_of(config_text(KEYS_PATH));
}

export function keys_of(text: string | null): Record<string, string> {
  if (text === null) {
    return {};
  }
  const json = config_json(KEYS_PATH, text);
  const keys = rec(json) ? json : {};
  return Object.fromEntries(Object.entries(keys).flatMap(([name, key]) => (typeof key === "string" && key !== "" ? [[name, key]] : [])));
}

export function keys_save(keys: Record<string, string>): void {
  write_whole(KEYS_PATH, keys_text(keys), 0o600);
}

function keys_text(keys: Record<string, string>): string | null {
  const kept = Object.fromEntries(Object.entries(keys).filter(([, key]) => key !== ""));
  return Object.keys(kept).length === 0 ? null : JSON.stringify(kept, null, 2) + "\n";
}
