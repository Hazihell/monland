import * as child from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { z } from "zod";
import type { Out } from "../../protocol/model.ts";
import * as Client from "./client.ts";
import { FRAME, type FromDevice, type JobEnd, PING, QUIT, RETRY, SLOW, TICK, WIRE } from "../../protocol/app.ts";
import { DeviceTools, SCRATCH, type Server, WIN } from "./device-tools.ts";
import { Mcp } from "./mcp.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { get, parse } from "../../lib/json.ts";
import * as Service from "../service/service.ts";
import { Commands, Lookout } from "../commands/commands.ts";
import { type At, type By, type Command, type End, OUTSIDE_ASK, type OutsideAsk } from "../../protocol/command.ts";
import type { DeviceName, SubmonId } from "../../lib/ids.ts";
import { install_cmd } from "../../lib/version.ts";
import { DATA_DIR, from_home } from "../../lib/env.ts";
export { Client };
export { DeviceTools, type Skill } from "./device-tools.ts";
export { MCP_VERSION, Mcp, NAME_MOST, type Lease, type Servers } from "./mcp.ts";

const LOCAL = process.platform === "darwin" ? child.spawnSync("scutil", ["--get", "LocalHostName"]).stdout?.toString().trim() : "";
const HOST  = LOCAL || os.hostname();
const WORK  = "~/.monland/work";
const FILE  = DATA_DIR + "/config.json";

const LOOK = 2000;

const BYE = 2000;

// a command's end the server couldn't take is told again after this long
const REFUSED = 5000;

const SENDABLE = FRAME - 1024;

const FROM_SERVER = z.discriminatedUnion("$", [
  z.object({ $: z.literal("request"), id: z.string(), request: z.unknown() }),
  z.object({ $: z.literal("requests"), ids: z.array(z.string()) }),
  z.object({ $: z.literal("stop"), id: z.string(), by: z.enum(["owner", "mon"]) }),
  z.object({ $: z.literal("start"), id: z.string() }),
  z.object({ $: z.literal("sent"), id: z.string(), mon: z.string().brand<"MonId">() }),
  z.object({ $: z.literal("keep"), days: z.number(), gb: z.number(), gone: z.array(z.string()) }),
  z.object({ $: z.literal("look"), id: z.string(), open: z.object({ id: z.string(), from: z.number().optional(), before: z.number().optional() }).nullable(), outside: OUTSIDE_ASK.optional() }),
  z.object({ $: z.literal("ack"), id: z.string(), error: z.string().optional() }),
  z.object({ $: z.literal("error"), text: z.string(), wire: z.number().optional() }),
  z.object({ $: z.literal("note"), text: z.string() }),
]);

type Kept = Extract<FromDevice, { $: "out" | "done" | "ran" }> & { id: string };

export async function signin(given: string | undefined): Promise<{ url: string; token: string; name: string; work: string }> {
  let conf;
  try {
    conf = Client.read();
  } catch (err) {
    Client.fail(err_why(err));
  }
  const url = Client.server(given, conf);
  const name = conf.name ?? HOST;
  const work = conf.work ?? WORK;
  const saved = conf.url === url ? conf.token : undefined;
  const token = saved !== undefined && await Client.signed(url, saved) ? saved : await Client.login(url, "the device " + name);
  Client.write({ ...conf, url, token, name, work });
  return { url, token, name, work };
}

