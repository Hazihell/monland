#!/usr/bin/env bun

import * as fs from "node:fs";
import * as path from "node:path";
import type { ServerWebSocket } from "bun";
import { z } from "zod";
import type { Ask, End, Event, Kind, Out as Done, Parked, Said, Whose, ModelCall } from "../../protocol/model.ts";
import { AskAI } from "../model/ask-ai.ts";
import { call_parse, call_text } from "../../lib/call.ts";
import { Cleanup } from "../../features/submons/cleanup.ts";
import { Diff } from "../../lib/diff.ts";
import { Disk } from "../store/store.ts";
import { Mcp } from "../devices/mcp.ts";
import * as Import from "../../lib/import.ts";
import * as Md from "../../lib/md.ts";
import { JOBS, Memory, type Msg as Log, type Pair, type Share, type Pending, TOKEN } from "../memory/memory.ts";
import { OpenAI } from "../model/openai.ts";
import { Owner } from "../auth/auth.ts";
import { Pick, type Vendor } from "../../lib/pick.ts";
import { ACTIVE_MS, Push } from "../push/push.ts";
import { Reap } from "./reap.ts";
import { Settings } from "../../features/team-admin/team-admin.ts";
import { Setup } from "../workspace/setup.ts";
import { SignIns } from "../../features/providers/providers.ts";
import { Team, type Mon } from "../team/team.ts";
import * as Prompts from "../team/prompts.ts";
import { install_cmd } from "../../lib/version.ts";
import { move_over } from "../write/write.ts";
import { LIMIT, Limit } from "../model/limit.ts";
import { Holders } from "../holders/holders.ts";
import { looks_said } from "../../lib/looks.ts";
import * as Lock from "./lock.ts";
import { TurnCalls, type Heard } from "./turn-calls.ts";
import * as Service from "../service/service.ts";
import * as Timer from "../../lib/timer.ts";
import * as Pins from "../../features/pins/pins.ts";
import { Todo } from "../../features/todo/todo.ts";
import { SUBMON_TODO, TODO } from "../../features/todo/todo-tool.ts";
import { Brief } from "../../features/submons/brief.ts";
import { MonTurn, type Port } from "./mon-turn.ts";
import { Submon } from "../../features/submons/submon.ts";
import { Submons } from "../../features/submons/runs.ts";
import { SubmonTool } from "../../features/submons/submon-tool.ts";
import { DEVICE_TOOLS, SEARCHES, tool_def, Tools, type MonTools, type Ran, type ToolDef } from "../tools/tools.ts";
import { LEAD_TIMERS, MON_TIMERS, unschedule } from "../../features/timers/timers.ts";
import { Search } from "../../features/search/search.ts";
import { Script } from "../../features/scripts/scripts.ts";
import { Token } from "../../features/scripts/token.ts";
import { ACTIVE, type Answer, FRAME, IDLE, OVERVIEW_LINES, OVERVIEW_LINES_MOST, type Live, type MonRow, type Part, PING, type Queued, QUIT, type Server as Out, SUMMARIES, type Pin, type Sums, type Conversation as Meter, TICK, type TodoItem, type Wait, WIRE } from "../../protocol/app.ts";
import { IMAGES } from "../../lib/media.ts";
import { limit_note } from "../../lib/time.ts";
import { live_push } from "../../lib/live.ts";
import * as Web from "../http/http.ts";
import * as config from "../config/config.ts";
import { err_stack, err_why } from "../../lib/err.ts";
import { get, rec, text_of } from "../../lib/json.ts";
import { delivery_read, delivery_relayed, delivery_text, type Delivery } from "../../lib/delivery.ts";
import { Wire } from "../../protocol/hold.ts";

const TURN = "the main turn";

// a message's /name: its first word, if a skill's name (DeviceTools.skills)
const SLASH = /^\/([a-z0-9-]{1,64})(?=\s|$)/;

// mon: the chat a browser shows, by its mon's id; joined: when it linked
type Sock = ServerWebSocket<{ who: string; tab: string; wire: string | null; host: string | null; work: string; scratch: string | null; shell: string | null; device: string | null; seen: Set<string>; active: number; mon: string; joined: number }>;

// where a chat's messages go: a link, or a page being made
type To = { data: { seen: Set<string> }; send: (text: string, compress?: boolean) => unknown };

type Body = { fh: fs.promises.FileHandle; size: number };

type Msg = { id: number; end: number };

type Eye = { parts: Part[]; from: number };

type Check = { call: ModelCall; goal: string };

type Kept  = { a: number; b: number; said: number; spent: number };
type Batch = Kept & { micros: number[][]; open: number[]; left: number; all: number };

// id: its mon's, also its name at the tools and its scratch folder's
// (who)
type Parts = {
  id    : string;
  who   : string;
  mem   : Memory;
  tools : Tools;
  socks : Set<Sock>;
  turn  : TurnCalls<Pending, Msg>;
  pick  : Pick;
  eye   : Eye;
  batch : Batch | null;
};

type Doing = {
  acts  : Map<string, Promise<Answer>>;
  writes: Promise<unknown>;
  deferred  : Array<() => void> | null;
  after : Promise<void>;
  bell  : ReturnType<typeof setTimeout> | undefined;
};

type Turn = {
  model : string;
  asked : boolean;
  check : Check | null;
  sums  : { from: number; total: number } | null;
  resume: { wake: AbortController; goal: string | null; nap: AbortController } | null;
  limits: { vendor: Vendor; n: number } | null;
  fresh : boolean;
  told  : boolean;
  gist  : number;
  stopped: boolean;
  overview: string | null;
  keyed : Map<string, number> | null;
  gone  : number[];
};

type Chat = Parts & Doing & Turn;

const WIN        = process.platform === "win32";
const PID        = config.DIR + "/server.pid";
const SETTLE     = 200;
const SEQ        = { n: 0 };

const PIN_SWEEP     = 3600e3;
const MONS_DIR     = config.DIR + "/mons";
const TALK_FULL  = "Conversation mode switched itself off: it was full.";
const TALK_SMALL = "Conversation mode switched itself off: too long for {model}.";
const TALK_LONG  = "Conversation mode switched itself off: {model} refused the turn as too long.";
const TALK_BIG   = "Conversation mode can't start: the messages since message {id} already fill its space in the mon's view.";
const TALK_IMP   = "Conversation mode switched itself off: the import filled it.";
const TALK_OFF_AT = 0.9;
// the user's Stop: no note in the chat; the next turn starts with it
const STOPPED    = "Stopped by the user.";
const STOPPED_TOLD = "(Your last turn was stopped by the user.)";
const BATCH      = "/import.json";

const TIMER_TEXT = 200;
const LAST       = 120;
const RING       = 60000;
const WAKE       = 60000;

const QUEUED_TEXT = 4000;

// a held call's holder that dies is made again this many times in this
// long at most, as a submon's is (Submons)
const GONE    = 3;
const GONE_IN = 5 * 60e3;

const DIFF_LINES = 120;

const BODIES     = ["say", "import", "voice"];

const PAIR       = 200;

const PICTURED   = 20;

// the longest a /name's skill takes to load from its device
const SLASH_WAIT = 10e3;

const READ       = 2 ** 20;

// what a socket may hold unsent (Bun's default, 16 MiB, drops the rest)
const BUFFER     = 2 ** 31 - 1;

const OWN        = ["/ws"];

// the message of a call that only asks whether an account's usage limit
// is gone (ask_limit)
const PROBE      = "Reply with ok.";

const HELLO_LINE = "reply: hello: Monhive, one endless chat kept in a memory tree, recent days in more detail; build anything for years; recalls the past (ad2cat.py); a chatbot with a memory system; monhive device on the user's computers.";

// a message to a page this long or longer goes deflated, if the page takes
// that: a chat's messages, as it opens, are most of what a page gets
const WS_ZIP      = 64;

// hello: the first mon of a new install, which says hello in its empty chat
function open(id: string, tools: Tools, hello = false): Chat {
  const mem = Memory.load(MONS_DIR + "/" + id, () => ({ system: Prompts.prompt("summary"), own: Prompts.prompt("summary-mon", { Name: Team.get(id)?.name ?? "" }), searches: 0, server: "", ...account(id) }), Owner.act_put);
  const cut = mem.work;
  const main = TurnCalls.make<Pending, Msg>(id, {
    pick   : () => chat.pick,
    begin  : () => begin(chat),
    log    : (_, post) => writing(chat, () => Promise.try(() => posted(chat, post))),
    ask    : (_, take) => call(chat, take),
    asker  : () => MonTurn.asker(port(chat)),
    queued : (run) => queued(chat, run),
    again  : (post) => post.kind === "user",
    ended  : (_, end) => ended(chat, end),
    failed : (_, why) => failed(chat, why),
    ending : () => ending(chat),
    finish : () => finish(chat),
    parked : () => chat.resume !== null,
    on     : (_, ev) => on(chat, ev),
    change : () => change(chat),
  });
  const pick = Pick.load(mem.pick, config.OFFER, config.PICK);
  const chat: Chat = {
    id, who: id, mem, tools, pick, socks: new Set(), acts: new Map(), turn: main, model: "", check: null, asked: false,
    eye: { parts: [], from: 0 }, after: Promise.resolve(), batch: null, writes: Promise.resolve(), deferred: null, sums: null, resume: null, limits: null, bell: undefined, fresh: true, told: false, gist: -1, stopped: false, overview: null, keyed: null, gone: [],
  };
  const mon_tools: MonTools = { mem, note: (text) => note(chat, text), report: (text) => report(chat, text), timed: () => timed(chat), ran: (tag, ran, text) => timer_ran(chat, tag, ran, text), manages: () => manages(chat) };
  tools.mons.set(id, mon_tools);
  chats.set(id, chat);
  keep_picks();
  const saved = mem.pick === null ? null : pick_name(mem.pick as Pick);
  if (saved !== null && saved !== pick_name(pick)) {
    mem.pick = pick;
    mem.used = null;
    Memory.save(mem);
    keep_picks();
    note(chat, saved + " isn't offered here, so the chat now runs on " + pick_name(pick) + ".");
  }
  if (mem.count === 0 && hello) {
    Memory.push(mem, [{ kind: "reply", text: Prompts.prompt("hello", { install: install_cmd(false) }), line: HELLO_LINE }]);
  }
  chat.eye = eye(mem, Memory.turn(mem));
  chat.gist = gist(chat);
  mem.made = (l, i) => made(chat, l, i);
  mem.name = () => name(chat);
  mem.wait.add(() => progress(chat));
  chat.batch = resumed(chat);
  timed(chat);
  Memory.pump(mem);
  progress(chat);
  event("resuming the chat", () => resume(chat, cut));
  change(chat);
  return chat;
}

function pick_name(pick: Pick): string {
  return pick.profile ?? Pick.label(pick);
}

function name(chat: Chat): string {
  return Team.get(chat.id)?.name ?? "";
}

function share(chat: Chat, system: { system: string; own?: string }): Share {
  return { ...Pick.ask(chat.pick), ...system, searches: 0, server: "", ...account(chat.id) };
}

// the Claude account a mon's calls take, its summaries' too (none:
// personal)
function account(id: string): { account?: string } {
  const claude = Team.get(id)?.account ?? "";
  return claude === "" ? {} : { account: claude };
}

async function say(chat: Chat, id: string, sizes: number[], body: Body): Promise<Answer> {
  if (chat.turn.queue.some((x) => x.q.act === id)) {
    return {};
  }
  if (archived(chat)) {
    return { error: name(chat) + " is archived: restore it in Settings to message it." };
  }
  const images: string[] = [];
  let at = 0;
  for (const size of sizes) {
    const name = await Memory.image_add(chat.mem, await read(body, at, size));
    if (name === null) {
      return { error: IMAGES };
    }
    images.push(name);
    at += size;
  }
  const text = (await read(body, at, body.size - at)).toString("utf8");
  const pics = [...images, ...await pictured(chat, text, images)];
  const why = await TurnCalls.take(chat.turn, { kind: "user", text, images: pics, act: id, ...await slashed(chat, text) });
  return why === null ? {} : { error: why };
}

// a message's /name, when a skill on an open device has that name: the
// skill tool's call for it, run as the mon's own call would be, for the
// turn that takes the message (a running one's too) to have it
async function slashed(chat: Chat, text: string): Promise<{ call?: Pending["call"] }> {
  const name = SLASH.exec(text)?.[1];
  const device = Tools.slashes(chat.tools).find((s) => s.name === name)?.device;
  if (name === undefined || device === undefined) {
    return {};
  }
  const input = { device, name };
  const of = "slash-" + crypto.randomUUID();
  const out = await Tools.call(chat.tools, chat.who, "skill", input, AbortSignal.timeout(SLASH_WAIT), of);
  const head = "skill " + JSON.stringify(input);
  return { call: { of, text: head + "\n" + (out.fail ? "error: " : "") + out.text, result: head.length } };
}

async function read(body: Body, at: number, n: number): Promise<Buffer<ArrayBuffer>> {
  const buf = Buffer.alloc(n);
  const got = await body.fh.read(buf, 0, n, at);
  return buf.subarray(0, got.bytesRead);
}

// the turn's origin, kept with the memory, so a turn cut and continued
// (a restart, a usage limit, the goal) keeps it: the message that starts
// a turn sets it, another mon's to its own, a timer's or job's to this
// chat (null), the app's own note leaves it; mid-turn only the user's
// sets it, to this chat
function posted(chat: Chat, post: Pending): Msg {
  const keep = post.kind !== "user" && (!chat.fresh || post.kind === "note");
  const origin = post.kind === "user" ? null : keep ? chat.mem.origin : post.origin === undefined || post.origin === chat.id ? null : post.origin;
  chat.fresh = false;
  if (origin !== chat.mem.origin) {
    chat.mem.origin = origin;
    Memory.save(chat.mem);
  }
  const msg = push(chat, post.kind, post.text, post.images, post.act, post.from === undefined ? {} : { from: post.from }, true);
  return post.call === undefined ? msg : { id: msg.id, end: put(chat, { kind: "tool", tool: "skill", ...post.call }, true).end };
}

function queued(chat: Chat, run: TurnCalls<Pending, Msg>): void {
  chat.check?.call.stop();
  chat.mem.queue = run.queue.map((x) => x.q);
  Memory.save_queue(chat.mem);
  all(chat, state(chat));
}

async function pictured(chat: Chat, text: string, had: string[]): Promise<string[]> {
  const urls = Md.md_pasted(text).map(([, , , url]) => url).filter((url) => /\.(?:png|jpeg|gif|webp)$/.test(url));
  const out: string[] = [];
  for (const url of [...new Set(urls)].filter((u) => !had.includes(u.slice(u.lastIndexOf("/") + 1))).slice(0, PICTURED)) {
    const file = stored(url);
    const added = file === null ? null : await Memory.image_add(chat.mem, fs.readFileSync(file));
    out.push(...(added === null ? [] : [added]));
  }
  return out;
}

