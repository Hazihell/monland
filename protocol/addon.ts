// One JSON message a line, the server's on stdin, the addon's on stdout.
// Fields are only added; the addon ignores a message it doesn't know, the
// server answers no to one. A change that breaks this raises PROTOCOL.

import { z } from "zod";
import { SUBMON_ID, type MonId, type SubmonId } from "../lib/ids.ts";
import { RESERVED, PATH } from "../lib/places.ts";
import type { Out } from "./model.ts";

export const PROTOCOL = 1;

const ID = z.string().regex(/^[a-z][a-z0-9-]{0,29}$/, "an id is 1 to 30 lowercase letters, digits and dashes, a letter first").brand<"AddonId">();
export type AddonId = z.infer<typeof ID>;

const KEY = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "a key is 1 to 64 letters, digits, dashes and underscores");
const LINE = z.string().min(1).max(200);
const MARK = z.string().min(1).max(12);
export const PRESS = z.uuid();
export const TEXT_MOST = 4000;
const TEXT = z.string().max(TEXT_MOST);

const NAMED = { key: KEY, label: LINE, info: TEXT.optional() };
const FIELD = z.discriminatedUnion("$", [
  z.strictObject({ $: z.literal("text"), ...NAMED, def: TEXT.optional() }),
  z.strictObject({ $: z.literal("secret"), ...NAMED }),
  z.strictObject({ $: z.literal("number"), ...NAMED, def: z.number().optional() }),
  z.strictObject({ $: z.literal("toggle"), ...NAMED, def: z.boolean().optional() }),
  z.strictObject({ $: z.literal("choice"), ...NAMED, options: z.array(LINE).min(1).max(50), def: LINE.optional() }).refine((f) => f.def === undefined || f.options.includes(f.def), "def is none of its options"),
]);
export type Field = z.infer<typeof FIELD>;

export type Value = string | number | boolean | null;

const RISK = z.enum(["password", "money", "send"]);

const CALLED = {
  name  : z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "a name is 1 to 40 lowercase letters, digits and underscores, a letter first"),
  info  : z.string().min(1).max(4000),
  input : z.record(z.string(), z.unknown()),
};

const CALLER = z.enum(["mon", "submon"]);

const TOOL = z.strictObject({
  ...CALLED,
  who     : z.array(CALLER).min(1).refine(unique, "a caller is there twice").default(["mon", "submon"]),
  always  : z.boolean().default(false),
  rerun   : z.boolean().default(false),
  asks    : RISK.optional(),
  timeout : z.number().positive().max(86400).default(600),
}).refine((t) => !t.rerun || t.asks === undefined, "a tool that asks can't rerun: a yes is for one run");
export type AddonTool = z.infer<typeof TOOL>;

export const COMMAND_S = { most: 300, unless_said: 60 };
export const LATE_EXIT = 3;

const FILE = /^(?!\.\.?\/)[\w.-]+(\/(?!\.\.?\/)[\w.-]+)*$/;

const PLACE_IN_APP = z.enum(["menu", "page", "head", "lead", "foot", "beside", "panel", "submon", "card", "settings", "settings-head", "settings-foot"]);
export type Place = z.infer<typeof PLACE_IN_APP>;

const ADDRESS = z.string().regex(/^[a-z][a-z0-9-]{0,29}$/, "an address is 1 to 30 lowercase letters, digits and dashes, a letter first").refine((word) => !RESERVED.includes(word), { error: (issue) => "Monland has a page at " + String(issue.input) + " itself" });

