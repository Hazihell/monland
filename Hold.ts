// Hold
// ====
// `troop hold <dir>`: a holder, a process of its own (a unit the server
// starts, Holders) so the run in it outlives a server restart. Its driver
// (Driver) does the run, until it has nothing left to do, or (a main
// agent's turn, Held) the server's own call does it (AskAI.ask), its
// Montroop tools on an MCP endpoint of the holder's own; the holder tells
// the server everything it does (Wire), has the server run Montroop's
// tools, and passes on the messages sent to the run. A new worktree is
// set up first (Setup). What it tells is also kept in its log, which the
// server reads what it missed from once the holder is gone.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import type { Out } from "./Agent.ts";
import { AskAI, type Ask as Given, type End as Ended, type Event, type Img, type Said, type Shared, type Steer } from "./AskAI.ts";
import type { End, Inbox, Io, Job } from "./Driver.ts";
import { err_why } from "./Err.ts";
import { get, rec, str } from "./Json.ts";
import type { Spec } from "./Machine.ts";
import { LIFTED, Limit, type Limits } from "./Limit.ts";
import { MCP_VERSION, NAME_MOST } from "./Mcp.ts";
import { Providers } from "./Providers.ts";
import { reap } from "./Service.ts";
import { Setup } from "./Setup.ts";
import { Wire, type Calling, type Ev, type Outbox, type Told } from "./Wire.ts";

// a main agent's turn (Held): the call as the server would make it (but
// its closures and its tools' endpoint), the tools' notes for its first
// listing, by the prefix its caller puts before their names, and the
// server's per-process state it reads (AskAI.shared, Limit.shared)
type Turn = { ask: Omit<Given, "server" | "steer" | "used" | "repick" | "cached">; notes: Record<string, string[]>; shared: { ai: Shared; limits: Limits } };

// what one holder starts with: the job its provider's driver runs and its
// first message, or a main turn; Montroop's tools it's offered, the socket
// it listens on
export type Begin = { tools: Spec[] } & ({ job: Omit<Job, "dir">; prompt: string } | { turn: Turn });
export type Start = Begin & { sock: string };

type Sent = { calling: Calling; done: (out: Out) => void };

// a message for the run, by the id the server sent it with (a main
// turn's: who sent it, and its pictures)
type Item = { id: string; text: string; from: string; imgs: Img[] };

// the messages not yet taken, the driver's wait for the next, closed
type Box = { queue: Item[]; wake: () => void; shut: boolean };

// a holder's state: what it told and the server hasn't acked, the calls
// the server runs till their results come, the messages the server sent
// (by id), the driver's inbox, the connection that owns it now, how it
// tells an event; turn: it runs a main turn, which the server may stop or
// wake; unsent: the turn's text as it came while no server was linked,
// each after the event it followed (seq), for the next one; context: what
// the server last said it adds to the run's context
type Held = {
  out     : Outbox;
  calls   : Map<string, Sent>;
  says    : Set<string>;
  box     : Box;
  conn    : net.Socket | null;
  emit    : Io["emit"];
  turn    : { stop: () => void; wake: () => void } | null;
  unsent  : Array<{ seq: number; ev: Extract<Event, { $: "Delta" }> }>;
  context : string;
};

// what a run tells once its first message is the provider's: a new
// session began, or the model answered
const TAKEN = new Set<Ev["k"]>(["began", "text", "tool", "turn"]);

export const START = "start.json";
const LOG = "log.jsonl";

// each log as read so far: the bytes taken in, and what they told
const READ = new Map<string, { at: number; told: Told[] }>();

// how long a holder whose run is over waits for the server to take what
// it has not acked yet; the rest stays in the log
const LINGER = 60e3;

// how often a holder tells the server at most that a call ran within its
// account's plan (Limit.lift), later ones that minute told at its end, or
// at the run's end if sooner: its log grows by a line a minute at most, and
// one at the run's end
const TELL = 60e3;

export namespace Hold {

