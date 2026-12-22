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

type Saved = Omit<SentPick, "vendor"> & { vendor: string };

export type Run = Rank & { profile?: string; falls: Rank[] };

type Fields = { vendor: string; model?: string; effort?: string; speed?: string };

export type Move = "model" | "effort" | "speed";

// null: its vendor doesn't tell
export type Model = { label: string; name: string; id: string; speeds: string[] | null; efforts: string[] | null; effort: string | null; window: number | null };

export type Listed = { models: Model[]; latest: Record<string, string> };

export type Fall = { vendor: Vendor; model: Choice; effort?: string | null; speed?: string };

type Named = { vendor: Vendor; model: Choice };

export type Allowed = { vendors: Vendor[]; hidden: string[]; profiles: Record<string, Fall[]> };

export type Offer = Allowed & { listed: Partial<Record<Vendor, Listed>> };

type Lists = { listed: Offer["listed"] };

export type Shown = Lists & { hidden: string[] };

export const VENDORS: Vendor[] = ["claude-api", "openai-api", "openai-sub", "claude-sub"];

const SLOW = "slow";

const SPEEDS = [SLOW, "fast", "ultrafast"];

const LATEST = "latest-";

const UNSET = "default";

const DATE = /-\d{8}$/;

function level(effort: string | undefined): string | null {
  return !effort || effort.toLowerCase() === UNSET ? null : effort;
}

export function is_vendor(x: unknown): x is Vendor {
  return VENDORS.some((v) => v === x);
}

export namespace Pick {

  export function found({ vendor, model }: Named, { listed }: Lists): Model | undefined {
    const { models, latest } = listed[vendor] ?? { models: [], latest: {} };
    return model.$ === "latest" ? at(latest[model.family], models) : at(model.label, models) ?? at(latest[model.label], models);
  }

  export function at(label: string | undefined, models: Model[]): Model | undefined {
    const [earliest] = models.filter((m) => undated(m.label) === label).sort((a, b) => a.label.localeCompare(b.label));
    return models.find((m) => m.label === label) ?? earliest;
  }

  function undated(label: string): string {
    return label.replace(DATE, "");
  }

  export function said(pick: Named, offer: Lists): string {
    const label = full(pick, offer);
    const alike = offer.listed[pick.vendor]?.models.map((m) => m.label).filter((x) => undated(x) === undated(label)) ?? [];
    return alike.length === 1 && alike[0] === label ? undated(label) : label;
  }

  export function full(pick: Named, { listed }: Lists): string {
    const row = pick.model.$ === "exact" ? at(pick.model.label, listed[pick.vendor]?.models ?? []) : undefined;
    return row?.label ?? name(pick);
  }

  export function key(pick: Named, offer: Lists): string {
    return text({ vendor: pick.vendor, model: full(pick, offer) });
  }

  function is_hidden(row: Model, { models }: Listed, hidden: string[]): boolean {
    return hidden.some((label) => at(label, models) === row);
  }

  export function unlisted(pick: Named, offer: Lists): boolean {
    return offer.listed[pick.vendor] !== undefined && found(pick, offer) === undefined;
  }

  export function note(pick: Named, offer: Shown): string | null {
    const [list, row] = [offer.listed[pick.vendor], found(pick, offer)];
    return list === undefined ? null : row === undefined ? "not listed now" : is_hidden(row, list, offer.hidden) ? "hidden" : null;
  }

  export function title(pick: Named, offer: Lists): string {
    if (pick.model.$ === "exact") {
      return said(pick, offer);
    }
    const { family } = pick.model;
    const named = family.charAt(0).toUpperCase() + family.slice(1);
    const row = found(pick, offer);
    if (row === undefined) {
      return named + ", latest";
    }
    const now = row.name === row.label ? said({ vendor: pick.vendor, model: exact(row) }, offer) : row.name;
    const at = now.toLowerCase().indexOf(family.toLowerCase());
    const version = at < 0 ? "" : now.slice(at + family.length).replace(/^[\s-]+/, "");
    return version === "" ? named + ": " + now : named + ", latest: " + version;
  }

