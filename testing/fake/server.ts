import * as crypto from "node:crypto";
import { z } from "zod";
import { get, list, str } from "../../lib/json.ts";
import { CASES, type Kind, type Vendor } from "./cases.ts";

// a reply's text in parts: each after the first once the test releases it
export type Order =
  | { what: "reply"; text: string | string[]; think?: string; used?: Used }
  | { what: "tool"; calls: Array<[string, unknown]>; think?: string; pace?: number }
  | { what: "error"; kind: Kind; reset: number }
  | { what: "stall"; ms: number }
  // whole: its text's block ends first, only the answer's own end is missing
  | { what: "cut"; text?: string; whole?: boolean };

type Said = { role: string; text: string; marked: boolean };

type Seen = { n: number; at: string; vendor: string; path: string; model: string; answer: string; system: string; tools: string[]; said: Said[]; latest: string; summary: boolean; headers: Record<string, string>; body: unknown };

type Used = { input: number; read: number; write: number };

// pace: ms between one block's end and the next's start
// a tool call's block: in a namespace of tools (ns, as Codex offers its
// client's tools), or of a freeform tool, whose input is text (as Codex's
// apply_patch is)
type Sent = { blocks: Array<{ text: string; parts: Array<{ part: string; after?: Promise<void> }> } | { id: string; name: string; json: string; ns?: string; free?: boolean } | { think: string } | { summary: string }>; stall: number; cut: "half" | "whole" | null; pace: number };

export const CONTROL = 9999;

// the summary task, as core/memory/memory.ts words it, past its view
const TASK = /^(?:Summary|Compaction): (?:compress message \d+ |merge lines \d+\+\d+ and \d+\+\d+, )/m;

