// A keeper loads it, so it loads no zod and no env.ts

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { figures, lasted, size, uses } from "../../lib/figures.ts";
import { get, str, text_of } from "../../lib/json.ts";
import { AFTER_MONLAND_SLICE, cgroup_dir, cgroup_reading, group_reading, marked, process_name, process_runs, procs_reading, spent, type Reading as Spending } from "../../lib/proc.ts";
import type { Used, When } from "../../protocol/command.ts";
import { computer, memory } from "../../lib/computer.ts";
import { json_of, Last, number, WHENS, type Whose } from "./last.ts";

const LOOK = 1000;
const SHOWS = 10e3;
const APART = 250;

const UNKNOWN_OF_MEMORY = 0.25;

const TOLD = 10 * 60e3;
const HOLDS = 10 * 60e3;

type Place = { name: string; id: string; when: When; needs: number; keeper: string; started: number | null };

export type Turn = { come: Promise<boolean>; start: () => void; over: () => void };

export namespace Room {

  // holds: told once, when it kept the line for long; it throws where that can't be kept yet
  export function join(data: string, key: string, { id, when, needs, stays, ...whose }: Whose & { id: string; when: When; needs?: number; stays?: boolean }, { waits, holds }: { waits: () => void; holds: (text: string) => void }): Turn {
    const dir = path.join(data, "room", "line");
    const its: Place = { name: String(Date.now()).padStart(15, "0") + "-" + id, id, when, needs: needs ?? Last.of(data, key)?.memory ?? os.totalmem() * UNKNOWN_OF_MEMORY, keeper: process_name(process.pid), started: null };
    const file = path.join(dir, its.name);
    const put = () => {
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(dir, "." + its.name), JSON.stringify(its), { mode: 0o600 });
        fs.renameSync(path.join(dir, "." + its.name), file);
      } catch {
        // (on a full disk: the others would wait for its end)
        fs.rmSync(file, { force: true });
      }
    };
    const { promise, resolve } = Promise.withResolvers<null>();
    let left = false;
    const over = () => {
      left = true;
      resolve(null);
      fs.rmSync(file, { force: true });
    };
    const mark = (started: number | null) => {
      its.started = started;
      put();
    };
    const begun = () => {
      if (stays === true) {
        // it has no end for the line to wait for
        setTimeout(over, SHOWS);
      }
      resolve(null);
    };
    const start = () => {
      if (its.started === null && !left) {
        mark(Date.now());
        begun();
      }
    };
    const lacks = (): "turn" | "memory" | null => {
      const others = places(data).filter((p) => p.name !== its.name);
      return !is_next(its, others) ? "turn" : fits(its.needs, others) ? null : "memory";
    };
    const tell = async (): Promise<boolean> => {
      try {
        const now = await seen(data, key, whose);
        if (its.started === null && !left) {
          holds("first in line for " + lasted(HOLDS) + ", and the " + size(its.needs) + " of memory it needs isn't free, so it holds the line. Stop it (kill " + (process.platform === "win32" ? "" : "-INT ") + process.pid + "), or stop it and run it again with now as your choice if you judge that it fits.\n" + now);
        }
        return true;
      } catch {
        return false;
      }
    };
    const come = async (): Promise<boolean> => {
      let [short, told] = [false, false];
      for (let first = true; its.started === null && !left; first = false) {
        const lack = lacks();
        if (lack === null) {
          mark(Date.now());
          // of two that come in the same moment, one sees the other's mark
          lacks() === null ? begun() : mark(null);
        } else if (lack === "memory" && !short && fs.existsSync(file)) {
          fs.utimesSync(file, new Date(), new Date());
        }
        short = lack === "memory";
        if (short && !told && Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) >= HOLDS) {
          told = await tell();
        }
        if (first && its.started === null) {
          waits();
        }
        await Promise.race([promise, Bun.sleep(LOOK)]);
      }
      return its.started !== null;
    };
    put();
    return { come: come(), start, over };
  }

  export async function refused(data: string, key: string, last: Used, { id, ...whose }: Whose & { id: string }, again: string): Promise<string | null> {
    const told = Last.refusal_file(data, key, whose);
    const at = fs.statSync(told, { throwIfNoEntry: false })?.mtimeMs;
    const same = at !== undefined && fs.readFileSync(told, "utf8") === id;
    fs.rmSync(told, { force: true });
    if (at !== undefined && !same && Date.now() - at < TOLD) {
      return null;
    }
    const line = places(data);
    const others = line.some((p) => p.started === null || p.when === "alone");
    if (!others && fits(last.memory, line)) {
      return null;
    }
    fs.mkdirSync(path.dirname(told), { recursive: true, mode: 0o700 });
    fs.writeFileSync(told, id, { mode: 0o600 });
    return "Not started: it took much memory last time, and " + (others ? "another waits in line or runs alone" : "that isn't free") + " now.\n" + await seen(data, key, whose) + "\n" + again;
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
    const files = (name: string) => names(path.join(data, "room", name)).map((key) => path.join(data, "room", name, key));
    const old = (file: string) => Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > TOLD;
    [...files("last").filter((file) => !fs.existsSync(file)), ...files("told").filter(old)].forEach((file) => fs.rmSync(file, { force: true }));
  }

}

