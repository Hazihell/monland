// Subagents
// =========
// The subagent tool: an agent's workers, each on one task, each a session
// of a provider, which Sessions runs, through restarts.
// A task's options make its launch: its model and effort (by default its
// agent's) pick its provider and account; context, the parts of its
// agent's context it starts with (Brief: memory, mcp and browser pick
// three of them one by one); repo, a worktree of its own on a new branch
// (troop/<name> unless named), or (write false) on none, its edit tools
// denied; without one, a folder of its own; report, whether its end wakes
// its agent (by default it does, unless a script started it); ephemeral,
// archived once its run is over; subagents, a lead: it gets this tool and
// the schedule tool too, reporting to it the workers it starts, which lead
// none, so a tree is at most two subagents deep. Every task is checked
// before any starts, and none starts while the computer is nearly out of
// memory (Capacity); how many to start is the caller's call. The rest of what
// the tool does is Sessions'.

import * as fs from "node:fs";
import * as path from "node:path";
import type { Block, Out } from "./protocol/model.ts";
import { Brief, PARTS, type Part } from "./Brief.ts";
import { Browser, MEDIA } from "./Browser.ts";
import * as config from "./Config.ts";
import type { Launch } from "./Driver.ts";
import { list, rec, text_of } from "./lib/json.ts";
import { DeviceTools } from "./DeviceTools.ts";
import * as Names from "./Names.ts";
import { Pick, type Vendor } from "./lib/pick.ts";
import { Providers } from "./Providers.ts";
import * as Prompts from "./Prompts.ts";
import { Capacity } from "./Capacity.ts";
import { transients } from "./Service.ts";
import { Session, type Report } from "./Session.ts";
import { Setup } from "./Setup.ts";
import { DIR, NAME, Sessions } from "./Sessions.ts";
import { Team } from "./Team.ts";
import { SEARCHES, type By, type Tools } from "./Tools.ts";
import { Worktree } from "./Worktree.ts";

// a task's own model and effort, null for its agent's
type Role = { model: string | null; effort: string | null };

// a task checked: its name, model and effort as its agent's pick makes
// them, its account, the parts of its context, the repo's top folder ("":
// none), its base and its new branch ("": none)
type Task = { task: string; name: string; role: Role; pick: Pick; account: Launch["account"]; parts: Set<Part>; repo: string; base: string; branch: string; write: boolean; report: Report; ephemeral: boolean; lead: boolean };

// each vendor's account for an agent whose Claude account is claude
const ACCOUNTS: Record<Vendor, (claude: string) => Launch["account"]> = {
  "claude-sub" : (claude) => ({ provider: "claude", id: claude, kind: "plan", dir: config.claude_dir(claude) }),
  "claude-api" : () => ({ provider: "claude", id: "key", kind: "key", dir: null }),
  "openai-sub" : () => ({ provider: "openai", id: "chatgpt", kind: "plan", dir: config.CODEX_HOME }),
  "openai-api" : () => ({ provider: "openai", id: "key", kind: "key", dir: null }),
};

// a repo's work needs a provider with tools of its own in a folder
const OWN_TOOLS: Vendor[] = ["claude-sub", "openai-sub"];

// the server's: its tools; an agent's view now, or why there's none; its
// pick, null for no such agent
const HOOKS = {
  tools : null as Tools | null,
  view  : (_agent: string) => Promise.resolve<Block[] | string>([]),
  pick  : (_agent: string): Pick | null => null,
};

export namespace Subagents {

  export function boot(tools: Tools, view: typeof HOOKS.view, pick: typeof HOOKS.pick): void {
    Object.assign(HOOKS, { tools, view, pick });
  }

  // each offered model's efforts, for the tool's description
  export function efforts(): string {
    const by = new Map<string, string[]>();
    for (const [, m] of Pick.models(config.OFFER.vendors, config.OFFER.models)) {
      const levels = m.efforts.length === 0 ? "none to set" : m.efforts.join(", ");
      by.set(levels, [...new Set([...by.get(levels) ?? [], m.label])]);
    }
    return [...by].map(([levels, labels]) => labels.join(", ") + ": " + levels).join("; ");
  }

