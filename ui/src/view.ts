import type { Again, Kind, Parked, Whose } from "../../protocol/model.ts";
import * as Call from "../../lib/call.ts";
import * as Md from "../../lib/md.ts";
import { type Move, Pick } from "../../lib/pick.ts";
import { type Answer, type BgJob, type Client as OnLink, type Entry, type Live, type MonRow, MOVED, type Node, type Pack, type Part, PING, type Posted, type Progress, RETRY, type Server, type Slash, SLOW, type State, SUMMARIES, type Sums, type Conversation, type Meter, TICK, WIRE } from "../../protocol/app.ts";
import type { Piece, Put } from "../../protocol/addon.ts";
import type { Got } from "./api.ts";
import { again_said, limit_note } from "../../lib/time.ts";
import { live_push, live_set } from "../../lib/live.ts";
import { backoff } from "../../lib/wait.ts";
import { delivery_read, type Outcome, type Read, type Sender } from "../../lib/delivery.ts";

const WHO: Record<string, string> = { work: "Report", note: "Note" };

const GLYPH = {
  open: "▾",
};

type Of = { tool: string; apart: boolean };

export type Report = { kind: Sender; name: string; outcome: Outcome | null; device: string; gist: string };

const PACE = 1e-4;

export const OPENING = 1;
const MOVED_AS = new RegExp("\\" + MOVED + "\\d+ s as job (\\w+), pid ", "g");

// what the view holds of one mon's chat
const CHAT = ["busy", "wait", "importing", "limit", "offline", "queue", "sent", "sums", "again", "timers", "todo", "conversation", "bg", "cards", "puts", "pick", "mcp", "skills", "parts", "turn", "nodes", "whole", "firsts", "open", "live", "thoughts", "asides"] as const;
type Thought = { live: Live; began: number; ended: number | null };

type Chat = { [K in (typeof CHAT)[number]]: View[K] };

// mon: the mon whose chat is wanted; on: whose chat the server sends
// the link now, as its last state said ("" before its first); greeted: all
// the link sends first on it has come, the chat's live part last; held: whose
// chat the view holds, "" for none yet, kept over a reconnect; kept:
// the one it held before the last switch, shown again on a switch back;
// asides: what came after a message and is in no memory, thinking and notices
type View = Omit<State, "pieces"> & {
  pieces: Piece[] | null; // null until told
  puts  : Put[];
  mon : string;
  on    : string;
  greeted : boolean;
  shown  : string;
  kept  : { mon: string; chat: Chat } | null;
  team  : MonRow[];
  parts : Part[];
  turn  : number;
  nodes : Map<string, Node>;
  whole : Map<number, Entry>;
  firsts: Map<number, number>;
  open  : Map<string, boolean>;
  live  : Live[];
  thoughts : Thought[];
  asides : Map<number, Row[]>;
  notes : string[];
  refused : { text: string; old: boolean } | null;
  tab   : string;
  out   : Post[];
  ws    : WebSocket | null;
  up    : boolean;
  down  : number;
  tries : number;
  woke  : number;
  retry : ReturnType<typeof setTimeout> | null;
  flush : () => void;
  wake  : () => void;
  reopen: () => void;
};

type Sent = { text: string; images?: Blob[] };
type Upload = BodyInit | AsyncIterable<string>;
type Body   = () => Upload | Promise<Upload>;

type Client = OnLink | (Posted & { body: Body; mon?: string });

type Post = { msg: Client & { id: string }; ws: WebSocket | null; done: (a: Answer) => void; said: string };

type Link = {
  open : (query: string) => WebSocket;
  post : (query: Record<string, string>, body: Upload) => Promise<Got<Answer>>;
  hear : (msg: Server) => void;
  lost : (up: boolean) => void;
};

export type Act =
  | ({ $: "Send" } & Sent)
  | { $: "Move"; move: Move; to: string }
  | { $: "Open"; id: number; n: number }
  | { $: "Shut"; id: number; n: number }
  | { $: "Unschedule"; id: string }
  | { $: "McpSwitch"; name: string }
  | { $: "Conversation"; on: boolean }

export type Row =
  | { $: "Sum"; id: number; n: number; msgs: number; text: string }
  | { $: "Box"; id: number; n: number; msgs: number; text: string; rows: Row[] }
  | { $: "Msg"; id: number | null; kind: Kind; who: string; text: string; body: Md.Block[]; call: Call.Call | null; images: string[]; queued?: boolean; from?: string; of?: string; writing?: true; report?: Report; signed_out?: Whose }
  | { $: "Line"; id: number | null; call: Call.Call; echo: string | null; rows: Row[]; phase?: Phase }
  | { $: "Mind"; id: number; body: Md.Block[]; secs: number | null; going: boolean }
  | { $: "Cap"; text: string; wait?: true }

// a tool call while it's written, then while it runs
type Phase = "typing" | "running";

export type Knob = { text: string; move: Move; choices: Choice[]; free: boolean };

type Choice = { text: string; note: string | null; to: string; move: Move; here: boolean; vendor: string | null };
export const USE_PING = 20000;

export const HINT = "Message Monland";

