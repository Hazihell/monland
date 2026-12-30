
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { z } from "zod";
import type { Ask as Given, End, Event, Img, Out, Said, ToolShape, Steer } from "../../protocol/model.ts";
import { AskAI, LAUNCH, LIFTED, Limit, Model } from "../model/model.ts";
import type { Inbox, Io, Launch } from "../model/model.ts";
import { err_why } from "../../lib/err.ts";
import { get, rec, str } from "../../lib/json.ts";
import { until } from "../../lib/wait.ts";
import { MCP_VERSION, NAME_MOST } from "../devices/devices.ts";
import { WITHIN, within } from "../commands/commands.ts";
import { reap } from "../service/service.ts";
import { read_json } from "../write/write.ts";
import { Setup } from "../workspace/workspace.ts";
import { IMG, LIMITS, MCP, PICK, SHARED, TOOL_USE, Wire, type Calling, type Ev, type Outbox, type Told, type ToHold } from "../../protocol/hold.ts";

type Asked = Omit<Given, "server" | "steer" | "used" | "window" | "repick" | "cached">;

const ASKED: z.ZodType<Asked> = z.intersection(PICK, z.looseObject({
  name: z.string(), falls: z.array(PICK.and(z.looseObject({ name: z.string() }))),
  system: z.string(), own: z.string().optional(), blocks: z.array(z.object({ text: z.string(), mark: z.boolean() })), imgs: z.array(IMG).optional(), searches: z.number(),
  patient: z.boolean().optional(), yields: z.string().optional(), probe: z.boolean().optional(), fallback: z.boolean().optional(), no_wait: z.boolean().optional(),
  limits: z.number().optional(), who: z.string().optional(), account: z.string().optional(),
})).transform((ask) => ({ ...ask, effort: ask.effort || null, falls: ask.falls.map((f) => ({ ...f, effort: f.effort || null })) }));

const TURN = z.object({ ask: ASKED, notes: z.record(z.string(), z.array(z.string())), shared: z.object({ ai: SHARED, limits: LIMITS }) });

type Turn = z.infer<typeof TURN>;

const SHAPES: z.ZodType<ToolShape[]> = z.array(z.object({ name: z.string(), info: z.string(), schema: z.looseObject({}), defer: z.boolean().optional() }));

// what one holder starts with: the launch its provider's driver runs and its
// first message, or a mon turn; Monland's tools it's offered, the socket
// it listens on
const BEGIN = z.object({ tools: SHAPES, seq: z.number().optional() }).and(z.union([z.object({ launch: LAUNCH, message: z.string() }), z.object({ turn: TURN })]));
export type Begin = z.infer<typeof BEGIN>;
const STARTED = BEGIN.and(z.object({ sock: z.string() }));
export type Start = z.infer<typeof STARTED>;

type Sent = { calling: Calling; done: (out: Out) => void };

// a message for the run, by the id the server sent it with (a mon
// turn's: who sent it, and its pictures)
type Item = { id: string; text: string; from: string; imgs: Img[] };

// the messages not yet taken, the driver's wait for the next, closed
type Box = { queue: Item[]; wake: () => void; shut: boolean };

