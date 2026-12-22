import * as os from "node:os";
import { z } from "zod";
import type { Img, Out, Spec } from "../../protocol/model.ts";
import { clip } from "../../lib/clip.ts";
import type * as config from "../config/config.ts";
import { err_why, misread } from "../../lib/err.ts";
import type { DeviceName, MonId } from "../../lib/ids.ts";
import { get, list as items, parse, rec, text_of } from "../../lib/json.ts";
import type { DeviceRequest } from "../../protocol/app.ts";
import { DeviceTools, WIN } from "./device-tools.ts";

type Link = {
  ask   : (method: string, params: object, signal: AbortSignal) => Promise<unknown>;
  tell  : (method: string, params: object, signal?: AbortSignal) => Promise<void>;
  close : () => void;
  dead  : () => string | null;
};

type Started = {
  up    : Promise<Spec[] | string> | null;
  fail  : { why: string; till: number } | null;
  link  : Link | null;
  names : Map<string, string>;
  stale : boolean;
  kept  : { specs: Spec[]; at: number } | null;
};

// left: its tools left out (listed), lefts: what each mon was told of
// that
type Told = {
  said  : string | null;
  shown : boolean;
  heard : Map<string, string | null>;
  left  : string;
  lefts : Map<string, string>;
};

// turns: how many running turns hold it
type Kept = {
  conf  : config.McpServer;
  calls : number;
  turns : number;
  gone  : boolean;
};

type Server = Kept & Started & Told;

type Run = (device: DeviceName, request: DeviceRequest, signal: AbortSignal) => Promise<Out>;
export type Servers = { all: Map<string, Server>; note: (text: string) => void; run: Run; open: (device: DeviceName) => boolean; off: () => string[] };

// the servers a turn started with, which it keeps to its end
export type Lease = Servers["all"];

// a tool's name, as the model sees it, is at most this long at every
// vendor Monhive talks to, tested 16 Nov 2026
export const NAME_MOST = 128;

const START_MS = 60e3;
const LIST_MS = 5e3;
const KEEP_MS = 3600e3;
const RETRY_FAILED_START_MS = 30e3;
const KILL_AFTER_TERM_MS = 3e3;
const MESSAGE_MAX_CHARS = 16 * 2 ** 20;
const IMAGE_MAX_BYTES = 5 * 2 ** 20;

const EXPIRED = "ended its session (HTTP 404)";

export const MCP_VERSION = "2025-06-18";
const INIT    = { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "monhive", version: "1" } };

const TAIL = 1000;

const TEXTS = z.record(z.string(), z.string());

// how a device is told to reach a server: a program with a url of "", or a
// url with a command of ""
const REACH: z.ZodType<config.McpReach> = z.object({ command: z.string(), args: z.array(z.string()), env: TEXTS, cwd: z.string(), url: z.string(), headers: TEXTS })
  .refine(({ command, url }) => (command === "") !== (url === ""), "needs a command or a url, not both")
  .transform(({ command, args, env, cwd, url, headers }) => (url === "" ? { $: "stdio", command, args, env, cwd } : { $: "http", url, headers }));

const PASS = WIN
  ? ["APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE", "PROGRAMFILES"]
  : ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR"];

const HERE = new Map<string, { link: Link; changed: boolean }>();

export namespace Mcp {

  export function servers(note: (text: string) => void, run: Run, open: (device: DeviceName) => boolean, off: () => string[]): Servers {
    return { all: new Map(), note, run, open, off };
  }

  export function sync(servers: Servers, confs: config.McpServer[]): void {
    const want = new Map(confs.map((conf) => [conf.name, conf]));
    for (const [name, s] of servers.all) {
      if (JSON.stringify(want.get(name)) !== JSON.stringify(s.conf)) {
        s.gone = true;
        done(servers, s);
        servers.all.delete(name);
      }
    }
    for (const conf of want.values()) {
      if (!servers.all.has(conf.name)) {
        servers.all.set(conf.name, { conf, up: null, fail: null, link: null, names: new Map(), stale: false, kept: null, said: null, shown: false, heard: new Map(), left: "", lefts: new Map(), calls: 0, turns: 0, gone: false });
      }
    }
  }

  // a turn's servers: the ones on when it starts, kept to its end, so a
  // change (Settings' switch too) applies to the turns after it and cuts none
  export function hold(servers: Servers): Lease {
    const all = on(servers);
    all.forEach((s) => (s.turns += 1));
    return all;
  }

