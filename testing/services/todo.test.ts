import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Subprocess } from "bun";
import { Database } from "bun:sqlite";
import { z } from "zod";
import { ROOT } from "../rig.ts";
import { feature } from "../spec.ts";

const THINGS = z.array(z.record(z.string(), z.unknown()));
const SAID = z.discriminatedUnion("$", [
  z.object({ $: z.literal("ready") }),
  z.object({ $: z.literal("put"), mon: z.string(), submon: z.string().optional(), state: z.object({ items: THINGS, done: z.number().optional() }).nullable(), text: z.string(), waits: THINGS.optional() }),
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
const FILE = z.object({ items: THINGS, next: z.number() });
// a file as the version before reads it, for which stage is one more thing it doesn't know
const read = (dir: string, name: string) => {
  const { items, next } = FILE.parse(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));
  return { items: items.map(({ stage: _, ...i }) => i), next };
};
const NUMBER = expect.any(Number) as number;
const by_id = (items: Array<Record<string, unknown>> = []) => items.toSorted((a, b) => Number(a.id) - Number(b.id));

test("every list of the old table comes over as it was, with what a later version wrote beside its fields, and the next id goes on from it", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann", ["5ab"])], [row("ann", ITEMS, 12), row("5ab", [{ id: 1, text: "Read", state: "open", topic: null }], 2, { submon: "5ab" })]);
  expect((await p.put("ann"))?.state?.items).toEqual([{ ...ITEMS[0], state: "waiting", since: 40 }, ITEMS[1], { ...ITEMS[2], closed: { before: NUMBER } }]);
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
  expect((await again.call("list", { action: "show" })).text).toEndWith("\n2 more, done, in the history the user sees: show with an id gives one back.");
  expect((await again.call("list", { action: "show", id: 5 })).text).toStartWith("5|done|Which name?");
  expect((await again.call("list", { action: "show" }, { mon: "bo" })).text).toBe("Your todo list, as id|state|title:\n1|open|Dig");
  expect(fs.readdirSync(dir).filter((name) => name.startsWith("aside"))).toEqual([]);
});

test("a row an earlier version changed since takes the list's place, and the list it takes it from is laid aside when it had changed too", async () => {
  const dir = folder();
  const first = await new Program(dir).start([mon("ann"), mon("bo")], [row("ann", ITEMS, 12), row("bo", [{ id: 1, text: "Dig", state: "open", topic: null }], 2)]);
  await first.call("list", { action: "add", items: [{ text: "Only here" }] });
  await first.kill();
  const back = await new Program(dir).start([mon("ann"), mon("bo")], [row("ann", [ITEMS[1]], 13), row("bo", [{ id: 1, text: "Dig", state: "done", topic: null }], 2)]);
  expect((await back.call("list", { action: "show" })).text).toBe("Your todo list, as id|state|title:\n5|waiting|Which name?\n1 more, done, in the history the user sees: show with an id gives one back.");
  expect((await back.call("list", { action: "show", id: 1 }, { mon: "bo" })).text).toStartWith("1|done|Dig");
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

test("a long history is laid aside whole when a row an earlier version left can't be read", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")], [row("ann", [{ id: 1, text: "Sign in", state: "open", topic: null }], 2)]);
  for (const from of [2, 72]) {
    const ids = Array.from({ length: 70 }, (_, k) => from + k);
    await p.call("list", { action: "add", items: ids.map((id) => ({ text: "Task " + id })) });
    await p.call("list", { action: "update", items: ids.map((id) => ({ id, state: "done" })) });
  }
  await p.kill();
  await (await new Program(dir).start([mon("ann")], [row("ann", [{ id: 1, text: "Sign in", state: "later", topic: null }], 3)])).put("ann");
  const aside = fs.readdirSync(dir).find((n) => n.startsWith("aside-")) ?? "";
  expect(read(dir, aside).items).toHaveLength(141);
});

test("on a full disk a change is refused and the list stays whole, and lists that don't fit come over once there is room", async () => {
  const dir = folder();
  expect(Bun.spawnSync(["mount", "-t", "tmpfs", "-o", "size=1m", "tmpfs", dir]).exitCode).toBe(0);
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
  await p.call("steps", { action: "add", items: [{ text: "Its own", note: "Left out.", spec: feature(["No."]) }] }, { mon: "ann", submon: "5ab" });
  expect((await p.put("ann"))?.state?.items.map((i) => i.text)).toEqual(["Mine"]);
  expect((await p.put("5ab"))?.state?.items).toEqual([{ id: 1, text: "Its own", state: "open", topic: null }]);
  expect(await p.put("5ab")).not.toHaveProperty("waits");
});

test("what the mon is told changes only with what it says: a note, a file or an answer's option leaves it word for word", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Which name?", state: "waiting", need: "Yes or no?", options: ["Ann"] }, { text: "Dig", topic: "garden" }] });
  const before = (await p.put("ann"))?.text;
  expect(before).toEndWith("\n\nYour todo list's open, doing and waiting items, as id|state|title, done ones left out (the tool todo__list changes it):\n1|waiting|Which name? (needs: Yes or no?)\n2|open|[garden] Dig");
  await p.call("list", { action: "update", items: [{ id: 1, note: "Ask Bo too.", options: ["Ann", "Bo"] }] });
  expect((await p.put("ann"))?.text).toBe(before);
});

