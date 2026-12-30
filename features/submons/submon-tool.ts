// SubmonTool
// ==========
// The submon tool: a mon's submons, each on one task, each a session
// of a provider, which Submons runs, through restarts.
// A task's options make its launch: its model and effort (by default its
// mon's) pick its provider and account; parts, the parts of its
// mon's context it starts with (Brief: memory, mcp and browser pick
// three of them one by one); repo, a worktree of its own on a new branch
// (monland/<name> unless named), or (write false) on none, its edit tools
// denied; without one, a folder of its own; report, whether its end wakes
// its mon (by default it does, unless a script started it); ephemeral,
// archived once its run is over; lead, a lead: it gets this tool and
// the schedule tool too, reporting to it the submons it starts, which lead
// none, so a tree is at most two submons deep. Every task is checked
// before any starts, and none starts while the computer is nearly out of
// memory (Capacity); how many to start is the caller's call. The rest of what
// the tool does is Submons'.

import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { Block, Out } from "../../protocol/model.ts";
import { START_FIELDS } from "../../protocol/addon.ts";
import { Addons, type Linking } from "../../core/addons/addons.ts";
import { Brief, PARTS, type Part } from "./brief.ts";
import { Browser, MEDIA, MINUTES, Setup, Worktree } from "../../core/workspace/workspace.ts";
import * as config from "../../core/config/config.ts";
import type { Launch } from "../../core/model/model.ts";
import { DeviceTools } from "../../core/devices/devices.ts";
import * as Names from "./names.ts";
import { Pick, type Offer, type Vendor, VENDORS } from "../../lib/pick.ts";
import { Model, Models } from "../../core/model/model.ts";
import { Disk } from "../../core/disk/disk.ts";
import { Prompts, Team } from "../../core/team/team.ts";
import { type MonId, short_id, type SubmonId } from "../../lib/ids.ts";
import { Capacity } from "./capacity.ts";
import { transients } from "../../core/service/service.ts";
import { type Place, Submon, type Report } from "./submon.ts";
import { DIR, NAME, REQUEST, Submons } from "./runs.ts";
import { SEARCHES, tool_def, TURN_OVER, type By, type Tools } from "../../core/tools/tools.ts";
import { from_home } from "../../lib/env.ts";

const SETUP = "setup: what each new worktree of a repo runs before its first turn, so it doesn't start bare (no dependencies, no gitignored env files): repo and command set it, an empty command clears it, no command shows it, no repo lists them all. The command runs in the worktree with your shell, with MONLAND_REPO (the repo's main checkout) and MONLAND_WORKTREE set, for at most " + MINUTES + " minutes, after the gitignored files the repo's .worktreeinclude names are copied in; one that fails is told to the submon in its first message, with its last lines.";
const COMMAND = "Setup: a shell command, such as cp \"$MONLAND_REPO\"/.env* . 2>/dev/null; bun install --frozen-lockfile";

const OWN_LIST_WAIT = 10e3;

const ACTIONS = ["start", "send", "read", "stop", "list", "archive"] as const;

// a task's own model and effort, null for its mon's
type Role = { model: string | null; effort: string | null };

// a branch of its own, and its repo's git folder
type On = { git: string; branch: string };

// a task checked: its name, model and effort as its mon's pick makes
// them, its account, the parts of its context, and where it works, by the
// repo's top folder
type Task = { task: string; name: string; role: Role; pick: Pick; account: Launch["account"]; parts: Set<Part>; write: boolean; report: Report; ephemeral: boolean; lead: boolean; place: Place; on: On | null; id: SubmonId; given: Record<string, unknown> };

const STARTING = new Map<SubmonId, { mon: MonId; name: string; on: On | null }>();

