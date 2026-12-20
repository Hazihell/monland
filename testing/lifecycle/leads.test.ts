import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { wake_text } from "../../lib/wake.ts";
import { down, fake, gate, said, tag, Monhive, until, waiting } from "../rig.ts";

afterAll(down);

const LEAD = ["mcp__montroop__subagent", "mcp__montroop__schedule", "mcp__montroop__schedules", "mcp__montroop__unschedule"];

// a subagent of k's agent, by name, once listed
async function named(k: Monhive, name: string): Promise<{ id: string; status: string; parent: string }> {
  return await until("subagent " + name, async () => ((await k.api("GET", "/api/sessions?agent=" + k.mon)).json as unknown as Array<{ id: string; name: string; status: string; parent: string }>).find((x) => x.name === name));
}

// a gate()'s command in a worker's worktree let go, by the worker's name
async function open(k: Monhive, name: string, gate: string): Promise<void> {
  fs.writeFileSync(path.join((await page(k, (await named(k, name)).id)).worktree, gate), "");
}

type Page = { status: string; archived: boolean; worktree: string; runs: Array<{ prompt: string; report: string }>; timers: Array<{ id: string; at: string }> };

async function page(k: Monhive, id: string): Promise<Page> {
  return (await k.api("GET", "/api/sessions/" + id)).json as unknown as Page;
}

test.concurrent("a lead starts a worker of its own, whose result starts the lead's next run, which sees it; its agent hears only from the lead", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": work", name: "wk", model: "haiku-5.5", memory: false }] }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  await fake.next(t + "-done", { what: "reply", text: t + " worked" });
  await fake.next(wake_text("subagent", "wk", "done: " + t + " worked"), { what: "reply", text: t + " led" });
  const [lead] = await k.submons({ task: t + ": lead", name: "ld", subagents: true, memory: false });
  await until("the lead's run over, its worker at work", async () => (await lead.page()).status === "done" && waiting(t));
  await open(k, "wk", t);

  const done = await until("the lead's second run done", async () => {
    const p = await lead.page();
    return p.runs.length === 2 && p.status === "done" ? p : null;
  });
  expect(done.runs[1]).toMatchObject({ prompt: wake_text("subagent", "wk", "done: " + t + " worked"), report: t + " led" });
  expect(await named(k, "wk")).toMatchObject({ status: "done", parent: lead.id });
  await until("the lead's wake", async () => await said(k, lead.woke("done: " + t + " led")) === 1);
  expect(await said(k, wake_text("subagent", "wk", ""))).toBe(0);
});

test.concurrent("a lead whose worker's device job outlasts the worker's run wakes its agent once, after the worker's result, which comes once the job's report was answered", async () => {
  const k = await Monhive.up();
  const t = tag();
  const box = await k.device("box");
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": work", name: "wj", model: "haiku-5.5", memory: false }] }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["shell", { device: "box", command: "echo " + t + "-bg; " + gate(t), timeout: 1 }]] });
  await fake.next(t + "-bg", { what: "reply", text: t + " waiting" });
  await fake.next(t + "-done", { what: "reply", text: t + " worked" });
  await fake.next(wake_text("subagent", "wj", "done: " + t + " worked"), { what: "reply", text: t + " led" });
  const [lead] = await k.submons({ task: t + ": lead", name: "lj", subagents: true, memory: false });
  await until("the lead's and its worker's runs over, the job at work", async () => (await lead.page()).status === "done" && (await named(k, "wj")).status === "done" && waiting(t));
  fs.writeFileSync(path.join(box.scratch, k.mon, t), "");

  await until("the lead's wake", async () => await said(k, lead.woke("done: " + t + " led")) === 1);
  expect(await said(k, lead.woke("done:"))).toBe(1);
});

