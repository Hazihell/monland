import type { MonRow, SubmonRow } from "../protocol/app.ts";
import type { EndedRow, Reading, RunningPage, RunningRow, Shares, Uses } from "../protocol/command.ts";
import { figures, n_of } from "./figures.ts";
import type { MonId, SubmonId } from "./ids.ts";
import { DAY } from "./time.ts";

// last: of an ended one, what it last printed while someone looked
export type Row = (RunningRow | EndedRow) & { last?: string };

type Submon = SubmonRow & { archived?: boolean };

type Team = Array<Pick<MonRow, "id" | "busy">>;

// uses: null where they can't be told; rest: what is left of them beside what is in it
type Of<Id> = { id: Id; uses: Uses | null; rest: Uses | null; submons: SubmonGroup[]; commands: Row[] };
export type MonGroup = Of<MonId> & { busy: boolean };
export type SubmonGroup = Of<SubmonId> & { row: Submon };
export type Group = MonGroup | SubmonGroup;

export type Tree = { mons: MonGroup[]; monland: Uses | null; others: Uses | null };

type What = keyof Uses;

// id: the command's or the submon's, or its mon's for its own program
type Most = { $: "most"; of: What; mon: MonId; id: string };
export type Trouble = Most | { $: "failed"; id: SubmonId; name: string; at: number };

// what the lists show; order: all of it and the commands, each in the place it got since someone came; own: the groups that had something left of their own
export type Look = { mons: MonId[]; submons: Submon[]; most: Trouble[]; own: string[]; order: string[] };

const SHOWN_IN: Uses = { cpu: 0.01, memory: 2 ** 30 / 10 };
const EACH = ["cpu", "memory"] as const;
const NONE: Uses = { cpu: 0, memory: 0 };

const FLOAT_ERROR = 1e-6;

// largest remainders first, so that the parts add up to the sum as both are shown
function rounded(sum: Uses, parts: Uses[]): Uses[] {
  const of = (what: keyof Uses) => {
    const exact = parts.map((part) => part[what] / SHOWN_IN[what]);
    const whole = exact.map((x) => Math.floor(x + FLOAT_ERROR));
    const left = Math.round(sum[what] / SHOWN_IN[what]) - total(whole);
    exact.map((x, i) => [x - whole[i], i]).sort((a, b) => b[0] - a[0]).slice(0, Math.max(0, left)).forEach(([, i]) => whole[i]++);
    return whole.map((n) => n * SHOWN_IN[what]);
  };
  const [cpu, memory] = [of("cpu"), of("memory")];
  return parts.map((_, i) => ({ cpu: cpu[i], memory: memory[i] }));
}

const total = (all: number[]) => all.reduce((a, b) => a + b, 0);

const added = (all: Uses[]): Uses => ({ cpu: total(all.map((x) => x.cpu)), memory: total(all.map((x) => x.memory)) });

const here = (row: Row): Uses | null => ("use" in row && row.device === "" ? row.use : null);

// a command is measured at another moment than who runs it, so it can come out above them
function capped(own: Uses, commands: Uses[]): Uses[] {
  const sum = added(commands);
  const fit = (what: keyof Uses) => (sum[what] > own[what] ? own[what] / sum[what] : 1);
  const [cpu, memory] = EACH.map(fit);
  return commands.map((use) => ({ cpu: use.cpu * cpu, memory: use.memory * memory }));
}

function sized<G extends Group>(group: G, uses: Uses): G {
  const { submons, commands, rest } = group;
  const parts = rounded(uses, [...submons.map((s) => s.uses ?? NONE), ...commands.map((row) => here(row) ?? NONE), rest ?? NONE]);
  return {
    ...group,
    uses,
    rest     : rest === null ? null : parts[parts.length - 1],
    submons  : submons.map((s, i) => (s.uses === null ? s : sized(s, parts[i]))),
    commands : commands.map((row, i) => (here(row) === null ? row : { ...row, use: parts[submons.length + i] })),
  };
}

const less = (use: Uses, by: Uses): Uses => ({ cpu: Math.max(0, use.cpu - by.cpu), memory: Math.max(0, use.memory - by.memory) });

function grouped<Id>(id: Id, own: Uses | undefined, commands: Row[], submons: SubmonGroup[]): Of<Id> {
  const theirs = submons.flatMap((s) => s.uses ?? []);
  const each = own === undefined ? [] : capped(own, commands.map((row) => here(row) ?? NONE));
  const rest = own === undefined ? null : less(own, added(each));
  return {
    id,
    uses     : own === undefined && theirs.length === 0 ? null : added([own ?? NONE, ...theirs]),
    rest,
    submons,
    commands : commands.map((row, i) => (here(row) === null ? row : { ...row, use: each.at(i) ?? null })),
  };
}

