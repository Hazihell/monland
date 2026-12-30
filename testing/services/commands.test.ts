import { DIR } from "../home.ts";
import { afterAll, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { Commands, stopped_by } from "../../core/commands/commands.ts";
import { get, parse, text_of } from "../../lib/json.ts";
import { end_all, process_name, sweep } from "../../lib/proc.ts";
import type { Command } from "../../protocol/command.ts";
import { device_name, mon_id } from "../ids.ts";
import { procs, ROOT, until } from "../rig.ts";
import { stuck } from "../stuck.ts";

const TOP = path.join(DIR, "commands");
const CLI = path.join(ROOT, "ops/cli.ts");
const NEVER = new AbortController().signal;

process.argv[1] = CLI;

afterAll(() => folders().forEach((id) => sweep(unit(id), "SIGKILL")));

function folders(): string[] {
  return fs.existsSync(TOP) ? fs.readdirSync(TOP) : [];
}

function file(id: string, name: string): string {
  const at = path.join(TOP, id, name);
  return fs.existsSync(at) ? fs.readFileSync(at, "utf8") : "";
}

function unit(id: string): string {
  return text_of(get(parse(file(id, "command.json")), "unit"));
}

function begin(id: string, command: string, env: Record<string, string | undefined> = process.env, mon = "m1"): string | null {
  return Commands.begin({ id, mon: mon_id(mon), command, cwd: DIR, device: device_name("box") }, { argv: ["/bin/sh", "-c", command], env });
}

async function ended(id: string): Promise<Command["state"]> {
  return until("its end", async () => {
    const state = (await Commands.wait(id, 0, NEVER))?.state;
    return state?.$ === "ended" && state;
  });
}

function runs(words: string): boolean {
  return procs().some((p) => p.cmd.includes(words) && !p.cmd.includes("/bin/sh -c"));
}

function left(id: string, files: Record<string, string> = {}): string {
  const dir = path.join(TOP, id);
  fs.mkdirSync(dir, { recursive: true });
  const record = { id, mon: "m1", command: "make", cwd: DIR, device: "box", since: 1000, unit: "monland-cmd-" + id };
  Object.entries({ "command.json": JSON.stringify(record), ...files }).forEach(([name, text]) => fs.writeFileSync(path.join(dir, name), text));
  return dir;
}

test("a request sent again starts nothing: it gets the command that runs, and once that ended its saved end and output, also after its mon was told", async () => {
  const go = path.join(DIR, "go-twice");
  const command = "echo ran; until [ -f " + go + " ]; do sleep 0.05; done; exit 3";
  expect(begin("twice", command)).toBeNull();
  expect(begin("twice", command)).toBeNull();
  expect((await Commands.wait("twice", 0, NEVER))?.state.$).toBe("running");

  fs.writeFileSync(go, "");
  expect(await ended("twice")).toMatchObject({ $: "ended", how: { $: "exit", code: 3 } });
  Commands.told("twice");
  expect(begin("twice", command)).toBeNull();
  expect(await ended("twice")).toMatchObject({ $: "ended", how: { $: "exit", code: 3 } });
  expect(Commands.output("twice").text).toBe("ran\n");
});

test("a command that ended began when it did while it ran", async () => {
  begin("since", "sleep 0.1");
  const running = Commands.list().find((c) => c.id === "since")?.state;
  expect(running?.$).toBe("running");
  expect((await ended("since")).since).toBe(running?.since ?? 0);
});

test("a command whose keeper is killed ends with it, is cut off, and isn't started again by its request", async () => {
  const command = "echo x >> " + DIR + "/ran-killed; sleep 611";
  begin("killed", command);
  await until("it runs", () => runs("sleep 611"));
  const keeper = procs().find((p) => p.cmd.endsWith(" keep " + path.join(TOP, "killed")));
  process.kill(keeper?.pid ?? 0, "SIGKILL");

  expect(await ended("killed")).toMatchObject({ $: "ended", how: { $: "cut" } });
  expect(runs("sleep 611")).toBe(false);
  Commands.told("killed");
  begin("killed", command);
  expect(await ended("killed")).toMatchObject({ $: "ended", how: { $: "cut" } });
  expect(fs.readFileSync(DIR + "/ran-killed", "utf8")).toBe("x\n");
});

test("at the start, a command with no end and no keeper, as a computer's restart leaves it, is cut off, one that ended has its end, and one its mon was told of isn't listed", async () => {
  left("lost");
  left("over", { "end.json": JSON.stringify({ since: 1000, at: 3000, how: { $: "exit", code: 0 } }) });
  left("blank", { "command.json": "" });
  left("known", { "end.json": JSON.stringify({ since: 1000, at: 3000, how: { $: "exit", code: 0 } }), told: "" });
  Commands.boot({ changed: () => {}, ended: () => {} });

  expect(await ended("lost")).toMatchObject({ $: "ended", since: 1000, how: { $: "cut" } });
  expect(await ended("over")).toEqual({ $: "ended", since: 1000, at: 3000, how: { $: "exit", code: 0 } });
  expect(Commands.list().map((c) => c.id)).not.toContain("known");
  expect(JSON.parse(file("lost", "end.json"))).toMatchObject({ how: { $: "cut" } });
  expect(folders()).toContain("blank");
  expect(begin("blank", "touch " + DIR + "/ran-blank")).toContain("can't be read");
  expect(fs.existsSync(DIR + "/ran-blank")).toBe(false);
});

test("Stop ends a command and all it started, a child that left its session too, and its end says who stopped it", async () => {
  for (const by of ["owner", "mon"] as const) {
    const secs = by === "owner" ? "621" : "622";
    begin("stop-" + by, "setsid sleep " + secs + " > /dev/null 2>&1 & sleep " + secs);
    await until("both run", () => procs().filter((p) => p.cmd === "sleep " + secs).length === 2);
    Commands.stop("stop-" + by, by);
    expect(await ended("stop-" + by)).toMatchObject({ $: "ended", how: { $: "stopped", by } });
    expect(runs("sleep " + secs)).toBe(false);
  }
});

test("its variables are in no file of its folder, nor in its keeper's own, once it runs", async () => {
  begin("secret", "sleep 631", { PATH: process.env.PATH, API_KEY: "s3cr3t-value" });
  await until("it runs", () => runs("sleep 631"));

  const kept = fs.readdirSync(path.join(TOP, "secret")).filter((name) => name !== "sock");
  expect(kept).toContain("command.json");
  expect(kept).not.toContain("start.json");
  expect(kept.filter((name) => file("secret", name).includes("s3cr3t-value"))).toEqual([]);
  expect(procs().filter((p) => p.cmd.includes("s3cr3t-value"))).toEqual([]);
  Commands.stop("secret", "owner");
  await ended("secret");
});

test("past 50 MB, an output keeps its first 10 and its last 20, and says how much is gone between", async () => {
  begin("long", "echo first; head -c 60000000 /dev/zero | tr '\\0' x; echo last");
  await ended("long");

  const text = file("long", "out.log");
  expect(text.length).toBeLessThan(51e6);
  expect(text.startsWith("first\nxxx")).toBe(true);
  expect(text.endsWith("xxx" + "last\n")).toBe(true);
  const [mark, gone] = /\n\[\.\.\. (\d+) bytes not kept \.\.\.\]\n/.exec(text) ?? [];
  expect(text.length - (mark?.length ?? 0) + Number(gone)).toBe(60000000 + "first\nlast\n".length);
}, 30000);

function keeper(id: string, argv: string[]): { dir: string; proc: Bun.Subprocess; exited: Promise<number> } {
  const dir = left(id);
  fs.writeFileSync(path.join(dir, "start.json"), JSON.stringify({ argv, cwd: DIR, env: { PATH: process.env.PATH }, unit: "monland-cmd-" + id, sock: path.join(dir, "sock") }));
  const proc = Bun.spawn(["bun", CLI, "keep", dir], { env: { ...process.env, MONLAND_HOLD: "monland-cmd-" + id }, stdio: ["ignore", "ignore", "ignore"] });
  return { dir, proc, exited: proc.exited };
}

test("a disk with no room leaves the command running to its end, which says that its output isn't whole", async () => {
  fs.mkdirSync(path.join(TOP, "full"), { recursive: true });
  fs.symlinkSync("/dev/full", path.join(TOP, "full", "out.log"));
  await keeper("full", ["/bin/sh", "-c", "echo a; sleep 0.2; echo b; touch " + DIR + "/full-ran; exit 4"]).exited;

  expect(JSON.parse(file("full", "end.json"))).toMatchObject({ how: { $: "exit", code: 4 }, unsaved: true });
  expect(fs.existsSync(DIR + "/full-ran")).toBe(true);
});

// what the first version's reader says and hears, word for word: a keeper of
// any later version must go on taking the one and saying the other
test("a keeper answers a reader of the first version, and passes over a message it doesn't know, as from a newer one", async () => {
  const k = keeper("reader", ["sleep", "641"]);
  const sock = await until("its socket", () => fs.existsSync(path.join(k.dir, "sock")) && net.createConnection(path.join(k.dir, "sock")));
  const heard: unknown[] = [];
  sock.setEncoding("utf8").on("data", (chunk: string) => heard.push(...chunk.split("\n").filter((l) => l !== "").map(parse)));
  sock.write('{"$":"priority","low":true}\n{"$":"hello","newer":1}\n');
  await until("its welcome", () => heard.some((m) => get(m, "$") === "welcome" && typeof get(m, "pid") === "number"));
  sock.write('{"$":"stop","by":"mon"}\n');
  const end = await until("its end", () => heard.find((m) => get(m, "$") === "end"));
  sock.write('{"$":"ack"}\n');

  expect(end).toMatchObject({ $: "end", end: { how: { $: "stopped", by: "mon" } } });
  expect(["since", "at"].map((at) => typeof get(get(end, "end"), at))).toEqual(["number", "number"]);
  await k.exited;
  expect(JSON.parse(file("reader", "end.json"))).toEqual(get(end, "end"));
});

const KEEPER = `
const [sock, before, end] = process.argv.slice(1);
require("node:net").createServer((s) => {
  s.setEncoding("utf8");
  s.on("error", () => {});
  s.on("data", (chunk) => {
    for (const line of chunk.split("\\n").filter((l) => l !== "")) {
      const msg = JSON.parse(line);
      if (msg.$ === "hello") {
        s.write(before + '{"$":"welcome","pid":77}\\n');
        setTimeout(() => s.write('{"$":"end","end":' + end + '}\\n'), 300);
      } else if (msg.$ === "ack") {
        process.exit(0);
      }
    }
  });
}).listen(sock);
`;

const KEEPERS = [
  { version: "the first version", id: "first", before: "", end: '{"since":1000,"at":3000,"how":{"$":"exit","code":2},"unsaved":false}', how: { $: "exit", code: 2 } },
  { version: "a newer version", id: "newer", before: '{"$":"tail","text":"x"}\n', end: '{"since":1000,"at":3000,"how":{"$":"exit","code":2,"why":"x"},"use":{"cpu":1}}', how: { $: "exit", code: 2 } },
  { version: "a newer version that ends in a way this one doesn't know", id: "strange", before: "", end: '{"since":1000,"at":3000,"how":{"$":"waiting"}}', how: { $: "cut" } },
] as const;

for (const { version, id, before, end, how } of KEEPERS) {
  test("a keeper of " + version + ", found at the start, is linked to again: its command runs on, and its end is taken and acked", async () => {
    const dir = left(id);
    const proc = Bun.spawn(["bun", "-e", KEEPER, path.join(dir, "sock"), before, end], { env: { ...process.env, MONLAND_HOLD: "monland-cmd-" + id }, stdio: ["ignore", "ignore", "ignore"] });
    await until("its socket", () => fs.existsSync(path.join(dir, "sock")));
    const stat = fs.readFileSync("/proc/" + proc.pid + "/stat", "utf8");
    fs.writeFileSync(path.join(dir, "monland-cmd-" + id + ".pid"), proc.pid + " " + stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] + " " + fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim());
    Commands.boot({ changed: () => {}, ended: () => {} });

    expect((await Commands.wait(id, 0, NEVER))?.state.$).toBe("running");
    expect(Commands.pid(id)).toBe(77);
    expect(await ended(id)).toMatchObject({ $: "ended", since: 1000, at: 3000, how });
    expect(await proc.exited).toBe(0);
  });
}