test("what waits on the user is put with what it asks: a question with its answers and a Done, a spec with no Done to press unread", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Which name?", state: "waiting", need: "Yes or no?", note: "For the boat.", options: ["Ann"] }, { text: "Sign in", spec: feature(["Open works.", "Close works."]) }, { text: "Dig" }] });
  const waits = (await p.put("ann"))?.waits;
  expect(waits).toEqual([
    { key: "1", mark: "#1", name: "Todo 1", text: "Which name?", asks: "Yes or no?", since: expect.any(Number), note: "For the boat.", options: ["Ann"], path: "#1", done: "done" },
    { key: "2", mark: "#2", name: "Todo 2", text: "Sign in", since: expect.any(Number), needs: "Spec, 2 lines", path: "/2", open: "Read and approve" },
  ]);
  const no = { text: "This changed as you pressed Done, so nothing was done: read it again.", fail: true };
  const read = { key: "1", text: "Which name?", asks: "Yes or no?", note: "For the boat." };
  expect(await p.call("done", { ...read, text: "Which colour?" })).toEqual(no);
  expect(await p.call("done", { ...read, asks: "Now?" })).toEqual(no);
  expect(await p.call("done", { ...read, note: undefined })).toEqual(no);
  await p.call("done", read);
  expect((await p.put("ann"))?.waits?.map((w) => w.key)).toEqual(["2"]);
});