const WAIT = "compressing…";
const SUMS = "compressing earlier messages…";

const UNSENT = "Sends once connected.";
const OLDER  = "This Monland is older than the server: update it by running its installer again.";
const NEWER  = "The server runs an older Monland than this one: update it by running the installer there. Trying again every " + SLOW / 1000 + " s.";

function Cap(text: string): Row {
  return { $: "Cap", text };
}

// the skills a message box's text, while it is a / and part of a name, may
// call: each name once, those it starts first, then those it is in;
// device: given only when another device has a skill of that name
export function slash_find(all: Slash[], text: string): Slash[] {
  const typed = /^\/([a-z0-9-]*)$/i.exec(text)?.[1].toLowerCase();
  if (typed === undefined) {
    return [];
  }
  const firsts = all.filter((s, k) => all.findIndex((x) => x.name === s.name) === k);
  const found = firsts.filter((s) => s.name.includes(typed)).toSorted((a, b) => Number(!a.name.startsWith(typed)) - Number(!b.name.startsWith(typed)));
  return found.map((s) => ({ ...s, device: all.some((x) => x.name === s.name && x.device !== s.device) ? s.device : "" }));
}

export function conversation_percent({ tokens, window }: Meter): number {
  return Math.min(100, Math.ceil((tokens * 100) / window));
}

// a count of tokens, short: 12K, 1M
function tokens_said(n: number): string {
  return n >= 1e6 ? +(n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n);
}

export function conversation_tokens({ model, guess }: Conversation, { tokens, window }: Meter): string {
  return "about " + tokens_said(tokens) + " of " + model + "'s " + tokens_said(window) + " tokens" + (guess ? ", guessed: no request yet" : ", in its last request and the messages since");
}

export function view_new(mon: string): View {
  return {
    mon,
    on        : "",
    greeted   : false,
    team      : [],
    busy      : false,
    wait      : "",
    pick      : null,
    vendors   : [],
    hidden    : [],
    profiles  : {},
    listed    : {},
    importing : null,
    limit     : null,
    offline   : null,
    queue     : [],
    sent      : [],
    sums      : null,
    again     : null,
    timers    : [],
    todo      : [],
    mcp       : [],
    skills    : [],
    conversation      : null,
    bg        : [],
    cards     : [],
    pieces    : null,
    puts      : [],
    shown      : "",
    kept      : null,
    parts     : [],
    turn      : Infinity,
    nodes     : new Map(),
    whole     : new Map(),
    firsts    : new Map(),
    open      : new Map(),
    live      : [],
    thoughts  : [],
    asides    : new Map(),
    notes     : [],
    refused   : null,
    tab       : uuid(),
    out       : [],
    ws        : null,
    up        : false,
    down      : Date.now(),
    tries     : 0,
    woke      : 0,
    retry     : null,
    flush     : () => {},
    wake      : () => {},
    reopen    : () => {},
  };
}

// to another mon's chat: what the view holds of the one before goes at
// once, kept for a switch back, and the server is asked for it: by
// a link that's up; a link on its way up opens again for it, and one down
// opens for it when it next tries
export function view_switch(v: View, mon: string): Client[] {
  if (v.mon === mon) {
    return [];
  }
  view_to(v, mon);
  if (v.up) {
    return [{ $: "open", mon }];
  }
  v.reopen();
  return [];
}

function view_to(v: View, mon: string): void {
  const back = v.kept?.mon === mon ? v.kept.chat : null;
  if (v.shown !== "") {
    v.kept = { mon: v.shown, chat: Object.fromEntries(CHAT.map((k) => [k, v[k]])) as Chat };
  }
  view_chat(v);
  Object.assign(v, back ?? {});
  [v.mon, v.shown] = [mon, back === null ? "" : mon];
  // the open of a chat no longer wanted would take the link back to it
  v.out = v.out.filter((p) => p.msg.$ !== "open");
}

function view_chat(v: View): void {
  const fresh = view_new(v.mon);
  for (const k of CHAT) {
    Object.assign(v, { [k]: fresh[k] });
  }
}

const OWN = ["team", "ack", "error", "note", "requests", "request"];

// a state says whose chat the server sends the link from now on:
// what comes after it is the wanted chat's only when it is the wanted
// mon's. A link opens for the wanted chat: its first state is another's
// only when the server had no such mon (one deleted) and gave its own pick
export function view_hear(v: View, msg: Server): Client[] {
  if (msg.$ !== "state" || msg.mon === undefined) {
    return view_heard(v, msg);
  }
  const was = v.on;
  v.on = msg.mon;
  if (msg.mon !== v.mon && (was === "" || msg.replaced === v.mon)) {
    view_to(v, msg.mon);
  }
  if (msg.mon !== v.mon) {
    return [];
  }
  if (msg.mon !== v.shown) {
    view_chat(v);
    v.shown = msg.mon;
  }
  if (msg.mon !== was) {
    v.greeted = false;
  }
  return view_heard(v, msg);
}

