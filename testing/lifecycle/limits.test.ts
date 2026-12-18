import { afterAll, expect, test } from "bun:test";
import * as path from "node:path";
import { WIRE } from "../../View.ts";
import { account_signed, chat, down, fake, SUB, tag, token_signed, Troop, until } from "../rig.ts";

afterAll(down);

// a reset an hour or more away, so only something else ends a wait on it,
// and no other case's (fake.lift lifts the limits with the reset it's told)
function away(): number {
  return Date.now() + 3600e3 + Math.floor(Math.random() * 3600e3);
}

async function other(k: Troop): Promise<string> {
  return ((await k.api("POST", "/api/agents", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.agent as { id: string }).id;
}

type State = { limit?: unknown; again?: { limit: boolean } | null };

// the agent's chat state as the app is told it as it opens
async function state(k: Troop): Promise<State> {
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&agent=" + k.agent, { headers: { cookie: k.cookie } } as unknown as string[]);
  try {
    return await new Promise<State>((ok) => {
      ws.onmessage = (m) => {
        const msg = (String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : {}) as State & { $?: string };
        if (msg.$ === "state") {
          ok(msg);
        }
      };
    });
  } finally {
    ws.close();
  }
}

async function parked(k: Troop): Promise<void> {
  await until("its chat to wait on the limit", async () => {
    const limit = (await state(k)).limit;
    return limit !== null && limit !== undefined;
  });
}

async function replies(k: Troop, from: string): Promise<string[]> {
  const all = await chat(k);
  return all.slice(all.findIndex((m) => m.text.startsWith(from))).filter((m) => m.kind === "reply").map((m) => m.text);
}

// the agent's reply to t's first message, long enough for its compactor to
// summarize, the compactor's call for it refused by a usage limit an hour
// away, which every call on the account then meets till fake.lift(reset)
async function compactor_limited(k: Troop, t: string, reset: number): Promise<void> {
  await fake.next(t + ": one", { what: "reply", text: t + "-answer, a long reply the compactor summarizes. ".repeat(14) });
  await fake.next("Compaction: " + t + "-answer", { what: "error", kind: "usage-limit", reset });
  await k.tell(t + ": one");
  await until("its compactor to wait on the limit", async () => (await state(k)).again?.limit === true);
}

test.concurrent("a compactor call waiting out a usage limit asks again as soon as another call on its account gets through", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  const reset = away();
  await compactor_limited(k, t, reset);
  await fake.lift(reset);
  await fake.next(t + ": hi", { what: "reply", text: t + "-other" });
  await k.tell(t + ": hi", await other(k));

  await until("its compactor asked again", async () => (await fake.seen("Compaction: " + t + "-answer")).length >= 2);
});

test.concurrent("a new message asks the service again rather than wait behind a usage limit that's gone", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  const reset = away();
  await compactor_limited(k, t, reset);
  await fake.lift(reset);
  await fake.next(t + ": two", { what: "reply", text: t + "-two" });
  await k.tell(t + ": two");

  await until("its reply", async () => (await replies(k, t + ": two")).includes(t + "-two"));
});

test.concurrent("a chat waiting out a usage limit goes on as soon as another call on its account gets through", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  const reset = away();
  await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset });
  await k.tell(t + ": go");
  await parked(k);
  await fake.lift(reset);
  await fake.next(t + ": hi", { what: "reply", text: t + "-other" });
  await k.tell(t + ": hi", await other(k));

  await until("its reply", async () => (await replies(k, t + ": go")).length > 0);
});

test.concurrent("a subagent waiting out a usage limit goes on as soon as another subagent's call on its account gets through", async () => {
  const k = await Troop.up();
  const t = tag();
  const reset = away();
  await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
  const [s] = await k.subagents({ task: t + ": work", name: "la", memory: false });
  await until("it waits on the limit", async () => (await s.page()).waits === "limit");
  await fake.lift(reset);
  await k.subagents({ task: t + ": more", name: "lb", memory: false });

  expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
});

test.concurrent("a message to a subagent waiting out a usage limit has it ask again", async () => {
  const k = await Troop.up();
  const t = tag();
  const reset = away();
  await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
  const [s] = await k.subagents({ task: t + ": work", name: "lm", memory: false });
  await until("it waits on the limit", async () => (await s.page()).waits === "limit");
  await fake.lift(reset);
  expect((await s.say(t + ": go on", t + "-r")).status).toBe(200);

  expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
});

test.concurrent("an agent whose Claude account is switched while it waits out a usage limit goes on at once on the new one", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  account_signed(path.join(k.dir, "claude-work"));
  await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: away() });
  await k.tell(t + ": go");
  await parked(k);
  const r = await k.api("POST", "/api/agents/" + k.agent, { claude: "work" });
  expect(r.json.error).toBeUndefined();

  await until("its reply", async () => (await replies(k, t + ": go")).length > 0);
});

test.concurrent("a chat on a Claude account signed in with a long-lived token waits out a usage limit till the reset Claude Code tells, and asks again once it's gone", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  token_signed(k.home, k.dir, "lasting");
  expect((await k.api("POST", "/api/agents/" + k.agent, { claude: "lasting" })).json.error).toBeUndefined();
  const reset = away();
  await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset });
  await k.tell(t + ": go");
  await parked(k);
  expect((await state(k)).limit).toMatchObject({ until: Math.ceil(reset / 1e3) * 1e3, known: true });
  await fake.lift(reset);
  await fake.next(t + ": two", { what: "reply", text: t + "-two" });
  await k.tell(t + ": two");

  await until("its reply", async () => (await replies(k, t + ": two")).includes(t + "-two"));
});
