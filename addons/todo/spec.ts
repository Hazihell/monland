import type { Format, When } from "./format.ts";
import { by_part, in_part, lines_after, type Approved, type Ask, type Asked, type Change, type File, type Filled, type Result, type Spec } from "./item.ts";
import { one_line, refuse } from "./line.ts";

type GivenPart = { name: string; lines?: string[]; pictures?: File[]; none?: string };

type GivenSpec = { format: string; parts: GivenPart[]; not?: string; builder?: string };

export type Given = {
  spec?: GivenSpec | null;
  asks?: Array<{ line?: number; part?: string; text?: string | null; why: string }> | null;
  results?: Array<{ line: number; result: Result["is"]; proof: string; picture?: string }>;
};

export type Answer = { id: string; yes?: boolean; words?: string };

// stored: whether a /media/ link is one of a file there is; formats: those of
// the mon whose spec it is
export type Means = { now: number; stored: (url: string) => boolean; when: When; formats: Format[] };

const LINES = 60;
const LONGEST = 500;
const PROOF = 1000;
const PICTURES = 12;
const CAPTION = 80;
const BUILDER = 8000;
const WORDS = 4000;

const PICTURE = /^\/media\/(?:[^/]+\/)?[0-9a-f]{16}\.(png|jpeg|gif|webp|svg)$/;

function line_wrong(text: string): string | null {
  return text === "" ? "A spec's line needs its text." : text.length > LONGEST ? "A spec's line has at most " + LONGEST + " characters." : null;
}

const named = (parts: Array<{ name: string }>): string => parts.map((p) => p.name).join(", ");

const same_parts = (a: Array<{ name: string }>, b: Array<{ name: string }>): boolean => a.length === b.length && a.every((p) => b.some((q) => q.name === one_line(p.name)));

function followed({ format: id, parts }: GivenSpec, was: Spec | undefined, formats: Format[]): Pick<Format, "id" | "name" | "parts"> {
  const kept = was?.format;
  const format = formats.find((f) => f.id === id);
  const in_order = (f: Pick<Format, "parts"> | undefined) => f !== undefined && named(f.parts) === named(parts);
  if (kept?.id === id && same_parts(parts, kept.parts) && (in_order(kept) || !in_order(format))) {
    return { ...kept, parts: kept.parts.map(({ name, says, picture }) => ({ name, says, picture })) };
  }
  if (format === undefined) {
    throw new Error(formats.length === 0 ? "No format is for you, so you write no specs: the user can change that in the todo's settings." : "You have no format " + id + ": there is " + formats.map((f) => f.id).join(", ") + ".");
  }
  return { id, name: format.name, parts: format.parts };
}

function filled(part: Format["parts"][number], given: GivenPart, stored: Means["stored"]): { part: Filled; texts: string[] } {
  const { name } = part;
  const none = one_line(given.none ?? "");
  const texts = (given.lines ?? []).map(one_line);
  const pictures = (given.pictures ?? []).map((p) => ({ name: one_line(p.name), url: p.url }));
  if (none !== "") {
    refuse(texts.length + pictures.length > 0 && "The part " + name + " has either lines and pictures, or none, which says why it doesn't apply.");
    refuse(none.length > LONGEST && "Why " + name + " doesn't apply has at most " + LONGEST + " characters.");
    return { part: { ...part, none }, texts };
  }
  refuse(texts.length === 0 && "The part " + name + " needs its lines, or none: why it doesn't apply.");
  refuse(part.picture && pictures.length === 0 && "The part " + name + " needs a picture, or none: why it doesn't apply.");
  refuse((pictures.length > PICTURES || pictures.some((p) => p.name === "" || p.name.length > CAPTION)) && "A part has at most " + PICTURES + " pictures, each with a name of at most " + CAPTION + " characters.");
  const lost = pictures.find((p) => !(PICTURE.test(p.url) && stored(p.url)));
  refuse(lost !== undefined && "A part's picture is the /media/ link of an image in the media store: " + lost.url + " isn't.");
  return { part: { ...part, ...(pictures.length === 0 ? {} : { pictures }) }, texts };
}

