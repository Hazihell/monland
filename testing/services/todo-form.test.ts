import { expect, test } from "bun:test";
import { folder, mon, Program } from "../todo-program.ts";

const json = ({ text }: { text: string }): unknown => JSON.parse(text);
const add = (p: Program, ...items: object[]) => p.call("list", { action: "add", items });

test("the user's edit writes only what they changed, also of a task done, and gives back what the mon changed of it since", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await add(p, { text: "Refund mails", note: "In two languages.", topic: "Mails" });
  const was = { text: "Refund mails", note: "In two languages.", topic: "Mails" };
  await p.call("list", { action: "update", items: [{ id: 1, topic: "Post", state: "done" }] });
  expect(json(await p.call("write", { id: 1, was, now: { ...was, note: "In three languages." } }))).toEqual({ stands: { text: "Refund mails", note: "In three languages.", topic: "Post" } });
  const whole = async () => json(await p.call("whole", { id: 1 }));
  expect(await whole()).toMatchObject({ state: "done", text: "Refund mails", note: "In three languages.", topic: "Post" });
  expect(json(await p.call("write", { id: 1, was, now: { ...was, topic: "Letters" } }))).toEqual({ meanwhile: { topic: "Post" } });
  expect(await whole()).toMatchObject({ topic: "Post" });
  await p.kill();
});

test("a mon that writes over the user's words is told them first, and they stay till it has read them, also after a restart", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  await add(p, { text: "Refund mails" });
  const was = { text: "Refund mails", note: "", topic: "" };
  await p.call("write", { id: 1, was, now: { ...was, note: "Not to guests of last year." } });
  await p.kill();
  const again = await new Program(dir).start([mon("ann")]);
  const over = { action: "update", items: [{ id: 1, note: "All guests." }] };
  const no = await again.call("list", over);
  expect(no).toMatchObject({ fail: true });
  expect(no.text).toContain("Not to guests of last year.");
  expect(json(await again.call("whole", { id: 1 }))).toMatchObject({ note: "Not to guests of last year." });
  expect(await again.call("list", over)).toMatchObject({ fail: false });
  expect(json(await again.call("whole", { id: 1 }))).toMatchObject({ note: "All guests." });
  await again.kill();
});

test("the topics are those the list's tasks have now, the last used first, and says which only its history has", async () => {
  const p = await new Program(folder()).start([mon("ann"), mon("bob")]);
  await add(p, { text: "One", topic: "Office" }, { text: "Two", topic: "Garden" });
  await add(p, { text: "Three", topic: "Old house", state: "done" });
  await p.call("list", { action: "add", items: [{ text: "Hers", topic: "Boats" }] }, { mon: "bob" });
  await Bun.sleep(5);
  await p.call("change", { action: "add", items: [{ text: "Four", topic: "OFFICE " }] });
  expect(json(await p.call("topics", {}))).toEqual([{ name: "Office" }, { name: "Old house", past: true }, { name: "Garden" }]);
  await p.call("change", { action: "remove", ids: [2] });
  expect(json(await p.call("topics", {}))).toEqual([{ name: "Office" }, { name: "Old house", past: true }]);
  await p.kill();
});
