#!/usr/bin/env bun

import * as fs from "node:fs";
import * as path from "node:path";
import type { ServerWebSocket } from "bun";
import type { Out as Done } from "./Agent.ts";
import { AskAI, type Ask, type Call, type End, type Event, type Kind, type Parked, type Said, type Vendor } from "./AskAI.ts";
import { call_parse, call_text } from "./Call.ts";
import { Cleanup } from "./Cleanup.ts";
import { Diff } from "./Diff.ts";
import { Disk } from "./Disk.ts";
import { Mcp } from "./Mcp.ts";
import * as Import from "./Import.ts";
import * as Md from "./Md.ts";
import { JOBS, Memory, type Msg as Log, type Pair, type Share } from "./Memory.ts";
import { OpenAI } from "./OpenAI.ts";
import { Owner } from "./Owner.ts";
import { Pick } from "./Pick.ts";
import { ACTIVE_MS, Push } from "./Push.ts";
import { Reap } from "./Reap.ts";
import { Settings } from "./Settings.ts";
import { Setup } from "./Setup.ts";
import { SignIns, type Whose } from "./SignIns.ts";
import { Team, type Agent } from "./Team.ts";
import * as Prompts from "./Prompts.ts";
import { install_cmd } from "./Update.ts";
import { move_over } from "./Write.ts";
import { LIMIT, Limit } from "./Limit.ts";
import { looks_said } from "./Looks.ts";
import * as Lock from "./Lock.ts";
import { Run, type Heard } from "./Run.ts";
import * as Service from "./Service.ts";
import * as Timer from "./Timer.ts";
import * as Pins from "./Pins.ts";
import { Todo, type Item } from "./Todo.ts";
import { Brief } from "./Brief.ts";
import { Held, type Port } from "./Held.ts";
import { Session } from "./Session.ts";
import { Sessions } from "./Sessions.ts";
import { Subagents } from "./Subagents.ts";
import { SEARCHES, Tools, type Ran, type Seat } from "./Tools.ts";
import { Script } from "./Script.ts";
import { Token } from "./Token.ts";
import { ACTIVE, FRAME, IDLE, IMAGES, limit_note, LINES, LINES_MOST, live_push, PING, QUIT, SUMMARIES, TICK, TURN, WIRE, type Answer, type Live, type Part, type Pending, type Queued, type Server as Out, SLASH, type Sums, type Talk as Meter, TOKEN, type Wait, type Mate } from "./View.ts";
import * as Web from "./Web.ts";
import * as config from "./Config.ts";
import { err_stack, err_why } from "./Err.ts";
import { get, rec, text_of } from "./Json.ts";
import { wake_read, wake_relayed, wake_text, type Wake } from "./Wake.ts";
import { Wire } from "./Wire.ts";

// agent: the chat a browser shows, by its agent's id; joined: when it linked
type Sock = ServerWebSocket<{ who: string; tab: string; wire: string | null; host: string | null; work: string; scratch: string | null; shell: string | null; device: string | null; seen: Set<string>; active: number; agent: string; joined: number }>;

// where a chat's messages go: a link, or a page being made
type To = { data: { seen: Set<string> }; send: (text: string, compress?: boolean) => unknown };

type Body = { fh: fs.promises.FileHandle; size: number };

export type Msg = { id: number; end: number };

type Eye = { parts: Part[]; from: number };

type Check = { call: Call; goal: string };

type Kept  = { a: number; b: number; said: number; spent: number };
type Batch = Kept & { micros: number[][]; open: number[]; left: number; all: number };

// id: its agent's, also its name at the tools and its scratch folder's
// (who)
type Parts = {
  id    : string;
  who   : string;
  mem   : Memory;
  tools : Tools;
  socks : Set<Sock>;
  main  : Run<Pending, Msg>;
  pick  : Pick;
  eye   : Eye;
  batch : Batch | null;
};

type Doing = {
  acts  : Map<string, Promise<Answer>>;
  writes: Promise<unknown>;
  held  : Array<() => void> | null;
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
  leader: string | null;
  keyed : Map<string, number> | null;
  gone  : number[];
};

type Chat = Parts & Doing & Turn;

const WIN        = process.platform === "win32";
const PID        = config.DIR + "/server.pid";
const SETTLE     = 200;
// the order of the calls and of what waits for them (Chat.behind)
const SEQ        = { n: 0 };

const PIN_SWEEP     = 3600e3;
const REMIND        = 3600e3;
const AGENTS     = config.DIR + "/agents";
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
// long at most, as a subagent's is (Sessions)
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

const HELLO_LINE = "reply: hello: Montroop, one endless chat kept in a memory tree, recent days in more detail; build anything for years; recalls the past (ad2cat.py); a chatbot with a memory system; troop device on the user's computers.";

// a message to a page this long or longer goes deflated, if the page takes
// that: a chat's messages, as it opens, are most of what a page gets
const WS_ZIP      = 64;

export namespace Chat {

  // hello: the first agent of a new install, which says hello in its empty chat
  export function open(id: string, tools: Tools, hello = false): Chat {
    const mem = Memory.load(AGENTS + "/" + id, () => ({ system: Prompts.prompt("compact"), own: Prompts.prompt("compact-agent", { Name: Team.get(id)?.name ?? "" }), searches: 0, server: "", ...Chat.account(id) }), Owner.act_put);
    const cut = mem.work;
    const main = Run.make<Pending, Msg>(id, {
      pick   : () => chat.pick,
      begin  : () => Chat.begin(chat),
      log    : (_, post) => Chat.writing(chat, () => Promise.try(() => Chat.posted(chat, post))),
      say    : (_, m) => Chat.said(chat.mem, m.id, m.end),
      ask    : (_, take) => Chat.call(chat, take),
      asker  : () => (config.config_held(chat.id) ? Held.asker(port(chat)) : AskAI.ask),
      queued : (run) => Chat.queued(chat, run),
      again  : (post) => post.kind === "user",
      ended  : (_, end) => Chat.ended(chat, end),
      failed : (_, why) => Chat.failed(chat, why),
      ending : () => Chat.ending(chat),
      finish : () => Chat.finish(chat),
      parked : () => chat.resume !== null,
      on     : (_, ev) => Chat.on(chat, ev),
      change : () => Chat.change(chat),
    });
    const pick = Pick.load(mem.pick, config.OFFER, config.PICK);
    const chat: Chat = {
      id, who: id, mem, tools, pick, socks: new Set(), acts: new Map(), main, model: "", check: null, asked: false,
      eye: { parts: [], from: 0 }, after: Promise.resolve(), batch: null, writes: Promise.resolve(), held: null, sums: null, resume: null, limits: null, bell: undefined, fresh: true, told: false, gist: -1, stopped: false, leader: null, keyed: null, gone: [],
    };
    const seat: Seat = { mem, note: (text) => Chat.note(chat, text), report: (text) => Chat.report(chat, text), timed: () => Chat.timed(chat), ran: (tag, ran, text) => timer_ran(chat, tag, ran, text), message: (to, text, by) => Chat.message(chat, to, text, by), agents: { on: () => Main.manages(chat), run: (args) => Main.agents_tool(chat, args) }, settings: (args) => own_settings(chat, args) };
    tools.seats.set(id, seat);
    Main.chats.set(id, chat);
    Main.keep_picks();
    const saved = mem.pick === null ? null : Chat.pick_name(mem.pick as Pick);
    if (saved !== null && saved !== Chat.pick_name(pick)) {
      mem.pick = pick;
      mem.used = null;
      Memory.save(mem);
      Main.keep_picks();
      Chat.note(chat, saved + " isn't offered here, so the chat now runs on " + Chat.pick_name(pick) + ".");
    }
    if (mem.count === 0 && hello) {
      Memory.push(mem, [{ kind: "reply", text: Prompts.prompt("hello", { install: install_cmd(false) }), line: HELLO_LINE }]);
    }
    chat.eye = Chat.eye(mem, Memory.turn(mem));
    chat.gist = Chat.gist(chat);
    mem.made = (l, i) => Chat.made(chat, l, i);
    mem.name = () => Chat.name(chat);
    mem.wait.add(() => Chat.progress(chat));
    chat.batch = Chat.resumed(chat);
    Chat.timed(chat);
    Memory.pump(mem);
    Chat.progress(chat);
    Main.event("resuming the chat", () => Chat.resume(chat, cut));
    Chat.change(chat);
    return chat;
  }

  export function pick_name(pick: Pick): string {
    return pick.profile ?? Pick.label(pick);
  }

  export function name(chat: Chat): string {
    return Team.get(chat.id)?.name ?? "";
  }

  // what every agent shares: the fixed base, the team and the owner's
  // instructions for all mons; then its own: who it is, its prompt
  // the agent's own part: its name, unless its prompt starts with it
  export function you(name: string, prompt: string): string {
    const named = prompt.startsWith("You are " + name + ".") || prompt.startsWith("You are " + name + ",");
    return Prompts.prompt("you", { intro: named ? "" : "You are " + name + ". ", prompt });
  }

  export function system(chat: Chat): { system: string; own: string } {
    const agent = Team.get(chat.id);
    const name = agent?.name ?? "";
    const team = Prompts.prompt("team").split("\n").flatMap((line) => (line.includes("{name}") ? Team.active().map((a) => Prompts.fill(line, { name: a.name, about: a.about })) : [line]));
    const rules = Team.rules();
    const shared = [
      Prompts.prompt("prompt"),
      Prompts.prompt("instructions"),
      Prompts.prompt("view", { whose: "Your", who: "you", its: "your" }),
      team.join("\n"),
      ...(rules === "" ? [] : [Prompts.prompt("rules", { rules })]),
    ];
    const own = [
      Chat.you(name, agent === null ? "" : Team.prompt(agent)),
    ];
    return { system: shared.join("\n\n"), own: own.join("\n\n") };
  }

  export function share(chat: Chat, system: { system: string; own?: string }): Share {
    return { ...Pick.ask(chat.pick), ...system, searches: 0, server: "", ...Chat.account(chat.id) };
  }

  // the Claude account an agent's calls take, its compactor's too (none:
  // personal)
  export function account(id: string): { account?: string } {
    const claude = Team.get(id)?.claude ?? "";
    return claude === "" ? {} : { account: claude };
  }

  export async function say(chat: Chat, id: string, sizes: number[], body: Body): Promise<Answer> {
    if (chat.main.queue.some((x) => x.q.act === id)) {
      return {};
    }
    if (Chat.archived(chat)) {
      return { error: Chat.name(chat) + " is archived: restore it in Settings to message it." };
    }
    const images: string[] = [];
    let at = 0;
    for (const size of sizes) {
      const name = await Memory.image_add(chat.mem, await Chat.read(body, at, size));
      if (name === null) {
        return { error: IMAGES };
      }
      images.push(name);
      at += size;
    }
    const text = (await Chat.read(body, at, body.size - at)).toString("utf8");
    const pics = [...images, ...await Chat.pictured(chat, text, images)];
    const why = await Run.take(chat.main, { kind: "user", text, images: pics, act: id, ...await slashed(chat, text) });
    return why === null ? {} : { error: why };
  }

  // a message's /name, when a skill on an open device has that name: the
  // skill tool's call for it, run as the agent's own call would be, for the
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

  export async function read(body: Body, at: number, n: number): Promise<Buffer<ArrayBuffer>> {
    const buf = Buffer.alloc(n);
    const got = await body.fh.read(buf, 0, n, at);
    return buf.subarray(0, got.bytesRead);
  }

  // the turn's origin, kept with the memory, so a turn cut and continued
  // (a restart, a usage limit, the goal) keeps it: the message that starts
  // a turn sets it, another agent's to its own, a timer's or job's to this
  // chat (null), the app's own note leaves it; mid-turn only the user's
  // sets it, to this chat
  export function posted(chat: Chat, post: Pending): Msg {
    const keep = post.kind !== "user" && (!chat.fresh || post.kind === "note");
    const origin = post.kind === "user" ? null : keep ? chat.mem.origin : post.origin === undefined || post.origin === chat.id ? null : post.origin;
    chat.fresh = false;
    if (origin !== chat.mem.origin) {
      chat.mem.origin = origin;
      Memory.save(chat.mem);
    }
    const msg = Chat.push(chat, post.kind, post.text, post.images, post.act, post.from === undefined ? {} : { from: post.from }, true);
    return post.call === undefined ? msg : { id: msg.id, end: Chat.put(chat, { kind: "tool", tool: "skill", ...post.call }, true).end };
  }

  export function queued(chat: Chat, run: Run<Pending, Msg>): void {
    chat.check?.call.stop();
    chat.mem.queue = run.queue.map((x) => x.q);
    Memory.save_queue(chat.mem);
    Chat.all(chat, Chat.state(chat));
  }

  export async function pictured(chat: Chat, text: string, had: string[]): Promise<string[]> {
    const urls = Md.md_pasted(text).map(([, , , url]) => url).filter((url) => /\.(?:png|jpeg|gif|webp)$/.test(url));
    const out: string[] = [];
    for (const url of [...new Set(urls)].filter((u) => !had.includes(u.slice(u.lastIndexOf("/") + 1))).slice(0, PICTURED)) {
      const file = Main.stored(url);
      const added = file === null ? null : await Memory.image_add(chat.mem, fs.readFileSync(file));
      out.push(...(added === null ? [] : [added]));
    }
    return out;
  }

