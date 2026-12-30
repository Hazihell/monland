import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import type { EndedAsk, EndedPage, RunningPage } from "../../protocol/command.ts";
import { Load } from "../load.ts";
import { chat, down, fake, gate, Monland, procs, repo, ROOT, tag, until, waiting } from "../rig.ts";

afterAll(down);

const GB = 2 ** 30;
const SOON = 8000;

type Box = Awaited<ReturnType<Monland["device"]>>;
type Rig = { k: Monland; load: Load; box: Box };

async function rig(): Promise<Rig> {
  const load = new Load();
  await load.ready;
  const k = await Monland.up({}, ROOT, {}, [], load.under);
  return { k, load, box: await k.device("box") };
}

const texts = async (k: Monland) => (await chat(k)).map((m) => m.text);
const told = async (k: Monland, words: string) => (await texts(k)).filter((x) => x.startsWith("[Job ") && x.includes(words)).length;
const rows = async (k: Monland) => ((await k.api("GET", "/api/running?")).json as RunningPage).running;
const ends = async (k: Monland, ask: EndedAsk) => ((await k.api("GET", "/api/ended?ask=" + encodeURIComponent(JSON.stringify(ask)))).json as EndedPage).rows;
const row = (k: Monland, name: string) => until(name + " in the list", async () => (await rows(k)).find((r) => r.name === name), 15000);
const open = ({ k, box }: Rig, t: string) => fs.writeFileSync(path.join(box.scratch, k.mon, t), "");
const idle = (k: Monland) => until("nothing at work", async () => !(await k.state()).busy);

