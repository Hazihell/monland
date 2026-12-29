import { z } from "zod";
import type { Ask, Block, Emit, Entry, Img, Item, Step, ToolShape, Use, VendorApi } from "../../protocol/model.ts";
import * as config from "../config/config.ts";
import { get, parse, text_of } from "../../lib/json.ts";
import type { Model } from "../../lib/pick.ts";
import { Listing } from "./listing.ts";

const TEXT  = z.string().nullish().catch(undefined);
const PIECE = z.string().catch("");
const COUNT = z.number().nullish().catch(undefined);
const INDEX = z.number().catch(0);

const OTHER = z.object({ type: z.literal("other") });

const CONTENT = z.object({
  type        : PIECE,
  text        : TEXT,
  thinking    : TEXT,
  signature   : TEXT,
  citations   : z.unknown().optional(),
  id          : TEXT,
  name        : TEXT,
  input       : z.unknown().optional(),
  content     : z.unknown().optional(),
  tool_use_id : TEXT,
});

type Content = z.infer<typeof CONTENT>;

// a block goes back to the API whole, the fields not read here too
const BLOCK = z.looseObject({}).catch({}).transform((sent): Content => ({ ...sent, ...CONTENT.parse(sent) }));

const USAGE = z.object({ input_tokens: COUNT, cache_read_input_tokens: COUNT, cache_creation_input_tokens: COUNT, speed: TEXT }).catch({});

type Usage = z.infer<typeof USAGE>;

const DELTA = z.discriminatedUnion("type", [
  z.object({ type: z.literal("thinking_delta"), thinking: PIECE }),
  z.object({ type: z.literal("text_delta"), text: PIECE }),
  z.object({ type: z.literal("signature_delta"), signature: PIECE }),
  z.object({ type: z.literal("input_json_delta"), partial_json: PIECE }),
  z.object({ type: z.literal("citations_delta"), citation: z.unknown() }),
  OTHER,
]).catch({ type: "other" });

type Delta = z.infer<typeof DELTA>;

const WHY = z.object({ explanation: TEXT }).nullish().catch(undefined);

const ENDED = z.object({ stop_reason: TEXT, stop_details: WHY, container: z.object({ id: z.string() }).nullish().catch(undefined) }).catch({});

const EVENT = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message_start"), message: z.object({ usage: USAGE }).catch({ usage: {} }) }),
  z.object({ type: z.literal("content_block_start"), index: INDEX, content_block: BLOCK }),
  z.object({ type: z.literal("content_block_delta"), index: INDEX, delta: DELTA }),
  z.object({ type: z.literal("message_delta"), delta: ENDED, usage: USAGE }),
  z.object({ type: z.literal("message_stop") }),
  z.object({ type: z.literal("error"), error: z.object({ type: PIECE, message: PIECE }).nullish().catch(null) }),
  OTHER,
]).catch({ type: "other" });

type Event = z.infer<typeof EVENT>;

const LEVELS = z.record(z.string(), z.unknown()).catch({}).transform((levels) => Object.keys(levels).filter((level) => get(levels[level], "supported") === true));

const ROWS = z.object({ data: z.array(z.object({
  id               : z.string(),
  display_name     : TEXT,
  lifecycle        : TEXT,
  line             : TEXT,
  max_input_tokens : COUNT,
  capabilities     : z.object({ effort: LEVELS }).nullish().catch(null),
})) });

// the line its latest stands for the vendor's default: the API names none
const DEFAULT_LINE = "sonnet";

export const LIGHT_LINE = "haiku";

// a page web_fetch read, as its citations name it: by its index among
// those of the request and its answer
type Doc = { url: string; title: string };

type State = {
  blocks    : Content[];
  json      : string[];
  stop      : string;
  why       : { explanation?: string | null } | null;
  speed     : string;
  error     : { type: string; message: string } | null;
  used      : { read: number; write: number; input: number } | null;
  docs      : Doc[];
  container : string | null;
};

type Message = { role: string; content: unknown[] };

const HOUR  = { type: "ephemeral", ttl: "1h" };

// called directly too, not only from code (the default): only a direct
// call's results are cited
const CALLERS = ["direct", "code_execution_20260120"];

const PAGE  = 50000;

// the pages a turn reads, at most: each of its requests replays those
// read before it
const PAGES = 5;

const SEARCH = { type: "web_search_20260318", name: "web_search", allowed_callers: CALLERS };

const FETCH = { type: "web_fetch_20260318", name: "web_fetch", allowed_callers: CALLERS, citations: { enabled: true }, max_content_tokens: PAGE };

