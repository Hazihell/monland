import type { Vendor } from "../../lib/pick.ts";
import { AGAIN, type Ask, type Event, type Limited, TRIES } from "../../protocol/model.ts";
import { ChatGPT } from "./chatgpt.ts";
import * as config from "../config/config.ts";
import { DeviceTools } from "../devices/devices.ts";
import type { Limits } from "../../protocol/hold.ts";
import { limit_note } from "../../lib/time.ts";
import { backoff } from "../../lib/wait.ts";

// n: the limits it met in a row; reconnecting: its wait for the connection
// (Reach), whether it had to; cuts: how often it went on after a cut with
// its service in reach, and outages: after a wait for the connection
export type Limit = {
  ask    : Ask;
  on     : (ev: Event) => void;
  signal : AbortSignal;
  n      : number;
  poke   : () => void;
  cuts   : number;
  outages : number;
  reconnecting : Promise<boolean> | null;
};

export type Off = { why: string; say: string; limit: Limited };

// a vendor's account a call runs on (account: the sign-in's name, for a
// vendor with several)
type Account = { vendor: Vendor; account?: string };

// a long wait on a limit of an account (key): poke ends it; probe has the
// service asked whether the limit is gone (by default the call itself,
// woken); extra: it waits out extra usage, not a refusal, so only its
// reset or resume ends it, as asking again would bill
type LimitWait = { key: string; vendor: Vendor; poke: () => void; probe: () => void; extra: boolean };

const LONG  = 60e3;
export const LIMIT = 1800e3;

// how often an account's waits ask the service whether its limit is gone,
// one wait at a time: a refused request every 5 minutes costs nothing, and
// a limit reset early is caught within 5 minutes even when no other call
// runs
const POLL = 300e3;

// the vendors whose calls name the sign-in they run on; any other's are on
// the server's one account at it
const NAMED = new Set<Vendor>(["claude-sub"]);

const LIMITS = new Map<string, number>();

// what this process changed in LIMITS since it was given them, if it
// keeps track (a holder's; null: lifted)
const MOVED: { on: boolean; limits: Map<string, number | null> } = { on: false, limits: new Map() };

const PARKED = new Set<LimitWait>();

const USAGE: Partial<Record<Vendor, () => Promise<boolean | null>>> = { "openai-sub": () => ChatGPT.clear() };
const POLLS = new Map<string, Timer>();

// whether this process polls its waits (a holder's are the server's to)
const POLLING = { on: true };

// when an account's waits were last woken by a call within its plan, and
// last asked the service
const WOKE   = new Map<string, number>();
const PROBED = new Map<string, number>();

// what hears of each account a call ran within the plan of (a holder: to
// tell the server)
export const LIFTED = new Set<(key: string) => void>();

export namespace Limit {

  export function make(ask: Ask, on: (ev: Event) => void, signal: AbortSignal): Limit {
    return { ask, on, signal, n: ask.limits ?? 0, poke: () => {}, cuts: 0, outages: 0, reconnecting: null };
  }

  // extra: what stopped it was extra usage, not a refusal
  export async function hit(l: Limit, told: number | null, acted: boolean, why: string, extra = false): Promise<Off | null> {
    const { ms, known } = wait_for(told, l.n, l.ask.patient ? AGAIN : LIMIT);
    if (ends(l.ask, acted, ms)) {
      return off(why, told, l.ask, l.n, extra);
    }
    await park(l, ms, known, extra);
    return null;
  }

  export async function guard(l: Limit, key: string, acted: boolean): Promise<Off | null> {
    for (let until = under([key]); until !== null && !l.signal.aborted; until = under([key])) {
      const ms = until - Date.now();
      if (ends(l.ask, acted, ms)) {
        return off("usage limit", until, l.ask, l.n, true);
      }
      await park(l, ms, true, true);
    }
    return null;
  }

  export function wait_for(told: number | null, n: number, pace: number, now = Date.now()): { ms: number; known: boolean } {
    const back = backoff(n, pace);
    const left = told === null ? 0 : told - now;
    const ms = Math.min(2 ** 31 - 1, left <= 0 ? back : n < TRIES ? left : Math.max(left, back));
    return { ms, known: left > 0 && ms === left };
  }

  function ends(ask: { fallback?: boolean; repick?: unknown; no_wait?: boolean }, acted: boolean, ms: number): boolean {
    return ms >= LONG && (ask.no_wait === true || ((ask.fallback === true || ask.repick !== undefined) && !acted));
  }

  function off(why: string, until: number | null, ask: { vendor: Vendor }, n: number, extra: boolean): Off {
    const say = limit_note(ask.vendor, "resets", until);
    return { why: why + "; " + say, say, limit: { $: "limit", until, limits: n, vendor: ask.vendor, extra } };
  }

  async function park(l: Limit, ms: number, known: boolean, extra: boolean): Promise<void> {
    const wake = new AbortController();
    l.poke = () => wake.abort();
    const parked = ms >= LONG;
    const vendor = l.ask.vendor;
    if (parked) {
      l.on({ $: "Limit", limit: { until: Date.now() + ms, known, vendor, extra } });
    }
    if (!parked) {
      busy(l.on, ms);
    }
    try {
      await wait(l.ask, ms, AbortSignal.any([l.signal, wake.signal]), { extra });
    } finally {
      l.poke = () => {};
      if (parked) {
        l.on({ $: "Limit", limit: null });
      }
    }
  }