function writing<T>(chat: Chat, write: () => Promise<T>): Promise<T> {
  const run = chat.writes.then(async () => {
    chat.deferred = [];
    try {
      return await write();
    } finally {
      const deferred = chat.deferred ?? [];
      chat.deferred = null;
      chat.mem.open = 0;
      deferred.forEach((step) => step());
    }
  });
  chat.writes = run.catch(() => {});
  return run;
}

function after_write(chat: Chat, step: () => void): void {
  if (chat.deferred === null) {
    step();
  } else {
    chat.deferred.push(step);
  }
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

async function voice(chat: Chat, id: string, type: string, body: Body): Promise<Answer> {
  const got = await OpenAI.transcribe(new Blob([await read(body, 0, body.size)], { type })).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))));
  if (got instanceof Error) {
    return { error: got.message };
  }
  mark(chat, id, { ans: { text: got.text } });
  return { text: got.text };
}

// what the chat lends a held call of its (MonTurn)
function port(chat: Chat): Port {
  return {
    id     : chat.id,
    name   : name(chat),
    dir    : chat.mem.dir,
    tools  : chat.tools,
    count  : () => chat.mem.count,
    begin  : (from) => (chat.keyed = keyed(chat, from)),
    end    : () => (chat.keyed = null),
    queued : () => steering(chat),
    hear   : async (act) => {
      await TurnCalls.hear(chat.turn, (q) => q.act === act);
    },
    idle   : () => chat.deferred === null && TurnCalls.settled(chat.turn),
    used   : (model, tokens) => {
      if (Pick.ask(chat.pick).model === model) {
        used(chat, tokens);
      }
    },
  };
}

// the keys of the memory's messages from from on (Msg's held), each
// with its message's id
function keyed(chat: Chat, from: number): Map<string, number> {
  const keys = new Map<string, number>();
  for (let i = from; i < chat.mem.count; i++) {
    const key = Memory.message(chat.mem, i)?.replay_key;
    if (key !== undefined) {
      keys.set(key, i);
    }
  }
  return keys;
}

// the messages queued, each as the call gets it, with an act (one given
// to one that had none, kept with the queue) a held call is told it by
function steering(chat: Chat): Array<{ act: string; said: Said }> {
  const queue = chat.turn.queue;
  const fresh = queue.filter((x) => x.q.act === undefined);
  fresh.forEach((x) => (x.q.act = "said-" + crypto.randomUUID()));
  if (fresh.length > 0) {
    chat.mem.queue = queue.map((x) => x.q);
    Memory.save_queue(chat.mem);
  }
  return queue.map((x) => ({ act: x.q.act ?? "", said: said_of(chat, x.q) }));
}

// a message queued as the model gets it once logged (said)
function said_of(chat: Chat, post: Pending): Said {
  const text = post.text.toWellFormed();
  const from = post.kind === "user" ? Prompts.sender("user") : post.kind !== "work" ? Prompts.sender("app") : post.from !== undefined ? Team.get(post.from)?.name ?? Prompts.sender("mon") : wake_sender(text);
  return { text: text + (post.call === undefined ? "" : called(Memory.call_of(post.call))), imgs: Memory.images_named(chat.mem, post.images), from };
}

function begin(chat: Chat): void {
  Tools.left(chat.tools);
  Tools.hold(chat.tools, chat.who);
  chat.overview = overview(chat);
}

// Overview's block: the newest lines of every other active mon's
// memory, made as a turn begins, so each of its calls sends the same
function overview(chat: Chat): string | null {
  if (!chat.mem.overview) {
    return null;
  }
  const others = Team.active().filter((a) => a.id !== chat.id).map((a) => {
    const there = chats.get(a.id);
    const lines = there === undefined ? [] : Memory.tail(there.mem, chat.mem.overview_lines);
    return a.name + ":" + (lines.length === 0 ? " nothing yet" : "\n" + lines.join("\n"));
  });
  return Prompts.prompt("overview", { mons: others.join("\n\n") || "No other mons." }) + "\n\n";
}

function brief_chat(chat: Chat) {
  return { tools: chat.tools, id: chat.id, dir: chat.mem.dir };
}

function ending(chat: Chat): void {
  Tools.free(chat.tools, chat.who);
  const halt = chat.turn.halt.signal;
  const reason: unknown = halt.reason;
  const why = halt.aborted && typeof reason === "string" ? reason : null;
  halted(chat, why);
  chat.sums = null;
}

function finish(chat: Chat): void {
  chat.fresh = true;
  live(chat, []);
  phone(chat, true);
  after(chat);
  change(chat);
}

function from(chat: Chat): number {
  return Memory.whole(chat.mem, chat.turn.wait[0].id);
}

async function call(chat: Chat, take: () => Msg[]): Promise<Ask | null> {
  const mem = chat.mem;
  const halt = chat.turn.halt;
  const limited = limits(chat);
  unpark(chat);
  if (halt.signal.aborted) {
    return null;
  }
  follow();
  const none = config.config_none();
  if (none !== null) {
    failed(chat, none);
    return null;
  }
  change(chat);
  await Tools.look(chat.tools);
  if (halt.signal.aborted) {
    return null;
  }
  let since = -1;
  while (since !== from(chat)) {
    since = from(chat);
    chat.sums = { from: since, total: (chat.sums?.total ?? 0) + Memory.unbuilt(mem, since) };
    if (chat.sums.total > 0) {
      all(chat, state(chat));
    }
    const why = await Memory.settle(mem, since, halt.signal);
    if (why !== null) {
      chat.sums = null;
      if (!halt.signal.aborted) {
        failed(chat, why);
      }
      return null;
    }
  }
  chat.sums = null;
  const msgs = take();
  const says = msgs.filter((m) => m.end > since).map((m) => said(mem, Math.max(m.id, since), m.end));
  const view = Memory.view(mem, since, mem.view.parts, mem.conversation);
  Mcp.heard(chat.tools.mcp, Tools.off(chat.tools), chat.who);
  const text = (chat.stopped ? STOPPED_TOLD + "\n\n" : "") + says.map((say) => Prompts.labeled(say)).join("\n\n");
  chat.stopped = false;
  const imgs = says.flatMap((say) => say.imgs);
  chat.eye = eye(mem, since);
  chat.socks.forEach((sock) => show(chat, sock));
  const blocks = [...view, ...Brief.blocks({ kind: "mon", chat: brief_chat(chat), overview: chat.overview }), { text: Prompts.prompt("turn") + "\n\n" + text, mark: true }];
  const ask = { ...share(chat, system(chat)), searches: SEARCHES, blocks, imgs, no_wait: true, limits: limited, who: chat.who };
  chat.model = chat.pick.model;
  chat.asked = true;
  return ask;
}

async function ended(chat: Chat, end: End): Promise<boolean> {
  const main = chat.turn;
  const halt = main.halt;
  // a held call whose holder died: the turn goes on as after a restart,
  // GONE times in GONE_IN at most, then it fails
  const now = Date.now();
  chat.gone = chat.gone.filter((at) => now - at < GONE_IN);
  if (end.gone === true && !halt.signal.aborted && chat.gone.length < GONE) {
    chat.gone.push(now);
    const note: Pending = { kind: "note", text: Prompts.prompt("restarted"), images: [] };
    if (archived(chat)) {
      held(chat, note);
    } else {
      void TurnCalls.take(main, note);
    }
    return true;
  }
  if (end.ok) {
    chat.limits = null;
  }
  if (!end.ok && !halt.signal.aborted) {
    if (end.limits === undefined) {
      failed(chat, end.text, end.signed_out);
    } else {
      park(chat, end);
    }
  }
  if (end.long && chat.mem.conversation !== null) {
    talk_off(chat, TALK_LONG);
  }
  if (end.note) {
    all(chat, { $: "note", text: end.note });
  }
  if (end.ok) {
    phone(chat, false);
  }
  const goal = chat.mem.goal;
  if (end.ok && !halt.signal.aborted && !TurnCalls.waiting(main) && goal !== null) {
    return checked(chat, check(chat, goal), halt);
  }
  return !halt.signal.aborted;
}

function check(chat: Chat, goal: string): Check {
  const mem  = chat.mem;
  const at   = Memory.whole(mem, 0);
  const tail = Array.from({ length: mem.count - at }, (_, k) => at + k).map((i) => {
    const msg = Memory.at(mem, i);
    return Memory.line({ l: 0, i }, msg.kind + ": " + msg.text) + "\n";
  });
  const blocks = [...Memory.view(mem, at, Memory.fitted(mem)), ...Brief.blocks({ kind: "goal", overview: chat.overview }), { text: tail.join("") + "\n" + Prompts.prompt("goal-ask") + "\n\n" + goal, mark: true }];
  return { call: AskAI.ask({ ...share(chat, { system: Prompts.prompt("goal", { Name: name(chat) }) }), blocks, no_wait: true, limits: limits(chat), who: "goal" }, () => {}), goal };
}

async function checked(chat: Chat, check: Check, halt: AbortController): Promise<boolean> {
  const { call, goal } = (chat.check = check);
  halt.signal.addEventListener("abort", () => call.stop(), { once: true });
  const end = await call.done;
  const mem = chat.mem;
  const on = !halt.signal.aborted && mem.goal === goal && !TurnCalls.waiting(chat.turn);
  chat.check = null;
  if (end.ok) {
    chat.limits = null;
  }
  if (on && !end.ok && end.limits !== undefined) {
    park(chat, end, goal);
  } else if (on && !end.ok) {
    note(chat, "No goal check: " + end.text.replace(/\.$/, "") + ". The goal stays; /halt drops it.");
  } else if (on && /^\W*yes\b/i.test(end.text)) {
    mem.goal = null;
    Memory.save(mem);
  } else if (on) {
    void TurnCalls.take(chat.turn, { kind: "note", text: Prompts.prompt("goal-no"), images: [] });
  }
  return !halt.signal.aborted;
}

// messages a to b, sent by who their kind says: a report or a timer's
// message is work, the app's own (a go-on, a restart, the goal) a note;
// the user's with the skill call its /name made, logged after it
function said(mem: Memory, a: number, b: number): Said {
  const { kind, text } = Memory.at(mem, a);
  const sender = Memory.at(mem, a).from;
  const from = kind === "user" ? Prompts.sender("user") : kind !== "work" ? Prompts.sender("app") : sender !== undefined ? Team.get(sender)?.name ?? Prompts.sender("mon") : wake_sender(text);
  const k = Array.from({ length: b - a }, (_, j) => a + j).find((i) => Memory.at(mem, i).kind === "tool") ?? b;
  const said = Memory.say(mem, a, k);
  return { ...said, text: said.text + (k === b ? "" : called(Memory.call_of({ text: Memory.say(mem, k, b).text, result: Memory.at(mem, k).result }))), from };
}

// a /name's skill call, after its message, as the model gets it
function called({ text, echo }: { text: string; echo?: string }): string {
  return "\n\n" + Prompts.prompt("slash", { call: text }) + "\n\n" + (echo ?? "");
}

function wake_sender(text: string): string {
  const wake = delivery_read(text);
  return wake?.kind === "job" ? Prompts.sender("job") : wake?.kind === "timer" ? Prompts.sender("timer") : wake?.who ?? Prompts.sender("timer");
}

// another mon's message, as it lands in that one's chat: a turn there;
// by: a script's, as chat's mon's (its token's name; "": the mon's
// own), which may message that mon itself too (to "": it)
async function message(chat: Chat, to: string, text: string, by: string): Promise<Done> {
  const me = name(chat);
  if (by !== "") {
    return await script_message(chat, to.trim() === "" ? me : to, text, by);
  }
  const them = Team.by_name(to);
  if (them === null || them.id === chat.id) {
    const others = Team.active().filter((a) => a.id !== chat.id).map((a) => a.name);
    return { text: (them === null ? "No mon " + to + "." : "That's you.") + " The others: " + (others.join(", ") || "none") + ".", fail: true };
  }
  if (them.archived !== 0) {
    return { text: them.name + " is archived.", fail: true };
  }
  const there = chats.get(them.id);
  const why = there === undefined ? "No chat for " + them.name + "." : await TurnCalls.take(there.turn, { kind: "work", text: delivery_text("mon", me, text), images: [], from: chat.id, origin: chat.mem.origin ?? chat.id });
  return why === null ? { text: "Sent to " + them.name + ". It doesn't answer by itself: a reply comes only if it messages you.", fail: false } : { text: why, fail: true };
}

function failed(chat: Chat, why: string, signed_out?: Whose): void {
  if (signed_out === undefined) {
    note(chat, "No reply: " + why.replace(/\.$/, "") + ". Send a message to try again.");
  } else {
    note(chat, "No reply: the sign-in to " + SignIns.label(signed_out) + " is off or has ended. Once it's signed in again, this turn runs again.", signed_out);
  }
}

function limits(chat: Chat): number {
  return chat.limits?.vendor === chat.pick.vendor ? chat.limits.n : 0;
}

function park(chat: Chat, end: End, goal: string | null = null): void {
  const n = end.limits ?? 0;
  const vendor = end.vendor ?? chat.pick.vendor;
  const { ms, known } = Limit.wait_for(end.until ?? null, n, LIMIT);
  const until = Date.now() + ms;
  const first = chat.limits?.vendor !== vendor;
  unpark(chat);
  const wake = new AbortController();
  const nap = new AbortController();
  chat.resume = { wake, goal, nap };
  chat.limits = { vendor, n };
  chat.turn.limit = { until, known, vendor };
  const probe = () => ask_limit(chat, vendor, nap);
  void Limit.wait({ vendor, ...account(chat.id) }, ms, AbortSignal.any([wake.signal, nap.signal]), { probe, extra: end.extra }).then(() => go_on(chat, wake, goal));
  change(chat);
  if (first) {
    ring(chat, limit_note(vendor, known ? "resumes" : "tries again", until), true);
  }
}

function go_on(chat: Chat, wake: AbortController, goal: string | null): void {
  if (wake.signal.aborted) {
    return;
  }
  if (goal === null || chat.mem.goal !== goal) {
    unpark(chat);
    if (goal === null) {
      void TurnCalls.take(chat.turn, { kind: "note", text: Prompts.prompt("go-on"), images: [] });
    }
    return change(chat);
  }
  chat.turn.limit = null;
  change(chat);
  void checked(chat, check(chat, goal), wake).then(() => {
    if (chat.resume?.wake === wake) {
      chat.resume = null;
      change(chat);
    }
  });
}

function unpark(chat: Chat): boolean {
  const parked = chat.resume;
  if (parked === null) {
    return false;
  }
  chat.resume = null;
  chat.turn.limit = null;
  parked.wake.abort();
  return true;
}