  export function levels(pick: Pick, offer: Lists): { told: boolean; levels: string[] } {
    const row = found(pick, offer);
    if (row !== undefined && row.efforts !== null) {
      return { told: true, levels: row.efforts };
    }
    const twins = VENDORS.filter((v) => v !== pick.vendor && provider(v) === provider(pick.vendor));
    const model: Choice = row === undefined ? choice(name(pick)) : exact(row);
    return { told: false, levels: twins.map((vendor) => found({ vendor, model }, offer)?.efforts ?? []).find((all) => all.length > 0) ?? [] };
  }

  export function speeds(pick: Pick, offer: Lists): string[] {
    return found(pick, offer)?.speeds ?? [...new Set([SLOW, pick.speed])];
  }

  function provider(vendor: Vendor): string {
    return vendor.split("-")[0];
  }

  export function name({ model }: { model: Choice }): string {
    return model.$ === "exact" ? model.label : LATEST + model.family;
  }

  export function exact({ label }: Model): Choice {
    return { $: "exact", label };
  }

  function choice(name: string): Choice {
    return name.startsWith(LATEST) ? { $: "latest", family: name.slice(LATEST.length) } : { $: "exact", label: name };
  }

  export function fit(model: Model | undefined, { effort, speed }: { effort: string | null; speed: string }): { effort: string | null; speed: string } {
    if (model === undefined) {
      return { effort, speed };
    }
    const { speeds } = model;
    const below = SPEEDS.slice(0, SPEEDS.indexOf(speed) + 1);
    return { effort: offers(model, effort) ? effort : model.effort, speed: speeds === null ? speed : below.filter((s) => speeds.includes(s)).pop() ?? speeds[0] };
  }

  function on(pick: Pick, to: Named, offer: Lists): Pick {
    const { profile: _, ...plain } = pick;
    const same = key(to, offer) === key(pick, offer);
    return { ...plain, ...to, ...fit(found(to, offer), { effort: pick.effort, speed: same ? pick.speed : SLOW }) };
  }

  function offers(model: Model, effort: string | null): boolean {
    return effort === null || model.efforts === null || model.efforts.includes(effort);
  }

  export function effort_text(typed: string): string {
    return typed.replace(/[^\w.-]/g, "");
  }

  function no_effort(name: string, model: Model, effort: string): string {
    return name + " has no effort " + effort + (model.efforts === null || model.efforts.length === 0 ? ", nor any other" : "; one of " + model.efforts.join(", "));
  }

  export function models(vendors: Vendor[], { hidden, listed }: Shown): Array<[Vendor, Choice, Model]> {
    return vendors.flatMap((vendor) => {
      const list = listed[vendor] ?? { models: [], latest: {} };
      const shown = (row: Model) => !is_hidden(row, list, hidden);
      const families = Object.keys(list.latest).flatMap((family): Array<[Vendor, Choice, Model]> => {
        const model: Choice = { $: "latest", family };
        const row = found({ vendor, model }, { listed });
        return row === undefined || !shown(row) ? [] : [[vendor, model, row]];
      });
      return [...families, ...list.models.filter(shown).map((m): [Vendor, Choice, Model] => [vendor, exact(m), m])];
    });
  }

  export function options(pick: Pick, move: Move, offer: Offer): Array<[string, Pick]> {
    switch (move) {
      case "model": {
        const all = models(offer.vendors, offer).map(([vendor, model]): [string, Pick] => [said({ vendor, model }, offer), on(pick, { vendor, model }, offer)]);
        const profiles = Object.keys(offer.profiles).flatMap((key): [string, Pick][] => {
          const on = profile(key, offer, pick.effort, pick.profile === key ? pick.speed : SLOW);
          return on === null ? [] : [[key, on]];
        });
        return [...profiles, ...all];
      }
      case "effort": {
        const { told, levels: known } = levels(pick, offer);
        const all = told || pick.effort === null || known.includes(pick.effort) ? known : [...known, pick.effort];
        return told && known.length === 0 ? [] : [[UNSET, { ...pick, effort: null }], ...all.map((effort): [string, Pick] => [effort, { ...pick, effort }])];
      }
      case "speed": {
        return speeds(pick, offer).map((speed) => [speed, { ...pick, speed }]);
      }
    }
  }

