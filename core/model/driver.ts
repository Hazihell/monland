// Driver
// ======
// What runs a model's work in a holder (Hold), whichever provider it is: a
// driver is given the launch and the holder's Io, and runs until the work is
// done. The holder keeps the rest: the socket to the server, what was told
// and not acked, the log. Model picks a launch's driver.
import { z } from "zod";
import type { Within } from "../commands/commands.ts";
import type { Out, Spec } from "../../protocol/model.ts";
import type { Calling, Ev } from "../../protocol/hold.ts";

// the credential a run uses: a plan's sign-in folder, or the server's API
// key for its provider (Config's keys); id: the account's name
// (Config.claude_accounts)
const ACCOUNT = z.discriminatedUnion("kind", [
  z.object({ provider: z.string(), id: z.string(), kind: z.literal("plan"), dir: z.string() }),
  z.object({ provider: z.string(), id: z.string(), kind: z.literal("key"), dir: z.null() }),
]);

const BLOCKS = z.array(z.object({ text: z.string(), mark: z.boolean() }));

// a run's launch: the holder's folder; its account, model (an API id; "":
// the account's default, Claude Code's only), effort and speed ("": the
// model's default); its system prompt, the part every submon of its kind
// shares (it ends a cache entry) and its own; its context, which the
// provider keeps: the session it resumes, "" for a new one, the blocks a
// new one's first message starts with, then the blocks this run's first
// message starts with, new or resumed, before the holder's first message,
// and the task it's told again after each compaction, "" for none;
// the folder the provider's own tools work in (null: none); write: false
// denies its edit tools; Monland's tools, each run through io.call; the
// web searches a request may make; whose: the submon it runs for
export const LAUNCH = z.object({
  account : ACCOUNT,
  model   : z.string(),
  effort  : z.string(),
  speed   : z.string(),
  system  : z.string(),
  own     : z.string(),
  context : z.object({ resume: z.string(), first: BLOCKS, run: BLOCKS.default([]), task: z.string().default("") }),
  cwd     : z.string().nullable(),
  write   : z.boolean(),
  web     : z.number(),
  whose   : z.object({ mon: z.string(), submon: z.string() }).optional(),
});
export type Launch = z.infer<typeof LAUNCH> & { dir: string; tools: Spec[] };

// the messages for the model, each once: pending, whether one waits to be
// taken; next, the next one, waiting for it (null: closed, no more come);
// close, the run takes no more, so a message sent after goes to the next
export type Inbox = { pending: () => boolean; next: () => Promise<string | null>; close: () => void };

// emit: an event told to the server and logged; call: one of Monland's
// tools (Launch.tools), run once; context: what the server adds to the
// context now; commands: where the provider's own shell commands are told, so
// they are kept and seen
export type Io = {
  emit    : (ev: Ev) => void;
  inbox   : Inbox;
  call    : (call: Calling) => Promise<Out>;
  context : () => string;
  commands: Within;
};

// what a run is told again once its provider compacted its context, whose
// summary keeps nothing whole: its task and what the server adds to the
// context now; "" for nothing
export function retold(launch: Launch, io: Io): string {
  return [launch.context.task === "" ? "" : "Your task, as you were first given it:\n\n" + launch.context.task, io.context().trim()].filter((t) => t !== "").join("\n\n");
}

export type End = { ok: boolean; text: string };

export type Driver = (launch: Launch, io: Io) => Promise<End>;