  export function busy(on: (ev: Event) => void, ms: number): void {
    on({ $: "Entry", kind: "mind", text: "The AI service is busy: asking again in " + Math.ceil(ms / 1e3) + " s.", notice: true });
  }

  // a wait of up to ms on a limit of on's account; a long one that a
  // refusal began ends as soon as a call runs within the account's plan
  // (lift) or the service says the limit is gone (poll)
  export async function wait(on: Account, ms: number, signal: AbortSignal, how: { probe?: () => void; extra?: boolean } = {}): Promise<void> {
    if (ms < LONG) {
      return DeviceTools.nap(ms, signal);
    }
    const wake = new AbortController();
    const poke = () => wake.abort();
    const me = { key: key(on), vendor: on.vendor, poke, probe: how.probe ?? poke, extra: how.extra === true };
    PARKED.add(me);
    if (!me.extra) {
      poll_soon(me.key);
    }
    try {
      await DeviceTools.nap(ms, AbortSignal.any([signal, wake.signal]));
    } finally {
      PARKED.delete(me);
      poll_off(me.key);
    }
  }

  export function key(on: Account): string {
    const named = NAMED.has(on.vendor) && on.account !== undefined && on.account !== "" && on.account !== config.PERSONAL;
    return named ? on.vendor + ":" + on.account : on.vendor;
  }

  // a call ran within the plan of key's account, as its provider tells, so
  // the waits a refusal began on it ask again: at most once every POLL, as
  // a call on one model runs while a limit of another's holds
  export function lift(key: string): void {
    LIFTED.forEach((f) => f(key));
    if (Date.now() - (WOKE.get(key) ?? -Infinity) < POLL) {
      return;
    }
    if (wake(key) > 0) {
      WOKE.set(key, Date.now());
    }
  }

  // the waits a refusal began, on key's account (any: undefined), ask
  // again: how many
  export function wake(key?: string): number {
    const woken = [...PARKED].filter((p) => !p.extra && (key === undefined || p.key === key));
    woken.forEach((p) => p.poke());
    return woken.length;
  }

  // asks the service now whether the limit key's account waits on is
  // gone, if it wasn't asked in the last minute
  export function recheck(on: Account): void {
    const limit_key = key(on);
    if (POLLING.on && Date.now() - (PROBED.get(limit_key) ?? -Infinity) >= LONG && asks(limit_key)) {
      void poll(limit_key);
    }
  }

  // this process's waits are polled by another's (a holder's, by the
  // server's)
  export function polled(): void {
    POLLING.on = false;
  }

  export function note(key: string, until: number | null): void {
    if (until !== null && until > Date.now()) {
      LIMITS.set(key, until);
    } else {
      LIMITS.delete(key);
    }
    if (MOVED.on) {
      MOVED.limits.set(key, LIMITS.get(key) ?? null);
    }
  }

  // the accounts known limited, till when, for a holder to start with
  export function shared(): Limits {
    return [...LIMITS];
  }

  // what another process knew or changed, taken in; track: this one keeps
  // track of its own changes from now on (changed)
  export function share(limits: Limits, track: boolean): void {
    for (const [key, until] of limits) {
      if (until === null) {
        LIMITS.delete(key);
      } else {
        LIMITS.set(key, until);
      }
    }
    MOVED.on ||= track;
  }

  export function changed(): Limits {
    return [...MOVED.limits];
  }

  function under(keys: string[]): number | null {
    const now = Date.now();
    const told = keys.map((k) => LIMITS.get(k) ?? 0).filter((until) => until > now);
    return told.length > 0 ? Math.max(...told) : null;
  }

  export function resume(): number {
    const woken = [...PARKED];
    woken.forEach((p) => p.poke());
    return woken.length;
  }

  function poll_soon(key: string): void {
    if (!POLLING.on || POLLS.has(key)) {
      return;
    }
    const timer = setTimeout(() => {
      POLLS.delete(key);
      void poll(key);
    }, POLL);
    timer.unref?.();
    POLLS.set(key, timer);
  }

  function poll_off(key: string): void {
    if (!asks(key)) {
      clearTimeout(POLLS.get(key));
      POLLS.delete(key);
    }
  }

  // the vendor's usage, if it tells it, else the account's longest wait a
  // refusal began probes, and goes last
  async function poll(key: string): Promise<void> {
    clearTimeout(POLLS.get(key));
    POLLS.delete(key);
    PROBED.set(key, Date.now());
    const first = [...PARKED].find((p) => p.key === key && !p.extra);
    const usage = first === undefined ? undefined : USAGE[first.vendor];
    if (first !== undefined && usage === undefined) {
      PARKED.delete(first);
      PARKED.add(first);
      first.probe();
    } else if (usage !== undefined && await usage().catch(() => null) === true) {
      wake(key);
    }
    if (asks(key)) {
      poll_soon(key);
    }
  }

  // whether a wait a refusal began is on key's account
  function asks(key: string): boolean {
    return [...PARKED].some((p) => p.key === key && !p.extra);
  }

}
