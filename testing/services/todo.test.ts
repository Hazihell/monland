import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Subprocess } from "bun";
import { z } from "zod";
import { ROOT } from "../rig.ts";

const THINGS = z.array(z.record(z.string(), z.unknown()));
const SAID = z.discriminatedUnion("$", [
  z.object({ $: z.literal("ready") }),
  z.object({ $: z.literal("put"), mon: z.string(), submon: z.string().optional(), state: z.object({ items: THINGS }).nullable(), text: z.string(), waits: THINGS.optional() }),
  z.object({ $: z.literal("result"), id: z.string(), out: z.object({ text: z.string(), fail: z.boolean(), say: z.string().optional() }) }),
]);
type Said = z.infer<typeof SAID>;
type Put = Extract<Said, { $: "put" }>;
type Out = Extract<Said, { $: "result" }>["out"];
type Row = { mon: string; submon?: string; row: { whose: string; items: string; next: number } };

const UP = new Set<Subprocess>();
afterAll(() => UP.forEach((p) => p.kill(9)));

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "todo-"));

class Program {
  private said: Said[] = [];
  private heard = 0;
  private wake = Promise.withResolvers<undefined>();
  private calls = 0;
  private p;

  constructor(dir: string) {
    this.p = Bun.spawn(["bun", path.join(ROOT, "addons/todo/main.ts")], { cwd: dir, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    UP.add(this.p);
    void this.listen();
  }

  private async listen(): Promise<void> {
    let rest = "";
    for await (const some of this.p.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + some).split("\n");
      rest = lines.pop() ?? "";
      this.said.push(...lines.filter(Boolean).map((line) => SAID.parse(JSON.parse(line))));
      this.wake.resolve(undefined);
      this.wake = Promise.withResolvers();
    }
  }

  tell(msg: object): void {
    void this.p.stdin.write(JSON.stringify(msg) + "\n");
    void this.p.stdin.flush();
  }

  private async hears(fits: (x: Said) => boolean): Promise<Said> {
    for (;;) {
      const at = this.said.findIndex((x, k) => k >= this.heard && fits(x));
      if (at >= 0) {
        this.heard = at + 1;
        return this.said[at];
      }
      await this.wake.promise;
    }
  }

  async start(mons: object[], old?: Row[]): Promise<this> {
    this.tell({ $: "hello", protocol: 1, data: ".", settings: {}, saved: [], user: { languages: [], zone: "UTC" }, old });
    await this.hears((x) => x.$ === "ready");
    this.tell({ $: "mons", mons });
    return this;
  }

  async call(tool: string, input: object, whose: { mon: string; submon?: string } = { mon: "ann" }, folders: string[] = []): Promise<Out> {
    const id = "c" + ++this.calls;
    this.tell({ $: "call", id, tool, input, ...whose, folders });
    const got = await this.hears((x) => x.$ === "result" && x.id === id);
    return got.$ === "result" ? got.out : { text: "", fail: true };
  }

  async put(id: string): Promise<Put | undefined> {
    this.tell({ $: "call", id: "settled", tool: "whole", input: { id: 0 }, mon: "nobody", folders: [] });
    await this.hears((x) => x.$ === "result" && x.id === "settled");
    return this.said.findLast((x): x is Put => x.$ === "put" && (x.submon ?? x.mon) === id);
  }

  ended(): Promise<number> {
    return this.p.exited;
  }

  kill(): Promise<number> {
    this.p.kill(9);
    return this.p.exited;
  }
}

const mon = (id: string, submons: string[] = [], archived = false) => ({ id, name: id[0].toUpperCase() + id.slice(1), archived, submons: submons.map((s) => ({ id: s, name: s, runs: true })) });
const row = (whose: string, items: object[], next: number, more: { submon?: string } = {}): Row => ({ mon: more.submon === undefined ? whose : "ann", ...more, row: { whose, items: JSON.stringify(items), next } });

const SPEC = { $: "approved", at: 10, lines: [{ n: 1, text: "Open works.", result: { is: "done", proof: "It did.", at: 30 } }], not: "speed", asks: [{ id: "a1", since: 40, why: "Shorter.", n: 1, now: "It opens." }], past: [{ at: 20, n: 1, was: "Open.", now: "Open works." }] };
const ITEMS = [
  { id: 2, text: "Sign in", state: "doing", topic: "phone", note: "Free.", files: [{ name: "Plan", url: "/media/00000000000000a1.png" }], spec: SPEC, due: "2027-01-01" },
  { id: 5, text: "Which name?", state: "waiting", topic: null, since: 7, options: ["Ann", "Bo"] },
  { id: 9, text: "Rest", state: "done", topic: null },
];
const read = (dir: string, name: string) => z.object({ items: z.unknown(), next: z.number() }).parse(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));

