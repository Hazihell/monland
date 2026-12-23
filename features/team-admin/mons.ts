import { z } from "zod";
import type { Out as Done } from "../../protocol/model.ts";
import { type Answer, type Api, OVERVIEW_LINES, OVERVIEW_LINES_MOST } from "../../protocol/app.ts";
import { Diff } from "../../lib/diff.ts";
import { get, rec, text_of } from "../../lib/json.ts";
import { MON_ID } from "../../lib/ids.ts";
import { looks_said } from "../../lib/looks.ts";
import { Pick } from "../../lib/pick.ts";
import * as config from "../../core/config/config.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Models } from "../../core/model/model.ts";
import { Setup } from "../../core/workspace/workspace.ts";
import { Team, type Mon, Prompts } from "../../core/team/team.ts";
import { tool_def, Tools } from "../../core/tools/tools.ts";
import { body, posted, type Route } from "../../core/http/http.ts";
import * as Chat from "../../core/chat/chat.ts";

const DIFF_LINES = 120;

const SENT = z.object({ name: z.string().nullish(), about: z.string().nullish(), picture: z.string().nullish(), prompt: z.string().nullish(), account: z.string().nullish(), overview: z.boolean().nullish(), overview_lines: z.union([z.number(), z.string()]).nullish(), manage: z.boolean().nullish() });
type Sent = z.infer<typeof SENT>;

function shown_archived(a: Mon): Omit<Mon, "archived"> & { archived: number } {
  return { ...a, archived: a.archived ?? 0 };
}

function made_mon(x: Sent, tools: Tools): Mon | string {
  const fields = Team.fields(x, null);
  const wanted = knobs(x, { overview: false, overview_lines: OVERVIEW_LINES });
  if (typeof fields === "string") {
    return fields;
  }
  if (typeof wanted === "string") {
    return wanted;
  }
  const made = Team.add(fields);
  const chat = Chat.open(made.id, tools);
  overview_set(chat, wanted);
  if (x.manage === true) {
    chat.mem.manage = true;
  }
  Memory.save(chat.mem);
  const mon = Team.set(made.id, { ...fields, picture: Chat.own_picture(chat, fields.picture) }, null) ?? made;
  Chat.team_soon();
  return mon;
}

// Overview as a form sent it, what it didn't send as it was
function knobs(x: unknown, now: { overview: boolean; overview_lines: number }): { overview: boolean; overview_lines: number } | string {
  const [on, given] = [get(x, "overview"), get(x, "overview_lines")];
  const overview_on = on === undefined ? now.overview : on === true || on === "on";
  // with Overview off, or the field emptied, the lines saved stay
  const keep = !overview_on || given === undefined || given === "";
  const lines = keep ? now.overview_lines : typeof given === "number" || (typeof given === "string" && /^\s*\d+\s*$/.test(given)) ? Number(given) : NaN;
  if (!Number.isInteger(lines) || lines < 1 || lines > OVERVIEW_LINES_MOST) {
    return "Lines per mon is a whole number from 1 to " + OVERVIEW_LINES_MOST + ".";
  }
  return { overview: overview_on, overview_lines: lines };
}

function overview_set(chat: Chat.Chat, knobs: { overview: boolean; overview_lines: number }): void {
  if (chat.mem.overview !== knobs.overview || chat.mem.overview_lines !== knobs.overview_lines) {
    [chat.mem.overview, chat.mem.overview_lines] = [knobs.overview, knobs.overview_lines];
    Memory.save(chat.mem);
  }
}