function written(spec: GivenSpec, was: Spec | undefined, { now, stored, when, formats }: Means): Asked {
  refuse(when === "never" && was === undefined && "The user turned specs off, in the todo's settings: go on without one.");
  const { parts, ...format } = followed(spec, was, formats);
  const given = spec.parts.map((p) => ({ ...p, name: one_line(p.name) }));
  const twice = given.find((p, k) => given.findIndex((q) => q.name === p.name) !== k);
  const extra = given.filter((p) => !parts.some((q) => q.name === p.name));
  const lacks = parts.filter((p) => !given.some((q) => q.name === p.name));
  refuse(twice !== undefined && "The part " + twice.name + " is there twice.");
  refuse(extra.length > 0 && "The format " + format.name + " has no part " + named(extra) + ": it has " + named(parts) + ".");
  refuse(lacks.length > 0 && "A spec has every part of its format, and this one lacks " + named(lacks) + ". A part that doesn't apply says why, in none.");
  const all = parts.flatMap((part) => given.filter((p) => p.name === part.name).map((p) => filled(part, p, stored)));
  const lines = all.flatMap(({ texts }, part) => texts.map((text) => ({ text, part }))).map((l, k) => ({ n: k + 1, ...l }));
  refuse((lines.length === 0 || lines.length > LINES) && "A spec has 1 to " + LINES + " lines.");
  lines.forEach((l) => refuse(line_wrong(l.text)));
  const not = one_line(spec.not ?? "");
  const builder = (spec.builder ?? "").trim();
  refuse(not.length > LONGEST && "What a spec leaves out has at most " + LONGEST + " characters.");
  refuse(builder.length > BUILDER && "The notes for the builder have at most " + BUILDER + " characters.");
  return { $: "asked", id: crypto.randomUUID(), since: now, format: { ...format, parts: all.map((x) => x.part) }, lines, ...(not === "" ? {} : { not }), ...(builder === "" ? {} : { builder }) };
}

function part_for({ format }: Approved, name: string | undefined): { part?: number } {
  if (format === undefined) {
    return {};
  }
  const at = format.parts.findIndex((p) => p.name === name);
  refuse(at < 0 && "A new line says which part it is for: " + named(format.parts) + ".");
  return { part: at };
}

function asked(spec: Approved, given: NonNullable<Given["asks"]>, now: number): Approved {
  const asks: Ask[] = [];
  for (const { line, part, text, why: reason } of given) {
    const why = one_line(reason);
    const to = typeof text === "string" ? one_line(text) : text;
    const was = spec.lines.find((l) => l.n === line);
    if (to === undefined) {
      throw new Error("A change to a line needs its new text, or null to take the line out.");
    }
    refuse(to !== null && line_wrong(to));
    refuse((why === "" || why.length > LONGEST) && "A change to a line says why, in at most " + LONGEST + " characters.");
    refuse(line !== undefined && was === undefined && "The spec has no line " + line + ".");
    refuse(line !== undefined && asks.some((a) => a.n === line) && "Line " + line + " is asked for twice.");
    refuse(was?.text === to && "Line " + line + " already says that.");
    const change = was !== undefined ? { n: was.n, now: to } : to !== null ? { n: null, now: to, ...part_for(spec, part) } : null;
    if (change === null) {
      throw new Error("To take a line out, say which line.");
    }
    const same = (a: Ask) => a.n === change.n && a.now === change.now && (a.n !== null || change.n !== null || a.part === change.part);
    refuse(line === undefined && asks.some(same) && "The same new line is asked for twice.");
    asks.push(spec.asks.find((a) => same(a) && a.why === why) ?? { id: crypto.randomUUID(), since: now, why, ...change });
  }
  const emptied = by_part(spec, spec.lines).find(({ part, all }) => part?.none === undefined && all.length > 0 && all.every((l) => asks.some((a) => a.n === l.n && a.now === null)));
  refuse(emptied !== undefined && (emptied.part === null ? "A spec" : "The part " + emptied.part.name) + " keeps at least one line.");
  refuse(spec.lines.length + asks.filter((a) => a.n === null).length > LINES && "A spec has 1 to " + LINES + " lines.");
  return { ...spec, asks };
}

function checked(spec: Approved, given: NonNullable<Given["results"]>, { now, stored }: Means): Approved {
  return given.reduce((so_far, { line, result, proof: said, picture }) => {
    const proof = said.trim();
    refuse(!so_far.lines.some((l) => l.n === line) && "The spec has no line " + line + ".");
    refuse((proof === "" || proof.length > PROOF) && "A result needs its proof in words, at most " + PROOF + " characters.");
    refuse(picture !== undefined && !(PICTURE.test(picture) && stored(picture)) && "A result's picture is the /media/ link of an image in the media store.");
    return { ...so_far, lines: so_far.lines.map((l) => (l.n === line ? { ...l, result: { is: result, proof, ...(picture === undefined ? {} : { picture }), at: now } } : l)) };
  }, spec);
}

export function spec_changed(was: Spec | undefined, given: Given, means: Means): Spec | undefined {
  refuse(given.spec !== undefined && was?.$ === "approved" && "The user approved this spec, so its lines change only by their yes: ask for each change with asks.");
  const spec = given.spec === undefined ? was : given.spec === null ? undefined : written(given.spec, was, means);
  if (given.results === undefined && given.asks === undefined) {
    return spec;
  }
  if (spec?.$ !== "approved") {
    throw new Error(spec === undefined ? "This item has no spec: give it one with spec." : "This spec waits for the user's yes: until then change it with spec, and record results after it.");
  }
  const after = given.results === undefined ? spec : checked(spec, given.results, means);
  return given.asks === undefined ? after : asked(after, given.asks ?? [], means.now);
}

