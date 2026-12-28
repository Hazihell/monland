import type { Done } from "../lib/import.ts";
import type { Listed, Offer, SentPick, Vendor } from "../lib/pick.ts";
import type { DeviceName, MonId, SubmonId, TokenId } from "../lib/ids.ts";
import type { StoredTimer } from "../lib/timer.ts";
import type { Ask, AddonId, AddonsPage, Piece, PreviewPage, Put, ShownCard, Wait as Waits } from "./addon.ts";
import type { At, By, CommandPage, Going, Opened, OutsideAsk, OutsideSaid, Ran, Reading, RunningPage } from "./command.ts";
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
// server runs, so a settings page open on it reads them again
export type MonRow = { id: MonId; name: string; about: string; picture: string; unread: number; last: string; busy: boolean; archived: number; submons?: SubmonRow[]; edited?: number; waiting: Waiting[]; going?: number };

export type Waiting = { since: number } & (
  | { $: "todo"; id: number; text: string; noted: boolean; options?: string[]; spec?: SpecStand }
  | { $: "ask"; ask: Ask }
  | { $: "card"; addon: AddonId; key: string; title: string }
  | ({ $: "put"; addon: AddonId; noted: boolean; stamp: string; to?: string } & Pick<Waits, "key" | "text" | "needs" | "options" | "done">)
);

// what a submon waits on: a usage limit's reset, or the connection to its
// AI service
export type Limited = "limit" | "offline" | null;

// a submon as the app lists it: task, its first run's message; model
// ("": its account's default) and effort ("": the model's), as names a
// person reads; until, the reset of the usage limit it waits on; meter,
// how full its context was at its latest request (null: none yet, or its
// window isn't known); last, its latest line, and tool, whether that is a
// tool call's; started and ended, its latest run's; at, when its record
// last changed; script: the token's name of the script that started it
// ("": its mon); lead: the id of the lead that started it ("": its mon);
// next, when its next schedule comes (null: it has none)
export type SubmonRow = {
  id: SubmonId; name: string; mon: MonId; lead: SubmonId | ""; branch: string; task: string; model: string; effort: string; script: string;
  status: SubmonStatus; limited: Limited; until: number | null; meter: Meter | null; last: string; tool: boolean; started: number; ended: number | null; at: number; untold: boolean; next: number | null;
};

export type Meter = { tokens: number; window: number };

// a submon's page: its runs, the messages sent to it (heard: 1 taken
// in, 0 not yet, -1 dropped as it was stopped; mode answer: one an earlier
// version kept, to a question its submon asked), its schedules, its todo
// list, its media files and a page of its log
export type SubmonDetail = SubmonRow & {
  base: string; worktree: string; archived: boolean;
  runs: SubmonRun[];
  messages: Array<{ id: string; text: string; mode: SubmonMode | "answer"; heard: -1 | 0 | 1; at: number }>;
  timers: StoredTimer[];
  todo: TodoItem[];
  puts: Put[];
  media: string[];
  log: Told[];
};

export type SubmonRun =
  { n: number; message: string; attempts: number; why: string; result: string; started: number }
  & ({ status: "running"; ended: null } | { status: Exclude<SubmonStatus, "running">; ended: number });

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
  offline   : Vendor | null;
  queue     : Queued[];
  sent      : number[];
};

type Offered = { pick: SentPick | null } & Offer;

type ChatSet = {
  timers    : StoredTimer[];
  todo      : TodoItem[];
  mcp       : McpSwitch[];
  skills    : Slash[];
  conversation      : Conversation | null;
  bg        : BgJob[];
  cards     : ShownCard[];
  pieces    : Piece[];
};

type ServerSays = {
  mon?    : string;
  thinking? : boolean;
  build?    : string;
};

export type State = Turning & ByRun & Offered & ChatSet & ServerSays;

export type Conversation = { model: string; guess: boolean; meter: Meter | null };

export type McpSwitch = { name: string; on: boolean };

// a skill on an open device, which a message calls by /name; the first
// device by name runs it when several have one of that name
export type Slash = { name: string; description: string; device: string };

// a shell call's command that outlasted its call and still runs on its
// device, as job id
export type BgJob = { device: DeviceName; id: string };

