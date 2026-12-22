import { expect, test } from "bun:test";
import { backoff, until } from "../../lib/wait.ts";

test("until asks at once, then again until it finds something", async () => {
  const answers = [null, false, "found", "later"] as const;
  let asked = 0;
  expect(await until(() => answers[asked++] ?? null, 1)).toBe("found");
  expect(asked).toBe(3);
});

test("until gives up once its time is over, having asked at its end", async () => {
  const from = Date.now();
  let last = 0;
  expect(await until(() => ((last = Date.now()), null), 1000, 60)).toBe(null);
  expect(last - from).toBeGreaterThanOrEqual(59);
  expect(last - from).toBeLessThan(900);
});

test("until asks once with no time left, or its signal aborted", async () => {
  let asked = 0;
  expect(await until(() => ++asked === 2, 1, -5)).toBe(null);
  expect(await until(() => ++asked === 3, 1, 1000, AbortSignal.abort())).toBe(null);
  expect(asked).toBe(2);
});

test("a try waits twice as long as the one before, up to the most", () => {
  expect([0, 1, 2, 5].map((n) => backoff(n, 30000))).toEqual([1000, 2000, 4000, 30000]);
});