async function call(k: Monland, input: object): Promise<string> {
  const t = tag();
  await idle(k);
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", ...input }]] });
  await k.tell(t + ": go");
  return await until("its result", async () => {
    const all = await texts(k);
    const mine = all.slice(all.findIndex((x) => x.includes(t + ": go")) + 1);
    return !(await k.state()).busy && mine.find((x) => /\((exit|waits|moved|killed|stopped|cut)|^Not started|^CPU /m.test(x));
  }, 20000);
}

function cut_server(box: Box, t: string): void {
  procs().filter((p) => p.cmd.includes("serve-" + t) || (/ keep .*\/commands\//.test(p.cmd) && p.cmd.includes(box.home))).forEach((p) => process.kill(p.pid, "SIGKILL"));
}

function made_heavy(data: string, used = { cores: 4, memory: 3 * GB }): void {
  const [last] = fs.globSync(path.join(data, "room", "last", "*"));
  fs.writeFileSync(path.join(last, "end.json"), JSON.stringify({ since: 1000, at: 91_000, how: { $: "exit", code: 0 }, used }));
}

test.concurrent("with the processor full and memory free, room, alone with nothing else in line, and a heavy command with no choice all start at once, a mon's and a submon's; the figures still tell the processor", async () => {
  const { k, load, box } = await rig();
  load.busy = 1;
  const command = "sleep 2.2; echo ran";
  expect(await call(k, { command })).toContain("(exit 0");
  made_heavy(path.join(box.home, ".monland"));
  expect(await call(k, { command, when: "look" })).toMatch(/^CPU 100% of \d+ cores, memory 12\.0 GB free[^]*This command last time: 1 min, 4\.0 cores, 3\.0 GB at most\.$/m);
  expect(await call(k, { command })).toContain("ran\n(exit 0");
  for (const when of ["room", "alone"]) {
    expect(await call(k, { command: "echo " + when, when, timeout: 1 })).toMatch(new RegExp(when + "\\n\\(exit 0 in 0\\.\\d s\\)"));
  }

  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: ["room", "alone"].map((when) => ["Bash", { command: "MONLAND_ROOM=" + when + " echo ran" }]) });
  const s = await k.work("submon", "worker", t + ": work", repo());
  await s.status("done");
  expect(s.logged().flatMap(({ ev }) => (ev.k === "result" ? [ev.text] : []))).toEqual(["ran", "ran"]);
}, 60e3);

test.concurrent("one that took much processor time and little memory last time starts at once with no choice, also with memory short", async () => {
  const { k, load, box } = await rig();
  const command = "sleep 2.2; echo ran";
  await call(k, { command });
  made_heavy(path.join(box.home, ".monland"), { cores: 8, memory: GB / 4 });
  [load.busy, load.free] = [1, 0.5];
  await Bun.sleep(300);
  expect(await call(k, { command })).toContain("ran\n(exit 0");
}, 60e3);

test.concurrent("with memory short, a command that chose room waits and its call says so, a quick one beside it starts at once, and once memory is free it starts within seconds; its mon hears of its start and of its end, once each", async () => {
  const its = await rig();
  const { k, load } = its;
  const t = tag();
  load.free = 1;
  expect(await call(k, { command: gate(t), name: "Big " + t, when: "room", timeout: 1 })).toMatch(/^\(waits for room as job j\d+; a message tells you when it starts, and one when it ends\)$/m);
  expect(await call(k, { command: "echo quick-" + t })).toMatch(new RegExp("quick-" + t + "\\n\\(exit 0 in 0\\.\\d s\\)"));
  expect(await row(k, "Big " + t)).toMatchObject({ waits: true });
  expect(waiting(t)).toBe(false);

  const freed = Date.now();
  load.free = 12;
  await until("it at work", () => waiting(t), SOON);
  expect(Date.now() - freed).toBeLessThan(SOON);
  await until("its start told", async () => await told(k, "started, after waiting") === 1);
  expect((await row(k, "Big " + t)).waits).toBe(false);
  open(its, t);
  await until("its end told", async () => await told(k, t + "-done") === 1);
  await idle(k);
  expect([await told(k, "started, after waiting"), await told(k, t + "-done")]).toEqual([1, 1]);
}, 60e3);

test.concurrent("a call that waited in line before it ran, moved to the background or was stopped says how long", async () => {
  const its = await rig();
  const { k, load } = its;
  const t = tag();
  load.free = 1;
  const short = call(k, { command: "echo short-" + t, when: "room", timeout: 20 });
  await until("it in line", async () => (await rows(k)).some((r) => r.waits === true));
  await Bun.sleep(3000);
  load.free = 12;
  expect(await short).toMatch(new RegExp("short-" + t + "\\n\\(exit 0 in 0\\.\\d s, after \\d+ s in line\\)"));

  load.free = 1;
  const long = call(k, { command: gate(t), when: "room", timeout: 10 });
  await until("it in line", async () => (await rows(k)).some((r) => r.waits === true));
  await Bun.sleep(3000);
  load.free = 12;
  expect(await long).toMatch(/\(moved to the background after \d+ s as job j\d+, pid \d+, after \d+ s in line, output in /);
  open(its, t);

  load.free = 1;
  const never = call(k, { command: "echo never", when: "room", timeout: 15 });
  const { id } = await until("it in line", async () => (await rows(k)).find((r) => r.waits === true));
  await Bun.sleep(3000);
  await k.api("POST", "/api/running/" + id + "/stop");
  expect(await never).toMatch(/\(stopped by the user before it started, after [2-9] s in line\)/);
}, 60e3);

test.concurrent("the line keeps its order over a restart of the server and the device: one that wants the computer alone runs with nothing from the line beside it, and none that came later passes it", async () => {
  const its = await rig();
  const { k, load, box } = its;
  const [first, alone, later] = [tag(), tag(), tag()];
  load.free = 1;
  for (const [t, when, needs] of [[first, "room", undefined], [alone, "alone", undefined], [later, "room", 0]] as const) {
    await call(k, { command: gate(t), when, timeout: 1, ...(needs === undefined ? {} : { needs }) });
  }
  box.proc?.kill("SIGKILL");
  await box.proc?.exited;
  await k.kill("SIGKILL");
  await k.start();
  await k.login();
  box.start();
  await until("all three in the list", async () => (await rows(k)).filter((r) => r.waits === true).length === 3, 15000);

  load.free = 12;
  const at_work = () => [first, alone, later].map(waiting);
  await until("the first at work", () => waiting(first), SOON);
  await Bun.sleep(5000);
  expect(at_work()).toEqual([true, false, false]);
  open(its, first);
  await until("the second at work", () => waiting(alone), SOON);
  await Bun.sleep(5000);
  expect(at_work()).toEqual([false, true, false]);
  open(its, alone);
  await until("the third at work", () => waiting(later), SOON);
  open(its, later);
  await until("their starts and ends told", async () => await told(k, "started, after waiting") === 3 && await told(k, "exit 0") === 3);
}, 90e3);

function waited(data: string, minutes: number): void {
  const at = new Date(Date.now() - minutes * 60e3);
  fs.globSync(path.join(data, "room", "line", "*")).forEach((file) => fs.utimesSync(file, at, at));
}

test.concurrent("with memory short, the mon of the first in line is told once, after 10 minutes, that it holds the line, with the figures, also over a restart; the next one's mon isn't; once it stops the first, the next one starts", async () => {
  const its = await rig();
  const { k, load, box } = its;
  const [first, next] = [tag(), tag()];
  const data = path.join(box.home, ".monland");
  load.free = 1;
  await call(k, { command: gate(first), name: "Big " + first, when: "room", needs: 9, timeout: 1 });
  await call(k, { command: gate(next), name: "Small " + next, when: "room", needs: 0, timeout: 1 });
  waited(data, 9.5);
  await Bun.sleep(3000);
  expect(await told(k, "it holds the line")).toBe(0);
  waited(data, 10);
  await until("it told", async () => await told(k, "it holds the line") === 1);
  const text = (await texts(k)).find((x) => x.includes("it holds the line")) ?? "";
  expect(text).toMatch(new RegExp("^\\[Job j\\d+\\] box: first in line for 10 min, and the 9\\.0 GB of memory it needs isn't free, so it holds the line\\. Stop it \\(kill -INT \\d+\\), or stop it and run it again with now as your choice if you judge that it fits\\.\\nCPU \\d+% of \\d+ cores, memory 1\\.0 GB free of 16\\.0 GB[^]*\\nWaits, first in line first:\\n- Big " + first + " \\(yours, room, waits [^\\n]*\\n- Small " + next));

  box.proc?.kill("SIGKILL");
  await box.proc?.exited;
  await k.kill("SIGKILL");
  await k.start();
  await k.login();
  box.start();
  await until("both in the list", async () => (await rows(k)).filter((r) => r.waits === true && r.away !== true).length === 2, 15000);
  waited(data, 60);
  await Bun.sleep(3000);
  expect([await told(k, "it holds the line"), waiting(next)]).toEqual([1, false]);

  await call(k, { command: "kill -INT " + (/-INT (\d+)/.exec(text)?.[1] ?? "") });
  await until("the next one at work", () => waiting(next), SOON);
  await until("the stop told", async () => await told(k, "stopped by its mon before it started") === 1);
  expect([waiting(first), await told(k, "it holds the line")]).toEqual([false, 1]);
  open(its, next);
}, 90e3);

test.concurrent("a call that waits in line for long ends once its command holds the line, so its mon hears of it", async () => {
  const { k, load, box } = await rig();
  const t = tag();
  load.free = 1;
  const said = call(k, { command: gate(t), name: t, when: "room", timeout: 600 });
  await row(k, t);
  expect((await k.state()).busy).toBe(true);
  waited(path.join(box.home, ".monland"), 10);
  expect(await said).toContain("(waits for room as job");
  await until("it told", async () => await told(k, "it holds the line") === 1);
  await k.api("POST", "/api/running/" + (await row(k, t)).id + "/stop");
}, 60e3);

test.concurrent("a mon whose call waits in line behind its own first command hears at once that this one holds the line", async () => {
  const { k, load, box } = await rig();
  const [first, second] = [tag(), tag()];
  load.free = 1;
  await call(k, { command: gate(first), name: first, when: "room", needs: 9, timeout: 1 });
  const said = call(k, { command: gate(second), name: second, when: "room", needs: 0, timeout: 600 });
  await row(k, second);
  waited(path.join(box.home, ".monland"), 10);
  expect(await said).toContain("(waits for room as job");
  await until("it told", async () => await told(k, "it holds the line") === 1);
  for (const name of [second, first]) {
    await k.api("POST", "/api/running/" + (await row(k, name)).id + "/stop");
  }
}, 60e3);

test.concurrent("a mon isn't told that its command holds the line once this one runs, though Monland was down in between", async () => {
  const its = await rig();
  const { k, load, box } = its;
  const t = tag();
  const data = path.join(box.home, ".monland");
  load.free = 1;
  await call(k, { command: gate(t), name: t, when: "room", needs: 9, timeout: 1 });
  await k.kill("SIGKILL");
  waited(data, 10);
  await until("its notice kept", () => fs.globSync(path.join(data, "commands", "*", "holds")).length === 1, SOON);
  load.free = 12;
  await until("it at work", () => waiting(t), SOON);
  await k.start();
  await k.login();
  await until("its start told", async () => await told(k, "started, after waiting") === 1, 30000);
  expect(await told(k, "it holds the line")).toBe(0);
  open(its, t);
}, 90e3);

test.concurrent("a server that stays on and holds the line again after a restart of the computer is told of again", async () => {
  const { k, load, box } = await rig();
  const t = tag();
  const data = path.join(box.home, ".monland");
  load.free = 1;
  await call(k, { command: gate(t), name: t, when: "room", needs: 9, stays: true, timeout: 1 });
  waited(data, 10);
  await until("it told", async () => await told(k, "it holds the line") === 1);
  await box.kill();
  box.end();
  const [file] = fs.globSync(path.join(data, "commands", "*", "command.json"));
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"since":\d+/, '"since":1000'));
  box.start();
  await until("it in line again", async () => (await rows(k)).some((r) => r.name === t && r.waits === true && r.away !== true), 20000);
  await until("its place", () => fs.globSync(path.join(data, "room", "line", "*")).length === 1);
  await Bun.sleep(1500);
  waited(data, 10);
  await until("it told again", async () => await told(k, "it holds the line") === 2, SOON);
  await k.api("POST", "/api/running/" + (await row(k, t)).id + "/stop");
}, 90e3);

