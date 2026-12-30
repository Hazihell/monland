import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { type MonRow, WIRE } from "../../protocol/app.ts";
import { chat, down, fake, gate, kill, Monland, procs, since, tag, until, waiting } from "../rig.ts";
import { feature } from "../spec.ts";
import { app_call, items, items_of, mon_lists, puts } from "../todo.ts";

afterAll(down);

const head = (tool: string) => "Your todo list's open, doing and waiting items, as id|state|title, done ones left out (the tool " + tool + " changes it):";
const HEAD = head("todo__list");
const STEPS = head("todo__steps");

const inside_json = (text: string) => JSON.stringify(text).slice(1, -1);

const sent = async (match: string) => JSON.stringify(await until("a request with " + match, async () => await fake.body(match)));

const SPEC = z.object({ $: z.enum(["asked", "approved"]), id: z.string().optional(), lines: z.array(z.object({ result: z.unknown().optional() })) });

const other = async (k: Monland) => z.object({ id: z.string() }).parse((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.mon).id;

function team(k: Monland): { told: MonRow[][]; close: () => void } {
  const told: MonRow[][] = [];
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&mon=" + k.mon, { headers: { cookie: k.cookie } } as unknown as string[]);
  ws.onmessage = (m) => {
    const msg = (String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : {}) as { $?: string; mons?: MonRow[] };
    if (msg.$ === "team" && msg.mons !== undefined) {
      told.unshift(msg.mons);
    }
  };
  return { told, close: () => ws.close() };
}

async function turn(k: Monland, text: string): Promise<void> {
  await k.tell(text);
  await until("its turn on " + text, async () => (await since(k, text)).some((m) => m.kind === "reply"));
}

test.concurrent("a mon's todo list lasts across turns and a server restart: each turn carries its open and doing items, with the user's changes, and none done", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: "Rotate the " + t + " keys" }, { text: "Tell the " + t + " team", topic: "ops" }] }]] });
  await turn(k, t + ": plan");

  await turn(k, t + ": later");
  expect(await sent(t + ": later")).toContain(inside_json(HEAD + "\n1|open|Rotate the " + t + " keys\n2|open|[ops] Tell the " + t + " team\n\n"));

  expect((await app_call(k, "change", { action: "update", items: [{ id: 1, state: "done" }] })).status).toBe(200);
  expect(await items(k)).toMatchObject([{ id: 2, text: "Tell the " + t + " team", state: "open", topic: "ops" }, { id: 1, text: "Rotate the " + t + " keys", state: "done", topic: null, closed: { by: "user" } }]);
  await k.kill();
  await k.start();

  await turn(k, t + ": after");
  expect(await sent(t + ": after")).toContain(inside_json(HEAD + "\n2|open|[ops] Tell the " + t + " team\n\n"));
});

test.concurrent("a mon's open todo items stay in its turns once the turn that added them is summarized", async () => {
  const k = await Monland.up();
  const t = tag();
  const herons = "Count the " + t + " herons";
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: herons, state: "doing", note: "On the far shore of the lake. ".repeat(12) }, { text: "Tell the user", state: "done" }] }]] });
  await turn(k, t + ": plan");
  await until("the summary of the call that added them", async () => (await fake.seen("Summary: Count the " + t + " herons")).length > 0);

  await turn(k, t + ": now");
  const now = await sent(t + ": now");
  expect(now).toContain(inside_json(HEAD + "\n1|doing|" + herons + " (nothing runs)\n\n"));
  expect(now).not.toContain(inside_json("|done|Tell the user"));
});