  // the subagent tool, for its agent, a script whose token calls it as
  // that agent's, or a lead of that agent's
  export async function tool(agent: string, args: Record<string, unknown>, by: By): Promise<Out> {
    if (text_of(args.action, "") !== "start") {
      return Sessions.act(agent, args, by);
    }
    const script = by.as === "script" ? by.token : "";
    const lead = by.as === "subagent" ? by.id : null;
    const tasks = checked(agent, args.tasks, script, lead);
    if (typeof tasks === "string") {
      return { text: tasks, fail: true };
    }
    const view = tasks.some((t) => t.parts.has("view")) ? await HOOKS.view(agent) : [];
    if (typeof view === "string") {
      return { text: view + " Nothing started.", fail: true };
    }
    const no = Capacity.refused(Capacity.now(agent, lead));
    if (no !== null) {
      return { text: no, fail: true };
    }
    const made = tasks.map((t) => start(agent, t, t.parts.has("view") ? view : [], script, lead));
    const ids = made.flatMap((m) => (typeof m === "string" ? [] : [m.id]));
    Sessions.begin(ids);
    const said = made.map((m, k) => {
      const t = tasks[k];
      const s = typeof m === "string" ? null : Session.get(m.id);
      // its context, said when it isn't the default's
      const context = t.parts.size === 0 ? "bare" : PARTS.some((p) => !t.parts.has(p) && (p !== "view" || t.repo === "")) ? "context: " + PARTS.filter((p) => t.parts.has(p)).join(", ") : null;
      const knobs = [t.pick.model, t.pick.effort === "" ? null : "effort " + t.pick.effort, t.parts.has("view") ? "your view" : null, context, t.repo === "" ? null : (t.branch === "" ? "read-only" : "branch " + t.branch) + " in " + t.repo, t.report === "none" ? "reports to no one" : null, t.ephemeral ? "ephemeral" : null, t.lead ? "leads workers of its own" : null].filter((x) => x !== null);
      return typeof m === "string" ? t.name + " not started: " + m : s?.status === "failed" ? t.name + " didn't start: " + (Session.run(m.id)?.why ?? "") : t.name + " (" + knobs.join(", ") + ")";
    });
    const live = made.flatMap((m) => (typeof m === "string" || Session.get(m.id)?.status === "failed" ? [] : [m]));
    const any = live.length > 0;
    const repos = [...new Set(live.flatMap((m) => (m.repo === "" ? [] : [m.repo])))];
    // a lead asks no one: setups are its agent's to agree with the user
    const asks = lead !== null ? [] : repos.filter((r) => Setup.mark_asked(agent, r)).map((repo) => "\n\n" + Prompts.prompt("subagents-setup", { repo }));
    const started = live.map((m) => ({ id: m.id, name: m.name }));
    return { text: (any ? "Started " : "") + said.join("; ") + "." + (any ? " This computer now: " + Capacity.said(Capacity.now(agent, lead)) + "." : "") + asks.join(""), fail: !any, data: { started } };
  }

  // the parts of its context a task starts with: those context names ([]:
  // none, a bare worker), else today's, which memory (its agent's view: by
  // default only without a repo), mcp and browser pick; or why not
  function parts_of(t: Record<string, unknown>, repo: boolean): Set<Part> | string {
    const one = (["memory", "mcp", "browser"] as const).find((k) => t[k] !== undefined);
    if (t.context !== undefined && one !== undefined) {
      return "give context or " + one + ", not both: context names every part it starts with";
    }
    if (t.context !== undefined) {
      const named = Array.isArray(t.context) ? t.context.map((x) => text_of(x)) : null;
      const bad = named?.find((p) => !(PARTS as readonly string[]).includes(p));
      if (named === null || bad !== undefined) {
        return (bad === undefined ? "context is a list of parts" : "no context part " + JSON.stringify(bad)) + ": of " + PARTS.join(", ") + "; [] for none";
      }
      return new Set(named as Part[]);
    }
    const view = typeof t.memory === "boolean" ? t.memory : !repo;
    const off = new Set<Part>([...(view ? [] : ["view" as const]), ...(t.mcp === false ? ["mcp" as const] : []), ...(t.browser === false ? ["browser" as const] : [])]);
    return new Set(PARTS.filter((p) => !off.has(p)));
  }