// each vendor's account for a mon whose Claude account is claude
const ACCOUNTS: Record<Vendor, (claude: string) => Launch["account"]> = {
  "claude-sub" : (claude) => ({ provider: "claude", id: claude, kind: "plan", dir: config.claude_dir(claude) }),
  "claude-api" : () => ({ provider: "claude", id: "key", kind: "key", dir: null }),
  "openai-sub" : () => ({ provider: "openai", id: "chatgpt", kind: "plan", dir: config.CODEX_HOME }),
  "openai-api" : () => ({ provider: "openai", id: "key", kind: "key", dir: null }),
};

// a repo's work needs a provider with tools of its own in a folder
const OWN_TOOLS: Vendor[] = ["claude-sub", "openai-sub"];

// the server's: its tools; a mon's view now, or why there's none; its
// pick, null for no such mon
const HOOKS = {
  tools : null as Tools | null,
  view  : (_mon: MonId) => Promise.resolve<Block[] | string>([]),
  pick  : (_mon: MonId): Pick | null => null,
};

export namespace SubmonTool {

  export function boot(tools: Tools, view: typeof HOOKS.view, pick: typeof HOOKS.pick): void {
    Object.assign(HOOKS, { tools, view, pick });
  }

  function submon_info(lead: boolean): string {
    return "Your submons, each on one task, run on their own for as long as it takes, through server restarts, each in its own folder on this server's computer (with a repo, its own worktree), with that computer's tools of its provider (files, shell, web) and Monland's device tools. start: tasks, started at once in one call, their names returned at once; none starts while this computer is nearly out of memory. How many is your judgment: estimate what each needs from the project and the work (builds, installs, browsers and test suites take cores and gigabytes each; reading, searching and reviewing take little), leave room for other mons and the user's own work, mind the usage limits (many at once reach them sooner), and start fewer when unsure: more can start as these finish. Each turn, start and list tell this computer's free cores and memory and what the running ones use; list and read tell what each uses now and the most it used in its run (after a while, and kept once it ends), so you learn what a kind of task costs. It asks no one, and never waits on you while it runs: what it can't settle comes in its result. You get a message \"[Submon name] done: …\" with its last reply, its result, once its work is over" + (lead ? "" : " (a lead's, once none of its submons runs and no timer or message of its is left)") + ", \"failed: …\" at once" + (lead ? "" : " (a lead's submons go on)") + ", or \"stopped: …\" if someone else stops it; and \"[Submon name] says: …\" for each message it sends you while it works; " + (lead ? "each reaches you in your run, or starts your next run once this one is over, so end your run rather than wait for one, read it to check, or schedule a check. Your own result reaches your mon only once none of your submons runs and no timer or message of yours is left." : "each starts your turn, so don't wait for one, read it to check, or schedule a check.") + " send: a message (text) to it, by name: mode steer (default: into its work now) or queue (for its next run, once this one ends); to one done or stopped it starts a new run where it left off. A task, or a message that starts a run (queued, or to one done or stopped), that starts with a skill's /name invokes that skill as the user typing it would, on a Claude or ChatGPT plan: the user's skills and its provider's own. read: its state, what it waits on, what it uses, its result and its latest lines; after (a line's number) and n for its log from there. stop: stop it at once, with the commands it runs, a device's too (why: for its record; its folder stays)" + (lead ? "" : "; a lead's submons stop with it and its timers are cancelled, its run over or not") + ". list: your submons" + (lead ? "" : ", each lead's submons under it") + ", with what each uses, and this computer's free cores and memory. archive: remove its folder, worktree and branch once its work is merged or not wanted (force: even with commits or changes found nowhere else); a repo's gitignored paths that tools make again can be listed with `git config --add monland.rebuildable PATH` in the repo, so archiving deletes them" + (lead ? "." : "; a lead's submons are archived with it. " + SETUP);
  }

