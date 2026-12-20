import type { Fall, Pick, Vendor } from "../lib/pick.ts";
import type { Timer } from "../lib/timer.ts";
import type { Mode, Status } from "../Submon.ts";
import type { Item } from "../Todo.ts";
import type { Told } from "../Wire.ts";
import type { Again, Kind, Parked, Whose } from "./model.ts";

export type Part = [number, number];

// pages: a message split in memory comes whole, under its first page's id;
// echo: a tool call's result, logged in the call's message
export type Entry = { kind: Kind; text: string; echo?: string; date?: string; images?: string[]; of?: string; tool?: string; from?: string; pages?: number; signed_out?: Whose };

export type Queued = { kind: Kind; text: string };

// of: a tool call's id, while it waits for its result
export type Live = { kind: Kind; text: string; of?: string };

// an agent as the chat list shows it: last, its last message's gist;
// works, its subagents; edited: when its settings last changed while this
// server runs, so a settings page open on it reads them again; waits, its
// todo items waiting on the user
export type MonRow = { id: string; name: string; about: string; picture: string; unread: number; last: string; busy: boolean; archived: number; works?: SubmonRow[]; edited?: number; waits: Waiting[] };

export type Waiting = { id: number; text: string; since: number; noted: boolean; options?: string[] };

// what a subagent waits on: a usage limit's reset
export type Limited = "limit" | null;

// a subagent as the app lists it: task, its first run's message; model
// ("": its account's default) and effort ("": the model's), as names a
// person reads; until, the reset of the usage limit it waits on; meter,
// how full its context was at its latest request (null: none yet); last,
// its latest line, and tool, whether that is a tool call's; started and
// ended, its latest run's; at, when its record last changed; script: the
// token's name of the script that started it ("": its agent); parent: the
// id of the lead that started it ("": its agent); next, when its next
// schedule comes (null: it has none)
export type SubmonRow = {
  id: string; name: string; agent: string; parent: string; branch: string; task: string; model: string; effort: string; script: string;
  status: Status; waits: Limited; until: number | null; meter: Meter | null; last: string; tool: boolean; started: number; ended: number | null; at: number; untold: boolean; next: number | null;
};

export type Meter = { tokens: number; window: number };

// a subagent's page: its runs, the messages sent to it (heard: 1 taken
// in, 0 not yet, -1 dropped as it was stopped), its schedules, its todo
// list, its media files and a page of its log
export type SubmonDetail = SubmonRow & {
  base: string; worktree: string; archived: boolean;
  runs: Array<{ n: number; prompt: string; status: Status; attempts: number; why: string; report: string; started: number; ended: number | null }>;
  says: Array<{ id: string; text: string; mode: Mode; heard: number; at: number }>;
  timers: Timer[];
  todo: Item[];
  media: string[];
  log: Told[];
};

export type Progress = { done: number; total: number; why: string | null; msgs: number; open: number[] };

// Leader mode's lines per agent: the default, the most
export const OVERVIEW_LINES = 6;

export const OVERVIEW_LINES_MOST = 30;

export const SUMMARIES = "summaries";

export type Wait = string;

export type Sums = { done: number; total: number };

type Turning = {
  busy      : boolean;
  wait      : Wait;
  sums      : Sums | null;
  again     : Again | null;
  importing : Progress | null;
};

type ByRun = {
  limit     : Parked | null;
  queue     : Queued[];
  sent      : number[];
};

type Offered = {
  pick      : Pick | null;
  vendors   : Vendor[];
  models    : string[];
  profiles? : Record<string, Fall[]>;
};

type ChatSet = {
  timers    : Timer[];
  todo      : Item[];
  mcp       : McpSwitch[];
  skills    : Slash[];
  talk      : Conversation | null;
  bg        : BgJob[];
};

type ServerSays = {
  agent?    : string;
  thinking? : boolean;
  build?    : string;
};

export type State = Turning & ByRun & Offered & ChatSet & ServerSays;

export type Conversation = { from: number; used: number; tokens: number; window: number; model: string; guess: boolean };

export type McpSwitch = { name: string; on: boolean };

// a skill on an open device, which a message calls by /name; the first
// device by name runs it when several have one of that name
export type Slash = { name: string; description: string; device: string };

// a shell call's command that outlasted its call and still runs on its
// device, as job id
export type BgJob = { device: string; id: string };

// its call's result says so (DeviceTools.ts)
export const MOVED = "(moved to the background after ";

export type Node = { text: string; to: string };

export type Pack = { nodes?: Record<string, Node>; whole?: Record<string, Entry> };

export type Server =
  | ({ $: "know" } & Pack)
  | { $: "view"; parts: Part[]; turn: number }
  | { $: "zoom"; id: number; n: number; parts: Part[] }
  | ({ $: "entry"; id?: number; sent?: boolean } & Entry)
  | { $: "delta"; kind: Kind; text: string; fresh?: boolean }
  | { $: "live"; live: Live[] }
  | ({ $: "state"; replaced?: string } & State)
  | { $: "note"; text: string }
  | { $: "team"; agents: MonRow[] }
  | { $: "error"; text: string; build?: string; wire?: number }
  | ({ $: "ack"; id: string } & Answer)
  | { $: "jobs"; ids: string[] }
  | { $: "job"; id: string; job: DeviceRequest };

export type Answer = { error?: string; status?: number; text?: string; going?: boolean };

export const WIRE = 8;

export const PING  = 10000;

export const RETRY = 1000;

export const SLOW  = 30000;

export const TICK  = "+";

export const QUIT  = 4000;

export const ACTIVE   = "active";

export const IDLE     = "idle";

export const FRAME = 2 ** 22;

// tag: what the server started a run timer's job with, told back as it
// ends; none: a call's shell that outlasted it; session, ask: the
// subagent that made that call and for which of its tasks, none for its
// agent
export type Bg = { id: string; agent: string; command: string; since: number; tag?: string; session?: string; ask?: number };

// cwd: the agent whose scratch folder it runs in; session: the subagent
// of that agent's that started it, whose report a job it moves to is, and
// ask: which of that subagent's tasks it was for
export type DeviceRequest = { name: string; input: Record<string, unknown>; cwd: string; session?: string; ask?: number };
