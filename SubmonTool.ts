// SubmonTool
// ==========
// The submon tool: a mon's submons, each on one task, each a session
// of a provider, which Submons runs, through restarts.
// A task's options make its launch: its model and effort (by default its
// mon's) pick its provider and account; parts, the parts of its
// mon's context it starts with (Brief: memory, mcp and browser pick
// three of them one by one); repo, a worktree of its own on a new branch
// (monhive/<name> unless named), or (write false) on none, its edit tools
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
import { Submon, type Report } from "./Submon.ts";
import { MINUTES, Setup } from "./Setup.ts";
import { DIR, NAME, REQUEST, Submons } from "./Submons.ts";
import { Team } from "./Team.ts";
import { SEARCHES, tool_def, type By, type Tools } from "./Tools.ts";
import { Worktree } from "./Worktree.ts";

const SETUP = "setup: what each new worktree of a repo runs before its first turn, so it doesn't start bare (no dependencies, no gitignored env files): repo and command set it, an empty command clears it, no command shows it, no repo lists them all. The command runs in the worktree with your shell, with MONHIVE_REPO (the repo's main checkout) and MONHIVE_WORKTREE set, for at most " + MINUTES + " minutes, after the gitignored files the repo's .worktreeinclude names are copied in; one that fails is told to the submon in its first message, with its last lines.";
const COMMAND = "Setup: a shell command, such as cp \"$MONHIVE_REPO\"/.env* . 2>/dev/null; bun install --frozen-lockfile";

const ACTIONS = ["start", "send", "read", "stop", "list", "archive"] as const;

// a task's own model and effort, null for its mon's
type Role = { model: string | null; effort: string | null };

// a task checked: its name, model and effort as its mon's pick makes
// them, its account, the parts of its context, the repo's top folder ("":
// none), its base and its new branch ("": none)
type Task = { task: string; name: string; role: Role; pick: Pick; account: Launch["account"]; parts: Set<Part>; repo: string; base: string; branch: string; write: boolean; report: Report; ephemeral: boolean; lead: boolean };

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
  view  : (_mon: string) => Promise.resolve<Block[] | string>([]),
  pick  : (_mon: string): Pick | null => null,
};

export namespace SubmonTool {

  export function boot(tools: Tools, view: typeof HOOKS.view, pick: typeof HOOKS.pick): void {
    Object.assign(HOOKS, { tools, view, pick });
  }

  // the submon tool: a mon's, or (lead) a lead's, whose submons lead none
  function submon_info(lead: boolean): string {
    return "Your submons, each on one task, run on their own for as long as it takes, through server restarts, each in its own folder on this server's computer (with a repo, its own worktree), with that computer's tools of its provider (files, shell, web) and Monhive's device tools. start: tasks, started at once in one call, their names returned at once; none starts while this computer is nearly out of memory. How many is your judgment: estimate what each needs from the project and the work (builds, installs, browsers and test suites take cores and gigabytes each; reading, searching and reviewing take little), leave room for other mons and the user's own work, mind the usage limits (many at once reach them sooner), and start fewer when unsure: more can start as these finish. Each turn, start and list tell this computer's free cores and memory and what the running ones use; list and read tell what each uses now and the most it used in its run (after a while, and kept once it ends), so you learn what a kind of task costs. It asks no one, and never waits on you while it runs: what it can't settle comes in its result. You get a message \"[Submon name] done: …\" with its last reply, its result, once its work is over" + (lead ? "" : " (a lead's, once none of its submons runs and no timer or message of its is left)") + ", \"failed: …\" at once" + (lead ? "" : " (a lead's submons go on)") + ", or \"stopped: …\" if someone else stops it; and \"[Submon name] says: …\" for each message it sends you while it works; " + (lead ? "each reaches you in your run, or starts your next run once this one is over, so end your run rather than wait for one, read it to check, or schedule a check. Your own result reaches your mon only once none of your submons runs and no timer or message of yours is left." : "each starts your turn, so don't wait for one, read it to check, or schedule a check.") + " send: a message (text) to it, by name: mode steer (default: into its work now) or queue (for its next run, once this one ends); to one done or stopped it starts a new run where it left off. A task, or a message that starts a run (queued, or to one done or stopped), that starts with a skill's /name invokes that skill as the user typing it would, on a Claude or ChatGPT plan: the user's skills and its provider's own. read: its state, what it waits on, what it uses, its result and its latest lines; after (a line's number) and n for its log from there. stop: stop it at once (why: for its record; its folder stays)" + (lead ? "" : "; a lead's submons stop with it and its timers are cancelled, its run over or not") + ". list: your submons" + (lead ? "" : ", each lead's submons under it") + ", with what each uses, and this computer's free cores and memory. archive: remove its folder, worktree and branch once its work is merged or not wanted (force: even with commits or changes found nowhere else); a repo's gitignored paths that tools make again can be listed with `git config --add monhive.rebuildable PATH` in the repo, so archiving deletes them" + (lead ? "." : "; a lead's submons are archived with it. " + SETUP);
  }

