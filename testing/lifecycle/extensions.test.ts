import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { example, kept, pids } from "../extensions.ts";
import { down, fake, kill, Monhive, procs, said, tag, until } from "../rig.ts";

afterAll(down);

async function installed(id: string): Promise<Monhive> {
  const k = await Monhive.up();
  const res = await k.api("POST", "/api/extensions", { url: example(id) });
  expect(res).toMatchObject({ status: 200, json: { id, on: true } });
  await until("its process up", () => pids(k.dir, id).length === 1);
  return k;
}

function gone(pid: number): boolean {
  return !procs().some((p) => p.pid === pid);
}

test.concurrent("an extension killed in the middle of a mon's turn fails that call alone: the same turn calls it again once it is back, and ends with its reply", async () => {
  const k = await installed("cut");
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["cut__slow", {}]] });
  await fake.next("The extension cut stopped during this call", { what: "tool", calls: [["cut__echo", { text: t }]] });
  await fake.next("echo | " + t, { what: "reply", text: t + " done" });
  await k.tell(t + ": go");
  await until("the call at work", () => kept(k.dir, "cut", "helper") !== "");
  kill(pids(k.dir, "cut")[0]);

  await until("the turn's reply", async () => await said(k, t + " done") === 1);
  expect(pids(k.dir, "cut")).toHaveLength(2);
});

test.concurrent("a server killed outright and started again ends what its extension left running and has its tool back, with its settings, after an update cut short too", async () => {
  const k = await installed("left");
  const t = tag();
  await k.api("POST", "/api/extensions/left/settings", { set: { greeting: "hey", token: "tok-1" } });
  await fake.next(t + ": go", { what: "tool", calls: [["left__slow", {}]] });
  await k.tell(t + ": go");
  const helper = Number(await until("the call at work", () => kept(k.dir, "left", "helper") || null));
  await k.kill();
  expect(gone(helper)).toBe(false);
  const dir = path.join(k.dir, "extensions");
  fs.renameSync(path.join(dir, "left", "code"), path.join(dir, ".old-left"));
  fs.mkdirSync(path.join(dir, ".new-half", "code"), { recursive: true });
  await k.start();

  await until("the helper gone", () => gone(helper));
  await fake.next(t + ": again", { what: "tool", calls: [["left__echo", { text: t }]] });
  await k.tell(t + ": again");
  await until("the tool's answer", async () => (await fake.seen("hey | " + t)).length === 1);
  expect((await fake.seen("hey | " + t))[0].latest).toContain("token of 5");
  expect(fs.readdirSync(dir)).toEqual(["left"]);
});

test.concurrent("an extension whose vault can't be read is told its new secret isn't kept, and one it forgets in the same breath goes", async () => {
  const k = await installed("signed");
  const says = async (line: string) => {
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [["signed__say", { line }]] });
    await k.tell(t + ": go");
  };
  const state = () => fs.readFileSync(path.join(k.dir, "extensions", "signed", "state.json"), "utf8");
  await says(JSON.stringify({ $: "save", id: "r", name: "old", value: "a", guarded: false }));
  await until("the secret kept", () => state().includes('"old"'));
  await k.kill();
  fs.writeFileSync(path.join(k.dir, "vault.json"), "{");
  await k.start();

  await until("its process up", () => pids(k.dir, "signed").length === 2);
  await says([{ $: "save", id: "r", name: "new", value: "b", guarded: false }, { $: "forget", id: "f", name: "old" }].map((m) => JSON.stringify(m)).join("\n"));
  await until("the old one gone", () => state().includes('"saved": {}'));
  await until("the save refused", async () => (await fake.seen("vault.json can't be read")).length > 0);
});
