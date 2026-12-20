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
import type { End, Event, Img, Out, Spec } from "./protocol/model.ts";
import { get, list, rec, text_of } from "./lib/json.ts";
// a call of one of Montroop's tools, which the server runs, once however
// often it's told (id: the provider's tool use id)
export type Calling = { id: string; tool: string; input: Record<string, unknown> };

// Montroop's one MCP server in Claude Code, the server's (ClaudeSub) and a
// holder's (Code), which names each of its tools for the model
// mcp__montroop__<name>
export const MCP = "montroop";
export const MCP_PREFIX = "mcp__" + MCP + "__";

// what a run did. began: the provider's session id, which resumes it;
// heard: a message the server sent went in; turn: the model finished a turn; limit: a usage limit stopped it,
// till until (ms since 1970), when it goes on by itself (extra: it's extra
// usage, not a refusal); used: the tokens
// of its latest request, and the window its provider measures them
// against when it tells one; lifted: a call ran within the plan of the
// account of key (Limit.lift); setup: its new worktree's setup began (ok null,
// text: its command) or ended (text: its output's last lines); end: the
// holder's run is over and it exits
export type Ev =
  | { k: "began"; sdk: string }
  | { k: "text"; text: string }
  | { k: "tool"; id: string; name: string; input: string }
  | { k: "result"; id: string; text: string; error: boolean }
  | { k: "heard"; id: string }
  | { k: "compacted" }
  | { k: "turn"; ok: boolean; text: string }
  | { k: "limit"; until: number; extra?: boolean }
  | { k: "used"; tokens: number; window?: number; line?: string }
  | { k: "lifted"; key: string }
  | { k: "setup"; ok: boolean | null; text: string }
  | { k: "event"; ev: Exclude<Event, { $: "Delta" }> }
  | { k: "shared"; ai: Shared; limits: Limits }
  | { k: "listed"; prefix: string }
  | ({ k: "end" } & End);

export type Told = { seq: number; at: number; ev: Ev };

// raised with each change to the messages: the upgrade test runs the holders of the version before
export const VERSION = 12;

const CLIP = 2000;

// say: a message for the run (from and imgs: a main turn's, who sent it
// and its pictures); result: what a call did, kept by the server till the
// holder took it; context: what the server adds to a run's context now,
// told again after its provider compacts it (Driver's Io); poke: the
// owner says the usage limits were reset, so a wait for one asks again;
// lifted: a call ran within the plan of the run's account, or the server
// has the service asked whether its limit is gone, so a wait a refusal
// began asks again; stop: a main turn is stopped; wake: a main turn's wait for a busy
// service asks again now
export type ToHold =
  | { $: "hello"; ack: number }
  | { $: "ack"; seq: number }
  | { $: "say"; id: string; text: string; from?: string; imgs?: Img[] }
  | { $: "result"; id: string; out: Out }
  | { $: "context"; text: string }
  | { $: "poke" }
  | { $: "lifted" }
  | { $: "stop" }
  | { $: "wake" };

// call: told when made and again after each welcome till its result comes;
// took: a result is in, the server forgets it; live: a main turn's text as
// it comes, sent only while linked, never kept
export type FromHold =
  | { $: "welcome"; seq: number }
  | ({ $: "ev" } & Told)
  | ({ $: "call" } & Calling)
  | { $: "took"; id: string }
  | { $: "live"; ev: Extract<Event, { $: "Delta" }> };

export type Outbox = { seq: number; kept: Told[] };

export namespace Wire {

  // a message sent on a connection still open (none: dropped; the outbox
  // or the server's record has it for the next one)
  export function send(sock: net.Socket | null | undefined, msg: ToHold | FromHold): void {
    if (sock !== null && sock !== undefined && !sock.destroyed) {
      sock.write(JSON.stringify(msg) + "\n");
    }
  }

  // what comes in, cut into messages (a line that is no JSON object is
  // dropped); a message can arrive in pieces, or several in one
  export function lines(on: (msg: Record<string, unknown>) => void): (chunk: string) => void {
    let rest = "";
    return (chunk) => {
      const parts = (rest + chunk).split("\n");
      rest = parts.pop() ?? "";
      for (const part of parts) {
        let msg: unknown = null;
        try {
          msg = JSON.parse(part);
        } catch {}
        if (rec(msg)) {
          on(msg);
        }
      }
    };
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

  // one of Montroop's tools as an MCP listing gives it (a deferred one
  // overrides alwaysLoad on Montroop's server, tested 20 Nov 2026)
  export function listed(t: Spec): object {
    return { name: t.name, description: t.info, inputSchema: t.schema, ...(t.defer === true ? { _meta: { "anthropic/alwaysLoad": false } } : {}) };
  }

  // what a call did, as an MCP call's result gives it
  export function content(out: Out): object {
    const imgs = (out.imgs ?? []).map((img) => ({ type: "image", data: img.data, mimeType: img.type }));
    return { content: [{ type: "text", text: out.text }, ...imgs], isError: out.fail };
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

// the per-process state a call reads and changes, as a held call's holder
// is given it and gives back what it changed (null: deleted): models down
// for a while, and the view ends a Claude call marked
export type Shared = { down: Array<[string, { until: number; why: string } | null]>; views: Array<[string, number]> };

// the accounts known limited, each till when (null: lifted)
export type Limits = Array<[string, number | null]>;
