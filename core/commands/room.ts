// the line for heavy work, and the figures a mon chooses by. A keeper loads it,
// so it loads no zod and no env.ts

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { figures, lasted, size, uses } from "../../lib/figures.ts";
import { get, str, text_of } from "../../lib/json.ts";
import { group_reading, process_name, process_runs, spent, type Reading as Spending } from "../../lib/proc.ts";
import type { Needs, Reading, Used, When } from "../../protocol/command.ts";
import { computer } from "../../lib/computer.ts";
import { folder, json_of, Last, number, unit_spending, WHENS } from "./last.ts";

const LOOK = 1000;
// one just started counts with what it needs till what it takes shows
const SHOWS = { cores: 1000, memory: 10e3 };
const APART = 250;

// more than this part of the computer no command waits for: its other programs
// may never leave it. Of the cores a small one, as commands share them: waiting
// for all it can use leaves some idle, and all the work together ends later
const MOST = { cores: 0.0625, memory: 0.5 };
const UNKNOWN = 0.25;
// what one that runs alone leaves to those not in the line
const ALONE = 0.5;

const TOLD = 10 * 60e3;

type Place = { name: string; id: string; when: When; needs: Needs; keeper: string; started: number | null };

type Whose = { mon: string; submon?: string };

export type Turn = { come: Promise<boolean>; start: () => void; over: () => void };

// data: the folder of Monland's data, which the commands of mons and those of
// submons share
export namespace Room {

  // come: true once its turn has; waits: called if that isn't at once
  export function join(data: string, key: string, { id, when, needs }: { id: string; when: When; needs?: Needs }, waits: () => void): Turn {
    const dir = path.join(data, "room", "line");
    const its: Place = { name: String(Date.now()).padStart(15, "0") + "-" + id, id, when, needs: needs ?? Last.of(data, key) ?? { cores: os.availableParallelism(), memory: os.totalmem() * UNKNOWN }, keeper: process_name(process.pid), started: null };
    // (on a full disk it starts as if no one else waited)
    const put = () => {
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(dir, "." + its.name), JSON.stringify(its), { mode: 0o600 });
        fs.renameSync(path.join(dir, "." + its.name), path.join(dir, its.name));
      } catch {}
    };
    const { promise, resolve } = Promise.withResolvers<null>();
    let left = false;
    const start = () => {
      if (its.started === null && !left) {
        its.started = Date.now();
        put();
      }
      resolve(null);
    };
    const reading = computer("/", data);
    const come = async (): Promise<boolean> => {
      for (let first = true; its.started === null && !left; first = false) {
        const now = await reading();
        const line = places(data);
        if (is_next(its, line) && fits(its, now, line)) {
          start();
        }
        if (first && its.started === null) {
          waits();
        }
        await Promise.race([promise, Bun.sleep(LOOK)]);
      }
      return !left;
    };
    put();
    return {
      come : come(),
      start,
      over : () => {
        left = true;
        resolve(null);
        fs.rmSync(path.join(dir, its.name), { force: true });
      },
    };
  }

  // the answer, once, to a caller that chose nothing for a command that was
  // heavy last time; null: it starts
  export async function refused(data: string, key: string, last: Used, whose: Whose, again: string): Promise<string | null> {
    const told = path.join(folder(data, "told"), Bun.hash([key, whose.mon, whose.submon].join(" ")).toString(36));
    const at = fs.statSync(told, { throwIfNoEntry: false })?.mtimeMs;
    fs.rmSync(told, { force: true });
    if (at !== undefined && Date.now() - at < TOLD) {
      return null;
    }
    const line = places(data);
    if (!line.some((p) => p.started === null || p.when === "alone") && fits({ when: "room", needs: last }, await computer("/", data)(), line)) {
      return null;
    }
    fs.writeFileSync(told, "", { mode: 0o600 });
    return "Not started: it was heavy last time, and there is no room for that now.\n" + await seen(data, key, whose) + "\n" + again;
  }

  export async function seen(data: string, key: string, whose: Whose): Promise<string> {
    const live = going(data);
    const [then, at] = [live.map(({ read }) => read()), performance.now()];
    const now = await computer("/", data)();
    await Bun.sleep(Math.max(0, APART - (performance.now() - at)));
    const us = (performance.now() - at) * 1000;
    const line = places(data);
    const waits = line.filter((p) => p.started === null).map((p) => p.id);
    const rows = live.flatMap(({ id, name, who, mon, submon, since, read }, i) => {
      const got = read();
      const use = got === null ? [] : [cores(spent(then[i]?.cpu ?? got.cpu, got.cpu) / us), uses({ cpu: 0, memory: got.memory })[1]];
      const owner = mon !== whose.mon || submon !== whose.submon ? who : "yours";
      const place = waits.indexOf(id);
      return place < 0 && (got === null || got.cpu.size === 0) ? [] : { place, text: "- " + name + " (" + [owner, ...(place < 0 ? [lasted(Date.now() - since), ...use] : [line.find((p) => p.id === id)?.when ?? "room", "waits " + lasted(Date.now() - since)])].join(", ") + ")" };
    });
    const runs = rows.filter((r) => r.place < 0);
    const queue = rows.filter((r) => r.place >= 0).sort((a, b) => a.place - b.place);
    const last = Last.of(data, key);
    const f = figures(now);
    return [
      [f.cpu === null ? null : "CPU " + f.cpu.n + "% of " + os.availableParallelism() + " cores", now.memory === null ? null : "memory " + size(now.memory.free) + " free of " + size(now.memory.total), f.temp === null ? null : f.temp.n + " °C"].filter((x) => x !== null).join(", "),
      runs.length === 0 ? "No command runs." : "Runs:\n" + runs.map((r) => r.text).join("\n"),
      ...(queue.length === 0 ? [] : ["Waits, first in line first:\n" + queue.map((r) => r.text).join("\n")]),
      last === null ? "No use of this command is known yet." : "This command last time: " + lasted(last.ms) + ", " + cores(last.cores) + ", " + uses({ cpu: 0, memory: last.memory })[1] + " at most.",
    ].join("\n");
  }

  export function tidy(data: string): void {
    const last = folder(data, "last");
    fs.readdirSync(last).filter((key) => !fs.existsSync(path.join(last, key))).forEach((key) => fs.rmSync(path.join(last, key), { force: true }));
    const told = folder(data, "told");
    fs.readdirSync(told).filter((key) => Date.now() - fs.statSync(path.join(told, key)).mtimeMs > TOLD).forEach((key) => fs.rmSync(path.join(told, key), { force: true }));
  }

}

