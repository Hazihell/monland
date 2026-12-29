// A command's keeper (core/commands/keeper.ts) and its reader talk over a
// socket in the command's folder, one JSON message a line. A keeper outlives
// the program that started it, so either side may run an older one than the
// other: a message a side doesn't know is ignored, and fields are only added.

import { z } from "zod";
import { parse } from "../lib/json.ts";

export const BY = z.enum(["owner", "mon"]);
export type By = z.infer<typeof BY>;

// cut: its keeper ended before it did
const HOW = z.discriminatedUnion("$", [
  z.object({ $: z.literal("exit"), code: z.number(), signal: z.string().optional() }),
  z.object({ $: z.literal("stopped"), by: BY }),
  z.object({ $: z.literal("cut"), restart: z.boolean().optional() }),
]);

const NEEDS = z.object({ cores: z.number(), memory: z.number() });
export type Needs = z.infer<typeof NEEDS>;

// what one took: its cores on average, the most memory it held, in bytes
export type Used = Needs;

// now: at once; room: once what it needs is free; alone: once nothing from
// the line runs, and nothing from it starts beside it
const WHEN = z.enum(["now", "room", "alone"]);
export type When = z.infer<typeof WHEN>;

// end.json; used: none for a quick one; unsaved: the end of its output isn't in out.log; pid, cpu: its
// shell's, and the CPU time in µs it and the children it waited for took;
// said: its own result says that the user stopped it
export const END = z.object({ since: z.number(), at: z.number(), how: HOW.catch({ $: "cut" }), unsaved: z.boolean().optional(), said: z.boolean().optional(), pid: z.number().optional(), cpu: z.number().optional(), used: NEEDS.optional() });
export type End = z.infer<typeof END>;

// command.json; id: that of the request that asked for it; tag: what a run
// timer started it with; task_index: which of its submon's tasks it is for;
// who: its mon's name, and its submon's; when, needs: what its caller chose, if
// it did; stays: it starts again after a restart of the computer, till it's
// stopped; since: when it was asked for, or started again
export const RECORD = z.object({
  id: z.string(), mon: z.string().brand<"MonId">(), submon: z.string().brand<"SubmonId">().optional(), task_index: z.number().optional(), tag: z.string().optional(),
  name: z.string().optional(), command: z.string(), cwd: z.string(), device: z.string().brand<"DeviceName">(), since: z.number(), unit: z.string(),
  who: z.string().optional(), when: WHEN.optional(), needs: NEEDS.optional(), stays: z.boolean().optional(),
  group: z.object({ keeper: z.string(), root: z.string(), cgroup: z.string().optional(), mark: z.string().optional() }).optional(),
});
type Asked = z.infer<typeof RECORD>;

export type Command = Asked & { state: { $: "waiting"; since: number } | { $: "running"; since: number } | ({ $: "ended" } & End) };

// start.json, which the keeper removes before it starts the command, as env
// may hold secrets. key: what Room knows its last time by; line: it waits for
// its turn first
export type Start = { key: string; line?: { id: string; when: When; needs?: Needs }; argv: string[]; cwd: string; env: Record<string, string | undefined>; unit: string; sock: string };

const FROM_KEEPER = z.discriminatedUnion("$", [
  z.object({ $: z.literal("welcome"), pid: z.number().nullable(), waits: z.boolean().optional(), since: z.number().optional() }),
  z.object({ $: z.literal("end"), end: END }),
]);
export type FromKeeper = z.infer<typeof FROM_KEEPER>;

// hello: the newest one owns the link; start: it waits no more; ack: it has
// the end
export type ToKeeper = { $: "hello" } | { $: "start" } | { $: "stop"; by: By } | { $: "ack" };

export function from_keeper(line: string): FromKeeper | null {
  return FROM_KEEPER.safeParse(parse(line)).data ?? null;
}

// asked: when, if it waited for room; since: when it began, or while it waits,
// when it was asked for
const OF = { asked: z.number().optional(), stays: z.boolean().optional(), id: RECORD.shape.id, mon: RECORD.shape.mon, submon: RECORD.shape.submon, tag: RECORD.shape.tag, name: RECORD.shape.name, command: z.string(), cwd: z.string(), since: z.number() };

// one that runs, as its computer tells it to a server someone looks at; cpu:
// a fraction of all cores; memory: bytes; last: the last line it printed;
// port: that it listens on, of one that stays on
export const GOING = z.object({ ...OF, waits: z.boolean().optional(), port: z.number().optional(), cpu: z.number(), memory: z.number(), last: z.string() });
export type Going = z.infer<typeof GOING>;

export const RAN = z.object({ ...OF, at: z.number(), how: HOW });
export type Ran = z.infer<typeof RAN>;

// a part of an output by its bytes: from one on, before one, or its last
export type At = { from?: number; before?: number };
const PART = z.object({ from: z.number(), to: z.number(), size: z.number(), text: z.string() });
export type Part = z.infer<typeof PART>;

// programs: the names of what it runs now, without their arguments
export const OPENED = z.object({ part: PART.nullable(), programs: z.array(z.string()) });
export type Opened = z.infer<typeof OPENED>;

const OUTSIDE = z.object({ id: z.string(), kind: z.enum(["service", "timer", "cron", "at", "container"]), name: z.string(), since: z.number().nullable() });
export type Outside = z.infer<typeof OUTSIDE>;

export const OUTSIDE_ASK = z.discriminatedUnion("$", [
  z.object({ $: z.literal("list") }),
  z.object({ $: z.literal("stop"), id: z.string() }),
  z.object({ $: z.literal("mine"), id: z.string() }),
]);
export type OutsideAsk = z.infer<typeof OUTSIDE_ASK>;

export const OUTSIDE_SAID = z.object({ rows: z.array(OUTSIDE), why: z.string().nullable() });
export type OutsideSaid = z.infer<typeof OUTSIDE_SAID>;

// what the pages show. device: "" is the server's computer; away: it can't be
// asked now, so its figures are not known
type Shown = { name: string; device: string; submon_name?: string } & Pick<Going, "asked" | "stays">;
export type RunningRow = Shown & { [K in keyof Pick<Going, "id" | "mon" | "submon" | "command" | "cwd" | "since">]: Going[K] } & { use: { cpu: number; memory: number } | null; last: string; away?: boolean } & Pick<Going, "waits" | "port">;
export type EndedRow = Shown & Pick<Ran, "id" | "mon" | "submon" | "command" | "cwd" | "since" | "at" | "how">;

// in bytes, °C and fractions; null: the computer doesn't tell
export type Reading = {
  temp: number | null;
  cpu: number | null;
  memory: { total: number; free: number } | null;
  disk: { total: number; used: number; free: number } | null;
};

// how much of the CPU's time each mon, Monland itself and the rest use, which
// add up to its cpu
export type Shares = { cpu: number; mons: Array<{ mon: Going["mon"]; cpu: number; memory: number }>; monland: number; others: number };

export type OutsideRow = Outside & { device: string };

export type RunningPage = { pc: Reading; shares: Shares | null; running: RunningRow[]; outside: OutsideRow[]; ended: EndedRow[] };

export type Passed = { at: number; updated: boolean };

export type CommandPage = Opened & { row: RunningRow | EndedRow; passed: Passed[] };
