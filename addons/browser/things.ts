import { bare, BY_USER, masked, masked_all } from "./secrets.ts";
import { agent, look, secrets_in, settled, type Look, type Owner } from "./tabs.ts";
import type { Typed } from "./world.ts";

export type Thing = { ref: string; role: string; name: string; line: string; frames: string[]; blocks: string[]; part: boolean; hint: string; near: string };

const LINE = /^(\s*)- (\S+)(?: "((?:[^"\\]|\\.)*)")?(?: \[([^\]]*)\](?: hint="((?:(?!\bin:)[^"])*)(?:\bin:([^"]*))?")?)?/;
const TIMES = /^(Date|DateTime|InputTime|Month|Week)$/;
const FIELDS = /^(textbox|searchbox|combobox|listbox|spinbutton|slider|ColorWell|Date|DateTime|InputTime|Month|Week)$/;
const NOT_PRESSED = /^(heading|Iframe)$/;
const REF = /^e\d+(\.\d+)?$/;
const COMES_MS = 2000;
const AGAIN_MS = 150;
const LISTED = 10;
const LINE_MOST = 160;
const NAME_MOST = 100;

const QUOTED = /^(\s*- (\S+) ")((?:[^"\\]|\\.)*)(?=")/;

// a page may draw each sign of a code in a box of its own
function masked_names(tree: string, secrets: string[], but = ""): string {
  const lines = tree.split("\n").map((line) => {
    const [start = "", before = "", role = "", name = ""] = QUOTED.exec(line) ?? [];
    return { before, role, name, rest: line.slice(start.length) };
  });
  for (const alike of Map.groupBy(lines.filter((line) => line.role !== but), (line) => line.role).values()) {
    masked_all(alike.map((line) => line.name), secrets).forEach((name, k) => (alike[k].name = name));
  }
  return lines.map((line) => line.before + line.name + line.rest).join("\n");
}

const BEFORE_VALUE = /(?:[\]"]|^\s*- \w+): ?/g;

function indent_of(line: string): number {
  return /^\s*(?=- )/.exec(line)?.[0].length ?? Infinity;
}

// a value goes on over the lines after it, then once more under it, and in the names of what is around it
function without_typed(tree: string, typed: Typed[], secrets: string[]): string {
  const lines = tree.split("\n");
  // Chrome gives the value of a number's field as a number of 32 bits
  const number_key = (text: string): string => (text === "" || Number.isNaN(Number(text)) ? text : "number " + Math.fround(Number(text)));
  const values = new Set(typed.flatMap(({ value }) => [bare(value).letters, number_key(bare(value).letters)]).filter((letters) => letters !== ""));
  const last_line = (from: number, start: number): number => {
    let [said, last] = [bare(lines[from].slice(start)).letters, -1];
    for (let at = from; ; said += bare(lines[at]).letters) {
      last = values.has(said) || values.has(number_key(said)) ? at : last;
      if (++at >= lines.length || ![...values].some((whole) => whole.startsWith(said))) {
        return last;
      }
    }
  };
  const named = typed.map(({ value }) => JSON.stringify(value.replace(/\s+/g, " ").trim()).slice(1, -1)).filter((name) => name !== "").sort((a, b) => b.length - a.length);
  const any = new RegExp("(?<![\\p{L}\\p{N}])(?:" + named.map((name) => RegExp.escape(name)).join("|") + ")(?![\\p{L}\\p{N}])", "gu");
  const clean = (text: string): string => (named.length === 0 ? text : masked(text, secrets).replace(any, BY_USER));
  const clean_name = (at: number) => (lines[at] = lines[at].replace(QUOTED, (all, before: string, role: string, name: string) => (role === "StaticText" ? all : before + clean(name))));
  const clean_around = (k: number): void => {
    for (let [at, above] = [k - 1, indent_of(lines[k])]; at >= 0; at--) {
      if (indent_of(lines[at]) < above) {
        above = indent_of(lines[at]);
        clean_name(at);
        for (let by = at + 1; /^\s*- LabelText/.test(lines[at]) && by < lines.length && indent_of(lines[by]) > above; by++) {
          clean_name(by);
        }
      }
    }
  };
  const found = new Set<string>();
  for (let k = 0; k < lines.length; k++) {
    const start = [...lines[k].matchAll(BEFORE_VALUE)].map((x) => x.index + x[0].length).find((x) => last_line(k, x) !== -1);
    if (start === undefined) {
      continue;
    }
    const [own, last] = [indent_of(lines[k]), last_line(k, start)];
    found.add(bare(lines[k].slice(start) + lines.slice(k + 1, last + 1).join("")).letters);
    lines[k] = lines[k].slice(0, start) + BY_USER;
    const under = lines.slice(last + 1).findIndex((line) => indent_of(line) <= own);
    lines.splice(k + 1, under === -1 ? lines.length : last - k + under);
    clean_around(k);
  }
  // in a frame rich text comes without its field
  const pieces = new Set(typed.filter(({ value }) => !found.has(bare(value).letters)).flatMap((t) => t.pieces.map((piece) => bare(JSON.stringify(piece).slice(1, -1)).letters)).filter((letters) => letters !== ""));
  lines.forEach((line, k) => {
    const [, before = "", role = "", name = ""] = QUOTED.exec(line) ?? [];
    if (role === "StaticText" && pieces.has(bare(name).letters)) {
      lines[k] = before + BY_USER + "\"";
      clean_around(k);
    }
  });
  return lines.map((line) => line.replace(/ hint="[^"]*"/, clean)).join("\n");
}

const DIALOG_BUTTONS = 6;
const DIALOG = /^- (?:alert)?dialog(?: "((?:[^"\\]|\\.)*)")?/;
const BUTTON = /^\s*- button "((?:[^"\\]|\\.)+)"/gm;

