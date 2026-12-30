import * as fs from "node:fs";
import * as path from "node:path";

// a detached unit's own variable: its name (an addon's: its folder),
// which it and all it starts carry, as a systemd unit's processes are in its
// cgroup. Its name is the one holders already running were started with, so
// they're found again
export const UNIT_MARK = "MONLAND_HOLD";

export const COMMAND_MARK = "MONLAND_COMMAND";

export const CALL_MARK = "CODEX_TOOL_CALL_ID";

export const AFTER_MONLAND_SLICE = "app-monland.slice";

const PF_EXITING = 0x4;
const ANSWERS = 2000;

export const BOOT = read("/proc/sys/kernel/random/boot_id")?.trim() ?? "";

// the clock ticks per second /proc counts in (USER_HZ): 100 on x86 and ARM
export const HZ = 100;

// where cgroups are: cgroup v2's hierarchy, or on a host that still mounts
// v1, its unified one or systemd's own
const CGROUP_ROOTS = ["/sys/fs/cgroup", "/sys/fs/cgroup/unified", "/sys/fs/cgroup/systemd"];

function read(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function ps(...args: string[]): string[] {
  return Bun.spawnSync(["ps", ...args]).stdout.toString().split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

export function running_pids(proc = "/proc"): number[] {
  // a Mac and Windows have no /proc
  return fs.existsSync(proc) ? fs.readdirSync(proc).filter((d) => /^\d+$/.test(d)).map(Number) : [];
}

export type Stat = { state: string; parent: number; flags: number; start: string; cpu: number; reaped: number };

// a process' stat; cpu: its own CPU time in µs, reaped: that of its ended
// children, once it waited for them
export function stat_read(stat: string): Stat {
  // the fields after the name, which start with the 3rd
  const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const time = (at: number) => ((Number(f[at]) + Number(f[at + 1])) * 1e6) / HZ;
  return { state: f[0], parent: Number(f[1]), flags: Number(f[6]), start: f[19], cpu: time(11), reaped: time(13) };
}

// when a process that runs started, on Linux in ticks since which boot: with its
// id that names it alone, and from its first moment, unlike its mark (mark_of);
// null: none runs (a zombie doesn't, nor one that is exiting)
export function birth_of(pid: number): string | null {
  if (process.platform === "darwin") {
    return ps("-o", "lstart=", "-p", String(pid))[0] ?? null;
  }
  if (process.platform === "win32") {
    try {
      process.kill(pid, 0);
      return "runs";
    } catch {
      return null;
    }
  }
  const stat = read("/proc/" + pid + "/stat");
  const s = stat === null ? null : stat_read(stat);
  return s === null || s.state === "Z" || (s.flags & PF_EXITING) !== 0 ? null : s.start + " " + BOOT;
}

export function process_name(pid: number): string {
  return pid + " " + birth_of(pid);
}

export function process_runs(name: string): boolean {
  const pid = parseInt(name, 10);
  return birth_of(pid) !== null && process_name(pid) === name;
}

// the detached unit a process that runs is of (so not one that took the id
// of one since), told once its program is loaded; null: none
export function mark_of(pid: number, mark = UNIT_MARK): string | null {
  if (birth_of(pid) === null) {
    return null;
  }
  const own = read("/proc/" + pid + "/environ")?.split("\0").find((v) => v.startsWith(mark + "="));
  return own === undefined ? null : own.slice(mark.length + 1);
}

// Windows tells no process' environment
export function marked(name: string, mark = UNIT_MARK): number[] {
  if (process.platform === "win32") {
    return [];
  }
  if (process.platform === "darwin") {
    return ps("-wwE", "-U", String(process.getuid?.()), "-o", "pid=,command=").map((line) => line.split(/\s+/)).filter((words) => words.includes(mark + "=" + name)).map((words) => Number(words[0]));
  }
  return running_pids().filter((pid) => mark_of(pid, mark) === name);
}

// mark: the variable that names the command in its processes' environment
export type Group = { root: string; cgroup?: string; mark?: string };

export function group_pids(id: string, { root, cgroup, mark = COMMAND_MARK }: Group): number[] {
  if (cgroup !== undefined) {
    return cgroup_pids(cgroup);
  }
  return [...new Set([...marked(id, mark), ...(process_runs(root) ? trees([parseInt(root, 10)]) : [])])];
}

export function words_of(pid: number): string[] {
  return (read("/proc/" + pid + "/cmdline") ?? "").replace(/\0$/, "").split("\0").filter((word, i) => i > 0 || word !== "");
}

export function port_of(pids: number[]): number | undefined {
  const listening = new Map(["tcp", "tcp6"].flatMap((name) => (read("/proc/net/" + name) ?? "").split("\n").slice(1).flatMap((line) => {
    const f = line.trim().split(/\s+/);
    return f[3] === "0A" ? [["socket:[" + f[9] + "]", parseInt(f[1].split(":")[1], 16)] as const] : [];
  })));
  const ports = pids.flatMap((pid) => {
    try {
      return fs.readdirSync("/proc/" + pid + "/fd").flatMap((fd) => listening.get(fs.readlinkSync("/proc/" + pid + "/fd/" + fd)) ?? []);
    } catch {
      return [];
    }
  });
  return ports.length === 0 ? undefined : Math.min(...ports);
}

function parents(): Array<[number, number]> {
  if (process.platform === "darwin") {
    return ps("-axo", "pid=,ppid=").map((line) => line.split(/\s+/).map(Number) as [number, number]);
  }
  return running_pids().flatMap((pid): Array<[number, number]> => {
    const stat = read("/proc/" + pid + "/stat");
    const { state, parent } = stat === null ? { state: "Z", parent: 0 } : stat_read(stat);
    return state === "Z" ? [] : [[pid, parent]];
  });
}

function trees(roots: number[]): number[] {
  const under = Map.groupBy(parents(), ([, parent]) => parent);
  const all = new Set(roots);
  for (const pid of all) {
    under.get(pid)?.forEach(([child]) => all.add(child));
  }
  return [...all];
}

export function cgroup_make(name: string): string | null {
  const own = /^0::(.+)$/m.exec(read("/proc/self/cgroup") ?? "")?.[1];
  const dir = own === undefined ? null : cgroup_dir(own);
  if (dir === null) {
    return null;
  }
  try {
    fs.mkdirSync(path.join(dir, name));
    return path.join(dir, name);
  } catch {
    return null;
  }
}

export function cgroup_remove(dir: string): void {
  try {
    fs.rmdirSync(dir);
  } catch {}
}

function signal_all(pids: number[], signal: "SIGTERM" | "SIGKILL"): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {}
  }
}

