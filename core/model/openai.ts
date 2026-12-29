import { z } from "zod";
import type { Ask, Emit, Entry, Img, Item, Step, ToolShape, Use, VendorApi } from "../../protocol/model.ts";
import * as config from "../config/config.ts";
import { get, parse, str, text_of } from "../../lib/json.ts";
import type { Listed, Model } from "../../lib/pick.ts";
import { Listing } from "./listing.ts";

const TEXT  = z.string().optional().catch(undefined);
const PIECE = z.string().catch("");
const COUNT = z.number().optional().catch(undefined);

const OTHER = z.object({ type: z.literal("other") });

const ITEM = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reasoning"), summary: z.array(z.object({ text: PIECE })).catch([]) }),
  z.object({ type: z.literal("message"), content: z.array(z.object({ type: PIECE, text: PIECE, refusal: PIECE, annotations: z.array(z.object({ type: PIECE, title: PIECE, url: PIECE })).catch([]) })).catch([]) }),
  z.object({ type: z.literal("function_call"), call_id: PIECE, name: PIECE, arguments: PIECE }),
  z.object({ type: z.literal("web_search_call"), action: z.unknown().optional() }),
  OTHER,
]).catch({ type: "other" });

type Told = z.infer<typeof ITEM>;

// an item goes back to the API whole
const OUTPUT = z.unknown().transform((sent) => ({ sent, told: ITEM.parse(sent) }));

export type Output = z.infer<typeof OUTPUT>;

const FAIL = z.object({ code: TEXT, message: TEXT }).nullish().catch(null);

type Fail = z.infer<typeof FAIL>;

const USAGE = z.object({ input_tokens: COUNT, input_tokens_details: z.object({ cached_tokens: COUNT, cache_write_tokens: COUNT }).optional().catch(undefined) }).optional().catch(undefined);

const RES = z.object({ status: TEXT, error: FAIL, output: z.array(OUTPUT).catch([]), usage: USAGE, service_tier: TEXT, incomplete_details: z.object({ reason: TEXT }).nullish().catch(null) }).nullable().catch(null);

const EVENT = z.discriminatedUnion("type", [
  z.object({ type: z.enum(["response.output_text.delta", "response.function_call_arguments.delta", "response.reasoning_summary_text.delta"]), delta: PIECE }),
  z.object({ type: z.literal("response.output_item.added"), item: OUTPUT }),
  z.object({ type: z.literal("response.output_item.done"), item: OUTPUT, output_index: COUNT }),
  z.object({ type: z.literal("response.reasoning_summary_part.added"), summary_index: z.number().catch(0) }),
  z.object({ type: z.enum(["response.completed", "response.incomplete", "response.failed"]), response: RES }),
  z.object({ type: z.literal("error"), error: FAIL, code: TEXT, message: TEXT }),
  OTHER,
]).catch({ type: "other" });

export type Event = z.infer<typeof EVENT>;

export type State = { res: z.infer<typeof RES>; error: Fail };

const TIERS: Record<string, string> = { slow: "default", fast: "fast", ultrafast: "ultrafast" };

const MARK = { mode: "explicit" };

const TRANSCRIBER = "gpt-transcribe";

const MODELS = "https://api.openai.com/v1/models";

const ROWS = z.object({ data: z.array(z.object({ id: z.string(), created: z.number() })) });

// the kinds of model that don't chat, by the words in their ids: the API
// lists every kind and tells none
const CHATLESS = /(^|-)(audio|babbage|davinci|diarize|embedding|image|instruct|moderation|realtime|search|sora|transcribe|tts|whisper)(-|$)|^dall-e|:/;

const SIZES = /(^|-)(mini|nano|pro)(-|$)/;

export namespace OpenAI {