// the mons tool (MONS): no mon is deleted through it
function mons_tool(chat: Chat.Chat, args: z.infer<typeof MONS_INPUT>, tools: Tools): Done {
  const { action } = args;
  const name = (args.name ?? "").trim();
  const line = (a: Mon) => a.name + (a.archived === null ? "" : " (archived)") + ": " + a.about;
  if (action === "list") {
    return { text: Team.all().map(line).join("\n"), fail: false };
  }
  if (action === "create") {
    const prompt = (args.prompt ?? "").trim();
    const out = made_mon({ name, about: args.about ?? "", picture: "", prompt: prompt === "" ? Team.default_prompt(name) : prompt }, tools);
    return typeof out === "string" ? { text: out, fail: true } : { text: "Made " + line(out).replace(/\.$/, "") + ". Message it to brief it.", fail: false };
  }
  const them = Team.by_name(name);
  const there = them === null ? undefined : Chat.get(them.id);
  if (them === null || there === undefined) {
    return { text: "No mon " + name + ".", fail: true };
  }
  if (action === "show") {
    return { text: shown(them, there), fail: false };
  }
  if (action === "edit") {
    const sent = Object.fromEntries((["rename", "about", "picture", "prompt", "account", "model", "effort", "mcp"] as const).filter((k) => args[k] !== undefined).map((k) => [k === "rename" ? "name" : k, args[k]]));
    return edit_answer(edit_mon(there, sent, chat), false, null);
  }
  if (action === "archive") {
    if (them.archived !== null) {
      return { text: them.name + " is archived already.", fail: true };
    }
    if (them.id === chat.id) {
      return { text: "You can't archive yourself.", fail: true };
    }
    if (Team.active().every((a) => a.id === them.id)) {
      return { text: them.name + " is the last active mon, so it can't be archived.", fail: true };
    }
  } else if (them.archived === null) {
    return { text: them.name + " isn't archived.", fail: true };
  }
  const out = Chat.archive(there, action === "archive");
  return out.error === undefined ? { text: (action === "archive" ? "Archived " : "Restored ") + them.name + ".", fail: false } : { text: out.error, fail: true };
}

// what the mons and settings tools show of a mon and compare when
// they edit one
function settings_of(a: Mon, chat: Chat.Chat): Array<[string, string]> {
  const off = Tools.off(chat.tools);
  const pick = chat.pick;
  const on = (yes: boolean) => (yes ? "on" : "off");
  return [
    ["name", a.name],
    ["about", a.about],
    ["picture", a.picture],
    ["account", a.account || config.PERSONAL],
    ["model", pick.profile ?? Pick.text({ vendor: pick.vendor, model: Pick.said(pick, Chat.offered(chat)) })],
    ["effort", pick.effort ?? "default"],
    ["overview", on(chat.mem.overview)],
    ["overview_lines", String(chat.mem.overview_lines)],
    ["manage", on(Chat.manages(chat))],
    ...[...chat.tools.mcp.all.keys()].map((n): [string, string] => ["mcp " + n, off.includes(n) ? "off" : "on"]),
  ];
}

// a mon's settings as the mons tool shows them, or (own) as the
// settings tool shows its own: what only the owner changes marked, and
// its worktree setups in place of the MCP servers every mon shares
function shown(a: Mon, chat: Chat.Chat, own = false): string {
  const pick = chat.pick;
  const parts = (move: "model" | "effort") => Pick.parts(pick, move, Chat.offered(chat)).join(", ") || "none";
  const owners = "the user's to change, in the app";
  const more: Record<string, string> = {
    account: own ? owners : "signed in: " + config.claude_accounts().join(", "),
    model  : "offered: " + parts("model") + "; vendors: " + config.section("models").offer.vendors.join(", "),
    effort : Pick.said(pick, Chat.offered(chat)) + "'s: " + parts("effort"),
    overview_lines: "1 to " + OVERVIEW_LINES_MOST,
    ...(own ? { picture: looks_said() } : {}),
    ...(own ? { manage: owners } : {}),
  };
  const lines = settings_of(a, chat).filter(([k]) => !own || !k.startsWith("mcp ")).map(([k, v]) => k + ": " + v + (Object.hasOwn(more, k) ? " (" + more[k] + ")" : ""));
  const mcp = own ? [] : chat.tools.mcp.all.size === 0 ? ["mcp: none set up"] : [];
  const setups = Setup.listed(chat.id);
  const rules = Team.instructions();
  const after = own ? [setups.length === 0 ? "Worktree setups: none." : setups.join("\n"), rules === "" ? "instructions: none" : "instructions (for all mons):\n" + rules] : ["archived: " + (a.archived === null ? "no" : "yes")];
  return [...lines, ...mcp, ...after, "prompt (" + (a.prompt === null ? "the default" : own ? "your own" : "its own") + "):", Team.prompt(a)].join("\n");
}

const MONS_INPUT = z.object({
  action : z.enum(["list", "show", "create", "edit", "archive", "restore"]),
  name   : z.string().optional(),
  rename : z.string().describe("Edit: its new name.").optional(),
  about  : z.string().optional(),
  prompt : z.string().describe("Its whole system prompt; an edit keeps the old one in its history, which the user can revert to.").optional(),
  picture: z.string().describe("Edit: head-01 to head-24, or a picture show gave.").optional(),
  account: z.string().describe("Edit: its Claude account, one show lists as signed in.").optional(),
  model  : z.string().describe("Edit: the model its chat runs on, one show lists as offered.").optional(),
  effort : z.string().describe("Edit: how hard its model thinks, one of the levels show lists.").optional(),
  mcp    : z.record(z.string(), z.boolean()).describe("Edit: MCP servers by name, each true (on) or false (off); this switches them for every mon.").optional(),
});