function asked_of({ n, now }: Ask, link: string): string {
  return n === null ? "the line you ask to add to " + link + ": " + now : now === null ? "line " + n + " of " + link + ", which you ask to take out" : "line " + n + " of " + link + ", which you ask to change to: " + now;
}

export function spec_answered(spec: Spec, { id, yes, words: given = "" }: Answer, now: number, link: string): { spec: Approved; told: string } {
  if (spec.$ === "asked") {
    refuse(id !== spec.id && "The spec changed since you read it: read it again.");
    refuse(!yes && "To turn a spec down, tell its mon what to change.");
    const { $: _, id: __, since: ___, ...rest } = spec;
    return { spec: { $: "approved", ...rest, at: now, asks: [], past: [] }, told: "I approve the spec, go ahead: " + link };
  }
  const ask = spec.asks.find((a) => a.id === id);
  if (ask === undefined) {
    throw new Error("This change isn't asked for any more.");
  }
  const words = given.trim();
  refuse(words.length > WORDS && "What you write has at most " + WORDS + " characters.");
  if (yes === undefined) {
    refuse(words === "" && "Say yes or no, or write something.");
    return {
      spec: { ...spec, asks: spec.asks.map((a) => (a !== ask ? a : { ...a, alone: { words, at: now } })) },
      told: "About " + asked_of(ask, link) + "\nThis is neither a yes nor a no: nothing in the spec changes, and your ask still waits for my answer. My words: " + words,
    };
  }
  const asks = spec.asks.filter((a) => a !== ask);
  const beside = (says: string) => (words === "" ? "" : "\n" + says + ": " + words);
  if (!yes) {
    return { spec: { ...spec, asks }, told: (ask.n === null ? "No, don't add this line to " + link + ": " + ask.now : "No, keep line " + ask.n + " as it is: " + link) + beside("Why, or what to do instead") };
  }
  const n = ask.n ?? Math.max(...spec.lines.map((l) => l.n), ...spec.past.map((c) => c.n)) + 1;
  const was = spec.lines.find((l) => l.n === n);
  const change: Change = { at: now, n, ...in_part(ask.n === null ? ask.part : was?.part), was: was?.text ?? null, now: ask.now };
  const told = ask.n === null ? "Yes, add line " + n + " to " + link + ": " + ask.now : ask.now === null ? "Yes, take line " + n + " out: " + link : "Yes, change line " + n + " of " + link + " to: " + ask.now;
  return { spec: { ...spec, lines: lines_after(spec.lines, change, ask.now), asks, past: [...spec.past, change] }, told: told + beside("My note beside the yes, no part of the spec") };
}

const parted = ({ name, none, pictures = [] }: Filled, empty: boolean): string[] => [name + ":", ...(none === undefined || !empty ? [] : ["doesn't apply: " + none]), ...pictures.map((p) => "picture: " + p.name + " " + p.url)];

const beside = ({ not, builder }: Spec): string[] => [...(not === undefined ? [] : ["not part of it: " + not]), ...(builder === undefined ? [] : ["for the builder:\n" + builder])];

// what was agreed on, with nothing that changes as it is built
export function spec_lines(spec: Approved): string {
  return [
    "spec, approved by the user, as line|text:",
    ...by_part(spec, spec.lines).flatMap(({ part, all }) => [...(part === null ? [] : parted(part, all.length === 0)), ...all.map((l) => l.n + "|" + l.text)]),
    ...beside(spec),
  ].join("\n");
}

export function spec_told(spec: Spec): string {
  const asks = spec.$ === "asked" ? [] : spec.asks;
  const ask = (a: Ask) => "\n  asked of the user, no yes yet: " + (a.now === null ? "take it out" : a.now) + " (why: " + a.why + ")";
  const news = by_part(spec, asks.filter((a) => a.n === null));
  const format = spec.format === undefined ? "" : ", in the format " + spec.format.name;
  return [
    spec.$ === "asked" ? "spec" + format + ", waiting for the user's yes, as line|text:" : "spec" + format + ", approved by the user, as line|result|text:",
    ...by_part(spec, spec.lines).flatMap(({ part, all }, k) => [
      ...(part === null ? [] : parted(part, all.length === 0)),
      ...all.map((l) => l.n + "|" + (spec.$ === "asked" ? "" : (l.result?.is ?? "unchecked") + "|") + l.text + (l.result === undefined ? "" : "\n  proof: " + l.result.proof.replaceAll("\n", "\n  ") + (l.result.picture === undefined ? "" : " " + l.result.picture)) + asks.filter((a) => a.n === l.n).map(ask).join("")),
      ...news[k].all.map((a) => "new line" + ask(a)),
    ]),
    ...beside(spec),
  ].join("\n");
}