function view_heard(v: View, msg: Server): Client[] {
  if (!OWN.includes(msg.$) && v.on !== v.mon) {
    return [];
  }
  switch (msg.$) {
    case "team": {
      v.team = msg.mons;
      return [];
    }
    case "know": {
      view_learn(v, msg);
      return [];
    }
    case "view": {
      v.parts = msg.parts;
      v.turn  = msg.turn;
      return [];
    }
    case "zoom":
    case "requests":
    case "request": {
      return [];
    }
    case "entry": {
      view_entry(v, msg);
      if (msg.live !== undefined) {
        live_now(v, msg.live);
      }
      return [];
    }
    case "delta": {
      live_push(v.live, msg.kind, msg.text, msg.fresh);
      thoughts_time(v);
      return [];
    }
    case "live": {
      v.greeted = true;
      live_now(v, msg.live);
      return [];
    }
    case "state": {
      const { $, mon, replaced, ...state } = msg;
      Object.assign(v, state);
      v.thoughts = v.busy ? v.thoughts : [];
      return [];
    }
    case "puts": {
      v.puts = msg.puts;
      return [];
    }
    case "note":
    case "error": {
      v.notes.push(msg.text);
      return [];
    }
    case "ack": {
      const post = v.out.find((p) => p.msg.id === msg.id);
      v.out = v.out.filter((p) => p !== post);
      post?.done(msg);
      // the server had no mon it was asked for (one deleted) and gave its
      // own pick, whose chat came while it wasn't wanted
      if (post?.msg.$ === "open" && post.msg.mon === v.mon && v.on !== v.mon) {
        view_to(v, v.on);
        return [{ $: "open", mon: v.mon }];
      }
      return [];
    }
    default: {
      return [];
    }
  }
}

// a copy of the chat the view holds, as the messages a link sends for it,
// its parts from the one at from on, the entry before them, and what
// streams in
export function view_copy(v: View, from: number): Server[] {
  const parts = v.parts.filter(([id, n]) => id + n > from);
  const nodes: Record<string, Node> = {};
  const whole: Record<string, Entry> = {};
  const before = parts.length === 0 ? undefined : parts[0][0] - 1;
  for (const at of [...(before === undefined ? [] : [v.firsts.get(before) ?? before]), ...parts.flatMap(([id, n]) => (n === 1 ? [v.firsts.get(id) ?? id] : []))]) {
    const entry = v.whole.get(at);
    if (entry !== undefined) {
      whole[at] = entry;
    }
  }
  for (const [id, n] of parts) {
    const node = v.nodes.get(id + "+" + n);
    if (node !== undefined) {
      nodes[id + "+" + n] = node;
    }
  }
  const { busy, wait, sums, again, importing, limit, offline, queue, sent, pick, vendors, hidden, profiles, listed, timers, todo, mcp, skills, conversation, bg, pieces, thinking } = v;
  const state = { busy, wait, sums, again, importing, limit, offline, queue, sent, pick, vendors, hidden, profiles, listed, timers, todo, mcp, skills, conversation, bg, cards: [], pieces: pieces ?? [], thinking };
  return [{ $: "state", mon: v.mon, ...state }, { $: "puts", puts: v.puts }, { $: "know", nodes, whole }, { $: "view", parts, turn: v.turn }, { $: "live", live: v.live }];
}

// a copy of the wanted chat, or a page's first messages, while the view
// holds none of it: held as a link's chat is over a reconnect, so
// the link's own replaces it in place
export function view_adopt(v: View, copy: Server[]): void {
  const made = view_new(v.mon);
  copy.forEach((msg) => view_hear(made, msg));
  v.team = v.team.length === 0 ? made.team : v.team;
  if (v.shown !== "" || made.shown !== v.mon) {
    return;
  }
  for (const k of [...CHAT, "vendors", "hidden", "profiles", "listed", "thinking"] as const) {
    Object.assign(v, { [k]: made[k] });
  }
  // the same for every mon: what this page has is never older than a copy
  v.pieces ??= made.pieces;
  v.shown = v.mon;
}

