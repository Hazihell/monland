import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { type MonRow, WIRE } from "../../protocol/app.ts";
import { chat, down, fake, gate, tag, Monland, until, waiting } from "../rig.ts";

afterAll(down);

const HEAD = "Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):";

const inside_json = (text: string) => JSON.stringify(text).slice(1, -1);

const sent = async (match: string) => JSON.stringify(await until("a request with " + match, async () => await fake.body(match)));

const SPEC = z.object({ $: z.enum(["asked", "approved"]), id: z.string().optional(), lines: z.array(z.object({ result: z.unknown().optional() })) });

const TODO = z.array(z.object({ id: z.int(), state: z.string(), since: z.number().optional(), files: z.unknown().optional(), spec: SPEC.optional() }));

const todo = async (k: Monland, mon: string, args: object) => TODO.parse((await k.api("POST", "/api/mons/" + mon + "/todo", args)).json.todo);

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
  await until("its turn on " + text, async () => {
    const all = await chat(k);
    return all.slice(all.findIndex((m) => m.text === text)).some((m) => m.kind === "reply");
  });
}

test.concurrent("a mon's todo list lasts across turns and a server restart: each turn carries its open and doing items, with the user's changes, and none done", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Rotate the " + t + " keys" }, { text: "Tell the " + t + " team", topic: "ops" }] }]] });
  await turn(k, t + ": plan");

  await turn(k, t + ": later");
  expect(await sent(t + ": later")).toContain(inside_json(HEAD + "\n1|open|Rotate the " + t + " keys\n2|open|[ops] Tell the " + t + " team\n\n"));

  const ticked = await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(ticked).toEqual({ status: 200, json: { todo: [{ id: 1, text: "Rotate the " + t + " keys", state: "done", topic: null }, { id: 2, text: "Tell the " + t + " team", state: "open", topic: "ops" }] } });
  await k.kill();
  await k.start();

  await turn(k, t + ": after");
  expect(await sent(t + ": after")).toContain(inside_json(HEAD + "\n2|open|[ops] Tell the " + t + " team\n\n"));
});

test.concurrent("a mon's open todo items stay in its turns once the turn that added them is summarized", async () => {
  const k = await Monland.up();
  const t = tag();
  const herons = "Count the " + t + " herons" + " on the far shore of the lake".repeat(12);
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: herons, state: "doing" }, { text: "Tell the user", state: "done" }] }]] });
  await turn(k, t + ": plan");
  await until("the summary of the call that added them", async () => (await fake.seen("Summary: Count the " + t + " herons")).length > 0);

  await turn(k, t + ": now");
  const now = await sent(t + ": now");
  expect(now).toContain(inside_json(HEAD + "\n1|doing|" + herons + "\n\n"));
  expect(now).not.toContain(inside_json("|done|Tell the user"));
});

