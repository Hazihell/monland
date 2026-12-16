import { afterAll, expect, test } from "bun:test";
import { WIRE, type Mate } from "../../View.ts";
import { chat, down, fake, gate, tag, Troop, until, waiting } from "../rig.ts";

afterAll(down);

const HEAD = "Your todo list's open, doing and waiting items, as id|state|text, done ones left out (the todo tool changes it):";

const inside_json = (text: string) => JSON.stringify(text).slice(1, -1);

const sent = async (match: string) => JSON.stringify(await until("a request with " + match, async () => await fake.body(match)));

type Todo = Array<{ id: number; state: string; since?: number }>;

const todo = async (k: Troop, agent: string, args: object) => (await k.api("POST", "/api/agents/" + agent + "/todo", args)).json.todo as Todo;

const other = async (k: Troop) => ((await k.api("POST", "/api/agents", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.agent as { id: string }).id;

// the team as a browser's socket is told it, the latest first
function team(k: Troop): { told: Mate[][]; close: () => void } {
  const told: Mate[][] = [];
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&agent=" + k.agent, { headers: { cookie: k.cookie } } as unknown as string[]);
  ws.onmessage = (m) => {
    const msg = (String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : {}) as { $?: string; agents?: Mate[] };
    if (msg.$ === "team" && msg.agents !== undefined) {
      told.unshift(msg.agents);
    }
  };
  return { told, close: () => ws.close() };
}

async function turn(k: Troop, text: string): Promise<void> {
  await k.tell(text);
  await until("its turn on " + text, async () => {
    const all = await chat(k);
    return all.slice(all.findIndex((m) => m.text === text)).some((m) => m.kind === "reply");
  });
}

test.concurrent("a mon's todo list lasts across turns and a server restart: each turn carries its open and doing items, with the user's changes, and none done", async () => {
  const k = await Troop.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Rotate the " + t + " keys" }, { text: "Tell the " + t + " team", topic: "ops" }] }]] });
  await turn(k, t + ": plan");

  await turn(k, t + ": later");
  expect(await sent(t + ": later")).toContain(inside_json(HEAD + "\n1|open|Rotate the " + t + " keys\n2|open|[ops] Tell the " + t + " team\n\n"));

  const ticked = await k.api("POST", "/api/agents/" + k.agent + "/todo", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(ticked).toEqual({ status: 200, json: { todo: [{ id: 1, text: "Rotate the " + t + " keys", state: "done", topic: null }, { id: 2, text: "Tell the " + t + " team", state: "open", topic: "ops" }] } });
  await k.kill();
  await k.start();

  await turn(k, t + ": after");
  expect(await sent(t + ": after")).toContain(inside_json(HEAD + "\n2|open|[ops] Tell the " + t + " team\n\n"));
});

test.concurrent("a mon's open todo items stay in its turns once the turn that added them is summarized", async () => {
  const k = await Troop.up();
  const t = tag();
  const herons = "Count the " + t + " herons" + " on the far shore of the lake".repeat(12);
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: herons, state: "doing" }, { text: "Tell the user", state: "done" }] }]] });
  await turn(k, t + ": plan");
  await until("the summary of the call that added them", async () => (await fake.seen("Compaction: Count the " + t + " herons")).length > 0);

  await turn(k, t + ": now");
  const now = await sent(t + ": now");
  expect(now).toContain(inside_json(HEAD + "\n1|doing|" + herons + "\n\n"));
  expect(now).not.toContain(inside_json("|done|Tell the user"));
});

