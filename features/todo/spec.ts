import { z } from "zod";
import { RESULTS, type LineAsk, type LineChange, type Spec, type SpecLine } from "../../protocol/app.ts";
import { media_kind } from "../../lib/media.ts";
import { lines_after } from "../../lib/spec.ts";

const LINES = 60;

const LONGEST = 500;

const PROOF = 1000;

const LINE: z.ZodType<SpecLine> = z.looseObject({
  n      : z.int(),
  text   : z.string(),
  result : z.looseObject({ is: z.enum(RESULTS), proof: z.string(), picture: z.string().optional(), at: z.number() }).optional(),
});

const ASK = { id: z.string(), since: z.number(), why: z.string() };

export const STORED_SPEC: z.ZodType<Spec> = z.discriminatedUnion("$", [
  z.looseObject({ $: z.literal("asked"), lines: z.array(LINE), not: z.string().optional(), id: z.string(), since: z.number() }),
  z.looseObject({
    $     : z.literal("approved"),
    lines : z.array(LINE),
    not   : z.string().optional(),
    at    : z.number(),
    asks  : z.array(z.union([z.looseObject({ ...ASK, n: z.int(), now: z.string().nullable() }), z.looseObject({ ...ASK, n: z.null(), now: z.string() })])),
    past  : z.array(z.looseObject({ at: z.number(), n: z.int(), was: z.string().nullable(), now: z.string().nullable() })),
  }),
]);

export const SPEC_INPUT = {
  spec    : z.object({ lines: z.array(z.string()), not: z.string().optional() }).nullable().optional(),
  asks    : z.array(z.object({ line: z.int().optional(), text: z.string().nullable().optional(), why: z.string() })).nullable().optional(),
  results : z.array(z.object({ line: z.int(), result: z.enum(RESULTS), proof: z.string(), picture: z.string().optional() })).optional(),
};

type Given = z.infer<z.ZodObject<typeof SPEC_INPUT>>;

type Approved = Extract<Spec, { $: "approved" }>;

export type Answer = { item: number; id: string; yes: boolean };

const APPROVED = "The user approved this spec, so its lines change only by their yes: ask for each change with asks.";

const UNAPPROVED = "This spec waits for the user's yes: until then change it with spec, and record results after it.";

// what no one sees goes, but for what joins emoji and letters
const UNSEEN = /(?![\s\u200c\u200d\ufe0f])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu;

export function one_line(x: string): string {
  return x.replace(UNSEEN, "").replace(/\s+/g, " ").trim();
}

function line_wrong(text: string): string | null {
  return text === "" ? "A spec's line needs its text." : text.length > LONGEST ? "A spec's line has at most " + LONGEST + " characters." : null;
}

function written(given: NonNullable<Given["spec"]>, now: number): Spec | string {
  const texts = given.lines.map(one_line);
  const not = one_line(given.not ?? "");
  const wrong = texts.map(line_wrong).find((why) => why !== null);
  if (texts.length === 0 || texts.length > LINES) {
    return "A spec has 1 to " + LINES + " lines.";
  }
  if (wrong !== undefined || not.length > LONGEST) {
    return wrong ?? "What a spec leaves out has at most " + LONGEST + " characters.";
  }
  return { $: "asked", id: crypto.randomUUID(), since: now, lines: texts.map((text, k) => ({ n: k + 1, text })), ...(not === "" ? {} : { not }) };
}

function asked(spec: Approved, given: NonNullable<Given["asks"]>, now: number): Spec | string {
  const asks: LineAsk[] = [];
  for (const { line, text, why: reason } of given) {
    const why = one_line(reason);
    const to = typeof text === "string" ? one_line(text) : text;
    const was = spec.lines.find((l) => l.n === line);
    if (to === undefined) {
      return "A change to a line needs its new text, or null to take the line out.";
    }
    const wrong = to === null ? null : line_wrong(to);
    if (wrong !== null) {
      return wrong;
    }
    if (why === "" || why.length > LONGEST) {
      return "A change to a line says why, in at most " + LONGEST + " characters.";
    }
    if (line !== undefined && was === undefined) {
      return "The spec has no line " + line + ".";
    }
    if (line !== undefined && asks.some((a) => a.n === line)) {
      return "Line " + line + " is asked for twice.";
    }
    if (line === undefined && asks.some((a) => a.n === null && a.now === to)) {
      return "The same new line is asked for twice.";
    }
    if (was !== undefined && was.text === to) {
      return "Line " + was.n + " already says that.";
    }
    const change = was !== undefined ? { n: was.n, now: to } : to !== null ? { n: null, now: to } : "To take a line out, say which line.";
    if (typeof change === "string") {
      return change;
    }
    asks.push(spec.asks.find((a) => a.n === change.n && a.now === change.now && a.why === why) ?? { id: crypto.randomUUID(), since: now, why, ...change });
  }
  if (asks.filter((a) => a.now === null).length === spec.lines.length) {
    return "A spec keeps at least one line.";
  }
  if (spec.lines.length + asks.filter((a) => a.n === null).length > LINES) {
    return "A spec has 1 to " + LINES + " lines.";
  }
  return { ...spec, asks };
}