  export function free(servers: Servers, all: Lease): void {
    all.forEach((s) => {
      s.turns -= 1;
      done(servers, s);
    });
  }

  export function on(servers: Servers): Lease {
    const off = servers.off();
    return new Map([...servers.all].filter(([name]) => !off.includes(name)));
  }

  // a server removed, replaced or turned off closes once nothing uses it
  export function done(servers: Servers, s: Server): void {
    if ((s.gone || servers.off().includes(s.conf.name)) && s.calls === 0 && s.turns === 0) {
      close(s);
    }
  }

  export async function list(servers: Servers, all: Lease): Promise<Spec[]> {
    const on = [...all.values()].sort((a, b) => by_name(a.conf.name, b.conf.name));
    const waited = new AbortController();
    const late = DeviceTools.nap(LIST_MS, waited.signal).then(() => null);
    const now = DeviceTools.nap(0, waited.signal).then(() => null);
    try {
      const lists = await Promise.all(on.map((s) => tools(servers, s, kept(s) === null || s.stale ? late : now)));
      return lists.flat();
    } finally {
      waited.abort();
    }
  }

  // a server's tools once up or failed by `wait`'s end; else it goes on
  // starting, and its tools kept from the last hour stand for it. One with
  // some waits only for `now`, a 0 ms timer, which one already up beats
  async function tools(servers: Servers, s: Server, wait: Promise<null>): Promise<Spec[]> {
    const got = await Promise.race([start(servers, s), wait]);
    return got === null ? starting(servers, s) : typeof got === "string" ? kept(s) ?? [] : got;
  }

  // the model is told only of tools left out
  function starting(servers: Servers, s: Server): Spec[] {
    const keeps = kept(s);
    if (keeps === null && s.said === null) {
      tell(servers, s, "is still starting; its tools are left out until it is up", false);
    }
    return keeps ?? [];
  }

  // the tools last listed within KEEP_MS, kept a while more
  export function kept(s: Server): Spec[] | null {
    s.kept = s.kept !== null && Date.now() - s.kept.at <= KEEP_MS ? s.kept : null;
    if (s.kept !== null) {
      s.kept.at = Date.now();
    }
    return s.kept?.specs ?? null;
  }

  export function used(servers: Servers): void {
    const now = Date.now();
    for (const s of servers.all.values()) {
      if (s.kept !== null) {
        s.kept.at = now;
      }
    }
  }

  export function heard(servers: Servers, off: string[], who: MonId): string[] {
    const told = unheard(servers, off, who, true);
    told.count();
    return told.notes;
  }

  // the notes who hasn't heard yet, and what counts those heard
  export function unheard(servers: Servers, off: string[], who: MonId, viewed = false): { notes: string[]; count: () => void } {
    const notes: string[] = [];
    const counts: Array<() => void> = [];
    for (const s of servers.all.values()) {
      if (s.gone || off.includes(s.conf.name) || s.said === (s.heard.get(who) ?? null) || (viewed && !s.shown)) {
        continue;
      }
      const said = s.said;
      counts.push(() => s.heard.set(who, said));
      notes.push(said ?? "MCP server " + s.conf.name + " works again.");
    }
    for (const s of servers.all.values()) {
      if (s.gone || off.includes(s.conf.name) || s.left === (s.lefts.get(who) ?? "")) {
        continue;
      }
      const left = s.left;
      counts.push(() => s.lefts.set(who, left));
      notes.push(...(left === "" ? [] : [left_note(s)]));
    }
    return { notes, count: () => counts.forEach((c) => c()) };
  }

  function left_note(s: Server): string {
    return "MCP server " + s.conf.name + " has tools left out: " + s.left + ".";
  }

  export function forget(servers: Servers, who: MonId): void {
    servers.all.forEach((s) => {
      s.heard.delete(who);
      s.lefts.delete(who);
    });
  }

