import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { Out as Done, Whose } from "../protocol/model.ts";
import { Limit } from "../core/model/model.ts";
import { Cleanup, Submons, SubmonTool } from "../features/submons/submons.ts";
import { Diff } from "../lib/diff.ts";
import { Memory } from "../core/memory/memory.ts";
import { Owner } from "../core/auth/auth.ts";
import { Pick } from "../lib/pick.ts";
import { Push } from "../core/push/push.ts";
import { Reap } from "./reap.ts";
import { Settings } from "../features/team-admin/team-admin.ts";
import { Setup } from "../core/workspace/workspace.ts";
import { SignIns } from "../features/providers/providers.ts";
import { Team, type Mon, Prompts } from "../core/team/team.ts";
import { Holders } from "../core/holders/holders.ts";
import { looks_said } from "../lib/looks.ts";
import * as Lock from "./lock.ts";
import * as Service from "../core/service/service.ts";
import * as Pins from "../features/pins/pins.ts";
import { SUBMON_TODO, Todo, TODO } from "../features/todo/todo.ts";
import { DEVICE_TOOLS, tool_def, Tools, type ToolDef } from "../core/tools/tools.ts";
import { LEAD_TIMERS, MON_TIMERS } from "../features/timers/timers.ts";
import { Search } from "../features/search/search.ts";
import { Script, Token } from "../features/scripts/scripts.ts";
import { ACTIVE, type Answer, FRAME, IDLE, OVERVIEW_LINES, OVERVIEW_LINES_MOST, PING, QUIT, type Pin, TICK, type TodoItem, WIRE } from "../protocol/app.ts";
import * as Web from "../core/http/http.ts";
import * as config from "../core/config/config.ts";
import { err_stack, err_why } from "../lib/err.ts";
import { get, rec, text_of } from "../lib/json.ts";
import * as Chat from "../core/chat/chat.ts";

const PID        = config.DIR + "/server.pid";
const SETTLE     = 200;
const PIN_SWEEP     = 3600e3;
const DIFF_LINES = 120;
// what a socket may hold unsent (Bun's default, 16 MiB, drops the rest)
const BUFFER     = 2 ** 31 - 1;
const OWN        = ["/ws"];
let tools: Tools;