test.concurrent("a submon's own command that began is stopped, with all it would do next, by the kill that the submon was told of", async () => {
  const { k, load } = await rig();
  const t = tag();
  load.free = 1;
  const command = "MONLAND_ROOM=room sleep 6; echo done > finished-" + t;
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command, run_in_background: true }]] });
  const { worktree } = await k.work("submon", "worker", t + ": work", repo());
  const { id } = await until("it in the list", async () => (await rows(k)).find((r) => r.waits === true), 15000);
  waited(k.dir, 10);
  const pid = await until("the submon told", async () => /-INT (\d+)/.exec((await fake.last("The command: " + command)).map((m) => m.text).join("\n"))?.[1]);
  load.free = 12;
  await until("it at work", async () => (await rows(k)).some((r) => r.id === id && r.waits !== true), SOON);
  process.kill(Number(pid), "SIGINT");
  const end = await until("its end", async () => (await ends(k, { ids: [id] })).at(0));
  expect(end.how).toEqual({ $: "stopped", by: "mon" });
  expect(end.at - end.since).toBeLessThan(5000);
  await Bun.sleep(6000);
  expect(fs.existsSync(path.join(worktree, "finished-" + t))).toBe(false);
}, 60e3);

test.concurrent("a submon is told once that its own command holds the line, also over a restart of the server", async () => {
  const { k, load } = await rig();
  const t = tag();
  load.free = 1;
  const command = "MONLAND_ROOM=room " + gate(t);
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command, run_in_background: true }]] });
  await k.work("submon", "worker", t + ": work", repo());
  await until("it in the list", async () => (await rows(k)).some((r) => r.waits === true), 15000);
  waited(k.dir, 10);
  const read = async () => (await fake.last("The command: " + command)).map((m) => m.text).join("\n");
  const heard = async () => (await read()).split("it holds the line").length - 1;
  await until("the submon told", async () => await heard() === 1);
  await k.kill("SIGKILL");
  await k.start();
  await k.login();
  await until("it in the list again", async () => (await rows(k)).some((r) => r.waits === true), 15000);
  waited(k.dir, 60);
  await Bun.sleep(3000);
  expect(await heard()).toBe(1);

  const [{ id }] = (await rows(k)).filter((r) => r.waits === true);
  process.kill(Number(/-INT (\d+)/.exec(await read())?.[1]), "SIGINT");
  expect(await until("its end", async () => (await ends(k, { ids: [id] })).at(0))).toMatchObject({ waits: true, how: { $: "stopped", by: "mon" } });
}, 60e3);

