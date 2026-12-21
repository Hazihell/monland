import * as child from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Out } from "./protocol/model.ts";
import * as Client from "./Client.ts";
import { FRAME, type DeviceRequest, PING, QUIT, RETRY, type Server, SLOW, TICK, WIRE } from "./protocol/app.ts";
import { JOBS, DeviceTools, SCRATCH, WIN } from "./DeviceTools.ts";
import { Mcp } from "./Mcp.ts";
import { err_code, err_why } from "./lib/err.ts";
import { get, rec, text_of } from "./lib/json.ts";
import * as Service from "./Service.ts";
import { delivery_text } from "./lib/delivery.ts";
import { media_kind } from "./lib/media.ts";
import { install_cmd } from "./Version.ts";

const LOCAL = process.platform === "darwin" ? child.spawnSync("scutil", ["--get", "LocalHostName"]).stdout?.toString().trim() : "";
const HOST  = LOCAL || os.hostname();
const WORK  = "~/.monhive/work";
const FILE  = DeviceTools.home(process.env.MONHIVE_DIR ?? "~/.monhive") + "/config.json";

const LOOK = 2000;

const BYE = 2000;

const SENDABLE = FRAME - 1024;

export async function signin(given: string | undefined): Promise<{ url: string; token: string; name: string; work: string }> {
  const conf = Client.read();
  const url = Client.server(given, conf);
  const name = text_of(conf.name, HOST);
  const work = text_of(conf.work, WORK);
  const saved = conf.url === url && typeof conf.token === "string" ? conf.token : undefined;
  const token = saved !== undefined && await Client.signed(url, saved) ? saved : await Client.login(url, "the device " + name);
  Client.write({ ...conf, url, token, name, work });
  return { url, token, name, work };
}

export async function run(given: string | undefined): Promise<void> {
  const { url, token, name, work } = await signin(given);
  console.log("monhive device " + name + " on " + url + ", work dir " + work);
  const query = "?tab=" + crypto.randomUUID() + "&wire=" + WIRE + "&device=" + encodeURIComponent(name) + "&work=" + encodeURIComponent(work) + "&scratch=" + encodeURIComponent(SCRATCH) + (WIN ? "&shell=PowerShell" : "");
  const asked = new Map<string, AbortController>();
  const outs = new Map<string, { $: "out"; id: string; request: string; out: object } | { $: "done"; id: string; mon: string; text: string; tag?: string; ok?: boolean; submon?: string }>();
  let ws: WebSocket | null = null;
  let quitting = false;
  let refused: boolean | null = null;
  const send = (msg: object) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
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
      const msg = JSON.parse(String(ev.data)) as Server;
      if (msg.$ === "request" && !asked.has(msg.id) && ![...outs.values()].some((o) => o.$ === "out" && o.request === msg.id)) {
        void serve(msg.id, msg.request);
      } else if (msg.$ === "requests") {
        asked.forEach((abort, id) => msg.ids.includes(id) || abort.abort());
      } else if (msg.$ === "ack") {
        outs.delete(msg.id);
      } else if (msg.$ === "error" && !joined) {
        const old = (msg.wire ?? 0) > WIRE;
        if (refused !== old) {
          console.error("monhive: " + (old ? "this device's Monhive is older than the server: update it (" + install_cmd(process.platform === "win32") + "); it stops trying till then" : "the server runs an older Monhive than this device: update it by running the installer there; trying again every " + SLOW / 1000 + " s"));
        }
        [refused, next] = [old, old ? null : SLOW];
        sock.close();
      } else if (msg.$ === "note" || msg.$ === "error") {
        console.error("monhive: " + msg.text);
      }
      if (msg.$ !== "error") {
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
        Client.fail("this device is signed out: run monhive device to sign it in again");
      }
      if (next !== null) {
        setTimeout(open, next);
      }
    };
  };
  const serve = async (id: string, request: DeviceRequest) => {
    const abort = new AbortController();
    asked.set(id, abort);
    const out = await run_request(request, url, token, abort.signal);
    asked.delete(id);
    const act = { $: "out" as const, id: crypto.randomUUID(), request: id, out: sendable_or_its_size(out) };
    outs.set(act.id, act);
    send(act);
  };
  JOBS.changed = () => send({ $: "running", id: crypto.randomUUID(), jobs: [...JOBS.running.values()] });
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

function run_request(request: DeviceRequest, url: string, token: string, signal: AbortSignal): Promise<Out> {
  if (request.name === "host") {
    return host(request, url, token, signal);
  }
  if (request.name === "mcp") {
    return Mcp.here(request.input, signal).catch((err: unknown) => ({ text: err_why(err), fail: true }));
  }
  // a run timer's command reaches the server at the address this device does
  if (request.name === "run") {
    return DeviceTools.run({ ...request, input: { ...request.input, env: { ...(rec(request.input.env) ? request.input.env : {}), MONHIVE_URL: url } } }, signal);
  }
  return DeviceTools.run(request, signal);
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

async function host(request: DeviceRequest, url: string, token: string, signal: AbortSignal): Promise<{ text: string; fail: boolean }> {
  const cwd = DeviceTools.mon_dir(request.cwd);
  const lines: string[] = [];
  let fail = false;
  for (const p of [request.input.paths ?? []].flat().map(String)) {
    const out = await host_one(DeviceTools.at(cwd, p), p, url + "/api/media?who=" + encodeURIComponent(request.cwd) + "&name=", token, signal);
    fail ||= "error" in out;
    const stored = "error" in out ? "" : out.url;
    lines.push("error" in out ? out.error : (media_kind(stored) === null ? "" : "!") + "[" + path.basename(p).replace(/[[\]\\\n]/g, "") + "](" + stored + ")");
  }
  return { text: lines.join("\n"), fail };
}

async function host_one(file: string, shown: string, url: string, token: string, signal: AbortSignal): Promise<{ url: string } | { error: string }> {
  if (signal.aborted) {
    return { error: "Stopped." };
  }
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isFile()) {
    return { error: stat === undefined ? "No file " + shown + "." : shown + " is not a file." };
  }
  try {
    const res = await fetch(url + encodeURIComponent(path.basename(file)), { method: "POST", headers: Client.auth(token), body: Bun.file(file), signal });
    const out: unknown = await res.json().catch(() => null);
    if (typeof out === "object" && out !== null && "url" in out && typeof out.url === "string") {
      return { url: out.url };
    }
    return { error: typeof out === "object" && out !== null && "error" in out && typeof out.error === "string" ? out.error : "HTTP " + res.status };
  } catch (err) {
    return { error: signal.aborted ? "Stopped." : "Can't reach the server: " + err_why(err) };
  }
}

let said = "";
function servers(): string | null {
  try {
    const file: unknown = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
    let mcp: unknown = get(file, "mcp") || {};
    if (typeof mcp === "string") {
      mcp = JSON.parse(mcp.trim().startsWith("{") ? mcp : fs.readFileSync(DeviceTools.home(mcp.trim()), "utf8"));
    }
    said = "";
    return JSON.stringify(mcp);
  } catch (err) {
    // not the parser's why: it may quote a secret
    const why = err instanceof SyntaxError ? "isn't JSON" : "can't be read (" + (err_code(err) ?? String(err)) + ")";
    if (why !== said) {
      said = why;
      console.error("monhive: " + FILE + " or its mcp " + why + ": the MCP servers told stay as they were");
    }
    return null;
  }
}
