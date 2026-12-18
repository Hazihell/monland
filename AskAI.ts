import { Agent } from "./Agent.ts";
import { ClaudeSub } from "./ClaudeSub.ts";
import { stream_lines } from "./Clip.ts";
import { Limit } from "./Limit.ts";
import { Machine } from "./Machine.ts";
import { OpenAI } from "./OpenAI.ts";
import { Pick } from "./Pick.ts";
import * as Prompts from "./Prompts.ts";
import * as config from "./Config.ts";
import { err_why } from "./Err.ts";
import { get, text_of } from "./Json.ts";
import type { Whose } from "./SignIns.ts";

export type Kind = "user" | "work" | "mind" | "reply" | "tool" | "echo" | "note";

export type Vendor = "claude-api" | "openai-api" | "openai-sub" | "claude-sub";

export type Img = { type: string; data: string };

export type Say = { text: string; imgs: Img[] };

// a message with who sent it, as the prompts name them (prompts/prompt.md)
export type Said = Say & { from: string };

export type Block = { text: string; mark: boolean };

// system: the part every agent shares, which ends a cache entry; own:
// the agent's own part after it
export type Ask = Pick & {
  system    : string;
  own?      : string;
  blocks    : Block[];
  imgs?     : Img[];
  searches  : number;
  server    : string;
  patient?  : boolean;
  yields?   : string;
  probe?    : boolean;
  fallback? : boolean;
  no_wait?  : boolean;
  repick?   : () => Pick & { account?: string };
  used?     : (tokens: number) => void;
  steer?    : Steer;
  limits?   : number;
  who?      : string;
  account?  : string;
  cached?   : (line: string, tokens: number) => void;
};

type Prefix = { warm_until: number; writing: Promise<void> | null };

export type Flight = { begun: () => void; end: () => void };

// the messages that come in while a call works, which it puts in its next
// request: pending says one waits, take logs and hands them over, taken keeps
// them for a fresh start of the call (a fallback, a new Claude Code)
export type Steer = { pending: () => boolean; take: () => Promise<Said[]>; taken: Say[] };

export type Parked = { until: number; known: boolean; vendor: Vendor; extra?: boolean };

export type Again = { why: string; until: number; limit: boolean };

// key: a held call's (Held), what the memory message it makes is known
// by, so a replay after a restart doesn't log it twice
export type Event =
  | { $: "Delta"; kind: Kind; text: string; fresh?: boolean }
  | { $: "Entry"; kind: Kind; text: string; of?: string; queued?: boolean; key?: string }
  | { $: "Start"; of: string }
  | { $: "Limit"; limit: Parked | null }
  | { $: "Again"; again: Again | null }
  | { $: "Run"; run: Pick; from: Pick | null; why: string; key?: string };

// extra: a limit stopped it for extra usage, not a refusal; sign_in: the
// account whose sign-in is off or ended
export type End = {
  ok     : boolean;
  text   : string;
  why?   : string;
  note?  : string;
  stop?  : "fail" | "lost" | "down";
  off?   : boolean;
  acted? : boolean;
  until? : number;
  long?  : boolean;
  limits?: number;
  vendor?: Vendor;
  gone?  : boolean;
  extra?  : boolean;
  sign_in?: Whose;
};

// the per-process state a call reads and changes, as a held call's holder
// is given it and gives back what it changed (null: deleted): models down
// for a while, and the view ends a Claude call marked
export type Shared = { down: Array<[string, { until: number; why: string } | null]>; views: Array<[string, number]> };

export type Try = {
  wake : () => void;
  stop : () => void;
  done : Promise<End>;
};

export type Call = Try;

export const AGAIN = 60e3;


// the longest a patient call waits for a refusal to lift (a ChatGPT
// plan's limits last a week at most)
const WEEK = 7 * 86400e3;

// how long a vendor keeps a cache entry unused, in ms, as single flight
// counts it: claude-api's and claude-sub's marks are all an hour's
// (Anthropic.ts HOUR; Claude Code's own by ClaudeSub.ts ENV); OpenAI's
// default is 30 minutes, and openai-sub's backend tells none
const TTL: Record<Vendor, number> = {
  "claude-api" : 3600e3,
  "openai-api" : 1800e3,
  "openai-sub" : 1800e3,
  "claude-sub" : 3600e3,
};

