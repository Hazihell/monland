import "../home.ts";
import { expect, test } from "bun:test";
import { DIR } from "../home.ts";
import { Memory } from "../../Memory.ts";
import { Search } from "../../Search.ts";
import { Tools } from "../../Tools.ts";

test("a mon's tool called with a field of the wrong type fails saying which, before it runs", async () => {
  const tools = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, taken: () => false }, Search.TOOLS);
  const mem = Memory.load(DIR + "/mons/m", () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
  tools.mons.set("m", { mem, note: () => {}, report: () => {}, timed: () => {}, ran: () => {}, manages: () => false });

  expect(await Tools.call(tools, "m", "date", { id: "last" }, new AbortController().signal, "c1")).toEqual({ text: "date didn't run: its input doesn't match its schema.\n✖ Invalid input: expected number, received string\n  → at id", fail: true });
});