test("every list of the old table comes over as it was, with what a later version wrote beside its fields, and the next id goes on from it", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann", ["5ab"])], [row("ann", ITEMS, 12), row("5ab", [{ id: 1, text: "Read", state: "open", topic: null }], 2, { submon: "5ab" })]);
  expect((await p.put("ann"))?.state?.items).toEqual([{ ...ITEMS[0], state: "waiting", since: 40 }, ITEMS[1], ITEMS[2]]);
  expect((await p.put("5ab"))?.text).toContain("1|open|Read");
  expect(read(dir, "mon-ann.json").items).toEqual(ITEMS);
  expect((await p.call("list", { action: "add", items: [{ text: "Next" }] })).text).toEndWith("\n12|open|Next");
});

test("started again with the same rows, as after a crash halfway, it doubles nothing and keeps what changed since", async () => {
  const dir = folder();
  const rows = [row("ann", ITEMS, 12), row("bo", [{ id: 1, text: "Dig", state: "open", topic: null }], 2)];
  const first = await new Program(dir).start([mon("ann"), mon("bo")], rows);
  await first.call("list", { action: "update", items: [{ id: 5, state: "done" }] });
  await first.kill();
  fs.rmSync(path.join(dir, "mon-bo.json"));
  fs.writeFileSync(path.join(dir, "mon-bo.json.new"), "{\"mon\":\"bo\",\"it");
  const again = await new Program(dir).start([mon("ann"), mon("bo")], rows);
  expect((await again.call("list", { action: "show" })).text).toContain("5|done|Which name?");
  expect((await again.call("list", { action: "show" }, { mon: "bo" })).text).toBe("Your todo list, as id|state|text:\n1|open|Dig");
  expect(fs.readdirSync(dir).filter((name) => name.startsWith("aside"))).toEqual([]);
});

test("a row an earlier version changed since takes the list's place, and the list it takes it from is laid aside when it had changed too", async () => {
  const dir = folder();
  const first = await new Program(dir).start([mon("ann"), mon("bo")], [row("ann", ITEMS, 12), row("bo", [{ id: 1, text: "Dig", state: "open", topic: null }], 2)]);
  await first.call("list", { action: "add", items: [{ text: "Only here" }] });
  await first.kill();
  const back = await new Program(dir).start([mon("ann"), mon("bo")], [row("ann", [ITEMS[1]], 13), row("bo", [{ id: 1, text: "Dig", state: "done", topic: null }], 2)]);
  expect((await back.call("list", { action: "show" })).text).toBe("Your todo list, as id|state|text:\n5|waiting|Which name?");
  expect((await back.call("list", { action: "show" }, { mon: "bo" })).text).toContain("1|done|Dig");
  const aside = fs.readdirSync(dir).filter((name) => name.startsWith("aside"));
  expect(aside).toEqual([expect.stringMatching(/^aside-\d+-mon-ann\.json$/) as string]);
  expect(JSON.stringify(read(dir, aside[0]).items)).toContain("Only here");
});

test("a list this version can't read is shown to no one and takes no change, and is kept as it was for one that can", async () => {
  const dir = folder();
  const later = [{ id: 1, text: "Dig", state: "blocked", topic: null }];
  const p = await new Program(dir).start([mon("ann")], [row("ann", later, 2)]);
  const kept = fs.readFileSync(path.join(dir, "mon-ann.json"), "utf8");
  expect(await p.put("ann")).toBeUndefined();
  expect(await p.call("list", { action: "add", items: [{ text: "More" }] })).toEqual({ text: "A later version of Monland wrote this todo list and this one can't read it, so it can't be shown or changed.", fail: true });
  await p.kill();
  const again = await new Program(dir).start([mon("ann")]);
  expect((await again.call("list", { action: "show" })).fail).toBe(true);
  expect(fs.readFileSync(path.join(dir, "mon-ann.json"), "utf8")).toBe(kept);
  expect(kept).toContain("blocked");
});

test("on a full disk a change is refused and the list stays whole, and lists that don't fit come over once there is room", async () => {
  const dir = folder();
  expect(Bun.spawnSync(["mount", "-t", "tmpfs", "-o", "size=256k", "tmpfs", dir]).exitCode).toBe(0);
  const fill = path.join(dir, "other");
  const full = (left: number) => {
    const { bavail, bsize } = fs.statfsSync(dir);
    fs.writeFileSync(fill, Buffer.alloc(bavail * bsize - left));
  };
  const many = Array.from({ length: 30 }, (_, k) => ({ id: k + 1, text: "Item " + (k + 1), state: "open", topic: null, note: "n".repeat(1500) }));
  const first = await new Program(dir).start([mon("ann")], [row("ann", many, 31)]);
  await first.put("ann");
  full(8192);
  expect((await first.call("list", { action: "add", items: [{ text: "One more" }] })).fail).toBe(true);
  expect(read(dir, "mon-ann.json").items).toEqual(many);
  await first.kill();

  const rows = [row("ann", many, 31), row("bo", many, 31)];
  const cut = new Program(dir);
  cut.tell({ $: "hello", protocol: 1, data: ".", settings: {}, saved: [], user: { languages: [], zone: "UTC" }, old: rows });
  expect(await cut.ended()).not.toBe(0);
  fs.rmSync(fill);
  await new Program(dir).start([mon("ann"), mon("bo")], rows);
  expect([read(dir, "mon-ann.json").items, read(dir, "mon-bo.json").items]).toEqual([many, many]);
});

