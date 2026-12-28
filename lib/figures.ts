import type { Going, Reading, Shares } from "../protocol/command.ts";

type Figure = { n: number; hot: boolean };
type Figures = Record<"temp" | "cpu" | "memory" | "disk", Figure | null>;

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

export function uses({ cpu, memory }: Pick<Going, "cpu" | "memory">): string[] {
  const percent = Math.round(cpu * 100);
  return [(percent === 0 ? "<1" : percent) + "% CPU", memory < GB / 20 ? "<0.1 GB" : size(memory)];
}

export function lasted(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [big, small, unit, rest] = s >= DAY ? [Math.floor(s / DAY), Math.floor(s % DAY / HOUR), "d", "h"] : [Math.floor(s / HOUR), Math.floor(s % HOUR / MIN), "h", "min"];
  return s < MIN ? s + " s" : s < HOUR ? Math.floor(s / MIN) + " min" : big + " " + unit + (small === 0 ? "" : " " + small + " " + rest);
}

type Percents = { mons: Map<string, number>; monland: number; others: number };

// whole percents that add up to the CPU's own: those rounded down the most get
// the ones left
export function percents({ cpu, mons, monland, others }: Shares): Percents {
  const exact = [...mons.map((m) => m.cpu), monland, others].map((x) => x * 100);
  const whole = exact.map(Math.floor);
  const left = Math.round(cpu * 100) - whole.reduce((a, b) => a + b, 0);
  const up = exact.map((x, i) => [x - whole[i], i]).sort((a, b) => b[0] - a[0]).slice(0, Math.max(0, left));
  up.forEach(([, i]) => whole[i]++);
  const [own, rest] = whole.slice(-2);
  return { mons: new Map(mons.map((m, i) => [m.mon, whole[i]])), monland: own, others: rest };
}
