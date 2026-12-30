import { card_of, check_of, is_checked, is_users, OPENS, SAY_CHANGED, type GivenCheck } from "./check.ts";
import { READS, asked_ids, closed_why, spec_count, spec_stand, spec_waits, type Check, type File, type Item, type Shown, type Stage, type State } from "./item.ts";
import { one_line, refuse } from "./line.ts";
import { spec_answered, spec_changed, spec_told, type Answer, type Given, type Means } from "./spec.ts";
import { details, details_after, first_sentence, is_title, NO_TITLE } from "./title.ts";
import { spelled } from "./topics.ts";
import { at_work, is_running, type Work } from "./work.ts";

// items: of a mon's done ones, only those a call is about. next: the id the
// next item gets; an id is never given again, so one a mon or a page still
// holds can't name an item added since
export type List = { items: Item[]; next: number };

type Fields = { text?: string; state?: State; topic?: string | null; note?: string; files?: File[]; links?: File[]; ask?: string; options?: string[]; check?: Check; why?: string };

export type GivenItem = Given & { id?: number; text?: string; state?: State; topic?: string; note?: string | null; need?: string | null; options?: string[] | null; files?: File[] | null; links?: File[] | null; check?: GivenCheck; why?: string };

export type Args = { action: "show" | "add" | "update" | "move" | "remove"; items?: GivenItem[]; id?: number; to?: number; ids?: number[] };

// steps: the list is a submon's, of lines without details; coded: whether a
// submon changed code for an item; topics: those the list has, also in its
// history, the last used first
export type By = Means & { who: "mon" | "user"; steps?: boolean; coded?: (id: number) => boolean; topics?: string[] };

export const MOST = 100;
const LONGEST = 500;
const TOPIC = 40;
const NOTE = 3000;
const OPTIONS = 4;
const OPTION = 80;
const FILES = 12;
const FILE = 80;
const LINKS = 12;
const URL_MOST = 2000;
const LABEL = 60;
const WHY = 200;

const STATE_MOST = 240 * 2 ** 10;

const HEAD = "Your todo list, as id|state|title, done ones left out (the tool TOOL changes it):";
const UNTITLED = "No title yet, so their first sentence stands here and their long text in their details, where it stays. Write each its title (text, at most 80 characters): ";

const long_title = ({ who }: By) => (who === "mon" ? NO_TITLE : "A title has at most 80 characters: the rest goes in Details.");

function fields(x: GivenItem, by: By, given: GivenItem[]): Fields {
  const text = x.text === undefined ? undefined : one_line(x.text);
  const note = x.note === null ? "" : x.note?.trim();
  const topic = x.topic === undefined ? undefined : spelled(x.topic, [...by.topics ?? [], ...given.flatMap((g) => g.topic ?? [])].map(one_line));
  const ask = x.need === null ? "" : x.need === undefined ? undefined : one_line(x.need);
  const options = x.options === null ? [] : x.options?.map(one_line);
  const files = x.files === null ? [] : x.files?.map((f) => ({ name: one_line(f.name), url: f.url }));
  refuse(text === "" && "An item needs its text.");
  refuse(text !== undefined && text.length > LONGEST && (by.steps !== true ? long_title(by) : "An item is one line of at most " + LONGEST + " characters: shorten it, or split it."));
  refuse(topic !== undefined && topic.length > TOPIC && "A topic has at most " + TOPIC + " characters.");
  refuse(note !== undefined && note.length > NOTE && "A note has at most " + NOTE + " characters.");
  refuse(ask !== undefined && ask.length > LONGEST && "need is one line of at most " + LONGEST + " characters: the rest goes in the details (note).");
  refuse(options !== undefined && (options.length > OPTIONS || options.some((o) => o === "" || o.length > OPTION)) && "options are at most " + OPTIONS + " answers, each one line of at most " + OPTION + " characters.");
  refuse(files !== undefined && (files.length > FILES || files.some((f) => f.name === "" || f.name.length > FILE)) && "An item has at most " + FILES + " files, each with a name of at most " + FILE + " characters.");
  const why = x.why === undefined ? undefined : one_line(x.why);
  refuse(why !== undefined && (why === "" || why.length > WHY) && "why is one line of at most " + WHY + " characters.");
  const lost = files?.find((f) => !by.stored(f.url));
  refuse(lost !== undefined && "A file's url is its /media/ link in the media store: " + lost.url + " isn't there.");
  const links = x.links === null ? [] : x.links?.map((l) => ({ name: one_line(l.name), url: l.url }));
  refuse(links !== undefined && (links.length > LINKS || links.some((l) => l.name === "" || l.name.length > FILE || l.url.length > URL_MOST || !OPENS.test(l.url))) && "An item has at most " + LINKS + " links, each with a name of at most " + FILE + " characters and a url, https://… or a page of the app's, such as /m/….");
  return { ...(text === undefined ? {} : { text }), ...(x.state === undefined ? {} : { state: x.state }), ...(topic === undefined ? {} : { topic: topic === "" ? null : topic }), ...(note === undefined ? {} : { note }), ...(files === undefined ? {} : { files }), ...(links === undefined ? {} : { links }), ...(ask === undefined ? {} : { ask }), ...(options === undefined ? {} : { options }), ...(why === undefined ? {} : { why }), ...(x.check === undefined ? {} : { check: check_of(x.check, by.stored) }) };
}