test("a command found at the start whose keeper answers runs on, even when what started it can't be asked", async () => {
  const dir = left("unasked");
  const proc = Bun.spawn(["bun", "-e", KEEPER, path.join(dir, "sock"), "", '{"since":1000,"at":3000,"how":{"$":"exit","code":0}}'], { stdio: ["ignore", "ignore", "ignore"] });
  await until("its socket", () => fs.existsSync(path.join(dir, "sock")));
  Commands.boot({ changed: () => {}, ended: () => {} });

  expect(await ended("unasked")).toMatchObject({ $: "ended", how: { $: "exit", code: 0 } });
  expect(await proc.exited).toBe(0);
});

test("a file among the commands' folders, as a file manager leaves one, is passed over", () => {
  const stray = ["notes.txt", ".DS_Store"].map((name) => path.join(TOP, name));
  fs.mkdirSync(TOP, { recursive: true });
  stray.forEach((file) => fs.writeFileSync(file, "x"));
  left("d30", { "end.json": "{}", told: "" });
  fs.utimesSync(path.join(TOP, "d30", "end.json"), 1, 1);
  Commands.boot({ changed: () => {}, ended: () => {} });
  Commands.limit({ days: 14, gb: 1 });

  expect([...stray, path.join(TOP, "d30")].map((file) => fs.existsSync(file))).toEqual([true, true, false]);
  stray.forEach((file) => fs.rmSync(file));
});

