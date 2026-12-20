import { expect, test } from "bun:test";
import { wake_read, wake_relayed, wake_text } from "../../lib/wake.ts";

test("a wake names its sender in brackets: a tag and name, a timer's text on the next line", () => {
  expect(wake_text("subagent", "scout", "done: It is heron.")).toBe("[Subagent scout] done: It is heron.");
  expect(wake_text("timer", "t1", "Water the plants.")).toBe("[Timer t1]\nWater the plants.");
  expect(wake_text("agent", "Ops", "Deployed.")).toBe("[Ops] Deployed.");
});

test("a wake read back gives its kind, sender and text, a subagent's outcome off its text; an agent's has no kind", () => {
  expect(wake_read("[Subagent scout] failed: no model")).toEqual({ kind: "subagent", who: "Subagent scout", outcome: "failed", text: "no model" });
  expect(wake_read("[Subagent scout] says: halfway")).toEqual({ kind: "subagent", who: "Subagent scout", outcome: "says", text: "halfway" });
  expect(wake_read("[Job j3] box: done: ok")).toEqual({ kind: "job", who: "Job j3", outcome: null, text: "box: done: ok" });
  expect(wake_read("[scout]\ndone: Found it.")).toEqual({ kind: null, who: "scout", outcome: null, text: "done: Found it." });
  expect(wake_read("no brackets")).toBeNull();
});

test("a job's wake relayed to another chat says whose job it is", () => {
  expect(wake_relayed("[Job build] done: ok", "Ops")).toBe("[Job build] Ops's job, done: ok");
});
