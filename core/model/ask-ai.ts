import { Api } from "./api.ts";
import { ClaudeSub } from "./claude-sub.ts";
import { Limit } from "./limit.ts";
import { DeviceTools } from "../devices/devices.ts";
import { Pick, type Vendor } from "../../lib/pick.ts";
import { Prefix } from "./prefix.ts";
import * as config from "../config/config.ts";
import { err_why } from "../../lib/err.ts";
import { DAY } from "../../lib/time.ts";
import type { Shared } from "../../protocol/hold.ts";
import { AGAIN, type Ask, type End, type Event, type ModelCall } from "../../protocol/model.ts";

// the longest a patient call waits for a refusal to lift (a ChatGPT
// plan's limits last a week at most)
const WEEK = 7 * DAY;

const COOL = 60e3;

const DOWN = new Map<string, { until: number; why: string }>();

// what this process changed in DOWN since it was given it, if it keeps
// track (a holder's)
const MOVED: { on: boolean; down: Map<string, { until: number; why: string } | null> } = { on: false, down: new Map() };

export namespace AskAI {

  export function ask(ask: Ask, on: (ev: Event) => void): ModelCall {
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
    const out: ModelCall = { wake, stop, done: promise };
    let picks = falls(ask);
    let account = ask.account;
    let whys: (string | null)[] = picks.map(() => null);
    const skip = (from: number): number => {
      const to = up(picks, from, account);
      for (let i = from; i < to; i++) {
        whys[i] = (DOWN.get(down_key(picks[i], account))?.why ?? "") + " (skipped for a minute)";
      }
      return to;
    };
    let k = skip(0);
    let limits = ask.limits ?? 0;
    let reset: { until: number; vendor: Vendor } | undefined;
    const go = (): ModelCall => {
      const run = picks[k];
      const from = k > 0 ? picks[k - 1] : null;
      const why = from === null ? "" : whys[k - 1] ?? DOWN.get(down_key(from, account))?.why ?? "";
      let heard = picks.length === 1;
      const hear = (ev: Event) => {
        if (!heard && (ev.$ === "Delta" || (ev.$ === "Entry" && ev.kind !== "mind"))) {
          heard = true;
          on({ $: "Run", run: Pick.named(run), from: from && Pick.named(from), why });
        }
        on(ev);
      };
      const probe = picks.length > 1 && DOWN.has(down_key(run, account));
      const fallback = k < picks.length - 1;
      return start({ ...ask, ...run, account, probe, fallback, limits }, hear);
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
          down(picks[k], off ? end.text : null, account);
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
          await nap_till_woken(ask, picks, limited ? { vendor: left.vendor, account, extra: end.extra } : null, ms, AbortSignal.any([halt.signal, nap.signal]));
          const re = ask.repick === undefined || halt.signal.aborted ? null : ask.repick();
          const now = re === null ? picks : falls(re);
          account = re === null ? account : re.account;
          if (!same(now, picks)) {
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
    run().then(resolve, (err: unknown) => resolve({ ok: false, text: err_why(err) }));
    return out;
  }

  // output of the model's: a message it answered is no longer queued
  export function answers(ev: Event): boolean {
    return ev.$ === "Delta" || (ev.$ === "Entry" && (ev.kind === "reply" || ev.kind === "tool"));
  }

  export function falls(pick: Pick): Pick[] {
    return Pick.falls(pick, pick.profile === undefined ? [] : config.OFFER.profiles?.[pick.profile] ?? []);
  }

  function same(a: Pick[], b: Pick[]): boolean {
    return a.map(Pick.label).join() === b.map(Pick.label).join();
  }

  // limited: the account whose usage limit it waits on (null: none), and
  // whether it's extra usage it waits out
  async function nap_till_woken(ask: Ask, picks: Pick[], limited: { vendor: Vendor; account?: string; extra?: boolean } | null, ms: number, stopped: AbortSignal): Promise<void> {
    const moved = repicked(ask, picks);
    try {
      const woken = AbortSignal.any([stopped, moved.signal]);
      await (limited === null ? DeviceTools.nap(ms, woken) : Limit.wait(limited, ms, woken, { extra: limited.extra }));
    } finally {
      moved.done();
    }
  }

  function repicked(ask: Ask, picks: Pick[]): { signal: AbortSignal; done: () => void } {
    const moved = new AbortController();
    const reread = () => {
      if (ask.repick !== undefined && !same(falls(ask.repick()), picks)) {
        moved.abort();
      }
    };
    config.RELOADED.add(reread);
    return { signal: moved.signal, done: () => config.RELOADED.delete(reread) };
  }

  function start(ask: Ask, on: (ev: Event) => void): ModelCall {
    try {
      if (ask.vendor.startsWith("claude")) {
        ask = { ...ask, blocks: Prefix.view_blocks(ask) };
      }
      return ask.vendor === "claude-sub" ? ClaudeSub.ask(ask, on) : Api.ask(ask, on);
    } catch (err) {
      return { wake: () => {}, stop: () => {}, done: Promise.resolve({ ok: false, text: err_why(err) }) };
    }
  }

  function up(picks: Pick[], k: number, account?: string): number {
    while (k < picks.length - 1 && (DOWN.get(down_key(picks[k], account))?.until ?? 0) > Date.now()) {
      k += 1;
    }
    return k;
  }

  function down(run: Pick, why: string | null, account?: string): void {
    const key = down_key(run, account);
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

  // this process's DOWN and cache views, for a holder to start with
  export function shared(): Shared {
    return { down: [...DOWN], views: Prefix.views() };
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
    Prefix.share(s.views, track);
    MOVED.on ||= track;
  }

  // what this process changed since it was given its state
  export function changed(): Shared {
    return { down: [...MOVED.down], views: Prefix.changed() };
  }

  // a claude-sub model is down for one Claude account (ClaudeSub.account)
  function down_key(run: Pick, account?: string): string {
    return run.vendor + ":" + run.model + (run.vendor === "claude-sub" && account ? "@" + account : "");
  }

}
