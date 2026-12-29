import "../home.ts";
import { expect, test } from "bun:test";
import { z } from "zod";
import { DIR } from "../home.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Search } from "../../features/search/search.ts";
import { tool_def, Tools } from "../../core/tools/tools.ts";
import type { DeviceName, LoginHash } from "../../lib/ids.ts";
import { Team } from "../../core/team/team.ts";
import { mon_id } from "../ids.ts";

Team.open();

const HUB = { note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false };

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

const SHELL = tool_def({ name: "shell", info: "", input: z.object({}), who: ["mon"], device: (_, { who }) => ({ device: "box" as DeviceName, request: { name: "shell", input: {}, cwd: who } }) });

// a mon's tools, and what it was told; link: a computer linked, given what
// it was asked of the mon's commands
function seat(name: string) {
  const tools = Tools.serve(HUB, [SHELL]);
  const mon = mon_id(name);
  const told: string[] = [];
  const mem = Memory.load(DIR + "/mons/" + name, () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
  tools.mons.set(mon, { mem, note: () => {}, report: (text) => told.push(text), timed: () => {}, ran: () => {}, manages: () => false });
  const link = (link_id: string, login: string) => {
    const asked: string[] = [];
    const send = (msg: { $?: string; id?: string }) => {
      if (msg.$ === "sent") {
        asked.push(msg.id ?? "");
      }
    };
    Tools.attach(tools, { link_id, host: "box", login: login as LoginHash }, { send, live: () => true, work: "", scratch: "", shell: "sh" }, new Set(["here" as LoginHash]));
    return asked;
  };
  const call = (id: string) => Tools.call(tools, mon, { id, name: "shell", args: {} }, new AbortController().signal);
  const leave = (link_id: string) => Tools.detach(tools, link_id, "box" as DeviceName, "went away");
  return { tools, told, link, call, leave };
}

test("a command whose device went away before it answered is asked about once that computer is back, not of another computer of its name; one that answered isn't", async () => {
  const { tools, link, call, leave } = seat("asks");
  expect(link("l1", "here")).toEqual([]);
  const answered = call("c1");
  Tools.done(tools, "box" as DeviceName, "c1", { text: "x", fail: false });
  expect(await answered).toEqual({ text: "x", fail: false });
  await new Promise((ok) => setImmediate(ok));
  const lost = call("c2");
  leave("l1");
  expect((await lost).text).toBe("The device box that ran this went away; a command that started there goes on, and its report follows once the device is back.");

  tools.devices.clear();
  expect([link("l2", "another"), link("l3", "here")]).toEqual([[], ["c2"]]);
});

test("a command a server that noted none may have sent isn't called not started when its turn is over; one never noted by a server that notes them is", async () => {
  const { tools } = seat("from-before");
  const asked = { name: "shell", args: {} };
  const before = Tools.adopt(tools, mon_id("from-before"), { ...asked, id: "c1" }, { as: "mon" });
  const since = Tools.adopt(tools, mon_id("from-before"), { ...asked, id: "c2", noted: true }, { as: "mon" });

  const jobs = ["c1", "c2"].map((id) => Tools.leave(tools, "box" as DeviceName, id));
  expect(jobs.map((job) => job !== null)).toEqual([true, false]);
  expect([await before, await since]).toEqual([{ text: "Its turn is over.", fail: true }, { text: "Stopped before it started.", fail: true }]);
});

test("a command sent to a device since signed out is told once as no more heard of, and no device is asked about it", () => {
  const { tools, told, link, call, leave } = seat("signed-out");
  link("l1", "here");
  void call("c1");
  leave("l1");
  tools.devices.clear();
  Tools.prune(tools, new Set(["here" as LoginHash]));
  expect(told).toEqual([]);

  Tools.prune(tools, new Set());
  Tools.prune(tools, new Set());
  expect(told.map((text) => text.replace(/j\d+/, "J"))).toEqual(["[Job J] box: no word on it: the device was signed out"]);
  expect(link("l2", "here")).toEqual([]);
});

test("a command the user stops before its device is back isn't sent to it once it is", async () => {
  const { tools } = seat("stopped");
  const asked = { id: "c1", name: "shell", args: {} };
  const out = Tools.adopt(tools, mon_id("stopped"), asked, { as: "mon" });
  Tools.stop_kept(tools, mon_id("stopped"), asked);
  const sent: unknown[] = [];
  const send = (msg: { $?: string; request?: { name: string } }) => sent.push([msg.$, msg.request?.name]);
  Tools.attach(tools, { link_id: "l1", host: "box", login: "here" as LoginHash }, { send, live: () => true, work: "", scratch: "", shell: "sh" }, new Set(["here" as LoginHash]));

  expect(sent).toContainEqual(["stop", undefined]);
  expect(sent).not.toContainEqual(["request", "shell"]);
  expect(await out).toEqual({ text: "Stopped.", fail: true });
});

test("a job told to stop while its device drops out isn't said to go on", () => {
  const { tools, told, link, leave } = seat("dropped");
  const box = "box" as DeviceName;
  link("l1", "here");
  Tools.running(tools, box, "l1", ["c1", "c2"].map((id) => ({ id: "j-" + id, request: id, mon: mon_id("dropped"), command: "make", since: 0 })));
  Tools.stop(tools, box, "c1", "owner");
  leave("l1");
  expect(told).toEqual(["[Job j-c2] box: no word on it: the device went away while it ran; a command that started there goes on, and its report follows once the device is back."]);
});