  // built at each listing: it names the models offered now, which
  // Settings change while Monhive runs
  function submon_input(lead: boolean) {
    return z.object({
      action  : z.enum(lead ? ACTIONS : [...ACTIONS, "setup"]),
      // a lead's unknown fields kept, for start to refuse lead by name
      tasks   : z.array((lead ? z.looseObject : z.object)({
        task   : z.string().describe("Its whole brief: it knows only this, what the other options give it, and the pins."),
        name   : z.string().describe("1 to 40 lowercase letters, digits and dashes, none of " + (lead ? "your mon's" : "your") + " other submons'; by default a new one.").optional(),
        model  : z.string().describe("Its model, one offered here; by default, " + (lead ? "your mon's" : "yours") + ". Set it only when the user asks for that model or vendor, since another vendor may cost more. A repo needs a Claude plan's model.").optional(),
        effort : z.string().describe("How hard it thinks, one of its model's own levels (" + efforts() + "); by default, as hard as " + (lead ? "your mon" : "you") + ", or its model's default level if it has no level of that name.").optional(),
        memory : z.boolean().describe("Whether it starts with " + (lead ? "your mon's" : "your") + " view and can zoom, search and date " + (lead ? "its" : "your") + " memory; by default true without a repo, false with one.").optional(),
        repo   : z.string().describe("A git repo's folder on this server's computer (~ is the home folder): it works in its own worktree, on a new branch (branch) from base. Without, in a folder of its own.").optional(),
        base   : z.string().describe("The ref its worktree starts from; by default the repo's HEAD.").optional(),
        branch : z.string().describe("With repo and write true: its new branch's name, one the repo doesn't have yet; default monhive/<name>.").optional(),
        write  : z.boolean().describe("false: a worktree at base on no branch, its edit tools denied, removed when its run ends: for reviews and research. Default true.").optional(),
        mcp    : z.boolean().describe("Whether it gets the devices' MCP tools; default true.").optional(),
        browser: z.boolean().describe("Whether it gets a headless browser of its own (when agent-browser is on this server's computer); default true.").optional(),
        parts  : z.array(z.enum(PARTS)).describe("In place of memory, mcp and browser: every part of " + (lead ? "your mon's" : "your") + " context it starts with (view: " + (lead ? "its" : "your") + " view and memory tools; pins; devices: the devices and their tools; skills; mcp; browser). [] for a bare submon: only its brief, how to report, its todo list and its provider's own tools. Default: as memory, mcp and browser say, the rest all.").optional(),
        report : z.enum(["mon", "none"]).describe("none: nothing it does wakes you; read it for its result. Default mon: it reports to you.").optional(),
        ephemeral: z.boolean().describe("true: archived once its run is over, its folder and transcript removed, its record kept. Default false.").optional(),
        ...(lead ? {} : { lead: z.boolean().describe("true: a lead, which starts submons of its own, for work that outlasts one run, such as a program of changes it hands out, checks and sees through: it gets this tool (its submons get none) and the schedule tool, for timers of its own; its submons' ends and its timers each reach it in its run, or start its next one. Not with ephemeral. Default false.").optional() }),
      })).optional(),
      name    : z.string().describe("The submon's name, for send, read, stop and archive.").optional(),
      text    : z.string().optional(),
      mode    : z.enum(["steer", "queue"]).optional(),
      request : z.string().describe(REQUEST).optional(),
      after   : z.int().optional(),
      n       : z.int().optional(),
      why     : z.string().optional(),
      force   : z.boolean().optional(),
      ...(lead ? {} : { repo: z.string().describe("Setup: the repo's folder (~ is the home folder).").optional(), command: z.string().describe(COMMAND).optional() }),
    });
  }

