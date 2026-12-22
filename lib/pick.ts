// latest: what its vendor's family (opus, default) stands for on the
// account that runs it, as each run starts
export type Choice = { $: "exact"; label: string } | { $: "latest"; family: string };

// effort: null, its vendor's own default
export type Pick = {
  vendor   : Vendor;
  model    : Choice;
  effort   : string | null;
  speed    : string;
  profile? : string;
};

export type SentPick = { vendor: Vendor; model: string; effort: string; speed: string; profile?: string };

// model: its vendor's id; name: its label
export type Rank = { vendor: Vendor; model: string; name: string; effort: string | null; speed: string };

// a pick as saved: its vendor may be gone since
type Saved = Omit<SentPick, "vendor"> & { vendor: string };

// a pick resolved for one run; falls: what it falls back to, in order
export type Run = Rank & { profile?: string; falls: Rank[] };

type Fields = { vendor: string; model?: string; effort?: string; speed?: string };

export type Move = "model" | "effort" | "speed";

// as its vendor lists it; null: its vendor doesn't tell
export type Model = { label: string; id: string; speeds: string[]; efforts: string[] | null; effort: string | null; window: number | null };

// latest: the label each family stands for now
export type Listed = { models: Model[]; latest: Record<string, string> };

export type Fall = { vendor: Vendor; model: Choice; effort?: string; speed?: string };

export type Allowed = { vendors: Vendor[]; hidden: string[]; profiles: Record<string, Fall[]> };

// listed: by vendor, for one account; none: not listed yet
export type Offer = Allowed & { listed: Partial<Record<Vendor, Listed>> };

type Lists = { listed: Offer["listed"] };

type Shown = Lists & { hidden: string[] };

export const VENDORS: Vendor[] = ["claude-api", "openai-api", "openai-sub", "claude-sub"];

const SPEEDS = ["slow", "fast", "ultrafast"];

const LATEST = "latest-";

const UNSET = "default";

export function is_vendor(x: unknown): x is Vendor {
  return VENDORS.some((v) => v === x);
}

export namespace Pick {

  export function found({ vendor, model }: { vendor: Vendor; model: Choice }, { listed }: Lists): Model | undefined {
    const label = model.$ === "exact" ? model.label : listed[vendor]?.latest[model.family];
    return listed[vendor]?.models.find((m) => m.label === label);
  }

  export function unlisted(pick: { vendor: Vendor; model: Choice }, offer: Lists): boolean {
    return offer.listed[pick.vendor] !== undefined && found(pick, offer) === undefined;
  }

  export function name({ model }: { model: Choice }): string {
    return model.$ === "exact" ? model.label : LATEST + model.family;
  }

  function choice(name: string): Choice {
    return name.startsWith(LATEST) ? { $: "latest", family: name.slice(LATEST.length) } : { $: "exact", label: name };
  }

  // an effort and a speed as a model has them, its own where it lacks one
  export function fit(model: Model | undefined, { effort, speed }: { effort: string | null; speed: string }): { effort: string | null; speed: string } {
    if (model === undefined) {
      return { effort, speed };
    }
    const below = SPEEDS.slice(0, SPEEDS.indexOf(speed) + 1);
    return { effort: offers(model, effort) ? effort : model.effort, speed: below.filter((s) => model.speeds.includes(s)).pop() ?? model.speeds[0] };
  }

  function on(pick: Pick, vendor: Vendor, model: Choice, row: Model | undefined): Pick {
    const { profile: _, ...plain } = pick;
    return { ...plain, vendor, model, ...fit(row, pick) };
  }

  function offers(model: Model, effort: string | null): boolean {
    return effort === null || model.efforts === null || model.efforts.includes(effort);
  }

  function no_effort(name: string, model: Model, effort: string): string {
    return name + " has no effort " + effort + (model.efforts === null || model.efforts.length === 0 ? ", nor any other" : "; one of " + model.efforts.join(", "));
  }

  // what a vendor offers for a new pick: its families, then its models, none
  // hidden nor one that stands for a hidden one
  export function models(vendors: Vendor[], { hidden, listed }: Shown): Array<[Vendor, Choice, Model]> {
    return vendors.flatMap((vendor) => {
      const { models, latest } = listed[vendor] ?? { models: [], latest: {} };
      const families = Object.keys(latest).flatMap((family): Array<[Vendor, Choice, Model]> => {
        const model: Choice = { $: "latest", family };
        const row = found({ vendor, model }, { listed });
        return row === undefined || hidden.includes(row.label) ? [] : [[vendor, model, row]];
      });
      return [...families, ...models.filter((m) => !hidden.includes(m.label)).map((m): [Vendor, Choice, Model] => [vendor, { $: "exact", label: m.label }, m])];
    });
  }