test.concurrent("a submon's todo list is its own: its open items open each later run of its, and come back, with the owner's changes, once its provider compacted its context", async () => {
  const k = await Monland.up();
  const t = tag();
  const at = async (id: string) => (await k.listed()).find((r) => r.id === id)?.at ?? 0;
  await fake.next(t + ": map", { what: "tool", calls: [["todo__steps", { action: "add", items: [{ text: "Map the " + t + " coast" }] }]] });
  await fake.next(t + ": count", { what: "tool", calls: [["todo__steps", { action: "add", items: [{ text: "Count the " + t + " gulls" }] }]] });
  const [map, count] = await k.submons({ task: t + ": map", name: "map" }, { task: t + ": count", name: "count" });
  await map.status("done");
  await count.status("done");
  expect(items_of((await map.page()).puts)).toEqual([{ id: 1, text: "Map the " + t + " coast", state: "open", topic: null }]);
  expect(items_of((await count.page()).puts)).toEqual([{ id: 1, text: "Count the " + t + " gulls", state: "open", topic: null }]);

  const before = await at(count.id);
  await app_call(k, "change", { action: "update", items: [{ id: 1, state: "done" }] }, { submon: count.id });
  expect(items_of((await count.page()).puts)).toEqual([{ id: 1, text: "Count the " + t + " gulls", state: "done", topic: null, closed: { by: "user", at: expect.any(Number) as number } }]);
  expect(await at(count.id)).toBeGreaterThan(before);

  await fake.next(t + ": go on", { what: "tool", calls: [["Bash", { command: gate(t), run_in_background: true }]] });
  await until("its holder ended", () => map.holder() === null);
  expect((await map.say(t + ": go on", t + "-1")).status).toBe(200);
  expect(await sent(t + ": go on")).toContain(inside_json(STEPS + "\n1|open|Map the " + t + " coast\n\n"));
  await until("its command running", () => waiting(t));
  await app_call(k, "change", { action: "add", items: [{ text: "Chart the " + t + " reefs" }] }, { submon: map.id });
  expect((await map.say("/compact", t + "-2")).status).toBe(200);
  await until("its context compacted", () => map.logged().some((x) => x.ev.k === "compacted"));
  expect((await map.say(t + ": then", t + "-3")).status).toBe(200);
  expect(await sent(t + ": then")).toContain(inside_json(STEPS + "\n1|open|Map the " + t + " coast\n2|open|Chart the " + t + " reefs"));
  map.open(t);
  await map.status("done");
  expect(map.logged().flatMap(({ ev }) => (ev.k === "heard" ? [String((ev as { id?: string }).id).split("/").at(-1)] : []))).toEqual([t + "-2", t + "-3"]);
});

test.concurrent("the team each browser is told carries each mon's items waiting on the user, without their notes, and is told again as they change", async () => {
  const k = await Monland.up();
  const t = tag();
  const two = await other(k);
  const seen = team(k);
  await mon_lists(k, { action: "add", items: [{ text: "Approve " + t + " PR 18", state: "waiting", need: "Yes or no?", note: "Tests pass." }, { text: "Rotate the keys" }, { text: "Answer: which " + t + " name?", state: "waiting", need: "Yes or no?" }] });
  await mon_lists(k, { action: "add", items: [{ text: "Its own " + t, state: "waiting", need: "Yes or no?" }] }, two);
  const waits = (mon: string) => seen.told[0]?.find((m) => m.id === mon)?.waiting;
  await until("both lists told", () => waits(k.mon)?.length === 2 && waits(two)?.length === 1);
  const its = { $: "put", addon: "todo", since: expect.any(Number) as number };
  expect(waits(k.mon)).toEqual([expect.objectContaining({ ...its, key: "1", text: "Approve " + t + " PR 18", noted: true }), expect.objectContaining({ ...its, key: "3", text: "Answer: which " + t + " name?", noted: false })]);
  expect(JSON.stringify(waits(k.mon))).not.toContain("Tests pass.");
  expect(waits(two)).toEqual([expect.objectContaining({ ...its, key: "1", text: "Its own " + t, noted: false })]);

  await app_call(k, "change", { action: "update", items: [{ id: 1, state: "done" }] });
  await until("the change told", () => waits(k.mon)?.length === 1);
  expect(waits(k.mon)).toEqual([expect.objectContaining({ key: "3" })]);
  seen.close();
});

test.concurrent("a message of the user's that links a todo item of its mon's waiting on the user leaves it waiting, from the same time, for the mon to change", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, { action: "add", items: [{ text: "Approve " + t + " PR 18", state: "waiting", need: "Yes or no?" }, { text: "Ship it", state: "done" }] });
  const before = await items(k);

  await turn(k, t + ": is it safe?\n\n[Todo 1: Approve PR 18](/m/" + k.mon + "/todo#1)");
  expect(await items(k)).toEqual(before);
  expect(await sent(t + ": is it safe?")).toContain(inside_json(HEAD + "\n1|waiting|Approve " + t + " PR 18 (needs: Yes or no?)\n\n"));
});

const its = (k: Monland) => procs().filter((p) => p.cmd.includes("main") && cwd(p.pid) === path.join(k.dir, "addons/todo/data"));

