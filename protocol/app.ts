import type { Done } from "../lib/import.ts";
import type { Fall, Pick, Vendor } from "../lib/pick.ts";
import type { Timer } from "../lib/timer.ts";
import type { Told } from "./hold.ts";
import type { Again, Kind, Out, Parked, SignInState, Whose } from "./model.ts";

export type Part = [number, number];

// pages: a message split in memory comes whole, under its first page's id;
// echo: a tool call's result, logged in the call's message
export type Entry = { kind: Kind; text: string; echo?: string; date?: string; images?: string[]; of?: string; tool?: string; from?: string; pages?: number; signed_out?: Whose };

export type Queued = { kind: Kind; text: string };

// of: a tool call's id, while it waits for its result
export type Live = { kind: Kind; text: string; of?: string };

// a mon as the chat list shows it: last, its last message's gist;
// works, its submons; edited: when its settings last changed while this
// server runs, so a settings page open on it reads them again; waits, its
// todo items waiting on the user
export type MonRow = { id: string; name: string; about: string; picture: string; unread: number; last: string; busy: boolean; archived: number; submons?: SubmonRow[]; edited?: number; waiting: Waiting[] };

export type Waiting = { id: number; text: string; since: number; noted: boolean; options?: string[] };

// what a submon waits on: a usage limit's reset
export type Limited = "limit" | null;

// a submon as the app lists it: task, its first run's message; model
// ("": its account's default) and effort ("": the model's), as names a
// person reads; until, the reset of the usage limit it waits on; meter,
// how full its context was at its latest request (null: none yet); last,
// its latest line, and tool, whether that is a tool call's; started and
// ended, its latest run's; at, when its record last changed; script: the
// token's name of the script that started it ("": its mon); parent: the
// id of the lead that started it ("": its mon); next, when its next
// schedule comes (null: it has none)
export type SubmonRow = {
  id: string; name: string; mon: string; lead: string; branch: string; task: string; model: string; effort: string; script: string;
  status: SubmonStatus; limited: Limited; until: number | null; meter: Meter | null; last: string; tool: boolean; started: number; ended: number | null; at: number; untold: boolean; next: number | null;
};

export type Meter = { tokens: number; window: number };

// a submon's page: its runs, the messages sent to it (heard: 1 taken
// in, 0 not yet, -1 dropped as it was stopped), its schedules, its todo
// list, its media files and a page of its log
export type SubmonDetail = SubmonRow & {
  base: string; worktree: string; archived: boolean;
  runs: Array<{ n: number; message: string; status: SubmonStatus; attempts: number; why: string; result: string; started: number; ended: number | null }>;
  messages: Array<{ id: string; text: string; mode: SubmonMode; heard: number; at: number }>;
  timers: Timer[];
  todo: TodoItem[];
  media: string[];
  log: Told[];
};

export type Progress = { done: number; total: number; why: string | null; msgs: number; open: number[] };

// Overview's lines per mon: the default, the most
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
  todo      : TodoItem[];
  mcp       : McpSwitch[];
  skills    : Slash[];
  conversation      : Conversation | null;
  bg        : BgJob[];
};