  export function options(pick: Pick, move: Move, offer: Offer): Array<[string, Pick]> {
    switch (move) {
      case "model": {
        const all = models(offer.vendors, offer).map(([v, model, row]): [string, Pick] => [name({ model }), on(pick, v, model, row)]);
        const profiles = Object.keys(offer.profiles).flatMap((key): [string, Pick][] => {
          const on = profile(key, offer, pick.effort, pick.speed);
          return on === null ? [] : [[key, on]];
        });
        return [...profiles, ...all];
      }
      case "effort": {
        const levels = found(pick, offer)?.efforts ?? null;
        const all = levels ?? (pick.effort === null ? [] : [pick.effort]);
        return levels?.length === 0 ? [] : [[UNSET, { ...pick, effort: null }], ...all.map((effort): [string, Pick] => [effort, { ...pick, effort }])];
      }
      case "speed": {
        return (found(pick, offer)?.speeds ?? [pick.speed]).map((speed) => [speed, { ...pick, speed }]);
      }
    }
  }

  function matched(pick: Pick, move: Move, offer: Offer, to: string): Pick | null {
    const list = options(pick, move, offer);
    const mine = ([, p]: [string, Pick]) => p.profile === undefined && p.vendor === pick.vendor;
    const same = list.filter(([part, p]) => [part, ...(p.profile === undefined ? [p.vendor + ":" + part] : [])].some((x) => x === to || (move === "model" && x === latest(to))));
    const like = list.filter(([part]) => part.toLowerCase().includes(to.toLowerCase()));
    const one  = like.length === 1 ? like[0] : like.filter(mine).length === 1 ? like.find(mine) : undefined;
    const hit  = same.find(mine) ?? same[0] ?? one;
    return hit === undefined ? null : hit[1];
  }

  // opus as latest-opus, claude-sub:opus as claude-sub:latest-opus
  function latest(name: string): string {
    return name.replace(/([^:]*)$/, LATEST + "$1");
  }

  // a pick with one part moved, as /model, /effort and /fast ask, or why not
  export function moved(from: Pick, move: Move, offer: Offer, to: string): Pick | string {
    if (move === "speed" && options(from, "speed", offer).length === 1) {
      return name(from) + " has no fast.";
    }
    if (move === "effort" && options(from, "effort", offer).length === 0) {
      return name(from) + " has no effort to set.";
    }
    return matched(from, move, offer, to) ?? untold(from, move, offer, to) ?? "No " + move + " " + to + (move === "effort" ? " on " + name(from) : "") + "; one of: " + parts(from, move, offer).join(", ") + ".";
  }

  // what its vendor hasn't told is taken as given: a model of one not
  // listed yet, an effort of a model whose levels it doesn't tell
  function untold(from: Pick, move: Move, offer: Offer, to: string): Pick | null {
    if (!/^[\w.:-]+$/.test(to)) {
      return null;
    }
    if (move === "effort") {
      return (found(from, offer)?.efforts ?? null) === null && !to.includes(":") ? { ...from, effort: to } : null;
    }
    const { vendor, model, effort } = fields(to);
    const at = is_vendor(vendor) ? { vendor, name: model } : { vendor: from.vendor, name: vendor };
    return move === "model" && at.name && (is_vendor(vendor) ? effort : model) === undefined && offer.vendors.includes(at.vendor) && offer.listed[at.vendor] === undefined ? on(from, at.vendor, choice(at.name), undefined) : null;
  }

  export function parts(pick: Pick, move: Move, offer: Offer): string[] {
    return [...new Set(options(pick, move, offer).map(([part]) => part))];
  }

  // a pick on the model a name (opus, latest-opus or an exact one) is at
  // its own vendor, else at another; null: none has it
  export function to_model(pick: Pick, to: string, offer: Offer): Pick | null {
    const all = models(offer.vendors, offer).filter(([, model]) => [to, latest(to)].includes(name({ model })));
    const hit = all.find(([v]) => v === pick.vendor) ?? all[0];
    return hit === undefined ? untold(pick, "model", offer, to) : on(pick, hit[0], hit[1], hit[2]);
  }

  export function twin(vendor: Vendor, model: Choice, { vendors, listed }: Offer): boolean {
    return vendors.some((v) => v !== vendor && found({ vendor: v, model }, { listed }) !== undefined);
  }

  export function text({ vendor, model, effort, speed }: Fields): string {
    return [vendor, model, effort, speed].filter((field) => field !== undefined).join(":");
  }

  export function fields(text: string): Fields & { more: boolean } {
    const [vendor, model, effort, speed, ...more] = text.split(":");
    return { vendor, model, effort, speed, more: more.length > 0 };
  }

  export function vendor_model(pick: Pick): string {
    return text({ vendor: pick.vendor, model: name(pick) });
  }

