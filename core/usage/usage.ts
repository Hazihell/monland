// What each mon and submon uses of the computer now: its units' processes,
// and the commands it had the device run, which carry whose they are in
// their environment (MON_MARK, SUBMON_MARK), or in that of what started them.
// Measured only when asked, between this look and the one before; a command
// that ended between two is known by what its device says it took.

import * as fs from "node:fs";
import * as path from "node:path";
import { DATA_DIR, MON_MARK, SUBMON_MARK } from "../../lib/env.ts";
import { get, parse, str, text_of } from "../../lib/json.ts";
import type { Use } from "../../protocol/addon.ts";
import type { Shares, Uses } from "../../protocol/command.ts";
import type { Spent } from "../../protocol/app.ts";
import { in_cgroup, PIDS, readings, unit_pids, type Unit } from "../service/service.ts";
import { cgroup_of, cgroup_pids, HZ, running_pids, spent, stat_read, status_memory, UNIT_MARK, type Reading, type Stat } from "../../lib/proc.ts";
import { memory } from "../../lib/computer.ts";

export type Worker = Omit<Use, "cpu" | "memory"> & { units: Unit[] };

type Id = Worker["mon"] | NonNullable<Worker["submon"]> | typeof MONLAND;

const MONLAND = "monland itself";

// adopts: the first process of a namespace of its own (a sandbox's, a test
// suite's), which waits for those in it whose parent ended before them
type Proc = Stat & { whose: Id | null; memory: number; adopts: boolean };

type Look = { at: number; ticks: number; rest: number; memory: number; units: Map<string, Reading>; procs: Map<number, Proc> };

const OWN = /(?:^|\/|\0)(?:monland|ops\/cli\.ts)(?:\.exe)?\0(?:serve|device|keep|within|hold)(?:\0|$)/;
const KEEPS = /\0keep\0([^\0]+)/;

const SHARED_MS = 1000;
const RECENT_MS = 10e3;
const APART_MS = 250;

// told: what the looks had told of a process that is gone, and of its
// descendants gone with it
type Gone = Map<number, { at: number; told: number }>;

type Ended = Spent & { start: number };

export type Meter = {
  // null: this computer has no /proc to tell it
  uses: () => Promise<Use[] | null>;
  shares: () => Promise<Shares | null>;
  spent: (its: Spent) => void;
};

export namespace Usage {

  export function meter(proc: string, workers: () => Worker[]): Meter {
    let was: Look | null = null;
    let since = 0;
    let ended: Ended[] = [];
    let gone: Gone = new Map();
    let last: { at: number; got: Promise<{ uses: Use[]; shares: Shares } | null> } | null = null;
    const measured = async () => {
      if (!fs.existsSync(path.join(proc, "stat"))) {
        return null;
      }
      if (was === null || performance.now() - was.at > RECENT_MS) {
        was = look(proc, workers());
        since = was.at;
        ended = [];
        gone = new Map();
        await Bun.sleep(APART_MS);
      }
      const [then, all] = [was, workers()];
      const now = was = look(proc, all);
      const spends = procs_spent(then.procs, now.procs);
      // a command's end may be told only after the look that missed it
      gone = new Map([...[...gone].filter(([, x]) => now.at - x.at < RECENT_MS), ...[...spends.gone].map(([pid, told]) => [pid, { at: now.at, told }] as const)]);
      const ends = ended_spent(ended, gone, since, all);
      ended = [];
      const uses = used(then, now, all, (id) => (spends.by.get(id) ?? 0) + (ends.get(id) ?? 0));
      return { uses, shares: shared(uses, then, now, spends.by.get(MONLAND) ?? 0) };
    };
    const got = () => {
      if (last === null || performance.now() - last.at >= SHARED_MS) {
        last = { at: performance.now(), got: measured() };
      }
      return last.got;
    };
    return {
      uses   : async () => (await got())?.uses ?? null,
      shares : async () => (await got())?.shares ?? null,
      spent  : (its) => {
        const at = performance.now();
        if (its.pids === PIDS && was !== null && at - was.at <= RECENT_MS) {
          ended.push({ ...its, start: at - its.ms });
        }
      },
    };
  }

}

function id_of({ mon, submon }: Worker): Id {
  return submon ?? mon;
}

