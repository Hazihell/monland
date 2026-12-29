import * as fs from "node:fs";
import { z } from "zod";
import type { Again, Ask, Block, End as Answered, Event, Img, Kind, Say, Whose, ModelCall } from "../../protocol/model.ts";
import { AskAI, Limit, Models } from "../model/model.ts";
import { clip_page, text_pages } from "../../lib/clip.ts";
import * as config from "../config/config.ts";
import { Disk } from "../disk/disk.ts";
import { err_why } from "../../lib/err.ts";
import type { LoginHash } from "../../lib/ids.ts";
import { parse } from "../../lib/json.ts";
import { KIND } from "../../protocol/hold.ts";
import { Prompts } from "../team/team.ts";
import { again_said, DAY, day_here, day_utc, second_here } from "../../lib/time.ts";
import { type Timer, timer_stored } from "../../lib/timer.ts";
import { TIMER } from "../../lib/timer-stored.ts";
import { OVERVIEW_LINES, type Queued } from "../../protocol/app.ts";
import { MEDIA, FIT, HEAD, IMAGE, image_kind, media_ext, PIXELS, STORED } from "../../lib/media.ts";
import type { Run } from "../../lib/pick.ts";
import { json_as, move_over, read_json } from "../write/write.ts";

// from: another mon's message, whose it is; origin: the chat its chain
// of messages started in; call: the user's /name ran its skill, as the mon's
// skill tool would: that call's message, logged right after it
export type Pending = Queued & { images: string[]; act?: string; from?: string; origin?: string; call?: { of: string; text: string; result: number } };

export const TOKEN = 3;

type Root = Msg & { i: number; size: number; date: string };

// from: the mon whose message it is, by id
// replay_key: what a held call's event that made it is known by (MonTurn), so a
// replay after a restart doesn't log it twice
export type Msg = { kind: Kind; text: string; date?: string; images?: string[]; imported?: boolean; line?: string; more?: boolean; page?: boolean; act?: string; from?: string; replay_key?: string; signed_out?: Whose } & Pair;

// result: a tool call's message holds its result too, after the newline
// at result in its whole text
export type Pair = { of?: string; tool?: string; result?: number };

type Part = { l: number; i: number };

type View = { parts: Part[]; size: number; batch: boolean; high: number };

type Sum = Part & { kind: Served };
type Served = "summary" | "import";

export type Share = Omit<Ask, "blocks">;

export type Room = { take: (n: number) => string | null; wrote: (n: number) => void; end: () => void };

type Stream = "main" | "tree";

type End = [number, number];

type Slot = { k: number; at: number; day: number; length: number } | null;

const KEPT = z.object({ parts: z.array(z.tuple([z.number(), z.number()])), batch: z.boolean() });

type Kept = z.infer<typeof KEPT>;

const PICKED = z.looseObject({ vendor: z.string(), model: z.string(), effort: z.string(), speed: z.string(), profile: z.string().optional() });

export type Picked = { vendor: string; model: string; effort: string; speed: string; profile?: string };

const SENT = z.object({ id: z.string(), login: z.string().brand<"LoginHash">(), host: z.string() });

// a command a computer was sent (id: the request's; login, host: which
// computer), its answer or its end not in yet
export type Sent = { id: string; login: LoginHash; host: string };

const SAVED = KEPT.extend({
  seen: KEPT, pick: PICKED.nullable(), goal: z.string().nullable(), work: z.array(z.string()), timers: z.array(TIMER), conversation: z.number().nullable(),
  overview: z.boolean(), overview_lines: z.number(), manage: z.boolean().nullable(), used: z.number().nullable(), used_at: z.number(), origin: z.string().nullable(),
  sent: z.array(SENT).optional(),
});

type Saved = z.input<typeof SAVED>;

const PENDING: z.ZodType<Pending> = z.looseObject({
  kind: KIND, text: z.string(), images: z.array(z.string()), act: z.string().optional(), from: z.string().optional(), origin: z.string().optional(),
  call: z.looseObject({ of: z.string(), text: z.string(), result: z.number() }).optional(),
});

// mon: the run's inbox, as it was last; parked: what came for an archived
// mon, delivered on its restore
const QUEUES = z.object({ mon: z.array(PENDING), parked: z.array(PENDING) });

type Queues = z.infer<typeof QUEUES>;

const REC = z.looseObject({ i: z.number().optional(), l: z.number().optional(), act: z.string().optional(), ans: z.looseObject({}).optional() });

type Rec = { i?: number; l?: number; act?: string; ans?: object };

const ROOT: z.ZodType<Root> = z.looseObject({
  kind: KIND, text: z.string(), i: z.number(), size: z.number(), date: z.string(), images: z.array(z.string()).optional(), imported: z.boolean().optional(), line: z.string().optional(),
  more: z.boolean().optional(), page: z.boolean().optional(), act: z.string().optional(), from: z.string().optional(), replay_key: z.string().optional(),
  signed_out: z.looseObject({ provider: z.string(), account: z.string() }).optional(), of: z.string().optional(), tool: z.string().optional(), result: z.number().optional(),
});

const UNREAD: Msg = { kind: "note", text: "(A message this version of Monland can't read.)", date: new Date(0).toISOString() };

const NODE_REC = z.looseObject({ text: z.string() });

type Logs = {
  dir    : string;
  fds    : Map<string, number>;
  count  : number;
  open   : number;
};

// overview: each turn sees overview_lines of the other mons' memories
type Chosen = {
  pick           : Picked | null;
  goal           : string | null;
  conversation   : number | null;
  overview       : boolean;
  overview_lines : number;
  // manage: may use the mons tool (null: only the first)
  manage         : boolean | null;
  talked         : Map<number, number>;
  used           : number | null;
  used_at        : number;
  work           : string[];
  timers         : Timer[];
  sent           : Sent[];
  origin         : string | null;
};

type Unlogged = {
  queue  : Pending[];
  parked : Pending[];
};

type Tree = {
  nodes  : Map<number, string>;
  view   : View;
  seen   : View;
  ready  : number[][][];
  busy   : Map<number, number>;
  sides  : Map<number, number>;
  calls  : Map<ModelCall, Sum>;
  hold   : Array<string | null>;
  done   : boolean;
  wait   : Set<() => void>;
  again  : Again | null;
};

type Hooks = {
  share  : () => Omit<Share, keyof Run>;
  made?  : (l: number, i: number) => void;
  name?  : () => string;
  acted  : (id: string, ans: object) => void;
};

export type Memory = Logs & Chosen & Unlogged & Tree & Hooks;

const NODE  = 512;
const PART_BEGINS = 150;
export const JOBS = 64;

