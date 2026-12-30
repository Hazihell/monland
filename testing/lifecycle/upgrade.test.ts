import { afterAll, expect, test } from "bun:test";
import * as path from "node:path";
import { down, fake, gate, last_before_requests, Monland, older, procs, repo, ROOT, said, tag, until, waiting } from "../rig.ts";

afterAll(down);

test.concurrent("a submon's holder of the version before is adopted by this version's server and its run seen through; it then runs again on this version's holder", async () => {
  // (on that version's own default, as it may not know this one's models)
  const k = await Monland.up({ default_model: undefined, summary_model: undefined }, older());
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

test.concurrent("a browser and a computer signed in to the version before requests stay signed in after it, and so do those let in since after going back to it, where a browser can sign in again", async () => {
  const k = await Monland.up({}, last_before_requests());
  const signed = async (headers: Record<string, string>) => (await fetch(k.url + "/api/me", { headers })).status === 200;
  const ask = async () => {
    const { t, code, key } = await k.asks();
    return { t, code, as: { authorization: "Bearer " + key } };
  };
  const turn = async (root: string) => {
    await k.kill();
    k.root = root;
    await k.start();
  };
  const older = k.root;
  const [before, waits] = [await ask(), await ask()];
  await fetch(k.url + "/auth", { method: "POST", headers: { cookie: k.cookie }, body: new URLSearchParams({ t: before.t, code: before.code }) });
  const all: Array<Record<string, string>> = [{ cookie: k.cookie }, before.as];
  const states = () => Promise.all(all.map(signed));
  expect(await states()).toEqual([true, true]);

  await turn(ROOT);
  expect(await states()).toEqual([true, true]);
  await k.let_in(waits.t, waits.code);
  expect(await signed(waits.as)).toBe(false);
  const since = await ask();
  await k.let_in(since.t, since.code);
  await k.login();
  all.push(since.as, { cookie: k.cookie });
  const left = await ask();
  expect(await states()).toEqual([true, true, true, true]);

  await turn(older);
  expect(await states()).toEqual([true, true, true, true]);
  expect(await signed(left.as)).toBe(false);
  await k.login();
  all.push({ cookie: k.cookie });
  expect(await states()).toEqual([true, true, true, true, true]);

  await turn(ROOT);
  expect(await states()).toEqual([true, true, true, true, true]);
  const again = await ask();
  await k.let_in(again.t, again.code);
  expect(await signed(again.as)).toBe(true);
}, 90e3);
