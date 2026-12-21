import { z } from "zod";
import type { Block, Out } from "./protocol/model.ts";
import { Disk } from "./Disk.ts";
import { get, list, rec, text_of } from "./lib/json.ts";
import { tool_def } from "./Tools.ts";

const STATES = ["open", "doing", "waiting", "done"] as const;

type State = (typeof STATES)[number];

// note: what a waiting item's text has no room for, only show gives back;
// since: when it turned waiting, while it is
export type Item = { id: number; text: string; state: State; topic: string | null; note?: string; since?: number; options?: string[] };

type Fields = Partial<Omit<Item, "id" | "since">>;

const MOST = 100;

const LONGEST = 500;

const TOPIC = 40;

export const NOTE = 2000;

const OPTIONS = 4;

const OPTION = 80;

const HEAD = "Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):";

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
// mon or a page still holds can't name an item added since
function read(whose: string): { items: Item[]; next: number } {
  const row = opened().query("select items, next from todos where whose = ?").get(whose) as { items: string; next: number } | null;
  return row === null ? { items: [], next: 1 } : { items: JSON.parse(row.items) as Item[], next: row.next };
}

function line(item: Item): string {
  return item.id + "|" + item.state + "|" + (item.topic === null ? "" : "[" + item.topic + "] ") + item.text;
}

function one_line(x: unknown): string {
  return text_of(x).replace(/\s+/g, " ").trim();
}

function fields(x: Record<string, unknown>, sub: boolean): Fields | string {
  const text = x.text === undefined ? undefined : one_line(x.text);
  const note = x.note === undefined ? undefined : text_of(x.note).trim();
  const topic = x.topic === undefined || x.topic === null ? undefined : one_line(x.topic);
  const state = x.state === undefined ? undefined : STATES.find((s) => s === x.state);
  const options = x.options === undefined ? undefined : list(x.options).map((o) => (typeof o === "string" ? one_line(o) : ""));
  if (text === "") {
    return "An item needs its text.";
  }
  if (text !== undefined && text.length > LONGEST) {
    return "An item is one line of at most " + LONGEST + " characters: shorten it, or split it.";
  }
  if (topic !== undefined && topic.length > TOPIC) {
    return "A topic has at most " + TOPIC + " characters.";
  }
  if (x.state !== undefined && state === undefined) {
    return "state is open, doing, waiting or done.";
  }
  if (sub && state === "waiting") {
    return "A submon's list has no waiting items: a submon reports what needs the user, and its mon lists that.";
  }
  if (note !== undefined && note.length > NOTE) {
    return "A note has at most " + NOTE + " characters.";
  }
  if (options !== undefined && (!Array.isArray(x.options) || options.length > OPTIONS || options.some((o) => o === "" || o.length > OPTION))) {
    return "options are at most " + OPTIONS + " answers, each one line of at most " + OPTION + " characters.";
  }
  return { ...(text === undefined ? {} : { text }), ...(state === undefined ? {} : { state }), ...(topic === undefined ? {} : { topic: topic === "" ? null : topic }), ...(note === undefined ? {} : { note }), ...(options === undefined ? {} : { options }) };
}

function kept(item: Item, given: Fields): Item | string {
  const { note, since, options, ...rest } = item;
  const waiting = item.state === "waiting";
  if (!waiting && given.options !== undefined && given.options.length > 0) {
    return "Options are for a waiting item.";
  }
  return { ...rest, ...(note === undefined || note === "" ? {} : { note }), ...(waiting ? { since: since ?? Date.now() } : {}), ...(waiting && options !== undefined && options.length > 0 ? { options } : {}) };
}

function ids(x: unknown): number[] {
  return list(x).map(Number).filter(Number.isInteger);
}

export namespace Todo {

  export function items(whose: string): Item[] {
    return read(whose).items;
  }

  // fn: told whose list each change is to, made by its mon or the owner
  export function watch(fn: (whose: string) => void): void {
    WATCHERS.push(fn);
  }