const LOGGED = 60e3;

const FAILED = new Map<string, number>();
const TRIES = 5;
const VIEW_HIGH = 128000;

const TALK_SHARE_OF_WINDOW = 3 / 4;
const BLOCK = 4;

const SLOT  = 16;

const FDS   = 8;

// Anthropic takes 32 MB a request, 20 images at full size: 20 of IMAGE
// bytes (lib/media.ts), in base64
const PICS   = 20;

const PIECE = 2 ** 20;

const NODE_RULER = "-".repeat(NODE);


const IMAGES = "/images/";

const MEDIA_DIR = "/media/";

const PAGE_MAX = 4 * 2 ** 20;


export namespace Memory {

  export function load(dir: string, share: Memory["share"], acted: Memory["acted"]): Memory {
    fs.mkdirSync(dir, { recursive: true });
    const mem: Memory = {
      dir, fds: new Map(), count: 0, open: 0, pick: null, goal: null, conversation: null, overview: false, overview_lines: OVERVIEW_LINES, manage: null, talked: new Map(), used: null, used_at: 0, work: [], timers: [], sent: [], origin: null, queue: [], parked: [], nodes: new Map(), ready: [[], []],
      view: { parts: [], size: 0, batch: false, high: VIEW_HIGH }, seen: { parts: [], size: 0, batch: false, high: config.section("memory").summary_context },
      busy: new Map(), sides: new Map(), calls: new Map(), hold: [null, "paused"], done: false, wait: new Set(), share, acted, again: null,
    };
    const stored = read_or_set_aside(dir + "/chat.json", SAVED);
    mem.pick = stored?.pick ?? null;
    mem.goal = stored?.goal ?? null;
    mem.conversation = stored?.conversation ?? null;
    mem.overview = stored?.overview ?? false;
    mem.overview_lines = stored?.overview_lines ?? OVERVIEW_LINES;
    mem.manage = stored?.manage ?? null;
    mem.used = stored?.used ?? null;
    mem.work = stored?.work ?? [];
    mem.timers = stored?.timers ?? [];
    mem.sent = stored?.sent ?? [];
    mem.origin = stored?.origin ?? null;
    const queued = read_or_set_aside(dir + "/queue.json", QUEUES);
    mem.queue = queued?.mon ?? [];
    mem.parked = queued?.parked ?? [];
    index(mem, "main");
    index(mem, "tree");
    mem.count = fs.statSync(dir + "/main.index").size / SLOT;
    while (message(mem, mem.count - 1)?.more) {
      mem.count -= 1;
    }
    mem.used_at = stored?.used_at ?? mem.count;
    open(mem, mem.view, stored);
    open(mem, mem.seen, stored?.seen ?? null);
    roots(mem.count).flatMap((part) => unmade(mem, part)).forEach((part) => ready(mem, part, true));
    fit(mem);
    save(mem);
    return mem;
  }

  function read_or_set_aside<T>(file: string, schema: z.ZodType<T>): T | null {
    try {
      return read_json(file, schema);
    } catch (err) {
      console.error("monland: " + err_why(err) + ". It's kept as " + file + ".bad, and the chat goes on without what it held");
      move_over(file, file + ".bad");
      return null;
    }
  }

  function open(mem: Memory, view: View, kept: Kept | null): void {
    const keys = kept === null ? null : new Set(kept.parts.map(([l, i]) => slot(l, i)));
    view.parts = roots(mem.count).flatMap((part) => down(mem, part, keys));
    view.size = view.parts.reduce((n, part) => n + size(mem, part), 0);
    view.batch = kept?.batch ?? false;
  }

  export function save(mem: Memory): void {
    const file = mem.dir + "/chat.json";
    const [chat, seen] = [mem.view, mem.seen].map((view): Kept => ({ parts: view.parts.map((part) => [part.l, part.i]), batch: view.batch }));
    fs.writeFileSync(file + ".new", JSON.stringify({ ...chat, seen, pick: mem.pick, goal: mem.goal, conversation: mem.conversation, overview: mem.overview, overview_lines: mem.overview_lines, manage: mem.manage, used: mem.used, used_at: mem.used_at, work: mem.work, timers: mem.timers.map(timer_stored), sent: mem.sent, origin: mem.origin } satisfies Saved));
    move_over(file + ".new", file);
    void Disk.wrote(file);
  }

  export function save_queue(mem: Memory): void {
    const file = mem.dir + "/queue.json";
    fs.writeFileSync(file + ".new", JSON.stringify({ mon: mem.queue, parked: mem.parked } satisfies Queues));
    move_over(file + ".new", file);
    void Disk.wrote(file);
  }

