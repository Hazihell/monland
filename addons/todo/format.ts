import { one_line, refuse } from "./line.ts";

export type When = "every" | "ask" | "never";

// says: what goes in it
export type Part = { name: string; says: string; picture: boolean };

export type Format = { id: string; name: string; use: string; mons: "all" | string[]; parts: Part[] };

// n: which of its versions, from 1; at: since when
export type Version = { n: number; at: number; format: Format };

// past: oldest first
export type Versions = { now: Version; past: Version[] };

export type Setup = { when: When; formats: Versions[] };

export type Given = { name?: string; use?: string; mons?: "all" | string[]; parts?: Part[] };

// the address of one being made
export const NEW = "new";

const NAME = 40;
const SAYS = 300;
const PARTS = 12;
const FORMATS = 30;
const VERSIONS = 30;
// a full list leaves this much of what a mon may be told
const TOLD = 5000;

const FEATURE: Format = {
  id: "feature", name: "Feature", use: "A new feature, or a big change to one", mons: "all",
  parts: [
    { name: "How it works", says: "What the user sees and does, step by step", picture: false },
    { name: "Architecture", says: "What runs where, and why", picture: true },
    { name: "Design", says: "The real screens, on a phone and on a desktop", picture: true },
  ],
};

export const FRESH: Setup = { when: "every", formats: [] };

export const is_shipped = (id: string): boolean => id === FEATURE.id;

export function records({ formats }: Setup): Versions[] {
  const feature = formats.find((f) => is_shipped(f.now.format.id)) ?? { now: { n: 1, at: 0, format: FEATURE }, past: [] };
  return [feature, ...formats.filter((f) => f !== feature)];
}

export function recorded(setup: Setup, id: string | undefined): Versions {
  const found = records(setup).find((f) => f.now.format.id === id);
  if (found === undefined) {
    throw new Error("There is no format " + (id ?? "without an id") + ": there is " + records(setup).map((f) => f.now.format.id).join(", ") + ".");
  }
  return found;
}

export function formats_of(setup: Setup, mon: string): Format[] {
  return records(setup).map((f) => f.now.format).filter((f) => f.mons === "all" || f.mons.includes(mon));
}

const same = (a: Format, b: Format): boolean => JSON.stringify([a.name, a.use, a.mons, a.parts]) === JSON.stringify([b.name, b.use, b.mons, b.parts]);

export const is_original = ({ now }: Pick<Versions, "now">): boolean => is_shipped(now.format.id) && same(now.format, FEATURE);

const alike = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function checked(setup: Setup, id: string, { name: given_name = "", use: given_use = "", mons = "all", parts: given_parts = [] }: Given): Format {
  const name = one_line(given_name);
  const use = one_line(given_use);
  const parts = given_parts.map((p) => ({ name: one_line(p.name), says: one_line(p.says), picture: p.picture }));
  refuse((name === "" || name.length > NAME) && "A format needs a name, of at most " + NAME + " characters.");
  refuse(records(setup).some(({ now: { format } }) => format.id !== id && alike(format.name, name)) && "There is a format " + name + " already.");
  refuse((use === "" || use.length > SAYS) && "A format says what it's used for, in at most " + SAYS + " characters.");
  refuse(mons.length === 0 && "A format is for all mons, or for at least one.");
  refuse((parts.length === 0 || parts.length > PARTS) && "A format has 1 to " + PARTS + " parts.");
  parts.forEach((p, k) => {
    refuse((p.name === "" || p.name.length > NAME) && "A part needs a name, of at most " + NAME + " characters.");
    refuse((p.says === "" || p.says.length > SAYS) && "The part " + p.name + " says what goes in it, in at most " + SAYS + " characters.");
    refuse(parts.slice(0, k).some((q) => alike(q.name, p.name)) && "Two parts are named " + p.name + ".");
  });
  return { id, name, use, mons: mons === "all" ? mons : [...new Set(mons)].sort(), parts };
}

function id_for(setup: Setup, name: string): string {
  const base = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "format";
  const taken = new Set([NEW, ...records(setup).map((f) => f.now.format.id)]);
  let id = base;
  for (let k = 2; taken.has(id); k++) {
    id = base + "-" + k;
  }
  return id;
}

