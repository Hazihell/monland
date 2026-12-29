import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { Limit, Reach } from "../../core/model/model.ts";
import type { Ask } from "../../protocol/model.ts";

beforeEach(() => void jest.useFakeTimers());

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const HOUR = 3600e3;
const ASK: Ask = { vendor: "claude-sub", model: "claude-haiku-7-1", name: "haiku-7.1", falls: [], effort: "low", speed: "slow", system: "", blocks: [], searches: 0, server: "" };

function host(answers: () => Promise<Response>): void {
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(answers, { preconnect: () => {} }));
}

// how often a call whose every reply is cut goes on, at most 100 times;
// each: what the service's host does from one cut to the next
async function goes_on(each: () => void): Promise<number> {
  const call = Limit.make(ASK, () => {}, new AbortController().signal);
  for (let n = 0; n < 100; n++) {
    each();
    void Reach.watch(call);
    const on = Reach.waited_out(call, true);
    let over = false;
    void on.finally(() => (over = true));
    while (!over) {
      await new Promise((ok) => setImmediate(ok));
      jest.advanceTimersByTime(HOUR);
    }
    if (!await on) {
      return n;
    }
  }
  return Infinity;
}

test("a call cut again and again by a service that can be reached goes on 3 times, though its check was still on its way at each cut", async () => {
  host(() => new Promise((ok) => setTimeout(() => ok(new Response(null)), 3e3)));
  expect(await goes_on(() => {})).toBe(3);
});

test("a call cut again and again by a connection that comes back each time goes on 13 times: 10 outages waited out, then as for a service in reach", async () => {
  let away = false;
  host(() => {
    const was = away;
    away = false;
    return was ? Promise.reject(new Error("no route")) : Promise.resolve(new Response(null));
  });
  expect(await goes_on(() => (away = true))).toBe(13);
});