export function view_act(v: View, act: Act): Client[] {
  switch (act.$) {
    case "Send": {
      const text   = act.text.trim();
      const images = act.images ?? [];
      const word   = /^\/[a-z]+(?=\s|$)/i.exec(text)?.[0];
      const goal   = word === "/goal" ? text.slice(word.length).trim() : null;
      if (text === "" && images.length === 0) {
        return view_stoppable(v) ? [{ $: "stop" }] : [];
      }
      if (word === "/halt") {
        return [{ $: "goal", text: null }];
      }
      if (goal === "") {
        v.notes.push("/goal needs one: /goal <message>.");
        return [];
      }
      if (word !== undefined && goal === null && !v.skills.some((s) => "/" + s.name === word)) {
        v.notes.push(word + " is no command or skill; nothing was sent.");
        return [];
      }
      const blob = new Blob([...images, text]);
      const say: Client = { $: "say", sizes: images.map((b) => b.size), body: () => blob };
      return goal === null ? [say] : [{ $: "goal", text: goal }, say];
    }
    case "Move": {
      const from = v.out.flatMap((p) => (p.msg.$ === "pick" ? [p.msg.to] : [])).at(-1) ?? v.pick;
      if (from === null) {
        return [];
      }
      const to = Pick.moved(Pick.of(from), act.move, v, act.to);
      if (typeof to === "string") {
        v.notes.push(to);
        return [];
      }
      return [{ $: "pick", to: Pick.sent(to) }];
    }
    case "Open": {
      v.open.set(act.id + "+" + act.n, true);
      return act.n === 1 ? [] : [{ $: "zoom", part: [act.id, act.n] }];
    }
    case "Shut": {
      v.open.set(act.id + "+" + act.n, false);
      return [];
    }
    case "Unschedule": {
      return [{ $: "unschedule", id: act.id }];
    }
    case "Conversation": {
      return [{ $: "conversation", on: act.on }];
    }
    case "McpSwitch": {
      const asked = v.out.flatMap((p) => (p.msg.$ === "mcp" && p.msg.name === act.name ? [p.msg.on] : [])).at(-1);
      const on = asked ?? v.mcp.find((p) => p.name === act.name)?.on;
      if (on === undefined) {
        const names = v.mcp.map((p) => p.name).join(", ");
        v.notes.push("No MCP server " + act.name + (names === "" ? "; none is set up." : "; one of: " + names + "."));
        return [];
      }
      return [{ $: "mcp", name: act.name, on: !on }];
    }
  }
}

export function view_body(v: View): Row[] {
  const rows = view_lines(view_rows(v, v.parts).flat());
  return backgrounded(v.busy ? running(rows, v.turn) : rows, v.bg);
}

// each tool call and its result are one line that opens in place;
// a result whose call is in a fold is one line of its own
function view_lines(rows: Row[]): Row[] {
  const paired = new Set<string>();
  const out: Row[] = [];
  for (const [k, r] of rows.entries()) {
    if (r.$ === "Box") {
      out.push({ ...r, rows: view_lines(r.rows) });
    } else if (r.$ === "Msg" && r.kind === "tool" && r.call !== null) {
      const echo = r.of === undefined ? undefined : rows.slice(k + 1).find((x) => x.$ === "Msg" && x.kind === "echo" && x.of === r.of);
      if (echo !== undefined && r.of !== undefined) {
        paired.add(r.of);
      }
      out.push({ $: "Line", id: r.id, call: r.call, echo: echo?.$ === "Msg" ? echo.text : null, rows: echo === undefined ? [r] : [r, echo] });
    } else if (r.$ === "Msg" && r.kind === "echo" && r.of !== undefined && paired.has(r.of)) {
      continue;
    } else if (r.$ === "Msg" && r.kind === "echo") {
      out.push({ $: "Line", id: r.id, call: { name: "", head: r.who === "" ? "result" : r.who, device: "", blocks: [] }, echo: r.text, rows: [r] });
    } else {
      out.push(r);
    }
  }
  return out;
}

function view_rows(v: View, parts: Part[]): Row[][] {
  const drawn = new Set<number>();
  return parts.map(([id, n]) => part_rows(v, id, n, v.turn, drawn));
}

// a busy mon looks busy: waiting for its model, writing, thinking,
// writing a tool call, waiting for its result
const WAITING: Row = { $: "Cap", text: "", wait: true };
const THINKING: Row = { $: "Mind", id: 0, body: [], secs: null, going: true };

// what streams in now: the thinking and the text being written, a tool call
// being written or waiting to run. Thinking may start with no text yet, and
// shows nothing once the model goes on without any
function live_rows(v: View): Row[] {
  const writing = v.busy && v.wait === "";
  let mind = minds_landed(v);
  return v.live.flatMap((l, k): Row[] => {
    const last = k === v.live.length - 1;
    if (l.kind === "mind") {
      return v.thinking === false || (l.text === "" && !last) ? [] : [mind_row(mind++, l.text, last ? null : took(v.thoughts.find((t) => t.live === l)), last)];
    }
    return view_lines(entry_rows(null, l.kind, l.text, [], undefined, undefined, l.of)).map((r): Row => {
      if (r.$ === "Line") {
        return { ...r, phase: l.of === undefined ? "typing" : "running" };
      }
      return r.$ === "Msg" && l.kind === "reply" && writing && last ? { ...r, writing: true } : r;
    });
  });
}

// a thought's id is how many came before it, the folded ones too
function minds_landed(v: View): number {
  return [...v.asides.values()].flat().filter((r) => r.$ === "Mind" && r.body.length > 0).length;
}

function mind_row(id: number, text: string, secs: number | null, going = false): Row {
  return { $: "Mind", id, body: Md.md_parse(text), secs, going };
}

function live_now(v: View, live: Live[]): void {
  live_set(v.live, live);
  thoughts_time(v);
}

function thoughts_time(v: View): void {
  const now = Date.now();
  v.live.forEach((l, k) => {
    if (l.kind !== "mind") {
      return;
    }
    let thought = v.thoughts.find((t) => t.live === l);
    if (thought === undefined) {
      thought = { live: l, began: now, ended: null };
      v.thoughts.push(thought);
    }
    if (k < v.live.length - 1) {
      thought.ended ??= now;
    }
  });
}

