import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { get, parse } from "../../lib/json.ts";
import { process_name } from "../../lib/proc.ts";
import type { Answer } from "../../protocol/app.ts";
import type { RunningPage } from "../../protocol/command.ts";
import { chat, down, due, fake, gate, Monland, procs, repo, ROOT, scheduled, SUB, tag, until, waiting } from "../rig.ts";
import { stuck } from "../stuck.ts";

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

async function job(k: Monland, t: string): Promise<{ child: string }> {
  const child = "sleep 7" + String(Bun.hash.crc32(t) % 1e6);
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "setsid " + child + " > /dev/null 2>&1 & " + gate(t), timeout: 1, name: "Job " + t }]] });
  await k.tell(t + ": go");
  await until("the job", async () => {
    const { busy, bg } = await k.state();
    return !busy && bg.at(0);
  });
  return { child };
}

async function stop(k: Monland, t: string): Promise<string | undefined> {
  const { id } = await until("it listed", async () => {
    const { running } = (await k.api("GET", "/api/running")).json as RunningPage;
    return running.find((c) => c.name.includes(t));
  });
  return ((await k.api("POST", "/api/running/" + encodeURIComponent(id) + "/stop")).json as Answer).error;
}

const ends = async (k: Monland) => (await chat(k)).map((m) => m.text).filter((x) => x.startsWith("[Job "));

test.concurrent("a job the user stops ends with the child that left its session, and its mon hears once that the user stopped it; with its device offline, Stop says so", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  const { child } = await job(k, t);
  await box.kill();
  await until("the device away", async () => await stop(k, t) === "The device box is offline, so it can't be stopped now.");
  expect([waiting(t), procs().some((p) => p.cmd === child)]).toEqual([true, true]);

  box.start();
  await until("the stop taken", async () => await stop(k, t) === undefined);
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

type InCall = { k: Monland; box: Awaited<ReturnType<Monland["device"]>>; t: string; turn: number; open: () => void; ran: () => string };

// a mon's command in the middle of its call; turn: the process its turn runs in
async function in_call(more: Record<string, unknown> = {}): Promise<InCall> {
  const k = await Monland.up(more);
  const box = await k.device("box");
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "echo x >> ran-" + t + "; " + gate(t) }]] });
  await k.tell(t + ": go");
  await until("the call's command", () => waiting(t));
  const turn = await until("its turn's process", () => procs().find((p) => p.cmd.includes(" hold " + k.dir + "/mons/"))?.pid);
  return { k, box, t, turn, open: () => fs.writeFileSync(path.join(box.scratch, k.mon, t), ""), ran: () => read(path.join(box.scratch, k.mon, "ran-" + t)) };
}

const RESTARTED = "The server restarted, cutting your turn: go on.";
const DIED = "The process running your turn died, cutting your turn: go on.";
const GOES_ON = /^Your command on box goes on as job (j\d+), which reports back when it ends: don't start it again\.$/;

const notes = async (k: Monland) => (await chat(k)).filter((m) => m.kind === "note").map((m) => m.text);

const quiet = (k: Monland) => until("nothing at work", async () => {
  const { busy, bg, queue } = await k.state();
  return !busy && bg.length === 0 && queue.length === 0;
});

for (const [name, more] of [["api", {}], ["claude code", SUB]] as const) {
  for (const restarts of [false, true]) {
    test.concurrent(name + ": a command whose turn's process is killed" + (restarts ? " with the server" : "") + " in the middle of its call goes on as a job: the mon is told so and why its turn was cut, and hears its end once", async () => {
      const { k, t, turn, open, ran } = await in_call(more);
      if (restarts) {
        await k.kill();
      }
      process.kill(turn, "SIGKILL");
      if (restarts) {
        await k.start();
        await k.login();
      }

      const { id } = await until("it in Running", async () => (await k.state()).bg.at(0));
      const why = restarts ? RESTARTED : DIED;
      const [goes_on, ...then] = await until("the mon told", async () => (await notes(k)).includes(why) && notes(k));
      expect([GOES_ON.exec(goes_on)?.[1], then]).toEqual([id, [why]]);
      expect(waiting(t)).toBe(true);
      open();
      await until("the word of its end", async () => (await ends(k)).length > 0);
      await quiet(k);
      const [told, ...again] = await ends(k);
      expect(told).toStartWith("[Job " + id + "] box: exit 0 in ");
      expect(told).toContain(t + "-done");
      expect([again, ran(), await notes(k)]).toEqual([[], "x\n", [goes_on, why]]);
      await k.tell(t + ": and then?");
      expect((await until("its next request", async () => (await fake.last(t + ": and then?")).map((m) => m.text).join("\n") || null))).toContain(goes_on);
    }, 60e3);
  }
}

