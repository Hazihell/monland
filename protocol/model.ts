import type { Run, SentPick, Vendor } from "../lib/pick.ts";

export type Kind = "user" | "work" | "mind" | "reply" | "tool" | "echo" | "note";

export type Img = { type: string; data: string; name?: string };

export type Say = { text: string; imgs: Img[] };

// a message with who sent it, as the prompts name them (prompts/prompt.md)
export type Said = Say & { from: string };

export type Block = { text: string; mark: boolean };

// system: the part every mon shares, which ends a cache entry; own:
// the mon's own part after it
export type Ask = Run & {
  system    : string;
  own?      : string;
  blocks    : Block[];
  imgs?     : Img[];
  searches  : number;
  server    : string;
  patient?  : boolean;
  yields?   : string;
  probe?    : boolean;
  fallback? : boolean;
  no_wait?  : boolean;
  repick?   : () => Run & { account?: string };
  used?     : (tokens: number) => void;
  window?   : (vendor: Vendor, model: string, tokens: number) => void;
  steer?    : Steer;
  limits?   : number;
  who?      : string;
  account?  : string;
  cached?   : (line: string, tokens: number) => void;
};

// the messages that come in while a call works, which it puts in its next
// request: pending says one waits, take logs and hands them over, taken keeps
// them for a fresh start of the call (a fallback, a new Claude Code)
export type Steer = { pending: () => boolean; take: () => Promise<Said[]>; taken: Say[] };

export type Parked = { until: number; known: boolean; vendor: Vendor; extra?: boolean };

// until: when it's asked again (null: once the connection is back)
export type Again = { why: string; until: number | null; limit: boolean };

// key: a held call's (MonTurn), what the memory message it makes is known
// by, so a replay after a restart doesn't log it twice; notice: said by
// Monland for the user to see, not thought by the model; Offline:
// vendor's service can't be reached (null: it can again)
export type Event =
  | { $: "Delta"; kind: Kind; text: string; fresh?: boolean }
  | { $: "Entry"; kind: Kind; text: string; of?: string; queued?: boolean; key?: string; notice?: boolean }
  | { $: "Start"; of: string }
  | { $: "Limit"; limit: Parked | null }
  | { $: "Offline"; vendor: Vendor | null }
  | { $: "Again"; again: Again | null }
  | { $: "Run"; run: SentPick; from: SentPick | null; why: string; key?: string };

// limits: how many it met in a row; extra: extra usage, not a refusal
export type Limited = { $: "limit"; until: number | null; limits: number; vendor: Vendor; extra: boolean };

// fail: the model's answer ended it; lost: cut off; down's off: any other
// call on this model would fail too; error: it broke here, or was stopped
export type Failure =
  | { $: "fail" | "lost" | "error" }
  | { $: "gone"; restarted: boolean }
  | { $: "down"; off: boolean }
  | Limited
  | { $: "signed_out"; whose: Whose };

export type End = { text: string; note?: string } & ({ ok: true } | { ok: false; failure: Failure; why?: string; acted?: boolean; long?: boolean });

export const broke = (text: string, acted?: boolean): End => ({ ok: false, text, acted, failure: { $: "error" } });

export type ModelCall = {
  wake : () => void;
  stop : () => void;
  done : Promise<End>;
};

export const AGAIN = 60e3;

// data: what a script's call of a tool gets beside its text (Scripts)
export type Out = { text: string; fail: boolean; imgs?: Img[]; data?: object };


export type Back = { id: string; out: Out };

export type Item =
  | { $: "User"; parts: Block[]; imgs: Img[] }
  | { $: "Turn"; out: unknown[]; open?: boolean; container?: string }
  | { $: "Back"; backs: Back[] };

export type Use = { id: string; name: string; input: unknown };

export type Entry = { kind: Kind; text: string; of?: string };

// open: a server tool call it made runs only with the next request (a client
// call beside it came first), so only tool results may follow it; container:
// where its code ran, for the next request of the turn to run on; used: its
// input tokens read from the cache, written to it and neither; stop's cut:
// no answer came, or only part of it
export type Step = {
  out        : unknown[];
  uses       : Use[];
  entries    : Entry[];
  stop       : "done" | "tools" | "again" | "busy" | "cut" | "limit" | "down" | "lost" | "fail";
  why        : string;
  note       : string;
  off?       : boolean;
  refusal?   : Refusal;
  until?     : number;
  limit?     : Limited;
  open?      : boolean;
  container? : string;
  used?      : { read: number; write: number | null; input: number };
};

export type Refusal = { why: string; say: string };

export type Emit = (kind: Kind, text: string, fresh?: boolean) => void;

export type VendorApi<S, E> = {
  key     : string;
  auth?   : (refused: string | undefined) => Promise<string>;
  refusal?: (res: Response, body: string) => Refusal | null;
  reset?  : (res: Response, body: string) => number | null;
  idle    : number;
  url     : string;
  headers : (key: string, ask: Ask) => Record<string, string>;
  body    : (ask: Ask, items: Item[], tools: ToolShape[], max: number) => unknown;
  start   : (ask: Ask, items: Item[]) => S;
  event   : (sent: unknown) => E;
  read    : (st: S, ev: E, on: Emit) => boolean;
  begun   : (ev: E) => boolean;
  step    : (st: S, ask: Ask) => Step;
};

export const TRIES = 8;

export const BUSY  = "the AI service is busy or unavailable right now";

export const TOO_LONG = /prompt is too long|context.length|context (limit|window)|model_context_window_exceeded|too many (input )?tokens/i;

// defer: Claude Code loads it only once the model finds it by ToolSearch
export type ToolShape = { name: string; info: string; schema: object; defer?: boolean };

export type Whose = { provider: string; account: string };

export type SignInState = { $: "in"; ends: number | null } | { $: "ended"; ended: number | null } | { $: "out" };

export type Done = { ok: true } | { ok: false; why: string };

export type Login = { url: string; code: (text: string) => Promise<Done>; cancel: () => void };

export type Plan = { name: string; accounts: () => string[]; state: (account: string) => SignInState; login: (account: string) => Promise<Login> };
