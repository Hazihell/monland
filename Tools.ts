import * as fs from "node:fs";
import { z } from "zod";
import type { Block, Out, Spec } from "./protocol/model.ts";
import * as config from "./Config.ts";
import { Owner } from "./Owner.ts";
import { Push } from "./Push.ts";
import { Limit } from "./Limit.ts";
import { type Bg, type BgJob, type DeviceRequest, PING, type Slash } from "./protocol/app.ts";
import { DeviceTools, type Skill } from "./DeviceTools.ts";
import { Mcp, NAME_MOST, type Lease, type Servers } from "./Mcp.ts";
import type { Memory } from "./Memory.ts";
import { Holders } from "./Holders.ts";
import * as Prompts from "./Prompts.ts";
import { Capacity } from "./Capacity.ts";
import { Team } from "./Team.ts";
import { err_why } from "./lib/err.ts";
import { input_parse } from "./lib/input.ts";
import { get, list as items, text_of } from "./lib/json.ts";
import { delivery_relayed, delivery_text } from "./lib/delivery.ts";
import { MCP_PREFIX } from "./Wire.ts";

type Device = {
  who    : string;
  host   : string;
  links  : Map<string, Link>;
  requests   : Map<string, Running>;
  skills : Skill[];
  mcp    : config.McpServer[];
  why    : string;
  clash  : string;
  bg     : { link_id: string; jobs: Bg[] };
};

type Running = { link_id: string; request: DeviceRequest; out: Promise<Out>; end: (out: Out) => void };

// a device's request a server before this one started for a submon's
// call, kept till the call asks for it again: its device's request again once
// the device is back (tracked), its result out; settled: its outcome told
// unknown, its device not back in time
type Kept = { device: string; request: DeviceRequest; out: Promise<Out>; end: (out: Out) => void; tracked: boolean; settled: boolean };

type Link = { send: (msg: object) => void; live: () => boolean; work: string; scratch: string | null; shell: string | null };

// who makes a call of a mon's tools: the mon itself, a script calling
// as the mon with its token (Script), or one of its submons (Submons)
export type By = { as: "mon" } | { as: "script"; token: string } | { as: "submon"; id: string };

const MON: By = { as: "mon" };

// what a caller is offered a tool for beyond who it is: a submon's options
// (the memory tools, the devices', their skills, the ones that change a
// file, a message to its mon, a lead's own) or a mon's Manage mons setting
type Need = "memory" | "devices" | "skills" | "write" | "message" | "lead" | "manage";

// a mon's, beside manage
const MINE: Need[] = ["memory", "devices", "skills", "write"];

// a call of a tool: whose (who: its mon, mon: its seat), by whom, its id
type Call<W extends By["as"] = By["as"]> = { tools: Tools; who: string; mon: MonTools; by: By & { as: W }; signal: AbortSignal; id: string };

// one of the tools: its input checked against the schema the model is
// shown before it runs, here (run) or as a request on a device; reads: it
// only reads, so a call a restart cut runs again
export type ToolDef<S extends z.ZodObject = z.ZodObject, W extends By["as"] = By["as"]> = {
  name   : string;
  info   : string;
  input  : S;
  who    : W[];
  needs? : Need[];
  reads? : boolean;
} & ({ run(args: z.infer<S>, call: Call<W>): Out | Promise<Out> } | { device(args: z.infer<S>, call: Pick<Call<W>, "tools" | "who" | "by">): { device: string; request: DeviceRequest } });

export function tool_def<S extends z.ZodObject, W extends By["as"]>(def: ToolDef<S, W>): ToolDef<S, W> {
  return def;
}

// what became of a run timer's run: its command ended, exit 0 or not, or
// it was killed with its device
export type Ran = "ok" | "failed" | "gone";

// a mon's place at the tools: its memory, and its chat's hooks; ran: a
// job a run timer started (tag: what it started it with) ended; manages:
// its Manage mons setting is on
export type MonTools = {
  mem     : Memory;
  note    : (text: string) => void;
  report  : (text: string) => void;
  timed   : () => void;
  ran     : (tag: string, ran: Ran, text: string) => void;
  manages : () => boolean;
};

