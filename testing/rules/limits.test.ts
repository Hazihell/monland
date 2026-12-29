import { expect, jest, test } from "bun:test";
import { ClaudeSub, Limit } from "../../core/model/model.ts";
import { again_said, limit_reset } from "../../lib/time.ts";

const NOW = Date.parse("2026-11-25T10:00:00Z");

function reset(headers: Record<string, string>): number | null {
  return limit_reset(new Response(null, { headers }), NOW);
}

test("a limit resets after the retry-after the vendor gives, in seconds or as a date", () => {
  expect(reset({ "retry-after": "30" })).toBe(NOW + 30e3);
  expect(reset({ "retry-after": "Wed, 25 Nov 2026 10:02:00 GMT" })).toBe(NOW + 120e3);
});

test("without a retry-after, it resets at the latest of the vendor's resets", () => {
  expect(reset({ "anthropic-ratelimit-unified-5h-reset": String(NOW / 1e3 + 600), "anthropic-ratelimit-unified-7d-reset": String(NOW / 1e3 + 3600) })).toBe(NOW + 3600e3);
  expect(reset({ "anthropic-ratelimit-requests-reset": "2026-11-25T10:01:00Z" })).toBe(NOW + 60e3);
  expect(reset({ "x-ratelimit-reset-requests": "6m0s", "x-ratelimit-reset-tokens": "20ms" })).toBe(NOW + 360e3);
});

test("retry-after comes before any other reset", () => {
  expect(reset({ "retry-after": "5", "anthropic-ratelimit-unified-reset": String(NOW / 1e3 + 600) })).toBe(NOW + 5e3);
});

test("a reset untold, past, or too far for a timer is none", () => {
  expect(reset({})).toBeNull();
  expect(reset({ "anthropic-ratelimit-unified-reset": String(NOW / 1e3 - 60) })).toBeNull();
  expect(reset({ "retry-after": String(30 * 86400) })).toBeNull();
  expect(limit_reset(null, NOW)).toBeNull();
});

test("a call waits for the reset it was told, else backs off doubling up to its pace", () => {
  expect(Limit.wait_for(NOW + 90e3, 1, 60e3, NOW)).toEqual({ ms: 90e3, known: true });
  expect(Limit.wait_for(null, 0, 60e3, NOW)).toEqual({ ms: 1e3, known: false });
  expect(Limit.wait_for(null, 3, 60e3, NOW)).toEqual({ ms: 8e3, known: false });
  expect(Limit.wait_for(null, 10, 60e3, NOW)).toEqual({ ms: 60e3, known: false });
  expect(Limit.wait_for(NOW - 1, 2, 60e3, NOW)).toEqual({ ms: 4e3, known: false });
});

test("after its first tries, a call never waits less than its back-off, even with a nearer reset told", () => {
  expect(Limit.wait_for(NOW + 1e3, 8, 60e3, NOW)).toEqual({ ms: 60e3, known: false });
});

// microtasks run till the waits woken have ended
async function settled(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
}

test("waits on an account's usage limit ask the service again every 5 minutes, one wait at a time, though nothing else runs", async () => {
  jest.useFakeTimers();
  const stop = new AbortController();
  try {
    const on = { vendor: "claude-sub" as const, account: "polled" };
    const ended: string[] = [];
    void Limit.wait(on, 3600e3, stop.signal).then(() => ended.push("first"));
    void Limit.wait(on, 3600e3, stop.signal).then(() => ended.push("second"));
    jest.advanceTimersByTime(299e3);
    await settled();
    expect(ended).toEqual([]);
    jest.advanceTimersByTime(1e3);
    await settled();
    expect(ended).toEqual(["first"]);
    jest.advanceTimersByTime(300e3);
    await settled();
    expect(ended).toEqual(["first", "second"]);
  } finally {
    stop.abort();
    jest.useRealTimers();
  }
});