  async function start(servers: Servers, s: Server): Promise<Spec[] | string> {
    if (!servers.open(s.conf.device)) {
      close(s);
      s.fail = null;
      const why = "can't run: device " + s.conf.device + " isn't open";
      tell(servers, s, why + (kept(s) === null ? "; its tools are left out until it is" : "; its tools stay listed, but calls fail until it is"), false);
      return why;
    }
    if (s.link !== null && s.link.dead() !== null) {
      close(s);
    }
    if (s.up === null && s.fail !== null && Date.now() < s.fail.till) {
      return s.fail.why;
    }
    if (s.up === null) {
      s.up = open(servers, s);
    } else if (s.stale) {
      s.stale = false;
      s.up = s.up.then(() => listed(servers, s, AbortSignal.timeout(START_MS))).catch((err: unknown) => "failed to list its tools: " + err_why(err));
    }
    const up = s.up;
    const got = await up;
    if (s.up !== up) {
      return got;
    }
    if (typeof got === "string") {
      close(s);
      s.fail = { why: got, till: Date.now() + RETRY_FAILED_START_MS };
      tell(servers, s, got + (kept(s) === null ? "; its tools are left out until it starts" : "; its tools stay listed, but calls fail until it starts"), true);
      return got;
    }
    s.fail = null;
    s.kept = { specs: got, at: Date.now() };
    s.said = null;
    return got;
  }

  async function open(servers: Servers, s: Server): Promise<Spec[] | string> {
    const timer = AbortSignal.timeout(START_MS);
    const changed = () => (s.stale = true);
    let up = false;
    let link: Link | null = null;
    const died = (why: string) => up && s.link === link && tell(servers, s, why + "; the next call starts it again", false);
    try {
      link = s.link = device(s.conf, servers.run, changed, died);
      await link.ask("initialize", INIT, timer);
      await link.tell("notifications/initialized", {}, timer);
      const specs = await listed(servers, s, timer);
      up = true;
      return specs;
    } catch (err) {
      return timer.aborted ? "didn't start within " + START_MS / 1e3 + " s" : "failed to start: " + err_why(err);
    }
  }

  // its tools, named for the model; one whose name is over the vendors'
  // NAME_MOST characters or clashes with another's once made theirs, or
  // whose input schema they refuse, left out, logged and told the chat
  async function listed(servers: Servers, s: Server, signal: AbortSignal): Promise<Spec[]> {
    const specs: Spec[] = [];
    const names = new Map<string, string>();
    const left: string[] = [];
    let cursor: string | undefined;
    do {
      if (s.link === null) {
        throw new Error("was closed");
      }
      const got = await s.link.ask("tools/list", cursor === undefined ? {} : { cursor }, signal);
      for (const tool of items(get(got, "tools"))) {
        const name = tool_name(s.conf.name, String(get(tool, "name")));
        const long = name.length > NAME_MOST ? "its name for the model, " + name + ", is over " + NAME_MOST + " characters" : null;
        const schema = long ?? (names.has(name) ? "its name is another's for the model" : schema_of(get(tool, "inputSchema")));
        if (typeof schema === "string") {
          left.push(JSON.stringify(String(get(tool, "name"))) + " (" + schema + ")");
          continue;
        }
        const own = String(get(tool, "name"));
        names.set(name, own);
        const defer = s.conf.defer && !s.conf.keep.includes(own);
        specs.push({ name, info: text_of(get(tool, "description")), schema, ...(defer ? { defer } : {}) });
      }
      const more = get(got, "nextCursor");
      cursor = typeof more === "string" ? more : undefined;
    } while (cursor !== undefined);
    if (left.join(", ") !== s.left) {
      s.left = left.join(", ");
      if (s.left !== "") {
        console.error("monhive: MCP server " + s.conf.name + " has tools left out: " + s.left);
        say(servers, s, left_note(s));
      }
    }
    s.names = names;
    return specs.sort((a, b) => by_name(a.name, b.name));
  }

