import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Memory } from "../../core/memory/memory.ts";
import { Models } from "../../core/model/model.ts";
import { Submon, Submons, SubmonTool } from "../../features/submons/submons.ts";
import { Tools } from "../../core/tools/tools.ts";
import { Disk } from "../../core/disk/disk.ts";
import type { SubmonId } from "../../lib/ids.ts";
import type { Ev } from "../../protocol/hold.ts";
import { mon_id, submon_id } from "../ids.ts";

const mine = Submon.add({ id: submon_id("0123abcd"), name: "mine", mon: mon_id("owner1"), repo: "/repo", base: "main", branch: "monland/mine", worktree: "/repo-mine", provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "0123abcd"), script: null, lead: null, report: "mon", ephemeral: false }, "the first message");

test("a mon's submon tool lists only its own submons", () => {
  expect(Submons.act(mon_id("owner1"), { action: "list" }, { as: "mon" }).text.split("\n")[0]).toBe("mine: running, branch monland/mine");
  expect(Submons.act(mon_id("other1"), { action: "list" }, { as: "mon" }).text.split("\n")[0]).toBe("You have no submons.");
});

test("another mon can't read, send to, stop or archive a submon", () => {
  for (const action of ["read", "send", "stop", "archive"] as const) {
    expect([action, Submons.act(mon_id("other1"), { action, name: "mine", text: "hello", request: "r-1" }, { as: "mon" })]).toEqual([action, { text: "You have no submon \"mine\". Yours: none.", fail: true }]);
  }
  expect(Submon.get(mine.id)).toMatchObject({ status: "running", archived: false });
  expect(Submon.says(mine.id)).toEqual([]);
});

test("a message sent with the submon tool needs a request, so a retry sends it once", () => {
  expect(Submons.act(mon_id("owner1"), { action: "send", name: "mine", text: "hello" }, { as: "mon" })).toEqual({ text: "send needs a request: an id of your own for this message (any new text); on a retry, the same one, so it's sent once.", fail: true });
});

test("the submon tool a mon is given says send needs a request", () => {
  const tools = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [SubmonTool.TOOL]);
  const submon = Tools.listed(tools, mon_id("owner1")).find((t) => t.name === "submon");
  expect(submon?.schema).toHaveProperty("properties.request.description", "send needs a request: an id of your own for this message (any new text); on a retry, the same one, so it's sent once.");
});

test("a submon's read shows the usage limit its run waits out", () => {
  fs.mkdirSync(mine.dir, { recursive: true });
  fs.writeFileSync(path.join(mine.dir, "log.jsonl"), JSON.stringify({ seq: 1, at: 1, ev: { k: "limit", until: Date.now() + 3600e3 } }) + "\n");
  expect(Submons.act(mon_id("owner1"), { action: "read", name: "mine" }, { as: "mon" }).text).toMatch(/\n1 limit: waits for a usage limit, till .*\d\d:\d\d$/);
});

// a submon on a ChatGPT plan, its log as given, as the app lists it
function listed(name: string, log: Ev[], model = "gpt-9-lyra"): ReturnType<typeof Submons.row> {
  const id = submon_id(name);
  const s = Submon.add({ id, name: "s-" + id, mon: mon_id("owner2"), repo: null, base: null, branch: null, worktree: "/scratch/owner2/submons/s-" + id, provider: "openai", account: "chatgpt", model, effort: "high", memory: false, write: true, dir: path.join(DIR, "submons", id), script: null, lead: null, report: "mon", ephemeral: false }, "tally the herons");
  fs.mkdirSync(s.dir, { recursive: true });
  fs.writeFileSync(path.join(s.dir, "log.jsonl"), log.map((ev, k) => JSON.stringify({ seq: k + 1, at: Date.now() + k, ev }) + "\n").join(""));
  return Submons.row(s);
}

test("one waiting out a usage limit lists as waiting on it, with its reset, and how full its context was at its latest request, in the window its model last ran in", () => {
  Models.learn("openai-sub", "gpt-9-lyra", 258400);
  expect(listed("89abcd01", [{ k: "used", tokens: 68000 }, { k: "text", text: "Counting." }, { k: "limit", until: 1795620000000 }])).toMatchObject({
    task: "tally the herons", model: "gpt-9-lyra", effort: "high", status: "running", limited: "limit", until: 1795620000000, meter: { tokens: 68000, window: 258400 },
  });
});

