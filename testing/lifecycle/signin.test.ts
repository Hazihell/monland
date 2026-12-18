import { afterAll, expect, test } from "bun:test";
import * as path from "node:path";
import { chat, down, fake, ROOT, SUB, tag, token_signed, Troop, until } from "../rig.ts";

afterAll(down);

// the credentials the fake saw on the model calls whose newest message has match
async function sent(match: string): Promise<string[]> {
  return (await fake.seen(match)).filter((x) => x.path === "/v1/messages").map((x) => x.auth);
}

test.concurrent("a mon on a Claude account signed in with a long-lived token runs its chat, its compactor and its subagents on that token", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  const token = token_signed(k.home, k.dir, "lasting");
  expect((await k.api("POST", "/api/agents/" + k.agent, { claude: "lasting" })).json.error).toBeUndefined();
  await fake.next(t + ": one", { what: "reply", text: t + "-answer, a long reply the compactor summarizes. ".repeat(14) });
  await k.tell(t + ": one");
  await until("its compactor's call", async () => (await sent("Compaction: " + t + "-answer")).length > 0);
  const [s] = await k.subagents({ task: t + ": work", name: "lasting-work", memory: false });
  await s.status("done");

  for (const match of [t + ": one", "Compaction: " + t + "-answer", t + ": work"]) {
    expect([...new Set(await sent(match))]).toEqual(["Bearer " + token]);
  }
});

test.concurrent("a mon on a Claude account whose long-lived token was signed out is told how to sign it in again, for a year first", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  token_signed(k.home, k.dir, "gone");
  expect((await k.api("POST", "/api/agents/" + k.agent, { claude: "gone" })).json.error).toBeUndefined();
  Bun.spawnSync(["bun", path.join(ROOT, "Cli.ts"), "serve", "claude", "logout", "--account", "gone"], { env: k.env() });
  await k.tell(t + ": hi");

  await until("how to sign in again", async () => (await chat(k)).some((m) => m.text.includes("claude-sub (account gone) is not signed in, or its sign-in expired: run `troop serve claude login --token --account gone` on the server for a sign-in that lasts a year, or `troop serve claude login --account gone` to sign in in the browser")));
});