function note(chat: Chat, text: string, signed_out?: Whose): void {
  after_write(chat, () => noted(chat, text, undefined, signed_out));
}

function noted(chat: Chat, text: string, held?: string, signed_out?: Whose): void {
  behind(chat, () => put(chat, { kind: "note", text, replay_key: held, signed_out }, false), { kind: "note", text });
}

// a message that comes while calls written before it have no result
// yet waits till each is logged with its result, so a call and its result
// take the call's place; live: what the chat shows of it meanwhile
function behind(chat: Chat, step: () => void, showing: Live): void {
  const run = chat.turn;
  const before = [...run.calls].filter(([, call]) => !call.logged).map(([of]) => of);
  if (before.length === 0 && run.later.length === 0) {
    step();
    return;
  }
  run.later.push({ before, step, live: showing, n: SEQ.n++ });
  live(chat, waiting(chat));
}

// sent: a message the run takes from its queue, shown queued till answered (TurnCalls.sent)
// a result is logged in its call's message
function push(chat: Chat, kind: Kind, text: string, images: string[] = [], act?: string, pair: Pair & { from?: string } = {}, sent = false): Msg {
  const run = chat.turn;
  const call = kind === "echo" && pair.of !== undefined ? run.calls.get(pair.of) : undefined;
  if (call !== undefined && !call.logged && !mid_message(chat)) {
    call.logged = true;
    const msg = put(chat, { kind: "tool", text: call.text + "\n" + text, of: pair.of, tool: pair.tool, result: call.text.length, line: line_of(call.text) }, sent);
    later(chat);
    return msg;
  }
  flush(chat);
  return put(chat, { kind, text, images, act, ...pair }, sent);
}

// a zoom's line is the call as the chat shows it: its result is what
// the memory holds already
function line_of(text: string): string | undefined {
  const call = call_parse(text);
  return call.name === "zoom" ? "tool: " + call_text(call) : undefined;
}

// what waited (behind), in order, once the calls before it are logged
function later(chat: Chat): void {
  const run = chat.turn;
  const ran = run.later.length;
  while (run.later.length > 0 && run.later[0].before.every((of) => run.calls.get(of)?.logged !== false)) {
    run.later.shift()?.step();
  }
  if (run.later.length !== ran) {
    live(chat, waiting(chat));
  }
}

// in a held call (MonTurn), a message is known by its key: a call's by its
// id, any other by the event that made it; one logged already (a replay
// after a restart) isn't again
function put(chat: Chat, msg: Log, sent = false): Msg {
  const queued = sent ? { sent } : {};
  const first = chat.mem.open === 0;
  const held = chat.keyed === null ? undefined : msg.of !== undefined && (msg.kind === "tool" || msg.kind === "echo") ? "call:" + msg.of : msg.replay_key;
  const had = held === undefined ? undefined : chat.keyed?.get(held);
  if (had !== undefined) {
    return { id: had, end: chat.mem.count };
  }
  const roots = Memory.push(chat.mem, [{ ...msg, replay_key: held }]);
  if (held !== undefined) {
    chat.keyed?.set(held, roots[0].i);
  }
  if (msg.kind === "reply" && chat.mem.origin === null && msg.imported !== true && !seen(chat)) {
    Team.unread(chat.id, null);
    chat.told = true;
  }
  const { i, kind, date, of, tool, from, result, signed_out } = roots[0];
  const pages = roots.length > 1 ? { pages: roots.length } : {};
  const said = Memory.call_of({ text: roots.map((r) => r.text).join(""), result });
  all(chat, { $: "entry", id: i, kind, ...said, date, images: roots.flatMap((r) => r.images ?? []), of, tool, from, signed_out, ...pages, ...queued });
  if (first && real(roots[0])) {
    chat.gist = roots[0].i;
  }
  talked(chat);
  team_soon();
  return { id: roots[0].i, end: chat.mem.count };
}

function started_unlogged(chat: Chat) {
  const run = chat.turn;
  return [...run.calls].filter(([, call]) => !call.logged && call.started);
}

function mid_message(chat: Chat): boolean {
  return chat.mem.open > 0;
}

// calls logged with no result: one never got it, or a message came
// before it did
function flush(chat: Chat): void {
  const left = started_unlogged(chat);
  if (left.length === 0 || mid_message(chat)) {
    return;
  }
  for (const [of, call] of left) {
    call.logged = true;
    put(chat, { kind: "tool", text: call.text, of, tool: call.tool }, false);
  }
  live(chat, waiting(chat));
  later(chat);
}

function talked(chat: Chat, why = TALK_FULL): void {
  const mem = chat.mem;
  if (mem.conversation === null) {
    return;
  }
  const gauge = meter(chat);
  if (gauge === null || gauge.tokens < gauge.window * TALK_OFF_AT) {
    return all(chat, state(chat));
  }
  talk_off(chat, why);
}

function talk_off(chat: Chat, why: string): void {
  const from = chat.mem.conversation;
  talk(chat, null);
  note(chat, why.replace("{id}", String(from)).replace("{model}", model_name(chat)));
}

function used(chat: Chat, tokens: number): void {
  chat.mem.used = tokens;
  chat.mem.used_at = chat.mem.count;
  if (chat.mem.conversation !== null) {
    Memory.save(chat.mem);
    talked(chat);
  }
}

function meter(chat: Chat): Meter | null {
  const mem = chat.mem;
  if (mem.conversation === null) {
    return null;
  }
  const window = Pick.window(chat.pick, config.OFFER);
  const tokens = mem.used === null ? guess(chat) : mem.used + Math.ceil(Memory.talk_size(mem, mem.count, mem.used_at) / TOKEN);
  return { from: mem.conversation, used: Math.min(1, tokens / window), tokens, window, model: model_name(chat), guess: mem.used === null };
}

function guess(chat: Chat): number {
  const mem = chat.mem;
  const blocks = [...Memory.view(mem, mem.count, mem.view.parts, mem.conversation), ...Brief.blocks({ kind: "mon", chat: brief_chat(chat), overview: overview(chat) })];
  const texts = [...Object.values(system(chat)), JSON.stringify(Tools.listed(chat.tools, chat.id)), ...blocks.map((b) => b.text)];
  return Math.ceil(texts.reduce((n, text) => n + Memory.bytes(text), 0) / TOKEN);
}

function room(chat: Chat): number {
  return Memory.talk_room(Pick.window(chat.pick, config.OFFER));
}

function model_name(chat: Chat): string {
  return chat.pick.profile ?? chat.pick.model;
}

function talk(chat: Chat, from: number | null): void {
  chat.mem.conversation = from;
  chat.mem.talked.clear();
  Memory.save(chat.mem);
  change(chat);
}

function on(chat: Chat, ev: Heard): void {
  const run = chat.turn;
  if (ev.$ === "Ended") {
    run.limit = null;
    unanswered(chat);
    live(chat, []);
    return;
  }
  if (ev.$ === "Limit") {
    return limit(chat, ev.limit);
  }
  if (ev.$ === "Again") {
    return;
  }
  if (ev.$ === "Run") {
    ran(chat, ev);
    return;
  }
  const answered = ev.$ === "Entry" && ev.kind === "echo" && ev.of !== undefined ? run.calls.get(ev.of) : undefined;
  if (answered !== undefined) {
    answered.answered = true;
  }
  asks(chat, ev);
  if (ev.$ === "Delta") {
    live_push(run.live, ev.kind, ev.text, ev.fresh);
    all(chat, { $: "delta", kind: ev.kind, text: ev.text, fresh: ev.fresh });
    return;
  }
  if (ev.$ === "Start") {
    const call = run.calls.get(ev.of);
    if (call !== undefined) {
      call.started = true;
    }
    return;
  }
  if (ev.kind === "tool" && ev.of !== undefined) {
    run.calls.set(ev.of, { text: ev.text, tool: ev.text.split(" ", 1)[0], logged: false, started: ev.queued !== true, answered: false, n: SEQ.n++ });
  } else if (ev.kind === "mind") {
    all(chat, { $: "entry", kind: ev.kind, text: ev.text });
  } else if (ev.kind !== "user") {
    const { kind, text, of, key } = ev;
    const call = of === undefined ? undefined : run.calls.get(of);
    if (call !== undefined) {
      call.started = true;
    }
    after_write(chat, () => {
      const pair = of === undefined ? {} : { of, tool: run.calls.get(of)?.tool };
      if (kind === "echo" && run.calls.get(of ?? "")?.logged === false) {
        push(chat, kind, text, [], undefined, pair);
      } else {
        behind(chat, () => put(chat, { kind, text, ...pair, replay_key: key }, false), { kind, text });
      }
      if (of !== undefined && run.calls.delete(of)) {
        live(chat, waiting(chat));
        later(chat);
      }
    });
  }
  live(chat, waiting(chat));
}

function limit(chat: Chat, limit: Parked | null): void {
  const run = chat.turn;
  run.limit = limit;
  change(chat);
}

function ran(chat: Chat, ev: Extract<Event, { $: "Run" }>): void {
  const run = chat.turn;
  const now = ev.from === null ? null : Pick.label(ev.run);
  chat.model = ev.run.model;
  if (now === run.fell) {
    return;
  }
  run.fell = now;
  const text = ev.from === null ? "Back on " + Pick.label(ev.run) + "." : Pick.label(ev.from) + " failed: " + ev.why.replace(/\.$/, "") + ". Going on with " + now + ".";
  after_write(chat, () => noted(chat, text, ev.key));
}

// the calls with no result yet, and what waits for them, in order
function waiting(chat: Chat): Live[] {
  const run = chat.turn;
  const calls = [...run.calls].filter(([, call]) => !call.logged).map(([of, call]) => ({ n: call.n, live: { kind: "tool" as const, text: call.text, of } }));
  const later = run.later.map(({ n, live }) => ({ n, live }));
  return [...calls, ...later].sort((a, b) => a.n - b.n).map((x) => x.live);
}

function unanswered(chat: Chat): void {
  const run = chat.turn;
  const ids = [...run.calls.keys()];
  after_write(chat, () => {
    flush(chat);
    ids.forEach((id) => run.calls.delete(id));
    later(chat);
  });
  live(chat, waiting(chat));
}

// the model is asked again once each call of its answer has its result
function asks(chat: Chat, ev: Event): void {
  const asked = ev.$ === "Entry" && ev.kind === "echo" && ev.of !== undefined && [...chat.turn.calls.values()].every((call) => call.answered);
  if (asked !== chat.asked) {
    chat.asked = asked;
    change(chat);
  }
}

function live(chat: Chat, live: Live[]): void {
  const run = chat.turn;
  run.live = live;
  all(chat, { $: "live", live });
}

function archived(chat: Chat): boolean {
  return (Team.get(chat.id)?.archived ?? 0) !== 0;
}

// what comes for an archived mon waits for its restore
function held(chat: Chat, post: Pending): void {
  chat.mem.parked.push(post);
  Memory.save_queue(chat.mem);
}

function report(chat: Chat, text: string): void {
  if (archived(chat)) {
    return held(chat, { kind: "work", text, images: [] });
  }
  void TurnCalls.take(chat.turn, { kind: "work", text, images: [] });
  change(chat);
}

// a device's job report, or a submon's wake message, acked once
// it's queued, and taken once: a device sends it again until acked, a
// server's boot sends a wake again till its act is logged
async function wake(chat: Chat, { id, mon, text }: Delivery): Promise<Answer> {
  if (chat.turn.queue.some((x) => x.q.act === id) || chat.mem.parked.some((q) => q.act === id) || Owner.act_get(id) !== null) {
    return {};
  }
  text = mon === chat.who ? text : delivery_relayed(text, mon);
  if (archived(chat)) {
    held(chat, { kind: "work", text, images: [], act: id });
    return {};
  }
  const why = await TurnCalls.take(chat.turn, { kind: "work", text, images: [], act: id });
  change(chat);
  return why === null ? {} : { error: why };
}

// whether someone has this chat in front of them now
function seen(chat: Chat): boolean {
  return [...chat.socks].some((sock) => Date.now() - sock.data.active < ACTIVE_MS);
}

function opened(chat: Chat): void {
  if ((Team.get(chat.id)?.unread ?? 0) > 0) {
    Team.unread(chat.id, 0);
    team_soon();
  }
}

function phone(chat: Chat, done: boolean): void {
  const told = chat.told;
  chat.told = false;
  const k = chat.mem.count - 1;
  const last = Memory.message(chat.mem, k);
  const kind = done ? "note" : "reply";
  if (last?.kind !== kind) {
    if (done && last?.kind !== "reply") {
      console.log("push " + (Team.get(chat.id)?.name ?? chat.id) + ": skipped (last is " + (last?.kind ?? "nothing") + ")");
    }
    return;
  }
  const [a, b] = Memory.pages_of(chat.mem, k);
  const text = Array.from({ length: b - a }, (_, n) => Memory.at(chat.mem, a + n).text).join("");
  ring(chat, text, done || told);
}

function ring(chat: Chat, text: string, unread: boolean): void {
  const mon = Team.get(chat.id);
  const not = mon === null ? "not a team mon" : chat.mem.origin !== null ? "a turn from " + (Team.get(chat.mem.origin)?.name ?? "another mon") : seen(chat) ? "seen" : !unread ? "not unread" : null;
  if (mon === null || not !== null) {
    console.log("push " + (mon?.name ?? chat.id) + ": skipped (" + not + ")");
    return;
  }
  Push.notify(Owner.open(), text, { title: mon.name, url: "/m/" + mon.id, tag: "monhive-" + mon.id });
}

function after(chat: Chat): void {
  if (!config.AFTER) {
    return;
  }
  chat.after = chat.after.then(async () => {
    const shell = WIN ? [Bun.which("pwsh") ?? "powershell.exe", "-NoProfile", "-NonInteractive", "-Command"] : ["/bin/sh", "-c"];
    const proc = Bun.spawn([...shell, config.AFTER], { stdout: "ignore", stderr: "pipe", windowsHide: true });
    const err = await new Response(proc.stderr).text();
    if ((await proc.exited) !== 0) {
      all(chat, { $: "note", text: "after: " + err.trim() });
    }
  }).catch((err: unknown) => console.error("after: " + err_why(err)));
}