export async function run(given: string | undefined): Promise<void> {
  const { url, token, name, work } = await signin(given);
  console.log("monland device " + name + " on " + url + ", work dir " + work);
  const query = "?tab=" + crypto.randomUUID() + "&wire=" + WIRE + "&device=" + encodeURIComponent(name) + "&work=" + encodeURIComponent(work) + "&scratch=" + encodeURIComponent(SCRATCH) + (WIN ? "&shell=PowerShell" : "");
  const asked = new Map<string, AbortController>();
  const outs = new Map<string, Kept>();
  const rans = new Set<string>();
  let coming: Set<string> | null = null;
  const stopped_in_call = new Set<string>();
  let refused_ends: Timer | null = null;
  let ws: WebSocket | null = null;
  let quitting = false;
  let refused: boolean | null = null;
  const send = (msg: FromDevice & { id: string }) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
  let told = "";
  const tell = () => {
    const mcp = servers();
    if (mcp !== null && mcp !== told && ws?.readyState === WebSocket.OPEN) {
      told = mcp;
      send({ $: "servers", id: crypto.randomUUID(), mcp: JSON.parse(mcp) as unknown });
    }
  };
  setInterval(tell, LOOK);
  const is_job = (c: Command) => !asked.has(c.id) && coming?.has(c.id) === false;
  let jobs_told = "";
  // the ends first, so the server never sees a job gone with no word of it
  const tell_jobs = () => {
    if (coming === null) {
      return;
    }
    const jobs = Commands.list().filter(is_job);
    for (const c of jobs) {
      if (c.state.$ === "running" && Commands.owes_start(c.id) && !outs.has(BEGAN + c.id)) {
        put({ $: "done", id: BEGAN + c.id, mon: c.mon, submon: c.submon, text: DeviceTools.started(c, c.state.since), ok: true });
      }
      const holds = Commands.holds(c.id);
      const holds_id = HOLDS + c.id + " " + c.since;
      if (holds === null) {
        outs.delete(holds_id);
      } else if (!outs.has(holds_id)) {
        put({ $: "done", id: holds_id, mon: c.mon, submon: c.submon, text: DeviceTools.holds(c, holds), ok: true });
      }
      if (c.state.$ !== "ended" || outs.has(told_as(c, c.state))) {
        continue;
      }
      if (stopped_in_call.delete(c.id) && c.state.unstopped === undefined) {
        Commands.told(c.id);
      } else {
        put({ $: "done", id: told_as(c, c.state), ...end_of(c, c.state) });
      }
    }
    const bg = (c: Command) => ({ id: DeviceTools.job_id(c.id), request: c.id, mon: c.mon, command: c.command, since: c.since, tag: c.tag, submon: c.submon, task_index: c.task_index, waits: c.state.$ === "waiting" });
    const running = { jobs: jobs.filter((c) => c.state.$ !== "ended").map(bg), left: Commands.left().map(bg) };
    if (JSON.stringify(running) !== jobs_told) {
      jobs_told = JSON.stringify(running);
      send({ $: "running", id: crypto.randomUUID(), ...running });
    }
  };
  const tell_rans = () => {
    for (const ran of Commands.list().map(Commands.ran)) {
      if (ran !== null && !rans.has(ran.id)) {
        rans.add(ran.id);
        put({ $: "ran", id: "ran " + ran.id, ran });
      }
    }
  };
  const seen = async (look: string, open: ({ id: string } & At) | null, asked: OutsideAsk | undefined) => {
    const [used, outside] = await Promise.all([Commands.uses(), asked === undefined ? undefined : Lookout.answer(asked)]);
    send({ $: "seen", id: crypto.randomUUID(), look, pids: Service.PIDS, running: Commands.going(used), opened: open === null ? null : { part: Commands.part(open.id, open), programs: Commands.programs(open.id) }, outside });
  };
  const put = (msg: Kept) => {
    outs.set(msg.id, msg);
    send(msg);
  };
  const open = () => {
    const sock = (ws = new Client.Socket(url.replace(/^http/, "ws") + "/ws" + query, { headers: Client.auth(token) }));
    let heard = Date.now();
    let up = false;
    let joined = false;
    let next: number | null = RETRY;
    const tick = setInterval(() => Date.now() - heard > PING && sock.close(), PING / 2);
    sock.onopen = () => {
      up = true;
      Service.ready("device");
      outs.forEach((msg) => sock.send(JSON.stringify(msg)));
      told = "";
      tell();
      [coming, jobs_told] = [null, ""];
    };
    sock.onmessage = (ev) => {
      heard = Date.now();
      if (ev.data === TICK) {
        return;
      }
      const msg = FROM_SERVER.safeParse(parse(String(ev.data))).data;
      if (msg?.$ === "request" && !asked.has(msg.id) && ![...outs.values()].some((o) => o.$ === "out" && o.request === msg.id)) {
        void serve(msg.id, msg.request);
      } else if (msg?.$ === "requests") {
        asked.forEach((abort, id) => msg.ids.includes(id) || abort.abort());
        coming = new Set(msg.ids.filter((id) => !asked.has(id) && ![...outs.values()].some((o) => o.$ === "out" && o.request === id)));
        tell_jobs();
      } else if (msg?.$ === "stop") {
        if (asked.has(msg.id)) {
          stopped_in_call.add(msg.id);
        }
        Commands.stop(msg.id, msg.by);
      } else if (msg?.$ === "start") {
        Commands.start(msg.id);
      } else if (msg?.$ === "sent") {
        if (!Commands.started(msg.id) && !outs.has(end_id(msg.id))) {
          put({ $: "done", id: end_id(msg.id), mon: msg.mon, text: DeviceTools.unstarted(msg.id, name as DeviceName), ok: false, cut: true });
        }
      } else if (msg?.$ === "keep") {
        void Commands.drop(msg.gone);
        Commands.limit(msg);
      } else if (msg?.$ === "look") {
        void seen(msg.id, msg.open, msg.outside);
      } else if (msg?.$ === "ack") {
        outs.delete(msg.id);
        if (msg.error !== undefined) {
          refused_ends ??= setTimeout(() => {
            refused_ends = null;
            tell_jobs();
          }, REFUSED);
        } else if (msg.id.startsWith(ENDED)) {
          Commands.told(msg.id.slice(ENDED.length));
        } else if (msg.id.startsWith(UNSTOPPED)) {
          Commands.told(msg.id.slice(UNSTOPPED.length));
        } else if (msg.id.startsWith(CUT)) {
          Commands.told(msg.id.split(" ")[1]);
        } else if (msg.id.startsWith(BEGAN)) {
          Commands.start_told(msg.id.slice(BEGAN.length));
        } else if (msg.id.startsWith(HOLDS)) {
          Commands.holds_told(msg.id.split(" ")[1]);
        }
      } else if (msg?.$ === "error" && !joined) {
        const old = (msg.wire ?? 0) > WIRE;
        if (refused !== old) {
          console.error("monland: " + (old ? "this device's Monland is older than the server: update it (" + install_cmd(process.platform === "win32") + "); it stops trying till then" : "the server runs an older Monland than this device: update it by running the installer there; trying again every " + SLOW / 1000 + " s"));
        }
        [refused, next] = [old, old ? null : SLOW];
        sock.close();
      } else if (msg?.$ === "note" || msg?.$ === "error") {
        console.error("monland: " + msg.text);
      }
      if (msg?.$ !== "error") {
        [joined, refused] = [true, null];
      }
    };
    sock.onclose = async () => {
      if (quitting) {
        process.exit(0);
      }
      clearInterval(tick);
      ws = null;
      Mcp.lost();
      if (!up && !await Client.signed(url, token)) {
        Client.fail("this device is signed out: run monland device to sign it in again");
      }
      if (next !== null) {
        setTimeout(open, next);
      }
    };
  };
  const serve = async (id: string, request: unknown) => {
    const abort = new AbortController();
    asked.set(id, abort);
    coming?.delete(id);
    const out = await run_request(id, request, server, abort.signal);
    asked.delete(id);
    const c = Commands.list().find((x) => x.id === id);
    if (c?.state.$ === "ended" && c.tag === undefined && !stopped_in_call.has(id)) {
      put({ $: "out", id: told_as(c, c.state), request: id, out: sendable_or_its_size(out), job: end_of(c, c.state) });
    } else if (!abort.signal.aborted) {
      put({ $: "out", id: crypto.randomUUID(), request: id, out: sendable_or_its_size(out) });
    }
    tell_jobs();
  };
  const spent: Server["spent"] = (its) => send({ $: "spent", id: crypto.randomUUID(), pids: Service.PIDS, ...its });
  const server: Server = { url, token, device: name as DeviceName, spent };
  Lookout.boot();
  Commands.boot({
    changed   : () => {
      tell_rans();
      tell_jobs();
    },
    ended     : (c, { pid, cpu, since, at }) => {
      if (pid !== undefined && cpu !== undefined) {
        spent({ pid, cpu, mon: c.mon, submon: c.submon, ms: at - since });
      }
    },
    left_gone : (c, stopped) => {
      const ran = Commands.ran(c);
      if (ran !== null) {
        rans.add(c.id);
        put({ $: "ran", id: "ran " + c.id, ran });
      }
      if (stopped === "owner") {
        put({ $: "done", id: left_id(c.id), mon: c.mon, submon: c.submon, text: DeviceTools.left_stopped(c, stopped), ok: true });
      }
    },
    unstopped : (c, by, names) => {
      put({ $: "done", id: UNSTOPPED + c.id, mon: c.mon, submon: told_to(c, by), text: DeviceTools.left_stopped(c, by, names), ok: true });
    },
    again     : (c) => DeviceTools.started_with(c),
  });
  on_stop(() => {
    if (quitting) {
      return;
    }
    quitting = true;
    if (ws?.readyState !== WebSocket.OPEN) {
      process.exit(0);
    }
    ws.close(QUIT);
    setTimeout(() => process.exit(0), BYE);
  });
  open();
}