const SETTINGS_INPUT = z.looseObject({
  action   : z.enum(["show", "set"]),
  name     : z.string().describe("Set: your new name.").optional(),
  about    : z.string().describe("Set: your one line for the chat list and the other mons.").optional(),
  picture  : z.string().describe("Set: a drawn look, av:shape.eyes.glasses.extra.body.detail, of the parts show lists.").optional(),
  prompt   : z.string().describe("Set: your whole system prompt: lasting rules only, never a one-time step or setup.").optional(),
  instructions: z.string().describe("Set: the instructions for all mons, one text every mon's system prompt carries, yours included; \"\" for none. The text before is kept in its history. Change it only when the user asks.").optional(),
  model    : z.string().describe("Set: the model your chat runs on, one show lists as offered; vendor:model for another vendor's.").optional(),
  effort   : z.string().describe("Set: how hard your model thinks, one of the levels show lists.").optional(),
  overview : z.boolean().describe("Set: Overview, the newest lines of every other mon's memory in each turn.").optional(),
  overview_lines: z.int().describe("Set: Overview's lines per mon.").optional(),
});

export const MONS = tool_def({
  name : "mons",
  info : "Manage the team's mons: list them (archived ones too), show one's settings by name, its system prompt included, create one (name, about: one line for the chat list and the other mons, prompt: its system prompt, by default the standard one), edit one by name, yourself too (only the fields given change; the answer says what changed), archive one by name (its chat and memory stay, and Settings or restore brings it back) or restore an archived one. No mon is ever deleted here. Create, edit, archive or restore only when the user asked for that change, or agreed to what you proposed; to brief a new mon, message it after creating it.",
  input: MONS_INPUT,
  exact: true,
  who  : ["mon"],
  needs: ["manage"],
  run  : (args, call) => Chat.on_chat(call.who, (chat) => (Chat.manages(chat) ? mons_tool(chat, args, call.tools) : { text: "Your Manage mons setting is off.", fail: true })),
});

export const SETTINGS = tool_def({
  name : "settings",
  info : "Your own settings, the ones the user sees in your settings in the app. show: each of them, your system prompt, your worktree setups and the instructions for all mons. set: only the fields given change, each checked first, and the answer says what changed, before → after; a changed system prompt keeps the old one in your prompt history, for the user to revert to in the app. Changes apply from your next turn. Change a setting only when the user asked for that change, or agreed to what you proposed. Manage mons, your Claude account and the MCP servers are the user's to change, in the app.",
  input: SETTINGS_INPUT,
  exact: true,
  who  : ["mon"],
  run  : (args, call) => Chat.on_chat(call.who, (chat) => own_settings(chat, args)),
});

// an edit of a mon's settings, done: each setting it changed, as
// "key: before → after", its prompt before and after, if that changed, and
// whether the one before went into its history (a default prompt only
// follows a new name)
type Edited = { mon: Mon; changes: string[]; prompt: [string, string] | null; kept: boolean };