export const SHARED = [
  "react", "react/jsx-runtime", "react-dom", "class-variance-authority", "cn",
  "@base-ui/react/accordion", "@base-ui/react/alert-dialog", "@base-ui/react/autocomplete", "@base-ui/react/avatar", "@base-ui/react/button",
  "@base-ui/react/checkbox", "@base-ui/react/checkbox-group", "@base-ui/react/collapsible", "@base-ui/react/combobox", "@base-ui/react/context-menu",
  "@base-ui/react/dialog", "@base-ui/react/drawer", "@base-ui/react/field", "@base-ui/react/fieldset", "@base-ui/react/form",
  "@base-ui/react/input", "@base-ui/react/menu", "@base-ui/react/menubar", "@base-ui/react/merge-props", "@base-ui/react/meter",
  "@base-ui/react/navigation-menu", "@base-ui/react/number-field", "@base-ui/react/popover", "@base-ui/react/preview-card", "@base-ui/react/progress",
  "@base-ui/react/radio", "@base-ui/react/radio-group", "@base-ui/react/scroll-area", "@base-ui/react/select", "@base-ui/react/separator",
  "@base-ui/react/slider", "@base-ui/react/switch", "@base-ui/react/tabs", "@base-ui/react/toast", "@base-ui/react/toggle",
  "@base-ui/react/toggle-group", "@base-ui/react/toolbar", "@base-ui/react/tooltip", "@base-ui/react/use-render",
] as const;

const APP_CALL = z.strictObject({ ...CALLED, rerun: z.boolean().default(false), press: z.boolean().default(false) }).refine((c) => !c.press || !c.rerun, "a call for the user's press can't rerun: a press is for one run");

const ICON = z.string().max(2000).regex(/^[Mm][\d\s.,\-MmLlHhVvCcSsQqTtAaZze]*$/, "an icon is what the d of an svg's path has, filled, in a square of 256 by 256");

const APP = z.strictObject({
  experimental : z.literal(true, "the places in the app may still change: say so with \"experimental\": true"),
  file         : z.string().regex(FILE, "file is a file's path inside the addon"),
  places       : z.array(PLACE_IN_APP).min(1).refine(unique, "a place is there twice"),
  address      : ADDRESS.optional(),
  icon         : ICON.optional(),
  top          : z.boolean().default(false),
  needs        : z.boolean().default(false),
  labels       : z.string().optional(),
  calls        : z.array(APP_CALL).max(50).default([]),
}).refine((app) => app.labels === undefined || app.calls.some((c) => c.name === app.labels && c.rerun), "labels names one of its calls, with rerun: it is asked again as the page changes")
  .refine((app) => app.places.includes("page") || (app.address === undefined && !app.needs && !app.places.some((place) => ["head", "lead", "foot", "beside", "card"].includes(place))), "an address, needs, a head, a lead, a foot, a beside and a card are of its page: name page in its places too")
  .refine((app) => app.places.includes("settings") || !app.places.some((place) => place === "settings-head" || place === "settings-foot"), "a settings-head and a settings-foot are of its settings screen: name settings in its places too");

export const START_FIELDS = ["task", "name", "model", "effort", "memory", "repo", "base", "branch", "write", "mcp", "browser", "parts", "report", "ephemeral", "lead"] as const;

const STARTS = z.strictObject({ info: CALLED.info, input: CALLED.input, required: z.boolean().default(false) });

const MANIFEST = z.strictObject({
  protocol : z.literal(PROTOCOL),
  id       : ID,
  name     : LINE,
  about    : LINE,
  main     : z.string().regex(FILE, "main is a file's path inside the addon").optional(),
  tools    : z.array(TOOL).max(50).refine((all) => unique(all.map((t) => t.name)), "two tools have one name").default([]),
  commands : z.array(z.strictObject(CALLED)).max(50).default([]),
  settings : z.array(FIELD).max(50).refine((all) => unique(all.map((f) => f.key)), "two settings have one key").default([]),
  adopts   : z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "the name of a table").optional(),
  replaces : z.array(z.string().regex(/^[A-Za-z]\w{0,99}$/, "the name of a tool of a model's own")).max(20).default([]),
  app      : APP.optional(),
  starts   : STARTS.optional(),
}).refine((m) => m.main !== undefined || (called(m).length === 0 && m.starts === undefined), "its tools, commands, app calls and starts need a main, the file whose process answers them")
  .refine((m) => m.starts === undefined || !START_FIELDS.some((name) => name === m.id), "starts can't be used by an addon of this id: the submon tool has a field of that name itself")
  .refine((m) => unique(called(m).map((x) => x.name)), "two of its tools, commands and app calls have one name");