const PREFIXES = new Map<string, Prefix>();

// the view ends Claude calls marked, with when their cache entry expires
const VIEWS = new Map<string, number>();

// how many blocks back from a mark Anthropic looks for a cached prefix
const REACH = 20;

const UNLED: Flight = { begun: () => {}, end: () => {} };

const COOL = 60e3;

const DOWN = new Map<string, { until: number; why: string }>();

// what this process changed in DOWN and VIEWS since it was given them, if
// it keeps track (a holder's)
const MOVED: { on: boolean; down: Map<string, { until: number; why: string } | null>; views: Map<string, number> } = { on: false, down: new Map(), views: new Map() };

export namespace AskAI {

  export function ask(ask: Ask, on: (ev: Event) => void): Call {
    const halt = new AbortController();
    // a patient call's wait between tries, which a wake since its last
    // try began ends (or skips)
    let nap = new AbortController();
    const wake = () => {
      call.wake();
      nap.abort();
    };
    const stop = () => {
      halt.abort();
      call.stop();
    };
    const { promise, resolve } = Promise.withResolvers<End>();
    const out: Call = { wake, stop, done: promise };
    let picks = AskAI.falls(ask);
    let account = ask.account;
    let whys: (string | null)[] = picks.map(() => null);
    const skip = (from: number): number => {
      const to = AskAI.up(picks, from, account);
      for (let i = from; i < to; i++) {
        whys[i] = (DOWN.get(AskAI.down_key(picks[i], account))?.why ?? "") + " (skipped for a minute)";
      }
      return to;
    };
    let k = skip(0);
    let limits = ask.limits ?? 0;
    let reset: { until: number; vendor: Vendor } | undefined;
    const go = (): Try => {
      const run = picks[k];
      const from = k > 0 ? picks[k - 1] : null;
      const why = from === null ? "" : whys[k - 1] ?? DOWN.get(AskAI.down_key(from, account))?.why ?? "";
      let heard = picks.length === 1;
      const hear = (ev: Event) => {
        if (!heard && (ev.$ === "Delta" || (ev.$ === "Entry" && ev.kind !== "mind"))) {
          heard = true;
          on({ $: "Run", run: Pick.named(run), from: from && Pick.named(from), why });
        }
        on(ev);
      };
      const probe = picks.length > 1 && DOWN.has(AskAI.down_key(run, account));
      const fallback = k < picks.length - 1;
      return AskAI.start({ ...ask, ...run, account, probe, fallback, limits }, hear);
    };
    let call = go();
    const run = async (): Promise<End> => {
      let end = await call.done;
      for (;;) {
        const failed = !end.ok && end.stop !== "fail" && end.stop !== "lost" && !halt.signal.aborted;
        const off = failed && end.off === true;
        const unset = failed && end.stop === undefined;
        const up = !halt.signal.aborted && (end.ok || end.stop === "fail" || (end.stop === "down" && !off));
        if (picks.length > 1 && (off || up)) {
          AskAI.down(picks[k], off ? end.text : null, account);
        }
        whys[k] = failed ? end.text : null;
        const next = (off || unset) && end.acted !== true && k < picks.length - 1;
        const wait = failed && !next && ask.patient === true;
        const left = picks[k];
        const limited = wait && end.limits !== undefined;
        if (end.limits !== undefined && end.until !== undefined && end.until < (reset?.until ?? Infinity)) {
          reset = { until: end.until, vendor: left.vendor };
        }
        if (wait) {
          const ms = Math.min(WEEK, Math.max(AGAIN, (end.until ?? 0) - Date.now()));
          const why = left.vendor + ":" + Pick.named(left).model + ": " + (limited ? "usage limit" : end.why ?? end.text);
          on({ $: "Again", again: { why, until: Date.now() + ms, limit: limited } });
          await AskAI.nap_till_woken(ask, picks, limited ? { vendor: left.vendor, account, extra: end.extra } : null, ms, AbortSignal.any([halt.signal, nap.signal]));
          const re = ask.repick === undefined || halt.signal.aborted ? null : ask.repick();
          const now = re === null ? picks : AskAI.falls(re);
          account = re === null ? account : re.account;
          if (!AskAI.same(now, picks)) {
            picks = now;
            whys = picks.map(() => null);
          }
          if (!halt.signal.aborted) {
            on({ $: "Again", again: null });
          }
        }
        if (halt.signal.aborted || (!next && !wait)) {
          const all = whys.flatMap((why, i) => (why === null ? [] : [picks[i].vendor + ":" + Pick.named(picks[i]).model + ": " + why]));
          const until = end.limits === undefined ? end.until : reset?.until;
          const vendor = end.limits === undefined ? undefined : reset?.vendor ?? left.vendor;
          return failed && all.length > 1 ? { ...end, until, vendor, text: "no model answered; " + all.join("; ") } : { ...end, vendor };
        }
        k = skip(next ? k + 1 : 0);
        limits = limited && picks[k] === left ? end.limits ?? 0 : 0;
        nap = new AbortController();
        call = go();
        end = await call.done;
      }
    };
    run().then(resolve, (err: unknown) => resolve(AskAI.end(err_why(err))));
    return out;
  }

