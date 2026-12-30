import { afterAll, expect, test } from "bun:test";
import type { EndedPage, RunningPage } from "../../protocol/command.ts";
import { chat, down, fake, gate, Monland, repo, said, type Submon, tag, until, waiting, ON_ITS_TASK } from "../rig.ts";

afterAll(down);

const running = async (k: Monland) => ((await k.api("GET", "/api/running")).json as RunningPage).running;

const over = async (k: Monland, words: string) => ((await k.api("GET", "/api/ended?ask=" + encodeURIComponent(JSON.stringify({ words })))).json as EndedPage).rows;

const how = (k: Monland, words: string) => until("its end in the list", async () => (await over(k, words)).at(0)?.how, 15e3);

const stop = (s: Submon) => s.k.api("POST", "/api/submons/" + s.id + "/stop");

const jobs = async (k: Monland) => (await chat(k)).filter((m) => m.text.startsWith("[Job ")).length;

const on_box = (t: string, timeout = 1): [string, object] => ["mcp__monland__shell", { device: "box", command: "echo began-" + t + "; " + gate(t), timeout, name: "On the box " + t }];

async function at_work(k: Monland, own: string, theirs: string): Promise<Submon> {
  await fake.next(own + ": work", { what: "tool", calls: [on_box(theirs)] });
  await fake.next("began-" + theirs, { what: "tool", calls: [["Bash", { command: gate(own), description: "Its own " + own }]] });
  const s = await k.work("submon", "worker-" + own, own + ": work", repo());
  await until("both at work", async () => (await running(k)).filter((c) => c.submon === s.id).length === 2, 20e3);
  return s;
}

for (const restarted of [false, true]) {
  test.concurrent("Stop of a submon ends its own command and the one a device runs for it, both as stopped by the user" + (restarted ? ", also when the server is killed right after it" : "") + ": it isn't started again, and its mon hears only that it was stopped", async () => {
    const k = await Monland.up();
    await k.device("box");
    const [own, theirs] = [tag(), tag()];
    const s = await at_work(k, own, theirs);
    expect((await stop(s)).status).toBe(200);
    if (restarted) {
      await k.kill();
      await k.start();
      await k.login();
    }
    await until("both ended", () => !waiting(own) && !waiting(theirs));
    expect([await how(k, own), await how(k, theirs)]).toEqual([{ $: "stopped", by: "owner" }, { $: "stopped", by: "owner" }]);
    await until("the mon told", async () => await said(k, s.woke("stopped: by the user")) === 1);
    await until("nothing at work", async () => {
      const { busy, bg } = await k.state();
      return !busy && bg.length === 0;
    });
    await Bun.sleep(1500);
    expect(await s.page()).toMatchObject({ status: "stopped", runs: { length: 1 } });
    expect(await jobs(k)).toBe(0);
  }, 90e3);
}

test.concurrent("Stop of a submon that is done ends the command it left on a device; it stays done, isn't started again, and its mon gets the result that waited for that command", async () => {
  const k = await Monland.up();
  await k.device("box");
  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: [on_box(t)] });
  await fake.next("began-" + t, { what: "reply", text: t + " waits for the box" });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  await until("it done, its command listed", async () => (await s.page()).status === "done" && (await running(k)).some((c) => c.submon === s.id));
  expect(await said(k, s.woke("done:"))).toBe(0);

  expect((await stop(s)).status).toBe(200);
  await until("its command ended", () => !waiting(t));
  expect(await how(k, t)).toEqual({ $: "stopped", by: "owner" });
  await until("the mon told", async () => await said(k, s.woke("done: " + t + " waits for the box")) === 1);
  await Bun.sleep(1500);
  expect(await s.page()).toMatchObject({ status: "done", runs: { length: 1 } });
  expect(await jobs(k)).toBe(0);
  expect((await stop(s)).json.error).toContain("is done already");
}, 90e3);

test.concurrent("Stop of a submon whose device is offline ends what it runs here; what the device runs goes on, also once it's back", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const [own, theirs] = [tag(), tag()];
  const s = await at_work(k, own, theirs);
  await box.kill();
  await until("the device away", async () => (await running(k)).some((c) => c.away === true));
  expect((await running(k)).find((c) => c.away === true)?.device).toBe("box");
  expect((await stop(s)).status).toBe(200);
  await until("its own ended", () => !waiting(own));
  box.start();
  await until("the device back", async () => (await running(k)).some((c) => c.submon === s.id && c.away !== true), 20e3);
  await Bun.sleep(1500);
  expect(waiting(theirs)).toBe(true);
}, 90e3);

test.concurrent("a command a submon waits for on a device that went offline goes on too when the submon is stopped, also once the device is back", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: [on_box(t, 600)] });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  await until("its command listed", async () => (await running(k)).some((c) => c.submon === s.id));
  await box.kill();
  await until("the device away", async () => (await running(k)).some((c) => c.away === true));
  expect((await stop(s)).status).toBe(200);
  await s.status("stopped");
  box.start();
  await until("the device back", async () => (await running(k)).some((c) => c.submon === s.id && c.away !== true), 20e3);
  await Bun.sleep(1500);
  expect(waiting(t)).toBe(true);
}, 90e3);

test.concurrent("a mon that stops the command a lead's done submon left hears that the lead is done", async () => {
  const k = await Monland.up();
  await k.device("box");
  const [t, theirs] = [tag(), tag()];
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_ITS_TASK, task: t + ": work", name: "hand", model: "haiku-7.1", memory: false }] }]] });
  await fake.next(t + ": work", { what: "tool", calls: [on_box(theirs)] });
  await fake.next("began-" + theirs, { what: "reply", text: "hand waits for the box" });
  const [lead] = await k.submons({ task: t + ": lead", name: "head", lead: true, memory: false });
  await until("both done, the command listed", async () => (await lead.page()).status === "done" && (await running(k)).some((c) => c.name === "On the box " + theirs), 20e3);
  expect(await said(k, lead.woke("done:"))).toBe(0);
  await fake.next(t + ": stop", { what: "tool", calls: [["submon", { action: "stop", name: "hand" }]] });
  await k.tell(t + ": stop");
  await until("it ended", () => !waiting(theirs), 20e3);
  await until("the mon told of the lead", async () => await said(k, lead.woke("done:")) === 1, 20e3);
}, 90e3);

test.concurrent("a lead its mon stops takes its submon's command on a device with it, as stopped by its mon", async () => {
  const k = await Monland.up();
  await k.device("box");
  const [t, theirs] = [tag(), tag()];
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_ITS_TASK, task: t + ": work", name: "hand", model: "haiku-7.1", memory: false }] }]] });
  await fake.next(t + ": work", { what: "tool", calls: [on_box(theirs)] });
  const [lead] = await k.submons({ task: t + ": lead", name: "head", lead: true, memory: false });
  await until("its submon's command at work", async () => (await running(k)).some((c) => c.name === "On the box " + theirs), 20e3);
  await fake.next(t + ": stop", { what: "tool", calls: [["submon", { action: "stop", name: "head" }]] });
  await k.tell(t + ": stop");
  await until("it ended", () => !waiting(theirs), 20e3);
  expect(await how(k, theirs)).toEqual({ $: "stopped", by: "mon" });
  expect((await lead.page()).timers).toEqual([]);
}, 90e3);
