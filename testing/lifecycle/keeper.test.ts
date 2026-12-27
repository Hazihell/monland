import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { get, parse } from "../../lib/json.ts";
import { chat, down, due, fake, gate, Monland, procs, ROOT, scheduled, tag, until, waiting } from "../rig.ts";

afterAll(down);

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");

for (const signal of ["SIGTERM", "SIGKILL"] as const) {
  for (const what of ["server", "device", "both"] as const) {
    test.concurrent("a mon's and a timer's commands go on while the " + (what === "both" ? "server and the device are" : what + " is") + " ended by " + signal + " and started again: each runs once, and its mon hears its end once, also of those that ended meanwhile", async () => {
      const k = await Monland.up();
      const box = await k.device("box");
      const [call, job, run] = [tag(), tag(), tag()];
      const command = (t: string, then = "") => "echo x >> ran-" + t + "; " + gate(t) + "; echo y >> ran-" + t + then;
      const timer = await scheduled(k, run, command(run, "; exit 3"), { failures: 1 });
      await due(k, timer);
      await fake.next(job + ": go", { what: "tool", calls: [["shell", { device: "box", command: command(job), timeout: 1 }]] });
      await k.tell(job + ": go");
      await until("the job in the background", async () => (await k.state()).bg.length === 2);
      await fake.next(call + ": go", { what: "tool", calls: [["shell", { device: "box", command: command(call) }]] });
      await fake.next(call + "-done", { what: "reply", text: call + " heard" });
      await k.tell(call + ": go");
      await until("the call's command", () => [call, job, run].every(waiting));

      if (what !== "server") {
        box.proc?.kill(signal);
        await box.proc?.exited;
      }
      if (what !== "device") {
        await k.kill(signal);
      }
      const go = (t: string) => fs.writeFileSync(path.join(box.scratch, k.mon, t), "");
      [job, run].forEach(go);
      await until("those let go ended", () => ![job, run].some(waiting));
      expect(waiting(call)).toBe(true);
      if (what !== "device") {
        await k.start();
        await k.login();
      }
      if (what !== "server") {
        box.start();
      }
      await until("the word of those ended, kept for the turn at work", async () => {
        const { queue } = await k.state();
        return [job, run].every((t) => queue.some((q) => q.text.includes(t + "-done")));
      });
      go(call);
      await until("the call's answer", async () => (await chat(k)).some((m) => m.kind === "reply" && m.text === call + " heard"));
      await until("nothing at work", async () => {
        const { busy, bg } = await k.state();
        return !busy && bg.length === 0;
      });

      const texts = (await chat(k)).map((m) => m.text);
      const jobs = texts.filter((x) => x.startsWith("[Job "));
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatch(/^\[Job j\d+\] box: exit 0 in \d+ s, output in /);
      expect(jobs[0]).toContain(job + "-done");
      expect(texts.filter((x) => x.startsWith("[Timer " + timer + "]"))).toHaveLength(1);
      expect(texts.filter((x) => x.includes(call + "-done\n(exit 0 in "))).toHaveLength(1);
      expect([call, job, run].map((t) => read(path.join(box.scratch, k.mon, "ran-" + t)))).toEqual(["x\ny\n", "x\ny\n", "x\ny\n"]);
    }, 90000);
  }
}

async function job(k: Monland, t: string): Promise<{ id: string; child: string }> {
  const child = "sleep 7" + String(Bun.hash.crc32(t) % 1e6);
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "setsid " + child + " > /dev/null 2>&1 & " + gate(t), timeout: 1 }]] });
  await k.tell(t + ": go");
  const { id } = await until("the job", async () => {
    const { busy, bg } = await k.state();
    return !busy && bg.at(0);
  });
  return { id, child };
}

const stop = async (k: Monland, id: string) => (await k.api("POST", "/api/act?$=stop_job&id=" + crypto.randomUUID() + "&device=box&job=" + id + "&mon=" + k.mon)).json.error;

const ends = async (k: Monland) => (await chat(k)).map((m) => m.text).filter((x) => x.startsWith("[Job "));

test.concurrent("a job the user stops ends with the child that left its session, and its mon hears once that the user stopped it; with its device offline, Stop says so", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  const { id, child } = await job(k, t);
  await box.kill();
  await until("the device away", async () => await stop(k, id) === "The device box is offline, so it can't be stopped now.");
  expect([waiting(t), procs().some((p) => p.cmd === child)]).toEqual([true, true]);

  box.start();
  await until("the stop taken", async () => await stop(k, id) === undefined);
  await until("the word of its end", async () => (await ends(k)).length > 0);
  expect([waiting(t), procs().some((p) => p.cmd === child)]).toEqual([false, false]);
  await until("nothing at work", async () => !(await k.state()).busy);
  const [told, ...more] = await ends(k);
  expect(told).toMatch(/^\[Job j\d+\] box: stopped by the user in \d+ s, output in /);
  expect(more).toEqual([]);
});