function cores(n: number): string {
  return n.toFixed(1) + " cores";
}

// (one whose keeper was killed is gone from the line)
function places(data: string): Place[] {
  const dir = path.join(data, "room", "line");
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((name) => !name.startsWith(".")).sort().flatMap((name) => {
    const x = json_of(path.join(dir, name));
    const keeper = text_of(get(x, "keeper"));
    if (x !== null && process_runs(keeper)) {
      const [cores, memory] = ["cores", "memory"].map((what) => number(get(get(x, "needs"), what)) ?? 0);
      return [{ name, id: text_of(get(x, "id")), needs: { cores, memory }, when: WHENS.find((w) => w === get(x, "when")) ?? "room", keeper, started: number(get(x, "started")) }];
    }
    fs.rmSync(path.join(dir, name), { force: true });
    return [];
  });
}

function is_next(its: Place, line: Place[]): boolean {
  const started = line.filter((p) => p.started !== null);
  return !line.some((p) => p.started === null && p.name < its.name) && !(its.when === "alone" && started.length > 0) && !started.some((p) => p.when === "alone");
}

function fits({ when, needs }: Pick<Place, "when" | "needs">, { cpu, memory }: Reading, line: Place[]): boolean {
  const all = os.availableParallelism();
  const soon = (what: keyof Needs) => line.reduce((n, p) => n + (p.started !== null && Date.now() - p.started < SHOWS[what] ? p.needs[what] : 0), 0);
  const cores = when === "alone" ? all * ALONE : Math.min(needs.cores, all * MOST.cores);
  return (cpu === null || (1 - cpu) * all - soon("cores") >= cores)
    && (memory === null || memory.free - soon("memory") >= Math.min(needs.memory, memory.total * MOST.memory));
}

type Going = { id: string; name: string; who: string; mon: string; submon?: string; since: number; read: () => Spending | null };

function going(data: string): Going[] {
  return ["commands", "submon-commands"].flatMap((top) => {
    const at = path.join(data, top);
    return (fs.existsSync(at) ? fs.readdirSync(at) : []).filter((name) => !name.startsWith(".") && fs.existsSync(path.join(at, name, "sock"))).flatMap((name) => {
      const x = json_of(path.join(at, name, "command.json"));
      const [id, group] = [text_of(get(x, "id")), get(x, "group")];
      const own = group === undefined ? unit_spending(text_of(get(x, "unit"))) : () => group_reading(id, { root: text_of(get(group, "root")), cgroup: str(get(group, "cgroup")), mark: str(get(group, "mark")) });
      return x === null ? [] : [{ id, name: (str(get(x, "name")) ?? text_of(get(x, "command"))).split("\n")[0].slice(0, 80), who: text_of(get(x, "who"), "another mon's"), mon: text_of(get(x, "mon")), submon: str(get(x, "submon")), since: number(get(x, "since")) ?? Date.now(), read: own }];
    });
  }).sort((a, b) => a.since - b.since);
}