export function tree(shares: Shares | null, rows: Row[], team: Team, submons: Submon[]): Tree {
  const known = new Set<string>(submons.map((w) => w.id));
  const mons = team.map(({ id, busy }) => {
    const share = shares?.mons.find((x) => x.mon === id);
    const theirs = (share?.submons ?? []).filter((s) => known.has(s.submon));
    const mine = Map.groupBy(rows.filter((row) => row.mon === id), (row) => (row.submon !== undefined && known.has(row.submon) ? row.submon : id));
    const led = (lead: string): SubmonGroup[] => submons.filter((w) => w.mon === id && (known.has(w.lead) ? w.lead : "") === lead)
      .map((w) => ({ ...grouped(w.id, theirs.find((x) => x.submon === w.id), mine.get(w.id) ?? [], led(w.id)), row: w }));
    return { ...grouped(id, share && less(share, added(theirs)), mine.get(id) ?? [], led("")), busy };
  });
  if (shares === null) {
    return { mons, monland: null, others: null };
  }
  const gone = shares.mons.filter((x) => !team.some((m) => m.id === x.mon));
  const parts = rounded(shares, [...mons.map((m) => m.uses ?? NONE), shares.monland, added([shares.others, ...gone])]);
  return { mons: mons.map((m, i) => (m.uses === null ? m : sized(m, parts[i]))), monland: parts[mons.length], others: parts[mons.length + 1] };
}

const runs = (row: Row): row is RunningRow => !("at" in row);

export const submon_live = (w: Submon): boolean => w.status === "running" && w.archived !== true;

export const submon_troubled = (w: Submon, now: number): boolean => w.status === "failed" && w.archived !== true && now - (w.ended ?? now) < DAY;

export const led_by = (submons: SubmonRow[], w: SubmonRow): SubmonRow[] => submons.filter((x) => x.lead === w.id);

function stands(submons: SubmonRow[], w: SubmonRow, rows: Row[], now: number): boolean {
  return submon_live(w) || submon_troubled(w, now) || w.next !== null || rows.some((row) => runs(row) && row.submon === w.id) || led_by(submons, w).some((x) => stands(submons, x, rows, now));
}

const listed = ({ id, busy }: Team[number], { submons, most }: Look, rows: Row[], now: number): boolean => busy || rows.some((row) => row.mon === id) || submons.some((w) => w.mon === id && (submon_live(w) || submon_troubled(w, now))) || most.some((t) => t.$ === "most" && t.mon === id);

type Thing = { id: string; uses: Uses | null; started: number };

// what a command uses of another computer's memory is no share of this one's
const thing_of = (row: Row): Thing => ({ id: row.id, uses: !("use" in row) || row.use === null ? null : row.device === "" ? row.use : { cpu: row.use.cpu, memory: 0 }, started: row.since });

const things_in = (group: Pick<Group, "submons" | "commands">): Thing[] => [...group.submons.flatMap((s) => [{ id: s.id, uses: s.uses, started: s.row.started }, ...things_in(s)]), ...group.commands.map(thing_of)];

function heaviest_first(things: Thing[], { memory }: Reading): string[] {
  const share = ({ uses }: Thing) => (uses === null ? -1 : Math.max(uses.cpu, memory === null ? 0 : uses.memory / memory.total));
  return things.toSorted((a, b) => share(b) - share(a) || a.started - b.started).map((x) => x.id);
}

