import * as fs from "node:fs";
import type { Kind } from "../../protocol/model.ts";
import * as Import from "../../lib/import.ts";
import { get } from "../../lib/json.ts";
import { Memory, type Msg as Log } from "../memory/memory.ts";

export type Body = { fh: fs.promises.FileHandle; size: number };

const PAIR = 200;

const READ = 2 ** 20;

export async function read(body: Body, at: number, n: number): Promise<Buffer<ArrayBuffer>> {
  const buf = Buffer.alloc(n);
  const got = await body.fh.read(buf, 0, n, at);
  return buf.subarray(0, got.bytesRead);
}

async function* pieces(body: Body, at: number, cut: (text: string) => string[]): AsyncGenerator<[string[], boolean]> {
  const dec = new TextDecoder();
  let rest = "";
  do {
    const buf = await read(body, at, READ);
    at += buf.length;
    const all = cut(rest + dec.decode(buf, { stream: at < body.size }));
    rest = at < body.size ? all.pop() ?? "" : "";
    if (rest.length > READ) {
      throw new Error("A line over " + READ + " characters: no import sends it.");
    }
    yield [all, at < body.size];
  } while (at < body.size);
}

// an import's messages, each joined again from its pages, a line each:
// memory pages it as a chat's (Memory.pages)
async function* reads(body: Body): AsyncGenerator<Log[]> {
  let open: Log | null = null;
  for await (const [lines] of pieces(body, 0, (text) => text.split("\n"))) {
    const out: Log[] = [];
    for (const m of lines.filter((line) => line !== "").map((line) => imported(JSON.parse(line)))) {
      if (open !== null && m.page === true && m.kind === open.kind) {
        open.text += m.text;
        continue;
      }
      out.push(...(open === null ? [] : [open]));
      open = { ...m, page: undefined };
    }
    yield out;
  }
  yield open === null ? [] : [open];
}

export async function* fresh(body: Body, done: Import.Done): AsyncGenerator<Log[]> {
  let note: Log | null = null;
  let last: string | undefined;
  for await (const msgs of reads(body)) {
    const out: Log[] = [];
    for (const m of msgs) {
      if (m.kind === "note") {
        [note, last] = [m, done[Import.import_key(m)]];
      } else if (Import.import_new(m, last)) {
        out.push(...(note === null ? [] : [note]), m);
        note = null;
      }
    }
    yield out;
  }
}

export function done(mem: Memory): Import.Done {
  const done: Import.Done = {};
  let key = "";
  for (let i = 0; i < mem.count; i++) {
    const m = Memory.at(mem, i);
    if (m.imported && m.kind === "note") {
      key = Import.import_key(m);
    } else if (m.imported && m.date > (done[key] ?? "")) {
      done[key] = m.date;
    }
  }
  return done;
}

function imported(x: unknown): Log {
  const kinds: Kind[] = ["user", "reply", "tool", "echo", "note"];
  const kind = kinds.find((k) => k === get(x, "kind"));
  if (kind === undefined) {
    throw new Error("An import has no kind " + String(get(x, "kind")) + ".");
  }
  const [text, when, of, tool] = [get(x, "text"), String(get(x, "date")), get(x, "of"), get(x, "tool")];
  if (typeof text !== "string") {
    throw new Error("An import has a " + kind + " message with no text.");
  }
  const date = Number.isNaN(Date.parse(when)) ? undefined : new Date(when).toISOString();
  const pair = (y: unknown) => (typeof y === "string" && y.length <= PAIR ? y : undefined);
  const result = get(x, "result");
  const call = kind === "tool" && typeof result === "number" && Number.isInteger(result) && result >= 0 ? { result } : {};
  return { kind, text, date, more: get(x, "more") === true, ...(get(x, "page") === true ? { page: true } : {}), of: pair(of), tool: pair(tool), ...call };
}
