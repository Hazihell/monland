// Wire
// ====
// A holder (Hold) and the server talk over a unix socket,
// one JSON message a line. The holder numbers what it tells (seq) and keeps
// it until the server acks it, telling it again after each hello; the
// newest hello owns the holder, the connection it replaces is closed.
// Either side may run an older program than the other (a holder outlives
// the server that started it): a message or event a side doesn't know is
// ignored (an event still acked), and a message's fields are never
// renamed, and only removed when the other side can do without them.

import type * as net from "node:net";
import { z } from "zod";
import type { End, Event, Failure, Kind, Out, ToolShape, Whose } from "./model.ts";
import { by_line, get, list, parse, text_of } from "../lib/json.ts";
import { VENDORS, type SentPick, type Vendor } from "../lib/pick.ts";

type Every<T extends string> = { [K in T]: K };

export const IMG = z.object({ type: z.string(), data: z.string(), name: z.string().optional() });
export const OUT: z.ZodType<Out> = z.object({ text: z.string(), fail: z.boolean(), imgs: z.array(IMG).optional() });

export const KIND = z.enum({ user: "user", work: "work", mind: "mind", reply: "reply", tool: "tool", echo: "echo", note: "note" } satisfies Every<Kind>);
const VENDOR = z.enum(VENDORS);
export const PICK: z.ZodType<SentPick> = z.looseObject({ vendor: VENDOR, model: z.string(), effort: z.string(), speed: z.string(), profile: z.string().optional() });
const DELTA: z.ZodType<Extract<Event, { $: "Delta" }>> = z.looseObject({ $: z.literal("Delta"), kind: KIND, text: z.string(), fresh: z.boolean().optional() });
const EVENT: z.ZodType<Exclude<Event, { $: "Delta" }>> = z.discriminatedUnion("$", [
  z.looseObject({ $: z.literal("Entry"), kind: KIND, text: z.string(), of: z.string().optional(), queued: z.boolean().optional(), key: z.string().optional(), notice: z.boolean().optional() }),
  z.looseObject({ $: z.literal("Start"), of: z.string() }),
  z.looseObject({ $: z.literal("Limit"), limit: z.looseObject({ until: z.number(), known: z.boolean(), vendor: VENDOR, extra: z.boolean().optional() }).nullable() }),
  z.looseObject({ $: z.literal("Offline"), vendor: VENDOR.nullable() }),
  z.looseObject({ $: z.literal("Again"), again: z.looseObject({ why: z.string(), until: z.number(), limit: z.boolean() }).nullable() }),
  z.looseObject({ $: z.literal("Run"), run: PICK, from: PICK.nullable(), why: z.string(), key: z.string().optional() }),
]);

type Ended = { ok: boolean; text: string; why?: string; note?: string; stop?: "fail" | "lost" | "down"; off?: boolean; acted?: boolean; until?: number; long?: boolean; limits?: number; vendor?: Vendor; extra?: boolean; signed_out?: Whose };
const ENDED: z.ZodType<Ended> = z.looseObject({
  ok: z.boolean(), text: z.string(), why: z.string().optional(), note: z.string().optional(), stop: z.enum({ fail: "fail", lost: "lost", down: "down" } satisfies Every<NonNullable<Ended["stop"]>>).optional().catch(undefined),
  off: z.boolean().optional(), acted: z.boolean().optional(), until: z.number().optional(), long: z.boolean().optional(), limits: z.number().optional(), vendor: VENDOR.optional().catch(undefined),
  extra: z.boolean().optional(), signed_out: z.looseObject({ provider: z.string(), account: z.string() }).optional(),
});

// a call of one of Monland's tools, which the server runs, once however
// often it's told (id: the provider's tool use id, or, in a mon turn, the
// holder's own, with the provider's as of)
const CALLING = z.object({ id: z.string(), tool: z.string(), input: z.record(z.string(), z.unknown()), of: z.string().optional() });
export type Calling = z.infer<typeof CALLING>;

// Monland's one MCP server in Claude Code, the server's (ClaudeSub) and a
// holder's (Code), which names each of its tools for the model
// mcp__monland__<name>
export const MCP = "monland";
export const MCP_PREFIX = "mcp__" + MCP + "__";

// where a tool's call says in its _meta which use of the model's it is, as
// Claude Code does
export const TOOL_USE = "claudecode/toolUseId";