// null: the process has ended
function cwd(pid: number): string | null {
  try {
    return fs.readlinkSync("/proc/" + pid + "/cwd");
  } catch {
    return null;
  }
}

const spec_of = async (k: Monland) => SPEC.parse((await items(k))[0].spec);

const answer = (k: Monland, yes: object, more: object = { pressed: true }) => app_call(k, "answer", { item: 1, yes: true, ...yes }, more);

const with_spec = (t: string) => ({ action: "add", items: [{ text: "Sign in " + t, spec: feature(["Open fills the " + t + " screen.", "Close closes it."]) }] });

test.concurrent("the user's yes to a spec its mon wrote starts the mon on it, with the spec's count and no line in its turn, and it reads the lines with its tool", async () => {
  const k = await Monland.up();
  const t = tag();
  const seen = team(k);
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", with_spec(t)]] });
  await turn(k, t + ": plan");
  await until("the team told", () => seen.told[0]?.[0]?.waiting.length === 1);
  expect(seen.told[0][0].waiting[0]).toMatchObject({ $: "put", addon: "todo", key: "1", needs: "Spec, 2 lines", open: "Read and approve" });
  expect(seen.told[0][0].waiting[0]).not.toHaveProperty("done");

  await fake.next("I approve the spec, go ahead: [Todo 1: Sign in " + t, { what: "tool", calls: [["todo__list", { action: "show", id: 1 }]] });
  await fake.next("1|unchecked|Open fills the " + t, { what: "reply", text: t + " under way" });
  expect((await answer(k, { id: (await spec_of(k)).id })).status).toBe(200);
  await until("the mon at work on it", async () => (await chat(k)).some((m) => m.text === t + " under way"));
  expect((await chat(k)).filter((m) => m.kind === "user").at(-1)?.text).toBe("I approve the spec, go ahead: [Todo 1: Sign in " + t + "](/m/" + k.mon + "/todo#1)");
  const asked = await sent("I approve the spec, go ahead: [Todo 1: Sign in " + t);
  expect(asked).toContain(inside_json(HEAD + "\n1|open|Sign in " + t + " (spec: 0 of 2 done)\n\n"));
  await until("nothing waits", () => seen.told[0]?.[0]?.waiting.length === 0);
  seen.close();
});

test.concurrent("a yes whose page goes as it is sent still reaches the mon", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, with_spec(t));
  const pid = its(k)[0].pid;
  process.kill(pid, "SIGSTOP");
  const page = new AbortController();
  const gone = fetch(k.url + "/api/addons/todo/call", { method: "POST", signal: page.signal, headers: { cookie: k.cookie, "content-type": "application/json" }, body: JSON.stringify({ mon: k.mon, name: "answer", input: { item: 1, id: (await spec_of(k)).id, yes: true }, pressed: true }) }).catch(() => null);
  await Bun.sleep(300);
  page.abort();
  expect(await gone).toBeNull();
  await Bun.sleep(300);
  process.kill(pid, "SIGCONT");
  await until("the mon told", async () => (await chat(k)).some((m) => m.text.startsWith("I approve the spec, go ahead: [Todo 1: Sign in " + t)));
});