  function task_fields(lead: boolean) {
    return {
      task   : z.string().describe("Its whole brief: it knows only this, what the other options give it, and the pins."),
      name   : z.string().describe("1 to 40 lowercase letters, digits and dashes, none of " + (lead ? "your mon's" : "your") + " other submons'; by default a new one.").optional(),
      model  : z.string().describe("Its model, one offered here (latest-X: family X's latest as it starts); by default, " + (lead ? "your mon's" : "yours") + ". Set it only when the user asks for that model or vendor, since another vendor may cost more. A repo needs a Claude plan's model.").optional(),
      effort : z.string().describe("How hard it thinks, one of its model's own levels (" + efforts() + "); by default, as hard as " + (lead ? "your mon" : "you") + ", or its model's default level if it has no level of that name.").optional(),
      memory : z.boolean().describe("Whether it starts with " + (lead ? "your mon's" : "your") + " view and can zoom, search and date " + (lead ? "its" : "your") + " memory; by default true without a repo, false with one.").optional(),
      repo   : z.string().describe("A git repo's folder on this server's computer (~ is the home folder): it works in its own worktree, on a new branch (branch) from base. Without, in a folder of its own.").optional(),
      base   : z.string().describe("The ref its worktree starts from; by default the repo's HEAD.").optional(),
      branch : z.string().describe("With repo and write true: its new branch's name, one the repo doesn't have yet; default monland/<name>.").optional(),
      write  : z.boolean().describe("false: a worktree at base on no branch, its edit tools denied, removed when its run ends: for reviews and research. Default true.").optional(),
      mcp    : z.boolean().describe("Whether it gets the devices' MCP tools; default true.").optional(),
      browser: z.boolean().describe("Whether it gets a headless browser of its own (when agent-browser is on this server's computer); default true.").optional(),
      parts  : z.array(z.enum(PARTS)).describe("In place of memory, mcp and browser: every part of " + (lead ? "your mon's" : "your") + " context it starts with (view: " + (lead ? "its" : "your") + " view and memory tools; pins; devices: the devices and their tools; skills; mcp; browser). [] for a bare submon: only its brief, how to report, the addon tools every submon has and its provider's own tools. Default: as memory, mcp and browser say, the rest all.").optional(),
      report : z.enum(["mon", "none"]).describe("none: nothing it does wakes you; read it for its result. Default mon: it reports to you.").optional(),
      ephemeral: z.boolean().describe("true: archived once its run is over, its folder and transcript removed, its record kept. Default false.").optional(),
    } satisfies Record<Exclude<(typeof START_FIELDS)[number], "lead">, z.ZodType>;
  }

  // one left out is the addon's to refuse, as a script may leave it out
  function asking<S extends z.ZodObject>(task: S): S {
    const asked = Addons.starts();
    if (asked.length === 0) {
      return task;
    }
    const fields = Object.fromEntries(asked.map(({ addon, info, input }) => [addon, input.describe(info).optional()]));
    return task.extend(fields).meta({ required: ["task", ...asked.filter((a) => a.required).map((a) => a.addon)] }) as z.ZodObject as S;
  }

  function lead_input() {
    return z.object({
      action  : z.enum(ACTIONS),
      tasks   : z.array(asking(z.looseObject(task_fields(true)))).optional(),
      name    : z.string().describe("The submon's name, for send, read, stop and archive.").optional(),
      text    : z.string().optional(),
      mode    : z.enum(["steer", "queue"]).optional(),
      request : z.string().describe(REQUEST).optional(),
      after   : z.int().optional(),
      n       : z.int().optional(),
      why     : z.string().optional(),
      force   : z.boolean().optional(),
    });
  }

  function mon_input() {
    return lead_input().extend({
      action  : z.enum([...ACTIONS, "setup"]),
      tasks   : z.array(asking(z.object({ ...task_fields(false), lead: z.boolean().describe("true: a lead, which starts submons of its own, for work that outlasts one run, such as a program of changes it hands out, checks and sees through: it gets this tool (its submons get none) and the schedule tool, for timers of its own; its submons' ends and its timers each reach it in its run, or start its next one. Not with ephemeral. Default false.").optional() }))).optional(),
      repo    : z.string().describe("Setup: the repo's folder (~ is the home folder).").optional(),
      command : z.string().describe(COMMAND).optional(),
    });
  }

  type Given = z.infer<ReturnType<typeof mon_input>> | z.infer<ReturnType<typeof lead_input>>;