// the per-process state a call reads and changes, as a held call's holder
// is given it and gives back what it changed (null: deleted): models down
// for a while, and the view ends a Claude call marked
export const SHARED = z.object({ down: z.array(z.tuple([z.string(), z.object({ until: z.number(), why: z.string() }).nullable()])), views: z.array(z.tuple([z.string(), z.number()])) });
export type Shared = z.infer<typeof SHARED>;

// the accounts known limited, each till when (null: lifted)
export const LIMITS = z.array(z.tuple([z.string(), z.number().nullable()]));
export type Limits = z.infer<typeof LIMITS>;

// what a run did. began: the provider's session id, which resumes it;
// heard: a message the server sent went in; turn: the model finished a turn; limit: a usage limit stopped it,
// till until (ms since 1970), when it goes on by itself (extra: it's extra
// usage, not a refusal); offline: whether it waits for the connection
// to its AI service; used: the tokens of its latest request, and the window its provider measures them
// against when it tells one; lifted: a call ran within the plan of the
// account of key (Limit.lift); setup: its new worktree's setup began (ok null,
// text: its command) or ended (text: its output's last lines); end: the
// holder's run is over and it exits
const EV = z.union([
  z.object({ k: z.literal("began"), sdk: z.string() }),
  z.object({ k: z.literal("text"), text: z.string() }),
  z.object({ k: z.literal("tool"), id: z.string(), name: z.string(), input: z.string() }),
  z.object({ k: z.literal("result"), id: z.string(), text: z.string(), error: z.boolean() }),
  z.object({ k: z.literal("heard"), id: z.string() }),
  z.object({ k: z.literal("compacted") }),
  z.object({ k: z.literal("turn"), ok: z.boolean(), text: z.string() }),
  z.object({ k: z.literal("limit"), until: z.number(), extra: z.boolean().optional() }),
  z.object({ k: z.literal("offline"), on: z.boolean() }),
  z.object({ k: z.literal("used"), tokens: z.number(), window: z.number().optional(), line: z.string().optional() }),
  z.object({ k: z.literal("window"), vendor: VENDOR, model: z.string(), tokens: z.number() }),
  z.object({ k: z.literal("lifted"), key: z.string() }),
  z.object({ k: z.literal("setup"), ok: z.boolean().nullable(), text: z.string() }),
  z.object({ k: z.literal("event"), ev: EVENT }),
  z.object({ k: z.literal("shared"), ai: SHARED, limits: LIMITS }),
  z.object({ k: z.literal("listed"), prefix: z.string() }),
  z.object({ k: z.literal("end") }).and(ENDED),
]);
export type Ev = z.infer<typeof EV>;

const TOLD = z.object({ seq: z.number(), at: z.number(), ev: EV });
export type Told = z.infer<typeof TOLD>;

// raised with each change to the messages: the upgrade test runs the holders of the version before
export const VERSION = 18;

const CLIP = 2000;

// say: a message for the run (from and imgs: a mon turn's, who sent it
// and its pictures); result: what a call did, kept by the server till the
// holder took it; context: what the server adds to a run's context now,
// told again after its provider compacts it (Driver's Io); poke: the
// owner says the usage limits were reset, so a wait for one asks again;
// lifted: a call ran within the plan of the run's account, or the server
// has the service asked whether its limit is gone, so a wait a refusal
// began asks again; stop: a mon turn is stopped; wake: a mon turn's wait for a busy
// service asks again now
const TO_HOLD = z.discriminatedUnion("$", [
  z.object({ $: z.literal("hello"), ack: z.number() }),
  z.object({ $: z.literal("ack"), seq: z.number() }),
  z.object({ $: z.literal("say"), id: z.string(), text: z.string(), from: z.string().optional(), imgs: z.array(IMG).optional() }),
  z.object({ $: z.literal("result"), id: z.string(), out: OUT }),
  z.object({ $: z.literal("context"), text: z.string() }),
  z.object({ $: z.literal("poke") }),
  z.object({ $: z.literal("lifted") }),
  z.object({ $: z.literal("stop") }),
  z.object({ $: z.literal("wake") }),
]);
export type ToHold = z.infer<typeof TO_HOLD>;

// call: told when made and again after each welcome till its result comes;
// took: a result is in, the server forgets it; live: a mon turn's text as
// it comes, sent only while linked, never kept
const FROM_HOLD = z.discriminatedUnion("$", [
  z.object({ $: z.literal("welcome"), seq: z.number() }),
  TOLD.extend({ $: z.literal("ev"), ev: EV.nullable().catch(null) }),
  CALLING.extend({ $: z.literal("call") }),
  z.object({ $: z.literal("took"), id: z.string() }),
  z.object({ $: z.literal("live"), ev: DELTA }),
]);
export type FromHold = z.infer<typeof FROM_HOLD>;