test("an answer goes to the mon as the user's words, and one to an archived mon is refused with what to do", async () => {
  const p = await new Program(folder()).start([mon("ann"), mon("bo", [], true)]);
  const asked = async (who: string) => {
    await p.call("list", { action: "add", items: [{ text: "Sign in", spec: feature(["Open works."]) }] }, { mon: who });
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
  await p.call("list", { action: "add", items: [{ text: "Light", note: "Kept." }, ...[1, 2, 3].map((k) => ({ text: "Heavy " + k, spec: feature(lines) }))] });
  const items = (await p.put("ann"))?.state?.items ?? [];
  expect(items[0]).toMatchObject({ text: "Light", note: "Kept." });
  const left = items.filter((i) => i.less !== undefined);
  expect(left[0]).toMatchObject({ state: "waiting", less: { stand: { says: "60 lines", asks: "line" } } });
  expect(new TextEncoder().encode(JSON.stringify(items)).length).toBeLessThan(256 * 2 ** 10);
  expect(JSON.parse((await p.call("whole", { id: left[0].id })).text)).toMatchObject({ spec: { $: "asked", lines: lines.map((text, k) => ({ n: k + 1, text })) } });
});

const PICTURE = "/media/00000000000000a1.png";
const asked = { $: "asked", id: "s1", since: 3, lines: [{ n: 1, text: "One  space\u00a0more." }], not: "speed" };
const old = { $: "approved", at: 10, asks: [], past: [], lines: [{ n: 1, text: "Open works." }] };
const OLD = [
  { text: "Waits for a yes", state: "doing", spec: asked },
  { text: "Waits, and says why", state: "waiting", since: 4, options: ["Ann"], spec: { ...asked, id: "s2", not: undefined } },
  { text: "Ticked with no yes", state: "done", spec: { ...asked, id: "s3" } },
  { text: "Approved", state: "open", spec: old },
  { text: "Approved and done, with a note and a file", state: "done", topic: "phone", note: "Free.\n\n- one", files: [{ name: "Plan", url: PICTURE }], spec: old },
  { text: "Checked", state: "doing", spec: { ...old, lines: [["done", 1], ["missing", 2], ["different", 4]].map(([is, n]) => ({ n, text: "Line " + n, result: { is, proof: "Seen\nso.", at: 30, ...(n === 4 ? { picture: PICTURE } : {}) } })) } },
  { text: "Changes asked for", state: "open", spec: { ...old, lines: [1, 2, 3].map((n) => ({ n, text: "Line " + n })), asks: [{ id: "a1", since: 40, why: "Shorter.", n: 1, now: "L1" }, { id: "a2", since: 41, why: "Not needed.", n: 2, now: null }, { id: "a3", since: 42, why: "Left out.", n: null, now: "Line 4" }] } },
  { text: "Changed since the yes", state: "open", spec: { ...old, past: [{ at: 20, n: 1, was: "Open.", now: "Open works." }, { at: 21, n: 2, was: null, now: "Two." }, { at: 22, n: 2, was: "Two.", now: null }] } },
  { text: "No spec", state: "open", note: "Later." },
].map((x, k) => ({ topic: null, ...x, id: k + 1 }));

const as_kept = (dir: string) => read(dir, "mon-ann.json").items;

test("a spec of every shape from before there were formats is kept and shown to the letter, approved or not as it was, whatever becomes of the formats", async () => {
  const dir = folder();
  const items = THINGS.parse(JSON.parse(JSON.stringify(OLD)));
  fs.writeFileSync(path.join(dir, "mon-ann.json"), JSON.stringify({ mon: "ann", items, next: 10, took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  const specs = async () => by_id((await p.put("ann"))?.state?.items).map((i) => i.spec);
  const before = items.map((i) => i.spec);
  expect(await specs()).toEqual(before);
  await p.call("formats", { action: "change", id: "feature", parts: [{ name: "Only", says: "All of it", picture: true }] });
  await p.call("when", { when: "never" });
  await p.call("list", { action: "add", items: [{ text: "One more" }] });
  expect((await specs()).slice(0, 9)).toEqual(before);
  expect(as_kept(dir).slice(0, 9)).toEqual(items);
  expect((await p.call("answer", { item: 1, id: "s1", yes: true })).fail).toBe(false);
  expect(as_kept(dir)[0]).toMatchObject({ state: "doing", spec: { $: "approved", lines: asked.lines, not: "speed", asks: [], past: [] } });
});

test("an ask with words the user sent alone moves into the database and back out to the file unchanged, and forward again after the version before", async () => {
  const dir = folder();
  const spec = { ...SPEC, asks: [{ ...SPEC.asks[0], alone: { words: "Opens what?\nThe window?", at: 50 } }, { id: "a2", since: 41, why: "Left out.", n: null, now: "It closes.", alone: { words: "When?", at: 51 } }] };
  fs.writeFileSync(path.join(dir, "mon-ann.json"), JSON.stringify({ mon: "ann", items: [{ ...ITEMS[0], spec }], next: 10, took: null }));
  const moved = async (): Promise<unknown> => {
    const p = await new Program(dir).start([mon("ann")]);
    const shown = (await p.put("ann"))?.state?.items[0].spec;
    await p.kill();
    const db = new Database(path.join(dir, "tasks.db"), { readonly: true });
    const { body } = z.object({ body: z.string() }).parse(db.query("select body from tasks").get());
    db.close();
    return [shown, z.object({ spec: z.unknown() }).parse(JSON.parse(body)).spec, read(dir, "mon-ann.json").items[0].spec];
  };
  expect(await moved()).toEqual([spec, spec, spec]);
  const { items, next } = read(dir, "mon-ann.json");
  fs.writeFileSync(path.join(dir, "mon-ann.json"), JSON.stringify({ mon: "ann", items: items.map((i) => ({ ...i, topic: "sea" })), next, took: null }));
  expect(await moved()).toEqual([spec, spec, spec]);
});

test("a change asked for by an earlier version takes the user's words, which are there after a restart", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "mon-ann.json"), JSON.stringify({ mon: "ann", items: ITEMS, next: 10, took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  const spec = async (from: Program) => (await from.put("ann"))?.state?.items[0].spec;
  expect(await spec(p)).toEqual(SPEC);
  const say = "About line 1 of [Todo 2: Sign in](/m/ann/todo#2), which you ask to change to: It opens.\nThis is neither a yes nor a no: nothing in the spec changes, and your ask still waits for my answer. My words: Opens what?";
  expect(await p.call("answer", { item: 2, id: "a1", words: "Opens what?" })).toEqual({ text: "", fail: false, say });
  await p.kill();
  const again = await new Program(dir).start([mon("ann")]);
  expect(await spec(again)).toEqual({ ...SPEC, asks: [{ ...SPEC.asks[0], alone: { words: "Opens what?", at: expect.any(Number) as unknown } }] });
});

test("a mon makes, changes and brings back a format, every mon it is for reads it, and it is there after a restart", async () => {
  const dir = folder();
  const first = await new Program(dir).start([mon("ann"), mon("bo")]);
  const parts = [{ name: "Cause", says: "Why it happens", picture: false }];
  expect((await first.put("bo"))?.text).toEndWith("\nfeature|A new feature, or a big change to one|How it works, Architecture, Design");
  expect((await first.call("formats", { action: "make", name: "Bug", use: "A bug", mons: ["Bo"], parts })).text).toBe("bug: Bug, version 1\nused for: A bug\nfor: only bo\nparts:\n- Cause: Why it happens");
  expect((await first.put("bo"))?.text).toEndWith("\nbug|A bug|Cause");
  expect((await first.put("ann"))?.text).not.toContain("bug|");
  await first.call("formats", { action: "change", id: "bug", use: "A bad bug", mons: null });
  await first.kill();
  const p = await new Program(dir).start([mon("ann"), mon("bo")]);
  expect((await p.put("ann"))?.text).toEndWith("\nbug|A bad bug|Cause");
  expect((await p.call("formats", { action: "back", id: "bug" })).text).toContain("version 3\nused for: A bug\nfor: only bo\n");
  expect((await p.call("formats", { action: "show" })).text).toBe("The formats of specs, as id|name|used for|for whom|parts:\nfeature|Feature|A new feature, or a big change to one|all mons|How it works, Architecture, Design\nbug|Bug|A bug|only bo|Cause");
  expect(await p.call("formats", { action: "make", name: "Other", use: "Else", mons: ["cy"], parts })).toEqual({ text: "There is no mon cy: there is ann, bo.", fail: true });
});

test("the user's settings hold over a restart: when a spec is written, a format made, saved twice as one version, brought back to its original and removed", async () => {
  const dir = folder();
  const first = await new Program(dir).start([mon("ann")]);
  const known = z.object({ when: z.string(), id: z.string().optional(), formats: z.array(z.object({ now: z.object({ n: z.number(), format: z.looseObject({ id: z.string() }) }), past: THINGS, original: z.boolean() })) });
  const does = async (p: Program, name: string, input: object) => known.parse(JSON.parse((await p.call(name, input)).text));
  const given = { name: "Bug", use: "A bug", mons: "all", parts: [{ name: "Cause", says: "Why", picture: false }] };
  expect((await does(first, "format", given)).id).toBe("bug");
  const feature_now = { id: "feature", ...given, name: "Feature" };
  await does(first, "format", feature_now);
  await does(first, "format", feature_now);
  await does(first, "when", { when: "ask" });
  await first.kill();
  const p = await new Program(dir).start([mon("ann")]);
  const now = await does(p, "setup", {});
  expect([now.when, ...now.formats.map((f) => [f.now.format.id, f.now.n, f.past.length, f.original])]).toEqual(["ask", ["feature", 2, 1, false], ["bug", 1, 0, false]]);
  expect((await does(p, "back", { id: "feature", version: 0 })).formats[0]).toMatchObject({ now: { n: 3 }, original: true });
  expect((await does(p, "drop", { id: "bug" })).formats).toHaveLength(1);
  await does(p, "when", { when: "never" });
  expect((await p.put("ann"))?.text).toBe("");
});

test("the settings are read and changed with a mon whose list this version can't read", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "mon-ann.json"), JSON.stringify({ mon: "ann", items: [{ id: 1, later: true }], next: 2, took: null }));
  const p = await new Program(dir).start([mon("ann"), mon("bo")]);
  expect((await p.call("list", { action: "show" })).fail).toBe(true);
  expect((await p.call("setup", {})).fail).toBe(false);
  expect((await p.call("when", { when: "never" })).fail).toBe(false);
  expect((await p.put("bo"))?.text).toBe("");
});

test("formats a later version wrote are left as they are, and specs go on in the one that comes with the todo", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "formats.json"), "{\"when\":\"sometimes\",\"formats\":[]}");
  const p = await new Program(dir).start([mon("ann")]);
  expect((await p.put("ann"))?.text).toContain("\nfeature|");
  expect(await p.call("when", { when: "never" })).toEqual({ text: "A later version of Monland wrote the formats and this one can't read them, so they can't be changed.", fail: true });
  expect(fs.readFileSync(path.join(dir, "formats.json"), "utf8")).toContain("sometimes");
});