  // the tasks given, each checked, or why one can't start (then none does);
  // lead: the lead giving them, null for its agent
  function checked(agent: string, given: unknown, script: string, lead: string | null): Task[] | string {
    const a = Team.get(agent);
    const base = HOOKS.pick(agent);
    if (a === null || base === null) {
      return "No agent " + agent + ".";
    }
    const all = list(given);
    if (all.length === 0) {
      return "No tasks. Nothing started.";
    }
    if (!transients()) {
      return "Subagents run as systemd user units, and systemd-run isn't here. Nothing started.";
    }
    const taken = new Set(Session.list(agent).map((s) => s.name));
    // each task's branch and its repo's git folder, so no two clash
    const branches: Array<{ git: string; branch: string }> = [];
    const offered = new Set(Pick.models(config.OFFER.vendors, config.OFFER.models).map(([, m]) => m.label));
    const out: Task[] = [];
    for (const [k, x] of all.entries()) {
      const t: Record<string, unknown> = typeof x === "string" ? { task: x } : rec(x) ? x : {};
      const task = typeof t.task === "string" ? t.task.trim() : "";
      const role: Role = { model: t.model === undefined ? null : text_of(t.model, "null"), effort: t.effort === undefined ? null : text_of(t.effort, "null") };
      const name = t.name === undefined ? fresh(taken) : text_of(t.name, "").trim();
      const repo = t.repo === undefined ? "" : text_of(t.repo, "").trim();
      const top = repo === "" ? { dir: "", git: "" } : Worktree.top(DeviceTools.home(repo));
      const pick = role.model !== null && !offered.has(role.model) ? null : picked(base, role);
      const vendor = pick?.vendor;
      const bad = task === "" ? "no task text" :
        !NAME.test(name) ? "a name is 1 to 40 lowercase letters, digits and dashes" :
        taken.has(name) ? "you have a subagent " + name + " already: pick another name, or leave it out" :
        pick === null || vendor === undefined ? "no model " + (role.model ?? base.model) + "; one of " + [...offered].join(", ") :
        no_effort(base, role) ?? ("why" in top ? top.why : repo !== "" && !OWN_TOOLS.includes(vendor) ? pick.model + " has no tools of its own to work on a repo with: pick a model on a Claude or ChatGPT plan" : null);
      if (bad !== null || pick === null || "why" in top) {
        return refused(k, task, bad ?? "");
      }
      const parts = parts_of(t, top.dir !== "");
      const report = t.report === undefined ? (script === "" ? "agent" : "none") : t.report === "agent" || t.report === "none" ? t.report : null;
      if (typeof parts === "string" || report === null || (t.ephemeral !== undefined && typeof t.ephemeral !== "boolean")) {
        return refused(k, task, typeof parts === "string" ? parts : report === null ? "report is agent or none" : "ephemeral is true or false");
      }
      const no_lead = t.subagents !== undefined && typeof t.subagents !== "boolean" ? "subagents is true or false" : t.subagents !== true ? null : lead !== null ? "your workers lead none: subagents is your agent's to give" : t.ephemeral === true ? "a lead isn't ephemeral: its runs end while its workers work" : null;
      if (no_lead !== null) {
        return refused(k, task, no_lead);
      }
      const write = t.write !== false;
      const named = text_of(t.branch, "").trim();
      const branch = top.dir !== "" && write ? named || "troop/" + name : "";
      const other = branch === "" ? undefined : branches.find((b) => b.git === top.git && Worktree.clash(b.branch, branch))?.branch;
      const no_branch = named !== "" && branch === "" ? (top.dir === "" ? "branch needs a repo: without one it works in a folder of its own" : "branch needs write true: with write false it works on no branch") :
        branch === "" ? null :
        other !== undefined ? "another of these tasks works on branch " + other + " in this repo" + (other === branch ? " already: give each its own" : ", so git can't keep " + branch + " beside it: pick another name") :
        Worktree.taken(top.dir, branch);
      if (no_branch !== null) {
        return refused(k, task, no_branch);
      }
      taken.add(name);
      branches.push({ git: top.git, branch });
      out.push({ task, name, role, pick, account: ACCOUNTS[pick.vendor](a.claude), parts, repo: top.dir, base: top.dir === "" ? "" : Worktree.named(top.dir, text_of(t.base ?? "", "").trim() || "HEAD"), branch, write, report, ephemeral: t.ephemeral === true, lead: t.subagents === true });
    }
    return out;
  }

  function refused(k: number, task: string, why: string): string {
    return "Task " + (k + 1) + (task === "" ? "" : " (" + JSON.stringify(task.length > 60 ? task.slice(0, 60) + "…" : task) + ")") + ": " + why + ". Nothing started.";
  }

  // the agent's pick on the task's model, and that model; null: it isn't
  // offered
  function on_model(base: Pick, role: Role): { given: Pick; model: ReturnType<typeof Pick.model> } | null {
    const given = role.model === null ? base : Pick.to_model(base, role.model, config.OFFER.vendors, config.OFFER);
    return given === null ? null : { given, model: Pick.model(given.vendor, given.model) };
  }

