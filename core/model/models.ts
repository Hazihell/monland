import { z } from "zod";
import * as config from "../config/config.ts";
import type { ListedRow, ModelsPage } from "../../protocol/app.ts";
import type { Whose } from "../../protocol/model.ts";
import { DATA_DIR } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import { Pick, type Choice, type Listed, type Model, type Offer, type Rank, type Run, type Vendor, VENDORS } from "../../lib/pick.ts";
import { DAY } from "../../lib/time.ts";
import { read_json, write_whole } from "../write/write.ts";
import type { Listing } from "./listing.ts";
import { PROVIDERS } from "./providers.ts";

const MODEL: z.ZodType<Model> = z.object({ label: z.string(), name: z.string(), id: z.string(), speeds: z.array(z.string()).min(1).nullable(), efforts: z.array(z.string()).nullable(), effort: z.string().nullable(), window: z.number().nullable() });

const KEPT = z.object({ stamp: z.string(), at: z.number(), models: z.array(MODEL).min(1), latest: z.record(z.string(), z.string()) });

const STORE = z.object({ accounts: z.record(z.string(), KEPT), windows: z.record(z.string(), z.number()) });

type Failed = { stamp: string | null; at: number; why: string };

const FILE = DATA_DIR + "/models.json";

const LIST_WAIT = 30e3;

const FIRST_WAIT = 10e3;

const CHECK = 60e3;

const AGAIN = 10 * 60e3;

const ASSUMED_WINDOW = 200e3;

const LISTINGS = Object.fromEntries(Object.values(PROVIDERS).flatMap((kinds) => Object.values(kinds)).map((p) => [p.vendor, p.listing])) as Record<Vendor, Listing>;

const STATE = { kept: null as z.infer<typeof STORE> | null, changed: () => {} };

const FAILED = new Map<string, Failed>();

const READING = new Map<string, { stamp: string | null; done: Promise<void> }>();

export namespace Models {

  function store(): z.infer<typeof STORE> {
    if (STATE.kept === null) {
      try {
        STATE.kept = read_json(FILE, STORE);
      } catch (err) {
        console.error("monland: " + err_why(err) + "; the models are listed anew");
      }
      STATE.kept ??= { accounts: {}, windows: {} };
    }
    return STATE.kept;
  }

  function save(): void {
    write_whole(FILE, JSON.stringify(store()) + "\n");
    summary_families();
    STATE.changed();
  }

  export function start(changed: () => void): void {
    STATE.changed = changed;
    config.RELOADED.add(check);
    setInterval(check, CHECK).unref();
    summary_families();
    void refresh();
  }

  function summary_families(): void {
    config.config_summary_families(Object.fromEntries(VENDORS.flatMap((vendor) => {
      const lists = kept(vendor, LISTINGS[vendor].accounts());
      const family = LISTINGS[vendor].light;
      return family !== null && lists.length > 0 && lists.every(({ latest }) => latest[family] !== undefined) ? [[vendor, family]] : [];
    })));
  }

  function kept(vendor: Vendor, accounts: string[]): Listed[] {
    return accounts.flatMap((account) => store().accounts[vendor + "/" + account] ?? []);
  }

  function accounts(): Array<{ vendor: Vendor; account: string }> {
    return config.section("models").offer.vendors.flatMap((vendor) => LISTINGS[vendor].accounts().map((account) => ({ vendor, account })));
  }

  function check(): void {
    for (const { vendor, account } of accounts()) {
      const stamp = stamp_of(vendor, account);
      const [kept, failed] = [store().accounts[vendor + "/" + account], FAILED.get(vendor + "/" + account)];
      const fresh = kept?.stamp === stamp && Date.now() - kept.at < DAY;
      const tried = failed?.stamp === stamp && Date.now() - failed.at < AGAIN;
      if (stamp !== null && !fresh && !tried) {
        void reread(vendor, account);
      }
    }
  }

  function stamp_of(vendor: Vendor, account: string): string | null {
    const key = vendor + "/" + account;
    try {
      const stamp = LISTINGS[vendor].stamp(account);
      if (stamp !== null && FAILED.get(key)?.stamp === null) {
        FAILED.delete(key);
      }
      return stamp;
    } catch (err) {
      FAILED.set(key, { stamp: null, at: Date.now(), why: err_why(err) });
      return null;
    }
  }

  function reread(vendor: Vendor, account: string): Promise<void> {
    const key = vendor + "/" + account;
    const stamp = stamp_of(vendor, account);
    const now = READING.get(key);
    if (now?.stamp === stamp) {
      return now.done;
    }
    const done = read(vendor, account, stamp).finally(() => {
      if (READING.get(key)?.done === done) {
        READING.delete(key);
      }
    });
    READING.set(key, { stamp, done });
    return done;
  }

