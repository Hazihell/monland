import { afterAll, expect, test } from "bun:test";
import { chat, down, fake, Monland, ROOT, tag, until } from "../rig.ts";

afterAll(down);

const ON = "Conversation mode is on from message ";

async function asked(k: Monland, text: string): Promise<string> {
  await k.tell(text);
  return JSON.stringify(await until("its turn", async () => ((await fake.seen(text)).length > 0 ? await fake.body(text) : null)));
}

async function conversation(k: Monland, on: boolean): Promise<number> {
  return (await k.api("POST", "/api/act?$=conversation&id=" + crypto.randomUUID() + "&on=" + on + "&mon=" + k.mon)).status;
}

test.concurrent("Conversation mode switched on in the app tells the mon's next turns it is on, and switched off no longer", async () => {
  const k = await Monland.up();
  const t = tag();
  expect(await asked(k, t + ": before")).not.toContain(ON);
  expect(await conversation(k, true)).toBe(200);
  expect(await asked(k, t + ": during")).toContain(ON);
  expect(await conversation(k, false)).toBe(200);
  expect(await asked(k, t + ": after")).not.toContain(ON);
  await k.kill();
});

test.concurrent.each([
  ["doesn't start on a reply past what the 258k tokens its vendor tells leave it", "openai-sub", 400],
  ["starts on that reply in a window its vendor doesn't tell", "openai-api", 200],
] as const)("Conversation mode %s", async (_, vendor, status) => {
  const pick = vendor + ":gpt-9-vega:low:slow";
  const k = await Monland.up({ vendors: vendor, default_model: pick, summary_model: pick });
  const t = tag();
  await until("its models listed", async () => JSON.stringify((await k.api("GET", "/api/models")).json).includes("gpt-9-vega"));
  await fake.next(t, { what: "reply", text: "x".repeat(500000) + "." });
  await k.tell(t);
  await until("its reply", async () => (await chat(k)).some((m) => m.text.endsWith("xx.")));
  expect(await conversation(k, true)).toBe(status);
});

test.concurrent.each([
  ["switches itself off at 950k tokens of the 1M its vendor tells, against which the app is told how full it is", "claude-api:opus-7.1:low:slow", 950000, false, { window: 1000000 }],
  ["stays on at 195k tokens in a window its vendor doesn't tell, and the app is told of none", "openai-api:gpt-9-vega:low:slow", 195000, true, null],
] as const)("Conversation mode %s", async (_, pick, input, on, meter) => {
  const k = await Monland.up({ vendors: "claude-api,openai-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  await until("its models listed", async () => JSON.stringify((await k.api("GET", "/api/models")).json).includes(pick.split(":")[1]));
  expect(await conversation(k, true)).toBe(200);
  expect((await k.state()).conversation).toMatchObject({ meter });
  await fake.next(t + ": much", { what: "reply", text: "Read.", used: { input, read: 0, write: 0 } });
  await asked(k, t + ": much");
  await until("its reply", async () => (await chat(k)).some((m) => m.text === "Read."));
  expect((await asked(k, t + ": after")).includes(ON)).toBe(on);
});
