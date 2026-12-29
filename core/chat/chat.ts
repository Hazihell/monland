import * as fs from "node:fs";
import { z } from "zod";
import type { Ask, Block, End, Event, Kind, Limited, Out as Done, Parked, Said, Whose, ModelCall } from "../../protocol/model.ts";
import { AskAI, OpenAI, LIMIT, Limit, Model, Models } from "../model/model.ts";
import { call_parse, call_text } from "../../lib/call.ts";
import { Disk } from "../disk/disk.ts";
import { Addons } from "../addons/addons.ts";
import { end_id, Mcp } from "../devices/devices.ts";
import * as Import from "../../lib/import.ts";
import * as Md from "../../lib/md.ts";
import { JOBS, Memory, type Msg as Log, type Pair, type Picked, type Share, type Pending, TOKEN } from "../memory/memory.ts";
import { Owner, Token } from "../auth/auth.ts";
import { Pick, VENDORS, type Offer, type Run, type Vendor } from "../../lib/pick.ts";
import { ACTIVE_MS, Push } from "../push/push.ts";
import { Team, Prompts } from "../team/team.ts";
import { install_cmd } from "../../lib/version.ts";
import { move_over, read_json } from "../write/write.ts";
import { Setup } from "../workspace/workspace.ts";
import { TurnCalls, type Heard } from "./turn-calls.ts";
import { type Body, done, fresh, read } from "./body.ts";
import { type DeviceName, MON_ID, type MonId } from "../../lib/ids.ts";
import * as Timer from "../../lib/timer.ts";
import { tag_read } from "../../lib/timer-stored.ts";
import { MonTurn, type Port } from "./mon-turn.ts";
import { SEARCHES, tool_def, Tools, type MonTools, type Ran } from "../tools/tools.ts";
import { Answers } from "../answers/answers.ts";
import { ACTIVE, type Answer, type Api, type Client as Says, type FromDevice as Wired, IDLE, type JobEnd, type Live, type MonRow, type Part, type Posted as Posts, type Queued, type Server as Out, type Spent, type SubmonRow, SUMMARIES, type Sums, type Meter, type Wait } from "../../protocol/app.ts";
import { GOING, OPENED, OUTSIDE_SAID, RAN } from "../../protocol/command.ts";
import { IMAGES } from "../../lib/media.ts";
import { limit_note } from "../../lib/time.ts";
import { live_land, live_push } from "../../lib/live.ts";
import * as Http from "../http/http.ts";
import * as config from "../config/config.ts";
import { err_stack, err_why } from "../../lib/err.ts";
import { delivery_read, delivery_relayed, delivery_text, type Delivery } from "../../lib/delivery.ts";
import { Running } from "../running/running.ts";
import { Wire } from "../../protocol/hold.ts";
import { DATA_DIR } from "../../lib/env.ts";
export { MonTurn } from "./mon-turn.ts";
export { TurnCalls } from "./turn-calls.ts";

const TURN = "the main turn";

// a message's /name: its first word, if a skill's name (DeviceTools.skills)
const SLASH = /^\/([a-z0-9-]{1,64})(?=\s|$)/;

// where a chat's messages go: a link, or a page being made
type To = { data: { seen: Set<string> }; send: (text: string, compress?: boolean) => unknown };

type Msg = { id: number; end: number };

type Eye = { parts: Part[]; from: number };

type Check = { call: ModelCall; goal: string };

const KEPT = z.object({ a: z.number(), b: z.number(), said: z.number(), spent: z.number(), why: z.string().nullish() });

type Kept  = Omit<z.infer<typeof KEPT>, "why">;
type Batch = Kept & { micros: number[][]; open: number[]; left: number; all: number };

