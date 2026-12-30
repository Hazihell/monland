import type { CalledOut, Known, Linked, LinkedRun, ToAddon } from "../../protocol/addon.ts";
import { brought_back, changed as reformed, dropped, format_said, formats_of, formats_said, is_original, is_shipped, made, recorded, records, rule_of, type Given, type Setup, type When } from "./format.ts";
import { one_line, refuse } from "./line.ts";
import { found_in, terms_of } from "./history.ts";
import { is_checked, not_right } from "./check.ts";
import type { Item, Shown } from "./item.ts";
import { answered, changed, heard, item_said, list_said, name_of, named, next_said, not_right_said, state_of, text_of, title_of, told, unheard, waits_of, works_of, type Args, type By, type GivenItem, type List } from "./list.ts";
import type { Answer } from "./spec.ts";
import { linked_item } from "./lists.ts";
import { brief, label_of, taken, working, type Taken, type Wanted } from "./starts.ts";
import { adopt, done_last, done_many, id_of, in_one, is_coded, is_readable, last_run, load, put_result, put_run, put_work, read, reports, reword, running, save, set_up, setup, submons_kept, sweep, task_of, team_of, topics, works, type Kept, type Whose } from "./store.ts";
import { is_title } from "./title.ts";
import { meanwhile, rewritten, words_of, type Saved, type Words } from "./written.ts";
import { is_running, step_of } from "./work.ts";

type Call = Extract<ToAddon, { $: "call" }>;
type Asked = Extract<ToAddon, { $: "link" }>;

// enough for the ones just ticked, which stay where they are until the page
// is left
const DONE_SHOWN = 20;

const RESULT = 80;

const JUDGED = new Set(["not_right", "wrong", "undone"]);

const TOOL = { mon: "todo__list", submon: "todo__steps" };

let MONS: Known[] = [];
const PUT = new Set<string>();
// what ran as this began
let RUNNING: ReturnType<typeof running> = [];
const ASKED = new Map<string, (there: boolean) => void>();
let last: Promise<void> = Promise.resolve();

function send(msg: object): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const steps_at = (mon: string, submon: string): string | undefined => (is_readable({ mon, submon }) ? step_of(read({ mon, submon }).items) : undefined);

function told_of({ mon, submon }: Whose, items: Item[]): Shown[] {
  if (submon !== undefined) {
    return told(items, { steps: true });
  }
  const all = works(mon, items.map((i) => i.id));
  all.forEach((work, id) => all.set(id, work.map((w) => {
    const says = is_running(w) ? steps_at(mon, w.submon) : w.says;
    return says === undefined ? w : { ...w, says };
  })));
  return told(items, { works: all });
}

function show({ mon, submon }: Whose): void {
  PUT.add(submon ?? mon);
  if (submon === undefined) {
    const items = told_of({ mon }, read({ mon }).items);
    send({ $: "put", id: "put " + mon, mon, state: { ...state_of([...items, ...told_of({ mon }, done_last({ mon }, DONE_SHOWN))]), done: done_many({ mon }) }, text: text_of(items, TOOL.mon, rule_of(setup(), mon)), waits: waits_of(items), works: works_of(items) });
    return;
  }
  const items = told_of({ mon, submon }, read({ mon, submon }).items);
  const on = task_of(submon);
  const task = on === null || !is_readable({ mon }) ? undefined : read({ mon }, [on.task]).items.find((i) => i.id === on.task);
  const text = [...(on === null || task === undefined ? [] : [brief(task, on.role)]), text_of(items, TOOL.submon)].filter((t) => t !== "").join("\n\n");
  send({ $: "put", id: "put " + submon, mon, submon, state: { ...state_of(items), ...(task === undefined ? {} : { task: { id: task.id, text: title_of(task), state: told([task])[0].state } }) }, text });
}

const team = (mon: string, items: Item[]): string[] => items.flatMap((i) => team_of({ mon, task: i.id }));

function show_team(mon: string, submons: string[]): void {
  const here = new Set<string>(MONS.find((m) => m.id === mon)?.submons.map((s) => s.id));
  submons.filter((id) => here.has(id)).forEach((submon) => show({ mon, submon }));
}