  // the stream's index brought up to its files, which hold the truth,
  // from wherever a crash left the tail of either
  function index(mem: Memory, stream: Stream): void {
    const file = mem.dir + "/" + stream + ".index";
    fs.mkdirSync(mem.dir + "/" + stream, { recursive: true });
    const fd = fs.openSync(file, fs.existsSync(file) ? "r+" : "w+");
    try {
      const end = resume(mem, stream, fd);
      const days = fs.readdirSync(mem.dir + "/" + stream).map((f) => Date.parse(f.slice(0, 10)) / DAY);
      for (const day of days.filter((day) => day >= end[0]).sort((a, b) => a - b)) {
        scan(mem, stream, day, day === end[0] ? end[1] : 0, fd);
      }
      if (stream === "main") {
        fs.ftruncateSync(fd, sound(stream, filled(fd)).length * SLOT);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  // where to read the stream's files from again: just past the last line
  // a sound slot points to that is whole and that slot's own, each slot to
  // a line from there on cleared for the files to fill again
  function resume(mem: Memory, stream: Stream, fd: number): End {
    const slots = filled(fd);
    const last = sound(stream, slots).filter((s) => s !== null).sort((a, b) => b.day - a.day || b.at - a.at).find((s) => owns(mem, stream, s));
    const end: End = last === undefined ? [0, 0] : [last.day, last.at + last.length + 1];
    for (const s of slots) {
      if (s !== null && (s.day > end[0] || (s.day === end[0] && s.at >= end[1]))) {
        fs.writeSync(fd, Buffer.alloc(SLOT), 0, SLOT, s.k * SLOT);
      }
    }
    return end;
  }

  // main's messages follow each other, so its slots end at its first empty one
  function sound(stream: Stream, slots: Slot[]): Slot[] {
    const empty = slots.indexOf(null);
    return stream === "main" && empty >= 0 ? slots.slice(0, empty) : slots;
  }

  // the index's whole slots, null where empty
  function filled(fd: number): Slot[] {
    const index = pread(fd, 0, fs.fstatSync(fd).size);
    return Array.from({ length: Math.floor(index.length / SLOT) }, (_, k) => {
      const day = index.readUInt32LE(k * SLOT + 8);
      return day === 0 ? null : { k, at: index.readDoubleLE(k * SLOT), day, length: index.readUInt32LE(k * SLOT + 12) };
    });
  }

  function owns(mem: Memory, stream: Stream, s: NonNullable<Slot>): boolean {
    try {
      const file = path(mem, stream, s.day);
      if (s.at + s.length >= fs.statSync(file).size) {
        return false;
      }
      const line = slice(file, s.at, s.length + 1);
      const rec = REC.safeParse(parse(line.toString("utf8", 0, s.length))).data;
      return line[s.length] === 10 && rec?.i !== undefined && slot_of(stream, rec.l ?? 0, rec.i) === s.k;
    } catch {
      return false;
    }
  }

  function slot_of(stream: Stream, l: number, i: number): number {
    return stream === "main" ? i : slot(l, i);
  }

  function scan(mem: Memory, stream: Stream, day: number, at: number, fd: number): void {
    const file = path(mem, stream, day);
    const data = slice(file, at, fs.statSync(file).size - at);
    let k = 0;
    for (let nl = data.indexOf(10); nl >= 0; nl = data.indexOf(10, k)) {
      const line = data.subarray(k, nl).toString("utf8");
      const rec = REC.safeParse(parse(line)).data;
      if (rec === undefined && line !== "") {
        console.error("skipped a line of " + file + ": this version can't read it");
      }
      if (rec !== undefined) {
        place(mem, fd, stream, rec, day, at + k, nl - k);
      }
      k = nl + 1;
    }
    if (k < data.length) {
      console.error("skipped the last line of " + file + ": cut short");
      fs.appendFileSync(file, "\n");
    }
  }

  function slot(l: number, i: number): number {
    return (2 * i + 1) * 2 ** l - 1;
  }

  function place(mem: Memory, fd: number, stream: Stream, rec: Rec, day: number, at: number, length: number): void {
    const buf = Buffer.alloc(SLOT);
    if (rec.act !== undefined) {
      mem.acted(rec.act, rec.ans ?? {});
    }
    if (rec.i === undefined) {
      return;
    }
    buf.writeDoubleLE(at, 0);
    buf.writeUInt32LE(day, 8);
    buf.writeUInt32LE(length, 12);
    fs.writeSync(fd, buf, 0, SLOT, slot_of(stream, rec.l ?? 0, rec.i) * SLOT);
  }

  function read<T>(mem: Memory, stream: Stream, slot: number, schema: z.ZodType<T>, or: () => T | null): T | null {
    const rec = pread(fd(mem, mem.dir + "/" + stream + ".index"), slot * SLOT, SLOT);
    const day = rec.length < SLOT ? 0 : rec.readUInt32LE(8);
    if (day === 0) {
      return null;
    }
    const line = pread(fd(mem, path(mem, stream, day)), rec.readDoubleLE(0), rec.readUInt32LE(12));
    const at = "record " + slot + " in " + path(mem, stream, day);
    return Disk.readable([line], (l) => json_as(at, schema, l.toString("utf8")))[0] ?? or();
  }

  function fd(mem: Memory, file: string): number {
    const fd = mem.fds.get(file) ?? fs.openSync(file, "r");
    mem.fds.delete(file);
    mem.fds.set(file, fd);
    for (const [old, gone] of mem.fds) {
      if (mem.fds.size <= FDS) {
        break;
      }
      fs.closeSync(gone);
      mem.fds.delete(old);
    }
    return fd;
  }

  function pread(fd: number, at: number, n: number): Buffer {
    const buf = Buffer.alloc(n);
    return buf.subarray(0, fs.readSync(fd, buf, 0, n, at));
  }

  function slice(file: string, at: number, n: number): Buffer {
    const fd = fs.openSync(file, "r");
    try {
      return pread(fd, at, n);
    } finally {
      fs.closeSync(fd);
    }
  }

  function path(mem: Memory, stream: Stream, day: number): string {
    return mem.dir + "/" + stream + "/" + day_utc(day * DAY) + ".jsonl";
  }

  export function log(mem: Memory, stream: Stream, recs: Rec[]): void {
    const day = Date.parse(day_here()) / DAY;
    const lines = recs.map((rec) => JSON.stringify(rec));
    let at = append(path(mem, stream, day), lines);
    const fd = fs.openSync(mem.dir + "/" + stream + ".index", "r+");
    try {
      for (const [k, line] of lines.entries()) {
        place(mem, fd, stream, recs[k], day, at, bytes(line));
        at += bytes(line) + 1;
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  function append(file: string, lines: string[]): number {
    const fd = fs.openSync(file, "a");
    try {
      const at = fs.fstatSync(fd).size;
      fs.writeSync(fd, lines.map((line) => line + "\n").join(""));
      return at;
    } finally {
      fs.closeSync(fd);
      void Disk.wrote(file);
    }
  }

  export function bytes(text: string): number {
    return Buffer.byteLength(text, "utf8");
  }

  function root(i: number, msg: Msg): Root {
    const date   = msg.date ?? new Date().toISOString();
    const images = msg.images?.length ? msg.images : undefined;
    const root: Root = { ...msg, text: msg.text.toWellFormed(), i, size: 0, date, images };
    root.size = bytes(show(root));
    return root;
  }

  function show(root: Root): string {
    const pics = (root.images ?? []).map((name) => "\n[image images/" + name + "]");
    const who  = root.imported && (root.kind === "reply" || root.kind === "tool") ? "ai" : root.kind;
    return who + ": " + root.text + pics.join("");
  }

  // a call's message as its call, and its result when it holds one
  export function call_of(m: { text: string; result?: number }): { text: string; echo?: string } {
    return m.result === undefined ? { text: m.text } : { text: m.text.slice(0, m.result), echo: m.text.slice(m.result + 1) };
  }

  export function message(mem: Memory, i: number): Root | null {
    return Number.isInteger(i) && i >= 0 && i < mem.count ? read(mem, "main", i, ROOT, () => root(i, UNREAD)) : null;
  }

  export function at(mem: Memory, i: number): Root {
    const root = message(mem, i);
    if (root === null) {
      throw new Error("the chat has no message #" + i);
    }
    return root;
  }

  export function push(mem: Memory, msgs: Msg[]): Root[] {
    const roots = msgs.flatMap(pages).map((msg, k) => root(mem.count + mem.open + k, msg));
    const done = roots.findLastIndex((root) => !root.more) + 1;
    const ids = Array.from({ length: done === 0 ? 0 : mem.open + done }, (_, k) => mem.count + k);
    log(mem, "main", roots);
    mem.open += roots.length - ids.length;
    mem.count += ids.length;
    ids.forEach((i) => ready(mem, { l: 0, i }, true));
    fit(mem, true);
    pump(mem);
    return roots;
  }

  // a message's pages, all of its date
  function pages(msg: Msg): Msg[] {
    const date = msg.date ?? new Date().toISOString();
    const texts = text_pages(msg.text, msg.kind, msg.result);
    const pics = msg.images ?? [];
    const n = Math.max(texts.length, Math.ceil(pics.length / PICS));
    return Array.from({ length: n }, (_, k) => {
      const end = Math.max(0, pics.length - (n - 1 - k) * PICS);
      const images = pics.slice(Math.max(0, end - PICS), end);
      const more = k < n - 1 || msg.more === true ? true : undefined;
      const act = k === n - 1 ? msg.act : undefined;
      const page = k > 0 || msg.page === true ? true : undefined;
      return { ...msg, date, text: texts[k - n + texts.length] ?? "", images, line: k === 0 ? msg.line : undefined, result: k === 0 ? msg.result : undefined, more, page, act };
    });
  }

  export function whole(mem: Memory, from: number): number {
    let [k, size, pics] = [mem.count, 0, 0];
    for (; k > from; k--) {
      const root = at(mem, k - 1);
      size += root.size;
      pics += root.images?.length ?? 0;
      if (k < mem.count && (size > VIEW_HIGH || pics > PICS)) {
        return k;
      }
    }
    return k;
  }

  export function say(mem: Memory, a: number, b: number): Say {
    const ids = Array.from({ length: b - a }, (_, k) => a + k);
    const text = ids.map((id) => at(mem, id).text).join("");
    return { text, imgs: ids.flatMap((id) => images(mem, id)) };
  }

  export async function image_add(mem: Memory, bytes: Buffer): Promise<string | null> {
    const kind = image_kind(bytes);
    if (kind === null) {
      return null;
    }
    const img = new Bun.Image(bytes);
    const size = await img.metadata().catch(() => null);
    if (size === null) {
      return null;
    }
    const hash = new Bun.CryptoHasher("sha256");
    for (let at = 0; at < bytes.length; at += PIECE) {
      hash.update(bytes.subarray(at, at + PIECE));
      await new Promise((ok) => setImmediate(ok));
    }
    const name = hash.digest("hex").slice(0, 16) + "." + kind.split("/")[1];
    const k = Math.min(1, FIT / Math.max(size.width, size.height));
    const fit = (k < 1 || bytes.length > IMAGE) && size.width * size.height <= PIXELS;
    fs.mkdirSync(mem.dir + IMAGES, { recursive: true });
    if (fit) {
      const out = await img.resize(Math.round(size.width * k), Math.round(size.height * k)).jpeg({ quality: 85 }).bytes().catch(() => null);
      if (out === null) {
        return null;
      }
      await Bun.write(mem.dir + IMAGES + name + ".jpg", out);
      void Disk.wrote(mem.dir + IMAGES + name + ".jpg");
    }
    await Bun.write(mem.dir + IMAGES + name, bytes);
    void Disk.wrote(mem.dir + IMAGES + name);
    return name;
  }

  export async function media_add(mem: Memory, body: ReadableStream<Uint8Array>, file: string, room: Room): Promise<{ name: string } | { error: string }> {
    const named = media_ext(file);
    fs.mkdirSync(mem.dir + MEDIA_DIR, { recursive: true });
    const tmp = mem.dir + MEDIA_DIR + ".up-" + crypto.randomUUID();
    const out = await fs.promises.open(tmp, "wx");
    const hash = new Bun.CryptoHasher("sha256");
    const reader = body.getReader();
    let [size, head, done] = [0, Buffer.alloc(0), false];
    try {
      for (let got = await reader.read(); !got.done; got = await reader.read()) {
        const piece = got.value;
        size += piece.length;
        const why = named === "html" && size > PAGE_MAX ? file + " is over the " + PAGE_MAX / 2 ** 20 + " MB a page may be." : room.take(piece.length);
        if (why !== null) {
          return { error: why };
        }
        head = head.length < HEAD ? Buffer.concat([head, piece]).subarray(0, HEAD) : head;
        hash.update(piece);
        await out.write(piece);
        room.wrote(piece.length);
      }
      done = true;
      const sniffed = image_kind(head)?.split("/")[1] ?? null;
      const picture = (MEDIA.get(named) ?? "").startsWith("image/") && named !== "svg";
      if (picture && sniffed === null) {
        return { error: file + " isn't the image its name says." };
      }
      const ext = picture || named === "" ? sniffed ?? "bin" : named;
      await out.close();
      const name = hash.digest("hex").slice(0, 16) + "." + ext;
      fs.renameSync(tmp, mem.dir + MEDIA_DIR + name);
      await Disk.wrote(mem.dir + MEDIA_DIR + name);
      return { name };
    } finally {
      if (!done) {
        reader.cancel().catch(() => {});
      }
      await out.close().catch(() => {});
      fs.rmSync(tmp, { force: true });
      room.end();
    }
  }

  export function media_dir(mem: Memory): string {
    return mem.dir + MEDIA_DIR;
  }

  export function media_file(mem: Memory, name: string): string | null {
    const file = mem.dir + MEDIA_DIR + name;
    return STORED.test(name) && fs.existsSync(file) ? file : image_file(mem, name);
  }

  // another mon's stored file, kept in this one's store too
  export function media_keep(mem: Memory, file: string, name: string): void {
    const to = mem.dir + MEDIA_DIR + name;
    if (!fs.existsSync(to)) {
      fs.mkdirSync(mem.dir + MEDIA_DIR, { recursive: true });
      try {
        fs.linkSync(file, to);
      } catch {
        fs.copyFileSync(file, to);
      }
    }
  }

  export function image_file(mem: Memory, name: string): string | null {
    const file = mem.dir + IMAGES + name;
    return /^[0-9a-f]{16}\.(png|jpeg|gif|webp)$/.test(name) && fs.existsSync(file) ? file : null;
  }

  export function images(mem: Memory, id: number): Img[] {
    return images_named(mem, message(mem, id)?.images ?? []);
  }

  export function images_named(mem: Memory, all: string[]): Img[] {
    const names = all.filter((name) => image_file(mem, name) !== null);
    return names.map((name) => {
      const fit = fs.existsSync(mem.dir + IMAGES + name + ".jpg");
      const data = fs.readFileSync(mem.dir + IMAGES + name + (fit ? ".jpg" : "")).toString("base64");
      return { type: fit ? "image/jpeg" : "image/" + name.split(".")[1], data, name };
    });
  }

  function built(mem: Memory, l: number, i: number): boolean {
    return mem.nodes.has(slot(l, i));
  }

  export function node(mem: Memory, part: Part): string | null {
    const at = slot(part.l, part.i);
    return mem.nodes.get(at) ?? read(mem, "tree", at, NODE_REC, () => null)?.text ?? null;
  }

  export function roots(count: number): Part[] {
    const out: Part[] = [];
    for (let l = 30, id = 0; l >= 0; l--) {
      if (id + 2 ** l <= count) {
        out.push({ l, i: id / 2 ** l });
        id += 2 ** l;
      }
    }
    return out;
  }

  function down(mem: Memory, part: Part, keys: Set<number> | null): Part[] {
    const key = slot(part.l, part.i);
    const text = node(mem, part);
    if (text !== null) {
      mem.nodes.set(key, text);
    }
    if (part.l === 0 || (text !== null && (keys === null || keys.has(key)))) {
      return [part];
    }
    return halves(part).flatMap((half) => down(mem, half, keys));
  }

  export function halves(part: Part): Part[] {
    return part.l === 0 ? [] : [{ l: part.l - 1, i: 2 * part.i }, { l: part.l - 1, i: 2 * part.i + 1 }];
  }

  function source(mem: Memory, l: number, i: number): string | null {
    if (l === 0) {
      const root = message(mem, i);
      return root === null ? null : root.line ?? part_of(mem, i) + show(root);
    }
    const [a, b] = halves({ l, i }).map((half) => node(mem, half));
    return a === null || b === null ? null : flat(a) + "\n" + flat(b);
  }

  // a later page of a split message is summarized before the ones before
  // it are in view: it says whose part it is and how that one begins
  function part_of(mem: Memory, i: number): string {
    const [a, b] = pages_of(mem, i);
    if (a === i) {
      return "";
    }
    const first = at(mem, a);
    return "[part " + (i - a + 1) + " of " + (b - a) + " of message " + a + ", " + first.kind + ", which begins: " + flat(first.text).slice(0, PART_BEGINS) + "…]\n";
  }

  // the pages [a, b) of the message page i is one of
  export function pages_of(mem: Memory, i: number): [number, number] {
    let [a, b] = [i, i + 1];
    while (a > 0 && page_of(at(mem, a - 1), at(mem, a))) {
      a--;
    }
    while (b < mem.count && page_of(at(mem, b - 1), at(mem, b))) {
      b++;
    }
    return [a, b];
  }

  // a later page is marked (Memory.pages); one logged before that mark is
  // after a "more" page of the same kind and date, but an import marks every
  // message "more", so an unmarked import is a message of its own
  function page_of(up: Msg, m: Msg): boolean {
    if (m.page !== undefined) {
      return m.page;
    }
    return m.imported !== true && up.more === true && up.kind === m.kind && up.date === m.date;
  }

  function ctx(l: number, i: number): number {
    return l === 0 ? i : (i + 1) * 2 ** l;
  }

  export function first(mem: Memory, k = 0, side = 0): number {
    return (mem.ready[side][0] ?? [])[k] ?? mem.count;
  }

  export function unbuilt(mem: Memory, end: number): number {
    const queue = mem.ready[0][0] ?? [];
    const k = queue.findIndex((i) => i >= end);
    return k < 0 ? queue.length : k;
  }

  function ready(mem: Memory, { l, i }: Part, on: boolean): void {
    const queue = (mem.ready[side(mem, l, i)][l] ??= []);
    let [a, z] = [0, queue.length];
    while (a < z) {
      const m = (a + z) >> 1;
      [a, z] = queue[m] < i ? [m + 1, z] : [a, m];
    }
    if (on !== (queue[a] === i)) {
      queue.splice(a, on ? 0 : 1, ...(on ? [i] : []));
    }
  }

  function side(mem: Memory, l: number, i: number): number {
    const last = (i + 1) * 2 ** l - 1;
    const side = mem.sides.get(last) ?? (message(mem, last)?.imported === true ? 1 : 0);
    mem.sides.set(last, side);
    return side;
  }

  export function pump(mem: Memory): void {
    if (store_fitting_at_once(mem)) {
      fit(mem);
    }
  }

  function store_fitting_at_once(mem: Memory): boolean {
    let stored = false;
    for (let fitting = start_jobs(mem); fitting.length > 0 && !mem.done; fitting = start_jobs(mem)) {
      store(mem, fitting);
      stored = true;
    }
    return stored;
  }

  function start_jobs(mem: Memory): Array<Part & { text: string }> {
    const free: Array<Part & { text: string }> = [];
    for (const side of [0, 1].filter((side) => mem.hold[side] === null)) {
      const end = first(mem, JOBS - 1, side);
      const next: Part[] = [];
      mem.ready[side].forEach((queue, l) => {
        for (let k = 0; k < queue.length && ctx(l, queue[k]) <= end; k++) {
          next.push({ l, i: queue[k] });
        }
      });
      next.sort((a, b) => ctx(a.l, a.i) - ctx(b.l, b.i) || b.l - a.l);
      for (const { l, i } of next) {
        if (mem.done || running(mem, side) >= JOBS) {
          break;
        }
        const text = mem.busy.has(slot(l, i)) ? null : source(mem, l, i);
        if (text !== null && bytes(text) <= NODE) {
          free.push({ l, i, text });
        } else if (text !== null) {
          job(mem, l, i, text);
        }
      }
    }
    return free;
  }

  export function pause(mem: Memory): void {
    mem.hold[1] = "paused";
    mem.calls.forEach((sum, call) => sum.kind === "import" && call.stop());
  }

  function unmade(mem: Memory, part: Part): Part[] {
    if (built(mem, part.l, part.i)) {
      return [];
    }
    const pair = halves(part);
    const here = pair.every((half) => built(mem, half.l, half.i)) ? [part] : [];
    return [...here, ...pair.flatMap((half) => unmade(mem, half))];
  }

  function running(mem: Memory, side: number): number {
    return [...mem.busy.values()].filter((n) => n === side).length;
  }

  function job(mem: Memory, l: number, i: number, text: string): void {
    const key = slot(l, i);
    mem.busy.set(key, side(mem, l, i));
    build(mem, l, i, text).finally(() => {
      mem.busy.delete(key);
      pump(mem);
      fit(mem);
    }).catch((err: unknown) => {
      console.error("summary: node " + l + "/" + i + ": " + err_why(err));
    });
  }

  export function wake(mem: Memory): void {
    mem.calls.forEach((_, call) => call.wake());
  }

  export function stop(mem: Memory): void {
    mem.done = true;
    mem.calls.forEach((_, call) => call.stop());
    mem.fds.forEach((fd) => fs.closeSync(fd));
    mem.fds.clear();
  }

  async function build(mem: Memory, l: number, i: number, text: string): Promise<void> {
    const input = { text: task(l, i) + text + "\n</input>", mark: false };
    const upto = Math.min(ctx(l, i), first(mem, 0, side(mem, l, i)));
    const blocks = [...view(mem, upto, last(mem, before(mem.seen.parts, upto), config.section("memory").summary_context)), input];
    const { lines, end } = await ask_till_fits(mem, l, i, blocks);
    if (lines.length === 0 && cut_short(end)) {
      throw new Error(end.text);
    }
    if (lines.length === 0) {
      console.error("summary: node " + l + "/" + i + ": " + (end.ok ? "an empty line" : end.text) + "; clipped");
    }
    const line = lines.length === 0 ? cut(flat(text)) : shortest(lines);
    store(mem, [{ l, i, text: line }]);
  }

  async function ask_till_fits(mem: Memory, l: number, i: number, blocks: Block[]): Promise<{ lines: string[]; end: Answered }> {
    const lines: string[] = [];
    let end = await summary_call(mem, l, i, ask(mem, l, i, blocks));
    while (end.ok && end.text.trim() !== "") {
      const line = end.text.trim();
      lines.push(line);
      if (bytes(line) <= NODE || lines.length === TRIES || mem.done) {
        break;
      }
      const note = { text: over(line), mark: false };
      end = await summary_call(mem, l, i, ask(mem, l, i, [...blocks, note]));
    }
    return { lines, end };
  }

  function cut_short(end: Answered): boolean {
    return !end.ok && end.failure.$ !== "fail";
  }

  function shortest(lines: string[]): string {
    return lines.reduce((a, b) => (bytes(b) < bytes(a) ? b : a));
  }

  function served(mem: Memory, l: number, i: number): Served {
    return side(mem, l, i) === 1 ? "import" : "summary";
  }

  function store(mem: Memory, parts: Array<Part & { text: string }>): void {
    log(mem, "tree", parts.map(({ l, i, text }) => ({ l, i, text, size: bytes(text) })));
    for (const { l, i, text } of parts) {
      ready(mem, { l, i }, false);
      mem.nodes.set(slot(l, i), text);
      mem.sides.delete((i + 1) * 2 ** l - 1);
      [mem.view, mem.seen].forEach((view) => (view.size += l === 0 && i < end(view) ? bytes(text) : 0));
    }
    for (const { l, i } of parts) {
      const up = { l: l + 1, i: i >> 1 };
      if (built(mem, l, i ^ 1) && !built(mem, up.l, up.i)) {
        ready(mem, up, true);
      }
    }
    parts.forEach(({ l, i }) => mem.made?.(l, i));
  }

  function ask(mem: Memory, l: number, i: number, blocks: Block[]): ModelCall {
    const own = served(mem, l, i) === "summary";
    const repick = () => ({ ...summary_run(mem), account: mem.share().account });
    const told: { again: Again | null } = { again: null };
    return AskAI.ask({ ...mem.share(), ...repick(), blocks, patient: true, repick, yields: own ? undefined : mem.dir, who: own ? "summary" : "import" }, (ev) => heard(mem, own, ev, told));
  }

  function summary_run(mem: Memory): Run {
    return Models.run(config.section("models").summary_model, mem.share().account);
  }

  function heard(mem: Memory, own: boolean, ev: Event, told: { again: Again | null }): void {
    const tells = ev.$ === "Again" || ev.$ === "Offline";
    const failed = ev.$ === "Offline" && ev.vendor !== null ? { why: "no connection to " + ev.vendor, until: null, limit: false }
      : ev.$ === "Again" && ev.again !== null ? { ...ev.again, why: ev.again.limit ? ev.again.why : Models.why(ev.again.why, AskAI.falls(summary_run(mem)), mem.share().account) } : null;
    if (failed !== null) {
      const now = Date.now();
      const line = (own ? "summary: " : "summary (import): ") + failed.why.slice(0, 300).replace(/\.$/, "");
      FAILED.forEach((at, seen) => now - at >= LOGGED && FAILED.delete(seen));
      if (!FAILED.has(line)) {
        FAILED.set(line, now);
        console.error(line + "; asking again " + again_said(failed, now));
      }
    }
    const answered = AskAI.answers(ev);
    const asks = tells && failed === null && mem.again === told.again;
    const again = failed ?? (asks || answered ? null : mem.again);
    if (tells) {
      told.again = failed;
    }
    if (own && again !== mem.again) {
      mem.again = again;
      mem.wait.forEach((check) => check());
    }
  }

  function summary_call(mem: Memory, l: number, i: number, call: ModelCall): ModelCall["done"] {
    mem.calls.set(call, { l, i, kind: served(mem, l, i) });
    return call.done.finally(() => mem.calls.delete(call));
  }

  function task(l: number, i: number): string {
    const [a, z] = span({ l, i });
    const n = 2 ** l / 2;
    const vars = { a: a + "+" + n, b: a + n + "+" + n, id: String(a), end: String(z), limit: String(NODE), ruler: NODE_RULER };
    return Prompts.prompt(l === 0 ? "leaf" : "merge", vars) + "\n";
  }

  function cut(text: string): string {
    return Buffer.from(text, "utf8").subarray(0, NODE).toString("utf8").replace(/\uFFFD+$/, "");
  }

  function over(line: string): string {
    return Prompts.prompt("over", { bytes: String(bytes(line)), limit: String(NODE), cut: cut(line) });
  }

  function text(mem: Memory, part: Part): string {
    return mem.nodes.get(slot(part.l, part.i)) ?? Prompts.prompt("not-summarized");
  }

  function size(mem: Memory, part: Part): number {
    return built(mem, part.l, part.i) ? bytes(text(mem, part)) : 0;
  }

  function fit(mem: Memory, next = false): void {
    const gone: Part[] = [];
    let changed = false;
    const sides = [0, 1].filter((side) => mem.hold[side] === null).map((side) => first(mem, 0, side));
    mem.seen.high = config.section("memory").summary_context;
    reach(mem, mem.view, mem.count);
    reach(mem, mem.seen, Math.min(mem.count, ...sides));
    for (const view of [mem.view, mem.seen]) {
      const [parts, batch] = [view.parts.length, view.batch];
      const talk = view === mem.view ? mem.conversation : null;
      const hidden = talk === null ? 0 : unshown(mem, view, talk);
      if (view.size - hidden > view.high || (next && view.batch)) {
        const merged = merge(mem, view, talk ?? Infinity, hidden);
        if (next || merged.size - hidden <= Math.max(view.high / 2, view.size - hidden - view.high)) {
          [view.parts, view.size] = [merged.parts, merged.size];
          gone.push(...merged.gone);
        }
        view.batch = view.size - hidden > view.high / 2;
      }
      changed ||= view.parts.length !== parts || view.batch !== batch;
    }
    gone.filter((part) => !held(mem, part)).forEach((part) => mem.nodes.delete(slot(part.l, part.i)));
    if (changed) {
      save(mem);
    }
    mem.wait.forEach((check) => check());
  }

  function reach(mem: Memory, view: View, until: number): void {
    for (const part of view.parts.splice(cover(view, until))) {
      view.size -= size(mem, part);
    }
    for (let i = end(view); i < until; i++) {
      view.parts.push({ l: 0, i });
      view.size += size(mem, { l: 0, i });
    }
  }

  export function fitted(mem: Memory): Part[] {
    return mem.conversation === null || mem.view.size <= mem.view.high ? mem.view.parts : merge(mem, mem.view).parts;
  }

  function unshown(mem: Memory, view: View, talk: number): number {
    return view.parts.slice(cover(view, talk)).filter((part) => span(part)[0] >= talk).reduce((n, part) => n + size(mem, part), 0);
  }

  function end({ parts }: View): number {
    return parts.length === 0 ? 0 : span(parts[parts.length - 1])[1] + 1;
  }

  function cover({ parts }: View, id: number): number {
    let [a, z] = [0, parts.length];
    while (a < z) {
      const m = (a + z) >> 1;
      [a, z] = span(parts[m])[1] < id ? [m + 1, z] : [a, m];
    }
    return a;
  }

  function held(mem: Memory, part: Part): boolean {
    return [mem.view, mem.seen].some((view) => {
      const k = cover(view, span(part)[0]);
      return k === view.parts.length || view.parts[k].l <= part.l;
    });
  }

  function due(end: number, pair: Part): number {
    const age_in_its_halves = (end + 1) / 2 ** pair.l;
    return age_in_its_halves - pair.i;
  }

  function merge(mem: Memory, from: View, upto = Infinity, hidden = 0): { parts: Part[]; size: number; gone: Part[] } {
    const [t, low] = [end(from), from.high / 2 + hidden];
    const view: Array<Part | null> = [...from.parts];
    const gone: Part[] = [];
    const next = view.map((_, k) => k + 1);
    const prev = view.map((_, k) => k - 1);
    const heap: Array<{ d: number; k: number; a: Part; b: Part }> = [];
    const over = (x: (typeof heap)[0], y: (typeof heap)[0]) => x.d > y.d || (x.d === y.d && x.k < y.k);
    const swap = (x: number, y: number) => ([heap[x], heap[y]] = [heap[y], heap[x]]);
    const offer = (k: number) => {
      const [a, b] = [view[k], view[next[k]]];
      if (k < 0 || !a || !b || a.i % 2 !== 0 || b.l !== a.l || b.i !== a.i + 1 || span(b)[1] >= upto || !built(mem, a.l + 1, a.i / 2)) {
        return;
      }
      heap.push({ d: due(t, a), k, a, b });
      for (let x = heap.length - 1; x > 0 && over(heap[x], heap[(x - 1) >> 1]); x = (x - 1) >> 1) {
        swap(x, (x - 1) >> 1);
      }
    };
    const take = () => {
      const top = heap[0];
      const last = heap.pop();
      if (last !== undefined && heap.length > 0) {
        heap[0] = last;
        for (let x = 0; ; ) {
          const m = [x, 2 * x + 1, 2 * x + 2].reduce((m, c) => (c < heap.length && over(heap[c], heap[m]) ? c : m));
          if (m === x) {
            break;
          }
          swap(x, m);
          x = m;
        }
      }
      return top;
    };
    let total = from.size;
    view.forEach((_, k) => offer(k));
    while (heap.length > 0 && total > low) {
      const { k, a, b } = take();
      const j = next[k];
      if (view[k] !== a || view[j] !== b) {
        continue;
      }
      const up = { l: a.l + 1, i: a.i / 2 };
      total += size(mem, up) - size(mem, a) - size(mem, b);
      [view[k], view[j]] = [up, null];
      next[k] = next[j];
      prev[next[j]] = k;
      gone.push(a, b);
      offer(prev[k]);
      offer(k);
    }
    return { parts: view.filter((part) => part !== null), size: total, gone };
  }

  // a turn's wait for its memory, which first has the service asked
  // whether a usage limit its summaries wait out is gone
  export function settle(mem: Memory, end: number, signal: AbortSignal): Promise<string | null> {
    AskAI.falls(summary_run(mem)).forEach((p) => Limit.recheck({ vendor: p.vendor, account: mem.share().account }));
    return new Promise((resolve) => {
      const check = () => {
        const built = first(mem) >= end;
        const why = signal.aborted ? "Stopped." : built ? null : mem.hold[0];
        if (built || why !== null) {
          mem.wait.delete(check);
          signal.removeEventListener("abort", check);
          resolve(why);
        }
      };
      mem.wait.add(check);
      signal.addEventListener("abort", check);
      check();
    });
  }

  export function span(part: Part): [number, number] {
    const a = part.i * 2 ** part.l;
    return [a, a + 2 ** part.l - 1];
  }

  export function flat(text: string): string {
    if (!text.includes("\n")) {
      return text;
    }
    return text.replace(/\s*\n\s*/g, " ");
  }

  function ref(part: Part): string {
    return part.i * 2 ** part.l + "+" + 2 ** part.l;
  }

  export function line(part: Part, text: string): string {
    return ref(part) + "|" + flat(text);
  }

  // the newest n lines of a memory, oldest first: walking back from its
  // newest message, each the biggest line made that ends where the one
  // after it begins, at most a level above that one; a message with no
  // line yet is its start
  export function tail(mem: Memory, n: number): string[] {
    const out: string[] = [];
    for (let [end, l] = [mem.count, -1]; out.length < n && end > 0; ) {
      let up = l + 1;
      while (up > 0 && (end % 2 ** up !== 0 || node(mem, { l: up, i: end / 2 ** up - 1 }) === null)) {
        up--;
      }
      const part = { l: up, i: end / 2 ** up - 1 };
      out.push(line(part, node(mem, part) ?? cut(flat(show(at(mem, end - 1))))));
      [end, l] = [end - 2 ** up, up];
    }
    return out.reverse();
  }

  export function before(view: Part[], end: number): Part[] {
    return view.filter((part) => span(part)[1] < end);
  }

  function last(mem: Memory, parts: Part[], most: number): Part[] {
    let [k, size] = [parts.length, 0];
    for (; k > 0; k--) {
      const part = parts[k - 1];
      const n = built(mem, part.l, part.i) ? bytes(line(part, text(mem, part))) + 1 : 0;
      if (size + n > most) {
        break;
      }
      size += n;
    }
    return parts.slice(k);
  }

  export function view(mem: Memory, end = mem.count, parts = mem.view.parts, talk: number | null = null): Block[] {
    const lines = talk === null ? before(parts, end).filter((part) => built(mem, part.l, part.i)).map((part) => line(part, text(mem, part)) + "\n") : talking(mem, end, parts, talk);
    const whole = Math.floor(lines.length / BLOCK);
    const blocks: Block[] = [{ text: "<chat>\n", mark: whole === 0 }];
    for (let k = 0; k < whole; k++) {
      blocks.push({ text: lines.slice(k * BLOCK, (k + 1) * BLOCK).join(""), mark: k === whole - 1 });
    }
    blocks.push({ text: lines.slice(whole * BLOCK).join("") + "</chat>\n", mark: false });
    return blocks;
  }

  function talking(mem: Memory, end: number, parts: Part[], talk: number): string[] {
    const before = parts.flatMap((part) => upto(mem, part, Math.min(talk, end)));
    const lines = before.flatMap((part) => {
      const text = node(mem, part);
      return text === null ? [] : [line(part, text) + "\n"];
    });
    const said = Array.from({ length: Math.max(0, end - talk) }, (_, k) => talk_line(mem, talk + k) + "\n");
    return [...lines, Prompts.prompt("conversation", { id: String(talk), Name: mem.name?.() ?? "" }) + "\n", ...said];
  }

  function upto(mem: Memory, part: Part, end: number): Part[] {
    const [a, z] = span(part);
    if (a >= end) {
      return [];
    }
    if (z < end && (part.l === 0 || node(mem, part) !== null)) {
      return [part];
    }
    return halves(part).flatMap((half) => upto(mem, half, end));
  }

  function said(root: Root): boolean {
    return (root.kind === "user" || root.kind === "reply") && !root.imported;
  }

  function talk_line(mem: Memory, i: number): string {
    const root = at(mem, i);
    const part = { l: 0, i };
    return said(root) ? ref(part) + "|" + show(root).replace(/<\/chat>/gi, "<\\/chat>") : line(part, node(mem, part) ?? Prompts.prompt("not-summarized"));
  }

  export function talk_room(window: number): number {
    const window_bytes = window * TOKEN;
    return window_bytes * TALK_SHARE_OF_WINDOW - VIEW_HIGH;
  }

  export function talk_size(mem: Memory, end = mem.count, from = mem.conversation ?? end): number {
    let size = 0;
    for (let i = from; i < end; i++) {
      let n = mem.talked.get(i);
      if (n === undefined) {
        const done = said(at(mem, i)) || node(mem, { l: 0, i }) !== null;
        n = done ? bytes(talk_line(mem, i)) + 1 : NODE + 16;
        if (done) {
          mem.talked.set(i, n);
        }
      }
      size += n;
    }
    return size;
  }

  export function talk_from(mem: Memory): number {
    for (let i = mem.count - 1; i >= 0; i--) {
      if (said(at(mem, i))) {
        while (i > 0 && at(mem, i - 1).more) {
          i--;
        }
        return i;
      }
    }
    return mem.count;
  }

  export function part(mem: Memory, id: number, n: number): Part | null {
    const l = Math.log2(n);
    const ok = Number.isInteger(id) && Number.isInteger(l) && id >= 0 && id % n === 0 && id + n <= mem.count;
    return ok ? { l, i: id / n } : null;
  }

  export function zoom(mem: Memory, id: number, n: number, at: number): string {
    const found = part(mem, id, n);
    const root = n === 1 ? message(mem, id) : null;
    if (found === null) {
      const listed = roots(mem.count).map((root) => ref(root)).join(", ");
      return "No line " + id + "+" + n + ": n is a power of 2, id a multiple of n. The tree's roots: " + listed + ".";
    }
    if (root !== null) {
      const images = at === 0 ? root.images : undefined;
      return id + "+0|" + show({ ...root, text: clip_page(root.text, at), images });
    }
    return halves(found).map((half) => line(half, node(mem, half) ?? Prompts.prompt("not-summarized"))).join("\n");
  }

  export function date(mem: Memory, id: number): string {
    const root = message(mem, id);
    return root === null ? "No message " + id + "." : second_here(root.date);
  }

  export function turn(mem: Memory): number {
    const whole = mem.view.parts.slice(mem.view.parts.findLastIndex((part) => part.l > 0) + 1);
    const user = whole.findLast((part) => ["user", "work"].includes(message(mem, part.i)?.kind ?? ""));
    return (user ?? whole[0])?.i ?? mem.count;
  }

  function levels(mem: Memory): number[] {
    return Array.from({ length: mem.count.toString(2).length }, (_, l) => l);
  }

  export function meta(mem: Memory): { count: number; has: string[]; parts: [number, number][]; view: { h: string; t: string }[] } {
    const index = pread(fd(mem, mem.dir + "/tree.index"), 0, 2 * mem.count * SLOT);
    const built = (at: number) => at + SLOT <= index.length && index.readUInt32LE(at + 8) !== 0;
    const has = levels(mem).map((l) => Array.from({ length: Math.floor(mem.count / 2 ** l) }, (_, i) => (built(slot(l, i) * SLOT) ? 1 : 0)).join(""));
    const view = mem.view.parts.map((part) => card(mem, part.l, part.i) ?? { h: "LVL" + part.l + " #" + part.i, t: Prompts.prompt("not-summarized") });
    return { count: mem.count, has, parts: mem.view.parts.map((part) => [part.l, part.i]), view };
  }

  export function card(mem: Memory, l: number, i: number): { h: string; t: string; k?: string } | null {
    const root = l === -1 ? message(mem, i) : null;
    const found = Number.isInteger(l) && l >= 0 ? part(mem, i * 2 ** l, 2 ** l) : null;
    const text = root?.text ?? (found && node(mem, found));
    if (typeof text !== "string") {
      return null;
    }
    const [a, b] = found === null ? [i, i] : span(found);
    const when = date(mem, a) + (a === b ? "" : " – " + date(mem, b));
    const head = root === null ? ["LVL" + l + " #" + a + (a === b ? "" : "-" + b), when, bytes(text) + " B"] : ["ROOT #" + i, when, root.kind, root.size + " B"];
    return { h: head.join(" · "), t: text, k: root?.kind };
  }

}
