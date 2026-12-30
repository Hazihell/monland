// Monland's addon library, protocol 1. Leave this file as it is and beside
// addon.json: `new` on this folder brings the newest one.

import manifest from "./addon.json";

declare const process: { stdout: { write(text: string): boolean; on(event: "error", run: () => void): void }; exit(code: number): never };
declare const console: AsyncIterable<string> & Record<"log" | "info" | "debug" | "error", (...said: unknown[]) => void>;

export type Value = string | number | boolean | null;

type Named = { key: string; label: string; info?: string };
export type Field =
  | Named & { $: "text"; def?: string }
  | Named & { $: "secret" }
  | Named & { $: "number"; def?: number }
  | Named & { $: "toggle"; def?: boolean }
  | Named & { $: "choice"; options: string[]; def?: string };

type Spot = { key: string; kind: "text" | "password" | "email" | "tel" | "number"; label: string; x: number; y: number; w: number; h: number; focused?: boolean; fill?: "username" | "current-password" | "new-password" | "one-time-code" };
export type Block =
  | { $: "text"; text: string }
  | { $: "progress"; label: string; done: number; total: number }
  | { $: "inputs"; fields: Field[] }
  | { $: "buttons"; buttons: Array<{ action: string; label: string; look?: "main" | "plain" | "danger" }> }
  | { $: "live"; width: number; height: number; takes: Array<Input["$"]>; spots?: Spot[]; run?: string; note?: string; screen?: { place: string; done: string; press?: string; part?: { n: number; x: number; y: number; w: number; h: number } } };
export type Card = { key: string; title: string; waits?: boolean; folded?: boolean; blocks: Block[] };

type On = { spot?: string; run?: string };
export type Input =
  | On & { $: "tap"; x: number; y: number }
  | { $: "drag"; at: "down" | "move" | "up"; x: number; y: number; touch?: true }
  | { $: "scroll"; x: number; y: number; dx: number; dy: number }
  | On & { $: "text"; text: string }
  | On & { $: "key"; key: string };

// null: no phone's screen is filled with it any more
export type Size = { width: number; height: number } | null;

// data in base64
export type Image = { type: "image/png" | "image/jpeg" | "image/webp"; data: string };

// say: for an app call only a press runs, what it says to the mon as the user's
// own message
export type Out = string | { text: string; fail?: boolean; say?: string; imgs?: Array<Image | { type: "image/gif"; data: string }>; exit?: number };

// a mon, or one of its submons; a Call is one too, and what is asked with it
// ends with that call
export type To = { mon: string; submon?: string; id?: string };
export type Call = To & { id: string; folders: string[]; stop: AbortSignal };

// what every part drawn in the app is given. state: what put() last gave for
// this mon or submon, null for nothing; path: what follows the page's address.
// waits: how many things wait on the user in this mon; visit: only for the page;
// open: only for a list, the path of the page that stands beside it.
// Markdown, Waits, Answers, Switch and Face are components
export type Piece = {
  monland: {
    mon: { id: string; name: string };
    call: (name: string, input?: Record<string, unknown>) => Promise<string>;
    open: (to: To) => void;
    go: (path: string, how?: { replace?: boolean; back?: boolean }) => void;
    add: (link: { path: string; label: string; name?: string; answer?: string }) => void;
    view: (picture: HTMLImageElement) => void;
    note: (text: string) => void;
    Markdown: (props: { text: string; line?: boolean }) => never;
    Waits: () => never;
    Answers: (props: { wait: string }) => never;
    Switch: () => never;
    Face: (props: { submon: string; size: number }) => never;
  };
  state: unknown;
  path: string;
  waits: number;
  submon?: string;
  visit?: { no: number; back: boolean; fresh: boolean };
  open?: string;
};

// a line in the user's "Waiting on you"
export type Wait = { key: string; text: string; mark?: string; asks?: string; since?: number; name?: string; note?: string; about?: string; needs?: string; options?: string[]; path?: string; open?: string; done?: string; answered?: string; undone?: string; check?: true; look?: { name: string; url: string } };

// what the mon works on, and by whom: at, since when it runs, or when it failed
export type Working = { key: string; text: string; mark?: string; path: string; by: Array<{ text: string; submon?: string; at: number; failed?: true }> };

// a submon about to start, or with again one that runs or ran already; given:
// your field of the submon tool, as addon.json has it; none when it was left out
export type Start = { submon: string; name: string; given?: Record<string, unknown>; again: boolean };

// key: yours, for what it is for; label: the text Monland shows for it; text:
// what the submon is told, as put()'s
export type Link = { key: string; label: string; mark?: string; text?: string };

