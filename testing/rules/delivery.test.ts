import { expect, test } from "bun:test";
import { delivery_read, delivery_relayed, delivery_text } from "../../lib/delivery.ts";

test("a wake names its sender in brackets: a tag and name, a timer's text on the next line", () => {
  expect(delivery_text("submon", "scout", "done: It is heron.")).toBe("[Submon scout] done: It is heron.");
  expect(delivery_text("timer", "t1", "Water the plants.")).toBe("[Timer t1]\nWater the plants.");
  expect(delivery_text("mon", "Ops", "Deployed.")).toBe("[Ops] Deployed.");
});

test("a wake read back gives its kind, sender and text, a submon's outcome off its text; a mon's has no kind", () => {
  expect(delivery_read("[Submon scout] failed: no model")).toEqual({ kind: "submon", who: "Submon scout", outcome: "failed", text: "no model" });
  expect(delivery_read("[Submon scout] says: halfway")).toEqual({ kind: "submon", who: "Submon scout", outcome: "says", text: "halfway" });
  expect(delivery_read("[Job j3] box: done: ok")).toEqual({ kind: "job", who: "Job j3", outcome: null, text: "box: done: ok" });
  expect(delivery_read("[Addon tides] High at 18:40.")).toEqual({ kind: "addon", who: "Addon tides", outcome: null, text: "High at 18:40." });
  expect(delivery_read("[Extension tides] High at 18:40.")).toEqual({ kind: "addon", who: "Extension tides", outcome: null, text: "High at 18:40." });
  expect(delivery_read("[scout]\ndone: Found it.")).toEqual({ kind: null, who: "scout", outcome: null, text: "done: Found it." });
  expect(delivery_read("no brackets")).toBeNull();
});

test("a job's wake relayed to another chat says whose job it is", () => {
  expect(delivery_relayed("[Job build] done: ok", "Ops")).toBe("[Job build] Ops's job, done: ok");
});
