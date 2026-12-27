import { z } from "zod";
import { type Api, type Spec, TODO_STATES, type TodoFile, type TodoItem as Item } from "../../protocol/app.ts";
import * as Chat from "../../core/chat/chat.ts";
import type { Block, Out } from "../../protocol/model.ts";
import { Owner } from "../../core/auth/auth.ts";
import { Disk } from "../../core/disk/disk.ts";
import { tool_def } from "../../core/tools/tools.ts";
import { MON_ID } from "../../lib/ids.ts";
import { input_parse } from "../../lib/input.ts";
import { rec } from "../../lib/json.ts";
import { ref_label, ref_md } from "../../lib/ref.ts";
import { spec_count, spec_waits } from "../../lib/spec.ts";
import { Team } from "../../core/team/team.ts";
import { body, posted } from "../../core/http/http.ts";
import { type Answer, one_line, SPEC_INPUT, Specs, STORED_SPEC } from "./spec.ts";

type Draft = { id: number; text: string; state: Item["state"]; topic: string | null; note?: string; files?: TodoFile[]; spec?: Spec; since?: number; options?: string[] };

type Fields = Partial<Omit<Draft, "id" | "since" | "spec">>;

function input<S extends z.ZodType, F extends z.ZodRawShape>(state: S, fields: F) {
  return z.object({
    action : z.enum(["show", "add", "update", "move", "remove"]),
    items  : z.array(z.object({ id: z.int().optional(), text: z.string().optional(), state: state.optional(), topic: z.string().optional(), ...fields })).optional(),
    id     : z.int().optional(),
    to     : z.int().optional(),
    ids    : z.array(z.int()).optional(),
  });
}

const INPUT = input(z.enum(TODO_STATES), { note: z.string().nullable().optional(), options: z.array(z.string()).nullable().optional(), files: z.array(z.object({ name: z.string(), url: z.string() })).nullable().optional(), ...SPEC_INPUT });

const SUB_INPUT = input(z.enum(["open", "doing", "done"], { error: (issue) => (issue.input === "waiting" ? "A submon's list has no waiting items: a submon reports what needs the user, and its mon lists that." : undefined) }), {});

const TEXTS = { id: z.number(), text: z.string(), topic: z.string().nullable(), note: z.string().optional(), files: z.array(z.looseObject({ name: z.string(), url: z.string() })).optional(), spec: STORED_SPEC.optional() };
const ITEM: z.ZodType<Item> = z.discriminatedUnion("state", [
  z.looseObject({ ...TEXTS, state: z.literal("waiting"), since: z.number(), options: z.array(z.string()).optional() }),
  z.looseObject({ ...TEXTS, state: z.enum(["open", "doing", "done"]) }),
]);

const ROW = z.object({ items: Disk.json(z.array(ITEM)), next: z.number() });

type Change = z.infer<typeof INPUT>;

const MOST = 100;

const LONGEST = 500;

const TOPIC = 40;

export const NOTE = 2000;

const OPTIONS = 4;

const OPTION = 80;

const FILES = 12;

const FILE = 80;

const MON_TODO = new RegExp("^/api/mons/(" + MON_ID + ")/todo$");

const MON_ANSWER = new RegExp("^/api/mons/(" + MON_ID + ")/todo/answer$");

const ANSWER: z.ZodType<Answer> = z.object({ item: z.int(), id: z.string(), yes: z.boolean() });

const HEAD = "Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):";

const UNREADABLE = "A later version of Monland wrote this todo list and this one can't read it, so it can't be shown or changed.";

const WATCHERS: Array<(whose: string) => void> = [];

let MADE = false;

function opened() {
  const db = Disk.open();
  if (!MADE) {
    db.run("create table if not exists todos (whose text primary key, items text not null, next integer not null)");
    MADE = true;
  }
  return db;
}

// next: the id the next item gets; an id is never given again, so one an
// mon or a page still holds can't name an item added since; null: a list
// this version can't read
function read(whose: string): z.infer<typeof ROW> | null {
  const stored = opened().query("select * from todos where whose = ?").all(whose);
  return stored.length === 0 ? { items: [], next: 1 } : Disk.readable(stored, (x) => Disk.row("todos", ROW, x))[0] ?? null;
}

function save(whose: string, items: Item[], next: number): void {
  opened().query("insert into todos (whose, items, next) values (?1, ?2, ?3) on conflict (whose) do update set items = ?2, next = ?3").run(whose, JSON.stringify(items), next);
  WATCHERS.forEach((fn) => fn(whose));
}