  type TaskGiven = NonNullable<Given["tasks"]>[number];

  // the inputs are built at each listing: the models offered change while Monland runs
  export const TOOL = tool_def({ name: "submon", info: submon_info(false), get input() { return mon_input(); }, who: ["mon", "script"], run: (args, call) => tool(call.who, args, call.by, call.signal) });

  export const LEAD_TOOL = tool_def({ name: "submon", info: submon_info(true), get input() { return lead_input(); }, who: ["submon"], needs: ["lead"], run: (args, call) => tool(call.who, args, call.by, call.signal) });

  export const MESSAGE = tool_def({ name: "message", info: "Message whoever started you, now, while you work: it reaches them as \"[Submon <your name>] says: …\", and you don't wait for an answer. Only for what they need before your result, which reaches them by itself once you're done.", input: z.object({ text: z.string() }), who: ["submon"], needs: ["message"], run: (args, call) => Submons.message(call.by.id, { call: call.id, text: args.text }) });

  // each offered model's efforts, for the tool's description
  function efforts(): string {
    const by = new Map<string, string[]>();
    const offer = Models.offer_all();
    for (const [vendor, model, { efforts }] of Pick.models(offer.vendors, offer)) {
      const levels = efforts === null ? "not told" : efforts.length === 0 ? "none to set" : efforts.join(", ");
      by.set(levels, [...new Set([...by.get(levels) ?? [], Pick.said({ vendor, model }, offer)])]);
    }
    return [...by].map(([levels, labels]) => labels.join(", ") + ": " + levels).join("; ");
  }

  // the submon tool, for its mon, a script whose token calls it as
  // that mon's, or a lead of that mon's
  async function tool(mon: MonId, args: Given, by: By, signal: AbortSignal): Promise<Out> {
    const { action } = args;
    if (action !== "start") {
      return Submons.act(mon, { ...args, action }, by);
    }
    const script = by.as === "script" ? by.token : null;
    const lead = by.as === "submon" ? by.id : null;
    await lists_read(mon, args.tasks ?? []);
    const tasks = checked(mon, args.tasks ?? [], script, lead);
    if (typeof tasks === "string") {
      return { text: tasks, fail: true };
    }
    tasks.forEach((t) => STARTING.set(t.id, { mon, name: t.name, on: t.on }));
    try {
      return await starting(mon, tasks, script, lead, signal);
    } finally {
      tasks.forEach((t) => STARTING.delete(t.id));
    }
  }

