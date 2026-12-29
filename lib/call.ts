import { get, parse, rec, text_of } from "./json.ts";
import type * as Md from "./md.ts";

// run: the command it runs, as its line shows it: its title ("": none) and
// its text without the `cd`s before it
export type Call = { name: string; head: string; device: string; blocks: Md.Code[]; run?: Run };

type Run = { title: string; text: string };

type Input = Record<string, unknown>;

type Shown = Pick<Call, "head" | "blocks" | "run">;

const SHORT = 60;

const LONG = 200;

const WORD = /^[^\s"\\]+$/;

const CALL = /^(\S+)(?: (\{[\s\S]*))?$/;

const MCP = /^mcp__.+?__/;

const THEIRS = /^(?:([A-Za-z0-9-]+)_)?([A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*)__(.+)$/;

const CD = String.raw`cd[^\S\n]+(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|\$\([^()]*\)|\$(?!\()|[^\s;&|"'\\$])+[^\S\n]*`;

const CDS = new RegExp("^(?:" + CD + String.raw`(?:&&|;|\n)\s*)+`);

const ONLY_CD = new RegExp("^(?:" + CD + ")?$");

const READS = new Map<string, (x: Input) => Shown>([
  ["shell",    (x) => ({ head: text_of(x.command), blocks: [], run: run_of(x.command, x.name) })],
  ["read",     (x) => ({ head: text_of(x.path) + lines_show(x.offset, x.limit), blocks: [] })],
  ["write",    (x) => ({ head: text_of(x.path), blocks: text_block(x.content) })],
  ["view_video", (x) => ({ head: text_of(x.path) + range_show(x.start, x.end, x.unit) + (x.step === undefined ? "" : " every " + text_of(x.step, "null")), blocks: [] })],
  ["edit",     (x) => (Array.isArray(x.edits) ? { head: edits_files(x.edits), blocks: x.edits.flatMap(edit_blocks) } : input_shown(x))],
  ["zoom",     (x) => ({ head: (x.mon === undefined ? "" : text_of(x.mon, "null") + " ") + msg_show(x.id, x.n) + (x.at === undefined ? "" : " from char " + text_of(x.at, "null")), blocks: [] })],
  ["search",   (x) => ({ head: text_of(x.query, ""), blocks: [] })],
  ["date",     (x) => ({ head: msg_show(x.id, 1), blocks: [] })],
  ["schedule", (x) => ({ head: (x.cron === undefined ? text_of(x.at) : "cron " + text_of(x.cron, "null")) + " " + text_of(x.zone), blocks: text_block(x.message) })],
  ["submon", submon_shown],
]);

// a call streaming in names its tool before its input comes
export function call_parse(text: string): Call {
  const m     = CALL.exec(text);
  const input = m === null ? null : input_parse(m[2] ?? "{}");
  if (m === null || input === null) {
    return { name: "", head: text, device: "", blocks: [] };
  }
  const name = m[1].replace(MCP, "");
  const theirs = THEIRS.exec(name);
  if (theirs !== null) {
    return { name: tool_name(name), device: theirs[1] ?? "", ...input_shown(input) };
  }
  const { device, ...rest } = input;
  const shown = (READS.get(name) ?? (MCP.test(m[1]) ? input_shown : own_shown))(rest);
  return { name, device: typeof device === "string" ? device : "", ...shown };
}

export function tool_name(logged: string): string {
  const name = logged.replace(MCP, "");
  const theirs = THEIRS.exec(name);
  return theirs === null ? name : theirs[2] + ": " + theirs[3];
}

// a call in one line: its command's title or first line, else its first
// block's first line, else its head
export function call_gist(c: Call): string {
  const said = c.run !== undefined ? c.run.title || c.run.text : c.blocks[0]?.x ?? c.head.trim().replace(/^"(.*)"$/, "$1");
  return said.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
}

export function call_text(c: Call): string {
  const where = c.name.includes(": ") && c.device !== "" ? " · " + c.device : "";
  return [(c.name + " " + c.head).trim() + where, ...c.blocks.map((b) => b.x)].join("\n");
}

function run_of(command: unknown, title: unknown): Run {
  const text = text_of(command).trim();
  const rest = text.replace(CDS, "");
  return { title: text_of(title).trim(), text: ONLY_CD.test(rest) ? text : rest };
}

// a tool of a model's own: one that runs a command says what it does in
// its description
function own_shown(x: Input): Shown {
  return typeof x.command === "string" ? { ...input_shown(x), run: run_of(x.command, x.description) } : input_shown(x);
}

function input_shown(input: Input): Shown {
  const keys   = Object.keys(input);
  const args   : string[] = [];
  const blocks : Md.Code[] = [];
  for (const k of keys) {
    const v    = input[k];
    const list = Array.isArray(v) && v.length > 0 ? v : [];
    if (list.length > 0 && list.every(rec)) {
      args.push(list.map(record_shown).join(" · "));
      if (list.some((x) => Object.values(x).some(large))) {
        blocks.push({ $: "Code", k, x: list.map((x) => Object.entries(x).map(([name, y]) => name + " " + (typeof y === "string" ? y : JSON.stringify(y))).join(", ")).join("\n") });
      }
      continue;
    }
    const json = JSON.stringify(v);
    const word = typeof v !== "string" || WORD.test(v);
    if (json.length <= SHORT && word) {
      args.push(k === "action" ? text_of(v) : list.length > 0 && !list.some(large) ? list.join(", ") : json);
    } else {
      const x = typeof v === "string" ? v : JSON.stringify(v, null, 2);
      blocks.push({ $: "Code", k: keys.length > 1 ? k : "", x });
    }
  }
  return { head: args.join(" "), blocks };
}

// what is too much for the line is only named there
function large(x: unknown): boolean {
  return typeof x === "string" ? x.length > LONG || x.includes("\n") : typeof x === "object" && x !== null;
}

// what comes first says which one it is
function record_shown(x: Input): string {
  return Object.entries(x).map(([k, v], at) => {
    if (large(v)) {
      return k + (Array.isArray(v) ? " (" + v.length + ")" : "");
    }
    return at === 0 ? text_of(v) : k + " " + (typeof v === "string" && !WORD.test(v) ? JSON.stringify(v) : text_of(v, "null"));
  }).join(" ");
}

// the action, whom it is on and its other options but a message's retry
// id; each task's brief, and a message's text, below
function submon_shown(x: Input): Shown {
  const { action, name, tasks, text, request: _, ...rest } = x;
  const given = Array.isArray(tasks) ? tasks.filter(rec) : [];
  const whom = [name, ...given.map((t) => t.name)].filter((n) => n !== undefined).map((n) => text_of(n)).join(", ");
  const more = input_shown(rest);
  const briefs = given.map(({ task, name: _, ...options }): Md.Code => ({ $: "Code", k: Object.entries(options).map(([k, v]) => k + " " + (typeof v === "string" ? v : JSON.stringify(v))).join(", "), x: text_of(task) }));
  return { head: [text_of(action), whom, more.head].filter((s) => s !== "").join(" "), blocks: [...briefs, ...text_block(text), ...more.blocks] };
}

function text_block(x: unknown): Md.Code[] {
  return typeof x === "string" && x !== "" ? [{ $: "Code", k: "", x: x.replace(/\n$/, "") }] : [];
}

function msg_show(id: unknown, n: unknown): string {
  const many = typeof n === "number" && n > 1 ? "+" + n : "";
  return typeof id === "number" ? "#" + id + many : text_of(id);
}

function lines_show(offset: unknown, limit: unknown): string {
  const from = typeof offset === "number" ? offset : 1;
  const to   = typeof limit === "number" ? String(from + limit - 1) : "";
  return offset === undefined && limit === undefined ? "" : ":" + from + "-" + to;
}

function range_show(start: unknown, end: unknown, unit: unknown): string {
  const s = unit === "second" ? "s" : "";
  return start === undefined && end === undefined ? "" : " " + text_of(start, "0") + s + "-" + text_of(end) + (end === undefined ? "" : s);
}

// an edit's old and new text, each under the file it's in, for the opened row
function edit_blocks(e: unknown): Md.Code[] {
  const path = text_of(get(e, "path"));
  const all = get(e, "all") === true ? " (every match)" : "";
  return [...text_block(get(e, "old")).map((b) => ({ ...b, k: path + all + ": old" })), ...text_block(get(e, "new")).map((b) => ({ ...b, k: path + ": new" }))];
}

function edits_files(edits: unknown[]): string {
  const paths = edits.map((e) => get(e, "path")).filter((p) => typeof p === "string");
  return [...new Set(paths)].join(", ");
}

function input_parse(text: string): Record<string, unknown> | null {
  const shut: string[] = [];
  let quote = false;
  let esc   = false;
  let field = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      quote = esc || c !== '"';
      esc   = !esc && c === "\\";
    } else if (c === '"') {
      quote = true;
    } else if (c === "{" || c === "[") {
      shut.push(c === "{" ? "}" : "]");
      field = shut.length === 1 ? i + 1 : field;
    } else if (c === "}" || c === "]") {
      shut.pop();
    } else if (c === "," && shut.length === 1) {
      field = i;
    }
  }
  const open = quote ? (esc ? text.slice(0, -1) : text) + '"' : text;
  const full = open.replace(/[\s,]*$/, "") + shut.reverse().join("");
  return object_parse(full) ?? object_parse(text.slice(0, field) + "}");
}

function object_parse(text: string): Record<string, unknown> | null {
  const x = parse(text);
  return rec(x) ? x : null;
}
