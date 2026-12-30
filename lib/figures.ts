import type { Reading, Uses } from "../protocol/command.ts";

type Figure = { n: number; hot: boolean };
export type Figures = Record<"temp" | "cpu" | "memory" | "disk", Figure | null>;

const GB = 2 ** 30;
const MIN = 60;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function figures({ temp, cpu, memory, disk }: Reading): Figures {
  const of = (x: number | null, hot = Infinity) => (x === null ? null : { n: Math.round(x), hot: Math.round(x) >= hot });
  return {
    temp: of(temp, 85),
    cpu: of(cpu === null ? null : cpu * 100),
    memory: of(memory === null ? null : (1 - memory.free / memory.total) * 100, 90),
    disk: of(disk === null ? null : disk.used / (disk.used + disk.free) * 100, 90),
  };
}

export function size(bytes: number): string {
  const gb = bytes / GB;
  return gb >= 1000 ? (gb / 1024).toFixed(1) + " TB" : (gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)) + " GB";
}

export function n_of(n: number, what: string): string {
  return n.toLocaleString("en-US") + " " + what + (n === 1 ? "" : "s");
}

export function cpu_said(cpu: number): string {
  const percent = Math.round(cpu * 100);
  return (percent === 0 ? "<1" : percent) + "% CPU";
}

export function memory_said(memory: number): string {
  return memory < GB / 20 ? "<0.1 GB" : size(memory);
}

export function uses({ cpu, memory }: Uses): string[] {
  return [cpu_said(cpu), memory_said(memory)];
}

export function lasted_about(ms: number): string {
  return lasted(ms).split(" ").slice(0, 2).join(" ");
}

export function lasted(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [big, small, unit, rest] = s >= DAY ? [Math.floor(s / DAY), Math.floor(s % DAY / HOUR), "d", "h"] : [Math.floor(s / HOUR), Math.floor(s % HOUR / MIN), "h", "min"];
  return s < MIN ? s + " s" : s < HOUR ? Math.floor(s / MIN) + " min" : big + " " + unit + (small === 0 ? "" : " " + small + " " + rest);
}
