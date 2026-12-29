import { DIR } from "../home.ts";
import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Vendor } from "../../lib/pick.ts";
import type { Ask, Img, ToolShape } from "../../protocol/model.ts";
import { AskAI } from "../../core/model/model.ts";
import * as config from "../../core/config/config.ts";
import { Hold } from "../../core/holders/holders.ts";
import { Search } from "../../features/search/search.ts";
import { DEVICE_TOOLS, Tools } from "../../core/tools/tools.ts";
import { MCP_PREFIX, type Shared } from "../../protocol/hold.ts";
import { connect, fake, ROOT, signed, tag, until } from "../rig.ts";
import { mon_id } from "../ids.ts";

signed(DIR);
config.config_reload();

// the endpoints the tests start, stopped after them
const SERVED: Array<ReturnType<typeof Bun.serve>> = [];
afterAll(() => SERVED.forEach((s) => void s.stop(true)));

const NOTE = "MCP server box_files works again.";

function endpoint(tools: ToolShape[], prefix: string, out: string): string {
  let noted = false;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const msg = (await req.json().catch(() => ({}))) as { id?: unknown; method?: string; params?: { protocolVersion?: string; notes?: boolean } };
    if (msg.id === undefined) {
      return new Response(null, { status: 202 });
    }
    const listed = tools.filter((t) => t.name.length <= 128 - prefix.length).map((t) => ({ name: t.name, description: t.info, inputSchema: t.schema, ...(t.defer === true ? { _meta: { "anthropic/alwaysLoad": false } } : {}) }));
    const notes = msg.params?.notes === true && !noted ? [NOTE] : [];
    noted ||= msg.params?.notes === true;
    const result = msg.method === "initialize" ? { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "monland", version: "1" } }
      : msg.method === "tools/list" ? { tools: listed, ...(msg.params?.notes === true ? { notes } : {}) }
      : msg.method === "tools/call" ? { content: [{ type: "text", text: out }], isError: false } : {};
    return Response.json({ jsonrpc: "2.0", id: msg.id, result });
  } });
  SERVED.push(server);
  return "http://127.0.0.1:" + server.port + "/";
}

function hold(ask: Ask, tools: ToolShape[], shared: Shared = { down: [], views: [] }): { dir: string; p: Bun.Subprocess } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "turn-"));
  const { server: _server, ...plain } = ask;
  fs.writeFileSync(path.join(dir, "start.json"), JSON.stringify({ tools, sock: path.join(dir, "hold.sock"), turn: { ask: plain, notes: { [ask.vendor === "claude-sub" ? MCP_PREFIX : ""]: [NOTE] }, shared: { ai: shared, limits: [] } } }));
  return { dir, p: Bun.spawn(["bun", path.join(ROOT, "ops/cli.ts"), "hold", dir], { env: { ...process.env, MONLAND_DIR: DIR }, stdio: ["ignore", "ignore", "ignore"] }) };
}

// a held turn's holder run by hand on ask, its tools tools, a server of
// the test's own linked to it that answers each call out, the process
// state shared; meanwhile: what the test does while it runs. What it told,
// once over
async function held(ask: Ask, tools: ToolShape[], out: string, meanwhile = (_dir: string) => Promise.resolve(), shared: Shared = { down: [], views: [] }): Promise<ReturnType<typeof Hold.told>> {
  const { dir, p } = hold(ask, tools, shared);
  let rest = "";
  await connect(dir, {
    open: (c) => void c.write(JSON.stringify({ $: "hello", ack: 0 }) + "\n"),
    data: (c, d) => {
      const lines = (rest + d.toString()).split("\n");
      rest = lines.pop() ?? "";
      for (const msg of lines.map((l) => JSON.parse(l) as { $: string; id: string; seq?: number })) {
        if (msg.$ === "call") {
          c.write(JSON.stringify({ $: "result", id: msg.id, out: { text: out, fail: false } }) + "\n");
        } else if (msg.$ === "ev") {
          c.write(JSON.stringify({ $: "ack", seq: msg.seq }) + "\n");
        }
      }
    },
  });
  await meanwhile(dir);
  await until("its call over", () => Hold.told(dir).some((x) => x.ev.k === "end"), 25000);
  p.kill("SIGKILL");
  await p.exited;
  return Hold.told(dir);
}

