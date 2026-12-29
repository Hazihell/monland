// It starts with every command, so it loads no zod and no env.ts.

import { BOOT, spent, type Reading } from "../../lib/proc.ts";
import type { Used } from "../../protocol/command.ts";

export const SHOWN = 2000;
const EVERY = 5000;

type Meter = { start: () => void; seen: (memory: unknown) => void; tell: () => void; end: (ms: number, at_least_us?: number) => Used | undefined };

export function metered(read: () => Reading | null, tell: (most: number) => void): Meter {
  let [most, cpu, was] = [0, 0, new Map<string, number>()];
  const timers: Timer[] = [];
  const told = () => {
    if (most > 0) {
      tell(most);
    }
  };
  const seen = (memory: unknown) => {
    if (typeof memory === "number" && memory > most) {
      most = memory;
      told();
    }
  };
  const look = () => {
    // nothing is measured without /proc, and who to measure would cost a ps
    const now = BOOT === "" ? null : read();
    if (now === null) {
      return;
    }
    cpu += spent(was, now.cpu);
    was = now.cpu;
    seen(now.memory);
  };
  return {
    start : () => {
      timers.push(setTimeout(look, SHOWN), setInterval(look, EVERY));
    },
    seen,
    tell  : told,
    end   : (ms, at_least_us = 0) => {
      timers.forEach(clearTimeout);
      if (ms < SHOWN) {
        return undefined;
      }
      look();
      return most === 0 ? undefined : { cores: Math.max(cpu, at_least_us) / 1000 / ms, memory: most };
    },
  };
}