test("an ended command its mon was told of is kept the days and up to the GB set, oldest gone first, 0 being no limit; one not told yet stays", () => {
  const aged = (id: string, days: number, told: boolean, size = 0) => {
    const dir = left(id, { "end.json": "{}", ...(told ? { told: "" } : {}) });
    fs.writeFileSync(path.join(dir, "out.log"), "");
    fs.truncateSync(path.join(dir, "out.log"), size);
    const at = new Date(Date.now() - days * 864e5);
    fs.utimesSync(path.join(dir, "end.json"), at, at);
  };
  aged("d20", 20, true);
  aged("d20-untold", 20, false);
  aged("d13", 13, true, 0.7e9);
  aged("d5", 5, true, 0.6e9);
  aged("d1", 1, true, 0.3e9);
  const kept = () => folders().filter((id) => /^d\d/.test(id)).sort();

  Commands.limit({ days: 0, gb: 0 });
  expect(kept()).toEqual(["d1", "d13", "d20", "d20-untold", "d5"]);
  Commands.limit({ days: 14, gb: 0 });
  expect(kept()).toEqual(["d1", "d13", "d20-untold", "d5"]);
  Commands.limit({ days: 14, gb: 1 });
  expect(kept()).toEqual(["d1", "d20-untold", "d5"]);
});