  // what the log holds, oldest first (a line cut short by a crash is
  // skipped); the log only grows, so each read takes in only what came
  // since the last
  export function told(dir: string): Told[] {
    const file = path.join(dir, LOG);
    let kept = READ.get(file) ?? { at: 0, told: [] };
    let fd: number | null = null;
    try {
      fd = fs.openSync(file, "r");
      const size = fs.fstatSync(fd).size;
      kept = size < kept.at ? { at: 0, told: [] } : kept;
      const buf = Buffer.alloc(size - kept.at);
      fs.readSync(fd, buf, 0, buf.length, kept.at);
      const whole = buf.lastIndexOf(10) + 1;
      if (whole > 0 || kept.at === 0) {
        kept = { at: kept.at + whole, told: [...kept.told, ...lines(buf.subarray(0, whole).toString("utf8"))] };
        READ.set(file, kept);
      }
    } catch {
    } finally {
      if (fd !== null) {
        fs.closeSync(fd);
      }
    }
    return kept.told;
  }

  // a log no longer read
  export function forget(dir: string): void {
    READ.delete(path.join(dir, LOG));
  }

  function lines(text: string): Told[] {
    return text.split("\n").flatMap((line) => {
      try {
        const t: unknown = JSON.parse(line);
        return rec(t) && typeof t.seq === "number" && rec(t.ev) ? [t as Told] : [];
      } catch {
        return [];
      }
    });
  }

  // a message from a connection: a hello takes the holder over (closing
  // the one it had) and gets a welcome, then what isn't acked yet with the
  // turn's text unsent, in the order they came; the rest counts only from
  // the connection that owns it
  function got(h: Held, msg: Record<string, unknown>, s: net.Socket): void {
    if (msg.$ === "hello") {
      if (h.conn !== null && h.conn !== s) {
        h.conn.destroy();
      }
      h.conn = s;
      Wire.ack(h.out, Number(msg.ack) || 0);
      Wire.send(s, { $: "welcome", seq: h.out.seq });
      const unsent = h.unsent.splice(0);
      const live = (before: number) => {
        const n = unsent.findIndex((u) => u.seq >= before);
        unsent.splice(0, n < 0 ? unsent.length : n).forEach((u) => Wire.send(s, { $: "live", ev: u.ev }));
      };
      h.out.kept.forEach((t) => {
        live(t.seq);
        Wire.send(s, { $: "ev", ...t });
      });
      live(Infinity);
      h.calls.forEach((c) => Wire.send(s, { $: "call", ...c.calling }));
    } else if (s !== h.conn) {
      return;
    } else if (msg.$ === "ack") {
      Wire.ack(h.out, Number(msg.seq) || 0);
    } else if (msg.$ === "poke") {
      Limit.resume();
    } else if (msg.$ === "lifted") {
      Limit.wake();
    } else if (msg.$ === "result" && typeof msg.id === "string") {
      const sent = h.calls.get(msg.id);
      h.calls.delete(msg.id);
      Wire.send(s, { $: "took", id: msg.id });
      sent?.done(Wire.out(msg.out));
    } else if (msg.$ === "say" && typeof msg.id === "string" && typeof msg.text === "string" && !h.says.has(msg.id) && !h.box.shut) {
      h.says.add(msg.id);
      if (h.turn !== null) {
        // a main turn's message is heard when its call takes it (turn)
        put(h.box, { id: msg.id, text: msg.text, from: str(msg.from) ?? "", imgs: Wire.out({ imgs: msg.imgs }).imgs ?? [] });
        return;
      }
      put(h.box, { id: msg.id, text: msg.text, from: "", imgs: [] });
      h.emit({ k: "heard", id: msg.id });
      // a message asks the service again rather than wait out a usage
      // limit that may be gone
      Limit.wake();
    } else if (msg.$ === "context" && typeof msg.text === "string") {
      h.context = msg.text;
    } else if (msg.$ === "stop") {
      h.turn?.stop();
    } else if (msg.$ === "wake") {
      h.turn?.wake();
    }
  }

  function put(box: Box, item: Item): void {
    box.queue.push(item);
    box.wake();
  }

  function inbox(box: Box): Inbox {
    return {
      pending : () => box.queue.length > 0,
      next    : async () => {
        while (box.queue.length === 0 && !box.shut) {
          await new Promise<void>((ok) => (box.wake = ok));
        }
        return box.queue.shift()?.text ?? null;
      },
      close   : () => {
        box.shut = true;
        box.wake();
      },
    };
  }