test("a call within the plan ends the waits on its account's usage limit, and only those", async () => {
  const stop = new AbortController();
  const ended: string[] = [];
  void Limit.wait({ vendor: "claude-sub", account: "work" }, 3600e3, stop.signal).then(() => ended.push("work"));
  void Limit.wait({ vendor: "claude-sub", account: "personal" }, 3600e3, stop.signal).then(() => ended.push("personal"));
  void Limit.wait({ vendor: "claude-api", account: "work" }, 3600e3, stop.signal).then(() => ended.push("api"));
  Limit.lift(Limit.key({ vendor: "claude-sub", account: "work" }));
  await settled();
  expect(ended).toEqual(["work"]);
  Limit.lift(Limit.key({ vendor: "claude-sub" }));
  await settled();
  expect(ended).toEqual(["work", "personal"]);
  Limit.lift(Limit.key({ vendor: "claude-api", account: "other" }));
  await settled();
  expect(ended).toEqual(["work", "personal", "api"]);
  stop.abort();
});

test("calls within the plan end an account's waits at most once every 5 minutes", async () => {
  jest.useFakeTimers();
  const stop = new AbortController();
  try {
    const on = { vendor: "claude-sub" as const, account: "throttled" };
    const ended: string[] = [];
    void Limit.wait(on, 3600e3, stop.signal).then(() => ended.push("first"));
    Limit.lift(Limit.key(on));
    await settled();
    void Limit.wait(on, 3600e3, stop.signal).then(() => ended.push("second"));
    jest.advanceTimersByTime(299e3);
    Limit.lift(Limit.key(on));
    await settled();
    expect(ended).toEqual(["first"]);
    jest.advanceTimersByTime(1e3);
    Limit.lift(Limit.key(on));
    await settled();
    expect(ended).toEqual(["first", "second"]);
  } finally {
    stop.abort();
    jest.useRealTimers();
  }
});

test("a wait for extra usage to reset is neither ended by a call within the plan nor asks the service again, as asking would bill", async () => {
  jest.useFakeTimers();
  const stop = new AbortController();
  try {
    const on = { vendor: "claude-sub" as const, account: "billing" };
    const ended: string[] = [];
    void Limit.wait(on, 3600e3, stop.signal, { extra: true, probe: () => ended.push("probed") }).then(() => ended.push("wait"));
    Limit.lift(Limit.key(on));
    jest.advanceTimersByTime(600e3);
    await settled();
    expect(ended).toEqual([]);
  } finally {
    stop.abort();
    jest.useRealTimers();
  }
});

test("a call within the plan doesn't cut short a wait of less than a minute, the back-off the service asked for", async () => {
  const stop = new AbortController();
  const on = { vendor: "claude-sub" as const, account: "brief" };
  const ended: string[] = [];
  void Limit.wait(on, 30e3, stop.signal).then(() => ended.push("wait"));
  Limit.lift(Limit.key(on));
  await settled();
  expect(ended).toEqual([]);
  stop.abort();
});

test("a Claude turn cut on extra usage waits it out as extra usage; one the service refused, even while on extra usage, waits out a refusal", () => {
  expect(ClaudeSub.extra(false, true, { status: "allowed", isUsingOverage: true })).toBe(true);
  expect(ClaudeSub.extra(false, true, { status: "rejected", isUsingOverage: true })).toBe(false);
  expect(ClaudeSub.extra(true, true, { status: "allowed", isUsingOverage: true })).toBe(false);
  expect(ClaudeSub.extra(false, false, { status: "rejected" })).toBe(false);
});

test("a failed call says when it's asked again: a limit's reset by the clock here, 24 h, with its day when not today; else in how many minutes, 1 at least; one with no connection, once that's back", () => {
  const [today, later] = [new Date(2026, 10, 25, 9, 0).getTime(), new Date(2026, 10, 25, 17, 5).getTime()];
  expect(again_said({ why: "", until: later, limit: true }, today)).toBe("at 17:05");
  expect(again_said({ why: "", until: later + 864e5, limit: true }, today)).toMatch(/^at .*26.* 17:05$/);
  expect(again_said({ why: "", until: today + 61e3, limit: false }, today)).toBe("in 2 min");
  expect(again_said({ why: "", until: today, limit: false }, today)).toBe("in 1 min");
  expect(again_said({ why: "", until: null, limit: false }, today)).toBe("once it's back");
});
