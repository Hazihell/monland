import { OpenAI } from "./openai.ts";
import type { Vendor } from "../../lib/pick.ts";
import type { Ask, Block } from "../../protocol/model.ts";
import type { Shared } from "../../protocol/hold.ts";

type Warm = { warm_until: number; writing: Promise<void> | null };

export type Flight = { begun: () => void; end: () => void };

// how long a vendor keeps a cache entry unused, in ms, as single flight
// counts it: claude-api's and claude-sub's marks are all an hour's
// (core/model/anthropic.ts HOUR; Claude Code's own by core/model/claude-sub.ts ENV); OpenAI's
// default is 30 minutes, and openai-sub's backend tells none
const TTL: Record<Vendor, number> = {
  "claude-api" : 3600e3,
  "openai-api" : 1800e3,
  "openai-sub" : 1800e3,
  "claude-sub" : 3600e3,
};

const PREFIXES = new Map<string, Warm>();

// the view ends Claude calls marked, with when their cache entry expires
const VIEWS = new Map<string, number>();

// how many blocks back from a mark Anthropic looks for a cached prefix
const REACH = 20;

const UNLED: Flight = { begun: () => {}, end: () => {} };

// what this process changed in VIEWS since it was given them, if it keeps
// track (a holder's)
const MOVED: { on: boolean; views: Map<string, number> } = { on: false, views: new Map() };

export namespace Prefix {

  function prefix_keys(ask: Ask): string[] {
    const last = ask.blocks.slice(0, -1).findLastIndex((b) => b.mark);
    // OpenAI caches per session (OpenAI.session)
    const head = [ask.vendor, ask.model, ask.effort, ask.speed, OpenAI.system(ask), ask.searches > 0, ask.vendor.startsWith("openai") ? OpenAI.sharer(ask) : null, ...(ask.vendor === "claude-sub" && ask.account ? [ask.account] : [])];
    let key = Bun.hash(JSON.stringify(head));
    return ask.blocks.slice(0, last + 1).map((b) => String((key = Bun.hash(b.text, key))));
  }

  // the view's mark moved back to REACH - 1 blocks past the last view end a
  // call marked, when it's further: the call reads that one's cache and
  // writes up to its mark, and a later call reaches the rest
  export function view_blocks(ask: Ask): Block[] {
    const keys = prefix_keys(ask);
    const now = Date.now();
    for (const [key, until] of VIEWS) {
      if (until <= now) {
        VIEWS.delete(key);
      }
    }
    const last = keys.length - 1;
    const back = keys.findLastIndex((key) => VIEWS.has(key));
    const mark = back < 0 ? last : Math.min(last, back + REACH - 1);
    if (mark >= 0) {
      VIEWS.set(keys[mark], now + TTL[ask.vendor]);
      if (MOVED.on) {
        MOVED.views.set(keys[mark], now + TTL[ask.vendor]);
      }
    }
    return mark === last ? ask.blocks : ask.blocks.map((b, k) => (k === mark || k === last ? { ...b, mark: k === mark } : b));
  }

  export async function single_flight(ask: Ask): Promise<Flight> {
    const keys = prefix_keys(ask);
    const ttl = TTL[ask.vendor];
    const far = ask.vendor.startsWith("claude") ? keys.length - REACH - 1 : -1;
    for (;;) {
      const now = Date.now();
      const k = keys.findLastIndex((key, i) => i > far && warm_or_writing(key, now));
      const got = k < 0 ? null : PREFIXES.get(keys[k]) ?? null;
      if (got !== null && got.writing !== null) {
        await got.writing;
        continue;
      }
      if (got !== null) {
        rewarm(keys[k], got, now + ttl);
      }
      return k === keys.length - 1 ? UNLED : lead_flight(keys[keys.length - 1], ttl, now);
    }
  }

  function warm_or_writing(key: string, now: number): boolean {
    const got = PREFIXES.get(key);
    return got !== undefined && (got.writing !== null || got.warm_until > now);
  }

  function rewarm(key: string, prefix: Warm, until: number): void {
    prefix.warm_until = until;
    PREFIXES.delete(key);
    PREFIXES.set(key, prefix);
  }

  function drop_cold(now: number): void {
    for (const [k, c] of PREFIXES) {
      if (c.writing !== null || c.warm_until >= now) {
        break;
      }
      PREFIXES.delete(k);
    }
  }

  function lead_flight(key: string, ttl: number, now: number): Flight {
    drop_cold(now);
    let written = () => {};
    const own: Warm = { warm_until: 0, writing: new Promise((ok) => (written = ok)) };
    PREFIXES.set(key, own);
    const begun = () => {
      if (own.writing !== null) {
        own.writing = null;
        own.warm_until = now + ttl;
        written();
      }
    };
    const end = () => {
      if (own.writing !== null) {
        PREFIXES.delete(key);
        own.writing = null;
        written();
      }
    };
    return { begun, end };
  }


  export function views(): Shared["views"] {
    return [...VIEWS];
  }

  export function share(views: Shared["views"], track: boolean): void {
    for (const [key, until] of views) {
      VIEWS.set(key, Math.max(until, VIEWS.get(key) ?? 0));
    }
    MOVED.on ||= track;
  }

  export function changed(): Shared["views"] {
    return [...MOVED.views];
  }

}