function made_mon(x: unknown): Answer & { mon?: Mon } {
  const fields = Team.fields(x, null);
  const wanted = knobs(x, { overview: false, overview_lines: OVERVIEW_LINES });
  if (typeof fields === "string") {
    return { error: fields };
  }
  if (typeof wanted === "string") {
    return { error: wanted };
  }
  const made = Team.add(fields);
  const chat = Chat.open(made.id, tools);
  overview_set(chat, wanted);
  if (get(x, "manage") === true) {
    chat.mem.manage = true;
  }
  Memory.save(chat.mem);
  const mon = Team.set(made.id, { ...fields, picture: Chat.own_picture(chat, fields.picture) }, null) ?? made;
  Chat.team_soon();
  return { mon };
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
function mons_tool(chat: Chat.Chat, args: z.infer<typeof MONS_INPUT>): Done {
  const { action } = args;
  const name = (args.name ?? "").trim();
  const line = (a: Mon) => a.name + (a.archived === 0 ? "" : " (archived)") + ": " + a.about;
  if (action === "list") {
    return { text: Team.all().map(line).join("\n"), fail: false };
  }
  if (action === "create") {
    const prompt = (args.prompt ?? "").trim();
    const out = made_mon({ name, about: args.about ?? "", picture: "", prompt: prompt === "" ? Team.default_prompt(name) : prompt });
    return out.mon === undefined ? { text: out.error ?? "Not made.", fail: true } : { text: "Made " + line(out.mon) + ". Message it to brief it.", fail: false };
  }
  const them = Team.by_name(name);
  const there = them === null ? undefined : Chat.chats.get(them.id);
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
    if (them.archived !== 0) {
      return { text: them.name + " is archived already.", fail: true };
    }
    if (them.id === chat.id) {
      return { text: "You can't archive yourself.", fail: true };
    }
    if (Team.active().every((a) => a.id === them.id)) {
      return { text: them.name + " is the last active mon, so it can't be archived.", fail: true };
    }
  } else if (them.archived === 0) {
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
    ["model", pick.profile ?? pick.vendor + ":" + pick.model],
    ["effort", pick.effort || "none"],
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
  const parts = (move: "model" | "effort") => Pick.parts(pick, move, config.OFFER).join(", ") || "none";
  const owners = "the user's to change, in the app";
  const more: Record<string, string> = {
    account: own ? owners : "signed in: " + config.claude_accounts().join(", "),
    model  : "offered: " + parts("model") + "; vendors: " + config.OFFER.vendors.join(", "),
    effort : pick.model + "'s: " + parts("effort"),
    overview_lines: "1 to " + OVERVIEW_LINES_MOST,
    ...(own ? { picture: looks_said() } : {}),
    ...(own ? { manage: owners } : {}),
  };
  const lines = settings_of(a, chat).filter(([k]) => !own || !k.startsWith("mcp ")).map(([k, v]) => k + ": " + v + (Object.hasOwn(more, k) ? " (" + more[k] + ")" : ""));
  const mcp = own ? [] : chat.tools.mcp.all.size === 0 ? ["mcp: none set up"] : [];
  const setups = Setup.listed(chat.id);
  const rules = Team.instructions();
  const after = own ? [setups.length === 0 ? "Worktree setups: none." : setups.join("\n"), rules === "" ? "instructions: none" : "instructions (for all mons):\n" + rules] : ["archived: " + (a.archived === 0 ? "no" : "yes")];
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

const MONS = tool_def({
  name : "mons",
  info : "Manage the team's mons: list them (archived ones too), show one's settings by name, its system prompt included, create one (name, about: one line for the chat list and the other mons, prompt: its system prompt, by default the standard one), edit one by name, yourself too (only the fields given change; the answer says what changed), archive one by name (its chat and memory stay, and Settings or restore brings it back) or restore an archived one. No mon is ever deleted here. Create, edit, archive or restore only when the user asked for that change, or agreed to what you proposed; to brief a new mon, message it after creating it.",
  input: MONS_INPUT,
  exact: true,
  who  : ["mon"],
  needs: ["manage"],
  run  : (args, call) => Chat.on_chat(call.who, (chat) => (Chat.manages(chat) ? mons_tool(chat, args) : { text: "Your Manage mons setting is off.", fail: true })),
});

const SETTINGS = tool_def({
  name : "settings",
  info : "Your own settings, the ones the user sees in your settings in the app. show: each of them, your system prompt, your worktree setups and the instructions for all mons. set: only the fields given change, each checked first, and the answer says what changed, before → after; a changed system prompt keeps the old one in your prompt history, for the user to revert to in the app. Changes apply from your next turn. Change a setting only when the user asked for that change, or agreed to what you proposed. Manage mons, your Claude account and the MCP servers are the user's to change, in the app.",
  input: SETTINGS_INPUT,
  exact: true,
  who  : ["mon"],
  run  : (args, call) => Chat.on_chat(call.who, (chat) => own_settings(chat, args)),
});

// the most a notification says
const NOTIFY = 1000;

function notify(who: string, text: string, url: string): Done {
  const name = Team.get(who)?.name ?? who;
  if (text === "" || text.length > NOTIFY) {
    return { text: "A notification's text has 1 to " + NOTIFY + " characters.", fail: true };
  }
  if (url !== "" && !(/^\/(?!\/)/.test(url) || /^https?:\/\/[^\s]+$/i.test(url))) {
    return { text: "url is a path of this app (/m/…) or an http(s) address.", fail: true };
  }
  Push.notify(Owner.open(), text, { title: name, url: url || "/m/" + who, tag: "notify-" + who });
  return { text: "Sent to the user's notifications.", fail: false };
}

const NOTIFY_TOOL = tool_def({
  name : "notify",
  info : "Send the user a notification now, on every device where they turned notifications on: text, and url, what a tap opens (a page of this app, such as /m/<your id>, or a web address; by default your chat). Your replies notify them already when they're away: use this only for what they asked to be told of.",
  input: z.object({ text: z.string(), url: z.string().optional() }),
  who  : ["mon", "script"],
  run  : (args, call) => notify(call.who, args.text.trim(), (args.url ?? "").trim()),
});

const LIMITS_TOOL = tool_def({
  name : "limits_reset",
  info : "Wake every call on this server waiting for an AI service's usage limit (other turns, summaries), when the user says a limit was reset early. Each asks again once; one still limited waits again.",
  input: z.object({}),
  who  : ["mon"],
  run  : () => {
    const n = Limit.resume();
    const held = Holders.poke();
    const woke = "Woke " + n + " call" + (n === 1 ? "" : "s") + " waiting for a usage limit" + (held === 0 ? "" : ", and told " + held + " running submon" + (held === 1 ? " or held turn" : "s or held turns") + " to ask again if one waits") + "; any still limited waits again.";
    return { text: n + held === 0 ? "No call was waiting for a usage limit." : woke, fail: false };
  },
});

const TOOLS: ToolDef[] = [...Search.TOOLS, TODO, SUBMON_TODO, ...MON_TIMERS, Chat.MESSAGE, Pins.PIN, SubmonTool.TOOL, NOTIFY_TOOL, LIMITS_TOOL, SETTINGS, MONS, ...DEVICE_TOOLS, SubmonTool.MESSAGE, SubmonTool.LEAD_TOOL, ...LEAD_TIMERS];


// a note in the chats of the mons a pin held for
function pin_note(pin: Pin, text: string): void {
  Pins.homes(pin).forEach((id) => {
    const chat = Chat.chats.get(id);
    if (chat !== undefined) {
      Chat.note(chat, text);
    }
  });
}

// the pins whose time is up leave quietly, a note each, no push
function pin_sweep(): void {
  Pins.sweep().forEach(({ pin, why }) => pin_note(pin, "📌 unpinned (" + why + "): " + Pins.line(pin)));
}

// the memory page's list of pins: read them, or unpin one ({ unpin: id })
async function pins(req: Request): Promise<Response> {
  if (req.method === "POST") {
    const pin = Pins.unpin(Number(get(await req.json().catch(() => null), "unpin")));
    if (pin !== null) {
      pin_note(pin, "📌 unpinned by the user: " + Pins.line(pin));
    }
  }
  return Response.json(Pins.read());
}

// where what has no mon of its own goes: the oldest active mon's chat
function first(): Chat.Chat {
  return Chat.chats.get(Team.first().id) as Chat.Chat;
}

function signed_in(whose: Whose): void {
  for (const chat of Chat.chats.values()) {
    const mem = chat.mem;
    const last = mem.count === 0 ? null : Memory.at(mem, mem.count - 1).signed_out;
    if (last?.provider === whose.provider && last.account === whose.account) {
      void Chat.TurnCalls.take(chat.turn, { kind: "note", text: Prompts.prompt("signed-in"), images: [] });
    }
  }
}

function chat_of(id: string | null): Chat.Chat {
  return (id === null ? undefined : Chat.chats.get(id)) ?? first();
}

function attach(sock: Chat.Sock): void {
  const { tab, host, work, scratch, shell } = sock.data;
  if (host === null) {
    return;
  }
  const link = { send: (msg: object) => Chat.send(sock, msg), live: () => Chat.socks.has(sock), work, scratch, shell };
  sock.data.device = Tools.attach(tools, tab, host, sock.data.who, link, Owner.kept());
  if (sock.data.device !== host) {
    Chat.send(sock, { $: "note", text: host + " was taken: the server calls this computer " + sock.data.device + "." });
  }
}

function leave(sock: Chat.Sock, quit: boolean): void {
  Chat.socks.delete(sock);
  Chat.chats.get(sock.data.mon)?.socks.delete(sock);
  if (quit && sock.data.device !== null) {
    Tools.detach(tools, sock.data.tab, sock.data.device);
  } else if (sock.data.device !== null) {
    Tools.lost(tools, sock.data.tab, sock.data.device);
  }
}

// a device's acts go to the chat of the mon that ran them (else the
// oldest active mon's); a browser's to the chat it was made in (else the
// one it shows), or open another
function heard(sock: Chat.Sock, text: string): void {
  let msg: Record<string, unknown> = {};
  try {
    const got: unknown = JSON.parse(text);
    msg = rec(got) ? got : {};
  } catch (err) {
    return Chat.send(sock, { $: "ack", id: "", ...Chat.fail(err) });
  }
  if (sock.data.device !== null) {
    const who = msg.$ === "done" ? text_of(msg.mon) : "";
    const chat = (who === "" ? undefined : Chat.chats.get(who)) ?? first();
    return void Chat.answer(chat, sock, msg);
  }
  const shown = Chat.chats.get(sock.data.mon);
  if (msg.$ === "open") {
    shown?.socks.delete(sock);
    Chat.join(chat_of(text_of(msg.mon)), sock);
    sock.data.active = 0;
    return Chat.send(sock, { $: "ack", id: text_of(msg.id) });
  }
  // the link may have left the chat an act was made in since; what
  // the link would be sent of a chat, only its own
  const id = typeof msg.mon === "string" ? msg.mon : sock.data.mon;
  const chat = Chat.chats.get(id);
  if (chat === undefined) {
    return Chat.send(sock, { $: "ack", id: text_of(msg.id), error: "No mon " + id + "." });
  }
  if (chat !== shown && msg.$ === "zoom") {
    return Chat.send(sock, { $: "ack", id: text_of(msg.id) });
  }
  void Chat.answer(chat, sock, msg);
}

async function team(req: Request): Promise<Response> {
  if (req.method === "POST") {
    const out = made_mon(await req.json().catch(() => null));
    return Response.json(out, { status: out.error === undefined ? 200 : 400 });
  }
  const mons = Team.all().map((a) => {
    const mem = Chat.chats.get(a.id)?.mem;
    const chat = Chat.chats.get(a.id);
    return { ...a, account: a.account || config.PERSONAL, prompt: Team.prompt(a), own: a.prompt !== null, overview: mem?.overview ?? false, overview_lines: mem?.overview_lines ?? OVERVIEW_LINES, manage: chat === undefined ? false : Chat.manages(chat) };
  });
  return Response.json({ mons, template: template(), accounts: config.claude_accounts() });
}

// /api/mons/<id>: edit; /archive, /restore; DELETE: delete (archived
// only); GET /api/mons/<id>/left: the folders a delete leaves;
// /prompts: GET its prompt's history, POST { id } to revert to a version
async function mon_http(req: Request, id: string, what: string): Promise<Response> {
  const chat = Chat.chats.get(id);
  const mon = Team.get(id);
  const out = (body: Answer & { todo?: TodoItem[] }) => Response.json(body, { status: body.error === undefined ? 200 : 400 });
  if (chat === undefined || mon === null) {
    return out({ error: "No mon " + id + "." });
  }
  if (req.method === "GET" && what === "left") {
    return Response.json({ left: left(chat) });
  }
  if (req.method === "GET" && what === "prompts") {
    return Response.json({ prompt: Team.prompt(mon), versions: Team.versions(mon) });
  }
  if (req.method === "DELETE" && what === "") {
    return out(await forget(chat));
  }
  if (req.method !== "POST") {
    return new Response("a mon is edited with a POST", { status: 405 });
  }
  if (what === "archive" || what === "restore") {
    const last = what === "archive" && Team.active().every((a) => a.id === id);
    return out(last ? { error: Chat.name(chat) + " is the last active mon, so it can't be archived." } : Chat.archive(chat, what === "archive"));
  }
  const x: unknown = await req.json().catch(() => null);
  if (what === "prompts") {
    return out(revert(chat, mon, get(x, "id")));
  }
  if (what === "todo") {
    const asked = Todo.asked(x, false);
    const items = typeof asked === "string" ? asked : Todo.change(id, asked);
    return out(typeof items === "string" ? { error: items } : { todo: items });
  }
  const sent = rec(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => APP_FIELDS.includes(k))) : x;
  const edited = edit_mon(chat, sent, null);
  return out(typeof edited === "string" ? { error: edited } : {});
}

// back to a version of a mon's prompt, as the owner's change
function revert(chat: Chat.Chat, a: Mon, id: unknown): Answer {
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
function left(chat: Chat.Chat): string[] {
  return [...tools.devices].filter(([, d]) => ![...d.links.values()].some((t) => t.live())).map(([name, d]) => name + ": " + ([...d.links.values()][0]?.scratch ?? "~/.monhive/scratch") + "/" + chat.who);
}

async function forget(chat: Chat.Chat): Promise<Answer> {
  if (!Chat.archived(chat)) {
    return { error: "Archive " + Chat.name(chat) + " before deleting it." };
  }
  if (chat.turn.busy) {
    return { error: Chat.name(chat) + " is still finishing a turn: delete it once that ends." };
  }
  Chat.stop(chat, null);
  clearTimeout(chat.bell);
  Chat.chats.delete(chat.id);
  Tools.mon_drop(tools, chat.who);
  Team.drop(chat.id);
  Token.drop(chat.id);
  Setup.drop(chat.id);
  Pins.drop(chat.id);
  Todo.drop(chat.id);
  chat.socks.forEach((sock) => Chat.join(first(), sock, chat.id));
  Chat.team_soon();
  for (const [device] of Tools.opened(tools)) {
    void Tools.on_device(tools, device, { name: "drop", input: { mon: chat.who }, cwd: "main" }, AbortSignal.timeout(60e3), crypto.randomUUID());
  }
  await chat.writes;
  Memory.stop(chat.mem);
  fs.rmSync(chat.mem.dir, { recursive: true, force: true });
  return {};
}

async function page(p: string, req: Request): Promise<Response> {
  const chat = chat_of(new URL(req.url).searchParams.get("mon"));
  const mem = chat.mem;
  switch (p) {
    case "/api/tree": {
      const q = new URL(req.url).searchParams.get("get");
      if (q === null) {
        return Response.json(Memory.meta(mem));
      }
      const get = q.split(",").slice(0, 200);
      return Response.json(get.map((key) => Memory.card(mem, ...(key.split(".").map(Number) as [number, number]))));
    }
    case "/api/act": {
      const refused = post_only(req);
      if (refused !== null) {
        return refused;
      }
      const msg = { ...Object.fromEntries(new URL(req.url).searchParams), req };
      // not another mon's chat for one that is gone
      const asked = new URL(req.url).searchParams.get("mon");
      if (asked !== null && asked !== chat.id) {
        return Response.json({ error: "No mon " + asked + "." }, { status: 404 });
      }
      const out = await Chat.apply(chat, msg, "");
      return Response.json(out, { status: out.status ?? (out.error === undefined ? 200 : 400) });
    }
    case "/api/imported": {
      return Response.json(Chat.done(chat));
    }
    case "/api/mons": {
      return await team(req);
    }
  }
  if (p === "/api/submons" || p.startsWith("/api/submons/")) {
    return await Submons.http(req, p);
  }
  if (p === "/api/tokens" || p.startsWith("/api/tokens/")) {
    return await Token.http(req, p);
  }
  const one = /^\/api\/mons\/([a-z0-9]{1,16})(?:\/(archive|restore|left|prompts|todo))?$/.exec(p);
  if (one !== null) {
    return await mon_http(req, one[1], one[2] ?? "");
  }
  if (p === "/api/signins" || p === "/api/signins/code") {
    return await SignIns.http(req, p, signed_in);
  }
  switch (p) {
    case "/api/settings": {
      return await settings(req);
    }
    case "/api/instructions": {
      return await instructions_http(req);
    }
    case "/api/pins": {
      return await pins(req);
    }
    case "/api/media": {
      if (req.method !== "POST" || req.body === null) {
        return new Response("a file is posted", { status: 405 });
      }
      // a device's upload names the mon it is for
      const q = new URL(req.url).searchParams;
      const who = q.get("who");
      const to = (who === null ? undefined : Chat.chats.get(who)) ?? chat;
      const file = q.get("name") ?? "";
      const size = req.headers.get("content-length");
      const room = Web.room(file, size === null ? null : Number(size));
      const out = typeof room === "string" ? { error: room } : await Memory.media_add(to.mem, req.body, file, room);
      return Response.json("error" in out ? out : { ...out, url: "/media/" + to.id + "/" + out.name }, { status: "error" in out ? 400 : 200 });
    }
  }
  if (p.startsWith("/media/")) {
    return Web.media(Chat.stored(p), req);
  }
  const file = Chat.stored(p);
  const keep = { "cache-control": "private, max-age=31536000, immutable" };
  return file === null ? new Response("not found", { status: 404 }) : new Response(Bun.file(file), { headers: keep });
}

async function http(req: Request, server: Bun.Server<Chat.Sock["data"]>): Promise<Response | undefined> {
  const p = new URL(req.url).pathname;
  const away = /^(cross|same)-site$/.test(req.headers.get("sec-fetch-site") ?? "");
  if (away && (req.method !== "GET" || p.startsWith("/api/") || p === "/ws")) {
    return new Response("not from another site", { status: 403 });
  }
  try {
    const own = await Owner.http(req);
    if (own !== null) {
      return own;
    }
    if (!OWN.includes(p) && !p.startsWith("/image/") && !p.startsWith("/media/") && !p.startsWith("/api/")) {
      return Web.file(p, req, (id) => Chat.opening(chat_of(id)));
    }
    // a script's, signed with its token, not the owner's sign-in
    if (p.startsWith("/api/script/")) {
      return await Script.http(req, p, tools);
    }
    if (!Owner.is(req)) {
      return new Response("sign in first", { status: 401 });
    }
    if (p === "/ws") {
      const q    = new URL(req.url).searchParams;
      const who  = Owner.hash(Owner.token(req));
      const data = { who, tab: q.get("tab") ?? "", wire: q.get("wire"), host: q.get("device"), work: q.get("work") ?? "~/.monhive/work", scratch: q.get("scratch"), shell: q.get("shell") === "PowerShell" ? "PowerShell" : null, device: null, seen: new Set<string>(), active: 0, mon: chat_of(q.get("mon")).id, joined: Date.now() };
      return server.upgrade(req, { data }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    return await page(p, req);
  } catch (err) {
    return Response.json({ error: err_why(err) }, { status: 500 });
  }
}

function post_only(req: Request): Response | null {
  return req.method === "POST" ? null : new Response("an act is a POST", { status: 405 });
}

export async function serve(port: number): Promise<void> {
  Reap.start();
  await Lock.lock();
  fs.writeFileSync(PID, String(process.pid));
  Owner.open();
  const hello = Team.open();
  Push.keys();
  tools = Tools.serve({
    note       : (text) => Chat.note(first(), text),
    change     : () => {
      Chat.chats.forEach((chat) => Chat.change(chat));
      Chat.team_soon();
    },
    off        : () => config.MCP_OFF,
    task_index : Submons.asks,
    taken      : Submons.report,
  }, TOOLS);
  Todo.watch((id) => {
    const chat = Chat.chats.get(id);
    if (chat !== undefined) {
      Chat.change(chat);
    }
  });
  Chat.boot(tools, hello);
  Submons.boot(tools, async (w) => {
    const chat = Chat.chats.get(w.mon);
    return chat !== undefined && (await Chat.wake(chat, w)).error === undefined;
  }, () => Chat.team_soon());
  Cleanup.start();
  SubmonTool.boot(tools, async (mon) => {
    const chat = Chat.chats.get(mon);
    if (chat === undefined) {
      return "No mon " + mon + ".";
    }
    const why = await Memory.settle(chat.mem, chat.mem.count, chat.turn.halt.signal);
    return why ?? Memory.view(chat.mem, chat.mem.count, Memory.fitted(chat.mem));
  }, (mon) => Chat.chats.get(mon)?.pick ?? null);
  watch();
  pin_sweep();
  setInterval(() => pin_sweep(), PIN_SWEEP).unref();
  process.on("unhandledRejection", unowned);
  Bun.serve<Chat.Sock["data"]>({
    port,
    hostname           : "127.0.0.1",
    idleTimeout        : 0,
    maxRequestBodySize : Infinity,
    fetch              : async (req, server) => {
      const res = await http(req, server);
      return res === undefined ? res : Owner.renamed(req, res);
    },
    websocket          : {
      maxPayloadLength         : FRAME,
      backpressureLimit        : BUFFER,
      closeOnBackpressureLimit : true,
      perMessageDeflate        : { compress: "dedicated", decompress: false },
      idleTimeout              : PING / 1000,
      open(ws: Chat.Sock) {
        Chat.event("a socket", () => {
          if (ws.data.wire !== String(WIRE)) {
            ws.send(JSON.stringify({ $: "error", text: "This page or Monhive is older than the server: reload or reopen it (its installer gives the latest).", build: Web.BUILD, wire: WIRE }));
            return;
          }
          Chat.socks.add(ws);
          if (ws.data.host === null) {
            Chat.send(ws, { $: "team", mons: Chat.mon_rows() });
            Chat.join(chat_of(ws.data.mon), ws);
          } else {
            attach(ws);
          }
        }, () => ws.close(1011));
      },
      message(ws: Chat.Sock, data) {
        const text = String(data);
        if (text === ACTIVE || text === IDLE) {
          ws.data.active = text === ACTIVE ? Date.now() : 0;
          const chat = Chat.chats.get(ws.data.mon);
          if (text === ACTIVE && chat !== undefined && chat.socks.has(ws)) {
            Chat.opened(chat);
          }
        } else if (Chat.socks.has(ws)) {
          heard(ws, text);
        }
      },
      close(ws: Chat.Sock, code) {
        Chat.event("a socket", () => leave(ws, code === QUIT));
      },
    },
  });
  setInterval(() => {
    const kept = Owner.kept();
    Chat.socks.forEach((sock) => {
      if (kept.has(sock.data.who)) {
        sock.send(TICK);
        return;
      }
      leave(sock, true);
      sock.close(QUIT, "signed out");
    });
    Tools.prune(tools, kept);
    Chat.follow();
  }, PING / 2);
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(sig, () => process.exit(0));
  }
  process.on("exit", () => {
    fs.rmSync(PID, { force: true });
    SignIns.end_all();
    Chat.chats.forEach((chat) => {
      if (chat.turn.call !== null) {
        Memory.stop(chat.mem);
        return;
      }
      // a call cut by the restart is logged, with no result, and what
      // waited for it after it
      try {
        Chat.flush(chat);
        chat.turn.later.splice(0).forEach((l) => l.step());
      } catch (err) {
        console.error("monhive: " + err_stack(err));
      }
      Chat.stop(chat, null);
      Memory.stop(chat.mem);
    });
  });
  console.log("monhive: serving on port " + port + " (127.0.0.1), data in " + config.DIR);
  Service.ready("serve");
  for (const note of [config.MCP_ENV_NOTE, config.MCP_FILE_STARTUP_NOTE]) {
    if (note !== null) {
      console.error("monhive: " + note);
    }
  }
}

async function settings(req: Request): Promise<Response> {
  const fresh = { "cache-control": "no-store" };
  if (req.method === "GET") {
    Chat.follow();
    return Response.json(Settings.page(), { headers: fresh });
  }
  if (req.method !== "POST") {
    return new Response("settings are read or saved", { status: 405 });
  }
  const out = await Settings.save(req);
  if (out.saved.length > 0) {
    console.log("monhive: settings saved: " + out.saved.join(", "));
  }
  if (out.wrote) {
    Chat.offer_all();
    Chat.chats.forEach((chat) => Chat.change(chat));
  }
  return Response.json(out.body, { status: out.status, headers: fresh });
}

// an editor or Settings saves by moving a new file over the old one,
// which a watch on the file itself stops seeing
function watch(): void {
  const names = [config.FILE_PATH, config.KEYS_PATH].map((f) => path.basename(f));
  const off = (err: unknown) => console.error("monhive: settings saved by hand apply after a restart: " + err_why(err));
  let settle: Timer | undefined;
  const reload = () => {
    try {
      config.config_reload();
      Chat.offer_all();
    } catch (err) {
      console.error("monhive: the settings changed on disk, but " + err_why(err) + "; the ones before stay");
    }
  };
  try {
    fs.watch(config.DIR, (_, name) => {
      if (name === null || names.includes(path.basename(name))) {
        clearTimeout(settle);
        settle = setTimeout(reload, SETTLE);
      }
    }).on("error", off);
  } catch (err) {
    off(err);
  }
}

function unowned(err: unknown): void {
  console.error("monhive: a failure no one owned: " + err_stack(err));
}


// an edit of a mon's settings, done: each setting it changed, as
// "key: before → after", its prompt before and after, if that changed, and
// whether the one before went into its history (a default prompt only
// follows a new name)
type Edited = { mon: Mon; changes: string[]; prompt: [string, string] | null; kept: boolean };

// what the app's settings of a mon send
const APP_FIELDS = ["name", "about", "picture", "prompt", "account", "overview", "overview_lines", "manage"];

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
  let pick = there.pick;
  for (const move of ["model", "effort"] as const) {
    const to = sent[move] === undefined ? pick : Pick.moved(pick, move, config.OFFER, text_of(sent[move]).trim());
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
    Chat.EDITED.set(a.id, Date.now());
  }
  Chat.chats.forEach((c) => Chat.change(c));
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

// /api/instructions: GET the instructions for all mons and their history; POST
// { prompt } to set them, or { id } to revert to a version, as the owner
async function instructions_http(req: Request): Promise<Response> {
  if (req.method === "GET") {
    return Response.json({ prompt: Team.instructions(), versions: Team.instructions_versions() });
  }
  if (req.method !== "POST") {
    return new Response("the instructions for all mons are read or set", { status: 405 });
  }
  const x: unknown = await req.json().catch(() => null);
  const id = get(x, "id");
  const prompt = id === undefined ? get(x, "prompt") : Team.instructions_versions().find((v) => v.id === id)?.prompt;
  const why = typeof prompt === "string" ? Team.instructions_set(prompt, null) : id === undefined ? "prompt is text." : "That version is no longer kept.";
  return Response.json(why === null ? {} : { error: why }, { status: why === null ? 200 : 400 });
}