// an item is told as waiting while its spec waits for a yes; the state it
// keeps stored is one the version before specs reads
function told(item: Item): Item {
  const waits = item.spec === undefined || item.state === "waiting" || item.state === "done" ? null : spec_waits(item.spec);
  return waits === null ? item : { ...item, state: "waiting", since: waits.since };
}

function line(item: Item): string {
  return item.id + "|" + item.state + "|" + (item.topic === null ? "" : "[" + item.topic + "] ") + item.text + (item.spec === undefined ? "" : " (spec: " + spec_count(item.spec) + " done)");
}

function approved(item: Item): Item {
  if (item.state === "done") {
    return { ...item, state: "open" };
  }
  if (item.state !== "waiting" || item.options !== undefined) {
    return item;
  }
  const { since: _, ...rest } = item;
  return { ...rest, state: "open" };
}

function whole(item: Item): string {
  return [
    line(item),
    ...(item.note === undefined ? [] : [item.note]),
    ...(item.files ?? []).map((f) => "file: " + f.name + " " + f.url),
    ...(item.spec === undefined ? [] : [Specs.shown(item.spec)]),
  ].join("\n");
}

function stored(url: string): boolean {
  return Chat.stored(url) !== null;
}

function fields(x: NonNullable<Change["items"]>[number]): Fields | string {
  const text = x.text === undefined ? undefined : one_line(x.text);
  const note = x.note === null ? "" : x.note?.trim();
  const topic = x.topic === undefined ? undefined : one_line(x.topic);
  const options = x.options === null ? [] : x.options?.map(one_line);
  const files = x.files === null ? [] : x.files?.map((f) => ({ name: one_line(f.name), url: f.url }));
  if (text === "") {
    return "An item needs its text.";
  }
  if (text !== undefined && text.length > LONGEST) {
    return "An item is one line of at most " + LONGEST + " characters: shorten it, or split it.";
  }
  if (topic !== undefined && topic.length > TOPIC) {
    return "A topic has at most " + TOPIC + " characters.";
  }
  if (note !== undefined && note.length > NOTE) {
    return "A note has at most " + NOTE + " characters.";
  }
  if (options !== undefined && (options.length > OPTIONS || options.some((o) => o === "" || o.length > OPTION))) {
    return "options are at most " + OPTIONS + " answers, each one line of at most " + OPTION + " characters.";
  }
  if (files !== undefined && (files.length > FILES || files.some((f) => f.name === "" || f.name.length > FILE))) {
    return "An item has at most " + FILES + " files, each with a name of at most " + FILE + " characters.";
  }
  const lost = files?.find((f) => !f.url.startsWith("/media/") || !stored(f.url));
  if (lost !== undefined) {
    return "A file's url is its /media/ link in the media store: " + lost.url + " isn't there.";
  }
  return { ...(files === undefined ? {} : { files }), ...(text === undefined ? {} : { text }), ...(x.state === undefined ? {} : { state: x.state }), ...(topic === undefined ? {} : { topic: topic === "" ? null : topic }), ...(note === undefined ? {} : { note }), ...(options === undefined ? {} : { options }) };
}

function kept({ note, files, spec: was, since, options, state, ...rest }: Draft, given: Fields, x: NonNullable<Change["items"]>[number]): Item | string {
  const spec = Specs.change(was, x, Date.now(), stored);
  if (typeof spec === "string") {
    return spec;
  }
  const item = { ...rest, ...(note === undefined || note === "" ? {} : { note }), ...(files === undefined || files.length === 0 ? {} : { files }), ...(spec === undefined ? {} : { spec }) };
  if (state === "done" && spec !== was && spec !== undefined && spec_waits(spec) !== null) {
    return { ...item, state: "open" };
  }
  if (state === "waiting") {
    return { ...item, state, since: since ?? Date.now(), ...(options === undefined || options.length === 0 ? {} : { options }) };
  }
  return given.options === undefined || given.options.length === 0 ? { ...item, state } : "Options are for a waiting item.";
}

const about = ({ text, note, files }: Item) => JSON.stringify([text, note, files]);

export namespace Todo {

  export function items(whose: string): Item[] {
    return (read(whose)?.items ?? []).map(told);
  }

  // fn: told whose list each change is to, made by its mon or the owner
  export function watch(fn: (whose: string) => void): void {
    WATCHERS.push(fn);
  }