  async function starting(mon: MonId, tasks: Task[], script: string | null, lead: SubmonId | null, signal: AbortSignal): Promise<Out> {
    const view = tasks.some((t) => t.parts.has("view")) ? await HOOKS.view(mon) : [];
    if (typeof view === "string") {
      return { text: view + " Nothing started.", fail: true };
    }
    if (signal.aborted && signal.reason !== TURN_OVER) {
      return { text: "Stopped. Nothing started.", fail: true };
    }
    const no = Capacity.refused(Capacity.now(mon, lead));
    if (no !== null) {
      return { text: no, fail: true };
    }
    const linked = await links_of(mon, tasks, script, lead, signal);
    if (typeof linked === "string") {
      return { text: linked, fail: true };
    }
    const made = tasks.map((t, k) => start(mon, t, t.parts.has("view") ? view : [], script, lead, linked[k]));
    const ids = made.flatMap((m) => (typeof m === "string" ? [] : [m.id]));
    Submons.begin(ids);
    await Disk.committed();
    if (linked.some((l) => l.links.some((x) => x.$ === "owed"))) {
      Addons.hand_over();
    }
    const said = made.map((m, k) => {
      const t = tasks[k];
      const s = typeof m === "string" ? null : Submon.get(m.id);
      // its context, said when it isn't the default's
      const parts_said = t.parts.size === 0 ? "bare" : PARTS.some((p) => !t.parts.has(p) && (p !== "view" || t.place.repo === null)) ? "parts: " + PARTS.filter((p) => t.parts.has(p)).join(", ") : null;
      const knobs = [s === null ? Pick.name(t.pick) : Models.label(t.pick.vendor, s.model), t.pick.effort === null ? null : "effort " + t.pick.effort, t.parts.has("view") ? "your view" : null, parts_said, t.place.repo === null ? null : (t.place.branch === null ? "read-only" : "branch " + t.place.branch) + " in " + t.place.repo, t.report === "none" ? "reports to no one" : null, t.ephemeral ? "ephemeral" : null, t.lead ? "a lead" : null].filter((x) => x !== null);
      return typeof m === "string" ? t.name + " not started: " + m : s?.status === "failed" ? t.name + " didn't start: " + (Submon.latest(m.id)?.why ?? "") : t.name + " (" + knobs.join(", ") + ")";
    });
    const live = made.flatMap((m) => (typeof m === "string" || Submon.get(m.id)?.status === "failed" ? [] : [m]));
    const any = live.length > 0;
    const repos = [...new Set(live.flatMap((m) => m.repo ?? []))];
    // a lead asks no one: setups are its mon's to agree with the user
    const asks = lead !== null ? [] : repos.filter((r) => Setup.mark_asked(mon, r)).map((repo) => "\n\n" + Prompts.prompt("submons-setup", { repo }));
    const started = live.map((m) => ({ id: m.id, name: m.name }));
    return { text: (any ? "Started " : "") + said.join("; ") + "." + (any ? " This computer now: " + Capacity.said(Capacity.now(mon, lead)) + "." : "") + asks.join(""), fail: !any, data: { started } };
  }

  async function links_of(mon: MonId, tasks: Task[], script: string | null, lead: SubmonId | null, signal: AbortSignal): Promise<Linking[] | string> {
    const stop = new AbortController();
    const stopped = () => signal.reason !== TURN_OVER && stop.abort();
    signal.addEventListener("abort", stopped);
    const got = await Addons.link({ mon, by: lead, script: script !== null }, tasks.map(({ id, name, given }) => ({ submon: id, name, given })), stop.signal);
    signal.removeEventListener("abort", stopped);
    return stop.signal.aborted ? "Stopped. Nothing started." : "no" in got ? got.no : Capacity.refused(Capacity.now(mon, lead)) ?? got;
  }

  // the parts of its context a task starts with: the parts given ([]:
  // none, a bare submon), else today's, which memory (its mon's view: by
  // default only without a repo), mcp and browser pick; or why not
  function parts_of(t: TaskGiven, repo: boolean): Set<Part> | string {
    const one = (["memory", "mcp", "browser"] as const).find((k) => t[k] !== undefined);
    if (t.parts !== undefined && one !== undefined) {
      return "give parts or " + one + ", not both: parts names every part it starts with";
    }
    if (t.parts !== undefined) {
      return new Set(t.parts);
    }
    const view = t.memory ?? !repo;
    const off = new Set<Part>([...(view ? [] : ["view" as const]), ...(t.mcp === false ? ["mcp" as const] : []), ...(t.browser === false ? ["browser" as const] : [])]);
    return new Set(PARTS.filter((p) => !off.has(p)));
  }

