import { useState } from "react";
import { failed, going, inside, let_go, type Group, type Look, looked, type Row, type SubmonGroup, type Tree, tree, type Trouble } from "../../lib/tree.ts";
import type { MonRow } from "../../protocol/app.ts";
import type { RunningPage, RunningRow } from "../../protocol/command.ts";
import { type Folds, useFolds } from "./folds.ts";
import { useMonland } from "./monland.ts";
import type { Runs } from "./running.ts";
import { useNow } from "./Submons.tsx";

// how long who uses the most is told after it is fine again: a figure around its limit would blink
const LINGERS = 30e3;

// sure: the team is the server's own, not a copy kept from before
type Held = { page: RunningPage | null; arrival: RunningPage | null; sure: boolean; rows: Row[]; team: MonRow[]; look: Look; arrived: Trouble[]; most: Trouble[]; hot: number };

const NOTHING: Look = { mons: [], submons: [], most: [], own: [] };
const FIRST: Held = { page: null, arrival: null, sure: false, rows: [], team: [], look: NOTHING, arrived: [], most: [], hot: 0 };

const ids = (team: MonRow[]) => team.map((m) => m.id);

function next(was: Held, page: RunningPage, its: Pick<Held, "arrival" | "sure" | "rows" | "team">, now: number): Held {
  const came = was.arrival !== its.arrival || !was.sure;
  const look = looked(came ? NOTHING : was.look, its.team, its.rows, page, now);
  return {
    ...its,
    page,
    look,
    arrived : came ? (its.arrival === null ? [] : [...look.most, ...failed(look.submons, now)]) : was.arrived,
    ...(look.most.length > 0 || came ? { most: look.most, hot: now } : { most: was.most, hot: was.hot }),
  };
}

export type Seen = { all: Tree; look: Look; rows: Row[]; running: RunningRow[] | null; now: number; folds: Folds; arrived: Trouble[]; most: Trouble[]; let_go: (group: Group | null) => void };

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
  return {
    all     : tree(page?.shares ?? null, rows, ids(team), look.submons),
    look, rows, now, folds,
    running: page?.running ?? null,
    arrived,
    most    : now - held.hot < LINGERS ? held.most : [],
    let_go  : (group) => {
      const stays = (id: string) => arrived.some((t) => t.id === id) || (group !== null && (group.id === id || !inside(group, id)));
      rows_go((row) => !stays(row.id));
      setHeld({ ...held, look: let_go(look, rows.filter((row) => !("at" in row) || stays(row.id)), now, stays) });
    },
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

export const has_itself = (group: Group, { look }: Seen): boolean => group.rest !== null || look.own.includes(group.id);

// one that had failed as someone came has none while nothing is in it
export const has_line = (group: SubmonGroup, { arrived }: Seen): boolean => group.submons.length + group.commands.length > 0 || !arrived.some((t) => t.$ === "failed" && t.id === group.id);

const said_of = (group: SubmonGroup, seen: Seen): string[] => [String(group.row.limited), String(group.row.next), String(has_line(group, seen))];

export function drawn(group: Group, seen: Seen): string[] {
  return [group.id, ...("row" in group ? said_of(group, seen) : []), ...(seen.folds[group.id] === "open" ? drawn_in(group, seen) : troubles_in(group, seen).rows.map((t) => t.id))];
}

export function drawn_in(group: Group, seen: Seen): string[] {
  return [...group.submons.flatMap((s) => drawn(s, seen)), ...group.commands.map((row) => row.id), String(has_itself(group, seen))];
}