test.concurrent("a submon's todo list is its own: its open items open each later run of its, and come back, with the owner's changes, once its provider compacted its context", async () => {
  const k = await Troop.up();
  const t = tag();
  const at = async (id: string) => ((await k.api("GET", "/api/sessions")).json as unknown as Array<{ id: string; at: number }>).find((r) => r.id === id)?.at ?? 0;
  await fake.next(t + ": map", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Map the " + t + " coast" }] }]] });
  await fake.next(t + ": count", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Count the " + t + " gulls" }] }]] });
  const [map, count] = await k.subagents({ task: t + ": map", name: "map" }, { task: t + ": count", name: "count" });
  await map.status("done");
  await count.status("done");
  expect((await map.page()).todo).toEqual([{ id: 1, text: "Map the " + t + " coast", state: "open", topic: null }]);
  expect((await count.page()).todo).toEqual([{ id: 1, text: "Count the " + t + " gulls", state: "open", topic: null }]);

  const before = await at(count.id);
  const ticked = await k.api("POST", "/api/sessions/" + count.id + "/todo", { action: "update", items: [{ id: 1, state: "done" }] });
  expect(ticked.json.todo).toEqual([{ id: 1, text: "Count the " + t + " gulls", state: "done", topic: null }]);
  expect(await at(count.id)).toBeGreaterThan(before);

  await fake.next(t + ": go on", { what: "tool", calls: [["Bash", { command: gate(t), run_in_background: true }]] });
  await until("its holder ended", () => map.holder() === null);
  expect((await map.say(t + ": go on", t + "-1")).status).toBe(200);
  expect(await sent(t + ": go on")).toContain(inside_json(HEAD + "\n1|open|Map the " + t + " coast\n\n"));
  await until("its command running", () => waiting(t));
  await k.api("POST", "/api/sessions/" + map.id + "/todo", { action: "add", items: [{ text: "Chart the " + t + " reefs" }] });
  expect((await map.say("/compact", t + "-2")).status).toBe(200);
  await until("its context compacted", () => map.logged().some((x) => x.ev.k === "compacted"));
  expect((await map.say(t + ": then", t + "-3")).status).toBe(200);
  expect(await sent(t + ": then")).toContain(inside_json(HEAD + "\n1|open|Map the " + t + " coast\n2|open|Chart the " + t + " reefs"));
  map.open(t);
  await map.status("done");
  expect(map.logged().flatMap(({ ev }) => (ev.k === "heard" ? [String((ev as { id?: string }).id).split("/").at(-1)] : []))).toEqual([t + "-2", t + "-3"]);
});

test.concurrent("the team each browser is told carries each mon's items waiting on the user, without their notes, and is told again as they change", async () => {
  const k = await Troop.up();
  const t = tag();
  const two = await other(k);
  const seen = team(k);
  const added = await todo(k, k.agent, { action: "add", items: [{ text: "Approve " + t + " PR 18", state: "waiting", note: "Tests pass." }, { text: "Rotate the keys" }, { text: "Answer: which " + t + " name?", state: "waiting" }] });
  const its = await todo(k, two, { action: "add", items: [{ text: "Its own " + t, state: "waiting" }] });
  const waits = (agent: string) => seen.told[0]?.find((m) => m.id === agent)?.waits;
  await until("both lists told", () => waits(k.agent)?.length === 2 && waits(two)?.length === 1);
  expect(waits(k.agent)).toEqual([{ id: 1, text: "Approve " + t + " PR 18", since: added[0].since ?? -1, noted: true }, { id: 3, text: "Answer: which " + t + " name?", since: added[2].since ?? -1, noted: false }]);
  expect(waits(two)).toEqual([{ id: 1, text: "Its own " + t, since: its[0].since ?? -1, noted: false }]);

  await todo(k, k.agent, { action: "update", items: [{ id: 1, state: "done" }] });
  await until("the change told", () => waits(k.agent)?.length === 1);
  expect(waits(k.agent)?.map((w) => w.id)).toEqual([3]);
  seen.close();
});

test.concurrent("a message of the user's that links a todo item of its mon's waiting on the user turns that item open before the mon reads it; other items stay as they were", async () => {
  const k = await Troop.up();
  const t = tag();
  const two = await other(k);
  await todo(k, k.agent, { action: "add", items: [{ text: "Approve " + t + " PR 18", state: "waiting" }, { text: "Pick a " + t + " name", state: "waiting" }, { text: "Ship it", state: "done" }] });
  await todo(k, two, { action: "add", items: [{ text: "Its own", state: "waiting" }] });

  await turn(k, t + ": merge it\n\n[Todo 1: Approve PR 18](/a/" + k.agent + "/todo#1) [Todo 3: Ship it](/a/" + k.agent + "/todo#3) [Todo 1: Its own](/a/" + two + "/todo#1)");
  expect((await todo(k, k.agent, { action: "show" })).map((i) => [i.id, i.state])).toEqual([[1, "open"], [2, "waiting"], [3, "done"]]);
  expect((await todo(k, two, { action: "show" })).map((i) => i.state)).toEqual(["waiting"]);
  expect(await sent(t + ": merge it")).toContain(inside_json(HEAD + "\n1|open|Approve " + t + " PR 18\n2|waiting|Pick a " + t + " name\n\n"));
});