export type Manifest = z.infer<typeof MANIFEST>;

export type Piece = { addon: AddonId; name: string; places: Place[]; address: string | null; icon?: string; top?: true; needs?: true; labels?: string; press?: string[]; src: string };

const FRACTION = z.number().min(0).max(1);
const PLACE = { x: FRACTION, y: FRACTION };
const SPOT = z.object({ key: KEY, kind: z.enum(["text", "password", "email", "tel", "number"]), label: z.string().max(200), ...PLACE, w: FRACTION, h: FRACTION, focused: z.boolean().default(false), fill: z.enum(["username", "current-password", "new-password", "one-time-code"]).optional() });

const BLOCK = z.discriminatedUnion("$", [
  z.object({ $: z.literal("text"), text: TEXT }),
  z.object({ $: z.literal("progress"), label: LINE, done: z.number().min(0), total: z.number().positive() }),
  z.object({ $: z.literal("inputs"), fields: z.array(FIELD).min(1).max(30) }),
  z.object({ $: z.literal("buttons"), buttons: z.array(z.object({ action: KEY, label: LINE, look: z.enum(["main", "plain", "danger"]).default("plain") })).min(1).max(10) }),
  z.object({ $: z.literal("live"), width: z.int().positive(), height: z.int().positive(), takes: z.array(z.enum(["tap", "drag", "scroll", "text", "key"])), spots: z.array(SPOT).max(50).default([]), run: KEY.optional(), note: LINE.optional(), screen: z.object({ place: LINE, done: KEY, press: PRESS.optional(), part: z.object({ n: z.int(), ...PLACE, w: FRACTION.positive(), h: FRACTION.positive() }).optional() }).optional() }),
]);

const CARD = z.object({
  key    : KEY,
  title  : LINE,
  waits  : z.boolean().default(false),
  folded : z.boolean().default(false),
  blocks : z.array(BLOCK).max(30).refine((all) => all.filter((b) => b.$ === "live").length < 2, "a card has one live picture at most").refine((all) => unique(all.flatMap((b) => (b.$ === "inputs" ? b.fields.map((f) => f.key) : []))), "two fields of a card have one key"),
});
export type Card = z.infer<typeof CARD>;

const RUN = { spot: KEY.optional(), run: KEY.optional() };

const INPUT = z.discriminatedUnion("$", [
  z.object({ $: z.literal("tap"), ...PLACE, ...RUN }),
  z.object({ $: z.literal("drag"), at: z.enum(["down", "move", "up"]), ...PLACE, touch: z.literal(true).optional() }),
  z.object({ $: z.literal("scroll"), ...PLACE, dx: z.number(), dy: z.number() }),
  z.object({ $: z.literal("text"), text: TEXT, ...RUN }),
  z.object({ $: z.literal("key"), key: z.string().min(1).max(40), ...RUN }),
]);
export type Input = z.infer<typeof INPUT>;

export const SIZE = z.object({ width: z.int().min(1).max(4000), height: z.int().min(1).max(4000) }).nullable();
export type Size = z.infer<typeof SIZE>;

// frame: the x-frame of the picture the user saw as they did it; after: the no
// of the one before, while the screen doesn't know yet that it got here
export const INPUTS = z.object({ frame: z.string(), inputs: z.array(INPUT).min(1).max(500), once: z.object({ screen: z.uuid(), no: z.number().int().positive(), after: z.number().int().positive().optional() }).optional() });

// exit: what `monland addon` exits with, for a command that failed
export type CalledOut = Out & { exit?: number; say?: string };
const OUT: z.ZodType<CalledOut> = z.object({ text: z.string(), fail: z.boolean().default(false), say: z.string().min(1).max(20000).optional(), imgs: z.array(z.object({ type: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]), data: z.base64() })).max(20).optional(), exit: z.union([z.literal(LATE_EXIT), z.int().min(10).max(99)]).optional() });

