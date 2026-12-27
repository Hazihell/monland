import * as fs from "node:fs";
import * as path from "node:path";

// a detached unit's own variable: its name (an addon's: its folder),
// which it and all it starts carry, as a systemd unit's processes are in its
// cgroup. Its name is the one holders already running were started with, so
// they're found again
export const UNIT_MARK = "MONLAND_HOLD";

const PF_EXITING = 0x4;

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
  return fs.readdirSync(proc).filter((d) => /^\d+$/.test(d)).map(Number);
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
// null: none runs (a zombie doesn't, nor one that is exiting). Windows tells
// no start, so there a process that took the id is taken for it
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

// the detached unit a process that runs is of (so not one that took the id
// of one since), told once its program is loaded; null: none
export function mark_of(pid: number): string | null {
  if (birth_of(pid) === null) {
    return null;
  }
  const own = read("/proc/" + pid + "/environ")?.split("\0").find((v) => v.startsWith(UNIT_MARK + "="));
  return own === undefined ? null : own.slice(UNIT_MARK.length + 1);
}

// Windows tells no process' environment
function marked(name: string): number[] {
  if (process.platform === "win32") {
    return [];
  }
  if (process.platform === "darwin") {
    const mark = UNIT_MARK + "=" + name;
    return ps("-wwE", "-U", String(process.getuid?.()), "-o", "pid=,command=").map((line) => line.split(/\s+/)).filter((words) => words.includes(mark)).map((words) => Number(words[0]));
  }
  return running_pids().filter((pid) => mark_of(pid) === name);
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

// where cgroup is, a path as the kernel and systemd tell it; null: nowhere
export function cgroup_dir(cgroup: string): string | null {
  return CGROUP_ROOTS.map((root) => path.join(root, cgroup)).find((dir) => fs.existsSync(dir)) ?? null;
}

// the processes in a cgroup and under it
export function cgroup_pids(dir: string): number[] {
  const own = (read(path.join(dir, "cgroup.procs")) ?? "").split("\n").filter((l) => l !== "").map(Number);
  let under: string[] = [];
  try {
    under = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
  } catch {}
  return [...own, ...under.flatMap(cgroup_pids)];
}

// for the main process of unit name: the others in it, by its cgroup under
// systemd, else by its mark
export function unit_others(name: string): () => number[] {
  const own = (read("/proc/self/cgroup") ?? "").split("\n").map((line) => line.split(":").slice(2).join(":")).find((cgroup) => path.basename(cgroup) === name + ".service");
  const dir = own === undefined ? null : cgroup_dir(own);
  return () => (dir === null ? marked(name) : cgroup_pids(dir)).filter((pid) => pid !== process.pid);
}

// kills them, and those they start meanwhile, till none is left or ms passed
export async function end_all(others: () => number[], ms: number): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const left = others();
    if (left.length === 0) {
      return;
    }
    signal_all(left, "SIGKILL");
    await Bun.sleep(20);
  }
}
