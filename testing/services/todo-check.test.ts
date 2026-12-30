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
