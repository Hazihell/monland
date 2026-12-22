import { afterAll, expect, test } from "bun:test";
import { chat, down, fake, Monhive, ROOT, tag, until } from "../rig.ts";

afterAll(down);

const ON = "Conversation mode is on from message ";

async function asked(k: Monhive, text: string): Promise<string> {
  await k.tell(text);
  return JSON.stringify(await until("its turn", async () => ((await fake.seen(text)).length > 0 ? await fake.body(text) : null)));
}

async function conversation(k: Monhive, on: boolean): Promise<number> {
  return (await k.api("POST", "/api/act?$=conversation&id=" + crypto.randomUUID() + "&on=" + on + "&mon=" + k.mon)).status;
}

test.concurrent("Conversation mode switched on in the app tells the mon's next turns it is on, and switched off no longer", async () => {
  const k = await Monhive.up();
  const t = tag();
  expect(await asked(k, t + ": before")).not.toContain(ON);
  expect(await conversation(k, true)).toBe(200);
  expect(await asked(k, t + ": during")).toContain(ON);
  expect(await conversation(k, false)).toBe(200);
  expect(await asked(k, t + ": after")).not.toContain(ON);
  await k.kill();
});

test.concurrent.each([
  ["switches itself off at 950k tokens of the 1M its vendor tells", "claude-api:opus-7.1:low:slow", 950000, false],
  ["stays on at 195k tokens in a window its vendor doesn't tell", "openai-api:gpt-9-vega:low:slow", 195000, true],
] as const)("Conversation mode %s", async (_, pick, input, on) => {
  const k = await Monhive.up({ vendors: "claude-api,openai-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  await until("its models listed", async () => JSON.stringify((await k.api("GET", "/api/models")).json).includes(pick.split(":")[1]));
  expect(await conversation(k, true)).toBe(200);
  await fake.next(t + ": much", { what: "reply", text: "Read.", used: { input, read: 0, write: 0 } });
  await asked(k, t + ": much");
  await until("its reply", async () => (await chat(k)).some((m) => m.text === "Read."));
  expect((await asked(k, t + ": after")).includes(ON)).toBe(on);
});

test.concurrent("a conversation refused as too long for a window its vendor doesn't tell is switched off, and the next one before it gets that long", async () => {
  const pick = "openai-api:gpt-9-vega:low:slow";
  const k = await Monhive.up({ vendors: "openai-api", default_model: pick, summary_model: pick });
  const t = tag();
  const much = async (text: string) => {
    await conversation(k, true);
    await fake.next(text, { what: "reply", text: "Read " + text, used: { input: 260000, read: 0, write: 0 } });
    await asked(k, text);
    await until("its reply", async () => (await chat(k)).some((m) => m.text === "Read " + text));
  };
  await much(t + ": one");
  await fake.next(t + ": over", { what: "error", kind: "prompt-too-long", reset: 0 });
  expect(await asked(k, t + ": over")).toContain(ON);
  await until("its refusal", async () => (await chat(k)).some((m) => m.text.startsWith("No reply: ")));
  expect(await asked(k, t + ": after")).not.toContain(ON);

  await much(t + ": two");
  expect(await asked(k, t + ": then")).not.toContain(ON);
});