function took(thought: Thought | undefined): number | null {
  return thought === undefined ? null : Math.max(1, Math.round(((thought.ended ?? Date.now()) - thought.began) / 1000));
}

// a tool call of the turn going on with no result yet runs
function running(rows: Row[], from: number): Row[] {
  return rows.map((r) => (r.$ === "Line" && r.echo === null && r.id !== null && r.id >= from ? { ...r, phase: "running" } : r));
}

// a shell call whose command still runs in the background runs too, the
// mon busy or not
function backgrounded(rows: Row[], bg: BgJob[]): Row[] {
  if (bg.length === 0) {
    return rows;
  }
  return rows.map((r) => {
    if (r.$ === "Box") {
      return { ...r, rows: backgrounded(r.rows, bg) };
    }
    const id = r.$ === "Line" && r.call.name === "shell" && r.echo !== null ? [...r.echo.matchAll(MOVED_AS)].at(-1)?.[1] : undefined;
    return r.$ === "Line" && id !== undefined && bg.some((j) => j.device === r.call.device && j.id === id) ? { ...r, phase: "running" } : r;
  });
}

// hidden, thinking says only that it goes on, and, just ended, still does
// until what the model goes on with comes
function thinks_hidden(v: View): boolean {
  if (v.thinking !== false) {
    return false;
  }
  const last = v.parts.at(-1);
  const ended = v.live.length === 0 && v.busy && v.wait === "" && last !== undefined && v.asides.get(last[0] + last[1] - 1)?.at(-1)?.$ === "Mind";
  return ended || v.live.some((l, k) => l.kind === "mind" && (l.text !== "" || k === v.live.length - 1));
}

// the rows of the messages that wait in the tail, queued or unsent, made
// once while they wait, so each is parsed and drawn once, not at each paint
let WAITS = new Map<string, Row[]>();

export function view_tail(v: View): Row[] {
  const was = WAITS;
  WAITS = new Map();
  const waits = (kind: Kind, text: string, sent: boolean) => {
    const key = kind + "\n" + String(sent) + "\n" + text;
    const rows = WAITS.get(key) ?? was.get(key) ?? sent_rows(sent, entry_rows(null, kind, text));
    WAITS.set(key, rows);
    return rows;
  };
  const rows = [...(thinks_hidden(v) ? [THINKING] : []), ...live_rows(v)];
  const load = v.importing !== null ? [Cap(progress_show(v.importing))] : [];
  const said = !v.up ? v.out.flatMap((p) => waits("user", p.said, false)) : [];
  const kept = said.length > 0 ? [...said, Cap(UNSENT)] : [];
  const queued = v.queue.flatMap((q) => waits(q.kind, q.text, true));
  const after = [...queued, ...kept, ...load];
  if (v.limit !== null) {
    return [...rows, Cap(limit_show(v.limit)), ...after];
  }
  if (v.offline !== null) {
    return [...rows, Cap("No connection to " + v.offline + ", goes on by itself once it's back"), ...after];
  }
  if (v.wait === SUMMARIES) {
    return [...rows, ...(rows.length > 0 ? [] : [Cap(sums_show(v.sums, v.again))]), ...after];
  }
  return [...rows, ...(v.busy && v.wait !== "" ? [WAITING] : []), ...after];
}

function sums_show(sums: Sums | null, again: Again | null): string {
  const head = sums === null ? SUMS : SUMS.replace(/…$/, "") + ": " + sums.done + " of " + sums.total;
  if (again === null) {
    return head;
  }
  const why  = again.why.length > 120 ? again.why.slice(0, 120) + "…" : again.why.replace(/\.$/, "");
  return head + " · summaries: " + why + ", asking again " + again_said(again);
}

function limit_show(limit: Parked): string {
  return limit_note(limit.vendor, limit.known ? "resumes" : "tries again", limit.until);
}

export function lasted(s: number): string {
  return s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m" : Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m";
}

export function progress_show(p: Progress): string {
  const n = (k: number) => k.toLocaleString("en-US");
  const merges = p.open.reduce((x, y) => x + y, 0);
  const phase = p.open[0] > 0 ? "Summarizing messages: " + n(p.msgs - p.open[0]) + " of " + n(p.msgs) : "Merging the top of the tree: " + merges + (merges === 1 ? " merge" : " merges") + " left · about " + Math.ceil((p.total - p.done) * PACE) + " min";
  return phase + (p.why === null ? "" : " · paused");
}

// the user's Stop is for the mon's own turn: its submons go on
export function view_stoppable(v: View): boolean {
  return v.busy || v.limit !== null;
}

export function view_pick(v: View): Knob[] {
  return v.pick === null ? [] : view_knobs(v, Pick.of(v.pick));
}

function view_knobs(v: View, pick: Pick): Knob[] {
  const { effort, speed, profile } = pick;
  const levels = view_choices(pick, "effort", v);
  return [
    { text: profile ?? Pick.title(pick, v), move: "model", choices: view_models(pick, v), free: false },
    ...(levels.length === 0 ? [] : [{ text: effort ?? "default", move: "effort" as const, choices: levels, free: !Pick.levels(pick, v).told }]),
    { text: speed, move: "speed", choices: view_choices(pick, "speed", v), free: false },
  ];
}