test("a mon and a submon each have their own list, and a submon's keeps only a plan's fields", async () => {
  const p = await new Program(folder()).start([mon("ann", ["5ab"])]);
  await p.call("list", { action: "add", items: [{ text: "Mine" }] });
  await p.call("steps", { action: "add", items: [{ text: "Its own", note: "Left out.", spec: { lines: ["No."] } }] }, { mon: "ann", submon: "5ab" });
  expect((await p.put("ann"))?.state?.items.map((i) => i.text)).toEqual(["Mine"]);
  expect((await p.put("5ab"))?.state?.items).toEqual([{ id: 1, text: "Its own", state: "open", topic: null }]);
  expect(await p.put("5ab")).not.toHaveProperty("waits");
});

test("what the mon is told changes only with what it says: a note, a file or an answer's option leaves it word for word", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Which name?", state: "waiting", options: ["Ann"] }, { text: "Dig", topic: "garden" }] });
  const before = (await p.put("ann"))?.text;
  expect(before).toBe("Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the tool todo__list changes it):\n1|waiting|Which name?\n2|open|[garden] Dig");
  await p.call("list", { action: "update", items: [{ id: 1, note: "Ask Bo too.", options: ["Ann", "Bo"] }] });
  expect((await p.put("ann"))?.text).toBe(before);
});

test("what waits on the user is put with what it asks: a question with its answers and a Done, a spec with no Done to press unread", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Which name?", state: "waiting", note: "For the boat.", options: ["Ann"] }, { text: "Sign in", spec: { lines: ["Open works.", "Close works."] } }, { text: "Dig" }] });
  const waits = (await p.put("ann"))?.waits;
  expect(waits).toEqual([
    { key: "1", name: "Todo 1", text: "Which name?", since: expect.any(Number), note: "For the boat.", options: ["Ann"], path: "#1", open: null, done: "done" },
    { key: "2", name: "Todo 2", text: "Sign in", since: expect.any(Number), needs: "Spec, 2 lines", path: "/2", open: "Read and approve" },
  ]);
  const no = { text: "This changed as you pressed Done, so nothing was done: read it again.", fail: true };
  expect(await p.call("done", { key: "1", text: "Which colour?", note: "For the boat." })).toEqual(no);
  expect(await p.call("done", { key: "1", text: "Which name?" })).toEqual(no);
  await p.call("done", { key: "1", text: "Which name?", note: "For the boat." });
  expect((await p.put("ann"))?.waits?.map((w) => w.key)).toEqual(["2"]);
});

test("an answer goes to the mon as the user's words, and one to an archived mon is refused with what to do", async () => {
  const p = await new Program(folder()).start([mon("ann"), mon("bo", [], true)]);
  const asked = async (who: string) => {
    await p.call("list", { action: "add", items: [{ text: "Sign in", spec: { lines: ["Open works."] } }] }, { mon: who });
    const spec = (await p.put(who))?.state?.items[0].spec as { id: string };
    return p.call("answer", { item: 1, id: spec.id, yes: true }, { mon: who });
  };
  expect(await asked("ann")).toEqual({ text: "", fail: false, say: "I approve the spec, go ahead: [Todo 1: Sign in](/m/ann/todo#1)" });
  expect(await asked("bo")).toEqual({ text: "Bo is archived: restore it in Settings to answer it.", fail: true });
});

test("the user's own edit changes an item's words, topic and state, and nothing else of it", async () => {
  const p = await new Program(folder()).start([mon("ann")], [row("ann", ITEMS, 12)]);
  expect((await p.call("change", { action: "update", items: [{ id: 2, text: "Sign in again", note: "", spec: null, files: null }] })).fail).toBe(false);
  expect((await p.put("ann"))?.state?.items[0]).toEqual({ ...ITEMS[0], text: "Sign in again", state: "waiting", since: 40 });
});

test("a list too heavy to send whole leaves out what the heaviest items hold, which the page then asks for", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  const lines = Array.from({ length: 60 }, (_, k) => k + " " + "語".repeat(490));
  await p.call("list", { action: "add", items: [{ text: "Light", note: "Kept." }, ...[1, 2, 3].map((k) => ({ text: "Heavy " + k, spec: { lines } }))] });
  const items = (await p.put("ann"))?.state?.items ?? [];
  expect(items[0]).toMatchObject({ text: "Light", note: "Kept." });
  const left = items.filter((i) => i.less !== undefined);
  expect(left[0]).toMatchObject({ state: "waiting", less: { stand: { says: "60 lines", asks: "line" } } });
  expect(new TextEncoder().encode(JSON.stringify(items)).length).toBeLessThan(256 * 2 ** 10);
  expect(JSON.parse((await p.call("whole", { id: left[0].id })).text)).toMatchObject({ spec: { $: "asked", lines: lines.map((text, k) => ({ n: k + 1, text })) } });
});