const HISTORY = z.object({ tasks: z.array(z.object({ id: z.number(), text: z.string(), closed: z.unknown(), found: z.object({ place: z.string(), text: z.string() }).optional() })), more: z.boolean() });
const CLOSED = z.object({ at: z.number() });
const history = async (p: Program, search = "", after?: { at: number; id: number }) => HISTORY.parse(JSON.parse((await p.call("history", { search, most: 50, after })).text));

const LONG_AGO = [
  { id: 1, text: "Dig", state: "open", topic: null },
  { id: 2, text: "Old mail", state: "done", topic: null, spec: { $: "approved", at: 10, asks: [], past: [], lines: [{ n: 1, text: "It says if a refund is due." }] } },
  { id: 3, text: "Which name?", state: "waiting", since: 7, options: ["Ann"], topic: "boat", note: "For the boat." },
  { id: 4, text: "Row", state: "doing", topic: null, files: [{ name: "Plan", url: PICTURE }] },
];
function before_it(dir: string, items: object[] = LONG_AGO, next = 5): void {
  const file = path.join(dir, "mon-ann.json");
  const was = fs.existsSync(file) ? z.looseObject({}).parse(JSON.parse(fs.readFileSync(file, "utf8"))) : { mon: "ann", took: null };
  fs.writeFileSync(file, JSON.stringify({ ...was, items, next }));
}