function put(setup: Setup, was: Versions, format: Format, now: number): Setup {
  const { now: before, past } = was;
  if (same(before.format, format)) {
    return setup;
  }
  const next = { now: { n: before.n + 1, at: now, format }, past: [...past, before].slice(-VERSIONS) };
  return { ...setup, formats: setup.formats.includes(was) ? setup.formats.map((f) => (f === was ? next : f)) : [next, ...setup.formats] };
}

export function made(setup: Setup, given: Given, now: number): { setup: Setup; id: string } {
  refuse(records(setup).length >= FORMATS && "There are at most " + FORMATS + " formats.");
  const id = id_for(setup, one_line(given.name ?? ""));
  return { setup: { ...setup, formats: [...setup.formats, { now: { n: 1, at: now, format: checked(setup, id, given) }, past: [] }] }, id };
}

export function changed(setup: Setup, id: string | undefined, given: Given, now: number): Setup {
  const was = recorded(setup, id);
  const { format } = was.now;
  const { name = format.name, use = format.use, mons = format.mons, parts = format.parts } = given;
  return put(setup, was, checked(setup, format.id, { name, use, mons, parts }), now);
}

export function brought_back(setup: Setup, id: string | undefined, version: number | undefined, now: number): Setup {
  const was = recorded(setup, id);
  const { name } = was.now.format;
  refuse(version === 0 && !is_shipped(was.now.format.id) && name + " has no original: it is the user's own.");
  const to = version === 0 ? FEATURE : version === undefined ? was.past.at(-1)?.format : version_of(was, version).format;
  if (to === undefined) {
    throw new Error(name + " has no version before this one.");
  }
  return put(setup, was, checked(setup, to.id, to), now);
}

export function dropped(setup: Setup, id: string): Setup {
  refuse(is_shipped(id) && "This format comes with the addon, so it stays: you can change it.");
  const gone = recorded(setup, id);
  return { ...setup, formats: setup.formats.filter((f) => f !== gone) };
}

const RULE: { [when in Exclude<When, "never">]: string } = {
  every: "Before you build a new feature, or a big change to one, write the user a spec on an item of your todo list and wait for their yes: until then don't build it, nor have a submon build it. Fixes and small changes go on without one, and \"just build it\" from the user skips it for that one task.",
  ask: "Write the user a spec, on an item of your todo list, only when they ask for one, and wait for their yes: until then don't build it, nor have a submon build it.",
};

const WELL = " Be ambitious in it, and if another app they use does it already, look first at how. It follows the one of these formats that fits the task";

export function rule_of(setup: Setup, mon: string): string {
  const formats = formats_of(setup, mon);
  if (setup.when === "never" || formats.length === 0) {
    return "";
  }
  const all = formats.map((f) => f.id + "|" + f.use + "|" + f.parts.map((p) => p.name).join(", ")).join("\n");
  return RULE[setup.when] + WELL + (all.length > TOLD ? " (todo__formats tells what each is for): " + formats.map((f) => f.id).join(", ") : ", as id|used for|parts:\n" + all);
}

const whom = ({ mons }: Format): string => (mons === "all" ? "all mons" : "only " + mons.join(", "));

export function formats_said(setup: Setup): string {
  return "The formats of specs, as id|name|used for|for whom|parts:\n" + records(setup).map(({ now: { format: f } }) => [f.id, f.name, f.use, whom(f), f.parts.map((p) => p.name).join(", ")].join("|")).join("\n");
}

function version_of({ now, past }: Versions, version: number): Version {
  const found = [...past, now].find((v) => v.n === version);
  if (found === undefined) {
    throw new Error(now.format.name + " has no version " + version + ".");
  }
  return found;
}

// version: none for all of them, the one now whole
export function format_said(all: Versions, version?: number): string {
  const now = version === undefined ? all.now : version_of(all, version);
  const past = version === undefined ? all.past : [];
  const { format } = now;
  const short = ({ n, format: f }: Version) => "version " + n + ": " + [f.name, f.use, whom(f), f.parts.map((p) => p.name).join(", ")].join("|");
  return [
    format.id + ": " + format.name + ", version " + now.n + (is_original({ now }) ? ", the original" : ""),
    "used for: " + format.use,
    "for: " + whom(format),
    "parts:",
    ...format.parts.map((p) => "- " + p.name + (p.picture ? " (needs a picture)" : "") + ": " + p.says),
    ...(past.length === 0 ? [] : ["the versions before, as name|used for|for whom|parts:", ...past.toReversed().map(short)]),
  ].join("\n");
}