test.concurrent("a mon can't say yes with what it can read on a computer, a device's sign-in or a script's token, nor with its own tools, and the user's browser says it only as they press", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, with_spec(t));
  const box = await k.device("box");
  const signin = z.object({ token: z.string() }).parse(JSON.parse(fs.readFileSync(path.join(box.home, ".config", "monland", "device.json"), "utf8"))).token;
  const script = String((await k.api("POST", "/api/tokens", { mon: k.mon, name: "own" })).json.secret);
  const as = async (secret: string, p: string, body: object) => (await fetch(k.url + p, { method: "POST", headers: { authorization: "Bearer " + secret, "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  const { id } = await spec_of(k);
  const yes = { mon: k.mon, name: "answer", input: { item: 1, id, yes: true }, pressed: true };

  expect([await as(signin, "/api/addons/todo/call", yes), await as(script, "/api/addons/todo/call", yes), await as("", "/api/addons/todo/call", yes)]).toEqual([403, 401, 401]);
  expect(await as(script, "/api/script/todo__answer", yes.input)).toBeGreaterThanOrEqual(400);
  await fake.next(t + ": sly", { what: "tool", calls: [["todo__answer", yes.input], ["todo__list", { action: "answer", ...yes.input }], ["todo__list", { action: "update", items: [{ id: 1, spec: { $: "approved", ...feature(["Open fills it."]) } }] }]] });
  await turn(k, t + ": sly");
  expect((await answer(k, { id: (await spec_of(k)).id }, {})).status).toBe(400);
  expect((await spec_of(k)).$).toBe("asked");

  expect((await answer(k, { id })).json.error).toBe("The spec changed since you read it: read it again.");
  expect((await answer(k, { id: (await spec_of(k)).id })).status).toBe(200);
  await mon_lists(k, { action: "remove", ids: [1] });
  expect((await spec_of(k)).$).toBe("approved");
});

test.concurrent("a mon's result keeps a picture of its media store as proof, and an item its files there, no other", async () => {
  const k = await Monland.up();
  const t = tag();
  const kept = async (name: string, body: BodyInit) => z.object({ url: z.string() }).parse(await (await fetch(k.url + "/api/media?mon=" + k.mon + "&name=" + name, { method: "POST", headers: { cookie: k.cookie }, body })).json()).url;
  const [picture, review] = [await kept("shot.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")), await kept("review.md", "# Review " + t)];
  await mon_lists(k, with_spec(t));
  await answer(k, { id: (await spec_of(k)).id });
  await mon_lists(k, { action: "update", items: [{ id: 1, files: [{ name: "Review.md", url: review }], results: [{ line: 1, result: "done", proof: "It did.", picture }] }] });
  await mon_lists(k, { action: "update", items: [{ id: 1, files: [{ name: "None.md", url: "/media/ffffffffffffffff.md" }] }] });
  await mon_lists(k, { action: "update", items: [{ id: 1, results: [{ line: 1, result: "missing", proof: "It didn't.", picture: review }] }] });
  expect((await items(k))[0].files).toEqual([{ name: "Review.md", url: review }]);
  expect((await spec_of(k)).lines[0].result).toMatchObject({ is: "done", proof: "It did.", picture });
});

test.concurrent("an item's file may be any mon's, by its link with or without the mon, and has to be there", async () => {
  const k = await Monland.up();
  const mon = await other(k);
  const url = z.object({ url: z.string() }).parse(await (await fetch(k.url + "/api/media?mon=" + mon + "&name=plan.md", { method: "POST", headers: { cookie: k.cookie }, body: "# Plan " + tag() })).json()).url;
  await mon_lists(k, { action: "add", items: [{ text: "Read the plan" }] });
  for (const link of [url, url.replace("/" + mon, "")]) {
    await mon_lists(k, { action: "update", items: [{ id: 1, files: [{ name: "Plan", url: link }] }] });
    expect((await items(k))[0].files).toEqual([{ name: "Plan", url: link }]);
  }
  await mon_lists(k, { action: "update", items: [{ id: 1, files: [{ name: "None", url: "/media/" + mon + "/ffffffffffffffff.md" }] }] });
  expect((await items(k))[0].files).toEqual([{ name: "Plan", url: url.replace("/" + mon, "") }]);
});

const ROWS = (mon: string) => [
  [mon, JSON.stringify([{ id: 4, text: "Count the herons", state: "doing", topic: "lake" }]), 6],
  ["gone", JSON.stringify([{ id: 1, text: "Whose is it?", state: "open", topic: null }]), 2],
] as const;

test.concurrent("the first start after the update moves each mon's list out of the old table, which stays as it is, and leaves a list whose mon is gone where it was", async () => {
  const k = await Monland.up();
  await k.kill();
  const db = new Database(path.join(k.dir, "monland.db"));
  db.run("create table todos (whose text primary key, items text not null, next integer not null)");
  ROWS(k.mon).forEach((r) => db.query("insert into todos values (?, ?, ?)").run(...r));
  await k.start();
  expect(await until("its list", async () => (await items(k)).length > 0 && await items(k))).toEqual([{ id: 4, text: "Count the herons", state: "doing", topic: "lake", work: [] }]);
  expect(db.query("select whose, items, next from todos order by next desc").values()).toEqual(ROWS(k.mon).map((r) => [...r]));
  expect(fs.readdirSync(path.join(k.dir, "addons/todo/data")).filter((name) => name.endsWith(".json"))).toEqual(["mon-" + k.mon + ".json"]);
  db.close();

  await app_call(k, "change", { action: "update", items: [{ id: 4, state: "done" }] });
  await k.kill();
  await k.start();
  expect((await items(k)).map((i) => i.state)).toEqual(["done"]);
});

test.concurrent("with the todo off its mon has no tool of it and is told nothing of it, nothing waits, and all is back once it is on again", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, { action: "add", items: [{ text: "Rest " + t, state: "waiting", need: "Yes or no?" }] });
  expect((await k.api("POST", "/api/addons/todo", { do: "off" })).status).toBe(200);
  await turn(k, t + ": off");
  const off = await fake.body(t + ": off") as { system: unknown; tools: unknown };
  expect(JSON.stringify([off.system, off.tools]).toLowerCase()).not.toMatch(/\btodo|\bspecs?\b/);
  expect(await sent(t + ": off")).not.toContain("From the addon todo");
  expect(await puts(k)).toEqual([]);
  expect((await k.team())[0].waiting).toEqual([]);

  await k.api("POST", "/api/addons/todo", { do: "on" });
  await until("its list back", async () => (await items(k)).length === 1);
  await turn(k, t + ": on");
  expect(await sent(t + ": on")).toContain(inside_json(HEAD + "\n1|waiting|Rest " + t));
});

