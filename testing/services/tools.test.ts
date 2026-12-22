import "../home.ts";
import { expect, test } from "bun:test";
import { z } from "zod";
import { DIR } from "../home.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Search } from "../../features/search/search.ts";
import { tool_def, Tools } from "../../core/tools/tools.ts";
import { mon_id } from "../ids.ts";

const HUB = { note: () => {}, change: () => {}, off: () => [], task_index: () => 0, taken: () => false };

test("a tool's spec is its schema in JSON Schema, as the vendors were always given it: no safe-integer range, no record key type, no loose object's other fields, its least length after an array's items, no null for a field that takes it as none, and required even when empty", () => {
  const run = () => ({ text: "", fail: false });
  const tools = Tools.serve(HUB, [
    tool_def({ name: "a", info: "A.", input: z.looseObject({ paths: z.array(z.string()).min(1), n: z.int().describe("How many.").optional(), env: z.record(z.string(), z.string()).optional() }), who: ["mon"], run }),
    tool_def({ name: "b", info: "B.", input: z.object({ at: z.int().min(1).max(9).optional(), until: z.string().describe("A day.").nullable().optional(), from: z.int().nullable().optional(), tags: z.array(z.string()).nullable().optional() }), who: ["mon"], run }),
  ]);

  expect(JSON.stringify(Tools.listed(tools, mon_id("m")))).toBe(JSON.stringify([
    { name: "a", info: "A.", schema: { type: "object", properties: { paths: { type: "array", items: { type: "string" }, minItems: 1 }, n: { type: "integer", description: "How many." }, env: { type: "object", additionalProperties: { type: "string" } } }, required: ["paths"] } },
    { name: "b", info: "B.", schema: { type: "object", properties: { at: { type: "integer", minimum: 1, maximum: 9 }, until: { type: "string", description: "A day." }, from: { type: "integer" }, tags: { type: "array", items: { type: "string" } } }, required: [] } },
  ]));
});

test("a mon's tool called with a field of the wrong type fails saying which, before it runs", async () => {
  const tools = Tools.serve(HUB, Search.TOOLS);
  const mem = Memory.load(DIR + "/mons/m", () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
  tools.mons.set(mon_id("m"), { mem, note: () => {}, report: () => {}, timed: () => {}, ran: () => {}, manages: () => false });

  expect(await Tools.call(tools, mon_id("m"), { id: "c1", name: "date", args: { id: "last" } }, new AbortController().signal)).toEqual({ text: "date didn't run: its input doesn't match its schema.\n✖ Invalid input: expected number, received string\n  → at id", fail: true });
});