const OPEN: Stage = { state: "open" };

const reopens = (id: number) => "The user closed " + id + ", so it stays closed: add an item for new work.";

// what a mon may not do with a task's state
function refused({ id, stage, check }: Item, to: State | undefined, given: Pick<Fields, "check" | "why">, { coded = () => false }: By): void {
  refuse(given.check !== undefined && (to ?? stage.state) !== "check" && "check is for an item set check.");
  refuse(given.why !== undefined && (to !== "done" || stage.state === "done") && "why goes with setting an item done.");
  if (to === undefined || to === stage.state) {
    return;
  }
  refuse(is_users(stage) && reopens(id));
  refuse(to === "check" && given.check === undefined && SAY_CHANGED);
  refuse(to === "done" && check !== undefined && "Only the user closes what went through To check: set " + id + " check again once it is released.");
  refuse(to === "done" && given.why === undefined && coded(id) && "A submon changed code for " + id + ": set it check, or say in why, in one line, why there is nothing for the user to check.");
}

function staged({ stage, needs }: Item, to: State | undefined, why: string | undefined, { who, now }: By): Pick<Item, "stage" | "needs"> {
  if (to === undefined) {
    return { stage, needs };
  }
  if (to === "waiting") {
    // after the user's Done it is asked afresh
    return stage.state === "done" ? { stage: OPEN, needs: { since: now } } : { stage, needs: needs ?? { since: now } };
  }
  // the user can take back their Done, and is asked again then
  const kept = who === "user" ? needs : undefined;
  if (to === "done") {
    return stage.state === "done" ? { stage, needs } : { stage: { state: to, closed: { by: who, at: now, ...(why === undefined ? {} : { why }), ...(stage.state === "check" ? { since: stage.since } : {}) } }, needs: kept };
  }
  if (to === stage.state) {
    return { stage };
  }
  return { stage: who === "user" && is_checked(stage) ? { state: "check", since: stage.closed.since } : to === "open" ? OPEN : { state: to, since: now }, needs: stage.state === "done" ? kept : undefined };
}

type Written = "text" | "note";
const UNHEARD: Written[] = ["text", "note"];

const repeated = (was: string, text: string) => text === was || (!is_title(text) && text === first_sentence(was));