// what the mons share: their notes on devices and MCP servers go to the
// oldest active mon; a submon's jobs: the task it is on (asks), and its
// report of one taken, if it can take it
type Hub = {
  note   : (text: string) => void;
  change : () => void;
  off    : () => string[];
  asks   : (submon: string) => number;
  taken  : (submon: string, key: string, text: string) => boolean;
};

export type Tools = {
  devices : Map<string, Device>;
  mons   : Map<string, MonTools>;
  mcp     : Servers;
  leases    : Map<string, Lease>;
  left    : boolean;
  hub     : Hub;
  // the tools last left out of a mon's list for their names' length
  short   : Map<string, string>;
  kept    : Map<string, Kept>;
  // when the server started
  since   : number;
  // each caller's tools by name, in the order they are listed
  defs    : Map<By["as"], Map<string, ToolDef>>;
};

export const SEARCHES = 10;

const GRACE = 3 * PING;

const LOOK = 3000;

// the most a notification says
const NOTIFY = 1000;

const DEVICE = z.string().describe("The name of the device to run on, one listed under Devices.");
// the devices' tools that change a file
const EDITS = ["write", "edit"];
const DEVICES: ToolDef[] = DeviceTools.TOOLS.map((t) => tool_def({
  name   : t.name,
  info   : t.info + " It runs on the device named; a relative path is in your scratch folder there, and ~ is the home folder.",
  input  : z.object({ device: DEVICE, ...t.input.shape }),
  who    : ["mon", "submon"],
  needs  : EDITS.includes(t.name) ? ["devices", "write"] : ["devices"],
  device : ({ device, ...input }, call) => ({ device, request: { name: t.name, input, cwd: call.who, ...(call.by.as === "submon" ? { submon: call.by.id, task_index: call.tools.hub.asks(call.by.id) } : {}) } }),
}));
const SKILL = tool_def({
  name   : "skill",
  info   : "Load a skill listed under Skills, when a task matches its description, before you do the task, then follow it: its SKILL.md, with the folder its other files are in on that device (read or run them there with your other tools).",
  input  : z.object({ device: DEVICE, name: z.string() }),
  who    : ["mon", "submon"],
  needs  : ["skills"],
  device : (args) => ({ device: args.device, request: { name: "skill", input: { name: args.name }, cwd: "main" } }),
});
export const DEVICE_TOOLS = [...DEVICES, SKILL];

export const NOTIFY_TOOL = tool_def({
  name : "notify",
  info : "Send the user a notification now, on every device where they turned notifications on: text, and url, what a tap opens (a page of this app, such as /m/<your id>, or a web address; by default your chat). Your replies notify them already when they're away: use this only for what they asked to be told of.",
  input: z.object({ text: z.string(), url: z.string().optional() }),
  who  : ["mon", "script"],
  run  : (args, call) => notify(call.who, args.text.trim(), (args.url ?? "").trim()),
});

export const LIMITS_TOOL = tool_def({
  name : "limits_reset",
  info : "Wake every call on this server waiting for an AI service's usage limit (other turns, summaries), when the user says a limit was reset early. Each asks again once; one still limited waits again.",
  input: z.object({}),
  who  : ["mon"],
  run  : () => {
    const n = Limit.resume();
    const held = Holders.poke();
    const woke = "Woke " + n + " call" + (n === 1 ? "" : "s") + " waiting for a usage limit" + (held === 0 ? "" : ", and told " + held + " running submon" + (held === 1 ? " or held turn" : "s or held turns") + " to ask again if one waits") + "; any still limited waits again.";
    return { text: n + held === 0 ? "No call was waiting for a usage limit." : woke, fail: false };
  },
});

// what a call a restart cut gets, when running it again could do twice
// what it did
const UNKNOWN: Out = { text: "The server restarted during this call, so whether it ran is unknown: check before calling it again.", fail: true };

