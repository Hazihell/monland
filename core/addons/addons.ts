// An addon's process runs as the user does, so the questions hold against
// a mistake, not against one that means harm.

import * as path from "node:path";
import { z } from "zod";
import { Owner } from "../auth/auth.ts";
import { DeviceTools } from "../devices/devices.ts";
import { body, posted, type Route } from "../http/http.ts";
import { Locale } from "../locale/locale.ts";
import { Memory } from "../memory/memory.ts";
import { tool_def, Tools, type ToolDef } from "../tools/tools.ts";
import { Vault } from "../vault/vault.ts";
import { Waits } from "../waits/waits.ts";
import { clip } from "../../lib/clip.ts";
import { delivery_text } from "../../lib/delivery.ts";
import { err_why } from "../../lib/err.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import { base_of } from "../../lib/places.ts";
import type { Api, MonRow, Waiting, Work } from "../../protocol/app.ts";
import type { Block, Out } from "../../protocol/model.ts";
import { COMMAND_S, field_wrong, INPUTS, LATE_EXIT, PRESS, SIZE, STATE_MOST, type AddonId, type AddonRow, type CalledOut, type EndedCard, type Field, type Known, type Link, type LinkedRun, type Old, type Piece, type Put, type SettingShown, type ToAddon, type Use, type Value, type Wait } from "../../protocol/addon.ts";
import { adopted, type Adopted } from "./adopted.ts";
import { Asks } from "./asks.ts";
import { Cards } from "./cards.ts";
import { Folder, type Copied } from "./folder.ts";
import { Guide } from "./guide.ts";
import { Links, type Linking, type Records } from "./links.ts";
export type { Linking } from "./links.ts";
import { Pieces } from "./pieces.ts";
import { Programs, type Program, type Said, type Send } from "./process.ts";
import { Puts, type Whose } from "./puts.ts";
import { MONLAND, Store, type Addon, type Code } from "./store.ts";

const VALUE = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const TELLS = 30;
const TELLS_IN = 3600e3;

const LOG = 60;
const SHOWN = 4000;

const LOOK_MS = 500;
const BOOT_MS = 1000;
const ANSWERS_MS = 500;
const PREVIEW_MS = 3600e3;
const PIECE_CALL_S = 60;
const PUT_MS = 100;
const NO_MOST = 500;

const ALL = new Map<AddonId, Program>();
// of those in dev: the files last tried, and why they don't run
const TRIED = new Map<Program, { mark: string; failed: string | null }>();
const WATCHED = new Set<Program>();
const PREVIEWS = new Map<string, Preview>();
const TOLD = new Map<AddonId, number[]>();
const LOCKED = new WeakMap<Addon, string>();
const PUT_AGAIN = new Map<Whose, boolean>();

type Keep = (saved: Map<string, Addon["state"]["saved"][string]>) => Promise<void> | void;
type Group = { changes: Keep[]; written: Promise<string | null> };
const KEEPING = new WeakMap<Program, Group>();

let VAULT = Vault.on();
let PORT = 0;
let HOME: Home;
let ADDED: ToolDef[] = [];
let MONS: Known[] | null = null;

type Home = {
  uses  : () => Promise<Use[] | null>;
  file  : (link: string) => string | null;
  says  : (mon: MonId, text: string) => Promise<string | null>;
  leads : (mon: MonId, submon: SubmonId) => boolean;
  put   : (whose: Whose) => void;
  whose : (id: string) => Omit<Old, "row"> | null;
  links : Records;
};

const in_turn = turns();
const kept_in_turn = turns();

const PIECE_CALL = body(z.object({ mon: z.string().brand<"MonId">(), name: z.string(), input: z.record(z.string(), z.unknown()), submon: z.string().brand<"SubmonId">().optional(), pressed: z.boolean().default(false), stamp: z.string().optional() }));
type PieceCall = Exclude<ReturnType<typeof PIECE_CALL>, string>;

const OWN: Route[] = [
  posted(/^\/api\/addons$/, body(z.object({ url: z.string() })), async ({ url }, _, __, tools) => replied(await install(tools, url, () => Promise.resolve(null))), () => Response.json({ addons: [...ALL.values()].map(row) } satisfies Api["/api/addons"], { headers: { "cache-control": "no-store" } })),
  posted(/^\/api\/addons\/[a-z0-9-]+$/, body(z.object({ do: z.enum(["update", "off", "on", "remove"]) })), (b, _, at, tools) => of(at, async (p) => replied(await CHANGE[b.do](tools, p))), not_posted),
  posted(/^\/api\/addons\/[a-z0-9-]+\/settings$/, body(z.object({ set: z.record(z.string(), VALUE) })), ({ set }, _, at) => of(at, async (p) => replied(await configure(p, set))), not_posted),
  posted(/^\/api\/addons\/[a-z0-9-]+\/revoke$/, body(z.object({ for: z.string(), scope: z.string() })), (allow, _, at) => of(at, (p) => {
    Store.save(p.addon, { allows: p.addon.state.allows.filter((a) => a.for !== allow.for || a.scope !== allow.scope) });
    return replied(p);
  }), not_posted),
  posted(/^\/api\/addons\/[a-z0-9-]+\/forget$/, body(z.object({ name: z.string() })), ({ name }, _, at) => of(at, async (p) => {
    const why = await forget(p, name);
    await tell_settings(p);
    return replied(why ?? p);
  }), not_posted),
  posted(/^\/api\/addons\/[a-z0-9-]+\/cards\/[\w-]+$/, body(z.object({ action: z.string(), values: z.record(z.string(), VALUE).default({}), press: PRESS.optional() })), ({ action, values, press }, _, at) => done(Cards.act(at.split("/")[3], at.split("/")[5], action, values, press)), (_, at) => Response.json({ why: Cards.ended(at.split("/")[3], at.split("/")[5]) } satisfies EndedCard, { headers: { "cache-control": "no-store" } })),
  posted(/^\/api\/addons\/[a-z0-9-]+\/cards\/[\w-]+\/size$/, body(z.object({ size: SIZE })), ({ size }, _, at) => done(Cards.size(at.split("/")[3], at.split("/")[5], size)), not_posted),
  posted(/^\/api\/addons\/[a-z0-9-]+\/cards\/[\w-]+\/input$/, body(INPUTS), async (inputs, req, at) => done(await Cards.input(at.split("/")[3], at.split("/")[5], inputs, req.signal)), not_posted),
  { path: /^\/api\/addons\/[a-z0-9-]+\/cards\/[\w-]+\/picture$/, run: (req, at) => {
    const q = new URL(req.url).searchParams;
    return Cards.picture(at.split("/")[3], at.split("/")[5], { has: q.get("has") ?? "", screen: q.get("screen") ?? crypto.randomUUID(), spare: q.has("spare") }, req.signal);
  } },
  { path: /^\/api\/addons\/[a-z0-9-]+\/piece\/\w+\.js$/, run: (_, at) => of(at, (p) => module_of(p, at)) },
  posted(/^\/api\/addons\/[a-z0-9-]+\/call$/, PIECE_CALL, (asked, req, at, tools) => of(at, (p) => piece_call(tools, p, asked, req.signal)), not_posted),
  { path: /^\/api\/addons\/[a-z0-9-]+\/note$/, run: (req, at) => {
    const q = new URL(req.url).searchParams;
    const note = shown_for(String(q.get("mon")) as MonId).find(([p]) => p.addon.id === at.split("/")[3])?.[1].waits.find((w) => w.key === q.get("key"))?.note;
    return note === undefined ? Response.json({ error: "This has no note." }, { status: 404 }) : Response.json({ note } satisfies Api["/api/addons/:id/note"], { headers: { "cache-control": "no-store" } });
  } },
  posted(/^\/api\/vault$/, body(z.object({ do: z.literal("reset") })), async (_, __, ___, tools) => {
    await reset_vault(tools);
    return Response.json({});
  }, not_posted),
  Asks.ROUTE,
];

