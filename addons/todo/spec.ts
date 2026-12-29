import { lines_after, type Approved, type Ask, type Asked, type Change, type Result, type Spec } from "./item.ts";

export type Given = {
  spec?: { lines: string[]; not?: string } | null;
  asks?: Array<{ line?: number; text?: string | null; why: string }> | null;
  results?: Array<{ line: number; result: Result["is"]; proof: string; picture?: string }>;
};

export type Answer = { id: string; yes: boolean };

const LINES = 60;
const LONGEST = 500;
const PROOF = 1000;

const PICTURE = /^\/media\/(?:[^/]+\/)?[0-9a-f]{16}\.(png|jpeg|gif|webp|svg)$/;

// what no one sees goes, but for what joins emoji and letters
const UNSEEN = /(?![\s\u200c\u200d\ufe0f])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu;

export function one_line(x: string): string {
  return x.replace(UNSEEN, "").replace(/\s+/g, " ").trim();
}

export function refuse(why: string | null | false): void {
  if (typeof why === "string") {
    throw new Error(why);
  }
}

function line_wrong(text: string): string | null {
  return text === "" ? "A spec's line needs its text." : text.length > LONGEST ? "A spec's line has at most " + LONGEST + " characters." : null;
}

function written(given: NonNullable<Given["spec"]>, now: number): Asked {
  const texts = given.lines.map(one_line);
  const not = one_line(given.not ?? "");
  refuse((texts.length === 0 || texts.length > LINES) && "A spec has 1 to " + LINES + " lines.");
  texts.forEach((text) => refuse(line_wrong(text)));
  refuse(not.length > LONGEST && "What a spec leaves out has at most " + LONGEST + " characters.");
  return { $: "asked", id: crypto.randomUUID(), since: now, lines: texts.map((text, k) => ({ n: k + 1, text })), ...(not === "" ? {} : { not }) };
}

function asked(spec: Approved, given: NonNullable<Given["asks"]>, now: number): Approved {
  const asks: Ask[] = [];
  for (const { line, text, why: reason } of given) {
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
    refuse(line === undefined && asks.some((a) => a.n === null && a.now === to) && "The same new line is asked for twice.");
    refuse(was?.text === to && "Line " + line + " already says that.");
    const change = was !== undefined ? { n: was.n, now: to } : to !== null ? { n: null, now: to } : null;
    if (change === null) {
      throw new Error("To take a line out, say which line.");
    }
    asks.push(spec.asks.find((a) => a.n === change.n && a.now === change.now && a.why === why) ?? { id: crypto.randomUUID(), since: now, why, ...change });
  }
  refuse(asks.filter((a) => a.now === null).length === spec.lines.length && "A spec keeps at least one line.");
  refuse(spec.lines.length + asks.filter((a) => a.n === null).length > LINES && "A spec has 1 to " + LINES + " lines.");
  return { ...spec, asks };
}

function checked(spec: Approved, given: NonNullable<Given["results"]>, now: number, stored: (url: string) => boolean): Approved {
  return given.reduce((so_far, { line, result, proof: said, picture }) => {
    const proof = said.trim();
    refuse(!so_far.lines.some((l) => l.n === line) && "The spec has no line " + line + ".");
    refuse((proof === "" || proof.length > PROOF) && "A result needs its proof in words, at most " + PROOF + " characters.");
    refuse(picture !== undefined && !(PICTURE.test(picture) && stored(picture)) && "A result's picture is the /media/ link of an image in the media store.");
    return { ...so_far, lines: so_far.lines.map((l) => (l.n === line ? { ...l, result: { is: result, proof, ...(picture === undefined ? {} : { picture }), at: now } } : l)) };
  }, spec);
}

export function spec_changed(was: Spec | undefined, given: Given, now: number, stored: (url: string) => boolean): Spec | undefined {
  refuse(given.spec !== undefined && was?.$ === "approved" && "The user approved this spec, so its lines change only by their yes: ask for each change with asks.");
  const spec = given.spec === undefined ? was : given.spec === null ? undefined : written(given.spec, now);
  if (given.results === undefined && given.asks === undefined) {
    return spec;
  }
  if (spec?.$ !== "approved") {
    throw new Error(spec === undefined ? "This item has no spec: give it one with spec." : "This spec waits for the user's yes: until then change it with spec, and record results after it.");
  }
  const after = given.results === undefined ? spec : checked(spec, given.results, now, stored);
  return given.asks === undefined ? after : asked(after, given.asks ?? [], now);
}

export function spec_answered(spec: Spec, { id, yes }: Answer, now: number, link: string): { spec: Approved; told: string } {
  if (spec.$ === "asked") {
    refuse(id !== spec.id && "The spec changed since you read it: read it again.");
    refuse(!yes && "To turn a spec down, tell its mon what to change.");
    return { spec: { $: "approved", lines: spec.lines, ...(spec.not === undefined ? {} : { not: spec.not }), at: now, asks: [], past: [] }, told: "I approve the spec, go ahead: " + link };
  }
  const ask = spec.asks.find((a) => a.id === id);
  if (ask === undefined) {
    throw new Error("This change isn't asked for any more.");
  }
  const asks = spec.asks.filter((a) => a !== ask);
  if (!yes) {
    return { spec: { ...spec, asks }, told: ask.n === null ? "No, don't add this line to " + link + ": " + ask.now : "No, keep line " + ask.n + " as it is: " + link };
  }
  const n = ask.n ?? Math.max(...spec.lines.map((l) => l.n), ...spec.past.map((c) => c.n)) + 1;
  const change: Change = { at: now, n, was: spec.lines.find((l) => l.n === n)?.text ?? null, now: ask.now };
  const told = ask.n === null ? "Yes, add line " + n + " to " + link + ": " + ask.now : ask.now === null ? "Yes, take line " + n + " out: " + link : "Yes, change line " + n + " of " + link + " to: " + ask.now;
  return { spec: { ...spec, lines: lines_after(spec.lines, n, ask.now), asks, past: [...spec.past, change] }, told };
}

export function spec_told(spec: Spec): string {
  const asks = spec.$ === "asked" ? [] : spec.asks;
  const ask = (a: Ask) => "\n  asked of the user, no yes yet: " + (a.now === null ? "take it out" : a.now) + " (why: " + a.why + ")";
  return [
    spec.$ === "asked" ? "spec, waiting for the user's yes, as line|text:" : "spec, approved by the user, as line|result|text:",
    ...spec.lines.map((l) => l.n + "|" + (spec.$ === "asked" ? "" : (l.result?.is ?? "unchecked") + "|") + l.text + (l.result === undefined ? "" : "\n  proof: " + l.result.proof.replaceAll("\n", "\n  ") + (l.result.picture === undefined ? "" : " " + l.result.picture)) + asks.filter((a) => a.n === l.n).map(ask).join("")),
    ...asks.filter((a) => a.n === null).map((a) => "new line" + ask(a)),
    ...(spec.not === undefined ? [] : ["not part of it: " + spec.not]),
  ].join("\n");
}
