import "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DIR } from "../home.ts";
import { DeviceTools, Mcp } from "../../core/devices/devices.ts";
import { mon_id } from "../ids.ts";

const ROOT = path.resolve(import.meta.dir, "../..");

// command runs with JOB_DIR, the folder of what it leaves
async function device(command = "sleep 600"): Promise<{ proc: Bun.Subprocess; job: number; dir: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "job-"));
  const code = "import { DeviceTools } from './core/devices/devices.ts'; await DeviceTools.run({ name: 'run', input: { command: process.env.CMD, env: { JOB_DIR: process.env.JOB_DIR }, tag: '{}' }, cwd: 'a' }, new AbortController().signal, { url: '', token: '' }); setInterval(() => {}, 1e3);";
  const proc = Bun.spawn([process.execPath, "-e", code], { cwd: ROOT, env: { ...process.env, JOB_DIR: dir, CMD: "echo $$ > \"$JOB_DIR/pid\"; " + command } });
  const job = Number(await within(() => fs.existsSync(dir + "/pid") && fs.readFileSync(dir + "/pid", "utf8")));
  return { proc, job, dir };
}

async function killed(d: { proc: Bun.Subprocess }): Promise<void> {
  d.proc.kill("SIGKILL");
  await d.proc.exited;
}

async function within<T>(f: () => T | false | undefined): Promise<T> {
  for (const end = Date.now() + 10000; Date.now() < end; await Bun.sleep(20)) {
    const got = f();
    if (got) {
      return got;
    }
  }
  throw new Error("timed out");
}

