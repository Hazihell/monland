import { create } from "zustand";
import { get, parse as parsed, text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { MON_ID } from "../../lib/ids.ts";
import type { StoredTimer } from "../../lib/timer.ts";
import { until } from "../../lib/wait.ts";
import * as View from "./view.ts";
import { api } from "./api.ts";
import { ACTIVE, type Answer, IDLE, type MonRow, type McpSwitch, type Progress, RETRY, type Server, type SubmonRow, type Slash, type Conversation, type Waiting, WIRE } from "../../protocol/app.ts";
import type { Piece, Put, ShownCard } from "../../protocol/addon.ts";
import type { Mood } from "./Avatar.tsx";
import { push_clear, push_keep, push_sub } from "./push.ts";

// a note goes by itself; stale stays, with a button that loads the page again
type Banner = { $: "note" | "stale"; text: string; low: boolean };

// what the screen draws: taken from the view at most once a frame, so a
// reply streaming in costs one render a frame however many pieces come;
// rows are the chat's, tail what streams in and waits after them
type Monland = {
  signed    : boolean;
  mon     : string;
  loaded    : boolean;
  // the chat held is all the link's own, not this browser's copy of it
  greeted   : boolean;
  offline   : boolean;
  team      : MonRow[];
  rows      : View.Row[];
  tail      : View.Row[];
  stoppable : boolean;
  mood      : Mood;
  timers    : StoredTimer[];
  cards     : ShownCard[];
  pieces    : Piece[];
  puts      : Put[];
  talk      : Conversation | null;
  knobs     : View.Knob[];
  mcp     : McpSwitch[];
  skills    : Slash[];
  hearing   : boolean;
  importing : Progress | null;
  banner    : Banner | null;
  faded     : number; // how many messages have left the screen
  covers    : number; // how many things lie over the app, each until it is all gone
  intro     : boolean;
  welcome   : boolean;
};

const MON = new RegExp("^/m/(" + MON_ID + ")");
const LAST  = "monland.mon";
// this browser's own: that it is signed in, the team, and each chat's last
// screens, drawn before the link is up
const SIGNED = "monland.signed";
const TEAM   = "monland.team";
const COPY   = "monland.copy.";
export const MARKS = "monland.marks.";
// the last sign-out the user asked for, which tabs asleep during it find here
export const OUT = "monland.out";
const COPY_MOST  = 2 ** 19;
const COPY_PARTS = 120;
const COPY_AFTER = 2000;
// the build a reload was made for, and how many
const BUILD = "monland.build";
const RELOADS = 2;
const INTRO = "monland.intro";
const WELCOMED = "monland.welcomed";
const OLDER = "This page is older than the server: reload it.";
const DESK = matchMedia("(hover: hover)");

const PAGE = document.documentElement.dataset;

const v = View.view_new(MON.exec(location.pathname)?.[1] ?? localStorage.getItem(LAST) ?? PAGE.first ?? "");

const LOCALE = { told: false };

// the chat on screen, counted read by the server while the window has focus
const SEEN = { mon: null as string | null, at: 0, on: false, ws: null as WebSocket | null };

export const useMonland = create<Monland>(() => ({ signed: false, mon: v.mon, loaded: false, greeted: false, offline: false, team: [], rows: [], tail: [], stoppable: false, mood: "idle", timers: [], cards: [], pieces: [], puts: [], talk: null, knobs: [], mcp: [], skills: [], hearing: false, importing: null, banner: null, faded: 0, covers: 0, intro: localStorage.getItem(INTRO) === null && !new URLSearchParams(location.search).has("skip"), welcome: false }));

let due = false;
// a piece of a reply streaming in changes only the tail: the chat's rows
// are made again when anything else comes
let rows_due = true;

export function asked(m: MonRow): boolean {
  return m.waiting.some((w) => w.$ === "ask");
}

// what the mon of the chat held does now, as its avatar shows it
function mood(): Mood {
  if (View.view_offline(v) || v.limit !== null || v.offline !== null) {
    return "sleeping";
  }
  if (v.team.some((m) => m.id === v.mon && asked(m))) {
    return "asking";
  }
  const last = v.live.at(-1);
  if (last === undefined) {
    return v.busy ? "thinking" : "idle";
  }
  return last.kind === "mind" ? "thinking" : last.kind === "reply" ? "writing" : "working";
}

// a mon's mood in a list: the held chat's is known closely, another's
// from what the team list says of it
export function mood_of(m: MonRow, s: { mon: string; loaded: boolean; mood: Mood }): Mood {
  if (m.id === s.mon && s.loaded) {
    return s.mood === "idle" && m.unread > 0 ? "done" : s.mood;
  }
  return asked(m) ? "asking" : m.busy ? "working" : m.unread > 0 ? "done" : "idle";
}

type SubmonMood = "sleeping" | "working" | "error" | "done";

export function submon_mood(w: SubmonRow): SubmonMood | null {
  return w.limited !== null ? "sleeping"
    : w.status === "running" ? "working"
    : w.status === "failed" ? "error"
    : w.status === "done" && w.untold ? "done"
    : null;
}

const SUBMON_SAID: Record<SubmonMood, [string, string]> = {
  working  : ["working", "working"],
  sleeping : ["waits to go on", "wait to go on"],
  done     : ["done", "done"],
  error    : ["failed", "failed"],
};

// the submons that matter now, in one sentence for a
// screen reader
export function submons_said(submons: SubmonRow[]): string {
  const states = submons.map(submon_mood).filter((m) => m !== null);
  const counts = [...new Set(states)].map((k) => {
    const n = states.filter((x) => x === k).length;
    return n + " " + SUBMON_SAID[k][n === 1 ? 0 : 1];
  });
  return states.length === 0 ? "" : "Its work: " + counts.join(", ");
}

export const MOODS: Record<Mood, string> = {
  idle      : "",
  thinking  : "Thinking",
  working   : "Working",
  writing   : "Writing",
  asking    : "Needs you",
  done      : "New for you",
  error     : "Stuck",
  sleeping  : "Asleep",
};

function draw(rows = true): void {
  rows_due ||= rows;
  if (due) {
    return;
  }
  due = true;
  requestAnimationFrame(paint);
}

function said(text: string, low = false): Banner {
  return { $: useMonland.getState().banner?.$ ?? "note", text, low };
}

function paint(): void {
  due = false;
  const text = v.notes.shift();
  const body = rows_due ? View.view_body(v) : useMonland.getState().rows;
  rows_due = false;
  useMonland.setState({
    mon     : v.mon,
    loaded    : v.shown === v.mon,
    greeted   : v.shown === v.mon && v.on === v.mon && v.greeted,
    offline   : View.view_offline(v),
    team      : v.team,
    rows      : body,
    tail      : View.view_tail(v),
    stoppable : View.view_stoppable(v),
    mood      : mood(),
    timers    : v.timers,
    cards     : v.cards,
    pieces    : v.pieces ?? [],
    puts      : v.puts,
    talk      : v.conversation,
    knobs     : View.view_pick(v),
    mcp     : v.mcp,
    skills    : v.skills,
    hearing   : v.out.some((p) => p.msg.$ === "voice"),
    importing : v.importing,
    banner    : text === undefined ? useMonland.getState().banner : said(text),
  });
}

function seen(): void {
  const on = SEEN.mon === v.mon && document.visibilityState === "visible" && document.hasFocus();
  const ws = v.ws;
  if (ws === null || !v.up || ws.readyState !== WebSocket.OPEN || (ws === SEEN.ws && on === SEEN.on && (!on || Date.now() - SEEN.at < View.USE_PING))) {
    return;
  }
  ws.send(on ? ACTIVE : IDLE);
  [SEEN.ws, SEEN.on, SEEN.at] = [ws, on, Date.now()];
}

function locale_until_told(): string {
  return LOCALE.told ? "" : "&" + String(new URLSearchParams({ languages: navigator.languages.join(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }));
}

function hear(msg: Server): void {
  LOCALE.told = true;
  // the server took no part in the link: a page older than it loads again
  // once nothing is lost by it, and says so meanwhile
  if (msg.$ === "error" && v.refused !== null) {
    const old = v.refused.old;
    if (old && msg.build !== undefined) {
      renew_due(msg.build);
    }
    if (!RENEW.due || !renew_free()) {
      useMonland.setState({ banner: old ? { $: "stale", text: OLDER, low: false } : { $: "note", text: msg.text, low: false } });
    }
    draw();
    return;
  }
  if (msg.$ === "view" && v.refused !== null) {
    noted();
  }
  if (msg.$ === "error") {
    v.notes.push(msg.text);
  }
  for (const out of View.view_hear(v, msg)) {
    View.link_send(v, out);
  }
  // a mon gone keeps no copy here
  if (msg.$ === "team") {
    copy_keys().filter((k) => !v.team.some((m) => k === COPY + m.id)).forEach((k) => localStorage.removeItem(k));
  }
  if (msg.$ === "state") {
    PRESSED &&= LEAVING;
    if (v.shown === v.mon) {
      localStorage.setItem(LAST, v.mon);
    }
    renew_due(msg.build);
    welcome();
  }
  seen();
  draw(msg.$ !== "delta");
  clearTimeout(COPIES.soon);
  COPIES.soon = setTimeout(copy_keep, COPY_AFTER);
}

// a link that dropped is offline only after its grace
function lost(up: boolean): void {
  draw();
  setTimeout(() => draw(), View.GRACE + 100);
  if (!up) {
    void api("/api/me").then((got) => {
      if (!got.ok && got.status === 401) {
        sign_in();
      }
    });
  }
}

// whether the server knows this browser, asked till it answers: "Can't
// reach Monland" once it has failed for the grace offline has
async function me(): Promise<boolean> {
  const from = Date.now();
  let told = false;
  const known = await until(async () => {
    const got = await api("/api/me");
    if (!got.ok && got.status !== 401) {
      if (!told && Date.now() - from >= View.GRACE) {
        told = true;
        note("Can't reach Monland. Reconnecting…");
      }
      return null;
    }
    return got;
  }, RETRY);
  if (told) {
    noted();
  }
  return known?.ok === true;
}

function copy_key(): string {
  return COPY + v.mon;
}

function copy_keys(): string[] {
  return Object.keys(localStorage).filter((k) => k.startsWith(COPY));
}

// the chat drawn before its link is up: the page's first messages, else
// this browser's copy, with the team and the addons' places it kept
function copy_draw(): void {
  const opening = parsed(document.getElementById("opening")?.textContent ?? null);
  const team = parsed(localStorage.getItem(TEAM));
  View.view_adopt(v, Array.isArray(opening) ? (opening as Server[]) : []);
  if (v.team.length === 0 && get(team, "wire") === WIRE && Array.isArray(get(team, "team"))) {
    v.team = (get(team, "team") as Array<Omit<MonRow, "waiting"> & { waiting?: Waiting[] }>).map((m) => ({ ...m, waiting: m.waiting ?? [] }));
  }
  if (get(team, "wire") === WIRE && Array.isArray(get(team, "pieces"))) {
    v.pieces ??= get(team, "pieces") as Piece[];
  }
  copy_take();
}

// the wanted chat's copy, while the view holds none of it
function copy_take(): void {
  const copy = parsed(localStorage.getItem(copy_key()));
  const msgs = get(copy, "msgs");
  if (get(copy, "wire") === WIRE && Array.isArray(msgs)) {
    View.view_adopt(v, msgs as Server[]);
  }
}

// what this page last kept under each key, but for when
const COPIES = { kept: new Map<string, string>(), soon: undefined as ReturnType<typeof setTimeout> | undefined };

// the team and the addons' places, and the chat held: its last COPY_PARTS
// (a run of tool calls is many parts and one row), fewer while they are too
// big, by as many as the copy is over
function copy_keep(): void {
  if (localStorage.getItem(SIGNED) === null) {
    return;
  }
  if (v.team.length > 0) {
    const team = JSON.stringify({ wire: WIRE, team: v.team, pieces: v.pieces });
    copy_put(TEAM, team, () => team);
  }
  const ids = v.shown === v.mon ? v.parts.map(([id]) => id) : [];
  const key = copy_key();
  for (let k = Math.max(0, ids.length - COPY_PARTS); k < ids.length;) {
    const from = ids[k];
    if (from === undefined) {
      break;
    }
    const msgs = View.view_copy(v, from);
    const said = JSON.stringify(msgs);
    if (said.length <= COPY_MOST) {
      copy_put(key, said, () => JSON.stringify({ wire: WIRE, at: Date.now(), msgs }));
      return;
    }
    k += Math.max(1, Math.ceil((ids.length - k) * (1 - COPY_MOST / said.length)));
  }
  localStorage.removeItem(key);
}

// a copy that changed, or isn't there
function copy_put(key: string, said: string, text: () => string): void {
  if (COPIES.kept.get(key) === said && localStorage.getItem(key) !== null) {
    return;
  }
  if (storage_put(key, text())) {
    COPIES.kept.set(key, said);
  }
}

// whether it is kept; full storage makes room: the other chats' copies go,
// the oldest first
export function storage_put(key: string, text: string): boolean {
  let olds: string[] | null = null;
  for (;;) {
    try {
      localStorage.setItem(key, text);
      return true;
    } catch {
      olds ??= copy_keys().filter((k) => k !== key).map((k) => ({ k, at: Number(get(parsed(localStorage.getItem(k)), "at") ?? 0) })).sort((a, b) => a.at - b.at).map(({ k }) => k);
      const old = olds.shift();
      if (old === undefined) {
        return false;
      }
      localStorage.removeItem(old);
    }
  }
}

// signing out: its link ends before the answer comes
let LEAVING = false;
// Sign out was pressed: its answer may be lost after the server did it
let PRESSED = false;

const STAYS = ["monland.look", "monland.notify", INTRO];

// nothing of the session stays there
export function clear(storage: Storage): void {
  Object.keys(storage).filter((k) => k.startsWith("monland.") && !STAYS.includes(k)).forEach((k) => storage.removeItem(k));
}

// only for a sign-out the user pressed, never for a session that ended by
// itself: its other tabs, those asleep too, follow the mark
function forget(): void {
  [localStorage, sessionStorage].forEach(clear);
  // short, so it fits where a draft was in a full browser
  storage_put(OUT, Date.now().toString(36));
}

function sign_in(): void {
  if (LEAVING) {
    return;
  }
  if (PRESSED) {
    forget();
  }
  [SIGNED, TEAM, ...Object.keys(localStorage).filter((k) => k.startsWith(COPY) || k.startsWith(MARKS))].forEach((k) => localStorage.removeItem(k));
  location.replace("/auth?to=" + encodeURIComponent(location.pathname + location.search + location.hash));
}

// a page older than the server's build loads again, by itself, when that
// loses nothing: HOLDS names what would be lost
const RENEW = { due: "", going: false };
const HOLDS = new Set<string>();

// what must not be cut short by a reload (an upload, a recording, a place
// kept far up a chat, a save on its way), held and let go by who has it
export function holds(what: string, on: boolean): void {
  if (on) {
    HOLDS.add(what);
  } else if (HOLDS.delete(what)) {
    void renew();
  }
}

// a build is tried RELOADS times in a tab: one that still isn't the
// server's after them is a page some cache keeps, and says so instead
function renew_due(build: string | undefined): void {
  const [was, n] = (sessionStorage.getItem(BUILD) ?? "").split(" ");
  const fresh = build === undefined || PAGE.build === undefined || build === PAGE.build;
  RENEW.due = fresh || (was === build && Number(n) >= RELOADS) ? "" : build;
  void renew();
}

function renew_free(): boolean {
  const el = document.activeElement;
  const typing = document.visibilityState === "visible" && el !== null && el.matches("input, textarea, select");
  return HOLDS.size === 0 && v.out.length === 0 && !typing && document.querySelector("dialog[open], [role=dialog]:not([data-slot=toast]), [role=alertdialog]") === null;
}

async function renew(): Promise<void> {
  if (RENEW.due === "" || RENEW.going || !renew_free()) {
    return;
  }
  RENEW.going = true;
  const [was, n] = (sessionStorage.getItem(BUILD) ?? "").split(" ");
  const tries = was === RENEW.due ? Number(n) : 0;
  const store = isSecureContext && "caches" in window ? window.caches : null;
  const keys = (await store?.keys().catch(() => [])) ?? [];
  await Promise.all(store === null ? [] : keys.filter((k) => k.startsWith("monland-shell")).map((k) => store.delete(k)));
  if (tries > 0) {
    await fetch("/", { cache: "reload" }).catch(() => null);
  }
  RENEW.going = false;
  if (RENEW.due === "" || !renew_free()) {
    return;
  }
  copy_keep();
  sessionStorage.setItem(BUILD, RENEW.due + " " + (tries + 1));
  location.reload();
}

// the importer, offered once on a computer to a chat that has only its
// opening message, after the intro
function welcome(): void {
  if (localStorage.getItem(WELCOMED) === null && !useMonland.getState().intro && DESK.matches && v.pick !== null && v.shown === v.mon && v.parts.length === View.OPENING && v.importing === null) {
    localStorage.setItem(WELCOMED, "1");
    useMonland.setState({ welcome: true });
  }
}

export function welcomed(): void {
  useMonland.setState({ welcome: false });
}

// the intro played, or was skipped: once per browser
export function intro_end(): void {
  localStorage.setItem(INTRO, "1");
  useMonland.setState({ intro: false });
  welcome();
}

// go: the screen a notification's tap asks for
export async function boot(go: (url: string) => void): Promise<void> {
  // a page of the server's has its build; one of a dev run keeps no worker
  const sw = PAGE.build === undefined ? undefined : (navigator.serviceWorker as ServiceWorkerContainer | undefined);
  sw?.register("/sw.js").catch(() => {});
  sw?.addEventListener("message", (ev: MessageEvent) => {
    const url: unknown = get(ev.data, "go");
    if (typeof url === "string" && url.startsWith("/")) {
      go(url);
    }
  });
  sw?.startMessages();
  // signed in as the page or this browser knows, else as /api/me says
  if (PAGE.signed === "out" || (PAGE.signed === undefined && localStorage.getItem(SIGNED) === null && !(await me()))) {
    sign_in();
    return;
  }
  localStorage.setItem(SIGNED, "1");
  copy_draw();
  useMonland.setState({ signed: true });
  draw();
  void push_keep();
  push_clear();
  [v.down, v.woke] = [Date.now(), Date.now()];
  View.link_open(v, {
    open : (query) => new WebSocket(location.origin.replace(/^http/, "ws") + "/ws" + query + locale_until_told()),
    post : (query, body) => api("/api/act", { query, init: { method: "POST", body: body as BodyInit } }),
    hear,
    lost,
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      v.wake();
      void push_keep();
      push_clear();
    } else {
      copy_keep();
      void renew();
    }
    seen();
  });
  window.addEventListener("focus", () => {
    seen();
    push_clear();
  });
  window.addEventListener("blur", seen);
  window.addEventListener("pageshow", () => v.wake());
  window.addEventListener("online", () => v.wake());
  (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener("change", () => v.wake());
  // a phone freezes a page in the background, its links dead: the server
  // hears it leave now, and it comes back at once
  document.addEventListener("freeze", () => v.ws?.close());
  document.addEventListener("resume", () => v.wake());
  window.addEventListener("pagehide", copy_keep);
  // a field left is no longer typed in: a reload that waited for it goes
  document.addEventListener("focusout", () => setTimeout(() => void renew()));
  setInterval(seen, View.USE_PING);
}

// the chat the screen shows now, null for none (the mon list); read
// false holds a mon for one of its pages (what runs, its memory)
// without its chat on screen
export function show(mon: string | null, read = true): void {
  SEEN.mon = read ? mon : null;
  for (const out of mon === null ? [] : View.view_switch(v, mon)) {
    View.link_send(v, out);
  }
  if (mon !== null) {
    copy_take();
  }
  seen();
  // at once: the chat page would take a store still on the chat before for
  // the server's pick of another
  rows_due = true;
  paint();
}

export function waits_changed(mon: string, to: (w: Waiting) => Waiting): void {
  v.team = v.team.map((m) => (m.id === mon ? { ...m, waiting: m.waiting.map(to) } : m));
  draw(false);
}

// whether anything of it went. mon: whose chat it is for, the one shown if
// not given; failed: a message the server refused, for the box to take back
export function act(a: View.Act, { mon = v.mon, failed }: { mon?: string; failed?: () => unknown } = {}): boolean {
  const said = a.$ === "Send" && mon === v.mon ? a.text.trim() : "";
  const back = (answer: Answer) => {
    if (answer.error !== undefined) {
      note(answer.error);
      failed?.();
    }
  };
  const outs = View.view_act(v, a);
  for (const out of outs) {
    View.link_send(v, out, a.$ === "Send" ? back : undefined, said, mon);
  }
  draw();
  return outs.length > 0;
}

// what was said in a recording, as the server heard it
export function voice(audio: Blob): Promise<Answer> {
  return new Promise((done) => {
    View.link_send(v, { $: "voice", type: audio.type, body: () => audio }, done);
    draw();
  });
}

// past chats, read in this browser, into a mon's memory
export function import_send(mon: string, body: () => Promise<Blob>): Promise<Answer> {
  return new Promise((done) => {
    View.link_send(v, { $: "import", body, mon }, done);
    draw();
  });
}

// an import paused goes on, one going pauses
export function import_flow(): void {
  View.link_send(v, { $: "go", on: Boolean(v.importing?.why) }, (out) => out.error !== undefined && note(out.error));
}

export async function sign_out(): Promise<void> {
  LEAVING = true;
  PRESSED = true;
  const got = await post("/api/logout", {});
  if (got.ok !== true) {
    LEAVING = false;
    note(text_of(got.error));
    PRESSED = !(await api("/api/me")).ok;
    return;
  }
  forget();
  await push_sub().then((sub) => sub?.unsubscribe()).catch(() => {});
  location.assign("/");
}

export function wake(): void {
  v.wake();
}

// low: at the foot of the screen, for what is about a thing at its top
export function note(text: string, low = false): void {
  useMonland.setState({ banner: said(text, low) });
}

export function noted(): void {
  useMonland.setState({ banner: null });
}

export function faded(): void {
  useMonland.setState((s) => ({ faded: s.faded + 1 }));
}
