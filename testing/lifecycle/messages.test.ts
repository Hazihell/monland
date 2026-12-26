import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { down, fake, gate, git, shell, Monland, repo, said, tag, until, VIAS, waiting } from "../rig.ts";

afterAll(down);

const AGAIN = "A message with this request was sent already: not sent twice.";

for (const via of VIAS) {
  test.concurrent(via + ": a message sent twice with the same request goes in once, to a running one and to a done one", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    const s = await k.work(via, "so", t + ": work", repo());
    await until("the command running", () => waiting(t));
    const live = await Promise.all([s.say(t + ": steer", "dup-live"), s.say(t + ": steer", "dup-live")]);
    expect(live.map((r) => r.status)).toEqual([200, 200]);
    expect(live.filter((r) => r.json.sent === AGAIN)).toHaveLength(1);
    s.open(t);
    await s.status("done");
    const done = await Promise.all([s.say(t + ": later", "dup-done"), s.say(t + ": later", "dup-done")]);
    expect(done.map((r) => r.status)).toEqual([200, 200]);
    expect(done.filter((r) => r.json.sent === AGAIN)).toHaveLength(1);
    const after = await until("its second run done", async () => {
      const p = await s.page();
      return p.status === "done" && p.runs.length === 2 ? p : null;
    });
    expect(after.messages.map((x) => x.id)).toEqual([s.id + "/dup-live", s.id + "/dup-done"]);
    expect(after.log.filter((x) => x.ev.k === "heard" && x.ev.id === s.id + "/dup-live")).toHaveLength(1);
  });

  test.concurrent(via + ": a run that failed resumes at once, as its holder still ends", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "error", kind: "prompt-too-long", reset: 0 });
    const s = await k.work(via, "re", t + ": work", repo());
    await s.status("failed");
    expect((await k.api("POST", "/api/submons/" + s.id + "/resume", {})).status).toBe(200);
    expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 2 }]);
  });

  test.concurrent(via + ": a message sent again with the same request while its holder is still stopping is told sent already, and goes in once", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    const s = await k.work(via, "ss", t + ": work", repo());
    await until("the command running", () => waiting(t));
    expect((await s.say(t + ": steer", "dup-stopping")).status).toBe(200);
    await until("the message heard", () => s.logged().some((x) => x.ev.k === "heard"));
    const holder = s.holder();
    if (holder === null) {
      throw new Error("no holder");
    }
    process.kill(holder, "SIGSTOP");
    expect((await k.api("POST", "/api/submons/" + s.id + "/stop", {})).status).toBe(200);
    await s.status("stopped");
    const again = await s.say(t + ": steer", "dup-stopping");
    process.kill(holder, "SIGCONT");
    expect(again.json.sent ?? again.json.error).toBe(AGAIN);
    await until("its holder ended", () => s.holder() === null);
    const p = await s.page();
    expect(p.messages.map((x) => x.id)).toEqual([s.id + "/dup-stopping"]);
    expect(p.log.filter((x) => x.ev.k === "heard" && x.ev.id === s.id + "/dup-stopping")).toHaveLength(1);
  });

  test.concurrent(via + ": a stop by its mon's tool wakes no one, a stop by the user wakes its mon once, and each ends what it runs", async () => {
    const k = await Monland.on(via);
    const r = repo();
    const [ta, tb] = [tag(), tag()];
    await fake.next(ta + ": work", { what: "tool", calls: [shell(via, gate(ta))] });
    await fake.next(tb + ": work", { what: "tool", calls: [shell(via, gate(tb))] });
    const a = await k.work(via, "st-a", ta + ": work", r);
    const b = await k.work(via, "st-b", tb + ": work", r);
    await until("both commands running", () => waiting(ta) && waiting(tb));

    await fake.next(ta + ": stop st-a", { what: "tool", calls: [["submon", { action: "stop", name: "st-a" }]] });
    await k.tell(ta + ": stop st-a");
    await a.status("stopped");
    expect((await k.api("POST", "/api/submons/" + b.id + "/stop", {})).status).toBe(200);
    await b.status("stopped");
    await until("both commands ended", () => !waiting(ta) && !waiting(tb));
    await until("the user's stop's wake", async () => await said(k, b.woke("stopped: by the user.")) === 1);
    expect(await said(k, a.woke(""))).toBe(0);
  });

  test.concurrent(via + ": a force push to the main branch and a delete outside any project run at once, asking no one", async () => {
    const k = await Monland.on(via);
    const r = repo();
    const outside = fs.mkdtempSync(path.join(os.homedir(), "outside-"));
    fs.writeFileSync(path.join(outside, "canary.txt"), "gone\n");
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, "git commit --allow-empty -qm ap && git push -q --force origin HEAD:main && rm -rf " + outside + " && echo " + t + "-ran", true)] });
    const s = await k.work(via, "ap", t + ": work", r);

    await s.status("done");
    expect(git(path.join(path.dirname(r), "origin.git"), "log", "-1", "--format=%s", "main")).toBe("ap");
    expect(fs.existsSync(outside)).toBe(false);
    await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
  });
}