function look(proc: string, workers: Worker[]): Look {
  // listed before the units' own, so one started meanwhile is in neither
  const pids = running_pids(proc);
  const units = workers.flatMap((w) => w.units);
  const counted = units.filter(in_cgroup);
  const in_units = new Set(counted.flatMap(unit_pids));
  const procs = new Map<number, Proc>();
  for (const pid of pids.filter((x) => !in_units.has(x))) {
    const stat = text(proc, pid, "stat");
    stat !== null && procs.set(pid, { ...stat_read(stat), whose: null, memory: 0, adopts: false });
  }
  const owner = owner_among(workers);
  const known = new Map<number, Id | null>();
  const marked = (pid: number) => {
    const environ = text(proc, pid, "environ") ?? "";
    return owner({ mon: value_of(environ, MON_MARK), submon: value_of(environ, SUBMON_MARK), unit: value_of(environ, UNIT_MARK) });
  };
  const in_a_container = (pid: number) => /^NSpid:\t\d+\t/m.test(text(proc, pid, "status") ?? "");
  const own = (pid: number) => OWN.test(text(proc, pid, "cmdline") ?? "") && !in_a_container(pid);
  // a mon's command may have started this very Monland again, which runs all the mons' work
  const here = (pid: number) => pid === process.pid || path.dirname(KEEPS.exec(text(proc, pid, "cmdline") ?? "")?.[1] ?? "") === path.join(DATA_DIR, "commands");
  // a copy of Monland marks what it runs too, with ids that may be of mons here
  const whose = (pid: number): Id | null => {
    const [its, before] = [procs.get(pid), known.get(pid)];
    if (its === undefined || before !== undefined) {
      return before ?? null;
    }
    const from = whose(its.parent);
    const theirs = from === MONLAND ? null : from;
    const got = here(pid) ? MONLAND : theirs ?? marked(pid) ?? from ?? (own(pid) ? MONLAND : null);
    known.set(pid, got);
    return got;
  };
  procs.forEach((its, pid) => {
    its.whose = whose(pid);
  });
  claim_left_in_units(proc, procs, owner);
  procs.forEach((its, pid) => {
    const status = its.whose === null ? "" : text(proc, pid, "status") ?? "";
    its.memory = status_memory(status);
    // its id in each namespace it is in, its own last
    its.adopts = /^NSpid:.*\t1$/m.test(status);
  });
  const { total, free } = memory(proc) ?? { total: 0, free: 0 };
  return { at: performance.now(), ...ticks(proc), memory: total - free, units: readings(counted), procs };
}

type Owner = (its: { mon?: string; submon?: string; unit?: string }) => Id | null;

function claim_left_in_units(proc: string, procs: Map<number, Proc>, owner: Owner): void {
  for (const [keeper, { whose }] of procs) {
    const dir = whose === MONLAND ? KEEPS.exec(text(proc, keeper, "cmdline") ?? "")?.[1] : undefined;
    if (dir === undefined) {
      continue;
    }
    const record = parse(text(dir, "command.json"));
    const id = owner({ mon: str(get(record, "mon")), submon: str(get(record, "submon")) });
    const cgroup = cgroup_of(text_of(get(record, "unit")), path.join(proc, String(keeper)));
    for (const pid of id === null || cgroup === null ? [] : cgroup_pids(cgroup)) {
      const its = procs.get(pid);
      if (its !== undefined && pid !== keeper) {
        its.whose = id;
      }
    }
  }
}

function owner_among(workers: Worker[]): Owner {
  const by = (of: (w: Worker) => string[]) => new Map(workers.flatMap((w) => of(w).map((value) => [value, id_of(w)] as const)));
  const mons = by((w) => (w.submon === undefined ? [w.mon] : []));
  const submons = by((w) => (w.submon === undefined ? [] : [w.submon]));
  const units = by((w) => w.units.map((u) => u.name));
  return ({ mon, submon, unit }) => submons.get(submon ?? "") ?? mons.get(mon ?? "") ?? units.get(unit ?? "") ?? null;
}

function value_of(environ: string, name: string): string | undefined {
  const all = "\0" + environ;
  const at = all.indexOf("\0" + name + "=");
  return at < 0 ? undefined : all.slice(at + name.length + 2).split("\0", 1)[0];
}

function used(then: Look, now: Look, workers: Worker[], commands: (id: Id) => number): Use[] {
  const whole = ((now.ticks - then.ticks) * 1e6) / HZ;
  return workers.flatMap(({ units, ...who }): Use[] => {
    const id = id_of({ units, ...who });
    const procs = [...now.procs.values()].filter((p) => p.whose === id);
    const its = units.map((u) => [then.units.get(u.name), now.units.get(u.name)] as const);
    const took = commands(id);
    if (took === 0 && procs.length === 0 && its.every(([, b]) => b === undefined)) {
      return [];
    }
    // a unit not read before may have run for long: it counts from now on
    const cpu = took + sum(its.map(([a, b]) => (a === undefined || b === undefined ? 0 : spent(a.cpu, b.cpu))));
    return [{ ...who, cpu: whole > 0 ? Math.min(1, cpu / whole) : 0, memory: sum(procs.map((p) => p.memory)) + sum(its.map(([, b]) => b?.memory ?? 0)) }];
  });
}