  export const TOOL = tool_def({ name: "submon", info: submon_info(false), get input() { return submon_input(false); }, who: ["mon", "script"], run: (args, call) => tool(call.who, args, call.by) });

  export const LEAD_TOOL = tool_def({ name: "submon", info: submon_info(true), get input() { return submon_input(true); }, who: ["submon"], needs: ["lead"], run: (args, call) => tool(call.who, args, call.by) });

  // what a submon that reports to whoever started it gets beside its tools
  export const MESSAGE = tool_def({ name: "message", info: "Message whoever started you, now, while you work: it reaches them as \"[Submon <your name>] says: …\", and you don't wait for an answer. Only for what they need before your result, which reaches them by itself once you're done.", input: z.object({ text: z.string() }), who: ["submon"], needs: ["message"], run: (args, call) => Submons.message(call.by.id, call.id, args.text) });

  // each offered model's efforts, for the tool's description
  function efforts(): string {
    const by = new Map<string, string[]>();
    for (const [, m] of Pick.models(config.OFFER.vendors, config.OFFER.models)) {
      const levels = m.efforts.length === 0 ? "none to set" : m.efforts.join(", ");
      by.set(levels, [...new Set([...by.get(levels) ?? [], m.label])]);
    }
    return [...by].map(([levels, labels]) => labels.join(", ") + ": " + levels).join("; ");
  }

  // the submon tool, for its mon, a script whose token calls it as
  // that mon's, or a lead of that mon's
  async function tool(mon: string, args: Record<string, unknown>, by: By): Promise<Out> {
    if (text_of(args.action, "") !== "start") {
      return Submons.act(mon, args, by);
    }
    const script = by.as === "script" ? by.token : "";
    const lead = by.as === "submon" ? by.id : null;
    const tasks = checked(mon, args.tasks, script, lead);
    if (typeof tasks === "string") {
      return { text: tasks, fail: true };
    }
    const view = tasks.some((t) => t.parts.has("view")) ? await HOOKS.view(mon) : [];
    if (typeof view === "string") {
      return { text: view + " Nothing started.", fail: true };
    }
    const no = Capacity.refused(Capacity.now(mon, lead));
    if (no !== null) {
      return { text: no, fail: true };
    }
    const made = tasks.map((t) => start(mon, t, t.parts.has("view") ? view : [], script, lead));
    const ids = made.flatMap((m) => (typeof m === "string" ? [] : [m.id]));
    Submons.begin(ids);
    const said = made.map((m, k) => {
      const t = tasks[k];
      const s = typeof m === "string" ? null : Submon.get(m.id);
      // its context, said when it isn't the default's
      const parts_said = t.parts.size === 0 ? "bare" : PARTS.some((p) => !t.parts.has(p) && (p !== "view" || t.repo === "")) ? "parts: " + PARTS.filter((p) => t.parts.has(p)).join(", ") : null;
      const knobs = [t.pick.model, t.pick.effort === "" ? null : "effort " + t.pick.effort, t.parts.has("view") ? "your view" : null, parts_said, t.repo === "" ? null : (t.branch === "" ? "read-only" : "branch " + t.branch) + " in " + t.repo, t.report === "none" ? "reports to no one" : null, t.ephemeral ? "ephemeral" : null, t.lead ? "a lead" : null].filter((x) => x !== null);
      return typeof m === "string" ? t.name + " not started: " + m : s?.status === "failed" ? t.name + " didn't start: " + (Submon.run(m.id)?.why ?? "") : t.name + " (" + knobs.join(", ") + ")";
    });
    const live = made.flatMap((m) => (typeof m === "string" || Submon.get(m.id)?.status === "failed" ? [] : [m]));
    const any = live.length > 0;
    const repos = [...new Set(live.flatMap((m) => (m.repo === "" ? [] : [m.repo])))];
    // a lead asks no one: setups are its mon's to agree with the user
    const asks = lead !== null ? [] : repos.filter((r) => Setup.mark_asked(mon, r)).map((repo) => "\n\n" + Prompts.prompt("submons-setup", { repo }));
    const started = live.map((m) => ({ id: m.id, name: m.name }));
    return { text: (any ? "Started " : "") + said.join("; ") + "." + (any ? " This computer now: " + Capacity.said(Capacity.now(mon, lead)) + "." : "") + asks.join(""), fail: !any, data: { started } };
  }