  // why a task can't run at its effort
  function no_effort(base: Pick, role: Role): string | null {
    const model = on_model(base, role)?.model;
    return role.effort === null || model === undefined || Pick.offers(model, role.effort) ? null : Pick.no_effort(model, role.effort);
  }

  // the agent's pick with the task's model and effort (an effort its model
  // doesn't have: its model's default); null: its model isn't offered
  function picked(base: Pick, role: Role): Pick | null {
    const on = on_model(base, role);
    if (on === null) {
      return null;
    }
    return role.effort === null || on.model === undefined ? on.given : Pick.on({ ...on.given, effort: role.effort }, on.given.vendor, on.model);
  }

  // a worktree with skills in .agents/skills that Claude Code doesn't
  // list, as it lists only .claude/skills (Codex lists both)
  function unlisted(folder: string): boolean {
    const at = (p: string) => {
      try {
        return fs.realpathSync(path.join(folder, p));
      } catch {
        return null;
      }
    };
    const agents = at(".agents/skills");
    return agents !== null && at(".claude/skills") !== agents;
  }

  // where its instructions are, when its harness doesn't load them: none
  // on an API key (Montroop's loop), and Claude Code not a worktree's
  // unlisted skills
  function instructions(t: Task, folder: string): string {
    if (t.account.kind === "key") {
      return "\n" + Prompts.prompt("instructions");
    }
    return t.account.provider === "claude" && t.repo !== "" && unlisted(folder) ? "\n" + Prompts.prompt("subagent-skills") : "";
  }

  // a name none of the agent's subagents has: an adjective and an animal
  function fresh(taken: Set<string>): string {
    for (;;) {
      const name = Names.name_random();
      if (!taken.has(name)) {
        return name;
      }
    }
  }

  // a task's record and launch, its folder or worktree made; its holder not
  // launched yet. A string: why it can't be
  function start(agent: string, t: Task, view: Block[], script: string, lead: string | null): Session | string {
    const a = Team.get(agent);
    if (a === null) {
      return "No agent " + agent + ".";
    }
    const folder = path.join(DeviceTools.agent_dir(agent), "sessions", t.name);
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    const why = t.repo === "" ? (fs.existsSync(folder) ? folder + " exists already" : null) : t.branch === "" ? Worktree.detach(t.repo, t.base, folder) : Worktree.make(t.repo, t.base, t.branch, folder);
    if (why !== null) {
      return why;
    }
    fs.mkdirSync(folder, { recursive: true });
    const id = crypto.randomUUID().slice(0, 8);
    const dir = path.join(DIR, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (t.repo !== "") {
      Setup.arm(agent, t.repo, folder, dir);
    }
    const media = t.parts.has("browser") && Browser.make(dir, id) ? Prompts.prompt("subagent-browser", { media: path.join(dir, MEDIA) }) : "";
    const own = "Your folder on this server's computer, where your own tools work: " + folder + (t.repo === "" ? "" : ", a worktree of " + t.repo + (t.branch === "" ? " at " + t.base + " on no branch; your edit tools are denied" : " on your branch " + t.branch + " from " + t.base)) + "." + instructions(t, folder) + (media === "" ? "" : "\n" + media);
    const { system, first } = Brief.subagent(a, lead === null ? null : Session.get(lead)?.name ?? null, view, t.repo !== "", own, HOOKS.tools, t.parts, Providers.skills(t.account));
    const model = Pick.model(t.pick.vendor, t.pick.model)?.id ?? t.pick.model;
    const launch: Omit<Launch, "dir" | "tools"> = { account: t.account, model, effort: t.pick.effort, speed: t.pick.speed, system, own: "", context: { resume: "", first, run: [], brief: t.task }, cwd: folder, write: t.write, web: SEARCHES };
    const kit = { mcp: t.parts.has("mcp"), devices: t.parts.has("devices"), skills: t.parts.has("skills"), lead: t.lead };
    return Sessions.subagent({ id, name: t.name, agent, repo: t.repo, base: t.base, branch: t.branch, worktree: folder, provider: t.account.provider, account: t.account.id, model, effort: t.pick.effort, memory: t.parts.has("view") ? 1 : 0, write: t.write ? 1 : 0, dir, script, parent: lead ?? "", report: t.report, ephemeral: t.ephemeral ? 1 : 0 }, { job: launch, ...kit }, t.task);
  }

}