test("a done task leaves the list for the history, with who closed it and when, and its id still gives it whole", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Dig", note: "Deep." }, { text: "Row" }, { text: "Sail" }] });
  const since = Date.now();
  await p.call("list", { action: "update", items: [{ id: 1, state: "done" }] });
  await p.call("change", { action: "update", items: [{ id: 2, state: "done" }] });
  expect((await p.call("list", { action: "show" })).text).toBe("Your todo list, as id|state|title:\n3|open|Sail\n2 more, done, in the history the user sees: show with an id gives one back.");
  const { tasks, more } = await history(p);
  expect(tasks).toEqual([{ id: 2, text: "Row", closed: { by: "user", at: NUMBER } }, { id: 1, text: "Dig", closed: { by: "mon", at: NUMBER } }]);
  expect(more).toBe(false);
  expect((tasks[1].closed as { at: number }).at).toBeWithin(since, Date.now() + 1);
  expect((await p.put("ann"))?.state?.done).toBe(2);
  expect(JSON.parse((await p.call("whole", { id: 1 })).text)).toMatchObject({ id: 1, text: "Dig", state: "done", note: "Deep." });
  expect(JSON.parse((await p.call("whole", { id: 9 })).text)).toBeNull();
  await p.call("change", { action: "update", items: [{ id: 1, state: "open" }] });
  expect((await history(p)).tasks.map((t) => t.id)).toEqual([2]);
});

test("the history has no limit and is searched by title, note, spec and result, a page at a time; the 100 count only what isn't done", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  for (let k = 0; k < 6; k++) {
    await p.call("list", { action: "add", items: Array.from({ length: 100 }, (_, n) => ({ text: "Task " + (k * 100 + n + 1), ...(n === 50 ? { note: "Paid by Zoë." } : {}) })) });
    await p.call("list", { action: "update", items: Array.from({ length: 100 }, (_, n) => ({ id: k * 100 + n + 1, state: "done" })) });
  }
  expect((await p.put("ann"))?.state?.done).toBe(600);
  const first = await history(p);
  const next = await history(p, "", { at: CLOSED.parse(first.tasks[49].closed).at, id: first.tasks[49].id });
  expect([first.tasks.length, first.more, first.tasks[0].id, next.tasks[0].id]).toEqual([50, true, 600, 550]);
  const zoe = await history(p, "zoe PAID");
  expect(zoe.tasks.map((t) => t.id)).toEqual([551, 451, 351, 251, 151, 51]);
  expect(zoe.tasks[0].found).toEqual({ place: "Details", text: "Paid by Zoë." });
  expect((await history(p, "zoe digs")).tasks).toEqual([]);
  expect((await p.call("list", { action: "add", items: Array.from({ length: 100 }, (_, n) => ({ text: "New " + n })) })).fail).toBe(false);
  expect(await p.call("list", { action: "add", items: [{ text: "One too many" }] })).toEqual({ text: "The list keeps at most 100 items: finish or remove some first.", fail: true });
  expect(read(dir, "mon-ann.json").items.length).toBe(100);
});