// id: its mon's, also its name at the tools and its scratch folder's
type Parts = {
  id    : MonId;
  mem   : Memory;
  tools : Tools;
  socks : Set<Http.PageSock>;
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

export type Chat = Parts & Doing & Turn;

const WIN        = process.platform === "win32";
const SEQ        = { n: 0 };

const MONS_DIR     = DATA_DIR + "/mons";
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

const SAID = z.object({ id: z.string().min(1), mon: z.string().optional().catch(undefined) });

const PICK = z.object({ vendor: z.enum(VENDORS), model: z.string(), effort: z.string(), speed: z.string(), profile: z.string().optional() });
const ON = z.union([z.boolean(), z.enum(["true", "false"]).transform((on) => on === "true")]);
const ACTS = [
  z.object({ $: z.literal("stop") }),
  z.object({ $: z.literal("goal"), text: z.string().nullable() }),
  z.object({ $: z.literal("go"), on: ON }),
  z.object({ $: z.literal("pick"), to: PICK }),
  z.object({ $: z.literal("mcp"), name: z.string(), on: ON }),
  z.object({ $: z.literal("conversation"), on: ON }),
  z.object({ $: z.literal("unschedule"), id: z.string() }),
] as const;
type Act = z.infer<(typeof ACTS)[number]>;

const CLIENT = z.discriminatedUnion("$", [
  ...ACTS,
  z.object({ $: z.literal("open"), mon: z.string() }),
  z.object({ $: z.literal("zoom"), part: z.tuple([z.number(), z.number()]) }),
]) satisfies z.ZodType<Says>;
type Client = z.infer<typeof CLIENT>;

const POSTED = z.discriminatedUnion("$", [
  ...ACTS,
  z.object({ $: z.literal("say"), sizes: z.string().transform((sizes) => sizes.split(",").filter(Boolean).map(Number)).pipe(z.array(z.number().int().nonnegative())) }),
  z.object({ $: z.literal("import") }),
  z.object({ $: z.literal("voice"), type: z.string() }),
]) satisfies z.ZodType<Exclude<Says, { $: "open" | "zoom" }> | Posts>;
type Posted = Exclude<z.infer<typeof POSTED>, Act>;

const JOB_END = { mon: z.string().brand<"MonId">(), text: z.string(), tag: z.string().optional(), ok: z.boolean(), cut: z.boolean().optional(), submon: z.string().brand<"SubmonId">().optional() };
const JOB = z.object({ id: z.string(), request: z.string(), mon: z.string().brand<"MonId">(), command: z.string(), since: z.number(), tag: z.string().optional(), submon: z.string().brand<"SubmonId">().optional(), task_index: z.number().optional() });
const FROM_DEVICE = z.discriminatedUnion("$", [
  z.object({ $: z.literal("servers"), mcp: z.unknown() }),
  z.object({ $: z.literal("running"), jobs: z.array(JOB) }),
  z.object({ $: z.literal("done"), ...JOB_END }),
  z.object({ $: z.literal("out"), request: z.string(), out: z.unknown().transform(Wire.out), job: z.object(JOB_END).optional() }),
  z.object({ $: z.literal("ran"), ran: RAN }),
  z.object({ $: z.literal("seen"), look: z.string(), pids: z.string(), running: z.array(GOING), opened: OPENED.nullable(), outside: OUTSIDE_SAID.optional() }),
  z.object({ $: z.literal("spent"), pids: z.string(), pid: z.int(), mon: z.string().brand<"MonId">(), submon: z.string().brand<"SubmonId">().optional(), cpu: z.number().nonnegative(), ms: z.number() }),
]) satisfies z.ZodType<Wired>;
type FromDevice = z.infer<typeof FROM_DEVICE>;

const PICTURED   = 20;

// the longest a /name's skill takes to load from its device
const SLASH_WAIT = 10e3;

// the message of a call that only asks whether an account's usage limit
// is gone (ask_limit)
const PROBE      = "Reply with ok.";
const PROBE_WAIT = 60e3;

const HELLO_LINE = "reply: hello: Monland, one endless chat kept in a memory tree, recent days in more detail; build anything for years; recalls the past (ad2cat.py); a chatbot with a memory system; monland device on the user's computers.";

// a message to a page this long or longer goes deflated, if the page takes
// that: a chat's messages, as it opens, are most of what a page gets
const WS_ZIP      = 64;

// parts: in the order the prompt cache keys on
type Hooks = {
  parts  : Array<(chat: Chat) => Block>;
  submons: (mon: MonId) => SubmonRow[];
  owed   : (chat: Chat) => void;
  spent  : (its: Spent) => void;
  ran    : (chat: Chat, tag: string, ran: Ran, text: string) => void;
  drops  : Array<(mon: MonId) => void>;
};

let hooks: Hooks;

export function boot(t: Tools, hello: string | null, h: Hooks): void {
  [tools, hooks] = [t, h];
  MonTurn.boot(tools);
  Team.all().forEach((mon) => open(mon.id, tools, mon.id === hello));
}

export function open(id: MonId, tools: Tools, hello = false): Chat {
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
  const pick = Pick.load(mem.pick, Models.offer(account(id).account), config.section("models").default_model);
  const chat: Chat = {
    id, mem, tools, pick, socks: new Set(), acts: new Map(), turn: main, model: "", check: null, asked: false,
    eye: { parts: [], from: 0 }, after: Promise.resolve(), batch: null, writes: Promise.resolve(), deferred: null, sums: null, resume: null, limits: null, bell: undefined, fresh: true, told: false, gist: -1, stopped: false, overview: null, keyed: null, gone: [],
  };
  const mon_tools: MonTools = { mem, note: (text) => note(chat, text), report: (text) => report(chat, text), timed: () => timed(chat), ran: (tag, ran, text) => hooks.ran(chat, tag, ran, text), manages: () => manages(chat) };
  tools.mons.set(id, mon_tools);
  chats.set(id, chat);
  keep_picks();
  const saved = mem.pick === null ? null : pick_name(mem.pick);
  if (saved !== null && saved !== pick_name(Pick.sent(pick))) {
    mem.pick = Pick.sent(pick);
    mem.used = null;
    Memory.save(mem);
    keep_picks();
    note(chat, saved + " isn't offered here, so the chat now runs on " + pick_name(Pick.sent(pick)) + ".");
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

function pick_name(pick: Picked): string {
  return pick.profile ?? Pick.text(pick);
}

export function name(chat: Chat): string {
  return Team.get(chat.id)?.name ?? "";
}

function share(chat: Chat, system: { system: string; own?: string }): Share {
  return { ...run_now(chat), ...system, searches: 0, server: "", ...account(chat.id) };
}

function run_now(chat: Chat): Run {
  return Models.run(chat.pick, account(chat.id).account);
}

export function offered(chat: Chat): Offer {
  return Models.offer(account(chat.id).account);
}

// the Claude account a mon's calls take, its summaries' too (none:
// personal)
function account(id: MonId): { account?: string } {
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

export async function tell(chat: Chat, text: string): Promise<string | null> {
  return await TurnCalls.take(chat.turn, { kind: "user", text, images: [] });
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
  const out = await Tools.call(chat.tools, chat.id, { id: of, name: "skill", args: input }, AbortSignal.timeout(SLASH_WAIT));
  const head = "skill " + JSON.stringify(input);
  return { call: { of, text: head + "\n" + (out.fail ? "error: " : "") + out.text, result: head.length } };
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
      if (run_now(chat).model === model) {
        used(chat, tokens);
      }
    },
    cut    : (text) => after_write(chat, () => noted(chat, text)),
    unsaved: (why) => unsaved(chat, why),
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
  Tools.hold(chat.tools, chat.id);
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

function parts(chat: Chat, overview: string | null): Block[] {
  return [...hooks.parts.map((part) => part(chat)), ...overview_block(overview)];
}

function overview_block(overview: string | null): Block[] {
  return overview === null ? [] : [{ text: overview, mark: false }];
}

function ending(chat: Chat): void {
  Tools.free(chat.tools, chat.id);
  const halt = chat.turn.halt.signal;
  const reason: unknown = halt.reason;
  const why = halt.aborted && typeof reason === "string" ? reason : null;
  halted(chat, why);
  chat.sums = null;
}

function finish(chat: Chat): void {
  chat.fresh = true;
  live(chat);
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
  Mcp.heard(chat.tools.mcp, Tools.off(chat.tools), chat.id);
  const text = (chat.stopped ? STOPPED_TOLD + "\n\n" : "") + says.map((say) => Prompts.labeled(say)).join("\n\n");
  chat.stopped = false;
  const imgs = says.flatMap((say) => say.imgs);
  chat.eye = eye(mem, since);
  chat.socks.forEach((sock) => show(chat, sock));
  const blocks = [...view, ...parts(chat, chat.overview), { text: Prompts.prompt("turn") + "\n\n" + text, mark: true }];
  const ask = { ...share(chat, system(chat)), searches: SEARCHES, blocks, imgs, no_wait: true, limits: limited, who: chat.id };
  chat.model = ask.name;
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
  if (!end.ok && end.failure.$ === "gone" && !halt.signal.aborted && chat.gone.length < GONE) {
    chat.gone.push(now);
    const note: Pending = { kind: "note", text: Prompts.prompt(end.failure.restarted ? "restarted" : "turn-died"), images: [] };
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
    if (end.failure.$ === "limit") {
      park(chat, end.failure);
    } else {
      failed(chat, Models.why(end.text, AskAI.falls(run_now(chat)), account(chat.id).account), end.failure.$ === "signed_out" ? end.failure.whose : undefined);
    }
    // the turn runs again, its messages with it, once signed in (signed_in);
    // a model that doesn't need that sign-in takes them now
    if (end.failure.$ === "signed_out" && Models.all_on(end.failure.whose, AskAI.falls(run_now(chat)), account(chat.id).account)) {
      TurnCalls.drop(main);
    }
  }
  if (!end.ok && end.long && chat.mem.conversation !== null) {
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
  const blocks = [...Memory.view(mem, at, Memory.fitted(mem)), ...overview_block(chat.overview), { text: tail.join("") + "\n" + Prompts.prompt("goal-ask") + "\n\n" + goal, mark: true }];
  return { call: AskAI.ask({ ...share(chat, { system: Prompts.prompt("goal", { Name: name(chat) }) }), blocks, no_wait: true, limits: limits(chat), who: "goal" }, (ev) => ev.$ === "Offline" && on(chat, ev)), goal };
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
  if (on && !end.ok && end.failure.$ === "limit") {
    park(chat, end.failure, goal);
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

// another mon's message, as it lands in that one's chat: a turn there
async function message(chat: Chat, to: string, text: string): Promise<Done> {
  const me = name(chat);
  const them = Team.by_name(to);
  if (them === null || them.id === chat.id) {
    const others = Team.active().filter((a) => a.id !== chat.id).map((a) => a.name);
    return { text: (them === null ? "No mon " + to + "." : "That's you.") + " The others: " + (others.join(", ") || "none") + ".", fail: true };
  }
  if (them.archived !== null) {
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
    note(chat, "No reply: the sign-in to " + Model.label(signed_out) + " is off or has ended. Once it's signed in again, this turn runs again.", signed_out);
  }
}

// what kept part of a turn out of the memory may keep this note out too:
// then the open pages alone are told
function unsaved(chat: Chat, why: string): void {
  const text = "Part of this turn couldn't be saved: " + why.replace(/\.$/, "") + ".";
  try {
    note(chat, text);
  } catch {
    all(chat, { $: "note", text });
  }
}

function limits(chat: Chat): number {
  return chat.limits?.vendor === chat.pick.vendor ? chat.limits.n : 0;
}

function park(chat: Chat, { vendor, until: reset, limits: n, extra }: Limited, goal: string | null = null): void {
  const { ms, known } = Limit.wait_for(reset, n, LIMIT);
  const until = Date.now() + ms;
  const first = chat.limits?.vendor !== vendor;
  unpark(chat);
  const wake = new AbortController();
  const nap = new AbortController();
  chat.resume = { wake, goal, nap };
  chat.limits = { vendor, n };
  chat.turn.limit = { until, known, vendor };
  const probe = () => ask_limit(chat, vendor, nap);
  void Limit.wait({ vendor, ...account(chat.id) }, ms, AbortSignal.any([wake.signal, nap.signal]), { probe, extra }).then(() => go_on(chat, wake, goal));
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

export function note(chat: Chat, text: string, signed_out?: Whose): void {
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
  live(chat);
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
    live(chat);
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
  all(chat, { $: "entry", id: i, kind, ...said, date, images: roots.flatMap((r) => r.images ?? []), of, tool, from, signed_out, ...pages, ...queued, live: live_parts(chat) });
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
  live(chat);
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
  const window = Models.window(chat.pick, account(chat.id).account);
  if (mem.conversation === null || window === null) {
    return null;
  }
  const tokens = mem.used === null ? guess(chat) : mem.used + Math.ceil(Memory.talk_size(mem, mem.count, mem.used_at) / TOKEN);
  return { tokens, window };
}

function guess(chat: Chat): number {
  const mem = chat.mem;
  const blocks = [...Memory.view(mem, mem.count, mem.view.parts, mem.conversation), ...parts(chat, overview(chat))];
  const texts = [...Object.values(system(chat)), JSON.stringify(Tools.listed(chat.tools, chat.id)), ...blocks.map((b) => b.text)];
  return Math.ceil(texts.reduce((n, text) => n + Memory.bytes(text), 0) / TOKEN);
}

function room(chat: Chat): number {
  const window = Models.window(chat.pick, account(chat.id).account);
  return window === null ? Infinity : Memory.talk_room(window);
}

function model_name(chat: Chat): string {
  return chat.pick.profile ?? Pick.said(chat.pick, offered(chat));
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
    run.offline = null;
    run.live = [];
    unanswered(chat);
    return;
  }
  if (ev.$ === "Limit") {
    return limit(chat, ev.limit);
  }
  if (ev.$ === "Offline") {
    run.offline = ev.vendor;
    return change(chat);
  }
  if (ev.$ === "Again") {
    run.live = [];
    live(chat);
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
  const land = () => {
    if (ev.notice === true) {
      run.live = [];
    } else if (ev.kind !== "echo") {
      live_land(run.live, ev.kind, ev.text);
    }
  };
  if (ev.kind === "tool" && ev.of !== undefined) {
    land();
    run.calls.set(ev.of, { text: ev.text, tool: ev.text.split(" ", 1)[0], logged: false, started: ev.queued !== true, answered: false, n: SEQ.n++ });
  } else if (ev.kind === "mind") {
    land();
    all(chat, { $: "entry", kind: ev.notice === true ? "note" : "mind", text: ev.text, live: live_parts(chat) });
  } else if (ev.kind !== "user") {
    const { kind, text, of, key } = ev;
    const call = of === undefined ? undefined : run.calls.get(of);
    if (call !== undefined) {
      call.started = true;
    }
    after_write(chat, () => {
      land();
      const pair = of === undefined ? {} : { of, tool: run.calls.get(of)?.tool };
      if (kind === "echo" && run.calls.get(of ?? "")?.logged === false) {
        push(chat, kind, text, [], undefined, pair);
      } else {
        behind(chat, () => put(chat, { kind, text, ...pair, replay_key: key }, false), { kind, text });
      }
      if (of !== undefined && run.calls.delete(of)) {
        live(chat);
        later(chat);
      }
    });
  }
  live(chat);
}

function limit(chat: Chat, limit: Parked | null): void {
  const run = chat.turn;
  run.limit = limit;
  change(chat);
}

function ran(chat: Chat, ev: Extract<Event, { $: "Run" }>): void {
  const run = chat.turn;
  const now = ev.from === null ? null : Pick.text(ev.run);
  chat.model = ev.run.model;
  if (now === run.fell) {
    return;
  }
  run.fell = now;
  const text = ev.from === null ? "Back on " + Pick.text(ev.run) + "." : Pick.text(ev.from) + " failed: " + ev.why.replace(/\.$/, "") + ". Going on with " + now + ".";
  after_write(chat, () => noted(chat, text, ev.key));
}

function live_parts(chat: Chat): Live[] {
  const run = chat.turn;
  const calls = [...run.calls].filter(([, call]) => !call.logged).map(([of, call]) => ({ n: call.n, live: { kind: "tool" as const, text: call.text, of } }));
  const later = run.later.map(({ n, live }) => ({ n, live }));
  return [...calls, ...later].sort((a, b) => a.n - b.n).map((x) => x.live).concat(run.live);
}

function unanswered(chat: Chat): void {
  const run = chat.turn;
  const ids = [...run.calls.keys()];
  after_write(chat, () => {
    flush(chat);
    ids.forEach((id) => run.calls.delete(id));
    later(chat);
    live(chat);
  });
}

// the model is asked again once each call of its answer has its result
function asks(chat: Chat, ev: Event): void {
  const asked = ev.$ === "Entry" && ev.kind === "echo" && ev.of !== undefined && [...chat.turn.calls.values()].every((call) => call.answered);
  if (asked !== chat.asked) {
    chat.asked = asked;
    change(chat);
  }
}

function live(chat: Chat): void {
  all(chat, { $: "live", live: live_parts(chat) });
}

export function archived(chat: Chat): boolean {
  return (Team.get(chat.id)?.archived ?? null) !== null;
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

function has(chat: Chat, id: string): boolean {
  return chat.turn.queue.some((x) => x.q.act === id) || chat.mem.parked.some((q) => q.act === id) || Owner.act_get(id) !== null;
}

export async function answered(chat: Chat, id: string, text: string, how: "new" | "again" | "taken"): Promise<string | null> {
  if (has(chat, id)) {
    return null;
  }
  const images = pictured(chat, text, []);
  // one an addon took reaches its mon, without its pictures if they can't be kept
  const post: Pending = { kind: "user", text, images: await (how === "taken" ? images.catch(() => []) : images), act: id };
  if (archived(chat)) {
    how !== "new" && held(chat, post);
    return how === "new" ? name(chat) + " is archived: restore it in Settings to message it." : null;
  }
  const why = await TurnCalls.take(chat.turn, post);
  await Disk.synced();
  return why;
}

// a device's job report, or a submon's wake message, acked once
// it's queued, and taken once: a device sends it again until acked, a
// server's boot sends a wake again till its act is logged
export async function wake(chat: Chat, { id, mon, text }: Delivery): Promise<Answer> {
  if (has(chat, id)) {
    return {};
  }
  text = mon === chat.id ? text : delivery_relayed(text, mon);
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
  Push.notify(Owner.open(), text, { title: mon.name, url: "/m/" + mon.id, tag: "monland-" + mon.id });
}

function after(chat: Chat): void {
  if (!config.section("chat").after) {
    return;
  }
  chat.after = chat.after.then(async () => {
    const shell = WIN ? [Bun.which("pwsh") ?? "powershell.exe", "-NoProfile", "-NonInteractive", "-Command"] : ["/bin/sh", "-c"];
    const proc = Bun.spawn([...shell, config.section("chat").after], { stdout: "ignore", stderr: "pipe", windowsHide: true });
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
  const imported = done(chat.mem);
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
  const [saved = null] = Disk.readable([file], (at) => read_json(at, KEPT));
  if (saved === null) {
    return null;
  }
  chat.mem.hold[1] = saved.why === "paused" ? "paused" : null;
  return batch(chat, saved);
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
    chat.model = run_now(chat).name;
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
export function timed(chat: Chat, retry = false): void {
  clearTimeout(chat.bell);
  const owed = chat.mem.timers.some(Timer.timer_owes);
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
      if (dues.length > 0 && Http.full()) {
        console.error("monland: the schedules wait: " + Http.FULL);
        return timed(chat, true);
      }
      if (dues.length > 0) {
        const act = (t: Timer.Timer) => "timer " + t.id + " " + t.at;
        const fresh = dues.filter((t) => Owner.act_get(act(t)) === null && !chat.turn.queue.some((x) => x.q.act === act(t)));
        mem.timers = mem.timers.flatMap((t) => (dues.includes(t) ? (Timer.timer_fired(t, at, fresh.includes(t)) ?? []) : [t]));
        // the messages saved queued before the timers are saved fired, as
        // the run may take them off its queue at once; a restart then logs
        // each once, by the act it carries
        const says: Pending[] = fresh.filter((t) => t.$ === "wake").map((t) => ({ kind: "work", text: Timer.timer_say(t, at), images: [], act: act(t) }));
        mem.queue = [...chat.turn.queue.map((x) => x.q), ...says];
        Memory.save_queue(mem);
        Memory.save(mem);
        TurnCalls.take_all(chat.turn, says);
      }
      hooks.owed(chat);
      timed(chat);
    } catch (err) {
      console.error("monland: the schedules failed: " + err_stack(err));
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

function send(to: { send: To["send"] }, msg: object): void {
  const text = JSON.stringify(msg);
  to.send(text, text.length >= WS_ZIP);
}

function state(chat: Chat): Out {
  const batch = chat.batch;
  const why = chat.mem.hold[1];
  const importing = batch && { done: batch.all - time(batch), total: batch.all, why, msgs: batch.b - batch.a, open: batch.open };
  const timers = chat.mem.timers.map(Timer.timer_stored).map((t) => ({ ...t, text: t.text.length > TIMER_TEXT ? t.text.slice(0, TIMER_TEXT) + "…" : t.text }));
  const off = Tools.off(chat.tools);
  const mcp = [...chat.tools.mcp.all.keys()].map((name) => ({ name, on: !off.includes(name) }));
  const conversation = chat.mem.conversation === null ? null : { model: model_name(chat), guess: chat.mem.used === null, meter: meter(chat) };
  const shown = (text: string): string => (text.length > QUEUED_TEXT ? text.slice(0, QUEUED_TEXT) + "…" : text);
  const run = chat.turn;
  const queue: Queued[] = run.queue.map(({ q }) => ({ kind: q.kind, text: shown(q.text) }));
  const sent = run.sent.flatMap(({ m }) => Array.from({ length: m.end - m.id }, (_, k) => m.id + k));
  const bg = Tools.bg(chat.tools, (j) => j.mon === chat.id);
  return { $: "state", mon: chat.id, busy: run.busy, wait: waits(chat), pick: Pick.sent(chat.pick), ...offered(chat), importing, limit: run.limit, offline: run.offline, queue, sent, sums: sums(chat), again: chat.mem.again, timers, mcp, skills: Tools.slashes(chat.tools), conversation, bg, cards: Addons.cards(chat.id), pieces: Addons.pieces(), build: Http.BUILD, thinking: config.section("chat").thinking };
}

function puts(chat: Chat): Out {
  return { $: "puts", puts: Addons.puts(chat.id) };
}

export function tell_puts(chat: Chat): void {
  all(chat, puts(chat));
  team_soon();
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
  const pick = Pick.load(chat.mem.pick, offered(chat), config.section("models").default_model);
  const saved = chat.mem.pick === null ? null : pick_name(chat.mem.pick);
  chat.pick = pick;
  if (saved !== null && saved !== pick_name(Pick.sent(pick))) {
    chat.mem.pick = Pick.sent(pick);
    chat.mem.used = null;
    Memory.save(chat.mem);
    keep_picks();
    note(chat, saved + " isn't offered here, so the chat now runs on " + pick_name(Pick.sent(pick)) + ".");
  }
  change(chat);
  talked(chat, TALK_SMALL);
}

export function change(chat: Chat): void {
  const work = running(chat);
  if (String(work) !== String(chat.mem.work)) {
    chat.mem.work = work;
    Memory.save(chat.mem);
  }
  all(chat, state(chat));
  team_soon();
}

export function change_all(): void {
  chats.forEach((c) => change(c));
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

function join(chat: Chat, sock: Http.PageSock, replaced?: string): void {
  sock.data.mon = chat.id;
  sock.data.seen = new Set();
  chat.socks.add(sock);
  greet(chat, sock, replaced);
}

// what a link that opens on a chat is sent first
function greet(chat: Chat, to: To, replaced?: string): void {
  send(to, { ...state(chat), ...(replaced === undefined ? {} : { replaced }) });
  send(to, puts(chat));
  show(chat, to);
  send(to, { $: "live", live: live_parts(chat) });
}

// \u003c for <, which could end the script element they are in
function opening(chat: Chat): string {
  const texts: string[] = [];
  const to = { data: { seen: new Set<string>() }, send: (text: string) => texts.push(text) };
  send(to, { $: "team", mons: mon_rows() });
  greet(chat, to);
  return "[" + texts.join(",").replaceAll("<", "\\u003c") + "]";
}

type Incoming<T> = { id: string; mon?: string; act: T };

type Refused = { id: string; error: string };

function incoming<T>(schema: z.ZodType<T>, x: unknown): Incoming<T> | Refused {
  const head = SAID.safeParse(x);
  if (!head.success) {
    return { id: "", error: z.prettifyError(head.error) };
  }
  const act = schema.safeParse(x);
  return act.success ? { ...head.data, act: act.data } : { id: head.data.id, error: z.prettifyError(act.error) };
}

async function answer(sock: Http.Sock, id: string, run: () => Answer | Promise<Answer>): Promise<void> {
  const out = await Promise.try(run).catch(fail);
  send(sock, { $: "ack", id, ...out });
}

function fail(err: unknown): Answer {
  return { error: err_why(err) };
}

function once(chat: Chat, id: string, act: () => Answer | Promise<Answer>): Promise<Answer> {
  const was = chat.acts.get(id) ?? Owner.act_get(id);
  if (was !== null) {
    return Promise.resolve(was);
  }
  const run = Promise.try(act).catch(fail).then(async (out) => {
    await Disk.synced();
    chat.acts.delete(id);
    return out;
  });
  chat.acts.set(id, run);
  return run;
}

function stop_recorded(chat: Chat, id: string): Answer {
  if (!running(chat).includes(TURN)) {
    return {};
  }
  mark(chat, id, {});
  interrupt(chat, STOPPED);
  return {};
}

function set_state(chat: Chat, id: string, act: Act): Answer | Promise<Answer> {
  switch (act.$) {
    case "stop": {
      return stop_recorded(chat, id);
    }
    case "goal": {
      if (act.text === chat.mem.goal) {
        return {};
      }
      chat.mem.goal = act.text;
      Memory.save(chat.mem);
      chat.check?.call.stop();
      if (chat.resume !== null && chat.resume.goal !== null && unpark(chat)) {
        change(chat);
      }
      return {};
    }
    case "go": {
      return go(chat, act.on);
    }
    case "pick": {
      const pick = Pick.read(act.to, offered(chat), chat.pick);
      if (typeof pick === "string") {
        return { error: pick + "." };
      }
      pick_to(chat, pick);
      return {};
    }
    case "unschedule": {
      unschedule({ mem: chat.mem, timed: () => timed(chat) }, act.id);
      return {};
    }
    case "conversation": {
      const mem = chat.mem;
      if ((mem.conversation !== null) === act.on) {
        return {};
      }
      const from = act.on ? Memory.talk_from(mem) : null;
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
      return mcp_switch(chat, act.name, act.on);
    }
  }
}

function job_done(chat: Chat, id: string, done: JobEnd): Answer | Promise<Answer> {
  if (done.tag !== undefined) {
    Owner.act_put(id, {});
    hooks.ran(chat, done.tag, done.cut === true ? "cut" : done.ok ? "ok" : "failed", done.text);
    return {};
  }
  if (done.submon !== undefined && tools.hub.taken(done.submon, { key: id, text: done.text })) {
    return {};
  }
  return wake(chat, { id, mon: done.mon, text: done.text });
}

export function pick_to(chat: Chat, pick: Pick): void {
  if (Pick.name(pick) !== Pick.name(chat.pick)) {
    chat.mem.used = null;
  }
  chat.pick = pick;
  chat.mem.pick = Pick.sent(pick);
  chat.turn.fell = null;
  Memory.save(chat.mem);
  keep_picks();
  change(chat);
  talked(chat, TALK_SMALL);
}

export function no_mcp_server(chat: Chat, name: string): string | null {
  return chat.tools.mcp.all.has(name) ? null : "No MCP server " + name + ".";
}

// an MCP server switched on or off, for every mon
export function mcp_switch(chat: Chat, name: string, on: boolean): Answer {
  const no = no_mcp_server(chat, name);
  if (no !== null) {
    return { error: no };
  }
  const off = config.section("mcp").off;
  if (off.includes(name) !== on) {
    return {};
  }
  try {
    const next = on ? off.filter((n) => n !== name) : [...off, name];
    config.config_save({ mcp_off: next.length === 0 ? null : next });
    config.config_reload();
  } catch (err) {
    return { error: "Could not save it: " + err_why(err) + "." };
  }
  if (!on) {
    Tools.mcp_stop(chat.tools, name);
  }
  change_all();
  return {};
}

function act_posted(chat: Chat, id: string, act: Act | Posted, req: Request): Answer | Promise<Answer> {
  switch (act.$) {
    case "say":
    case "import":
    case "voice": {
      return post(chat, id, act, req);
    }
  }
  return set_state(chat, id, act);
}

async function post(chat: Chat, id: string, act: Posted, req: Request): Promise<Answer> {
  if (Http.full()) {
    return { error: Http.FULL, status: 507 };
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
    switch (act.$) {
      case "say": {
        return await say(chat, id, act.sizes, body);
      }
      case "import": {
        return await writing(chat, () => ingest(chat, id, body));
      }
      case "voice": {
        return await voice(chat, id, act.type, body);
      }
    }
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

export function get(id: string): Chat | undefined {
  return chats.get(id);
}

let tools: Tools;

const STORED = new RegExp("^/(media|image)/(?:(" + MON_ID + ")/)?([^/]+)$");

const MEDIA = new RegExp("^/media/(?:" + MON_ID + "/)?([^/]+)$");

// /media/<mon>/<name> and /image/<mon>/<name>: a file in that mon's
// store, else in any mon's (that mon deleted, or the file is with the
// mon whose memory has the link), as a name is its file's hash; without
// the mon (a link an early chat holds): in any mon's
export function stored(url: string): string | null {
  const m = STORED.exec(url);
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
export function own_picture(chat: Chat, picture: string): string {
  const name = MEDIA.exec(picture)?.[1];
  const file = name === undefined ? null : stored(picture);
  if (name === undefined || file === null) {
    return picture;
  }
  Memory.media_keep(chat.mem, file, name);
  return "/media/" + chat.id + "/" + name;
}

function keep_picks(): void {
  const vendors = [...chats.values()].flatMap((chat) => chat.mem.pick?.vendor ?? []);
  config.config_keep([...new Set(vendors)]);
}

export function offer_all(): void {
  Tools.keep(tools);
  Running.limit();
  chats.forEach((chat) => offer(chat));
}

let teamed: ReturnType<typeof setTimeout> | undefined;

function mon_rows(): MonRow[] {
  return Team.all().map((a) => {
    const chat = chats.get(a.id);
    return { id: a.id, name: a.name, about: a.about, picture: a.picture, unread: a.unread, last: chat === undefined ? "" : last(chat), busy: chat?.turn.busy === true, edited: EDITED.get(a.id) ?? 0, archived: a.archived ?? 0, submons: hooks.submons(a.id), going: Running.count(a.id), waiting: Answers.waiting(a.id) };
  });
}

// the chat list to every browser, once things settle
export function team_soon(): void {
  if (teamed === undefined) {
    teamed = setTimeout(() => {
      teamed = undefined;
      const msg = { $: "team", mons: mon_rows() };
      Addons.mons(msg.mons);
      Http.socks.forEach((sock) => Http.page(sock) && send(sock, msg));
    }, 100);
  }
}

// whether a mon may use the mons tool: by its own setting, else
// only the first mon
export function manages(chat: Chat): boolean {
  return chat.mem.manage ?? chat.id === Team.first().id;
}

export function archive(chat: Chat, on: boolean): Answer {
  Team.archive(chat.id, on);
  if (!on) {
    const held = chat.mem.parked.splice(0);
    chat.mem.queue = [...chat.turn.queue.map((x) => x.q), ...held];
    Memory.save_queue(chat.mem);
    held.forEach((post) => void TurnCalls.take(chat.turn, post));
    timed(chat);
  }
  change_all();
  return {};
}

function event(what: string, run: () => void, fail: () => void = () => {}): void {
  try {
    run();
  } catch (err) {
    console.error("monland: " + what + " failed: " + err_stack(err));
    fail();
  }
}

export function follow(): void {
  if (config.config_follow()) {
    offer_all();
  }
}

export function on_chat(who: string, run: (chat: Chat) => Done | Promise<Done>): Done | Promise<Done> {
  const chat = chats.get(who);
  return chat === undefined ? { text: "No mon " + who + ".", fail: true } : run(chat);
}

// where what has no mon of its own goes: the oldest active mon's chat
export function first(): Chat {
  return chats.get(Team.first().id) as Chat;
}

export function signed_in(whose: Whose): void {
  Models.signed_in(whose);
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

function attach(sock: Http.Sock, link: Http.Device): void {
  const { tab, host, work, scratch, shell } = link;
  const tool_link = { send: (msg: object) => send(sock, msg), live: () => Http.socks.has(sock), work, scratch, shell };
  link.device = Tools.attach(tools, { link_id: tab, host, login: link.login }, tool_link, Owner.kept());
  if (link.device !== host) {
    send(sock, { $: "note", text: host + " was taken: the server calls this computer " + link.device + "." });
  }
}

function leave(sock: Http.Sock, quit: boolean): void {
  const link = sock.data;
  if (Http.page(sock)) {
    chats.get(sock.data.mon)?.socks.delete(sock);
  } else if (link.$ === "device" && link.device !== null) {
    (quit ? Tools.detach : Tools.lost)(tools, link.tab, link.device);
  }
}

// a device's acts go to the chat of the mon that ran them (else the
// oldest active mon's); a browser's to the chat it was made in (else the
// one it shows), or open another
function heard(sock: Http.Sock, text: string): void {
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch (err) {
    return send(sock, { $: "ack", id: "", ...fail(err) });
  }
  if (Http.page(sock)) {
    page_heard(sock, incoming(CLIENT, x));
  } else if (sock.data.$ === "device" && sock.data.device !== null) {
    device_heard(sock, sock.data, sock.data.device, incoming(FROM_DEVICE, x));
  }
}

function page_heard(sock: Http.PageSock, got: Incoming<Client> | Refused): void {
  if ("error" in got) {
    return send(sock, { $: "ack", ...got });
  }
  const { id, act } = got;
  const shown = chats.get(sock.data.mon);
  if (act.$ === "open") {
    shown?.socks.delete(sock);
    join(chat_of(act.mon), sock);
    sock.data.active = 0;
    return send(sock, { $: "ack", id });
  }
  // the link may have left the chat an act was made in since; what
  // the link would be sent of a chat, only its own
  const mon = got.mon ?? sock.data.mon;
  const chat = chats.get(mon);
  if (chat === undefined) {
    return send(sock, { $: "ack", id, error: "No mon " + mon + "." });
  }
  if (act.$ === "zoom") {
    if (chat === shown) {
      zoom(chat, sock, act.part);
    }
    return send(sock, { $: "ack", id });
  }
  void answer(sock, id, () => once(chat, id, () => set_state(chat, id, act)));
}

function zoom(chat: Chat, sock: Http.PageSock, [id, n]: Part): void {
  if (n > 1 && Memory.part(chat.mem, id, n) !== null) {
    const parts: Part[] = [[id, n / 2], [id + n / 2, n / 2]];
    teach(chat, sock, parts);
    send(sock, { $: "zoom", id, n, parts });
  }
}

function device_heard(sock: Http.Sock, link: Http.Device, device: DeviceName, got: Incoming<FromDevice> | Refused): void {
  if ("error" in got) {
    return send(sock, { $: "ack", ...got });
  }
  const { id, act } = got;
  void answer(sock, id, () => device_act(link, device, id, act));
}

function job_told(id: string, job: JobEnd): Answer | Promise<Answer> {
  if (Team.gone().includes(job.mon)) {
    return {};
  }
  const chat = chats.get(job.mon) ?? first();
  return once(chat, id, () => job_done(chat, id, job)).then((out) => {
    if (out.error === undefined) {
      Tools.settled(tools, (c) => end_id(c.id) === id);
    }
    return out;
  });
}

function device_act(link: Http.Device, device: DeviceName, id: string, act: FromDevice): Answer | Promise<Answer> {
  switch (act.$) {
    case "servers": {
      Tools.servers(tools, device, act.mcp);
      return {};
    }
    case "running": {
      Tools.running(tools, device, link.tab, act.jobs);
      // a run started before this link that this device runs no more
      // and never told the end of (it came back as a new process): its
      // token revoked
      const runs = Tools.tags(tools).filter((x) => x.device === device).flatMap((x) => tag_read(x.tag)?.run ?? []);
      Token.settle({ device, login: link.login }, runs, link.joined);
      // the runs owed start once a device has said what it runs, so a
      // run still running skips the next
      chats.forEach((c) => hooks.owed(c));
      return {};
    }
    case "done": {
      return job_told(id, act);
    }
    case "out": {
      const { request, out, job } = act;
      if (Tools.done(tools, device, request, out)) {
        if (job !== undefined) {
          Owner.act_put(id, {});
        }
        return Disk.synced().then(() => ({}));
      }
      return job === undefined ? {} : job_told(id, job);
    }
    case "ran": {
      Running.ended(act.ran, device);
      return {};
    }
    case "seen": {
      Tools.seen(act);
      return {};
    }
    case "spent": {
      hooks.spent(act);
      return {};
    }
  }
}

export const ROUTES: Http.Route[] = [
  {
    path: /^\/api\/tree$/,
    run : (req) => {
      const mem = chat_of(new URL(req.url).searchParams.get("mon")).mem;
      const q = new URL(req.url).searchParams.get("get");
      if (q === null) {
        return Response.json(Memory.meta(mem) satisfies Api["/api/tree"]);
      }
      const get = q.split(",").slice(0, 200);
      return Response.json(get.map((key) => Memory.card(mem, ...(key.split(".").map(Number) as [number, number]))) satisfies Api["/api/tree"]);
    },
  },
  {
    path: /^\/api\/act$/,
    run : async (req) => {
      if (req.method !== "POST") {
        return new Response("an act is a POST", { status: 405 });
      }
      const q = new URL(req.url).searchParams;
      const chat = chat_of(q.get("mon"));
      // not another mon's chat for one that is gone
      const asked = q.get("mon");
      if (asked !== null && asked !== chat.id) {
        return Response.json({ error: "No mon " + asked + "." }, { status: 404 });
      }
      const got = incoming(POSTED, Object.fromEntries(q));
      const out = "error" in got ? { error: got.error } : await once(chat, got.id, () => act_posted(chat, got.id, got.act, req));
      return Response.json(out satisfies Api["/api/act"], { status: out.status ?? (out.error === undefined ? 200 : 400) });
    },
  },
  { path: /^\/api\/imported$/, run: (req) => Response.json(done(chat_of(new URL(req.url).searchParams.get("mon")).mem) satisfies Api["/api/imported"]) },
  {
    path: /^\/api\/media$/,
    run : async (req) => {
      if (req.method !== "POST" || req.body === null) {
        return new Response("a file is posted", { status: 405 });
      }
      // a device's upload names the mon it is for
      const q = new URL(req.url).searchParams;
      const who = q.get("who");
      const to = (who === null ? undefined : chats.get(who)) ?? chat_of(q.get("mon"));
      const file = q.get("name") ?? "";
      const size = req.headers.get("content-length");
      const room = Http.room(file, size === null ? null : Number(size));
      const out = typeof room === "string" ? { error: room } : await Memory.media_add(to.mem, req.body, file, room);
      return "error" in out ? Response.json(out, { status: 400 }) : Response.json({ ...out, url: "/media/" + to.id + "/" + out.name } satisfies Api["/api/media"]);
    },
  },
  { path: /^\/media\//, run: (req, p) => Http.media(stored(p), req) },
  {
    path: /^\/image\//,
    run : (_req, p) => {
      const file = stored(p);
      const keep = { "cache-control": "private, max-age=31536000, immutable" };
      return file === null ? new Response("not found", { status: 404 }) : new Response(Bun.file(file), { headers: keep });
    },
  },
];

export const LINKS: Http.Links = {
  opening: (id) => opening(chat_of(id)),
  open   : (ws) => event("a socket", () => {
    if (Http.page(ws)) {
      send(ws, { $: "team", mons: mon_rows() });
      join(chat_of(ws.data.mon), ws);
    } else if (ws.data.$ === "device") {
      attach(ws, ws.data);
    }
  }, () => ws.close(1011)),
  message: (ws, text) => {
    if (text !== ACTIVE && text !== IDLE) {
      if (Http.socks.has(ws)) {
        heard(ws, text);
      }
    } else if (Http.page(ws)) {
      ws.data.active = text === ACTIVE ? Date.now() : 0;
      const chat = chats.get(ws.data.mon);
      if (text === ACTIVE && chat !== undefined && chat.socks.has(ws)) {
        opened(chat);
      }
    }
  },
  close  : (ws, quit) => event("a socket", () => leave(ws, quit)),
  tick   : (kept) => {
    Tools.prune(tools, kept);
    follow();
  },
};

export const MESSAGE = tool_def({
  name : "message",
  info : "Message another mon of the team, by name. Only send useful messages: no thanks, confirmations, acknowledgements. A message that needs no answer gets none. It lands in their chat as a new message from you, starting \"[your name]\", and starts a turn there; one at work gets it right after its current tool calls. No one answers by itself: the only way to answer a mon is to call message to it, and your plain reply stays in your own chat, for the user. A submon's message is answered with the submon tool, never with this one.",
  input: z.object({ mon: z.string(), text: z.string() }),
  who  : ["mon"],
  run  : (args, call) => on_chat(call.who, (chat) => message(chat, args.mon, args.text)),
});

// when each mon's settings last changed (MonRow's edited)
const EDITED = new Map<MonId, number>();

export function edited(id: MonId): void {
  EDITED.set(id, Date.now());
}

// a chat whose Claude account changed: what waits on a usage limit of the
// old one asks again now, on the new one
export function moved(chat: Chat): void {
  Memory.wake(chat.mem);
  chat.resume?.nap.abort();
}

// a call as small as can be on the account a chat waits on, so the service
// tells whether its usage limit is gone: if it got through, the chat's
// wait (nap) ends
function ask_limit(chat: Chat, vendor: Vendor, nap: AbortController): void {
  const run = AskAI.falls(run_now(chat)).find((r) => r.vendor === vendor);
  if (run === undefined) {
    return;
  }
  const call = AskAI.ask({ ...run, falls: [], system: PROBE, blocks: [{ text: PROBE, mark: false }], searches: 0, server: "", no_wait: true, ...account(chat.id), who: "probe" }, () => {});
  const late = setTimeout(() => call.stop(), PROBE_WAIT);
  void call.done.then((end) => {
    clearTimeout(late);
    if (end.ok) {
      nap.abort();
    }
  });
}

export function unschedule(mon: { mem: MonTools["mem"]; timed: MonTools["timed"] }, id: string): boolean {
  const mem = mon.mem;
  const left = mem.timers.filter((t) => t.id !== id);
  if (left.length === mem.timers.length) {
    return false;
  }
  mem.timers = left;
  Memory.save(mem);
  mon.timed();
  return true;
}

export async function forget(chat: Chat): Promise<Answer> {
  if (!archived(chat)) {
    return { error: "Archive " + name(chat) + " before deleting it." };
  }
  if (chat.turn.busy) {
    return { error: name(chat) + " is still finishing a turn: delete it once that ends." };
  }
  TurnCalls.stop(chat.turn, null);
  clearTimeout(chat.bell);
  chats.delete(chat.id);
  Tools.mon_drop(tools, chat.id);
  Team.drop(chat.id);
  Token.drop(chat.id);
  Setup.drop(chat.id);
  hooks.drops.forEach((drop) => drop(chat.id));
  chat.socks.forEach((sock) => join(first(), sock, chat.id));
  team_soon();
  for (const [device] of Tools.opened(tools)) {
    void Tools.on_device(tools, device, { name: "drop", input: { mon: chat.id }, cwd: "main" }, AbortSignal.timeout(60e3), crypto.randomUUID());
  }
  await chat.writes;
  Memory.stop(chat.mem);
  fs.rmSync(chat.mem.dir, { recursive: true, force: true });
  return {};
}

export function end(): void {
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
      console.error("monland: " + err_stack(err));
    }
    TurnCalls.stop(chat.turn, null);
    Memory.stop(chat.mem);
  });
}
