import { expect, test } from "bun:test";
import { figures, lasted, percents, size, uses } from "../../lib/figures.ts";
import { mon_id } from "../ids.ts";

const READING = { temp: 63.4, cpu: 0.756, memory: { total: 1000, free: 540 }, disk: { total: 1100, used: 360, free: 640 } };

test("the numbers are whole degrees and percents: memory used is what can't be freed, and the disk's leaves out what is kept for the system", () => {
  expect(figures(READING)).toEqual({ temp: { n: 63, hot: false }, cpu: { n: 76, hot: false }, memory: { n: 46, hot: false }, disk: { n: 36, hot: false } });
});

test("a number is red from 85 °C, 90% of memory and 90% of disk, as it is shown, and the CPU's never", () => {
  const hot = (temp: number, used: number) => Object.values(figures({ temp, cpu: 1, memory: { total: 1000, free: 1000 - used }, disk: { total: 1000, used, free: 1000 - used } })).map((x) => x?.hot);
  expect(hot(84.4, 894)).toEqual([false, false, false, false]);
  expect(hot(84.5, 895)).toEqual([true, false, true, true]);
});

test("a number the computer doesn't give is none, not 0, and a CPU at rest is 0", () => {
  expect(figures({ temp: null, cpu: 0, memory: null, disk: null })).toEqual({ temp: null, cpu: { n: 0, hot: false }, memory: null, disk: null });
});

test("sizes read as free -h and df -h count them", () => {
  expect([6.7 * 2 ** 30, 99.96 * 2 ** 30, 437.4 * 2 ** 30, 1.8 * 2 ** 40].map(size)).toEqual(["6.7 GB", "100.0 GB", "437 GB", "1.8 TB"]);
});

test("what one uses is a whole percent and its memory, and never 0% or 0.0 GB while it uses some", () => {
  expect([[0.41, 2.1], [0.004, 0.62], [1, 12], [0.03, 0.01]].map(([cpu, gb]) => uses({ cpu, memory: gb * 2 ** 30 }).join(" · "))).toEqual(["41% CPU · 2.1 GB", "<1% CPU · 0.6 GB", "100% CPU · 12.0 GB", "3% CPU · <0.1 GB"]);
});

test("a time is told by its two largest parts, seconds only in the first minute", () => {
  expect([2400, 59_999, 60_000, 9 * 60e3 + 50e3, 3 * 3600e3, 3 * 3600e3 + 5 * 60e3, 26 * 3600e3, 48 * 3600e3].map(lasted)).toEqual(["2 s", "59 s", "1 min", "9 min", "3 h", "3 h 5 min", "1 d 2 h", "2 d"]);
});

test("the parts of the bar add up to the CPU figure, however they round", () => {
  const all = percents({ cpu: 0.84, mons: [{ mon: mon_id("ki"), cpu: 0.616, memory: 1 }, { mon: mon_id("ola"), cpu: 0.114, memory: 1 }], monland: 0.054, others: 0.056 });
  expect([all.mons.get("ki"), all.mons.get("ola"), all.monland, all.others]).toEqual([62, 11, 5, 6]);
  const thirds = percents({ cpu: 1, mons: [{ mon: mon_id("a"), cpu: 1 / 3, memory: 1 }, { mon: mon_id("b"), cpu: 1 / 3, memory: 1 }], monland: 1 / 3, others: 0 });
  expect([thirds.mons.get("a"), thirds.mons.get("b"), thirds.monland, thirds.others]).toEqual([34, 33, 33, 0]);
});