function names(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => !name.startsWith(".")) : [];
}

function cores(n: number): string {
  return n.toFixed(1) + " cores";
}

function places(data: string): Place[] {
  const dir = path.join(data, "room", "line");
  return names(dir).sort().flatMap((name) => {
    const x = json_of(path.join(dir, name));
    const keeper = text_of(get(x, "keeper"));
    if (x !== null && process_runs(keeper)) {
      return [{ name, id: text_of(get(x, "id")), needs: number(get(x, "needs")) ?? 0, when: WHENS.find((w) => w === get(x, "when")) ?? "room", keeper, started: number(get(x, "started")) }];
    }
    fs.rmSync(path.join(dir, name), { force: true });
    return [];
  });
}

function is_next(its: Place, line: Place[]): boolean {
  const started = line.filter((p) => p.started !== null);
  return !line.some((p) => p.started === null && p.name < its.name) && !(its.when === "alone" && started.length > 0) && !started.some((p) => p.when === "alone");
}

// (what one takes shows in the free memory only a while after its start)
function fits(needs: number, line: Place[]): boolean {
  const now = memory("/proc");
  const soon = line.reduce((n, p) => n + (p.started !== null && Date.now() - p.started < SHOWS ? p.needs : 0), 0);
  return now === null || now.free - soon >= needs;
}

function unit_reading(unit: string): () => Spending | null {
  const uid = process.getuid?.() ?? 0;
  const dir = cgroup_dir("/user.slice/user-" + uid + ".slice/user@" + uid + ".service/app.slice/" + AFTER_MONLAND_SLICE + "/" + unit + ".service");
  return () => (dir === null ? procs_reading(marked(unit)) : cgroup_reading(dir));
}

type Going = { id: string; name: string; who: string; mon: string; submon?: string; since: number; read: () => Spending | null };

function going(data: string): Going[] {
  return ["commands", "submon-commands"].flatMap((top) => {
    const at = path.join(data, top);
    return names(at).filter((name) => fs.existsSync(path.join(at, name, "sock"))).flatMap((name) => {
      const x = json_of(path.join(at, name, "command.json"));
      const [id, group] = [text_of(get(x, "id")), get(x, "group")];
      const own = group === undefined ? unit_reading(text_of(get(x, "unit"))) : () => group_reading(id, { root: text_of(get(group, "root")), cgroup: str(get(group, "cgroup")), mark: str(get(group, "mark")) });
      return x === null ? [] : [{ id, name: (str(get(x, "name")) ?? text_of(get(x, "command"))).split("\n")[0].slice(0, 80), who: text_of(get(x, "who"), "another mon's"), mon: text_of(get(x, "mon")), submon: str(get(x, "submon")), since: number(get(x, "since")) ?? Date.now(), read: own }];
    });
  }).sort((a, b) => a.since - b.since);
}
