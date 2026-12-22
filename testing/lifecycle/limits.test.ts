import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { WIRE } from "../../protocol/app.ts";
import { account_signed, chat, down, fake, SUB, tag, Monhive, until } from "../rig.ts";

afterAll(down);

// a reset an hour or more away, so only something else ends a wait on it,
// and no other case's (fake.lift lifts the limits with the reset it's told)
function away(): number {
  return Date.now() + 3600e3 + Math.floor(Math.random() * 3600e3);
}

async function other(k: Monhive): Promise<string> {
  return ((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.mon as { id: string }).id;
}

type State = { limit?: unknown; again?: { limit: boolean } | null };

// the mon's chat state as the app is told it as it opens
async function state(k: Monhive): Promise<State> {
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&mon=" + k.mon, { headers: { cookie: k.cookie } } as unknown as string[]);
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

async function parked(k: Monhive): Promise<void> {
  await until("its chat to wait on the limit", async () => {
    const limit = (await state(k)).limit;
    return limit !== null && limit !== undefined;
  });
}

async function replies(k: Monhive, from: string): Promise<string[]> {
  const all = await chat(k);
  return all.slice(all.findIndex((m) => m.text.startsWith(from))).filter((m) => m.kind === "reply").map((m) => m.text);
}

// the mon's reply to t's first message, long enough for a summary to
// take in, the summary call for it refused by a usage limit an hour
// away, which every call on the account then meets till fake.lift(reset)
async function summary_model_limited(k: Monhive, t: string, reset: number): Promise<void> {
  await fake.next(t + ": one", { what: "reply", text: t + "-answer, a long reply a summary takes in. ".repeat(14) });
  await fake.next("Summary: " + t + "-answer", { what: "error", kind: "usage-limit", reset });
  await k.tell(t + ": one");
  await until("its summary to wait on the limit", async () => (await state(k)).again?.limit === true);
}

test.concurrent("a summary call waiting out a usage limit asks again as soon as another call on its account gets through", async () => {
  const k = await Monhive.up(SUB);
  const t = tag();
  const reset = away();
  await summary_model_limited(k, t, reset);
  expect(fs.readFileSync(path.join(k.home, "serve.log"), "utf8")).toMatch(/^summary: .*; asking again at (.* )?\d\d:\d\d$/m);
  await fake.lift(reset);
  await fake.next(t + ": hi", { what: "reply", text: t + "-other" });
  await k.tell(t + ": hi", await other(k));

  await until("its summary asked again", async () => (await fake.seen("Summary: " + t + "-answer")).length >= 2);
});

test.concurrent("a new message asks the service again rather than wait behind a usage limit that's gone", async () => {
  const k = await Monhive.up(SUB);
  const t = tag();
  const reset = away();
  await summary_model_limited(k, t, reset);
  await fake.lift(reset);
  await fake.next(t + ": two", { what: "reply", text: t + "-two" });
  await k.tell(t + ": two");

  await until("its reply", async () => (await replies(k, t + ": two")).includes(t + "-two"));
});

test.concurrent("a chat waiting out a usage limit goes on as soon as another call on its account gets through", async () => {
  const k = await Monhive.up(SUB);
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

test.concurrent("a submon waiting out a usage limit goes on as soon as another submon's call on its account gets through", async () => {
  const k = await Monhive.up();
  const t = tag();
  const reset = away();
  await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
  const [s] = await k.submons({ task: t + ": work", name: "la", memory: false });
  await until("it waits on the limit", async () => (await s.page()).limited === "limit");
  await fake.lift(reset);
  await k.submons({ task: t + ": more", name: "lb", memory: false });

  expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
});

test.concurrent("a message to a submon waiting out a usage limit has it ask again", async () => {
  const k = await Monhive.up();
  const t = tag();
  const reset = away();
  await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
  const [s] = await k.submons({ task: t + ": work", name: "lm", memory: false });
  await until("it waits on the limit", async () => (await s.page()).limited === "limit");
  await fake.lift(reset);
  expect((await s.say(t + ": go on", t + "-r")).status).toBe(200);

  expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
});

test.concurrent("a mon whose Claude account is switched while it waits out a usage limit goes on at once on the new one", async () => {
  const k = await Monhive.up(SUB);
  const t = tag();
  account_signed(path.join(k.dir, "claude-work"));
  await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: away() });
  await k.tell(t + ": go");
  await parked(k);
  const r = await k.api("POST", "/api/mons/" + k.mon, { account: "work" });
  expect(r.json.error).toBeUndefined();

  await until("its reply", async () => (await replies(k, t + ": go")).length > 0);
});