// a mon's command its device doesn't get: sent to it, held still, or not
// even sent, the device being away
async function not_got(sent: boolean): Promise<Omit<InCall, "open">> {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  sent ? process.kill(box.proc?.pid ?? 0, "SIGSTOP") : await box.kill();
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "echo x >> ran-" + t }]] });
  await k.tell(t + ": go");
  await until("the call noted", () => fs.globSync(k.dir + "/mons/*/turns/*/calls.jsonl").some((file) => read(file).includes(t)));
  await until("it sent", () => !sent || !read(path.join(k.dir, "mons", k.mon, "chat.json")).includes('"sent":[]'));
  await box.kill();
  const turn = await until("its turn's process", () => procs().find((p) => p.cmd.includes(" hold " + k.dir + "/mons/"))?.pid);
  return { k, box, t, turn, ran: () => read(path.join(box.scratch, k.mon, "ran-" + t)) };
}

for (const restarts of [1, 2]) {
  test.concurrent("a command sent to a device that never read it, whose turn dies with the server" + (restarts === 1 ? "" : ", itself restarted again before the device is back") + ", is told once as never started, and never runs", async () => {
    const { k, box, turn, ran } = await not_got(true);
    for (let n = 0; n < restarts; n++) {
      await k.kill();
      if (n === 0) {
        process.kill(turn, "SIGKILL");
      }
      await k.start();
      await k.login();
      await until("the mon told it goes on", async () => (await notes(k)).some((x) => GOES_ON.test(x)));
    }
    expect(await ends(k)).toEqual([]);

    for (let times = 0; times < 2; times++) {
      box.forget();
      box.start();
      await until("the device back", () => box.used());
      await until("the word of it", async () => (await ends(k)).length > 0);
      await quiet(k);
      await box.kill();
    }
    const id = (await notes(k)).flatMap((x) => GOES_ON.exec(x)?.[1] ?? []).join();
    expect([await ends(k), ran()]).toEqual([["[Job " + id + "] box: it never started: start it again if it's still needed."], ""]);
  }, 60e3);
}

test.concurrent("a command that waits for its device as the server and its turn die is told at once as not started, and never runs", async () => {
  const { k, box, turn, ran } = await not_got(false);
  await k.kill();
  process.kill(turn, "SIGKILL");
  await k.start();
  await k.login();

  await until("the mon told", async () => (await notes(k)).length === 2);
  box.forget();
  box.start();
  await until("the device back", () => box.used());
  await quiet(k);
  expect([(await notes(k)).toSorted(), await ends(k), ran()]).toEqual([[RESTARTED, "Your command on box answered as your turn was cut:\nStopped before it started."], [], ""]);
}, 60e3);

test.concurrent("a computer's restart in the middle of a call: the mon hears once that its command was cut off", async () => {
  const { k, box, t, turn, ran } = await in_call();
  await k.kill();
  await box.kill();
  box.end();
  process.kill(turn, "SIGKILL");
  await until("all of it gone", () => !waiting(t));
  await k.start();
  await k.login();
  box.start();

  await until("the word of its end", async () => (await ends(k)).length > 0);
  await quiet(k);
  const [told, ...more] = await ends(k);
  expect(told).toContain("cut off: the computer restarted");
  expect([more, ran()]).toEqual([[], "x\n"]);
});

