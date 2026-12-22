import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { write_whole } from "../write/write.ts";
import { DATA_DIR, environment, variables_set } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import { manifest_read, type ExtensionId, type Field, type Manifest } from "../../protocol/extension.ts";

const DIR = DATA_DIR + "/extensions";
// NEW: a change until it moves in place; OLD + id: the code it replaces,
// which all() puts back if that was cut short
const NEW = ".new-";
const OLD = ".old-";

const CLONE_MS = 120e3;
const INSTALL_MS = 300e3;
const TOLD = 500;

// how long the output of a command that ended may take to be read
const LAST_MS = 500;

const NO_REPO = "There is no such folder on the server's computer.";

const ENV = process.platform === "win32"
  ? ["APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PATHEXT", "PROCESSOR_ARCHITECTURE", "PROGRAMFILES", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TMP", "USERNAME", "USERPROFILE"]
  : ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "XDG_STATE_HOME", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "NODE_EXTRA_CA_CERTS"];

// sealed: the secret settings' values; saved: the secrets it keeps itself
const STATE = z.object({
  url      : z.string(),
  commit   : z.string(),
  on       : z.boolean(),
  settings : z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  sealed   : z.record(z.string(), z.string()),
  saved    : z.record(z.string(), z.object({ box: z.string(), guarded: z.boolean() })),
  allows   : z.array(z.object({ for: z.enum(["password", "send", "secret"]), scope: z.string(), at: z.number() })),
});
type State = z.infer<typeof STATE>;

type Code = { manifest: Manifest; inputs: Map<string, z.ZodObject> };

// program: a string is why it can't be used
export type Extension = { id: ExtensionId; dir: string; state: State; program: Code | string };

type Fetched = { dir: string; commit: string; program: Code };

export namespace Store {

  // BUN_BE_BUN makes a compiled monhive act as plain Bun
  export function bun(args: string[]): { cmd: string[]; env: Record<string, string> } {
    return { cmd: [process.execPath, ...args], env: { ...variables_set(ENV), BUN_BE_BUN: "1" } };
  }

  export function local(url: string): boolean {
    return url.startsWith("file:") || path.isAbsolute(url);
  }

  export function source(given: string): { url: string } | string {
    const url = given.trim().replace(/^~(?=\/)/, os.homedir());
    if (/^(https|ssh|file):\/\//.test(url)) {
      const u = URL.parse(url);
      if (u?.protocol === "file:") {
        return u.host === "" && folder(u) ? { url } : NO_REPO;
      }
      return u === null ? "That is no URL." : u.password !== "" || (u.protocol === "https:" && u.username !== "") ? "The URL has a sign-in in it: leave it out, and let git's credential helper give it." : { url };
    }
    if (path.isAbsolute(url)) {
      return folder(url) ? { url } : NO_REPO;
    }
    return /^[\w.-]+@[\w.-]+:[^:]+$/.test(url) ? { url } : "An extension comes from a git URL (https://, ssh://, git@host:path) or a repo's full path on the server's computer.";
  }

  export function all(): Extension[] {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const names = fs.readdirSync(DIR);
    for (const name of names.filter((n) => n.startsWith(OLD))) {
      const dir = path.join(DIR, name.slice(OLD.length));
      if (fs.existsSync(dir) && !fs.existsSync(path.join(dir, "code"))) {
        fs.renameSync(path.join(DIR, name), path.join(dir, "code"));
      }
    }
    names.filter((name) => name.startsWith(NEW) || name.startsWith(OLD)).forEach((name) => drop(path.join(DIR, name)));
    return names.filter((name) => !name.startsWith(".")).sort().flatMap((name) => {
      const dir = path.join(DIR, name);
      const state = state_in(dir);
      if (state === null) {
        console.error("monhive: the extension in " + dir + " is left out: its state.json can't be read");
        return [];
      }
      return [{ id: name as ExtensionId, dir, state, program: program(path.join(dir, "code"), name) }];
    });
  }

  // on disk first, so a write that fails changes nothing
  export function save(ext: Extension, change: Partial<State>): void {
    const state = { ...ext.state, ...change };
    write_whole(path.join(ext.dir, "state.json"), JSON.stringify(state, null, 2) + "\n");
    ext.state = state;
  }

  // the caller moves its dir in place or drops it
  export async function fetch(url: string): Promise<Fetched | string> {
    const dir = path.join(DIR, NEW + crypto.randomUUID());
    const code = path.join(dir, "code");
    fs.mkdirSync(path.join(dir, "data"), { recursive: true, mode: 0o700 });
    const got = await ready(url, code);
    if (typeof got === "string") {
      drop(dir);
      return got;
    }
    return { dir, ...got };
  }