// an edit of there's settings, whoever makes it: the owner in the app (by
// null), a mon with the mons tool, or there itself with the settings
// tool. What x doesn't give (or gives as null) stays; every value is
// checked before any is saved
function edit_mon(there: Chat.Chat, x: unknown, by: Chat.Chat | null): Edited | string {
  const a = Team.get(there.id);
  if (a === null) {
    return "No mon " + there.id + ".";
  }
  if (!rec(x)) {
    return "An edit is a JSON object.";
  }
  const sent = Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null && v !== undefined));
  const fields = Team.edit(a, sent);
  if (typeof fields === "string") {
    return fields;
  }
  const wanted = knobs(sent, there.mem);
  if (typeof wanted === "string") {
    return wanted;
  }
  const offer = Models.offer(fields.account);
  let pick = there.pick;
  for (const move of ["model", "effort"] as const) {
    const to = sent[move] === undefined ? pick : Pick.moved(pick, move, offer, text_of(sent[move]).trim());
    if (typeof to === "string") {
      return to;
    }
    pick = to;
  }
  const flag = ["overview", "manage"].find((k) => sent[k] !== undefined && typeof sent[k] !== "boolean");
  if (flag !== undefined) {
    return flag + " is true or false.";
  }
  if (sent.mcp !== undefined && (!rec(sent.mcp) || Object.values(sent.mcp).some((on) => typeof on !== "boolean"))) {
    return "mcp maps MCP servers' names to true (on) or false (off).";
  }
  const servers = Object.entries(rec(sent.mcp) ? sent.mcp : {});
  const no = servers.map(([n]) => Chat.no_mcp_server(there, n)).find((why) => why !== null);
  if (no !== undefined) {
    return no;
  }
  const before = settings_of(a, there);
  for (const [k, [n, on]] of servers.entries()) {
    const out = Chat.mcp_switch(there, n, on === true);
    if (out.error !== undefined) {
      const saved = servers.slice(0, k).map(([m, to]) => m + (to === true ? " on" : " off"));
      return out.error + (saved.length === 0 ? "" : " Saved before it: " + saved.join(", ") + ".");
    }
  }
  const was = Team.prompt(a);
  const now = Team.set(a.id, { ...fields, picture: Chat.own_picture(there, fields.picture) }, by === null ? null : Chat.name(by)) ?? a;
  if (now.account !== a.account) {
    Chat.moved(there);
  }
  overview_set(there, wanted);
  if (typeof sent.manage === "boolean" && sent.manage !== Chat.manages(there)) {
    there.mem.manage = sent.manage;
    Memory.save(there.mem);
  }
  if (Pick.label(pick) !== Pick.label(there.pick) || pick.profile !== there.pick.profile) {
    Chat.pick_to(there, pick);
  }
  const after = new Map(settings_of(now, there));
  const changes = before.flatMap(([k, v]) => (after.get(k) === v ? [] : [k + ": " + v + " → " + (after.get(k) ?? "")]));
  const prompt = Team.prompt(now);
  if (changes.length > 0 || was !== prompt) {
    Chat.edited(a.id);
  }
  Chat.change_all();
  return { mon: now, changes, prompt: was === prompt ? null : [was, prompt], kept: a.prompt !== now.prompt };
}

// an edit's answer to the mons tool, or (own) to the settings tool, with
// the instructions for all mons before and after, if it changed them
function edit_answer(out: Edited | string, own: boolean, rules: [string, string] | null): Done {
  if (typeof out === "string") {
    return { text: out, fail: true };
  }
  const name = out.mon.name;
  const all = [...out.changes, ...(out.prompt === null ? [] : ["prompt:", Diff.unified(out.prompt[0], out.prompt[1], DIFF_LINES)]), ...(rules === null ? [] : ["instructions:", Diff.unified(rules[0], rules[1], DIFF_LINES)])];
  if (all.length === 0) {
    return { text: "Nothing changed: " + (own ? "you have" : name + " has") + " these settings already.", fail: false };
  }
  if (!own) {
    return { text: "Edited " + name + ":\n" + all.join("\n"), fail: false };
  }
  const kept = !out.kept ? "" : " Your system prompt before is kept in your prompt history: the user can revert to it in your settings in the app, or you can set it back with prompt.";
  const ruled = rules === null || rules[0] === "" ? "" : " The instructions for all mons before are kept in their history: the user can revert to them in Settings in the app.";
  return { text: "Changed your settings:\n" + all.join("\n") + "\nThey apply from your next turn." + kept + ruled, fail: false };
}

function own_settings(chat: Chat.Chat, args: z.infer<typeof SETTINGS_INPUT>): Done {
  const a = Team.get(chat.id);
  if (a === null) {
    return { text: "No mon " + chat.id + ".", fail: true };
  }
  if (args.action === "show") {
    return { text: shown(a, chat, true), fail: false };
  }
  const { action, instructions: rules, ...given } = args;
  const rest = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null));
  const change = rules === undefined ? rest : { ...rest, instructions: rules };
  const why = Team.mine_refused(change, chat.mem.overview) ?? (rules === undefined ? null : Team.instructions_wrong(rules));
  if (why !== null) {
    return { text: why, fail: true };
  }
  const out = edit_mon(chat, rest, chat);
  const was = Team.instructions();
  if (typeof out !== "string" && rules !== undefined) {
    Team.instructions_set(rules, Chat.name(chat));
  }
  const now = Team.instructions();
  return edit_answer(out, true, was === now ? null : [was, now]);
}

const MON = new RegExp("^/api/mons/(" + MON_ID + ")(?:/(archive|restore|left|prompts))?$");

function team(): Response {
  const mons = Team.all().map((a) => {
    const mem = Chat.get(a.id)?.mem;
    const chat = Chat.get(a.id);
    return { ...shown_archived(a), account: a.account || config.PERSONAL, prompt: Team.prompt(a), own: a.prompt !== null, overview: mem?.overview ?? false, overview_lines: mem?.overview_lines ?? OVERVIEW_LINES, manage: chat === undefined ? false : Chat.manages(chat) };
  });
  return Response.json({ mons, template: template(), accounts: config.claude_accounts() } satisfies Api["/api/mons"]);
}