function checked(spec: Approved, given: NonNullable<Given["results"]>, now: number, stored: (url: string) => boolean): Spec | string {
  let lines = spec.lines;
  for (const { line, result, proof: said, picture } of given) {
    const proof = said.trim();
    if (!lines.some((l) => l.n === line)) {
      return "The spec has no line " + line + ".";
    }
    if (proof === "" || proof.length > PROOF) {
      return "A result needs its proof in words, at most " + PROOF + " characters.";
    }
    if (picture !== undefined && !(media_kind(picture) === "image" && stored(picture))) {
      return "A result's picture is the /media/ link of an image in the media store.";
    }
    lines = lines.map((l) => (l.n === line ? { ...l, result: { is: result, proof, ...(picture === undefined ? {} : { picture }), at: now } } : l));
  }
  return { ...spec, lines };
}

export namespace Specs {

  export function change(was: Spec | undefined, given: Given, now: number, stored: (url: string) => boolean): Spec | undefined | string {
    let spec = was;
    if (given.spec !== undefined) {
      if (spec?.$ === "approved") {
        return APPROVED;
      }
      const made = given.spec === null ? undefined : written(given.spec, now);
      if (typeof made === "string") {
        return made;
      }
      spec = made;
    }
    if (given.results === undefined && given.asks === undefined) {
      return spec;
    }
    if (spec?.$ !== "approved") {
      return spec === undefined ? "This item has no spec: give it one with spec." : UNAPPROVED;
    }
    const after = given.results === undefined ? spec : checked(spec, given.results, now, stored);
    return typeof after === "string" || after.$ !== "approved" || given.asks === undefined ? after : asked(after, given.asks ?? [], now);
  }

  export function answer(spec: Spec, { id, yes }: Answer, now: number, item: string): { spec: Spec; told: string } | string {
    if (spec.$ === "asked") {
      if (id !== spec.id) {
        return "The spec changed since you read it: read it again.";
      }
      return yes ? { spec: { $: "approved", lines: spec.lines, ...(spec.not === undefined ? {} : { not: spec.not }), at: now, asks: [], past: [] }, told: "I approve the spec, go ahead: " + item } : "To turn a spec down, tell its mon what to change.";
    }
    const ask = spec.asks.find((a) => a.id === id);
    if (ask === undefined) {
      return "This change isn't asked for any more.";
    }
    const asks = spec.asks.filter((a) => a !== ask);
    if (!yes) {
      return { spec: { ...spec, asks }, told: ask.n === null ? "No, don't add this line to " + item + ": " + ask.now : "No, keep line " + ask.n + " as it is: " + item };
    }
    const n = ask.n ?? Math.max(...spec.lines.map((l) => l.n), ...spec.past.map((c) => c.n)) + 1;
    const change: LineChange = { at: now, n, was: spec.lines.find((l) => l.n === n)?.text ?? null, now: ask.now };
    const told = ask.n === null ? "Yes, add line " + n + " to " + item + ": " + ask.now : ask.now === null ? "Yes, take line " + n + " out: " + item : "Yes, change line " + n + " of " + item + " to: " + ask.now;
    return { spec: { ...spec, lines: lines_after(spec.lines, n, ask.now), asks, past: [...spec.past, change] }, told };
  }

  export function shown(spec: Spec): string {
    const asks = spec.$ === "asked" ? [] : spec.asks;
    const ask = (a: LineAsk) => "\n  asked of the user, no yes yet: " + (a.now === null ? "take it out" : a.now) + " (why: " + a.why + ")";
    return [
      spec.$ === "asked" ? "spec, waiting for the user's yes, as line|text:" : "spec, approved by the user, as line|result|text:",
      ...spec.lines.map((l) => l.n + "|" + (spec.$ === "asked" ? "" : (l.result?.is ?? "unchecked") + "|") + l.text + (l.result === undefined ? "" : "\n  proof: " + l.result.proof.replaceAll("\n", "\n  ") + (l.result.picture === undefined ? "" : " " + l.result.picture)) + asks.filter((a) => a.n === l.n).map(ask).join("")),
      ...asks.filter((a) => a.n === null).map((a) => "new line" + ask(a)),
      ...(spec.not === undefined ? [] : ["not part of it: " + spec.not]),
    ].join("\n");
  }
}