  function matched(pick: Pick, move: Move, offer: Offer, to: string): Pick | null {
    const list = options(pick, move, offer);
    const mine = ([, p]: [string, Pick]) => p.profile === undefined && p.vendor === pick.vendor;
    const same = list.filter(([part, p]) => part === to || (move === "model" && p.profile === undefined && names(p, offer).some((x) => x === to || x === latest(to))));
    const like = list.filter(([part]) => part.toLowerCase().includes(to.toLowerCase()));
    const one  = like.length === 1 ? like[0] : like.filter(mine).length === 1 ? like.find(mine) : undefined;
    const hit  = same.find(([, p]) => p.profile !== undefined) ?? same.find(mine) ?? same[0] ?? (move === "effort" ? undefined : one);
    return hit === undefined ? untold(pick, move, offer, to) ?? one?.[1] ?? null : at_home(pick, hit[1], offer, to);
  }

  // a name only its vendor's twin lists (claude-api's, on claude-sub) is its
  // own vendor's too while that one has no list, so no plan's chat moves to
  // a paid key unasked
  function at_home(from: Pick, hit: Pick, offer: Offer, to: string): Pick {
    const twin = hit.profile === undefined && provider(hit.vendor) === provider(from.vendor) && offer.listed[from.vendor] === undefined && !to.startsWith(hit.vendor + ":");
    return twin ? { ...hit, vendor: from.vendor } : hit;
  }

  function names(pick: Named, offer: Lists): string[] {
    const short = undated(name(pick));
    const same = found({ vendor: pick.vendor, model: choice(short) }, offer) === found(pick, offer);
    return [name(pick), ...(same ? [short] : [])].flatMap((name) => [name, text({ vendor: pick.vendor, model: name })]);
  }

  function latest(name: string): string {
    return name.replace(/([^:]*)$/, LATEST + "$1");
  }

  export function moved(from: Pick, move: Move, offer: Offer, to: string): Pick | string {
    if (move === "speed" && options(from, "speed", offer).length === 1) {
      return said(from, offer) + " has no fast.";
    }
    if (move === "effort" && options(from, "effort", offer).length === 0) {
      return said(from, offer) + " has no effort to set.";
    }
    if (move === "effort" && to !== "" && level(to) === null) {
      return { ...from, effort: null };
    }
    return matched(from, move, offer, to) ?? "No " + move + " " + to + (move === "effort" ? " on " + said(from, offer) : "") + "; one of: " + parts(from, move, offer).join(", ") + ".";
  }

  function untold(from: Pick, move: Move, offer: Offer, to: string): Pick | null {
    if (!/^[\w.:-]+$/.test(to)) {
      return null;
    }
    if (move === "effort") {
      return !levels(from, offer).told && !to.includes(":") ? { ...from, effort: to } : null;
    }
    const { vendor, model, effort } = fields(to);
    const at = is_vendor(vendor) ? { vendor, name: model } : { vendor: from.vendor, name: vendor };
    return move === "model" && at.name && (is_vendor(vendor) ? effort : model) === undefined && offer.vendors.includes(at.vendor) && offer.listed[at.vendor] === undefined ? on(from, { vendor: at.vendor, model: choice(at.name) }, offer) : null;
  }

  export function parts(pick: Pick, move: Move, offer: Offer): string[] {
    return [...new Set(options(pick, move, offer).map(([part]) => part))];
  }