// the JSON Schema of a tool's input, as the vendors are given it
function schema_of(input: z.ZodObject): object {
  const { $schema, ...schema } = z.toJSONSchema(input, { io: "input", override: (x) => plain(x.jsonSchema) });
  return { ...schema, required: schema.required ?? [] };
}

// what zod adds that the model needs no word of (a whole number's safe
// range, a record's string keys, a loose object's any other field), and an
// array's least length after its items, as the vendors were always given it
function plain(schema: Record<string, unknown>): void {
  if (schema.minimum === Number.MIN_SAFE_INTEGER && schema.maximum === Number.MAX_SAFE_INTEGER) {
    delete schema.minimum;
    delete schema.maximum;
  }
  delete schema.propertyNames;
  if (schema.minItems !== undefined) {
    const { minItems } = schema;
    delete schema.minItems;
    schema.minItems = minItems;
  }
  if (JSON.stringify(schema.additionalProperties) === "{}") delete schema.additionalProperties;
}

// a path where it really is on this computer; as given if it isn't here
function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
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
    return { text: "url is a path of this app (/m/…) or an http(s) address.", fail: true };
  }
  Push.notify(Owner.open(), text, { title: name, url: url || "/m/" + who, tag: "notify-" + who });
  return { text: "Sent to the user's notifications.", fail: false };
}

export namespace Tools {

  // defs: the tools, in the order each caller is offered them
  export function serve(hub: Hub, defs: ToolDef[]): Tools {
    const run = (device: string, request: DeviceRequest, signal: AbortSignal) => on_device(tools, device, request, signal, crypto.randomUUID());
    const mcp = Mcp.servers((text) => hub.note(text), run, (device) => live(tools.devices.get(device)), () => hub.off());
    const tools: Tools = { devices: new Map(), mons: new Map(), mcp, leases: new Map(), left: false, hub, short: new Map(), kept: new Map(), since: Date.now(), defs: new Map() };
    defs.forEach((def) => register(tools, def));
    return tools;
  }

  function register(tools: Tools, def: ToolDef): void {
    for (const who of def.who) {
      const theirs = tools.defs.get(who) ?? new Map<string, ToolDef>();
      if (theirs.has(def.name)) {
        throw new Error("Two tools " + def.name + " for a " + who + ".");
      }
      tools.defs.set(who, theirs.set(def.name, def));
    }
  }

  // id, dir: the mon whose store the chat's media are in, and whose
  // scratch folders they are; for_submon: that mon's name, when one of its
  // submons is told, who shares them
  export function devices(tools: Tools, id: string, dir: string, for_submon: string | null): Block {
    const work  = (d: Device) => [...d.links.values()][0]?.work;
    const temp  = (d: Device) => [...d.links.values()][0]?.scratch ?? work(d);
    const shell = (d: Device) => [...d.links.values()][0]?.shell;
    const line  = ([name, d]: [string, Device]) => Prompts.prompt("device", { name, work: work(d) ?? "", scratch: temp(d) ?? "" }) + (shell(d) ? Prompts.prompt("device-shell", { shell: shell(d) ?? "" }) : "");
    const lines = opened(tools).map(line);
    const shared = for_submon === null ? "" : " " + Prompts.prompt("devices-shared", { mon: for_submon });
    return { text: Prompts.prompt("devices", { devices: lines.length === 0 ? Prompts.prompt("devices-none") : lines.join("\n"), id, media: dir + "/media/", shared }) + "\n\n", mark: false };
  }

  // the devices' skills, but those for the user only and those in a folder
  // its reader's provider lists itself (own: their real paths on this computer)
  export function skills(tools: Tools, own: ReadonlySet<string>): Block {
    const listed = (s: Skill) => !s.user_only && !own.has(real(s.dir));
    const lines = opened(tools).flatMap(([name, d]) => d.skills.filter(listed).toSorted((a, b) => Mcp.by_name(a.name, b.name)).map((s) => "- " + name + ": " + s.name + ": " + s.description));
    return { text: lines.length === 0 ? "" : Prompts.prompt("skills") + "\n" + lines.join("\n") + "\n\n", mark: false };
  }