  // the parts of its context a task starts with: the parts given ([]:
  // none, a bare submon), else today's, which memory (its mon's view: by
  // default only without a repo), mcp and browser pick; or why not
  function parts_of(t: Record<string, unknown>, repo: boolean): Set<Part> | string {
    const one = (["memory", "mcp", "browser"] as const).find((k) => t[k] !== undefined);
    if (t.parts !== undefined && one !== undefined) {
      return "give parts or " + one + ", not both: parts names every part it starts with";
    }
    if (t.parts !== undefined) {
      const named = Array.isArray(t.parts) ? t.parts.map((x) => text_of(x)) : null;
      const bad = named?.find((p) => !(PARTS as readonly string[]).includes(p));
      if (named === null || bad !== undefined) {
        return (bad === undefined ? "parts is a list of parts" : "no part " + JSON.stringify(bad)) + ": of " + PARTS.join(", ") + "; [] for none";
      }
      return new Set(named as Part[]);
    }
    const view = typeof t.memory === "boolean" ? t.memory : !repo;
    const off = new Set<Part>([...(view ? [] : ["view" as const]), ...(t.mcp === false ? ["mcp" as const] : []), ...(t.browser === false ? ["browser" as const] : [])]);
    return new Set(PARTS.filter((p) => !off.has(p)));
  }