function runs(pid: number): boolean {
  try {
    const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

async function gone(pid: number): Promise<void> {
  for (const end = Date.now() + 5000; runs(pid) && Date.now() < end; await Bun.sleep(20));
  expect(runs(pid)).toBe(false);
}

test("a device process ends the jobs a device process on its dir that was killed left running, and none of one there that still runs", async () => {
  const [dead, live] = await Promise.all([device(), device()]);
  await killed(dead);

  DeviceTools.end_orphans();
  await gone(dead.job);
  expect(runs(live.job)).toBe(true);

  await killed(live);
  DeviceTools.end_orphans();
  await gone(live.job);
});

test("a job's process that dropped its variables ends with the job a killed device process left", async () => {
  const dead = await device("env -i sleep 600 & echo $! > \"$JOB_DIR/worker\"; wait");
  const worker = Number(await within(() => fs.existsSync(dead.dir + "/worker") && fs.readFileSync(dead.dir + "/worker", "utf8")));
  await killed(dead);

  DeviceTools.end_orphans();
  await gone(worker);
});

test("a device process started from a job of a killed one on its dir, with that job's variables, survives its own start", async () => {
  const dead = await device("echo \"$MONHIVE_MARK\" > \"$JOB_DIR/mark\"; sleep 600");
  const mark = (await within(() => fs.existsSync(dead.dir + "/mark") && fs.readFileSync(dead.dir + "/mark", "utf8"))).trim();
  await killed(dead);

  const code = "import { DeviceTools } from './core/devices/devices.ts'; DeviceTools.end_orphans(); console.log('alive');";
  const after = Bun.spawnSync([process.execPath, "-e", code], { cwd: ROOT, env: { ...process.env, MONHIVE_MARK: mark } });
  expect(after.stdout.toString()).toBe("alive\n");
  await gone(dead.job);
});

test("a device tool called without a field its schema needs fails saying which, and runs nothing", async () => {
  const signal = new AbortController().signal;
  const server = { url: "", token: "" };

  expect(await DeviceTools.run({ name: "write", input: { path: "a.txt" }, cwd: mon_id("w") }, signal, server)).toEqual({ text: "write didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received undefined\n  → at content", fail: true });
  expect(fs.existsSync(path.join(DIR, "scratch/w/a.txt"))).toBe(false);
  expect(await DeviceTools.run({ name: "shell", input: {}, cwd: mon_id("w") }, signal, server)).toEqual({ text: "shell didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received undefined\n  → at command", fail: true });
});

test("shell's timeout out of range says what it is, and runs nothing", async () => {
  expect(await DeviceTools.run({ name: "shell", input: { command: "touch ran", timeout: 99999 }, cwd: mon_id("w") }, new AbortController().signal, { url: "", token: "" })).toEqual({ text: "shell didn't run: its input doesn't match its schema.\n✖ the seconds to wait for the command, a whole number from 1 to 3600 (then it moves to the background)\n  → at timeout", fail: true });
  expect(fs.existsSync(path.join(DIR, "scratch/w/ran"))).toBe(false);
});

test("a request from the server that doesn't read is refused saying what is wrong with it, and runs nothing", async () => {
  const signal = new AbortController().signal;
  const server = { url: "", token: "" };
  const write = { name: "write", input: { path: "a.txt", content: "a" } };

  expect(await DeviceTools.run({ ...write, cwd: 7 }, signal, server)).toEqual({ text: "This device can't read the server's request: cwd: Invalid input: expected string, received number.", fail: true });
  expect(await DeviceTools.run({ ...write, cwd: ".." }, signal, server)).toEqual({ text: "This device can't read the server's request: cwd: not a folder's name.", fail: true });
  expect(await DeviceTools.run({ ...write, cwd: "w", submon: "0123abcd", task_index: "2" }, signal, server)).toEqual({ text: "This device can't read the server's request: task_index: Invalid input: expected number, received string.", fail: true });
  expect(await DeviceTools.run({ ...write, cwd: "w", submon: "0123abcd" }, signal, server)).toEqual({ text: "This device can't read the server's request: needs submon and task_index together.", fail: true });
  expect(fs.existsSync(path.join(DIR, "a.txt"))).toBe(false);
  expect(fs.existsSync(path.join(DIR, "scratch/w/a.txt"))).toBe(false);
});

test("an MCP server's settings that don't read are refused naming the field, never what it holds", async () => {
  const start = (conf: object) => Mcp.here({ key: "k", method: "initialize", conf: { command: "", args: [], env: {}, cwd: "", url: "", headers: {}, ...conf } }, new AbortController().signal);

  expect(await start({ command: "server", env: { TOKEN: ["secret"] } })).toEqual({ text: JSON.stringify({ dead: "has settings its device can't read: env.TOKEN: Invalid input: expected string, received array", changed: false }), fail: false });
  expect(await start({ url: "http://127.0.0.1:1", headers: "Bearer secret" })).toEqual({ text: JSON.stringify({ dead: "has settings its device can't read: headers: Invalid input: expected record, received string", changed: false }), fail: false });
  expect(await start({})).toEqual({ text: JSON.stringify({ dead: "has settings its device can't read: needs a command or a url, not both", changed: false }), fail: false });
});

test("view_video tells what is wrong with an answer of ffprobe's that doesn't read, and reads one that does", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  fs.writeFileSync(path.join(bin, "ffmpeg"), "", { mode: 0o755 });
  fs.writeFileSync(path.join(DIR, "a.mp4"), "a video");
  const probed = async (answer: object) => {
    fs.writeFileSync(path.join(bin, "ffprobe"), "#!/bin/sh\necho '" + JSON.stringify(answer) + "'\n", { mode: 0o755 });
    const was = process.env.PATH;
    process.env.PATH = bin + ":" + was;
    const out = await DeviceTools.run({ name: "view_video", input: { path: path.join(DIR, "a.mp4") }, cwd: mon_id("w") }, new AbortController().signal, { url: "", token: "" });
    process.env.PATH = was;
    return out;
  };

  expect(await probed({ streams: { index: 0 } })).toEqual({ text: "ffprobe's answer can't be read: streams: Invalid input: expected array, received object.", fail: true });
  expect(await probed({ streams: [], format: { duration: "2.0" } })).toEqual({ text: "No video stream in " + path.join(DIR, "a.mp4") + ".", fail: true });
});
