import { z } from "zod";
import type { Block, Out } from "./protocol/model.ts";
import { Disk } from "./Disk.ts";
import { input_parse } from "./lib/input.ts";
import { rec } from "./lib/json.ts";

const STATES = ["open", "doing", "waiting", "done"] as const;

type State = (typeof STATES)[number];

// note: what a waiting item's text has no room for, only show gives back;
// since: when it turned waiting, while it is
export type Item = { id: number; text: string; state: State; topic: string | null; note?: string; since?: number; options?: string[] };

type Fields = Partial<Omit<Item, "id" | "since">>;

// what a change gives, each list's own fields after the item's
function input<S extends z.ZodType, F extends z.ZodRawShape>(state: S, fields: F) {
  return z.object({
    action : z.enum(["show", "add", "update", "move", "remove"]),
    items  : z.array(z.object({ id: z.int().optional(), text: z.string().optional(), state: state.optional(), topic: z.string().optional(), ...fields })).optional(),
    id     : z.int().optional(),
    to     : z.int().optional(),
    ids    : z.array(z.int()).optional(),
  });
}

export const INPUT = input(z.enum(STATES), { note: z.string().optional(), options: z.array(z.string()).optional() });

// a submon's, whose items never wait on the user
export const SUB_INPUT = input(z.enum(["open", "doing", "done"], { error: (issue) => (issue.input === "waiting" ? "A submon's list has no waiting items: a submon reports what needs the user, and its mon lists that." : undefined) }), {});

type Change = z.infer<typeof INPUT>;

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

function one_line(x: string): string {
  return x.replace(/\s+/g, " ").trim();
}

function fields(x: NonNullable<Change["items"]>[number]): Fields | string {
  const text = x.text === undefined ? undefined : one_line(x.text);
  const note = x.note?.trim();
  const topic = x.topic === undefined ? undefined : one_line(x.topic);
  const options = x.options?.map(one_line);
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
  return { ...(text === undefined ? {} : { text }), ...(x.state === undefined ? {} : { state: x.state }), ...(topic === undefined ? {} : { topic: topic === "" ? null : topic }), ...(note === undefined ? {} : { note }), ...(options === undefined ? {} : { options }) };
}

function kept(item: Item, given: Fields): Item | string {
  const { note, since, options, ...rest } = item;
  const waiting = item.state === "waiting";
  if (!waiting && given.options !== undefined && given.options.length > 0) {
    return "Options are for a waiting item.";
  }
  return { ...rest, ...(note === undefined || note === "" ? {} : { note }), ...(waiting ? { since: since ?? Date.now() } : {}), ...(waiting && options !== undefined && options.length > 0 ? { options } : {}) };
}

export namespace Todo {

  export function items(whose: string): Item[] {
    return read(whose).items;
  }

  // fn: told whose list each change is to, made by its mon or the owner
  export function watch(fn: (whose: string) => void): void {
    WATCHERS.push(fn);
  }

  export function change(whose: string, args: Change): Item[] | string {
    const { items: all, next } = read(whose);
    const given = args.items ?? [];
    if (given.length > MOST || (args.ids?.length ?? 0) > MOST) {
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
            const f = fields(x);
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
            const f = fields(x);
            if (typeof f === "string") {
              return f;
            }
            const was = out.find((i) => i.id === x.id);
            if (was === undefined) {
              return "No item " + (x.id ?? "without an id") + ".";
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
          const left = all.filter((i) => !gone.includes(i.id));
          return left.length === all.length ? "No item " + (gone.join(", ") || "named: ids lists them") + "." : left;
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

  // a change the user asked for on a page (sub: to a submon's list)
  export function asked(body: unknown, sub: boolean): Change | string {
    return input_parse("todo", sub ? SUB_INPUT : INPUT, rec(body) ? body : {});
  }

  export function tool(whose: string, args: Change): Out {
    const out = change(whose, args);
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
