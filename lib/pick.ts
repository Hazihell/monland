import { get } from "./json.ts";

export type Pick = {
  vendor   : Vendor;
  model    : string;
  effort   : string;
  speed    : string;
  profile? : string;
};

export type Move = "model" | "effort" | "speed";

// efforts: its own levels, as its vendor names them, in its order; effort:
// the one its vendor uses when a request names none
type Model = { label: string; id: string; speeds: string[]; efforts: string[]; effort: string; window: number };

export type Offer = { vendors: Vendor[]; models: string[]; profiles?: Record<string, Fall[]> };

export type Fall = { vendor: Vendor; model: Model; effort?: string; speed?: string };

export const VENDORS: Vendor[] = ["claude-api", "openai-api", "openai-sub", "claude-sub"];

// the windows: Claude's 1M, its models' default (Claude Code's docs:
// Opus 4.7+, Sonnet 5+, Haiku 5.5 need no [1m]), at the API and on a
// plan alike; OpenAI's as Codex's models list has them for a ChatGPT
// plan (context_window; a request can't ask for more), the API's for
// gpt-6.2 from OpenAI's models pages (1.05M, 922K of it input), the
// others' taken as the plan's
// the efforts: the vendors' models lists (Anthropic's capabilities.effort,
// Claude Code's supportedEffortLevels, Codex's supported_reasoning_levels)
// and what a request at each level is answered; defaults by their docs
// each vendor's models from large to small, as the picker shows them
const CLAUDE = ["low", "medium", "high", "xhigh", "max"];
// fast mode: Opus 5.6 has it only on Google Cloud, not at Anthropic's API
const FABLE    : Model = { label: "fable-5.2",  id: "claude-fable-5-2",  speeds: ["slow"], efforts: CLAUDE, effort: "high", window: 1e6 };
const OPUS     : Model = { label: "opus-5.6",   id: "claude-opus-5-6",   speeds: ["slow"], efforts: CLAUDE, effort: "medium", window: 1e6 };
const OPUS_55  : Model = { label: "opus-5.5",   id: "claude-opus-5-5",   speeds: ["slow", "fast"], efforts: CLAUDE, effort: "medium", window: 1e6 };
const SONNET   : Model = { label: "sonnet-5.6", id: "claude-sonnet-5-6", speeds: ["slow"], efforts: CLAUDE, effort: "medium", window: 1e6 };
const SONNET_55: Model = { label: "sonnet-5.5", id: "claude-sonnet-5-5", speeds: ["slow"], efforts: CLAUDE, effort: "high", window: 1e6 };
const HAIKU    : Model = { label: "haiku-5.5",  id: "claude-haiku-5-5",  speeds: ["slow"], efforts: CLAUDE, effort: "medium", window: 1e6 };
const GPT  = ["low", "medium", "high", "xhigh", "max"];
const NONE = ["none", ...GPT];
const OPENAI: Model[] = [
  { label: "gpt-6.2-astra", id: "gpt-6.2-astra", speeds: ["slow", "fast", "ultrafast"], efforts: GPT, effort: "medium", window: 1.05e6 },
  { label: "gpt-6.2-sol",   id: "gpt-6.2-sol",   speeds: ["slow", "fast", "ultrafast"], efforts: GPT, effort: "medium", window: 1.05e6 },
  { label: "gpt-6.1-terra", id: "gpt-6.1-terra", speeds: ["slow", "fast"], efforts: NONE, effort: "medium", window: 500e3 },
  { label: "gpt-6-luna",    id: "gpt-6-luna",    speeds: ["slow", "fast"], efforts: NONE, effort: "medium", window: 272e3 },
];

// a ChatGPT plan's (core/model/chatgpt.ts): fast is its priority tier, no ultrafast
const PLAN_WINDOWS: Record<string, number> = { "gpt-6.2-astra": 272e3, "gpt-6.2-sol": 500e3 };
const PLAN: Model[] = OPENAI.map((m) => ({ ...m, speeds: m.speeds.filter((s) => s !== "ultrafast"), window: PLAN_WINDOWS[m.label] ?? m.window }));