const REQUEST = { id: z.string().min(1).max(100) };
const NAME = z.string().min(1).max(200);
const MON = z.string().brand<"MonId">();

// call: the one it is for, which it ends with and whose clock it stops
const ASKED = { ...REQUEST, mon: MON, call: z.string().optional() };

const WAIT = z.object({
  key     : KEY,
  text    : z.string().min(1).max(500),
  mark    : MARK.optional(),
  asks    : z.string().min(1).max(500).optional(),
  since   : z.number().optional(),
  note    : z.string().max(10000).optional(),
  needs   : LINE.optional(),
  about   : LINE.optional(),
  open    : z.string().min(1).max(40).optional(),
  name    : z.string().min(1).max(40).optional(),
  options : z.array(LINE).min(1).max(4).optional(),
  path    : z.string().max(300).regex(PATH, "a path is what follows its page's address, such as /3 or ?all=1").optional(),
  done    : z.string().optional(),
  answered: z.string().optional(),
  undone  : z.string().optional(),
  check   : z.literal(true).optional(),
  look    : z.object({ name: z.string().min(1).max(40), url: z.string().max(2000).regex(/^(?:https?:\/\/|\/(?![/\\]))[^\s\\]+$/i, "a url is an https:// or http:// address, or a page of the app's, such as /m/…") }).optional(),
}).refine((w) => w.check === undefined || (w.done !== undefined && w.answered !== undefined && w.options === undefined && w.needs === undefined && w.asks === undefined && w.open === undefined), "a check has done and answered, and no options, needs, asks or open: Monland draws its Done and Not right")
  .refine((w) => w.look === undefined || w.check !== undefined, "look is a check's")
  .refine((w) => w.undone === undefined || w.check !== undefined, "undone is a check's")
  .refine((w) => w.path !== undefined || (w.options === undefined && w.open === undefined && w.name === undefined), "a wait's options, open and name are for a link to your page: give it a path");
export type Wait = z.infer<typeof WAIT>;

// at: since when it runs, or when it failed
const WORK = z.object({
  key  : KEY,
  text : z.string().min(1).max(500),
  mark : MARK.optional(),
  path : z.string().max(300).regex(PATH, "a path is what follows its page's address, such as /3 or ?all=1"),
  by   : z.array(z.object({ text: LINE, submon: z.string().optional(), at: z.number(), failed: z.literal(true).optional() })).max(50),
});
export type Working = z.infer<typeof WORK>;

export const STATE_MOST = 320 * 2 ** 10;
const TOLD_MOST = 64 * 2 ** 10;
const PUT = {
  state : z.json().optional(),
  waits : z.array(WAIT).max(200).refine((all) => unique(all.map((w) => w.key)), "two waits have one key").optional(),
  works : z.array(WORK).max(200).refine((all) => unique(all.map((w) => w.key)), "two works have one key").optional(),
  text  : z.string().max(TOLD_MOST).optional(),
};

const SUBMON = z.string().regex(new RegExp("^" + SUBMON_ID + "$"), "no submon's id").brand<"SubmonId">();

const LINK = z.object({ key: KEY, label: z.string().min(1).max(500), mark: MARK.optional(), text: z.string().max(TOLD_MOST).optional() });
const LINKED = z.union([z.object({ no: z.string().min(1).max(4000) }), z.object({ links: z.array(LINK).max(500) })]).nullable();
export type Linked = z.infer<typeof LINKED>;