test.concurrent("a submon's todo list is its own: its open items open each later run of its, and come back, with the owner's changes, once its provider compacted its context", async () => {
  const k = await Monland.up();
  const t = tag();
  const at = async (id: string) => (await k.listed()).find((r) => r.id === id)?.at ?? 0;
  await fake.next(t + ": map", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Map the " + t + " coast" }] }]] });
  await fake.next(t + ": count", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Count the " + t + " gulls" }] }]] });
  const [map, count] = await k.submons({ task: t + ": map", name: "map" }, { task: t + ": count", name: "count" });
  await map.status("done");
  await count.status("done");
  expect((await map.page()).todo).toEqual([{ id: 1, text: "Map the " + t + " coast", state: "open", topic: null }]);
  expect((await count.page()).todo).toEqual([{ id: 1, text: "Count the " + t + " gulls", state: "open", topic: null }]);

  const before = await at(count.id);
  const ticked = await k.api("POST", "/api/submons/" + count.id + "/todo", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(ticked.json.todo).toEqual([{ id: 1, text: "Count the " + t + " gulls", state: "done", topic: null }]);
  expect(await at(count.id)).toBeGreaterThan(before);

  await fake.next(t + ": go on", { what: "tool", calls: [["Bash", { command: gate(t), run_in_background: true }]] });
  await until("its holder ended", () => map.holder() === null);
  expect((await map.say(t + ": go on", t + "-1")).status).toBe(200);
  expect(await sent(t + ": go on")).toContain(inside_json(HEAD + "\n1|open|Map the " + t + " coast\n\n"));
  await until("its command running", () => waiting(t));
  await k.api("POST", "/api/submons/" + map.id + "/todo", { action: "add", items: [{ text: "Chart the " + t + " reefs" }] });
  expect((await map.say("/compact", t + "-2")).status).toBe(200);
  await until("its context compacted", () => map.logged().some((x) => x.ev.k === "compacted"));
  expect((await map.say(t + ": then", t + "-3")).status).toBe(200);
  expect(await sent(t + ": then")).toContain(inside_json(HEAD + "\n1|open|Map the " + t + " coast\n2|open|Chart the " + t + " reefs"));
  map.open(t);
  await map.status("done");
  expect(map.logged().flatMap(({ ev }) => (ev.k === "heard" ? [String((ev as { id?: string }).id).split("/").at(-1)] : []))).toEqual([t + "-2", t + "-3"]);
});

test.concurrent("the team each browser is told carries each mon's items waiting on the user, without their notes, and is told again as they change", async () => {
  const k = await Monland.up();
  const t = tag();
  const two = await other(k);
  const seen = team(k);
  const added = await todo(k, k.mon, { action: "add", items: [{ text: "Approve " + t + " PR 18", state: "waiting", note: "Tests pass." }, { text: "Rotate the keys" }, { text: "Answer: which " + t + " name?", state: "waiting" }] });
  const its = await todo(k, two, { action: "add", items: [{ text: "Its own " + t, state: "waiting" }] });
  const waits = (mon: string) => seen.told[0]?.find((m) => m.id === mon)?.waiting;
  await until("both lists told", () => waits(k.mon)?.length === 2 && waits(two)?.length === 1);
  expect(waits(k.mon)).toEqual([{ $: "todo", id: 1, text: "Approve " + t + " PR 18", since: added[0].since ?? -1, noted: true }, { $: "todo", id: 3, text: "Answer: which " + t + " name?", since: added[2].since ?? -1, noted: false }]);
  expect(waits(two)).toEqual([{ $: "todo", id: 1, text: "Its own " + t, since: its[0].since ?? -1, noted: false }]);

  await todo(k, k.mon, { action: "update", items: [{ id: 1, state: "done" }] });
  await until("the change told", () => waits(k.mon)?.length === 1);
  expect(waits(k.mon)?.map((w) => w.$ === "todo" && w.id)).toEqual([3]);
  seen.close();
});

test.concurrent("a message of the user's that links a todo item of its mon's waiting on the user leaves it waiting, from the same time, for the mon to change", async () => {
  const k = await Monland.up();
  const t = tag();
  const added = await todo(k, k.mon, { action: "add", items: [{ text: "Approve " + t + " PR 18", state: "waiting" }, { text: "Ship it", state: "done" }] });

  await turn(k, t + ": is it safe?\n\n[Todo 1: Approve PR 18](/m/" + k.mon + "/todo#1)");
  expect((await todo(k, k.mon, { action: "show" })).map((i) => [i.id, i.state, i.since])).toEqual([[1, "waiting", added[0].since], [2, "done", undefined]]);
  expect(await sent(t + ": is it safe?")).toContain(inside_json(HEAD + "\n1|waiting|Approve " + t + " PR 18\n\n"));
});

const spec_of = async (k: Monland, mon = k.mon) => (await todo(k, mon, { action: "show" }))[0].spec;

const spec_id = async (k: Monland, mon = k.mon) => (await spec_of(k, mon))?.id;

const with_spec = (t: string) => ({ action: "add", items: [{ text: "Sign in " + t, spec: { lines: ["Open fills the " + t + " screen.", "Close closes it."] } }] });

test.concurrent("the user's yes to a spec its mon wrote starts the mon on it, with the spec's count and no line in its turn, and it reads the lines with its tool", async () => {
  const k = await Monland.up();
  const t = tag();
  const seen = team(k);
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", with_spec(t)]] });
  await turn(k, t + ": plan");
  await until("the team told", () => seen.told[0]?.[0]?.waiting.length === 1);
  expect(seen.told[0][0].waiting[0]).toMatchObject({ $: "todo", id: 1, spec: { says: "2 lines", asks: "line" } });

  await fake.next("I approve the spec, go ahead: [Todo 1: Sign in " + t, { what: "tool", calls: [["todo", { action: "show", id: 1 }]] });
  await fake.next("1|unchecked|Open fills the " + t, { what: "reply", text: t + " under way" });
  expect((await k.api("POST", "/api/mons/" + k.mon + "/todo/answer", { item: 1, id: await spec_id(k), yes: true })).status).toBe(200);
  await until("the mon at work on it", async () => (await chat(k)).some((m) => m.text === t + " under way"));
  expect((await chat(k)).filter((m) => m.kind === "user").at(-1)?.text).toBe("I approve the spec, go ahead: [Todo 1: Sign in " + t + "](/m/" + k.mon + "/todo#1)");
  const asked = await sent("I approve the spec, go ahead: [Todo 1: Sign in " + t);
  expect(asked).toContain(inside_json(HEAD + "\n1|open|Sign in " + t + " (spec: 0 of 2 done)\n\n"));
  await until("nothing waits", () => seen.told[0]?.[0]?.waiting.length === 0);
  seen.close();
});

test.concurrent("a mon can't say yes with what it can read on a computer, a device's sign-in or a script's token, nor remove an approved spec with it", async () => {
  const k = await Monland.up();
  await todo(k, k.mon, with_spec(tag()));
  const box = await k.device("box");
  const signin = z.object({ token: z.string() }).parse(JSON.parse(fs.readFileSync(path.join(box.home, ".config", "monland", "device.json"), "utf8"))).token;
  const script = String((await k.api("POST", "/api/tokens", { mon: k.mon, name: "own" })).json.secret);
  const as = async (secret: string, p: string, body: object) => (await fetch(k.url + p, { method: "POST", headers: { authorization: "Bearer " + secret, "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  const answer = "/api/mons/" + k.mon + "/todo/answer";
  const yes = { item: 1, id: await spec_id(k), yes: true };

  expect([await as(signin, answer, yes), await as(script, answer, yes), await as("", answer, yes)]).toEqual([403, 401, 401]);
  expect(await as(script, "/api/script/todo", { action: "answer", ...yes })).toBeGreaterThanOrEqual(400);
  expect((await spec_of(k))?.$).toBe("asked");
  expect((await k.api("POST", answer, yes)).status).toBe(200);
  expect(await as(signin, "/api/mons/" + k.mon + "/todo", { action: "remove", ids: [1] })).toBe(400);
  expect((await spec_of(k))?.$).toBe("approved");
});

test.concurrent("a mon's result keeps a picture of its media store as proof, an item its files there, and an archived mon's spec takes no yes", async () => {
  const k = await Monland.up();
  const t = tag();
  const kept = async (name: string, body: BodyInit) => z.object({ url: z.string() }).parse(await (await fetch(k.url + "/api/media?mon=" + k.mon + "&name=" + name, { method: "POST", headers: { cookie: k.cookie }, body })).json()).url;
  const [picture, review] = [await kept("shot.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")), await kept("review.md", "# Review " + t)];
  await todo(k, k.mon, with_spec(t));
  await k.api("POST", "/api/mons/" + k.mon + "/todo/answer", { item: 1, id: await spec_id(k), yes: true });
  await fake.next(t + ": check", { what: "tool", calls: [["todo", { action: "update", items: [{ id: 1, files: [{ name: "Review.md", url: review }], results: [{ line: 1, result: "done", proof: "It did.", picture }] }] }]] });
  await turn(k, t + ": check");
  const [item] = await todo(k, k.mon, { action: "show" });
  expect(item.files).toEqual([{ name: "Review.md", url: review }]);
  expect(item.spec?.lines[0].result).toMatchObject({ is: "done", proof: "It did.", picture });
  expect((await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 1, results: [{ line: 1, result: "done", proof: "It did.", picture: review }] }] })).status).toBe(400);

  const two = await other(k);
  await todo(k, two, with_spec(t));
  const id = await spec_id(k, two);
  await k.api("POST", "/api/mons/" + two + "/archive", {});
  const refused = await k.api("POST", "/api/mons/" + two + "/todo/answer", { item: 1, id, yes: true });
  expect(refused).toEqual({ status: 400, json: { error: "Other is archived: restore it in Settings to answer it." } });
  expect((await spec_of(k, two))?.$).toBe("asked");
});