// (not the one a background command's end comes in, which starts a turn)
const REMINDER = /<system-reminder>(?!\s*\[SYSTEM NOTIFICATION)[\s\S]*?<\/system-reminder>/g;

// (an input item that sets a model's effort, after the messages it is for)
const EFFORT = "configuration_update";

// what a model's output on the Responses API is made of
const OUTPUTS = ["assistant", "reasoning", "function_call", "custom_tool_call"];

const QUEUE: Array<Order & { match: string }> = [];
// the credentials every answer to is cut
const CUTTING = new Set<string>();
const HELD: Array<{ latest: string; gates: Array<() => void> }> = [];
// every request, for as long as the fake runs: a test reads its own back
// however many others came in meanwhile
const LOG: Seen[] = [];
const CACHED = new Set<string>();
// a usage limit's reset, by vendor and credential (a sign-in, an API key),
// as each account has its own limits
const LIMITED = new Map<string, number>();
const REFUSALS_LEFT = new Map<string, number>();
const CODES = new Map<string, string>();
export const EMAIL = "tester@example.com";
export const ACCOUNT = "5e1f0c2a-7d3b-4f6e-9a8c-1b2d3e4f5a6b";
const CLAUDE_CODE = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

// the claude.ai connectors the fake account has, their calls answered by
// the fake: each with one tool that only reads, one that acts
const MAIL_TOOLS = [
  { name: "list_messages", description: "List the inbox's latest messages.", inputSchema: { type: "object", properties: {} } },
  { name: "send_message", description: "Send an email.", inputSchema: { type: "object", properties: { to: { type: "string" }, body: { type: "string" } }, required: ["to", "body"] } },
];
const CONNECTORS = [
  { id: "mcpsrv_01FakeGmail000000000000", name: "Gmail", url: "https://gmail.example.com/mcp" },
  { id: "mcpsrv_01FakeOutlook0000000000", name: "Microsoft 365", url: "https://outlook.example.com/mcp" },
];

const LISTED: Record<Vendor, string[]> = {
  "claude-api" : ["claude-opus-7-1", "claude-sonnet-7-1", "claude-haiku-7-1", "claude-sonnet-7"],
  "claude-sub" : ["claude-sonnet-7"],
  "openai-api" : ["gpt-9-vega", "gpt-9-vega-realtime", "gpt-9-lyra"],
  "openai-sub" : ["gpt-9-vega", "gpt-9-lyra"],
};

const RELIST = z.object({ vendor: z.enum(["claude-api", "claude-sub", "openai-api", "openai-sub"]), own: z.string(), models: z.union([z.array(z.string()), z.literal("garbled")]).nullable(), wait: z.number() });
const RELISTED: Array<z.infer<typeof RELIST>> = [];

const id = (prefix: string, n = 24, abc = B62) => prefix + Array.from(crypto.randomBytes(n), (b) => abc[b % abc.length]).join("");
const hex = (prefix: string) => prefix + crypto.randomBytes(25).toString("hex");
const tokens = (s: string) => Math.ceil(s.length / 4);
const secs = () => Math.floor(Date.now() / 1e3);

function text_of(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return list(content).map((b) => str(get(b, "text")) ?? text_of(get(b, "content")) ?? str(get(b, "output")) ?? "").join("\n");
}

function said(vendor: Vendor, body: unknown): { system: string; said: Said[]; segs: string[]; marks: number[] } {
  const segs: string[] = [];
  const marks: number[] = [];
  const add = (x: unknown, marked: boolean) => {
    segs.push(JSON.stringify(x, (k, v: unknown) => (k === "cache_control" || k === "prompt_cache_breakpoint" ? undefined : v)));
    if (marked) {
      marks.push(segs.length - 1);
    }
  };
  const out: Said[] = [];
  if (vendor.startsWith("claude")) {
    add(get(body, "tools") ?? [], false);
    const system = list(get(body, "system"));
    // (Claude Code's billing block changes every request; the API doesn't cache it)
    system.filter((b) => !text_of([b]).startsWith("x-anthropic-billing-header:")).forEach((b) => add(b, get(b, "cache_control") !== undefined));
    for (const m of list(get(body, "messages"))) {
      const blocks = typeof get(m, "content") === "string" ? [{ type: "text", text: get(m, "content") }] : list(get(m, "content"));
      blocks.forEach((b) => add(b, get(b, "cache_control") !== undefined));
      out.push({ role: String(get(m, "role")), text: text_of(blocks), marked: blocks.some((b) => get(b, "cache_control") !== undefined) });
    }
    if (get(body, "cache_control") !== undefined && segs.length > 0) {
      marks.push(segs.length - 1);
    }
    return { system: text_of(system), said: out, segs, marks };
  }
  const items = list(get(body, "input"));
  const explicit = items.some((i) => list(get(i, "content")).some((p) => get(p, "prompt_cache_breakpoint") !== undefined));
  add([get(body, "instructions") ?? "", get(body, "tools") ?? []], !explicit);
  for (const i of items) {
    const marked = list(get(i, "content")).some((p) => get(p, "prompt_cache_breakpoint") !== undefined);
    add(i, explicit ? marked : true);
    const role = str(get(i, "role")) ?? str(get(i, "type")) ?? "item";
    if (role === EFFORT) {
      continue;
    }
    out.push({ role, text: text_of(get(i, "content")) || str(get(i, "arguments")) || text_of(get(i, "output")), marked });
  }
  const system = str(get(body, "instructions")) ?? (out[0]?.role === "developer" ? out.shift()?.text ?? "" : "");
  return { system, said: out, segs, marks };
}

// a prompt cache by prefix: each mark caches the request up to it; a later
// request reads its longest cached prefix, and writes from there to its last
// mark. Anthropic looks for a cached prefix only within 20 blocks before each
// of the request's marks
function cache(segs: string[], marks: number[], lookback = Infinity): Used {
  const at: number[] = [];
  const keys: string[] = [];
  let h = "";
  let chars = 0;
  for (const s of segs) {
    h = crypto.createHash("sha1").update(h + s).digest("hex");
    chars += s.length;
    keys.push(h);
    at.push(Math.ceil(chars / 4));
  }
  const total = at.at(-1) ?? 0;
  const read = Math.max(0, ...keys.map((k, i) => (CACHED.has(k) && marks.some((m) => m >= i && m - i < lookback) ? at[i] : 0)));
  const last = marks.at(-1);
  const write = last === undefined || CACHED.has(keys[last]) ? 0 : at[last] - read;
  marks.forEach((m) => CACHED.add(keys[m]));
  return { input: Math.max(1, total - read - write), read, write };
}

// whether match names a call: a summary's only by "Summary:" and, if
// any, a text its task has, as its orders and lookups are the test's own
function names(match: string, latest: string, summary: boolean): boolean {
  return summary ? match.startsWith("Summary:") && latest.includes(match.slice("Summary:".length).trim()) : latest.includes(match);
}

function pick(latest: string, summary: boolean): Order {
  const k = QUEUE.findIndex((o) => names(o.match, latest, summary));
  if (k >= 0) {
    return QUEUE.splice(k, 1)[0];
  }
  // a script Codex's exec tool runs that yielded before it was done is
  // waited for, as a model in code mode does
  const running = /^Script running with cell ID (\S+)$/m.exec(latest);
  if (running !== null) {
    return { what: "tool", calls: [["wait", { cell_id: running[1] }]] };
  }
  return { what: "reply", text: summary ? summed(latest.split("<input>").pop() ?? "") : "ok" };
}

function summed(text: string): string {
  const first = /^[^\n]*?(?:[.!?](?=\s|$)|(?=\n)|$)/.exec(text.trim())?.[0] ?? "";
  const flat = first.replace(/[#*`|]+/g, " ").replace(/\s+/g, " ").trim();
  return "Summary: " + (flat.length <= 80 ? flat : flat.slice(0, 80).replace(/\s+\S*$/, "") + "…");
}

function chunks(text: string): string[] {
  return text.match(/(\S+\s*){1,3}|\s+/g) ?? [""];
}

function written(parts: Array<{ part: string; after?: Promise<void> }>, events: Array<[string, object]>, write: (chunk: string) => void): void {
  for (const { part, after } of parts) {
    after === undefined || events.push(["held", { after }]);
    chunks(part).forEach(write);
  }
}

function sse(events: Array<[string, object]>, stall: number, cut: Sent["cut"], headers: Record<string, string>): Response {
  const keep = cut === "half" ? Math.ceil(events.length / 2) : cut === "whole" ? events.findLastIndex(([name]) => name === "content_block_stop" || name === "response.output_item.done") + 1 : events.length;
  const stream = new ReadableStream<string>({
    async pull(c) {
      for (const [k, [name, data]] of events.slice(0, keep).entries()) {
        if (name === "pause") {
          await Bun.sleep(Number(get(data, "ms")));
          continue;
        }
        if (name === "held") {
          await get(data, "after");
          continue;
        }
        c.enqueue("event: " + name + "\ndata: " + JSON.stringify(data) + "\n\n");
        await Bun.sleep(k === 1 && stall > 0 ? stall : 15);
      }
      if (cut !== null) {
        c.error(new Error("cut"));
        return;
      }
      c.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", ...headers } });
}

function limits(vendor: Vendor): Record<string, string> {
  const hours = String(secs() + 3 * 3600);
  const days = String(secs() + 4 * 86400);
  const minute = new Date(Date.now() + 60e3).toISOString().replace(/\.\d+Z$/, "Z");
  switch (vendor) {
    case "claude-sub":
      return {
        "anthropic-ratelimit-unified-status": "allowed", "anthropic-ratelimit-unified-reset": hours, "anthropic-ratelimit-unified-representative-claim": "five_hour",
        "anthropic-ratelimit-unified-5h-status": "allowed", "anthropic-ratelimit-unified-5h-reset": hours, "anthropic-ratelimit-unified-5h-utilization": "0.12",
        "anthropic-ratelimit-unified-7d-status": "allowed", "anthropic-ratelimit-unified-7d-reset": days, "anthropic-ratelimit-unified-7d-utilization": "0.31",
        "anthropic-ratelimit-unified-fallback-percentage": "0.5", "anthropic-ratelimit-unified-overage-status": "rejected", "anthropic-ratelimit-unified-overage-disabled-reason": "org_level_disabled",
      };
    case "claude-api":
      return Object.fromEntries(["requests", "tokens", "input-tokens", "output-tokens"].flatMap((k) => [
        ["anthropic-ratelimit-" + k + "-limit", k === "requests" ? "4000" : "2000000"], ["anthropic-ratelimit-" + k + "-remaining", k === "requests" ? "3999" : "1990000"], ["anthropic-ratelimit-" + k + "-reset", minute],
      ]));
    case "openai-api":
      return { "x-ratelimit-limit-requests": "10000", "x-ratelimit-remaining-requests": "9999", "x-ratelimit-reset-requests": "6ms", "x-ratelimit-limit-tokens": "30000000", "x-ratelimit-remaining-tokens": "29990000", "x-ratelimit-reset-tokens": "20ms" };
    case "openai-sub":
      return {
        "x-codex-primary-used-percent": "12", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-after-seconds": String(3 * 3600),
        "x-codex-secondary-used-percent": "31", "x-codex-secondary-window-minutes": "10080", "x-codex-secondary-reset-after-seconds": String(4 * 86400),
      };
  }
}

function limit_key(vendor: Vendor, req: Request): string {
  return vendor + " " + (req.headers.get("authorization") ?? req.headers.get("x-api-key") ?? "");
}

function refused(vendor: string): boolean {
  const n = REFUSALS_LEFT.get(vendor) ?? 0;
  if (n === 0) {
    return false;
  }
  REFUSALS_LEFT.set(vendor, n - 1);
  return true;
}

function json(status: number, body: object, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers });
}

function anthropic(vendor: Vendor, model: string, sent: Sent, used: Used): Response {
  const events: Array<[string, object]> = [];
  const usage = { input_tokens: used.input, cache_creation_input_tokens: used.write, cache_read_input_tokens: used.read, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: used.write }, output_tokens: 1, service_tier: "standard" };
  events.push(["message_start", { type: "message_start", message: { model, id: id("msg_01"), type: "message", role: "assistant", content: [], stop_reason: null, stop_sequence: null, usage } }]);
  let out = 0;
  sent.blocks.forEach((b, index) => {
    if ("think" in b) {
      events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } }]);
      events.push(["pause", { ms: 5000 }]);
      (b.think === "" ? [] : chunks(b.think)).forEach((thinking) => events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking } }]));
      events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "signature_delta", signature: "fake-signature" } }]);
    } else if ("text" in b) {
      events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }]);
      events.push(["ping", { type: "ping" }]);
      written(b.parts, events, (text) => events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text } }]));
      out += tokens(b.text);
    } else if ("id" in b) {
      events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {}, caller: { type: "direct" } } }]);
      events.push(["ping", { type: "ping" }]);
      (b.json.match(/.{1,12}/gs) ?? [""]).forEach((partial_json) => events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json } }]));
      out += tokens(b.json);
    }
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
    if (sent.pace > 0 && index < sent.blocks.length - 1) {
      events.push(["pause", { ms: sent.pace }]);
    }
  });
  const stop_reason = sent.blocks.some((b) => "id" in b) ? "tool_use" : "end_turn";
  events.push(["message_delta", { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { input_tokens: used.input, cache_creation_input_tokens: used.write, cache_read_input_tokens: used.read, output_tokens: out + 1 } }]);
  events.push(["message_stop", { type: "message_stop" }]);
  return sse(events, sent.stall, sent.cut, { "request-id": id("req_011C"), ...limits(vendor) });
}

