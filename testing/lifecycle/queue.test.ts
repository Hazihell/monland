import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { get, list, str } from "../../lib/json.ts";
import { chat, down, Monland, tag, until } from "../rig.ts";

afterAll(down);

// the server stops at the next message it logs, its log a pipe no one reads, and is killed there
async function killed_logging(k: Monland, mon: string, act: () => Promise<unknown>, queued: string[]): Promise<void> {
  const dir = path.join(k.dir, "mons", mon);
  const log = path.join(dir, "main", new Date().toISOString().slice(0, 10) + ".jsonl");
  const had = fs.existsSync(log) ? fs.readFileSync(log) : null;
  fs.rmSync(log, { force: true });
  Bun.spawnSync(["mkfifo", log]);
  const done = act().catch(() => {});
  try {
    const kept = () => list(get(JSON.parse(fs.readFileSync(path.join(dir, "queue.json"), "utf8")), "mon")).map((q) => str(get(q, "text")));
    await until("each message in the saved queue", () => Bun.deepEquals(kept(), queued), 5000);
  } finally {
    await k.crash();
    fs.rmSync(log);
    had !== null && fs.writeFileSync(log, had);
    await done;
  }
}

const heard = async (k: Monland, mon: string, t: string) => (await chat(k, mon)).filter((m) => m.kind === "user" && m.text.includes(t)).map((m) => m.text);

test.concurrent("a message being logged as others come and the server is killed is in the saved queue with them, and each reaches the mon once", async () => {
  const k = await Monland.up();
  const t = tag();
  const { id } = (await k.api("POST", "/api/mons", { name: "Nova", about: "Another mon.", prompt: "You are Nova." })).json.mon as { id: string };
  await k.api("POST", "/api/mons/" + id + "/archive", {});
  await k.crash();
  const texts = [t + " one", t + " two", t + " three"];
  fs.writeFileSync(path.join(k.dir, "mons", id, "queue.json"), JSON.stringify({ mon: [], parked: texts.map((text) => ({ kind: "user", text, images: [], act: crypto.randomUUID() })) }));
  await k.start();
  await killed_logging(k, id, () => k.api("POST", "/api/mons/" + id + "/restore", {}), texts);
  await k.start();
  await until("all told", async () => (await heard(k, id, t)).length >= 3);
  await Bun.sleep(300);
  expect(await heard(k, id, t)).toEqual(texts);
});

test.concurrent("a message to a mon at rest is in the saved queue before it is logged, and reaches the mon once after a kill", async () => {
  const k = await Monland.up();
  const text = tag() + " one";
  await killed_logging(k, k.mon, () => k.tell(text), [text]);
  await k.start();
  await until("it told", async () => (await heard(k, k.mon, text)).length > 0);
  await Bun.sleep(300);
  expect(await heard(k, k.mon, text)).toEqual([text]);
});

test.concurrent("a mon whose turn was cut is told so once, though the server is killed again before that is logged", async () => {
  const k = await Monland.up();
  await k.tell(tag());
  await until("at rest", async () => (await chat(k)).at(-1)?.text === "ok");
  await k.crash();
  const [state, queue] = ["chat.json", "queue.json"].map((file) => path.join(k.dir, "mons", k.mon, file));
  const text = "The server restarted, cutting your turn: go on.";
  fs.writeFileSync(state, JSON.stringify({ ...z.looseObject({}).parse(JSON.parse(fs.readFileSync(state, "utf8"))), work: ["the main turn"] }));
  fs.writeFileSync(queue, JSON.stringify({ mon: [{ kind: "note", text, images: [], act: crypto.randomUUID() }], parked: [] }));
  await k.start();
  await until("told", async () => (await chat(k)).at(-1)?.text === "ok" && (await chat(k)).some((m) => m.kind === "note"));
  await Bun.sleep(300);
  expect((await chat(k)).filter((m) => m.kind === "note").map((m) => m.text)).toEqual([text]);
});