const MODELS: Record<Vendor, Model[]> = {
  "claude-api": [FABLE, OPUS, OPUS_55, SONNET, SONNET_55, HAIKU],
  "openai-api": OPENAI,
  "openai-sub": PLAN,
  "claude-sub": [FABLE, OPUS, { ...OPUS_55, speeds: ["slow"] }, SONNET, SONNET_55, HAIKU],
};

const SPEEDS = ["slow", "fast", "ultrafast"];

export const LABELS = [...new Set(Object.values(MODELS).flat().map((m) => m.label))];

export namespace Pick {

  export function model(vendor: Vendor, label: string): Model | undefined {
    return MODELS[vendor].find((m) => m.label === label);
  }

  export function on(pick: Pick, vendor: Vendor, model: Model): Pick {
    const below = SPEEDS.slice(0, SPEEDS.indexOf(pick.speed) + 1);
    const speed = below.filter((s) => model.speeds.includes(s)).pop() ?? "slow";
    const effort = offers(model, pick.effort) ? pick.effort : model.effort;
    return { ...pick, vendor, model: model.label, effort, speed };
  }

  // a model without effort control has none: its effort is ""
  export function offers(model: Model, effort: string): boolean {
    return model.efforts.length === 0 ? effort === "" : model.efforts.includes(effort);
  }

  export function no_effort(model: Model, effort: string): string {
    return model.label + " has no effort " + effort + (model.efforts.length === 0 ? ", nor any other" : "; one of " + model.efforts.join(", "));
  }

  export function models(vendors: Vendor[], labels: string[]): Array<[Vendor, Model]> {
    return vendors.flatMap((v) => MODELS[v].filter((m) => labels.includes(m.label)).map((m): [Vendor, Model] => [v, m]));
  }

  export function options(pick: Pick, move: Move, offer: Offer): Array<[string, Pick]> {
    const found = model(pick.vendor, pick.model);
    const { profile: _, ...plain } = pick;
    const all = models(offer.vendors, offer.models).map(([v, m]): [string, Pick] => [m.label, on(plain, v, m)]);
    const profiles = Object.keys(offer.profiles ?? {}).flatMap((name): [string, Pick][] => {
      const on = profile(name, offer, pick.effort, pick.speed);
      return on === null ? [] : [[name, on]];
    });
    switch (move) {
      case "model": {
        return [...profiles, ...all];
      }
      case "effort": {
        return (found?.efforts ?? []).map((effort) => [effort, { ...pick, effort }]);
      }
      case "speed": {
        return (found?.speeds ?? []).map((speed) => [speed, { ...pick, speed }]);
      }
    }
  }

  function matched(pick: Pick, move: Move, offer: Offer, to: string): Pick | null {
    const list = options(pick, move, offer);
    const mine = ([, p]: [string, Pick]) => p.profile === undefined && p.vendor === pick.vendor;
    const same = list.filter(([part, p]) => part === to || (p.profile === undefined && p.vendor + ":" + part === to));
    const like = list.filter(([part]) => part.toLowerCase().includes(to.toLowerCase()));
    const one  = like.length === 1 ? like[0] : like.filter(mine).length === 1 ? like.find(mine) : undefined;
    const hit  = same.find(mine) ?? same[0] ?? one;
    return hit === undefined ? null : hit[1];
  }

  // a pick with one part moved, as /model, /effort and /fast ask, or why not
  export function moved(from: Pick, move: Move, offer: Offer, to: string): Pick | string {
    if (move === "speed" && options(from, "speed", offer).length === 1) {
      return from.model + " has no fast.";
    }
    if (move === "effort" && options(from, "effort", offer).length === 0) {
      return from.model + " has no effort to set.";
    }
    return matched(from, move, offer, to) ?? "No " + move + " " + to + (move === "effort" ? " on " + from.model : "") + "; one of: " + parts(from, move, offer).join(", ") + ".";
  }

  export function parts(pick: Pick, move: Move, offer: Offer): string[] {
    return [...new Set(options(pick, move, offer).map(([part]) => part))];
  }

  export function to_model(pick: Pick, label: string, vendors: Vendor[], { models: offered }: Offer): Pick | null {
    const all = models(vendors, offered).filter(([, m]) => m.label === label);
    const hit = all.find(([v]) => v === pick.vendor) ?? all[0];
    return hit === undefined ? null : on(pick, hit[0], hit[1]);
  }