  export function labeled(said: Said, working = false): string {
    return Prompts.prompt(working ? "message-working" : "message", { from: said.from }) + (working ? "\n" : "\n\n") + said.text;
  }

  export async function steered(ask: Ask): Promise<Say | null> {
    const says = (await ask.steer?.take()) ?? [];
    if (says.length === 0) {
      return null;
    }
    const say = { text: says.map((s) => AskAI.labeled(s, true) + "\n\n" + Prompts.prompt("steer")).join("\n\n"), imgs: says.flatMap((s) => s.imgs) };
    ask.steer?.taken.push(say);
    return say;
  }

  export function taken(ask: Ask): Say[] {
    return ask.steer?.taken ?? [];
  }

  // output of the model's: a message it answered is no longer queued
  export function answers(ev: Event): boolean {
    return ev.$ === "Delta" || (ev.$ === "Entry" && (ev.kind === "reply" || ev.kind === "tool"));
  }

  export function falls(pick: Pick): Pick[] {
    return Pick.falls(pick, pick.profile === undefined ? [] : config.OFFER.profiles?.[pick.profile] ?? []);
  }

  export function same(a: Pick[], b: Pick[]): boolean {
    return a.map(Pick.label).join() === b.map(Pick.label).join();
  }

  // limited: the account whose usage limit it waits on (null: none), and
  // whether it's extra usage it waits out
  export async function nap_till_woken(ask: Ask, picks: Pick[], limited: { vendor: Vendor; account?: string; extra?: boolean } | null, ms: number, stopped: AbortSignal): Promise<void> {
    const repicked = AskAI.repicked(ask, picks);
    try {
      const woken = AbortSignal.any([stopped, repicked.signal]);
      await (limited === null ? Machine.nap(ms, woken) : Limit.wait(limited, ms, woken, { extra: limited.extra }));
    } finally {
      repicked.done();
    }
  }

  export function repicked(ask: Ask, picks: Pick[]): { signal: AbortSignal; done: () => void } {
    const moved = new AbortController();
    const reread = () => {
      if (ask.repick !== undefined && !AskAI.same(AskAI.falls(ask.repick()), picks)) {
        moved.abort();
      }
    };
    config.RELOADED.add(reread);
    return { signal: moved.signal, done: () => config.RELOADED.delete(reread) };
  }

  export function start(ask: Ask, on: (ev: Event) => void): Try {
    try {
      if (ask.vendor.startsWith("claude")) {
        ask = { ...ask, blocks: AskAI.view_blocks(ask) };
      }
      return ask.vendor === "claude-sub" ? ClaudeSub.ask(ask, on) : Agent.ask(ask, on);
    } catch (err) {
      return { wake: () => {}, stop: () => {}, done: Promise.resolve(AskAI.end(err_why(err))) };
    }
  }