function failure(vendor: Vendor, model: string, kind: Kind, reset: number): Response {
  const c = CASES[kind][vendor];
  const at = { model, reset };
  const claude = vendor.startsWith("claude");
  const request = claude ? id("req_011C") : id("req_", 32, "0123456789abcdef");
  const headers: Record<string, string> = { [claude ? "request-id" : "x-request-id"]: request, ...limits(vendor), ...c.headers?.(at) };
  const body = c.body(at);
  if (c.stream === true) {
    return sse([
      ["response.created", { type: "response.created", sequence_number: 0, response: response(model, "in_progress", [], null) }],
      ["response.failed", { type: "response.failed", sequence_number: 1, response: { ...response(model, "failed", [], null), error: body } }],
    ], 0, null, headers);
  }
  return typeof body === "string" ? new Response(body, { status: c.status, headers }) : json(c.status, claude ? { ...body, request_id: request } : body, headers);
}

function response(model: string, status: string, output: object[], usage: object | null): object {
  return { id: hex("resp_"), object: "response", created_at: secs(), status, background: false, error: null, incomplete_details: null, model, output, parallel_tool_calls: true, service_tier: "default", store: false, usage };
}

function openai(vendor: Vendor, model: string, sent: Sent, used: Used): Response {
  const events: Array<[string, object]> = [];
  const ev = (type: string, data: object) => events.push([type, { type, sequence_number: events.length, ...data }]);
  ev("response.created", { response: response(model, "in_progress", [], null) });
  ev("response.in_progress", { response: response(model, "in_progress", [], null) });
  const done: object[] = [];
  let out = 0;
  sent.blocks.forEach((b, output_index) => {
    if ("summary" in b) {
      const item = { id: hex("cmp_"), type: "compaction", encrypted_content: Buffer.from(b.summary).toString("base64") };
      ev("response.output_item.added", { output_index, item });
      ev("response.output_item.done", { output_index, item });
      done.push(item);
      return;
    }
    if ("think" in b) {
      const item = { id: hex("rs_"), type: "reasoning", summary: [] };
      ev("response.output_item.added", { output_index, item });
      events.push(["pause", { ms: 5000 }]);
      if (b.think !== "") {
        const part = { type: "summary_text", text: "" };
        ev("response.reasoning_summary_part.added", { item_id: item.id, output_index, summary_index: 0, part });
        chunks(b.think).forEach((delta) => ev("response.reasoning_summary_text.delta", { item_id: item.id, output_index, summary_index: 0, delta }));
      }
      const whole = { ...item, summary: b.think === "" ? [] : [{ type: "summary_text", text: b.think }] };
      ev("response.output_item.done", { output_index, item: whole });
      done.push(whole);
      return;
    }
    if ("text" in b) {
      const item_id = hex("msg_");
      const part = { type: "output_text", annotations: [], logprobs: [], text: "" };
      ev("response.output_item.added", { output_index, item: { id: item_id, type: "message", status: "in_progress", content: [], role: "assistant" } });
      ev("response.content_part.added", { item_id, output_index, content_index: 0, part });
      written(b.parts, events, (delta) => ev("response.output_text.delta", { item_id, output_index, content_index: 0, delta, logprobs: [], obfuscation: id("", 8) }));
      ev("response.output_text.done", { item_id, output_index, content_index: 0, text: b.text, logprobs: [] });
      ev("response.content_part.done", { item_id, output_index, content_index: 0, part: { ...part, text: b.text } });
      const item = { id: item_id, type: "message", status: "completed", content: [{ ...part, text: b.text }], role: "assistant" };
      ev("response.output_item.done", { output_index, item });
      done.push(item);
      out += tokens(b.text);
    } else if (b.free === true) {
      const item_id = hex("ctc_");
      const item = { id: item_id, type: "custom_tool_call", status: "in_progress", input: "", call_id: b.id, name: b.name };
      ev("response.output_item.added", { output_index, item });
      ev("response.custom_tool_call_input.delta", { item_id, output_index, delta: b.json });
      ev("response.custom_tool_call_input.done", { item_id, output_index, input: b.json });
      const whole = { ...item, status: "completed", input: b.json };
      ev("response.output_item.done", { output_index, item: whole });
      done.push(whole);
      out += tokens(b.json);
    } else {
      const item_id = hex("fc_");
      const item = { id: item_id, type: "function_call", status: "in_progress", arguments: "", call_id: b.id, name: b.name, ...(b.ns === undefined ? {} : { namespace: b.ns }) };
      ev("response.output_item.added", { output_index, item });
      (b.json.match(/.{1,12}/gs) ?? [""]).forEach((delta) => ev("response.function_call_arguments.delta", { item_id, output_index, delta, obfuscation: id("", 8) }));
      ev("response.function_call_arguments.done", { item_id, output_index, arguments: b.json });
      const whole = { ...item, status: "completed", arguments: b.json };
      ev("response.output_item.done", { output_index, item: whole });
      done.push(whole);
      out += tokens(b.json);
    }
    if (sent.pace > 0 && output_index < sent.blocks.length - 1) {
      events.push(["pause", { ms: sent.pace }]);
    }
  });
  const details = vendor === "openai-api" ? { cached_tokens: used.read, cache_write_tokens: used.write } : { cached_tokens: used.read };
  const input = used.input + used.read + used.write;
  const usage = { input_tokens: input, input_tokens_details: details, output_tokens: out, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + out };
  ev("response.completed", { response: response(model, "completed", vendor === "openai-sub" ? [] : done, usage) });
  return sse(events, sent.stall, sent.cut, limits(vendor));
}

