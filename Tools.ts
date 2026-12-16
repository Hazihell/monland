import * as fs from "node:fs";
import type { Block } from "./AskAI.ts";
import type { Out } from "./Agent.ts";
import * as config from "./Config.ts";
import { Owner } from "./Owner.ts";
import { Push } from "./Push.ts";
import { Limit } from "./Limit.ts";
import { INT, STR, TOOLS, spec, type Bg, type Job, type Skill, type Spec } from "./Machine.ts";
import { Mcp, NAME_MOST, type Held, type Servers } from "./Mcp.ts";
import { Memory } from "./Memory.ts";
import { Search } from "./Search.ts";
import { Holders } from "./Holders.ts";
import { REQUEST, Sessions } from "./Sessions.ts";
import { Subagents } from "./Subagents.ts";
import { PARTS } from "./Brief.ts";
import { MINUTES } from "./Setup.ts";
import * as Prompts from "./Prompts.ts";
import { Room } from "./Room.ts";
import { Team } from "./Team.ts";
import * as Timer from "./Timer.ts";
import * as Pins from "./Pins.ts";
import { STATES, Todo } from "./Todo.ts";
import { PING, type BgJob, type Slash } from "./View.ts";
import { err_why } from "./Err.ts";
import { get, list as items, rec, text_of } from "./Json.ts";
import { wake_relayed, wake_text } from "./Wake.ts";
import { HELD, Wire } from "./Wire.ts";

type Device = {
  who    : string;
  host   : string;
  terms  : Map<string, Link>;
  jobs   : Map<string, Running>;
  skills : Skill[];
  mcp    : config.McpServer[];
  why    : string;
  clash  : string;
  bg     : { term: string; jobs: Bg[] };
};

type Running = { term: string; job: Job; out: Promise<Out>; end: (out: Out) => void };

// a device's job a server before this one started for a subagent's
// call, kept till the call asks for it again: its device's job again once
// the device is back (tracked), its result out; settled: its outcome told
// unknown, its device not back in time
type Kept = { device: string; job: Job; out: Promise<Out>; end: (out: Out) => void; tracked: boolean; settled: boolean };

type Link = { send: (msg: object) => void; live: () => boolean; work: string; scratch: string | null; shell: string | null };

// who makes a call of an agent's tools: the agent itself, a script calling
// as the agent with its token (Script), or one of its subagents (Sessions)
export type By = { as: "agent" } | { as: "script"; token: string } | { as: "subagent"; id: string };

const AGENT: By = { as: "agent" };

// what became of a run timer's run: its command ended, exit 0 or not, or
// it was killed with its device
export type Ran = "ok" | "failed" | "gone";

// an agent's place at the tools: its memory, and its chat's hooks; ran: a
// job a run timer started (tag: what it started it with) ended
export type Seat = {
  mem    : Memory;
  note   : (text: string) => void;
  report : (text: string) => void;
  timed  : () => void;
  ran    : (tag: string, ran: Ran, text: string) => void;
  message: (to: string, text: string, script: string) => Promise<Out>;
  // the agents tool, for an agent whose Manage agents setting is on
  agents : { on: () => boolean; run: (args: Record<string, unknown>) => Out };
  // the settings tool, an agent's own
  settings: (args: Record<string, unknown>) => Out;
};

// what the agents share: their notes on devices and MCP servers go to the
// oldest active agent
type Hub = {
  note   : (text: string) => void;
  change : () => void;
  off    : () => string[];
};

export type Tools = {
  devices : Map<string, Device>;
  seats   : Map<string, Seat>;
  mcp     : Servers;
  held    : Map<string, Held>;
  left    : boolean;
  key     : string;
  url     : string;
  hub     : Hub;
  // the tools last left out of an agent's list for their names' length
  short   : Map<string, string>;
  kept    : Map<string, Kept>;
  // when the server started
  since   : number;
};

export const SEARCHES = 10;

const GRACE = 3 * PING;

const CHATS = new Map<string, Tools>();
let HTTP: ReturnType<typeof Bun.serve> | null = null;

const RUNNING = new Map<string, Set<AbortController>>();
const SESSION = "mcp-session-id";



const LOOK = 3000;

// the most a notification says
const NOTIFY = 1000;

// the tools a script may call as its token's agent's (Script)
const SCRIPTED = ["message", "subagent", "notify"];