test("the lists of files move over whole, the files copied to a backup first", async () => {
  const dir = folder();
  before_it(dir);
  const was = fs.readFileSync(path.join(dir, "mon-ann.json"), "utf8");
  const p = await new Program(dir).start([mon("ann")]);
  expect(by_id((await p.put("ann"))?.state?.items)).toEqual([LONG_AGO[0], { ...LONG_AGO[1], closed: { before: NUMBER } }, LONG_AGO[2], LONG_AGO[3]]);
  expect((await history(p, "refund")).tasks).toMatchObject([{ id: 2, found: { place: "Spec, line 1" } }]);
  expect(fs.readFileSync(path.join(dir, "before-tasks-db/mon-ann.json"), "utf8")).toBe(was);
});

test("the version before finds every change in its files, and what it changes, adds, removes and moves is taken over once back", async () => {
  const dir = folder();
  before_it(dir);
  const first = await new Program(dir).start([mon("ann")]);
  await first.call("list", { action: "update", items: [{ id: 1, state: "done" }, { id: 4, text: "Row home" }] });
  await first.kill();
  const there = read(dir, "mon-ann.json");
  expect(by_id(there.items)).toEqual([{ ...LONG_AGO[0], state: "done" }, LONG_AGO[1], LONG_AGO[2], { ...LONG_AGO[3], text: "Row home" }]);

  // as it writes a list: the fields it doesn't know stay
  const kept = FILE.parse(JSON.parse(fs.readFileSync(path.join(dir, "mon-ann.json"), "utf8"))).items;
  const its = (id: number) => kept.find((i) => i.id === id) ?? {};
  const { since: _, options: __, ...answered } = its(3);
  before_it(dir, [its(4), its(1), its(2), { ...answered, state: "open" }, { id: 5, text: "Added there", state: "open", topic: null }], 6);
  const back = await new Program(dir).start([mon("ann")]);
  expect((await back.call("list", { action: "show" })).text).toBe("Your todo list, as id|state|title:\n4|doing|Row home\n3|open|[boat] Which name?\n5|open|Added there\n2 more, done, in the history the user sees: show with an id gives one back.");
  expect((await history(back)).tasks.map((t) => [t.id, t.closed])).toEqual([[1, { by: "mon", at: NUMBER }], [2, { before: NUMBER }]]);
});

test("a done task removed in the version before is gone, but for one removed from a full list to make room", async () => {
  for (const [many, left] of [[99, 98], [130, 130]]) {
    const dir = folder();
    const first = await new Program(dir).start([mon("ann")]);
    for (const some of [90, many - 90]) {
      await first.call("list", { action: "add", items: Array.from({ length: some }, () => ({ text: "Task", state: "done" })) });
    }
    await first.kill();
    const { items, next } = FILE.parse(JSON.parse(fs.readFileSync(path.join(dir, "mon-ann.json"), "utf8")));
    before_it(dir, items.filter((i) => i.id !== 95), next);
    const back = await new Program(dir).start([mon("ann")]);
    expect((await back.put("ann"))?.state?.done).toBe(left);
  }
});

test("every task that isn't done is there for the version before, also past its hundred", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  const add = (n: number) => p.call("list", { action: "add", items: Array.from({ length: n }, (_, k) => ({ text: "Task " + k })) });
  await add(100);
  await p.call("list", { action: "update", items: [{ id: 1, state: "done" }] });
  await add(1);
  await p.call("change", { action: "update", items: [{ id: 1, state: "open" }] });
  expect(read(dir, "mon-ann.json").items).toHaveLength(101);
});