const ENDED = "end ";
const BEGAN = "began ";
const HOLDS = "holds ";
const CUT = "cut ";
// (none of Running.told_keys: also told where a submon was stopped with its commands)
const UNSTOPPED = "unstopped ";

export function end_id(request: string): string {
  return ENDED + request;
}

export function left_id(request: string): string {
  return "left " + request;
}

// one that starts again after a cut has more than one end, each told once
function told_as({ id, stays }: Command, { how, since, unstopped }: End): string {
  return unstopped !== undefined ? UNSTOPPED + id : stays === true && how.$ === "cut" ? CUT + id + " " + since : end_id(id);
}

export function ends(told: string, request: string): boolean {
  return told === end_id(request) || told === UNSTOPPED + request || told.startsWith(CUT + request + " ");
}

function end_of(c: Command, end: End): JobEnd {
  const { text, ok } = DeviceTools.report(c, end);
  return { mon: c.mon, text, tag: c.tag, ok, cut: end.how.$ !== "exit", submon: end.unstopped !== undefined && end.how.$ === "stopped" ? told_to(c, end.how.by) : c.submon };
}

// (a mon that stops its submon's commands hears itself what goes on)
function told_to({ submon }: Command, by: By): SubmonId | undefined {
  return by === "mon" ? undefined : submon;
}