test.concurrent("a mon answers while the todo's program is down, with its list as it last was", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, { action: "add", items: [{ text: "Rest " + t }] });
  its(k).forEach((p) => kill(p.pid));
  await turn(k, t + ": now");
  expect(await sent(t + ": now")).toContain(inside_json(HEAD + "\n1|open|Rest " + t));
  expect((await items(k)).map((i) => i.text)).toEqual(["Rest " + t]);
});

test.concurrent("a submon starts with the todo's program hung, and its task is there once that is up again; with the todo off it starts on none, and the tasks are all back after", async () => {
  const k = await Monland.up();
  const names = async () => (await items(k)).map((i) => [i.text, i.state]);
  its(k).forEach((p) => process.kill(p.pid, "SIGSTOP"));
  const [frozen] = await k.submons({ task: tag() + ": sail", name: "sail", todo: { on: "Sail round the lake", as: "Builder" } });
  await frozen.status("done");
  its(k).forEach((p) => kill(p.pid));
  await until("its task there", async () => JSON.stringify(await names()) === JSON.stringify([["Sail round the lake", "doing"]]), 60000);

  await k.api("POST", "/api/addons/todo", { do: "off" });
  const [off] = await k.submons({ task: tag() + ": row", name: "row", todo: undefined });
  await off.status("done");
  await k.api("POST", "/api/addons/todo", { do: "on" });
  await until("the tasks back", async () => (await items(k)).length > 0);
  expect(await names()).toEqual([["Sail round the lake", "doing"]]);
}, 90000);

test.concurrent("a mon is told to write a spec before a new feature and which formats there are, only when asked or nothing at all, as the user set it", async () => {
  const k = await Monland.up();
  const t = tag();
  const rule = "From the addon todo:\nBefore you build a new feature, or a big change to one, write the user a spec on an item of your todo list and wait for their yes: ";
  const formats = "\nfeature|A new feature, or a big change to one|How it works, Architecture, Design\n\n";
  await turn(k, t + ": one");
  const every = await sent(t + ": one");
  expect(every).toContain(inside_json(rule));
  expect(every).toContain(inside_json(formats));

  expect((await app_call(k, "when", { when: "ask" })).status).toBe(200);
  await turn(k, t + ": two");
  const ask = await sent(t + ": two");
  expect(ask).toContain(inside_json("From the addon todo:\nWrite the user a spec, on an item of your todo list, only when they ask for one, "));
  expect(ask).toContain(inside_json(formats));

  expect((await app_call(k, "when", { when: "never" })).status).toBe(200);
  await turn(k, t + ": three");
  expect(await sent(t + ": three")).not.toContain("From the addon todo");
});

test.concurrent("a spec that lacks a part of its format never reaches the user: its mon is told which", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: "Sign in " + t, spec: { format: "feature", parts: [{ name: "How it works", lines: ["Open works " + t + "."] }, { name: "Design", none: "Nothing new shows." }] } }] }]] });
  await turn(k, t + ": plan");
  expect(await items(k)).toEqual([]);
  expect((await chat(k)).map((m) => m.text).join("\n")).toContain("Architecture");
});
