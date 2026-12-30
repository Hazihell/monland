import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chat, down, fake, gate, kill, model, shell, Monland, procs, repo, said, type Submon, tag, until, VIAS, waiting, waiting_pids } from "../rig.ts";

const GONE = "its holder ended before the run did";

afterAll(down);

// a submon's holder that dies is tried again three times in five minutes;
// killed once more, it fails: five holders in one test, given twice the time
const KILLS = 4;

test.concurrent("a holder killed more often than it's tried again fails the run once, leaves nothing of it running, and a resume finishes it", async () => {
  const k = await Monland.up();
  const t = tag();
  for (let n = 0; n < KILLS; n++) {
    await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  }
  const [s] = await k.submons({ task: t + ": work", name: "hk", repo: repo(), base: "main" });
  let last: number | null = null;
  for (let n = 0; n < KILLS; n++) {
    const holder = await until("a holder at work", () => waiting(t) && s.holder() !== last && s.holder());
    const commands = waiting_pids(t);
    kill(holder);
    // by process: the next try starts the same command again
    await until("the killed holder and its command gone", () => !procs().some((p) => p.pid === holder || commands.includes(p.pid)));
    last = holder;
  }

  expect((await s.status("failed")).runs[0].why).toBe(GONE);
  await until("its holder gone", () => s.holder() === null);
  expect(waiting(t)).toBe(false);
  expect((await k.api("POST", "/api/submons/" + s.id + "/resume", {})).status).toBe(200);
  expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: KILLS + 1 }]);
  await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
  expect(await said(k, s.woke("failed: ") + GONE)).toBe(1);
}, 2 * 30e3);

// each provider's process, under its holder, and how its run fails once killed
const PROCESS = { "claude-code": { cmd: /\/claude\s.*--model/, why: "Claude Code process terminated by signal SIGKILL" }, codex: { cmd: /\/codex app-server/, why: "Codex process terminated by signal SIGKILL" } };

for (const via of ["submon", "codex"] as const) {
  test.concurrent(via + ": a holder killed mid-run is tried again with no message, told its last calls' outcome is unknown, and finishes", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    const [s] = await k.submons({ task: t + ": work", name: "rk", repo: repo(), base: "main", ...model(via) });
    await until("the command running", () => waiting(t));
    const first = s.holder();
    kill(first);

    expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 2 }]);
    expect(await fake.seen("Your process was stopped before you were done, so the outcome of your last calls is unknown. Check what they did before doing any again, then go on with the task. The message you were working on:\n\n" + t + ": work")).toHaveLength(1);
    await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
    expect(await said(k, s.woke("failed:"))).toBe(0);
  });
}

for (const via of VIAS) {
  test.concurrent(via + ": its provider's process killed under its holder fails the run, and its holder exits leaving nothing running", async () => {
    const k = await Monland.on(via);
    const t = tag();
    const { cmd, why } = PROCESS[via === "codex" ? "codex" : "claude-code"];
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    const s = await k.work(via, "cc", t + ": work", repo());
    await until("the command running", () => waiting(t));
    const holder = s.holder();
    kill(procs().find((p) => p.ppid === holder && cmd.test(p.cmd))?.pid);

    expect((await s.status("failed")).runs[0].why).toStartWith(why);
    await until("its holder gone", () => s.holder() === null);
    expect(waiting(t)).toBe(false);
    await until("the failed wake", async () => await said(k, s.woke("failed: " + why)) === 1);
  });

  test.concurrent(via + ": a run that ends while the server is down is taken from its log at the next start, and the message queued for it runs next", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    const s = await k.work(via, "qd", t + ": work", repo());
    await until("the command running", () => waiting(t));
    expect((await s.say(t + ": next", "q-1", "queue")).json.sent).toBe("Queued: it starts the submon's next run once this one ends.");
    await k.kill();
    s.open(t);
    await until("the run's end logged", () => s.logged().some((x) => x.ev.k === "end"));
    // it would wait a minute for a server to take its end, then exit
    kill(s.holder());
    await k.start();

    const done = await until("the queued message's run done", async () => {
      const p = await s.page();
      return p.status === "done" && p.runs.length === 2 ? p : null;
    });
    expect(done.runs.map((r) => r.status)).toEqual(["done", "done"]);
    await until("the done wake, of its last run only", async () => await said(k, s.woke("done:")) === 1);
    expect(await said(k, s.woke("failed:"))).toBe(0);
  });

  test.concurrent(via + ": a holder whose run ended while the server was down is adopted while it waits to be acked, and its end wakes the mon once", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    await fake.next(t + "-done", { what: "reply", text: t + " finished" });
    const s = await k.work(via, "ld", t + ": work", repo());
    await until("the command running", () => waiting(t));
    const holder = s.holder();
    await k.kill();
    s.open(t);
    await until("the run's end logged", () => s.logged().some((x) => x.ev.k === "end"));
    expect(s.holder()).toBe(holder);
    await k.start();

    expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
    await until("its holder ended, all it told taken", () => s.holder() === null);
    await until("the done wake", async () => await said(k, s.woke("done: ") + t + " finished") === 1);
    // its holder gone with all it told acked, nothing is left to wake it again
    expect(await said(k, s.woke("done:"))).toBe(1);
  });

  test.concurrent(via + ": a new server waits for the running one's lock, then takes over its running holders", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    const s = await k.work(via, "up", t + ": work", repo());
    await until("the command running", () => waiting(t));
    const holder = s.holder();
    const next = k.spawn();
    await Bun.sleep(1000);
    expect(next.exitCode).toBeNull();
    await k.kill("SIGTERM");
    k.proc = next;
    await until("the new server", () => k.up());

    expect((await s.page()).status).toBe("running");
    expect(s.holder()).toBe(holder);
    s.open(t);
    await s.status("done");
    await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
  });
}