function kept(was: Item, { state, options, ask: asked, why, ...given }: Fields, x: GivenItem, by: By): Item {
  refuse(by.steps !== true && given.text !== undefined && !is_title(given.text) && long_title(by));
  const spec = spec_changed(was.spec, x, by);
  by.who === "mon" && by.steps !== true && refused(was, state, { check: given.check, why }, by);
  const { stage, needs } = staged(was, state, why, by);
  refuse(needs === undefined && options !== undefined && options.length > 0 && "Options are for a waiting item.");
  refuse(needs === undefined && asked !== undefined && asked !== "" && "need is for a waiting item.");
  const reopened = stage.state === "done" && spec !== undefined && spec !== was.spec && spec_waits(spec) !== null;
  refuse(reopened && by.who === "mon" && is_users(stage) && reopens(was.id));
  // its long text goes whole into the details, and is still what is asked
  const gets_title = given.text !== undefined && !is_title(was.text) && by.steps !== true;
  const { note: noted, files = [], links = [], spec: _, needs: __, unheard: ___, topic_at: ____, ...rest } = { ...was, ...given };
  const note = gets_title && (by.who === "mon" || given.note === undefined) ? details(was.text, noted) : noted ?? "";
  const ask = asked ?? needs?.ask ?? (gets_title ? was.text : "");
  const picks = options ?? needs?.options ?? [];
  refuse(by.who === "mon" && was.needs !== needs && needs !== undefined && ask === "" && is_title(rest.text) && (spec === undefined || spec_waits(spec) === null) && "Say what you need from the user, in need: one line, shown under the title.");
  const unheard = by.steps === true ? [] : UNHEARD.filter((f) => (given[f] === undefined || given[f] === (was[f] ?? "") ? was.unheard?.includes(f) : by.who === "user"));
  const topic_at = rest.topic === null || by.steps === true ? undefined : given.topic === undefined ? was.topic_at : by.now;
  return {
    ...rest, stage: reopened ? OPEN : stage, ...(unheard.length === 0 ? {} : { unheard }), ...(topic_at === undefined ? {} : { topic_at }),
    ...(needs === undefined ? {} : { needs: { since: needs.since, ...(ask === "" ? {} : { ask }), ...(picks.length === 0 ? {} : { options: picks }) } }),
    ...(note === "" ? {} : { note }), ...(files.length === 0 ? {} : { files }), ...(links.length === 0 ? {} : { links }), ...(spec === undefined ? {} : { spec }),
  };
}

const about = ({ text, note, files, needs }: Item) => JSON.stringify([text, note, files, needs?.ask]);

export function added({ items, next }: List, given: GivenItem[], by: By): List {
  refuse(given.length === 0 && "add takes items, each with its text.");
  refuse(items.filter((i) => i.stage.state !== "check").length + given.length > MOST && "The list keeps at most " + MOST + " items: finish or remove some first.");
  const made = given.map((x, k) => {
    const f = fields(x, by, given);
    if (f.text === undefined) {
      throw new Error("An item needs its text.");
    }
    return kept({ id: next + k, text: "", topic: null, stage: OPEN }, f, x, by);
  });
  return { items: [...items, ...made], next: next + made.length };
}

function updated(items: Item[], given: GivenItem[], by: By): Item[] {
  refuse(given.length === 0 && "update takes items, each with its id and the fields that change.");
  return given.reduce((so_far, x) => {
    const was = named(so_far, x.id);
    const { text, ...rest } = fields(x, by, given);
    // the user's title and details of a long text come together
    const same = text === undefined || (by.who === "user" && rest.note !== undefined ? text === was.text : repeated(was.text, text));
    const item = kept(was, same ? rest : { ...rest, text }, x, by);
    // the yes is to the item as the user read it, its text, note and files too
    const reread = by.who === "mon" && item.spec?.$ === "asked" && about(item) !== about(was);
    return so_far.map((i) => (i !== was ? i : reread && item.spec !== undefined ? { ...item, spec: { ...item.spec, id: crypto.randomUUID() } } : item));
  }, items);
}

function moved(items: Item[], id: number | undefined, to = 0): Item[] {
  const item = named(items, id);
  refuse((to < 1 || to > items.length) && "to is a position from 1 to " + items.length + ".");
  const rest = items.filter((i) => i !== item);
  return [...rest.slice(0, to - 1), item, ...rest.slice(to - 1)];
}

function removed(items: Item[], ids: number[], { who, coded = () => false }: By): Item[] {
  const approved = items.find((i) => ids.includes(i.id) && i.spec?.$ === "approved");
  refuse(who === "mon" && approved !== undefined && "The user approved the spec of item " + approved.id + ", so only they remove it, in the app: set it done instead.");
  const judged = items.find((i) => ids.includes(i.id) && i.check !== undefined);
  refuse(who === "mon" && judged !== undefined && "Item " + judged.id + " went through To check, so only the user closes or removes it.");
  const code = who === "mon" ? ids.find(coded) : undefined;
  refuse(code !== undefined && "A submon changed code for " + code + ": set it check, or done with why there is nothing for the user to check.");
  const left = items.filter((i) => !ids.includes(i.id));
  refuse(left.length === items.length && "No item " + (ids.join(", ") || "named: ids lists them") + ".");
  return left;
}

