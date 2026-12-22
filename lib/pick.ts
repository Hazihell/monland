import { get } from "./json.ts";

// effort: null, its vendor's own default
export type Pick = {
  vendor   : Vendor;
  model    : { $: "exact"; label: string };
  effort   : string | null;
  speed    : string;
  profile? : string;
};

// a pick as it is saved and sent: effort "", its vendor's own default
export type SentPick = { vendor: Vendor; model: string; effort: string; speed: string; profile?: string };

// what a call runs on: a pick's model by its vendor's id
export type Run = { vendor: Vendor; model: string; effort: string | null; speed: string; profile?: string };

// a pick's text form, vendor:model:effort:speed, field by field: a
// profile's may stop sooner
type Fields = { vendor: string; model?: string; effort?: string; speed?: string };

export type Move = "model" | "effort" | "speed";

// efforts: its own levels, as its vendor names them, in its order; effort:
// the one its vendor uses when a request names none
type Model = { label: string; id: string; speeds: string[]; efforts: string[]; effort: string | null; window: number };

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

export function is_vendor(x: unknown): x is Vendor {
  return VENDORS.some((v) => v === x);
}

export namespace Pick {

  export function model(vendor: Vendor, label: string): Model | undefined {
    return MODELS[vendor].find((m) => m.label === label);
  }

  export function found(pick: Pick): Model | undefined {
    return model(pick.vendor, name(pick));
  }

  export function name(pick: Pick): string {
    return pick.model.label;
  }

  export function on(pick: Pick, vendor: Vendor, model: Model): Pick {
    const below = SPEEDS.slice(0, SPEEDS.indexOf(pick.speed) + 1);
    const speed = below.filter((s) => model.speeds.includes(s)).pop() ?? "slow";
    const effort = offers(model, pick.effort) ? pick.effort : model.effort;
    return { ...pick, vendor, model: exact(model.label), effort, speed };
  }

  // a model without effort control takes none but its vendor's own
  export function offers(model: Model, effort: string | null): boolean {
    return effort === null ? model.efforts.length === 0 : model.efforts.includes(effort);
  }

  export function no_effort(model: Model, effort: string): string {
    return model.label + " has no effort " + effort + (model.efforts.length === 0 ? ", nor any other" : "; one of " + model.efforts.join(", "));
  }

  export function models(vendors: Vendor[], labels: string[]): Array<[Vendor, Model]> {
    return vendors.flatMap((v) => MODELS[v].filter((m) => labels.includes(m.label)).map((m): [Vendor, Model] => [v, m]));
  }

  export function options(pick: Pick, move: Move, offer: Offer): Array<[string, Pick]> {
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
        return (found(pick)?.efforts ?? []).map((effort) => [effort, { ...pick, effort }]);
      }
      case "speed": {
        return (found(pick)?.speeds ?? []).map((speed) => [speed, { ...pick, speed }]);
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
      return name(from) + " has no fast.";
    }
    if (move === "effort" && options(from, "effort", offer).length === 0) {
      return name(from) + " has no effort to set.";
    }
    return matched(from, move, offer, to) ?? "No " + move + " " + to + (move === "effort" ? " on " + name(from) : "") + "; one of: " + parts(from, move, offer).join(", ") + ".";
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

  export function text({ vendor, model, effort, speed }: Fields): string {
    return [vendor, model, effort, speed].filter((field) => field !== undefined).join(":");
  }

  export function fields(text: string): Fields & { more: boolean } {
    const [vendor, model, effort, speed, ...more] = text.split(":");
    return { vendor, model, effort, speed, more: more.length > 0 };
  }

  export function label(pick: Pick): string {
    return text(sent(pick));
  }

  // what: the setting it's of, which an error starts with
  export function parse(what: string, text: string, offer: Offer): Pick | string {
    const { more, ...given } = fields(text);
    const pick = profile(text, offer, "medium", "slow") ?? (more ? null : offered(given, offer));
    if (pick === null) {
      return what + " is no vendor:model:effort:speed or profile offered here: " + text;
    }
    return typeof pick === "string" ? what + ": " + pick : pick;
  }

  export function parse_fall(what: string, text: string, offer: Offer): Fall | string {
    const { more, vendor, model: label, effort, speed } = fields(text);
    const at = place({ vendor, model: label }, offer);
    if (at === null || more || (speed !== undefined && !at.model.speeds.includes(speed))) {
      return what + " has no vendor:model[:effort[:speed]] offered here: " + text;
    }
    if (effort !== undefined && !offers(at.model, effort || null)) {
      return what + ": " + no_effort(at.model, effort);
    }
    return { ...at, effort: effort || undefined, speed };
  }