// every process of the unit's but this one, signalled
export function sweep(name: string, signal: "SIGTERM" | "SIGKILL"): void {
  signal_all(marked(name).filter((pid) => pid !== process.pid), signal);
}

export function cgroup_dir(cgroup: string): string | null {
  return CGROUP_ROOTS.map((root) => path.join(root, cgroup)).find((dir) => fs.existsSync(dir)) ?? null;
}

export function cgroup_pids(dir: string): number[] {
  const own = (read(path.join(dir, "cgroup.procs")) ?? "").split("\n").filter((l) => l !== "").map(Number);
  let under: string[] = [];
  try {
    under = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
  } catch {}
  return [...own, ...under.flatMap(cgroup_pids)];
}

export function own_cgroup(name: string): string | null {
  const own = (read("/proc/self/cgroup") ?? "").split("\n").map((line) => line.split(":").slice(2).join(":")).find((cgroup) => path.basename(cgroup) === name + ".service");
  return own === undefined ? null : cgroup_dir(own);
}

export function unit_others(name: string): () => number[] {
  const dir = own_cgroup(name);
  return () => (dir === null ? marked(name) : cgroup_pids(dir)).filter((pid) => pid !== process.pid);
}

export async function end_all(others: () => number[], ms: number, cgroup: string | null = null): Promise<string[]> {
  const seen = new Set<string>();
  const end = Date.now() + ms;
  for (let wait = 20; ; wait = Math.min(320, 2 * wait)) {
    const pids = others();
    (cgroup === null && pids.length > 0 ? trees(pids) : pids).forEach((pid) => seen.add(process_name(pid)));
    const left = [...seen].filter(process_runs);
    if (left.length === 0 || Date.now() >= end) {
      return left;
    }
    cgroup !== null && cgroup_kill(cgroup);
    signal_all(left.map((name) => parseInt(name, 10)), "SIGKILL");
    await Bun.sleep(wait);
  }
}