  export function by_name(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  // an input schema the vendors take, else why none: an object's, with
  // properties (Anthropic refuses anyOf, oneOf and allOf at its top)
  function schema_of(given: unknown): object | string {
    const obj = rec(given) ? given : {};
    if (obj.type !== undefined && obj.type !== "object") {
      return "its input isn't an object";
    }
    const top = ["anyOf", "oneOf", "allOf"].find((k) => k in obj);
    if (top !== undefined) {
      return "its input schema has " + top + " at its top, which the vendors refuse";
    }
    return { ...obj, type: "object", properties: rec(obj.properties) ? obj.properties : {} };
  }

  function tell(servers: Servers, s: Server, why: string, show: boolean): void {
    const text = "MCP server " + s.conf.name + " " + why + ".";
    if (text !== s.said) {
      s.said = text;
      s.shown = show;
      if (show) {
        say(servers, s, text);
      }
    }
  }

  function say(servers: Servers, s: Server, text: string): void {
    if (!s.gone) {
      servers.note(text);
    }
  }

  export function find(all: Lease, name: string): Server | null {
    const at = name.indexOf("__");
    return (at > 0 ? all.get(name.slice(0, at)) : undefined) ?? null;
  }

  export async function call(servers: Servers, s: Server, name: string, args: object, signal: AbortSignal): Promise<Out> {
    const head = "MCP server " + s.conf.name + " ";
    const fail = (text: string): Out => ({ text, fail: true });
    // a Stop ends this call's wait for the start, not the start, which
    // the list and other calls share
    const stopped = new Promise<null>((ok) => (signal.aborted ? ok(null) : signal.addEventListener("abort", () => ok(null), { once: true })));
    s.calls += 1;
    try {
      for (let again = true; ; again = false) {
        if (!servers.open(s.conf.device)) {
          return fail(head + "can't run: device " + s.conf.device + " isn't open.");
        }
        if (s.link === null || s.link.dead() !== null || !s.names.has(name)) {
          const got = await Promise.race([start(servers, s), stopped]);
          if (got === null) {
            return fail("Stopped.");
          }
          if (typeof got === "string") {
            return fail(head + got + ".");
          }
        }
        const link = s.link;
        if (link === null || !s.names.has(name)) {
          return fail("No tool " + name + ".");
        }
        const timer = AbortSignal.timeout(s.conf.timeout * 1000);
        try {
          return out(await link.ask("tools/call", { name: s.names.get(name), arguments: args }, AbortSignal.any([signal, timer])));
        } catch (err) {
          const why = link.dead();
          if (signal.aborted) {
            return fail("Stopped.");
          }
          if (timer.aborted) {
            return fail(head + "didn't answer within " + s.conf.timeout + " s; the call was cancelled.");
          }
          if (again && why?.startsWith(EXPIRED)) {
            continue;
          }
          const next = why === "was ended by Monhive" ? "." : "; the next call starts it again.";
          return fail(head + (why === null ? "failed: " + err_why(err) + "." : why + next));
        }
      }
    } finally {
      s.calls -= 1;
      done(servers, s);
    }
  }

  function out(got: unknown): Out {
    const texts: string[] = [];
    const imgs: Img[] = [];
    for (const part of items(get(got, "content"))) {
      const res = get(part, "resource");
      const [type, data, mime, said] = [get(part, "type"), get(part, "data"), get(part, "mimeType"), get(res, "text")];
      const pic = type === "image" && typeof data === "string" && typeof mime === "string" && /^image\/(png|jpeg|gif|webp)$/.test(mime);
      if (type === "text") {
        texts.push(text_of(get(part, "text")));
      } else if (pic && data.length * 0.75 <= IMAGE_MAX_BYTES) {
        imgs.push({ type: mime, data });
      } else if (type === "resource" && typeof said === "string") {
        texts.push(said);
      } else {
        texts.push("[" + [type, mime ?? get(res, "mimeType"), get(part, "uri") ?? get(res, "uri")].filter((x) => typeof x === "string").join(" ") + "]");
      }
    }
    if (texts.length === 0 && imgs.length === 0 && get(got, "structuredContent") !== undefined) {
      texts.push(JSON.stringify(get(got, "structuredContent")));
    }
    const text = clip();
    text.add(texts.join("\n"));
    return { text: text.text(), fail: get(got, "isError") === true, imgs };
  }

  function close(s: Server): void {
    const link = s.link;
    s.link = null;
    link?.close();
    s.up = null;
    s.stale = false;
    s.names = new Map();
  }

  function tool_name(server: string, tool: string): string {
    return (server + "__" + tool).replace(/[^A-Za-z0-9_-]/g, "_");
  }

  function reason(signal: AbortSignal): Error {
    const why: unknown = signal.reason;
    return why instanceof Error ? why : new Error(why === undefined ? "stopped" : text_of(why));
  }

  function answer(msg: unknown): object {
    const id = get(msg, "id");
    if (get(msg, "method") === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Monhive offers no " + String(get(msg, "method")) } };
  }

  async function* texts(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
    const reader = stream.getReader();
    const text = new TextDecoder();
    try {
      for (let got = await reader.read(); !got.done; got = await reader.read()) {
        yield text.decode(got.value, { stream: true });
      }
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  function stdio(conf: Extract<config.McpReach, { $: "stdio" }>, changed: () => void, died: (why: string) => void): Link {
    const env = Object.fromEntries(PASS.flatMap((k) => {
      const v = process.env[k];
      return v === undefined ? [] : [[k, v]];
    }));
    const proc = Bun.spawn([conf.command, ...conf.args], { cwd: conf.cwd || undefined, env: { ...env, ...conf.env }, stdin: "pipe", stdout: "pipe", stderr: "pipe", detached: !WIN, windowsHide: true });
    const waits = new Map<number, { ok: (got: unknown) => void; no: (err: Error) => void }>();
    let next = 0;
    let dead: string | null = null;
    let tail = "";
    let ended = false;
    const fail = (why: string) => {
      if (dead === null) {
        dead = why;
        died(why);
      }
      const gone = dead;
      waits.forEach((w) => w.no(new Error(gone)));
      waits.clear();
    };
    const write = (msg: object) => {
      try {
        void proc.stdin.write(JSON.stringify(msg) + "\n");
        void proc.stdin.flush();
      } catch {}
    };
    const heard = (line: string) => {
      const msg = parse(line);
      const [id, method, error] = [get(msg, "id"), get(msg, "method"), get(msg, "error")];
      const w = waits.get(Number(id));
      if (method !== undefined && id !== undefined) {
        write(answer(msg));
      } else if (method === "notifications/tools/list_changed") {
        changed();
      } else if (w !== undefined) {
        waits.delete(Number(id));
        error === undefined ? w.ok(get(msg, "result")) : w.no(new Error(text_of(get(error, "message"), JSON.stringify(error))));
      }
    };
    const end = () => {
      if (!ended) {
        ended = true;
        try {
          void proc.stdin.end();
        } catch {}
        try {
          process.kill(-proc.pid, "SIGTERM");
        } catch {}
        setTimeout(() => DeviceTools.kill(-proc.pid), KILL_AFTER_TERM_MS).unref();
      }
    };
    (async () => {
      let rest: string[] = [];
      let size = 0;
      for await (const chunk of texts(proc.stdout)) {
        const parts = chunk.split("\n");
        rest.push(parts[0]);
        size += parts[0].length;
        const lines = parts.length === 1 ? [] : [rest.join(""), ...parts.slice(1, -1)];
        if (parts.length > 1) {
          const last = parts[parts.length - 1];
          [rest, size] = [[last], last.length];
        }
        if (size > MESSAGE_MAX_CHARS || lines.some((line) => line.length > MESSAGE_MAX_CHARS)) {
          throw new Error("sent a message over " + MESSAGE_MAX_CHARS + " characters");
        }
        lines.forEach((line) => line.trim() !== "" && heard(line));
      }
    })().catch((err: unknown) => {
      fail(err_why(err) + "; Monhive ended it");
      end();
    });
    const err = (async () => {
      for await (const chunk of texts(proc.stderr)) {
        tail = (tail + chunk).slice(-TAIL);
      }
    })().catch(() => {});
    void proc.exited.then(async (code) => {
      end();
      await Promise.race([err, Bun.sleep(200)]);
      const how = proc.signalCode ? "was killed by " + proc.signalCode : "exited with code " + code;
      const said = tail.trim();
      fail(how + (said === "" ? "" : ": " + said.split("\n").slice(-5).join(" / ")));
    });
    const tell = (method: string, params: object) => {
      write({ jsonrpc: "2.0", method, params });
      return Promise.resolve();
    };
    const ask = (method: string, params: object, signal: AbortSignal) => new Promise<unknown>((ok, no) => {
      if (dead !== null || signal.aborted) {
        no(dead !== null ? new Error(dead) : reason(signal));
        return;
      }
      const id = ++next;
      const stop = () => {
        waits.delete(id);
        void tell("notifications/cancelled", { requestId: id, reason: "stopped" });
        no(reason(signal));
      };
      signal.addEventListener("abort", stop, { once: true });
      const done = () => signal.removeEventListener("abort", stop);
      waits.set(id, {
        ok: (got) => {
          done();
          ok(got);
        },
        no: (err) => {
          done();
          no(err);
        },
      });
      write({ jsonrpc: "2.0", id, method, params });
    });
    const close = () => {
      fail(dead ?? "was ended by Monhive");
      end();
    };
    return { ask, tell, close, dead: () => dead };
  }

  function told({ $: _$, ...conf }: config.McpServer): object {
    return { command: "", args: [], env: {}, cwd: "", url: "", headers: {}, ...conf };
  }

  // a server's address with this device's variables in place of each ${NAME}
  function filled(conf: config.McpReach): config.McpReach {
    const vars = (text: string) => text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, v: string) => {
      const value = process.env[v];
      if (value === undefined) {
        throw new Error("uses ${" + v + "}, which isn't set");
      }
      return value;
    });
    const each = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).map(([k, v]) => [k, vars(v)]));
    if (conf.$ === "stdio") {
      return { $: conf.$, env: each(conf.env), command: vars(conf.command), args: conf.args.map(vars), cwd: vars(conf.cwd).replace(/^~(?=[\\/]|$)/, os.homedir()) };
    }
    const headers = each(conf.headers);
    const url = vars(conf.url);
    if (!URL.canParse(url)) {
      throw new Error("needs a url");
    }
    return { $: conf.$, url, headers };
  }