// a run of a submon you gave a link, that started or ended; run: the n-th of its
export type Run = { submon: string; key: string; run: number; at: number; status: "running" | "done" | "failed" | "stopped"; branch?: string; result?: string; why?: string };

// runs: whether it works now
export type Mon = { id: string; name: string; archived: boolean; submons: Array<{ id: string; name: string; runs: boolean }> };

// what a mon, its submons left out, or a submon uses of the server's computer;
// name: its own, mon_name: its mon's; cpu: a fraction of the whole computer's;
// memory: in bytes; commands: those of its that took over 2 seconds
export type Use = { mon: string; submon?: string; name: string; mon_name: string; cpu: number; memory: number; commands?: Array<{ name: string; cpu: number; memory: number }> };

// a tool's, a command's or an app call's; never: each names the type of its own input, as addon.json has it
type Tool = (input: never, call: Call) => Out | Promise<Out>;

export type Does = {
  tools?: Record<string, Tool>;
  begin?: () => unknown;
  changed?: () => unknown;
  mons?: () => unknown;
  // a link for each, in their order, or no: why none of them may start
  link?: (starts: Start[], who: { mon: string; by: string | null }) => Link[] | { no: string } | Promise<Link[] | { no: string }>;
  run?: (run: Run) => unknown;
  end?: (why: "off" | "update" | "remove") => unknown;
};

export type CardDoes = {
  // press: a screen that names it opens by itself where it was pressed
  pressed?: (action: string, values: Record<string, Value>, press?: string) => unknown;
  picture?: (n: number) => Promise<Image>;
  input?: (inputs: Input[], n: number) => unknown;
  fills?: (size: Size) => unknown;
};

type Known = { settings: Record<string, Value>; saved: string[]; user: { languages: string[]; zone: string } };
type Answer = { id: string; ok: boolean; value?: string; uses?: Use[] | null; runs?: Run[]; why?: string };
type Heard =
  | Known & { $: "hello" | "settings" }
  | { $: "call"; id: string; tool: string; input: Record<string, unknown>; mon: string; submon?: string; folders: string[] }
  | { $: "cancel"; id: string }
  | { $: "act"; card: string; action: string; values: Record<string, Value>; press?: string }
  | { $: "next"; card: string }
  | { $: "input"; card: string; n: number; inputs: Input[] }
  | { $: "size"; card: string; size: Size }
  | Answer & { $: "answer" }
  | { $: "mons"; mons: Mon[] }
  | { $: "link"; id: string; mon: string; by: string | null; starts: Start[] }
  | Run & { $: "run" }
  | { $: "ping" }
  | { $: "stop"; why: "off" | "update" | "remove" };

export let settings: Known["settings"] = {};
export let saved: Known["saved"] = [];
export let user: Known["user"] = { languages: [], zone: "UTC" };
export let mons: Mon[] = [];

let up = false;

const CALLS = new Map<string, AbortController>();
const ASKED = new Map<string, (answer: Answer) => void>();
const CARDS = new Map<string, { does: CardDoes; n: number }>();

export function start(does: Does): void {
  const [told, made] = [names(manifest), Object.keys(does.tools ?? {})];
  const lacks = [...told.filter((name) => !made.includes(name)).map((name) => name + " isn't in start()'s tools"), ...made.filter((name) => !told.includes(name)).map((name) => name + " isn't in addon.json's tools, commands or app calls")];
  if (lacks.length > 0) {
    throw new Error("The tools don't match: " + lacks.join(", "));
  }
  if ("starts" in manifest && does.link === undefined) {
    throw new Error("addon.json has starts, so start() needs link");
  }
  console.log = console.info = console.debug = console.error;
  // with Monland gone, a write is an EPIPE
  process.stdout.on("error", () => {});
  void listen(does);
}

type Names = Array<{ name: string }>;

function names({ tools = [], commands = [], app }: { id: string; tools?: Names; commands?: Names; app?: { calls?: Names } }): string[] {
  return [...tools, ...commands, ...app?.calls ?? []].map((x) => x.name);
}

export async function tell(to: To, text: string): Promise<void> {
  await request({ $: "tell", mon: to.mon, submon: to.submon, text });
}

// kept until it is put again or the addon is removed: what is left out stays,
// null, [] or "" takes it away
export async function put(to: To, what: { state?: unknown; waits?: Wait[]; works?: Working[]; text?: string }): Promise<void> {
  await request({ $: "put", mon: to.mon, submon: to.submon, ...what });
}

export async function show(to: To, card: Card, does?: CardDoes): Promise<void> {
  const was = CARDS.get(card.key);
  CARDS.set(card.key, { does: does ?? was?.does ?? {}, n: was?.n ?? 0 });
  await request({ $: "card", mon: to.mon, card });
}

