import { DIR } from "../home.ts";
import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Memory } from "../../core/memory/memory.ts";

const TEXTS = ["one", "two", "three", "four"];

function load(dir: string): Memory {
  return Memory.load(dir, () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
}

// a chat that has said TEXTS, saved after its last message
function chat(): string {
  const dir = fs.mkdtempSync(path.join(DIR, "chat-"));
  const mem = load(dir);
  TEXTS.forEach((text) => Memory.push(mem, [{ kind: "user", text }]));
  Memory.save(mem);
  return dir;
}

function texts(dir: string): string[] {
  const mem = load(dir);
  return Array.from({ length: mem.count }, (_, i) => Memory.at(mem, i).text);
}

function file(dir: string, stream: string): string {
  const [day] = fs.readdirSync(path.join(dir, stream));
  return path.join(dir, stream, day);
}

function cut(file: string, bytes: number): void {
  fs.truncateSync(file, fs.statSync(file).size - bytes);
}

function zero_last(file: string, bytes: number): void {
  const fd = fs.openSync(file, "r+");
  fs.writeSync(fd, Buffer.alloc(bytes), 0, bytes, fs.fstatSync(fd).size - bytes);
  fs.closeSync(fd);
}

// the last line's length, its newline included
function last_line(file: string): number {
  return (fs.readFileSync(file, "utf8").split("\n").at(-2)?.length ?? 0) + 1;
}

test("a chat whose index lost its last message's slot to zeros, as a crash leaves it, opens with every message", () => {
  const dir = chat();
  zero_last(path.join(dir, "main.index"), 16);
  expect(texts(dir)).toEqual(TEXTS);
});

test("a chat whose index lost its last slot opens with every message", () => {
  const dir = chat();
  cut(path.join(dir, "main.index"), 16);
  expect(texts(dir)).toEqual(TEXTS);
});

test("a chat whose index's last slot is cut short opens with every message", () => {
  const dir = chat();
  cut(path.join(dir, "main.index"), 9);
  expect(texts(dir)).toEqual(TEXTS);
});

test("a chat whose index has a zero slot after its last message opens with its messages", () => {
  const dir = chat();
  fs.appendFileSync(path.join(dir, "main.index"), Buffer.alloc(16));
  expect(texts(dir)).toEqual(TEXTS);
});

test("a chat whose last message's line was lost, its index still pointing to it, opens with the messages its files hold", () => {
  const dir = chat();
  const main = file(dir, "main");
  cut(main, last_line(main));
  expect(texts(dir)).toEqual(TEXTS.slice(0, -1));
});

test("a chat whose last message's line came back as zeros opens with the messages its files hold, and takes new ones", () => {
  const dir = chat();
  const main = file(dir, "main");
  zero_last(main, last_line(main));
  expect(texts(dir)).toEqual(TEXTS.slice(0, -1));
  Memory.push(load(dir), [{ kind: "user", text: "five" }]);
  expect(texts(dir)).toEqual([...TEXTS.slice(0, -1), "five"]);
});

test("a chat whose summaries' last line was lost, their index still pointing to it, opens with every message", () => {
  const dir = chat();
  const tree = file(dir, "tree");
  cut(tree, last_line(tree));
  expect(texts(dir)).toEqual(TEXTS);
});

test("a chat's file this version can't read is told by name and what is wrong in it, and kept aside; the chat opens with its messages", () => {
  const dir = chat();
  fs.writeFileSync(path.join(dir, "chat.json"), fs.readFileSync(path.join(dir, "chat.json"), "utf8").replace("\"goal\":null", "\"goal\":7"));
  fs.writeFileSync(path.join(dir, "queue.json"), "{ cut");
  const said = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(texts(dir)).toEqual(TEXTS);
    expect(said.mock.calls.map(([line]) => String(line))).toEqual([
      "monhive: this version can't read " + dir + "/chat.json: goal: Invalid input: expected string, received number. It's kept as " + dir + "/chat.json.bad, and the chat goes on without what it held",
      "monhive: this version can't read " + dir + "/queue.json: it isn't JSON. It's kept as " + dir + "/queue.json.bad, and the chat goes on without what it held",
    ]);
  } finally {
    said.mockRestore();
  }
  expect(fs.readFileSync(path.join(dir, "queue.json.bad"), "utf8")).toBe("{ cut");
});

test("a message a later version logged in a way this one can't read shows as one it can't, the others as they are", () => {
  const dir = chat();
  const main = file(dir, "main");
  fs.writeFileSync(main, fs.readFileSync(main, "utf8").replace("\"text\":\"two\"", "\"text\":[\"2\"]"));
  expect(texts(dir)).toEqual(["one", "(A message this version of Monhive can't read.)", "three", "four"]);
});

test("a chat's timers, as they have been stored all along, read as a wake timer and a run timer and are written back as they were", () => {
  const dir = chat();
  const at = path.join(dir, "chat.json");
  const stored = '"timers":[{"id":"t1","text":"Water the plants.","at":"2030-01-01T10:00:00.000Z","cron":null,"zone":"UTC"},{"id":"t2","text":"Nightly","at":"2030-01-01T11:00:00.000Z","cron":"0 11 * * *","zone":"UTC","run":{"device":"box","command":"./check.sh","tell":3,"failed":1,"told":false,"owed":null}}]';
  fs.writeFileSync(at, fs.readFileSync(at, "utf8").replace('"timers":[]', stored));
  const mem = load(dir);
  expect(mem.timers).toMatchObject([
    { id: "t1", $: "wake", text: "Water the plants." },
    { id: "t2", $: "run", label: "Nightly", run: { device: "box", command: "./check.sh", failed: 1 } },
  ]);
  Memory.save(mem);
  expect(fs.readFileSync(at, "utf8")).toContain(stored);
});
