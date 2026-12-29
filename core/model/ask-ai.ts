import { Api } from "./api.ts";
import { ClaudeSub } from "./claude-sub.ts";
import { Limit } from "./limit.ts";
import { DeviceTools } from "../devices/devices.ts";
import { Pick, type Rank, type Run, type SentPick, type Vendor } from "../../lib/pick.ts";
import { Prefix } from "./prefix.ts";
import * as config from "../config/config.ts";
import { err_why } from "../../lib/err.ts";
import { DAY } from "../../lib/time.ts";
import type { Shared } from "../../protocol/hold.ts";
import { AGAIN, type Ask, broke, type End, type Event, type ModelCall } from "../../protocol/model.ts";

// the longest a patient call waits for a refusal to lift (a ChatGPT
// plan's limits last a week at most)
const WEEK = 7 * DAY;

type Failed = Extract<End, { ok: false }>;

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
    // its model was picked again while it waited for the connection
    let moved = false;
    let unwatch = () => {};
    let k = skip(0);
    let limits = ask.limits ?? 0;
    let reset: { until: number; vendor: Vendor } | undefined;
    const go = (): ModelCall => {
      const run = picks[k];
      const from = k > 0 ? picks[k - 1] : null;
      const why = from === null ? "" : whys[k - 1] ?? DOWN.get(down_key(from, account))?.why ?? "";
      let heard = picks.length === 1;
      const hear = (ev: Event) => {
        if (ev.$ === "Offline") {
          unwatch();
          unwatch = ev.vendor === null ? () => {} : repicked(ask, picks, () => {
            moved = true;
            call.stop();
          });
        }
        if (!heard && (ev.$ === "Delta" || (ev.$ === "Entry" && ev.kind !== "mind"))) {
          heard = true;
          on({ $: "Run", run: told(run), from: from && told(from), why });
        }
        on(ev);
      };
      const probe = picks.length > 1 && DOWN.has(down_key(run, account));
      const fallback = k < picks.length - 1;
      return start({ ...ask, ...run, account, probe, fallback, limits }, hear);
    };
    let call = go();
    const whole = (end: Failed): End => {
      const all = whys.flatMap((why, i) => (why === null ? [] : [named(picks[i]) + ": " + why]));
      const several = all.length > 1;
      const failure = end.failure.$ !== "limit" ? end.failure : { ...end.failure, ...(several ? { until: reset?.until ?? null } : {}), vendor: reset?.vendor ?? end.failure.vendor };
      return { ...end, failure, text: several ? "no model answered; " + all.join("; ") : end.text };
    };
    const pick_again = () => {
      const re = ask.repick?.();
      const now = re === undefined ? picks : falls(re);
      account = re === undefined ? account : re.account;
      if (!same(now, picks)) {
        picks = now;
        whys = picks.map(() => null);
      }
    };
    const go_on = (from: number, n: number) => {
      k = from;
      limits = n;
      nap = new AbortController();
      call = go();
    };
    const run = async (): Promise<End> => {
      for (;;) {
        const end = await call.done;
        if (halt.signal.aborted) {
          return end;
        }
        if (moved && !end.ok) {
          moved = false;
          pick_again();
          go_on(skip(0), 0);
          continue;
        }
        const means = after(end);
        const left = picks[k];
        if (picks.length > 1 && means.model !== "untold") {
          down(left, means.model === "down" ? end.text : null, account);
        }
        if (end.ok || means.next === "none") {
          return end;
        }
        whys[k] = end.text;
        const limit = end.failure.$ === "limit" ? end.failure : null;
        const next = means.next === "fallback" && end.acted !== true && k < picks.length - 1;
        if (limit !== null && limit.until !== null && limit.until < (reset?.until ?? Infinity)) {
          reset = { until: limit.until, vendor: left.vendor };
        }
        if (!next && ask.patient !== true) {
          return whole(end);
        }
        if (!next) {
          const ms = Math.min(WEEK, Math.max(AGAIN, (limit?.until ?? 0) - Date.now()));
          const why = named(left) + ": " + (limit !== null ? "usage limit" : end.why ?? end.text);
          on({ $: "Again", again: { why, until: Date.now() + ms, limit: limit !== null } });
          await nap_till_woken(ask, picks, limit === null ? null : { vendor: left.vendor, account, extra: limit.extra }, ms, AbortSignal.any([halt.signal, nap.signal]));
          if (halt.signal.aborted) {
            return whole(end);
          }
          pick_again();
          on({ $: "Again", again: null });
        }
        const from = skip(next ? k + 1 : 0);
        go_on(from, !next && picks[from] === left ? limit?.limits ?? 0 : 0);
      }
    };
    run().then(resolve, (err: unknown) => resolve(broke(err_why(err))));
    return out;
  }

  function after(end: End): { model: "up" | "down" | "untold"; next: "none" | "again" | "fallback" } {
    if (end.ok) {
      return { model: "up", next: "none" };
    }
    switch (end.failure.$) {
      case "fail": {
        return { model: "up", next: "none" };
      }
      case "lost": {
        return { model: "untold", next: "none" };
      }
      case "limit": {
        return { model: "down", next: "fallback" };
      }
      case "down": {
        return end.failure.off ? { model: "down", next: "fallback" } : { model: "up", next: "again" };
      }
      case "signed_out":
      case "error":
      case "gone": {
        return { model: "untold", next: "fallback" };
      }
    }
  }

  // output of the model's: a message it answered is no longer queued
  export function answers(ev: Event): boolean {
    return ev.$ === "Delta" || (ev.$ === "Entry" && (ev.kind === "reply" || ev.kind === "tool"));
  }

  export function falls({ vendor, model, name, effort, speed, falls }: Run): Rank[] {
    return [{ vendor, model, name, effort, speed }, ...falls].filter((r, k, all) => all.findIndex((q) => q.vendor === r.vendor && q.model === r.model) === k);
  }

  function named({ vendor, name }: Rank): string {
    return Pick.text({ vendor, model: name });
  }

  function told({ vendor, name, effort, speed }: Rank): SentPick {
    return { vendor, model: name, effort: effort ?? "", speed };
  }

  function same(a: Rank[], b: Rank[]): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  // limited: the account whose usage limit it waits on (null: none), and
  // whether it's extra usage it waits out
  async function nap_till_woken(ask: Ask, picks: Rank[], limited: { vendor: Vendor; account?: string; extra: boolean } | null, ms: number, stopped: AbortSignal): Promise<void> {
    const moved = new AbortController();
    const unwatch = repicked(ask, picks, () => moved.abort());
    try {
      const woken = AbortSignal.any([stopped, moved.signal]);
      await (limited === null ? DeviceTools.nap(ms, woken) : Limit.wait(limited, ms, woken, { extra: limited.extra }));
    } finally {
      unwatch();
    }
  }

  // calls on once ask's model is picked again (it may be already), till the
  // function it returns is called
  function repicked(ask: Ask, picks: Rank[], on: () => void): () => void {
    const reread = () => {
      if (ask.repick !== undefined && !same(falls(ask.repick()), picks)) {
        on();
      }
    };
    config.RELOADED.add(reread);
    reread();
    return () => config.RELOADED.delete(reread);
  }

  function start(ask: Ask, on: (ev: Event) => void): ModelCall {
    try {
      if (ask.vendor.startsWith("claude")) {
        ask = { ...ask, blocks: Prefix.view_blocks(ask) };
      }
      return ask.vendor === "claude-sub" ? ClaudeSub.ask(ask, on) : Api.ask(ask, on);
    } catch (err) {
      return { wake: () => {}, stop: () => {}, done: Promise.resolve(broke(err_why(err))) };
    }
  }

  function up(picks: Rank[], k: number, account?: string): number {
    while (k < picks.length - 1 && (DOWN.get(down_key(picks[k], account))?.until ?? 0) > Date.now()) {
      k += 1;
    }
    return k;
  }

  function down(run: Rank, why: string | null, account?: string): void {
    const key = down_key(run, account);
    if ((why !== null) !== DOWN.has(key)) {
      console.error(Pick.text(told(run)) + (why !== null ? ": failed; calls go on with their fallbacks" : ": answers again"));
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
  function down_key(run: Rank, account?: string): string {
    return run.vendor + ":" + run.model + (run.vendor === "claude-sub" && account ? "@" + account : "");
  }

}