async function cut_off(k: Monland, t: string, name: string, lost: (db: Database, s: Submon) => void): Promise<Submon> {
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [s] = await k.submons({ task: t + ": work", name, repo: repo(), base: "main" });
  await until("the command running", () => waiting(t));
  await k.kill();
  kill(s.holder());
  waiting_pids(t).forEach(kill);
  await until("its command gone", () => !waiting(t));
  const db = new Database(path.join(k.dir, "monland.db"));
  lost(db, s);
  db.close();
  return s;
}

const emptied = (file: string) => fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size));

for (const { left, file, says } of [
  { left: "its files whole", file: null, says: (s: Submon, t: string) => s.woke("lost: ") + "|Its task: " + t + ": work|" + s.dir },
  { left: "its files empty", file: "submon.json", says: (s: Submon) => "[Submon " + s.id + "] lost: |" + s.dir },
]) {
  test.concurrent("a submon whose record a power cut took, with " + left + ", is told to its mon once, with where its files are", async () => {
    const k = await Monland.up();
    const t = tag();
    const s = await cut_off(k, t, "lost", (db, { id, dir }) => {
      db.query("delete from submon_runs where submon = ?").run(id);
      db.query("delete from submons where id = ?").run(id);
      file === null || emptied(path.join(dir, file));
    });
    await k.start();
    const words = says(s, t).split("|");
    const told = async () => (await chat(k)).filter((m) => m.text.startsWith(words[0]));
    const [first] = await until("its mon told", async () => (await told()).length > 0 && await told());
    words.forEach((x) => expect(first.text).toContain(x));

    await k.kill();
    await k.start();
    await k.tell(t + ": hello");
    await until("a turn after the restart", async () => (await fake.seen(t + ": hello")).length > 0);
    expect(await told()).toHaveLength(1);
  }, 2 * 30e3);
}

test.concurrent("a submon whose file a power cut emptied is told to its mon as failed, with why", async () => {
  const k = await Monland.up();
  const t = tag();
  const s = await cut_off(k, t, "emptied", (_, { dir }) => emptied(path.join(dir, "submon.json")));
  await k.start();
  expect((await s.status("failed")).runs[0].why).toContain("its record can't be read");
  await until("its mon told", async () => await said(k, s.woke("failed: its record can't be read")) === 1);
});

test.concurrent("a submon whose log a power cut shortened goes on: what its next holder tells is taken", async () => {
  const k = await Monland.up();
  const t = tag();
  const s = await cut_off(k, t, "shortened", (db, { id, dir }) => {
    db.query("update submons set ack = 50 where id = ?").run(id);
    fs.writeFileSync(path.join(dir, "log.jsonl"), "");
  });
  await k.start();
  expect((await s.status("done")).runs).toMatchObject([{ status: "done", attempts: 2 }]);
});