test("a move tried again after the version before went on has a backup of what that one left", async () => {
  const dir = folder();
  before_it(dir);
  fs.mkdirSync(path.join(dir, "tasks.db-journal"));
  const cut = new Program(dir);
  cut.tell({ $: "hello", protocol: 1, data: ".", settings: {}, saved: [], user: { languages: [], zone: "UTC" } });
  expect(await cut.ended()).not.toBe(0);
  fs.rmdirSync(path.join(dir, "tasks.db-journal"));
  before_it(dir, [...LONG_AGO, { id: 5, text: "Added since", state: "open", topic: null }], 6);
  await (await new Program(dir).start([mon("ann")])).put("ann");
  expect(read(dir, "before-tasks-db/mon-ann.json").items).toHaveLength(5);
});

test("a file the version before changed after a move that failed halfway is backed up as that one left it", async () => {
  const dir = folder();
  before_it(dir);
  await (await new Program(dir).start([mon("ann")])).kill();
  fs.readdirSync(dir).filter((name) => name.startsWith("tasks.db")).forEach((name) => fs.rmSync(path.join(dir, name)));
  before_it(dir, [...LONG_AGO, { id: 5, text: "Added since", state: "open", topic: null }], 6);
  await (await new Program(dir).start([mon("ann")])).put("ann");
  expect(read(dir, "before-tasks-db/mon-ann.json").items).toHaveLength(5);
});

test("a file that is ahead of the database, as after a crash between the two, follows it at the next start", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  await p.call("list", { action: "add", items: [{ text: "Sign in" }] });
  const file = path.join(dir, "mon-ann.json");
  await p.kill();
  const db = fs.readFileSync(path.join(dir, "tasks.db"));
  const later = await new Program(dir).start([mon("ann")]);
  await later.call("list", { action: "update", items: [{ id: 1, text: "Sign in again" }] });
  await later.kill();
  fs.writeFileSync(path.join(dir, "tasks.db"), db);
  const back = await new Program(dir).start([mon("ann")]);
  expect((await back.put("ann"))?.state?.items.map((i) => i.text)).toEqual(["Sign in"]);
  expect(FILE.parse(JSON.parse(fs.readFileSync(file, "utf8"))).items.map((i) => i.text)).toEqual(["Sign in"]);
});

test("a move cut off halfway leaves the files as they were, and the next start moves them", async () => {
  const dir = folder();
  expect(Bun.spawnSync(["mount", "-t", "tmpfs", "-o", "size=1m", "tmpfs", dir]).exitCode).toBe(0);
  const many = Array.from({ length: 60 }, (_, k) => ({ id: k + 1, text: "Item " + (k + 1), state: k % 2 === 0 ? "open" : "done", topic: null, note: "n".repeat(1500) }));
  before_it(dir, many, 61);
  const { bavail, bsize } = fs.statfsSync(dir);
  fs.writeFileSync(path.join(dir, "other"), Buffer.alloc(bavail * bsize - 160 * 1024));
  const cut = new Program(dir);
  cut.tell({ $: "hello", protocol: 1, data: ".", settings: {}, saved: [], user: { languages: [], zone: "UTC" } });
  expect(await cut.ended()).not.toBe(0);
  expect(read(dir, "mon-ann.json").items).toEqual(many);
  fs.rmSync(path.join(dir, "other"));
  const p = await new Program(dir).start([mon("ann")]);
  expect(await history(p, "item 60")).toMatchObject({ tasks: [{ id: 60 }] });
  expect(read(dir, "before-tasks-db/mon-ann.json").items).toEqual(many);
});

const LONG = "Refunds are shown twice on the card of a guest who paid by link. Merge [PR 12](https://example.com/pr/12) before Friday? It is small.";

