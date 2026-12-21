import type { Block } from "../../protocol/model.ts";
import * as Pins from "../pins/pins.ts";
import { Prompts } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import type { MonId } from "../../lib/ids.ts";

// the parts of a submon's context it may start with: its mon's view
// (and the memory tools on it), the pins, the devices (and their tools),
// their skills (and the skill tool), the devices' MCP tools, a headless
// browser; none at all: a bare submon
export const PARTS = ["view", "pins", "devices", "skills", "mcp", "browser"] as const;

export type Part = (typeof PARTS)[number];

// what a submon is told beside its view
export namespace Brief {
  // a submon's system prompt, the same for its mon's submons of the
  // same parts so they share a cache entry, and its first message's blocks
  // before its task: those of its parts (view: its mon's, after what it
  // is, given with the view part only; skills: the devices' but those in
  // the folders own_skills names, which its provider lists itself), and
  // own, where it works. With a repo the view ends the system prompt: a
  // worktree's instructions, named by its path, come first in the first
  // message. A bare one (no parts) is told only how to report: to its
  // mon, or to the lead (its name) that started it
  export function submon(mon: { id: MonId; name: string }, lead: string | null, view: Block[], repo: boolean, own: string, tools: Tools | null, parts: ReadonlySet<Part>, own_skills: ReadonlySet<string>): { system: string; first: Block[] } {
    const by = lead === null ? mon.name + ", one of the user's mons (their AI agents in Monhive)," : lead + ", a submon of " + mon.name + " (one of the user's mons, their AI agents in Monhive),";
    const intro = Prompts.prompt("submon", { by, to: lead ?? mon.name });
    if (parts.size === 0) {
      return { system: intro, first: [] };
    }
    const pins = parts.has("pins") ? Pins.block(mon.id, false).text.trim() : "";
    const told = view.length === 0 ? [] : [{ text: Prompts.prompt("view", { whose: mon.name + "'s", who: mon.name, its: "its" }) + "\n\n" + Prompts.prompt("submon-view") + "\n\n", mark: false }, ...view];
    const shared = [intro, pins, ...(repo ? told.map((b) => b.text.trim()) : [])].filter((t) => t !== "").join("\n\n");
    const dir = tools === null ? undefined : Tools.mon_of(tools, mon.id)?.mem.dir;
    const kit = tools === null || dir === undefined ? [] : [...(parts.has("devices") ? [Tools.devices(tools, mon.id, dir, mon.name)] : []), ...(parts.has("skills") ? [Tools.skills(tools, own_skills)] : [])];
    return { system: shared, first: [...(repo ? [] : told), ...kit, { text: own + "\n\n", mark: false }] };
  }
}