test.concurrent("the user starts one that waits at once, and stops one, which never runs and whose mon is told", async () => {
  const its = await rig();
  const { k, load } = its;
  const [go, no] = [tag(), tag()];
  load.free = 1;
  await call(k, { command: gate(no), name: no, when: "room", timeout: 1 });
  await call(k, { command: gate(go), name: go, when: "alone", timeout: 1 });
  expect((await k.api("POST", "/api/running/" + (await row(k, go)).id + "/start")).json).toEqual({});
  await until("it at work", () => waiting(go));
  expect((await rows(k)).map((r) => r.name)).toContain(go);
  expect((await k.api("POST", "/api/running/" + (await row(k, no)).id + "/stop")).json).toEqual({});
  await until("the stop told", async () => await told(k, "stopped by the user before it started") === 1);
  const page = await until("its end in the list", async () => (await ends(k, { words: no })).at(0));
  expect(page).toMatchObject({ waits: true, how: { $: "stopped", by: "owner" } });
  expect((await k.api("GET", "/api/running/" + page.id)).status).toBe(200);
  load.free = 12;
  await Bun.sleep(3000);
  expect(waiting(no)).toBe(false);
  open(its, go);
}, 60e3);

test.concurrent("small ones run together with no limit to how many, and a big one waits while memory is short, though nothing else is in line", async () => {
  const its = await rig();
  const { k, load } = its;
  const small = Array.from({ length: 8 }, tag);
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: small.map((x) => ["shell", { device: "box", command: gate(x), timeout: 1 }]) });
  await k.tell(t + ": go");
  await until("all at work", () => small.every(waiting));
  small.forEach((x) => open(its, x));
  await until("all over", () => !small.some(waiting));

  load.free = 9;
  const big = tag();
  expect(await call(k, { command: gate(big), when: "room", needs: 10, timeout: 4 })).toContain("(waits for room");
  load.free = 12;
  await until("it at work", () => waiting(big), SOON);
  open(its, big);
}, 60e3);