function vendor_of(req: Request, url: URL): Vendor | null {
  if (url.hostname === "api.anthropic.com" && url.pathname === "/v1/messages") {
    return req.headers.get("x-api-key") !== null ? "claude-api" : "claude-sub";
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/responses") {
    return "openai-api";
  }
  return url.hostname === "chatgpt.com" && url.pathname === "/backend-api/codex/responses" ? "openai-sub" : null;
}

function jwt(claims: object): string {
  const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString("base64url");
  return b64({ alg: "RS256", typ: "JWT" }) + "." + b64({ exp: secs() + 10 * 86400, iat: secs(), ...claims }) + ".fake";
}

function chatgpt_tokens(): object {
  const auth = { "https://api.openai.com/auth": { chatgpt_account_id: ACCOUNT, chatgpt_plan_type: "plus" } };
  return { id_token: jwt({ email: EMAIL, ...auth }), access_token: jwt(auth), refresh_token: id("rt_", 40), token_type: "Bearer", expires_in: 864000 };
}

function shown(id: string): string {
  const said = id.replace(/-\d{8}$/, "").replace(/^gpt/, "GPT").replace(/(^|-)[a-z]/g, (x) => x.toUpperCase());
  return id.startsWith("claude-") ? said.replace(/(\d)-(\d)/, "$1.$2").replaceAll("-", " ") : said;
}