// its call's result says so (core/devices/device-tools.ts)
export const MOVED = "(moved to the background after ";

export type Node = { text: string; to: string };

export type Pack = { nodes?: Record<string, Node>; whole?: Record<string, Entry> };

export type Server =
  | ({ $: "know" } & Pack)
  | { $: "view"; parts: Part[]; turn: number }
  | { $: "zoom"; id: number; n: number; parts: Part[] }
  | ({ $: "entry"; id?: number; sent?: boolean; live?: Live[] } & Entry)
  | { $: "delta"; kind: Kind; text: string; fresh?: boolean }
  | { $: "live"; live: Live[] }
  | ({ $: "state"; replaced?: string } & State)
  | { $: "puts"; puts: Put[] }
  | { $: "note"; text: string }
  | { $: "team"; mons: MonRow[] }
  | { $: "error"; text: string; build?: string; wire?: number }
  | ({ $: "ack"; id: string } & Answer)
  | { $: "requests"; ids: string[] }
  | { $: "request"; id: string; request: DeviceRequest }
  | { $: "stop"; id: string; by: By }
  | { $: "sent"; id: string; mon: MonId }
  | { $: "keep"; days: number; gb: number; gone: MonId[] }
  | { $: "look"; id: string; open: ({ id: string } & At) | null; outside?: OutsideAsk };

export type Answer = { error?: string; status?: number; text?: string; going?: boolean };

type Act =
  | { $: "stop" }
  | { $: "goal"; text: string | null }
  | { $: "go"; on: boolean }
  | { $: "pick"; to: SentPick }
  | { $: "mcp"; name: string; on: boolean }
  | { $: "conversation"; on: boolean }
  | { $: "unschedule"; id: string };

export type Posted = { $: "say"; sizes: number[] } | { $: "import" } | { $: "voice"; type: string };

export type Client = Act | { $: "open"; mon: string } | { $: "zoom"; part: Part };

export type FromDevice =
  | { $: "servers"; mcp: unknown }
  | { $: "running"; jobs: Bg[] }
  | { $: "done" } & JobEnd
  | { $: "out"; request: string; out: Out; job?: JobEnd }
  | { $: "ran"; ran: Ran }
  | { $: "seen" } & Seen
  | { $: "spent" } & Spent;

export type Seen = { look: string; pids: string; running: Going[]; opened: Opened | null; outside?: OutsideSaid };

// a command's end as its mon hears it; tag: the run timer's that started it;
// cut: it was stopped, or its computer or its keeper ended first. In an out
// it's for a request no one waits for any more
export type JobEnd = { mon: MonId; text: string; tag?: string; ok: boolean; cut?: boolean; submon?: SubmonId };

// a command of a mon's or a submon's that ended on a device; pid: its id among
// pids (Service.PIDS); cpu: the time it and the children it waited for took,
// in µs; ms: how long it ran
export type Spent = { pids: string; pid: number; mon: MonId; submon?: SubmonId; cpu: number; ms: number };

export const WIRE = 12;

export const PING  = 10000;

export const RETRY = 1000;

export const SLOW  = 30000;

export const TICK  = "+";

export const QUIT  = 4000;

export const ACTIVE   = "active";

export const IDLE     = "idle";

export const FRAME = 2 ** 22;

// request: the one that started it; tag: what the server started a run
// timer's job with, told back as it ends; none: a call's shell that outlasted
// it; submon, task_index: the submon that made that call and for which of its
// tasks, none for its mon
export type Bg = { id: string; request: string; mon: MonId; command: string; since: number; tag?: string; submon?: SubmonId; task_index?: number };

// cwd: the mon whose scratch folder it runs in (main: none's; "": an MCP
// server's); submon: the one of that mon's that started it, whose report a
// job it moves to is, and task_index: which of its tasks it was for
export type DeviceRequest = { name: string; input: Record<string, unknown>; cwd: MonId | "main" | ""; submon?: SubmonId; task_index?: number };

export type SubmonStatus = "running" | "done" | "failed" | "stopped";

// queue: taken in once the run at work ends; steer: into it now
export type SubmonMode = "queue" | "steer";

export const TODO_STATES = ["open", "doing", "waiting", "done"] as const;