const FAST  = "fast-mode-2026-02-01";

const VERSION = "2023-06-01";

// newest first
const MODELS = "https://api.anthropic.com/v1/models?limit=1000";

export namespace Anthropic {

  function headers(key: string, ask: Ask): Record<string, string> {
    const out: Record<string, string> = {
      "x-api-key"         : key,
      "anthropic-version" : VERSION,
      "content-type"      : "application/json",
    };
    if (ask.speed === "fast") {
      out["anthropic-beta"] = FAST;
    }
    return out;
  }

  function body(ask: Ask, items: Item[], tools: ToolShape[], max: number): unknown {
    const defs: object[] = tools.map((t) => ({ name: t.name, description: t.info, input_schema: t.schema, eager_input_streaming: true }));
    if (ask.searches > 0) {
      // (pages read, not asked for: a call pause_turn left open needs its tool)
      const left = PAGES - items.flatMap((item) => (item.$ === "Turn" ? item.out : [])).filter((b) => get(b, "type") === "web_fetch_tool_result").length;
      defs.push({ ...SEARCH, max_uses: ask.searches }, ...(left > 0 ? [{ ...FETCH, max_uses: left }] : []));
    }
    const messages: Message[] = [];
    for (const item of items) {
      const msg = message(item, ask.blocks.at(-1));
      const top = messages[messages.length - 1];
      if (top?.role === msg.role) {
        top.content.push(...msg.content);
      } else {
        messages.push(msg);
      }
    }
    const cache = ask.blocks[ask.blocks.length - 1]?.mark ? HOUR : undefined;
    return {
      model         : ask.model,
      max_tokens    : max,
      stream        : true,
      system        : [{ type: "text", text: ask.system, cache_control: HOUR }, ...(ask.own === undefined || ask.own === "" ? [] : [{ type: "text", text: ask.own }])],
      thinking      : { type: "adaptive", display: "summarized" },
      output_config : ask.effort === null ? undefined : { effort: ask.effort },
      cache_control : cache,
      tools         : defs.length > 0 ? defs : undefined,
      speed         : ask.speed === "fast" ? "fast" : undefined,
      container     : items.flatMap((item) => (item.$ === "Turn" && item.container !== undefined ? [item.container] : [])).at(-1),
      messages,
    };
  }

  // tail: the call's last block, which the request's own mark covers
  function message(item: Item, tail?: Block): Message {
    switch (item.$) {
      case "User": {
        const texts = item.parts.map((p) => ({ type: "text", text: p.text, cache_control: p.mark && p !== tail ? HOUR : undefined }));
        return { role: "user", content: [...texts, ...item.imgs.flatMap(named)] };
      }
      case "Turn": {
        return { role: "assistant", content: [...item.out] };
      }
      case "Back": {
        const results = item.backs.map((b) => ({
          type         : "tool_result",
          tool_use_id : b.id,
          content     : [...content([b.out.text], []), ...(b.out.imgs ?? []).map(image)],
          is_error    : b.out.fail,
        }));
        return { role: "user", content: results };
      }
    }
  }

  export function content(texts: string[], imgs: Img[]): object[] {
    const blocks = texts.filter((text) => text !== "").map((text) => ({ type: "text", text }));
    return [...blocks, ...imgs.flatMap(named)];
  }

  function named(img: Img): object[] {
    return [...(img.name === undefined ? [] : [{ type: "text", text: img.name }]), image(img)];
  }

  function image(img: Img): object {
    return { type: "image", source: { type: "base64", media_type: img.type, data: img.data } };
  }

  export function event(sent: unknown): Event {
    return EVENT.parse(sent);
  }

  function read(st: State, ev: Event, on: Emit): boolean {
    switch (ev.type) {
      case "message_start": {
        usage(st, ev.message.usage);
        st.used = used(ev.message.usage);
        return false;
      }
      case "content_block_start": {
        st.blocks[ev.index] = ev.content_block;
        live(ev, on);
        return false;
      }
      case "content_block_delta": {
        delta(st, ev.index, ev.delta);
        live(ev, on);
        return false;
      }
      case "message_delta": {
        st.stop = ev.delta.stop_reason ?? st.stop;
        st.why  = ev.delta.stop_details ?? st.why;
        st.container = ev.delta.container?.id ?? st.container;
        usage(st, ev.usage);
        return false;
      }
      case "error": {
        st.error = ev.error ?? null;
        return true;
      }
    }
    return ev.type === "message_stop";
  }