test.concurrent("a lead with two workers wakes its agent once, when the last is over, with its last run's reply", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": quick", name: "wq", model: "haiku-5.5", memory: false }, { task: t + ": slow", name: "ws", model: "haiku-5.5", memory: false }] }]] });
  await fake.next(t + ": quick", { what: "tool", calls: [["Bash", { command: gate(t + "q") }]] });
  await fake.next(t + "q-done", { what: "reply", text: t + " quick done" });
  await fake.next(t + ": slow", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  await fake.next(t + "-done", { what: "reply", text: t + " slow done" });
  await fake.next(wake_text("subagent", "wq", "done: " + t + " quick done"), { what: "reply", text: t + " led one" });
  await fake.next(wake_text("subagent", "ws", "done: " + t + " slow done"), { what: "reply", text: t + " led both" });
  const [lead] = await k.submons({ task: t + ": lead", name: "lt", subagents: true, memory: false });
  await until("the lead's run over, the quick worker at work", async () => (await lead.page()).status === "done" && waiting(t + "q"));
  expect(await said(k, lead.woke("done:"))).toBe(0);
  await open(k, "wq", t + "q");

  await until("the lead's second run done, the slow worker at work", async () => {
    const p = await lead.page();
    return p.runs.length === 2 && p.status === "done" && waiting(t);
  });
  expect(await said(k, lead.woke("done:"))).toBe(0);
  await open(k, "ws", t);

  await until("the lead's wake", async () => await said(k, lead.woke("done: " + t + " led both")) === 1);
  expect([(await lead.page()).runs.length, await said(k, lead.woke("done:"))]).toEqual([3, 1]);
});

test.concurrent("a worker's message starts its lead's next run while it works, a lead's reaches its agent's chat, and one that reports to no one has no message tool", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": work", name: "mw", model: "haiku-5.5", memory: false }] }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t + "m") }]] });
  await fake.next(t + "m-done", { what: "tool", calls: [["message", { text: t + " halfway" }], ["Bash", { command: gate(t) }]] });
  await fake.next(wake_text("subagent", "mw", "says: " + t + " halfway"), { what: "tool", calls: [["message", { text: t + " news" }]] });
  const [lead, quiet] = await k.submons({ task: t + ": lead", name: "ml", subagents: true, memory: false }, { task: t + ": quiet", name: "mq", report: "none", memory: false });
  await until("the lead's run over, its worker at work", async () => (await lead.page()).status === "done" && waiting(t + "m"));
  await open(k, "mw", t + "m");

  const ran = await until("the lead's second run done", async () => {
    const p = await lead.page();
    return p.runs.length === 2 && p.status === "done" ? p : null;
  });
  expect([ran.runs[1].prompt, waiting(t)]).toEqual([wake_text("subagent", "mw", "says: " + t + " halfway"), true]);
  await until("the lead's message", async () => await said(k, lead.woke("says: " + t + " news")) === 1);
  await quiet.status("done");
  const offered = async (match: string) => (await fake.seen(match))[0].tools.includes("mcp__montroop__message");
  expect([await offered(t + ": work"), await offered(t + ": quiet")]).toEqual([true, false]);
});

test.concurrent("a lead's schedule comes after its run is over, through a server restart, and starts its next run", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["schedule", { message: t + ": tick", cron: "0 0 1 1 *", zone: "UTC" }]] });
  const [lead] = await k.submons({ task: t + ": lead", name: "tk", subagents: true, memory: false });
  const [timer] = (await lead.status("done")).timers;
  await k.kill();
  const db = new Database(path.join(k.dir, "montroop.db"));
  db.query("update work_timers set timer = json_set(timer, '$.at', ?) where id = ?").run(new Date(Date.now() - 1000).toISOString(), timer.id);
  db.close();
  await k.start();

  const ran = await until("its second run done", async () => {
    const p = await lead.page();
    return p.runs.length === 2 && p.status === "done" ? p : null;
  });
  expect(ran.runs[1].prompt).toBe("[Timer " + timer.id + "]\n" + t + ": tick");
  expect(ran.timers).toEqual([{ ...timer, at: new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 1)).toISOString() }]);
});

