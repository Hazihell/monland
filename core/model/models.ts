import { z } from "zod";
import * as config from "../config/config.ts";
import type { ListedRow, ModelsPage } from "../../protocol/app.ts";
import type { Whose } from "../../protocol/model.ts";
import { DATA_DIR } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import { Pick, type Choice, type Listed, type Model, type Offer, type Rank, type Run, type Vendor } from "../../lib/pick.ts";
import { DAY } from "../../lib/time.ts";
import { read_json, write_whole } from "../write/write.ts";
import type { Listing } from "./listing.ts";
import { PROVIDERS } from "./providers.ts";

const MODEL: z.ZodType<Model> = z.object({ label: z.string(), id: z.string(), speeds: z.array(z.string()).min(1), efforts: z.array(z.string()).nullable(), effort: z.string().nullable(), window: z.number().nullable() });

const KEPT = z.object({ stamp: z.string(), at: z.number(), models: z.array(MODEL).min(1), latest: z.record(z.string(), z.string()) });

// windows: each model's, by vendor:id, as its latest run told it
const STORE = z.object({ accounts: z.record(z.string(), KEPT), windows: z.record(z.string(), z.number()) });

type Failed = { stamp: string | null; at: number; why: string };

const FILE = DATA_DIR + "/models.json";

const LIST_WAIT = 30e3;

const FIRST_WAIT = 10e3;

const CHECK = 60e3;

const AGAIN = 10 * 60e3;

// a window no list and no run told: small enough for any model offered
const UNTOLD = 200e3;

const LISTINGS = Object.fromEntries(Object.values(PROVIDERS).flatMap((kinds) => Object.values(kinds)).map((p) => [p.vendor, p.listing])) as Record<Vendor, Listing>;

const STATE = { kept: null as z.infer<typeof STORE> | null, changed: () => {} };

const FAILED = new Map<string, Failed>();

const READING = new Map<string, Promise<void>>();

export namespace Models {

  function store(): z.infer<typeof STORE> {
    if (STATE.kept === null) {
      try {
        STATE.kept = read_json(FILE, STORE);
      } catch (err) {
        console.error("monhive: " + err_why(err) + "; the models are listed anew");
      }
      STATE.kept ??= { accounts: {}, windows: {} };
    }
    return STATE.kept;
  }

  function save(): void {
    write_whole(FILE, JSON.stringify(store()) + "\n");
    STATE.changed();
  }