  export function used(u: Usage): State["used"] {
    return typeof u.input_tokens === "number" ? { read: u.cache_read_input_tokens ?? 0, write: u.cache_creation_input_tokens ?? 0, input: u.input_tokens } : null;
  }

  function usage(st: State, u: Usage): void {
    st.speed = u.speed === undefined ? st.speed : u.speed === "fast" ? "fast" : "slow";
  }

  function delta(st: State, k: number, delta: Delta): void {
    const block = st.blocks[k];
    switch (delta.type) {
      case "thinking_delta": {
        block.thinking = (block.thinking ?? "") + delta.thinking;
        return;
      }
      case "text_delta": {
        block.text = (block.text ?? "") + delta.text;
        return;
      }
      case "signature_delta": {
        block.signature = delta.signature;
        return;
      }
      case "input_json_delta": {
        st.json[k] = (st.json[k] ?? "") + delta.partial_json;
        return;
      }
      case "citations_delta": {
        const had: unknown[] = Array.isArray(block.citations) ? block.citations : [];
        block.citations = [...had, delta.citation];
        return;
      }
    }
  }

  export function live(ev: Event, on: Emit): void {
    if (ev.type === "content_block_start") {
      const { type, name } = ev.content_block;
      if (type.endsWith("tool_use")) {
        on("tool", (name ?? "") + " ", true);
      }
      if (type.endsWith("thinking")) {
        on("mind", "", true);
      }
      return;
    }
    if (ev.type !== "content_block_delta") {
      return;
    }
    switch (ev.delta.type) {
      case "thinking_delta": {
        on("mind", ev.delta.thinking);
        return;
      }
      case "text_delta": {
        on("reply", ev.delta.text);
        return;
      }
      case "input_json_delta": {
        on("tool", ev.delta.partial_json);
        return;
      }
    }
  }

  function step(st: State, ask: Ask): Step {
    const uses: Use[] = [];
    st.blocks.forEach((b, k) => {
      if (st.json[k] !== undefined) {
        b.input = parse(st.json[k] || "{}");
      }
      if (b.type === "tool_use") {
        uses.push({ id: b.id ?? "", name: b.name ?? "", input: b.input });
      }
      if (b.input === null) {
        b.input = {};
      }
    });
    const out = st.blocks.filter((b) => b.type !== "text" || b.text);
    const ran = new Set(out.map((b) => b.tool_use_id));
    const open = out.some((b) => b.type === "server_tool_use" && !ran.has(b.id));
    const slow = ask.speed === "fast" && st.speed !== "fast";
    const note = slow ? "ran at " + st.speed + " speed" : "";
    const step: Step = { out, uses, entries: entries(out, st.docs), stop: "done", why: "", note, open, container: st.container ?? undefined, used: st.used ?? undefined };
    if (st.error !== null) {
      const stop = st.error.type === "rate_limit_error" ? "limit" : ["overloaded_error", "api_error"].includes(st.error.type) ? "busy" : "fail";
      return { ...step, stop, why: st.error.type + ": " + st.error.message };
    }
    switch (st.stop) {
      case "end_turn":
      case "tool_use": {
        return { ...step, stop: uses.length > 0 ? "tools" : "done" };
      }
      case "pause_turn": {
        return { ...step, stop: "again" };
      }
    }
    const why = st.why?.explanation;
    return { ...step, stop: "fail", why: "stopped: " + st.stop + (why ? " (" + why + ")" : "") };
  }

  export function entries(out: Content[], docs: Doc[] = []): Entry[] {
    const entries: Entry[] = [];
    for (const b of out) {
      const entry = entry_of(b);
      const top = entries[entries.length - 1];
      if (entry?.kind === "reply" && top?.kind === "reply") {
        top.text += entry.text;
      } else if (entry !== null) {
        entries.push(entry);
      }
    }
    return [...entries, ...sources(out, [...docs, ...docs_of(out)])].map((e) => ({ ...e, text: e.text.trim() })).filter((e) => e.text);
  }

  // the pages the answer cites, as OpenAI's are shown (entries in core/model/openai.ts)
  function sources(out: Content[], docs: Doc[]): Entry[] {
    const cited = out.flatMap((b) => (b.type === "text" && Array.isArray(b.citations) ? (b.citations as unknown[]) : [])).map((c) => source_line(c, docs));
    const lines = [...new Set(cited)].filter(Boolean);
    return lines.length > 0 ? [{ kind: "echo", text: "sources:\n" + lines.join("\n") }] : [];
  }