// note: what a waiting item's text has no room for, only show gives back,
// kept once it stops waiting; since: when it turned waiting
export type TodoItem =
  { id: number; text: string; topic: string | null; note?: string; files?: TodoFile[]; spec?: Spec }
  & ({ state: "waiting"; since: number; options?: string[] } | { state: Exclude<(typeof TODO_STATES)[number], "waiting"> });

export type TodoFile = { name: string; url: string };

// n: the line's own for good: one taken out leaves its number unused, one
// added gets the next
export type SpecLine = { n: number; text: string; result?: SpecResult };

export const RESULTS = ["done", "missing", "different"] as const;

export type SpecResult = { is: (typeof RESULTS)[number]; proof: string; picture?: string; at: number };

// n null: a line to add; now null: one to take out
export type LineAsk = { id: string; since: number; why: string } & ({ n: number; now: string | null } | { n: null; now: string });

// was null: a line added; now null: one taken out
export type LineChange = { at: number; n: number; was: string | null; now: string | null };

// id: names what the owner reads, so a yes is to that and nothing written
// since; past: each change since the first yes, oldest first
export type Spec = { lines: SpecLine[]; not?: string }
  & ({ $: "asked"; id: string; since: number } | { $: "approved"; at: number; asks: LineAsk[]; past: LineChange[] });

export type SpecStand = { says: string; asks: "line" | "change" | null };

export type Pin = {
  id    : number;
  text  : string;
  from  : number | null;
  until : string | null;
  for  : MonId[] | null;
  made  : string;
  used  : string;
};

// used: when it last signed a request in (0: never)
export type ScriptToken = { id: TokenId; mon: MonId; name: string; kind: "script" | "run"; made: number; used: number };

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
  from    : SettingFrom;
  web     : boolean;
};

export type KeyRow = { name: string; from: SettingFrom; tail: string };

export type SettingsPage = { version: string; release: string; settings: SettingRow[]; keys: KeyRow[]; profiles: Record<string, string[]> | null; models: ModelsPage; error: string | null; none: string | null };

export type ListedRow = Listed & { vendor: Vendor; account: string; at: number | null; error: string | null; reading: boolean };

export type ModelsPage = { lists: ListedRow[]; offer: Offer };

// a mon as its settings read and save it
export type MonSettings = {
  id: MonId; name: string; about: string; picture: string; prompt: string; archived: number; made: number; unread: number; account: string;
  own: boolean; overview: boolean; overview_lines: number; manage: boolean;
};

export type MonsPage = { mons: MonSettings[]; template: string; accounts: string[] };

export type PromptHistory = { prompt: string; versions: PromptVersion[] };

export type TreeCard = { h: string; t: string; k?: string };

export type TreeMeta = { count: number; has: string[]; parts: Part[]; view: TreeCard[] };

export type Api = {
  "/api/me"              : { ok: true };
  "/api/mons"            : MonsPage;
  "/api/mons/:id"        : Answer;
  "/api/mons/:id/left"   : { left: string[] };
  "/api/mons/:id/prompts": PromptHistory;
  "/api/mons/:id/todo"   : { todo: TodoItem[] };
  "/api/mons/:id/todo/answer": { todo: TodoItem[] };
  "/api/instructions"    : PromptHistory;
  "/api/submons/:id"     : SubmonDetail;
  "/api/submons/:id/todo": { todo: TodoItem[] };
  "/api/computer"        : Reading;
  "/api/running"         : RunningPage;
  "/api/running/:id"     : CommandPage;
  "/api/act"             : Answer;
  "/api/media"           : { name: string; url: string };
  "/api/tree"            : TreeMeta | (TreeCard | null)[];
  "/api/imported"        : Done;
  "/api/addons"          : AddonsPage;
  "/api/addons/:id/call" : { text: string; waits?: true };
  "/api/addons/:id/note" : { note: string };
  "/api/previews/:id"    : PreviewPage;
  "/api/previews/:id/call": { text: string };
  "/api/pins"            : Pin[];
  "/api/tokens"          : ListedToken[];
  "/api/signins"         : SignInLine[];
  "/api/settings"        : SettingsPage;
  "/api/models"          : ModelsPage;
  "/api/webpush"         : { key: string | null; on: boolean };
};