const OWN: Spec[] = [
  spec("zoom", "Open the line id+n of the view into the two lines of n/2 under it; n = 1 gives the message whole, with its images. A long text comes in pages from character at, saying where to go on. With agent, a line of that agent's memory, by its name.", { id: INT, n: INT, at: INT, agent: STR }, ["id"]),
  spec("search", "Search every message in this chat for a literal, case-insensitive word or phrase (1–500 characters), however old. Returns oldest first: message id, UTC date, kind and a short matching excerpt; zoom(id, 1) opens the full message. since/until are inclusive YYYY-MM-DD dates. limit defaults to 20, at most 100. after continues after a message id. No regular expressions.", { query: STR, since: STR, until: STR, limit: INT, after: INT }, ["query"]),
  spec("date", "The date and time of message id.", { id: INT }, ["id"]),
];
const todo = (sub: boolean): Spec => spec("todo", "Your todo list, kept across turns, summaries and server restarts, and shown to the user, who may tick, add and edit items too. Keep it for work of several steps or topics, and for what the user leaves for later: add items as they come up, set the one you work on doing and each done once it is, so it always shows where things stand. " + (sub ? "Its open and doing items" : "Set an item waiting for what needs the user (an answer, a decision, an approval): it is listed for them with every agent's waiting items on one screen. Its text says what you need from them, with the full link when there is one; its note, if you want one, holds proof, options or longer context (markdown, at most 2000 characters; \"\": none), and only show gives it back. It may carry options, up to 4 short answers (one line, at most 80 characters each) the user can pick with a tap; they go once it stops waiting. Waiting is only a label and never blocks you: go on with other work. A message of the user's that links the item (/a/<your id>/todo#<id>) is about it; the item stays waiting until you set it open, doing or done once you acted on the answer. Its open, doing and waiting items") + " are put in your context as you work, outside any summary; done ones only the user sees. show: the list as it is now, the user's changes too. add: items, each with its text and, to group it by, a topic. update: items by id, only the fields given change (topic \"\": none). move: the item id to position to (1: the top). remove: items by ids. Each answers with the whole list.", {
  action : { type: "string", enum: ["show", "add", "update", "move", "remove"] },
  items  : { type: "array", items: { type: "object", properties: { id: INT, text: STR, state: { type: "string", enum: STATES.filter((s) => !sub || s !== "waiting") }, topic: STR, ...(sub ? {} : { note: STR, options: { type: "array", items: STR } }) } } },
  id     : INT,
  to     : INT,
  ids    : { type: "array", items: INT },
}, ["action"]);
// the subagent tool's setup action
const SETUP = "setup: what each new worktree of a repo runs before its first turn, so it doesn't start bare (no dependencies, no gitignored env files): repo and command set it, an empty command clears it, no command shows it, no repo lists them all. The command runs in the worktree with your shell, with TROOP_REPO (the repo's main checkout) and TROOP_WORKTREE set, for at most " + MINUTES + " minutes, after the gitignored files the repo's .worktreeinclude names are copied in; one that fails is told to the worker in its first message, with its last lines.";
const COMMAND = { type: "string", description: "Setup: a shell command, such as cp \"$TROOP_REPO\"/.env* . 2>/dev/null; bun install --frozen-lockfile" };
const UNSCHEDULE = spec("unschedule", "Cancel a schedule, by its id.", { id: STR }, ["id"]);
const ZONE = { type: "string", description: "An IANA time zone, such as Europe/Amsterdam or UTC." };
// built at each listing: the subagent tool names the models offered now,
// which Settings change while Montroop runs
const boss = (): Spec[] => [
  spec("schedule", "Schedule a message to yourself (action wake, the default): at its time it reaches you as a new message from the timer, starting \"[Timer id]\", and starts a turn as a report does, whether or not the user is online. Write the message as the task to do then, whole: by then this turn is far back in the view. Or a command (action run): at its time it runs on device as a background job of yours, with TROOP_TOKEN and TROOP_URL set so it can call `troop message`, `troop notify` and `troop subagent` as you, and wakes no one: the script decides whether to (its message is only a label). A run its device is offline for runs once the device is back; one still running when the next comes skips that one; you get one message when failures runs in a row failed, and another only after a run succeeds. Give `at` for once, or `cron` for again and again, and the time zone both are read in (the user's).", {
    action  : { type: "string", enum: ["wake", "run"] },
    message : STR,
    at      : { type: "string", description: "Once: YYYY-MM-DD HH:MM, in zone." },
    cron    : { type: "string", description: "Again and again: minute hour day month weekday, as cron, in zone (\"0 8 * * mon-fri\": weekdays at 08:00); a wake's times at least 5 minutes apart, a run's at least one." },
    zone    : ZONE,
    device  : { type: "string", description: "Run: the device its command runs on, one listed under Devices." },
    command : { type: "string", description: "Run: a shell command, run in your scratch folder there." },
    failures: { type: "integer", description: "Run: how many runs in a row fail before you're told; default 3." },
  }, ["zone"]),
  spec("schedules", "List the chat's schedules: id, when each comes next, its message or command.", {}, []),
  UNSCHEDULE,
  spec("message", "Message another agent of the team, by name. Only send useful messages: no thanks, confirmations, acknowledgements. A message that needs no answer gets none. It lands in their chat as a new message from you, starting \"[your name]\", and starts a turn there; one at work gets it right after its current tool calls. No one answers by itself: the only way to answer an agent is to call message to it, and your plain reply stays in your own chat, for the user. A subagent's message is answered with the subagent tool, never with this one.", { agent: STR, text: STR }, ["agent", "text"]),
  spec("pin", "Change the pins, listed under Pinned: add one (text, from: the id of the message it came from, until: YYYY-MM-DD for a temporary one, for: who it holds for), replace one by id (only the fields given change; for moves it), unpin some by ids, or mark some used by ids.", {
    action : { type: "string", enum: ["add", "replace", "unpin", "used"] },
    text   : STR,
    from   : INT,
    until  : { type: "string", description: "YYYY-MM-DD: the last day a temporary pin holds." },
    for    : { type: "array", items: STR, description: "Who it holds for, with their subagents: [\"all\"] for the whole team, or agents' names (\"me\": you); by default you alone." },
    id     : INT,
    ids    : { type: "array", items: INT },
  }, ["action"]),
  SUBAGENT(false),
  spec("notify", "Send the user a notification now, on every device where they turned notifications on: text, and url, what a tap opens (a page of this app, such as /a/<your id>, or a web address; by default your chat). Your replies notify them already when they're away: use this only for what they asked to be told of.", { text: STR, url: STR }, ["text"]),
  spec("resume", "Wake every call on this server waiting for an AI service's usage limit (other turns, summaries), when the user says a limit was reset early. Each asks again once; one still limited waits again.", {}, []),
];
// the subagent tool: an agent's, or (lead) a lead's, whose workers lead none
const SUBAGENT = (lead: boolean): Spec => spec("subagent", "Subagents: workers of your own, each on one task, that run on their own for as long as it takes, through server restarts, each in its own folder on this server's computer (with a repo, its own worktree), with that computer's tools of its provider (files, shell, web) and Montroop's device tools. start: tasks, started at once in one call, their names returned at once; none starts while this computer is nearly out of memory. How many is your judgment: estimate what each needs from the project and the work (builds, installs, browsers and test suites take cores and gigabytes each; reading, searching and reviewing take little), leave room for other agents and the user's own work, mind the usage limits (many at once reach them sooner), and start fewer when unsure: more can start as these finish. Each turn, start and list tell this computer's free cores and memory and what the running ones use; list and read tell what each uses now and the most it used in its run (after a while, and kept once it ends), so you learn what a kind of task costs. It asks no one, and never waits on you while it runs: what it can't settle comes in its result. You get a message \"[Subagent name] done: …\" with its last reply, its result, once its work is over" + (lead ? "" : " (a lead's, once none of its workers runs and no schedule or message of its is left)") + ", \"failed: …\" at once" + (lead ? "" : " (a lead's workers go on)") + ", or \"stopped: …\" if someone else stops it; and \"[Subagent name] says: …\" for each message it sends you while it works; " + (lead ? "each reaches you in your run, or starts your next run once this one is over, so end your run rather than wait for one, read it to check, or schedule a check. Your own result reaches your agent only once none of your workers runs and no schedule or message of yours is left." : "each starts your turn, so don't wait for one, read it to check, or schedule a check.") + " send: a message (text) to it, by name: mode steer (default: into its work now) or queue (for its next run, once this one ends); to one done or stopped it starts a new run where it left off. A task, or a message that starts a run (queued, or to one done or stopped), that starts with a skill's /name invokes that skill as the user typing it would, on a Claude or ChatGPT plan: the user's skills and its provider's own. read: its state, what it waits on, what it uses, its result and its latest lines; after (a line's number) and n for its log from there. stop: stop it at once (why: for its record; its folder stays)" + (lead ? "" : "; a lead's workers stop with it and its schedules are cancelled, its run over or not") + ". list: your subagents" + (lead ? "" : ", each lead's workers under it") + ", with what each uses, and this computer's free cores and memory. archive: remove its folder, worktree and branch once its work is merged or not wanted (force: even with commits or changes found nowhere else); a repo's gitignored paths that tools make again can be listed with `git config --add troop.rebuildable PATH` in the repo, so archiving deletes them" + (lead ? "." : "; a lead's workers are archived with it. " + SETUP), {
  action  : { type: "string", enum: ["start", "send", "read", "stop", "list", "archive", ...(lead ? [] : ["setup"])] },
  tasks   : { type: "array", items: { type: "object", properties: {
    task   : { type: "string", description: "Its whole brief: it knows only this, what the other options give it, and the pins." },
    name   : { type: "string", description: "1 to 40 lowercase letters, digits and dashes, none of " + (lead ? "your agent's" : "your") + " other subagents'; by default a new one." },
    model  : { type: "string", description: "Its model, one offered here; by default, " + (lead ? "your agent's" : "yours") + ". Set it only when the user asks for that model or vendor, since another vendor may cost more. A repo needs a Claude plan's model." },
    effort : { type: "string", description: "How hard it thinks, one of its model's own levels (" + Subagents.efforts() + "); by default, as hard as " + (lead ? "your agent" : "you") + ", or its model's default level if it has no level of that name." },
    memory : { type: "boolean", description: "Whether it starts with " + (lead ? "your agent's" : "your") + " view and can zoom, search and date " + (lead ? "its" : "your") + " memory; by default true without a repo, false with one." },
    repo   : { type: "string", description: "A git repo's folder on this server's computer (~ is the home folder): it works in its own worktree, on a new branch (branch) from base. Without, in a folder of its own." },
    base   : { type: "string", description: "The ref its worktree starts from; by default the repo's HEAD." },
    branch : { type: "string", description: "With repo and write true: its new branch's name, one the repo doesn't have yet; default troop/<name>." },
    write  : { type: "boolean", description: "false: a worktree at base on no branch, its edit tools denied, removed when its run ends: for reviews and research. Default true." },
    mcp    : { type: "boolean", description: "Whether it gets the devices' MCP tools; default true." },
    browser: { type: "boolean", description: "Whether it gets a headless browser of its own (when agent-browser is on this server's computer); default true." },
    context: { type: "array", items: { type: "string", enum: [...PARTS] }, description: "In place of memory, mcp and browser: every part of " + (lead ? "your agent's" : "your") + " context it starts with (view: " + (lead ? "its" : "your") + " view and memory tools; pins; devices: the devices and their tools; skills; mcp; browser). [] for a bare worker: only its brief, how to report, its todo list and its provider's own tools. Default: as memory, mcp and browser say, the rest all." },
    report : { type: "string", enum: ["agent", "none"], description: "none: nothing it does wakes you; read it for its result. Default agent: it reports to you." },
    ephemeral: { type: "boolean", description: "true: archived once its run is over, its folder and transcript removed, its record kept. Default false." },
    ...(lead ? {} : { subagents: { type: "boolean", description: "true: it leads workers of its own, for work that outlasts one run, such as a program of changes it hands out, checks and sees through: it gets this tool (its workers get none) and the schedule tool, for wakes of its own; its workers' ends and its schedules each reach it in its run, or start its next one. Not with ephemeral. Default false." } }),
  }, required: ["task"] } },
  name    : { type: "string", description: "The subagent's name, for send, read, stop and archive." },
  text    : STR,
  mode    : { type: "string", enum: ["steer", "queue"] },
  request : { type: "string", description: REQUEST },
  after   : INT,
  n       : INT,
  why     : STR,
  force   : { type: "boolean" },
  ...(lead ? {} : { repo: { type: "string", description: "Setup: the repo's folder (~ is the home folder)." }, command: COMMAND }),
}, ["action"]);
// what a subagent that reports to whoever started it gets beside its tools
const MESSAGE = spec("message", "Message whoever started you, now, while you work: it reaches them as \"[Subagent <your name>] says: …\", and you don't wait for an answer. Only for what they need before your result, which reaches them by itself once you're done.", { text: STR }, ["text"]);
// what a lead gets beside a subagent's tools: its subagent tool, and wakes
// of its own
const LEAD = (): Spec[] => [
  SUBAGENT(true),
  spec("schedule", "Schedule a message to yourself: at its time it reaches you as a new message from the timer, starting \"[Timer id]\", in your run if you're at work, else it starts your next run. Write the message as the task to do then, whole: by then this run is far back. Give `at` for once, or `cron` for again and again, and the time zone both are read in. Your schedules are cancelled when you're stopped or archived.", {
    message : STR,
    at      : { type: "string", description: "Once: YYYY-MM-DD HH:MM, in zone." },
    cron    : { type: "string", description: "Again and again: minute hour day month weekday, as cron, in zone (\"0 * * * *\": hourly), its times at least 5 minutes apart." },
    zone    : ZONE,
  }, ["message", "zone"]),
  spec("schedules", "List your schedules: id, when each comes next, its message.", {}, []),
  UNSCHEDULE,
];
const AGENTS = spec("agents", "Manage the team's agents: list them (archived ones too), show one's settings by name, its system prompt included, create one (name, about: one line for the chat list and the other agents, prompt: its system prompt, by default the standard one), edit one by name, yourself too (only the fields given change; the answer says what changed), archive one by name (its chat and memory stay, and Settings or restore brings it back) or restore an archived one. No agent is ever deleted here. Create, edit, archive or restore only when the user asked for that change, or agreed to what you proposed; to brief a new agent, message it after creating it.", {
  action : { type: "string", enum: ["list", "show", "create", "edit", "archive", "restore"] },
  name   : STR,
  rename : { type: "string", description: "Edit: its new name." },
  about  : STR,
  prompt : { type: "string", description: "Its whole system prompt; an edit keeps the old one in its history, which the user can revert to." },
  picture: { type: "string", description: "Edit: head-01 to head-24, or a picture show gave." },
  claude : { type: "string", description: "Edit: its Claude account, one show lists as signed in." },
  model  : { type: "string", description: "Edit: the model its chat runs on, one show lists as offered." },
  effort : { type: "string", description: "Edit: how hard its model thinks, one of the levels show lists." },
  mcp    : { type: "object", additionalProperties: { type: "boolean" }, description: "Edit: MCP servers by name, each true (on) or false (off); this switches them for every agent." },
}, ["action"]);
const SETTINGS = spec("settings", "Your own settings, the ones the user sees in your settings in the app. show: each of them, your system prompt, your worktree setups and the instructions for all mons. set: only the fields given change, each checked first, and the answer says what changed, before → after; a changed system prompt keeps the old one in your prompt history, for the user to revert to in the app. Changes apply from your next turn. Change a setting only when the user asked for that change, or agreed to what you proposed. Manage mons, your Claude account and the MCP servers are the user's to change, in the app.", {
  action   : { type: "string", enum: ["show", "set"] },
  name     : { type: "string", description: "Set: your new name." },
  about    : { type: "string", description: "Set: your one line for the chat list and the other mons." },
  picture  : { type: "string", description: "Set: a drawn look, av:shape.eyes.glasses.extra.body.detail, of the parts show lists." },
  prompt   : { type: "string", description: "Set: your whole system prompt: lasting rules only, never a one-time step or setup." },
  rules    : { type: "string", description: "Set: the instructions for all mons, one text every mon's system prompt carries, yours included; \"\" for none. The text before is kept in its history. Change it only when the user asks." },
  model    : { type: "string", description: "Set: the model your chat runs on, one show lists as offered; vendor:model for another vendor's." },
  effort   : { type: "string", description: "Set: how hard your model thinks, one of the levels show lists." },
  leader   : { type: "boolean", description: "Set: Leader mode, the newest lines of every other mon's memory in each turn." },
  lines    : { type: "integer", description: "Set: Leader mode's lines per mon." },
}, ["action"]);
const DEVICE = { device: { type: "string", description: "The name of the device to run on, one listed under Devices." } };
const KIT: Spec[] = TOOLS.map((t) => {
  const schema = t.schema as { properties: object; required: string[] };
  const info = t.info + " It runs on the device named; a relative path is in your scratch folder there, and ~ is the home folder.";
  return spec(t.name, info, { ...DEVICE, ...schema.properties }, ["device", ...schema.required]);
});
// the devices' tools that change a file
const EDITS = ["write", "edit"];
// Montroop's own tools that only read, run again after a restart cut them
const READS = [...OWN.map((t) => t.name), "schedules"];
// what a call a restart cut gets, when running it again could do twice
// what it did
const UNKNOWN: Out = { text: "The server restarted during this call, so whether it ran is unknown: check before calling it again.", fail: true };
const SKILL: Spec = spec("skill", "Load a skill listed under Skills, when a task matches its description, before you do the task, then follow it: its SKILL.md, with the folder its other files are in on that device (read or run them there with your other tools).", { ...DEVICE, name: STR }, ["device", "name"]);