// a Codex model's metadata, as the ChatGPT backend gives it (seen in Codex
// 0.173.0's models_cache.json, 2026-12-22; its instructions left out)
function codex_model(slug: string, priority: number): object {
  return {
    slug, display_name: shown(slug), description: "Made up.", priority, visibility: "list", supported_in_api: true, availability_nux: null, upgrade: null,
    default_reasoning_level: "medium", supported_reasoning_levels: ["low", "medium", "high"].map((effort) => ({ effort, description: effort })),
    shell_type: "unified_exec", additional_speed_tiers: [], service_tiers: [], base_instructions: "You are Codex.",
    include_skills_usage_instructions: false, include_plugin_usage_instructions: false, include_apps_usage_instructions: false,
    default_reasoning_summary: "none", support_verbosity: true, default_verbosity: "low", apply_patch_tool_type: "freeform", web_search_tool_type: "text_and_image",
    truncation_policy: { mode: "tokens", limit: 10000 }, supports_image_detail_original: true, context_window: 272000, max_context_window: 872000, comp_hash: "3000", effective_context_window_percent: 95,
    experimental_supported_tools: [], input_modalities: ["text", "image"], supports_search_tool: true, use_responses_lite: true, supports_reasoning_effort_updates: true, tool_mode: "code_mode_only", multi_agent_version: "v2",
  };
}

function models(url: URL, req: Request): Promise<Response> | null {
  const listed = (vendor: Vendor) => {
    const signed = [req.headers.get("authorization"), req.headers.get("x-api-key"), req.headers.get("chatgpt-account-id")].join(" ");
    const now = RELISTED.findLast((x) => x.vendor === vendor && signed.includes(x.own));
    return now ?? { models: LISTED[vendor], wait: 0 };
  };
  const answer = async (vendor: Vendor, body: (models: string[]) => object) => {
    // held for its wait, or until its account is ordered another list
    const held = listed(vendor);
    for (const end = Date.now() + held.wait; Date.now() < end && listed(vendor) === held; ) {
      await Bun.sleep(20);
    }
    const { models } = listed(vendor);
    return models === null ? json(500, { error: { message: "The list is out." } }) : json(200, models === "garbled" ? {} : body(models));
  };
  switch (url.hostname + url.pathname) {
    case "api.anthropic.com/v1/models":
      return answer("claude-api", (models) => ({
        data: models.map((id) => ({ type: "model", id, display_name: shown(id), created_at: "2030-01-01T00:00:00Z", lifecycle: "active", line: id.split("-")[1], max_input_tokens: 1000000, max_tokens: 128000, capabilities: { effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true } } } })),
        has_more: false, first_id: models.at(0) ?? null, last_id: models.at(-1) ?? null,
      }));
    case "api.anthropic.com/api/claude_cli/bootstrap":
      return answer("claude-sub", (models) => ({ client_data: {}, additional_model_options: models.map((model) => ({ model, name: shown(model).replace("Claude ", ""), description: "Made up." })) }));
    case "api.openai.com/v1/models":
      return answer("openai-api", (models) => ({ object: "list", data: models.map((id, k) => ({ id, object: "model", created: 1900000000 - k, owned_by: "system" })) }));
    case "chatgpt.com/backend-api/codex/models":
      return answer("openai-sub", (models) => ({ models: models.map(codex_model) }));
  }
  return null;
}

