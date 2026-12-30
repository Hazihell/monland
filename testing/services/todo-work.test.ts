import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { feature } from "../spec.ts";
import { folder, mon, Program } from "../todo-program.ts";

type Run = { run?: number; status: "running" | "done" | "failed" | "stopped"; at: number; result?: string; why?: string };

const start = (submon: string, given?: object, again = false) => ({ submon, name: submon + "-name", again, ...(given === undefined ? {} : { given }) });
const ran = (submon: string, { run = 1, ...rest }: Run) => ({ $: "run", submon, key: "1", run, ...rest });
const task = async (p: Program, id: number) => (await p.put("ann"))?.state?.items.find((i) => i.id === id);
const line = async (p: Program, id: number) => (await p.put("ann"))?.text.split("\n").find((l) => l.startsWith(id + "|"));
const whole = async (p: Program, id: number): Promise<unknown> => JSON.parse((await p.call("whole", { id })).text);

test("a title makes the task as the submon is taken, which is doing once it began; an end leaves it so, and the mon is told that nothing runs", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a", "b"])]);
  expect(await p.link([start("a", { on: "Guests change a booking", as: "Builder" }), start("b", { on: "guests change a booking", as: "Review" })])).toEqual({ links: ["Builder", "Review"].map((role) => ({ key: "1", label: "Guests change a booking", mark: "#1", text: "You work on task 1 of your mon's todo list: Guests change a booking\nYour part: " + role + "." })) });
  expect(await task(p, 1)).toMatchObject({ state: "open" });
  p.tell(ran("a", { status: "running", at: 1000 }));
  expect(await task(p, 1)).toEqual({ id: 1, text: "Guests change a booking", topic: null, state: "doing", since: 1000, work: [{ submon: "a", name: "a-name", role: "Builder", status: "running", from: 1000, since: 1000, spent: 0 }] });
  expect(await line(p, 1)).toBe("1|doing|Guests change a booking");
  p.tell(ran("a", { status: "done", at: 61000, result: "# Done\nChange and cancel work. Mails too." }));
  expect(await task(p, 1)).toMatchObject({ state: "doing", work: [{ status: "done", from: 1000, since: 61000, spent: 60000, says: "Change and cancel work." }] });
  expect(await line(p, 1)).toBe("1|doing|Guests change a booking (nothing runs)");
});

test("one refusal takes none of a call's starts and leaves the list as it was", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Sign in" }] });
  expect(await p.link([start("a", { on: "A new one", as: "Builder" }), start("b")])).toEqual({ no: "Nothing started: say which task, as todo: {on: 94 or a title, as: \"Review\"}." });
  await p.call("change", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(await p.link([start("a", { on: 1, as: "Fix" })])).toEqual({ no: "Nothing started: the user closed 1. Give a title for a new task." });
  expect((await p.call("list", { action: "show" })).text).toBe("Your todo list is empty.\n1 more, done, in the history the user sees: show with an id gives one back.");
});