  export function body(ask: Ask, items: Item[], tools: ToolShape[], max: number) {
    const tier = TIERS[ask.speed];
    if (!tier) {
      throw new Error("OpenAI has no speed " + ask.speed);
    }
    const defs: object[] = tools.map((t) => ({ type: "function", name: t.name, description: t.info, parameters: t.schema }));
    if (ask.searches > 0) {
      defs.push({ type: "web_search" });
    }
    const developer = { role: "developer", content: [{ type: "input_text", text: system(ask) }] };
    const cache = ask.blocks[ask.blocks.length - 1]?.mark ? undefined : { mode: "explicit" };
    return {
      model                : ask.model,
      stream               : true,
      store                : false,
      tools                : defs,
      reasoning            : { effort: ask.effort ?? undefined, summary: "auto", context: "all_turns" },
      max_output_tokens    : max,
      max_tool_calls       : ask.searches || undefined,
      service_tier         : tier,
      prompt_cache_options : cache,
      prompt_cache_key     : session(ask),
      input                : [developer, ...items.flatMap(input)],
    };
  }

  // one block: OpenAI caches prefixes on its own
  export function system(ask: Ask): string {
    return [ask.system, ask.own ?? ""].filter((part) => part !== "").join("\n\n");
  }

  export function session(ask: Ask): string {
    return "monland-" + Bun.hash(JSON.stringify([sharer(ask), ask.model, system(ask)])).toString(36);
  }

  export function sharer(ask: Ask): string {
    return ask.who ?? "main";
  }

  function input(item: Item): unknown[] {
    switch (item.$) {
      case "User": {
        const texts = item.parts.map((p) => ({ type: "input_text", text: p.text, prompt_cache_breakpoint: p.mark ? MARK : undefined }));
        return [{ role: "user", content: [...texts, ...item.imgs.flatMap(named)] }];
      }
      case "Turn": {
        return item.out;
      }
      case "Back": {
        return item.backs.map((b) => {
          const output = [{ type: "input_text", text: b.out.text }, ...(b.out.imgs ?? []).map(image)];
          return { type: "function_call_output", call_id: b.id, output };
        });
      }
    }
  }

  function named(img: Img): unknown[] {
    return [...(img.name === undefined ? [] : [{ type: "input_text", text: img.name }]), image(img)];
  }

  function image(img: Img): unknown {
    return { type: "input_image", image_url: "data:" + img.type + ";base64," + img.data };
  }

  export function event(sent: unknown): Event {
    return EVENT.parse(sent);
  }

  export function read(st: State, ev: Event, on: Emit): boolean {
    switch (ev.type) {
      case "response.output_text.delta": {
        on("reply", ev.delta);
        return false;
      }
      case "response.output_item.added": {
        live(ev.item.told, on);
        return false;
      }
      // a search's query comes only with its item done
      case "response.output_item.done": {
        if (ev.item.told.type === "web_search_call") {
          on("tool", JSON.stringify(ev.item.told.action ?? {}));
        }
        return false;
      }
      case "response.function_call_arguments.delta": {
        on("tool", ev.delta);
        return false;
      }
      case "response.reasoning_summary_text.delta": {
        on("mind", ev.delta);
        return false;
      }
      case "response.reasoning_summary_part.added": {
        if (ev.summary_index > 0) {
          on("mind", "\n\n");
        }
        return false;
      }
      case "response.completed":
      case "response.incomplete":
      case "response.failed": {
        st.res = ev.response;
        return true;
      }
      case "error": {
        st.error = ev.error ?? ev;
        return true;
      }
    }
    return false;
  }

  function live(item: Told, on: Emit): void {
    if (item.type === "function_call") {
      on("tool", item.name + " ", true);
    }
    if (item.type === "web_search_call") {
      on("tool", "web_search ", true);
    }
    if (item.type === "reasoning") {
      on("mind", "", true);
    }
  }

  function tier(told: string | undefined): string {
    const tier = told === "priority" ? "fast" : told;
    return tier !== undefined && tier in TIERS ? tier : "slow";
  }