  async function read(vendor: Vendor, account: string, stamp: string | null): Promise<void> {
    const key = vendor + "/" + account;
    const outdated = () => READING.get(key)?.stamp !== stamp;
    try {
      const signal = AbortSignal.timeout(LIST_WAIT);
      const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("no answer in " + LIST_WAIT / 1e3 + " s")), { once: true }));
      const { models, latest } = await Promise.race([LISTINGS[vendor].list(account, signal), late]);
      if (outdated()) {
        return;
      }
      if (models.length === 0) {
        throw new Error("it listed none");
      }
      store().accounts[key] = { stamp: stamp ?? "", at: Date.now(), models, latest };
      FAILED.delete(key);
      save();
    } catch (err) {
      if (outdated()) {
        return;
      }
      const why = err instanceof z.ZodError ? "its answer is no list of models" : err_why(err);
      if (FAILED.get(key)?.why !== why) {
        console.error("monland: " + key + "'s models couldn't be listed: " + why);
      }
      FAILED.set(key, { stamp, at: Date.now(), why });
    }
  }

  export async function refresh(): Promise<void> {
    await Promise.all(accounts().filter(({ vendor, account }) => stamp_of(vendor, account) !== null).map(({ vendor, account }) => reread(vendor, account)));
  }

  export function signed_in({ provider, account }: Whose): void {
    void reread(PROVIDERS[provider].plan.vendor, account);
  }

  // whether every one of ranks needs that sign-in
  export function all_on({ provider, account }: Whose, ranks: Array<{ vendor: Vendor }>, claude = ""): boolean {
    const { vendor } = PROVIDERS[provider].plan;
    return LISTINGS[vendor].account(claude) === account && ranks.every((rank) => rank.vendor === vendor);
  }

  export async function first(vendors: Vendor[], claude = ""): Promise<void> {
    const keys = vendors.map((vendor) => vendor + "/" + LISTINGS[vendor].account(claude)).filter((key) => store().accounts[key] === undefined);
    await Promise.race([Promise.all(keys.flatMap((key) => READING.get(key)?.done ?? [])), Bun.sleep(FIRST_WAIT)]);
  }

  export function offer(claude = ""): Offer {
    return { ...config.section("models").offer, listed: listed((vendor) => [LISTINGS[vendor].account(claude)]) };
  }

  export function offer_all(): Offer {
    return { ...config.section("models").offer, listed: listed((vendor) => LISTINGS[vendor].accounts()) };
  }

  function listed(of: (vendor: Vendor) => string[]): Offer["listed"] {
    return Object.fromEntries(config.section("models").offer.vendors.flatMap((vendor): Array<[Vendor, Listed]> => {
      const lists = kept(vendor, of(vendor));
      return lists.length === 0 ? [] : [[vendor, merged(lists)]];
    }));
  }

  function merged(lists: Listed[]): Listed {
    const models = lists.flatMap((l) => l.models);
    return { models: models.filter((m, k) => models.findIndex((x) => x.label === m.label) === k), latest: lists.reduceRight<Listed["latest"]>((all, { latest }) => ({ ...all, ...latest }), {}) };
  }

  export function page(): ModelsPage {
    const lists = accounts().map(({ vendor, account }): ListedRow => {
      const key = vendor + "/" + account;
      const { at, models, latest } = store().accounts[key] ?? { at: null, models: [], latest: {} };
      return { vendor, account, at, error: FAILED.get(key)?.why ?? null, reading: READING.has(key), models, latest };
    });
    return { lists, offer: offer_all() };
  }

  export function run(pick: Pick, claude = ""): Run {
    const now = offer(claude);
    const falls = pick.profile === undefined ? [] : now.profiles[pick.profile] ?? [];
    return {
      ...rank(pick, now),
      ...(pick.profile === undefined ? {} : { profile: pick.profile }),
      falls: falls.map((f) => rank({ ...f, effort: f.effort === undefined ? pick.effort : f.effort, speed: f.speed ?? "slow" }, now)),
    };
  }

  function rank(pick: { vendor: Vendor; model: Choice; effort: string | null; speed: string }, now: Offer): Rank {
    const { vendor, model } = pick;
    const hit = Pick.found(pick, now);
    const name = Pick.name(pick);
    const id = hit?.id ?? (model.$ === "exact" ? LISTINGS[vendor].id(name) : LISTINGS[vendor].alias(model.family) ?? name);
    return { vendor, model: id, name: hit === undefined ? name : Pick.said({ vendor, model: Pick.exact(hit) }, now), ...Pick.fit(hit, pick) };
  }

  export function label(vendor: Vendor, id: string): string {
    const list = merged(Object.entries(store().accounts).flatMap(([key, kept]) => (key.startsWith(vendor + "/") ? [kept] : [])));
    const row = list.models.find((m) => m.id === id);
    return row === undefined ? LISTINGS[vendor].label(id) : Pick.said({ vendor, model: Pick.exact(row) }, { listed: { [vendor]: list } });
  }

  export function learn(vendor: Vendor, id: string, tokens: number): void {
    if (store().windows[vendor + ":" + id] !== tokens) {
      store().windows[vendor + ":" + id] = tokens;
      save();
    }
  }

  export function window(pick: Pick, claude = ""): number | null {
    const { falls, ...own } = run(pick, claude);
    const all = [own, ...falls].map(({ vendor, model }) => window_of(vendor, model, claude));
    const least = Math.min(...all.map((tokens) => tokens ?? ASSUMED_WINDOW));
    return all.includes(least) ? least : null;
  }

  export function window_of(vendor: Vendor, id: string, claude = ""): number | null {
    return offer(claude).listed[vendor]?.models.find((m) => m.id === id)?.window ?? store().windows[vendor + ":" + id] ?? null;
  }

  export function why(text: string, ranks: Array<{ vendor: Vendor; model: string; name: string }>, claude = ""): string {
    const now = offer(claude);
    const more = ranks.filter(({ vendor, model }) => LISTINGS[vendor].refused(text, model)).flatMap(({ vendor, name }) => {
      const failed = FAILED.get(vendor + "/" + LISTINGS[vendor].account(claude));
      if (Pick.unlisted({ vendor, model: { $: "exact", label: name } }, now)) {
        return [vendor + " doesn't list " + name + " now: pick one of " + Pick.offered([vendor], now).join(", ")];
      }
      return now.listed[vendor] === undefined && failed !== undefined ? [vendor + "'s models couldn't be listed: " + failed.why.replace(/\.$/, "")] : [];
    });
    return more.length === 0 ? text : [text.replace(/\.$/, ""), ...more].join(". ") + ".";
  }

}
