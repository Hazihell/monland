// A command's keeper (core/commands/keeper.ts) and its reader talk over a
// socket in the command's folder, one JSON message a line. A keeper outlives
// the program that started it, so either side may run an older one than the
// other: a message a side doesn't know is ignored, and fields are only added.

import { z } from "zod";
import { parse } from "../lib/json.ts";

const BY = z.enum(["owner", "mon"]);
export type By = z.infer<typeof BY>;

// since: when it started; cut: its keeper ended before it did
const HOW = z.discriminatedUnion("$", [
  z.object({ $: z.literal("exit"), code: z.number(), signal: z.string().optional() }),
  z.object({ $: z.literal("stopped"), by: BY }),
  z.object({ $: z.literal("cut") }),
]);

// end.json; unsaved: the end of its output isn't in out.log; pid, cpu: its
// shell's, and the CPU time in µs it and the children it waited for took
export const END = z.object({ since: z.number(), at: z.number(), how: HOW.catch({ $: "cut" }), unsaved: z.boolean().optional(), pid: z.number().optional(), cpu: z.number().optional() });
export type End = z.infer<typeof END>;

// command.json; id: that of the request that asked for it; tag: what a run
// timer started it with; task_index: which of its submon's tasks it is for
export const RECORD = z.object({
  id: z.string(), mon: z.string().brand<"MonId">(), submon: z.string().brand<"SubmonId">().optional(), task_index: z.number().optional(), tag: z.string().optional(),
  command: z.string(), cwd: z.string(), device: z.string().brand<"DeviceName">(), since: z.number(), unit: z.string(),
});
type Asked = z.infer<typeof RECORD>;

export type Command = Asked & { state: { $: "running"; since: number } | ({ $: "ended" } & End) };

// start.json, which the keeper removes before it starts the command, as env
// may hold secrets
export type Start = { argv: string[]; cwd: string; env: Record<string, string | undefined>; unit: string; sock: string };

const FROM_KEEPER = z.discriminatedUnion("$", [
  z.object({ $: z.literal("welcome"), pid: z.number().nullable() }),
  z.object({ $: z.literal("end"), end: END }),
]);
export type FromKeeper = z.infer<typeof FROM_KEEPER>;

// hello: the newest one owns the link; ack: it has the end
export type ToKeeper = { $: "hello" } | { $: "stop"; by: By } | { $: "ack" };

export function from_keeper(line: string): FromKeeper | null {
  return FROM_KEEPER.safeParse(parse(line)).data ?? null;
}