  // the tasks given, each checked, or why one can't start (then none does);
  // lead: the lead giving them, null for its mon
  function checked(mon: MonId, given: TaskGiven[], script: string | null, lead: SubmonId | null): Task[] | string {
    const a = Team.get(mon);
    const base = HOOKS.pick(mon);
    if (a === null || base === null) {
      return "No mon " + mon + ".";
    }
    if (given.length === 0) {
      return "No tasks. Nothing started.";
    }
    if (!transients()) {
      return "Submons run as systemd user units, and systemd-run isn't here. Nothing started.";
    }
    const taken = new Set([...Submon.names(mon, null), ...[...STARTING.values()].filter((t) => t.mon === mon).map((t) => t.name)]);
    const branches: On[] = [];
    const starting = [...STARTING.values()].flatMap((t) => t.on ?? []);
    const offer = Models.offer(a.account);
    const offered = new Set(Pick.offered(offer.vendors, offer));
    const out: Task[] = [];
    for (const [k, t] of given.entries()) {
      const task = t.task.trim();
      const role: Role = { model: t.model ?? null, effort: t.effort ?? null };
      const name = t.name === undefined ? fresh(taken) : t.name.trim();
      const repo = (t.repo ?? "").trim();
      const top = repo === "" ? null : Worktree.top(from_home(repo));
      const pick = picked(base, role, offer);
      const bad = task === "" ? "no task text" :
        !NAME.test(name) ? "a name is 1 to 40 lowercase letters, digits and dashes" :
        taken.has(name) ? "you have a submon " + name + " already: pick another name, or leave it out" :
        pick === null ? "no model " + (role.model ?? "") + "; one of " + [...offered].join(", ") :
        no_effort(pick, role, offer) ?? (top !== null && "why" in top ? top.why : repo !== "" && !OWN_TOOLS.includes(pick.vendor) ? Pick.said(pick, offer) + " has no tools of its own to work on a repo with: pick a model on a Claude or ChatGPT plan" : null);
      if (bad !== null || pick === null || (top !== null && "why" in top)) {
        return refused(k, task, bad ?? "");
      }
      const parts = parts_of(t, top !== null);
      const report = t.report ?? (script === null ? "mon" : "none");
      if (typeof parts === "string") {
        return refused(k, task, parts);
      }
      const no_lead = t.lead !== true ? null : lead !== null ? "your submons lead none: lead is your mon's to give" : t.ephemeral === true ? "a lead isn't ephemeral: its runs end while its submons work" : null;
      if (no_lead !== null) {
        return refused(k, task, no_lead);
      }
      const write = t.write !== false;
      const named = (t.branch ?? "").trim();
      const branch = top !== null && write ? named || "monland/" + name : null;
      const on = top === null || branch === null ? null : { git: top.git, branch };
      const beside = (all: On[]) => on === null ? undefined : all.find((b) => b.git === on.git && Worktree.clash(b.branch, on.branch))?.branch;
      const other = beside(branches);
      const soon = beside(starting);
      const no_branch = named !== "" && branch === null ? (top === null ? "branch needs a repo: without one it works in a folder of its own" : "branch needs write true: with write false it works on no branch") :
        top === null || branch === null ? null :
        other !== undefined ? "another of these tasks works on branch " + other + " in this repo" + (other === branch ? " already: give each its own" : ", so git can't keep " + branch + " beside it: pick another name") :
        soon !== undefined ? "a submon that is just starting works on branch " + soon + " in this repo: pick another name" :
        Worktree.taken({ repo: top.dir, branch });
      if (no_branch !== null) {
        return refused(k, task, no_branch);
      }
      taken.add(name);
      if (on !== null) {
        branches.push(on);
      }
      const place: Place = top === null ? { repo: null, base: null, branch: null } : { repo: top.dir, base: Worktree.named(top.dir, (t.base ?? "").trim() || "HEAD"), branch };
      out.push({ task, name, role, pick, account: ACCOUNTS[pick.vendor](a.account), parts, place, write, report, ephemeral: t.ephemeral === true, lead: t.lead === true, on, id: short_id(8) as SubmonId, given: t });
    }
    return out;
  }

  function refused(k: number, task: string, why: string): string {
    return "Task " + (k + 1) + (task === "" ? "" : " (" + JSON.stringify(task.length > 60 ? task.slice(0, 60) + "…" : task) + ")") + ": " + why + ". Nothing started.";
  }

  // why a task can't run at its effort
  function no_effort(pick: Pick, role: Role, offer: Offer): string | null {
    const to = role.effort === null ? pick : Pick.moved(pick, "effort", offer, role.effort);
    return typeof to === "string" ? to.replace(/\.$/, "") : null;
  }

