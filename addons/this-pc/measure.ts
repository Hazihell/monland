import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Use } from "../../protocol/addon.ts";

// in bytes, seconds, °C and a fraction of all cores; using: only when asked,
// null where the computer doesn't tell
export type Reading = {
  on: number;
  threads: number;
  cores: number | null;
  temp: number | null;
  cpu: number | null;
  memory: { total: number; free: number } | null;
  disk: { total: number; used: number; free: number } | null;
  using?: Use[] | null;
};

type Ticks = { busy: number; all: number };

const APART_MS = 250;
const RECENT_MS = 10e3;
const SENSORS = /^(k10temp|zenpower|coretemp|cpu\w*_thermal|soc_thermal)$/;

export function meter(root: string, on_disk: string): () => Promise<Reading> {
  let was: { at: number; ticks: Ticks } | null = null;
  const cores = physical_cores(root);
  return async () => {
    if (was === null || performance.now() - was.at > RECENT_MS) {
      was = { at: performance.now(), ticks: ticks(root) };
      await Bun.sleep(APART_MS);
    }
    const now = ticks(root);
    const [busy, all] = [now.busy - was.ticks.busy, now.all - was.ticks.all];
    was = { at: performance.now(), ticks: now };
    return { on: os.uptime(), threads: os.cpus().length, cores, temp: hottest_processor(root), cpu: all > 0 ? busy / all : null, memory: memory(root), disk: space(on_disk) };
  };
}

function text(...at: string[]): string | null {
  try {
    return fs.readFileSync(path.join(...at), "utf8");
  } catch {
    return null;
  }
}

function ticks(root: string): Ticks {
  const line = text(root, "proc/stat")?.split("\n")[0];
  if (line === undefined) {
    const times = os.cpus().map((cpu) => cpu.times);
    const all = sum(times.flatMap((t) => Object.values(t)));
    return { busy: all - sum(times.map((t) => t.idle)), all };
  }
  // user nice system idle iowait irq softirq steal; a guest's are in user already
  const told = line.split(/\s+/).slice(1, 9).map(Number);
  return { busy: sum(told) - told[3] - told[4], all: sum(told) };
}

function sum(all: number[]): number {
  return all.reduce((a, b) => a + b, 0);
}

// a core's id is its own only within its package, die and cluster
function physical_cores(root: string): number | null {
  const at = path.join(root, "sys/devices/system/cpu");
  const threads = fs.existsSync(at) ? fs.readdirSync(at).filter((name) => /^cpu\d+$/.test(name)) : [];
  const told = threads.map((name) => ["core_id", "physical_package_id", "die_id", "cluster_id"].map((id) => text(at, name, "topology", id)?.trim()));
  const cores = new Set(told.filter(([core]) => Number(core) >= 0).map((ids) => ids.join()));
  return cores.size === 0 ? null : cores.size;
}

function hottest_processor(root: string): number | null {
  const at = path.join(root, "sys/class/hwmon");
  const sensors = fs.existsSync(at) ? fs.readdirSync(at).filter((name) => SENSORS.test(text(at, name, "name")?.trim() ?? "")) : [];
  const told = sensors.map((name) => Number(text(at, name, "temp1_input") ?? 0) / 1000).filter((degrees) => degrees > 0);
  return told.length === 0 ? null : Math.max(...told);
}

function memory(root: string): Reading["memory"] {
  const told = text(root, "proc/meminfo");
  if (told === null) {
    // what macOS calls free leaves out what it can free
    return process.platform === "win32" ? { total: os.totalmem(), free: os.freemem() } : null;
  }
  const [total, free] = ["MemTotal", "MemAvailable"].map((name) => Number(new RegExp("^" + name + ": +(\\d+) kB$", "m").exec(told)?.[1] ?? 0) * 1024);
  return total > 0 && free > 0 ? { total, free } : null;
}

function space(on_disk: string): Reading["disk"] {
  try {
    const { bsize, blocks, bfree, bavail } = fs.statfsSync(on_disk);
    return blocks === 0 ? null : { total: blocks * bsize, used: (blocks - bfree) * bsize, free: bavail * bsize };
  } catch {
    return null;
  }
}
