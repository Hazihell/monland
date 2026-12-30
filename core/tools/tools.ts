import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { Block, Out, ToolShape } from "../../protocol/model.ts";
import * as config from "../config/config.ts";
import { type Bg, type BgJob, type DeviceRequest, PING, type Seen, type Slash } from "../../protocol/app.ts";
import { DeviceTools, type Skill, Mcp, NAME_MOST, type Lease, type Servers } from "../devices/devices.ts";
import { Memory, type Sent } from "../memory/memory.ts";
import { Prompts, Team } from "../team/team.ts";
import { err_why } from "../../lib/err.ts";
import type { DeviceName, LoginHash, MonId, SubmonId } from "../../lib/ids.ts";
import { input_parse } from "../../lib/input.ts";
import { parse, str, text_of } from "../../lib/json.ts";
import { until } from "../../lib/wait.ts";
import { delivery_relayed, delivery_text } from "../../lib/delivery.ts";
import { MCP_PREFIX } from "../../protocol/hold.ts";
import { type At, BY, type By as StoppedBy, type Going, type OutsideAsk } from "../../protocol/command.ts";
import { Disk } from "../disk/disk.ts";
import { read_json, write_whole } from "../write/write.ts";
import { DATA_DIR } from "../../lib/env.ts";

type Device = {
  login  : LoginHash;
  host   : string;
  links  : Map<string, Link>;
  requests   : Map<string, Running>;
  skills : Skill[];
  mcp    : config.McpServer[];
  why    : string;
  clash  : string;
  bg     : { link_id: string; jobs: Bg[]; left: Bg[] };
};

type Running = { link_id: string; since: number; request: DeviceRequest; out: Promise<Out>; end: (out: Out) => void };

// a device's request a server before this one started for a held
// call, kept till the call asks for it again: its device's request again once
// the device is back (tracked), its result out; settled: its outcome told
// unknown, its device not back in time
type Kept = { device: DeviceName; request: DeviceRequest; noted: boolean; out: Promise<Out>; end: (out: Out) => void; tracked: boolean; settled: boolean };

type Link = { send: (msg: object) => void; live: () => boolean; work: string; scratch: string | null; shell: string | null };

// who makes a call of a mon's tools: the mon itself, a script calling
// as the mon with its token (Scripts), or one of its submons (Submons)
export type By = { as: "mon" } | { as: "script"; token: string; until: number } | { as: "submon"; id: SubmonId };

const MON: By = { as: "mon" };

// noted: the server that ran it notes the commands it sends (Sent)
export type Asked = { id: string; name: string; args: Record<string, unknown>; noted?: boolean };

type Need = "memory" | "devices" | "skills" | "write" | "message" | "lead" | "manage" | "mcp";

const MON_HAS: Need[] = ["memory", "devices", "skills", "write", "mcp"];

type Call<W extends By["as"] = By["as"]> = { tools: Tools; who: MonId; seat: MonTools; by: By & { as: W }; signal: AbortSignal; id: string };

export type ToolDef<S extends z.ZodObject = z.ZodObject, W extends By["as"] = By["as"]> = {
  name   : string;
  info   : string;
  input  : S;
  who    : W[];
  needs? : Need[];
  rerun? : boolean;
  exact? : boolean;
} & ({ run(args: z.infer<S>, call: Call<W>): Out | Promise<Out> } | { device(args: z.infer<S>, call: Pick<Call<W>, "tools" | "who" | "by">): { device: DeviceName; request: DeviceRequest } });

export function tool_def<S extends z.ZodObject, W extends By["as"]>(def: ToolDef<S, W>): ToolDef<S, W> {
  return def;
}

// what became of a run timer's run: its command ended, exit 0 or not, or
// was stopped or cut off, or no more is heard of it
export type Ran = "ok" | "failed" | "cut" | "gone";

export const TURN_OVER = "turn over";

// a mon's place at the tools: its memory, and its chat's hooks; ran: a
// job a run timer started (tag: what it started it with) ended
export type MonTools = {
  mem     : Memory;
  note    : (text: string) => void;
  report  : (text: string) => void;
  timed   : () => void;
  ran     : (tag: string, ran: Ran, text: string) => void;
  manages : () => boolean;
};

// what the mons share: their notes on devices and MCP servers go to the
// oldest active mon
type Hub = {
  note       : (text: string) => void;
  change     : () => void;
  off        : () => string[];
  task_index : (submon: SubmonId) => number;
  who        : (mon: MonId, submon?: SubmonId) => string;
  taken      : (submon: SubmonId, report: { key: string; text: string }) => boolean;
};