// n: the n-th frame of its card; scope: what an always holds for; guarded:
// the user is asked before it is read back
const FROM_ADDON = z.discriminatedUnion("$", [
  z.object({ $: z.literal("ready") }),
  z.object({ $: z.literal("pong") }),
  z.object({ $: z.literal("notice"), text: LINE.nullable() }),
  z.object({ $: z.literal("result"), id: z.string(), out: OUT }),
  z.object({ $: z.literal("frame"), card: KEY, n: z.int(), type: z.enum(["image/jpeg", "image/png", "image/webp"]), data: z.string() }),
  z.object({ $: z.literal("card"), ...REQUEST, mon: MON, card: CARD }),
  z.object({ $: z.literal("uncard"), ...REQUEST, card: KEY, why: LINE.optional() }),
  z.object({ $: z.literal("tell"), ...REQUEST, mon: MON, submon: z.string().brand<"SubmonId">().optional(), text: z.string().min(1).max(20000) }),
  z.object({ $: z.literal("put"), ...REQUEST, mon: MON, submon: SUBMON.optional(), ...PUT }),
  z.object({ $: z.literal("ask"), ...ASKED, for: RISK, text: z.string().min(1).max(2000), scope: NAME }),
  z.object({ $: z.literal("save"), ...REQUEST, name: NAME, value: z.string().max(100000), guarded: z.boolean() }),
  z.object({ $: z.literal("read"), ...ASKED, name: NAME, why: z.string().max(2000) }),
  z.object({ $: z.literal("forget"), ...REQUEST, name: NAME }),
  z.object({ $: z.literal("usage"), ...REQUEST }),
  z.object({ $: z.literal("file"), ...REQUEST, link: z.string() }),
  z.object({ $: z.literal("linked"), id: z.string(), out: LINKED }),
  z.object({ $: z.literal("runs"), ...REQUEST, since: z.number() }),
]);
export type FromAddon = z.infer<typeof FROM_ADDON>;

// what a mon, its submons left out, or a submon uses of the server's computer;
// name: its own, mon_name: its mon's; cpu: a fraction of the whole computer's;
// memory: in bytes; commands: those it runs that took over 2 seconds, by what
// they do, never their output
export type Use = { mon: MonId; submon?: SubmonId; name: string; mon_name: string; cpu: number; memory: number; commands?: Array<{ name: string; cpu: number; memory: number }> };

export type Locale = { languages: string[]; zone: string };

export type Known = { id: MonId; name: string; archived: boolean; submons: Array<{ id: SubmonId; name: string; runs: boolean }> };

// a row of the table it adopts, and the mon or submon it is for
export type Old = { mon: MonId; submon?: SubmonId; row: Record<string, unknown> };

export type Start = { submon: SubmonId; name: string; given?: Record<string, unknown>; again: boolean };
export type Starts = { mon: MonId; by: SubmonId | null; starts: Start[] };

export type Link = { addon: AddonId; key: string; label: string; mark?: string };

export type LinkedRun = { submon: SubmonId; key: string; run: number; at: number; status: "running" | "done" | "failed" | "stopped"; branch?: string; result?: string; why?: string };

// data: the addon's own folder; old: the rows of the table it adopts, once,
// and again when an earlier Monland changed one; folders: where the calling mon's files
// are on this computer, its scratch folder and what the chat was sent; next: send one frame newer than the last;
// until: when a script's call of a command, or a piece's call, has to be answered, in ms since 1970;
// press: this one press, which a screen it brings names, to open by itself;
// n: the frame the user acted on; saved: the names of the secrets it keeps;
// uses: what usage asked for, null where the computer doesn't tell
export type ToAddon =
  | { $: "hello"; protocol: typeof PROTOCOL; data: string; settings: Record<string, Value>; saved: string[]; user: Locale; old?: Old[] }
  | { $: "settings"; settings: Record<string, Value>; saved: string[]; user: Locale }
  | { $: "call"; id: string; tool: string; input: Record<string, unknown>; mon: MonId; submon?: SubmonId; folders: string[]; until?: number }
  | { $: "cancel"; id: string }
  | { $: "act"; card: string; action: string; values: Record<string, Value>; press?: string }
  | { $: "next"; card: string }
  | { $: "input"; card: string; n: number; inputs: Input[] }
  | { $: "size"; card: string; size: Size }
  | { $: "answer"; id: string; ok: boolean; value?: string; uses?: Use[] | null; runs?: LinkedRun[]; why?: string }
  | { $: "mons"; mons: Known[] }
  | { $: "link"; id: string } & Starts
  | { $: "run" } & LinkedRun
  | { $: "ping" }
  | { $: "stop"; why: "off" | "update" | "remove" };