  export function label(pick: Pick): string {
    return text(sent(pick));
  }

  // whether its model is offered is refused's to say
  export function parse(what: string, text: string, allowed: Allowed): Pick | string {
    const { more, ...given } = fields(text);
    return profile(text, { ...allowed, listed: {} }, null, SPEEDS[0]) ?? (more ? null : pick_of(given, allowed)) ?? what + " is no vendor:model:effort:speed or profile offered here: " + text;
  }

  export function parse_fall(what: string, text: string, vendors: Vendor[]): Fall | string {
    const { more, vendor, model, effort, speed } = fields(text);
    if (more || !is_vendor(vendor) || !vendors.includes(vendor) || !model || (speed !== undefined && !SPEEDS.includes(speed))) {
      return what + " has no vendor:model[:effort[:speed]] offered here: " + text;
    }
    return { vendor, model: choice(model), effort: effort || undefined, speed };
  }

  // why a pick can't be made anew: its model isn't listed or is hidden, or
  // lacks its effort or speed. What its vendor doesn't tell passes
  export function refused(pick: Omit<Fall, "effort"> & { effort?: string | null }, offer: Offer): string | null {
    if (offer.listed[pick.vendor] === undefined) {
      return null;
    }
    const hit = models([pick.vendor], offer).find(([, model]) => name({ model }) === name(pick))?.[2];
    return hit === undefined ? "No model " + name(pick) + " on " + pick.vendor + "; one of: " + models([pick.vendor], offer).map(([, model]) => name({ model })).join(", ") : misfit(pick, hit);
  }

  function misfit(pick: { model: Choice; effort?: string | null; speed?: string }, row: Model): string | null {
    if (pick.effort && !offers(row, pick.effort)) {
      return no_effort(name(pick), row, pick.effort);
    }
    return pick.speed === undefined || row.speeds.includes(pick.speed) ? null : name(pick) + " has no speed " + pick.speed + "; one of " + row.speeds.join(", ");
  }

  // a pick in Settings with one field changed, the others moved to what its
  // vendor and model have
  export function mend(given: Required<Fields>, offer: Shown, profiles: string[]): string {
    const { vendor, model, effort, speed } = given;
    if (vendor === "" || profiles.includes(vendor)) {
      return vendor;
    }
    const all = is_vendor(vendor) ? models([vendor], offer) : [];
    const hit = all.find(([, of]) => name({ model: of }) === model) ?? all[0];
    if (hit === undefined) {
      return text(given);
    }
    const fitted = fit(hit[2], { effort: effort || null, speed });
    return text({ vendor, model: name({ model: hit[1] }), effort: fitted.effort ?? "", speed: fitted.speed });
  }

  export function sent(pick: Pick): SentPick {
    const { vendor, effort, speed, profile } = pick;
    return { vendor, model: name(pick), effort: effort ?? "", speed, ...(profile === undefined ? {} : { profile }) };
  }

  export function of(sent: SentPick): Pick {
    return { ...sent, model: choice(sent.model), effort: sent.effort || null };
  }

  function profile(key: string, offer: Offer, effort: string | null, speed: string): Pick | null {
    const fall = Object.hasOwn(offer.profiles, key) ? offer.profiles[key][0] : undefined;
    return fall === undefined ? null : { vendor: fall.vendor, model: fall.model, ...fit(found(fall, offer), { effort: fall.effort ?? effort, speed: fall.speed ?? speed }), profile: key };
  }

  // a pick the app asks for, or why it's refused; now: the one it's made
  // from, whose model stays pickable
  export function read(x: SentPick, offer: Offer, now: Pick): Pick | string {
    const pick = kept(x, offer);
    if (pick === null) {
      return "No pick " + JSON.stringify(x);
    }
    const row = found(pick, offer);
    const same = pick.vendor === now.vendor && name(pick) === name(now);
    return (pick.profile !== undefined ? null : same ? row && misfit(pick, row) : refused(pick, offer)) ?? pick;
  }

  function pick_of({ vendor, model, effort, speed }: Fields, { vendors }: Allowed): Pick | null {
    return !is_vendor(vendor) || !vendors.includes(vendor) || !model || effort === undefined || speed === undefined || !SPEEDS.includes(speed) ? null : { vendor, model: choice(model), effort: effort || null, speed };
  }

  function kept(x: Saved, offer: Offer): Pick | null {
    return x.profile === undefined ? pick_of(x, offer) : profile(x.profile, offer, x.effort || null, x.speed);
  }

  // a saved pick, its model listed or not; def when its vendor or profile
  // is gone
  export function load(saved: Saved | null, offer: Offer, def: Pick): Pick {
    return (saved === null ? null : kept(saved, offer)) ?? def;
  }

}

export type Vendor = "claude-api" | "openai-api" | "openai-sub" | "claude-sub";