// and those at work on what changed of it, who are told of their task
function show_change(mon: string, was: Item[], now: Item[]): void {
  show({ mon });
  show_team(mon, team(mon, now.filter((i) => !was.includes(i))));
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
const written = ({ text, note, topic }: GivenItem): GivenItem => ({ text, note, topic });

function called(call: Call, stored: By["stored"]): CalledOut {
  return about_formats(call) ?? about_list(call, stored);
}

function about_list(call: Call, stored: By["stored"]): CalledOut {
  const whose: Whose = call.submon === undefined ? { mon: call.mon } : { mon: call.mon, submon: call.submon };
  const was = read(whose, ids_in(call));
  const { mon, submon } = whose;
  const steps = submon !== undefined;
  const keep = (now: Kept) => {
    const left = submon === undefined ? team(mon, was.items.filter((i) => !now.items.some((x) => x.id === i.id))) : [];
    save(was, now);
    if (submon === undefined) {
      show_change(mon, was.items, now.items);
      show_team(mon, left);
      return;
    }
    show(whose);
    task_of(submon) !== null && step_of(was.items) !== step_of(now.items) && show({ mon });
  };
  const with_change = (args: Args, who: By["who"]): Kept => ({ ...was, ...changed(was, args, { who, steps, now: Date.now(), stored, coded: (id) => is_coded(mon, id), topics: steps ? [] : topics(mon).map((t) => t.name), when: setup().when, formats: formats_of(setup(), call.mon) }) });
  const kept_as = (args: Args, who: By["who"]): Kept => {
    const now = with_change(args, who);
    if (args.action !== "show") {
      keep(now);
    }
    return now;
  };
  const judged = (id: number, why: string, request?: string): CalledOut => {
    const item = not_right(named(was.items, id), why, Date.now(), request);
    keep({ ...was, items: was.items.map((i) => (i.id === id ? item : i)) });
    return said("");
  };
  switch (call.tool) {
    case "list":
    case "steps": {
      const args = call.input as Args & { result?: Result };
      const given = call.tool === "steps" ? { ...args, items: args.items?.map(basics) } : args;
      submon !== undefined && args.result !== undefined && result(mon, submon, args.result);
      const unread = steps || args.action !== "update" ? null : unheard(was.items, args.items ?? []);
      if (unread !== null) {
        keep({ ...was, items: unread.items });
        return { text: unread.text, fail: true };
      }
      args.action === "show" && args.id !== undefined && was.items.some((i) => i.id === args.id && i.unheard !== undefined) && keep({ ...was, items: heard(was.items, args.id) });
      const items = told_of(whose, kept_as(given, "mon").items);
      return said(args.action === "show" && args.id !== undefined ? item_said(named(items, args.id)) : list_said(items, args.action === "show") + history_said(whose, args) + next_said(call.mon, told(was.items, { steps }), items));
    }
    case "change": {
      const args = call.input as Args;
      kept_as({ ...args, items: args.items?.map(args.action === "add" && !steps ? written : basics) }, "user");
      return said("");
    }
    case "write": {
      const { id, was: from, now, unanswered = [] } = call.input as { id: number; was: Words; now: Words; unanswered?: Words[] };
      const item = named(was.items, id);
      const stands = ({ items }: List) => words_of(told([named(items, id)])[0]);
      const whole = ({ text, ...rest }: Words): Words => {
        const no_title = text.trim() === "";
        const left = stands(with_change({ action: "update", items: [{ id, ...rest, ...(no_title ? {} : { text }) }] }, "user"));
        return no_title ? { ...left, text } : left;
      };
      const changes = rewritten(from, now, unanswered);
      // a long title from before stands in the details: the two are written as one
      const as_one = !is_title(item.text) && (changes.text !== undefined || changes.note !== undefined);
      const wrote = as_one ? { ...changes, note: now.note } : changes;
      const since = meanwhile(from, wrote, stands(was), [now, ...unanswered].flatMap((words) => safely(() => whole(words)) ?? []));
      if (Object.keys(since).length > 0) {
        return said(JSON.stringify({ meanwhile: since }));
      }
      const saved = kept_as({ action: "update", items: [{ id, ...wrote, ...(as_one ? { text: now.text } : {}) }] }, "user");
      return said(JSON.stringify({ stands: stands(saved), wrote } satisfies Saved));
    }
    case "topics":
      return said(JSON.stringify(topics(mon)));
    case "done": {
      const now = waits_of(told(was.items)).find((w) => w.key === call.input.key);
      refuse((now?.text !== call.input.text || now?.note !== call.input.note || now?.asks !== call.input.asks) && "This changed as you pressed Done, so nothing was done: read it again.");
      kept_as({ action: "update", items: [{ id: Number(call.input.key), state: "done" }] }, "user");
      return said("");
    }
    case "undone":
      refuse(!was.items.some((i) => i.id === Number(call.input.key) && is_checked(i.stage)) && "This changed since you pressed Done, so it stays as it is.");
      kept_as({ action: "update", items: [{ id: Number(call.input.key), state: "open" }] }, "user");
      return said("");
    case "not_right": {
      const { key, text, request } = call.input as { key: string; text: string; request: string };
      return judged(Number(key), text, request);
    }
    case "wrong": {
      const { id, why } = call.input as { id: number; why: string };
      return { ...judged(id, why), say: not_right_said(call.mon, named(was.items, id), why) };
    }
    case "whole":
      return said(JSON.stringify(told_of(whose, was.items.filter((i) => i.id === call.input.id)).at(0) ?? null));
    case "history": {
      const { search, most, after, seen = [] } = call.input as HistoryArgs;
      const terms = terms_of(search);
      const got = done_last(whose, most + 1, terms, after);
      const shown = ({ id, text, closed, ...i }: Shown) => ({ id, text, closed, found: found_in({ id, text, ...i }, reports(mon, id), terms) });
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
type Result = { line: string; ok: boolean };

function result(mon: string, submon: string, { line, ok }: Result): void {
  const said = one_line(line);
  refuse((said === "" || said.length > RESULT) && "A result is one line of at most " + RESULT + " characters, such as 2 faults.");
  put_result(submon, { line: said, ok });
  task_of(submon) !== null && show({ mon });
}

function link({ mon, by, starts }: Asked): Linked {
  const known = starts.map((s) => task_of(s.submon));
  const fresh = starts.filter((_, k) => known[k] === null);
  const lead = by === null ? null : task_of(by);
  const wanted = fresh.map(({ name, given }): Wanted => ({ name, given: given as Wanted["given"] }));
  const named = wanted.flatMap(({ given }) => (given?.on === undefined ? [] : [Number(String(given.on).replace("#", ""))]));
  const was = read({ mon }, [...named, ...known.flatMap((on) => on?.task ?? []), ...(lead === null ? [] : [lead.task])].filter(Number.isInteger));
  const now = Date.now();
  let got: { list: List; all: Taken[] };
  try {
    got = taken(was, wanted, lead?.task ?? null, { who: "mon", now, stored: () => false, when: setup().when, formats: [] });
  } catch (err) {
    const why = why_of(err);
    return { no: "Nothing started: " + why[0].toLowerCase() + why.slice(1) };
  }
  if (fresh.length > 0) {
    in_one(() => {
      save(was, { mon, ...got.list });
      fresh.forEach(({ submon, name }, k) => put_work(submon, { mon, ...got.all[k], name, lead: by }, now));
    });
    show({ mon });
  }
  const all = starts.map(({ submon }, k) => known[k] ?? got.all[fresh.findIndex((s) => s.submon === submon)]);
  return { links: all.map(({ task, role }) => {
    const item = got.list.items.find((i) => i.id === task);
    return item === undefined ? { key: String(task), label: "Todo " + task, mark: "#" + task } : { key: String(task), label: label_of(item), mark: "#" + task, text: brief(item, role) };
  }) };
}

type Ran = Omit<LinkedRun, "key" | "submon"> & { submon: string };

function ran({ submon, run, status, at, branch, result: report, why }: Ran): void {
  const on = task_of(submon);
  if (on === null) {
    return;
  }
  const { mon, task } = on;
  const was = read({ mon }, [task]);
  let now = was.items;
  in_one(() => {
    const what = put_run({ submon, run, status, at, branch, report: report ?? why });
    if (what === "first" || what === "again") {
      now = was.items.map((i) => (i.id === task ? working(i, what === "again", at) : i));
      save(was, { ...was, items: now });
    }
    now.filter((i) => i.id === task).forEach((i) => reword(mon, i));
  });
  show_change(mon, was.items, now);
}

// those Monland doesn't know: a power cut can take its record of a start and
// leave this one
function lost(known: LinkedRun[]): Ran[] {
  return RUNNING.filter((r) => !known.some((k) => k.submon === r.submon && k.run === r.run && k.at >= r.at)).map((r) => ({ ...r, status: "failed", why: "Monland's record of it was lost, so what it did isn't known." }));
}

function why_of(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// what fails here is the start's or the addon's own trouble: it goes on
function safely<T>(does: () => T): T | null {
  try {
    return does();
  } catch (err) {
    console.error(why_of(err));
    return null;
  }
}

function ids_in({ tool, input }: Call): number[] {
  if (tool === "labels") {
    return (input as { paths: string[] }).paths.flatMap((path) => linked_item(path) ?? []);
  }
  if (tool === "whole" || tool === "write" || tool === "answer" || JUDGED.has(tool)) {
    return [Number(input.id ?? input.item ?? input.key)];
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
    return { text: why_of(err), fail: true };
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
      RUNNING = running();
      send({ $: "runs", id: "runs", since: Math.min(last_run(), ...RUNNING.map((r) => r.at)) });
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      process.exit(0);
    case "answer":
      ASKED.get(msg.id)?.(msg.value !== undefined);
      ASKED.delete(msg.id);
      msg.runs !== undefined && lost(msg.runs).concat(msg.runs).forEach((run) => safely(() => ran(run)));
      msg.ok || console.error(msg.id + ": " + msg.why);
      break;
    case "mons": {
      MONS = msg.mons;
      const here = new Set<string>(MONS.flatMap((m) => [m.id, ...m.submons.map((s) => s.id)]));
      sweep(here, Date.now());
      const kept = new Set(submons_kept().map(id_of));
      MONS.flatMap((m) => m.submons.map((s): Whose => ({ mon: m.id, submon: s.id }))).filter((x) => !PUT.has(id_of(x)) && is_readable(x) && (kept.has(id_of(x)) || task_of(id_of(x)) !== null)).forEach(show);
      show_mons((id) => !PUT.has(id));
      break;
    }
    case "link":
      send({ $: "linked", id: msg.id, out: safely(() => link(msg)) });
      break;
    case "run":
      safely(() => ran(msg));
      break;
    case "call":
      // one after the other, as the second may be about what the first adds
      last = last.then(async () => send({ $: "result", id: msg.id, out: await tried(msg) }));
      break;
  }
}
process.exit(0);