// what the user wrote that its mon is about to write over, unread, and the
// items as they are once it is told
export function unheard(items: Item[], given: GivenItem[]): { text: string; items: Item[] } | null {
  const over = given.flatMap((x) => items.filter((i) => i.id === x.id).flatMap((item) => UNHEARD.filter((f) => item.unheard?.includes(f) === true && x[f] !== undefined && x[f] !== item[f]).map((f) => ({ item, f }))));
  return over.length === 0 ? null : {
    text: over.map(({ item, f }) => "The user wrote the " + (f === "text" ? "title" : "details") + " of " + item.id + ", and you haven't read it yet:\n" + (item[f] ?? "")).join("\n\n") + "\n\nNothing was changed. Send it again if it should still change, with their words in it.",
    items: over.reduce((so_far, { item, f }) => heard(so_far, item.id, [f]), items),
  };
}

export function heard(items: Item[], id: number, read: Written[] = UNHEARD): Item[] {
  return items.map((i) => {
    if (i.id !== id || i.unheard === undefined) {
      return i;
    }
    const { unheard: was, ...rest } = i;
    const left = was.filter((f) => !read.includes(f));
    return left.length === 0 ? rest : { ...rest, unheard: left };
  });
}

export function named<I extends { id: number }>(items: I[], id: number | undefined): I {
  const item = items.find((i) => i.id === id);
  if (item === undefined) {
    throw new Error("No item " + (id ?? "without an id") + ".");
  }
  return item;
}

const checks = ({ items }: List): number => items.filter((i) => i.stage.state === "check").length;

export function changed(list: List, args: Args, by: By): List {
  const now = change(list, args, by);
  refuse(by.who === "mon" && checks(now) > Math.max(MOST, checks(list)) && "The user has " + checks(list) + " items to check, and " + MOST + " is the most: wait until they have checked some.");
  return now;
}

function change(list: List, { action, items: given = [], id, to, ids = [] }: Args, by: By): List {
  refuse((given.length > MOST || ids.length > MOST) && "At most " + MOST + " items a call.");
  switch (action) {
    case "show": return list;
    case "add": return added(list, given, by);
    case "update": return { ...list, items: updated(list.items, given, by) };
    case "move": return { ...list, items: moved(list.items, id, to) };
    case "remove": return { ...list, items: removed(list.items, ids, by) };
  }
}

function approved({ needs, ...item }: Item): Item {
  return { ...item, ...(item.stage.state === "done" ? { stage: OPEN } : {}), ...(item.stage.state === "done" || (needs?.options === undefined && needs?.ask === undefined) ? {} : { needs }) };
}

// the user's alone: no tool calls it
export function answered(list: List, mon: string, { item: id, ...given }: Answer & { item: number }, now: number): { list: List; told: string } {
  const item = list.items.find((i) => i.id === id);
  if (item?.spec === undefined) {
    throw new Error("Item " + id + " has no spec any more.");
  }
  const { spec, told } = spec_answered(item.spec, given, now, linked(mon, item));
  const after = { ...item, spec };
  return { list: { ...list, items: list.items.map((i) => (i !== item ? i : item.spec?.$ === "asked" ? approved(after) : after)) }, told };
}

