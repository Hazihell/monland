import type { CalledOut, Known, ToAddon } from "../../protocol/addon.ts";
import { brought_back, changed as reformed, dropped, format_said, formats_of, formats_said, is_original, is_shipped, made, recorded, records, rule_of, type Given, type Setup, type When } from "./format.ts";
import { refuse } from "./line.ts";
import { found_in, terms_of } from "./history.ts";
import type { Shown } from "./item.ts";
import { answered, changed, item_said, list_said, name_of, named, next_said, state_of, text_of, told, waits_of, type Args, type By, type GivenItem } from "./list.ts";
import type { Answer } from "./spec.ts";
import { linked_item } from "./lists.ts";
import { adopt, done_last, done_many, id_of, is_readable, load, read, save, set_up, setup, submons_kept, sweep, type Kept, type Whose } from "./store.ts";

type Call = Extract<ToAddon, { $: "call" }>;

// enough for the ones just ticked, which stay where they are until the page
// is left
const DONE_SHOWN = 20;

const TOOL = { mon: "todo__list", submon: "todo__steps" };

let MONS: Known[] = [];
const PUT = new Set<string>();
const ASKED = new Map<string, (there: boolean) => void>();
let last: Promise<void> = Promise.resolve();

function send(msg: object): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function show(whose: Whose): void {
  const items = told(read(whose).items, whose.submon !== undefined);
  const { mon, submon } = whose;
  PUT.add(id_of(whose));
  send(submon === undefined
    ? { $: "put", id: "put " + mon, mon, state: { ...state_of([...items, ...told(done_last(whose, DONE_SHOWN))]), done: done_many(whose) }, text: text_of(items, TOOL.mon, rule_of(setup(), mon)), waits: waits_of(items) }
    : { $: "put", id: "put " + submon, mon, submon, state: state_of(items), text: text_of(items, TOOL.submon) });
}

function show_mons(which: (mon: string) => boolean): void {
  MONS.filter(({ id }) => is_readable({ mon: id }) && which(id)).forEach(({ id }) => show({ mon: id }));
}

function set(now: Setup): void {
  if (now !== setup()) {
    set_up(now);
    show_mons(() => true);
  }
}

const basics = ({ id, text, state, topic }: GivenItem): GivenItem => ({ id, text, state, topic });

function called(call: Call, stored: By["stored"]): CalledOut {
  return about_formats(call) ?? about_list(call, stored);
}

function about_list(call: Call, stored: By["stored"]): CalledOut {
  const whose: Whose = call.submon === undefined ? { mon: call.mon } : { mon: call.mon, submon: call.submon };
  const was = read(whose, ids_in(call));
  const steps = whose.submon !== undefined;
  const keep = (now: Kept) => {
    save(was, now);
    show(whose);
  };
  const kept_as = (args: Args, who: By["who"]): Kept => {
    const now = { ...was, ...changed(was, args, { who, steps, now: Date.now(), stored, when: setup().when, formats: formats_of(setup(), call.mon) }) };
    if (args.action !== "show") {
      keep(now);
    }
    return now;
  };
  switch (call.tool) {
    case "list":
    case "steps": {
      const args = call.input as Args;
      const items = told(kept_as(call.tool === "steps" ? { ...args, items: args.items?.map(basics) } : args, "mon").items, steps);
      return said(args.action === "show" && args.id !== undefined ? item_said(named(items, args.id)) : list_said(items, args.action === "show") + history_said(whose, args) + next_said(call.mon, told(was.items, steps), items));
    }
    case "change": {
      const args = call.input as Args;
      kept_as({ ...args, items: args.items?.map(basics) }, "user");
      return said("");
    }
    case "done": {
      const now = waits_of(told(was.items)).find((w) => w.key === call.input.key);
      refuse((now?.text !== call.input.text || now?.note !== call.input.note || now?.asks !== call.input.asks) && "This changed as you pressed Done, so nothing was done: read it again.");
      kept_as({ action: "update", items: [{ id: Number(call.input.key), state: "done" }] }, "user");
      return said("");
    }
    case "whole":
      return said(JSON.stringify(told(was.items, steps).find((i) => i.id === call.input.id) ?? null));
    case "history": {
      const { search, most, after, seen = [] } = call.input as HistoryArgs;
      const terms = terms_of(search);
      const got = done_last(whose, most + 1, terms, after);
      const shown = ({ id, text, closed, ...i }: Shown) => ({ id, text, closed, found: found_in({ id, text, ...i }, terms) });
      return said(JSON.stringify({ tasks: told(got.slice(0, most)).map(shown), more: got.length > most, seen: seen.map((id) => {
        const item = told(was.items).find((i) => i.id === id);
        return [id, item === undefined ? null : shown(item)];
      }) }));
    }
    case "labels": {
      const { paths } = call.input as { paths: string[] };
      return said(JSON.stringify(Object.fromEntries(was.items.flatMap((i) => paths.filter((p) => linked_item(p) === i.id).map((p) => [p, { label: name_of(i), mark: "#" + i.id }])))));
    }
    case "answer": {
      const archived = MONS.find((m) => m.id === call.mon && m.archived);
      if (archived !== undefined) {
        throw new Error(archived.name + " is archived: restore it in Settings to answer it.");
      }
      const { list, told: say } = answered(was, call.mon, call.input as Answer & { item: number }, Date.now());
      keep({ ...was, ...list });
      return { ...said(""), say };
    }
    default:
      throw new Error("There is no " + call.tool + ".");
  }
}