  export function twin(vendor: Vendor, label: string, vendors: Vendor[]): boolean {
    return vendors.some((v) => v !== vendor && model(v, label) !== undefined);
  }

  export function label(pick: { vendor: string; model: string; effort: string; speed: string }): string {
    return [pick.vendor, pick.model, pick.effort, pick.speed].join(":");
  }

  export function ask(pick: Pick): Pick {
    const found = model(pick.vendor, pick.model);
    return { ...pick, model: found?.id ?? pick.model };
  }

  export function named(run: Pick): Pick {
    const model = MODELS[run.vendor].find((m) => m.id === run.model);
    return { ...run, model: model?.label ?? run.model };
  }

  export function falls(run: Pick, falls: Fall[]): Pick[] {
    const own = { vendor: run.vendor, model: run.model, effort: run.effort, speed: run.speed };
    const list = falls.map((f) => {
      const picked = on(own, f.vendor, f.model);
      return ask({ ...picked, effort: f.effort ?? picked.effort, speed: f.speed ?? picked.speed });
    });
    return [own, ...list].filter((p, k, all) => all.findIndex((q) => q.vendor === p.vendor && q.model === p.model) === k);
  }

  export function profile(name: string, offer: Offer, effort: string, speed: string): Pick | null {
    const fall = first(name, offer);
    if (fall === undefined) {
      return null;
    }
    const picked = on({ vendor: fall.vendor, model: fall.model.label, effort, speed }, fall.vendor, fall.model);
    return { ...picked, effort: fall.effort ?? picked.effort, speed: fall.speed ?? picked.speed, profile: name };
  }

  export function read(x: unknown, offer: Offer): Pick | null {
    const [profile_name, effort, speed, label] = [get(x, "profile"), get(x, "effort"), get(x, "speed"), get(x, "model")];
    if (profile_name !== undefined) {
      const fall = typeof profile_name === "string" ? first(profile_name, offer) : undefined;
      return typeof profile_name === "string" && fall !== undefined && typeof effort === "string" && offers(fall.model, effort) ? profile(profile_name, offer, effort, String(speed)) : null;
    }
    const vendor = offer.vendors.find((v) => v === get(x, "vendor"));
    if (vendor === undefined || typeof label !== "string" || !offer.models.includes(label)) {
      return null;
    }
    const found = model(vendor, label);
    if (found === undefined || typeof effort !== "string" || !offers(found, effort) || typeof speed !== "string" || !found.speeds.includes(speed)) {
      return null;
    }
    return { vendor, model: label, effort, speed };
  }

  export function window(pick: Pick, offer: Offer): number {
    const falls = pick.profile === undefined ? [] : offer.profiles?.[pick.profile] ?? [];
    const models = [model(pick.vendor, pick.model), ...falls.map((f) => f.model)];
    return Math.min(...models.map((m) => m?.window ?? 272e3));
  }

  function first(profile: string, offer: Offer): Fall | undefined {
    const profiles = offer.profiles ?? {};
    return Object.hasOwn(profiles, profile) ? profiles[profile][0] : undefined;
  }

  // the offered model a pick names
  function named_model(x: unknown, offer: Offer): Model | undefined {
    const [profile, label] = [get(x, "profile"), get(x, "model")];
    const vendor = offer.vendors.find((v) => v === get(x, "vendor"));
    if (profile !== undefined) {
      return typeof profile === "string" ? first(profile, offer)?.model : undefined;
    }
    return vendor === undefined || typeof label !== "string" || !offer.models.includes(label) ? undefined : model(vendor, label);
  }

  // why read refuses a pick, when for its effort
  export function refused(x: unknown, offer: Offer): string | null {
    const model = named_model(x, offer);
    const effort = get(x, "effort");
    return model !== undefined && typeof effort === "string" && !offers(model, effort) ? no_effort(model, effort) : null;
  }

  // one saved by an older Monhive at an effort its model doesn't have loads at
  // the model's default
  export function load(saved: object | null, offer: Offer, def: Pick): Pick {
    const x = saved ?? def;
    const model = named_model(x, offer);
    return read(x, offer) ?? (model === undefined ? null : read({ ...x, effort: model.effort }, offer)) ?? def;
  }

}

export type Vendor = "claude-api" | "openai-api" | "openai-sub" | "claude-sub";
