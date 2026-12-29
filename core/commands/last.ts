// what a command took last time. It starts with every command, so it loads no
// zod, no env.ts and none of room.ts, which only heavy work needs

import * as fs from "node:fs";
import * as path from "node:path";
import { err_code } from "../../lib/err.ts";
import { get, parse } from "../../lib/json.ts";
import { cgroup_dir, cgroup_reading, marked, procs_reading, spent, type Reading as Spending } from "../../lib/proc.ts";
import type { Used, When } from "../../protocol/command.ts";

const HEAVY = { cores: 1, ms: 30e3, memory: 2 * 2 ** 30 };

export const WHENS: When[] = ["now", "room", "alone"];

type Took = Used & { ms: number };

// data: the folder of Monland's data, which the commands of mons and those of
// submons share
export namespace Last {

  export function key_of(cwd: string, command: string): string {
    return Bun.hash(cwd + "\n" + command.trim()).toString(36);
  }

  // dir: its command's folder; null: it was too quick to say anything of the
  // next one
  export function ended(data: string, key: string, dir: string | null): void {
    try {
      if (dir === null) {
        fs.rmSync(path.join(data, "room", "last", key), { force: true });
        return;
      }
      const at = path.join(folder(data, "last"), key);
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

  export function heavy(last: Took | null): last is Took {
    return last !== null && (last.memory >= HEAVY.memory || (last.cores >= HEAVY.cores && last.ms >= HEAVY.ms));
  }

}

// what a command took so far, by looks at it: what ended between two of them
// without a cgroup to count it is known only by at_least, in µs
export function metered(read: () => Spending | null): { look: () => void; used: (ms: number, at_least: number) => Used } {
  let [memory, cpu, was] = [0, 0, new Map<string, number>()];
  const look = () => {
    const now = read();
    if (now !== null) {
      cpu += spent(was, now.cpu);
      memory = Math.max(memory, now.memory);
      was = now.cpu;
    }
  };
  return { look, used: (ms, at_least) => ({ cores: Math.max(cpu, at_least) / 1000 / Math.max(1, ms), memory }) };
}

export function unit_spending(unit: string): () => Spending | null {
  const uid = process.getuid?.() ?? 0;
  const dir = cgroup_dir("/user.slice/user-" + uid + ".slice/user@" + uid + ".service/app.slice/" + unit + ".service");
  return () => (dir === null ? procs_reading(marked(unit)) : cgroup_reading(dir));
}

export function folder(data: string, name: "last" | "told"): string {
  const dir = path.join(data, "room", name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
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