test("long texts from before keep every word over the move, back to the version before and forward again, with a title written meanwhile", async () => {
  const dir = folder();
  before_it(dir, [{ id: 1, text: LONG, state: "open", topic: null, note: "n".repeat(2000) }, { id: 2, text: LONG, state: "waiting", topic: null, since: 7, options: ["Yes"], note: "Seen by Bo." }, { id: 3, text: LONG, state: "done", topic: null }], 4);
  const p = await new Program(dir).start([mon("ann")]);
  const [first, second] = (await p.put("ann"))?.state?.items ?? [];
  expect(first).toMatchObject({ text: "Refunds are shown twice on the card of a guest who paid by link.", note: LONG + "\n\n" + "n".repeat(2000), untitled: true });
  expect(second).toMatchObject({ text: LONG, note: "Seen by Bo." });
  expect(read(dir, "mon-ann.json").items.map((i) => i.text)).toEqual([LONG, LONG, LONG]);
  await p.call("list", { action: "update", items: [{ id: 2, text: "Refunds shown twice", need: "Merge it?" }] });
  await p.kill();
  expect(read(dir, "mon-ann.json").items[1]).toMatchObject({ text: "Refunds shown twice", note: "Merge it?\n\n" + LONG + "\n\nSeen by Bo.", options: ["Yes"] });
  const again = await new Program(dir).start([mon("ann")]);
  expect((await again.put("ann"))?.state?.items[1]).toMatchObject({ text: "Refunds shown twice", ask: "Merge it?", note: LONG + "\n\nSeen by Bo." });
});

test("a question from before that got its title keeps its words through a change in the version before and its answer", async () => {
  const dir = folder();
  before_it(dir, [{ id: 1, text: LONG, state: "waiting", topic: null, since: 7, note: "Seen by Bo." }], 2);
  const p = await new Program(dir).start([mon("ann")]);
  await p.call("list", { action: "update", items: [{ id: 1, text: "Refunds shown twice" }] });
  await p.kill();
  before_it(dir, read(dir, "mon-ann.json").items.map((i) => ({ ...i, topic: "money" })), 2);
  const again = await new Program(dir).start([mon("ann")]);
  expect((await again.put("ann"))?.waits).toMatchObject([{ text: "Refunds shown twice", asks: LONG, note: "Seen by Bo." }]);
  await again.call("list", { action: "update", items: [{ id: 1, state: "doing" }] });
  expect((await again.put("ann"))?.state?.items).toMatchObject([{ text: "Refunds shown twice", note: LONG + "\n\nSeen by Bo." }]);
});

test("what the version before changes of an item with a question comes over with the question, or with it among the details once those are written anew, and as details once it no longer waits", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  await p.call("list", { action: "add", items: [1, 2].map((n) => ({ text: "Boat " + n, state: "waiting", need: "Buy it?", note: "Blue." })) });
  await p.kill();
  const [one, two] = FILE.parse(JSON.parse(fs.readFileSync(path.join(dir, "mon-ann.json"), "utf8"))).items;
  const { since: _, options: __, ...rest } = two;
  before_it(dir, [{ ...one, topic: "sea" }, { ...rest, state: "open" }, { ...one, id: 3, note: "Which colour should it have?" }, { ...rest, id: 4, state: "doing", note: "Bo looks at it." }], 5);
  const { state, waits = [] } = await (await new Program(dir).start([mon("ann")])).put("ann") ?? {};
  const [still, answered, , doing] = state?.items ?? [];
  expect(still).toMatchObject({ state: "waiting", topic: "sea", ask: "Buy it?" });
  expect(waits.map((w) => [w.asks, w.note])).toEqual([["Buy it?", "Blue."], [undefined, "Which colour should it have?\n\nBuy it?"]]);
  expect(answered).toMatchObject({ state: "open", note: "Buy it?\n\nBlue." });
  expect(doing).toMatchObject({ state: "doing", note: "Bo looks at it.\n\nBuy it?" });
});

test("a done task is found by its number, with or without the sign, and a link to any task says its title as it is now", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await p.call("list", { action: "add", items: Array.from({ length: 12 }, (_, k) => ({ text: "Task " + (k === 2 ? "number 12" : "of the day"), state: "done" })) });
  expect((await history(p, "#12")).tasks.map((t) => t.id)).toEqual([12]);
  expect((await history(p, "12")).tasks.map((t) => t.id)).toEqual([12, 3]);
  await p.call("list", { action: "update", items: [{ id: 3, text: "Ask **Ana** for `the list`, see [PR 12](https://example.com/12)" }, { id: 4, text: "https://example.com/a" }] });
  const { text } = await p.call("labels", { paths: ["#3", "#4", "/12?needs=1", "/99", "", "/history"] });
  expect(JSON.parse(text)).toEqual({ "#3": { label: "Ask Ana for the list, see PR 12", mark: "#3" }, "#4": { label: "https://example.com/a", mark: "#4" }, "/12?needs=1": { label: "Task of the day", mark: "#12" } });
});