export type EndedCard = { why: string | null };

export type Put = { addon: AddonId; state: unknown };

export type ShownCard = { addon: AddonId; opening: number; card: Card };

// addon: null for an install; input: what the tool it is about is given,
// field by field;
// always: whether a yes may hold from then on, for this scope
export type Ask = { id: string; addon: AddonId | null; mon: MonId; for: z.infer<typeof RISK> | "secret" | "install" | "remove"; text: string; input: Array<[string, string]>; scope: string; always: boolean };

export type SettingShown = { field: Exclude<Field, { $: "secret" }>; value: Value } | { field: Extract<Field, { $: "secret" }>; set: boolean };

export type Allow = { for: "password" | "send" | "secret"; scope: string; at: number };

// broken: why it can't be used; process: null when it is off or has none;
// locked: why the vault doesn't give its secrets back; dev: it runs what its
// author's folder has, failed: why what is saved there now doesn't run
export type AddonRow = {
  id: AddonId; name: string; about: string; url: string; commit: string; shipped: boolean; dev: { from: string; failed: string | null } | null;
  on: boolean; broken: string | null; locked: string | null; process: { state: "starting" } | { state: "up"; notice: string | null } | { state: "down"; why: string } | null;
  tools: Array<Pick<AddonTool, "name" | "info" | "asks">>; commands: Array<{ name: string; info: string }>; replaces: string[]; app: { places: Place[]; address: string | null; calls: Array<{ name: string; info: string }>; failed: string | null } | null; settings: SettingShown[]; saved: string[]; allows: Allow[];
};

export type AddonsPage = { addons: AddonRow[] };

export type PreviewPage = { addon: AddonRow; cards: ShownCard[]; piece: Piece | null; puts: Put[] };

export function field_wrong(field: Field, value: Value): string | null {
  const most = field.$ === "secret" ? 20000 : TEXT_MOST;
  if (typeof value === "string" && value.length > most) {
    return field.label + " is too long: it has " + value.length + " characters and takes " + most + ".";
  }
  const fits = {
    text   : typeof value === "string",
    secret : typeof value === "string" && value !== "",
    number : typeof value === "number" && Number.isFinite(value),
    toggle : typeof value === "boolean",
    choice : field.$ === "choice" && field.options.some((o) => o === value),
  }[field.$];
  return fits ? null : field.label + " can't be that: it is a " + field.$ + ".";
}

export function manifest_read(text: string): Manifest | string {
  const x = parsed(text);
  const spoken = z.object({ protocol: z.number() }).safeParse(x);
  if (spoken.success && spoken.data.protocol !== PROTOCOL) {
    return "it speaks addon protocol " + spoken.data.protocol + " and this Monland speaks " + PROTOCOL + ": update " + (spoken.data.protocol > PROTOCOL ? "Monland" : "the addon");
  }
  const got = MANIFEST.safeParse(x);
  return got.success ? got.data : "its addon.json is wrong: " + told(got.error);
}

type Refused = { $: "refused"; id: string | null; why: string };

export function from_addon(line: string): FromAddon | Refused {
  const x = parsed(line);
  if (x === undefined) {
    return { $: "refused", id: null, why: "no JSON: stdout is for messages, one a line; write a log to stderr" };
  }
  const got = FROM_ADDON.safeParse(x);
  return got.success ? got.data : { $: "refused", id: z.object({ id: z.string() }).safeParse(x).data?.id ?? null, why: told(got.error) };
}

type Called = { name: string; input: Record<string, unknown> };

export function called(m: { tools: Called[]; commands: Called[]; app?: { calls: Called[] } }): Called[] {
  return [...m.tools, ...m.commands, ...m.app?.calls ?? []];
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function told(error: z.ZodError): string {
  return error.issues.map((issue) => (issue.path.length === 0 ? "" : issue.path.join(".") + ": ") + issue.message).join("; ");
}

function unique(all: string[]): boolean {
  return new Set(all).size === all.length;
}
