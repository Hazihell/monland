import { useState } from "react";
import { failed, going, inside, let_go, type Group, type Look, looked, placed, reordered, type Row, type SubmonGroup, type Tree, tree, type Trouble } from "../../lib/tree.ts";
import type { MonRow } from "../../protocol/app.ts";
import type { RunningRow } from "../../protocol/command.ts";
import { type Folds, useFolds } from "./folds.ts";
import { useMonland } from "./monland.ts";
import type { Page, Runs } from "./running.ts";
import { useNow } from "./Submons.tsx";

// how long who uses the most is told after it is fine again: a figure around its limit would blink
const LINGERS = 30e3;

// back within this the lists keep their order, so the first answer moves nothing
const KEEPS_ORDER = 10e3;

// sure: the team is the server's own, not a copy kept from before
type Held = { page: Page | null; arrival: Page | null; sure: boolean; rows: Row[]; team: MonRow[]; look: Look; arrived: Trouble[]; most: Trouble[]; hot: number };

const NOTHING: Look = { mons: [], submons: [], most: [], own: [], order: [] };
const FIRST: Held = { page: null, arrival: null, sure: false, rows: [], team: [], look: NOTHING, arrived: [], most: [], hot: 0 };

function next(was: Held, page: Page, its: Pick<Held, "arrival" | "sure" | "rows" | "team">, now: number): Held {
  const came = was.arrival !== its.arrival || !was.sure;
  const same_visit = was.arrival === null || was.arrival === its.arrival;
  const order = same_visit && was.page !== null && page.at - was.page.at < KEEPS_ORDER ? was.look.order : [];
  const as_it_was = looked(came ? { ...NOTHING, order } : was.look, its.team, its.rows, page, now);
  // what the server's team has over the kept copy was there all along
  const lacked = !was.sure && [...as_it_was.mons, ...as_it_was.submons.map((w) => w.id)].some((id) => !order.includes(id));
  const look = lacked ? looked(NOTHING, its.team, its.rows, page, now) : as_it_was;
  return {
    ...its,
    page,
    look,
    arrived : came ? (its.arrival === null ? [] : [...look.most, ...failed(look.submons, now)]) : was.arrived,
    ...(look.most.length > 0 || came ? { most: look.most, hot: now } : { most: was.most, hot: was.hot }),
  };
}

export type Seen = { all: Tree; look: Look; rows: Row[]; running: RunningRow[] | null; now: number; folds: Folds; arrived: Trouble[]; most: Trouble[]; let_go: (group: Group | null) => void; opened: (group: Pick<Group, "submons" | "commands">) => void };

export function useLook({ page, arrival, rows, let_go: rows_go }: Runs): Seen {
  const team = useMonland((s) => s.team);
  const greeted = useMonland((s) => s.greeted);
  const folds = useFolds();
  const now = useNow(true);
  const [was, setHeld] = useState(FIRST);
  let held = was;
  if (page !== null && team.length > 0 && (held.page !== page || held.arrival !== arrival || (greeted && !held.sure) || held.rows !== rows || held.team !== team)) {
    held = next(held, page, { arrival, sure: greeted || (held.sure && held.arrival === arrival), rows, team }, now);
    setHeld(held);
  }
  const { look, arrived } = held;
  const in_place = placed(rows, look.order);
  return {
    all     : tree(page?.shares ?? null, in_place, team, look.submons),
    rows    : in_place,
    look, now, folds,
    running: page?.running ?? null,
    arrived,
    most    : now - held.hot < LINGERS ? held.most : [],
    let_go  : (group) => {
      const stays = (id: string) => arrived.some((t) => t.id === id) || (group !== null && (group.id === id || !inside(group, id)));
      rows_go((row) => !stays(row.id));
      setHeld((h) => ({ ...h, look: let_go(h.look, h.team, rows.filter((row) => !("at" in row) || stays(row.id)), now, stays) }));
    },
    opened: (group) => page !== null && setHeld((h) => ({ ...h, look: reordered(h.look, group, page.pc) })),
  };
}

export function works(group: Group): boolean {
  const { submons, commands } = going(group);
  return submons.length + commands.length > 0;
}

// rows: under a group never opened nor closed by hand; told: in its words alone
export function troubles_in(group: Group, { arrived, most: top, look, now, folds }: Seen): { rows: Trouble[]; told: Trouble[] } {
  const its = (all: Trouble[]) => all.filter((t) => inside(group, t.id));
  const rows = folds[group.id] === undefined ? its(arrived) : [];
  return { rows, told: its([...top, ...failed(look.submons, now)]).filter((t) => !rows.some((x) => x.id === t.id && x.$ === t.$)) };
}

export const has_more = ({ submons, commands }: Group): boolean => submons.length + commands.length > 0;

export const has_itself = (group: Group, { look }: Seen): boolean => group.rest !== null || look.own.includes(group.id);

// one that had failed as someone came has none while nothing is in it
export const has_line = (group: SubmonGroup, { arrived }: Seen): boolean => has_more(group) || !arrived.some((t) => t.$ === "failed" && t.id === group.id);

// the one command that a closed submon's line names and leads to
export const lone_in = (group: SubmonGroup): RunningRow | undefined => (group.submons.length === 0 && group.commands.length === 1 ? going(group).commands.at(0) : undefined);

const said_of = (group: SubmonGroup, seen: Seen): string[] => [String(group.row.limited), String(group.row.next), String(has_line(group, seen)), String(lone_in(group)?.id)];

// one that waits has no line of output yet
export const row_drawn = (row: Row): string => row.id + (row.waits === true ? " waits" : "");

export function drawn(group: Group, seen: Seen): string[] {
  return [group.id, String(has_more(group)), ...("row" in group ? said_of(group, seen) : []), ...(seen.folds[group.id] === "open" && has_more(group) ? drawn_in(group, seen) : troubles_in(group, seen).rows.map((t) => t.id))];
}

export function drawn_in(group: Group, seen: Seen): string[] {
  return [...group.submons.flatMap((s) => drawn(s, seen)), ...group.commands.map(row_drawn), String(has_itself(group, seen))];
}