  export function change(whose: string, args: Record<string, unknown>, sub = false): Item[] | string {
    const { items: all, next } = read(whose);
    const given = list(get(args, "items")).filter(rec);
    if (given.length > MOST || list(args.ids).length > MOST) {
      return "At most " + MOST + " items a call.";
    }
    if (args.action === "show") {
      return all;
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
            const f = fields(x, sub);
            if (typeof f === "string") {
              return f;
            }
            if (f.text === undefined) {
              return "An item needs its text.";
            }
            const item = kept({ ...f, id: next + made.length, text: f.text, state: f.state ?? "open", topic: f.topic ?? null }, f);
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
            const f = fields(x, sub);
            if (typeof f === "string") {
              return f;
            }
            const was = out.find((i) => i.id === Number(x.id));
            if (was === undefined) {
              return "No item " + text_of(x.id, "without an id") + ".";
            }
            const item = kept({ ...was, ...f }, f);
            if (typeof item === "string") {
              return item;
            }
            out = out.map((i) => (i === was ? item : i));
          }
          return out;
        }
        case "move": {
          const item = all.find((i) => i.id === Number(args.id));
          const to = Number(args.to);
          if (item === undefined) {
            return "No item " + text_of(args.id, "without an id") + ".";
          }
          if (!Number.isInteger(to) || to < 1 || to > all.length) {
            return "to is a position from 1 to " + all.length + ".";
          }
          const rest = all.filter((i) => i !== item);
          return [...rest.slice(0, to - 1), item, ...rest.slice(to - 1)];
        }
        case "remove": {
          const gone = ids(args.ids);
          const left = all.filter((i) => !gone.includes(i.id));
          return left.length === all.length ? "No item " + (gone.join(", ") || "named: ids lists them") + "." : left;
        }
        default: {
          return "action is show, add, update, move or remove.";
        }
      }
    })();
    if (typeof after !== "string") {
      const later = args.action === "add" ? next + given.length : next;
      opened().query("insert into todos (whose, items, next) values (?1, ?2, ?3) on conflict (whose) do update set items = ?2, next = ?3").run(whose, JSON.stringify(after), later);
      WATCHERS.forEach((fn) => fn(whose));
    }
    return after;
  }

  export function tool(whose: string, args: Record<string, unknown>, sub = false): Out {
    const out = change(whose, args, sub);
    if (typeof out === "string") {
      return { text: out, fail: true };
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

// sub: a submon's, whose items never wait on the user
function todo_input(sub: boolean) {
  return z.object({
    action : z.enum(["show", "add", "update", "move", "remove"]),
    items  : z.array(z.object({ id: z.int().optional(), text: z.string().optional(), state: z.enum(STATES.filter((s) => !sub || s !== "waiting")).optional(), topic: z.string().optional(), ...(sub ? {} : { note: z.string().optional(), options: z.array(z.string()).optional() }) })).optional(),
    id     : z.int().optional(),
    to     : z.int().optional(),
    ids    : z.array(z.int()).optional(),
  });
}

function todo_info(sub: boolean): string {
  return "Your todo list, kept across turns, summaries and server restarts, and shown to the user, who may tick, add and edit items too. Keep it for work of several steps or topics, and for what the user leaves for later: add items as they come up, set the one you work on doing and each done once it is, so it always shows where things stand. " + (sub ? "Its open and doing items" : "Set an item waiting for what needs the user (an answer, a decision, an approval): it is listed for them with every mon's waiting items on one screen. Its text says what you need from them, with the full link when there is one; its note, if you want one, holds proof, options or longer context (markdown, at most 2000 characters; \"\": none), and only show gives it back. It may carry options, up to 4 short answers (one line, at most 80 characters each) the user can pick with a tap; they go once it stops waiting. Waiting is only a label and never blocks you: go on with other work. A message of the user's that links the item (/m/<your id>/todo#<id>) is about it; the item stays waiting until you set it open, doing or done once you acted on the answer. Its open, doing and waiting items") + " are put in your context as you work, outside any summary; done ones only the user sees. show: the list as it is now, the user's changes too. add: items, each with its text and, to group it by, a topic. update: items by id, only the fields given change (topic \"\": none). move: the item id to position to (1: the top). remove: items by ids. Each answers with the whole list.";
}

export const TODO = tool_def({ name: "todo", info: todo_info(false), input: todo_input(false), who: ["mon"], run: (args, call) => Todo.tool(call.who, args) });

export const SUBMON_TODO = tool_def({ name: "todo", info: todo_info(true), input: todo_input(true), who: ["submon"], run: (args, call) => Todo.tool(call.by.id, args, true) });