test("the days and the GB count the commands of a device and those of submons together", () => {
  const aged = (top: string, id: string, days: number) => {
    const dir = path.join(top, id);
    fs.mkdirSync(dir, { recursive: true });
    ["end.json", "told", "out.log"].forEach((name) => fs.writeFileSync(path.join(dir, name), ""));
    fs.truncateSync(path.join(dir, "out.log"), 0.6e9);
    const at = new Date(Date.now() - days * 864e5);
    fs.utimesSync(path.join(dir, "end.json"), at, at);
    return dir;
  };
  const [own, theirs, old] = [aged(TOP, "both-1", 1), aged(path.join(DIR, "submon-commands"), "both-2", 2), aged(path.join(DIR, "submon-commands"), "both-20", 20)];
  Commands.limit({ days: 14, gb: 0 });
  expect([own, theirs, old].map((dir) => fs.existsSync(dir))).toEqual([true, true, false]);
  Commands.limit({ days: 14, gb: 1 });
  expect([own, theirs].map((dir) => fs.existsSync(dir))).toEqual([true, false]);
});

test("a mon gone takes its commands with it, and what one that ended left running, and no other mon's", async () => {
  begin("gone-1", "sleep 651", process.env, "m-gone");
  begin("gone-2", "sleep 653 > /dev/null 2>&1 &", process.env, "m-gone");
  await ended("gone-2");
  Commands.told("gone-2");
  begin("stays-1", "sleep 652", process.env, "m-stays");
  await until("all run", () => runs("sleep 651") && runs("sleep 652") && runs("sleep 653"));

  await Commands.drop(["m-gone"]);
  expect([runs("sleep 651"), runs("sleep 652"), runs("sleep 653")]).toEqual([false, true, false]);
  expect(Commands.list().filter((c) => /^(gone|stays)-1$/.test(c.id)).map((c) => c.id)).toEqual(["stays-1"]);
});

