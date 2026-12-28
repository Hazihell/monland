import "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DIR } from "../home.ts";
import { DeviceTools, Mcp } from "../../core/devices/devices.ts";
import { device_name, mon_id } from "../ids.ts";

const SERVER = { url: "", token: "", device: device_name("box"), spent: () => {} };

test("a device tool called without a field its schema needs fails saying which, and runs nothing", async () => {
  const signal = new AbortController().signal;

  expect(await DeviceTools.run("r1", { name: "write", input: { path: "a.txt" }, cwd: mon_id("w") }, signal, SERVER)).toEqual({ text: "write didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received undefined\n  → at content", fail: true });
  expect(fs.existsSync(path.join(DIR, "scratch/w/a.txt"))).toBe(false);
  expect(await DeviceTools.run("r1", { name: "shell", input: {}, cwd: mon_id("w") }, signal, SERVER)).toEqual({ text: "shell didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received undefined\n  → at command", fail: true });
});

test("shell's timeout out of range says what it is, and runs nothing", async () => {
  expect(await DeviceTools.run("r1", { name: "shell", input: { command: "touch ran", timeout: 99999 }, cwd: mon_id("w") }, new AbortController().signal, SERVER)).toEqual({ text: "shell didn't run: its input doesn't match its schema.\n✖ the seconds to wait for the command, a whole number from 1 to 3600 (then it moves to the background)\n  → at timeout", fail: true });
  expect(fs.existsSync(path.join(DIR, "scratch/w/ran"))).toBe(false);
});

test("a request from the server that doesn't read is refused saying what is wrong with it, and runs nothing", async () => {
  const signal = new AbortController().signal;
  const write = { name: "write", input: { path: "a.txt", content: "a" } };

  expect(await DeviceTools.run("r1", { ...write, cwd: 7 }, signal, SERVER)).toEqual({ text: "This device can't read the server's request: cwd: Invalid input: expected string, received number.", fail: true });
  expect(await DeviceTools.run("r1", { ...write, cwd: ".." }, signal, SERVER)).toEqual({ text: "This device can't read the server's request: cwd: not a folder's name.", fail: true });
  expect(await DeviceTools.run("r1", { ...write, cwd: "w", submon: "0123abcd", task_index: "2" }, signal, SERVER)).toEqual({ text: "This device can't read the server's request: task_index: Invalid input: expected number, received string.", fail: true });
  expect(await DeviceTools.run("r1", { ...write, cwd: "w", submon: "0123abcd" }, signal, SERVER)).toEqual({ text: "This device can't read the server's request: needs submon and task_index together.", fail: true });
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
    const out = await DeviceTools.run("r1", { name: "view_video", input: { path: path.join(DIR, "a.mp4") }, cwd: mon_id("w") }, new AbortController().signal, SERVER);
    process.env.PATH = was;
    return out;
  };

  expect(await probed({ streams: { index: 0 } })).toEqual({ text: "ffprobe's answer can't be read: streams: Invalid input: expected array, received object.", fail: true });
  expect(await probed({ streams: [], format: { duration: "2.0" } })).toEqual({ text: "No video stream in " + path.join(DIR, "a.mp4") + ".", fail: true });
});
