import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chat, down, fake, Monhive, procs, repo, tag, until, VIAS } from "../rig.ts";

afterAll(down);

type Log = Array<{ ev: { k: string; text?: string } }>;

// the results the session's log has with text in them
function results(log: Log, text: string): Log {
  return log.filter((x) => x.ev.k === "result" && x.ev.text?.includes(text) === true);
}

for (const via of VIAS) {
  test.concurrent(via + ": Montroop's shell runs on a device, in its agent's scratch folder there", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    const box = await k.device("box");
    const mine = path.join(box.scratch, k.mon);
    await fake.next(t + ": work", { what: "tool", calls: [["shell", { device: "box", command: "pwd && echo " + t + "-ran" }]] });
    await fake.next(t + "-ran", { what: "reply", text: t + " done" });
    const s = await k.work(via, "sh", t + ": work", repo());

    const done = await s.status("done");
    const ran = results(done.log, t + "-ran");
    expect(ran).toHaveLength(1);
    expect(ran[0].ev.text).toStartWith(mine + "\n" + t + "-ran\n(exit 0 in ");
  });

  test.concurrent(via + ": Montroop's search finds its agent's chat", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    await fake.next(t + ": remember", { what: "reply", text: "Noted." });
    await k.tell(t + ": remember the heron-" + t);
    await until("the agent's answer", async () => (await chat(k)).some((m) => m.text === "Noted."));
    await fake.next(t + ": work", { what: "tool", calls: [["search", { query: "heron-" + t }]] });
    await fake.next("remember the heron-" + t, { what: "reply", text: t + " found" });
    const s = await k.work(via, "se", t + ": work", repo(), { memory: true });

    const done = await s.status("done");
    expect(results(done.log, "remember the heron-" + t)).toHaveLength(1);
  });

  test.concurrent(via + ": a server killed in the middle of its shell call on a device gives it the result once it's back, the command run once", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    const box = await k.device("box");
    const go = path.join(box.home, "go-" + t);
    const count = path.join(box.home, "count-" + t);
    await fake.next(t + ": work", { what: "tool", calls: [["shell", { device: "box", command: "until [ -f " + go + " ]; do sleep 0.05; done; echo once >> " + count + "; echo " + t + "-ran" }]] });
    await fake.next(t + "-ran", { what: "reply", text: t + " done" });
    const s = await k.work(via, "kc", t + ": work", repo());
    const running = () => procs().some((p) => p.cmd.includes("until [ -f " + go + " ]"));
    await until("the command running", running);
    await k.kill();
    box.forget();
    await k.start();
    await until("the device back", () => box.used());
    expect(running()).toBe(true);
    fs.writeFileSync(go, "");

    const done = await s.status("done");
    expect(results(done.log, t + "-ran")).toHaveLength(1);
    expect(fs.readFileSync(count, "utf8")).toBe("once\n");
  });

}

test.concurrent("a chain of messages between two mons goes on as long as they send them", async () => {
  const k = await Monhive.up();
  const t = tag();
  const other = ((await k.api("POST", "/api/agents", { name: "Other", about: "Another agent.", prompt: "You are Other." })).json as { agent: { id: string } }).agent.id;
  const to = (n: number) => (n % 2 === 1 ? "Other" : "Montroop");
  await fake.next(t + ": start the chain", { what: "tool", calls: [["message", { agent: "Other", text: t + "-m1" }]] });
  for (let n = 1; n < 7; n++) {
    await fake.next(t + "-m" + n, { what: "tool", calls: [["message", { agent: to(n + 1), text: t + "-m" + (n + 1) }]] });
  }
  await k.tell(t + ": start the chain");

  const landed = async (mon: string) => (await chat(k, mon)).filter((m) => m.kind === "work" && m.text.includes(t + "-m")).map((m) => m.text.match(/-m(\d)/)?.[1]);
  await until("the 7th message", async () => (await landed(other)).includes("7"));
  expect(await landed(other)).toEqual(["1", "3", "5", "7"]);
  expect(await landed(k.mon)).toEqual(["2", "4", "6"]);
});