// (the turn's process is held still, so it can't take the result)
for (const when of ["before the server's restart", "after it", "with no restart"] as const) {
  test.concurrent("a command's result that comes " + when + " to a turn whose process dies before it takes it is told to the mon, once", async () => {
    const { k, t, turn, open, ran } = await in_call();
    const noted = () => until("its result with the server", () => fs.globSync(k.dir + "/mons/*/turns/*/calls.jsonl").some((file) => read(file).includes(t + "-done\\n(exit 0")));
    const restart = async () => {
      await k.kill();
      await k.start();
      await k.login();
    };
    process.kill(turn, "SIGSTOP");
    if (when === "after it") {
      await restart();
    }
    open();
    await noted();
    if (when === "before the server's restart") {
      await restart();
    }
    process.kill(turn, "SIGKILL");

    const why = when === "with no restart" ? DIED : /^The (server restarted|process running your turn died), cutting your turn: go on\.$/;
    const [answered] = await until("the mon told", async () => (await notes(k)).length === 2 && notes(k));
    await quiet(k);
    expect(answered).toMatch(new RegExp("^Your command on box answered as your turn was cut:\n" + t + "-done\n\\(exit 0 in .* s\\)$"));
    expect([await notes(k), await ends(k), ran()]).toEqual([[answered, expect.stringMatching(why)], [], "x\n"]);
  }, 60e3);
}

test.concurrent("a turn the user stops stops its command, also one started before the server's restart that its process hasn't asked for since", async () => {
  const { k, t, turn } = await in_call();
  process.kill(turn, "SIGSTOP");
  await k.kill();
  await k.start();
  await k.login();
  expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon)).status).toBe(200);

  await until("the command stopped", () => !waiting(t));
  process.kill(turn, "SIGKILL");
  await quiet(k);
  expect([(await notes(k)).filter((x) => x.startsWith("Your command")), await ends(k)]).toEqual([[], []]);
});

for (const before of [false, true]) {
  test.concurrent("a turn the user stops while its device is away stops its command once the device is back, also when the server restarted " + (before ? "before and after the stop" : "in between"), async () => {
    const { k, box, t } = await in_call();
    await box.kill();
    if (before) {
      await k.kill();
      await k.start();
      await k.login();
      // its turn's process asks for the call again
      await Bun.sleep(1000);
    }
    expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon)).status).toBe(200);
    await until("the turn over", async () => !(await k.state()).busy);
    await k.kill();
    await k.start();
    await k.login();
    expect(waiting(t)).toBe(true);

    box.start();
    await until("the command stopped", () => !waiting(t));
    await until("the word of its end", async () => (await ends(k)).length > 0);
    await quiet(k);
    expect([(await ends(k)).map((x) => x.replace(/^\[Job j\d+\] (.*) in \d+ s, .*$/s, "$1")), fs.existsSync(path.join(k.dir, "stops.json"))]).toEqual([["box: stopped by the user"], false]);
  });
}