test("a server cut by a restart of the computer doesn't come back once its mon is gone, also when its end was told; another mon's does", async () => {
  const cut = (id: string, mon: string) => {
    const record = { id, mon, command: "serve", cwd: DIR, device: "box", since: 1000, unit: "monland-cmd-" + id, stays: true };
    const dir = left(id, { "command.json": JSON.stringify(record), "end.json": '{"since":1000,"at":2000,"how":{"$":"cut"}}', told: "", revives: "" });
    fs.utimesSync(path.join(dir, "revives"), 1, 1);
  };
  cut("cut-gone", "m-cut-gone");
  cut("cut-stays", "m-cut-stays");
  const started: string[] = [];

  await Commands.drop(["m-cut-gone"]);
  Commands.boot({ changed: () => {}, ended: () => {}, again: (c) => {
    started.push(c.id);
    return { argv: ["true"], env: {} };
  } });

  expect(started).toEqual(["cut-stays"]);
  await ended("cut-stays");
});

test("a command that ends and leaves a program running has its end at once, and stays among what goes on, with that program and its use, till Stop ends it", async () => {
  begin("leaves", "echo up; sleep 661 > /dev/null 2>&1 &");
  expect(await ended("leaves")).toMatchObject({ $: "ended", how: { $: "exit", code: 0 } });
  Commands.told("leaves");

  const going = async () => Commands.going(await Commands.uses()).find((c) => c.id === "leaves");
  expect(await going()).toMatchObject({ command: "echo up; sleep 661 > /dev/null 2>&1 &", left: true, last: "up" });
  expect((await going())?.memory).toBeGreaterThan(0);
  expect(Commands.programs("leaves")).toEqual(["sleep"]);
  expect(Commands.list().map((c) => c.id)).not.toContain("leaves");

  Commands.stop("leaves", "owner");
  await until("it gone", async () => await going() === undefined);
  expect(runs("sleep 661")).toBe(false);
});

test("a program that a command left running, whose end its mon was told of before, is found again at the start, and is gone from the list once it ends", async () => {
  begin("left-before", "sleep 662 > /dev/null 2>&1 &");
  await ended("left-before");
  const again = `
    const { Commands } = await import(process.argv[1]);
    const over = Promise.withResolvers();
    const told = [];
    Commands.boot({ changed: () => {}, ended: (c) => told.push(c.id), left_gone: (c) => c.id === "left-before" && over.resolve(null) });
    const going = async () => Commands.going(await Commands.uses()).some((c) => c.id === "left-before");
    while (!await going()) await Bun.sleep(50);
    process.kill(Number(process.argv[2]), "SIGKILL");
    await over.promise;
    console.log(told.includes("left-before"), await going());
    process.exit(0);`;
  Commands.told("left-before");
  const pid = await until("it runs", () => procs().find((p) => p.cmd === "sleep 662")?.pid);
  const { stdout } = Bun.spawnSync(["bun", "-e", again, path.join(ROOT, "core/commands/commands.ts"), String(pid)], { env: process.env, stdout: "pipe", stderr: "inherit", timeout: 20e3 });
  expect(stdout.toString()).toBe("false false\n");
}, 30e3);