export type Outbox = { seq: number; kept: Told[] };

export namespace Wire {

  // a message sent on a connection still open (none: dropped; the outbox
  // or the server's record has it for the next one)
  export function send(sock: net.Socket | null | undefined, msg: ToHold | FromHold): void {
    if (sock !== null && sock !== undefined && !sock.destroyed) {
      sock.write(JSON.stringify(msg) + "\n");
    }
  }

  export function lines<T>(parse: (line: string) => T | null, on: (msg: T) => void): (chunk: string) => void {
    return by_line((line) => {
      const msg = parse(line);
      if (msg !== null) {
        on(msg);
      }
    });
  }

  export function from_hold(line: string): FromHold | null {
    return read(FROM_HOLD, line);
  }

  export function to_hold(line: string): ToHold | null {
    return read(TO_HOLD, line);
  }

  export function told(line: string): Told | null {
    return read(TOLD, line);
  }

  // a text told cut to what a message carries
  export function clip(text: string): string {
    return text.length > CLIP ? text.slice(0, CLIP) + "…" : text;
  }

  // what a tool did, as a message carries it (an image's type and data
  // only, the rest dropped)
  export function out(x: unknown): Out {
    const imgs = list(get(x, "imgs")).flatMap((img) => {
      const [type, data] = [get(img, "type"), get(img, "data")];
      return typeof type === "string" && typeof data === "string" ? [{ type, data }] : [];
    });
    return { text: text_of(get(x, "text")), fail: get(x, "fail") === true, ...(get(x, "imgs") === undefined ? {} : { imgs }) };
  }

  // one of Monland's tools as an MCP listing gives it (a deferred one
  // overrides alwaysLoad on Monland's server, tested 20 Nov 2026)
  export function listed(t: ToolShape): object {
    return { name: t.name, description: t.info, inputSchema: t.schema, ...(t.defer === true ? { _meta: { "anthropic/alwaysLoad": false } } : {}) };
  }

  // what a call did, as an MCP call's result gives it
  export function content(out: Out): object {
    const imgs = (out.imgs ?? []).map((img) => ({ type: "image", data: img.data, mimeType: img.type }));
    return { content: [{ type: "text", text: out.text }, ...imgs], isError: out.fail };
  }

  export function ended(end: End): Ended {
    if (end.ok) {
      return { ok: true, text: end.text, note: end.note };
    }
    const { failure, ...told } = end;
    switch (failure.$) {
      case "fail":
      case "lost": {
        return { ...told, stop: failure.$ };
      }
      case "down": {
        return { ...told, stop: "down", off: failure.off };
      }
      case "limit": {
        return { ...told, stop: "down", off: true, until: failure.until ?? undefined, limits: failure.limits, vendor: failure.vendor, extra: failure.extra };
      }
      case "signed_out": {
        return { ...told, signed_out: failure.whose };
      }
      case "error":
      case "gone": {
        return told;
      }
    }
  }

  export function end({ ok, text, note, why, acted, long, ...rest }: Ended): End {
    return ok ? { ok, text, note } : { ok, text, note, why, acted, long, failure: failure(rest) };
  }

  export function outbox(seq: number): Outbox {
    return { seq, kept: [] };
  }

  export function push(box: Outbox, ev: Ev, at: number): Told {
    box.seq += 1;
    const told = { seq: box.seq, at, ev };
    box.kept.push(told);
    return told;
  }

  export function ack(box: Outbox, seq: number): void {
    box.kept = box.kept.filter((t) => t.seq > seq);
  }

}

function failure({ stop, off, until, limits, vendor, extra, signed_out }: Omit<Ended, "ok" | "text">): Failure {
  if (limits !== undefined && vendor !== undefined) {
    return { $: "limit", until: until ?? null, limits, vendor, extra: extra === true };
  }
  if (signed_out !== undefined) {
    return { $: "signed_out", whose: signed_out };
  }
  return stop === "down" ? { $: stop, off: off === true } : { $: stop ?? "error" };
}

function read<T>(schema: z.ZodType<T>, line: string): T | null {
  return schema.safeParse(parse(line)).data ?? null;
}