function view_choices(pick: Pick, move: "effort" | "speed", v: View): Choice[] {
  return Pick.options(pick, move, v).map(([text, to]) => ({ text, note: null, to: text, move, here: Pick.label(to) === Pick.label(pick), vendor: null }));
}

function view_models(pick: Pick, v: View): Choice[] {
  const head = (p: Pick) => (p.profile === undefined ? p.vendor : "profiles");
  const key = (p: Pick) => p.profile ?? Pick.key(p, v);
  const offered = Pick.options(pick, "model", v).map(([, to]) => to);
  const at = offered.findIndex((to) => head(to) === head(pick));
  const all = offered.some((to) => key(to) === key(pick)) ? offered : offered.toSpliced(at < 0 ? offered.length : at, 0, pick);
  return all.map((to) => ({
    text   : to.profile ?? Pick.title(to, v),
    note   : to.profile === undefined ? Pick.note(to, v) : null,
    to     : key(to),
    move   : "model",
    here   : key(to) === key(pick),
    vendor : head(to),
  }));
}

function view_learn(v: View, pack: Pack): void {
  for (const [key, node] of Object.entries(pack.nodes ?? {})) {
    v.nodes.set(key, node);
  }
  for (const [id, entry] of Object.entries(pack.whole ?? {})) {
    view_whole(v, Number(id), entry);
  }
}

function view_whole(v: View, id: number, entry: Entry): void {
  v.whole.set(id, entry);
  for (let k = 1; k < (entry.pages ?? 1); k++) {
    v.firsts.set(id + k, id);
  }
}

function view_entry(v: View, msg: Server & { $: "entry" }): void {
  const { $, id, sent, live, ...entry } = msg;
  if (sent === true && id !== undefined) {
    v.sent = [...v.sent, id];
  }
  const last = v.parts.at(-1);
  if (id !== undefined) {
    view_whole(v, id, entry);
    for (let k = 0; k < (entry.pages ?? 1); k++) {
      v.parts.push([id + k, 1]);
    }
  } else if (last !== undefined) {
    const at = last[0] + last[1] - 1;
    v.asides.set(at, [...(v.asides.get(at) ?? []), msg.kind === "mind" ? mind_row(minds_landed(v), msg.text, thought_take(v, msg.text)) : Cap(msg.text)]);
  }
}

function thought_take(v: View, text: string): number | null {
  // how much of the text each has: one cut off, then asked again, starts as the whole one does
  const has = v.thoughts.map((t) => (text.trim().startsWith(t.live.text.trim()) ? t.live.text.trim().length : 0));
  const most = Math.max(...has);
  return most > 0 ? took(v.thoughts.splice(0, has.indexOf(most) + 1).at(-1)) : null;
}

// offline shows only once this long has gone, or a reconnect has failed
export const GRACE = 3000;
const BACKOFF = 30000;
// just after the page comes back in view, while the phone's network
// may still be coming back: a link that doesn't open in OPEN_WAIT is tried
// again, every RETRY
const WOKE = 30000;
const OPEN_WAIT = 3000;

// a link that answered is no offline one, however long the chat it sends
// takes to come; just after a wake, a phone's first tries may fail
// while its network comes back, so only the time counts then
export function view_offline(v: View): boolean {
  return v.on === "" && (Date.now() - v.down >= GRACE || (v.tries > 1 && !woken(v)));
}