  // the skills a message calls by /name, the user's own too: by name, then
  // by device
  export function slashes(tools: Tools): Slash[] {
    return opened(tools).flatMap(([device, d]) => d.skills.map((s) => ({ name: s.name, description: s.description, device }))).toSorted((a, b) => Mcp.by_name(a.name, b.name));
  }

  export async function look(tools: Tools, only: string | null = null): Promise<void> {
    const live = opened(tools).filter(([name, d]) => (only === null || name === only) && [...d.links.values()].some((t) => t.live()));
    await Promise.all(live.map(async ([name, d]) => {
      const run = start_request(tools, name, { name: "skills", input: {}, cwd: "main" }, crypto.randomUUID());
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
    const jobs = [...tools.devices].flatMap(([device, d]) => d.bg.jobs.filter((j) => j.mon === who && j.submon === undefined).map((j) => j.id + " (" + [device, j.command.replace(/\s+/g, " ").trim().slice(0, 60), Math.round((Date.now() - j.since) / 60e3) + " min"].join(", ") + ")"));
    const text = (jobs.length === 0 ? "" : Prompts.prompt("jobs", { jobs: jobs.join(", ") }) + "\n") + Prompts.prompt("capacity", { capacity: Capacity.said(Capacity.now(who)) }) + "\n";
    return { text: text + "\n", mark: false };
  }

  async function listing(tools: Tools, who: string, prefix: string): Promise<{ all: Spec[]; notes: string[]; count: () => void }> {
    const all = await Mcp.list(tools.mcp, lease_of(tools, who));
    const short = shortened(tools, who, all.filter((t) => t.name.length > NAME_MOST - prefix.length).map((t) => t.name), prefix);
    const heard = Mcp.unheard(tools.mcp, off(tools), who);
    return { all, notes: [...heard.notes, ...short.notes], count: () => (short.count(), heard.count()) };
  }

  // the mon is told of the tools its turn leaves out for a name too long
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
        tools.mons.get(who)?.note(note);
      }
    };
    return { notes: now === "" ? [] : [note], count };
  }

  // a mon gone: its seat, and what it was told
  export function mon_drop(tools: Tools, who: string): void {
    tools.mons.delete(who);
    tools.short.delete(who);
    Mcp.forget(tools.mcp, who);
  }

  // the same for every mon of the same settings, so one cached copy
  // serves them all; has: what the caller is offered tools for
  function list(tools: Tools, by: By["as"], has: readonly Need[]): Spec[] {
    return [...(tools.defs.get(by)?.values() ?? [])].filter((def) => fits(def, has)).map((def) => ({ name: def.name, info: def.info, schema: schema_of(def.input) }));
  }

  function fits(def: ToolDef, has: readonly Need[]): boolean {
    return (def.needs ?? []).every((need) => has.includes(need));
  }

  function mine(tools: Tools, who: string): Need[] {
    return tools.mons.get(who)?.manages() === true ? [...MINE, "manage"] : MINE;
  }

  export function listed(tools: Tools, who: string): Spec[] {
    return list(tools, "mon", mine(tools, who));
  }

  export function off(tools: Tools): string[] {
    return tools.hub.off();
  }

  export function mcp_stop(tools: Tools, name: string): void {
    const s = tools.mcp.all.get(name);
    if (s !== undefined) {
      Mcp.done(tools.mcp, s);
    }
  }

