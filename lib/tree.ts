import type { SubmonRow } from "../protocol/app.ts";
import type { EndedRow, RunningRow, Shares, Uses } from "../protocol/command.ts";
import type { MonId, SubmonId } from "./ids.ts";

type Row = RunningRow | EndedRow;

type Crew = Array<{ id: MonId; submons?: Array<Pick<SubmonRow, "id" | "lead">> }>;

// uses: null where they can't be told; rest: what is left of them beside what
// is in it, null for nothing
type Of<Id, R extends Row> = { id: Id; uses: Uses | null; rest: Uses | null; submons: Array<Of<SubmonId, R>>; commands: R[] };
export type Group<R extends Row = Row> = Of<MonId | SubmonId, R>;

export type Tree<R extends Row> = { mons: Array<Of<MonId, R>>; monland: Uses | null; others: Uses | null };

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

function sized<Id, R extends Row>(group: Of<Id, R>, uses: Uses): Of<Id, R> {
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

const none = (use: Uses) => EACH.every((what) => use[what] / SHOWN_IN[what] < FLOAT_ERROR);

const less = (use: Uses, by: Uses): Uses => ({ cpu: Math.max(0, use.cpu - by.cpu), memory: Math.max(0, use.memory - by.memory) });

function grouped<Id, R extends Row>(id: Id, own: Uses | undefined, commands: R[], submons: Array<Of<SubmonId, R>>): Of<Id, R> {
  const theirs = submons.flatMap((s) => s.uses ?? []);
  const each = own === undefined ? [] : capped(own, commands.map((row) => here(row) ?? NONE));
  const rest = own === undefined ? NONE : less(own, added(each));
  return {
    id,
    uses     : own === undefined && theirs.length === 0 ? null : added([own ?? NONE, ...theirs]),
    rest     : none(rest) ? null : rest,
    submons,
    commands : commands.map((row, i) => (here(row) === null ? row : { ...row, use: each.at(i) ?? null })),
  };
}

export function tree<R extends Row>(shares: Shares | null, rows: R[], team: Crew): Tree<R> {
  const mons = team.map(({ id, submons = [] }) => {
    const known = new Set<string>(submons.map((s) => s.id));
    const share = shares?.mons.find((x) => x.mon === id);
    const theirs = (share?.submons ?? []).filter((s) => known.has(s.submon));
    const mine = Map.groupBy(rows.filter((row) => row.mon === id), (row) => (row.submon !== undefined && known.has(row.submon) ? row.submon : id));
    const led = (lead: string): Array<Of<SubmonId, R>> => submons.filter((s) => (known.has(s.lead) ? s.lead : "") === lead).map((s) => grouped(s.id, theirs.find((x) => x.submon === s.id), mine.get(s.id) ?? [], led(s.id)));
    return grouped(id, share && less(share, added(theirs)), mine.get(id) ?? [], led(""));
  });
  if (shares === null) {
    return { mons, monland: null, others: null };
  }
  const gone = shares.mons.filter((x) => !team.some((m) => m.id === x.mon));
  const parts = rounded(shares, [...mons.map((m) => m.uses ?? NONE), shares.monland, added([shares.others, ...gone])]);
  return { mons: mons.map((m, i) => (m.uses === null ? m : sized(m, parts[i]))), monland: parts[mons.length], others: parts[mons.length + 1] };
}