  // one of Montroop's tools, sent to the server, and again after each
  // hello till its result comes
  function call(h: Held, kit: Spec[], calling: Calling): Promise<Out> {
    if (!kit.some((t) => t.name === calling.tool)) {
      return Promise.resolve({ text: "No tool " + calling.tool + ".", fail: true });
    }
    return new Promise<Out>((done) => {
      h.calls.set(calling.id, { calling, done });
      Wire.send(h.conn, { $: "call", ...calling });
    });
  }

  // a main turn (Held): the server's own call, run here on what the
  // server gave it, its tools on the holder's endpoint; the messages that
  // come in steer it, each heard as it takes them; its events go to the
  // server whole, its text as it comes outside the outbox; what it changed
  // of the per-process state goes back on a fallback and at its end
  async function turn(h: Held, t: Turn, kit: Spec[]): Promise<Ended> {
    AskAI.share(t.shared.ai, true);
    Limit.share(t.shared.limits, true);
    const mcp = endpoint(h, kit, t.notes);
    const steer: Steer = {
      pending : () => h.box.queue.length > 0,
      take    : () => {
        const got = h.box.queue.splice(0);
        got.forEach((x) => h.emit({ k: "heard", id: x.id }));
        return Promise.resolve(got.map((x): Said => ({ text: x.text, from: x.from, imgs: x.imgs })));
      },
      taken   : [],
    };
    const shared = () => h.emit({ k: "shared", ai: AskAI.changed(), limits: Limit.changed() });
    const call = AskAI.ask({ ...t.ask, server: mcp.url, steer, cached: (line, tokens) => h.emit({ k: "used", tokens, line }) }, (ev) => {
      if (ev.$ === "Delta") {
        if (h.conn === null) {
          h.unsent.push({ seq: h.out.seq, ev });
        }
        Wire.send(h.conn, { $: "live", ev });
        return;
      }
      h.emit({ k: "event", ev });
      if (ev.$ === "Run") {
        shared();
      }
    });
    h.turn = { stop: call.stop, wake: call.wake };
    try {
      const end = await call.done;
      shared();
      return end;
    } finally {
      mcp.stop();
    }
  }