  export function change(whose: string, args: Change, by: "mon" | "owner" = "mon"): Item[] | string {
    const list = read(whose);
    if (list === null) {
      return UNREADABLE;
    }
    const { items: all, next } = list;
    const given = args.items ?? [];
    if (given.length > MOST || (args.ids?.length ?? 0) > MOST) {
      return "At most " + MOST + " items a call.";
    }
    if (args.action === "show") {
      return all.map(told);
    }
    const after = ((): Item[] | string => {
      switch (args.action) {
        case "add": {
          if (given.length === 0) {
            return "add takes items, each with its text.";
          }
          if (all.length + given.length > MOST) {
            return "The list keeps at most " + MOST + " items: remove done ones first.";
          }
          const made: Item[] = [];
          for (const x of given) {
            const f = fields(x);
            if (typeof f === "string") {
              return f;
            }
            if (f.text === undefined) {
              return "An item needs its text.";
            }
            const item = kept({ ...f, id: next + made.length, text: f.text, state: f.state ?? "open", topic: f.topic ?? null }, f, x);
            if (typeof item === "string") {
              return item;
            }
            made.push(item);
          }
          return [...all, ...made];
        }
        case "update": {
          if (given.length === 0) {
            return "update takes items, each with its id and the fields that change.";
          }
          let out = all;
          for (const x of given) {
            const f = fields(x);
            if (typeof f === "string") {
              return f;
            }
            const was = out.find((i) => i.id === x.id);
            if (was === undefined) {
              return "No item " + (x.id ?? "without an id") + ".";
            }
            const item = kept({ ...was, ...f }, f, x);
            if (typeof item === "string") {
              return item;
            }
            const { spec } = item;
            // the yes is to the item as the user read it, its text, note and files too
            const reread = by === "mon" && spec?.$ === "asked" && about(item) !== about(was);
            out = out.map((i) => (i !== was ? i : reread ? { ...item, spec: { ...spec, id: crypto.randomUUID() } } : item));
          }
          return out;
        }
        case "move": {
          const item = all.find((i) => i.id === args.id);
          const to = args.to ?? 0;
          if (item === undefined) {
            return "No item " + (args.id ?? "without an id") + ".";
          }
          if (to < 1 || to > all.length) {
            return "to is a position from 1 to " + all.length + ".";
          }
          const rest = all.filter((i) => i !== item);
          return [...rest.slice(0, to - 1), item, ...rest.slice(to - 1)];
        }
        case "remove": {
          const gone = args.ids ?? [];
          const approved = all.find((i) => gone.includes(i.id) && i.spec?.$ === "approved");
          if (by === "mon" && approved !== undefined) {
            return "The user approved the spec of item " + approved.id + ", so only they remove it, in the app: set it done instead.";
          }
          const left = all.filter((i) => !gone.includes(i.id));
          return left.length === all.length ? "No item " + (gone.join(", ") || "named: ids lists them") + "." : left;
        }
      }
    })();
    if (typeof after === "string") {
      return after;
    }
    save(whose, after, args.action === "add" ? next + given.length : next);
    return after.map(told);
  }

  // the owner's alone: no tool calls it
  export function answer(whose: string, given: Answer): { items: Item[]; said: string } | string {
    const list = read(whose);
    if (list === null) {
      return UNREADABLE;
    }
    const item = list.items.find((i) => i.id === given.item);
    if (item?.spec === undefined) {
      return "Item " + given.item + " has no spec any more.";
    }
    const out = Specs.answer(item.spec, given, Date.now(), ref_md(whose, { id: item.id, label: ref_label(item.text) }));
    if (typeof out === "string") {
      return out;
    }
    const after = list.items.map((i) => (i !== item ? i : item.spec?.$ === "asked" ? approved({ ...item, spec: out.spec }) : { ...item, spec: out.spec }));
    save(whose, after, list.next);
    return { items: after.map(told), said: out.told };
  }

  export const ROUTE = posted(MON_TODO, (x) => asked(x, false), (given, req, p) => {
    const id = MON_TODO.exec(p)?.[1] ?? "";
    const items = Team.get(id) === null ? "No mon " + id + "." : change(id, given, Owner.browser(req) ? "owner" : "mon");
    return typeof items === "string" ? Response.json({ error: items }, { status: 400 }) : Response.json({ todo: items } satisfies Api["/api/mons/:id/todo"]);
  }, (_req, p) => {
    const id = MON_TODO.exec(p)?.[1] ?? "";
    return Team.get(id) === null ? Response.json({ error: "No mon " + id + "." }, { status: 400 }) : new Response("a mon is edited with a POST", { status: 405 });
  });