  // the lists, reread as the server starts, whenever a CLI, a sign-in or a
  // key changed, and each day; changed: told after each change to them
  export function start(changed: () => void): void {
    STATE.changed = changed;
    config.RELOADED.add(check);
    setInterval(check, CHECK).unref();
    void refresh();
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

  // null: signed out, or its CLI isn't here
  function stamp_of(vendor: Vendor, account: string): string | null {
    try {
      return LISTINGS[vendor].stamp(account);
    } catch (err) {
      FAILED.set(vendor + "/" + account, { stamp: null, at: Date.now(), why: err_why(err) });
      return null;
    }
  }

  function reread(vendor: Vendor, account: string): Promise<void> {
    const key = vendor + "/" + account;
    const reading = READING.get(key) ?? read(vendor, account).finally(() => READING.delete(key));
    READING.set(key, reading);
    return reading;
  }

  async function read(vendor: Vendor, account: string): Promise<void> {
    const key = vendor + "/" + account;
    const stamp = stamp_of(vendor, account);
    try {
      const signal = AbortSignal.timeout(LIST_WAIT);
      const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("no answer in " + LIST_WAIT / 1e3 + " s")), { once: true }));
      const { models, latest } = await Promise.race([LISTINGS[vendor].list(account, signal), late]);
      if (models.length === 0) {
        throw new Error("it listed none");
      }
      store().accounts[key] = { stamp: stamp ?? "", at: Date.now(), models, latest };
      FAILED.delete(key);
      save();
    } catch (err) {
      const why = err_why(err);
      if (FAILED.get(key)?.why !== why) {
        console.error("monhive: " + key + "'s models couldn't be listed: " + why);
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

  // the first lists under way, for what can't go on without them
  export async function first(): Promise<void> {
    const reading = [...READING].filter(([key]) => store().accounts[key] === undefined).map(([, reading]) => reading);
    await Promise.race([Promise.all(reading), Bun.sleep(FIRST_WAIT)]);
  }

  // claude: the Claude account of the mon it's offered to ("": personal)
  export function offer(claude = ""): Offer {
    return { ...config.section("models").offer, listed: listed((vendor) => [LISTINGS[vendor].account(claude)]) };
  }

  // what every account together lists, for the settings all mons share
  export function offer_all(): Offer {
    return { ...config.section("models").offer, listed: listed((vendor) => LISTINGS[vendor].accounts()) };
  }

  function listed(of: (vendor: Vendor) => string[]): Offer["listed"] {
    return Object.fromEntries(config.section("models").offer.vendors.flatMap((vendor): Array<[Vendor, Listed]> => {
      const lists = of(vendor).flatMap((account) => store().accounts[vendor + "/" + account] ?? []);
      const models = lists.flatMap((l) => l.models);
      return lists.length === 0 ? [] : [[vendor, { models: models.filter((m, k) => models.findIndex((x) => x.label === m.label) === k), latest: lists.reduceRight<Listed["latest"]>((all, { latest }) => ({ ...all, ...latest }), {}) }]];
    }));
  }

  export function page(): ModelsPage {
    const lists = accounts().map(({ vendor, account }): ListedRow => {
      const key = vendor + "/" + account;
      const { at, models, latest } = store().accounts[key] ?? { at: null, models: [], latest: {} };
      return { vendor, account, at, error: FAILED.get(key)?.why ?? null, models, latest };
    });
    return { lists, hidden: config.section("models").offer.hidden };
  }

  // a pick as it runs now on a mon's accounts: what a family stands for
  // resolved, an unlisted model as asked for
  export function run(pick: Pick, claude = ""): Run {
    const now = offer(claude);
    const falls = pick.profile === undefined ? [] : now.profiles[pick.profile] ?? [];
    return {
      ...rank(pick, now),
      ...(pick.profile === undefined ? {} : { profile: pick.profile }),
      falls: falls.map((f) => rank({ ...f, effort: f.effort ?? pick.effort, speed: f.speed ?? pick.speed }, now)),
    };
  }

  function rank(pick: { vendor: Vendor; model: Choice; effort: string | null; speed: string }, now: Offer): Rank {
    const { vendor, model } = pick;
    const hit = Pick.found(pick, now);
    const name = Pick.name(pick);
    const id = hit?.id ?? (model.$ === "exact" ? LISTINGS[vendor].id(name) : LISTINGS[vendor].alias(model.family) ?? name);
    return { vendor, model: id, name: hit?.label ?? name, ...Pick.fit(hit, pick) };
  }

  export function label(vendor: Vendor, id: string): string {
    return LISTINGS[vendor].label(id);
  }

  export function learn(vendor: Vendor, id: string, tokens: number): void {
    if (store().windows[vendor + ":" + id] !== tokens) {
      store().windows[vendor + ":" + id] = tokens;
      save();
    }
  }

  // the least window a pick may run in; guessed: that of a model nothing
  // told yet
  export function window(pick: Pick, claude = ""): { tokens: number; guessed: boolean } {
    const { falls, ...own } = run(pick, claude);
    const all = [own, ...falls].map(({ vendor, model }) => told(vendor, model, claude) ?? { tokens: UNTOLD, guessed: true });
    return all.reduce((a, b) => (b.tokens < a.tokens ? b : a));
  }

  function told(vendor: Vendor, id: string, claude: string): { tokens: number; guessed: false } | null {
    const tokens = offer(claude).listed[vendor]?.models.find((m) => m.id === id)?.window ?? store().windows[vendor + ":" + id];
    return tokens === undefined ? null : { tokens, guessed: false };
  }

  export function window_of(vendor: Vendor, id: string): number {
    return told(vendor, id, "")?.tokens ?? UNTOLD;
  }

  // why a run on a pick's models failed, and, where their vendor doesn't
  // list one, those it does, or why it lists none
  export function why(text: string, ranks: Array<{ vendor: Vendor; name: string }>, claude = ""): string {
    const now = offer(claude);
    const more = ranks.flatMap(({ vendor, name }) => {
      const failed = FAILED.get(vendor + "/" + LISTINGS[vendor].account(claude));
      if (Pick.unlisted({ vendor, model: { $: "exact", label: name } }, now)) {
        return [vendor + " doesn't list " + name + " now: pick one of " + Pick.models([vendor], now).map(([, model]) => Pick.name({ model })).join(", ")];
      }
      return now.listed[vendor] === undefined && failed !== undefined ? [vendor + "'s models couldn't be listed: " + failed.why.replace(/\.$/, "")] : [];
    });
    return more.length === 0 ? text : [text.replace(/\.$/, ""), ...more].join(". ") + ".";
  }

}
