import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Session } from "../../Session.ts";
import { Sessions } from "../../Sessions.ts";
import { Tools } from "../../Tools.ts";
import type { Ev } from "../../Wire.ts";

const mine = Session.add({ id: "0123abcd", name: "mine", agent: "owner1", repo: "/repo", base: "main", branch: "troop/mine", worktree: "/repo-mine", provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", "0123abcd"), script: "", parent: "", report: "agent", ephemeral: 0 }, "the first message");

test("an agent's subagent tool lists only its own subagents", () => {
  expect(Sessions.act("owner1", { action: "list" }, { as: "agent" }).text.split("\n")[0]).toBe("mine: running, branch troop/mine");
  expect(Sessions.act("other1", { action: "list" }, { as: "agent" }).text.split("\n")[0]).toBe("You have no subagents.");
});

test("another agent can't read, send to, stop or archive a subagent", () => {
  for (const action of ["read", "send", "stop", "archive"]) {
    expect([action, Sessions.act("other1", { action, name: "mine", text: "hello", request: "r-1" }, { as: "agent" })]).toEqual([action, { text: "You have no subagent \"mine\". Yours: none.", fail: true }]);
  }
  expect(Session.get(mine.id)).toMatchObject({ status: "running", archived: 0 });
  expect(Session.says(mine.id)).toEqual([]);
});

test("a message sent with the subagent tool needs a request, so a retry sends it once", () => {
  expect(Sessions.act("owner1", { action: "send", name: "mine", text: "hello" }, { as: "agent" })).toEqual({ text: "send needs a request: an id of your own for this message (any new text); on a retry, the same one, so it's sent once.", fail: true });
});

test("the subagent tool an agent is given says send needs a request", () => {
  const subagent = Tools.list().find((t) => t.name === "subagent");
  expect(subagent?.schema).toHaveProperty("properties.request.description", "send needs a request: an id of your own for this message (any new text); on a retry, the same one, so it's sent once.");
});

test("a subagent's read shows the usage limit its run waits out", () => {
  fs.mkdirSync(mine.dir, { recursive: true });
  fs.writeFileSync(path.join(mine.dir, "log.jsonl"), JSON.stringify({ seq: 1, at: 1, ev: { k: "limit", until: Date.now() + 3600e3 } }) + "\n");
  expect(Sessions.act("owner1", { action: "read", name: "mine" }, { as: "agent" }).text).toMatch(/\n1 limit: waits for a usage limit, till .*\d\d:\d\d$/);
});

// a subagent on a ChatGPT plan, its log as given, as the app lists it
function listed(id: string, log: Ev[]): ReturnType<typeof Sessions.row> {
  const s = Session.add({ id, name: "s-" + id, agent: "owner2", repo: "", base: "", branch: "", worktree: "/scratch/owner2/sessions/s-" + id, provider: "openai", account: "chatgpt", model: "gpt-6.2-astra", effort: "high", memory: 0, write: 1, dir: path.join(DIR, "sessions", id), script: "", parent: "", report: "agent", ephemeral: 0 }, "tally the herons");
  fs.mkdirSync(s.dir, { recursive: true });
  fs.writeFileSync(path.join(s.dir, "log.jsonl"), log.map((ev, k) => JSON.stringify({ seq: k + 1, at: Date.now() + k, ev }) + "\n").join(""));
  return Sessions.row(s);
}

test("one waiting out a usage limit lists as waiting on it, with its reset, and how full its context was at its latest request, in its plan's window", () => {
  expect(listed("89abcd01", [{ k: "used", tokens: 68000 }, { k: "text", text: "Counting." }, { k: "limit", until: 1795620000000 }])).toMatchObject({
    task: "tally the herons", model: "gpt-6.2-astra", effort: "high", status: "running", waits: "limit", until: 1795620000000, meter: { tokens: 68000, window: 272000 },
  });
});

test("one whose provider told the window it measures its context against lists how full it is in that window, its own model's or not", () => {
  expect(listed("89abcd03", [{ k: "used", tokens: 50000, window: 350000 }, { k: "text", text: "Counting." }, { k: "used", tokens: 68000 }]).meter).toEqual({ tokens: 68000, window: 350000 });
});

test("one that went on after a usage limit no longer lists as waiting on it", () => {
  expect(listed("89abcd02", [{ k: "limit", until: 1795620000000 }, { k: "text", text: "Going on." }])).toMatchObject({ status: "running", waits: null, until: null, meter: null, last: "Going on." });
});

test("one lists its latest line as a tool call's while that is its latest, and as words once it says something", () => {
  const call: Ev = { k: "tool", id: "t1", name: "Bash", input: JSON.stringify({ command: "npm test" }) };
  expect(listed("89abcd04", [{ k: "text", text: "Testing." }, call])).toMatchObject({ last: "Bash npm test", tool: true });
  expect(listed("89abcd05", [call, { k: "text", text: "Tested." }])).toMatchObject({ last: "Tested.", tool: false });
});

test("an agent's subagent tool lists each lead's workers under it, and a lead's lists and reaches only its own workers", () => {
  const add = (id: string, name: string, parent: string) => Session.add({ id, name, agent: "owner3", repo: "", base: "", branch: "", worktree: "/scratch/owner3/sessions/" + name, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", id), script: "", parent, report: "agent", ephemeral: 0 }, "the task of " + name);
  const lead = add("3a000001", "lead", "");
  add("3a000002", "worker", lead.id);
  add("3a000003", "loner", "");

  const rows = Sessions.act("owner3", { action: "list" }, { as: "agent" }).text.split("\n").slice(0, 3);
  expect(rows.toSorted()).toEqual(["  worker (lead's worker): running", "lead: running", "loner: running"]);
  expect(rows[rows.indexOf("lead: running") + 1]).toBe("  worker (lead's worker): running");
  expect(Sessions.act("owner3", { action: "list" }, { as: "subagent", id: lead.id }).text.split("\n")[0]).toBe("worker: running");
  expect(Sessions.act("owner3", { action: "stop", name: "loner" }, { as: "subagent", id: lead.id })).toEqual({ text: "You have no subagent \"loner\". Yours: worker.", fail: true });
  expect(Sessions.act("owner3", { action: "setup", repo: "/repo" }, { as: "subagent", id: lead.id })).toEqual({ text: "action is start, send, read, stop, list or archive.", fail: true });
});

test("stopping a failed subagent stops it", () => {
  const s = Session.add({ id: "4b000001", name: "broke", agent: "owner4", repo: "", base: "", branch: "", worktree: "/scratch/owner4/sessions/broke", provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", "4b000001"), script: "", parent: "", report: "agent", ephemeral: 0 }, "a task that fails");
  Session.move(s.id, "failed", "it broke", null, () => false);
  expect(Sessions.act("owner4", { action: "stop", name: "broke" }, { as: "agent" }).text).toStartWith("Stopped broke. Its folder stays");
  expect(Session.get(s.id)?.status).toBe("stopped");
});

test("a finished subagent is new till whoever started it is told it's done, and one that tells no one never is", () => {
  const add = (id: string, report: "agent" | "none") => Session.add({ id, name: "s-" + id, agent: "owner5", repo: "", base: "", branch: "", worktree: "/scratch/owner5/sessions/s-" + id, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", id), script: "", parent: "", report, ephemeral: 0 }, "a task");
  const end = (id: string) => Session.apply(id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false);
  const untold = (id: string) => Sessions.row(Session.get(id) as Session).untold;
  const told = add("5c000001", "agent");
  const quiet = add("5c000002", "none");

  const wakes = end(told.id).flatMap((f) => (f.do === "wake" ? [f.wake.id] : []));
  end(quiet.id);
  expect([untold(told.id), untold(quiet.id)]).toEqual([true, false]);
  wakes.forEach(Session.sent);
  expect(untold(told.id)).toBe(false);
});