  // the tasks given, each checked, or why one can't start (then none does);
  // lead: the lead giving them, null for its mon
  function checked(mon: string, given: unknown, script: string, lead: string | null): Task[] | string {
    const a = Team.get(mon);
    const base = HOOKS.pick(mon);
    if (a === null || base === null) {
      return "No mon " + mon + ".";
    }
    const all = list(given);
    if (all.length === 0) {
      return "No tasks. Nothing started.";
    }
    if (!transients()) {
      return "Submons run as systemd user units, and systemd-run isn't here. Nothing started.";
    }
    const taken = new Set(Submon.list(mon).map((s) => s.name));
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
        taken.has(name) ? "you have a submon " + name + " already: pick another name, or leave it out" :
        pick === null || vendor === undefined ? "no model " + (role.model ?? base.model) + "; one of " + [...offered].join(", ") :
        no_effort(base, role) ?? ("why" in top ? top.why : repo !== "" && !OWN_TOOLS.includes(vendor) ? pick.model + " has no tools of its own to work on a repo with: pick a model on a Claude or ChatGPT plan" : null);
      if (bad !== null || pick === null || "why" in top) {
        return refused(k, task, bad ?? "");
      }
      const parts = parts_of(t, top.dir !== "");
      const report = t.report === undefined ? (script === "" ? "mon" : "none") : t.report === "mon" || t.report === "none" ? t.report : null;
      if (typeof parts === "string" || report === null || (t.ephemeral !== undefined && typeof t.ephemeral !== "boolean")) {
        return refused(k, task, typeof parts === "string" ? parts : report === null ? "report is mon or none" : "ephemeral is true or false");
      }
      const no_lead = t.lead !== undefined && typeof t.lead !== "boolean" ? "lead is true or false" : t.lead !== true ? null : lead !== null ? "your submons lead none: lead is your mon's to give" : t.ephemeral === true ? "a lead isn't ephemeral: its runs end while its submons work" : null;
      if (no_lead !== null) {
        return refused(k, task, no_lead);
      }
      const write = t.write !== false;
      const named = text_of(t.branch, "").trim();
      const branch = top.dir !== "" && write ? named || "monhive/" + name : "";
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
      out.push({ task, name, role, pick, account: ACCOUNTS[pick.vendor](a.account), parts, repo: top.dir, base: top.dir === "" ? "" : Worktree.named(top.dir, text_of(t.base ?? "", "").trim() || "HEAD"), branch, write, report, ephemeral: t.ephemeral === true, lead: t.lead === true });
    }
    return out;
  }

  function refused(k: number, task: string, why: string): string {
    return "Task " + (k + 1) + (task === "" ? "" : " (" + JSON.stringify(task.length > 60 ? task.slice(0, 60) + "…" : task) + ")") + ": " + why + ". Nothing started.";
  }

  // the mon's pick on the task's model, and that model; null: it isn't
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

  // the mon's pick with the task's model and effort (an effort its model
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
  // on an API key (Monhive's loop), and Claude Code not a worktree's
  // unlisted skills
  function instructions(t: Task, folder: string): string {
    if (t.account.kind === "key") {
      return "\n" + Prompts.prompt("agents-md");
    }
    return t.account.provider === "claude" && t.repo !== "" && unlisted(folder) ? "\n" + Prompts.prompt("submon-skills") : "";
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
  function start(mon: string, t: Task, view: Block[], script: string, lead: string | null): Submon | string {
    const a = Team.get(mon);
    if (a === null) {
      return "No mon " + mon + ".";
    }
    const folder = path.join(DeviceTools.mon_dir(mon), "submons", t.name);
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
      Setup.arm(mon, t.repo, folder, dir);
    }
    const media = t.parts.has("browser") && Browser.make(dir, id) ? Prompts.prompt("submon-browser", { media: path.join(dir, MEDIA) }) : "";
    const own = "Your folder on this server's computer, where your own tools work: " + folder + (t.repo === "" ? "" : ", a worktree of " + t.repo + (t.branch === "" ? " at " + t.base + " on no branch; your edit tools are denied" : " on your branch " + t.branch + " from " + t.base)) + "." + instructions(t, folder) + (media === "" ? "" : "\n" + media);
    const { system, first } = Brief.submon(a, lead === null ? null : Submon.get(lead)?.name ?? null, view, t.repo !== "", own, HOOKS.tools, t.parts, Providers.skills(t.account));
    const model = Pick.model(t.pick.vendor, t.pick.model)?.id ?? t.pick.model;
    const launch: Omit<Launch, "dir" | "tools"> = { account: t.account, model, effort: t.pick.effort, speed: t.pick.speed, system, own: "", context: { resume: "", first, run: [], task: t.task }, cwd: folder, write: t.write, web: SEARCHES };
    const kit = { mcp: t.parts.has("mcp"), devices: t.parts.has("devices"), skills: t.parts.has("skills"), lead: t.lead };
    return Submons.add({ id, name: t.name, mon, repo: t.repo, base: t.base, branch: t.branch, worktree: folder, provider: t.account.provider, account: t.account.id, model, effort: t.pick.effort, memory: t.parts.has("view") ? 1 : 0, write: t.write ? 1 : 0, dir, script, lead: lead ?? "", report: t.report, ephemeral: t.ephemeral ? 1 : 0 }, { launch, ...kit }, t.task);
  }

}