async function ingest(chat: Chat, id: string, body: Body): Promise<Answer> {
  if (chat.turn.busy || chat.batch !== null) {
    return { error: (chat.turn.busy ? "The mon is answering" : "An import is under way") + ": import again once it ends." };
  }
  const imported = done(chat);
  let said = 0;
  let found = 0;
  for await (const msgs of fresh(body, imported)) {
    found += msgs.length;
    said += msgs.filter((m) => m.kind !== "note").length;
  }
  const a = chat.mem.count;
  if (found === 0) {
    return { error: "Nothing to import: no new messages found." };
  }
  chat.mem.hold[1] = null;
  const tag = (m: Log, of: boolean): Log => ({ ...m, imported: true, ...(of ? { more: true } : { more: false, act: id }) });
  let held: Log[] = [];
  for await (const msgs of fresh(body, imported)) {
    const all = [...held, ...msgs];
    held = all.splice(-1);
    Memory.push(chat.mem, all.map((m) => tag(m, true)));
  }
  Memory.push(chat.mem, held.map((m) => tag(m, false)));
  chat.batch = batch(chat, { a, b: chat.mem.count, said, spent: 0 });
  talked(chat, TALK_IMP);
  chat.socks.forEach((sock) => show(chat, sock));
  progress(chat);
  return { going: chat.batch !== null };
}

function batch(chat: Chat, { a, b, said, spent }: Kept): Batch {
  const sizes = Array.from({ length: b - a }, (_, k) => Memory.message(chat.mem, a + k)?.size ?? 0);
  const micros = Import.import_guess(a, sizes);
  const batch = { a, b, said, spent, micros, open: micros.map((level) => level.length), left: micros.flat().reduce((x, y) => x + y, 0), all: 0 };
  batch.all = time(batch);
  micros.forEach((level, l) => level.forEach((_, j) => Memory.node(chat.mem, { l, i: Math.floor(a / 2 ** l) + j }) !== null && built(batch, l, j)));
  return batch;
}

function built(batch: Batch, l: number, j: number): void {
  const cost = batch.micros[l]?.[j];
  if (cost !== undefined) {
    batch.left -= cost;
    batch.open[l] -= 1;
  }
}

function time(batch: Batch): number {
  return batch.left / JOBS + batch.micros.reduce((t, level, l) => t + (batch.open[l] > 0 ? level[level.length - 1] : 0), 0);
}

function keep(batch: Batch, chat: Chat): void {
  const file = chat.mem.dir + BATCH;
  const { a, b, said, spent } = batch;
  fs.writeFileSync(file + ".new", JSON.stringify({ a, b, said, spent, why: chat.mem.hold[1] }));
  move_over(file + ".new", file);
  void Disk.wrote(file);
}