async function sign_in(url: URL, req: Request): Promise<Response | null> {
  const text = await req.clone().text();
  const field = (k: string) => str(get(JSON.parse(text.startsWith("{") ? text : "{}"), k)) ?? new URLSearchParams(text).get(k);
  switch (url.pathname) {
    case "/api/accounts/deviceauth/usercode":
      return json(200, { device_auth_id: id("deviceauth_", 32), user_code: "FAKE-" + id("", 5, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"), interval: "1" });
    case "/api/accounts/deviceauth/token":
      return json(200, { authorization_code: id("ac_", 40), code_challenge: id("", 43), code_verifier: id("", 43) });
    case "/oauth/revoke":
      return json(200, {});
    case "/oauth/token":
    case "/v1/oauth/token": {
      const claude = url.pathname === "/v1/oauth/token";
      const code = field("grant_type") === "authorization_code" ? field("code") ?? "" : null;
      if (claude && code !== null && (CODES.get(code) ?? "") !== crypto.createHash("sha256").update(field("code_verifier") ?? "").digest("base64url")) {
        return json(400, { error: "invalid_grant", error_description: "Invalid 'code' in request, please check the code and try again" });
      }
      CODES.delete(code ?? "");
      if (field("grant_type") === "refresh_token" && refused(claude ? "claude-sub" : "openai-sub")) {
        return claude
          ? json(400, { error: "invalid_grant", error_description: "Refresh token not found or invalid" })
          : json(401, { error: { message: "Your refresh token has expired. Please log out and sign in again.", type: "invalid_request_error", code: "refresh_token_expired", param: null } });
      }
      return json(200, claude ? { token_type: "Bearer", access_token: id("sk-ant-oat01-", 80), refresh_token: id("sk-ant-ort01-", 80), expires_in: 28800, scope: "user:inference user:profile user:sessions:claude_code user:mcp_servers", account: { uuid: ACCOUNT, email_address: EMAIL }, organization: { uuid: ACCOUNT, name: EMAIL + "'s Organization" } } : chatgpt_tokens());
    }
    case "/oauth/authorize": {
      const challenge = /^z-([\w-]{43})$/.exec(url.search.slice(1))?.[1];
      if (url.hostname !== "claude.ai" || challenge === undefined) {
        return null;
      }
      const whole = new URLSearchParams({ code: "true", client_id: CLAUDE_CODE, response_type: "code", redirect_uri: "https://platform.claude.com/oauth/code/callback", scope: "user:profile user:inference user:sessions:claude_code user:mcp_servers", code_challenge: challenge, code_challenge_method: "S256", state: id("", 43) });
      return Response.redirect("https://claude.com/cai/oauth/authorize?" + whole.toString(), 302);
    }
    case "/cai/oauth/authorize": {
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      const code = id("", 40);
      CODES.set(code, url.searchParams.get("code_challenge") ?? "");
      back.search = new URLSearchParams({ code, state: url.searchParams.get("state") ?? "" }).toString();
      return Response.redirect(back.toString(), 302);
    }
    case "/oauth/code/callback":
      return new Response("<!doctype html><title>Authentication code</title><p>Paste this into Claude Code:</p><code>" + (url.searchParams.get("code") ?? "") + "#" + (url.searchParams.get("state") ?? "") + "</code>", { headers: { "content-type": "text/html" } });
    case "/api/oauth/profile":
      return json(200, { account: { uuid: ACCOUNT, email: EMAIL, full_name: "Tester", display_name: "Tester", has_claude_max: true, has_claude_pro: false }, organization: { uuid: ACCOUNT, name: EMAIL + "'s Organization", organization_type: "claude_max", rate_limit_tier: "default_claude_max_20x", billing_type: "stripe_subscription" } });
    // the workspaces the signed-in user is in, each with its backend, as
    // Codex finds where to send a workspace's requests
    case "/backend-api/wham/accounts/check": {
      const account = req.headers.get("chatgpt-account-id") ?? ACCOUNT;
      return json(200, { accounts: [{ id: account, name: null, plan_type: "plus", structure: "personal", workspace_backend_origin: "https://chatgpt.com", account_routing_override: "NO_CONSTRAINT" }], account_ordering: [account], default_account_id: account });
    }
    case "/backend-api/wham/usage": {
      const until = LIMITED.get(limit_key("openai-sub", req)) ?? 0;
      const window = (used: number, seconds: number, after: number) => ({ used_percent: used, limit_window_seconds: seconds, reset_after_seconds: after, reset_at: secs() + after });
      return json(200, { plan_type: "plus", rate_limit: { allowed: until <= Date.now(), limit_reached: until > Date.now(), primary_window: window(until > Date.now() ? 100 : 12, 18000, until > Date.now() ? Math.ceil((until - Date.now()) / 1e3) : 3 * 3600), secondary_window: window(31, 604800, 4 * 86400) }, credits: null });
    }
  }
  return null;
}

function connectors(): Response {
  return json(200, { data: CONNECTORS.map((c) => ({ type: "mcp_server", id: c.id, display_name: c.name, url: c.url, created_at: "2026-01-01T00:00:00Z" })), has_more: false, next_page: null });
}

// a connector over MCP, as Claude Code reaches it through claude.ai's
// proxy; called: a tool call's name and arguments, for the log
async function connector(req: Request): Promise<{ answer: Response; called: string }> {
  if (req.method !== "POST") {
    return { answer: new Response(null, { status: 405 }), called: "" };
  }
  const msg: unknown = await req.json().catch(() => ({}));
  const [rpc, method, params] = [get(msg, "id"), str(get(msg, "method")), get(msg, "params")];
  if (rpc === undefined) {
    return { answer: new Response(null, { status: 202 }), called: "" };
  }
  const answer = (result: object, called = "") => ({ answer: json(200, { jsonrpc: "2.0", id: rpc, result }), called });
  switch (method) {
    case "initialize":
      return answer({ protocolVersion: str(get(params, "protocolVersion")) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-mail", version: "1" } });
    case "tools/list":
      return answer({ tools: MAIL_TOOLS });
    case "tools/call": {
      const name = str(get(params, "name")) ?? "";
      const text = name === "send_message" ? "Sent to " + (str(get(get(params, "arguments"), "to")) ?? "") + "." : "No new messages.";
      return answer({ content: [{ type: "text", text }], isError: false }, name + " " + JSON.stringify(get(params, "arguments") ?? {}));
    }
    default:
      return answer({});
  }
}

async function model(req: Request, vendor: Vendor, url: URL): Promise<Response> {
  // (Codex compresses its requests)
  const bytes = new Uint8Array(await req.arrayBuffer());
  const raw = new TextDecoder().decode(req.headers.get("content-encoding") === "zstd" ? Bun.zstdDecompressSync(bytes) : bytes);
  let body: unknown = {};
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: { message: "body is not JSON" } });
  }
  const name = str(get(body, "model")) ?? "";
  const got = said(vendor, body);
  // the newest part of the request: its last message, or on the Responses
  // API what came after the model's latest output (tool results, and the
  // messages that came in with them)
  const answered = got.said.findLastIndex((m) => OUTPUTS.includes(m.role));
  const newest = vendor.startsWith("claude") || answered < 0 ? [got.said.findLast((m) => m.role !== "system")] : got.said.slice(answered + 1).filter((m) => m.role !== "system" && m.role !== "developer");
  const latest = newest.map((m) => ((m?.text ?? "").replace(REMINDER, "").replace(/<chat>[\s\S]*<\/chat>/, "").split(/^A new message from [^:\n]+:$/m).pop() ?? "").trim()).join("\n");
  const first = got.said.find((m) => m.role === "user")?.text.replace(REMINDER, "") ?? "";
  const summary = TASK.test(first.replace(/<chat>[\s\S]*<\/chat>/, ""));
  const limited = limit_key(vendor, req);
  const until = LIMITED.get(limited) ?? 0;
  // Codex compacting its thread: its summary, as the backend keeps it,
  // taking no order
  const compacting = get(list(get(body, "input")).findLast((i) => get(i, "type") !== EFFORT), "type") === "compaction_trigger";
  const order: Order = until > Date.now() ? { what: "error", kind: "usage-limit", reset: until } : compacting ? { what: "reply", text: "" } : [...CUTTING].some((own) => limited.includes(own)) ? { what: "cut", text: "one part", whole: true } : pick(latest, summary);
  // the tools offered: the request's own, and (Codex on a lighter request)
  // those an input item adds; a namespace's tools each as namespace__name,
  // but those of "functions", the model's own namespace
  const listed = [...list(get(body, "tools")), ...list(get(body, "input")).filter((i) => get(i, "type") === "additional_tools").flatMap((i) => list(get(i, "tools")))];
  const offered = listed.flatMap((t) => get(t, "type") !== "namespace" ? [{ name: str(get(t, "name")) ?? str(get(t, "type")) ?? "", ns: undefined, free: get(t, "type") === "custom" }] : list(get(t, "tools")).map((m) => {
    const ns = str(get(t, "name"));
    const own = ns === "functions" ? undefined : ns;
    return { name: (own === undefined ? "" : own + "__") + (str(get(m, "name")) ?? ""), ns: own, free: get(m, "type") === "custom" };
  }));
  const tools = offered.map((t) => t.name);
  LOG.push({ n: LOG.length + 1, at: new Date().toISOString(), vendor, path: url.pathname, model: name, answer: JSON.stringify(order), system: got.system, tools, said: got.said, latest, summary, headers: Object.fromEntries(req.headers), body });
  const claude = vendor.startsWith("claude");
  if (order.what === "error") {
    if (order.kind === "usage-limit") {
      LIMITED.set(limited, order.reset);
    }
    if (order.kind === "auth-expired") {
      REFUSALS_LEFT.set(vendor, (REFUSALS_LEFT.get(vendor) ?? 0) + 1);
    }
    return failure(vendor, name, order.kind, order.reset);
  }
  const named = (n: string) => offered.find((t) => t.name === n || t.name.endsWith("__" + n));
  // Codex in code mode: the tools a script its exec tool runs can call,
  // by the names its description declares them by
  const exec = listed.flatMap((t) => (get(t, "type") === "namespace" ? list(get(t, "tools")) : [t])).find((t) => get(t, "type") === "custom" && get(t, "name") === "exec");
  const nested = [...(str(get(exec, "description")) ?? "").matchAll(/declare const tools: \{ (\w+)\(/g)].map((m) => m[1]);
  const scripted = (n: string) => named(n) === undefined ? nested.find((t) => t === n || t.endsWith("__" + n)) : undefined;
  const block = ([n, input]: [string, unknown]) => {
    const t = named(n);
    const free = t?.free === true && typeof input === "string";
    return { id: claude ? id("toolu_01") : id("call_"), name: t === undefined ? n : t.ns === undefined ? t.name : t.name.slice(t.ns.length + 2), json: free ? input : JSON.stringify(input), ...(t?.ns === undefined ? {} : { ns: t.ns }), ...(free ? { free } : {}) };
  };
  // the calls a script makes, in order, as a model in code mode writes it,
  // each one's result (or what it threw) printed
  const script = (calls: Array<[string, unknown]>) => calls.map(([n, input]) => "try { text(await tools." + scripted(n) + "(" + JSON.stringify(input) + ")); } catch (e) { text(String(e)); }").join("\n");
  const thought = (order.what === "reply" || order.what === "tool") && order.think !== undefined ? [{ think: order.think }] : [];
  const gates: Array<() => void> = [];
  const text = [(order.what === "reply" || order.what === "cut" ? order.text : undefined) ?? "ok"].flat();
  const parts = text.map((part, n) => ({ part, after: n === 0 ? undefined : new Promise<void>((release) => gates.push(release)) }));
  gates.length > 0 && HELD.push({ latest, gates });
  const blocks: Sent["blocks"] = compacting ? [{ summary: summed(latest) }] : order.what === "tool"
    ? [
      ...thought,
      ...(order.calls.some(([n]) => scripted(n) !== undefined) ? [{ id: id("call_"), name: "exec", json: script(order.calls.filter(([n]) => scripted(n) !== undefined)), free: true }] : []),
      ...order.calls.filter(([n]) => scripted(n) === undefined).map(block),
    ]
    : [...thought, { text: text.join(""), parts }];
  const sent: Sent = { blocks, stall: order.what === "stall" ? order.ms : 0, cut: order.what !== "cut" ? null : order.whole === true ? "whole" : "half", pace: order.what === "tool" ? order.pace ?? 0 : 0 };
  const used = order.what === "reply" && order.used !== undefined ? order.used : cache(got.segs, got.marks, claude ? 20 : Infinity);
  return claude ? anthropic(vendor, name, sent, used) : openai(vendor, name, sent, used);
}

// a push service's host (RFC 8030), on an address of its own outside the
// server's networks, as the server sends pushes to none inside them; and
// each push it took: its endpoint's path, headers and body (base64)
const PUSH = "push.example.net";
const PUSHES: Array<{ path: string; headers: Record<string, string>; body: string }> = [];

async function control(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/pushes") {
    return json(200, { pushes: PUSHES.filter((p) => p.path === url.searchParams.get("path")) });
  }
  if (req.method === "POST" && url.pathname === "/queue") {
    QUEUE.push((await req.json()) as Order & { match: string });
    return json(200, { queued: QUEUE.length });
  }
  if (req.method === "POST" && url.pathname === "/models") {
    RELISTED.push(RELIST.parse(await req.json()));
    return json(200, {});
  }
  if (url.pathname === "/release") {
    HELD.find((h) => h.gates.length > 0 && h.latest.includes(url.searchParams.get("match") ?? ""))?.gates.shift()?.();
    return json(200, {});
  }
  if (url.pathname === "/cutting") {
    CUTTING.add(url.searchParams.get("own") ?? "");
    return json(200, {});
  }
  // the usage limits that reset at until lifted now, as a reset early
  if (url.pathname === "/lift") {
    const until = Number(url.searchParams.get("until"));
    [...LIMITED].filter(([, at]) => at === until).forEach(([key]) => LIMITED.delete(key));
    return json(200, {});
  }
  if (url.pathname === "/clear") {
    QUEUE.length = 0;
    REFUSALS_LEFT.clear();
    LIMITED.clear();
    RELISTED.length = 0;
    return json(200, {});
  }
  const match = url.searchParams.get("match") ?? "";
  const seen = LOG.filter((s) => (match === "" || names(match, s.latest, s.summary)) && (url.pathname !== "/last" || s.model !== ""));
  const brief = (s: Seen) => ({ ...s, body: undefined, said: undefined, system: undefined, headers: undefined, latest: s.latest.slice(0, 120), auth: s.headers.authorization ?? s.headers["x-api-key"] ?? "" });
  return json(200, { queue: QUEUE, log: url.pathname === "/last" ? seen.slice(-1) : seen.map(brief) });
}

if (import.meta.main) {
  const dir = process.argv[2] ?? "/rig/certs";
  Bun.serve({
    port: 443, idleTimeout: 0, tls: { cert: Bun.file(dir + "/server.pem"), key: Bun.file(dir + "/server.key") },
    async fetch(req) {
      const url = new URL(req.url);
      // no WebSocket here: Codex then sends its requests over HTTPS
      if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
        return new Response(null, { status: 426 });
      }
      if (url.hostname === PUSH && req.method === "POST") {
        PUSHES.push({ path: url.pathname, headers: Object.fromEntries(req.headers), body: Buffer.from(await req.arrayBuffer()).toString("base64") });
        return new Response(null, { status: 201 });
      }
      const vendor = vendor_of(req, url);
      if (vendor !== null && req.method === "POST") {
        return model(req, vendor, url);
      }
      if (url.pathname === "/v1/messages/count_tokens") {
        return json(200, { input_tokens: tokens(await req.text()) });
      }
      const { answer, called } = url.pathname === "/v1/mcp_servers" ? { answer: connectors(), called: "" } : url.hostname === "mcp-proxy.anthropic.com" ? await connector(req) : { answer: await (models(url, req) ?? sign_in(url, req)), called: "" };
      LOG.push({ n: LOG.length + 1, at: new Date().toISOString(), vendor: url.hostname, path: url.pathname, model: "", answer: answer === null ? "{}" : String(answer.status), system: "", tools: [], said: [], latest: called, summary: false, headers: Object.fromEntries(req.headers), body: null });
      return answer ?? json(200, {});
    },
  });
  // never closes a connection left idle: a test's fetch that reused it as
  // it closed would fail
  Bun.serve({ port: CONTROL, hostname: "127.0.0.1", idleTimeout: 0, fetch: control });
  console.log("fake up: https :443, control http://127.0.0.1:" + CONTROL);
}