// a link that drops is opened again at once, then after 1, 2, 4… s
export function link_open(v: View, link: Link): void {
  v.retry = null;
  // the link opens for the wanted chat: an open sent before is spent
  v.out = v.out.filter((p) => p.msg.$ !== "open");
  const ws   = link.open("?tab=" + v.tab + "&wire=" + WIRE + "&mon=" + v.mon);
  let heard  = Date.now();
  const tick = setInterval(() => {
    if (Date.now() - heard > PING) {
      drop();
    }
  }, PING / 2);
  // a link still opening is dropped after its wait of silence, read again
  // each time: a wake shortens it for the first tries, and a link slower
  // than that gets the long wait after
  function opening(): void {
    if (v.up || v.ws !== ws) {
      return;
    }
    const left = (woken(v) && v.tries <= 1 ? OPEN_WAIT : PING) - (Date.now() - heard);
    if (left <= 0) {
      drop();
    } else {
      slow = setTimeout(opening, left);
    }
  }
  let slow = setTimeout(opening, OPEN_WAIT);
  function shut(): void {
    ws.onmessage = null;
    ws.onclose   = null;
    clearInterval(tick);
    clearTimeout(slow);
    ws.close();
    [v.ws, v.up, v.on] = [null, false, ""];
  }
  function drop(): void {
    const up = v.up;
    shut();
    if (up) {
      v.down = Date.now();
    }
    link.lost(up);
    const wait = v.tries === 0 ? 0 : woken(v) ? RETRY : backoff(v.tries - 1, BACKOFF);
    v.tries++;
    v.retry = setTimeout(() => link_open(v, link), wait);
  }
  function flush(): void {
    for (const post of v.up && v.ws === ws ? v.out.filter((p) => p.ws !== ws) : []) {
      post.ws = ws;
      if ("body" in post.msg) {
        void upload(post, post.msg);
      } else {
        ws.send(JSON.stringify(post.msg));
      }
    }
  }
  async function upload(post: Post, msg: Extract<Post["msg"], { body: Body }>): Promise<void> {
    const { body, ...rest } = msg;
    const query = Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, String(x)]));
    const got = await link.post(query, await body());
    const out = got.ok ? got.data : got.error === null ? null : { error: got.error };
    if (out !== null) {
      link.hear({ $: "ack", id: post.msg.id, ...out });
    } else if (post.ws === ws && v.ws === ws) {
      drop();
    }
  }
  // back in view: a link not heard from since the server's last tick is
  // dead, one still opening after RETRY is hung, and one waiting to open
  // again opens now
  function wake(): void {
    v.woke = Date.now();
    if (!v.up) {
      v.down = Date.now();
      v.tries = 0;
    }
    if (v.ws === ws && Date.now() - heard > (v.up ? PING / 2 + RETRY : RETRY)) {
      v.tries = 0;
      drop();
    } else if (v.ws === ws && !v.up) {
      clearTimeout(slow);
      opening();
    } else if (v.ws === null && v.retry !== null) {
      clearTimeout(v.retry);
      v.tries = 0;
      link_open(v, link);
    }
  }
  // the server took no part in this link: its wire is not ours. An older
  // client stops, a newer one tries again slowly till the server is updated
  function refused(msg: Extract<Server, { $: "error" }>): void {
    const old = (msg.wire ?? 0) > WIRE;
    shut();
    if (!old) {
      setTimeout(() => link_open(v, link), SLOW);
    }
    const text = old ? OLDER : NEWER;
    if (v.refused?.text !== text) {
      v.refused = { text, old };
      link.hear({ $: "error", text, ...(old && msg.build !== undefined ? { build: msg.build } : {}) });
    }
  }
  // a link not yet up, opened for a chat no longer wanted, opens again for
  // the wanted one rather than be sent all of the other first
  function reopen(): void {
    if (v.ws === ws && !v.up) {
      shut();
      link_open(v, link);
    }
  }
  [v.ws, v.flush, v.wake, v.reopen] = [ws, flush, wake, reopen];
  ws.onmessage = (ev) => {
    heard = Date.now();
    if (ev.data === TICK) {
      return;
    }
    const msg = JSON.parse(String(ev.data)) as Server;
    if (msg.$ === "error" && !v.up) {
      refused(msg);
      return;
    }
    const join = msg.$ === "view" && !v.up;
    if (join) {
      v.up = true;
      v.tries = 0;
    }
    link.hear(msg);
    if (join) {
      v.refused = null;
      flush();
    }
  };
  ws.onclose = () => drop();
}

function woken(v: View): boolean {
  return Date.now() - v.woke < WOKE;
}

export function link_send(v: View, msg: Client, done = (a: Answer) => link_note(v, a), said = ""): void {
  const to = "mon" in msg ? {} : { mon: v.mon };
  v.out.push({ msg: { id: uuid(), ...msg, ...to }, ws: null, done, said });
  v.flush();
}

// a random id, as crypto.randomUUID makes one: that is only in a secure
// context, and a page on a LAN's plain http is none
export function uuid(): string {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b, k) => (k === 6 ? (b & 15) | 64 : k === 8 ? (b & 63) | 128 : b).toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function link_note(v: View, a: Answer): void {
  if (a.error !== undefined) {
    v.notes.push(a.error);
  }
}

// one message is shown as itself, never as a fold of one; two and more
// are a fold till opened, which shows its two halves
// a message split in memory shows whole, once, at the first of its pages
// shown whole (drawn: those shown so far); a fold counts messages
function part_rows(v: View, id: number, n: number, t: number, drawn: Set<number>): Row[] {
  const key   = id + "+" + n;
  const at    = n === 1 ? v.firsts.get(id) ?? id : id;
  const entry = v.whole.get(at);
  const half  = n / 2;
  if (n === 1 && entry !== undefined) {
    const after = (v.asides.get(id) ?? []).filter((r) => (r.$ === "Mind" ? v.thinking !== false && r.body.length > 0 : id >= t));
    if (drawn.has(at)) {
      return after;
    }
    drawn.add(at);
    const before = v.firsts.get(at - 1) ?? at - 1;
    return [...sent_rows(v.sent.includes(at), whole_rows(at, entry, v.whole.get(before))), ...after];
  }
  if (n === 1 || v.open.get(key) !== true) {
    const msgs = n - [...v.firsts.keys()].filter((k) => k >= id && k < id + n).length + (drawn.has(v.firsts.get(id) ?? id) ? 0 : v.firsts.has(id) ? 1 : 0);
    return msgs === 0 ? [] : sum_rows(id, n, msgs, v.nodes.get(key));
  }
  const had = drawn.size;
  const rows = [...part_rows(v, id, half, t, drawn), ...part_rows(v, id + half, half, t, drawn)];
  const msgs = drawn.size - had + folded(rows);
  return msgs === 0 ? rows : [{ $: "Box", id, n, msgs, text: GLYPH.open + " " + msgs + "x · fold", rows }];
}

