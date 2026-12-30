import type { Item, Stage } from "./item.ts";
import { one_line, refuse } from "./line.ts";
import { added, name_of, title_of, type By, type List } from "./list.ts";
import { spec_lines } from "./spec.ts";

export type Wanted = { name: string; given?: { on?: number | string; as: string } };

export type Taken = { task: number; role: string };

const ROLE = 40;

const HOW = "say which task, as todo: {on: 94 or a title, as: \"Review\"}.";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// null: what the user closed never opens again by itself
function begun(stage: Stage, now: number): Stage | null {
  const closed = stage.state === "done" ? stage.closed : null;
  return closed !== null && (!("by" in closed) || closed.by === "user") ? null : stage.state === "doing" ? stage : { state: "doing", since: now };
}

// a submon began on it. again: by a message, or resumed, when what waits for
// the user's check or is over stays so
export function working(item: Item, again: boolean, now: number): Item {
  const stage = again && (item.stage.state === "check" || item.stage.state === "done") ? null : begun(item.stage, now);
  return stage === null ? item : { ...item, stage };
}

function task_of(list: List, on: number | string | null, by: By): { list: List; id: number } {
  if (on === null) {
    throw new Error(HOW);
  }
  const id = typeof on === "number" ? on : /^\s*#?(\d+)\s*$/.exec(on)?.[1];
  if (typeof on === "string" && id === undefined) {
    const title = one_line(on);
    const is = list.items.find((i) => i.stage.state !== "done" && same(title_of(i), title));
    return is === undefined ? { list: added(list, [{ text: title }], by), id: list.next } : { list, id: is.id };
  }
  const item = list.items.find((i) => i.id === Number(id));
  if (item === undefined) {
    throw new Error("there is no task " + id + " in the list. Give the number of one that is, or a title for a new one.");
  }
  refuse(begun(item.stage, by.now) === null && "the user closed " + id + ". Give a title for a new task.");
  return { list, id: item.id };
}

// the tasks submons about to start go on, all of them or none. own: the task
// of the lead that starts them
export function taken(was: List, wanted: Wanted[], own: number | null, by: By): { list: List; all: Taken[] } {
  let list = was;
  const all = wanted.map(({ given }) => {
    if (given === undefined) {
      throw new Error(HOW);
    }
    const role = one_line(given.as);
    refuse((role === "" || role.length > ROLE) && "as is its part in a word or two, such as Review.");
    const on = task_of(list, given.on ?? own, by);
    list = on.list;
    return { task: on.id, role };
  });
  return { list, all };
}

// what Monland shows for a submon of the task
export function label_of(item: Item): string {
  return name_of(item) || "Todo " + item.id;
}

// what a submon is told at each of its runs
export function brief({ id, text, spec }: Item, role: string): string {
  return "You work on task " + id + " of your mon's todo list: " + text + "\nYour part: " + role + "." + (spec?.$ === "approved" ? "\nIts " + spec_lines(spec) : "");
}
