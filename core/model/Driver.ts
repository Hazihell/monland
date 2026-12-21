// Driver
// ======
// What runs a model's work in a holder (Hold), whichever provider it is: a
// driver is given the launch and the holder's Io, and runs until the work is
// done. The holder keeps the rest: the socket to the server, what was told
// and not acked, the log. Providers picks a launch's driver.
import type { Block, Out, Spec } from "../../protocol/model.ts";
import type { Calling, Ev } from "../../protocol/Wire.ts";

// the credential a run uses: a plan's sign-in folder, or the server's API
// key for its provider (Config's keys); id: the account's name
// (Config.claude_accounts)
type Account = { provider: string; id: string } & ({ kind: "plan"; dir: string } | { kind: "key"; dir: null });

// a run's launch: the holder's folder; its account, model (an API id; "":
// the account's default, Claude Code's only), effort and speed ("": the
// model's default); its system prompt, the part every submon of its kind
// shares (it ends a cache entry) and its own; its context, which the
// provider keeps: the session it resumes, "" for a new one, the blocks a
// new one's first message starts with, then the blocks this run's first
// message starts with, new or resumed, before the holder's first message,
// and the task it's told again after each compaction, "" for none;
// the folder the provider's own tools work in (null: none); write: false
// denies its edit tools; Monhive's tools, each run through io.call; the
// web searches a request may make
export type Launch = {
  dir     : string;
  account : Account;
  model   : string;
  effort  : string;
  speed   : string;
  system  : string;
  own     : string;
  context : { resume: string; first: Block[]; run: Block[]; task: string };
  cwd     : string | null;
  write   : boolean;
  tools   : Spec[];
  web     : number;
};

// the messages for the model, each once: pending, whether one waits to be
// taken; next, the next one, waiting for it (null: closed, no more come);
// close, the run takes no more, so a message sent after goes to the next
export type Inbox = { pending: () => boolean; next: () => Promise<string | null>; close: () => void };

// emit: an event told to the server and logged; call: one of Monhive's
// tools (Launch.tools), run once; context: what the server adds to the
// context now
export type Io = {
  emit    : (ev: Ev) => void;
  inbox   : Inbox;
  call    : (call: Calling) => Promise<Out>;
  context : () => string;
};

// what a run is told again once its provider compacted its context, whose
// summary keeps nothing whole: its task and what the server adds to the
// context now; "" for nothing
export function retold(launch: Launch, io: Io): string {
  return [launch.context.task === "" ? "" : "Your task, as you were first given it:\n\n" + launch.context.task, io.context().trim()].filter((t) => t !== "").join("\n\n");
}

export type End = { ok: boolean; text: string };

export type Driver = (launch: Launch, io: Io) => Promise<End>;