  async function lists_read(mon: MonId, tasks: TaskGiven[]): Promise<void> {
    const base = HOOKS.pick(mon);
    if (base === null) {
      return;
    }
    const account = Team.get(mon)?.account;
    const vendors = () => tasks.flatMap(({ model }) => (model === undefined ? [] : Pick.to_model(base, model, Models.offer(account))?.vendor ?? VENDORS));
    await Promise.race([Models.first([base.vendor], account), Bun.sleep(OWN_LIST_WAIT)]);
    await Models.first(vendors(), account);
    // till its own vendor's list is read, any name passes for one of that vendor's
    await Models.first(vendors(), account);
  }

  // the mon's pick with the task's model and effort (an effort its model
  // doesn't have: its model's default); null: its model isn't offered
  function picked(base: Pick, role: Role, offer: Offer): Pick | null {
    const on = role.model === null ? base : Pick.to_model(base, role.model, offer);
    const to = on === null || role.effort === null ? on : Pick.moved(on, "effort", offer, role.effort);
    return typeof to === "string" ? on : to;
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
  // on an API key (Monland's loop), and Claude Code not a worktree's
  // unlisted skills
  function instructions(t: Task, folder: string): string {
    if (t.account.kind === "key") {
      return "\n" + Prompts.prompt("agents-md");
    }
    return t.account.provider === "claude" && t.place.repo !== null && unlisted(folder) ? "\n" + Prompts.prompt("submon-skills") : "";
  }

  // a name none of the mon's submons has: an adjective and an animal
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
  function start(mon: MonId, t: Task, view: Block[], script: string | null, lead: SubmonId | null, { links, texts }: Linking): Submon | string {
    const a = Team.get(mon);
    if (a === null) {
      return "No mon " + mon + ".";
    }
    const folder = path.join(DeviceTools.mon_dir(mon), "submons", t.name);
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    const why = t.place.repo === null ? (fs.existsSync(folder) ? folder + " exists already" : null) : t.place.branch === null ? Worktree.detach({ repo: t.place.repo, base: t.place.base, dir: folder }) : Worktree.make({ repo: t.place.repo, base: t.place.base, branch: t.place.branch, dir: folder });
    if (why !== null) {
      return why;
    }
    fs.mkdirSync(folder, { recursive: true });
    const { id } = t;
    const dir = path.join(DIR, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (t.place.repo !== null) {
      Setup.arm(mon, { repo: t.place.repo, worktree: folder, dir });
    }
    const media = t.parts.has("browser") && Browser.make(dir, id) ? Prompts.prompt("submon-browser", { media: path.join(dir, MEDIA) }) : "";
    const own = "Your folder on this server's computer, where your own tools work: " + folder + (t.place.repo === null ? "" : ", a worktree of " + t.place.repo + (t.place.branch === null ? " at " + t.place.base + " on no branch; your edit tools are denied" : " on your branch " + t.place.branch + " from " + t.place.base)) + "." + instructions(t, folder) + (media === "" ? "" : "\n" + media);
    const { system, first } = Brief.submon(a, lead === null ? null : Submon.get(lead)?.name ?? null, view, t.place.repo !== null, own, HOOKS.tools, t.parts, Model.skills(t.account));
    const { model, speed, effort } = Models.run(t.pick, t.account.id);
    const launch: Omit<Launch, "dir" | "tools"> = { account: t.account, model, effort: effort ?? "", speed, system, own: "", context: { resume: "", first, run: [], task: t.task }, cwd: folder, write: t.write, web: SEARCHES, dropped: [] };
    const kit = { mcp: t.parts.has("mcp"), devices: t.parts.has("devices"), skills: t.parts.has("skills"), lead: t.lead };
    return Submons.add({ id, name: t.name, mon, ...t.place, worktree: folder, provider: t.account.provider, account: t.account.id, model, effort: effort ?? "", memory: t.parts.has("view"), write: t.write, dir, script, lead, report: t.report, ephemeral: t.ephemeral, link: links }, { launch, ...kit }, t.task, texts);
  }

}
