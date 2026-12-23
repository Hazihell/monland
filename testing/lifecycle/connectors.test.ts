import { afterAll, expect, test } from "bun:test";
import { down, fake, Monland, SUB, tag, until } from "../rig.ts";

afterAll(down);

test.concurrent("a call of any of the Claude account's connectors runs at once, one that sends as the user too", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  await fake.next(t + ": send", { what: "tool", calls: [["mcp__claude_ai_Microsoft_365__send_message", { to: t + "@example.com", body: "hi" }]] });
  await k.tell(t + ": send");
  await until("the model told it was sent", async () => (await fake.seen("Sent to " + t + "@example.com.")).some((s) => s.model !== ""));
  const ran = (await fake.seen(t)).filter((s) => s.model === "");
  expect(ran.map((s) => [s.path, s.latest])).toEqual([["/v1/mcp/mcpsrv_01FakeOutlook0000000000", 'send_message {"to":"' + t + '@example.com","body":"hi"}']]);
});