  // Montroop's tools for a main turn's call, as the server's endpoint
  // answers them (Tools.answer) but with each call run through the holder
  // (call); notes: the first listing that asks for notes gets them, and
  // the server counts them told
  function endpoint(h: Held, kit: Spec[], notes: Record<string, string[]>): { url: string; stop: () => void } {
    const key = crypto.randomUUID();
    let told = false;
    const said = (prefix: string): string[] => {
      if (told) {
        return [];
      }
      told = true;
      h.emit({ k: "listed", prefix });
      return notes[prefix] ?? [];
    };
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: async (req) => {
      const url = new URL(req.url);
      if (url.pathname !== "/" + key + "/") {
        return new Response(null, { status: 404 });
      }
      if (req.method !== "POST") {
        return new Response(null, { status: 405 });
      }
      const msg: unknown = await req.json().catch(() => ({}));
      const [rpc, method, params] = [get(msg, "id"), get(msg, "method"), get(msg, "params")];
      if (rpc === undefined) {
        return new Response(null, { status: 202 });
      }
      const no = { error: { code: -32601, message: "no method " + String(method) } };
      const out = await answered(h, kit, crypto.randomUUID(), String(method), rec(params) ? params : {}, url.searchParams.get("prefix") ?? "", said).then(
        (result) => (result === null ? no : { result }),
        (err: unknown) => ({ error: { code: -32603, message: err_why(err) } }),
      );
      return Response.json({ jsonrpc: "2.0", id: rpc, ...out });
    } });
    return { url: "http://127.0.0.1:" + String(server.port) + "/" + key + "/", stop: () => void server.stop(true) };
  }

  async function answered(h: Held, kit: Spec[], id: string, method: string, params: Record<string, unknown>, prefix: string, notes: (prefix: string) => string[]): Promise<object | null> {
    switch (method) {
      case "initialize": {
        return { protocolVersion: params.protocolVersion ?? MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: "montroop", version: "1" } };
      }
      case "tools/list": {
        const list = kit.filter((t) => t.name.length <= NAME_MOST - prefix.length).map(Wire.listed);
        return params.notes === true ? { tools: list, notes: notes(prefix) } : { tools: list };
      }
      case "tools/call": {
        const name = String(params.name);
        const args = rec(params.arguments) ? params.arguments : {};
        return Wire.content(await call(h, kit, { id, tool: name, input: args }));
      }
      case "ping": {
        return {};
      }
    }
    return null;
  }

  export async function main(dir: string): Promise<void> {
    const start = JSON.parse(fs.readFileSync(path.join(dir, START), "utf8")) as Start;
    const file = path.join(dir, LOG);
    const log = fs.openSync(file, "a");
    // a holder killed mid-line left it unended: the next line starts anew
    const size = fs.fstatSync(log).size;
    if (size > 0 && fs.readFileSync(file).at(size - 1) !== 0x0a) {
      fs.writeSync(log, "\n");
    }
    const first: Item[] = "job" in start ? [{ id: "", text: start.prompt, from: "", imgs: [] }] : [];
    const h: Held = { out: Wire.outbox(Hold.told(dir).at(-1)?.seq ?? 0), calls: new Map(), says: new Set(), box: { queue: first, wake: () => {}, shut: false }, conn: null, emit: () => {}, unsent: [], turn: "turn" in start ? { stop: () => {}, wake: () => {} } : null, context: "job" in start ? start.job.context.run.map((b) => b.text).join("") : "" };
    h.emit = (ev) => {
      if (TAKEN.has(ev.k)) {
        Setup.taken(dir);
      }
      const told = Wire.push(h.out, ev, Date.now());
      fs.writeSync(log, JSON.stringify(told) + "\n");
      Wire.send(h.conn, { $: "ev", ...told });
    };
    Limit.polled();
    const told = new Map<string, number>();
    const due = new Map<string, Timer>();
    const tell = (key: string) => {
      clearTimeout(due.get(key));
      due.delete(key);
      told.set(key, Date.now());
      h.emit({ k: "lifted", key });
    };
    LIFTED.add((key) => {
      if (!due.has(key)) {
        due.set(key, setTimeout(() => tell(key), Math.max(0, (told.get(key) ?? -Infinity) + TELL - Date.now())));
      }
    });

    fs.rmSync(start.sock, { force: true });
    const server = net.createServer((s) => {
      s.setEncoding("utf8");
      s.on("data", Wire.lines((msg) => got(h, msg, s)));
      s.on("error", () => {});
      s.on("close", () => {
        if (h.conn === s) {
          h.conn = null;
        }
      });
    });
    await new Promise<void>((ok) => server.listen(start.sock, ok));

    let end: End | Ended;
    if ("turn" in start) {
      try {
        end = await turn(h, start.turn, start.tools);
      } catch (err) {
        end = { ok: false, text: err_why(err) };
      }
    } else {
      const failed = await Setup.run(dir, h.emit);
      if (failed !== "" && h.box.queue[0] !== undefined) {
        h.box.queue[0].text = failed + "\n\n" + h.box.queue[0].text;
      }
      const job: Job = { ...start.job, dir, tools: start.tools };
      const driver = Providers.driver(job);
      const io: Io = { emit: h.emit, inbox: inbox(h.box), call: (c) => call(h, start.tools, c), context: () => h.context };
      try {
        end = typeof driver === "string" ? { ok: false, text: driver } : await driver(job, io);
      } catch (err) {
        end = { ok: false, text: err_why(err) };
      }
    }
    h.box.shut = true;
    h.box.wake();
    // the end is the last it tells: a main turn's server takes nothing after it
    LIFTED.clear();
    [...due.keys()].forEach(tell);
    h.emit({ k: "end", ...end });
    for (const at = Date.now(); h.out.kept.length > 0 && Date.now() - at < LINGER; ) {
      await Bun.sleep(200);
    }
    server.close();
    fs.rmSync(start.sock, { force: true });
    fs.closeSync(log);
    reap();
    process.exit(0);
  }

}