  export function writing<T>(chat: Chat, write: () => Promise<T>): Promise<T> {
    const run = chat.writes.then(async () => {
      chat.held = [];
      try {
        return await write();
      } finally {
        const held = chat.held ?? [];
        chat.held = null;
        chat.mem.open = 0;
        held.forEach((step) => step());
      }
    });
    chat.writes = run.catch(() => {});
    return run;
  }

  export function hold(chat: Chat, step: () => void): void {
    if (chat.held === null) {
      step();
    } else {
      chat.held.push(step);
    }
  }

  export async function* pieces(body: Body, at: number, cut: (text: string) => string[]): AsyncGenerator<[string[], boolean]> {
    const dec = new TextDecoder();
    let rest = "";
    do {
      const buf = await Chat.read(body, at, READ);
      at += buf.length;
      const all = cut(rest + dec.decode(buf, { stream: at < body.size }));
      rest = at < body.size ? all.pop() ?? "" : "";
      if (rest.length > READ) {
        throw new Error("A line over " + READ + " characters: no import sends it.");
      }
      yield [all, at < body.size];
    } while (at < body.size);
  }

  export async function voice(chat: Chat, id: string, type: string, body: Body): Promise<Answer> {
    const got = await OpenAI.transcribe(new Blob([await Chat.read(body, 0, body.size)], { type })).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))));
    if (got instanceof Error) {
      return { error: got.message };
    }
    Chat.mark(chat, id, { ans: { text: got.text } });
    return { text: got.text };
  }

  // what the chat lends a held call of its (Held)
  function port(chat: Chat): Port {
    return {
      id     : chat.id,
      name   : Chat.name(chat),
      dir    : chat.mem.dir,
      tools  : chat.tools,
      count  : () => chat.mem.count,
      begin  : (from) => (chat.keyed = keyed(chat, from)),
      end    : () => (chat.keyed = null),
      queued : () => steering(chat),
      hear   : async (act) => {
        await Run.hear(chat.main, (q) => q.act === act);
      },
      idle   : () => chat.held === null && Run.settled(chat.main),
      used   : (model, tokens) => {
        if (Pick.ask(chat.pick).model === model) {
          Chat.used(chat, tokens);
        }
      },
    };
  }

  // the keys of the memory's messages from from on (Msg's held), each
  // with its message's id
  function keyed(chat: Chat, from: number): Map<string, number> {
    const keys = new Map<string, number>();
    for (let i = from; i < chat.mem.count; i++) {
      const key = Memory.message(chat.mem, i)?.held;
      if (key !== undefined) {
        keys.set(key, i);
      }
    }
    return keys;
  }

  // the messages queued, each as the call gets it, with an act (one given
  // to one that had none, kept with the queue) a held call is told it by
  function steering(chat: Chat): Array<{ act: string; said: Said }> {
    const queue = chat.main.queue;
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
    const from = post.kind === "user" ? Prompts.sender("user") : post.kind !== "work" ? Prompts.sender("app") : post.from !== undefined ? Team.get(post.from)?.name ?? Prompts.sender("agent") : wake_sender(text);
    return { text: text + (post.call === undefined ? "" : called(Memory.call_of(post.call))), imgs: Memory.images_named(chat.mem, post.images), from };
  }

  export function begin(chat: Chat): void {
    Tools.left(chat.tools);
    Tools.hold(chat.tools, chat.who);
    chat.leader = Chat.leader(chat);
  }

  // Leader mode's block: the newest lines of every other active agent's
  // memory, made as a turn begins, so each of its calls sends the same
  export function leader(chat: Chat): string | null {
    if (!chat.mem.leader) {
      return null;
    }
    const others = Team.active().filter((a) => a.id !== chat.id).map((a) => {
      const there = Main.chats.get(a.id);
      const lines = there === undefined ? [] : Memory.tail(there.mem, chat.mem.lines);
      return a.name + ":" + (lines.length === 0 ? " nothing yet" : "\n" + lines.join("\n"));
    });
    return Prompts.prompt("leader", { agents: others.join("\n\n") || "No other agents." }) + "\n\n";
  }

  function brief_chat(chat: Chat) {
    return { tools: chat.tools, id: chat.id, dir: chat.mem.dir };
  }

  export function ending(chat: Chat): void {
    Tools.free(chat.tools, chat.who);
    const halt = chat.main.halt.signal;
    const reason: unknown = halt.reason;
    const why = halt.aborted && typeof reason === "string" ? reason : null;
    Chat.halted(chat, why);
    chat.sums = null;
  }

  export function finish(chat: Chat): void {
    chat.fresh = true;
    Chat.live(chat, []);
    Chat.phone(chat, true);
    Chat.after(chat);
    Chat.change(chat);
  }

  export function from(chat: Chat): number {
    return Memory.whole(chat.mem, chat.main.wait[0].id);
  }

  export async function call(chat: Chat, take: () => Msg[]): Promise<Ask | null> {
    const mem = chat.mem;
    const halt = chat.main.halt;
    const limits = Chat.limits(chat);
    Chat.unpark(chat);
    if (halt.signal.aborted) {
      return null;
    }
    Main.follow();
    const none = config.config_none();
    if (none !== null) {
      Chat.failed(chat, none);
      return null;
    }
    Chat.change(chat);
    await Tools.look(chat.tools);
    if (halt.signal.aborted) {
      return null;
    }
    let from = -1;
    while (from !== Chat.from(chat)) {
      from = Chat.from(chat);
      chat.sums = { from, total: (chat.sums?.total ?? 0) + Memory.unbuilt(mem, from) };
      if (chat.sums.total > 0) {
        Chat.all(chat, Chat.state(chat));
      }
      const why = await Memory.settle(mem, from, halt.signal);
      if (why !== null) {
        chat.sums = null;
        if (!halt.signal.aborted) {
          Chat.failed(chat, why);
        }
        return null;
      }
    }
    chat.sums = null;
    const msgs = take();
    const says = msgs.filter((m) => m.end > from).map((m) => Chat.said(mem, Math.max(m.id, from), m.end));
    const view = Memory.view(mem, from, mem.view.parts, mem.talk);
    Mcp.heard(chat.tools.mcp, Tools.off(chat.tools), chat.who, true);
    const text = (chat.stopped ? STOPPED_TOLD + "\n\n" : "") + says.map((say) => AskAI.labeled(say)).join("\n\n");
    chat.stopped = false;
    const imgs = says.flatMap((say) => say.imgs);
    const server = Tools.at(chat.tools, chat.who);
    chat.eye = Chat.eye(mem, from);
    chat.socks.forEach((sock) => Chat.show(chat, sock));
    const blocks = [...view, ...Brief.blocks({ kind: "agent", chat: brief_chat(chat), leader: chat.leader }), { text: Prompts.prompt("turn") + "\n\n" + text, mark: true }];
    const model = chat.pick.model;
    const used = (tokens: number) => {
      if (chat.pick.model === model) {
        Chat.used(chat, tokens);
      }
    };
    const ask = { ...Chat.share(chat, Chat.system(chat)), searches: SEARCHES, server, blocks, imgs, no_wait: true, limits, who: chat.who, used };
    chat.model = model;
    chat.asked = true;
    return ask;
  }

  export async function ended(chat: Chat, end: End): Promise<boolean> {
    const main = chat.main;
    const halt = main.halt;
    // a held call whose holder died: the turn goes on as after a restart,
    // GONE times in GONE_IN at most, then it fails
    const now = Date.now();
    chat.gone = chat.gone.filter((at) => now - at < GONE_IN);
    if (end.gone === true && !halt.signal.aborted && chat.gone.length < GONE) {
      chat.gone.push(now);
      const note: Pending = { kind: "note", text: Prompts.prompt("restarted"), images: [] };
      if (Chat.archived(chat)) {
        Chat.held(chat, note);
      } else {
        void Run.take(main, note);
      }
      return true;
    }
    if (end.ok) {
      chat.limits = null;
    }
    if (!end.ok && !halt.signal.aborted) {
      if (end.limits === undefined) {
        Chat.failed(chat, end.text, end.sign_in);
      } else {
        Chat.park(chat, end);
      }
    }
    if (end.long && chat.mem.talk !== null) {
      Chat.talk_off(chat, TALK_LONG);
    }
    if (end.note) {
      Chat.all(chat, { $: "note", text: end.note });
    }
    if (end.ok) {
      Chat.phone(chat, false);
    }
    const goal = chat.mem.goal;
    if (end.ok && !halt.signal.aborted && !Run.waiting(main) && goal !== null) {
      return Chat.checked(chat, Chat.check(chat, goal), halt);
    }
    return !halt.signal.aborted;
  }

  export function check(chat: Chat, goal: string): Check {
    const mem  = chat.mem;
    const at   = Memory.whole(mem, 0);
    const tail = Array.from({ length: mem.count - at }, (_, k) => at + k).map((i) => {
      const msg = Memory.at(mem, i);
      return Memory.line({ l: 0, i }, msg.kind + ": " + msg.text) + "\n";
    });
    const blocks = [...Memory.view(mem, at, Memory.fitted(mem)), ...Brief.blocks({ kind: "goal", leader: chat.leader }), { text: tail.join("") + "\n" + Prompts.prompt("goal-ask") + "\n\n" + goal, mark: true }];
    return { call: AskAI.ask({ ...Chat.share(chat, { system: Prompts.prompt("goal", { Name: Chat.name(chat) }) }), blocks, no_wait: true, limits: Chat.limits(chat), who: "goal" }, () => {}), goal };
  }

  export async function checked(chat: Chat, check: Check, halt: AbortController): Promise<boolean> {
    const { call, goal } = (chat.check = check);
    halt.signal.addEventListener("abort", () => call.stop(), { once: true });
    const end = await call.done;
    const mem = chat.mem;
    const on = !halt.signal.aborted && mem.goal === goal && !Run.waiting(chat.main);
    chat.check = null;
    if (end.ok) {
      chat.limits = null;
    }
    if (on && !end.ok && end.limits !== undefined) {
      Chat.park(chat, end, goal);
    } else if (on && !end.ok) {
      Chat.note(chat, "No goal check: " + end.text.replace(/\.$/, "") + ". The goal stays; /halt drops it.");
    } else if (on && /^\W*yes\b/i.test(end.text)) {
      mem.goal = null;
      Memory.save(mem);
    } else if (on) {
      void Run.take(chat.main, { kind: "note", text: Prompts.prompt("goal-no"), images: [] });
    }
    return !halt.signal.aborted;
  }

  // messages a to b, sent by who their kind says: a report or a timer's
  // message is work, the app's own (a go-on, a restart, the goal) a note;
  // the user's with the skill call its /name made, logged after it
  export function said(mem: Memory, a: number, b: number): Said {
    const { kind, text } = Memory.at(mem, a);
    const sender = Memory.at(mem, a).from;
    const from = kind === "user" ? Prompts.sender("user") : kind !== "work" ? Prompts.sender("app") : sender !== undefined ? Team.get(sender)?.name ?? Prompts.sender("agent") : wake_sender(text);
    const k = Array.from({ length: b - a }, (_, j) => a + j).find((i) => Memory.at(mem, i).kind === "tool") ?? b;
    const said = Memory.say(mem, a, k);
    return { ...said, text: said.text + (k === b ? "" : called(Memory.call_of({ text: Memory.say(mem, k, b).text, result: Memory.at(mem, k).result }))), from };
  }

  // a /name's skill call, after its message, as the model gets it
  function called({ text, echo }: { text: string; echo?: string }): string {
    return "\n\n" + Prompts.prompt("slash", { call: text }) + "\n\n" + (echo ?? "");
  }

  function wake_sender(text: string): string {
    const wake = wake_read(text);
    return wake?.kind === "job" ? Prompts.sender("job") : wake?.kind === "timer" ? Prompts.sender("timer") : wake?.who ?? Prompts.sender("timer");
  }

  // another agent's message, as it lands in that one's chat: a turn there;
  // by: a script's, as chat's agent's (its token's name; "": the agent's
  // own), which may message that agent itself too (to "": it)
  export async function message(chat: Chat, to: string, text: string, by: string): Promise<Done> {
    const name = Chat.name(chat);
    if (by !== "") {
      return await script_message(chat, to.trim() === "" ? name : to, text, by);
    }
    const them = Team.by_name(to);
    if (them === null || them.id === chat.id) {
      const others = Team.active().filter((a) => a.id !== chat.id).map((a) => a.name);
      return { text: (them === null ? "No agent " + to + "." : "That's you.") + " The others: " + (others.join(", ") || "none") + ".", fail: true };
    }
    if (them.archived !== 0) {
      return { text: them.name + " is archived.", fail: true };
    }
    const there = Main.chats.get(them.id);
    const why = there === undefined ? "No chat for " + them.name + "." : await Run.take(there.main, { kind: "work", text: wake_text("agent", name, text), images: [], from: chat.id, origin: chat.mem.origin ?? chat.id });
    return why === null ? { text: "Sent to " + them.name + ". It doesn't answer by itself: a reply comes only if it messages you.", fail: false } : { text: why, fail: true };
  }

  // a turn that failed on a sign-in runs again once it's signed in
  // (Main.signed_in)
  export function failed(chat: Chat, why: string, sign_in?: Whose): void {
    if (sign_in === undefined) {
      Chat.note(chat, "No reply: " + why.replace(/\.$/, "") + ". Send a message to try again.");
    } else {
      Chat.note(chat, "No reply: the sign-in to " + SignIns.label(sign_in) + " is off or has ended. Once it's signed in again, this turn runs again.", sign_in);
    }
  }

  export function limits(chat: Chat): number {
    return chat.limits?.vendor === chat.pick.vendor ? chat.limits.n : 0;
  }

  export function park(chat: Chat, end: End, goal: string | null = null): void {
    const n = end.limits ?? 0;
    const vendor = end.vendor ?? chat.pick.vendor;
    const { ms, known } = Limit.wait_for(end.until ?? null, n, LIMIT);
    const until = Date.now() + ms;
    const first = chat.limits?.vendor !== vendor;
    Chat.unpark(chat);
    const wake = new AbortController();
    const nap = new AbortController();
    chat.resume = { wake, goal, nap };
    chat.limits = { vendor, n };
    chat.main.limit = { until, known, vendor };
    const probe = () => ask_limit(chat, vendor, nap);
    void Limit.wait({ vendor, ...Chat.account(chat.id) }, ms, AbortSignal.any([wake.signal, nap.signal]), { probe, extra: end.extra }).then(() => Chat.go_on(chat, wake, goal));
    Chat.change(chat);
    if (first) {
      Chat.ring(chat, limit_note(vendor, known ? "resumes" : "tries again", until), true);
    }
  }

  export function go_on(chat: Chat, wake: AbortController, goal: string | null): void {
    if (wake.signal.aborted) {
      return;
    }
    if (goal === null || chat.mem.goal !== goal) {
      Chat.unpark(chat);
      if (goal === null) {
        void Run.take(chat.main, { kind: "note", text: Prompts.prompt("go-on"), images: [] });
      }
      return Chat.change(chat);
    }
    chat.main.limit = null;
    Chat.change(chat);
    void Chat.checked(chat, Chat.check(chat, goal), wake).then(() => {
      if (chat.resume?.wake === wake) {
        chat.resume = null;
        Chat.change(chat);
      }
    });
  }

  export function unpark(chat: Chat): boolean {
    const parked = chat.resume;
    if (parked === null) {
      return false;
    }
    chat.resume = null;
    chat.main.limit = null;
    parked.wake.abort();
    return true;
  }

  export function note(chat: Chat, text: string, sign_in?: Whose): void {
    Chat.hold(chat, () => Chat.noted(chat, text, undefined, sign_in));
  }

  export function noted(chat: Chat, text: string, held?: string, sign_in?: Whose): void {
    Chat.behind(chat, () => Chat.put(chat, { kind: "note", text, held, sign_in }, false), { kind: "note", text });
  }

  // a message that comes while calls written before it have no result
  // yet waits till each is logged with its result, so a call and its result
  // take the call's place; live: what the chat shows of it meanwhile
  export function behind(chat: Chat, step: () => void, live: Live): void {
    const run = chat.main;
    const before = [...run.calls].filter(([, call]) => !call.logged).map(([of]) => of);
    if (before.length === 0 && run.later.length === 0) {
      step();
      return;
    }
    run.later.push({ before, step, live, n: SEQ.n++ });
    Chat.live(chat, Chat.waiting(chat));
  }

  // sent: a message the run takes from its queue, shown queued till answered (Run.sent)
  // a result is logged in its call's message
  export function push(chat: Chat, kind: Kind, text: string, images: string[] = [], act?: string, pair: Pair & { from?: string } = {}, sent = false): Msg {
    const run = chat.main;
    const call = kind === "echo" && pair.of !== undefined ? run.calls.get(pair.of) : undefined;
    if (call !== undefined && !call.logged && !Chat.mid_message(chat)) {
      call.logged = true;
      const msg = Chat.put(chat, { kind: "tool", text: call.text + "\n" + text, of: pair.of, tool: pair.tool, result: call.text.length, line: Chat.line_of(call.text) }, sent);
      Chat.later(chat);
      return msg;
    }
    Chat.flush(chat);
    return Chat.put(chat, { kind, text, images, act, ...pair }, sent);
  }

  // a zoom's line is the call as the chat shows it: its result is what
  // the memory holds already
  export function line_of(text: string): string | undefined {
    const call = call_parse(text);
    return call.name === "zoom" ? "tool: " + call_text(call) : undefined;
  }

  // what waited (behind), in order, once the calls before it are logged
  export function later(chat: Chat): void {
    const run = chat.main;
    const ran = run.later.length;
    while (run.later.length > 0 && run.later[0].before.every((of) => run.calls.get(of)?.logged !== false)) {
      run.later.shift()?.step();
    }
    if (run.later.length !== ran) {
      Chat.live(chat, Chat.waiting(chat));
    }
  }

  // in a held call (Held), a message is known by its key: a call's by its
  // id, any other by the event that made it; one logged already (a replay
  // after a restart) isn't again
  export function put(chat: Chat, msg: Log, sent = false): Msg {
    const queued = sent ? { sent } : {};
    const first = chat.mem.open === 0;
    const held = chat.keyed === null ? undefined : msg.of !== undefined && (msg.kind === "tool" || msg.kind === "echo") ? "call:" + msg.of : msg.held;
    const had = held === undefined ? undefined : chat.keyed?.get(held);
    if (had !== undefined) {
      return { id: had, end: chat.mem.count };
    }
    const roots = Memory.push(chat.mem, [{ ...msg, held }]);
    if (held !== undefined) {
      chat.keyed?.set(held, roots[0].i);
    }
    if (msg.kind === "reply" && chat.mem.origin === null && msg.imported !== true && !Chat.seen(chat)) {
      Team.unread(chat.id, null);
      chat.told = true;
    }
    const { i, kind, date, of, tool, from, result, sign_in } = roots[0];
    const pages = roots.length > 1 ? { pages: roots.length } : {};
    const said = Memory.call_of({ text: roots.map((r) => r.text).join(""), result });
    Chat.all(chat, { $: "entry", id: i, kind, ...said, date, images: roots.flatMap((r) => r.images ?? []), of, tool, from, sign_in, ...pages, ...queued });
    if (first && Chat.real(roots[0])) {
      chat.gist = roots[0].i;
    }
    Chat.talked(chat);
    Main.team_soon();
    return { id: roots[0].i, end: chat.mem.count };
  }

  export function started_unlogged(chat: Chat) {
    const run = chat.main;
    return [...run.calls].filter(([, call]) => !call.logged && call.started);
  }

  export function mid_message(chat: Chat): boolean {
    return chat.mem.open > 0;
  }

  // calls logged with no result: one never got it, or a message came
  // before it did
  export function flush(chat: Chat): void {
    const left = Chat.started_unlogged(chat);
    if (left.length === 0 || Chat.mid_message(chat)) {
      return;
    }
    for (const [of, call] of left) {
      call.logged = true;
      Chat.put(chat, { kind: "tool", text: call.text, of, tool: call.tool }, false);
    }
    Chat.live(chat, Chat.waiting(chat));
    Chat.later(chat);
  }

  export function talked(chat: Chat, why = TALK_FULL): void {
    const mem = chat.mem;
    if (mem.talk === null) {
      return;
    }
    const meter = Chat.meter(chat);
    if (meter === null || meter.tokens < meter.window * TALK_OFF_AT) {
      return Chat.all(chat, Chat.state(chat));
    }
    Chat.talk_off(chat, why);
  }

  export function talk_off(chat: Chat, why: string): void {
    const from = chat.mem.talk;
    Chat.talk(chat, null);
    Chat.note(chat, why.replace("{id}", String(from)).replace("{model}", Chat.model_name(chat)));
  }

  export function used(chat: Chat, tokens: number): void {
    chat.mem.used = tokens;
    chat.mem.used_at = chat.mem.count;
    if (chat.mem.talk !== null) {
      Memory.save(chat.mem);
      Chat.talked(chat);
    }
  }

  export function meter(chat: Chat): Meter | null {
    const mem = chat.mem;
    if (mem.talk === null) {
      return null;
    }
    const window = Pick.window(chat.pick, config.OFFER);
    const tokens = mem.used === null ? Chat.guess(chat) : mem.used + Math.ceil(Memory.talk_size(mem, mem.count, mem.used_at) / TOKEN);
    return { from: mem.talk, used: Math.min(1, tokens / window), tokens, window, model: Chat.model_name(chat), guess: mem.used === null };
  }

  export function guess(chat: Chat): number {
    const mem = chat.mem;
    const blocks = [...Memory.view(mem, mem.count, mem.view.parts, mem.talk), ...Brief.blocks({ kind: "agent", chat: brief_chat(chat), leader: Chat.leader(chat) })];
    const texts = [...Object.values(Chat.system(chat)), JSON.stringify(Tools.list()), ...blocks.map((b) => b.text)];
    return Math.ceil(texts.reduce((n, text) => n + Memory.bytes(text), 0) / TOKEN);
  }

  export function room(chat: Chat): number {
    return Memory.talk_room(Pick.window(chat.pick, config.OFFER));
  }

  export function model_name(chat: Chat): string {
    return chat.pick.profile ?? chat.pick.model;
  }

  export function talk(chat: Chat, from: number | null): void {
    chat.mem.talk = from;
    chat.mem.talked.clear();
    Memory.save(chat.mem);
    Chat.change(chat);
  }

  export function on(chat: Chat, ev: Heard): void {
    const run = chat.main;
    if (ev.$ === "Ended") {
      run.limit = null;
      Chat.unanswered(chat);
      Chat.live(chat, []);
      return;
    }
    if (ev.$ === "Limit") {
      return Chat.limit(chat, ev.limit);
    }
    if (ev.$ === "Again") {
      return;
    }
    if (ev.$ === "Run") {
      Chat.ran(chat, ev);
      return;
    }
    const answered = ev.$ === "Entry" && ev.kind === "echo" && ev.of !== undefined ? run.calls.get(ev.of) : undefined;
    if (answered !== undefined) {
      answered.answered = true;
    }
    Chat.asks(chat, ev);
    if (ev.$ === "Delta") {
      live_push(run.live, ev.kind, ev.text, ev.fresh);
      Chat.all(chat, { $: "delta", kind: ev.kind, text: ev.text, fresh: ev.fresh });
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
      Chat.all(chat, { $: "entry", kind: ev.kind, text: ev.text });
    } else if (ev.kind !== "user") {
      const { kind, text, of, key } = ev;
      const call = of === undefined ? undefined : run.calls.get(of);
      if (call !== undefined) {
        call.started = true;
      }
      Chat.hold(chat, () => {
        const pair = of === undefined ? {} : { of, tool: run.calls.get(of)?.tool };
        if (kind === "echo" && run.calls.get(of ?? "")?.logged === false) {
          Chat.push(chat, kind, text, [], undefined, pair);
        } else {
          Chat.behind(chat, () => Chat.put(chat, { kind, text, ...pair, held: key }, false), { kind, text });
        }
        if (of !== undefined && run.calls.delete(of)) {
          Chat.live(chat, Chat.waiting(chat));
          Chat.later(chat);
        }
      });
    }
    Chat.live(chat, Chat.waiting(chat));
  }

  export function limit(chat: Chat, limit: Parked | null): void {
    const run = chat.main;
    run.limit = limit;
    Chat.change(chat);
  }

  export function ran(chat: Chat, ev: Extract<Event, { $: "Run" }>): void {
    const run = chat.main;
    const now = ev.from === null ? null : Pick.label(ev.run);
    chat.model = ev.run.model;
    if (now === run.fell) {
      return;
    }
    run.fell = now;
    const text = ev.from === null ? "Back on " + Pick.label(ev.run) + "." : Pick.label(ev.from) + " failed: " + ev.why.replace(/\.$/, "") + ". Going on with " + now + ".";
    Chat.hold(chat, () => Chat.noted(chat, text, ev.key));
  }

  // the calls with no result yet, and what waits for them, in order
  export function waiting(chat: Chat): Live[] {
    const run = chat.main;
    const calls = [...run.calls].filter(([, call]) => !call.logged).map(([of, call]) => ({ n: call.n, live: { kind: "tool" as const, text: call.text, of } }));
    const later = run.later.map(({ n, live }) => ({ n, live }));
    return [...calls, ...later].sort((a, b) => a.n - b.n).map((x) => x.live);
  }

  export function unanswered(chat: Chat): void {
    const run = chat.main;
    const ids = [...run.calls.keys()];
    Chat.hold(chat, () => {
      Chat.flush(chat);
      ids.forEach((id) => run.calls.delete(id));
      Chat.later(chat);
    });
    Chat.live(chat, Chat.waiting(chat));
  }

  // the model is asked again once each call of its answer has its result
  export function asks(chat: Chat, ev: Event): void {
    const asked = ev.$ === "Entry" && ev.kind === "echo" && ev.of !== undefined && [...chat.main.calls.values()].every((call) => call.answered);
    if (asked !== chat.asked) {
      chat.asked = asked;
      Chat.change(chat);
    }
  }

  export function live(chat: Chat, live: Live[]): void {
    const run = chat.main;
    run.live = live;
    Chat.all(chat, { $: "live", live });
  }

  export function archived(chat: Chat): boolean {
    return (Team.get(chat.id)?.archived ?? 0) !== 0;
  }

  // what comes for an archived agent waits for its restore
  export function held(chat: Chat, post: Pending): void {
    chat.mem.held.push(post);
    Memory.save_queue(chat.mem);
  }

  export function report(chat: Chat, text: string): void {
    if (Chat.archived(chat)) {
      return Chat.held(chat, { kind: "work", text, images: [] });
    }
    void Run.take(chat.main, { kind: "work", text, images: [] });
    Chat.change(chat);
  }

  // a device's job report, or a subagent's wake message, acked once
  // it's queued, and taken once: a device sends it again until acked, a
  // server's boot sends a wake again till its act is logged
  export async function wake(chat: Chat, { id, agent, text }: Wake): Promise<Answer> {
    if (chat.main.queue.some((x) => x.q.act === id) || chat.mem.held.some((q) => q.act === id) || Owner.act_get(id) !== null) {
      return {};
    }
    text = agent === chat.who ? text : wake_relayed(text, agent);
    if (Chat.archived(chat)) {
      Chat.held(chat, { kind: "work", text, images: [], act: id });
      return {};
    }
    const why = await Run.take(chat.main, { kind: "work", text, images: [], act: id });
    Chat.change(chat);
    return why === null ? {} : { error: why };
  }

  // whether someone has this chat in front of them now
  export function seen(chat: Chat): boolean {
    return [...chat.socks].some((sock) => Date.now() - sock.data.active < ACTIVE_MS);
  }

  export function opened(chat: Chat): void {
    if ((Team.get(chat.id)?.unread ?? 0) > 0) {
      Team.unread(chat.id, 0);
      Main.team_soon();
    }
  }

  // a push for a reply that counts as unread, in a turn the user, a timer
  // or a job started here, or that came back here from other agents: as
  // the call that wrote it ends; at the turn's end, a note it ended
  // in (no reply); a usage limit as the chat parks on it (Chat.park)
  export function phone(chat: Chat, done: boolean): void {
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
    Chat.ring(chat, text, done || told);
  }

  export function ring(chat: Chat, text: string, unread: boolean): void {
    const agent = Team.get(chat.id);
    const not = agent === null ? "not a team agent" : chat.mem.origin !== null ? "a turn from " + (Team.get(chat.mem.origin)?.name ?? "another agent") : Chat.seen(chat) ? "seen" : !unread ? "not unread" : null;
    if (agent === null || not !== null) {
      console.log("push " + (agent?.name ?? chat.id) + ": skipped (" + not + ")");
      return;
    }
    Push.notify(Owner.open(), text, { title: agent.name, url: "/a/" + agent.id, tag: "montroop-" + agent.id });
  }

  export function after(chat: Chat): void {
    if (!config.AFTER) {
      return;
    }
    chat.after = chat.after.then(async () => {
      const shell = WIN ? [Bun.which("pwsh") ?? "powershell.exe", "-NoProfile", "-NonInteractive", "-Command"] : ["/bin/sh", "-c"];
      const proc = Bun.spawn([...shell, config.AFTER], { stdout: "ignore", stderr: "pipe", windowsHide: true });
      const err = await new Response(proc.stderr).text();
      if ((await proc.exited) !== 0) {
        Chat.all(chat, { $: "note", text: "after: " + err.trim() });
      }
    }).catch((err: unknown) => console.error("after: " + err_why(err)));
  }

  export async function ingest(chat: Chat, id: string, body: Body): Promise<Answer> {
    if (chat.main.busy || chat.batch !== null) {
      return { error: (chat.main.busy ? "The mon is answering" : "An import is under way") + ": import again once it ends." };
    }
    const done = Chat.done(chat);
    let said = 0;
    let found = 0;
    for await (const msgs of Chat.fresh(body, done)) {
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
    for await (const msgs of Chat.fresh(body, done)) {
      const all = [...held, ...msgs];
      held = all.splice(-1);
      Memory.push(chat.mem, all.map((m) => tag(m, true)));
    }
    Memory.push(chat.mem, held.map((m) => tag(m, false)));
    chat.batch = Chat.batch(chat, { a, b: chat.mem.count, said, spent: 0 });
    Chat.talked(chat, TALK_IMP);
    chat.socks.forEach((sock) => Chat.show(chat, sock));
    Chat.progress(chat);
    return { going: chat.batch !== null };
  }

  export function batch(chat: Chat, { a, b, said, spent }: Kept): Batch {
    const sizes = Array.from({ length: b - a }, (_, k) => Memory.message(chat.mem, a + k)?.size ?? 0);
    const micros = Import.import_guess(a, sizes);
    const batch = { a, b, said, spent, micros, open: micros.map((level) => level.length), left: micros.flat().reduce((x, y) => x + y, 0), all: 0 };
    batch.all = Chat.time(batch);
    micros.forEach((level, l) => level.forEach((_, j) => Memory.node(chat.mem, { l, i: Math.floor(a / 2 ** l) + j }) !== null && Chat.built(batch, l, j)));
    return batch;
  }

  export function built(batch: Batch, l: number, j: number): void {
    const cost = batch.micros[l]?.[j];
    if (cost !== undefined) {
      batch.left -= cost;
      batch.open[l] -= 1;
    }
  }

  export function time(batch: Batch): number {
    return batch.left / JOBS + batch.micros.reduce((t, level, l) => t + (batch.open[l] > 0 ? level[level.length - 1] : 0), 0);
  }

  export function keep(batch: Batch, chat: Chat): void {
    const file = chat.mem.dir + BATCH;
    const { a, b, said, spent } = batch;
    fs.writeFileSync(file + ".new", JSON.stringify({ a, b, said, spent, why: chat.mem.hold[1] }));
    move_over(file + ".new", file);
    void Disk.wrote(file);
  }

  export function resumed(chat: Chat): Batch | null {
    const file = chat.mem.dir + BATCH;
    if (!fs.existsSync(file)) {
      return null;
    }
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Kept & { why?: string };
    chat.mem.hold[1] = saved.why === "paused" ? "paused" : null;
    return Chat.batch(chat, saved);
  }

  // an import's messages, each joined again from its pages, a line each:
  // memory pages it as a chat's (Memory.pages)
  export async function* reads(body: Body): AsyncGenerator<Log[]> {
    let open: Log | null = null;
    for await (const [lines] of Chat.pieces(body, 0, (text) => text.split("\n"))) {
      const out: Log[] = [];
      for (const m of lines.filter((line) => line !== "").map((line) => Chat.imported(JSON.parse(line)))) {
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
    for await (const msgs of Chat.reads(body)) {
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

  export function done(chat: Chat): Import.Done {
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

  export function imported(x: unknown): Log {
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

  export function made(chat: Chat, l: number, i: number): void {
    if (chat.batch !== null) {
      Chat.built(chat.batch, l, i - Math.floor(chat.batch.a / 2 ** l));
    }
    const [a] = Memory.span({ l, i });
    for (const sock of chat.socks) {
      if (sock.data.seen.has(a + "+" + 2 ** l)) {
        Chat.know(chat, sock, a, 2 ** l);
      }
    }
  }

  export function progress(chat: Chat): void {
    const batch = chat.batch;
    if (batch === null || chat.mem.done) {
      if (!chat.mem.done && Chat.waits(chat) === SUMMARIES) {
        Chat.all(chat, Chat.state(chat));
      }
      return;
    }
    if (batch.open.every((n) => n === 0)) {
      return Chat.digest(chat, batch);
    }
    Chat.keep(batch, chat);
    Chat.all(chat, Chat.state(chat));
  }

  export function digest(chat: Chat, batch: Batch): void {
    chat.batch = null;
    fs.rmSync(chat.mem.dir + BATCH, { force: true });
    chat.eye = Chat.eye(chat.mem, Math.max(chat.eye.from, batch.b));
    chat.socks.forEach((sock) => Chat.show(chat, sock));
    const said = "Imported " + Import.import_count(batch.said, "") + ".";
    Chat.all(chat, { $: "note", text: said });
    Chat.change(chat);
  }

  export function go(chat: Chat, on: boolean): Answer {
    if (chat.batch === null) {
      return { error: "No import is running." };
    }
    if (on) {
      chat.mem.hold[1] = null;
    } else {
      Memory.pause(chat.mem);
    }
    Chat.keep(chat.batch, chat);
    Chat.all(chat, Chat.state(chat));
    Memory.pump(chat.mem);
    Chat.change(chat);
    return {};
  }

  // a held call its holder still runs goes on (Held), one the user stopped
  // stopped; an archived agent's cut turn and inbox wait with what it
  // holds, for its restore
  export function resume(chat: Chat, work: string[]): void {
    const text = Prompts.prompt("restarted");
    const queued = chat.mem.queue.filter((post) => post.act === undefined || Owner.act_get(post.act) === null);
    const held = Held.adopt(port(chat));
    if (held !== null) {
      chat.model = chat.pick.model;
      chat.asked = true;
      Run.adopt(chat.main, held.made);
      if (held.stopped) {
        Chat.interrupt(chat, STOPPED);
      }
    }
    const posts: Pending[] = [...(work.includes(TURN) && held === null ? [{ kind: "note" as const, text, images: [] }] : []), ...queued];
    if (Chat.archived(chat)) {
      chat.mem.held = [...posts, ...chat.mem.held];
      chat.mem.queue = [];
      Memory.save_queue(chat.mem);
      return;
    }
    posts.forEach((post) => void Run.take(chat.main, post));
  }

  // the bell for the next timer due, or (retry) RING on; a run owed rings
  // RING on too, to try its device again
  export function timed(chat: Chat, retry = false): void {
    clearTimeout(chat.bell);
    const owed = chat.mem.timers.some((t) => t.run !== undefined && t.run.owed !== null);
    const next = Math.min(...chat.mem.timers.filter((t) => !Timer.timer_waits(t)).map((t) => Date.parse(t.at)));
    const first = retry ? Date.now() + RING : Math.min(next, owed ? Date.now() + RING : Infinity);
    if (first < Infinity) {
      chat.bell = setTimeout(() => Chat.fire(chat, Date.now()), Math.min(WAKE, Math.max(0, first - Date.now())));
    }
    Chat.change(chat);
  }

  export function fire(chat: Chat, now: number): void {
    if (Chat.archived(chat)) {
      return;
    }
    Chat.hold(chat, () => {
      const mem = chat.mem;
      const at = Math.max(now, Date.now());
      const dues = mem.timers.filter((t) => Date.parse(t.at) <= at && !Timer.timer_waits(t));
      try {
        if (dues.length > 0 && Web.full()) {
          console.error("troop: the schedules wait: " + Web.FULL);
          return Chat.timed(chat, true);
        }
        if (dues.length > 0) {
          const act = (t: Timer.Timer) => "timer " + t.id + " " + t.at;
          const fresh = dues.filter((t) => Owner.act_get(act(t)) === null && !chat.main.queue.some((x) => x.q.act === act(t)));
          mem.timers = mem.timers.flatMap((t) => (dues.includes(t) ? (Timer.timer_fired(t, at, fresh.includes(t)) ?? []) : [t]));
          // the messages saved queued before the timers are saved fired, as
          // the run may take them off its queue at once; a restart then logs
          // each once, by the act it carries
          const says: Pending[] = fresh.filter((t) => t.run === undefined).map((t) => ({ kind: "work", text: Timer.timer_say(t, at), images: [], act: act(t) }));
          mem.queue = [...chat.main.queue.map((x) => x.q), ...says];
          Memory.save_queue(mem);
          Memory.save(mem);
          Run.take_all(chat.main, says);
        }
        timer_owed(chat);
        Chat.timed(chat);
      } catch (err) {
        console.error("troop: the schedules failed: " + err_stack(err));
        Chat.timed(chat, true);
      }
    });
  }

  export function running(chat: Chat): string[] {
    return chat.main.busy || chat.resume !== null ? [TURN] : [];
  }

  export function interrupt(chat: Chat, why: string | null): void {
    const parked = Chat.unpark(chat);
    if (chat.main.busy) {
      Run.stop(chat.main, why);
    } else if (parked) {
      Run.drop(chat.main);
      Chat.halted(chat, why);
      Chat.change(chat);
    }
  }

  export function stop(chat: Chat, why: string | null): void {
    const turn = chat.main.busy && !chat.main.halt.signal.aborted;
    Run.stop(chat.main, turn ? why : null);
    if (!turn) {
      Chat.halted(chat, why);
    }
  }

  // why a turn ended early: the user's Stop is for the agent's next turn,
  // anything else a note
  export function halted(chat: Chat, why: string | null): void {
    if (why === STOPPED) {
      chat.stopped = true;
    } else if (why !== null) {
      Chat.note(chat, why);
    }
  }

  export function all(chat: Chat, msg: Out): void {
    chat.socks.forEach((sock) => Chat.send(sock, msg));
  }

  export function send(to: To, msg: object): void {
    const text = JSON.stringify(msg);
    to.send(text, text.length >= WS_ZIP);
  }

  export function state(chat: Chat): Out {
    const batch = chat.batch;
    const why = chat.mem.hold[1];
    const importing = batch && { done: batch.all - Chat.time(batch), total: batch.all, why, msgs: batch.b - batch.a, open: batch.open };
    const timers = chat.mem.timers.map((t) => ({ ...t, text: t.text.length > TIMER_TEXT ? t.text.slice(0, TIMER_TEXT) + "…" : t.text }));
    const off = Tools.off(chat.tools);
    const mcp = [...chat.tools.mcp.all.keys()].map((name) => ({ name, on: !off.includes(name) }));
    const talk = Chat.meter(chat);
    const shown = (text: string): string => (text.length > QUEUED_TEXT ? text.slice(0, QUEUED_TEXT) + "…" : text);
    const run = chat.main;
    const queue: Queued[] = run.queue.map(({ q }) => ({ kind: q.kind, text: shown(q.text) }));
    const sent = run.sent.flatMap(({ m }) => Array.from({ length: m.end - m.id }, (_, k) => m.id + k));
    const bg = Tools.bg(chat.tools, (j) => j.agent === chat.who);
    return { $: "state", agent: chat.id, busy: run.busy, wait: Chat.waits(chat), pick: chat.pick, ...config.OFFER, importing, limit: run.limit, queue, sent, sums: Chat.sums(chat), again: chat.mem.again, timers, todo: Todo.items(chat.id), mcp, skills: Tools.slashes(chat.tools), talk, bg, build: Web.BUILD, thinking: config.THINKING };
  }

  export function sums(chat: Chat): Sums | null {
    const sums = chat.sums;
    return sums === null || sums.total === 0 ? null : { done: sums.total - Memory.unbuilt(chat.mem, sums.from), total: sums.total };
  }

  export function waits(chat: Chat): Wait {
    if (chat.main.call !== null) {
      return chat.asked ? chat.model : "";
    }
    const summing = chat.main.busy && chat.main.wait.length > 0 && Memory.first(chat.mem) < Chat.from(chat);
    return summing ? SUMMARIES : "";
  }

  export function offer(chat: Chat): void {
    const pick = Pick.load(chat.mem.pick, config.OFFER, config.PICK);
    const saved = chat.mem.pick === null ? null : Chat.pick_name(chat.mem.pick as Pick);
    chat.pick = pick;
    if (saved !== null && saved !== Chat.pick_name(pick)) {
      chat.mem.pick = pick;
      chat.mem.used = null;
      Memory.save(chat.mem);
      Main.keep_picks();
      Chat.note(chat, saved + " isn't offered here, so the chat now runs on " + Chat.pick_name(pick) + ".");
    }
    Chat.change(chat);
    Chat.talked(chat, TALK_SMALL);
  }

  export function change(chat: Chat): void {
    const work = Chat.running(chat);
    if (String(work) !== String(chat.mem.work)) {
      chat.mem.work = work;
      Memory.save(chat.mem);
    }
    Chat.all(chat, Chat.state(chat));
    Main.team_soon();
  }

  // the chat list's preview: the start of the last message the user, the
  // agent or another agent sent, never its tool calls, reports or notes
  export function last(chat: Chat): string {
    const m = Memory.message(chat.mem, chat.gist);
    if (m === null) {
      return "";
    }
    const text = Memory.flat(m.text).replace(/[*_`#>]+/g, "").trim();
    return (m.kind === "user" ? "You: " : "") + (text.length > LAST ? text.slice(0, LAST) + "…" : text);
  }

  export function real(m: Log): boolean {
    return (m.kind === "user" || m.kind === "reply" || (m.kind === "work" && m.from !== undefined)) && m.imported !== true;
  }

  // the first page of the last real message, imports aside
  export function gist(chat: Chat): number {
    for (let i = chat.mem.count - 1; i >= 0; i--) {
      if (Chat.real(Memory.at(chat.mem, i))) {
        return Memory.pages_of(chat.mem, i)[0];
      }
    }
    return -1;
  }

  export function join(chat: Chat, sock: Sock, replaced?: string): void {
    sock.data.agent = chat.id;
    sock.data.seen = new Set();
    chat.socks.add(sock);
    Chat.greet(chat, sock, replaced);
  }

  // what a link that opens on a chat is sent first
  export function greet(chat: Chat, to: To, replaced?: string): void {
    Chat.send(to, { ...Chat.state(chat), ...(replaced === undefined ? {} : { replaced }) });
    Chat.show(chat, to);
    Chat.send(to, { $: "live", live: chat.main.live });
  }

  // a page's first messages, as its link would be sent them, so it draws
  // its chat before the link is up; \u003c for <, which could end
  // the script element they are in
  export function opening(chat: Chat): string {
    const texts: string[] = [];
    const to = { data: { seen: new Set<string>() }, send: (text: string) => texts.push(text) };
    Chat.send(to, { $: "team", agents: Main.mates() });
    Chat.greet(chat, to);
    return "[" + texts.join(",").replaceAll("<", "\\u003c") + "]";
  }

  export async function answer(chat: Chat, sock: Sock, msg: Record<string, unknown>): Promise<void> {
    const out = await Promise.try(() => Chat.ask(chat, sock, msg) ?? Chat.apply(chat, msg, sock.data.device ?? "")).catch(Chat.fail);
    Chat.send(sock, { $: "ack", id: text_of(msg.id), ...out });
  }

  export function fail(err: unknown): Answer {
    return { error: err_why(err) };
  }

  export function ask(chat: Chat, sock: Sock, msg: Record<string, unknown>): Answer | null {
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
          Token.settle({ device, signin: sock.data.who }, runs, sock.data.joined);
          // the runs owed start once a device has said what it runs, so a
          // run still running skips the next
          Main.chats.forEach((c) => timer_owed(c));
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
          Chat.teach(chat, sock, parts);
          Chat.send(sock, { $: "zoom", id, n, parts });
        }
        return {};
      }
    }
    return null;
  }

  export function apply(chat: Chat, msg: Record<string, unknown>, device: string): Promise<Answer> {
    const id = String(msg.id);
    const was = chat.acts.get(id) ?? (Owner.act_get(id) as Answer | null);
    if (was !== null) {
      return Promise.resolve(was);
    }
    const run = Chat.act(chat, id, msg, device).catch(Chat.fail).then(async (out) => {
      await Disk.synced();
      chat.acts.delete(id);
      return out;
    });
    chat.acts.set(id, run);
    return run;
  }

  export async function act(chat: Chat, id: string, msg: Record<string, unknown>, device: string): Promise<Answer> {
    if (msg.req instanceof Request && typeof msg.$ === "string" && BODIES.includes(msg.$)) {
      return Chat.post(chat, id, msg.$, msg.req, msg);
    }
    if (msg.$ === "stop") {
      return Chat.stop_recorded(chat, id);
    }
    return Chat.set_state(chat, msg, device);
  }

  export function stop_recorded(chat: Chat, id: string): Answer {
    if (!Chat.running(chat).includes(TURN)) {
      return {};
    }
    Chat.mark(chat, id, {});
    Chat.interrupt(chat, STOPPED);
    return {};
  }

  export function set_state(chat: Chat, msg: Record<string, unknown>, device: string): Answer | Promise<Answer> {
    switch (msg.$) {
      case "goal": {
        const goal = msg.text === null ? null : text_of(msg.text, "undefined");
        if (goal === chat.mem.goal) {
          return {};
        }
        chat.mem.goal = goal;
        Memory.save(chat.mem);
        chat.check?.call.stop();
        if (chat.resume !== null && chat.resume.goal !== null && Chat.unpark(chat)) {
          Chat.change(chat);
        }
        return {};
      }
      case "go": {
        return Chat.go(chat, msg.on === true || msg.on === "true");
      }
      case "pick": {
        const pick = Pick.read(msg.to, config.OFFER);
        if (pick === null) {
          return { error: (Pick.refused(msg.to, config.OFFER) ?? "No pick " + JSON.stringify(msg.to)) + "." };
        }
        Chat.pick_to(chat, pick);
        return {};
      }
      case "out": {
        Tools.done(chat.tools, device, String(msg.job), Wire.out(msg.out));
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
        if (typeof msg.session === "string" && Sessions.report(msg.session, String(msg.id), String(msg.text))) {
          return {};
        }
        return Chat.wake(chat, { id: String(msg.id), agent: typeof msg.agent === "string" ? msg.agent : chat.who, text: String(msg.text) });
      }
      case "unschedule": {
        Tools.unschedule({ mem: chat.mem, timed: () => Chat.timed(chat) }, String(msg.id));
        return {};
      }
      case "talk": {
        const on = msg.on === true || msg.on === "true";
        const mem = chat.mem;
        if ((mem.talk !== null) === on) {
          return {};
        }
        const from = on ? Memory.talk_from(mem) : null;
        mem.talk = from;
        if (from !== null && Memory.talk_size(mem) > Chat.room(chat)) {
          mem.talk = null;
          mem.talked.clear();
          return { error: TALK_BIG.replace("{id}", String(from)) };
        }
        Chat.talk(chat, from);
        return {};
      }
      case "mcp": {
        return Chat.plug(chat, String(msg.name), msg.on === true || msg.on === "true");
      }
    }
    return { error: "No act " + String(msg.$) + "." };
  }

  export function pick_to(chat: Chat, pick: Pick): void {
    if (pick.model !== chat.pick.model) {
      chat.mem.used = null;
    }
    chat.pick = chat.mem.pick = pick;
    chat.main.fell = null;
    Memory.save(chat.mem);
    Main.keep_picks();
    Chat.change(chat);
    Chat.talked(chat, TALK_SMALL);
  }

  export function no_plug(chat: Chat, name: string): string | null {
    return chat.tools.mcp.all.has(name) ? null : "No MCP server " + name + ".";
  }

  // an MCP server switched on or off, for every agent
  export function plug(chat: Chat, name: string, on: boolean): Answer {
    const no = Chat.no_plug(chat, name);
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
      Tools.unplug(chat.tools, name);
    }
    Main.chats.forEach((c) => Chat.change(c));
    return {};
  }

  export async function post(chat: Chat, id: string, what: string, req: Request, msg: Record<string, unknown>): Promise<Answer> {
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
          return await Chat.say(chat, id, msg.sizes.split(",").filter(Boolean).map(Number), body);
        }
        case "import": {
          return await Chat.writing(chat, () => Chat.ingest(chat, id, body));
        }
        case "voice": {
          return await Chat.voice(chat, id, String(msg.type), body);
        }
      }
      return { error: "No act " + what + "." };
    } finally {
      await body.fh.close();
    }
  }

  export function mark(chat: Chat, id: string, rec: object): void {
    Memory.log(chat.mem, "main", [{ act: id, ...rec }]);
  }

  export function eye(mem: Memory, from: number): Eye {
    const parts = Memory.before(mem.view.parts, from).map((part): Part => [Memory.span(part)[0], 2 ** part.l]);
    return { parts, from };
  }

  export function import_cover(chat: Chat, count: number): [number, number] {
    const [a, hi] = chat.batch === null ? [0, 0] : [chat.batch.a, chat.batch.b];
    const root = Memory.roots(count).find((part) => Memory.span(part)[1] >= a);
    const lo = root === undefined ? a : Memory.span(root)[0];
    const near = chat.eye.parts.filter(([id, n]) => id < hi && id + n > lo);
    return [Math.min(lo, ...near.map(([id]) => id)), Math.max(hi, ...near.map(([id, n]) => id + n))];
  }

  export function show(chat: Chat, sock: To): void {
    const [from, count] = [chat.eye.from, chat.mem.count];
    const cover = Chat.import_cover(chat, count);
    const eye = chat.eye.parts.filter(([id, n]) => id + n <= cover[0] || id >= cover[1]);
    const tree = Memory.roots(count).flatMap((part) => Chat.blocks(part, cover));
    const ids = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, k): Part => [a + k, 1]);
    const raw = [...ids(from, cover[0]), ...ids(Math.max(from, cover[1]), count)];
    const parts = [...eye, ...tree, ...raw].sort((x, y) => x[0] - y[0]);
    Chat.teach(chat, sock, parts);
    Chat.send(sock, { $: "view", parts, turn: from });
  }

  export function blocks(part: { l: number; i: number }, [a, b]: [number, number]): Part[] {
    const [first, last] = Memory.span(part);
    if (last < a || first >= b) {
      return [];
    }
    if (first >= a && last < b) {
      return [[first, 2 ** part.l]];
    }
    return Memory.halves(part).flatMap((half) => Chat.blocks(half, [a, b]));
  }

  // a page of a message split in memory goes as the whole message, under
  // its first page's id, with how many pages it has
  export function teach(chat: Chat, sock: To, parts: Part[]): void {
    for (const [id, n] of parts.filter(([id, n]) => !sock.data.seen.has(id + "+" + n))) {
      sock.data.seen.add(id + "+" + n);
      const [a, b] = n === 1 ? Memory.pages_of(chat.mem, id) : [0, 0];
      if (n === 1 && !sock.data.seen.has("whole " + a)) {
        sock.data.seen.add("whole " + a);
        const pages = Array.from({ length: b - a }, (_, k) => Memory.at(chat.mem, a + k));
        const m = pages[0];
        const said = Memory.call_of({ text: pages.map((p) => p.text).join(""), result: m.result });
        const images = pages.flatMap((p) => p.images ?? []);
        Chat.send(sock, { $: "know", whole: { [a]: { kind: m.kind, ...said, date: m.date, images, of: m.of, tool: m.tool, from: m.from, sign_in: m.sign_in, ...(b - a > 1 ? { pages: b - a } : {}) } } });
      }
      Chat.know(chat, sock, id, n);
    }
  }


  export function know(chat: Chat, sock: To, id: number, n: number): void {
    const text = Memory.node(chat.mem, { l: Math.log2(n), i: id / n });
    if (text !== null) {
      Chat.send(sock, { $: "know", nodes: { [id + "+" + n]: { text, to: Memory.at(chat.mem, id + n - 1).date } } });
    }
  }

}

export namespace Main {

  export const chats = new Map<string, Chat>();
  export const socks = new Set<Sock>();
  export let tools: Tools;
  export let server: Bun.Server<Sock["data"]>;

  // a note in the chats of the agents a pin held for
  function pin_note(pin: Pins.Pin, text: string): void {
    Pins.homes(pin).forEach((id) => {
      const chat = Main.chats.get(id);
      if (chat !== undefined) {
        Chat.note(chat, text);
      }
    });
  }

  // the pins whose time is up leave quietly, a note each, no push
  export function pin_sweep(): void {
    Pins.sweep().forEach(({ pin, why }) => pin_note(pin, "📌 unpinned (" + why + "): " + Pins.line(pin)));
  }

  // the memory page's list of pins: read them, or unpin one ({ unpin: id })
  export async function pins(req: Request): Promise<Response> {
    if (req.method === "POST") {
      const pin = Pins.unpin(Number(get(await req.json().catch(() => null), "unpin")));
      if (pin !== null) {
        pin_note(pin, "📌 unpinned by the user: " + Pins.line(pin));
      }
    }
    return Response.json(Pins.read());
  }

  // where what has no agent of its own goes: the oldest active agent's chat
  export function first(): Chat {
    return Main.chats.get(Team.first().id) as Chat;
  }

  // the chats whose last turn failed on that sign-in run it again, and its
  // reminders start over on its new end
  function signed_in(whose: Whose): void {
    for (const chat of Main.chats.values()) {
      const mem = chat.mem;
      const last = mem.count === 0 ? null : Memory.at(mem, mem.count - 1).sign_in;
      if (last?.provider === whose.provider && last.account === whose.account) {
        void Run.take(chat.main, { kind: "note", text: Prompts.prompt("signed-in"), images: [] });
      }
    }
    SignIns.remind(Owner.open(), Date.now());
  }

  // /media/<agent>/<name> and /image/<agent>/<name>: a file in that agent's
  // store, else in any agent's (that agent deleted, or the file is with the
  // agent whose memory has the link), as a name is its file's hash; without
  // the agent (a link an early chat holds): in any agent's
  export function stored(url: string): string | null {
    const m = /^\/(media|image)\/(?:([a-z0-9]{1,16})\/)?([^/]+)$/.exec(url);
    if (m === null) {
      return null;
    }
    const [, kind, id, name] = m;
    const chats = [...(id === undefined ? [] : [Main.chats.get(id) ?? []].flat()), ...Team.all().flatMap((a) => Main.chats.get(a.id) ?? [])];
    for (const chat of chats) {
      const file = kind === "media" ? Memory.media_file(chat.mem, name) : Memory.image_file(chat.mem, name);
      if (file !== null) {
        return file;
      }
    }
    return null;
  }

  // an uploaded picture, kept in the agent's own store: /media/<id>/<name>
  export function own_picture(chat: Chat, picture: string): string {
    const name = /^\/media\/(?:[a-z0-9]{1,16}\/)?([^/]+)$/.exec(picture)?.[1];
    const file = name === undefined ? null : Main.stored(picture);
    if (name === undefined || file === null) {
      return picture;
    }
    Memory.media_keep(chat.mem, file, name);
    return "/media/" + chat.id + "/" + name;
  }

  export function chat_of(id: string | null): Chat {
    return (id === null ? undefined : Main.chats.get(id)) ?? Main.first();
  }

  export function keep_picks(): void {
    const vendors = [...Main.chats.values()].flatMap((chat) => {
      const vendor = chat.mem.pick === null ? undefined : (chat.mem.pick as Partial<Pick>).vendor;
      return typeof vendor === "string" ? [vendor] : [];
    });
    config.config_keep([...new Set(vendors)]);
  }

  export function offer(): void {
    Main.chats.forEach((chat) => Chat.offer(chat));
  }

  let teamed: ReturnType<typeof setTimeout> | undefined;

  export function mates(): Mate[] {
    return Team.all().map((a) => {
      const chat = Main.chats.get(a.id);
      return { id: a.id, name: a.name, about: a.about, picture: a.picture, unread: a.unread, last: chat === undefined ? "" : Chat.last(chat), busy: chat?.main.busy === true, edited: EDITED.get(a.id) ?? 0, archived: a.archived, works: Session.list(a.id).map(Sessions.row), waits: Todo.items(a.id).flatMap((i) => (i.state === "waiting" ? [{ id: i.id, text: i.text, since: i.since ?? 0, noted: i.note !== undefined, ...(i.options === undefined ? {} : { options: i.options }) }] : [])) };
    });
  }

  // the chat list to every browser, once things settle
  export function team_soon(): void {
    if (teamed === undefined) {
      teamed = setTimeout(() => {
        teamed = undefined;
        const msg = { $: "team", agents: Main.mates() };
        Main.socks.forEach((sock) => sock.data.host === null && Chat.send(sock, msg));
      }, 100);
    }
  }

  export function attach(sock: Sock): void {
    const { tab, host, work, scratch, shell } = sock.data;
    if (host === null) {
      return;
    }
    const link = { send: (msg: object) => Chat.send(sock, msg), live: () => Main.socks.has(sock), work, scratch, shell };
    sock.data.device = Tools.attach(Main.tools, tab, host, sock.data.who, link, Owner.kept());
    if (sock.data.device !== host) {
      Chat.send(sock, { $: "note", text: host + " was taken: the server calls this computer " + sock.data.device + "." });
    }
  }

  export function leave(sock: Sock, quit: boolean): void {
    Main.socks.delete(sock);
    Main.chats.get(sock.data.agent)?.socks.delete(sock);
    if (quit && sock.data.device !== null) {
      Tools.detach(Main.tools, sock.data.tab, sock.data.device);
    } else if (sock.data.device !== null) {
      Tools.lost(Main.tools, sock.data.tab, sock.data.device);
    }
  }

  // a device's acts go to the chat of the agent that ran them (else the
  // oldest active agent's); a browser's to the chat it was made in (else the
  // one it shows), or open another
  export function heard(sock: Sock, text: string): void {
    let msg: Record<string, unknown> = {};
    try {
      const got: unknown = JSON.parse(text);
      msg = rec(got) ? got : {};
    } catch (err) {
      return Chat.send(sock, { $: "ack", id: "", ...Chat.fail(err) });
    }
    if (sock.data.device !== null) {
      const who = msg.$ === "done" ? text_of(msg.agent) : "";
      const chat = (who === "" ? undefined : Main.chats.get(who)) ?? Main.first();
      return void Chat.answer(chat, sock, msg);
    }
    const shown = Main.chats.get(sock.data.agent);
    if (msg.$ === "open") {
      shown?.socks.delete(sock);
      Chat.join(Main.chat_of(text_of(msg.agent)), sock);
      sock.data.active = 0;
      return Chat.send(sock, { $: "ack", id: text_of(msg.id) });
    }
    // the link may have left the chat an act was made in since; what
    // the link would be sent of a chat, only its own
    const id = typeof msg.agent === "string" ? msg.agent : sock.data.agent;
    const chat = Main.chats.get(id);
    if (chat === undefined) {
      return Chat.send(sock, { $: "ack", id: text_of(msg.id), error: "No agent " + id + "." });
    }
    if (chat !== shown && msg.$ === "zoom") {
      return Chat.send(sock, { $: "ack", id: text_of(msg.id) });
    }
    void Chat.answer(chat, sock, msg);
  }

  export function made(x: unknown): Answer & { agent?: Agent } {
    const fields = Team.fields(x, null);
    const knobs = Main.knobs(x, { leader: false, lines: LINES });
    if (typeof fields === "string") {
      return { error: fields };
    }
    if (typeof knobs === "string") {
      return { error: knobs };
    }
    const made = Team.add(fields);
    const chat = Chat.open(made.id, Main.tools);
    Main.lead_set(chat, knobs);
    if (get(x, "manage") === true) {
      chat.mem.manage = true;
    }
    Memory.save(chat.mem);
    const agent = Team.set(made.id, { ...fields, picture: Main.own_picture(chat, fields.picture) }, null) ?? made;
    Main.team_soon();
    return { agent };
  }

  // Leader mode as a form sent it, what it didn't send as it was
  export function knobs(x: unknown, now: { leader: boolean; lines: number }): { leader: boolean; lines: number } | string {
    const [on, given] = [get(x, "leader"), get(x, "lines")];
    const leader = on === undefined ? now.leader : on === true || on === "on";
    // with Leader mode off, or the field emptied, the lines saved stay
    const keep = !leader || given === undefined || given === "";
    const lines = keep ? now.lines : typeof given === "number" || (typeof given === "string" && /^\s*\d+\s*$/.test(given)) ? Number(given) : NaN;
    if (!Number.isInteger(lines) || lines < 1 || lines > LINES_MOST) {
      return "Lines per mon is a whole number from 1 to " + LINES_MOST + ".";
    }
    return { leader, lines };
  }

  export function lead_set(chat: Chat, knobs: { leader: boolean; lines: number }): void {
    if (chat.mem.leader !== knobs.leader || chat.mem.lines !== knobs.lines) {
      [chat.mem.leader, chat.mem.lines] = [knobs.leader, knobs.lines];
      Memory.save(chat.mem);
    }
  }

  export async function team(req: Request): Promise<Response> {
    if (req.method === "POST") {
      const out = Main.made(await req.json().catch(() => null));
      return Response.json(out, { status: out.error === undefined ? 200 : 400 });
    }
    const agents = Team.all().map((a) => {
      const mem = Main.chats.get(a.id)?.mem;
      const chat = Main.chats.get(a.id);
      return { ...a, claude: a.claude || config.PERSONAL, prompt: Team.prompt(a), own: a.prompt !== null, template: Main.template(), leader: mem?.leader ?? false, lines: mem?.lines ?? LINES, manage: chat === undefined ? false : Main.manages(chat) };
    });
    return Response.json({ agents, template: Main.template(), accounts: config.claude_accounts() });
  }

  // /api/agents/<id>: edit; /archive, /restore; DELETE: delete (archived
  // only); GET /api/agents/<id>/left: the folders a delete leaves;
  // /prompts: GET its prompt's history, POST { id } to revert to a version
  export async function agent(req: Request, id: string, what: string): Promise<Response> {
    const chat = Main.chats.get(id);
    const agent = Team.get(id);
    const out = (body: Answer & { todo?: Item[] }) => Response.json(body, { status: body.error === undefined ? 200 : 400 });
    if (chat === undefined || agent === null) {
      return out({ error: "No agent " + id + "." });
    }
    if (req.method === "GET" && what === "left") {
      return Response.json({ left: Main.left(chat) });
    }
    if (req.method === "GET" && what === "prompts") {
      return Response.json({ prompt: Team.prompt(agent), versions: Team.versions(agent) });
    }
    if (req.method === "DELETE" && what === "") {
      return out(await Main.forget(chat));
    }
    if (req.method !== "POST") {
      return new Response("an agent is edited with a POST", { status: 405 });
    }
    if (what === "archive" || what === "restore") {
      const last = what === "archive" && Team.active().every((a) => a.id === id);
      return out(last ? { error: Chat.name(chat) + " is the last active mon, so it can't be archived." } : Main.shelve(chat, what === "archive"));
    }
    const x: unknown = await req.json().catch(() => null);
    if (what === "prompts") {
      return out(Main.revert(chat, agent, get(x, "id")));
    }
    if (what === "todo") {
      const items = Todo.change(id, rec(x) ? x : {});
      return out(typeof items === "string" ? { error: items } : { todo: items });
    }
    const sent = rec(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => APP_FIELDS.includes(k))) : x;
    const edited = edit_mon(chat, sent, null);
    return out(typeof edited === "string" ? { error: edited } : {});
  }

  // whether an agent may use the agents tool: by its own setting, else
  // only the first agent
  export function manages(chat: Chat): boolean {
    return chat.mem.manage ?? chat.id === Team.first().id;
  }

  // the agents tool (Tools.ts AGENTS): no agent is deleted through it
  export function agents_tool(chat: Chat, args: Record<string, unknown>): Done {
    const action = text_of(args.action, "");
    const name = text_of(args.name, "").trim();
    const line = (a: Agent) => a.name + (a.archived === 0 ? "" : " (archived)") + ": " + a.about;
    if (action === "list") {
      return { text: Team.all().map(line).join("\n"), fail: false };
    }
    if (action === "create") {
      const prompt = text_of(args.prompt, "").trim();
      const out = Main.made({ name, about: text_of(args.about, ""), picture: "", prompt: prompt === "" ? Team.default_prompt(name) : prompt });
      return out.agent === undefined ? { text: out.error ?? "Not made.", fail: true } : { text: "Made " + line(out.agent) + ". Message it to brief it.", fail: false };
    }
    if (!["show", "edit", "archive", "restore"].includes(action)) {
      return { text: "action is list, show, create, edit, archive or restore.", fail: true };
    }
    const them = Team.by_name(name);
    const there = them === null ? undefined : Main.chats.get(them.id);
    if (them === null || there === undefined) {
      return { text: "No agent " + name + ".", fail: true };
    }
    if (action === "show") {
      return { text: Main.shown(them, there), fail: false };
    }
    if (action === "edit") {
      const sent = Object.fromEntries(["rename", "about", "picture", "prompt", "claude", "model", "effort", "mcp"].filter((k) => args[k] !== undefined).map((k) => [k === "rename" ? "name" : k, args[k]]));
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
        return { text: them.name + " is the last active agent, so it can't be archived.", fail: true };
      }
    } else if (them.archived === 0) {
      return { text: them.name + " isn't archived.", fail: true };
    }
    const out = Main.shelve(there, action === "archive");
    return out.error === undefined ? { text: (action === "archive" ? "Archived " : "Restored ") + them.name + ".", fail: false } : { text: out.error, fail: true };
  }

  // what the agents and settings tools show of an agent and compare when
  // they edit one
  export function settings_of(a: Agent, chat: Chat): Array<[string, string]> {
    const off = Tools.off(chat.tools);
    const pick = chat.pick;
    const on = (yes: boolean) => (yes ? "on" : "off");
    return [
      ["name", a.name],
      ["about", a.about],
      ["picture", a.picture],
      ["claude", a.claude || config.PERSONAL],
      ["model", pick.profile ?? pick.vendor + ":" + pick.model],
      ["effort", pick.effort || "none"],
      ["leader", on(chat.mem.leader)],
      ["lines", String(chat.mem.lines)],
      ["manage", on(Main.manages(chat))],
      ...[...chat.tools.mcp.all.keys()].map((n): [string, string] => ["mcp " + n, off.includes(n) ? "off" : "on"]),
    ];
  }

  // an agent's settings as the agents tool shows them, or (own) as the
  // settings tool shows its own: what only the owner changes marked, and
  // its worktree setups in place of the MCP servers every agent shares
  export function shown(a: Agent, chat: Chat, own = false): string {
    const pick = chat.pick;
    const parts = (move: "model" | "effort") => Pick.parts(pick, move, config.OFFER).join(", ") || "none";
    const owners = "the user's to change, in the app";
    const more: Record<string, string> = {
      claude : own ? owners : "signed in: " + config.claude_accounts().join(", "),
      model  : "offered: " + parts("model") + "; vendors: " + config.OFFER.vendors.join(", "),
      effort : pick.model + "'s: " + parts("effort"),
      lines  : "1 to " + LINES_MOST,
      ...(own ? { picture: looks_said() } : {}),
      ...(own ? { manage: owners } : {}),
    };
    const lines = Main.settings_of(a, chat).filter(([k]) => !own || !k.startsWith("mcp ")).map(([k, v]) => k + ": " + v + (Object.hasOwn(more, k) ? " (" + more[k] + ")" : ""));
    const plugs = own ? [] : chat.tools.mcp.all.size === 0 ? ["mcp: none set up"] : [];
    const setups = Setup.listed(chat.id);
    const rules = Team.rules();
    const after = own ? [setups.length === 0 ? "Worktree setups: none." : setups.join("\n"), rules === "" ? "rules: none" : "rules (the instructions for all mons):\n" + rules] : ["archived: " + (a.archived === 0 ? "no" : "yes")];
    return [...lines, ...plugs, ...after, "prompt (" + (a.prompt === null ? "the default" : own ? "your own" : "its own") + "):", Team.prompt(a)].join("\n");
  }

  // back to a version of an agent's prompt, as the owner's change
  export function revert(chat: Chat, a: Agent, id: unknown): Answer {
    const version = Team.versions(a).find((v) => v.id === id);
    if (version === undefined) {
      return { error: "That version is no longer kept." };
    }
    const edited = edit_mon(chat, { prompt: version.prompt }, null);
    return typeof edited === "string" ? { error: edited } : {};
  }

  // an agent's default prompt, its name left as {Name}
  export function template(): string {
    return Prompts.prompt("agent");
  }

  export function shelve(chat: Chat, on: boolean): Answer {
    Team.archive(chat.id, on);
    if (!on) {
      const held = chat.mem.held.splice(0);
      chat.mem.queue = [...chat.main.queue.map((x) => x.q), ...held];
      Memory.save_queue(chat.mem);
      held.forEach((post) => void Run.take(chat.main, post));
      Chat.timed(chat);
    }
    Main.chats.forEach((c) => Chat.change(c));
    return {};
  }

  // the scratch folders a delete can't reach: on devices not open now
  export function left(chat: Chat): string[] {
    return [...Main.tools.devices].filter(([, d]) => ![...d.terms.values()].some((t) => t.live())).map(([name, d]) => name + ": " + ([...d.terms.values()][0]?.scratch ?? "~/.montroop/scratch") + "/" + chat.who);
  }

  export async function forget(chat: Chat): Promise<Answer> {
    if (!Chat.archived(chat)) {
      return { error: "Archive " + Chat.name(chat) + " before deleting it." };
    }
    if (chat.main.busy) {
      return { error: Chat.name(chat) + " is still finishing a turn: delete it once that ends." };
    }
    Chat.stop(chat, null);
    clearTimeout(chat.bell);
    Main.chats.delete(chat.id);
    Tools.unseat(Main.tools, chat.who);
    Team.drop(chat.id);
    Token.drop(chat.id);
    Setup.drop(chat.id);
    Pins.drop(chat.id);
    Todo.drop(chat.id);
    chat.socks.forEach((sock) => Chat.join(Main.first(), sock, chat.id));
    Main.team_soon();
    for (const [device] of Tools.opened(Main.tools)) {
      void Tools.job(Main.tools, device, { name: "drop", input: { agent: chat.who }, cwd: "main" }, AbortSignal.timeout(60e3), crypto.randomUUID());
    }
    await chat.writes;
    Memory.stop(chat.mem);
    fs.rmSync(chat.mem.dir, { recursive: true, force: true });
    return {};
  }

  export async function page(p: string, req: Request): Promise<Response> {
    const chat = Main.chat_of(new URL(req.url).searchParams.get("agent"));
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
        const refused = Main.post_only(req);
        if (refused !== null) {
          return refused;
        }
        const msg = { ...Object.fromEntries(new URL(req.url).searchParams), req };
        // not another agent's chat for one that is gone
        const asked = new URL(req.url).searchParams.get("agent");
        if (asked !== null && asked !== chat.id) {
          return Response.json({ error: "No agent " + asked + "." }, { status: 404 });
        }
        const out = await Chat.apply(chat, msg, "");
        return Response.json(out, { status: out.status ?? (out.error === undefined ? 200 : 400) });
      }
      case "/api/imported": {
        return Response.json(Chat.done(chat));
      }
      case "/api/agents": {
        return await Main.team(req);
      }
    }
    if (p === "/api/sessions" || p.startsWith("/api/sessions/")) {
      return await Sessions.http(req, p);
    }
    if (p === "/api/tokens" || p.startsWith("/api/tokens/")) {
      return await Token.http(req, p);
    }
    const one = /^\/api\/agents\/([a-z0-9]{1,16})(?:\/(archive|restore|left|prompts|todo))?$/.exec(p);
    if (one !== null) {
      return await Main.agent(req, one[1], one[2] ?? "");
    }
    if (p === "/api/signins" || p === "/api/signins/code") {
      return await SignIns.http(req, p, signed_in);
    }
    switch (p) {
      case "/api/settings": {
        return await Main.settings(req);
      }
      case "/api/rules": {
        return await rules_http(req);
      }
      case "/api/pins": {
        return await Main.pins(req);
      }
      case "/api/media": {
        if (req.method !== "POST" || req.body === null) {
          return new Response("a file is posted", { status: 405 });
        }
        // a device's upload names the agent it is for
        const q = new URL(req.url).searchParams;
        const who = q.get("who");
        const to = (who === null ? undefined : Main.chats.get(who)) ?? chat;
        const file = q.get("name") ?? "";
        const size = req.headers.get("content-length");
        const room = Web.room(file, size === null ? null : Number(size));
        const out = typeof room === "string" ? { error: room } : await Memory.media_add(to.mem, req.body, file, room);
        return Response.json("error" in out ? out : { ...out, url: "/media/" + to.id + "/" + out.name }, { status: "error" in out ? 400 : 200 });
      }
    }
    if (p.startsWith("/media/")) {
      return Web.media(Main.stored(p), req);
    }
    const file = Main.stored(p);
    const keep = { "cache-control": "private, max-age=31536000, immutable" };
    return file === null ? new Response("not found", { status: 404 }) : new Response(Bun.file(file), { headers: keep });
  }

  export async function http(req: Request, server: Bun.Server<Sock["data"]>): Promise<Response | undefined> {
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
        return Web.file(p, req, (id) => Chat.opening(Main.chat_of(id)));
      }
      // a script's, signed with its token, not the owner's sign-in
      if (p.startsWith("/api/script/")) {
        return await Script.http(req, p, Main.tools);
      }
      if (!Owner.is(req)) {
        return new Response("sign in first", { status: 401 });
      }
      if (p === "/ws") {
        const q    = new URL(req.url).searchParams;
        const who  = Owner.hash(Owner.token(req));
        const data = { who, tab: q.get("tab") ?? "", wire: q.get("wire"), host: q.get("device"), work: q.get("work") ?? "~/.montroop/work", scratch: q.get("scratch"), shell: q.get("shell") === "PowerShell" ? "PowerShell" : null, device: null, seen: new Set<string>(), active: 0, agent: Main.chat_of(q.get("agent")).id, joined: Date.now() };
        return server.upgrade(req, { data }) ? undefined : new Response("upgrade failed", { status: 400 });
      }
      return await Main.page(p, req);
    } catch (err) {
      return Response.json({ error: err_why(err) }, { status: 500 });
    }
  }

  export function post_only(req: Request): Response | null {
    return req.method === "POST" ? null : new Response("an act is a POST", { status: 405 });
  }

  export function event(what: string, run: () => void, fail: () => void = () => {}): void {
    try {
      run();
    } catch (err) {
      console.error("troop: " + what + " failed: " + err_stack(err));
      fail();
    }
  }

  export async function start(port: number): Promise<void> {
    Reap.start();
    await Lock.lock();
    const older = config.config_older();
    if (older !== null) {
      throw new Error(older);
    }
    if (!fs.existsSync(AGENTS)) {
      fs.writeFileSync(config.LAYOUT, config.LAYOUT_NOW + "\n");
    }
    fs.writeFileSync(PID, String(process.pid));
    Owner.open();
    const hello = Team.open();
    Push.keys();
    Main.tools = Tools.serve({
      note   : (text) => Chat.note(Main.first(), text),
      change : () => {
        Main.chats.forEach((chat) => Chat.change(chat));
        Main.team_soon();
      },
      off    : () => config.MCP_OFF,
    });
    Held.boot(Main.tools);
    Todo.watch((id) => {
      const chat = Main.chats.get(id);
      if (chat !== undefined) {
        Chat.change(chat);
      }
    });
    Team.all().forEach((agent) => Chat.open(agent.id, Main.tools, agent.id === hello));
    Sessions.boot(Main.tools, async (w) => {
      const chat = Main.chats.get(w.agent);
      return chat !== undefined && (await Chat.wake(chat, w)).error === undefined;
    }, () => Main.team_soon());
    Cleanup.start();
    Subagents.boot(Main.tools, async (agent) => {
      const chat = Main.chats.get(agent);
      if (chat === undefined) {
        return "No agent " + agent + ".";
      }
      const why = await Memory.settle(chat.mem, chat.mem.count, chat.main.halt.signal);
      return why ?? Memory.view(chat.mem, chat.mem.count, Memory.fitted(chat.mem));
    }, (agent) => Main.chats.get(agent)?.pick ?? null);
    Main.watch();
    Main.pin_sweep();
    setInterval(() => Main.pin_sweep(), PIN_SWEEP).unref();
    SignIns.remind(Owner.open(), Date.now());
    setInterval(() => SignIns.remind(Owner.open(), Date.now()), REMIND).unref();
    process.on("unhandledRejection", Main.unowned);
    Main.server = Bun.serve<Sock["data"]>({
      port               : port,
      hostname           : "127.0.0.1",
      idleTimeout        : 0,
      maxRequestBodySize : Infinity,
      fetch              : Main.http,
      websocket          : {
        maxPayloadLength         : FRAME,
        backpressureLimit        : BUFFER,
        closeOnBackpressureLimit : true,
        perMessageDeflate        : { compress: "dedicated", decompress: false },
        idleTimeout              : PING / 1000,
        open(ws: Sock) {
          Main.event("a socket", () => {
            if (ws.data.wire !== String(WIRE)) {
              ws.send(JSON.stringify({ $: "error", text: "This page or Montroop is older than the server: reload or reopen it (its installer gives the latest).", build: Web.BUILD, wire: WIRE }));
              return;
            }
            Main.socks.add(ws);
            if (ws.data.host === null) {
              Chat.send(ws, { $: "team", agents: Main.mates() });
              Chat.join(Main.chat_of(ws.data.agent), ws);
            } else {
              Main.attach(ws);
            }
          }, () => ws.close(1011));
        },
        message(ws: Sock, data) {
          const text = String(data);
          if (text === ACTIVE || text === IDLE) {
            ws.data.active = text === ACTIVE ? Date.now() : 0;
            const chat = Main.chats.get(ws.data.agent);
            if (text === ACTIVE && chat !== undefined && chat.socks.has(ws)) {
              Chat.opened(chat);
            }
          } else if (Main.socks.has(ws)) {
            Main.heard(ws, text);
          }
        },
        close(ws: Sock, code) {
          Main.event("a socket", () => Main.leave(ws, code === QUIT));
        },
      },
    });
    setInterval(() => {
      const kept = Owner.kept();
      Main.socks.forEach((sock) => {
        if (kept.has(sock.data.who)) {
          sock.send(TICK);
          return;
        }
        Main.leave(sock, true);
        sock.close(QUIT, "signed out");
      });
      Tools.prune(Main.tools, kept);
      Main.follow();
    }, PING / 2);
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
      process.on(sig, () => process.exit(0));
    }
    process.on("exit", () => {
      fs.rmSync(PID, { force: true });
      SignIns.end_all();
      Main.chats.forEach((chat) => {
        // a held call goes on in its holder, which the next server takes over
        if (Held.is(chat.main.call)) {
          Memory.stop(chat.mem);
          return;
        }
        // a call cut by the restart is logged, with no result, and what
        // waited for it after it
        try {
          Chat.flush(chat);
          chat.main.later.splice(0).forEach((l) => l.step());
        } catch (err) {
          console.error("troop: " + err_stack(err));
        }
        Chat.stop(chat, null);
        Memory.stop(chat.mem);
      });
    });
    console.log("troop: serving on port " + port + " (127.0.0.1), data in " + config.DIR);
    Service.ready("serve");
    for (const note of [config.MCP_ENV_NOTE, config.MCP_FILE_STARTUP_NOTE]) {
      if (note !== null) {
        console.error("troop: " + note);
      }
    }
  }

  export async function settings(req: Request): Promise<Response> {
    const fresh = { "cache-control": "no-store" };
    if (req.method === "GET") {
      Main.follow();
      return Response.json(Settings.page(), { headers: fresh });
    }
    if (req.method !== "POST") {
      return new Response("settings are read or saved", { status: 405 });
    }
    const out = await Settings.save(req);
    if (out.saved.length > 0) {
      console.log("troop: settings saved: " + out.saved.join(", "));
    }
    if (out.wrote) {
      Main.offer();
      Main.chats.forEach((chat) => Chat.change(chat));
    }
    return Response.json(out.body, { status: out.status, headers: fresh });
  }

  // an editor or Settings saves by moving a new file over the old one,
  // which a watch on the file itself stops seeing
  export function watch(): void {
    const names = [config.FILE_PATH, config.KEYS_PATH].map((f) => path.basename(f));
    const off = (err: unknown) => console.error("troop: settings saved by hand apply after a restart: " + err_why(err));
    let settle: Timer | undefined;
    const reload = () => {
      try {
        config.config_reload();
        Main.offer();
      } catch (err) {
        console.error("troop: the settings changed on disk, but " + err_why(err) + "; the ones before stay");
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

  export function follow(): void {
    if (config.config_follow()) {
      Main.offer();
    }
  }

  export function unowned(err: unknown): void {
    console.error("troop: a failure no one owned: " + err_stack(err));
  }

}

// an edit of an agent's settings, done: each setting it changed, as
// "key: before → after", its prompt before and after, if that changed, and
// whether the one before went into its history (a default prompt only
// follows a new name)
type Edited = { agent: Agent; changes: string[]; prompt: [string, string] | null; kept: boolean };

// when each agent's settings last changed (Mate's edited)
const EDITED = new Map<string, number>();

// what the app's settings of an agent send
const APP_FIELDS = ["name", "about", "picture", "prompt", "claude", "leader", "lines", "manage"];

// an edit of there's settings, whoever makes it: the owner in the app (by
// null), an agent with the agents tool, or there itself with the settings
// tool. What x doesn't give (or gives as null) stays; every value is
// checked before any is saved
function edit_mon(there: Chat, x: unknown, by: Chat | null): Edited | string {
  const a = Team.get(there.id);
  if (a === null) {
    return "No agent " + there.id + ".";
  }
  if (!rec(x)) {
    return "An edit is a JSON object.";
  }
  const sent = Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null && v !== undefined));
  const fields = Team.edit(a, sent);
  if (typeof fields === "string") {
    return fields;
  }
  const knobs = Main.knobs(sent, there.mem);
  if (typeof knobs === "string") {
    return knobs;
  }
  let pick = there.pick;
  for (const move of ["model", "effort"] as const) {
    const to = sent[move] === undefined ? pick : Pick.moved(pick, move, config.OFFER, text_of(sent[move]).trim());
    if (typeof to === "string") {
      return to;
    }
    pick = to;
  }
  const flag = ["leader", "manage"].find((k) => sent[k] !== undefined && typeof sent[k] !== "boolean");
  if (flag !== undefined) {
    return flag + " is true or false.";
  }
  if (sent.mcp !== undefined && (!rec(sent.mcp) || Object.values(sent.mcp).some((on) => typeof on !== "boolean"))) {
    return "mcp maps MCP servers' names to true (on) or false (off).";
  }
  const plugs = Object.entries(rec(sent.mcp) ? sent.mcp : {});
  const no = plugs.map(([n]) => Chat.no_plug(there, n)).find((why) => why !== null);
  if (no !== undefined) {
    return no;
  }
  const before = Main.settings_of(a, there);
  for (const [k, [n, on]] of plugs.entries()) {
    const out = Chat.plug(there, n, on === true);
    if (out.error !== undefined) {
      const saved = plugs.slice(0, k).map(([m, to]) => m + (to === true ? " on" : " off"));
      return out.error + (saved.length === 0 ? "" : " Saved before it: " + saved.join(", ") + ".");
    }
  }
  const was = Team.prompt(a);
  const now = Team.set(a.id, { ...fields, picture: Main.own_picture(there, fields.picture) }, by === null ? null : Chat.name(by)) ?? a;
  if (now.claude !== a.claude) {
    moved(there);
  }
  Main.lead_set(there, knobs);
  if (typeof sent.manage === "boolean" && sent.manage !== Main.manages(there)) {
    there.mem.manage = sent.manage;
    Memory.save(there.mem);
  }
  if (Pick.label(pick) !== Pick.label(there.pick) || pick.profile !== there.pick.profile) {
    Chat.pick_to(there, pick);
  }
  const after = new Map(Main.settings_of(now, there));
  const changes = before.flatMap(([k, v]) => (after.get(k) === v ? [] : [k + ": " + v + " → " + (after.get(k) ?? "")]));
  const prompt = Team.prompt(now);
  if (changes.length > 0 || was !== prompt) {
    EDITED.set(a.id, Date.now());
  }
  Main.chats.forEach((c) => Chat.change(c));
  return { agent: now, changes, prompt: was === prompt ? null : [was, prompt], kept: a.prompt !== now.prompt };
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
  void AskAI.ask({ ...run, system: PROBE, blocks: [{ text: PROBE, mark: false }], searches: 0, server: "", no_wait: true, ...Chat.account(chat.id), who: "probe" }, () => {}).done.then((end) => {
    if (end.ok) {
      nap.abort();
    }
  });
}

// an edit's answer to the agents tool, or (own) to the settings tool, with
// the instructions for all mons before and after, if it changed them
function edit_answer(out: Edited | string, own: boolean, rules: [string, string] | null): Done {
  if (typeof out === "string") {
    return { text: out, fail: true };
  }
  const name = out.agent.name;
  const all = [...out.changes, ...(out.prompt === null ? [] : ["prompt:", Diff.unified(out.prompt[0], out.prompt[1], DIFF_LINES)]), ...(rules === null ? [] : ["rules:", Diff.unified(rules[0], rules[1], DIFF_LINES)])];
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

// the settings tool (Tools.ts SETTINGS): an agent's own settings, none
// that only the owner changes
function own_settings(chat: Chat, args: Record<string, unknown>): Done {
  const a = Team.get(chat.id);
  const action = text_of(args.action, "");
  if (a === null) {
    return { text: "No agent " + chat.id + ".", fail: true };
  }
  if (action === "show") {
    return { text: Main.shown(a, chat, true), fail: false };
  }
  if (action !== "set") {
    return { text: "action is show or set.", fail: true };
  }
  const change = Object.fromEntries(Object.entries(args).filter(([k, v]) => k !== "action" && v !== null && v !== undefined));
  const { rules, ...rest } = change;
  const why = Team.mine_refused(change, chat.mem.leader) ?? (rules === undefined ? null : typeof rules !== "string" ? "rules is text." : Team.rules_wrong(rules));
  if (why !== null) {
    return { text: why, fail: true };
  }
  const out = edit_mon(chat, rest, chat);
  const was = Team.rules();
  if (typeof out !== "string" && typeof rules === "string") {
    Team.rules_set(rules, Chat.name(chat));
  }
  const now = Team.rules();
  return edit_answer(out, true, was === now ? null : [was, now]);
}

// /api/rules: GET the instructions for all mons and their history; POST
// { prompt } to set them, or { id } to revert to a version, as the owner
async function rules_http(req: Request): Promise<Response> {
  if (req.method === "GET") {
    return Response.json({ prompt: Team.rules(), versions: Team.rules_versions() });
  }
  if (req.method !== "POST") {
    return new Response("the instructions for all mons are read or set", { status: 405 });
  }
  const x: unknown = await req.json().catch(() => null);
  const id = get(x, "id");
  const prompt = id === undefined ? get(x, "prompt") : Team.rules_versions().find((v) => v.id === id)?.prompt;
  const why = typeof prompt === "string" ? Team.rules_set(prompt, null) : id === undefined ? "prompt is text." : "That version is no longer kept.";
  return Response.json(why === null ? {} : { error: why }, { status: why === null ? 200 : 400 });
}

// a script's message, by its token's name, as chat's agent's: "[Script
// name] text" in the chat of to (another agent's says whose script it is)
async function script_message(chat: Chat, to: string, text: string, by: string): Promise<Done> {
  const them = Team.by_name(to);
  const there = them === null ? undefined : Main.chats.get(them.id);
  if (them === null || there === undefined) {
    return { text: "No mon " + to + ". The mons: " + (Team.active().map((a) => a.name).join(", ") || "none") + ".", fail: true };
  }
  if (them.archived !== 0) {
    return { text: them.name + " is archived.", fail: true };
  }
  if (text.trim() === "") {
    return { text: "Say something.", fail: true };
  }
  const said = wake_text("script", by, text);
  const why = await Run.take(there.main, { kind: "work", text: them.id === chat.id ? said : said.replace("] ", "] " + Chat.name(chat) + "'s script, "), images: [] });
  return why === null ? { text: "Sent to " + them.name + ".", fail: false } : { text: why, fail: true };
}

// the runs run timers owe, each started when it can be (timer_run); a
// once timer's goes with its run
function timer_owed(chat: Chat): void {
  if (Chat.archived(chat)) {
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
    Chat.timed(chat);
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
  if (Token.running(chat.id, name, signin) || Tools.tags(chat.tools).some((x) => x.agent === chat.who && Timer.tag_read(x.tag)?.timer === t.id)) {
    console.log("troop: timer " + t.id + "'s last run still runs: this one skipped");
    return true;
  }
  const { token, secret } = Token.make(chat.id, name, "run", { device: run.device, signin });
  const tag: Timer.Tag = { timer: t.id, run: token.id, once: t.cron === null, device: run.device };
  const job = { name: "run", input: { command: run.command, env: { TROOP_TOKEN: secret }, tag: JSON.stringify(tag) }, cwd: chat.who };
  void Tools.job(chat.tools, run.device, job, new AbortController().signal, crypto.randomUUID()).then((out) => out.fail && console.error("troop: timer " + t.id + "'s run: " + out.text));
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
  const tell = (said: string) => Chat.wake(chat, { id: "timer " + tag.timer + " run " + tag.run, agent: chat.who, text: said }).then((out) => {
    if (out.error !== undefined) {
      console.error("troop: timer " + tag.timer + ": its mon wasn't told: " + out.error);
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
    Chat.change(chat);
  });
}

export async function serve(port: number): Promise<void> {
  await Main.start(port);
}

if (import.meta.main) {
  await serve(Number(process.argv[2] ?? 8788));
}