type HistoryArgs = { search: string; most: number; after?: { at: number; id: number }; seen?: number[] };

function ids_in({ tool, input }: Call): number[] {
  if (tool === "labels") {
    return (input as { paths: string[] }).paths.flatMap((path) => linked_item(path) ?? []);
  }
  if (tool === "whole" || tool === "answer") {
    return [Number(tool === "whole" ? input.id : input.item)];
  }
  if (tool === "history") {
    return (input as HistoryArgs).seen ?? [];
  }
  const { action, id, ids = [], items = [] } = input as Partial<Args>;
  return action === undefined ? [] : [...ids, ...items.flatMap((i) => i.id ?? []), ...(id === undefined ? [] : [id])];
}

function history_said({ mon, submon }: Whose, { action }: Args): string {
  const many = submon === undefined && action === "show" ? done_many({ mon }) : 0;
  return many === 0 ? "" : "\n" + many + " more, done, in the history the user sees: show with an id gives one back.";
}

function about_formats(call: Call): CalledOut | null {
  switch (call.tool) {
    case "formats":
      return said(formatted(call.input as FormatArgs));
    case "setup":
      return said(setup_said());
    case "when":
      set({ ...setup(), when: call.input.when as When });
      return said(setup_said());
    case "format": {
      const { id, ...given } = call.input as Given & { id?: string };
      const now = id === undefined ? made(setup(), given, Date.now()) : { setup: reformed(setup(), id, given, Date.now()), id };
      set(now.setup);
      return said(setup_said(now.id));
    }
    case "back":
      set(brought_back(setup(), String(call.input.id), Number(call.input.version), Date.now()));
      return said(setup_said());
    case "drop":
      set(dropped(setup(), String(call.input.id)));
      return said(setup_said());
    default:
      return null;
  }
}

type FormatArgs = { action: "show" | "make" | "change" | "back"; id?: string; version?: number; mons?: string[] | null } & Omit<Given, "mons">;

function formatted({ action, id, version, mons, ...rest }: FormatArgs): string {
  const given = { ...rest, ...(mons === undefined ? {} : { mons: mons === null ? "all" as const : mons.map(mon_named) }) };
  switch (action) {
    case "show":
      return id === undefined ? formats_said(setup()) : format_said(recorded(setup(), id), version);
    case "make": {
      const now = made(setup(), given, Date.now());
      set(now.setup);
      return format_said(recorded(setup(), now.id));
    }
    case "change":
      set(reformed(setup(), id, given, Date.now()));
      return format_said(recorded(setup(), id));
    case "back":
      set(brought_back(setup(), id, version, Date.now()));
      return format_said(recorded(setup(), id));
  }
}

function mon_named(name: string): string {
  const mon = MONS.find((m) => m.id === name) ?? MONS.find((m) => m.name.toLowerCase() === name.trim().toLowerCase());
  if (mon === undefined) {
    throw new Error("There is no mon " + name + ": there is " + MONS.filter((m) => !m.archived).map((m) => m.id).join(", ") + ".");
  }
  return mon.id;
}

function setup_said(id?: string): string {
  return JSON.stringify({
    id, when: setup().when,
    formats: records(setup()).map((f) => ({ ...f, shipped: is_shipped(f.now.format.id), original: is_original(f) })),
    mons: MONS.map(({ id: mon, name, archived }) => ({ id: mon, name, archived })),
  });
}

function said(text: string): CalledOut {
  return { text, fail: false };
}

function is_there(link: string): Promise<boolean> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  ASKED.set(id, resolve);
  send({ $: "file", id, link });
  return promise;
}

function links_in(input: object): string[] {
  const links = new Set<string>();
  JSON.stringify(input, (_, x: unknown) => {
    typeof x === "string" && x.startsWith("/media/") && links.add(x);
    return x;
  });
  return [...links];
}

async function tried(call: Call): Promise<CalledOut> {
  try {
    const links = links_in(call.input);
    const there = await Promise.all(links.map(is_there));
    return called(call, (link) => links.some((x, at) => x === link && there[at]));
  } catch (err) {
    return { text: err instanceof Error ? err.message : String(err), fail: true };
  }
}

for await (const line of console) {
  const got: unknown = JSON.parse(line);
  const msg = got as ToAddon;
  switch (msg.$) {
    case "hello":
      load();
      adopt(msg.old ?? []);
      send({ $: "ready" });
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      process.exit(0);
    case "answer":
      ASKED.get(msg.id)?.(msg.value !== undefined);
      ASKED.delete(msg.id);
      msg.ok || console.error(msg.id + ": " + msg.why);
      break;
    case "mons": {
      MONS = msg.mons;
      const here = new Set<string>(MONS.flatMap((m) => [m.id, ...m.submons.map((s) => s.id)]));
      sweep(here, Date.now());
      submons_kept().filter((x) => here.has(id_of(x)) && !PUT.has(id_of(x)) && is_readable(x)).forEach(show);
      show_mons((id) => !PUT.has(id));
      break;
    }
    case "call":
      // one after the other, as the second may be about what the first adds
      last = last.then(async () => send({ $: "result", id: msg.id, out: await tried(msg) }));
      break;
  }
}
process.exit(0);