  // a script's call of one of its mon's tools, as the mon's own call
  // of it
  export async function scripted(tools: Tools, who: string, by: string, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Out> {
    const theirs = tools.defs.get("script") ?? new Map<string, ToolDef>();
    if (!theirs.has(name)) {
      return { text: "No tool " + name + " for a script: " + [...theirs.keys()].join(", ") + ".", fail: true };
    }
    const id = crypto.randomUUID();
    return await call(tools, who, name, args, signal, id, { as: "script", token: by });
  }

  export async function call(tools: Tools, who: string, name: string, args: Record<string, unknown>, signal: AbortSignal, id: string, by: By = MON): Promise<Out> {
    const mon = tools.mons.get(who);
    if (mon === undefined) {
      return { text: "No mon " + who + ".", fail: true };
    }
    const def = tools.defs.get(by.as)?.get(name);
    if (def === undefined) {
      return { text: "No tool " + name + ".", fail: true };
    }
    const parsed = input_parse(name, def.input, args);
    if (typeof parsed === "string") {
      return { text: parsed, fail: true };
    }
    if ("device" in def) {
      const at = def.device(parsed, { tools, who, by });
      return await on_device(tools, at.device, at.request, signal, id);
    }
    return await def.run(parsed, { tools, who, mon, by, signal, id });
  }

  // the device and request a call of a device's tool runs as; null for a
  // call of another tool, or one its schema refuses
  function at_device(tools: Tools, who: string, def: ToolDef | undefined, args: Record<string, unknown>, by: By): { device: string; request: DeviceRequest } | null {
    if (def === undefined || !("device" in def)) {
      return null;
    }
    const parsed = input_parse(def.name, def.input, args);
    return typeof parsed === "string" ? null : def.device(parsed, { tools, who, by });
  }

  // Monhive's tools a submon of who's is offered, as its options say:
  // the memory tools on who's memory, the devices' tools, the skill tool,
  // the message tool, a lead's own tools, and the devices' MCP tools as
  // last listed (write false: none that edits a file)
  export function kit(tools: Tools, who: string, as: { memory: boolean; mcp: boolean; write: boolean; devices: boolean; skills: boolean; message: boolean; lead: boolean }): Spec[] {
    const servers = !as.mcp ? [] : [...lease_of(tools, who).values()].sort((a, b) => Mcp.by_name(a.conf.name, b.conf.name));
    const mcp = servers.flatMap((s) => Mcp.kept(s) ?? []);
    const has = (["memory", "devices", "skills", "write", "message", "lead"] as const).filter((need) => as[need]);
    return [...list(tools, "submon", has), ...mcp.filter((t) => t.name.length <= NAME_MOST - MCP_PREFIX.length)];
  }

  export async function turn_kit(tools: Tools, who: string): Promise<{ kit: Spec[]; notes: Record<string, { notes: string[]; count: () => void }> }> {
    const [api, code] = await Promise.all(["", MCP_PREFIX].map((prefix) => listing(tools, who, prefix)));
    return { kit: [...listed(tools, who), ...api.all], notes: { "": api, [MCP_PREFIX]: code } };
  }

  // a call held outside the server (who: its mon; by: a submon's, one
  // of the tools kit offers, or a mon turn's (MonTurn), one of all its
  // mon's tools). again: a server before this one started it: a device's
  // request is found again by its id (id: the call's), the tools that only read
  // run again, and the outcome of any other is unknown. Its holder outlives
  // the server, so a call soon after the server started waits a while for
  // its device to be back
  export async function held_call(tools: Tools, who: string, name: string, args: Record<string, unknown>, id: string, again: boolean, signal: AbortSignal, by: By): Promise<Out> {
    const def = tools.defs.get(by.as)?.get(name);
    if (def !== undefined && (by.as !== "mon" || fits(def, mine(tools, who)))) {
      const at = at_device(tools, who, def, args, by);
      while (at !== null && !live(tools.devices.get(at.device)) && Date.now() - tools.since < GRACE && !signal.aborted) {
        await Bun.sleep(100);
      }
      return again && !("device" in def) && def.reads !== true ? UNKNOWN : await call(tools, who, name, args, signal, id, by);
    }
    const mcp = Mcp.find(lease_of(tools, who), name);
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
  // the device's request again, so the device neither stops it nor runs it
  // twice; a device not back in time leaves its outcome unknown
  export function adopt(tools: Tools, who: string, name: string, args: Record<string, unknown>, id: string, by: By): void {
    const at = tools.kept.has(id) ? null : at_device(tools, who, tools.defs.get(by.as)?.get(name), args, by);
    if (at === null) {
      return;
    }
    const { device, request } = at;
    const { promise, resolve } = Promise.withResolvers<Out>();
    const k: Kept = { device, request, out: promise, end: resolve, tracked: false, settled: false };
    tools.kept.set(id, k);
    setTimeout(() => {
      if (!k.tracked) {
        k.settled = true;
        k.end({ text: "The device " + device + " that ran this wasn't back soon after the server restarted, so whether it ran is unknown: check before running it again.", fail: true });
      }
    }, GRACE).unref();
  }

  export function mon_of(tools: Tools, id: string): MonTools | undefined {
    return tools.mons.get(id);
  }

  function device_name(tools: Tools, host: string, who: string, kept: Set<string>): { name: string; rejoined: boolean } {
    const own = [...tools.devices].find(([, d]) => d.who === who && d.host === host)?.[0];
    if (own !== undefined) {
      return { name: own, rejoined: true };
    }
    const held = (d: Device | undefined) => d !== undefined && (d.who === who || kept.has(d.who) || [...d.links.values()].some((t) => t.live()));
    let name = host;
    for (let k = 2; held(tools.devices.get(name)); k++) {
      name = host + "-" + k;
    }
    return { name, rejoined: false };
  }

  export function attach(tools: Tools, link_id: string, host: string, who: string, link: Link, kept: Set<string>): string {
    const { name, rejoined } = device_name(tools, host, who, kept);
    if (!rejoined) {
      forget(tools, name);
    }
    const d: Device = tools.devices.get(name) ?? { who, host, links: new Map(), requests: new Map(), skills: [], mcp: [], why: "", clash: "", bg: { link_id: "", jobs: [] } };
    d.links.set(link_id, link);
    tools.devices.set(name, d);
    for (const old of [...d.links.keys()]) {
      if (old !== link_id) {
        detach(tools, old, name, "restarted");
      }
    }
    for (const [id, k] of tools.kept) {
      if (k.device === name && !k.tracked && !k.settled) {
        k.tracked = true;
        void track(d, id, link_id, k.request).out.then(k.end);
      }
    }
    sync(d, link_id, () => true);
    void look(tools, name);
    mcp_sync(tools);
    return name;
  }

  function sync(d: Device, link_id: string, fresh: (id: string) => boolean): void {
    const send = d.links.get(link_id)?.send ?? (() => {});
    const mine = [...d.requests].filter(([, j]) => j.link_id === link_id);
    send({ $: "requests", ids: mine.map(([id]) => id) });
    mine.filter(([id]) => fresh(id)).forEach(([id, j]) => send({ $: "request", id, request: j.request }));
  }

  export function detach(tools: Tools, link_id: string, device: string, how = "stopped"): void {
    const d = tools.devices.get(device);
    if (d === undefined || !d.links.delete(link_id)) {
      return;
    }
    for (const request of d.requests.values()) {
      if (request.link_id === link_id) {
        request.end({ text: "The device " + device + " that ran this " + how + ".", fail: true });
      }
    }
    if (d.bg.link_id === link_id) {
      jobs_gone(tools, device, d, how);
    }
    mcp_sync(tools);
  }

  // only a device that stops kills its jobs; one gone otherwise may still
  // run them, and one that comes back reports them
  function jobs_gone(tools: Tools, device: string, d: Device, how: string): void {
    const said = how === "stopped" ? "killed, the device stopped" : "no word on it: the device " + how + " while it ran" + (how === "went away" ? "; its report follows if the device comes back" : "");
    for (const job of d.bg.jobs) {
      if (job.tag === undefined) {
        report(tools, job, ["job", device, job.id, job.since, how].join(" "), delivery_text("job", job.id, device + ": " + said));
      } else if (how !== "went away") {
        tools.mons.get(job.mon)?.ran(job.tag, "gone", said);
      }
    }
    d.bg = { link_id: "", jobs: [] };
  }

  export function running(tools: Tools, device: string, link_id: string, jobs: unknown): void {
    const d = tools.devices.get(device);
    if (d !== undefined) {
      d.bg = { link_id, jobs: items(jobs).map((j) => ({ id: text_of(get(j, "id")), mon: text_of(get(j, "mon")), command: text_of(get(j, "command")), since: Number(get(j, "since")), ...(typeof get(j, "tag") === "string" ? { tag: String(get(j, "tag")) } : {}), ...(typeof get(j, "submon") === "string" ? { submon: String(get(j, "submon")), task_index: Number(get(j, "task_index") ?? 0) } : {}) })) };
      tools.hub.change();
    }
  }

  // the run timers' jobs on the devices now, running or sent and not yet
  // told back: each one's device, mon and what it was started with
  export function tags(tools: Tools): Array<{ device: string; mon: string; tag: string }> {
    return [...tools.devices].flatMap(([device, d]) => {
      const sent = [...d.requests.values()].flatMap((r) => (r.request.name === "run" ? [{ device, mon: r.request.cwd, tag: text_of(r.request.input.tag) }] : []));
      return [...sent, ...d.bg.jobs.flatMap((j) => (j.tag === undefined ? [] : [{ device, mon: j.mon, tag: j.tag }]))];
    });
  }

  // the sign-in of a device that has said what it runs on a link live now,
  // which stays its own across restarts as its name may not; null: none has
  export function signin(tools: Tools, device: string): string | null {
    const d = tools.devices.get(device);
    return d?.links.get(d.bg.link_id)?.live() === true ? d.who : null;
  }

  // the jobs mine picks of those that run on the devices now
  export function bg(tools: Tools, mine: (job: Bg) => boolean): BgJob[] {
    return [...tools.devices].flatMap(([device, d]) => d.bg.jobs.filter(mine).map((j) => ({ device, id: j.id })));
  }

  function detach_unless_back(tools: Tools, link_id: string, device: string, link: Link): void {
    if (tools.devices.get(device)?.links.get(link_id) === link && !link.live()) {
      detach(tools, link_id, device, "went away");
    }
  }

  export function lost(tools: Tools, link_id: string, device: string): void {
    const link = tools.devices.get(device)?.links.get(link_id);
    if (link === undefined || link.live()) {
      return;
    }
    setTimeout(() => detach_unless_back(tools, link_id, device, link), GRACE).unref?.();
    mcp_sync(tools);
  }

  function forget(tools: Tools, device: string): void {
    const d = tools.devices.get(device);
    if (d === undefined) {
      return;
    }
    tools.devices.delete(device);
    d.links.clear();
    for (const request of [...d.requests.values()]) {
      request.end({ text: "The device " + device + " that ran this was signed out.", fail: true });
    }
    jobs_gone(tools, device, d, "was signed out");
    mcp_sync(tools);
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
        console.error("monhive: device " + device + ": " + why);
        tools.hub.note("The device " + device + "'s MCP servers: " + why + ".");
      }
    }
    mcp_sync(tools);
  }