// why: for a phone that has it open over the chat
export async function hide(key: string, why?: string): Promise<void> {
  CARDS.delete(key);
  await request({ $: "uncard", card: key, why });
}

// throws unless the user says yes
export async function ask(to: To, what: { for: "password" | "money" | "send"; text: string; scope: string }): Promise<void> {
  await request({ $: "ask", mon: to.mon, call: to.id, ...what });
}

export async function save(name: string, value: string, guarded = true): Promise<void> {
  await request({ $: "save", name, value, guarded });
  saved = [...saved.filter((x) => x !== name), name];
}

export async function read(to: To, name: string, why: string): Promise<string> {
  return (await request({ $: "read", mon: to.mon, call: to.id, name, why })).value ?? "";
}

export async function forget(name: string): Promise<void> {
  await request({ $: "forget", name });
  saved = saved.filter((x) => x !== name);
}

// each mon and submon that has something running, in no order; null: this
// computer doesn't tell
export async function usage(): Promise<Use[] | null> {
  return (await request({ $: "usage" })).uses ?? null;
}

// where the file of a /media/ link is on this computer; null: there is none
export async function file(link: string): Promise<string | null> {
  return (await request({ $: "file", link })).value ?? null;
}

// each start and end since then of the runs of the submons you gave a link, the
// oldest first; since: in ms since 1970
export async function runs(since: number): Promise<Run[]> {
  return (await request({ $: "runs", since })).runs ?? [];
}

export function notice(text: string | null): void {
  send({ $: "notice", text });
}

// what a program it runs printed may have left the line open
function send(msg: object): void {
  process.stdout.write("\n" + JSON.stringify(msg) + "\n");
}

function request(msg: object): Promise<Answer> {
  const id = crypto.randomUUID();
  const { promise, resolve, reject } = Promise.withResolvers<Answer>();
  ASKED.set(id, (answer) => (answer.ok ? resolve(answer) : reject(new Error(answer.why))));
  send({ ...msg, id });
  return promise;
}

async function listen(does: Does): Promise<void> {
  for await (const line of console) {
    const msg: unknown = JSON.parse(line);
    heard(does, msg as Heard).catch((err: unknown) => {
      console.error(err);
      up || process.exit(1);
    });
  }
  process.exit(0);
}

async function heard(does: Does, msg: Heard): Promise<void> {
  switch (msg.$) {
    case "hello":
      ({ settings, saved, user } = msg);
      await does.begin?.();
      up = true;
      send({ $: "ready" });
      return;
    case "settings":
      ({ settings, saved, user } = msg);
      await does.changed?.();
      return;
    case "call":
      await called(does.tools ?? {}, msg);
      return;
    case "cancel":
      CALLS.get(msg.id)?.abort();
      return;
    case "act":
      await CARDS.get(msg.card)?.does.pressed?.(msg.action, msg.values, msg.press);
      return;
    case "next": {
      const card = CARDS.get(msg.card);
      if (card?.does.picture !== undefined) {
        card.n += 1;
        const n = card.n;
        send({ $: "frame", card: msg.card, n, ...await card.does.picture(n) });
      }
      return;
    }
    case "input":
      await CARDS.get(msg.card)?.does.input?.(msg.inputs, msg.n);
      return;
    case "size":
      await CARDS.get(msg.card)?.does.fills?.(msg.size);
      return;
    case "answer":
      ASKED.get(msg.id)?.(msg);
      ASKED.delete(msg.id);
      return;
    case "mons":
      ({ mons } = msg);
      await does.mons?.();
      return;
    case "link":
      await linked(does, msg);
      return;
    case "run":
      await does.run?.(msg);
      return;
    case "ping":
      send({ $: "pong" });
      return;
    case "stop":
      try {
        await does.end?.(msg.why);
      } finally {
        process.exit(0);
      }
  }
}

async function linked(does: Does, { id, mon, by, starts }: Extract<Heard, { $: "link" }>): Promise<void> {
  try {
    const out = await does.link?.(starts, { mon, by });
    send({ $: "linked", id, out: Array.isArray(out) ? { links: out } : out ?? null });
  } catch (err) {
    console.error(err);
    send({ $: "linked", id, out: null });
  }
}

async function called(tools: Record<string, Tool>, { id, tool, input, mon, submon, folders }: Extract<Heard, { $: "call" }>): Promise<void> {
  const stop = new AbortController();
  CALLS.set(id, stop);
  try {
    const out = await tools[tool](input as never, { id, mon, submon, folders, stop: stop.signal });
    send({ $: "result", id, out: typeof out === "string" ? { text: out, fail: false } : out });
  } catch (err) {
    send({ $: "result", id, out: { text: err instanceof Error ? err.message : String(err), fail: true } });
  } finally {
    CALLS.delete(id);
  }
}
