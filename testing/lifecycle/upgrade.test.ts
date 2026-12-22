import { afterAll, expect, test } from "bun:test";
import * as path from "node:path";
import { down, fake, gate, Monhive, older, procs, repo, ROOT, said, tag, until, waiting } from "../rig.ts";

afterAll(down);

test.concurrent("a submon's holder of the version before is adopted by this version's server and its run seen through; it then runs again on this version's holder", async () => {
  // (on that version's own default, as it may not know this one's models)
  const k = await Monhive.up({ default_model: undefined, summary_model: undefined }, older());
  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  await fake.next(t + "-done", { what: "reply", text: t + " finished" });
  await fake.next(t + ": more", { what: "tool", calls: [["Bash", { command: gate(t + "b") }]] });
  await fake.next(t + "b-done", { what: "reply", text: t + " more done" });
  const [s] = await k.submons({ task: t + ": work", name: "old", model: undefined, repo: repo(), base: "main" });
  await until("the command running", () => waiting(t));
  const holder = s.holder();
  await k.kill();
  k.root = ROOT;
  await k.start();

  expect(s.holder()).toBe(holder);
  s.open(t);
  expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
  await until("the done wake", async () => await said(k, s.woke("done: ") + t + " finished") === 1);
  await until("its holder ended", () => s.holder() === null);
  expect((await s.say(t + ": more", "more-1")).status).toBe(200);
  await until("this version's holder", () => s.holder() !== null && procs().some((p) => p.pid === s.holder() && p.cmd.includes(path.join(ROOT, "ops/cli.ts"))));
  await until("its command running", () => waiting(t + "b"));
  s.open(t + "b");
  const next = await until("the next run done", async () => {
    const p = await s.page();
    return p.status === "done" && p.runs.length === 2 ? p : null;
  });
  expect(next.log.filter((x) => x.ev.k === "text").map((x) => x.ev.text)).toEqual([t + " finished", t + " more done"]);
  await until("its done wake", async () => await said(k, s.woke("done: ") + t + " more done") === 1);
});
