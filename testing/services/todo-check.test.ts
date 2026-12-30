import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as path from "node:path";
import { z } from "zod";
import { folder, mon, Program, THINGS } from "../todo-program.ts";

const DAY = 864e5;

function in_db(dir: string, run: (db: Database) => void): void {
  const db = new Database(path.join(dir, "tasks.db"));
  run(db);
  db.close();
}

const shown = async (p: Program) => (await p.put("ann"))?.state?.items.filter((i) => i.state !== "done").map(({ id, state, since }) => ({ id, state, since }));

test("what a mon closed in the last 7 days before there was To check is to check once, never what the user closed", async () => {
  const dir = folder();
  const first = await new Program(dir).start([mon("ann")]);
  await first.call("list", { action: "add", items: ["This morning", "Six days ago", "Eight days ago", "By the user", "Still open"].map((text) => ({ text })) });
  await first.call("list", { action: "update", items: [1, 2, 3].map((id) => ({ id, state: "done" })) });
  await first.call("change", { action: "update", items: [{ id: 4, state: "done" }] });
  await first.kill();
  const now = Date.now();
  const at = [now - 1000, now - 6 * DAY, now - 8 * DAY, now - 1000];
  in_db(dir, (db) => {
    at.forEach((closed, k) => db.query("update tasks set closed = ?1, body = json_set(body, '$.stage.closed.at', ?1) where id = ?2").run(closed, k + 1));
    db.run("pragma user_version = 1");
  });

  const then = await new Program(dir).start([mon("ann")]);
  expect(await shown(then)).toEqual([{ id: 1, state: "check", since: at[0] }, { id: 2, state: "check", since: at[1] }, { id: 5, state: "open", since: undefined }]);
  await then.call("change", { action: "update", items: [{ id: 1, state: "done" }] });
  await then.kill();
  expect(await shown(await new Program(dir).start([mon("ann")]))).toEqual([{ id: 2, state: "check", since: at[1] }, { id: 5, state: "open", since: undefined }]);
});

test("all of a busy list's last days come to check, and the mon still adds and closes its own", async () => {
  const dir = folder();
  const first = await new Program(dir).start([mon("ann")]);
  const some = (n: number) => Array.from({ length: n }, (_, k) => ({ text: "Task " + k }));
  await first.call("list", { action: "add", items: some(60) });
  await first.call("list", { action: "update", items: some(60).map((_, k) => ({ id: k + 1, state: "done" })) });
  await first.call("list", { action: "add", items: some(99) });
  await first.kill();
  in_db(dir, (db) => db.run("pragma user_version = 1"));

  const then = await new Program(dir).start([mon("ann")]);
  expect((await shown(then))?.filter((i) => i.state === "check")).toHaveLength(60);
  expect((await then.call("list", { action: "add", items: some(1) })).fail).not.toBe(true);
  expect(await then.call("list", { action: "add", items: some(1) })).toMatchObject({ fail: true, text: "The list keeps at most 100 items: finish or remove some first." });
});

test("what waits to be checked is still there after the version before took it out of a full list to make room", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  const check = { changed: "It is there.", where: "Home." };
  await p.call("list", { action: "add", items: [{ text: "Change a booking", state: "check", check }] });
  await p.call("list", { action: "add", items: Array.from({ length: 100 }, (_, k) => ({ text: "Task " + k })) });
  await p.kill();
  const file = path.join(dir, "mon-ann.json");
  const kept = z.looseObject({ items: THINGS }).parse(await Bun.file(file).json());
  await Bun.write(file, JSON.stringify({ ...kept, items: kept.items.filter((i) => i.id !== 1) }));

  const back = await new Program(dir).start([mon("ann")]);
  expect((await shown(back))?.filter((i) => i.state === "check")).toMatchObject([{ id: 1 }]);
});

test("a list written before a submon's code was kept takes its next submons", async () => {
  const dir = folder();
  const start = (submon: string) => ({ submon, name: submon, given: { on: 1, as: "Fix" }, again: false });
  const first = await new Program(dir).start([mon("ann", ["a", "b"])]);
  await first.call("list", { action: "add", items: [{ text: "Change a booking" }] });
  await first.link([start("a")]);
  await first.kill();
  in_db(dir, (db) => db.run("alter table works drop column branch"));

  const then = await new Program(dir).start([mon("ann", ["a", "b"])]);
  await then.link([start("b")]);
  then.tell({ $: "run", submon: "b", key: "1", run: 1, at: 1000, status: "running", branch: "monland/b" });
  expect((await then.put("ann"))?.state?.items).toMatchObject([{ id: 1, work: [{ submon: "b", status: "running" }] }]);
});

test("the version before shows a task to check as done, and it is to check again on the way forward, with what the user said of it", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  const check = { changed: "The dates change.", where: "Open any booking." };
  await p.call("list", { action: "add", items: [{ text: "Change a booking", state: "check", check }] });
  expect((await p.call("wrong", { id: 1, why: "The price is old." })).say).toBe("> [Todo 1: Change a booking](/m/ann/todo/1)\n\nNot right\nThe price is old.");
  await p.call("list", { action: "update", items: [{ id: 1, state: "check", check }] });
  await p.kill();
  const file = path.join(dir, "mon-ann.json");
  const kept = z.looseObject({ items: THINGS }).parse(await Bun.file(file).json());
  expect(kept.items.map((i) => i.state)).toEqual(["done"]);
  await Bun.write(file, JSON.stringify({ ...kept, items: [...kept.items, { id: 2, text: "Added there", state: "open", topic: null }], next: 3 }));

  const back = await new Program(dir).start([mon("ann")]);
  expect((await back.put("ann"))?.state?.items).toMatchObject([{ id: 1, state: "check", check, said: [{ why: "The price is old." }] }, { id: 2, state: "open" }]);
});