function shared(uses: Use[], then: Look, now: Look, monland: number): Shares {
  const ticks = now.ticks - then.ticks;
  const mons = Map.groupBy(uses, (use) => use.mon);
  const own = ticks > 0 ? monland / ((ticks * 1e6) / HZ) : 0;
  const known = sum(uses.map((use) => use.cpu)) + own;
  const cpu = Math.min(1, Math.max(known, ticks > 0 ? 1 - (now.rest - then.rest) / ticks : 0));
  const fit = known > cpu ? cpu / known : 1;
  const own_memory = sum([...now.procs.values()].map((p) => (p.whose === MONLAND ? p.memory : 0)));
  const known_memory = sum(uses.map((use) => use.memory)) + own_memory;
  const used_memory = Math.max(known_memory, now.memory);
  const total = (its: Use[]): Uses => ({ cpu: sum(its.map((use) => use.cpu)) * fit, memory: sum(its.map((use) => use.memory)) });
  return {
    cpu,
    memory  : used_memory,
    mons    : [...mons].map(([mon, its]) => ({ mon, ...total(its), submons: its.flatMap((use) => (use.submon === undefined ? [] : [{ submon: use.submon, ...total([use]) }])) })),
    monland : { cpu: own * fit, memory: own_memory },
    others  : { cpu: Math.max(0, cpu - known * fit), memory: used_memory - known_memory },
  };
}

// what each one's processes spent between two looks. One that ended meanwhile
// left its time, some of it told by the look before, to the parent that waited
// for it: only the rest is new. When its parent had ended too, that may be the
// first process of their namespace
function procs_spent(then: Map<number, Proc>, now: Map<number, Proc>): { by: Map<Id, number>; gone: Map<number, number> } {
  const same = (pid: number) => {
    const [a, b] = [then.get(pid), now.get(pid)];
    return a !== undefined && a.start === b?.start ? a : undefined;
  };
  const grew = (pid: number) => Math.max(0, (now.get(pid)?.reaped ?? 0) - (same(pid)?.reaped ?? 0));
  const told = new Map<number, number>();
  const orphans = new Map<number, number>();
  const gone = new Map<number, number>();
  const add = (to: Map<number, number>, pid: number, cpu: number) => to.set(pid, (to.get(pid) ?? 0) + cpu);
  for (const [pid, p] of then) {
    if (same(pid) === undefined) {
      let [first, heir] = [pid, p.parent];
      while (then.has(heir) && same(heir) === undefined) {
        [first, heir] = [heir, then.get(heir)?.parent ?? 0];
      }
      add(told, heir, p.cpu + p.reaped);
      add(gone, first, p.cpu + p.reaped);
      if (same(p.parent) === undefined || now.get(p.parent)?.state === "Z") {
        add(orphans, heir, p.cpu + p.reaped);
      }
    }
  }
  for (const [heir, its] of orphans) {
    const elsewhere = Math.min(its, (told.get(heir) ?? 0) - grew(heir));
    let first = heir;
    while (now.get(first)?.adopts === false) {
      first = now.get(first)?.parent ?? 0;
    }
    if (elsewhere > 0 && first !== heir) {
      add(told, first, elsewhere);
    }
  }
  const by = new Map<Id, number>();
  for (const [pid, p] of now) {
    if (p.whose !== null) {
      const was = same(pid);
      const own = Math.max(0, p.cpu - (was?.cpu ?? 0));
      const ended = Math.max(0, grew(pid) - (told.get(pid) ?? 0));
      by.set(p.whose, (by.get(p.whose) ?? 0) + own + ended);
    }
  }
  return { by, gone };
}

// what each one's ended commands took that no look had told. One no look saw
// that began before the first had ended before it too
function ended_spent(ended: Ended[], gone: Gone, since: number, workers: Worker[]): Map<Id, number> {
  const ids = new Set(workers.map(id_of));
  const out = new Map<Id, number>();
  for (const { pid, mon, submon, cpu, start } of ended) {
    const told = gone.get(pid)?.told;
    const id = submon !== undefined && ids.has(submon) ? submon : mon;
    if (ids.has(id) && (told !== undefined || start >= since)) {
      out.set(id, (out.get(id) ?? 0) + Math.max(0, cpu - (told ?? 0)));
    }
  }
  return out;
}

function ticks(proc: string): Pick<Look, "ticks" | "rest"> {
  // user nice system idle iowait irq softirq steal; a guest's are in user already
  const told = (text(proc, "stat") ?? "").split("\n", 1)[0].split(/\s+/).slice(1, 9).map(Number);
  return { ticks: sum(told), rest: told[3] + told[4] };
}

function text(proc: string, ...at: Array<string | number>): string | null {
  try {
    return fs.readFileSync(path.join(proc, ...at.map(String)), "utf8");
  } catch {
    return null;
  }
}

function sum(all: number[]): number {
  return all.reduce((a, b) => a + b, 0);
}