function plain(text: string): string {
  return text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(?:\b(?:https?:\/\/|www\.)|(?<!\S)\/media\/)\S*/g, "").replace(/[[\]\\`]|\*\*|~~|(?<!\w)[*_]|[*_](?!\w)/g, "").replace(/\s+/g, " ").replace(/[\s:,;]+$/, "").trim();
}

// on a link, where neither markdown nor a whole question fits
export function name_of({ text }: Item): string {
  const title = is_title(text) ? text : first_sentence(text);
  return plain(title) || title;
}

function linked(mon: string, { id, text }: Pick<Item, "id" | "text">, at: "#" | "/" = "#"): string {
  const all = plain(text);
  const label = all.length > LABEL ? all.slice(0, LABEL - 1).trimEnd() + "…" : all;
  return "[Todo " + id + (label === "" ? "" : ": " + label) + "](/m/" + mon + "/todo" + at + id + ")";
}

// a question still without a title is read whole in its place
function headed({ text, note, needs, stage }: Pick<Item, "text" | "note" | "needs" | "stage">): Partial<Pick<Shown, "text" | "note" | "untitled">> {
  return is_title(text) ? {} : needs !== undefined && needs.ask === undefined && stage.state !== "done" ? { text, untitled: true } : { text: first_sentence(text), note: details(text, note), untitled: true };
}

export const title_of = (item: Item): string => headed(item).text ?? item.text;

// works: who works on a mon's tasks; a submon's own steps have none
export function told(items: Item[], { steps = false, works }: { steps?: boolean; works?: Map<number, Work[]> } = {}): Shown[] {
  return items.map((item) => {
    const { stage, needs, topic_at: _, unheard: news, ...own } = item;
    const work = works?.get(item.id) ?? (stage.state === "doing" && works !== undefined ? [] : undefined);
    const rest = { ...own, ...(steps ? {} : headed(item)), ...(news?.includes("note") === true ? { unread: true as const } : {}), ...(work === undefined ? {} : { work }) };
    const since = stage.state === "done" ? null : needs?.since ?? (rest.spec === undefined ? null : spec_waits(rest.spec));
    return since === null ? { ...rest, ...stage } : { ...rest, state: "waiting", since, ...(needs?.ask === undefined ? {} : { ask: needs.ask }), ...(needs?.options === undefined ? {} : { options: needs.options }) };
  });
}

function line(item: Shown): string {
  return item.id + "|" + item.state + "|" + (item.topic === null ? "" : "[" + item.topic + "] ") + item.text + (item.spec === undefined ? "" : " (spec: " + spec_count(item.spec) + " done)") + (item.ask === undefined ? "" : " (needs: " + item.ask + ")")
    + (item.state === "doing" && item.work?.some(is_running) === false ? " (nothing runs)" : "") + (item.unread === true ? " (new details from the user)" : "");
}

const said_of = ({ role, name, status, line, says }: Work) => "work: " + role + " (" + name + "), " + status + (line === undefined ? "" : ", " + line) + (says === undefined ? "" : ": " + says);

export function list_said(items: Shown[], notes: boolean): string {
  const shown = (i: Shown) => line(i) + (notes && i.state === "waiting" && i.note !== undefined ? "\n" + i.note.replace(/^(?=.)/gm, "  ") : "");
  return items.length === 0 ? "Your todo list is empty." : "Your todo list, as id|state|title:\n" + items.map(shown).join("\n");
}

export function not_right_said(mon: string, item: Item, why: string): string {
  return "> " + linked(mon, item, "/") + "\n\nNot right\n" + why.trim();
}

const CARD = "The user reads and approves on the item's page. Lead them there with its card: this link on a line of its own in your message. A yes in the chat approves nothing, so point them to the card then.";

export function next_said(mon: string, before: Shown[], items: Shown[]): string {
  const was = (item: Shown) => before.find((i) => i.id === item.id);
  const cards = items.filter((i) => asked_ids(i.spec).some((id) => !asked_ids(was(i)?.spec).includes(id)));
  const unchecked = items.flatMap((i) => {
    const lines = i.spec?.$ === "approved" && i.state === "done" && was(i)?.state !== "done" ? i.spec.lines.filter((l) => l.result === undefined) : [];
    return lines.length === 0 ? [] : ["Not checked yet in the spec of item " + i.id + ": line " + lines.map((l) => l.n).join(", ") + ". Have a submon that didn't build it check them, and record what it finds with results."];
  });
  return [...(cards.length === 0 ? [] : [CARD, ...cards.map((i) => linked(mon, i, "/"))]), ...unchecked].map((x) => "\n" + x).join("");
}

function judged({ check: { changed, where, look, untested } = {}, said = [], closed }: Shown): string[] {
  const nothing = closed_why(closed);
  return [
    ...said.map(({ why }) => "the user found it not right: " + why),
    ...(changed === undefined ? [] : ["changed: " + changed]),
    ...(where === undefined ? [] : ["where: " + where]),
    ...(look === undefined ? [] : ["look: " + look.name + " " + look.url]),
    ...(untested === undefined ? [] : ["not tested: " + untested]),
    ...(nothing === undefined ? [] : ["nothing to check: " + nothing]),
  ];
}

export function item_said(item: Shown): string {
  return [
    line(item),
    ...(item.note === undefined ? [] : [item.note]),
    ...(item.files ?? []).map((f) => "file: " + f.name + " " + f.url),
    ...(item.links ?? []).map((l) => "link: " + l.name + " " + l.url),
    ...judged(item),
    ...(item.work ?? []).map(said_of),
    ...(item.spec === undefined ? [] : [spec_told(item.spec)]),
  ].join("\n");
}

export function text_of(items: Shown[], tool: string, rule = ""): string {
  const left = items.filter((i) => i.state !== "done");
  const bare = left.filter((i) => i.untitled);
  return [...(rule === "" ? [] : [rule]), ...(left.length === 0 ? [] : [HEAD.replace("TOOL", tool) + "\n" + left.map(line).join("\n")]), ...(bare.length === 0 ? [] : [UNTITLED + bare.map((i) => i.id).join(", ") + "."])].join("\n\n");
}

type Wait = { key: string; text: string; asks?: string; note?: string };

function check_wait(i: Shown): Wait & Record<string, unknown> {
  const note = card_of(i);
  return {
    key: String(i.id), text: i.text, mark: "#" + i.id, since: i.since, name: "Todo " + i.id, path: "/" + i.id, check: true, done: "done", undone: "undone", answered: "not_right",
    ...(note === undefined ? {} : { note }), ...(i.check?.look === undefined ? {} : { look: i.check.look }),
  };
}

export function waits_of(items: Shown[]): Wait[] {
  return items.flatMap((i) => {
    if (i.state !== "waiting") {
      return i.state === "check" ? [check_wait(i)] : [];
    }
    const note = details_after(i.ask, i.note);
    const stand = i.spec === undefined ? null : spec_stand(i.spec, false);
    const spec = stand === null ? {} : stand.asks === null ? { about: "Spec, " + stand.says } : { needs: "Spec, " + stand.says };
    return [{
      key: String(i.id), text: i.text, mark: "#" + i.id, since: i.since, name: "Todo " + i.id, ...spec,
      ...(i.ask === undefined ? {} : { asks: i.ask }), ...(note === undefined ? {} : { note }), ...(i.options === undefined ? {} : { options: i.options }),
      ...(stand?.asks == null ? { path: "#" + i.id, done: "done" } : { path: "/" + i.id, open: READS[stand.asks] }),
    }];
  });
}

type Working = { key: string; text: string; mark: string; path: string; by: Array<{ text: string; submon: string; at: number; failed?: true }> };

export function works_of(items: Shown[]): Working[] {
  return items.filter((i) => i.state === "doing").map((i) => ({
    key: String(i.id), text: i.text, mark: "#" + i.id, path: "/" + i.id,
    by: at_work(i.work ?? []).map(({ role, submon, since, status }) => ({ text: role, submon, at: since, ...(status === "failed" ? { failed: true as const } : {}) })),
  }));
}

// the heaviest go without what only their page or their waits show, until it fits
export function state_of(items: Shown[], most = STATE_MOST): { items: Shown[] } {
  const size = (i: Shown) => new TextEncoder().encode(JSON.stringify(i)).length + 1;
  let over = items.reduce((sum, i) => sum + size(i), 0) - most;
  const less = new Map<Shown, Shown>();
  for (const item of over <= 0 ? [] : [...items].sort((a, b) => size(b) - size(a))) {
    if (over > 0) {
      const { note: _, files: __, links: ___, options: ____, check: _____, said: ______, work, spec, ...rest } = item;
      const shown = { ...rest, ...(work === undefined ? {} : { work: at_work(work) }), less: { stand: spec === undefined ? null : spec_stand(spec, item.state === "done") } };
      less.set(item, shown);
      over -= size(item) - size(shown);
    }
  }
  return { items: items.map((i) => less.get(i) ?? i) };
}