  function source_line(c: unknown, docs: Doc[]): string {
    const url = get(c, "url");
    if (typeof url === "string") {
      return [text_of(get(c, "title")), url].filter(Boolean).join(" ");
    }
    const title = text_of(get(c, "document_title"));
    const k = get(c, "document_index");
    const doc = typeof k === "number" ? docs.at(k) : undefined;
    return doc !== undefined && (title === "" || doc.title === title) ? [doc.title, doc.url].filter(Boolean).join(" ") : title;
  }

  // the pages of these blocks a citation can name: a direct web_fetch's;
  // one run from code is read by that code, not by Claude
  function docs_of(blocks: unknown[]): Doc[] {
    return blocks.flatMap((b) => {
      const c = get(b, "content");
      const by = get(get(b, "caller"), "type");
      const read = get(b, "type") === "web_fetch_tool_result" && get(c, "type") === "web_fetch_result";
      return (by === undefined || by === "direct") && read ? [{ url: text_of(get(c, "url")), title: text_of(get(get(c, "content"), "title")) }] : [];
    });
  }

  function entry_of(b: Content): Entry | null {
    const c = b.content;
    switch (b.type) {
      case "text": {
        return { kind: "reply", text: b.text ?? "" };
      }
      case "thinking": {
        return { kind: "mind", text: b.thinking ?? "" };
      }
      case "tool_use":
      case "server_tool_use": {
        return { kind: "tool", text: (b.name ?? "") + " " + JSON.stringify(b.input), of: b.id ?? undefined };
      }
    }
    return b.type.endsWith("_tool_result") ? server_echo(c, b.tool_use_id ?? undefined) : null;
  }

  function server_echo(content: unknown, of: string | undefined): Entry {
    return { kind: "echo", text: result_text(content) || "(no output)", of };
  }

  function result_text(c: unknown): string {
    if (Array.isArray(c)) {
      return c.map((r: unknown) => String(get(r, "title")) + " " + String(get(r, "url"))).join("\n");
    }
    const code = get(c, "error_code");
    if (typeof code === "string") {
      return "error: " + code;
    }
    if (get(c, "type") === "web_fetch_result") {
      return text_of(get(get(c, "content"), "title")) + " " + text_of(get(c, "url"));
    }
    const stderr = get(c, "stderr");
    const err = typeof stderr === "string" ? stderr : "";
    if (String(get(c, "type")).startsWith("encrypted")) {
      return ("(output encrypted by the API)\n" + err).trim();
    }
    const stdout = get(c, "stdout");
    if (typeof stdout === "string") {
      return (stdout + err).trim();
    }
    return JSON.stringify(c);
  }

  export function label(id: string): string {
    return id.replace(/^claude-/, "").replace(/(\d)-(\d{1,2})(?!\d)/g, "$1.$2");
  }

  export function id(label: string): string {
    return "claude-" + label.replaceAll(".", "-");
  }

  export const listing: Listing = {
    account  : () => "key",
    accounts : () => ["key"],
    stamp    : () => (config.section("keys").anthropic === "" ? null : Listing.stamp(config.section("keys").anthropic)),
    label,
    id,
    alias    : () => null,
    light    : LIGHT_LINE,
    refused  : (why, id) => why.includes("model: " + id),
    list     : async (_, signal) => {
      const { data } = await Listing.get(MODELS, { "x-api-key": config.section("keys").anthropic, "anthropic-version": VERSION }, ROWS, signal);
      const rows = data.filter((row) => row.lifecycle !== "retired");
      const latest: Record<string, string> = {};
      rows.forEach(({ line, id }) => {
        if (line) {
          latest[line] ??= label(id);
        }
      });
      const first = latest[DEFAULT_LINE] ?? rows.map((row) => label(row.id))[0];
      return {
        models : rows.map((row): Model => ({ label: label(row.id), name: row.display_name ?? label(row.id), id: row.id, speeds: null, efforts: row.capabilities?.effort ?? null, effort: null, window: row.max_input_tokens ?? null })),
        latest : first === undefined ? {} : { default: first, ...latest },
      };
    },
  };

  export const api: VendorApi<State, Event> = {
    key     : "anthropic",
    idle    : 300e3,
    url     : "https://api.anthropic.com/v1/messages",
    headers : headers,
    body    : body,
    event   : event,
    start   : (_ask, items) => ({ blocks: [], json: [], stop: "", why: null, speed: "slow", error: null, used: null, docs: docs_of(items.flatMap((item) => (item.$ === "Turn" ? item.out : []))), container: null }),
    read    : read,
    begun   : (ev) => ev.type === "message_start",
    step    : step,
  };

}