test.concurrent("stopping a lead whose run is over stops its workers and cancels its schedules, waking no one; archiving it archives its workers first", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": work", name: "gw", model: "haiku-5.5", memory: false }] }], ["schedule", { message: t + ": tick", cron: "0 0 1 1 *", zone: "UTC" }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [lead] = await k.submons({ task: t + ": lead", name: "gl", subagents: true, memory: false });
  await until("the lead's run over, its worker at work", async () => (await lead.page()).status === "done" && waiting(t));
  const submon = await named(k, "gw");
  await fake.next(t + ": stop", { what: "tool", calls: [["subagent", { action: "stop", name: "gl" }]] });
  await k.tell(t + ": stop");

  await until("the worker stopped", async () => (await page(k, submon.id)).status === "stopped");
  await until("its command killed", () => !waiting(t));
  expect(await lead.page()).toMatchObject({ status: "done", timers: [] });
  expect(await until("the stop's answer", async () => (await fake.last("Stopped gl.")).at(-1)?.text)).toStartWith("Stopped gl. Its workers are stopped and its schedules cancelled; it was done already.");
  await fake.next(t + ": archive", { what: "tool", calls: [["subagent", { action: "archive", name: "gl" }]] });
  await k.tell(t + ": archive");
  await until("both archived", async () => (await page(k, submon.id)).archived && (await lead.page()).archived);
  expect([fs.existsSync(lead.worktree), (await lead.page()).runs.length]).toEqual([false, 1]);
  expect(await said(k, wake_text("subagent", "gw", ""))).toBe(0);
});

test.concurrent("a lead's worker its agent stops tells the lead who stopped it, which starts the lead's next run", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": work", name: "sw", model: "haiku-5.5", memory: false }] }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [lead] = await k.submons({ task: t + ": lead", name: "sl", subagents: true, memory: false });
  await until("the lead's run over, its worker at work", async () => (await lead.page()).status === "done" && waiting(t));
  const { agents: mons } = (await k.api("GET", "/api/agents")).json as { agents: Array<{ id: string; name: string }> };
  await fake.next(t + ": stop", { what: "tool", calls: [["subagent", { action: "stop", name: "sw" }]] });
  await k.tell(t + ": stop");

  const ran = await until("the lead's second run done", async () => {
    const p = await lead.page();
    return p.runs.length === 2 && p.status === "done" ? p : null;
  });
  expect(ran.runs[1].prompt).toStartWith(wake_text("subagent", "sw", "stopped: by " + mons.find((a) => a.id === k.mon)?.name + ". "));
});

test.concurrent("a lead's workers lead none: only a lead gets the subagent and schedule tools, and a lead can't give its workers subagents", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["subagent", { action: "start", tasks: [{ task: t + ": deeper", subagents: true }] }], ["subagent", { action: "start", tasks: [{ task: t + ": work", name: "lw", memory: false }] }]] });
  const [lead, plain] = await k.submons({ task: t + ": lead", name: "gd", subagents: true, memory: false }, { task: t + ": plain", name: "pl", memory: false });
  await Promise.all([named(k, "lw").then((w) => until("the worker done", async () => (await page(k, w.id)).status === "done")), plain.status("done")]);

  const offered = async (match: string) => (await fake.seen(match))[0].tools.filter((x) => LEAD.includes(x)).toSorted();
  expect(await offered(t + ": lead")).toEqual(LEAD.toSorted());
  expect(await offered(t + ": work")).toEqual([]);
  expect(await offered(t + ": plain")).toEqual([]);
  const refused = (await lead.page()).log.find((x) => x.ev.k === "result" && JSON.stringify(x.ev).includes(t + ": deeper"));
  expect(refused?.ev).toMatchObject({ text: "Task 1 (\"" + t + ": deeper\"): your workers lead none: subagents is your agent's to give. Nothing started." });
});