const ROWS  = new WeakMap<Entry | Node, Row[]>();
const APART = new WeakMap<Entry, Row[]>();

function whole_rows(id: number | null, entry: Entry, before: Entry | undefined): Row[] {
  const of = entry_of(entry, before);
  const made = of.apart ? APART : ROWS;
  const rows = made.get(entry) ?? (entry.echo === undefined ? entry_rows(id, entry.kind, entry.text, entry.images, of, entry.from, entry.of, entry.signed_out) : pair_rows(id, entry, entry.echo));
  made.set(entry, rows);
  return rows;
}

// a call logged with its result: the one line they make (view_lines)
function pair_rows(id: number | null, entry: Entry, echo: string): Row[] {
  const call = entry_rows(id, "tool", entry.text, entry.images, undefined, entry.from, entry.of);
  const out = entry_rows(id, "echo", echo, [], { tool: entry.tool ?? "", apart: false });
  return call.map((r) => (r.$ === "Msg" && r.call !== null ? { $: "Line", id, call: r.call, echo, rows: [r, ...out] } : r));
}

// the messages in the closed folds of rows
function folded(rows: Row[]): number {
  return rows.reduce((sum, row) => sum + (row.$ === "Sum" ? row.msgs : row.$ === "Box" ? folded(row.rows) : 0), 0);
}

function sum_rows(id: number, n: number, msgs: number, node: Node = { text: WAIT, to: "" }): Row[] {
  const had = ROWS.get(node);
  const rows = had?.[0]?.$ === "Sum" && had[0].msgs === msgs ? had : [{ $: "Sum" as const, id, n, msgs, text: Md.md_flat(node.text) }];
  ROWS.set(node, rows);
  return rows;
}

// a message's rows while it is queued, each made once (Html.row_html)
const SENT = new WeakMap<Row, Row>();

function sent_rows(sent: boolean, rows: Row[]): Row[] {
  return sent ? rows.map((row) => {
    const made = SENT.get(row) ?? (row.$ === "Msg" ? { ...row, queued: true } : row);
    SENT.set(row, made);
    return made;
  }) : rows;
}

function entry_of(entry: Entry, before: Entry | undefined): Of {
  return { tool: entry.tool ?? "", apart: entry.kind === "echo" && entry.of !== undefined && before?.of !== entry.of };
}

function entry_rows(id: number | null, kind: Kind, text: string, images: string[] = [], of: Of = { tool: "", apart: false }, from?: string, pair?: string, signed_out?: Whose): Row[] {
  const call = kind === "tool" ? Call.call_parse(text) : null;
  const read = kind === "work" ? delivery_read(text) : null;
  const wake = read?.outcome === "stopped" && read.text.startsWith("by ") ? { ...read, outcome: null, text: "Stopped " + read.text } : read;
  const label = of.apart ? "↳ " + (of.tool === "" ? "" : Call.tool_name(of.tool) + " ") + "result" : "result";
  const said = wake === null ? text : wake.outcome === null ? wake.text : wake.text.charAt(0).toUpperCase() + wake.text.slice(1);
  const body = call === null ? entry_body(kind, said, label, of.tool) : [];
  const named = body.some((b) => b.$ === "File" && b.k.startsWith(label));
  const who = wake?.who ?? WHO[kind] ?? (kind === "echo" && of.apart && !named ? label : "");
  const pics = images.filter((name) => !text.includes("/" + name));
  const sent = { ...(from === undefined ? {} : { from }), ...(pair === undefined ? {} : { of: pair }), ...(wake === null ? {} : { report: report_of(wake) }), ...(signed_out === undefined ? {} : { signed_out }) };
  return call === null && body.length === 0 && pics.length === 0 ? [] : [{ $: "Msg", id, kind, who, text, body, call, images: pics, ...sent }];
}

function report_of(wake: Read): Report {
  const first = wake.text.split("\n").find((line) => line.trim() !== "") ?? "";
  const job = wake.kind === "job" ? /^([^:\n]+): (.*?)(?:, output in .*)?$/.exec(first) : null;
  const bare = wake.who.slice(wake.who.indexOf(" ") + 1);
  const name = wake.kind === null ? wake.who : wake.kind === "submon" ? bare : wake.kind + " " + bare;
  return { kind: wake.kind ?? "mon", name, outcome: job !== null && /^exit [1-9]/.test(job[2]) ? "failed" : wake.outcome, device: job?.[1] ?? "", gist: job === null ? Md.md_flat(first.replace(/^#{1,6}\s+/, "")) : job[2].replace(/ in (\d+) s$/, (_, n: string) => " in " + lasted(Number(n))) };
}

function entry_body(kind: Kind, text: string, label: string, tool: string): Md.Block[] {
  if (kind !== "echo") {
    return Md.md_parse(text, kind === "user" || kind === "work");
  }
  const name = Call.tool_name(tool);
  return name === "show" ? Md.md_shown(text, label) : Md.md_output(text, label);
}