test.concurrent("a command that took much memory last time and comes with no choice starts at once while that is free; else it gets the figures, once, and hasn't started; with a choice it does as that says", async () => {
  const { k, load, box } = await rig();
  const t = tag();
  const ran = path.join(box.scratch, k.mon, "ran-" + t);
  const times = () => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").length : 0);
  const command = "printf x >> " + ran + "; sleep 2.2";
  expect(await call(k, { command })).toContain("(exit 0");
  made_heavy(path.join(box.home, ".monland"));
  expect(await call(k, { command })).toContain("(exit 0");
  expect(times()).toBe(2);

  made_heavy(path.join(box.home, ".monland"));
  load.free = 1;
  await Bun.sleep(300);
  const no = await call(k, { command });
  expect(no).toMatch(/Not started: it took much memory last time, and that isn't free now\.\nCPU \d+% of \d+ cores, memory 1\.0 GB free of 16\.0 GB[^\n]*\nNo command runs\.\nThis command last time: 1 min, 4\.0 cores, 3\.0 GB at most\.\n/);
  expect(times()).toBe(2);
  expect(await call(k, { command, when: "look" })).toContain("This command last time: 1 min, 4.0 cores");
  expect(times()).toBe(2);
  expect(await call(k, { command, when: "now" })).toContain("(exit 0");
  expect(times()).toBe(3);

  made_heavy(path.join(box.home, ".monland"));
  expect(await call(k, { command })).toContain("Not started");
  await call(k, { command, when: "room", name: "Big " + t, timeout: 1 });
  await k.api("POST", "/api/running/" + (await row(k, "Big " + t)).id + "/stop");
  await until("its stop told", async () => await told(k, "stopped by the user before it started") === 1);
  expect(await call(k, { command })).toContain("This command last time: 1 min, 4.0 cores");
  expect(times()).toBe(3);
}, 90e3);

test.concurrent("a server that stays on, started in line, doesn't keep the line from the ones after it", async () => {
  const its = await rig();
  const { k } = its;
  const [server, alone] = [tag(), tag()];
  await call(k, { command: gate(server), when: "room", stays: true });
  await call(k, { command: gate(alone), when: "alone", timeout: 1 });
  await until("the next one at work", () => waiting(alone), 20e3);
  expect(waiting(server)).toBe(true);
  [server, alone].forEach((t) => open(its, t));
}, 60e3);

test.concurrent("the user stops a submon's command that waits: it never runs, and the submon has its result at once", async () => {
  const { k, load } = await rig();
  load.free = 1;
  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "MONLAND_ROOM=room echo x > ran-" + t }]] });
  const s = await k.work("submon", "worker", t + ": work", repo());
  const { id } = await until("it in the list", async () => (await rows(k)).find((r) => r.waits === true), 15000);
  expect((await k.api("POST", "/api/running/" + id + "/stop")).json).toEqual({});
  await until("its result", () => s.logged().some(({ ev }) => ev.k === "result" && ev.text.includes("(stopped by the user)")), 5000);
  load.free = 12;
  await Bun.sleep(3000);
  expect(fs.existsSync(path.join(s.worktree, "ran-" + t))).toBe(false);
}, 60e3);