export function placed<T extends { id: string }>(all: T[], order: string[]): T[] {
  return all.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

const ids_of = ({ mons, submons }: Look, rows: Row[]) => new Set<string>([...mons, ...submons.map((w) => w.id), ...rows.map((row) => row.id)]);

export function looked(was: Look, team: Array<Team[number] & Pick<MonRow, "submons">>, rows: Row[], { shares, pc }: Pick<RunningPage, "shares" | "pc">, now: number): Look {
  const all = team.flatMap((m) => m.submons ?? []);
  const stay = was.submons.map((w) => all.find((x) => x.id === w.id) ?? { ...w, archived: true });
  const submons = [...stay, ...all.filter((w) => stands(all, w, rows, now) && !stay.some((x) => x.id === w.id))];
  const ids = team.map((m) => m.id);
  const now_drawn = tree(shares, rows, team, submons);
  const own = now_drawn.mons.flatMap((m) => [m, ...under(m)]).flatMap((group) => (group.rest === null || was.own.includes(group.id) ? [] : group.id));
  const its = { mons: was.mons, submons, most: most(now_drawn, pc), own: [...was.own, ...own], order: was.order };
  const mons = now_drawn.mons.filter((m) => was.mons.includes(m.id) || listed(m, its, rows, now));
  const here_now = ids_of({ ...its, mons: mons.map((m) => m.id) }, rows);
  const things = [...mons.map((m) => ({ id: m.id, uses: m.uses, started: 0 })), ...now_drawn.mons.flatMap(things_in), ...rows.filter((row) => !ids.includes(row.mon)).map(thing_of)];
  const order = [...was.order.filter((id) => here_now.has(id)), ...heaviest_first(things.filter(({ id }) => !was.order.includes(id)), pc)];
  return { ...its, order, mons: placed(mons, order).map((m) => m.id), submons: placed(submons, order) };
}

export function reordered(look: Look, group: Pick<Group, "submons" | "commands">, pc: Reading): Look {
  const its = heaviest_first(things_in(group), pc).filter((id) => look.order.includes(id));
  const order = [...look.order.filter((id) => !its.includes(id)), ...its];
  return { ...look, order, submons: placed(look.submons, order) };
}

export function let_go(look: Look, team: Team, rows: Row[], now: number, keep: (id: string) => boolean): Look {
  const { submons } = look;
  const left = { ...look, own: look.own.filter(keep), submons: submons.filter((w) => keep(w.id) || (w.archived !== true && stands(submons, w, rows, now))) };
  const mons = look.mons.filter((id) => keep(id) || team.some((m) => m.id === id && listed(m, left, rows, now)) || left.submons.some((w) => w.mon === id && keep(w.id)));
  const stays = ids_of({ ...left, mons }, rows);
  return { ...left, mons, order: look.order.filter((id) => stays.has(id)) };
}

const under = (group: Group): SubmonGroup[] => group.submons.flatMap((s) => [s, ...under(s)]);

export function going(group: Group): { submons: Submon[]; commands: RunningRow[] } {
  const all = under(group);
  return { submons: all.map((s) => s.row).filter(submon_live), commands: [...all.flatMap((s) => s.commands), ...group.commands].filter(runs) };
}

export function going_said({ submons, commands }: ReturnType<typeof going>): string {
  return [[submons, "submon"] as const, [commands, "command"] as const].flatMap(([all, what]) => (all.length === 0 ? [] : n_of(all.length, what))).join(", ");
}

export function going_and_waiting_said(all: ReturnType<typeof going>): string {
  const n = all.commands.filter((row) => row.waits === true).length;
  return going_said(all) + (n === 0 ? "" : ", " + n + (n === 1 ? " waits" : " wait") + " for room");
}

export function inside(group: Group, id: string): boolean {
  return under(group).some((s) => s.id === id || s.commands.some((row) => row.id === id)) || group.commands.some((row) => row.id === id) || (group.id === id && !("row" in group));
}

const heaviest = <T extends { uses: Uses | null }>(all: T[], of: What): T | undefined => all.toSorted((a, b) => (b.uses?.[of] ?? 0) - (a.uses?.[of] ?? 0)).at(0);

// the one thing in a group that uses the most: a submon, unless one thing in it is over half of what it uses
function heavy(group: Group, of: What): string {
  const own = "row" in group ? [] : [{ id: group.id, uses: group.rest, group: null }];
  const top = heaviest([...group.submons.map((s) => ({ id: s.id, uses: s.uses, group: s })), ...group.commands.map((row) => ({ id: row.id, uses: here(row), group: null })), ...own], of);
  if (top?.uses == null || ("row" in group && top.uses[of] * 2 <= (group.uses?.[of] ?? 0))) {
    return group.id;
  }
  return top.group === null ? top.id : heavy(top.group, of);
}

function most({ mons, monland, others }: Tree, pc: Reading): Trouble[] {
  const { temp, memory } = figures(pc);
  return ([["cpu", temp], ["memory", memory]] as const).flatMap(([of, figure]): Trouble[] => {
    const top = figure?.hot === true ? heaviest(mons, of) : undefined;
    return top?.uses == null || top.uses[of] === 0 || top.uses[of] < Math.max(monland?.[of] ?? 0, others?.[of] ?? 0) ? [] : [{ $: "most", of, mon: top.id, id: heavy(top, of) }];
  });
}

export function failed(submons: Submon[], now: number): Trouble[] {
  return submons.filter((w) => submon_troubled(w, now)).map((w) => ({ $: "failed" as const, id: w.id, name: w.name, at: w.ended ?? now })).sort((a, b) => b.at - a.at);
}

export function trouble_said(all: Trouble[]): string {
  const said = all.map((t) => (t.$ === "failed" ? t.name + " failed" : "Uses the most " + (t.of === "cpu" ? "CPU" : "memory")));
  return (said.at(0) ?? "") + (said.length > 1 ? " and " + (said.length - 1) + " more" : "");
}