type Preview = { p: Program; mon: MonId; till: number };

// for a browser with no sign-in, as the mon's is: one addon's looks, with
// no secret Monland knows, and of what it could do only the calls that read
const PREVIEW: Route[] = [
  previewed(/^\/api\/previews\/[\w-]+$/, ({ p, mon }, at) => {
    const { dev, app, ...addon } = row(p);
    const piece = piece_of(p)?.piece ?? null;
    const page = { addon: { ...addon, dev: dev && { ...dev, failed: dev.failed && "" }, app: app && { ...app, failed: app.failed && "" } }, cards: Cards.of(mon).filter((c) => c.addon === p.addon.id), piece: piece && { ...piece, src: at + "/piece/" + path.basename(piece.src) }, puts: Addons.puts(mon).filter((put) => put.addon === p.addon.id) } satisfies Api["/api/previews/:id"];
    return new Response(JSON.stringify(page, (_, x: unknown) => (typeof x === "string" ? Programs.masked(p, x) : x)), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }),
  previewed(/^\/api\/previews\/[\w-]+\/piece\/\w+\.js$/, ({ p }, at) => module_of(p, at)),
  previewed(/^\/api\/previews\/[\w-]+\/call$/, async ({ p, mon }, _, req, tools) => {
    const asked = PIECE_CALL({ ...z.record(z.string(), z.unknown()).catch({}).parse(await req.json().catch(() => ({}))), mon, pressed: false });
    const reads = typeof asked !== "string" && typeof p.addon.program !== "string" && p.addon.program.manifest.app?.calls.some((c) => c.name === asked.name && c.rerun) === true;
    return reads ? await piece_call(tools, p, asked, req.signal, (text) => Programs.masked(p, text)) : Response.json({ error: "A preview answers only the calls its addon.json marks rerun." }, { status: 403 });
  }),
];

function previewed(path: RegExp, run: (it: Preview, at: string, req: Request, tools: Tools) => Promise<Response> | Response): Route {
  return { path, script: true, run: (req, at, tools) => {
    const it = PREVIEWS.get(at.split("/")[3]);
    return it === undefined || it.till < Date.now() || removed(it.p) !== null ? Response.json({ error: "This preview is over: check the addon again for a new one." }, { status: 404 }) : run(it, at, req, tools);
  } };
}

function piece_of(p: Program): { piece: Piece; js: string } | null {
  const { id, program, state } = p.addon;
  if (!state.on || typeof program === "string" || program.manifest.app === undefined) {
    return null;
  }
  const made = Pieces.of(program);
  const { places, address = null, icon, top, needs, labels, calls } = program.manifest.app;
  return typeof made !== "object" ? null : { piece: { addon: id, name: program.manifest.name, places, address, ...(icon === undefined ? {} : { icon }), ...(top ? { top } : {}), ...(needs ? { needs } : {}), ...(labels === undefined ? {} : { labels }), press: calls.filter((c) => c.press).map((c) => c.name), src: "/api/addons/" + id + "/piece/" + made.hash + ".js" }, js: made.js };
}

function module_of(p: Program, at: string): Response {
  const it = piece_of(p);
  if (it === null || path.basename(it.piece.src) !== path.basename(at)) {
    return Response.json({ error: "This piece of " + p.addon.id + " is gone." }, { status: 404 });
  }
  return new Response(it.js, { headers: { "content-type": "text/javascript;charset=utf-8", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
}

async function piece_call(tools: Tools, p: Program, asked: PieceCall, stop: AbortSignal, shown = (text: string) => text): Promise<Response> {
  const out = await piece_ran(tools, p, asked, stop);
  const waits = asked.stamp !== undefined && wait_of(p, asked, asked.stamp) !== undefined;
  return out.fail ? Response.json({ error: shown(out.text) }, { status: 400 }) : Response.json({ text: shown(out.text), ...(waits ? { waits } : {}) } satisfies Api["/api/addons/:id/call"], { headers: { "cache-control": "no-store" } });
}

async function piece_ran(tools: Tools, p: Program, asked: PieceCall, stop: AbortSignal, always_stops = false): Promise<Out & { unanswered?: boolean }> {
  const { mon, name, input, submon, pressed, stamp } = asked;
  const { id, program, state } = p.addon;
  if (!state.on || typeof program === "string") {
    return failed("The addon " + id + " is " + (state.on ? "broken." : "off."));
  }
  const call = program.manifest.app?.calls.find((c) => c.name === name);
  const given = program.inputs.get(name)?.safeParse(input);
  if (call === undefined || given === undefined) {
    return failed(id + "'s addon.json has no app call " + name + ".");
  }
  if (!given.success) {
    return failed(z.prettifyError(given.error));
  }
  if (call.press && !pressed) {
    return failed("Only the user's own press runs " + name + ": call it at once as they press a button, a link or a field, with nothing awaited before.");
  }
  const wait = stamp === undefined ? undefined : wait_of(p, asked, stamp);
  if (stamp !== undefined && wait === undefined) {
    return failed("This changed as you pressed Done, so nothing was done: read it again.");
  }
  const seat = tools.mons.get(mon);
  if (seat === undefined) {
    return failed("There is no mon " + mon + ".");
  }
  if (submon !== undefined && !HOME.leads(mon, submon)) {
    return failed(none_led(mon, submon));
  }
  const read = wait === undefined ? {} : { text: wait.text, ...(wait.asks === undefined ? {} : { asks: wait.asks }), ...(wait.note === undefined ? {} : { note: wait.note }) };
  // a press stands though its page has gone since
  const ends = always_stops ? stop : call.press || wait !== undefined ? p.life.signal : AbortSignal.any([stop, p.life.signal]);
  const { out, unanswered } = await Programs.ran(p, { ...call, timeout: PIECE_CALL_S }, { ...given.data, ...read }, { mon, ...(submon === undefined ? {} : { submon }), folders: folders_of(mon, seat.mem), until: Date.now() + PIECE_CALL_S * 1e3 }, ends);
  return { ...(out === null ? failed("The addon " + id + " was updated during this call.") : call.press ? await passed_on(mon, out) : out), unanswered };
}

function wait_of(p: Program, { mon, name, input }: PieceCall, stamp: string): Wait | undefined {
  return Puts.of(mon).find(([addon]) => addon === p.addon.id)?.[1].waits.find((w) => w.key === input.key && w.done === name && Waits.stamp(w) === stamp);
}

async function passed_on(mon: MonId, out: CalledOut): Promise<Out> {
  const why = out.fail || out.say === undefined ? null : await HOME.says(mon, out.say);
  return why === null ? out : failed("It is kept, but the mon wasn't told: " + why);
}

function none_led(mon: MonId, submon: SubmonId): string {
  return "The mon " + mon + " has no submon " + submon + ".";
}

function live(p: Program): boolean {
  return p.addon.state.on && typeof p.addon.program !== "string";
}

function askers(): Program[] {
  return [...ALL.values()].filter((p) => live(p) && typeof p.addon.program !== "string" && p.addon.program.starts_input !== null);
}

function handed(p: Program): void {
  void Links.hand_over(p, HOME.links, ({ mon, submon }, text) => {
    if (HOME.leads(mon, submon)) {
      Puts.put(p.addon.id, { mon, submon, text });
      put_soon(submon);
    }
  });
}

function shown_for(whose: Whose): Array<[Program, ReturnType<typeof Puts.of>[number][1]]> {
  return Puts.of(whose).flatMap(([id, kept]) => {
    const p = ALL.get(id);
    return p === undefined || !live(p) ? [] : [[p, kept]];
  });
}

export namespace Addons {

  export async function boot(tools: Tools, port: number, home: Home): Promise<{ turned_off: string[] }> {
    PORT = port;
    HOME = home;
    VAULT = Vault.on();
    Locale.on_change(() => ALL.forEach((p) => void tell_settings(p)));
    for (const addon of await Store.all()) {
      Programs.end_left(addon);
      ALL.set(addon.id, made(tools, addon));
    }
    const turned_off = turn_off_clashing();
    list_tools(tools);
    // an app left open over a restart keeps its rows and pages; before run,
    // which tells of a piece built later to chats not there yet
    const built = [...ALL.values()].flatMap(({ addon: { program, code, state } }) => (state.on && typeof program !== "string" ? [Pieces.build(program, code)] : []));
    await Promise.race([Promise.all(built), Bun.sleep(BOOT_MS)]);
    ALL.forEach((p) => {
      run(tools, p);
      watch(tools, p);
    });
    return { turned_off };
  }

  export const cards = Cards.of;

  export function pieces(): Piece[] {
    return [...ALL.values()].map((p) => piece_of(p)?.piece).filter((piece) => piece !== undefined).sort((a, b) => (a.addon < b.addon ? -1 : 1));
  }

  export function waiting(mon: MonId): Waiting[] {
    return [...Asks.waiting(mon), ...Cards.waiting(mon), ...shown_for(mon).flatMap(([p, kept]) => kept.waits.map((wait): Waiting => {
      const { note, path, answered: _, ...w } = wait;
      return { $: "put", addon: p.addon.id, by: shipped(p) || typeof p.addon.program === "string" ? null : p.addon.program.manifest.name, ...w, ...(w.check === undefined ? { noted: note !== undefined } : { noted: false, note }), stamp: Waits.stamp(wait), ...(path === undefined ? {} : { to: base_of({ addon: p.addon.id, address: address_of(p) }, mon) + path }) };
    }))];
  }

  export function works(mon: MonId): Work[] {
    return shown_for(mon).flatMap(([p, { works = [] }]) => works.map(({ path, ...w }) => ({ ...w, addon: p.addon.id, to: base_of({ addon: p.addon.id, address: address_of(p) }, mon) + path })));
  }

  export function answer_call(mon: MonId, addon: AddonId, key: string): string | undefined {
    return shown_for(mon).find(([p]) => p.addon.id === addon)?.[1].waits.find((w) => w.key === key)?.answered;
  }

  export async function give_answer(tools: Tools, mon: MonId, { addon, name, input, since, again }: { addon: AddonId; name: string; input: { key: string; text: string; request: string }; since: number; again: boolean }, ms: number): Promise<string | null> {
    // one that was handed the answer and took its wait away has taken it
    const none = (why: string, handed: boolean) => (handed && !Puts.of(mon).some(([id, { waits }]) => id === addon && waits.some((w) => w.key === input.key && w.since === since)) ? null : "The addon " + addon + " " + why);
    const p = ALL.get(addon);
    if (p === undefined || p.phase.$ === "off" || p.phase.$ === "down") {
      return none("isn't running.", again);
    }
    const late = AbortSignal.timeout(ms);
    const out = await piece_ran(tools, p, { mon, name, input, pressed: true }, late, true);
    const handed = out.unanswered === true;
    return !out.fail ? null : late.aborted ? none("didn't answer in time.", again || handed) : handed ? none("stopped as it was given this.", true) : out.text.slice(0, NO_MOST);
  }

  export function puts(whose: Whose): Put[] {
    return shown_for(whose).flatMap(([p, { state }]) => (state === null ? [] : [{ addon: p.addon.id, state }]));
  }

  export function block(whose: Whose): Block {
    return { text: shown_for(whose).map(([p, { text }]) => (text === "" ? "" : "From the addon " + p.addon.id + ":\n" + text + "\n\n")).join(""), mark: false };
  }

  export const drop = Puts.drop;

  export function starts(): Array<{ addon: AddonId; info: string; input: z.ZodObject; required: boolean }> {
    return askers().flatMap(({ addon: { id, program } }) => {
      const [field, input = null] = typeof program === "string" ? [] : [program.manifest.starts, program.starts_input];
      return field === undefined || input === null ? [] : [{ addon: id, info: field.info, input, required: field.required }];
    }).sort((a, b) => (a.addon < b.addon ? -1 : 1));
  }

  export function link(who: Parameters<typeof Links.ask>[1], tasks: Parameters<typeof Links.ask>[2], stop: AbortSignal): Promise<{ no: string } | Linking[]> {
    return Links.ask(askers(), who, tasks, stop);
  }

  export function brief(mon: MonId, submon: SubmonId, { addon, text }: Linking["texts"][number]): void {
    Puts.put(addon, { mon, submon, text });
  }

  export function hand_over(): void {
    askers().forEach(handed);
  }

  export function ran(links: Link[], run: Omit<LinkedRun, "key">): void {
    links.forEach(({ addon, key }) => {
      const p = ALL.get(addon);
      p !== undefined && Programs.tell(p, { $: "run", ...run, key });
    });
  }

  export function replaced(): string[] {
    return [...new Set([...ALL.values()].flatMap(({ addon: { program, state } }) => (state.on && typeof program !== "string" ? program.manifest.replaces : [])))].sort();
  }

  export function mons(rows: MonRow[]): void {
    const now = rows.map(({ id, name, archived, submons = [] }): Known => ({ id, name, archived: archived !== 0, submons: submons.map((s) => ({ id: s.id, name: s.name, runs: s.status === "running" })) }));
    if (JSON.stringify(now) !== JSON.stringify(MONS)) {
      MONS = now;
      ALL.forEach(tell_mons);
    }
  }

  export const TOOL = tool_def({
    name  : "addon",
    info  : "Monland's addons: programs on the server's computer that add tools for you and your submons, cards in the chat, places of their own in the app, settings and background work. To make or change one, read guide first; topic is one of its parts. new: a working one in a new folder. dev: run a folder's files live, and again at each save. check: what is wrong with one in dev, what its tool answers to input, and a page to see it as the user does. install: url, a git repo's, or a repo's full path on the server's computer, which goes live at once (the user is asked about a repo from elsewhere). list: what is installed, and how each does. update: fetch and run its newest commit. log: its latest lines. off, on. remove: its settings, saved secrets and data go too, so the user is asked if it has secrets or comes with Monland; off keeps them, unless its line in the list says otherwise. One that comes with Monland is updated with it, and stays listed, off, when removed. Its tools are yours from your next turn.",
    input : z.object({
      action : z.enum(["guide", "new", "dev", "check", "install", "list", "update", "log", "off", "on", "remove"]),
      id     : z.string().optional().describe("Which addon: for update, log, off, on and remove."),
      url    : z.string().optional().describe("For install."),
      folder : z.string().optional().describe("For new, dev and check: its full path on the server's computer."),
      app    : z.boolean().optional().describe("For new: with a row in the mon menu and a page."),
      topic  : z.string().optional().describe("For guide."),
      tool   : z.string().optional().describe("For check."),
      input  : z.record(z.string(), z.unknown()).optional().describe("For check."),
    }),
    who   : ["mon"],
    needs : ["manage"],
    run   : async ({ action, id, url, folder, app, topic, tool, input }, call) => {
      if (action === "guide") {
        const text = Guide.of(topic ?? "start");
        return text === null ? failed("The guide has no " + topic + ". Its topics: " + Guide.TOPICS + ".") : said(text);
      }
      if (action === "list") {
        return said([...ALL.values()].map((p) => line(row(p))).join("\n") || "No addons.");
      }
      if (action === "install") {
        return url === undefined ? failed("install needs a url.") : answered(await install(call.tools, url, (from) => Asks.once(call.tools, { addon: null, mon: call.who, for: "install", text: "Install the addon at " + from + "? It runs on the server's computer as you.", input: [], scope: from }, call.signal)));
      }
      if (action === "new" || action === "dev" || action === "check") {
        const dir = Folder.at(folder ?? "");
        if (dir === null) {
          return failed(action + " needs a folder: its full path on the server's computer.");
        }
        if (action === "new") {
          const made = await Folder.made(dir, app === true);
          return typeof made === "string" ? failed(made) : said(made.said);
        }
        return action === "dev" ? answered(await develop(call.tools, dir)) : await checked(call.tools, dir, call.who, tool === undefined ? null : (name) => Tools.call(call.tools, call.who, { id: call.id, name: name + "__" + tool, args: input ?? {} }, call.signal, call.by));
      }
      const p = ALL.get(id as AddonId);
      if (p === undefined) {
        return failed(none(id ?? ""));
      }
      if (action === "log") {
        const text = clip();
        text.add(Programs.log(p.addon, LOG) || "Its log is empty.");
        return said(text.text());
      }
      const kept = [p.addon.state.sealed, p.addon.state.saved].flatMap(Object.keys).length;
      const text = shipped(p) ? "Delete all the addon " + p.addon.id + " keeps, its settings and secrets too, and turn it off?" : "Remove the addon " + p.addon.id + "? The secrets it keeps (" + kept + ") go too.";
      const no = action === "remove" && (kept > 0 || shipped(p)) ? await Asks.once(call.tools, { addon: p.addon.id, mon: call.who, for: "remove", text, input: [], scope: p.addon.id }, call.signal) : null;
      return no === null ? answered(await CHANGE[action](call.tools, p)) : failed(no);
    },
  });

  export const ROUTES: Route[] = [...PREVIEW, ...OWN.map((route): Route => ({ ...route, run: (req, at, tools) => (Owner.browser(req) ? route.run(req, at, tools) : Response.json({ error: "Addons are the web app's: a device can't use this." }, { status: 403 })) }))];

}

const CHANGE: Record<"update" | "off" | "on" | "remove", (tools: Tools, p: Program) => Promise<Program | string>> = {
  update: async (tools, p) => {
    const dev_over = () => in_turn(async () => removed(p) ?? await renewed(tools, p, () => Store.dev_over(p.addon)));
    if (p.addon.state.url === MONLAND) {
      return p.addon.state.dev === null ? p.addon.id + " comes with Monland, and is updated with it." : await dev_over();
    }
    const fetched = await fetch_whole(p.addon.state.url);
    if (typeof fetched === "string") {
      return p.addon.state.dev === null || p.addon.state.commit === "" ? fetched : await dev_over();
    }
    return await in_turn(async () => {
      const [id, now] = [p.addon.id, fetched.program.manifest.id];
      const why = removed(p) ?? clash(fetched.program, id) ?? (now !== id ? "The repo is now " + now + "'s, not " + id + "'s: remove " + id + " and install it." : fetched.commit === p.addon.state.commit && p.addon.state.dev === null && typeof p.addon.program !== "string" ? "Already at its newest commit, " + short(fetched.commit) + ": a change is taken once it is committed." : null);
      try {
        return why ?? await renewed(tools, p, () => Store.swap(p.addon, fetched, p.addon.state.url));
      } finally {
        Store.drop(fetched.dir);
      }
    });
  },
  off: (tools, p) => switched(tools, p, false),
  on: (tools, p) => switched(tools, p, true),
  remove: (tools, p) => in_turn(async () => {
    const why = removed(p);
    if (why !== null) {
      return why;
    }
    const stays = shipped(p);
    if (stays) {
      Store.save(p.addon, { on: false });
    } else {
      ALL.delete(p.addon.id);
    }
    list(tools);
    await Programs.stop(p, "remove");
    Puts.clear(p.addon.id);
    stays ? await kept_in_turn(() => Store.clear(p.addon)) : Store.remove(p.addon);
    return p;
  }),
};

async function renewed(tools: Tools, p: Program, change: () => void): Promise<Program> {
  await Programs.stop(p, "update");
  try {
    change();
  } finally {
    list(tools);
    run(tools, p);
  }
  return p;
}

function switched(tools: Tools, p: Program, on: boolean): Promise<Program | string> {
  return in_turn(async () => {
    const why = on && !p.addon.state.on ? clash(p.addon.program, p.addon.id) : null;
    if (why !== null) {
      return why;
    }
    if (p.addon.state.on !== on && removed(p) === null) {
      Store.save(p.addon, { on });
      on && typeof p.addon.program !== "string" && Pieces.again(p.addon.program);
      list(tools);
      on ? run(tools, p) : await Programs.stop(p, "off");
    }
    return removed(p) ?? p;
  });
}

function shipped(p: Program): boolean {
  return p.addon.state.url === MONLAND && typeof p.addon.program !== "string";
}

function removed(p: Program): string | null {
  return ALL.get(p.addon.id) === p ? null : "The addon " + p.addon.id + " was removed meanwhile.";
}

async function fetch_whole(url: string): ReturnType<typeof Store.fetch> {
  const got = await Store.fetch(url);
  const why = typeof got === "string" ? null : await Pieces.build(got.program, got.dir + "/code");
  if (typeof got === "string" || why === null) {
    return got;
  }
  Store.drop(got.dir);
  return why;
}

async function install(tools: Tools, given: string, asked: (url: string) => Promise<string | null>): Promise<Program | string> {
  const source = Store.source(given);
  if (typeof source === "string") {
    return source;
  }
  const no = Store.local(source.url) ? null : await asked(source.url);
  const fetched = no ?? await fetch_whole(source.url);
  if (typeof fetched === "string") {
    return fetched;
  }
  return await in_turn(async () => {
    const at = ALL.get(fetched.program.manifest.id);
    try {
      const why = clash(fetched.program, fetched.program.manifest.id);
      if (why !== null) {
        return why;
      }
      if (at !== undefined && at.addon.state.dev !== null && at.addon.state.url !== MONLAND) {
        return await renewed(tools, at, () => Store.swap(at.addon, fetched, source.url));
      }
      const addon = Store.place(fetched, source.url);
      return typeof addon === "string" ? addon : await renewed(tools, added(tools, addon), () => {});
    } finally {
      Store.drop(fetched.dir);
    }
  });
}

function added(tools: Tools, addon: Addon): Program {
  const p = made(tools, addon);
  ALL.set(addon.id, p);
  return p;
}

async function develop(tools: Tools, from: string): Promise<Program | string> {
  const on = in_dev(from);
  if (on !== undefined) {
    const p = await switched(tools, on, true);
    await reload(tools, on);
    return p;
  }
  const got = await Folder.copied(from);
  if (typeof got === "string") {
    return got;
  }
  return await in_turn(async () => {
    try {
      if (typeof got.program === "string") {
        return from + " can't run, so dev isn't on: " + got.program;
      }
      const id = got.program.manifest.id;
      const why = clash(got.program, id);
      if (why !== null) {
        return why;
      }
      const addon = ALL.get(id)?.addon ?? Store.begun(id, from);
      if (typeof addon === "string") {
        return addon;
      }
      const p = ALL.get(id) ?? added(tools, addon);
      Store.save(addon, { on: true, dev: { from, code: addon.state.dev?.code ?? null, mark: "" } });
      await tried(tools, p, from, got);
      watch(tools, p);
      return p;
    } finally {
      Store.drop(got.dir);
    }
  });
}

function in_dev(from: string): Program | undefined {
  return [...ALL.values()].find((p) => p.addon.state.dev?.from === from);
}

function watch(tools: Tools, p: Program): void {
  if (WATCHED.has(p) || p.addon.state.dev === null) {
    return;
  }
  WATCHED.add(p);
  TRIED.has(p) || TRIED.set(p, { mark: p.addon.state.dev.mark, failed: null });
  void (async () => {
    while (removed(p) === null && p.addon.state.dev !== null) {
      await reload(tools, p).catch((err: unknown) => console.error("monland: addon " + p.addon.id + " can't be run from its folder: " + err_why(err)));
      await Bun.sleep(LOOK_MS);
    }
    WATCHED.delete(p);
    TRIED.delete(p);
  })();
}

async function reload(tools: Tools, p: Program): Promise<void> {
  const { dev, on } = p.addon.state;
  const now = dev === null || !on ? null : await Folder.seen(dev.from);
  if (dev === null || now === null || (typeof now !== "string" && now.mark === TRIED.get(p)?.mark)) {
    return;
  }
  const got = typeof now === "string" ? now : await Folder.copied(dev.from, p.addon.id);
  if (typeof got === "string") {
    TRIED.set(p, { mark: "", failed: got });
    return;
  }
  await in_turn(async () => {
    if (removed(p) === null && p.addon.state.on && p.addon.state.dev?.from === dev.from && TRIED.get(p)?.mark !== got.mark) {
      await tried(tools, p, dev.from, got);
    }
    Store.drop(got.dir);
  });
}

// one process at a time, as two would share its data; what doesn't come up
// makes way for the version before it
async function tried(tools: Tools, p: Program, from: string, { dir, mark, program }: Copied): Promise<void> {
  const no = typeof program === "string" ? program : clash(program, p.addon.id);
  if (typeof program === "string" || no !== null) {
    TRIED.set(p, { mark, failed: no });
    return;
  }
  const { code, program: before } = p.addon;
  await renewed(tools, p, () => Store.try_copy(p.addon, dir + "/code", program));
  const why = await Programs.came_up(p);
  if (why === null) {
    Store.good(p.addon, { from, mark });
  } else {
    await renewed(tools, p, () => Object.assign(p.addon, { code, program: before }));
  }
  TRIED.set(p, { mark, failed: why === null ? null : "it " + why });
}

async function checked(tools: Tools, dir: string, mon: MonId, call: ((id: AddonId) => Promise<Out>) | null): Promise<Out> {
  const p = in_dev(dir);
  if (p === undefined) {
    return failed("No addon runs from " + dir + ": dev does that.");
  }
  await reload(tools, p);
  const now = row(p);
  const runs = now.on && now.dev?.failed === null && now.app?.failed == null && now.process?.state !== "down";
  const [types, old, changed] = await Promise.all([Folder.types(dir), Folder.old_library(dir), Folder.uncommitted(dir)]);
  const out = runs && call !== null ? await call(p.addon.id) : null;
  const preview = crypto.randomUUID();
  PREVIEWS.forEach(({ till }, id) => till < Date.now() && PREVIEWS.delete(id));
  PREVIEWS.set(preview, { p, mon, till: Date.now() + PREVIEW_MS });
  const text = [
    line(row(p)),
    types === null ? null : "Its types are wrong:\n" + types,
    old ? "Its monland.ts isn't this Monland's: new on its folder brings that one, and changes nothing else." : null,
    out === null ? null : "The tool " + (out.fail ? "failed: " : "answered: ") + out.text,
    changed === "" ? null : "Not committed, so not in an install:\n" + changed,
    "Its cards in your chat, " + (now.app === null ? "" : "its places in the app ") + "and its settings, as the user sees them, for an hour: http://127.0.0.1:" + PORT + "/preview/" + preview,
  ].filter((part) => part !== null).join("\n\n");
  return { ...out, text, fail: !runs || types !== null || out?.fail === true };
}

function turns(): <T>(change: () => T | Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (change) => {
    const mine = last.then(change);
    last = mine.catch(() => {});
    return mine;
  };
}

function made(tools: Tools, addon: Addon): Program {
  const p: Program = Programs.made(addon, {
    settings : () => settings(addon),
    said     : (msg, over, send) => hear(tools, p, msg, over, send).catch((err: unknown) => {
      if ("id" in msg) {
        send(answer(msg.id, err_why(err)));
      }
    }),
    old      : () => old_of(p),
    up       : (took) => {
      took !== null && Store.save(addon, { adopted: { ...addon.state.adopted, ...took.marks } });
      tell_mons(p);
      askers().includes(p) && handed(p);
    },
    ended    : () => Cards.drop(tools, addon.id, null),
    failing  : (why) => tools.hub.note("The addon " + addon.id + " keeps ending: it " + why + ". Monland goes on starting it, a minute apart."),
  });
  return p;
}

function run(tools: Tools, p: Program): void {
  const { program, code, state } = p.addon;
  if (state.on && typeof program !== "string" && program.manifest.app !== undefined && Pieces.of(program) === undefined) {
    void Pieces.build(program, code).then(() => tools.hub.change());
  }
  const main = typeof p.addon.program === "string" ? undefined : p.addon.program.manifest.main;
  if (p.addon.state.on && main !== undefined) {
    Programs.start(p, main);
  } else {
    void Programs.stop(p, "off");
  }
}

function old_of({ addon: { program, state } }: Program): Adopted | null {
  const table = typeof program === "string" ? undefined : program.manifest.adopts;
  const old = table === undefined ? null : adopted(table, HOME.whose, state.adopted);
  return old === null || old.old.length === 0 ? null : old;
}

function list(tools: Tools): void {
  list_tools(tools);
  tools.hub.change();
  ALL.forEach((p) => Puts.whose(p.addon.id).forEach(put_soon));
}

function address_of(p: Program): string | null {
  const { program } = p.addon;
  return typeof program === "string" ? null : program.manifest.app?.address ?? null;
}

function clash(program: Code | string, id: AddonId): string | null {
  const address = typeof program === "string" ? undefined : program.manifest.app?.address;
  const other = address === undefined ? undefined : [...ALL.values()].find((p) => p.addon.id !== id && live(p) && address_of(p) === address);
  return other === undefined ? null : id + " claims the address /m/<mon>/" + address + ", which is " + other.addon.id + "'s: turn " + other.addon.id + " off first, or give one of them another address.";
}

function turn_off_clashing(): string[] {
  const said: string[] = [];
  for (const p of [...ALL.values()].filter(live).sort((a, b) => Number(shipped(b)) - Number(shipped(a)))) {
    const why = clash(p.addon.program, p.addon.id);
    if (why !== null) {
      Store.save(p.addon, { on: false });
      console.error("monland: " + why);
      said.push("The addon " + p.addon.id + " is off now: " + why);
    }
  }
  return said;
}

function tell_mons(p: Program): void {
  if (MONS !== null && p.phase.$ === "up") {
    Programs.tell(p, { $: "mons", mons: MONS });
  }
}

// in id order, so a restart leaves the models' cached list as it was
function list_tools(tools: Tools): void {
  ADDED.forEach((def) => Tools.unregister(tools, def));
  ADDED = [...ALL.values()].sort((a, b) => (a.addon.id < b.addon.id ? -1 : 1)).flatMap((p) => (p.addon.state.on ? [...tools_of(p), ...commands_of(p)] : []));
  ADDED.forEach((def) => Tools.register(tools, def));
}

function tools_of(p: Program): ToolDef[] {
  const program = p.addon.program;
  return typeof program === "string" ? [] : program.manifest.tools.map((tool) => tool_def({
    name  : p.addon.id + "__" + tool.name,
    info  : tool.info,
    input : program.inputs.get(tool.name) ?? z.object({}),
    who   : tool.who,
    needs : tool.always ? [] : ["mcp"],
    rerun : tool.rerun,
    run   : async (input, call) => {
      if (tool.asks !== undefined) {
        const no = await Asks.once(call.tools, { addon: p.addon.id, mon: call.who, for: tool.asks, text: "Let " + program.manifest.name + " run " + tool.name + "?", input: Object.entries(input).map(([key, x]) => [key, shown(typeof x === "string" ? x : JSON.stringify(x, null, 2))]), scope: tool.name }, AbortSignal.any([call.signal, p.life.signal]));
        if (no !== null) {
          return failed(no);
        }
      }
      // a yes, and the input checked, are for the version called: an update
      // meanwhile has the call start over
      const out = p.addon.program !== program ? null : await Programs.call(p, tool, input, { mon: call.who, ...(call.by.as === "submon" ? { submon: call.by.id } : {}), folders: folders_of(call.who, call.seat.mem) }, call.signal);
      return out ?? await Tools.call(call.tools, call.who, { id: call.id, name: p.addon.id + "__" + tool.name, args: input }, call.signal, call.by);
    },
  }));
}

function commands_of(p: Program): ToolDef[] {
  const program = p.addon.program;
  return typeof program === "string" ? [] : program.manifest.commands.map(({ name, info }) => tool_def({
    name  : p.addon.id + "__" + name,
    info,
    input : program.inputs.get(name) ?? z.object({}),
    who   : ["script"],
    run   : async (input, call): Promise<Out> => {
      const { until, token } = call.by;
      const late = AbortSignal.timeout(Math.max(0, until - Date.now()));
      const out = p.addon.program !== program ? null : await Programs.call(p, { name, rerun: false, timeout: COMMAND_S.most }, input, { mon: call.who, folders: folders_of(call.who, call.seat.mem), until: until - ANSWERS_MS }, AbortSignal.any([call.signal, late]));
      if (late.aborted) {
        return { ...failed(p.addon.id + " " + name + " took too long and was stopped."), data: { exit: LATE_EXIT } };
      }
      return out === null ? await Tools.scripted(call.tools, call.who, { token, until }, { name: p.addon.id + "__" + name, args: input }, call.signal) : { text: out.text, fail: out.fail, data: { exit: out.exit } };
    },
  }));
}

function folders_of(mon: MonId, memory: Memory): string[] {
  return [DeviceTools.mon_dir(mon), Memory.media_dir(memory)];
}

async function hear(tools: Tools, p: Program, msg: Said, over: AbortSignal, send: Send): Promise<void> {
  const addon = p.addon;
  if (msg.$ === "frame") {
    Cards.frame(addon.id, msg);
    return;
  }
  if ("mon" in msg && !tools.mons.has(msg.mon)) {
    send(answer(msg.id, "There is no mon " + msg.mon + "."));
    return;
  }
  switch (msg.$) {
    case "card":
      send(answer(msg.id, Cards.put(tools, addon.id, msg.mon, msg.card, send)));
      return;
    case "uncard":
      Cards.drop(tools, addon.id, msg.why ?? "", msg.card);
      send(answer(msg.id, null));
      return;
    case "tell": {
      const late = Date.now() - TELLS_IN;
      const told = (TOLD.get(addon.id) ?? []).filter((at) => at > late);
      if (told.length < TELLS) {
        TOLD.set(addon.id, [...told, Date.now()]);
        Tools.report(tools, { mon: msg.mon, submon: msg.submon }, crypto.randomUUID(), delivery_text("addon", addon.id, msg.text));
      }
      send(answer(msg.id, told.length < TELLS ? null : "It told the mons " + TELLS + " times in the last hour, the most it may."));
      return;
    }
    case "put":
      send(answer(msg.id, put(p, msg)));
      return;
    case "ask": {
      const { mon, for: risk, text, scope } = msg;
      send(answer(msg.id, risk === "money" ? await Asks.once(tools, { addon: addon.id, mon, for: risk, text, input: [], scope }, over) : await Asks.wait(tools, addon, { mon, for: risk, text, scope }, over)));
      return;
    }
    case "save":
      send(answer(msg.id, await keep(p, async (saved) => {
        saved.set(msg.name, { box: await unlocked(addon, () => Vault.seal(VAULT, addon.id, "own " + msg.name, msg.value)), guarded: msg.guarded });
      })));
      return;
    case "read": {
      KEEPING.delete(p);
      const kept = await kept_in_turn(() => addon.state.saved[msg.name]);
      const no = kept === undefined ? "There is no secret " + msg.name + "." : !kept.guarded ? null : await Asks.wait(tools, addon, { mon: msg.mon, for: "secret", text: "Let " + addon.id + " use the saved " + msg.name + "? " + msg.why, scope: msg.name }, over);
      send(no === null ? { $: "answer", id: msg.id, ok: true, value: await unlocked(addon, () => Vault.open(VAULT, addon.id, "own " + msg.name, kept.box)) } : answer(msg.id, no));
      return;
    }
    case "forget":
      send(answer(msg.id, await forget(p, msg.name)));
      return;
    case "usage":
      send({ $: "answer", id: msg.id, ok: true, uses: await HOME.uses() });
      return;
    case "file":
      send({ $: "answer", id: msg.id, ok: true, value: HOME.file(msg.link) ?? undefined });
      return;
    case "runs":
      send({ $: "answer", id: msg.id, ok: true, runs: HOME.links.runs(addon.id, { since: msg.since }) });
      return;
  }
}

function put(p: Program, msg: Extract<Said, { $: "put" }>): string | null {
  const { mon, submon, state, waits = [], works = [] } = msg;
  const { program } = p.addon;
  const app = typeof program === "string" ? undefined : program.manifest.app;
  const lost = waits.flatMap((w) => [w.done, w.undone, w.answered]).find((name) => name !== undefined && app?.calls.some((c) => c.name === name) !== true);
  if (submon !== undefined && !HOME.leads(mon, submon)) {
    return none_led(mon, submon);
  }
  if (submon !== undefined && waits.length + works.length > 0) {
    return "What waits on the user, or is worked on, is a mon's, not a submon's.";
  }
  if (lost !== undefined) {
    return "Its addon.json has no app call " + lost + ".";
  }
  if ([...waits, ...works].some((w) => w.path !== undefined) && app?.places.includes("page") !== true) {
    return "A wait or a work has a path, but the addon has no page.";
  }
  if (state !== undefined && Buffer.byteLength(JSON.stringify(state)) > STATE_MOST) {
    return "A state is " + STATE_MOST / 2 ** 10 + " KB at most.";
  }
  Puts.put(p.addon.id, msg);
  put_soon(submon ?? mon);
  return null;
}

function put_soon(whose: Whose): void {
  if (PUT_AGAIN.has(whose)) {
    PUT_AGAIN.set(whose, true);
    return;
  }
  PUT_AGAIN.set(whose, false);
  HOME.put(whose);
  setTimeout(() => {
    const more = PUT_AGAIN.get(whose) === true;
    PUT_AGAIN.delete(whose);
    more && put_soon(whose);
  }, PUT_MS);
}

function forget(p: Program, name: string): Promise<string | null> {
  return keep(p, (saved) => {
    saved.delete(name);
  });
}

async function keep(p: Program, change: Keep): Promise<string | null> {
  const group = KEEPING.get(p) ?? grouped(p);
  let failed: string | null = null;
  group.changes.push(async (saved) => {
    try {
      await change(saved);
    } catch (err) {
      failed = err_why(err);
    }
  });
  const why = await group.written;
  return failed ?? why;
}

// what waits for its turn is written at once: a write each would hold up the
// chats when thousands come in a row
function grouped(p: Program): Group {
  const changes: Keep[] = [];
  const written = kept_in_turn(async () => {
    KEEPING.get(p)?.changes === changes && KEEPING.delete(p);
    const saved = new Map(Object.entries(p.addon.state.saved));
    for (const change of changes) {
      await change(saved);
    }
    const why = removed(p);
    if (why === null) {
      Store.save(p.addon, { saved: Object.fromEntries(saved), allows: p.addon.state.allows.filter((a) => a.for !== "secret" || saved.has(a.scope)) });
    }
    return why;
  });
  const group = { changes, written };
  KEEPING.set(p, group);
  return group;
}

function answer(id: string, no: string | null): ToAddon {
  return no === null ? { $: "answer", id, ok: true } : { $: "answer", id, ok: false, why: no };
}

async function unlocked<T>(addon: Addon, use: () => Promise<T>): Promise<T> {
  try {
    const got = await use();
    LOCKED.delete(addon);
    return got;
  } catch (err) {
    LOCKED.set(addon, err_why(err));
    throw err;
  }
}

async function settings(addon: Addon): Promise<Record<string, Value>> {
  const all = await unlocked(addon, () => Promise.all(Store.settings(addon).map(async (field): Promise<[string, Value]> => {
    const sealed = addon.state.sealed[field.key];
    return [field.key, field.$ !== "secret" ? plain(addon, field) : sealed === undefined ? null : await Vault.open(VAULT, addon.id, "setting " + field.key, sealed)];
  })));
  return Object.fromEntries(all);
}

function plain(addon: Addon, field: Exclude<Field, { $: "secret" }>): Value {
  const set = addon.state.settings[field.key];
  return set !== undefined && field_wrong(field, set) === null ? set : field.def ?? null;
}

async function configure(p: Program, set: Record<string, Value>): Promise<Program | string> {
  const all = Store.settings(p.addon);
  for (const [key, value] of Object.entries(set)) {
    const field = all.find((f) => f.key === key);
    const why = field === undefined ? "There is no setting " + key + "." : value === null ? null : field_wrong(field, value);
    if (why !== null) {
      return why;
    }
  }
  return await kept_in_turn(async () => {
    const state = { settings: { ...p.addon.state.settings }, sealed: { ...p.addon.state.sealed } };
    for (const { $, key } of all.filter((f) => set[f.key] !== undefined)) {
      const [to, value] = [$ === "secret" ? state.sealed : state.settings, set[key]];
      value === null ? delete to[key] : Object.assign(to, { [key]: $ === "secret" ? await unlocked(p.addon, () => Vault.seal(VAULT, p.addon.id, "setting " + key, String(value))) : value });
    }
    const why = removed(p);
    if (why === null) {
      Store.save(p.addon, state);
      await tell_settings(p);
    }
    return why ?? p;
  });
}

function reset_vault(tools: Tools): Promise<void> {
  return kept_in_turn(async () => {
    VAULT = Vault.reset();
    for (const p of ALL.values()) {
      Store.save(p.addon, { sealed: {}, saved: {} });
      await tell_settings(p);
      if (p.phase.$ === "down") {
        run(tools, p);
      }
    }
  });
}

async function tell_settings(p: Program): Promise<void> {
  try {
    Programs.tell(p, { $: "settings", settings: await settings(p.addon), saved: Object.keys(p.addon.state.saved), user: Locale.now() });
  } catch (err) {
    console.error("monland: addon " + p.addon.id + " wasn't told its settings: " + err_why(err));
  }
}

function row(p: Program): AddonRow {
  const { id, state, program } = p.addon;
  const about = typeof program === "string" ? { name: id, about: "", tools: [], commands: [], replaces: [], app: null } : { name: program.manifest.name, about: program.manifest.about, tools: program.manifest.tools.map(({ name, info, asks }) => ({ name, info, asks })), commands: program.manifest.commands.map(({ name, info }) => ({ name, info })), replaces: program.manifest.replaces, app: app_of(program) };
  const set = Store.settings(p.addon).map((field): SettingShown => (field.$ === "secret" ? { field, set: state.sealed[field.key] !== undefined } : { field, value: plain(p.addon, field) }));
  const process = p.phase.$ === "off" ? null : p.phase.$ === "down" ? { state: p.phase.$, why: p.phase.why } : p.phase.$ === "up" ? { state: p.phase.$, notice: p.phase.run.notice } : { state: p.phase.$ };
  return { id, ...about, url: state.url, commit: state.commit, shipped: shipped(p), dev: state.dev === null ? null : { from: state.dev.from, failed: TRIED.get(p)?.failed ?? null }, on: state.on, broken: typeof program === "string" ? program : null, locked: LOCKED.get(p.addon) ?? null, process, settings: set, saved: Object.keys(state.saved), allows: state.allows };
}

function app_of(program: Code): AddonRow["app"] {
  const { app } = program.manifest;
  const made = Pieces.of(program);
  return app === undefined ? null : { places: app.places, address: app.address ?? null, calls: app.calls.map(({ name, info }) => ({ name, info })), failed: typeof made === "string" ? made : null };
}

const PLACE: Record<Piece["places"][number], string> = { menu: "in the mon menu", page: "a page", head: "that page's head", lead: "what stays over that page", foot: "what stays under that page", beside: "the list beside that page", panel: "a place beside the chat", submon: "a place on a submon's page", card: "a card for a link to its page", settings: "a settings screen", "settings-head": "that screen's head", "settings-foot": "what stays under that screen" };

function line(r: AddonRow): string {
  const now = !r.on ? "off" : r.broken !== null ? "broken (" + r.broken + ")" : r.process === null ? "on" : r.process.state + (r.process.state === "down" ? " (it " + r.process.why + ")" : r.process.state === "up" && r.process.notice !== null ? " (it says: " + r.process.notice + ")" : "");
  const from = r.dev !== null ? "in dev from " + r.dev.from + (r.dev.failed === null ? "" : " (what is saved there now doesn't run, " + (r.broken === null ? "so the last version that did goes on" : "and nothing did before") + ": " + r.dev.failed + ")") : r.shipped ? "comes with Monland" : short(r.commit) + " of " + r.url;
  return r.id + ": " + now + ", " + from + (r.tools.length === 0 ? "" : ", tools " + r.tools.map((t) => r.id + "__" + t.name).join(", ")) + (r.app === null ? "" : ", in the app " + listed(r.app.places.map((place) => PLACE[place] + (place === "page" && r.app?.address != null ? " at /m/<mon>/" + r.app.address : ""))) + (r.app.failed === null ? "" : " (not shown: " + r.app.failed + ")")) + (r.about === "" ? "" : ": " + r.about)
    + r.commands.map((c) => "\n  For scripts, `monland addon " + r.id + " " + c.name + "`: " + c.info).join("");
}

function listed(all: string[]): string {
  return [all.slice(0, -1).join(", "), ...all.slice(-1)].filter((part) => part !== "").join(" and ");
}

function shown(text: string): string {
  return text.length <= SHOWN ? text : text.slice(0, SHOWN) + "… (" + (text.length - SHOWN) + " more characters not shown)";
}

function short(commit: string): string {
  return commit.slice(0, 12);
}

function none(id: string): string {
  return "There is no addon " + JSON.stringify(id) + ". Installed: " + ([...ALL.keys()].join(", ") || "none") + ".";
}

function said(text: string): Out {
  return { text, fail: false };
}

function failed(text: string): Out {
  return { text, fail: true };
}

function answered(got: Program | string): Out {
  return typeof got === "string" ? failed(got) : said(line(row(got)));
}

function replied(got: Program | string): Response {
  return typeof got === "string" ? Response.json({ error: got }, { status: 400 }) : Response.json(row(got));
}

function done(no: string | null): Response {
  return no === null ? Response.json({}) : Response.json({ error: no }, { status: 400 });
}

function of(at: string, then: (p: Program) => Promise<Response> | Response): Promise<Response> | Response {
  const id = at.split("/")[3];
  const p = ALL.get(id as AddonId);
  return p === undefined ? Response.json({ error: none(id) }, { status: 404 }) : then(p);
}

function not_posted(): Response {
  return new Response("this is changed with a POST", { status: 405 });
}