function resumed(chat: Chat): Batch | null {
  const file = chat.mem.dir + BATCH;
  if (!fs.existsSync(file)) {
    return null;
  }
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Kept & { why?: string };
  chat.mem.hold[1] = saved.why === "paused" ? "paused" : null;
  return batch(chat, saved);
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

async function* fresh(body: Body, done: Import.Done): AsyncGenerator<Log[]> {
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

function done(chat: Chat): Import.Done {
  const done: Import.Done = {};
  let key = "";
  for (let i = 0; i < chat.mem.count; i++) {
    const m = Memory.at(chat.mem, i);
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

function made(chat: Chat, l: number, i: number): void {
  if (chat.batch !== null) {
    built(chat.batch, l, i - Math.floor(chat.batch.a / 2 ** l));
  }
  const [a] = Memory.span({ l, i });
  for (const sock of chat.socks) {
    if (sock.data.seen.has(a + "+" + 2 ** l)) {
      know(chat, sock, a, 2 ** l);
    }
  }
}

function progress(chat: Chat): void {
  const batch = chat.batch;
  if (batch === null || chat.mem.done) {
    if (!chat.mem.done && waits(chat) === SUMMARIES) {
      all(chat, state(chat));
    }
    return;
  }
  if (batch.open.every((n) => n === 0)) {
    return digest(chat, batch);
  }
  keep(batch, chat);
  all(chat, state(chat));
}

function digest(chat: Chat, batch: Batch): void {
  chat.batch = null;
  fs.rmSync(chat.mem.dir + BATCH, { force: true });
  chat.eye = eye(chat.mem, Math.max(chat.eye.from, batch.b));
  chat.socks.forEach((sock) => show(chat, sock));
  const said = "Imported " + Import.import_count(batch.said, "") + ".";
  all(chat, { $: "note", text: said });
  change(chat);
}

function go(chat: Chat, on: boolean): Answer {
  if (chat.batch === null) {
    return { error: "No import is running." };
  }
  if (on) {
    chat.mem.hold[1] = null;
  } else {
    Memory.pause(chat.mem);
  }
  keep(chat.batch, chat);
  all(chat, state(chat));
  Memory.pump(chat.mem);
  change(chat);
  return {};
}

// a held call its holder still runs goes on (MonTurn), one the user stopped
// stopped; an archived mon's cut turn and inbox wait with what it
// holds, for its restore
function resume(chat: Chat, work: string[]): void {
  const text = Prompts.prompt("restarted");
  const queued = chat.mem.queue.filter((post) => post.act === undefined || Owner.act_get(post.act) === null);
  const held = MonTurn.adopt(port(chat));
  if (held !== null) {
    chat.model = chat.pick.model;
    chat.asked = true;
    TurnCalls.adopt(chat.turn, held.made);
    if (held.stopped) {
      interrupt(chat, STOPPED);
    }
  }
  const posts: Pending[] = [...(work.includes(TURN) && held === null ? [{ kind: "note" as const, text, images: [] }] : []), ...queued];
  if (archived(chat)) {
    chat.mem.parked = [...posts, ...chat.mem.parked];
    chat.mem.queue = [];
    Memory.save_queue(chat.mem);
    return;
  }
  posts.forEach((post) => void TurnCalls.take(chat.turn, post));
}

// the bell for the next timer due, or (retry) RING on; a run owed rings
// RING on too, to try its device again
function timed(chat: Chat, retry = false): void {
  clearTimeout(chat.bell);
  const owed = chat.mem.timers.some((t) => t.run !== undefined && t.run.owed !== null);
  const next = Math.min(...chat.mem.timers.filter((t) => !Timer.timer_waits(t)).map((t) => Date.parse(t.at)));
  const first = retry ? Date.now() + RING : Math.min(next, owed ? Date.now() + RING : Infinity);
  if (first < Infinity) {
    chat.bell = setTimeout(() => fire(chat, Date.now()), Math.min(WAKE, Math.max(0, first - Date.now())));
  }
  change(chat);
}

function fire(chat: Chat, now: number): void {
  if (archived(chat)) {
    return;
  }
  after_write(chat, () => {
    const mem = chat.mem;
    const at = Math.max(now, Date.now());
    const dues = mem.timers.filter((t) => Date.parse(t.at) <= at && !Timer.timer_waits(t));
    try {
      if (dues.length > 0 && Web.full()) {
        console.error("monhive: the schedules wait: " + Web.FULL);
        return timed(chat, true);
      }
      if (dues.length > 0) {
        const act = (t: Timer.Timer) => "timer " + t.id + " " + t.at;
        const fresh = dues.filter((t) => Owner.act_get(act(t)) === null && !chat.turn.queue.some((x) => x.q.act === act(t)));
        mem.timers = mem.timers.flatMap((t) => (dues.includes(t) ? (Timer.timer_fired(t, at, fresh.includes(t)) ?? []) : [t]));
        // the messages saved queued before the timers are saved fired, as
        // the run may take them off its queue at once; a restart then logs
        // each once, by the act it carries
        const says: Pending[] = fresh.filter((t) => t.run === undefined).map((t) => ({ kind: "work", text: Timer.timer_say(t, at), images: [], act: act(t) }));
        mem.queue = [...chat.turn.queue.map((x) => x.q), ...says];
        Memory.save_queue(mem);
        Memory.save(mem);
        TurnCalls.take_all(chat.turn, says);
      }
      timer_owed(chat);
      timed(chat);
    } catch (err) {
      console.error("monhive: the schedules failed: " + err_stack(err));
      timed(chat, true);
    }
  });
}

function running(chat: Chat): string[] {
  return chat.turn.busy || chat.resume !== null ? [TURN] : [];
}

function interrupt(chat: Chat, why: string | null): void {
  const parked = unpark(chat);
  if (chat.turn.busy) {
    TurnCalls.stop(chat.turn, why);
  } else if (parked) {
    TurnCalls.drop(chat.turn);
    halted(chat, why);
    change(chat);
  }
}

function stop(chat: Chat, why: string | null): void {
  const turn = chat.turn.busy && !chat.turn.halt.signal.aborted;
  TurnCalls.stop(chat.turn, turn ? why : null);
  if (!turn) {
    halted(chat, why);
  }
}

// why a turn ended early: the user's Stop is for the mon's next turn,
// anything else a note
function halted(chat: Chat, why: string | null): void {
  if (why === STOPPED) {
    chat.stopped = true;
  } else if (why !== null) {
    note(chat, why);
  }
}

function all(chat: Chat, msg: Out): void {
  chat.socks.forEach((sock) => send(sock, msg));
}

function send(to: To, msg: object): void {
  const text = JSON.stringify(msg);
  to.send(text, text.length >= WS_ZIP);
}

function state(chat: Chat): Out {
  const batch = chat.batch;
  const why = chat.mem.hold[1];
  const importing = batch && { done: batch.all - time(batch), total: batch.all, why, msgs: batch.b - batch.a, open: batch.open };
  const timers = chat.mem.timers.map((t) => ({ ...t, text: t.text.length > TIMER_TEXT ? t.text.slice(0, TIMER_TEXT) + "…" : t.text }));
  const off = Tools.off(chat.tools);
  const mcp = [...chat.tools.mcp.all.keys()].map((name) => ({ name, on: !off.includes(name) }));
  const talk = meter(chat);
  const shown = (text: string): string => (text.length > QUEUED_TEXT ? text.slice(0, QUEUED_TEXT) + "…" : text);
  const run = chat.turn;
  const queue: Queued[] = run.queue.map(({ q }) => ({ kind: q.kind, text: shown(q.text) }));
  const sent = run.sent.flatMap(({ m }) => Array.from({ length: m.end - m.id }, (_, k) => m.id + k));
  const bg = Tools.bg(chat.tools, (j) => j.mon === chat.who);
  return { $: "state", mon: chat.id, busy: run.busy, wait: waits(chat), pick: chat.pick, ...config.OFFER, importing, limit: run.limit, queue, sent, sums: sums(chat), again: chat.mem.again, timers, todo: Todo.items(chat.id), mcp, skills: Tools.slashes(chat.tools), conversation: talk, bg, build: Web.BUILD, thinking: config.THINKING };
}

function sums(chat: Chat): Sums | null {
  const sums = chat.sums;
  return sums === null || sums.total === 0 ? null : { done: sums.total - Memory.unbuilt(chat.mem, sums.from), total: sums.total };
}

function waits(chat: Chat): Wait {
  if (chat.turn.call !== null) {
    return chat.asked ? chat.model : "";
  }
  const summing = chat.turn.busy && chat.turn.wait.length > 0 && Memory.first(chat.mem) < from(chat);
  return summing ? SUMMARIES : "";
}

function offer(chat: Chat): void {
  const pick = Pick.load(chat.mem.pick, config.OFFER, config.PICK);
  const saved = chat.mem.pick === null ? null : pick_name(chat.mem.pick as Pick);
  chat.pick = pick;
  if (saved !== null && saved !== pick_name(pick)) {
    chat.mem.pick = pick;
    chat.mem.used = null;
    Memory.save(chat.mem);
    keep_picks();
    note(chat, saved + " isn't offered here, so the chat now runs on " + pick_name(pick) + ".");
  }
  change(chat);
  talked(chat, TALK_SMALL);
}

function change(chat: Chat): void {
  const work = running(chat);
  if (String(work) !== String(chat.mem.work)) {
    chat.mem.work = work;
    Memory.save(chat.mem);
  }
  all(chat, state(chat));
  team_soon();
}

// the chat list's preview: the start of the last message the user, the
// mon or another mon sent, never its tool calls, reports or notes
function last(chat: Chat): string {
  const m = Memory.message(chat.mem, chat.gist);
  if (m === null) {
    return "";
  }
  const text = Memory.flat(m.text).replace(/[*_`#>]+/g, "").trim();
  return (m.kind === "user" ? "You: " : "") + (text.length > LAST ? text.slice(0, LAST) + "…" : text);
}

function real(m: Log): boolean {
  return (m.kind === "user" || m.kind === "reply" || (m.kind === "work" && m.from !== undefined)) && m.imported !== true;
}

// the first page of the last real message, imports aside
function gist(chat: Chat): number {
  for (let i = chat.mem.count - 1; i >= 0; i--) {
    if (real(Memory.at(chat.mem, i))) {
      return Memory.pages_of(chat.mem, i)[0];
    }
  }
  return -1;
}

function join(chat: Chat, sock: Sock, replaced?: string): void {
  sock.data.mon = chat.id;
  sock.data.seen = new Set();
  chat.socks.add(sock);
  greet(chat, sock, replaced);
}

// what a link that opens on a chat is sent first
function greet(chat: Chat, to: To, replaced?: string): void {
  send(to, { ...state(chat), ...(replaced === undefined ? {} : { replaced }) });
  show(chat, to);
  send(to, { $: "live", live: chat.turn.live });
}

// \u003c for <, which could end the script element they are in
function opening(chat: Chat): string {
  const texts: string[] = [];
  const to = { data: { seen: new Set<string>() }, send: (text: string) => texts.push(text) };
  send(to, { $: "team", mons: mon_rows() });
  greet(chat, to);
  return "[" + texts.join(",").replaceAll("<", "\\u003c") + "]";
}

async function answer(chat: Chat, sock: Sock, msg: Record<string, unknown>): Promise<void> {
  const out = await Promise.try(() => ask(chat, sock, msg) ?? apply(chat, msg, sock.data.device ?? "")).catch(fail);
  send(sock, { $: "ack", id: text_of(msg.id), ...out });
}

function fail(err: unknown): Answer {
  return { error: err_why(err) };
}

function ask(chat: Chat, sock: Sock, msg: Record<string, unknown>): Answer | null {
  switch (msg.$) {
    case "servers": {
      if (sock.data.device !== null) {
        Tools.servers(chat.tools, sock.data.device, msg.mcp);
      }
      return {};
    }
    case "running": {
      if (sock.data.device !== null) {
        const device = sock.data.device;
        Tools.running(chat.tools, device, sock.data.tab, msg.jobs);
        // a run started before this link that this device runs no more
        // and never told the end of (it came back as a new process): its
        // token revoked
        const runs = Tools.tags(chat.tools).filter((x) => x.device === device).flatMap((x) => Timer.tag_read(x.tag)?.run ?? []);
        Token.settle({ device, login: sock.data.who }, runs, sock.data.joined);
        // the runs owed start once a device has said what it runs, so a
        // run still running skips the next
        chats.forEach((c) => timer_owed(c));
      }
      return {};
    }
    case "zoom": {
      if (!Array.isArray(msg.part)) {
        throw new Error("A zoom has no part.");
      }
      const [id, n] = msg.part.map(Number);
      if (n > 1 && Memory.part(chat.mem, id, n) !== null) {
        const parts: Part[] = [[id, n / 2], [id + n / 2, n / 2]];
        teach(chat, sock, parts);
        send(sock, { $: "zoom", id, n, parts });
      }
      return {};
    }
  }
  return null;
}

function apply(chat: Chat, msg: Record<string, unknown>, device: string): Promise<Answer> {
  const id = String(msg.id);
  const was = chat.acts.get(id) ?? (Owner.act_get(id) as Answer | null);
  if (was !== null) {
    return Promise.resolve(was);
  }
  const run = act(chat, id, msg, device).catch(fail).then(async (out) => {
    await Disk.synced();
    chat.acts.delete(id);
    return out;
  });
  chat.acts.set(id, run);
  return run;
}

async function act(chat: Chat, id: string, msg: Record<string, unknown>, device: string): Promise<Answer> {
  if (msg.req instanceof Request && typeof msg.$ === "string" && BODIES.includes(msg.$)) {
    return post(chat, id, msg.$, msg.req, msg);
  }
  if (msg.$ === "stop") {
    return stop_recorded(chat, id);
  }
  return set_state(chat, msg, device);
}

function stop_recorded(chat: Chat, id: string): Answer {
  if (!running(chat).includes(TURN)) {
    return {};
  }
  mark(chat, id, {});
  interrupt(chat, STOPPED);
  return {};
}

function set_state(chat: Chat, msg: Record<string, unknown>, device: string): Answer | Promise<Answer> {
  switch (msg.$) {
    case "goal": {
      const goal = msg.text === null ? null : text_of(msg.text, "undefined");
      if (goal === chat.mem.goal) {
        return {};
      }
      chat.mem.goal = goal;
      Memory.save(chat.mem);
      chat.check?.call.stop();
      if (chat.resume !== null && chat.resume.goal !== null && unpark(chat)) {
        change(chat);
      }
      return {};
    }
    case "go": {
      return go(chat, msg.on === true || msg.on === "true");
    }
    case "pick": {
      const pick = Pick.read(msg.to, config.OFFER);
      if (pick === null) {
        return { error: (Pick.refused(msg.to, config.OFFER) ?? "No pick " + JSON.stringify(msg.to)) + "." };
      }
      pick_to(chat, pick);
      return {};
    }
    case "out": {
      Tools.done(chat.tools, device, String(msg.request), Wire.out(msg.out));
      return {};
    }
    case "done": {
      if (device === "") {
        return { error: "Only a device reports jobs." };
      }
      // a run timer's job, told once
      if (typeof msg.tag === "string") {
        if (Owner.act_get(String(msg.id)) === null) {
          Owner.act_put(String(msg.id), {});
          timer_ran(chat, msg.tag, msg.ok === true ? "ok" : "failed", String(msg.text));
        }
        return {};
      }
      if (typeof msg.submon === "string" && Submons.report(msg.submon, String(msg.id), String(msg.text))) {
        return {};
      }
      return wake(chat, { id: String(msg.id), mon: typeof msg.mon === "string" ? msg.mon : chat.who, text: String(msg.text) });
    }
    case "unschedule": {
      unschedule({ mem: chat.mem, timed: () => timed(chat) }, String(msg.id));
      return {};
    }
    case "conversation": {
      const on = msg.on === true || msg.on === "true";
      const mem = chat.mem;
      if ((mem.conversation !== null) === on) {
        return {};
      }
      const from = on ? Memory.talk_from(mem) : null;
      mem.conversation = from;
      if (from !== null && Memory.talk_size(mem) > room(chat)) {
        mem.conversation = null;
        mem.talked.clear();
        return { error: TALK_BIG.replace("{id}", String(from)) };
      }
      talk(chat, from);
      return {};
    }
    case "mcp": {
      return mcp_switch(chat, String(msg.name), msg.on === true || msg.on === "true");
    }
  }
  return { error: "No act " + String(msg.$) + "." };
}

function pick_to(chat: Chat, pick: Pick): void {
  if (pick.model !== chat.pick.model) {
    chat.mem.used = null;
  }
  chat.pick = chat.mem.pick = pick;
  chat.turn.fell = null;
  Memory.save(chat.mem);
  keep_picks();
  change(chat);
  talked(chat, TALK_SMALL);
}

function no_mcp_server(chat: Chat, name: string): string | null {
  return chat.tools.mcp.all.has(name) ? null : "No MCP server " + name + ".";
}

// an MCP server switched on or off, for every mon
function mcp_switch(chat: Chat, name: string, on: boolean): Answer {
  const no = no_mcp_server(chat, name);
  if (no !== null) {
    return { error: no };
  }
  const off = config.MCP_OFF;
  if (off.includes(name) !== on) {
    return {};
  }
  try {
    config.config_mcp_off(on ? off.filter((n) => n !== name) : [...off, name]);
  } catch (err) {
    return { error: "Could not save it: " + err_why(err).replace(/^config: /, "") + "." };
  }
  if (!on) {
    Tools.mcp_stop(chat.tools, name);
  }
  chats.forEach((c) => change(c));
  return {};
}

async function post(chat: Chat, id: string, what: string, req: Request, msg: Record<string, unknown>): Promise<Answer> {
  if (Web.full()) {
    return { error: Web.FULL, status: 507 };
  }
  const file = chat.mem.dir + "/up/" + crypto.randomUUID();
  fs.mkdirSync(chat.mem.dir + "/up", { recursive: true });
  const body = { fh: await fs.promises.open(file, "w+"), size: 0 };
  fs.rmSync(file);
  try {
    const reader = req.body?.getReader();
    for (let got = await reader?.read(); got !== undefined && !got.done; got = await reader?.read()) {
      await body.fh.write(got.value);
      body.size += got.value.length;
    }
    switch (what) {
      case "say": {
        if (typeof msg.sizes !== "string") {
          throw new Error("A say has no sizes.");
        }
        return await say(chat, id, msg.sizes.split(",").filter(Boolean).map(Number), body);
      }
      case "import": {
        return await writing(chat, () => ingest(chat, id, body));
      }
      case "voice": {
        return await voice(chat, id, String(msg.type), body);
      }
    }
    return { error: "No act " + what + "." };
  } finally {
    await body.fh.close();
  }
}

function mark(chat: Chat, id: string, rec: object): void {
  Memory.log(chat.mem, "main", [{ act: id, ...rec }]);
}

function eye(mem: Memory, from: number): Eye {
  const parts = Memory.before(mem.view.parts, from).map((part): Part => [Memory.span(part)[0], 2 ** part.l]);
  return { parts, from };
}

function import_cover(chat: Chat, count: number): [number, number] {
  const [a, hi] = chat.batch === null ? [0, 0] : [chat.batch.a, chat.batch.b];
  const root = Memory.roots(count).find((part) => Memory.span(part)[1] >= a);
  const lo = root === undefined ? a : Memory.span(root)[0];
  const near = chat.eye.parts.filter(([id, n]) => id < hi && id + n > lo);
  return [Math.min(lo, ...near.map(([id]) => id)), Math.max(hi, ...near.map(([id, n]) => id + n))];
}

function show(chat: Chat, sock: To): void {
  const [from, count] = [chat.eye.from, chat.mem.count];
  const cover = import_cover(chat, count);
  const eye = chat.eye.parts.filter(([id, n]) => id + n <= cover[0] || id >= cover[1]);
  const tree = Memory.roots(count).flatMap((part) => blocks(part, cover));
  const ids = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, k): Part => [a + k, 1]);
  const raw = [...ids(from, cover[0]), ...ids(Math.max(from, cover[1]), count)];
  const parts = [...eye, ...tree, ...raw].sort((x, y) => x[0] - y[0]);
  teach(chat, sock, parts);
  send(sock, { $: "view", parts, turn: from });
}

function blocks(part: { l: number; i: number }, [a, b]: [number, number]): Part[] {
  const [first, last] = Memory.span(part);
  if (last < a || first >= b) {
    return [];
  }
  if (first >= a && last < b) {
    return [[first, 2 ** part.l]];
  }
  return Memory.halves(part).flatMap((half) => blocks(half, [a, b]));
}

// a page of a message split in memory goes as the whole message, under
// its first page's id, with how many pages it has
function teach(chat: Chat, sock: To, parts: Part[]): void {
  for (const [id, n] of parts.filter(([id, n]) => !sock.data.seen.has(id + "+" + n))) {
    sock.data.seen.add(id + "+" + n);
    const [a, b] = n === 1 ? Memory.pages_of(chat.mem, id) : [0, 0];
    if (n === 1 && !sock.data.seen.has("whole " + a)) {
      sock.data.seen.add("whole " + a);
      const pages = Array.from({ length: b - a }, (_, k) => Memory.at(chat.mem, a + k));
      const m = pages[0];
      const said = Memory.call_of({ text: pages.map((p) => p.text).join(""), result: m.result });
      const images = pages.flatMap((p) => p.images ?? []);
      send(sock, { $: "know", whole: { [a]: { kind: m.kind, ...said, date: m.date, images, of: m.of, tool: m.tool, from: m.from, signed_out: m.signed_out, ...(b - a > 1 ? { pages: b - a } : {}) } } });
    }
    know(chat, sock, id, n);
  }
}

function know(chat: Chat, sock: To, id: number, n: number): void {
  const text = Memory.node(chat.mem, { l: Math.log2(n), i: id / n });
  if (text !== null) {
    send(sock, { $: "know", nodes: { [id + "+" + n]: { text, to: Memory.at(chat.mem, id + n - 1).date } } });
  }
}

// the mon's own part: its name, unless its prompt starts with it
function you(name: string, prompt: string): string {
  const named = prompt.startsWith("You are " + name + ".") || prompt.startsWith("You are " + name + ",");
  return Prompts.prompt("you", { intro: named ? "" : "You are " + name + ". ", prompt });
}

// what every mon shares: the fixed base, the team and the owner's
// instructions for all mons; then its own: who it is, its prompt
function system(chat: Chat): { system: string; own: string } {
  const mon = Team.get(chat.id);
  const name = mon?.name ?? "";
  const team = Prompts.prompt("team").split("\n").flatMap((line) => (line.includes("{name}") ? Team.active().map((a) => Prompts.fill(line, { name: a.name, about: a.about })) : [line]));
  const rules = Team.instructions();
  const shared = [
    Prompts.prompt("prompt"),
    Prompts.prompt("agents-md"),
    Prompts.prompt("view", { whose: "Your", who: "you", its: "your" }),
    team.join("\n"),
    ...(rules === "" ? [] : [Prompts.prompt("instructions", { instructions: rules })]),
  ];
  const own = [
    you(name, mon === null ? "" : Team.prompt(mon)),
  ];
  return { system: shared.join("\n\n"), own: own.join("\n\n") };
}

const chats = new Map<string, Chat>();

const socks = new Set<Sock>();

let tools: Tools;

// /media/<mon>/<name> and /image/<mon>/<name>: a file in that mon's
// store, else in any mon's (that mon deleted, or the file is with the
// mon whose memory has the link), as a name is its file's hash; without
// the mon (a link an early chat holds): in any mon's
function stored(url: string): string | null {
  const m = /^\/(media|image)\/(?:([a-z0-9]{1,16})\/)?([^/]+)$/.exec(url);
  if (m === null) {
    return null;
  }
  const [, kind, id, name] = m;
  const picked = [...(id === undefined ? [] : [chats.get(id) ?? []].flat()), ...Team.all().flatMap((a) => chats.get(a.id) ?? [])];
  for (const chat of picked) {
    const file = kind === "media" ? Memory.media_file(chat.mem, name) : Memory.image_file(chat.mem, name);
    if (file !== null) {
      return file;
    }
  }
  return null;
}

// an uploaded picture, kept in the mon's own store: /media/<id>/<name>
function own_picture(chat: Chat, picture: string): string {
  const name = /^\/media\/(?:[a-z0-9]{1,16}\/)?([^/]+)$/.exec(picture)?.[1];
  const file = name === undefined ? null : stored(picture);
  if (name === undefined || file === null) {
    return picture;
  }
  Memory.media_keep(chat.mem, file, name);
  return "/media/" + chat.id + "/" + name;
}

function keep_picks(): void {
  const vendors = [...chats.values()].flatMap((chat) => {
    const vendor = chat.mem.pick === null ? undefined : (chat.mem.pick as Partial<Pick>).vendor;
    return typeof vendor === "string" ? [vendor] : [];
  });
  config.config_keep([...new Set(vendors)]);
}

function offer_all(): void {
  chats.forEach((chat) => offer(chat));
}

let teamed: ReturnType<typeof setTimeout> | undefined;

function mon_rows(): MonRow[] {
  return Team.all().map((a) => {
    const chat = chats.get(a.id);
    return { id: a.id, name: a.name, about: a.about, picture: a.picture, unread: a.unread, last: chat === undefined ? "" : last(chat), busy: chat?.turn.busy === true, edited: EDITED.get(a.id) ?? 0, archived: a.archived, submons: Submon.list(a.id).map(Submons.row), waiting: Todo.items(a.id).flatMap((i) => (i.state === "waiting" ? [{ id: i.id, text: i.text, since: i.since ?? 0, noted: i.note !== undefined, ...(i.options === undefined ? {} : { options: i.options }) }] : [])) };
  });
}

// the chat list to every browser, once things settle
function team_soon(): void {
  if (teamed === undefined) {
    teamed = setTimeout(() => {
      teamed = undefined;
      const msg = { $: "team", mons: mon_rows() };
      socks.forEach((sock) => sock.data.host === null && send(sock, msg));
    }, 100);
  }
}

function made_mon(x: unknown): Answer & { mon?: Mon } {
  const fields = Team.fields(x, null);
  const wanted = knobs(x, { overview: false, overview_lines: OVERVIEW_LINES });
  if (typeof fields === "string") {
    return { error: fields };
  }
  if (typeof wanted === "string") {
    return { error: wanted };
  }
  const made = Team.add(fields);
  const chat = open(made.id, tools);
  overview_set(chat, wanted);
  if (get(x, "manage") === true) {
    chat.mem.manage = true;
  }
  Memory.save(chat.mem);
  const mon = Team.set(made.id, { ...fields, picture: own_picture(chat, fields.picture) }, null) ?? made;
  team_soon();
  return { mon };
}

// Overview as a form sent it, what it didn't send as it was
function knobs(x: unknown, now: { overview: boolean; overview_lines: number }): { overview: boolean; overview_lines: number } | string {
  const [on, given] = [get(x, "overview"), get(x, "overview_lines")];
  const overview_on = on === undefined ? now.overview : on === true || on === "on";
  // with Overview off, or the field emptied, the lines saved stay
  const keep = !overview_on || given === undefined || given === "";
  const lines = keep ? now.overview_lines : typeof given === "number" || (typeof given === "string" && /^\s*\d+\s*$/.test(given)) ? Number(given) : NaN;
  if (!Number.isInteger(lines) || lines < 1 || lines > OVERVIEW_LINES_MOST) {
    return "Lines per mon is a whole number from 1 to " + OVERVIEW_LINES_MOST + ".";
  }
  return { overview: overview_on, overview_lines: lines };
}

function overview_set(chat: Chat, knobs: { overview: boolean; overview_lines: number }): void {
  if (chat.mem.overview !== knobs.overview || chat.mem.overview_lines !== knobs.overview_lines) {
    [chat.mem.overview, chat.mem.overview_lines] = [knobs.overview, knobs.overview_lines];
    Memory.save(chat.mem);
  }
}

// whether a mon may use the mons tool: by its own setting, else
// only the first mon
function manages(chat: Chat): boolean {
  return chat.mem.manage ?? chat.id === Team.first().id;
}

// the mons tool (MONS): no mon is deleted through it
function mons_tool(chat: Chat, args: z.infer<typeof MONS_INPUT>): Done {
  const { action } = args;
  const name = (args.name ?? "").trim();
  const line = (a: Mon) => a.name + (a.archived === 0 ? "" : " (archived)") + ": " + a.about;
  if (action === "list") {
    return { text: Team.all().map(line).join("\n"), fail: false };
  }
  if (action === "create") {
    const prompt = (args.prompt ?? "").trim();
    const out = made_mon({ name, about: args.about ?? "", picture: "", prompt: prompt === "" ? Team.default_prompt(name) : prompt });
    return out.mon === undefined ? { text: out.error ?? "Not made.", fail: true } : { text: "Made " + line(out.mon) + ". Message it to brief it.", fail: false };
  }
  const them = Team.by_name(name);
  const there = them === null ? undefined : chats.get(them.id);
  if (them === null || there === undefined) {
    return { text: "No mon " + name + ".", fail: true };
  }
  if (action === "show") {
    return { text: shown(them, there), fail: false };
  }
  if (action === "edit") {
    const sent = Object.fromEntries((["rename", "about", "picture", "prompt", "account", "model", "effort", "mcp"] as const).filter((k) => args[k] !== undefined).map((k) => [k === "rename" ? "name" : k, args[k]]));
    return edit_answer(edit_mon(there, sent, chat), false, null);
  }
  if (action === "archive") {
    if (them.archived !== 0) {
      return { text: them.name + " is archived already.", fail: true };
    }
    if (them.id === chat.id) {
      return { text: "You can't archive yourself.", fail: true };
    }
    if (Team.active().every((a) => a.id === them.id)) {
      return { text: them.name + " is the last active mon, so it can't be archived.", fail: true };
    }
  } else if (them.archived === 0) {
    return { text: them.name + " isn't archived.", fail: true };
  }
  const out = archive(there, action === "archive");
  return out.error === undefined ? { text: (action === "archive" ? "Archived " : "Restored ") + them.name + ".", fail: false } : { text: out.error, fail: true };
}

// what the mons and settings tools show of a mon and compare when
// they edit one
function settings_of(a: Mon, chat: Chat): Array<[string, string]> {
  const off = Tools.off(chat.tools);
  const pick = chat.pick;
  const on = (yes: boolean) => (yes ? "on" : "off");
  return [
    ["name", a.name],
    ["about", a.about],
    ["picture", a.picture],
    ["account", a.account || config.PERSONAL],
    ["model", pick.profile ?? pick.vendor + ":" + pick.model],
    ["effort", pick.effort || "none"],
    ["overview", on(chat.mem.overview)],
    ["overview_lines", String(chat.mem.overview_lines)],
    ["manage", on(manages(chat))],
    ...[...chat.tools.mcp.all.keys()].map((n): [string, string] => ["mcp " + n, off.includes(n) ? "off" : "on"]),
  ];
}

// a mon's settings as the mons tool shows them, or (own) as the
// settings tool shows its own: what only the owner changes marked, and
// its worktree setups in place of the MCP servers every mon shares
function shown(a: Mon, chat: Chat, own = false): string {
  const pick = chat.pick;
  const parts = (move: "model" | "effort") => Pick.parts(pick, move, config.OFFER).join(", ") || "none";
  const owners = "the user's to change, in the app";
  const more: Record<string, string> = {
    account: own ? owners : "signed in: " + config.claude_accounts().join(", "),
    model  : "offered: " + parts("model") + "; vendors: " + config.OFFER.vendors.join(", "),
    effort : pick.model + "'s: " + parts("effort"),
    overview_lines: "1 to " + OVERVIEW_LINES_MOST,
    ...(own ? { picture: looks_said() } : {}),
    ...(own ? { manage: owners } : {}),
  };
  const lines = settings_of(a, chat).filter(([k]) => !own || !k.startsWith("mcp ")).map(([k, v]) => k + ": " + v + (Object.hasOwn(more, k) ? " (" + more[k] + ")" : ""));
  const mcp = own ? [] : chat.tools.mcp.all.size === 0 ? ["mcp: none set up"] : [];
  const setups = Setup.listed(chat.id);
  const rules = Team.instructions();
  const after = own ? [setups.length === 0 ? "Worktree setups: none." : setups.join("\n"), rules === "" ? "instructions: none" : "instructions (for all mons):\n" + rules] : ["archived: " + (a.archived === 0 ? "no" : "yes")];
  return [...lines, ...mcp, ...after, "prompt (" + (a.prompt === null ? "the default" : own ? "your own" : "its own") + "):", Team.prompt(a)].join("\n");
}

function archive(chat: Chat, on: boolean): Answer {
  Team.archive(chat.id, on);
  if (!on) {
    const held = chat.mem.parked.splice(0);
    chat.mem.queue = [...chat.turn.queue.map((x) => x.q), ...held];
    Memory.save_queue(chat.mem);
    held.forEach((post) => void TurnCalls.take(chat.turn, post));
    timed(chat);
  }
  chats.forEach((c) => change(c));
  return {};
}

function event(what: string, run: () => void, fail: () => void = () => {}): void {
  try {
    run();
  } catch (err) {
    console.error("monhive: " + what + " failed: " + err_stack(err));
    fail();
  }
}

function follow(): void {
  if (config.config_follow()) {
    offer_all();
  }
}

function on_chat(who: string, run: (chat: Chat) => Done | Promise<Done>): Done | Promise<Done> {
  const chat = chats.get(who);
  return chat === undefined ? { text: "No mon " + who + ".", fail: true } : run(chat);
}

const MESSAGE = tool_def({
  name : "message",
  info : "Message another mon of the team, by name. Only send useful messages: no thanks, confirmations, acknowledgements. A message that needs no answer gets none. It lands in their chat as a new message from you, starting \"[your name]\", and starts a turn there; one at work gets it right after its current tool calls. No one answers by itself: the only way to answer a mon is to call message to it, and your plain reply stays in your own chat, for the user. A submon's message is answered with the submon tool, never with this one.",
  input: z.object({ mon: z.string(), text: z.string() }),
  who  : ["mon", "script"],
  run  : (args, call) => on_chat(call.who, (chat) => message(chat, args.mon, args.text, call.by.as === "script" ? call.by.token : "")),
});

const MONS_INPUT = z.object({
  action : z.enum(["list", "show", "create", "edit", "archive", "restore"]),
  name   : z.string().optional(),
  rename : z.string().describe("Edit: its new name.").optional(),
  about  : z.string().optional(),
  prompt : z.string().describe("Its whole system prompt; an edit keeps the old one in its history, which the user can revert to.").optional(),
  picture: z.string().describe("Edit: head-01 to head-24, or a picture show gave.").optional(),
  account: z.string().describe("Edit: its Claude account, one show lists as signed in.").optional(),
  model  : z.string().describe("Edit: the model its chat runs on, one show lists as offered.").optional(),
  effort : z.string().describe("Edit: how hard its model thinks, one of the levels show lists.").optional(),
  mcp    : z.record(z.string(), z.boolean()).describe("Edit: MCP servers by name, each true (on) or false (off); this switches them for every mon.").optional(),
});

const SETTINGS_INPUT = z.looseObject({
  action   : z.enum(["show", "set"]),
  name     : z.string().describe("Set: your new name.").optional(),
  about    : z.string().describe("Set: your one line for the chat list and the other mons.").optional(),
  picture  : z.string().describe("Set: a drawn look, av:shape.eyes.glasses.extra.body.detail, of the parts show lists.").optional(),
  prompt   : z.string().describe("Set: your whole system prompt: lasting rules only, never a one-time step or setup.").optional(),
  instructions: z.string().describe("Set: the instructions for all mons, one text every mon's system prompt carries, yours included; \"\" for none. The text before is kept in its history. Change it only when the user asks.").optional(),
  model    : z.string().describe("Set: the model your chat runs on, one show lists as offered; vendor:model for another vendor's.").optional(),
  effort   : z.string().describe("Set: how hard your model thinks, one of the levels show lists.").optional(),
  overview : z.boolean().describe("Set: Overview, the newest lines of every other mon's memory in each turn.").optional(),
  overview_lines: z.int().describe("Set: Overview's lines per mon.").optional(),
});

const MONS = tool_def({
  name : "mons",
  info : "Manage the team's mons: list them (archived ones too), show one's settings by name, its system prompt included, create one (name, about: one line for the chat list and the other mons, prompt: its system prompt, by default the standard one), edit one by name, yourself too (only the fields given change; the answer says what changed), archive one by name (its chat and memory stay, and Settings or restore brings it back) or restore an archived one. No mon is ever deleted here. Create, edit, archive or restore only when the user asked for that change, or agreed to what you proposed; to brief a new mon, message it after creating it.",
  input: MONS_INPUT,
  exact: true,
  who  : ["mon"],
  needs: ["manage"],
  run  : (args, call) => on_chat(call.who, (chat) => (manages(chat) ? mons_tool(chat, args) : { text: "Your Manage mons setting is off.", fail: true })),
});

const SETTINGS = tool_def({
  name : "settings",
  info : "Your own settings, the ones the user sees in your settings in the app. show: each of them, your system prompt, your worktree setups and the instructions for all mons. set: only the fields given change, each checked first, and the answer says what changed, before → after; a changed system prompt keeps the old one in your prompt history, for the user to revert to in the app. Changes apply from your next turn. Change a setting only when the user asked for that change, or agreed to what you proposed. Manage mons, your Claude account and the MCP servers are the user's to change, in the app.",
  input: SETTINGS_INPUT,
  exact: true,
  who  : ["mon"],
  run  : (args, call) => on_chat(call.who, (chat) => own_settings(chat, args)),
});

// the most a notification says
const NOTIFY = 1000;

function notify(who: string, text: string, url: string): Done {
  const name = Team.get(who)?.name ?? who;
  if (text === "" || text.length > NOTIFY) {
    return { text: "A notification's text has 1 to " + NOTIFY + " characters.", fail: true };
  }
  if (url !== "" && !(/^\/(?!\/)/.test(url) || /^https?:\/\/[^\s]+$/i.test(url))) {
    return { text: "url is a path of this app (/m/…) or an http(s) address.", fail: true };
  }
  Push.notify(Owner.open(), text, { title: name, url: url || "/m/" + who, tag: "notify-" + who });
  return { text: "Sent to the user's notifications.", fail: false };
}

const NOTIFY_TOOL = tool_def({
  name : "notify",
  info : "Send the user a notification now, on every device where they turned notifications on: text, and url, what a tap opens (a page of this app, such as /m/<your id>, or a web address; by default your chat). Your replies notify them already when they're away: use this only for what they asked to be told of.",
  input: z.object({ text: z.string(), url: z.string().optional() }),
  who  : ["mon", "script"],
  run  : (args, call) => notify(call.who, args.text.trim(), (args.url ?? "").trim()),
});

const LIMITS_TOOL = tool_def({
  name : "limits_reset",
  info : "Wake every call on this server waiting for an AI service's usage limit (other turns, summaries), when the user says a limit was reset early. Each asks again once; one still limited waits again.",
  input: z.object({}),
  who  : ["mon"],
  run  : () => {
    const n = Limit.resume();
    const held = Holders.poke();
    const woke = "Woke " + n + " call" + (n === 1 ? "" : "s") + " waiting for a usage limit" + (held === 0 ? "" : ", and told " + held + " running submon" + (held === 1 ? " or held turn" : "s or held turns") + " to ask again if one waits") + "; any still limited waits again.";
    return { text: n + held === 0 ? "No call was waiting for a usage limit." : woke, fail: false };
  },
});

const TOOLS: ToolDef[] = [...Search.TOOLS, TODO, SUBMON_TODO, ...MON_TIMERS, MESSAGE, Pins.PIN, SubmonTool.TOOL, NOTIFY_TOOL, LIMITS_TOOL, SETTINGS, MONS, ...DEVICE_TOOLS, SubmonTool.MESSAGE, SubmonTool.LEAD_TOOL, ...LEAD_TIMERS];

export namespace Main {

  // a note in the chats of the mons a pin held for
  function pin_note(pin: Pin, text: string): void {
    Pins.homes(pin).forEach((id) => {
      const chat = chats.get(id);
      if (chat !== undefined) {
        note(chat, text);
      }
    });
  }

  // the pins whose time is up leave quietly, a note each, no push
  function pin_sweep(): void {
    Pins.sweep().forEach(({ pin, why }) => pin_note(pin, "📌 unpinned (" + why + "): " + Pins.line(pin)));
  }

  // the memory page's list of pins: read them, or unpin one ({ unpin: id })
  async function pins(req: Request): Promise<Response> {
    if (req.method === "POST") {
      const pin = Pins.unpin(Number(get(await req.json().catch(() => null), "unpin")));
      if (pin !== null) {
        pin_note(pin, "📌 unpinned by the user: " + Pins.line(pin));
      }
    }
    return Response.json(Pins.read());
  }

  // where what has no mon of its own goes: the oldest active mon's chat
  function first(): Chat {
    return chats.get(Team.first().id) as Chat;
  }

  function signed_in(whose: Whose): void {
    for (const chat of chats.values()) {
      const mem = chat.mem;
      const last = mem.count === 0 ? null : Memory.at(mem, mem.count - 1).signed_out;
      if (last?.provider === whose.provider && last.account === whose.account) {
        void TurnCalls.take(chat.turn, { kind: "note", text: Prompts.prompt("signed-in"), images: [] });
      }
    }
  }

  function chat_of(id: string | null): Chat {
    return (id === null ? undefined : chats.get(id)) ?? first();
  }

  function attach(sock: Sock): void {
    const { tab, host, work, scratch, shell } = sock.data;
    if (host === null) {
      return;
    }
    const link = { send: (msg: object) => send(sock, msg), live: () => socks.has(sock), work, scratch, shell };
    sock.data.device = Tools.attach(tools, tab, host, sock.data.who, link, Owner.kept());
    if (sock.data.device !== host) {
      send(sock, { $: "note", text: host + " was taken: the server calls this computer " + sock.data.device + "." });
    }
  }

  function leave(sock: Sock, quit: boolean): void {
    socks.delete(sock);
    chats.get(sock.data.mon)?.socks.delete(sock);
    if (quit && sock.data.device !== null) {
      Tools.detach(tools, sock.data.tab, sock.data.device);
    } else if (sock.data.device !== null) {
      Tools.lost(tools, sock.data.tab, sock.data.device);
    }
  }

  // a device's acts go to the chat of the mon that ran them (else the
  // oldest active mon's); a browser's to the chat it was made in (else the
  // one it shows), or open another
  function heard(sock: Sock, text: string): void {
    let msg: Record<string, unknown> = {};
    try {
      const got: unknown = JSON.parse(text);
      msg = rec(got) ? got : {};
    } catch (err) {
      return send(sock, { $: "ack", id: "", ...fail(err) });
    }
    if (sock.data.device !== null) {
      const who = msg.$ === "done" ? text_of(msg.mon) : "";
      const chat = (who === "" ? undefined : chats.get(who)) ?? first();
      return void answer(chat, sock, msg);
    }
    const shown = chats.get(sock.data.mon);
    if (msg.$ === "open") {
      shown?.socks.delete(sock);
      join(chat_of(text_of(msg.mon)), sock);
      sock.data.active = 0;
      return send(sock, { $: "ack", id: text_of(msg.id) });
    }
    // the link may have left the chat an act was made in since; what
    // the link would be sent of a chat, only its own
    const id = typeof msg.mon === "string" ? msg.mon : sock.data.mon;
    const chat = chats.get(id);
    if (chat === undefined) {
      return send(sock, { $: "ack", id: text_of(msg.id), error: "No mon " + id + "." });
    }
    if (chat !== shown && msg.$ === "zoom") {
      return send(sock, { $: "ack", id: text_of(msg.id) });
    }
    void answer(chat, sock, msg);
  }

  async function team(req: Request): Promise<Response> {
    if (req.method === "POST") {
      const out = made_mon(await req.json().catch(() => null));
      return Response.json(out, { status: out.error === undefined ? 200 : 400 });
    }
    const mons = Team.all().map((a) => {
      const mem = chats.get(a.id)?.mem;
      const chat = chats.get(a.id);
      return { ...a, account: a.account || config.PERSONAL, prompt: Team.prompt(a), own: a.prompt !== null, overview: mem?.overview ?? false, overview_lines: mem?.overview_lines ?? OVERVIEW_LINES, manage: chat === undefined ? false : manages(chat) };
    });
    return Response.json({ mons, template: template(), accounts: config.claude_accounts() });
  }

  // /api/mons/<id>: edit; /archive, /restore; DELETE: delete (archived
  // only); GET /api/mons/<id>/left: the folders a delete leaves;
  // /prompts: GET its prompt's history, POST { id } to revert to a version
  async function mon_http(req: Request, id: string, what: string): Promise<Response> {
    const chat = chats.get(id);
    const mon = Team.get(id);
    const out = (body: Answer & { todo?: TodoItem[] }) => Response.json(body, { status: body.error === undefined ? 200 : 400 });
    if (chat === undefined || mon === null) {
      return out({ error: "No mon " + id + "." });
    }
    if (req.method === "GET" && what === "left") {
      return Response.json({ left: left(chat) });
    }
    if (req.method === "GET" && what === "prompts") {
      return Response.json({ prompt: Team.prompt(mon), versions: Team.versions(mon) });
    }
    if (req.method === "DELETE" && what === "") {
      return out(await forget(chat));
    }
    if (req.method !== "POST") {
      return new Response("a mon is edited with a POST", { status: 405 });
    }
    if (what === "archive" || what === "restore") {
      const last = what === "archive" && Team.active().every((a) => a.id === id);
      return out(last ? { error: name(chat) + " is the last active mon, so it can't be archived." } : archive(chat, what === "archive"));
    }
    const x: unknown = await req.json().catch(() => null);
    if (what === "prompts") {
      return out(revert(chat, mon, get(x, "id")));
    }
    if (what === "todo") {
      const asked = Todo.asked(x, false);
      const items = typeof asked === "string" ? asked : Todo.change(id, asked);
      return out(typeof items === "string" ? { error: items } : { todo: items });
    }
    const sent = rec(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => APP_FIELDS.includes(k))) : x;
    const edited = edit_mon(chat, sent, null);
    return out(typeof edited === "string" ? { error: edited } : {});
  }

  // back to a version of a mon's prompt, as the owner's change
  function revert(chat: Chat, a: Mon, id: unknown): Answer {
    const version = Team.versions(a).find((v) => v.id === id);
    if (version === undefined) {
      return { error: "That version is no longer kept." };
    }
    const edited = edit_mon(chat, { prompt: version.prompt }, null);
    return typeof edited === "string" ? { error: edited } : {};
  }

  // a mon's default prompt, its name left as {Name}
  function template(): string {
    return Prompts.prompt("mon");
  }

  // the scratch folders a delete can't reach: on devices not open now
  function left(chat: Chat): string[] {
    return [...tools.devices].filter(([, d]) => ![...d.links.values()].some((t) => t.live())).map(([name, d]) => name + ": " + ([...d.links.values()][0]?.scratch ?? "~/.monhive/scratch") + "/" + chat.who);
  }

  async function forget(chat: Chat): Promise<Answer> {
    if (!archived(chat)) {
      return { error: "Archive " + name(chat) + " before deleting it." };
    }
    if (chat.turn.busy) {
      return { error: name(chat) + " is still finishing a turn: delete it once that ends." };
    }
    stop(chat, null);
    clearTimeout(chat.bell);
    chats.delete(chat.id);
    Tools.mon_drop(tools, chat.who);
    Team.drop(chat.id);
    Token.drop(chat.id);
    Setup.drop(chat.id);
    Pins.drop(chat.id);
    Todo.drop(chat.id);
    chat.socks.forEach((sock) => join(first(), sock, chat.id));
    team_soon();
    for (const [device] of Tools.opened(tools)) {
      void Tools.on_device(tools, device, { name: "drop", input: { mon: chat.who }, cwd: "main" }, AbortSignal.timeout(60e3), crypto.randomUUID());
    }
    await chat.writes;
    Memory.stop(chat.mem);
    fs.rmSync(chat.mem.dir, { recursive: true, force: true });
    return {};
  }

  async function page(p: string, req: Request): Promise<Response> {
    const chat = chat_of(new URL(req.url).searchParams.get("mon"));
    const mem = chat.mem;
    switch (p) {
      case "/api/tree": {
        const q = new URL(req.url).searchParams.get("get");
        if (q === null) {
          return Response.json(Memory.meta(mem));
        }
        const get = q.split(",").slice(0, 200);
        return Response.json(get.map((key) => Memory.card(mem, ...(key.split(".").map(Number) as [number, number]))));
      }
      case "/api/act": {
        const refused = post_only(req);
        if (refused !== null) {
          return refused;
        }
        const msg = { ...Object.fromEntries(new URL(req.url).searchParams), req };
        // not another mon's chat for one that is gone
        const asked = new URL(req.url).searchParams.get("mon");
        if (asked !== null && asked !== chat.id) {
          return Response.json({ error: "No mon " + asked + "." }, { status: 404 });
        }
        const out = await apply(chat, msg, "");
        return Response.json(out, { status: out.status ?? (out.error === undefined ? 200 : 400) });
      }
      case "/api/imported": {
        return Response.json(done(chat));
      }
      case "/api/mons": {
        return await team(req);
      }
    }
    if (p === "/api/submons" || p.startsWith("/api/submons/")) {
      return await Submons.http(req, p);
    }
    if (p === "/api/tokens" || p.startsWith("/api/tokens/")) {
      return await Token.http(req, p);
    }
    const one = /^\/api\/mons\/([a-z0-9]{1,16})(?:\/(archive|restore|left|prompts|todo))?$/.exec(p);
    if (one !== null) {
      return await mon_http(req, one[1], one[2] ?? "");
    }
    if (p === "/api/signins" || p === "/api/signins/code") {
      return await SignIns.http(req, p, signed_in);
    }
    switch (p) {
      case "/api/settings": {
        return await settings(req);
      }
      case "/api/instructions": {
        return await instructions_http(req);
      }
      case "/api/pins": {
        return await pins(req);
      }
      case "/api/media": {
        if (req.method !== "POST" || req.body === null) {
          return new Response("a file is posted", { status: 405 });
        }
        // a device's upload names the mon it is for
        const q = new URL(req.url).searchParams;
        const who = q.get("who");
        const to = (who === null ? undefined : chats.get(who)) ?? chat;
        const file = q.get("name") ?? "";
        const size = req.headers.get("content-length");
        const room = Web.room(file, size === null ? null : Number(size));
        const out = typeof room === "string" ? { error: room } : await Memory.media_add(to.mem, req.body, file, room);
        return Response.json("error" in out ? out : { ...out, url: "/media/" + to.id + "/" + out.name }, { status: "error" in out ? 400 : 200 });
      }
    }
    if (p.startsWith("/media/")) {
      return Web.media(stored(p), req);
    }
    const file = stored(p);
    const keep = { "cache-control": "private, max-age=31536000, immutable" };
    return file === null ? new Response("not found", { status: 404 }) : new Response(Bun.file(file), { headers: keep });
  }

  async function http(req: Request, server: Bun.Server<Sock["data"]>): Promise<Response | undefined> {
    const p = new URL(req.url).pathname;
    const away = /^(cross|same)-site$/.test(req.headers.get("sec-fetch-site") ?? "");
    if (away && (req.method !== "GET" || p.startsWith("/api/") || p === "/ws")) {
      return new Response("not from another site", { status: 403 });
    }
    try {
      const own = await Owner.http(req);
      if (own !== null) {
        return own;
      }
      if (!OWN.includes(p) && !p.startsWith("/image/") && !p.startsWith("/media/") && !p.startsWith("/api/")) {
        return Web.file(p, req, (id) => opening(chat_of(id)));
      }
      // a script's, signed with its token, not the owner's sign-in
      if (p.startsWith("/api/script/")) {
        return await Script.http(req, p, tools);
      }
      if (!Owner.is(req)) {
        return new Response("sign in first", { status: 401 });
      }
      if (p === "/ws") {
        const q    = new URL(req.url).searchParams;
        const who  = Owner.hash(Owner.token(req));
        const data = { who, tab: q.get("tab") ?? "", wire: q.get("wire"), host: q.get("device"), work: q.get("work") ?? "~/.monhive/work", scratch: q.get("scratch"), shell: q.get("shell") === "PowerShell" ? "PowerShell" : null, device: null, seen: new Set<string>(), active: 0, mon: chat_of(q.get("mon")).id, joined: Date.now() };
        return server.upgrade(req, { data }) ? undefined : new Response("upgrade failed", { status: 400 });
      }
      return await page(p, req);
    } catch (err) {
      return Response.json({ error: err_why(err) }, { status: 500 });
    }
  }

  function post_only(req: Request): Response | null {
    return req.method === "POST" ? null : new Response("an act is a POST", { status: 405 });
  }

  export async function start(port: number): Promise<void> {
    Reap.start();
    await Lock.lock();
    fs.writeFileSync(PID, String(process.pid));
    Owner.open();
    const hello = Team.open();
    Push.keys();
    tools = Tools.serve({
      note       : (text) => note(first(), text),
      change     : () => {
        chats.forEach((chat) => change(chat));
        team_soon();
      },
      off        : () => config.MCP_OFF,
      task_index : Submons.asks,
      taken      : Submons.report,
    }, TOOLS);
    MonTurn.boot(tools);
    Todo.watch((id) => {
      const chat = chats.get(id);
      if (chat !== undefined) {
        change(chat);
      }
    });
    Team.all().forEach((mon) => open(mon.id, tools, mon.id === hello));
    Submons.boot(tools, async (w) => {
      const chat = chats.get(w.mon);
      return chat !== undefined && (await wake(chat, w)).error === undefined;
    }, () => team_soon());
    Cleanup.start();
    SubmonTool.boot(tools, async (mon) => {
      const chat = chats.get(mon);
      if (chat === undefined) {
        return "No mon " + mon + ".";
      }
      const why = await Memory.settle(chat.mem, chat.mem.count, chat.turn.halt.signal);
      return why ?? Memory.view(chat.mem, chat.mem.count, Memory.fitted(chat.mem));
    }, (mon) => chats.get(mon)?.pick ?? null);
    watch();
    pin_sweep();
    setInterval(() => pin_sweep(), PIN_SWEEP).unref();
    process.on("unhandledRejection", unowned);
    Bun.serve<Sock["data"]>({
      port,
      hostname           : "127.0.0.1",
      idleTimeout        : 0,
      maxRequestBodySize : Infinity,
      fetch              : async (req, server) => {
        const res = await http(req, server);
        return res === undefined ? res : Owner.renamed(req, res);
      },
      websocket          : {
        maxPayloadLength         : FRAME,
        backpressureLimit        : BUFFER,
        closeOnBackpressureLimit : true,
        perMessageDeflate        : { compress: "dedicated", decompress: false },
        idleTimeout              : PING / 1000,
        open(ws: Sock) {
          event("a socket", () => {
            if (ws.data.wire !== String(WIRE)) {
              ws.send(JSON.stringify({ $: "error", text: "This page or Monhive is older than the server: reload or reopen it (its installer gives the latest).", build: Web.BUILD, wire: WIRE }));
              return;
            }
            socks.add(ws);
            if (ws.data.host === null) {
              send(ws, { $: "team", mons: mon_rows() });
              join(chat_of(ws.data.mon), ws);
            } else {
              attach(ws);
            }
          }, () => ws.close(1011));
        },
        message(ws: Sock, data) {
          const text = String(data);
          if (text === ACTIVE || text === IDLE) {
            ws.data.active = text === ACTIVE ? Date.now() : 0;
            const chat = chats.get(ws.data.mon);
            if (text === ACTIVE && chat !== undefined && chat.socks.has(ws)) {
              opened(chat);
            }
          } else if (socks.has(ws)) {
            heard(ws, text);
          }
        },
        close(ws: Sock, code) {
          event("a socket", () => leave(ws, code === QUIT));
        },
      },
    });
    setInterval(() => {
      const kept = Owner.kept();
      socks.forEach((sock) => {
        if (kept.has(sock.data.who)) {
          sock.send(TICK);
          return;
        }
        leave(sock, true);
        sock.close(QUIT, "signed out");
      });
      Tools.prune(tools, kept);
      follow();
    }, PING / 2);
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
      process.on(sig, () => process.exit(0));
    }
    process.on("exit", () => {
      fs.rmSync(PID, { force: true });
      SignIns.end_all();
      chats.forEach((chat) => {
        if (chat.turn.call !== null) {
          Memory.stop(chat.mem);
          return;
        }
        // a call cut by the restart is logged, with no result, and what
        // waited for it after it
        try {
          flush(chat);
          chat.turn.later.splice(0).forEach((l) => l.step());
        } catch (err) {
          console.error("monhive: " + err_stack(err));
        }
        stop(chat, null);
        Memory.stop(chat.mem);
      });
    });
    console.log("monhive: serving on port " + port + " (127.0.0.1), data in " + config.DIR);
    Service.ready("serve");
    for (const note of [config.MCP_ENV_NOTE, config.MCP_FILE_STARTUP_NOTE]) {
      if (note !== null) {
        console.error("monhive: " + note);
      }
    }
  }

  async function settings(req: Request): Promise<Response> {
    const fresh = { "cache-control": "no-store" };
    if (req.method === "GET") {
      follow();
      return Response.json(Settings.page(), { headers: fresh });
    }
    if (req.method !== "POST") {
      return new Response("settings are read or saved", { status: 405 });
    }
    const out = await Settings.save(req);
    if (out.saved.length > 0) {
      console.log("monhive: settings saved: " + out.saved.join(", "));
    }
    if (out.wrote) {
      offer_all();
      chats.forEach((chat) => change(chat));
    }
    return Response.json(out.body, { status: out.status, headers: fresh });
  }

  // an editor or Settings saves by moving a new file over the old one,
  // which a watch on the file itself stops seeing
  function watch(): void {
    const names = [config.FILE_PATH, config.KEYS_PATH].map((f) => path.basename(f));
    const off = (err: unknown) => console.error("monhive: settings saved by hand apply after a restart: " + err_why(err));
    let settle: Timer | undefined;
    const reload = () => {
      try {
        config.config_reload();
        offer_all();
      } catch (err) {
        console.error("monhive: the settings changed on disk, but " + err_why(err) + "; the ones before stay");
      }
    };
    try {
      fs.watch(config.DIR, (_, name) => {
        if (name === null || names.includes(path.basename(name))) {
          clearTimeout(settle);
          settle = setTimeout(reload, SETTLE);
        }
      }).on("error", off);
    } catch (err) {
      off(err);
    }
  }

  function unowned(err: unknown): void {
    console.error("monhive: a failure no one owned: " + err_stack(err));
  }

}

// an edit of a mon's settings, done: each setting it changed, as
// "key: before → after", its prompt before and after, if that changed, and
// whether the one before went into its history (a default prompt only
// follows a new name)
type Edited = { mon: Mon; changes: string[]; prompt: [string, string] | null; kept: boolean };

// when each mon's settings last changed (MonRow's edited)
const EDITED = new Map<string, number>();

// what the app's settings of a mon send
const APP_FIELDS = ["name", "about", "picture", "prompt", "account", "overview", "overview_lines", "manage"];

// an edit of there's settings, whoever makes it: the owner in the app (by
// null), a mon with the mons tool, or there itself with the settings
// tool. What x doesn't give (or gives as null) stays; every value is
// checked before any is saved
function edit_mon(there: Chat, x: unknown, by: Chat | null): Edited | string {
  const a = Team.get(there.id);
  if (a === null) {
    return "No mon " + there.id + ".";
  }
  if (!rec(x)) {
    return "An edit is a JSON object.";
  }
  const sent = Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null && v !== undefined));
  const fields = Team.edit(a, sent);
  if (typeof fields === "string") {
    return fields;
  }
  const wanted = knobs(sent, there.mem);
  if (typeof wanted === "string") {
    return wanted;
  }
  let pick = there.pick;
  for (const move of ["model", "effort"] as const) {
    const to = sent[move] === undefined ? pick : Pick.moved(pick, move, config.OFFER, text_of(sent[move]).trim());
    if (typeof to === "string") {
      return to;
    }
    pick = to;
  }
  const flag = ["overview", "manage"].find((k) => sent[k] !== undefined && typeof sent[k] !== "boolean");
  if (flag !== undefined) {
    return flag + " is true or false.";
  }
  if (sent.mcp !== undefined && (!rec(sent.mcp) || Object.values(sent.mcp).some((on) => typeof on !== "boolean"))) {
    return "mcp maps MCP servers' names to true (on) or false (off).";
  }
  const servers = Object.entries(rec(sent.mcp) ? sent.mcp : {});
  const no = servers.map(([n]) => no_mcp_server(there, n)).find((why) => why !== null);
  if (no !== undefined) {
    return no;
  }
  const before = settings_of(a, there);
  for (const [k, [n, on]] of servers.entries()) {
    const out = mcp_switch(there, n, on === true);
    if (out.error !== undefined) {
      const saved = servers.slice(0, k).map(([m, to]) => m + (to === true ? " on" : " off"));
      return out.error + (saved.length === 0 ? "" : " Saved before it: " + saved.join(", ") + ".");
    }
  }
  const was = Team.prompt(a);
  const now = Team.set(a.id, { ...fields, picture: own_picture(there, fields.picture) }, by === null ? null : name(by)) ?? a;
  if (now.account !== a.account) {
    moved(there);
  }
  overview_set(there, wanted);
  if (typeof sent.manage === "boolean" && sent.manage !== manages(there)) {
    there.mem.manage = sent.manage;
    Memory.save(there.mem);
  }
  if (Pick.label(pick) !== Pick.label(there.pick) || pick.profile !== there.pick.profile) {
    pick_to(there, pick);
  }
  const after = new Map(settings_of(now, there));
  const changes = before.flatMap(([k, v]) => (after.get(k) === v ? [] : [k + ": " + v + " → " + (after.get(k) ?? "")]));
  const prompt = Team.prompt(now);
  if (changes.length > 0 || was !== prompt) {
    EDITED.set(a.id, Date.now());
  }
  chats.forEach((c) => change(c));
  return { mon: now, changes, prompt: was === prompt ? null : [was, prompt], kept: a.prompt !== now.prompt };
}

// a chat whose Claude account changed: what waits on a usage limit of the
// old one asks again now, on the new one
function moved(chat: Chat): void {
  Memory.wake(chat.mem);
  chat.resume?.nap.abort();
}

// a call as small as can be on the account a chat waits on, so the service
// tells whether its usage limit is gone: if it got through, the chat's
// wait (nap) ends
function ask_limit(chat: Chat, vendor: Vendor, nap: AbortController): void {
  const pick = AskAI.falls(chat.pick).find((p) => p.vendor === vendor);
  if (pick === undefined) {
    return;
  }
  const { profile: _profile, ...run } = Pick.ask(pick);
  void AskAI.ask({ ...run, system: PROBE, blocks: [{ text: PROBE, mark: false }], searches: 0, server: "", no_wait: true, ...account(chat.id), who: "probe" }, () => {}).done.then((end) => {
    if (end.ok) {
      nap.abort();
    }
  });
}

// an edit's answer to the mons tool, or (own) to the settings tool, with
// the instructions for all mons before and after, if it changed them
function edit_answer(out: Edited | string, own: boolean, rules: [string, string] | null): Done {
  if (typeof out === "string") {
    return { text: out, fail: true };
  }
  const name = out.mon.name;
  const all = [...out.changes, ...(out.prompt === null ? [] : ["prompt:", Diff.unified(out.prompt[0], out.prompt[1], DIFF_LINES)]), ...(rules === null ? [] : ["instructions:", Diff.unified(rules[0], rules[1], DIFF_LINES)])];
  if (all.length === 0) {
    return { text: "Nothing changed: " + (own ? "you have" : name + " has") + " these settings already.", fail: false };
  }
  if (!own) {
    return { text: "Edited " + name + ":\n" + all.join("\n"), fail: false };
  }
  const kept = !out.kept ? "" : " Your system prompt before is kept in your prompt history: the user can revert to it in your settings in the app, or you can set it back with prompt.";
  const ruled = rules === null || rules[0] === "" ? "" : " The instructions for all mons before are kept in their history: the user can revert to them in Settings in the app.";
  return { text: "Changed your settings:\n" + all.join("\n") + "\nThey apply from your next turn." + kept + ruled, fail: false };
}

function own_settings(chat: Chat, args: z.infer<typeof SETTINGS_INPUT>): Done {
  const a = Team.get(chat.id);
  if (a === null) {
    return { text: "No mon " + chat.id + ".", fail: true };
  }
  if (args.action === "show") {
    return { text: shown(a, chat, true), fail: false };
  }
  const { action, instructions: rules, ...given } = args;
  const rest = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null));
  const change = rules === undefined ? rest : { ...rest, instructions: rules };
  const why = Team.mine_refused(change, chat.mem.overview) ?? (rules === undefined ? null : Team.instructions_wrong(rules));
  if (why !== null) {
    return { text: why, fail: true };
  }
  const out = edit_mon(chat, rest, chat);
  const was = Team.instructions();
  if (typeof out !== "string" && rules !== undefined) {
    Team.instructions_set(rules, name(chat));
  }
  const now = Team.instructions();
  return edit_answer(out, true, was === now ? null : [was, now]);
}

// /api/instructions: GET the instructions for all mons and their history; POST
// { prompt } to set them, or { id } to revert to a version, as the owner
async function instructions_http(req: Request): Promise<Response> {
  if (req.method === "GET") {
    return Response.json({ prompt: Team.instructions(), versions: Team.instructions_versions() });
  }
  if (req.method !== "POST") {
    return new Response("the instructions for all mons are read or set", { status: 405 });
  }
  const x: unknown = await req.json().catch(() => null);
  const id = get(x, "id");
  const prompt = id === undefined ? get(x, "prompt") : Team.instructions_versions().find((v) => v.id === id)?.prompt;
  const why = typeof prompt === "string" ? Team.instructions_set(prompt, null) : id === undefined ? "prompt is text." : "That version is no longer kept.";
  return Response.json(why === null ? {} : { error: why }, { status: why === null ? 200 : 400 });
}

// a script's message, by its token's name, as chat's mon's: "[Script
// name] text" in the chat of to (another mon's says whose script it is)
async function script_message(chat: Chat, to: string, text: string, by: string): Promise<Done> {
  const them = Team.by_name(to);
  const there = them === null ? undefined : chats.get(them.id);
  if (them === null || there === undefined) {
    return { text: "No mon " + to + ". The mons: " + (Team.active().map((a) => a.name).join(", ") || "none") + ".", fail: true };
  }
  if (them.archived !== 0) {
    return { text: them.name + " is archived.", fail: true };
  }
  if (text.trim() === "") {
    return { text: "Say something.", fail: true };
  }
  const said = delivery_text("script", by, text);
  const why = await TurnCalls.take(there.turn, { kind: "work", text: them.id === chat.id ? said : said.replace("] ", "] " + name(chat) + "'s script, "), images: [] });
  return why === null ? { text: "Sent to " + them.name + ".", fail: false } : { text: why, fail: true };
}

// the runs run timers owe, each started when it can be (timer_run); a
// once timer's goes with its run
function timer_owed(chat: Chat): void {
  if (archived(chat)) {
    return;
  }
  const mem = chat.mem;
  let changed = false;
  mem.timers = mem.timers.flatMap((t) => {
    if (t.run === undefined || t.run.owed === null) {
      return [t];
    }
    const act = "timer " + t.id + " " + t.run.owed;
    if (Owner.act_get(act) === null && !timer_run(chat, t, act)) {
      return [t];
    }
    changed = true;
    return Timer.timer_started({ ...t, run: t.run }) ?? [];
  });
  if (changed) {
    Memory.save(mem);
    timed(chat);
  }
}

// a run timer's command started as a job on its device, with a token of
// its own for its mon, held till the device tells its end (timer_ran, or
// Token.settle); false: its device isn't linked now, or hasn't said yet
// what it runs
function timer_run(chat: Chat, t: Timer.Timer, act: string): boolean {
  const run = t.run;
  const signin = run === undefined ? null : Tools.signin(chat.tools, run.device);
  if (run === undefined || signin === null) {
    return false;
  }
  Owner.act_put(act, {});
  const name = "timer " + t.id;
  if (Token.running(chat.id, name, signin) || Tools.tags(chat.tools).some((x) => x.mon === chat.who && Timer.tag_read(x.tag)?.timer === t.id)) {
    console.log("monhive: timer " + t.id + "'s last run still runs: this one skipped");
    return true;
  }
  const { token, secret } = Token.make(chat.id, name, "run", { device: run.device, login: signin });
  const tag: Timer.Tag = { timer: t.id, run: token.id, once: t.cron === null, device: run.device };
  const job = { name: "run", input: { command: run.command, env: { MONHIVE_TOKEN: secret }, tag: JSON.stringify(tag) }, cwd: chat.who };
  void Tools.on_device(chat.tools, run.device, job, new AbortController().signal, crypto.randomUUID()).then((out) => out.fail && console.error("monhive: timer " + t.id + "'s run: " + out.text));
  return true;
}

// a run timer's run ended: its token revoked; one that failed counted,
// its mon told once they come to the timer's number (Timer.timer_ran);
// the one run of a once timer that failed told at once. Told as a wake of
// the run's, so a restart doesn't repeat it, and the timer saved told only
// once the wake is logged or queued, so a restart before that doesn't lose
// it (one after it, before the save, may have the next failure tell again)
function timer_ran(chat: Chat, text_tag: string, ran: Ran, text: string): void {
  const tag = Timer.tag_read(text_tag);
  if (tag === null) {
    return;
  }
  Token.revoke(tag.run);
  const t = chat.mem.timers.find((x) => x.id === tag.timer);
  const tell = (said: string) => wake(chat, { id: "timer " + tag.timer + " run " + tag.run, mon: chat.who, text: said }).then((out) => {
    if (out.error !== undefined) {
      console.error("monhive: timer " + tag.timer + ": its mon wasn't told: " + out.error);
    }
  });
  if (ran === "gone") {
    return;
  }
  if (t?.run === undefined) {
    if (ran === "failed" && tag.once) {
      void tell(Timer.timer_failed({ id: tag.timer, cron: null, run: { device: tag.device, failed: 1 } }, text));
    }
    return;
  }
  const { timer, tell: told } = Timer.timer_ran({ ...t, run: t.run }, ran === "ok");
  chat.mem.timers = chat.mem.timers.map((x) => (x === t ? timer : x));
  void (told ? tell(Timer.timer_failed(timer, text)) : Promise.resolve()).then(() => {
    Memory.save(chat.mem);
    change(chat);
  });
}