// a request without what Claude Code makes anew for each session and
// prompt (its ids in the user id and the billing header, which the API
// doesn't cache), and without the ids the model gave its answer and its
// tool calls, new with each answer
function unsessioned(body: unknown): string {
  return JSON.stringify(body).replace(/(\\"session_id\\":\\")[0-9a-f-]+/, "$1").replace(/cch=\w+;/, "").replace(/cc_prompt_id=[0-9a-f-]+/, "").replace(/\b(toolu|call|fc|req|msg)_\w+/g, "$1_");
}

const PNG: Img = { type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" };

const VENDORS: Array<[Vendor, string]> = [["claude-sub", "claude-haiku-7-1"], ["claude-api", "claude-haiku-7-1"], ["openai-api", "gpt-9-vega"], ["openai-sub", "gpt-9-vega"]];

test.concurrent.each(VENDORS)("%s: a mon's turn's requests in its holder are AskAI.ask's on the same ask, a tool call's round trip and a picture included", async (vendor, model) => {
  // Claude Code adds a message once the date changes, so both turns run on one day
  const left = new Date().setHours(24, 0, 0, 0) - Date.now();
  await Bun.sleep(left < 30e3 ? left + 1000 : 0);
  const t = tag();
  const tools = Tools.listed(Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [...Search.TOOLS, ...DEVICE_TOOLS]), mon_id("main"));
  const blocks = [{ text: "<view>\n" + "a line of the view\n".repeat(200) + "</view>\n", mark: true }, { text: "Devices: box.\n", mark: false }, { text: t + ": compare", mark: true }];
  const ask: Ask = { vendor, model, name: model, falls: [], effort: "low", speed: "slow", system: "You are a test mon.", own: "Its own part.", blocks, imgs: [PNG], searches: 2, server: endpoint(tools, vendor === "claude-sub" ? MCP_PREFIX : "", t + " result"), no_wait: true, who: "main" };
  await fake.next(t + ": compare", { what: "tool", calls: [["date", { id: 3 }]] });
  expect((await AskAI.ask(ask, () => {}).done).ok).toBe(true);
  const first = unsessioned(await fake.body(t + ": compare"));
  const second = unsessioned(await fake.body(t + " result"));

  await fake.next(t + ": compare", { what: "tool", calls: [["date", { id: 3 }]] });
  const told = await held(ask, tools, t + " result");
  expect(told.at(-1)?.ev).toMatchObject({ k: "end", ok: true, text: "ok" });
  expect(unsessioned(await fake.body(t + ": compare"))).toEqual(first);
  expect(unsessioned(await fake.body(t + " result"))).toEqual(second);
}, 90000);

// (a request's mark is where the view ends but within reach of the last
// view end a call marked, Prefix.view_blocks)
test.concurrent("a mon's turn in its holder marks the view where AskAI.ask would, given the view ends the server marked before", async () => {
  const t = tag();
  const tools = Tools.listed(Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [...Search.TOOLS, ...DEVICE_TOOLS]), mon_id("main"));
  const view = (n: number) => Array.from({ length: n }, (_, k) => ({ text: "<part " + k + " " + t + ">\n" + "a line\n".repeat(50), mark: k === n - 1 }));
  const ask = (n: number, last: string): Ask => ({ vendor: "claude-api", model: "claude-haiku-7-1", name: "haiku-7.1", falls: [], effort: "low", speed: "slow", system: "You are a test mon.", blocks: [...view(n), { text: last, mark: true }], searches: 0, server: endpoint(tools, "", t + " result"), no_wait: true });
  expect((await AskAI.ask(ask(5, t + ": one"), () => {}).done).ok).toBe(true);
  const shared = AskAI.shared();

  await held(ask(30, t + ": two"), tools, t + " result", undefined, shared);
  const holder = (await fake.body(t + ": two")) as { messages: Array<{ content: Array<{ text: string; cache_control?: unknown }> }> };
  expect((await AskAI.ask(ask(30, t + ": two"), () => {}).done).ok).toBe(true);
  const own = (await fake.body(t + ": two")) as typeof holder;
  const marked = (body: typeof holder) => body.messages[0].content.flatMap((b, k) => (b.cache_control === undefined ? [] : [k]));
  expect(marked(holder)).toEqual(marked(own));
  expect(marked(own)).toEqual([23]);
});

test.concurrent("a held turn's text that comes before a server links to its holder reaches the server as it links, in order with what it told", async () => {
  const t = tag();
  const ask: Ask = { vendor: "claude-api", model: "claude-haiku-7-1", name: "haiku-7.1", falls: [], effort: "low", speed: "slow", system: "You are a test mon.", blocks: [{ text: t + ": think", mark: true }], searches: 0, server: "", no_wait: true };
  await fake.next(t + ": think", { what: "reply", think: "", text: t + " thought" });
  const { dir, p } = hold(ask, []);
  await until("its call asked", async () => (await fake.seen(t + ": think")).length > 0);
  await Bun.sleep(1000);
  const got: string[] = [];
  let rest = "";
  await connect(dir, {
    open: (c) => void c.write(JSON.stringify({ $: "hello", ack: 0 }) + "\n"),
    data: (c, d) => {
      const lines = (rest + d.toString()).split("\n");
      rest = lines.pop() ?? "";
      for (const msg of lines.map((l) => JSON.parse(l) as { $: string; seq?: number; ev: { $?: string; k?: string; kind?: string; text?: string } })) {
        got.push(msg.$ === "live" ? "live " + msg.ev.kind + " " + JSON.stringify(msg.ev.text) : msg.$ === "ev" ? "ev " + msg.ev.k : msg.$);
        if (msg.$ === "ev") {
          c.write(JSON.stringify({ $: "ack", seq: msg.seq }) + "\n");
        }
      }
    },
  });
  await until("its call over", () => got.includes("ev end"), 25000);
  p.kill("SIGKILL");
  await p.exited;

  expect(got[0]).toBe("welcome");
  expect(got.filter((g) => g.startsWith("live "))).toEqual(['live mind ""', "live reply " + JSON.stringify(t + " thought")]);
  expect(got.indexOf('live mind ""')).toBeLessThan(got.indexOf("ev event"));
});
