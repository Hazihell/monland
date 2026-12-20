import type { Block } from "./protocol/model.ts";
import * as Pins from "./Pins.ts";
import * as Prompts from "./Prompts.ts";
import { Todo } from "./Todo.ts";
import { Tools } from "./Tools.ts";

type Chat = { tools: Tools; id: string; dir: string };

// the parts of a subagent's context it may start with: its agent's view
// (and the memory tools on it), the pins, the devices (and their tools),
// their skills (and the skill tool), the devices' MCP tools, a headless
// browser; none at all: a bare worker
export const PARTS = ["view", "pins", "devices", "skills", "mcp", "browser"] as const;

export type Part = (typeof PARTS)[number];

const NONE: ReadonlySet<string> = new Set();

// an agent's turn, an agent's goal check; leader: leader mode's block, if
// on
type For =
  | { kind: "agent"; chat: Chat; leader: string | null }
  | { kind: "goal"; leader: string | null };

// what a worker is told beside its view, in one place for every kind
export namespace Brief {
  // after the view, before the call's own last block, in an order the
  // prompt cache keys on: pins, devices, skills, at work, todo, leader
  export function blocks(f: For): Block[] {
    const leader = f.leader === null ? [] : [{ text: f.leader, mark: false }];
    if (f.kind === "goal") {
      return leader;
    }
    const { tools, id, dir } = f.chat;
    return [Pins.block(id, true), Tools.devices(tools, id, dir, null), Tools.skills(tools, NONE), Tools.at_work(tools, id), Todo.block(id), ...leader];
  }

  // a subagent's system prompt, the same for its agent's subagents of the
  // same parts so they share a cache entry, and its first message's blocks
  // before its task: those of its parts (view: its agent's, after what it
  // is, given with the view part only; skills: the devices' but those in
  // the folders own_skills names, which its provider lists itself), and
  // own, where it works. With a repo the view ends the system prompt: a
  // worktree's instructions, named by its path, come first in the first
  // message. A bare one (no parts) is told only how to report: to its
  // agent, or to the lead (its name) that started it
  export function subagent(agent: { id: string; name: string }, lead: string | null, view: Block[], repo: boolean, own: string, tools: Tools | null, parts: ReadonlySet<Part>, own_skills: ReadonlySet<string>): { system: string; first: Block[] } {
    const by = lead === null ? agent.name + ", one of the user's AI agents in Montroop," : lead + ", a subagent of " + agent.name + " (one of the user's AI agents in Montroop),";
    const intro = Prompts.prompt("subagent", { by, agent: lead ?? agent.name });
    if (parts.size === 0) {
      return { system: intro, first: [] };
    }
    const pins = parts.has("pins") ? Pins.block(agent.id, false).text.trim() : "";
    const told = view.length === 0 ? [] : [{ text: Prompts.prompt("view", { whose: agent.name + "'s", who: agent.name, its: "its" }) + "\n\n" + Prompts.prompt("subagent-view") + "\n\n", mark: false }, ...view];
    const shared = [intro, pins, ...(repo ? told.map((b) => b.text.trim()) : [])].filter((t) => t !== "").join("\n\n");
    const dir = tools === null ? undefined : Tools.seat(tools, agent.id)?.mem.dir;
    const kit = tools === null || dir === undefined ? [] : [...(parts.has("devices") ? [Tools.devices(tools, agent.id, dir, agent.name)] : []), ...(parts.has("skills") ? [Tools.skills(tools, own_skills)] : [])];
    return { system: shared, first: [...(repo ? [] : told), ...kit, { text: own + "\n\n", mark: false }] };
  }
}