function answer(out: Answer): Response {
  return Response.json(out, { status: out.error === undefined ? 200 : 400 });
}

function of_mon(p: string, run: (chat: Chat.Chat, mon: Mon, what: string) => Response | Promise<Response>): Response | Promise<Response> {
  const [, id = "", what = ""] = MON.exec(p) ?? [];
  const chat = Chat.get(id);
  const mon = Team.get(id);
  return chat === undefined || mon === null ? answer({ error: "No mon " + id + "." }) : run(chat, mon, what);
}

// /api/mons/<id>: edit (posted); /archive, /restore; DELETE: delete
// (archived only); GET /api/mons/<id>/left: the folders a delete leaves;
// /prompts: GET its prompt's history, POST { id } to revert to a version
function mon_http(req: Request, p: string, tools: Tools): Response | Promise<Response> {
  return of_mon(p, async (chat, mon, what) => {
    if (req.method === "GET" && what === "left") {
      return Response.json({ left: left(chat, tools) } satisfies Api["/api/mons/:id/left"]);
    }
    if (req.method === "GET" && what === "prompts") {
      return Response.json({ prompt: Team.prompt(mon), versions: Team.versions(mon) } satisfies Api["/api/mons/:id/prompts"]);
    }
    if (req.method === "DELETE" && what === "") {
      return answer(await Chat.forget(chat));
    }
    if (req.method !== "POST" || (what !== "archive" && what !== "restore")) {
      return new Response("a mon is edited with a POST", { status: 405 });
    }
    const last = what === "archive" && Team.active().every((a) => a.id === chat.id);
    return answer(last ? { error: Chat.name(chat) + " is the last active mon, so it can't be archived." } : Chat.archive(chat, what === "archive"));
  });
}

const RULES = z.object({ id: z.number(), prompt: z.string() }).partial();

function instructions({ id, prompt: sent }: z.infer<typeof RULES>): Response {
  const prompt = id === undefined ? sent : Team.instructions_versions().find((v) => v.id === id)?.prompt;
  const why = prompt !== undefined ? Team.instructions_set(prompt, null) : id === undefined ? "prompt is text." : "That version is no longer kept.";
  return Response.json(why === null ? {} : { error: why }, { status: why === null ? 200 : 400 });
}

// back to a version of a mon's prompt, as the owner's change
function revert(chat: Chat.Chat, a: Mon, id: number): Answer {
  const version = Team.versions(a).find((v) => v.id === id);
  if (version === undefined) {
    return { error: "That version is no longer kept." };
  }
  const edited = edit_mon(chat, { prompt: version.prompt }, null);
  return typeof edited === "string" ? { error: edited } : {};
}

// a mon's default prompt, its name left as {Name}
function template(): string {
  return Prompts.prompt("mon");
}

// the scratch folders a delete can't reach: on devices not open now
function left(chat: Chat.Chat, tools: Tools): string[] {
  return [...tools.devices].filter(([, d]) => ![...d.links.values()].some((t) => t.live())).map(([name, d]) => name + ": " + ([...d.links.values()][0]?.scratch ?? "~/.monland/scratch") + "/" + chat.id);
}

export const ROUTES: Route[] = [
  posted(/^\/api\/mons$/, body(SENT), (sent, _req, _p, tools) => {
    const out = made_mon(sent, tools);
    return typeof out === "string" ? Response.json({ error: out }, { status: 400 }) : Response.json({ mon: shown_archived(out) });
  }, team),
  posted(new RegExp("^/api/mons/" + MON_ID + "$"), body(SENT), (sent, _req, p) => of_mon(p, (chat) => {
    const edited = edit_mon(chat, sent, null);
    return answer(typeof edited === "string" ? { error: edited } : {});
  }), mon_http),
  posted(new RegExp("^/api/mons/" + MON_ID + "/prompts$"), body(z.object({ id: z.number() })), ({ id }, _req, p) => of_mon(p, (chat, mon) => answer(revert(chat, mon, id))), mon_http),
  { path: MON, run: mon_http },
  posted(/^\/api\/instructions$/, body(RULES), instructions, (req) => (req.method === "GET" ? Response.json({ prompt: Team.instructions(), versions: Team.instructions_versions() } satisfies Api["/api/instructions"]) : new Response("the instructions for all mons are read or set", { status: 405 }))),
];
