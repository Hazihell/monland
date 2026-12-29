import * as fs from "node:fs";
import type { Said } from "../../protocol/model.ts";
import { SHARE } from "../../lib/env.ts";
import AGENTS_MD from "../../prompts/agents-md.md" with { type: "text" };
import CONTINUE from "../../prompts/continue.md" with { type: "text" };
import DEVICE from "../../prompts/device.md" with { type: "text" };
import DEVICE_SHELL from "../../prompts/device-shell.md" with { type: "text" };
import DEVICES from "../../prompts/devices.md" with { type: "text" };
import DEVICES_NONE from "../../prompts/devices-none.md" with { type: "text" };
import DEVICES_SHARED from "../../prompts/devices-shared.md" with { type: "text" };
import GO_ON from "../../prompts/go-on.md" with { type: "text" };
import HELLO from "../../prompts/hello.md" with { type: "text" };
import INSTRUCTIONS from "../../prompts/instructions.md" with { type: "text" };
import GOAL from "../../prompts/goal.md" with { type: "text" };
import GOAL_ASK from "../../prompts/goal-ask.md" with { type: "text" };
import GOAL_NO from "../../prompts/goal-no.md" with { type: "text" };
import JOBS from "../../prompts/jobs.md" with { type: "text" };
import LEAF from "../../prompts/leaf.md" with { type: "text" };
import MERGE from "../../prompts/merge.md" with { type: "text" };
import MESSAGE from "../../prompts/message.md" with { type: "text" };
import MESSAGE_WORKING from "../../prompts/message-working.md" with { type: "text" };
import NOT_SUMMARIZED from "../../prompts/not-summarized.md" with { type: "text" };
import OVER from "../../prompts/over.md" with { type: "text" };
import MON from "../../prompts/mon.md" with { type: "text" };
import OVERVIEW from "../../prompts/overview.md" with { type: "text" };
import PROMPT from "../../prompts/prompt.md" with { type: "text" };
import CAPACITY from "../../prompts/capacity.md" with { type: "text" };
import RECONNECTED from "../../prompts/reconnected.md" with { type: "text" };
import RESTARTED from "../../prompts/restarted.md" with { type: "text" };
import TURN_DIED from "../../prompts/turn-died.md" with { type: "text" };
import SENDERS from "../../prompts/senders.md" with { type: "text" };
import SIGNED_IN from "../../prompts/signed-in.md" with { type: "text" };
import SKILLS from "../../prompts/skills.md" with { type: "text" };
import SLASH from "../../prompts/slash.md" with { type: "text" };
import STEER from "../../prompts/steer.md" with { type: "text" };
import SUBMON from "../../prompts/submon.md" with { type: "text" };
import SUBMON_BROWSER from "../../prompts/submon-browser.md" with { type: "text" };
import SUBMON_SKILLS from "../../prompts/submon-skills.md" with { type: "text" };
import SUBMON_VIEW from "../../prompts/submon-view.md" with { type: "text" };
import SUBMONS_SETUP from "../../prompts/submons-setup.md" with { type: "text" };
import SUMMARY from "../../prompts/summary.md" with { type: "text" };
import SUMMARY_MON from "../../prompts/summary-mon.md" with { type: "text" };
import CONVERSATION from "../../prompts/conversation.md" with { type: "text" };
import TEAM from "../../prompts/team.md" with { type: "text" };
import TURN from "../../prompts/turn.md" with { type: "text" };
import VIEW from "../../prompts/view.md" with { type: "text" };
import YOU from "../../prompts/you.md" with { type: "text" };

// the fixed prompts, each read from its file in SHARE, which the
// installer writes again each time, else the copy built in: the base of
// every mon's system prompt (prompt), what the view is (view: a
// mon's own, or its submon's), where a folder's instructions are, for
// a reader whose harness doesn't load them (agents-md), the owner's
// instructions for all mons (instructions), the summary prompt, every
// summary's and nothing else (summary: with one prompt for both, a turn
// sometimes came back a summary), the parts the system prompt is laid out
// with, a mon's default prompt, the goal check's, a new install's first
// reply, and the fixed text of each turn's and each summary's request
const BUILT = { "agents-md": AGENTS_MD, capacity: CAPACITY, continue: CONTINUE, conversation: CONVERSATION, device: DEVICE, "device-shell": DEVICE_SHELL, devices: DEVICES, "devices-none": DEVICES_NONE, "devices-shared": DEVICES_SHARED, "go-on": GO_ON, goal: GOAL, "goal-ask": GOAL_ASK, "goal-no": GOAL_NO, hello: HELLO, instructions: INSTRUCTIONS, jobs: JOBS, leaf: LEAF, merge: MERGE, message: MESSAGE, "message-working": MESSAGE_WORKING, mon: MON, "not-summarized": NOT_SUMMARIZED, over: OVER, overview: OVERVIEW, prompt: PROMPT, reconnected: RECONNECTED, restarted: RESTARTED, senders: SENDERS, "signed-in": SIGNED_IN, skills: SKILLS, slash: SLASH, steer: STEER, submon: SUBMON, "submon-browser": SUBMON_BROWSER, "submon-skills": SUBMON_SKILLS, "submon-view": SUBMON_VIEW, "submons-setup": SUBMONS_SETUP, summary: SUMMARY, "summary-mon": SUMMARY_MON, team: TEAM, turn: TURN, "turn-died": TURN_DIED, view: VIEW, you: YOU };

type Which = keyof typeof BUILT;

export function prompt(which: Which, vars: Record<string, string> = {}): string {
  let text = "";
  try {
    text = fs.readFileSync(SHARE + "/" + which + ".md", "utf8").trim();
  } catch {}
  return fill(text || BUILT[which].trim(), vars);
}

// one pass: a value put in is never filled again
export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => (Object.hasOwn(vars, key) ? vars[key] : all));
}

// the names a new message's sender goes by (senders.md: "key: name" lines)
export function sender(key: "user" | "app" | "timer" | "job" | "mon"): string {
  const line = prompt("senders").split("\n").find((l) => l.startsWith(key + ":"));
  return line === undefined ? key : line.slice(key.length + 1).trim();
}

export function labeled(said: Said, working = false): string {
  return prompt(working ? "message-working" : "message", { from: said.from }) + (working ? "\n" : "\n\n") + said.text;
}