test.concurrent("a submon's own shell takes the same choice before its command: it waits in the same line, then runs once; a heavy one with none gets the figures and hasn't started", async () => {
  const { k, load } = await rig();
  const t = tag();
  const command = "echo x >> ran-" + t + "; sleep 2.2; echo ran";
  const bash = (words: string) => ["Bash", { command: words }] as [string, unknown];
  await fake.next(t + ": work", { what: "tool", calls: [bash(command)] });
  const s = await k.work("submon", "worker", t + ": work", repo());
  await s.status("done");
  const runs = () => fs.readFileSync(path.join(s.worktree, "ran-" + t), "utf8");
  made_heavy(k.dir);

  load.free = 1;
  const [no, room] = [tag(), tag()];
  await fake.next(no + ": again", { what: "tool", calls: [bash(command)] });
  await s.say(no + ": again", no);
  await s.status("done");
  const results = () => s.logged().flatMap(({ ev }) => (ev.k === "result" ? [ev.text] : []));
  await until("its answer", () => results().at(-1)?.includes("Not started: it took much memory last time"));
  expect(results().at(-1)).toContain("MONLAND_ROOM=room");
  expect(runs()).toBe("x\n");

  await fake.next(room + ": again", { what: "tool", calls: [bash("MONLAND_ROOM=room " + command)] });
  await s.say(room + ": again", room);
  await until("it in the list", async () => (await rows(k)).some((r) => r.waits === true && r.submon === s.id), 15000);
  expect(runs()).toBe("x\n");
  load.free = 12;
  await until("its result", () => results().at(-1)?.includes("(waits for room)\nran"), 15000);
  expect(runs()).toBe("x\nx\n");
}, 90e3);