  export const ANSWERS = posted(MON_ANSWER, body(ANSWER), async (given, req, p) => {
    if (!Owner.browser(req)) {
      return Response.json({ error: "Only the user answers this, signed in with a browser." }, { status: 403 });
    }
    const chat = Chat.get(MON_ANSWER.exec(p)?.[1] ?? "");
    const out = chat === undefined ? "This mon is gone." : Chat.archived(chat) ? Chat.name(chat) + " is archived: restore it in Settings to answer it." : answer(chat.id, given);
    const why = typeof out === "string" || chat === undefined ? null : await Chat.tell(chat, out.said);
    return typeof out === "string" ? Response.json({ error: out }, { status: 400 })
      : why !== null ? Response.json({ error: "Your answer is kept, but the mon wasn't told: " + why }, { status: 500 })
      : Response.json({ todo: out.items } satisfies Api["/api/mons/:id/todo/answer"]);
  }, () => new Response("a spec is answered with a POST", { status: 405 }));

  export function asked(body: unknown, submon: boolean): Change | string {
    return input_parse("todo", submon ? SUB_INPUT : INPUT, rec(body) ? body : {});
  }

  export function tool(whose: string, args: Change): Out {
    const out = change(whose, args);
    if (typeof out === "string") {
      return { text: out, fail: true };
    }
    if (args.action === "show" && args.id !== undefined) {
      const item = out.find((i) => i.id === args.id);
      return item === undefined ? { text: "No item " + args.id + ".", fail: true } : { text: whole(item), fail: false };
    }
    const shown = (i: Item) => line(i) + (args.action === "show" && i.state === "waiting" && i.note !== undefined ? "\n" + i.note.replace(/^(?=.)/gm, "  ") : "");
    return { text: out.length === 0 ? "Your todo list is empty." : "Your todo list, as id|state|text:\n" + out.map(shown).join("\n"), fail: false };
  }

  export function block(whose: string): Block {
    const left = items(whose).filter((i) => i.state !== "done");
    return { text: left.length === 0 ? "" : HEAD + "\n" + left.map(line).join("\n") + "\n\n", mark: false };
  }

  export function drop(whose: string): void {
    opened().query("delete from todos where whose = ?").run(whose);
  }
}

function info(submon: boolean): string {
  return "Your todo list, kept across turns, summaries and server restarts, and shown to the user, who may tick, add and edit items too. Keep it for work of several steps or topics, and for what the user leaves for later: add items as they come up, set the one you work on doing and each done once it is, so it always shows where things stand. " + (submon ? "Its open and doing items" : "Set an item waiting for what needs the user (an answer, a decision, an approval): it is listed for them with every mon's waiting items on one screen. Its text says what you need from them, with the full link when there is one; its note, if you want one, holds proof, options or longer context (markdown, at most 2000 characters; \"\": none), and only show gives it back. It may carry options, up to 4 short answers (one line, at most 80 characters each) the user can pick with a tap; they go once it stops waiting. Waiting is only a label and never blocks you: go on with other work. A message of the user's that links the item (/m/<your id>/todo#<id>) is about it; the item stays waiting until you set it open, doing or done once you acted on the answer. An item may hold files (each a name and its /media/ link) and a spec: numbered lines the user approves in the app, which no tool does; their yes reaches you as a message. After it, a line changes only by asks: its line, the new text (null: take it out; no line: add one) and why, each waiting for their yes; a call's asks replace those still waiting. results say of a line done, missing or different, with the proof in words and, if it shows, a picture's /media/ link: record only what a check that didn't come from the builder found. Its open, doing and waiting items") + " are put in your context as you work, outside any summary; done ones only the user sees. show: the list as it is now, the user's changes too" + (submon ? "" : "; with id, that item whole, its spec too") + ". add: items, each with its text and, to group it by, a topic. update: items by id, only the fields given change (topic \"\": none). move: the item id to position to (1: the top). remove: items by ids. Each answers with the whole list.";
}

export const TODO = tool_def({ name: "todo", info: info(false), input: INPUT, who: ["mon"], run: (args, call) => Todo.tool(call.who, args) });

export const SUBMON_TODO = tool_def({ name: "todo", info: info(true), input: SUB_INPUT, who: ["submon"], run: (args, call) => Todo.tool(call.by.id, args) });