test("a lead's submons go on its task and stand under it", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a", "b"])]);
  await p.link([start("a", { on: "Ship it", as: "Lead" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  expect(await p.link([start("b", { as: "Builder" })], "a")).toMatchObject({ links: [{ key: "1" }] });
  p.tell(ran("b", { status: "running", at: 2000 }));
  expect(await task(p, 1)).toMatchObject({ work: [{ submon: "a", role: "Lead" }, { submon: "b", role: "Builder", under: "a" }] });
});

test("the same start handed over twice, and starts and ends that come twice or late, change nothing", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a"])]);
  const first = await p.link([start("a", { on: "Ship it", as: "Fix" })]);
  expect(await p.link([start("a", { on: "Ship it", as: "Fix" }, true)])).toEqual(first);
  p.tell(ran("a", { status: "running", at: 1000 }));
  p.tell(ran("a", { status: "failed", at: 3000, why: "Out of memory." }));
  const once = await task(p, 1);
  expect(once).toMatchObject({ work: [{ status: "failed", spent: 2000, says: "Out of memory." }] });
  p.tell(ran("a", { status: "running", at: 1000 }));
  p.tell(ran("a", { status: "failed", at: 3000, why: "Out of memory." }));
  expect(await task(p, 1)).toEqual(once);
});

test("a run that goes on after it failed counts only the time it worked, and one started again by a message keeps the submon in its place", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a", "b"])]);
  await p.link([start("a", { on: "Ship it", as: "Fix" }), start("b", { on: "Ship it", as: "Review" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  p.tell(ran("b", { status: "running", at: 1500 }));
  p.tell(ran("a", { status: "failed", at: 3000 }));
  p.tell(ran("a", { status: "running", at: 60000 }));
  p.tell(ran("a", { status: "done", at: 61000, result: "It works." }));
  p.tell(ran("a", { run: 2, status: "running", at: 90000 }));
  expect(await task(p, 1)).toMatchObject({ work: [{ submon: "a", status: "running", from: 1000, again: 90000, since: 90000, spent: 3000 }, { submon: "b" }] });
});

test("a submon's own result stands in the place of Done until it is started again, and its step shows while it runs", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a"])]);
  const a = { mon: "ann", submon: "a" };
  await p.link([start("a", { on: "Ship it", as: "Review" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  await p.call("steps", { action: "add", items: [{ text: "Read it", state: "done" }, { text: "Try it on a phone", state: "doing" }] }, a);
  expect(await task(p, 1)).toMatchObject({ work: [{ says: "Step 2 of 2: Try it on a phone" }] });
  expect(await p.call("steps", { action: "show", result: { line: "x".repeat(81), ok: true } }, a)).toEqual({ text: "A result is one line of at most 80 characters, such as 2 faults.", fail: true });
  await p.call("steps", { action: "update", items: [{ id: 2, state: "done" }], result: { line: "2 faults", ok: false } }, a);
  expect(await task(p, 1)).not.toHaveProperty("work.0.line");
  p.tell(ran("a", { status: "done", at: 2000, result: "A stay lands a day off. The mail is old." }));
  expect(await task(p, 1)).toMatchObject({ work: [{ line: "2 faults", ok: false, says: "A stay lands a day off." }] });
  expect((await p.call("list", { action: "show", id: 1 })).text).toBe("1|doing|Ship it (nothing runs)\nwork: Review (a-name), done, 2 faults: A stay lands a day off.");
  p.tell(ran("a", { run: 2, status: "running", at: 3000 }));
  p.tell(ran("a", { run: 2, status: "stopped", at: 4000 }));
  expect(await task(p, 1)).not.toHaveProperty("work.0.line");
});

test("a submon reads its task and the approved spec, and hears of a line that changed with a new yes", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a"])]);
  await p.call("list", { action: "add", items: [{ text: "Ship it", spec: feature(["It opens."]) }] });
  const asked = (await task(p, 1))?.spec as { id: string };
  await p.link([start("a", { on: 1, as: "Builder" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  p.tell({ $: "mons", mons: [mon("ann", ["a", "z"])] });
  expect((await p.put("a"))?.text).toBe("You work on task 1 of your mon's todo list: Ship it\nYour part: Builder.");
  expect((await p.put("a"))?.state).toMatchObject({ task: { id: 1, text: "Ship it", state: "waiting" } });
  await p.call("answer", { item: 1, id: asked.id, yes: true });
  expect((await p.put("a"))?.text).toContain("\nIts spec, approved by the user, as line|text:\nHow it works:\n1|It opens.\n");
  const before = (await p.put("a"))?.text;
  await p.call("list", { action: "update", items: [{ id: 1, results: [{ line: 1, result: "done", proof: "Seen." }] }] });
  expect((await p.put("a"))?.text).toBe(before);
});

test("what ended while it was off is there once it is on again, as are the tasks and their submons' results", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann", ["a", "b"])]);
  await p.link([start("a", { on: "Ship it", as: "Builder" }), start("b", { on: "Ship it", as: "Review" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  p.tell(ran("b", { status: "running", at: 1200 }));
  await p.put("ann");
  await p.kill();
  const back = await new Program(dir).start([mon("ann", ["b"])]);
  expect(await back.missed([ran("b", { status: "running", at: 1200 }), ran("a", { status: "done", at: 5000, result: "Built." }), ran("b", { status: "failed", at: 6000, why: "It broke." })])).toBe(1200);
  expect(await task(back, 1)).toMatchObject({ state: "doing", work: [{ submon: "a", status: "done", says: "Built." }, { submon: "b", status: "failed", says: "It broke." }] });
});

test("a submon whose record Monland lost isn't said to work on for good, nor one of which only the latest start is lost", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann", ["a", "b", "c"])]);
  await p.link([start("a", { on: "Ship it", as: "Builder" }), start("b", { on: "Mail it", as: "Fix" }), start("c", { on: "Sell it", as: "Review" })]);
  p.tell(ran("b", { status: "running", at: 1000 }));
  p.tell(ran("b", { status: "failed", at: 2000, why: "It broke." }));
  p.tell(ran("c", { status: "running", at: 2500 }));
  p.tell(ran("b", { status: "running", at: 3000 }));
  p.tell(ran("a", { status: "running", at: 4000 }));
  await p.put("ann");
  await p.kill();
  const back = await new Program(dir).start([mon("ann", ["b", "c"])]);
  expect(await back.missed([ran("b", { status: "failed", at: 2000, why: "It broke." }), ran("c", { status: "running", at: 2500 })])).toBe(2500);
  expect(await task(back, 1)).toMatchObject({ work: [{ submon: "a", status: "failed", spent: 0 }] });
  expect(await task(back, 2)).toMatchObject({ work: [{ submon: "b", status: "failed", spent: 1000 }] });
  expect(await task(back, 3)).toMatchObject({ work: [{ submon: "c", status: "running" }] });
  expect(await line(back, 1)).toBe("1|doing|Ship it (nothing runs)");
  back.tell(ran("b", { status: "running", at: 9000 }));
  expect(await task(back, 2)).toMatchObject({ work: [{ submon: "b", status: "running" }] });
});

test("a done task keeps what its submons said, found by a search, also what came after it was done", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a"])]);
  await p.link([start("a", { on: "Ship it", as: "Review" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  await p.call("change", { action: "update", items: [{ id: 1, state: "done" }] });
  p.tell(ran("a", { status: "done", at: 2000, result: "All fine. The refund is right." }));
  p.tell(ran("a", { run: 2, status: "running", at: 3000 }));
  p.tell(ran("a", { run: 2, status: "done", at: 4000, result: "You're welcome." }));
  const found: unknown = JSON.parse((await p.call("history", { search: "refund", most: 50 })).text);
  expect(found).toMatchObject({ tasks: [{ id: 1, found: { place: "Review", text: "The refund is right." } }] });
  expect(await whole(p, 1)).toMatchObject({ state: "done", closed: { by: "user" }, work: [{ status: "done" }] });
});

test("a removed task takes its submons with it, and what they do then is about nothing", async () => {
  const p = await new Program(folder()).start([mon("ann", ["a"])]);
  await p.link([start("a", { on: "Ship it", as: "Fix" })]);
  p.tell(ran("a", { status: "running", at: 1000 }));
  await p.call("change", { action: "remove", ids: [1] });
  expect(await p.put("a")).toMatchObject({ text: "" });
  expect((await p.put("a"))?.state?.task).toBeUndefined();
  p.tell(ran("a", { status: "done", at: 2000 }));
  expect((await p.put("ann"))?.state?.items).toEqual([]);
});

test("a list this version can't read stops no start: it says nothing of it, and is asked again", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "mon-ann.json"), JSON.stringify({ mon: "ann", items: [{ id: 1, text: "Later", state: "paused", topic: null }], next: 2, took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  expect(await p.link([start("a", { on: "Ship it", as: "Fix" })])).toBeNull();
});

test("a link to a page or a pull request stays with its task, and one to nowhere is refused", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  const links = [{ name: "PR 74", url: "https://example.com/74" }, { name: "Nova's part", url: "/m/nova/todo/3" }];
  await p.call("list", { action: "add", items: [{ text: "Ship it", links }] });
  expect(await task(p, 1)).toMatchObject({ links });
  expect((await p.call("list", { action: "update", items: [{ id: 1, links: [{ name: "Bad", url: "javascript:alert(1)" }] }] })).fail).toBe(true);
  expect((await p.call("list", { action: "show", id: 1 })).text).toBe("1|open|Ship it\nlink: PR 74 https://example.com/74\nlink: Nova's part /m/nova/todo/3");
  await p.call("list", { action: "update", items: [{ id: 1, links: null }] });
  expect(await task(p, 1)).not.toHaveProperty("links");
});