export type Tools = {
  devices : Map<DeviceName, Device>;
  mons   : Map<MonId, MonTools>;
  mcp     : Servers;
  leases    : Map<MonId, Lease>;
  left    : boolean;
  hub     : Hub;
  // the tools last left out of a mon's list for their names' length
  short   : Map<MonId, string>;
  kept    : Map<string, Kept>;
  stops   : Map<string, { device: DeviceName; by: StoppedBy }>;
  // when the server started
  since   : number;
  defs    : Map<By["as"], Map<string, ToolDef>>;
};

export const SEARCHES = 10;

// the stops a device hasn't heard yet, kept for a server started before it
const STOPS_FILE = path.join(DATA_DIR, "stops.json");
const STOPS = z.array(z.tuple([z.string(), z.object({ device: z.string().brand<"DeviceName">(), by: BY })]));

const GRACE = 3 * PING;

const LOOKED = 1500;
const STOP_WAIT = 65e3;
const AGAIN = 30e3;

const LOOK = 3000;

const GOES_ON = "; a command that started there goes on, and its report follows once the device is back.";

const NOT_STARTED: Out = { text: "Stopped before it started.", fail: true };

const SKILLS: z.ZodType<Skill[]> = z.array(z.object({ name: z.string(), description: z.string(), dir: z.string(), user_only: z.boolean().default(false) })).catch([]);