test("one whose provider told the window it measures its context against lists how full it is in that window, its own model's or not", () => {
  expect(listed("89abcd03", [{ k: "used", tokens: 50000, window: 350000 }, { k: "text", text: "Counting." }, { k: "used", tokens: 68000 }]).meter).toEqual({ tokens: 68000, window: 350000 });
});

test("one lists no meter while neither its provider nor its model's vendor or runs told a window", () => {
  expect(listed("89abcd06", [{ k: "used", tokens: 310000 }], "gpt-9-altair").meter).toBeNull();
  Models.learn("openai-sub", "gpt-9-altair", 1000000);
  expect(Submons.row(Submon.get(submon_id("89abcd06")) as Submon).meter).toEqual({ tokens: 310000, window: 1000000 });
});

test("one that went on after a usage limit no longer lists as waiting on it", () => {
  expect(listed("89abcd02", [{ k: "limit", until: 1795620000000 }, { k: "text", text: "Going on." }])).toMatchObject({ status: "running", limited: null, until: null, meter: null, last: "Going on." });
});

test("one lists its latest line as a tool call's while that is its latest, and as words when the call has a title or once it says something", () => {
  const call: Ev = { k: "tool", id: "t1", name: "Bash", input: JSON.stringify({ command: "npm test" }) };
  expect(listed("89abcd04", [{ k: "text", text: "Testing." }, call])).toMatchObject({ last: "Bash npm test", tool: true });
  expect(listed("89abce01", [{ ...call, name: "mcp__monland__shell", input: JSON.stringify({ command: "cd ~/reeds && npm test" }) }])).toMatchObject({ last: "shell npm test", tool: true });
  expect(listed("89abce02", [{ ...call, name: "mcp__monland__shell", input: JSON.stringify({ name: "Run the tests", command: "cd ~/reeds && npm test" }) }])).toMatchObject({ last: "Run the tests", tool: false });
  expect(listed("89abcd05", [call, { k: "text", text: "Tested." }])).toMatchObject({ last: "Tested.", tool: false });
});

test("a mon's submon tool lists each lead's submons under it, and a lead's lists and reaches only its own submons", async () => {
  const add = (id: string, name: string, lead: SubmonId | null) => Submon.add({ id: submon_id(id), name, mon: mon_id("owner3"), repo: null, base: null, branch: null, worktree: "/scratch/owner3/submons/" + name, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", id), script: null, lead, report: "mon", ephemeral: false }, "the task of " + name);
  const lead = add("3a000001", "lead", null);
  add("3a000002", "sub", lead.id);
  add("3a000003", "loner", null);

  const rows = Submons.act(mon_id("owner3"), { action: "list" }, { as: "mon" }).text.split("\n").slice(0, 3);
  expect(rows.toSorted()).toEqual(["  sub (lead's submon): running", "lead: running", "loner: running"]);
  expect(rows[rows.indexOf("lead: running") + 1]).toBe("  sub (lead's submon): running");
  expect(Submons.act(mon_id("owner3"), { action: "list" }, { as: "submon", id: lead.id }).text.split("\n")[0]).toBe("sub: running");
  expect(Submons.act(mon_id("owner3"), { action: "stop", name: "loner" }, { as: "submon", id: lead.id })).toEqual({ text: "You have no submon \"loner\". Yours: sub.", fail: true });
  const tools = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [SubmonTool.LEAD_TOOL]);
  tools.mons.set(mon_id("owner3"), { mem: Memory.load(DIR + "/mons/owner3", () => ({ system: "", own: "", searches: 0, server: "" }), () => {}), note: () => {}, report: () => {}, timed: () => {}, ran: () => {}, manages: () => false });
  expect(await Tools.call(tools, mon_id("owner3"), { id: "c1", name: "submon", args: { action: "setup", repo: "/repo" } }, new AbortController().signal, { as: "submon", id: lead.id })).toEqual({ text: "submon didn't run: its input doesn't match its schema.\n✖ Invalid option: expected one of \"start\"|\"send\"|\"read\"|\"stop\"|\"list\"|\"archive\"\n  → at action", fail: true });
});

test("stopping a failed submon stops it", () => {
  const s = Submon.add({ id: submon_id("4b000001"), name: "broke", mon: mon_id("owner4"), repo: null, base: null, branch: null, worktree: "/scratch/owner4/submons/broke", provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "4b000001"), script: null, lead: null, report: "mon", ephemeral: false }, "a task that fails");
  Submon.move(s.id, "failed", "it broke", null, () => false);
  expect(Submons.act(mon_id("owner4"), { action: "stop", name: "broke" }, { as: "mon" }).text).toStartWith("Stopped broke. Its folder stays");
  expect(Submon.get(s.id)?.status).toBe("stopped");
});

