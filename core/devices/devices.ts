import * as child from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { z } from "zod";
import type { Out } from "../../protocol/model.ts";
import * as Client from "./client.ts";
import { FRAME, type FromDevice, PING, QUIT, RETRY, SLOW, TICK, WIRE } from "../../protocol/app.ts";
import { JOBS, DeviceTools, SCRATCH, WIN } from "./device-tools.ts";
import { Mcp } from "./mcp.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { get, parse } from "../../lib/json.ts";
import * as Service from "../service/service.ts";
import { delivery_text } from "../../lib/delivery.ts";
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

const SENDABLE = FRAME - 1024;

const FROM_SERVER = z.discriminatedUnion("$", [
  z.object({ $: z.literal("request"), id: z.string(), request: z.unknown() }),
  z.object({ $: z.literal("requests"), ids: z.array(z.string()) }),
  z.object({ $: z.literal("ack"), id: z.string() }),
  z.object({ $: z.literal("error"), text: z.string(), wire: z.number().optional() }),
  z.object({ $: z.literal("note"), text: z.string() }),
]);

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
  const outs = new Map<string, Extract<FromDevice, { $: "out" | "done" }> & { id: string }>();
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
      JOBS.changed();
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
      } else if (msg?.$ === "ack") {
        outs.delete(msg.id);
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
    const out = await run_request(request, url, token, abort.signal);
    asked.delete(id);
    const act = { $: "out" as const, id: crypto.randomUUID(), request: id, out: sendable_or_its_size(out) };
    outs.set(act.id, act);
    send(act);
  };
  JOBS.changed = () => send({ $: "running", id: crypto.randomUUID(), jobs: [...JOBS.running.values()] });
  JOBS.spent = (its) => send({ $: "spent", id: crypto.randomUUID(), pids: Service.PIDS, ...its });
  // its report before the jobs left, so the server never sees it gone with
  // no word of its end
  JOBS.ended = (job, text, ok) => {
    if (text !== null) {
      const done = { $: "done" as const, id: crypto.randomUUID(), mon: job.mon, text: delivery_text("job", job.id, name + ": " + text), ...(job.tag === undefined ? {} : { tag: job.tag, ok }), ...(job.submon === undefined ? {} : { submon: job.submon }) };
      outs.set(done.id, done);
      send(done);
    }
    JOBS.changed();
  };
  process.on("exit", DeviceTools.end);
  DeviceTools.end_orphans();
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

function run_request(request: unknown, url: string, token: string, signal: AbortSignal): Promise<Out> {
  if (get(request, "name") === "mcp") {
    return Mcp.here(get(request, "input"), signal).catch((err: unknown) => ({ text: err_why(err), fail: true }));
  }
  return DeviceTools.run(request, signal, { url, token });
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