// a holder's state: what it told and the server hasn't acked, the calls
// the server runs till their results come, the messages the server sent
// (by id), the driver's inbox, the connection that owns it now, how it
// tells an event; turn: it runs a mon turn, which the server may stop or
// wake; unsent: the turn's text as it came while no server was linked,
// each after the event it followed (seq), for the next one; context: what
// the server last said it adds to the run's context
type Holding = {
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
    return text.split("\n").flatMap((line) => Wire.told(line) ?? []);
  }

  function got(h: Holding, msg: ToHold, s: net.Socket): void {
    if (msg.$ === "hello") {
      if (h.conn !== null && h.conn !== s) {
        h.conn.destroy();
      }
      h.conn = s;
      Wire.ack(h.out, msg.ack);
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
      Wire.ack(h.out, msg.seq);
    } else if (msg.$ === "poke") {
      Limit.resume();
    } else if (msg.$ === "lifted") {
      Limit.wake();
    } else if (msg.$ === "result") {
      const sent = h.calls.get(msg.id);
      h.calls.delete(msg.id);
      Wire.send(s, { $: "took", id: msg.id });
      sent?.done(msg.out);
    } else if (msg.$ === "say" && !h.says.has(msg.id) && !h.box.shut) {
      h.says.add(msg.id);
      if (h.turn !== null) {
        // a mon turn's message is heard when its call takes it (turn)
        put(h.box, { id: msg.id, text: msg.text, from: msg.from ?? "", imgs: msg.imgs ?? [] });
        return;
      }
      put(h.box, { id: msg.id, text: msg.text, from: "", imgs: [] });
      h.emit({ k: "heard", id: msg.id });
      // a message asks the service again rather than wait out a usage
      // limit that may be gone
      Limit.wake();
    } else if (msg.$ === "context") {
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

  // one of Monland's tools, sent to the server, and again after each
  // hello till its result comes
  function call(h: Holding, kit: ToolShape[], calling: Calling): Promise<Out> {
    if (!kit.some((t) => t.name === calling.tool)) {
      return Promise.resolve({ text: "No tool " + calling.tool + ".", fail: true });
    }
    return new Promise<Out>((done) => {
      h.calls.set(calling.id, { calling, done });
      Wire.send(h.conn, { $: "call", ...calling });
    });
  }

  async function turn(h: Holding, t: Turn, kit: ToolShape[]): Promise<End> {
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
    const call = AskAI.ask({ ...t.ask, server: mcp.url, steer, window: (vendor, model, tokens) => h.emit({ k: "window", vendor, model, tokens }), cached: (line, tokens) => h.emit({ k: "used", tokens, line }) }, (ev) => {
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

  // Monland's tools for a mon turn's call, as the server's endpoint
  // answers them (Tools.answer) but with each call run through the holder
  // (call); notes: the first listing that asks for notes gets them, and
  // the server counts them told
  function endpoint(h: Holding, kit: ToolShape[], notes: Record<string, string[]>): { url: string; stop: () => void } {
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

  async function answered(h: Holding, kit: ToolShape[], id: string, method: string, params: Record<string, unknown>, prefix: string, notes: (prefix: string) => string[]): Promise<object | null> {
    switch (method) {
      case "initialize": {
        return { protocolVersion: params.protocolVersion ?? MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: MCP, version: "1" } };
      }
      case "tools/list": {
        const list = kit.filter((t) => t.name.length <= NAME_MOST - prefix.length).map(Wire.listed);
        return params.notes === true ? { tools: list, notes: notes(prefix) } : { tools: list };
      }
      case "tools/call": {
        const name = String(params.name);
        const args = rec(params.arguments) ? params.arguments : {};
        return Wire.content(await call(h, kit, { id, tool: name, input: args, of: str(get(get(params, "_meta"), TOOL_USE)) }));
      }
      case "ping": {
        return {};
      }
    }
    return null;
  }

  export async function main(dir: string): Promise<void> {
    const start = read_json(path.join(dir, START), STARTED);
    if (start === null) {
      throw new Error("no " + START + " in " + dir);
    }
    const file = path.join(dir, LOG);
    const log = fs.openSync(file, "a");
    // a holder killed mid-line left it unended: the next line starts anew
    const size = fs.fstatSync(log).size;
    if (size > 0 && fs.readFileSync(file).at(size - 1) !== 0x0a) {
      fs.writeSync(log, "\n");
    }
    const first: Item[] = "launch" in start ? [{ id: "", text: start.message, from: "", imgs: [] }] : [];
    const h: Holding = { out: Wire.outbox(Math.max(told(dir).at(-1)?.seq ?? 0, start.seq ?? 0)), calls: new Map(), says: new Set(), box: { queue: first, wake: () => {}, shut: false }, conn: null, emit: () => {}, unsent: [], turn: "turn" in start ? { stop: () => {}, wake: () => {} } : null, context: "launch" in start ? start.launch.context.run.map((b) => b.text).join("") : "" };
    h.emit = (ev) => {
      if (TAKEN.has(ev.k)) {
        Setup.taken(dir);
      }
      const told = Wire.push(h.out, ev, Date.now());
      fs.writeSync(log, JSON.stringify(told) + "\n");
      Wire.send(h.conn, { $: "ev", ...told });
    };
    Limit.polled();
    const told_at = new Map<string, number>();
    const due = new Map<string, Timer>();
    const tell = (key: string) => {
      clearTimeout(due.get(key));
      due.delete(key);
      told_at.set(key, Date.now());
      h.emit({ k: "lifted", key });
    };
    LIFTED.add((key) => {
      if (!due.has(key)) {
        due.set(key, setTimeout(() => tell(key), Math.max(0, (told_at.get(key) ?? -Infinity) + TELL - Date.now())));
      }
    });

    fs.rmSync(start.sock, { force: true });
    const server = net.createServer((s) => {
      s.setEncoding("utf8");
      s.on("data", Wire.lines(Wire.to_hold, (msg) => got(h, msg, s)));
      s.on("error", () => {});
      s.on("close", () => {
        if (h.conn === s) {
          h.conn = null;
        }
      });
    });
    await new Promise<void>((ok) => server.listen(start.sock, ok));

    let end: Extract<Ev, { k: "end" }>;
    if ("turn" in start) {
      try {
        end = { k: "end", ...Wire.ended(await turn(h, start.turn, start.tools)) };
      } catch (err) {
        end = { k: "end", ok: false, text: err_why(err) };
      }
    } else {
      const failed = await Setup.run(dir, h.emit);
      if (failed !== "" && h.box.queue[0] !== undefined) {
        h.box.queue[0].text = failed + "\n\n" + h.box.queue[0].text;
      }
      const launch: Launch = { ...start.launch, dir, tools: start.tools };
      const driver = Model.driver(launch);
      const io: Io = { emit: h.emit, inbox: inbox(h.box), call: (c) => call(h, start.tools, c), context: () => h.context, commands: within(dir, { top: WITHIN, mon: "", submon: "", ...launch.whose }) };
      try {
        end = { k: "end", ...(typeof driver === "string" ? { ok: false, text: driver } : await driver(launch, io)) };
      } catch (err) {
        end = { k: "end", ok: false, text: err_why(err) };
      }
    }
    h.box.shut = true;
    h.box.wake();
    // the end is the last it tells: a mon turn's server takes nothing after it
    LIFTED.clear();
    [...due.keys()].forEach(tell);
    h.emit(end);
    await until(() => h.out.kept.length === 0, 200, LINGER);
    server.close();
    fs.rmSync(start.sock, { force: true });
    fs.closeSync(log);
    reap();
    process.exit(0);
  }

}