test("a finished submon is new till whoever started it is told it's done, and one that tells no one never is", () => {
  const add = (id: string, report: "mon" | "none") => Submon.add({ id: submon_id(id), name: "s-" + id, mon: mon_id("owner5"), repo: null, base: null, branch: null, worktree: "/scratch/owner5/submons/s-" + id, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", id), script: null, lead: null, report, ephemeral: false }, "a task");
  const end = (id: SubmonId) => Submon.apply(id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false);
  const untold = (id: string) => Submons.row(Submon.get(id) as Submon).untold;
  const told = add("5c000001", "mon");
  const quiet = add("5c000002", "none");

  const wakes = end(told.id).flatMap((f) => (f.do === "deliver" ? [f.delivery.id] : []));
  end(quiet.id);
  expect([untold(told.id), untold(quiet.id)]).toEqual([true, false]);
  wakes.forEach(Submon.sent);
  expect(untold(told.id)).toBe(false);
});

test("a submon whose latest run a later version left in a status this one doesn't know is listed by its own status", () => {
  const s = Submon.add({ ...mine, id: submon_id("0123abce"), name: "later", mon: mon_id("owner5"), dir: path.join(DIR, "submons", "0123abce") }, "the task");
  Disk.open().query("update submon_runs set status = 'paused' where submon = ?").run(s.id);
  expect(Submons.act(mon_id("owner5"), { action: "list" }, { as: "mon" }).text.split("\n")[0]).toBe("later: running, branch monland/mine");
});

test("a lead isn't archived while this version can't read the record of a submon under it, and its stop names that submon", () => {
  const lead = Submon.add({ ...mine, id: submon_id("0123abcf"), name: "boss", mon: mon_id("owner6") }, "the task");
  const w = Submon.add({ ...mine, id: submon_id("0123abd0"), name: "hand", mon: mon_id("owner6"), lead: lead.id }, "a part");
  Submon.apply(lead.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Handed out." } }, () => false);
  Disk.open().query("update submons set status = 'paused' where id = ?").run(w.id);

  expect(Submons.act(mon_id("owner6"), { action: "archive", name: "boss", force: true }, { as: "mon" })).toEqual({ text: "A later version of Monland wrote its submon hand and this one can't read it, so neither is archived.", fail: true });
  expect(Submons.sweep(Date.now() + 30 * 864e5, 3).filter((r) => r.submon === lead.id)).toEqual([]);
  expect(Submon.get(lead.id)?.archived).toBe(false);

  Submon.again(lead.id, "Go on.");
  expect(Submons.act(mon_id("owner6"), { action: "stop", name: "boss" }, { as: "mon" }).text).toStartWith("Stopped boss. Its submon hand may still be at work: a later version of Monland wrote it and this one can't read it. ");
});

test("the sweep keeps a submon with a schedule a later version wrote, and the schedule", () => {
  const s = Submon.add({ ...mine, id: submon_id("0123abd1"), name: "ticker", mon: mon_id("owner7") }, "the task");
  Submon.apply(s.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));
  Disk.open().query("insert into submon_timers (id, submon, timer) values ('later-timer', ?, ?)").run(s.id, JSON.stringify({ id: "later-timer", text: "Look.", at: "2030-01-01T10:00:00.000Z", cron: { every: "day" }, zone: "UTC" }));

  expect(Submons.sweep(Date.now() + 30 * 864e5, 3).filter((r) => r.submon === s.id)).toEqual([]);
  expect(Submon.scheduled(s.id)).toBe(true);
  expect(Submon.get(s.id)?.archived).toBe(false);
});

test("an old message a later version marked in a way this one doesn't know keeps no new one from its submon", () => {
  const s = Submon.add({ ...mine, id: submon_id("0123abd2"), name: "marked", mon: mon_id("owner8") }, "the task");
  Submon.say({ id: s.id + "/m1", submon: s.id, text: "First.", mode: "steer", at: 1 });
  Disk.open().query("update submon_messages set heard = 2 where submon = ?").run(s.id);
  expect(Submons.act(mon_id("owner8"), { action: "send", name: "marked", text: "Second.", request: "r-2", mode: "queue" }, { as: "mon" }).fail).toBe(false);
  expect(Submon.unheard(s.id).map((x) => x.text)).toEqual(["Second."]);
});
