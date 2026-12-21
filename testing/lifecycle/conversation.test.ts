import { afterAll, expect, test } from "bun:test";
import { down, fake, Monhive, tag, until } from "../rig.ts";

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