  export function end(text: string): End {
    return { ok: false, text };
  }

  export function up(picks: Pick[], k: number, account?: string): number {
    while (k < picks.length - 1 && (DOWN.get(AskAI.down_key(picks[k], account))?.until ?? 0) > Date.now()) {
      k += 1;
    }
    return k;
  }

  export function down(run: Pick, why: string | null, account?: string): void {
    const key = AskAI.down_key(run, account);
    if ((why !== null) !== DOWN.has(key)) {
      console.error(Pick.label(Pick.named(run)) + (why !== null ? ": failed; calls go on with their fallbacks" : ": answers again"));
    }
    if (why !== null) {
      DOWN.set(key, { until: Date.now() + COOL, why });
    } else {
      DOWN.delete(key);
    }
    if (MOVED.on) {
      MOVED.down.set(key, DOWN.get(key) ?? null);
    }
  }

  // this process's DOWN and VIEWS, for a holder to start with
  export function shared(): Shared {
    return { down: [...DOWN], views: [...VIEWS] };
  }

  // what another process had or changed, taken in; track: this one keeps
  // track of its own changes from now on (changed)
  export function share(s: Shared, track: boolean): void {
    for (const [key, v] of s.down) {
      if (v === null) {
        DOWN.delete(key);
      } else {
        DOWN.set(key, v);
      }
    }
    for (const [key, until] of s.views) {
      VIEWS.set(key, Math.max(until, VIEWS.get(key) ?? 0));
    }
    MOVED.on ||= track;
  }

  // what this process changed since it was given its state
  export function changed(): Shared {
    return { down: [...MOVED.down], views: [...MOVED.views] };
  }

  // a claude-sub model is down for one Claude account (ClaudeSub.account)
  export function down_key(run: Pick, account?: string): string {
    return run.vendor + ":" + run.model + (run.vendor === "claude-sub" && account ? "@" + account : "");
  }

  export function prefix_keys(ask: Ask): string[] {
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
    const keys = AskAI.prefix_keys(ask);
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
    const keys = AskAI.prefix_keys(ask);
    const ttl = TTL[ask.vendor];
    const far = ask.vendor.startsWith("claude") ? keys.length - REACH - 1 : -1;
    for (;;) {
      const now = Date.now();
      const k = keys.findLastIndex((key, i) => i > far && AskAI.warm_or_writing(key, now));
      const got = k < 0 ? null : PREFIXES.get(keys[k]) ?? null;
      if (got !== null && got.writing !== null) {
        await got.writing;
        continue;
      }
      if (got !== null) {
        AskAI.rewarm(keys[k], got, now + ttl);
      }
      return k === keys.length - 1 ? UNLED : AskAI.lead_flight(keys[keys.length - 1], ttl, now);
    }
  }

  export function warm_or_writing(key: string, now: number): boolean {
    const got = PREFIXES.get(key);
    return got !== undefined && (got.writing !== null || got.warm_until > now);
  }

  export function rewarm(key: string, prefix: Prefix, until: number): void {
    prefix.warm_until = until;
    PREFIXES.delete(key);
    PREFIXES.set(key, prefix);
  }

  export function drop_cold(now: number): void {
    for (const [k, c] of PREFIXES) {
      if (c.writing !== null || c.warm_until >= now) {
        break;
      }
      PREFIXES.delete(k);
    }
  }

  export function lead_flight(key: string, ttl: number, now: number): Flight {
    AskAI.drop_cold(now);
    let written = () => {};
    const own: Prefix = { warm_until: 0, writing: new Promise((ok) => (written = ok)) };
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

  export async function* lines(stream: ReadableStream<Uint8Array>) {
    for await (const lines of stream_lines(stream)) {
      yield* lines.map((line) => line.trim()).filter((line) => line !== "");
    }
  }

  export function show(content: unknown): string {
    if (typeof content === "string") {
      return content;
    }
    return (Array.isArray(content) ? content : []).map((part: unknown) => text_of(get(part, "text"), "[" + text_of(get(part, "type"), "undefined") + "]")).join("\n");
  }

}