  async function ready(url: string, code: string): Promise<Omit<Fetched, "dir"> | string> {
    const env = environment();
    const asks_no_one = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_SSH_COMMAND: env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" };
    const cloned = await run(["git", "clone", "--quiet", "--depth", "1", "--", url, code], { ...env, ...asks_no_one }, DIR, CLONE_MS);
    if (!cloned.ok) {
      return "git couldn't fetch it: " + cloned.said;
    }
    const head = await run(["git", "-C", code, "rev-parse", "HEAD"], env, DIR, CLONE_MS);
    if (!head.ok) {
      return "the repo has no commit";
    }
    fs.rmSync(path.join(code, ".git"), { recursive: true, force: true });
    const got = program(code);
    if (typeof got === "string") {
      return got;
    }
    if (fs.existsSync(path.join(code, "package.json"))) {
      const locked = ["bun.lock", "bun.lockb"].some((f) => fs.existsSync(path.join(code, f)));
      const { cmd, env } = bun(["install", "--production", ...(locked ? ["--frozen-lockfile"] : [])]);
      const installed = await run(cmd, env, code, INSTALL_MS);
      if (!installed.ok) {
        return "its packages couldn't be installed: " + installed.said;
      }
    }
    return { commit: head.said, program: got };
  }

  export function place(fetched: Fetched, url: string): Extension | string {
    const id = fetched.program.manifest.id;
    const dir = path.join(DIR, id);
    if (fs.existsSync(dir)) {
      return state_in(dir) === null ? "An extension " + id + " whose state.json can't be read is in " + dir + ": repair it or delete that folder." : "There is an extension " + id + " here already: update it, or remove it first.";
    }
    const ext: Extension = { id, dir: fetched.dir, state: { url, commit: fetched.commit, on: true, settings: {}, sealed: {}, saved: {}, allows: [] }, program: fetched.program };
    save(ext, {});
    fs.renameSync(fetched.dir, dir);
    return { ...ext, dir };
  }

  export function swap(ext: Extension, fetched: Fetched): void {
    const code = path.join(ext.dir, "code");
    const old = path.join(DIR, OLD + ext.id);
    const next = path.join(fetched.dir, "code");
    drop(old);
    if (fs.existsSync(code)) {
      fs.renameSync(code, old);
    }
    try {
      fs.renameSync(next, code);
      save(ext, { commit: fetched.commit });
    } catch (err) {
      if (!fs.existsSync(next)) {
        fs.renameSync(code, next);
      }
      fs.renameSync(old, code);
      throw err;
    }
    ext.program = fetched.program;
    drop(old);
  }

  // all() sweeps it if this is cut short
  export function remove(ext: Extension): void {
    const gone = path.join(DIR, NEW + crypto.randomUUID());
    fs.renameSync(ext.dir, gone);
    drop(gone);
  }

  export function settings(ext: Extension): Field[] {
    return typeof ext.program === "string" ? [] : ext.program.manifest.settings;
  }

  export function drop(dir: string): void {
    fs.rmSync(dir, { recursive: true, force: true });
  }

}

// a bundle or another file git takes for a repo may come from anywhere, a
// folder only from this computer, but for Windows' network shares (\\host)
function folder(at: string | URL): boolean {
  try {
    const dir = typeof at === "string" ? at : fileURLToPath(at);
    return !/^[\\/]{2}/.test(dir) && fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function state_in(dir: string): State | null {
  try {
    return STATE.parse(JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8")));
  } catch {
    return null;
  }
}

function program(code: string, id?: string): Code | string {
  let text: string;
  try {
    text = fs.readFileSync(path.join(code, "extension.json"), "utf8");
  } catch {
    return "it has no extension.json";
  }
  const manifest = manifest_read(text);
  if (typeof manifest === "string") {
    return manifest;
  }
  if (id !== undefined && manifest.id !== id) {
    return "its extension.json is " + manifest.id + "'s";
  }
  if (manifest.main !== undefined && !fs.existsSync(path.join(code, manifest.main))) {
    return "it has no " + manifest.main + ", its main";
  }
  const inputs = new Map<string, z.ZodObject>();
  for (const tool of manifest.tools) {
    const input = input_of(tool.input);
    if (typeof input === "string") {
      return "its tool " + tool.name + "'s input can't be used: " + input;
    }
    inputs.set(tool.name, input);
  }
  return { manifest, inputs };
}

function input_of(schema: Record<string, unknown>): z.ZodObject | string {
  try {
    const input = z.fromJSONSchema(schema);
    if (!(input instanceof z.ZodObject)) {
      return "it is no object";
    }
    // throws on two parts with one id, which fromJSONSchema takes; each turn's
    // tool list prints it
    z.toJSONSchema(input, { io: "input" });
    return input;
  } catch (err) {
    return err_why(err);
  }
}

async function run(cmd: string[], env: Record<string, string | undefined>, cwd: string, ms: number): Promise<{ ok: boolean; said: string }> {
  try {
    const p = Bun.spawn(cmd, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms, windowsHide: true });
    const read = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    const [out, err] = await Promise.race([read, Bun.sleep(LAST_MS).then(() => ["", ""])]);
    return p.exitCode === 0 ? { ok: true, said: out.trim() } : { ok: false, said: p.signalCode === null ? err.trim().slice(-TOLD) : "it took over " + ms / 1e3 + " s" };
  } catch (err) {
    return { ok: false, said: err_why(err) };
  }
}