// (only systemd tells. It ends all in a unit as the computer goes down, the one
// that asks too, if it comes before the trap)
export function going_down(): boolean {
  try {
    for (const end = Date.now() + ANSWERS; Date.now() < end;) {
      const got = Bun.spawnSync(["/bin/sh", "-c", "trap '' TERM HUP; exec systemctl is-system-running"], { timeout: end - Date.now(), killSignal: "SIGKILL" });
      if (got.signalCode === undefined) {
        return got.stdout.toString().trim() === "stopping";
      }
    }
  } catch {}
  return false;
}

export function cgroup_kill(dir: string): void {
  try {
    fs.writeFileSync(path.join(dir, "cgroup.kill"), "1");
  } catch {
    // a kernel before 5.14 has none
  }
}

// what a unit's processes hold and have spent: memory their own, in
// bytes (anonymous and shared, not the page cache, which the computer can
// drop); CPU time in µs, by counter: a systemd unit's cgroup counts all
// its processes ever had in one, a detached unit's each process that runs
// (by its pid and start) its own, as one that ends takes its time with it
export type Reading = { memory: number; cpu: Map<string, number> };

export function group_reading(id: string, group: Group): Reading | null {
  return group.cgroup === undefined ? procs_reading(group_pids(id, group)) : cgroup_reading(group.cgroup);
}

export function own_reading(name: string): () => Reading | null {
  const dir = own_cgroup(name);
  return () => (dir === null ? procs_reading(marked(name)) : cgroup_reading(dir));
}

// the CPU time spent between two readings' counters: what each grew, one
// new since counted whole (its process started since), one gone not at
// all (its process ended)
export function spent(then: Map<string, number>, now: Map<string, number>): number {
  return [...now].reduce((n, [k, us]) => n + Math.max(0, us - (then.get(k) ?? 0)), 0);
}

// a cgroup's: its CPU time from cpu.stat and its memory from memory.stat
// (v2); what cgroup v1 or a controller not on for it leaves out, its
// processes' (those in it and under it)
export function cgroup_reading(dir: string): Reading | null {
  const cpu = read(path.join(dir, "cpu.stat"));
  const memory = read(path.join(dir, "memory.stat"));
  const usec = cpu === null ? null : stat_field(cpu, "usage_usec");
  const procs = usec === null || memory === null ? procs_reading(cgroup_pids(dir)) : null;
  if (usec === null && procs?.cpu.size === 0) {
    return null;
  }
  return {
    memory : memory === null ? procs?.memory ?? 0 : (stat_field(memory, "anon") ?? 0) + (stat_field(memory, "shmem") ?? 0),
    cpu    : usec === null ? procs?.cpu ?? new Map<string, number>() : new Map([["", usec]]),
  };
}

// a "key value" line's value in a cgroup's stat file; null: none
function stat_field(text: string, key: string): number | null {
  const v = new RegExp("^" + key + " (\\d+)$", "m").exec(text)?.[1];
  return v === undefined ? null : Number(v);
}

// processes' memory (status' RssAnon and RssShmem, so memory two of them
// share counts in each) and CPU time (stat's utime and stime), each keyed
// by its pid and start time
export function procs_reading(list: number[]): Reading {
  const out: Reading = { memory: 0, cpu: new Map() };
  for (const pid of list) {
    const stat = read("/proc/" + pid + "/stat");
    const status = read("/proc/" + pid + "/status");
    if (stat === null || status === null) {
      continue;
    }
    const { start, cpu } = stat_read(stat);
    out.cpu.set(pid + "@" + start, cpu);
    out.memory += status_memory(status);
  }
  return out;
}

export function status_memory(status: string): number {
  return ["RssAnon", "RssShmem"].reduce((n, k) => n + Number(new RegExp("^" + k + ":\\s+(\\d+) kB", "m").exec(status)?.[1] ?? 0) * 1024, 0);
}