function only_dialog(tree: string): string[] {
  const tops = tree.split("\n").filter((line) => line.startsWith("- "));
  if (tops.length === 0 || !tops.every((line) => DIALOG.test(line))) {
    return [];
  }
  const short = (name = "") => JSON.stringify(name.slice(0, NAME_MOST));
  const buttons = [...tree.matchAll(BUTTON)].slice(0, DIALOG_BUTTONS).map(([, name]) => short(name));
  return ["Only its dialog " + short(DIALOG.exec(tops[0])?.[1]) + " can be used now: the rest of the page is behind it." + (buttons.length === 0 ? "" : " Its buttons: " + buttons.join(", ") + ".")];
}

// numbers begin again with each agent-browser, and an old one may not name another thing
export async function snapshot(owner: Owner): Promise<{ text: string; seen: Look; only_dialog: string[] } | null> {
  const given = await agent(owner, "snapshot");
  const seen = owner.tab === null ? null : await look(owner.tab);
  if (seen === null) {
    return null;
  }
  const text = owner.agents > 1 ? given.replace(/\bref=e\d+/g, "$&." + owner.agents) : given;
  const short = seen.fields.some((f) => f.secret && f.value !== "" && f.value.length <= 3);
  const said = (short ? text.replace(/^(\s*- (?:textbox|spinbutton).*\]): .{1,3}$/gm, "$1: [hidden]") : text).replace(/•+/g, "[hidden]").trim();
  const secrets = secrets_in(seen);
  const tree = masked(masked_names("# " + seen.title + "\n" + without_typed(masked_names(said, secrets, "StaticText"), seen.typed, secrets), secrets), secrets);
  return { text: tree, seen, only_dialog: only_dialog(tree) };
}