  export function step(st: State, ask: Ask): Step {
    const res = st.res;
    const u = res?.usage;
    let used: Step["used"];
    if (u?.input_tokens !== undefined) {
      const read = u.input_tokens_details?.cached_tokens ?? 0;
      const write = u.input_tokens_details?.cache_write_tokens ?? null;
      used = { read, write, input: Math.max(0, u.input_tokens - read - (write ?? 0)) };
    }
    const output = res?.output ?? [];
    const out = output.map((o) => o.sent);
    const told = output.map((o) => o.told);
    const uses = told.flatMap((o): Use[] => (o.type === "function_call" ? [{ id: o.call_id, name: o.name, input: parse(o.arguments || "{}") }] : []));
    const ran = tier(res?.service_tier);
    const note = ran !== ask.speed ? "ran at " + ran + " speed" : "";
    const refusals = told.flatMap((o) => (o.type === "message" ? o.content : [])).filter((c) => c.type === "refusal");
    const step: Step = { out, uses, entries: told.flatMap(entries), stop: "done", why: "", note, used };
    if (res === null || res.status === "failed") {
      const error = res === null ? st.error : res.error;
      const stop = error?.code === "server_error" ? "busy" : error?.code === "rate_limit_exceeded" ? "limit" : "fail";
      return { ...step, stop, why: error?.message ?? "failed" };
    }
    if (res.status === "incomplete") {
      return { ...step, stop: "fail", why: "incomplete: " + String(res.incomplete_details?.reason) };
    }
    if (refusals.length > 0) {
      return { ...step, stop: "fail", why: "refused: " + refusals.map((c) => c.refusal).join(" ") };
    }
    return { ...step, stop: uses.length > 0 ? "tools" : "done" };
  }

  function entries(o: Told): Entry[] {
    switch (o.type) {
      case "reasoning": {
        const text = o.summary.map((s) => s.text).join("\n\n").trim();
        return text ? [{ kind: "mind", text }] : [];
      }
      case "message": {
        const text = o.content.map((c) => c.text).join("").trim();
        const urls = o.content.flatMap((c) => c.annotations).filter((a) => a.type === "url_citation");
        const cited = [...new Set(urls.map((a) => a.title + " " + a.url))];
        const reply: Entry[] = text ? [{ kind: "reply", text }] : [];
        const sources: Entry[] = cited.length > 0 ? [{ kind: "echo", text: "sources:\n" + cited.join("\n") }] : [];
        return [...reply, ...sources];
      }
      case "function_call": {
        return [{ kind: "tool", text: o.name + " " + o.arguments, of: o.call_id }];
      }
      case "web_search_call": {
        return [{ kind: "tool", text: "web_search " + JSON.stringify(o.action ?? {}) }];
      }
    }
    return [];
  }

  export async function transcribe(audio: Blob): Promise<{ text: string | undefined }> {
    if (!config.section("keys").openai) {
      throw new Error("Voice needs an OpenAI key");
    }
    const form = new FormData();
    form.append("model", TRANSCRIBER);
    form.append("file", audio, "voice." + audio.type.split(/[/;]/)[1]);
    const init = { method: "POST", headers: { authorization: "Bearer " + config.section("keys").openai }, body: form };
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", init);
    const out: unknown = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error("Transcription failed: " + text_of(get(get(out, "error"), "message"), "HTTP " + res.status));
    }
    return { text: str(get(out, "text")) };
  }

  export const listing: Listing = {
    account  : () => "key",
    accounts : () => ["key"],
    stamp    : () => (config.section("keys").openai === "" ? null : Listing.stamp(config.section("keys").openai)),
    label    : (id) => id,
    id       : (label) => label,
    alias    : () => null,
    light    : null,
    refused  : (why, id) => why.includes(id) && why.includes("does not exist"),
    list     : async (_, signal): Promise<Listed> => {
      const { data } = await Listing.get(MODELS, { authorization: "Bearer " + config.section("keys").openai }, ROWS, signal);
      const ids = data.filter((row) => !CHATLESS.test(row.id)).sort((a, b) => b.created - a.created).map((row) => row.id);
      return {
        models : ids.map((id): Model => ({ label: id, name: id, id, speeds: null, efforts: null, effort: null, window: null })),
        latest : ids.length === 0 ? {} : { default: ids.find((id) => !SIZES.test(id)) ?? ids[0] },
      };
    },
  };

  export const api: VendorApi<State, Event> = {
    key     : "openai",
    idle    : 1200e3,
    url     : "https://api.openai.com/v1/responses",
    headers : (key) => ({ authorization: "Bearer " + key, "content-type": "application/json" }),
    body    : body,
    event   : event,
    start   : () => ({ res: null, error: null }),
    read    : read,
    begun   : (ev) => ev.type === "response.output_item.added",
    step    : step,
  };

}