test("what a kill can't end is named, and no more once it ends", async () => {
  const roots = Bun.spawn(["sleep", "663"]);
  const refused = spyOn(process, "kill").mockImplementation(() => {
    throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
  });
  try {
    expect(await end_all(() => [roots.pid], 100)).toEqual([process_name(roots.pid)]);
  } finally {
    refused.mockRestore();
  }
  expect(await end_all(() => [roots.pid], 5000)).toEqual([]);
});

for (const over of [false, true]) {
  test("a command " + (over ? "whose program left running" : "that") + " Stop couldn't end all of stays among what goes on, and what still runs is named to its mon", async () => {
    const id = over ? "stuck-left" : "stuck";
    const roots = Bun.spawn(["sleep", "664"]);
    const dir = left(id);
    const keeper = stuck(dir, process_name(roots.pid), over);
    const told: string[] = [];
    try {
      await until("its socket", () => fs.existsSync(path.join(dir, "sock")));
      Commands.boot({
        changed   : () => {},
        ended     : (c, end) => c.id === id && end.how.$ === "stopped" && told.push(stopped_by(end.how.by, end.unstopped)),
        unstopped : (c, by, names) => c.id === id && told.push(stopped_by(by, names)),
      });
      await until("its shell", () => Commands.pid(id) === 77 && (!over || Commands.left().some((c) => c.id === id)));

      Commands.stop(id, "owner");
      await until("its mon told", () => told.length > 0);
      expect(told).toEqual(["stopped by the user, but not all of it: sleep (pid " + roots.pid + ") couldn't be ended and still runs"]);
      expect(Commands.going([]).find((c) => c.id === id)).toMatchObject({ left: true, unstopped: true });
      expect(Commands.list().filter((c) => c.id === id).map(Commands.ran)).toEqual([null]);
    } finally {
      keeper.kill();
      roots.kill();
    }
  });
}

test("a Stop of a submon's command that was cut before, and that nothing could end, names what still runs, once it's pressed", () => {
  const cgroup = path.join(DIR, "cut-cgroup");
  fs.mkdirSync(cgroup);
  // (no kill from inside a pid namespace ends its first process)
  fs.writeFileSync(path.join(cgroup, "cgroup.procs"), "1\n");
  const [dir, name] = [path.join(DIR, "submon-commands", "cut-stuck"), process_name(1)];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "command.json"), JSON.stringify({ id: "cut-stuck", mon: "m1", submon: "aaaaaaaa", command: "make", cwd: DIR, device: "", since: 1000, unit: "", group: { keeper: "999999 1 gone", root: name, cgroup } }));
  fs.writeFileSync(path.join(dir, "end.json"), JSON.stringify({ since: 1000, at: 2000, how: { $: "cut" }, unstopped: [name] }));
  const again = `
    const { Commands } = await import(process.argv[1]);
    const said = Promise.withResolvers();
    Commands.boot_within({ changed: () => {}, ended: () => {}, unstopped: (...told) => said.resolve(told) });
    while (Commands.going([]).length === 0) await Bun.sleep(50);
    const early = await Promise.race([said.promise, Bun.sleep(2000)]);
    Commands.stop("cut-stuck", "owner");
    const [c, by, names] = await said.promise;
    console.log(JSON.stringify([early === undefined, c.id, by, names]));
    process.exit(0);`;
  const { stdout } = Bun.spawnSync(["bun", "-e", again, path.join(ROOT, "core/commands/commands.ts")], { env: process.env, stdout: "pipe", stderr: "inherit", timeout: 20e3 });
  expect(stdout.toString()).toBe(JSON.stringify([true, "cut-stuck", "owner", [name]]) + "\n");
}, 30e3);
