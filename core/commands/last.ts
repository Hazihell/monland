// It starts with every command, so it loads no zod, no env.ts and none of room.ts

import * as fs from "node:fs";
import * as path from "node:path";
import { err_code } from "../../lib/err.ts";
import { get, parse } from "../../lib/json.ts";
import { cgroup_dir, cgroup_reading, marked, procs_reading, spent, type Reading as Spending } from "../../lib/proc.ts";
import type { Used, When } from "../../protocol/command.ts";

const HEAVY = { cores: 1, ms: 30e3, memory: 2 * 2 ** 30 };

export const WHENS: When[] = ["now", "room", "alone"];

export type Whose = { mon: string; submon?: string };

type Took = Used & { ms: number };

export namespace Last {

  export function key_of(cwd: string, command: string): string {
    return Bun.hash(cwd + "\n" + command.trim()).toString(36);
  }

  export function forget(data: string, key: string): void {
    fs.rmSync(path.join(data, "room", "last", key), { force: true });
  }

  export function ended(data: string, key: string, dir: string): void {
    try {
      const at = path.join(data, "room", "last", key);
      fs.mkdirSync(path.dirname(at), { recursive: true, mode: 0o700 });
      fs.rmSync(at + ".new", { force: true });
      fs.symlinkSync(dir, at + ".new");
      fs.renameSync(at + ".new", at);
    } catch {}
  }

  export function of(data: string, key: string): Took | null {
    const end = json_of(path.join(data, "room", "last", key, "end.json"));
    const used = get(end, "used");
    const [since, at, its_cores, memory] = [get(end, "since"), get(end, "at"), get(used, "cores"), get(used, "memory")].map(number);
    return since === null || at === null || its_cores === null || memory === null ? null : { ms: at - since, cores: its_cores, memory };
  }

  // where it says that this caller was given the figures instead of a start
  export function told_file(data: string, key: string, { mon, submon }: Whose): string {
    return path.join(data, "room", "told", Bun.hash([key, mon, submon].join(" ")).toString(36));
  }

  export function chose(data: string, key: string, whose: Whose): void {
    fs.rmSync(told_file(data, key, whose), { force: true });
  }

  export function heavy(last: Took | null): last is Took {
    return last !== null && (last.memory >= HEAVY.memory || (last.cores >= HEAVY.cores && last.ms >= HEAVY.ms));
  }

}

export function metered(read: () => Spending | null): { look: () => void; used: (ms: number, at_least_us: number) => Used } {
  let [memory, cpu, was] = [0, 0, new Map<string, number>()];
  const look = () => {
    const now = read();
    if (now !== null) {
      cpu += spent(was, now.cpu);
      memory = Math.max(memory, now.memory);
      was = now.cpu;
    }
  };
  return { look, used: (ms, at_least_us) => ({ cores: Math.max(cpu, at_least_us) / 1000 / Math.max(1, ms), memory }) };
}

export function unit_spending(unit: string): () => Spending | null {
  const uid = process.getuid?.() ?? 0;
  const dir = cgroup_dir("/user.slice/user-" + uid + ".slice/user@" + uid + ".service/app.slice/" + unit + ".service");
  return () => (dir === null ? procs_reading(marked(unit)) : cgroup_reading(dir));
}

export function json_of(file: string): unknown {
  try {
    return parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err_code(err) !== "ENOENT") {
      throw err;
    }
    return null;
  }
}

export function number(x: unknown): number | null {
  return typeof x === "number" ? x : null;
}