  // a pick's text once one of its fields changed: what its vendor or model
  // doesn't have moves to one it has; one of no vendor stays as it is
  export function mend(given: Required<Fields>, models_offered: string[], profiles: string[]): string {
    const { vendor, model: label, effort, speed } = given;
    if (vendor === "" || profiles.includes(vendor)) {
      return vendor;
    }
    const m = is_vendor(vendor) ? model(vendor, label) ?? models([vendor], models_offered)[0]?.[1] : undefined;
    if (m === undefined) {
      return text(given);
    }
    return text({ vendor, model: m.label, effort: offers(m, effort || null) ? effort : m.effort ?? "", speed: m.speeds.includes(speed) ? speed : m.speeds[0] });
  }

  export function sent(pick: Pick): SentPick {
    const { vendor, effort, speed, profile } = pick;
    return { vendor, model: name(pick), effort: effort ?? "", speed, ...(profile === undefined ? {} : { profile }) };
  }

  export function of(sent: SentPick): Pick {
    return { ...sent, model: exact(sent.model), effort: sent.effort || null };
  }

  export function ask(pick: Pick): Run {
    return { ...pick, model: found(pick)?.id ?? name(pick) };
  }

  export function named(run: Run): Pick {
    const model = MODELS[run.vendor].find((m) => m.id === run.model);
    return { ...run, model: exact(model?.label ?? run.model) };
  }

  export function falls(run: Run, falls: Fall[]): Run[] {
    const own = { vendor: run.vendor, model: run.model, effort: run.effort, speed: run.speed };
    const list = falls.map((f) => {
      const picked = on(named(own), f.vendor, f.model);
      return ask({ ...picked, effort: f.effort ?? picked.effort, speed: f.speed ?? picked.speed });
    });
    return [own, ...list].filter((p, k, all) => all.findIndex((q) => q.vendor === p.vendor && q.model === p.model) === k);
  }

  function profile(name: string, offer: Offer, effort: string | null, speed: string): Pick | null {
    const fall = first(name, offer);
    if (fall === undefined) {
      return null;
    }
    const picked = on({ vendor: fall.vendor, model: exact(fall.model.label), effort, speed }, fall.vendor, fall.model);
    return { ...picked, effort: fall.effort ?? picked.effort, speed: fall.speed ?? picked.speed, profile: name };
  }

  // a saved or sent pick, if it's offered here, or why not
  export function read(x: unknown, offer: Offer): Pick | string {
    return offered(x, offer) ?? "No pick " + JSON.stringify(x);
  }

  // null: not offered; a string: offered, but not at its effort
  function offered(x: unknown, offer: Offer): Pick | string | null {
    const at = place(x, offer);
    const [effort, speed] = [get(x, "effort"), get(x, "speed")];
    if (at === null || typeof effort !== "string") {
      return null;
    }
    if (!offers(at.model, effort || null)) {
      return no_effort(at.model, effort);
    }
    if (at.profile !== undefined) {
      return profile(at.profile, offer, effort || null, String(speed));
    }
    return typeof speed === "string" && at.model.speeds.includes(speed) ? { vendor: at.vendor, model: exact(at.model.label), effort: effort || null, speed } : null;
  }

  export function window(pick: Pick, offer: Offer): number {
    const falls = pick.profile === undefined ? [] : offer.profiles?.[pick.profile] ?? [];
    const models = [found(pick), ...falls.map((f) => f.model)];
    return Math.min(...models.map((m) => m?.window ?? 272e3));
  }

  function first(profile: string, offer: Offer): Fall | undefined {
    const profiles = offer.profiles ?? {};
    return Object.hasOwn(profiles, profile) ? profiles[profile][0] : undefined;
  }

  // the vendor and model a pick names, if they're offered
  function place(x: unknown, offer: Offer): { vendor: Vendor; model: Model; profile?: string } | null {
    const [profile, vendor, label] = [get(x, "profile"), get(x, "vendor"), get(x, "model")];
    if (typeof profile === "string") {
      const fall = first(profile, offer);
      return fall === undefined ? null : { vendor: fall.vendor, model: fall.model, profile };
    }
    if (profile !== undefined || !is_vendor(vendor) || !offer.vendors.includes(vendor) || typeof label !== "string" || !offer.models.includes(label)) {
      return null;
    }
    const found = model(vendor, label);
    return found === undefined ? null : { vendor, model: found };
  }

  function exact(label: string): Pick["model"] {
    return { $: "exact", label };
  }

  // one saved by an older Monhive at an effort its model doesn't have loads at
  // the model's default
  export function load(saved: object | null, offer: Offer, def: Pick): Pick {
    const x = saved ?? sent(def);
    const at = place(x, offer);
    const tried = (y: object) => {
      const pick = offered(y, offer);
      return typeof pick === "string" ? null : pick;
    };
    return tried(x) ?? (at === null ? null : tried({ ...x, effort: at.model.effort ?? "" })) ?? def;
  }

}

export type Vendor = "claude-api" | "openai-api" | "openai-sub" | "claude-sub";