function run_request(id: string, request: unknown, server: Server, signal: AbortSignal): Promise<Out> {
  if (get(request, "name") === "mcp") {
    return Mcp.here(get(request, "input"), signal).catch((err: unknown) => ({ text: err_why(err), fail: true }));
  }
  return DeviceTools.run(id, request, signal, server);
}

function sendable_or_its_size(out: Out): Out {
  const size = Buffer.byteLength(JSON.stringify(out));
  return size <= SENDABLE ? out : { text: "The output, " + size + " bytes, is over the " + SENDABLE + " a tool may send.", fail: true };
}

function on_stop(stop: () => void): void {
  for (const sig of Service.STOP_SIGNALS) {
    process.on(sig, stop);
  }
}

let said = "";
function servers(): string | null {
  try {
    const file: unknown = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
    let mcp: unknown = get(file, "mcp") || {};
    if (typeof mcp === "string") {
      mcp = JSON.parse(mcp.trim().startsWith("{") ? mcp : fs.readFileSync(from_home(mcp.trim()), "utf8"));
    }
    said = "";
    return JSON.stringify(mcp);
  } catch (err) {
    // not the parser's why: it may quote a secret
    const why = err instanceof SyntaxError ? "isn't JSON" : "can't be read (" + (err_code(err) ?? String(err)) + ")";
    if (why !== said) {
      said = why;
      console.error("monland: " + FILE + " or its mcp " + why + ": the MCP servers told stay as they were");
    }
    return null;
  }
}