type ServerSays = {
  mon?    : string;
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

// its call's result says so (core/devices/device-tools.ts)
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
  | { $: "team"; mons: MonRow[] }
  | { $: "error"; text: string; build?: string; wire?: number }
  | ({ $: "ack"; id: string } & Answer)
  | { $: "requests"; ids: string[] }
  | { $: "request"; id: string; request: DeviceRequest };

export type Answer = { error?: string; status?: number; text?: string; going?: boolean };

// a page's change to a chat, sent on its link or posted to /api/act (its
// fields in the query): go: an import goes on or pauses; unschedule: a
// schedule goes, by its id, which is the act's too
type Act =
  | { $: "stop" }
  | { $: "goal"; text: string | null }
  | { $: "go"; on: boolean }
  | { $: "pick"; to: Pick }
  | { $: "mcp"; name: string; on: boolean }
  | { $: "conversation"; on: boolean }
  | { $: "unschedule"; id: string };

// an act posted with its body to /api/act: say: a message after its
// pictures, whose byte sizes sizes gives; import: a chat export; voice: a recording
export type Posted = { $: "say"; sizes: number[] } | { $: "import" } | { $: "voice"; type: string };

// what a page sends on its link, besides its acts: open: it shows the
// chat of mon now; zoom: it opened a part of the tree
export type Client = Act | { $: "open"; mon: string } | { $: "zoom"; part: Part };

// what a device tells the server: servers, its MCP servers' settings;
// running, its jobs; done, a job ended (tag: it was a run timer's,
// which ok says how it ended; submon: the submon that started it); out:
// what a request did
export type FromDevice =
  | { $: "servers"; mcp: unknown }
  | { $: "running"; jobs: Bg[] }
  | { $: "done"; mon: string; text: string; tag?: string; ok?: boolean; submon?: string }
  | { $: "out"; request: string; out: Out };

export const WIRE = 9;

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
// submon that made that call and for which of its tasks, none for its
// mon
export type Bg = { id: string; mon: string; command: string; since: number; tag?: string; submon?: string; task_index?: number };

// cwd: the mon whose scratch folder it runs in; session: the submon
// of that mon's that started it, whose report a job it moves to is, and
// ask: which of that submon's tasks it was for
export type DeviceRequest = { name: string; input: Record<string, unknown>; cwd: string; submon?: string; task_index?: number };

export type SubmonStatus = "running" | "done" | "failed" | "stopped";

// queue: taken in once the run at work ends; steer: into it now
export type SubmonMode = "queue" | "steer";

export const TODO_STATES = ["open", "doing", "waiting", "done"] as const;

// note: what a waiting item's text has no room for, only show gives back;
// since: when it turned waiting, while it is
export type TodoItem = { id: number; text: string; state: (typeof TODO_STATES)[number]; topic: string | null; note?: string; since?: number; options?: string[] };

export type Pin = {
  id    : number;
  text  : string;
  from  : number | null;
  until : string | null;
  for  : string[] | null;
  made  : string;
  used  : string;
};

// used: when it last signed a request in (0: never)
export type ScriptToken = { id: string; mon: string; name: string; kind: "script" | "run"; made: number; used: number };

// a token as the app lists it, with its mon's name
export type ListedToken = ScriptToken & { mon_name: string };

// a prompt a mon had, or the rules, kept when it was changed (who: the
// mon that changed it, by name; null: the owner); a mon's default one
// reads with its name now
export type PromptVersion = { id: number; at: number; who: string | null; prompt: string };

export type SignInLine = Whose & { label: string; state: SignInState };

export type SettingFrom = "env" | "file" | "default";

export type SettingRow = {
  key     : string;
  value   : string;
  def     : string;
  why     : string;
  from    : SettingFrom;
  env     : string;
  web     : boolean;
};

export type KeyRow = { name: string; env: string; from: SettingFrom; tail: string };

export type SettingsPage = { version: string; release: string; settings: SettingRow[]; keys: KeyRow[]; profiles: Record<string, string[]> | null; error: string | null; none: string | null };

// a mon as its settings read and save it
export type MonSettings = {
  id: string; name: string; about: string; picture: string; prompt: string; archived: number; made: number; unread: number; account: string;
  own: boolean; overview: boolean; overview_lines: number; manage: boolean;
};

export type MonsPage = { mons: MonSettings[]; template: string; accounts: string[] };

export type PromptHistory = { prompt: string; versions: PromptVersion[] };

// a part of a mon's memory tree as its page shows it: h, its heading; t,
// its text; k, a message's kind
export type TreeCard = { h: string; t: string; k?: string };

export type TreeMeta = { count: number; has: string[]; parts: Part[]; view: TreeCard[] };

// what the app's JSON routes answer, by route (:id, a part of its path);
// /api/tree gives its meta, or with get= the cards asked for
export type Api = {
  "/api/me"              : { ok: true };
  "/api/mons"            : MonsPage;
  "/api/mons/:id/left"   : { left: string[] };
  "/api/mons/:id/prompts": PromptHistory;
  "/api/instructions"    : PromptHistory;
  "/api/submons/:id"     : SubmonDetail;
  "/api/tree"            : TreeMeta | (TreeCard | null)[];
  "/api/imported"        : Done;
  "/api/pins"            : Pin[];
  "/api/tokens"          : ListedToken[];
  "/api/signins"         : SignInLine[];
  "/api/settings"        : SettingsPage;
  "/api/webpush"         : { key: string | null; on: boolean };
};