test.concurrent("a job the computer's restart ended is told once as cut off, and never started again", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  await job(k, t);
  await box.kill();
  box.end();
  await until("all of it gone", () => !waiting(t));

  for (let times = 0; times < 2; times++) {
    box.start();
    await until("the word of its end", async () => (await ends(k)).length > 0 && (await k.state()).bg.length === 0);
    await box.kill();
  }
  await until("nothing at work", async () => !(await k.state()).busy);
  const [told, ...more] = await ends(k);
  expect(told).toMatch(/^\[Job j\d+\] box: cut off: the computer restarted or something killed it, so it didn't finish and isn't started again, output in /);
  expect(more).toEqual([]);
  expect(waiting(t)).toBe(false);
});

test.concurrent("a run timer's run the user stops is told to its mon at once, however many failures it takes to hear of one", async () => {
  const k = await Monland.up();
  await k.device("box");
  const t = tag();
  const timer = await scheduled(k, t, gate(t), { failures: 5 });
  await due(k, timer);
  const { id } = await until("its run", async () => waiting(t) && (await k.state()).bg.at(0));

  expect(await stop(k, id)).toBeUndefined();
  const told = await until("its mon told", async () => (await chat(k)).find((m) => m.text.startsWith("[Timer " + timer + "]")));
  expect(told.text).toContain("stopped by the user");
  expect(waiting(t)).toBe(false);
});

// a second mon, which the test speaks to till it removes it
async function second(k: Monland): Promise<{ remove: () => Promise<void> }> {
  const first = k.mon;
  await k.api("POST", "/api/mons", { name: "Temp", about: "A mon for a while.", prompt: "You are Temp." });
  k.mon = (await until("the new mon", async () => (await k.team()).find((m) => m.id !== first))).id;
  const remove = async () => {
    expect((await k.api("POST", "/api/mons/" + k.mon + "/archive", {})).status).toBe(200);
    expect((await k.api("DELETE", "/api/mons/" + k.mon)).status).toBe(200);
    k.mon = first;
  };
  return { remove };
}

test.concurrent("a mon deleted while its device is offline has its commands ended there as the device is back, and no other mon hears of them", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  const { remove } = await second(k);
  const { child } = await job(k, t);
  await box.kill();
  await remove();
  await k.kill();
  await k.start();
  await k.login();
  expect(waiting(t)).toBe(true);

  box.start();
  await until("its command ended", () => !waiting(t) && !procs().some((p) => p.cmd === child));
  await until("the device back", () => box.used());
  expect([(await k.state()).bg, await ends(k)]).toEqual([[], []]);
});

test.concurrent("no other mon hears of a deleted mon's command that ended while its device couldn't reach the server", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const [t, after] = [tag(), tag()];
  const { remove } = await second(k);
  await job(k, t);
  await k.kill();
  fs.writeFileSync(path.join(box.scratch, k.mon, t), "");
  await until("its command ended", () => !waiting(t));
  box.proc?.kill("SIGSTOP");
  await k.start();
  await k.login();
  await remove();
  box.proc?.kill("SIGCONT");

  const { id } = await job(k, after);
  expect(await stop(k, id)).toBeUndefined();
  await until("the later job's end", async () => (await ends(k)).length > 0);
  expect((await ends(k)).filter((x) => x.includes(t + "-done"))).toEqual([]);
});

test.concurrent("an end the server couldn't take is told again on the same link till it's taken, and then no more", async () => {
  const told: unknown[] = [];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "refused-"));
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: (req, s) => (new URL(req.url).pathname === "/ws" && s.upgrade(req) ? undefined : Response.json({})),
    websocket: {
      open: (ws) => {
        ws.send(JSON.stringify({ $: "requests", ids: ["r1"] }));
        ws.send(JSON.stringify({ $: "request", id: "r1", request: { name: "run", input: { command: "echo hi", env: {}, tag: "t" }, cwd: "m1" } }));
      },
      message: (ws, raw) => {
        const msg = parse(String(raw));
        const refused = get(msg, "$") === "done" && told.push(get(msg, "id")) < 3;
        ws.send(JSON.stringify({ $: "ack", id: get(msg, "id"), ...(refused ? { error: "the disk is full" } : {}) }));
        if (get(msg, "$") === "out") {
          ws.send(JSON.stringify({ $: "requests", ids: [] }));
        }
      },
    },
  });
  const url = "http://127.0.0.1:" + server.port;
  fs.mkdirSync(path.join(home, "monland"));
  fs.writeFileSync(path.join(home, "monland", "device.json"), JSON.stringify({ url, token: "t", name: "box" }));
  const device = Bun.spawn(["bun", path.join(ROOT, "ops/cli.ts"), "device", url], { env: { ...process.env, HOME: home, MONLAND_DIR: path.join(home, "data"), XDG_CONFIG_HOME: home }, stdio: ["ignore", "ignore", "ignore"] });
  try {
    await until("the end taken", () => fs.existsSync(path.join(home, "data", "commands", "r1", "told")));
    expect(told).toEqual(["end r1", "end r1", "end r1"]);
  } finally {
    device.kill("SIGKILL");
    await server.stop(true);
  }
});
