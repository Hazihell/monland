import { expect, test } from "bun:test";
import { Wire, type FromHold, type ToHold } from "../../protocol/hold.ts";

function to_hold(chunks: string[]): ToHold[] {
  const got: ToHold[] = [];
  const take = Wire.lines(Wire.to_hold, (msg) => got.push(msg));
  chunks.forEach(take);
  return got;
}

function from_hold(lines: object[]): FromHold[] {
  const got: FromHold[] = [];
  Wire.lines(Wire.from_hold, (msg) => got.push(msg))(lines.map((x) => JSON.stringify(x) + "\n").join(""));
  return got;
}

test("a message that arrives in pieces is read once it's whole", () => {
  expect(to_hold(["{\"$\":\"ack\",", "\"seq\":4}", "\n"])).toEqual([{ $: "ack", seq: 4 }]);
});

test("several messages in one piece are read in order", () => {
  expect(to_hold(["{\"$\":\"ack\",\"seq\":1}\n{\"$\":\"ack\",\"seq\":2}\n{\"$\":\"hel"])).toEqual([{ $: "ack", seq: 1 }, { $: "ack", seq: 2 }]);
});

test("a line that is no message this side knows is dropped", () => {
  expect(to_hold(["garbage\n[1,2]\n\"text\"\nnull\n{\"$\":\"ack\",\"seq\":\"3\"}\n{\"$\":\"ack\"}\n{\"$\":\"newer\"}\n{\"$\":\"say\",\"id\":\"m1\"}\n{\"$\":\"ack\",\"seq\":3}\n"])).toEqual([{ $: "ack", seq: 3 }]);
  expect(from_hold([
    { $: "call", id: "c1", tool: "shell" },
    { $: "ev", at: 1, ev: { k: "text", text: "a" } },
    { $: "live", ev: { $: "Entry", kind: "reply", text: "a" } },
    { $: "took", id: "c1" },
  ])).toEqual([{ $: "took", id: "c1" }]);
});

test("an event a holder tells that this side doesn't know comes without it, to be acked", () => {
  expect(from_hold([
    { $: "ev", seq: 5, at: 100, ev: { k: "newer", text: "a" } },
    { $: "ev", seq: 6, at: 200, ev: { k: "event", ev: { $: "Newer" } } },
    { $: "ev", seq: 7, at: 300, ev: { k: "text" } },
    { $: "ev", seq: 8, at: 400, ev: { k: "text", text: "b" } },
  ])).toEqual([
    { $: "ev", seq: 5, at: 100, ev: null },
    { $: "ev", seq: 6, at: 200, ev: null },
    { $: "ev", seq: 7, at: 300, ev: null },
    { $: "ev", seq: 8, at: 400, ev: { k: "text", text: "b" } },
  ]);
});

test("a log line with an event this side doesn't know is skipped", () => {
  expect(Wire.told(JSON.stringify({ seq: 1, at: 1, ev: { k: "newer" } }))).toBeNull();
  const newer_field = { seq: 2, at: 2, ev: { k: "end" as const, ok: true, text: "done", later: 1 } };
  expect(Wire.told(JSON.stringify(newer_field))).toEqual(newer_field);
});

test("a run's end with a way to stop this side doesn't know still ends it", () => {
  expect(Wire.told(JSON.stringify({ seq: 3, at: 3, ev: { k: "end", ok: false, text: "x", stop: "newer", vendor: "newer-api" } }))).toEqual({ seq: 3, at: 3, ev: { k: "end", ok: false, text: "x" } });
});

test("a call's end goes over the wire flat, and is read back as what stopped it", () => {
  const limit = { ok: false as const, text: "resets at 3 PM", failure: { $: "limit" as const, until: 900, limits: 2, vendor: "claude-sub" as const, extra: false } };
  const limit_flat = { ok: false, text: "resets at 3 PM", stop: "down" as const, off: true, until: 900, limits: 2, vendor: "claude-sub" as const, extra: false };
  expect(Wire.ended(limit)).toEqual(limit_flat);
  expect(Wire.end(limit_flat)).toEqual(limit);
  const signed_out = { ok: false as const, text: "signed out", failure: { $: "signed_out" as const, whose: { provider: "claude", account: "work" } } };
  const signed_out_flat = { ok: false, text: "signed out", signed_out: { provider: "claude", account: "work" } };
  expect(Wire.ended(signed_out)).toEqual(signed_out_flat);
  expect(Wire.end(signed_out_flat)).toEqual(signed_out);
  expect(Wire.end({ ok: false, text: "cut", stop: "lost" })).toEqual({ ok: false, text: "cut", failure: { $: "lost" } });
});

test("what a holder tells is numbered on from where its log left off, and kept till acked", () => {
  const box = Wire.outbox(7);
  Wire.push(box, { k: "text", text: "a" }, 100);
  Wire.push(box, { k: "text", text: "b" }, 200);
  Wire.push(box, { k: "turn", ok: true, text: "b" }, 300);
  Wire.ack(box, 9);
  expect(box).toEqual({ seq: 10, kept: [{ seq: 10, at: 300, ev: { k: "turn", ok: true, text: "b" } }] });
});

test("a text told is cut to 2000 characters", () => {
  expect(Wire.clip("x".repeat(2000))).toBe("x".repeat(2000));
  expect(Wire.clip("x".repeat(2001))).toBe("x".repeat(2000) + "…");
});
