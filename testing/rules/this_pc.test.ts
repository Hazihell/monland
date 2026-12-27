import { expect, test } from "bun:test";
import { cores_of, figures, on_for, size } from "../../addons/this-pc/words.ts";

const READING = { on: 0, threads: 12, cores: 6, temp: 63.4, cpu: 0.756, memory: { total: 1000, free: 540 }, disk: { total: 1100, used: 360, free: 640 } };

test("the numbers are whole degrees and percents: memory used is what can't be freed, and the disk's leaves out what is kept for the system", () => {
  expect(figures(READING)).toEqual({ temp: { n: 63, hot: false }, cpu: { n: 76, hot: false }, memory: { n: 46, hot: false }, disk: { n: 36, hot: false } });
});

test("a number is red from 85 °C, 90% of memory and 90% of disk, as it is shown, and the CPU's never", () => {
  const hot = (temp: number, used: number) => Object.values(figures({ ...READING, temp, cpu: 1, memory: { total: 1000, free: 1000 - used }, disk: { total: 1000, used, free: 1000 - used } })).map((x) => x?.hot);
  expect(hot(84.4, 894)).toEqual([false, false, false, false]);
  expect(hot(84.5, 895)).toEqual([true, false, true, true]);
});

test("a number the computer doesn't give is none, not 0, and a CPU at rest is 0", () => {
  expect(figures({ ...READING, temp: null, cpu: 0, memory: null, disk: null })).toEqual({ temp: null, cpu: { n: 0, hot: false }, memory: null, disk: null });
});

test("sizes read as free -h and df -h count them", () => {
  expect([6.7 * 2 ** 30, 99.96 * 2 ** 30, 437.4 * 2 ** 30, 1.8 * 2 ** 40].map(size)).toEqual(["6.7 GB", "100.0 GB", "437 GB", "1.8 TB"]);
});

test("the time on is told by its two largest parts", () => {
  expect([20, 60, 3600, 3 * 3600 + 5 * 60, 86400 + 12 * 3600 + 59 * 60, 172800].map(on_for)).toEqual(["On for less than a minute", "On for 1 minute", "On for 1 hour", "On for 3 hours and 5 minutes", "On for 1 day and 12 hours", "On for 2 days"]);
});

test("the processor is told by its cores and threads, by its cores alone when each runs one thread, and by its threads when its cores aren't known or can't be so many", () => {
  expect([[6, 12], [4, 4], [null, 12], [1, 2], [1, 1], [null, 1], [6, 2]].map(([cores, threads]) => cores_of({ cores, threads: threads ?? 0 }))).toEqual(["6 cores, 12 threads", "4 cores", "12 threads", "1 core, 2 threads", "1 core", "1 thread", "2 threads"]);
});