test.concurrent("a server set to stay on is listed so with its port, starts again after a restart of the computer but not of Monland, and stays off once it is stopped", async () => {
  const { k, box } = await rig();
  const t = tag();
  const starts = () => fs.readFileSync(path.join(box.scratch, k.mon, "starts-" + t), "utf8").length;
  const server = () => procs().filter((p) => p.cmd.includes("serve-" + t) && p.cmd.startsWith("bun")).length;
  const command = "printf x >> starts-" + t + "; bun -e 'console.log(Bun.serve({ port: 0, fetch: () => new Response() }).port) // serve-" + t + "'";
  await call(k, { command, name: "Preview " + t, stays: true });
  const port = await until("its port", async () => (await row(k, "Preview " + t)).port);
  expect(await row(k, "Preview " + t)).toMatchObject({ stays: true });
  expect((await fetch("http://127.0.0.1:" + port)).status).toBe(200);
  await box.kill();
  box.start();
  await until("it linked again", async () => (await row(k, "Preview " + t)).away !== true && (await row(k, "Preview " + t)).use !== null);
  expect([starts(), server()]).toEqual([1, 1]);

  const restarted = async () => {
    await box.kill();
    box.end();
    await until("all of it gone", () => server() === 0);
    const [file] = fs.globSync(path.join(box.home, ".monland", "commands", "*", "command.json"));
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"since":\d+/, '"since":1000'));
    box.start();
  };
  await restarted();
  await until("it back", () => server() === 1);
  expect(starts()).toBe(2);
  expect(await told(k, "cut off")).toBe(0);

  cut_server(box, t);
  await until("its cut told", async () => await told(k, "if the computer is going down, it starts again with it") === 1, 15000);
  expect(server()).toBe(0);
  const [cut] = fs.globSync(path.join(box.home, ".monland", "commands", "*", "revives"));
  fs.utimesSync(cut, 1, 1);
  await restarted();
  await until("it back again", () => server() === 1);
  expect(starts()).toBe(3);
  await until("it no longer listed as cut off", async () => (await ends(k, { cut: true })).length === 0);

  const { id } = await until("it in the list", async () => (await rows(k)).find((r) => r.name === "Preview " + t && r.use !== null));
  expect((await k.api("POST", "/api/running/" + id + "/stop")).json).toEqual({});
  await until("its stop told", async () => await told(k, "stopped by the user") === 1);
  await restarted();
  await until("the device back", async () => (await call(k, { command: "echo back" })).includes("back"));
  await Bun.sleep(1000);
  expect([starts(), server()]).toEqual([3, 0]);
}, 90e3);

test.concurrent("a server set to stay on that something killed is told of once, in its call if that still waits, and stays off after a restart of the computer", async () => {
  const { k, box } = await rig();
  const t = tag();
  const said = call(k, { command: "bun -e 'Bun.serve({ port: 0, fetch: () => new Response() }) // serve-" + t + "'", name: "Preview " + t, stays: true, timeout: 60 });
  const server = () => procs().filter((p) => p.cmd.includes("serve-" + t) && p.cmd.startsWith("bun")).length;
  await until("it on", () => server() === 1);
  await row(k, "Preview " + t);
  cut_server(box, t);
  expect(await said).toContain("(cut off: if the computer is going down, it starts again with it; if something killed it, it stays off)");
  await Bun.sleep(11e3);
  expect(await told(k, "cut off")).toBe(0);
  await box.kill();
  fs.globSync(path.join(box.home, ".monland", "commands", "*", "*")).forEach((file) => fs.utimesSync(file, 1, 1));
  box.start();
  expect(await call(k, { command: "echo back" })).toContain("back");
  expect(server()).toBe(0);
}, 60e3);