  function same_prefix_note(name: string, prefix: string, other: string): string {
    return "The device " + name + "'s MCP servers are left out: their tools would be named " + prefix + "_…, as the device " + other + "'s are. Rename one of the two (name in its ~/.config/monhive/device.json).";
  }

  function mcp_sync(tools: Tools): void {
    const prefix_device = new Map<string, string>();
    const next: config.McpServer[] = [];
    for (const [name, d] of tools.devices) {
      const prefix = config.config_mcp_prefix(name);
      const other = d.mcp.length === 0 ? undefined : prefix_device.get(prefix);
      const clash = other === undefined ? "" : same_prefix_note(name, prefix, other);
      if (clash !== d.clash) {
        d.clash = clash;
        if (clash !== "") {
          console.error("monhive: " + clash);
          tools.hub.note(clash);
        }
      }
      if (d.mcp.length > 0 && other === undefined) {
        prefix_device.set(prefix, name);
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
    return d !== undefined && [...d.links.values()].some((t) => t.live());
  }

  // a turn of who's starts, and ends
  export function hold(tools: Tools, who: string): void {
    free(tools, who);
    tools.leases.set(who, Mcp.hold(tools.mcp));
  }

  export function free(tools: Tools, who: string): void {
    const all = tools.leases.get(who);
    tools.leases.delete(who);
    if (all !== undefined) {
      Mcp.free(tools.mcp, all);
    }
  }

  // the servers who's turn holds, else the ones on now
  function lease_of(tools: Tools, who: string): Lease {
    return tools.leases.get(who) ?? Mcp.on(tools.mcp);
  }

  export function prune(tools: Tools, kept: Set<string>): void {
    for (const [name, d] of [...tools.devices]) {
      if (!kept.has(d.who)) {
        forget(tools, name);
      }
    }
  }

  export function opened(tools: Tools): [string, Device][] {
    return [...tools.devices].filter(([, d]) => d.links.size > 0).sort(([a], [b]) => Mcp.by_name(a, b));
  }

  function open(tools: Tools, device: string): Device | string {
    const d = tools.devices.get(device);
    const open = opened(tools).map(([name]) => name).join(", ") || "none";
    if (d === undefined || d.links.size === 0) {
      return "No device " + device + " is open (its Monhive device isn't running). Open: " + open + ". Only the user starts it, so don't retry or wait: end your turn, saying what is left.";
    }
    return d;
  }

  export function on_device(tools: Tools, device: string, request: DeviceRequest, signal: AbortSignal, id: string): Promise<Out> {
    const kept = tools.kept.get(id);
    tools.kept.delete(id);
    const run = tools.devices.get(device)?.requests.get(id) ?? kept ?? start_request(tools, device, request, id);
    if (typeof run === "string") {
      return Promise.resolve({ text: run, fail: true });
    }
    const stop = () => run.end({ text: "Stopped.", fail: true });
    signal.aborted ? stop() : signal.addEventListener("abort", stop, { once: true });
    return run.out;
  }

  function start_request(tools: Tools, device: string, request: DeviceRequest, id: string): Running | string {
    const d = open(tools, device);
    if (typeof d === "string") {
      return d;
    }
    const links = [...d.links];
    const [link_id] = links.filter(([, l]) => l.live()).at(-1) ?? links[links.length - 1];
    const run = track(d, id, link_id, request);
    sync(d, link_id, (x) => x === id);
    return run;
  }

  function track(d: Device, id: string, link_id: string, request: DeviceRequest): Running {
    const { promise, resolve } = Promise.withResolvers<Out>();
    const end = (out: Out) => {
      if (d.requests.delete(id)) {
        sync(d, link_id, () => false);
        resolve(out);
      }
    };
    const run = { link_id, request, out: promise, end };
    d.requests.set(id, run);
    return run;
  }

  // a request's answer from its device: a run timer's run it couldn't start
  // ends with it, as no word of its end follows
  export function done(tools: Tools, device: string, id: string, out: Out): void {
    const run = tools.devices.get(device)?.requests.get(id);
    if (run?.request.name === "run" && out.fail) {
      tools.mons.get(run.request.cwd)?.ran(text_of(run.request.input.tag), "gone", out.text);
    }
    run?.end(out);
  }

  // a job's report goes to the submon that started it if it can take
  // it (id: what makes it taken once), else to its mon, or, told as its
  // job, to the oldest active mon if that one is gone
  function report(tools: Tools, job: Pick<Bg, "mon" | "submon">, id: string, text: string): void {
    if (job.submon !== undefined && tools.hub.taken(job.submon, id, text)) {
      return;
    }
    const mine = tools.mons.get(job.mon);
    (mine ?? tools.mons.get(Team.first().id))?.report(mine === undefined ? delivery_relayed(text, job.mon) : text);
  }

}