test.concurrent("a run timer's run the user stops is told to its mon at once, however many failures it takes to hear of one", async () => {
  const k = await Monland.up();
  await k.device("box");
  const t = tag();
  const timer = await scheduled(k, t, gate(t), { failures: 5 });
  await due(k, timer);
  await until("its run", async () => waiting(t) && (await k.state()).bg.at(0));

  expect(await stop(k, t)).toBeUndefined();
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

  await job(k, after);
  expect(await stop(k, after)).toBeUndefined();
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

for (const who of ["a mon's", "a submon's"] as const) {
  test.concurrent("a server that " + who + " shell command leaves running holds up neither its result nor the line, is listed under that command through a restart of all of Monland, and Stop ends it and tells who ran it", async () => {
    const k = await Monland.up();
    const box = await k.device("box");
    const [t, next] = [tag(), tag()];
    const calls: Array<[string, unknown]> = [["shell", { device: "box", command: "(" + gate(t) + ") > /dev/null 2>&1 & echo up-" + t, name: "Serve " + t, when: "alone", needs: 0 }]];
    const then: Array<[string, unknown]> = [["shell", { device: "box", command: "echo next-" + next, name: "Next " + next, when: "alone", needs: 0 }]];
    const named = (list: Array<[string, unknown]>) => (who === "a mon's" ? list : list.map(([name, input]): [string, unknown] => ["mcp__monland__" + name, input]));
    await fake.next("up-" + t, { what: "tool", calls: named(then) });
    await fake.next("next-" + next, { what: "reply", text: "both ran " + t });
    let submon: string | undefined;
    if (who === "a mon's") {
      await fake.next(t + ": go", { what: "tool", calls: named(calls) });
      await k.tell(t + ": go");
      await until("both results", async () => (await chat(k)).some((m) => m.kind === "reply" && m.text === "both ran " + t));
    } else {
      await fake.next(t + ": work", { what: "tool", calls: named(calls) });
      const s = await k.work("submon", "worker-" + t, t + ": work", repo());
      await s.status("done");
      submon = s.id;
    }

    const rows = async () => ((await k.api("GET", "/api/running?mon=" + k.mon)).json as RunningPage).running.filter((r) => r.name.includes(t));
    const [row] = await until("it in the list", async () => (await rows()).length > 0 && await rows());
    expect(row).toMatchObject({ name: "Serve " + t, left: true, ...(submon === undefined ? {} : { submon }) });
    expect((await k.api("GET", "/api/ended?ask=" + encodeURIComponent(JSON.stringify({ words: t })))).json).toMatchObject({ rows: [] });
    expect((await k.state()).bg).toEqual([]);

    await box.kill();
    await k.kill();
    await k.start();
    await k.login();
    box.start();
    await until("it listed again, with its use", async () => (await rows()).at(0)?.use != null);
    expect(waiting(t)).toBe(true);
    expect(await stop(k, t)).toBeUndefined();
    await until("it gone", async () => !waiting(t) && (await rows()).length === 0);
    const over = await until("it among the ended", async () => ((await k.api("GET", "/api/ended?ask=" + encodeURIComponent(JSON.stringify({ words: t })))).json as { rows: Array<{ how: object }> }).rows.at(0));
    expect(over.how).toEqual({ $: "stopped", by: "owner" });
    const said = "what this command left running was stopped by the user: (" + gate(t);
    if (submon === undefined) {
      await until("its mon told", async () => (await ends(k)).some((x) => x.includes(said)));
    } else {
      await until("the submon told", async () => (await fake.last(said)).length > 0);
    }
  }, 90e3);
}

for (const [by, over] of [["its mon", true], ["the user", false]] as const) {
  test.concurrent("a submon stopped by " + by + " with a command that can't be ended " + (over ? "all of, whose shell ended before" : "all of") + ": its mon is told what still runs", async () => {
    const k = await Monland.up();
    const box = await k.device("box");
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
    const s = await k.work("submon", "worker-" + t, t + ": work", repo());
    await until("it at work", () => waiting(t));
    await box.kill();
    const id = "stuck-" + t;
    const dir = path.join(box.home, ".monland", "commands", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "command.json"), JSON.stringify({ id, mon: k.mon, submon: s.id, command: "make " + t, cwd: box.home, device: "box", since: Date.now(), unit: "monland-cmd-" + id }));
    const roots = Bun.spawn(["sleep", "665"]);
    const keeper = stuck(dir, process_name(roots.pid), over);
    try {
      await until("its socket", () => fs.existsSync(path.join(dir, "sock")));
      box.start();
      await until("it in the list", async () => ((await k.api("GET", "/api/running")).json as RunningPage).running.some((r) => r.id === id && (r.left === true) === over));
      if (by === "its mon") {
        await fake.next(t + ": stop", { what: "tool", calls: [["submon", { action: "stop", name: s.name }]] });
        await k.tell(t + ": stop");
      } else {
        await k.api("POST", "/api/submons/" + s.id + "/stop");
      }
      const said = "stopped by " + by;
      const told = await until("its mon told", async () => (await ends(k)).find((x) => x.includes(said)));
      expect(told).toContain(", but not all of it: sleep (pid " + roots.pid + ") couldn't be ended and still runs");
    } finally {
      keeper.kill();
      roots.kill();
    }
  }, 60e3);
}
