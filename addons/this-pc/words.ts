import type { Use } from "../../protocol/addon.ts";
import type { Reading } from "./measure.ts";

export type Figure = { n: number; hot: boolean };
export type Figures = Record<"temp" | "cpu" | "memory" | "disk", Figure | null>;

const GB = 2 ** 30;
const MOST = 3;

export function figures({ temp, cpu, memory, disk }: Reading): Figures {
  const of = (x: number | null, hot = Infinity) => (x === null ? null : { n: Math.round(x), hot: Math.round(x) >= hot });
  return {
    temp: of(temp, 85),
    cpu: of(cpu === null ? null : cpu * 100),
    memory: of(memory === null ? null : (1 - memory.free / memory.total) * 100, 90),
    disk: of(disk === null ? null : disk.used / (disk.used + disk.free) * 100, 90),
  };
}

export function top(using: Use[]): Use[] {
  return using.filter((x) => x.cpu > 0).sort((a, b) => b.cpu - a.cpu || b.memory - a.memory).slice(0, MOST);
}

export function uses({ cpu, memory }: Pick<Use, "cpu" | "memory">): string {
  const percent = Math.round(cpu * 100);
  return (percent === 0 ? "<1" : percent) + "% CPU · " + (memory < GB / 20 ? "<0.1 GB" : size(memory));
}

export function size(bytes: number): string {
  const gb = bytes / GB;
  return gb >= 1000 ? (gb / 1024).toFixed(1) + " TB" : (gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)) + " GB";
}

export function on_for(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24];
  const parts = days > 0 ? [some(days, "day"), some(hours, "hour")] : [some(hours, "hour"), some(minutes % 60, "minute")];
  return "On for " + (parts.filter((part) => part !== null).join(" and ") || "less than a minute");
}

export function cores_of({ cores, threads }: Pick<Reading, "cores" | "threads">): string {
  // a container may see all its host's cores, and few of its threads
  const known = cores !== null && cores <= threads ? cores : 0;
  return [some(known, "core"), known === threads ? null : some(threads, "thread")].filter((part) => part !== null).join(", ");
}

function some(n: number, what: string): string | null {
  return n === 0 ? null : n + " " + what + (n === 1 ? "" : "s");
}