  function device(conf: config.McpServer, run: Run, changed: () => void, died: (why: string) => void): Link {
    const key = crypto.randomUUID();
    const request = (input: object): DeviceRequest => ({ name: "mcp", input: { key, ...input }, cwd: "" });
    let dead: string | null = null;
    const send = async (input: object, signal: AbortSignal) => {
      if (dead !== null) {
        throw new Error(dead);
      }
      const out = await run(conf.device, request(input), signal);
      if (signal.aborted) {
        throw reason(signal);
      }
      if (out.fail) {
        throw new Error(out.text);
      }
      const got: unknown = JSON.parse(out.text);
      if (get(got, "changed")) {
        changed();
      }
      if (get(got, "dead") && dead === null) {
        dead = String(get(got, "dead")) + " (on " + conf.device + ")";
        died(dead);
      }
      if (dead !== null || get(got, "error") !== undefined) {
        throw new Error(dead ?? String(get(got, "error")));
      }
      return get(got, "result");
    };
    const ask = (method: string, params: object, signal: AbortSignal) => send({ conf: method === "initialize" ? told(conf) : undefined, method, params }, signal);
    const tell = (method: string, params: object, signal = AbortSignal.timeout(START_MS)) => send({ method, params, tell: true }, signal).then(() => {});
    const close = () => {
      if (dead === null) {
        dead = "was ended by Monhive";
        run(conf.device, request({ method: "close" }), AbortSignal.timeout(START_MS)).catch(() => undefined);
      }
    };
    return { ask, tell, close, dead: () => dead };
  }

