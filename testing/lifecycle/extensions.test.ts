import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { built, commit, example, kept, pids } from "../extensions.ts";
import type { ExtensionRow } from "../../protocol/extension.ts";
import { down, fake, kill, Monland, procs, said, tag, until } from "../rig.ts";

afterAll(down);

async function installed(id: string): Promise<Monland> {
  const k = await Monland.up();
  const res = await k.api("POST", "/api/extensions", { url: example(id) });
  expect(res).toMatchObject({ status: 200, json: { id, on: true } });
  await until("its process up", () => pids(k.dir, id).length === 1);
  return k;
}

async function rows(k: Monland): Promise<ExtensionRow[]> {
  return ((await k.api("GET", "/api/extensions")).json as { extensions: ExtensionRow[] }).extensions;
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
  expect(fs.readdirSync(dir).filter((name) => /left|^\./.test(name))).toEqual(["left"]);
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

test.concurrent("an extension that comes with the built program is there and on from its first start, takes the code of a newer program and keeps its settings, and is off with nothing kept once its data is deleted", async () => {
  const [k, dir, t] = [await Monland.up(), example("ours", (m) => (m.name = "First")), tag()];
  const row = async () => (await rows(k)).find((x) => x.id === "ours");
  await k.kill();
  k.built = built(dir);
  await k.start();
  await until("its process up", () => pids(k.dir, "ours").length === 1);
  expect(await row()).toMatchObject({ name: "First", shipped: true, on: true });
  expect(await k.api("POST", "/api/extensions/ours", { do: "update" })).toMatchObject({ status: 400, json: { error: "ours comes with Monland, and is updated with it." } });
  await k.api("POST", "/api/extensions/ours/settings", { set: { greeting: "hey", token: "tok-1" } });

  await k.kill();
  commit(dir, (m) => (m.name = "Second"));
  k.built = built(dir);
  await k.start();
  await until("its process up again", () => pids(k.dir, "ours").length === 2);
  expect(await row()).toMatchObject({ name: "Second" });
  await fake.next(t + ": go", { what: "tool", calls: [["ours__echo", { text: t }]] });
  await k.tell(t + ": go");
  await until("the tool's answer", async () => (await fake.seen("hey | " + t)).length === 1);

  await k.api("POST", "/api/extensions/ours", { do: "remove" });
  for (const again of [false, true]) {
    if (again) {
      await k.kill();
      await k.start();
    }
    expect(await row()).toMatchObject({ shipped: true, on: false, process: null });
    expect(fs.readdirSync(path.join(k.dir, "extensions", "ours", "data"))).toEqual([]);
    expect(fs.readFileSync(path.join(k.dir, "extensions", "ours", "state.json"), "utf8")).not.toContain("hey");
  }
}, 60000);

test.concurrent("an extension that comes with the built program and was turned off before its first start is there but off: no process, no tools for a mon, until it is turned on", async () => {
  const [k, t] = [await Monland.up(), tag()];
  await k.kill();
  const dir = path.join(k.dir, "extensions", "quiet");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "state.json"), '{"on":false}');
  k.built = built(example("quiet"));
  await k.start();

  expect(await rows(k)).toContainEqual(expect.objectContaining({ id: "quiet", name: "Example", shipped: true, on: false, broken: null, process: null }));
  expect(fs.existsSync(path.join(dir, "code", "main.ts"))).toBe(true);
  await fake.next(t + ": off", { what: "tool", calls: [["quiet__echo", { text: t }]] });
  await k.tell(t + ": off");
  await until("no such tool", async () => (await fake.seen("quiet__echo")).some((c) => /no such tool|not found|No tool/i.test(c.latest)));
  expect(pids(k.dir, "quiet")).toEqual([]);

  await k.api("POST", "/api/extensions/quiet", { do: "on" });
  await fake.next(t + ": on", { what: "tool", calls: [["quiet__echo", { text: t }]] });
  await k.tell(t + ": on");
  await until("the tool's answer", async () => (await fake.seen("echo | " + t)).length === 1);
}, 60000);

test.concurrent("the user's own extension runs in place of one with its id that comes with the built program", async () => {
  const k = await installed("twice");
  await k.kill();
  k.built = built(example("twice", (m) => (m.name = "Shipped")));
  await k.start();

  await until("its process up", () => pids(k.dir, "twice").length === 2);
  expect((await rows(k)).find((x) => x.id === "twice")).toMatchObject({ name: "Example", shipped: false });
}, 60000);