for (const [how, seen] of [["cut as the computer went down", true], ["cut by a power loss", false]] as const) {
  test.concurrent("a server set to stay on, " + how + ", comes back once there is room on a disk that was full as the computer started", async () => {
    const { k, box } = await rig();
    const t = tag();
    const server = () => procs().filter((p) => p.cmd.includes("serve-" + t) && p.cmd.startsWith("bun")).length;
    await call(k, { command: "bun -e 'Bun.serve({ port: 0, fetch: () => new Response() }) // serve-" + t + "'", name: "Preview " + t, stays: true });
    if (seen) {
      cut_server(box, t);
      await until("its cut told", async () => await told(k, "cut off") === 1, 15000);
    }
    await box.kill();
    box.end();
    await until("all of it gone", () => server() === 0);
    const [data, copy] = [path.join(box.home, ".monland"), path.join(box.home, "copy")];
    for (const cmd of [["cp", "-a", data, copy], ["mount", "-t", "tmpfs", "-o", "size=8m", "tmpfs", data], ["cp", "-a", copy + "/.", data]]) {
      expect(Bun.spawnSync(cmd).exitCode).toBe(0);
    }
    const [file] = fs.globSync(path.join(data, "commands", "*", "command.json"));
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"since":\d+/, '"since":1000'));
    fs.globSync(path.join(data, "commands", "*", "revives")).forEach((mark) => fs.utimesSync(mark, 1, 1));
    const fill = path.join(data, "fill");
    expect(() => fs.writeFileSync(fill, Buffer.alloc(9e6))).toThrow("ENOSPC");

    const device = box.start();
    await Bun.sleep(4000);
    expect([device.exitCode, server()]).toEqual([null, 0]);
    fs.rmSync(fill);
    await until("it back", () => server() === 1, 20000);
    if (!seen) {
      expect(await told(k, "cut off")).toBe(0);
    }
  }, 60e3);
}

test.concurrent("Stop of a submon ends what it has waiting on a device: it never starts, and is listed as stopped by the user", async () => {
  const its = await rig();
  const { k, load } = its;
  load.free = 1;
  const [t, beside] = [tag(), tag()];
  await fake.next(t + ": work", { what: "tool", calls: [["mcp__monland__shell", { device: "box", command: gate(t), name: "Big " + t, when: "room", timeout: 1 }], ["Bash", { command: gate(beside) }]] });
  const s = await k.work("submon", "worker", t + ": work", repo());
  const { id } = await row(k, "Big " + t);
  await until("its own beside it", () => waiting(beside));
  await k.api("POST", "/api/submons/" + s.id + "/stop");
  expect(await until("its end", async () => (await ends(k, { ids: [id] })).at(0))).toMatchObject({ waits: true, how: { $: "stopped", by: "owner" } });
  load.free = 12;
  await Bun.sleep(3000);
  expect(waiting(t)).toBe(false);
}, 60e3);

test.concurrent("a submon's command told to stop and to start in the same instant never started", async () => {
  const { k, load } = await rig();
  load.free = 1;
  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "MONLAND_ROOM=room echo x > ran-" + t }]] });
  const s = await k.work("submon", "worker", t + ": work", repo());
  const { id } = await until("it in the list", async () => (await rows(k)).find((r) => r.waits === true), 15000);
  const sock = net.createConnection(path.join(k.dir, "submon-commands", id, "sock"));
  await new Promise((ok) => sock.on("connect", ok));
  sock.write([{ $: "hello" }, { $: "stop", by: "owner" }, { $: "start" }].map((msg) => JSON.stringify(msg) + "\n").join(""));
  const end = await until("its end in the list", async () => (await ends(k, { ids: [id] })).at(0));
  expect(end).toMatchObject({ waits: true, how: { $: "stopped", by: "owner" } });
  expect(fs.existsSync(path.join(s.worktree, "ran-" + t))).toBe(false);
  sock.destroy();
}, 60e3);

test.concurrent("one that waited, then ran, and was cut while Monland was down, isn't said to have never started", async () => {
  const its = await rig();
  const { k, load, box } = its;
  const t = tag();
  load.free = 1;
  await call(k, { command: gate(t), name: t, when: "room", timeout: 1 });
  load.free = 12;
  await until("it at work", () => waiting(t), SOON);
  await box.kill();
  box.end();
  box.start();
  await until("its cut told", async () => await told(k, "cut off: the computer restarted or something killed it") === 1, 15000);
  const [end] = await ends(k, { words: t });
  expect(end).toMatchObject({ name: t, how: { $: "cut" } });
  expect(end.waits).not.toBe(true);
}, 60e3);