  export async function here(input: unknown, signal: AbortSignal): Promise<Out> {
    const [key, method, given] = [String(get(input, "key")), String(get(input, "method")), get(input, "params")];
    const params = rec(given) ? given : {};
    const answer = (got: object): Out => {
      const s = HERE.get(key);
      const changed = s?.changed ?? false;
      if (s) {
        s.changed = false;
      }
      return { text: JSON.stringify({ ...got, changed }), fail: false };
    };
    let s = HERE.get(key);
    if (method === "close") {
      s?.link.close();
      HERE.delete(key);
      return answer({});
    }
    if (method === "initialize") {
      s?.link.close();
      HERE.delete(key);
      const reach = REACH.safeParse(get(input, "conf"));
      if (!reach.success) {
        return answer({ dead: "has settings its device can't read: " + misread(reach.error) });
      }
      let conf: config.McpReach;
      try {
        conf = filled(reach.data);
      } catch (err) {
        return answer({ dead: err_why(err) });
      }
      const mark = { changed: false };
      const changed = () => (mark.changed = true);
      s = Object.assign(mark, { link: conf.$ === "http" ? http(conf, changed) : stdio(conf, changed, () => {}) });
      HERE.set(key, s);
    }
    if (s === undefined) {
      return answer({ dead: "isn't running: Monhive there restarted or lost the server" });
    }
    try {
      const result = get(input, "tell") ? await s.link.tell(method, params) : await s.link.ask(method, params, signal);
      return answer({ result });
    } catch (err) {
      const dead = s.link.dead();
      if (dead !== null) {
        HERE.delete(key);
      }
      return answer(dead !== null ? { dead } : { error: err_why(err) });
    }
  }

  export function lost(): void {
    HERE.forEach((s) => s.link.close());
    HERE.clear();
  }