// a path where it really is on this computer; as given if it isn't here
function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

export namespace Tools {

  export function serve(hub: Hub): Tools {
    const key = crypto.randomUUID();
    const url = Tools.base() + key + "/";
    const run = (device: string, job: Job, signal: AbortSignal) => Tools.job(tools, device, job, signal, crypto.randomUUID());
    const mcp = Mcp.servers((text) => hub.note(text), run, (device) => live(tools.devices.get(device)), () => hub.off());
    const tools: Tools = { devices: new Map(), seats: new Map(), mcp, held: new Map(), left: false, key, url, hub, short: new Map(), kept: new Map(), since: Date.now() };
    CHATS.set(key, tools);
    return tools;
  }

  export function base(): string {
    HTTP ??= Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: Tools.fetch });
    return "http://127.0.0.1:" + HTTP.port + "/";
  }

  export function at(tools: Tools, who: string): string {
    return tools.url + who;
  }

  // id, dir: the agent whose store the chat's media are in, and whose
  // scratch folders they are; worker: that agent's name, when one of its
  // subagents is told, who shares them
  export function devices(tools: Tools, id: string, dir: string, worker: string | null): Block {
    const work  = (d: Device) => [...d.terms.values()][0]?.work;
    const temp  = (d: Device) => [...d.terms.values()][0]?.scratch ?? work(d);
    const shell = (d: Device) => [...d.terms.values()][0]?.shell;
    const line  = ([name, d]: [string, Device]) => Prompts.prompt("device", { name, work: work(d) ?? "", scratch: temp(d) ?? "" }) + (shell(d) ? Prompts.prompt("device-shell", { shell: shell(d) ?? "" }) : "");
    const lines = Tools.opened(tools).map(line);
    const shared = worker === null ? "" : " " + Prompts.prompt("devices-shared", { agent: worker });
    return { text: Prompts.prompt("devices", { devices: lines.length === 0 ? Prompts.prompt("devices-none") : lines.join("\n"), id, media: dir + "/docs/media/", shared }) + "\n\n", mark: false };
  }

  // the devices' skills, but those for the user only and those in a folder
  // its reader's provider lists itself (own: their real paths on this computer)
  export function skills(tools: Tools, own: ReadonlySet<string>): Block {
    const listed = (s: Skill) => !s.user && !own.has(real(s.dir));
    const lines = Tools.opened(tools).flatMap(([name, d]) => d.skills.filter(listed).toSorted((a, b) => Mcp.by_name(a.name, b.name)).map((s) => "- " + name + ": " + s.name + ": " + s.description));
    return { text: lines.length === 0 ? "" : Prompts.prompt("skills") + "\n" + lines.join("\n") + "\n\n", mark: false };
  }

  // the skills a message calls by /name, the user's own too: by name, then
  // by device
  export function slashes(tools: Tools): Slash[] {
    return Tools.opened(tools).flatMap(([device, d]) => d.skills.map((s) => ({ name: s.name, description: s.description, device }))).toSorted((a, b) => Mcp.by_name(a.name, b.name));
  }

  export async function look(tools: Tools, only: string | null = null): Promise<void> {
    const live = Tools.opened(tools).filter(([name, d]) => (only === null || name === only) && [...d.terms.values()].some((t) => t.live()));
    await Promise.all(live.map(async ([name, d]) => {
      const run = start_job(tools, name, { name: "skills", input: {}, cwd: "main" }, crypto.randomUUID());
      if (typeof run === "string") {
        return;
      }
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        run.end({ text: "Late.", fail: true });
      }, LOOK);
      const out = await run.out;
      clearTimeout(timer);
      if (!late) {
        const was = JSON.stringify(d.skills);
        try {
          d.skills = out.fail ? [] : (JSON.parse(out.text) as Skill[]);
        } catch {
          d.skills = [];
        }
        if (JSON.stringify(d.skills) !== was) {
          tools.hub.change();
        }
      }
    }));
  }

  export function at_work(tools: Tools, who: string): Block {
    const jobs = [...tools.devices].flatMap(([device, d]) => d.bg.jobs.filter((j) => j.agent === who && j.session === undefined).map((j) => j.id + " (" + [device, j.command.replace(/\s+/g, " ").trim().slice(0, 60), Math.round((Date.now() - j.since) / 60e3) + " min"].join(", ") + ")"));
    const text = (jobs.length === 0 ? "" : Prompts.prompt("jobs", { jobs: jobs.join(", ") }) + "\n") + Prompts.prompt("room", { room: Room.said(Room.now(who)) }) + "\n";
    return { text: text + "\n", mark: false };
  }

  export async function fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const [, key, who, ...rest] = url.pathname.split("/");
    const prefix = url.searchParams.get("prefix") ?? "";
    const tools = CHATS.get(key);
    const caller = tools?.seats.has(who) === true;
    const msg: unknown = await req.json().catch(() => ({}));
    const [asked, method, params] = [get(msg, "id"), get(msg, "method"), get(msg, "params")];
    const id = crypto.randomUUID();
    const session = req.headers.get(SESSION) ?? "";
    const scope = [key, who, session].join("/") + "/";
    if (asked === undefined && method === "notifications/cancelled" && get(params, "requestId") !== undefined) {
      RUNNING.get(scope + JSON.stringify(get(params, "requestId")))?.forEach((c) => c.abort());
    }
    const cancel = new AbortController();
    const signal = AbortSignal.any([req.signal, cancel.signal]);
    const name = scope + JSON.stringify(asked);
    if (asked !== undefined) {
      RUNNING.set(name, (RUNNING.get(name) ?? new Set()).add(cancel));
    }
    try {
      if (tools === undefined || rest.length > 0 || !caller) {
        return new Response(null, { status: 404 });
      }
      if (req.method !== "POST") {
        return new Response(null, { status: 405 });
      }
      if (asked === undefined) {
        return new Response(null, { status: 202 });
      }
      const no = { error: { code: -32601, message: "no method " + String(method) } };
      const out = await Tools.answer(tools, who, String(method), rec(params) ? params : {}, signal, id, prefix).then(
        (result) => (result === null ? no : { result }),
        (err: unknown) => ({ error: { code: -32603, message: err_why(err) } }),
      );
      return Response.json({ jsonrpc: "2.0", id: asked, ...out });
    } finally {
      const set = RUNNING.get(name);
      if (set?.delete(cancel) && set.size === 0) {
        RUNNING.delete(name);
      }
    }
  }

  // prefix: what the caller puts before each tool's name for the model,
  // in the same NAME_MOST characters
  export async function answer(tools: Tools, who: string, method: string, params: Record<string, unknown>, signal: AbortSignal, id: string, prefix = ""): Promise<object | null> {
    switch (method) {
      case "initialize": {
        const protocolVersion = params.protocolVersion ?? "2025-06-18";
        return { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "montroop", version: "1" } };
      }
      // notes only for a caller that puts them in the model's request
      // (Agent.notes), heard only then: Claude Code drops them
      case "tools/list": {
        const got = await listing(tools, who, prefix, params.notes === true);
        got.count();
        const list = [...Tools.listed(tools, who), ...got.theirs].map(Wire.listed);
        return params.notes !== true ? { tools: list } : { tools: list, notes: got.notes };
      }
      case "tools/call": {
        const name = String(params.name);
        const args = rec(params.arguments) ? params.arguments : {};
        const has = Tools.listed(tools, who).some((t) => t.name === name);
        const mcp = has ? null : Mcp.find(Tools.held(tools, who), name);
        Mcp.used(tools.mcp);
        const no: Out = { text: "No tool " + name + ".", fail: true };
        const run = () => (has ? Tools.call(tools, who, name, args, signal, id) : mcp !== null ? Mcp.call(tools.mcp, mcp, name, args, signal) : Promise.resolve(no));
        return Wire.content(has || mcp !== null ? await run() : no);
      }
      case "ping": {
        return {};
      }
    }
    return null;
  }

  // the devices' MCP tools who's turn holds (all), those that fit a name
  // with the caller's prefix (theirs), and the notes the listing gives
  // (none if notes is false), with what counts them told (and tells those
  // left out in the chat)
  async function listing(tools: Tools, who: string, prefix: string, notes: boolean): Promise<{ all: Spec[]; theirs: Spec[]; notes: string[]; count: () => void }> {
    const all = await Mcp.list(tools.mcp, Tools.held(tools, who));
    const theirs = all.filter((t) => t.name.length <= NAME_MOST - prefix.length);
    if (!notes) {
      return { all, theirs, notes: [], count: () => {} };
    }
    const short = shortened(tools, who, all.filter((t) => !theirs.includes(t)).map((t) => t.name), prefix);
    const heard = Mcp.unheard(tools.mcp, Tools.off(tools), who);
    return { all, theirs, notes: [...heard.notes, ...short.notes], count: () => (short.count(), heard.count()) };
  }

  // the agent is told of the tools its turn leaves out for a name too long
  // with the caller's prefix, when they change: in the turn's request, and
  // in its chat once counted
  function shortened(tools: Tools, who: string, names: string[], prefix: string): { notes: string[]; count: () => void } {
    const now = names.join(", ");
    if (now === (tools.short.get(who) ?? "")) {
      return { notes: [], count: () => {} };
    }
    const note = "MCP tools left out, their names over the " + (NAME_MOST - prefix.length) + " characters this model takes (" + NAME_MOST + ", with " + prefix + " before each): " + now + ".";
    const count = () => {
      tools.short.set(who, now);
      if (now !== "") {
        tools.seats.get(who)?.note(note);
      }
    };
    return { notes: now === "" ? [] : [note], count };
  }

  // an agent gone: its seat, and what it was told
  export function unseat(tools: Tools, who: string): void {
    tools.seats.delete(who);
    tools.short.delete(who);
    Mcp.forget(tools.mcp, who);
  }

  // the same for every agent of the same settings, so one cached copy
  // serves them all; sub: the ones a subagent may be offered
  export function list(sub = false, manage = false): Spec[] {
    return sub ? [...OWN, todo(true), ...KIT, SKILL] : [...OWN, todo(false), ...boss(), SETTINGS, ...(manage ? [AGENTS] : []), ...KIT, SKILL];
  }

  export function listed(tools: Tools, who: string): Spec[] {
    return Tools.list(false, tools.seats.get(who)?.agents.on() === true);
  }

  export function off(tools: Tools): string[] {
    return tools.hub.off();
  }

  export function unplug(tools: Tools, name: string): void {
    const s = tools.mcp.all.get(name);
    if (s !== undefined) {
      Mcp.done(tools.mcp, s);
    }
  }

  // a script's call of one of its agent's tools, as the agent's own call
  // of it
  export async function scripted(tools: Tools, who: string, by: string, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Out> {
    if (!SCRIPTED.includes(name)) {
      return { text: "No tool " + name + " for a script: " + SCRIPTED.join(", ") + ".", fail: true };
    }
    const id = crypto.randomUUID();
    return await Tools.call(tools, who, name, args, signal, id, { as: "script", token: by });
  }

  export async function call(tools: Tools, who: string, name: string, args: Record<string, unknown>, signal: AbortSignal, id: string, by: By = AGENT): Promise<Out> {
    const seat = tools.seats.get(who);
    if (seat === undefined) {
      return { text: "No agent " + who + ".", fail: true };
    }
    const mem = seat.mem;
    switch (name) {
      case "zoom": {
        const other = args.agent !== undefined;
        const them = other ? Team.by_name(text_of(args.agent)) : null;
        const there = !other ? seat : them === null || them.archived !== 0 ? undefined : Tools.seat(tools, them.id);
        if (there === undefined) {
          return { text: "No agent " + text_of(args.agent) + " in the team.", fail: true };
        }
        const id = Number(args.id);
        const n = Number(args.n ?? 1);
        const at = Number(args.at ?? 0);
        const imgs = n === 1 && at === 0 ? Memory.images(there.mem, id) : [];
        return { text: Memory.zoom(there.mem, id, n, at), fail: false, imgs };
      }
      case "date": {
        return { text: Memory.date(mem, Number(args.id)), fail: false };
      }
      case "search": {
        try {
          const found = await Search.find(mem, text_of(args.query, ""), {
            since: args.since === undefined ? undefined : text_of(args.since, ""),
            until: args.until === undefined ? undefined : text_of(args.until, ""),
            limit: args.limit === undefined ? undefined : Number(args.limit),
            after: args.after === undefined ? undefined : Number(args.after),
          }, signal);
          const lines = found.hits.map((hit) => "#" + hit.id + " " + hit.date.slice(0, 10) + " " + hit.kind + ": " + hit.text);
          return { text: lines.length === 0 ? "Nothing in this chat matches." : lines.join("\n") + (found.more ? "\n(more matched: continue with after=" + found.hits.at(-1)?.id + ", or narrow the dates.)" : ""), fail: false };
        } catch (err) {
          return { text: err_why(err), fail: true };
        }
      }
      case "schedule": {
        if (by.as === "subagent") {
          return Sessions.schedule(by.id, Timer.timer_new({ message: args.message, at: args.at, cron: args.cron, zone: args.zone }, Date.now()));
        }
        const timer = Timer.timer_new(args, Date.now());
        const run = typeof timer === "string" ? undefined : timer.run;
        if (run !== undefined && !tools.devices.has(run.device)) {
          return { text: "No device " + run.device + " is known: one of " + ([...tools.devices.keys()].join(", ") || "none") + ".", fail: true };
        }
        return Tools.schedule(seat, timer);
      }
      case "pin": {
        return Pins.tool(args, who);
      }
      case "todo": {
        return by.as === "subagent" ? Todo.tool(by.id, args, true) : Todo.tool(who, args);
      }
      case "agents": {
        return seat.agents.on() ? seat.agents.run(args) : { text: "Your Manage agents setting is off.", fail: true };
      }
      case "settings": {
        return seat.settings(args);
      }
      case "schedules": {
        if (by.as === "subagent") {
          return Sessions.schedules(by.id);
        }
        const lines = mem.timers.map(Timer.timer_line);
        return { text: lines.length === 0 ? "No schedules." : lines.join("\n"), fail: false };
      }
      case "unschedule": {
        const id = String(args.id);
        if (by.as === "subagent") {
          return Sessions.unschedule(by.id, id);
        }
        return Tools.unschedule(seat, id) ? { text: "Cancelled " + id + ".", fail: false } : { text: "No schedule " + id + ".", fail: true };
      }
      case "message": {
        if (by.as === "subagent") {
          return Sessions.message(by.id, id, text_of(args.text));
        }
        return await seat.message(text_of(args.agent), text_of(args.text), by.as === "script" ? by.token : "");
      }
      case "subagent": {
        return await Subagents.tool(who, args, by);
      }
      case "notify": {
        return notify(who, text_of(args.text).trim(), text_of(args.url).trim());
      }
      case "resume": {
        const n = Limit.resume();
        const held = Holders.poke();
        const woke = "Woke " + n + " call" + (n === 1 ? "" : "s") + " waiting for a usage limit" + (held === 0 ? "" : ", and told " + held + " running subagent" + (held === 1 ? " or held turn" : "s or held turns") + " to ask again if one waits") + "; any still limited waits again.";
        return { text: n + held === 0 ? "No call was waiting for a usage limit." : woke, fail: false };
      }
      default: {
        const at = job_of(who, name, args, by);
        return Tools.job(tools, at.device, at.job, signal, id);
      }
    }
  }

  // the device and job a tool of the devices' runs as: in who's folder,
  // as the subagent's that called it, if one did
  function job_of(who: string, name: string, args: Record<string, unknown>, by: By): { device: string; job: Job } {
    if (name === "skill") {
      return { device: String(args.device), job: { name, input: { name: String(args.name) }, cwd: "main" } };
    }
    const { device, ...input } = args;
    return { device: String(device), job: { name, input, cwd: who, ...(by.as === "subagent" ? { session: by.id, ask: Sessions.asks(by.id) } : {}) } };
  }

  // Montroop's tools a subagent of who's is offered, as its options say:
  // the memory tools on who's memory, the devices' tools, the skill tool,
  // the message tool, a lead's own tools, and the devices' MCP tools as
  // last listed (write false: none that edits a file)
  export function kit(tools: Tools, who: string, as: { memory: boolean; mcp: boolean; write: boolean; devices: boolean; skills: boolean; message: boolean; lead: boolean }): Spec[] {
    const servers = !as.mcp ? [] : [...Tools.held(tools, who).values()].sort((a, b) => Mcp.by_name(a.conf.name, b.conf.name));
    const mcp = servers.flatMap((s) => Mcp.kept(s) ?? []);
    const own = Tools.list(true).filter((t) => (as.memory || !OWN.includes(t)) && (as.devices || !KIT.includes(t)) && (as.skills || t !== SKILL) && (as.write || !EDITS.includes(t.name)));
    return [...own, ...(as.message ? [MESSAGE] : []), ...(as.lead ? LEAD() : []), ...mcp.filter((t) => t.name.length <= NAME_MOST - HELD.length)];
  }

  // Montroop's tools a main turn of who's is offered in a holder (Held),
  // as the endpoint lists them (answer):
  // its own, then the devices' MCP tools (all of them: the holder leaves out
  // those too long for its caller's prefix); for each prefix a caller may
  // put before their names (none, or Claude Code's), the notes its listing
  // gives and what counts those told once the holder gave them
  export async function turn_kit(tools: Tools, who: string): Promise<{ kit: Spec[]; notes: Record<string, { notes: string[]; count: () => void }> }> {
    const [api, code] = await Promise.all(["", HELD].map((prefix) => listing(tools, who, prefix, true)));
    return { kit: [...Tools.listed(tools, who), ...api.all], notes: { "": api, [HELD]: code } };
  }

  // a call held outside the server (who: its agent; by: a subagent's, one
  // of the tools kit offers, or a main turn's (Held), one of all its
  // agent's tools). again: a server before this one started it: a device's
  // job is found again by its id (id: the call's), the tools that only read
  // run again, and the outcome of any other is unknown. Its holder outlives
  // the server, so a call soon after the server started waits a while for
  // its device to be back
  export async function held_call(tools: Tools, who: string, name: string, args: Record<string, unknown>, id: string, again: boolean, signal: AbortSignal, by: By): Promise<Out> {
    const devices = name === SKILL.name || KIT.some((t) => t.name === name);
    if (devices) {
      const { device } = job_of(who, name, args, by);
      while (!live(tools.devices.get(device)) && Date.now() - tools.since < GRACE && !signal.aborted) {
        await Bun.sleep(100);
      }
    }
    if ((by.as === "agent" ? Tools.listed(tools, who) : [...Tools.list(true), MESSAGE, ...LEAD()]).some((t) => t.name === name)) {
      return again && !devices && !READS.includes(name) ? UNKNOWN : await Tools.call(tools, who, name, args, signal, id, by);
    }
    const mcp = Mcp.find(Tools.held(tools, who), name);
    if (mcp === null) {
      return { text: "No tool " + name + ".", fail: true };
    }
    if (again) {
      return UNKNOWN;
    }
    Mcp.used(tools.mcp);
    return await Mcp.call(tools.mcp, mcp, name, args, signal);
  }

  // a call of a device's tool (by: whose), which a server before this
  // one started (id: the call's), kept till its device is back: then it's
  // the device's job again, so the device neither stops it nor runs it
  // twice; a device not back in time leaves its outcome unknown
  export function adopt(tools: Tools, who: string, name: string, args: Record<string, unknown>, id: string, by: By): void {
    if (tools.kept.has(id) || !(name === SKILL.name || KIT.some((t) => t.name === name))) {
      return;
    }
    const { device, job } = job_of(who, name, args, by);
    const { promise, resolve } = Promise.withResolvers<Out>();
    const k: Kept = { device, job, out: promise, end: resolve, tracked: false, settled: false };
    tools.kept.set(id, k);
    setTimeout(() => {
      if (!k.tracked) {
        k.settled = true;
        k.end({ text: "The device " + device + " that ran this wasn't back soon after the server restarted, so whether it ran is unknown: check before running it again.", fail: true });
      }
    }, GRACE).unref();
  }

  export function seat(tools: Tools, id: string): Seat | undefined {
    return tools.seats.get(id);
  }

  // a notification to every browser of the owner's with them on, as
  // who's; url: what a tap opens, a path of the app or a web page ("": who's
  // chat)
  function notify(who: string, text: string, url: string): Out {
    const name = Team.get(who)?.name ?? who;
    if (text === "" || text.length > NOTIFY) {
      return { text: "A notification's text has 1 to " + NOTIFY + " characters.", fail: true };
    }
    if (url !== "" && !(/^\/(?!\/)/.test(url) || /^https?:\/\/[^\s]+$/i.test(url))) {
      return { text: "url is a path of this app (/a/…) or an http(s) address.", fail: true };
    }
    Push.notify(Owner.open(), text, { title: name, url: url || "/a/" + who, tag: "notify-" + who });
    return { text: "Sent to the user's notifications.", fail: false };
  }

  export function schedule(seat: Seat, timer: Timer.Timer | string): Out {
    const mem = seat.mem;
    if (typeof timer !== "string" && mem.timers.length >= Timer.TIMERS) {
      timer = "The chat has " + Timer.TIMERS + " schedules, the most it keeps: cancel one first.";
    }
    if (typeof timer === "string") {
      return { text: timer, fail: true };
    }
    mem.timers = [...mem.timers, timer];
    Memory.save(mem);
    seat.timed();
    return { text: "Scheduled " + timer.id + ": " + Timer.timer_when(timer) + ".", fail: false };
  }

  export function unschedule(seat: Pick<Seat, "mem" | "timed">, id: string): boolean {
    const mem = seat.mem;
    const left = mem.timers.filter((t) => t.id !== id);
    if (left.length === mem.timers.length) {
      return false;
    }
    mem.timers = left;
    Memory.save(mem);
    seat.timed();
    return true;
  }

  export function device_name(tools: Tools, host: string, who: string, kept: Set<string>): { name: string; rejoined: boolean } {
    const own = [...tools.devices].find(([, d]) => d.who === who && d.host === host)?.[0];
    if (own !== undefined) {
      return { name: own, rejoined: true };
    }
    const held = (d: Device | undefined) => d !== undefined && (d.who === who || kept.has(d.who) || [...d.terms.values()].some((t) => t.live()));
    let name = host;
    for (let k = 2; held(tools.devices.get(name)); k++) {
      name = host + "-" + k;
    }
    return { name, rejoined: false };
  }

  export function attach(tools: Tools, term: string, host: string, who: string, link: Link, kept: Set<string>): string {
    const { name, rejoined } = Tools.device_name(tools, host, who, kept);
    if (!rejoined) {
      Tools.forget(tools, name);
    }
    const d: Device = tools.devices.get(name) ?? { who, host, terms: new Map(), jobs: new Map(), skills: [], mcp: [], why: "", clash: "", bg: { term: "", jobs: [] } };
    d.terms.set(term, link);
    tools.devices.set(name, d);
    for (const old of [...d.terms.keys()]) {
      if (old !== term) {
        Tools.detach(tools, old, name, "restarted");
      }
    }
    for (const [id, k] of tools.kept) {
      if (k.device === name && !k.tracked && !k.settled) {
        k.tracked = true;
        void Tools.track(d, id, term, k.job).out.then(k.end);
      }
    }
    Tools.sync(d, term, () => true);
    void Tools.look(tools, name);
    Tools.plug(tools);
    return name;
  }

  export function sync(d: Device, term: string, fresh: (id: string) => boolean): void {
    const send = d.terms.get(term)?.send ?? (() => {});
    const mine = [...d.jobs].filter(([, j]) => j.term === term);
    send({ $: "jobs", ids: mine.map(([id]) => id) });
    mine.filter(([id]) => fresh(id)).forEach(([id, j]) => send({ $: "job", id, job: j.job }));
  }

  export function detach(tools: Tools, term: string, device: string, how = "stopped"): void {
    const d = tools.devices.get(device);
    if (d === undefined || !d.terms.delete(term)) {
      return;
    }
    for (const job of d.jobs.values()) {
      if (job.term === term) {
        job.end({ text: "The device " + device + " that ran this " + how + ".", fail: true });
      }
    }
    if (d.bg.term === term) {
      Tools.jobs_gone(tools, device, d, how);
    }
    Tools.plug(tools);
  }

  // only a device that stops kills its jobs; one gone otherwise may still
  // run them, and one that comes back reports them
  export function jobs_gone(tools: Tools, device: string, d: Device, how: string): void {
    const said = how === "stopped" ? "killed, the device stopped" : "no word on it: the device " + how + " while it ran" + (how === "went away" ? "; its report follows if the device comes back" : "");
    for (const job of d.bg.jobs) {
      if (job.tag === undefined) {
        Tools.report(tools, job, ["job", device, job.id, job.since, how].join(" "), wake_text("job", job.id, device + ": " + said));
      } else if (how !== "went away") {
        tools.seats.get(job.agent)?.ran(job.tag, "gone", said);
      }
    }
    d.bg = { term: "", jobs: [] };
  }

  export function running(tools: Tools, device: string, term: string, jobs: unknown): void {
    const d = tools.devices.get(device);
    if (d !== undefined) {
      d.bg = { term, jobs: items(jobs).map((j) => ({ id: text_of(get(j, "id")), agent: text_of(get(j, "agent")), command: text_of(get(j, "command")), since: Number(get(j, "since")), ...(typeof get(j, "tag") === "string" ? { tag: String(get(j, "tag")) } : {}), ...(typeof get(j, "session") === "string" ? { session: String(get(j, "session")), ask: Number(get(j, "ask") ?? 0) } : {}) })) };
      tools.hub.change();
    }
  }

  // the run timers' jobs on the devices now, running or sent and not yet
  // told back: each one's device, agent and what it was started with
  export function tags(tools: Tools): Array<{ device: string; agent: string; tag: string }> {
    return [...tools.devices].flatMap(([device, d]) => {
      const sent = [...d.jobs.values()].flatMap((r) => (r.job.name === "run" ? [{ device, agent: r.job.cwd, tag: text_of(r.job.input.tag) }] : []));
      return [...sent, ...d.bg.jobs.flatMap((j) => (j.tag === undefined ? [] : [{ device, agent: j.agent, tag: j.tag }]))];
    });
  }

  // the sign-in of a device that has said what it runs on a link live now,
  // which stays its own across restarts as its name may not; null: none has
  export function signin(tools: Tools, device: string): string | null {
    const d = tools.devices.get(device);
    return d?.terms.get(d.bg.term)?.live() === true ? d.who : null;
  }

  // the jobs mine picks of those that run on the devices now
  export function bg(tools: Tools, mine: (job: Bg) => boolean): BgJob[] {
    return [...tools.devices].flatMap(([device, d]) => d.bg.jobs.filter(mine).map((j) => ({ device, id: j.id })));
  }

  export function detach_unless_back(tools: Tools, term: string, device: string, link: Link): void {
    if (tools.devices.get(device)?.terms.get(term) === link && !link.live()) {
      Tools.detach(tools, term, device, "went away");
    }
  }

  export function lost(tools: Tools, term: string, device: string): void {
    const link = tools.devices.get(device)?.terms.get(term);
    if (link === undefined || link.live()) {
      return;
    }
    setTimeout(() => Tools.detach_unless_back(tools, term, device, link), GRACE).unref?.();
    Tools.plug(tools);
  }

  export function forget(tools: Tools, device: string): void {
    const d = tools.devices.get(device);
    if (d === undefined) {
      return;
    }
    tools.devices.delete(device);
    d.terms.clear();
    for (const job of [...d.jobs.values()]) {
      job.end({ text: "The device " + device + " that ran this was signed out.", fail: true });
    }
    Tools.jobs_gone(tools, device, d, "was signed out");
    Tools.plug(tools);
  }

  export function servers(tools: Tools, device: string, mcp: unknown): void {
    const d = tools.devices.get(device);
    if (d === undefined) {
      return;
    }
    const notes: string[] = [];
    try {
      d.mcp = config.config_mcp(mcp, device, notes);
    } catch (err) {
      d.mcp = [];
      notes.push(err_why(err).replace(/^config: /, ""));
    }
    const why = notes.join("; ");
    if (why !== d.why) {
      d.why = why;
      if (why !== "") {
        console.error("troop: device " + device + ": " + why);
        tools.hub.note("The device " + device + "'s MCP servers: " + why + ".");
      }
    }
    Tools.plug(tools);
  }

  export function same_prefix_note(name: string, prefix: string, other: string): string {
    return "The device " + name + "'s MCP servers are left out: their tools would be named " + prefix + "_…, as the device " + other + "'s are. Rename one of the two (name in its ~/.config/montroop/device.json).";
  }

  export function plug(tools: Tools): void {
    const prefix_owner = new Map<string, string>();
    const next: config.McpServer[] = [];
    for (const [name, d] of tools.devices) {
      const prefix = config.config_mcp_prefix(name);
      const other = d.mcp.length === 0 ? undefined : prefix_owner.get(prefix);
      const clash = other === undefined ? "" : Tools.same_prefix_note(name, prefix, other);
      if (clash !== d.clash) {
        d.clash = clash;
        if (clash !== "") {
          console.error("troop: " + clash);
          tools.hub.note(clash);
        }
      }
      if (d.mcp.length > 0 && other === undefined) {
        prefix_owner.set(prefix, name);
        next.push(...d.mcp);
      }
    }
    Mcp.sync(tools.mcp, next);
    tools.hub.change();
  }

  export function left(tools: Tools): void {
    if (!tools.left && config.MCP_ENV_NOTE !== null) {
      tools.left = true;
      tools.hub.note(config.MCP_ENV_NOTE);
    }
  }

  function live(d: Device | undefined): boolean {
    return d !== undefined && [...d.terms.values()].some((t) => t.live());
  }

  // a turn of who's starts, and ends
  export function hold(tools: Tools, who: string): void {
    Tools.free(tools, who);
    tools.held.set(who, Mcp.hold(tools.mcp));
  }

  export function free(tools: Tools, who: string): void {
    const all = tools.held.get(who);
    tools.held.delete(who);
    if (all !== undefined) {
      Mcp.free(tools.mcp, all);
    }
  }

  // the servers who's turn holds, else the ones on now
  export function held(tools: Tools, who: string): Held {
    return tools.held.get(who) ?? Mcp.on(tools.mcp);
  }

  export function prune(tools: Tools, kept: Set<string>): void {
    for (const [name, d] of [...tools.devices]) {
      if (!kept.has(d.who)) {
        Tools.forget(tools, name);
      }
    }
  }

  export function opened(tools: Tools): [string, Device][] {
    return [...tools.devices].filter(([, d]) => d.terms.size > 0).sort(([a], [b]) => Mcp.by_name(a, b));
  }

  function open(tools: Tools, device: string): Device | string {
    const d = tools.devices.get(device);
    const open = Tools.opened(tools).map(([name]) => name).join(", ") || "none";
    if (d === undefined || d.terms.size === 0) {
      return "No device " + device + " is open (its Montroop device isn't running). Open: " + open + ". Only the user starts it, so don't retry or wait: end your turn, saying what is left.";
    }
    return d;
  }

  export function job(tools: Tools, device: string, job: Job, signal: AbortSignal, id: string): Promise<Out> {
    const kept = tools.kept.get(id);
    tools.kept.delete(id);
    const run = tools.devices.get(device)?.jobs.get(id) ?? kept ?? start_job(tools, device, job, id);
    if (typeof run === "string") {
      return Promise.resolve({ text: run, fail: true });
    }
    const stop = () => run.end({ text: "Stopped.", fail: true });
    signal.aborted ? stop() : signal.addEventListener("abort", stop, { once: true });
    return run.out;
  }

  function start_job(tools: Tools, device: string, job: Job, id: string): Running | string {
    const d = open(tools, device);
    if (typeof d === "string") {
      return d;
    }
    const terms = [...d.terms];
    const [term] = terms.filter(([, t]) => t.live()).at(-1) ?? terms[terms.length - 1];
    const run = Tools.track(d, id, term, job);
    Tools.sync(d, term, (x) => x === id);
    return run;
  }

  export function track(d: Device, id: string, term: string, job: Job): Running {
    const { promise, resolve } = Promise.withResolvers<Out>();
    const end = (out: Out) => {
      if (d.jobs.delete(id)) {
        Tools.sync(d, term, () => false);
        resolve(out);
      }
    };
    const run = { term, job, out: promise, end };
    d.jobs.set(id, run);
    return run;
  }

  // a job's answer from its device: a run timer's run it couldn't start
  // ends with it, as no word of its end follows
  export function done(tools: Tools, device: string, id: string, out: Out): void {
    const run = tools.devices.get(device)?.jobs.get(id);
    if (run?.job.name === "run" && out.fail) {
      tools.seats.get(run.job.cwd)?.ran(text_of(run.job.input.tag), "gone", out.text);
    }
    run?.end(out);
  }

  // a job's report goes to the subagent that started it if it can take
  // it (id: what makes it taken once), else to its agent, or, told as its
  // job, to the oldest active agent if that one is gone
  export function report(tools: Tools, job: Pick<Bg, "agent" | "session">, id: string, text: string): void {
    if (job.session !== undefined && Sessions.report(job.session, id, text)) {
      return;
    }
    const seat = tools.seats.get(job.agent);
    (seat ?? tools.seats.get(Team.first().id))?.report(seat === undefined ? wake_relayed(text, job.agent) : text);
  }

}