  export function to_model(pick: Pick, to: string, offer: Offer): Pick | null {
    const all = models(offer.vendors, offer).map(([vendor, model]) => ({ vendor, model })).filter((hit) => names(hit, offer).some((x) => x === to || x === latest(to))).map((hit) => on(pick, hit, offer));
    const hit = all.find((p) => p.vendor === pick.vendor) ?? all.at(0);
    return hit === undefined ? untold(pick, "model", offer, to) : at_home(pick, hit, offer, to);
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

  export function parse(what: string, text: string, allowed: Allowed): Pick | string {
    const { more, ...given } = fields(text);
    return profile(text, { ...allowed, listed: {} }, null, SLOW) ?? (more ? null : pick_of(given, allowed)) ?? what + " is no vendor:model:effort:speed or profile offered here: " + text;
  }

  export function parse_fall(what: string, text: string, vendors: Vendor[]): Fall | string {
    const { more, vendor, model, effort, speed } = fields(text);
    if (more || !is_vendor(vendor) || !vendors.includes(vendor) || !model || (speed !== undefined && !SPEEDS.includes(speed))) {
      return what + " has no vendor:model[:effort[:speed]] offered here: " + text;
    }
    return { vendor, model: choice(model), effort: effort ? level(effort) : undefined, speed };
  }

  export function refused(pick: Fall, offer: Offer, was: Fall[]): string | null {
    if (offer.listed[pick.vendor] === undefined) {
      return null;
    }
    const same = was.filter((x) => key(x, offer) === key(pick, offer));
    const kept = same.length > 0;
    const hit = kept ? found(pick, offer) : models([pick.vendor], offer).find(([vendor, model]) => key({ vendor, model }, offer) === key(pick, offer))?.[2];
    if (hit === undefined && kept) {
      return null;
    }
    return hit === undefined ? "No model " + name(pick) + " on " + pick.vendor + "; one of: " + offered([pick.vendor], offer).join(", ") : misfit(said(pick, offer), pick, { ...hit, speeds: hit.speeds ?? [...new Set([SLOW, ...same.flatMap((x) => x.speed ?? [])])] });
  }

  export function offered(vendors: Vendor[], offer: Shown): string[] {
    return models(vendors, offer).map(([vendor, model]) => said({ vendor, model }, offer));
  }

  function misfit(name: string, pick: Fall, row: Model & { speeds: string[] }): string | null {
    if (pick.effort && !offers(row, pick.effort)) {
      return no_effort(name, row, pick.effort);
    }
    return pick.speed === undefined || row.speeds.includes(pick.speed) ? null : name + " has no speed " + pick.speed + "; one of " + row.speeds.join(", ");
  }

  export function mend(given: Required<Fields>, offer: Shown, profiles: string[]): string {
    const { vendor, model, effort, speed } = given;
    if (vendor === "" || profiles.includes(vendor)) {
      return vendor;
    }
    if (!is_vendor(vendor)) {
      return text(given);
    }
    const all = models([vendor], offer);
    const wanted = key({ vendor, model: choice(model) }, offer);
    const hit = all.find(([vendor, model]) => key({ vendor, model }, offer) === wanted) ?? all.at(0);
    if (hit === undefined) {
      return text({ vendor, model: LATEST + "default", effort: "", speed: SLOW });
    }
    const fitted = fit(hit[2], { effort: effort || null, speed: hit[2].speeds === null ? SLOW : speed });
    return text({ vendor, model: name({ model: hit[1] }), effort: fitted.effort ?? "", speed: fitted.speed });
  }

  export function sent(pick: Pick): SentPick {
    const { vendor, effort, speed, profile } = pick;
    return { vendor, model: name(pick), effort: effort ?? "", speed, ...(profile === undefined ? {} : { profile }) };
  }

  export function of(sent: SentPick): Pick {
    return { ...sent, model: choice(sent.model), effort: level(sent.effort) };
  }

  function profile(key: string, offer: Offer, effort: string | null, speed: string): Pick | null {
    const fall = Object.hasOwn(offer.profiles, key) ? offer.profiles[key][0] : undefined;
    return fall === undefined ? null : { vendor: fall.vendor, model: fall.model, ...fit(found(fall, offer), { effort: fall.effort === undefined ? effort : fall.effort, speed: fall.speed ?? speed }), profile: key };
  }

  export function read(x: SentPick, offer: Offer, now: Pick): Pick | string {
    const pick = kept(x, offer);
    if (pick === null) {
      return "No pick " + JSON.stringify(x);
    }
    return (pick.profile === undefined ? refused(pick, offer, [now]) : null) ?? pick;
  }

  function pick_of({ vendor, model, effort, speed }: Fields, { vendors }: Allowed): Pick | null {
    return !is_vendor(vendor) || !vendors.includes(vendor) || !model || effort === undefined || speed === undefined || !SPEEDS.includes(speed) ? null : { vendor, model: choice(model), effort: level(effort), speed };
  }

  function kept(x: Saved, offer: Offer): Pick | null {
    return x.profile === undefined ? pick_of(x, offer) : profile(x.profile, offer, x.effort || null, x.speed);
  }

  export function load(saved: Saved | null, offer: Offer, def: Pick): Pick {
    return (saved === null ? null : kept(saved, offer)) ?? def;
  }

}

export type Vendor = "claude-api" | "openai-api" | "openai-sub" | "claude-sub";