export async function things(owner: Owner): Promise<Thing[]> {
  const all: Thing[] = [];
  const [frames, blocks]: Array<Array<{ deep: number; ref: string }>> = [[], []];
  let unnamed: { deep: number; thing: Thing } | null = null;
  let time: { deep: number; thing: Omit<Thing, "ref"> | null } | null = null;
  const page = await snapshot(owner);
  for (const line of page?.text.split("\n") ?? []) {
    const [, { length: deep } = "", role = "", quoted = "", more = "", hint = "", near = ""] = LINE.exec(line) ?? [];
    const ref = /\bref=([\w.]+)/.exec(more)?.[1];
    if (role === "") {
      continue;
    }
    for (const around of [frames, blocks]) {
      while (deep <= (around.at(-1)?.deep ?? -1)) {
        around.pop();
      }
    }
    const name = quoted.replace(/\\(.)/g, (_, c: string) => (c === "n" ? " " : c));
    unnamed = unnamed !== null && deep > unnamed.deep ? unnamed : null;
    if (unnamed !== null && role === "StaticText") {
      unnamed.thing.name = (unnamed.thing.name + " " + name).trim();
      unnamed.thing.line = unnamed.thing.line.replace(/^(- \S+)[^[]*\[/, (_, start: string) => start + " " + JSON.stringify(unnamed?.thing.name.slice(0, NAME_MOST)) + " [");
    }
    time = time !== null && deep > time.deep ? time : null;
    const thing: Omit<Thing, "ref"> = { part: time !== null || (name !== "" && hint + near !== ""), role, name: name === "" ? hint : name, near, line: line.trim().slice(0, LINE_MOST), frames: frames.map((f) => f.ref), blocks: blocks.map((b) => b.ref), hint: "" };
    if (ref === undefined) {
      time = TIMES.test(role) ? { deep, thing } : time;
      continue;
    }
    if (time?.thing) {
      all.push({ ...time.thing, ref, line: time.thing.line + " [ref=" + ref + "]" });
      time.thing = null;
    }
    const whole = { ...thing, ref };
    all.push(whole);
    unnamed = name === "" && hint + near === "" && role !== "Iframe" ? { deep, thing: whole } : unnamed;
    role === "Iframe" && frames.push({ deep, ref });
    role === "generic" && blocks.push({ deep, ref });
  }
  page?.seen.hints === true && await add_placeholders(owner, all.filter((t) => FIELDS.test(t.role)), secrets_in(page.seen));
  return all;
}

async function add_placeholders(owner: Owner, fields: Thing[], secrets: string[]): Promise<void> {
  const got: unknown = fields.length === 0 ? [] : JSON.parse(await agent(owner, "--json", "batch", ...fields.map((t) => "get attr " + raw(t.ref) + " placeholder")).catch(() => "[]"));
  const hints = (got as Array<{ result?: { value?: string | null } | null }>).map((x) => (x.result?.value ?? "").replace(/\s+/g, " ").trim());
  masked_all(hints, secrets).forEach((hint, k) => {
    const field = fields[k];
    if (hint !== "" && plain(hint) !== plain(field.name)) {
      Object.assign(field, { hint, line: field.line + " placeholder=" + JSON.stringify(hint.slice(0, NAME_MOST)) });
    }
  });
}

function plain(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function listed(all: Thing[]): string {
  return all.slice(0, LISTED).map((t) => t.line).join("\n") + (all.length > LISTED ? "\n(" + (all.length - LISTED) + " more.)" : "");
}

export function with_words(all: Thing[], words: string): Thing[] {
  const parts = plain(words).split(" ");
  const has = (said: string) => parts.every((part) => plain(said).includes(part));
  const some = all.filter((t) => !t.part && !NOT_PRESSED.test(t.role));
  const own = innermost(some.filter((t) => has(t.name) || has(t.hint)));
  return own.length > 0 ? own : some.filter((t) => has(t.near));
}

function innermost(all: Thing[]): Thing[] {
  return all.filter((t) => !all.some((other) => other.blocks.includes(t.ref)));
}

export function said_of({ role, name, near }: Thing): string {
  const beside = name === "" && near !== "";
  return (role === "generic" ? "" : "the " + role + " ") + (beside ? "beside " : "") + JSON.stringify((beside ? near : name).slice(0, NAME_MOST));
}

export class Unclear extends Error {
  constructor(why: string, readonly things: Thing[], readonly many = false) {
    super(why);
  }
}

function pick(all: Thing[], on: string, fields: boolean): Thing | Unclear {
  if (REF.test(on)) {
    return all.find((t) => t.ref === on) ?? new Unclear(on + " is gone from the page. Say its words, or read's find gives the refs there are now.", []);
  }
  const some = all.filter((t) => !t.part && (fields ? FIELDS.test(t.role) || /\[contenteditable\]/.test(t.line) : !NOT_PRESSED.test(t.role)));
  const fit = [
    innermost(some.filter((t) => plain(t.name) === plain(on))),
    some.filter((t) => plain(t.name).includes(plain(on)) || plain(t.hint).includes(plain(on))),
  ].find((these) => these.length > 0) ?? [];
  const what = fields ? "field" : "field, button or link";
  return fit.length === 1 ? fit[0]
    : fit.length > 1 ? new Unclear(fit.length + " things have the words " + JSON.stringify(on) + ": say which by its ref.", fit, true)
    : new Unclear("No " + what + " has the words " + JSON.stringify(on) + ".", fields ? some : with_words(all, on));
}

export async function picked(owner: Owner, wanted: string[], fields = false): Promise<Thing[]> {
  if (wanted.some((on) => plain(on) === "")) {
    throw new Error("Say what, by its words or a ref.");
  }
  await settled(owner);
  const till = Date.now() + COMES_MS;
  for (;;) {
    const all = await things(owner);
    const found = wanted.map((on) => pick(all, on.trim(), fields));
    const wrong = found.findIndex((x) => x instanceof Unclear);
    if (wrong === -1) {
      return found as Thing[];
    }
    const why = found[wrong] as Unclear;
    if (REF.test(wanted[wrong].trim()) || why.many) {
      throw why;
    }
    if (Date.now() > till) {
      throw new Unclear([why.message, ...(await snapshot(owner))?.only_dialog ?? []].join("\n"), why.things);
    }
    await Bun.sleep(AGAIN_MS);
  }
}

export function raw(ref: string): string {
  return "@" + ref.split(".")[0];
}

export async function box_of(owner: Owner, { ref, frames }: Thing): Promise<{ x: number; y: number; w: number; h: number }> {
  await agent(owner, "scrollintoview", raw(ref));
  const boxes = await Promise.all([...frames, ref].map(async (one) => {
    const box: unknown = JSON.parse(await agent(owner, "--json", "get", "box", raw(one)));
    return (box as { data: { x: number; y: number; width: number; height: number } }).data;
  }));
  const { width: w, height: h } = boxes[boxes.length - 1];
  return { x: boxes.reduce((sum, box) => sum + box.x, 0), y: boxes.reduce((sum, box) => sum + box.y, 0), w, h };
}
