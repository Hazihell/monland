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

const USED = z.object({ cores: z.number(), memory: z.number() });
export type Used = z.infer<typeof USED>;

const WHEN = z.enum(["now", "room", "alone"]);
export type When = z.infer<typeof WHEN>;

// end.json; unsaved: the end of its output isn't in out.log; pid, cpu: its
// shell's, and the CPU time in µs it and the children it waited for took;
// said: its own result says that the user stopped it; unstopped: what its Stop
// couldn't end (process_name), as root's part may be
export const END = z.object({ since: z.number(), at: z.number(), how: HOW.catch({ $: "cut" }), unsaved: z.boolean().optional(), said: z.boolean().optional(), pid: z.number().optional(), cpu: z.number().optional(), used: USED.optional(), unstarted: z.boolean().optional(), unstopped: z.array(z.string()).optional() });
export type End = z.infer<typeof END>;

// command.json; id: that of the request that asked for it; tag: what a run
// timer started it with; task_index: which of its submon's tasks it is for
export const RECORD = z.object({
  id: z.string(), mon: z.string().brand<"MonId">(), submon: z.string().brand<"SubmonId">().optional(), task_index: z.number().optional(), tag: z.string().optional(),
  name: z.string().optional(), command: z.string(), cwd: z.string(), device: z.string().brand<"DeviceName">(), since: z.number(), unit: z.string(),
  who: z.string().optional(), when: WHEN.optional(), needs: z.number().optional(), stays: z.boolean().optional(),
  group: z.object({ keeper: z.string(), root: z.string(), cgroup: z.string().optional(), mark: z.string().optional() }).optional(),
});
type Asked = z.infer<typeof RECORD>;

// left: what it started goes on after its end
export type Command = Asked & { state: { $: "waiting"; since: number } | { $: "running"; since: number } | ({ $: "ended"; left?: true } & End) };

// start.json, which the keeper removes before it starts the command, as env
// may hold secrets
export type Start = { key: string; line?: { id: string; mon: string; submon?: string; when: When; needs?: number; stays?: boolean }; argv: string[]; cwd: string; env: Record<string, string | undefined>; unit: string; sock: string };

const FROM_KEEPER = z.discriminatedUnion("$", [
  z.object({ $: z.literal("welcome"), pid: z.number().nullable(), waits: z.boolean().optional(), since: z.number().optional() }),
  z.object({ $: z.literal("most"), memory: z.number() }),
  z.object({ $: z.literal("end"), end: END, left: z.boolean().optional() }),
]);
export type FromKeeper = z.infer<typeof FROM_KEEPER>;

// hello: the newest one owns the link; most: seen from here; ack: it has the end
export type ToKeeper = { $: "hello" } | { $: "most"; memory: number } | { $: "start" } | { $: "stop"; by: By } | { $: "ack" };

export function from_keeper(line: string): FromKeeper | null {
  return FROM_KEEPER.safeParse(parse(line)).data ?? null;
}

const OF = { asked: z.number().optional(), stays: z.boolean().optional(), waits: z.boolean().optional(), id: RECORD.shape.id, mon: RECORD.shape.mon, submon: RECORD.shape.submon, tag: RECORD.shape.tag, name: RECORD.shape.name, command: z.string(), cwd: z.string(), since: z.number() };

// one that runs, as its computer tells it to a server someone looks at; cpu:
// a fraction of all cores; memory: bytes, 0 where it can't be measured; most:
// its most memory so far; last: the last line it printed; left: it ended, and
// what it left running goes on; unstopped: its Stop couldn't end all of it
export const GOING = z.object({ ...OF, left: z.boolean().optional(), unstopped: z.boolean().optional(), port: z.number().optional(), cpu: z.number(), memory: z.number(), most: z.number().optional(), last: z.string() });
export type Going = z.infer<typeof GOING>;

// used: its average cpu and its most memory, as GOING's
export const RAN = z.object({ ...OF, at: z.number(), how: HOW, used: z.object({ cpu: z.number(), memory: z.number() }).optional() });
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

export type Uses = { cpu: number; memory: number };

// what the pages show. device: "" is the server's computer; away: it can't be
// asked now, so its figures are not known
type Shown = { name: string; device: string; submon_name?: string } & Pick<Going, "asked" | "stays" | "waits">;
export type RunningRow = Shown & { [K in keyof Pick<Going, "id" | "mon" | "submon" | "since">]: Going[K] } & { use: Uses | null; last: string; away?: boolean } & Pick<Going, "port" | "left" | "unstopped">;
export type EndedRow = Shown & Pick<Ran, "id" | "mon" | "submon" | "since" | "at" | "how">;

export type EndedCount = Pick<Ran, "mon" | "submon"> & { submon_name?: string; n: number; cut: number; last: number };

// before: the last row shown; submon: null for the mon's own
const BEFORE = z.object({ at: z.number(), id: z.string() }).optional();
export const ENDED_ASK = z.union([
  z.object({ ids: z.array(z.string()) }),
  z.object({ by: z.object({ mon: RECORD.shape.mon, submon: RECORD.shape.submon.unwrap().nullable() }), since: z.number(), before: BEFORE }),
  z.object({ words: z.string().trim().min(1), mon: RECORD.shape.mon.optional(), before: BEFORE }),
  z.object({ cut: z.literal(true), mon: RECORD.shape.mon.optional(), before: BEFORE }),
]);
export type EndedAsk = z.infer<typeof ENDED_ASK>;

// days: how long an ended command is kept, 0 for ever
export type EndedPage = { rows: EndedRow[]; more: boolean; days: number };

// in bytes, °C and fractions; null: the computer doesn't tell
export type Reading = {
  temp: number | null;
  cpu: number | null;
  memory: { total: number; free: number } | null;
  disk: { total: number; used: number; free: number } | null;
};

// what the mons, Monland itself and the rest use, which add up to its cpu and
// memory; a mon's has its submons', which are each without those it leads
export type Shares = Uses & { mons: Array<{ mon: Going["mon"]; submons: Array<{ submon: NonNullable<Going["submon"]> } & Uses> } & Uses>; monland: Uses; others: Uses };

export type OutsideRow = Outside & { device: string };

// cut: the newest of the cuts in the last 24 hours
export type RunningPage = { pc: Reading; shares: Shares | null; running: RunningRow[]; outside: OutsideRow[]; counts: EndedCount[]; cut: EndedRow[]; cuts: number };

export type Passed = { at: number; updated: boolean };

export type CommandPage = Opened & { row: RunningRow | EndedRow; command: string; cwd: string; passed: Passed[]; most?: number; average?: number };