const DEVICE = z.string().brand<"DeviceName">().describe("The name of the device to run on, one listed under Devices.");
// the devices' tools that change a file
const EDITS = ["write", "edit"];
const DEVICES: ToolDef[] = DeviceTools.TOOLS.map((t) => tool_def({
  name   : t.name,
  info   : t.info + " It runs on the device named; a relative path is in your scratch folder there, and ~ is the home folder.",
  input  : z.object({ device: DEVICE, ...t.input.shape }),
  who    : ["mon", "submon"],
  needs  : EDITS.includes(t.name) ? ["devices", "write"] : ["devices"],
  device : ({ device, ...input }, call) => ({ device, request: { name: t.name, input, cwd: call.who, who: call.tools.hub.who(call.who, call.by.as === "submon" ? call.by.id : undefined), ...(call.by.as === "submon" ? { submon: call.by.id, task_index: call.tools.hub.task_index(call.by.id) } : {}) } }),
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

// what a call a restart cut gets, when running it again could do twice
// what it did
const UNKNOWN: Out = { text: "The server restarted during this call, so whether it ran is unknown: check before calling it again.", fail: true };

function schema_of(input: z.ZodObject): object {
  const { $schema, ...schema } = z.toJSONSchema(input, { io: "input", override: (x) => {
    without_null(x.jsonSchema);
    without_zod_extras(x.jsonSchema);
  } });
  return { ...schema, required: schema.required ?? [] };
}

function without_null(schema: Record<string, unknown>): void {
  const { anyOf } = schema;
  if (Array.isArray(anyOf) && anyOf.length === 2 && JSON.stringify(anyOf[1]) === JSON.stringify({ type: "null" })) {
    delete schema.anyOf;
    Object.assign(schema, anyOf[0]);
  }
}

function without_zod_extras(schema: Record<string, unknown>): void {
  if (schema.minimum === Number.MIN_SAFE_INTEGER && schema.maximum === Number.MAX_SAFE_INTEGER) {
    delete schema.minimum;
    delete schema.maximum;
  }
  delete schema.propertyNames;
  // moved last only to keep the schemas' bytes, and so the prompt cache, as before
  if (schema.minItems !== undefined) {
    const { minItems } = schema;
    delete schema.minItems;
    schema.minItems = minItems;
  }
  if (JSON.stringify(schema.additionalProperties) === "{}") delete schema.additionalProperties;
}

function is_command(request: DeviceRequest): boolean {
  return request.name === "shell" || request.name === "run";
}

// a path where it really is on this computer; as given if it isn't here
function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

export namespace Tools {

  export function serve(hub: Hub, defs: ToolDef[]): Tools {
    const run = (device: DeviceName, request: DeviceRequest, signal: AbortSignal) => on_device(tools, device, request, signal, crypto.randomUUID());
    const mcp = Mcp.servers((text) => hub.note(text), run, (device) => live(tools.devices.get(device)), () => hub.off());
    const tools: Tools = { devices: new Map(), mons: new Map(), mcp, leases: new Map(), left: false, hub, short: new Map(), kept: new Map(), stops: new Map(Disk.readable([STOPS_FILE], (file) => read_json(file, STOPS) ?? []).flat()), since: Date.now(), defs: new Map() };
    defs.forEach((def) => register(tools, def));
    return tools;
  }

  export function register(tools: Tools, def: ToolDef): void {
    for (const who of def.who) {
      const theirs = tools.defs.get(who) ?? new Map<string, ToolDef>();
      if (theirs.has(def.name)) {
        throw new Error("Two tools " + def.name + " for a " + who + ".");
      }
      tools.defs.set(who, theirs.set(def.name, def));
    }
  }

  export function unregister(tools: Tools, def: ToolDef): void {
    def.who.forEach((who) => tools.defs.get(who)?.delete(def.name));
  }

  // id, dir: the mon whose store the chat's media are in, and whose
  // scratch folders they are; for_submon: that mon's name, when one of its
  // submons is told, who shares them
  export function devices(tools: Tools, id: MonId, dir: string, for_submon: string | null): Block {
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

  export async function look(tools: Tools, only: DeviceName | null = null): Promise<void> {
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
        d.skills = out.fail ? [] : SKILLS.parse(parse(out.text));
        if (JSON.stringify(d.skills) !== was) {
          tools.hub.change();
        }
      }
    }));
  }

  export function at_work(tools: Tools, who: MonId, capacity: string): Block {
    const jobs = [...tools.devices].flatMap(([device, d]) => d.bg.jobs.filter((j) => j.mon === who && j.submon === undefined).map((j) => j.id + " (" + [device, j.command.replace(/\s+/g, " ").trim().slice(0, 60), (j.waits === true ? "waits for room, " : "") + Math.round((Date.now() - j.since) / 60e3) + " min"].join(", ") + ")"));
    const text = (jobs.length === 0 ? "" : Prompts.prompt("jobs", { jobs: jobs.join(", ") }) + "\n") + Prompts.prompt("capacity", { capacity }) + "\n";
    return { text: text + "\n", mark: false };
  }

  async function listing(tools: Tools, who: MonId, prefix: string): Promise<{ all: ToolShape[]; notes: string[]; count: () => void }> {
    const all = await Mcp.list(tools.mcp, lease_of(tools, who));
    const short = shortened(tools, who, all.filter((t) => t.name.length > NAME_MOST - prefix.length).map((t) => t.name), prefix);
    const heard = Mcp.unheard(tools.mcp, off(tools), who);
    return { all, notes: [...heard.notes, ...short.notes], count: () => (short.count(), heard.count()) };
  }

  // the mon is told of the tools its turn leaves out for a name too long
  // with the caller's prefix, when they change: in the turn's request, and
  // in its chat once counted
  function shortened(tools: Tools, who: MonId, names: string[], prefix: string): { notes: string[]; count: () => void } {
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
  export function mon_drop(tools: Tools, who: MonId): void {
    tools.mons.delete(who);
    tools.short.delete(who);
    Mcp.forget(tools.mcp, who);
  }

  // the same for every mon of the same settings, so one cached copy
  // serves them all
  function list(tools: Tools, by: By["as"], has: readonly Need[]): ToolShape[] {
    return [...(tools.defs.get(by)?.values() ?? [])].filter((def) => fits(def, has)).map((def) => ({ name: def.name, info: def.info, schema: schema_of(def.input) }));
  }

  function fits(def: ToolDef, has: readonly Need[]): boolean {
    return (def.needs ?? []).every((need) => has.includes(need));
  }

  function mine(tools: Tools, who: MonId): Need[] {
    return tools.mons.get(who)?.manages() === true ? [...MON_HAS, "manage"] : MON_HAS;
  }

  export function listed(tools: Tools, who: MonId): ToolShape[] {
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
  export async function scripted(tools: Tools, who: MonId, by: Omit<By & { as: "script" }, "as">, { name, args }: Omit<Asked, "id">, signal: AbortSignal): Promise<Out> {
    const theirs = tools.defs.get("script") ?? new Map<string, ToolDef>();
    if (!theirs.has(name)) {
      return { text: "No tool " + name + " for a script: " + [...theirs.keys()].join(", ") + ".", fail: true };
    }
    return await call(tools, who, { id: crypto.randomUUID(), name, args }, signal, { as: "script", ...by });
  }

  export async function call(tools: Tools, who: MonId, { id, name, args }: Asked, signal: AbortSignal, by: By = MON): Promise<Out> {
    const seat = tools.mons.get(who);
    if (seat === undefined) {
      return { text: "No mon " + who + ".", fail: true };
    }
    const def = tools.defs.get(by.as)?.get(name);
    if (def === undefined) {
      return { text: "No tool " + name + ".", fail: true };
    }
    const parsed = input_parse(name, def.input, args, def.exact);
    if (typeof parsed === "string") {
      return { text: parsed, fail: true };
    }
    if ("device" in def) {
      const at = def.device(parsed, { tools, who, by });
      return await on_device(tools, at.device, at.request, signal, id);
    }
    return await def.run(parsed, { tools, who, seat, by, signal, id });
  }

  function at_device(tools: Tools, who: MonId, def: ToolDef | undefined, args: Record<string, unknown>, by: By): { device: DeviceName; request: DeviceRequest } | null {
    if (def === undefined || !("device" in def)) {
      return null;
    }
    const parsed = input_parse(def.name, def.input, args, def.exact);
    return typeof parsed === "string" ? null : def.device(parsed, { tools, who, by });
  }

  // Monland's tools a submon of who's is offered, as its options say:
  // the memory tools on who's memory, the devices' tools, the skill tool,
  // the message tool, a lead's own tools, and the devices' MCP tools as
  // last listed (write false: none that edits a file)
  export function kit(tools: Tools, who: MonId, as: { memory: boolean; mcp: boolean; write: boolean; devices: boolean; skills: boolean; message: boolean; lead: boolean }): ToolShape[] {
    const servers = !as.mcp ? [] : [...lease_of(tools, who).values()].sort((a, b) => Mcp.by_name(a.conf.name, b.conf.name));
    const mcp = servers.flatMap((s) => Mcp.kept(s) ?? []);
    const has = (["memory", "devices", "skills", "write", "message", "lead", "mcp"] as const).filter((need) => as[need]);
    return [...list(tools, "submon", has), ...mcp.filter((t) => t.name.length <= NAME_MOST - MCP_PREFIX.length)];
  }

  export async function turn_kit(tools: Tools, who: MonId): Promise<{ kit: ToolShape[]; notes: Record<string, { notes: string[]; count: () => void }> }> {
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
  export async function held_call(tools: Tools, who: MonId, asked: Asked, again: boolean, signal: AbortSignal, by: By): Promise<Out> {
    const { name, args } = asked;
    const def = tools.defs.get(by.as)?.get(name);
    if (def !== undefined && (by.as !== "mon" || fits(def, mine(tools, who)))) {
      const at = at_device(tools, who, def, args, by);
      await until(() => at === null || live(tools.devices.get(at.device)), 100, tools.since + GRACE - Date.now(), signal);
      return again && !("device" in def) && def.rerun !== true ? UNKNOWN : await call(tools, who, asked, signal, by);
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
  // twice; a device not back in time leaves its outcome unknown. What it
  // did; null: no call of a device's tool
  export function adopt(tools: Tools, who: MonId, { id, name, args, noted = false }: Asked, by: By): Promise<Out> | null {
    const at = tools.kept.has(id) ? null : at_device(tools, who, tools.defs.get(by.as)?.get(name), args, by);
    if (at === null) {
      return null;
    }
    const { device, request } = at;
    const { promise, resolve } = Promise.withResolvers<Out>();
    const k: Kept = { device, request, noted, out: promise, end: resolve, tracked: false, settled: false };
    tools.kept.set(id, k);
    setTimeout(() => {
      if (!k.tracked) {
        k.settled = true;
        k.end({ text: never_sent(tools, k, id) ? "The device " + device + " wasn't back soon after the server restarted, so the command never started." : "The device " + device + " that ran this wasn't back soon after the server restarted" + (is_command(request) ? GOES_ON : ", so whether it ran is unknown: check before running it again."), fail: true });
      }
    }, GRACE).unref();
    return promise;
  }

  // the device a call of who's runs a command on; null: it runs none
  export function command_on(tools: Tools, who: MonId, { name, args }: Omit<Asked, "id">): DeviceName | null {
    const at = at_device(tools, who, tools.defs.get("mon")?.get(name), args, MON);
    return at !== null && is_command(at.request) ? at.device : null;
  }

  // a command its turn waits for no more goes on as a job, its id
  // answered; null: it doesn't run
  export function leave(tools: Tools, device: DeviceName, id: string): string | null {
    const kept = tools.kept.get(id);
    const run = tools.devices.get(device)?.requests.get(id) ?? (kept?.tracked === false && !kept.settled ? kept : undefined);
    tools.kept.delete(id);
    if (run === undefined) {
      return null;
    }
    if (kept !== undefined) {
      kept.settled = true;
      if (never_sent(tools, kept, id)) {
        run.end(NOT_STARTED);
        return null;
      }
    }
    run.end({ text: "Its turn is over.", fail: true });
    return DeviceTools.job_id(id);
  }

  export function mon_of(tools: Tools, id: MonId): MonTools | undefined {
    return tools.mons.get(id);
  }

  function device_name(tools: Tools, host: string, login: LoginHash, kept: Set<LoginHash>): { name: DeviceName; rejoined: boolean } {
    const own = [...tools.devices].find(([, d]) => d.login === login && d.host === host)?.[0];
    if (own !== undefined) {
      return { name: own, rejoined: true };
    }
    const held = (d: Device | undefined) => d !== undefined && (d.login === login || kept.has(d.login) || [...d.links.values()].some((t) => t.live()));
    for (let k = 1; ; k++) {
      const name = (k === 1 ? host : host + "-" + k) as DeviceName;
      if (!held(tools.devices.get(name))) {
        return { name, rejoined: false };
      }
    }
  }

  export function attach(tools: Tools, { link_id, host, login }: { link_id: string; host: string; login: LoginHash }, link: Link, kept: Set<LoginHash>): DeviceName {
    const { name, rejoined } = device_name(tools, host, login, kept);
    if (!rejoined) {
      forget(tools, name);
    }
    const d: Device = tools.devices.get(name) ?? { login, host, links: new Map(), requests: new Map(), skills: [], mcp: [], why: "", clash: "", bg: { link_id: "", jobs: [], left: [] } };
    d.links.set(link_id, link);
    tools.devices.set(name, d);
    for (const run of d.requests.values()) {
      run.link_id = is_command(run.request) ? link_id : run.link_id;
    }
    for (const old of [...d.links.keys()]) {
      if (old !== link_id) {
        detach(tools, old, name, "restarted");
      }
    }
    for (const [id, k] of tools.kept) {
      if (k.device === name && !k.tracked && !k.settled) {
        k.tracked = true;
        sending(tools, d, k.request, id);
        void track(d, id, link_id, k.request).out.then(k.end);
      }
    }
    keep_told(d);
    tools.stops.forEach(({ device, by }, id) => device === name && link.send({ $: "stop", id, by }));
    sync(d, link_id, () => true);
    for (const [mon, { mem }] of tools.mons) {
      mem.sent.filter((c) => c.login === login && c.host === host && !d.requests.has(c.id)).forEach(({ id }) => link.send({ $: "sent", id, mon }));
    }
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

  function keep_told(d: Device): void {
    const { command_days: days, command_gb: gb } = config.section("cleanup");
    const gone = Team.gone();
    d.links.forEach((link) => link.send({ $: "keep", days, gb, gone }));
  }

  export function keep(tools: Tools): void {
    tools.devices.forEach(keep_told);
  }

  // a device that stopped may be back in a moment, its commands still running
  export function detach(tools: Tools, link_id: string, device: DeviceName, how = "stopped"): void {
    const d = tools.devices.get(device);
    if (d === undefined || !d.links.delete(link_id)) {
      return;
    }
    end_requests(d, device, link_id, how, false);
    if (how === "stopped") {
      setTimeout(() => commands_left(tools, device, d, link_id, how), GRACE).unref();
    } else {
      commands_left(tools, device, d, link_id, how);
    }
    mcp_sync(tools);
  }

  function end_requests(d: Device, device: DeviceName, link_id: string, how: string, commands: boolean): void {
    for (const run of [...d.requests.values()]) {
      if (run.link_id === link_id && is_command(run.request) === commands) {
        run.end({ text: "The device " + device + " that ran this " + how + (commands ? GOES_ON : "."), fail: true });
      }
    }
  }

  function commands_left(tools: Tools, device: DeviceName, d: Device, link_id: string, how: string): void {
    end_requests(d, device, link_id, how, true);
    if (d.links.size === 0) {
      jobs_gone(tools, device, d, how);
    }
  }

  function jobs_gone(tools: Tools, device: DeviceName, d: Device, how: string): void {
    const said = "no word on it: the device " + how + " while it ran" + (how === "was signed out" ? "" : GOES_ON);
    for (const job of d.bg.jobs) {
      if (tools.stops.has(job.request) && how !== "was signed out") {
        continue;
      }
      if (job.tag === undefined) {
        report(tools, job, ["job", device, job.id, job.since, how].join(" "), delivery_text("job", job.id, device + ": " + said));
      } else if (how === "was signed out") {
        tools.mons.get(job.mon)?.ran(job.tag, "gone", said);
      }
    }
    d.bg = { link_id: "", jobs: [], left: [] };
  }

  export function running(tools: Tools, device: DeviceName, link_id: string, jobs: Bg[], left: Bg[] = []): void {
    const d = tools.devices.get(device);
    if (d !== undefined) {
      if ([...tools.stops].filter(([id, stop]) => stop.device === device && tools.stops.delete(id)).length > 0) {
        save_stops(tools);
      }
      d.bg = { link_id, jobs: jobs.map(({ task_index, ...j }) => (j.submon === undefined ? j : { ...j, task_index: task_index ?? 0 })), left };
      tools.hub.change();
    }
  }

  // the run timers' jobs on the devices now, running or sent and not yet
  // told back: each one's device, mon and what it was started with
  export function tags(tools: Tools): Array<{ device: DeviceName; mon: DeviceRequest["cwd"]; tag: string }> {
    return [...tools.devices].flatMap(([device, d]) => {
      const sent = [...d.requests.values()].flatMap((r) => (r.request.name === "run" ? [{ device, mon: r.request.cwd, tag: text_of(r.request.input.tag) }] : []));
      return [...sent, ...d.bg.jobs.flatMap((j) => (j.tag === undefined ? [] : [{ device, mon: j.mon, tag: j.tag }]))];
    });
  }

  // the sign-in of a device that has said what it runs on a link live now,
  // which stays its own across restarts as its name may not; null: none has
  export function signin(tools: Tools, device: DeviceName): LoginHash | null {
    const d = tools.devices.get(device);
    return d?.links.get(d.bg.link_id)?.live() === true ? d.login : null;
  }

  export function names(tools: Tools): DeviceName[] {
    return [...tools.devices.keys()];
  }

  export function links(tools: Tools, device: DeviceName): boolean {
    return live(tools.devices.get(device));
  }

  export function going(tools: Tools, device: DeviceName): Array<Omit<Going, "cpu" | "memory" | "last">> {
    const d = tools.devices.get(device);
    const calls = [...d?.requests ?? []].flatMap(([id, { since, request }]) => {
      const { cwd: mon, submon, input } = request;
      return !is_command(request) || mon === "main" || mon === "" ? [] : [{ id, mon, submon, name: str(input.name), command: text_of(input.command), cwd: "", since }];
    });
    const jobs = [...d?.bg.jobs ?? [], ...d?.bg.left.map((j) => ({ ...j, left: true })) ?? []].filter((j) => !calls.some((c) => c.id === j.request));
    return [...calls, ...jobs.map(({ request, mon, submon, tag, command, since, waits, ...j }) => ({ id: request, mon, submon, tag, command, cwd: "", since, waits, left: "left" in j }))];
  }

  const LOOKS = new Map<string, (got: Seen | null) => void>();
  const SILENT = new WeakSet<Link>();

  export async function look_at(tools: Tools, device: DeviceName, open: ({ id: string } & At) | null, outside?: OutsideAsk): Promise<Seen | null> {
    const link = [...tools.devices.get(device)?.links.values() ?? []].findLast((l) => l.live() && !SILENT.has(l));
    if (link === undefined) {
      return null;
    }
    const id = crypto.randomUUID();
    const got = await new Promise<Seen | null>((ok) => {
      LOOKS.set(id, ok);
      setTimeout(() => ok(null), outside === undefined || outside.$ === "list" ? LOOKED : STOP_WAIT).unref();
      link.send({ $: "look", id, open, outside });
    });
    LOOKS.delete(id);
    if (got === null && link.live()) {
      SILENT.add(link);
      setTimeout(() => SILENT.delete(link), AGAIN).unref();
    }
    return got;
  }

  export function seen(got: Seen): void {
    LOOKS.get(got.look)?.(got);
  }

  export function stop(tools: Tools, device: DeviceName, id: string, by: StoppedBy): string | null {
    if (!links(tools, device)) {
      return "The device " + device + " is offline, so it can't be stopped now.";
    }
    stop_command(tools, device, id, by);
    return null;
  }

  export function start(tools: Tools, device: DeviceName, id: string): string | null {
    if (!links(tools, device)) {
      return "The device " + device + " is offline, so it can't be started now.";
    }
    tools.devices.get(device)?.links.forEach((link) => link.send({ $: "start", id }));
    return null;
  }

  // the jobs mine picks of those that run on the devices now
  export function bg(tools: Tools, mine: (job: Bg) => boolean): BgJob[] {
    return [...tools.devices].flatMap(([device, d]) => d.bg.jobs.filter(mine).map((j) => ({ device, id: j.id })));
  }

  function detach_unless_back(tools: Tools, link_id: string, device: DeviceName, link: Link): void {
    if (tools.devices.get(device)?.links.get(link_id) === link && !link.live()) {
      detach(tools, link_id, device, "went away");
    }
  }

  export function lost(tools: Tools, link_id: string, device: DeviceName): void {
    const link = tools.devices.get(device)?.links.get(link_id);
    if (link === undefined || link.live()) {
      return;
    }
    setTimeout(() => detach_unless_back(tools, link_id, device, link), GRACE).unref?.();
    mcp_sync(tools);
  }

  function forget(tools: Tools, device: DeviceName): void {
    const d = tools.devices.get(device);
    if (d === undefined) {
      return;
    }
    tools.devices.delete(device);
    settled(tools, ({ id }) => d.requests.has(id) || d.bg.jobs.some((job) => job.request === id));
    d.links.clear();
    for (const request of [...d.requests.values()]) {
      request.end({ text: "The device " + device + " that ran this was signed out.", fail: true });
    }
    jobs_gone(tools, device, d, "was signed out");
    mcp_sync(tools);
  }

  export function servers(tools: Tools, device: DeviceName, mcp: unknown): void {
    const d = tools.devices.get(device);
    if (d === undefined) {
      return;
    }
    const notes: string[] = [];
    try {
      d.mcp = config.config_mcp(mcp, device, notes);
    } catch (err) {
      d.mcp = [];
      notes.push(err_why(err));
    }
    const why = notes.join("; ");
    if (why !== d.why) {
      d.why = why;
      if (why !== "") {
        console.error("monland: device " + device + ": " + why);
        tools.hub.note("The device " + device + "'s MCP servers: " + why + ".");
      }
    }
    mcp_sync(tools);
  }

  function same_prefix_note(name: string, prefix: string, other: string): string {
    return "The device " + name + "'s MCP servers are left out: their tools would be named " + prefix + "_…, as the device " + other + "'s are. Rename one of the two (name in its ~/.config/monland/device.json).";
  }

  function mcp_sync(tools: Tools): void {
    const prefix_device = new Map<string, DeviceName>();
    const next: config.McpServer[] = [];
    for (const [name, d] of tools.devices) {
      const prefix = config.config_mcp_prefix(name);
      const other = d.mcp.length === 0 ? undefined : prefix_device.get(prefix);
      const clash = other === undefined ? "" : same_prefix_note(name, prefix, other);
      if (clash !== d.clash) {
        d.clash = clash;
        if (clash !== "") {
          console.error("monland: " + clash);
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
    const note = config.section("mcp").notes.env;
    if (!tools.left && note !== null) {
      tools.left = true;
      tools.hub.note(note);
    }
  }

  function live(d: Device | undefined): boolean {
    return d !== undefined && [...d.links.values()].some((t) => t.live());
  }

  // a turn of who's starts, and ends
  export function hold(tools: Tools, who: MonId): void {
    free(tools, who);
    tools.leases.set(who, Mcp.hold(tools.mcp));
  }

  export function free(tools: Tools, who: MonId): void {
    const all = tools.leases.get(who);
    tools.leases.delete(who);
    if (all !== undefined) {
      Mcp.free(tools.mcp, all);
    }
  }

  // the servers who's turn holds, else the ones on now
  function lease_of(tools: Tools, who: MonId): Lease {
    return tools.leases.get(who) ?? Mcp.on(tools.mcp);
  }

  export function prune(tools: Tools, kept: Set<LoginHash>): void {
    for (const [name, d] of [...tools.devices]) {
      if (!kept.has(d.login)) {
        forget(tools, name);
      }
    }
    for (const { id, host, mon } of settled(tools, (c) => !kept.has(c.login))) {
      report(tools, { mon }, id, delivery_text("job", DeviceTools.job_id(id), host + ": no word on it: the device was signed out"));
    }
  }

  // the mons' commands sent that are over, which no device is asked about
  // any more
  export function settled(tools: Tools, over: (c: Sent) => boolean): Array<Sent & { mon: MonId }> {
    return [...tools.mons].flatMap(([mon, { mem }]) => {
      const gone = mem.sent.filter(over);
      if (gone.length > 0) {
        keep_sent(mem, mem.sent.filter((c) => !gone.includes(c)));
      }
      return gone.map((c) => ({ ...c, mon }));
    });
  }

  // a mon's own command noted before it's sent, so one that isn't noted
  // never started; null: done, else why not
  function sending(tools: Tools, d: Device, request: DeviceRequest, id: string): string | null {
    const mem = sender(tools, request);
    return mem === null || mem.sent.some((c) => c.id === id) ? null : keep_sent(mem, [...mem.sent, { id, login: d.login, host: d.host }]);
  }

  function never_sent(tools: Tools, { request, noted }: Kept, id: string): boolean {
    return noted && sender(tools, request)?.sent.every((c) => c.id !== id) === true;
  }

  function sender(tools: Tools, request: DeviceRequest): Memory | null {
    return request.name !== "shell" || request.submon !== undefined ? null : [...tools.mons].find(([mon]) => mon === request.cwd)?.[1].mem ?? null;
  }

  function keep_sent(mem: Memory, sent: Sent[]): string | null {
    mem.sent = sent;
    try {
      Memory.save(mem);
      return null;
    } catch (err) {
      console.error("monland: the commands sent weren't noted: " + err_why(err));
      return err_why(err);
    }
  }

  export function opened(tools: Tools): [DeviceName, Device][] {
    return [...tools.devices].filter(([, d]) => d.links.size > 0).sort(([a], [b]) => Mcp.by_name(a, b));
  }

  function open(tools: Tools, device: DeviceName): Device | string {
    const d = tools.devices.get(device);
    const open = opened(tools).map(([name]) => name).join(", ") || "none";
    if (d === undefined || d.links.size === 0) {
      return "No device " + device + " is open (its Monland device isn't running). Open: " + open + ". Only the user starts it, so don't retry or wait: end your turn, saying what is left.";
    }
    return d;
  }

  export function on_device(tools: Tools, device: DeviceName, request: DeviceRequest, signal: AbortSignal, id: string): Promise<Out> {
    const kept = tools.kept.get(id);
    tools.kept.delete(id);
    const known = tools.devices.get(device)?.requests.get(id) ?? kept;
    if (known === undefined && signal.aborted) {
      return Promise.resolve(NOT_STARTED);
    }
    const run = known ?? start_request(tools, device, request, id);
    if (typeof run === "string") {
      return Promise.resolve({ text: run, fail: true });
    }
    const stop = () => {
      // what a submon runs on a device that is offline goes on, as its Stop says
      if (is_command(request) && signal.reason !== TURN_OVER && (request.submon === undefined || links(tools, device))) {
        stop_command(tools, device, id, request.submon === undefined ? "owner" : "mon");
      }
      run.end({ text: "Stopped.", fail: true });
    };
    signal.aborted ? stop() : signal.addEventListener("abort", stop, { once: true });
    return run.out;
  }

  function stop_command(tools: Tools, device: DeviceName, id: string, by: StoppedBy): void {
    if (!tools.stops.has(id)) {
      tools.stops.set(id, { device, by });
      save_stops(tools);
      settled(tools, (c) => c.id === id);
    }
    tools.devices.get(device)?.links.forEach((link) => link.send({ $: "stop", id, by }));
  }

  function save_stops(tools: Tools): void {
    try {
      write_whole(STOPS_FILE, tools.stops.size === 0 ? null : JSON.stringify([...tools.stops] satisfies z.input<typeof STOPS>));
    } catch (err) {
      console.error("monland: " + STOPS_FILE + ": " + err_why(err));
    }
  }

  export function stop_kept(tools: Tools, who: MonId, asked: Asked): void {
    const device = command_on(tools, who, asked);
    if (device !== null) {
      stop_command(tools, device, asked.id, "owner");
      const kept = tools.kept.get(asked.id);
      if (kept?.tracked === false) {
        tools.kept.delete(asked.id);
        kept.settled = true;
        kept.end({ text: "Stopped.", fail: true });
      }
    }
  }

  function start_request(tools: Tools, device: DeviceName, request: DeviceRequest, id: string): Running | string {
    const d = open(tools, device);
    if (typeof d === "string") {
      return d;
    }
    const links = [...d.links];
    const [link_id] = links.filter(([, l]) => l.live()).at(-1) ?? links[links.length - 1];
    const why = sending(tools, d, request, id);
    if (why !== null) {
      settled(tools, (c) => c.id === id);
      return "Not run: the call couldn't be noted (" + why + ").";
    }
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
    const run = { link_id, since: Date.now(), request, out: promise, end };
    d.requests.set(id, run);
    return run;
  }

  // a request's answer from its device, and whether it was waited for: a run
  // timer's run it couldn't start ends with it, as no word of its end follows
  export function done(tools: Tools, device: DeviceName, id: string, out: Out): boolean {
    const run = tools.devices.get(device)?.requests.get(id);
    if (run?.request.name === "run" && out.fail) {
      [...tools.mons].find(([mon]) => mon === run.request.cwd)?.[1].ran(text_of(run.request.input.tag), "gone", out.text);
    }
    if (run !== undefined) {
      run.end(out);
      // once its turn has noted the answer
      setImmediate(() => settled(tools, (c) => c.id === id));
    }
    return run !== undefined;
  }

  // a job's report goes to the submon that started it if it can take
  // it (id: what makes it taken once), else to its mon, or, told as its
  // job, to the oldest active mon if that one is gone
  export function report(tools: Tools, job: Pick<Bg, "mon" | "submon">, id: string, text: string): void {
    if (job.submon !== undefined && tools.hub.taken(job.submon, { key: id, text })) {
      return;
    }
    const mine = tools.mons.get(job.mon);
    (mine ?? tools.mons.get(Team.first().id))?.report(mine === undefined ? delivery_relayed(text, job.mon) : text);
  }

}