  function http(conf: Extract<config.McpReach, { $: "http" }>, changed: () => void): Link {
    let session: string | null = null;
    let version: string | null = null;
    let dead: string | null = null;
    let next = 0;
    const ender = new AbortController();
    const headers = (): Record<string, string> => ({
      "content-type" : "application/json",
      "accept"       : "application/json, text/event-stream",
      ...conf.headers,
      ...(session === null ? {} : { "mcp-session-id": session }),
      ...(version === null ? {} : { "mcp-protocol-version": version }),
    });
    const post = (msg: object, signal: AbortSignal) => {
      return fetch(conf.url, { method: "POST", headers: headers(), body: JSON.stringify(msg), signal: AbortSignal.any([signal, ender.signal]), timeout: false } as RequestInit);
    };
    const tell = async (method: string, params: object, signal = AbortSignal.timeout(START_MS)) => {
      const res = await post({ jsonrpc: "2.0", method, params }, signal);
      await res.body?.cancel();
      if (!res.ok) {
        throw new Error("HTTP " + res.status);
      }
    };
    const heard = (msg: unknown, id: number): unknown => {
      if (get(msg, "method") !== undefined && get(msg, "id") !== undefined) {
        post(answer(msg), AbortSignal.timeout(START_MS)).then((res) => res.body?.cancel(), () => undefined);
      } else if (get(msg, "method") === "notifications/tools/list_changed") {
        changed();
      } else if (Number(get(msg, "id")) === id) {
        return msg;
      }
      return null;
    };
    const read = async (res: Response, id: number): Promise<unknown> => {
      const sse = (res.headers.get("content-type") ?? "").includes("text/event-stream");
      const event = (text: string) => {
        const data = text.split(/\r\n|\r|\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, ""));
        return data.length === 0 ? null : heard(parse(data.join("\n")), id);
      };
      if (res.body === null) {
        throw new Error("sent no body");
      }
      let text = "";
      for await (const chunk of texts(res.body)) {
        text += chunk;
        if (text.length > MESSAGE_MAX_CHARS) {
          throw new Error("sent a message over " + MESSAGE_MAX_CHARS + " characters");
        }
        const events = sse ? text.split(/\r\n\r\n|\n\n|\r\r/) : [];
        text = sse ? events.pop() ?? "" : text;
        for (const msg of events.map(event)) {
          if (msg !== null) {
            return msg;
          }
        }
      }
      return sse ? event(text) : heard(JSON.parse(text), id);
    };
    const ask = async (method: string, params: object, signal: AbortSignal) => {
      if (dead !== null) {
        throw new Error(dead);
      }
      const id = ++next;
      const stop = () => {
        tell("notifications/cancelled", { requestId: id, reason: "stopped" }).catch(() => undefined);
      };
      signal.addEventListener("abort", stop, { once: true });
      try {
        const res = await post({ jsonrpc: "2.0", id, method, params }, signal);
        if (res.status === 404 && session !== null) {
          await res.body?.cancel();
          end(EXPIRED);
          throw new Error(EXPIRED);
        }
        if (!res.ok) {
          throw new Error("HTTP " + res.status + ": " + (await res.text()).slice(0, 300));
        }
        session = method === "initialize" ? res.headers.get("mcp-session-id") : session;
        const msg = await read(res, id);
        if (msg === null) {
          throw new Error("no answer to " + method);
        }
        const error = get(msg, "error");
        if (error !== undefined) {
          throw new Error(text_of(get(error, "message"), JSON.stringify(error)));
        }
        version = method === "initialize" ? text_of(get(get(msg, "result"), "protocolVersion"), MCP_VERSION) : version;
        return get(msg, "result");
      } catch (err) {
        if (err_why(err).startsWith("sent a message over")) {
          end(err_why(err) + "; Monhive ended it");
        }
        throw dead !== null ? new Error(dead) : err;
      } finally {
        signal.removeEventListener("abort", stop);
      }
    };
    const end = (why: string) => {
      if (dead === null) {
        dead = why;
        ender.abort(new Error(why));
        if (session !== null && why !== EXPIRED) {
          fetch(conf.url, { method: "DELETE", headers: headers(), signal: AbortSignal.timeout(KILL_AFTER_TERM_MS) }).then((res) => res.body?.cancel(), () => undefined);
        }
      }
    };
    return { ask, tell, close: () => end("was ended by Monhive"), dead: () => dead };
  }

}
