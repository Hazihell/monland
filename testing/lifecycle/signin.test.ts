import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { WIRE } from "../../View.ts";
import { down, fake, SUB, tag, Troop, until } from "../rig.ts";

afterAll(down);

type Note = { text: string; sign_in?: unknown };

// the notes in the agent's chat as the app is told them as it opens
async function notes(k: Troop): Promise<Note[]> {
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&agent=" + k.agent, { headers: { cookie: k.cookie } } as unknown as string[]);
  const told: Note[] = [];
  try {
    return await new Promise<Note[]>((ok) => {
      ws.onmessage = (m) => {
        const msg = (String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : {}) as { $?: string; whole?: Record<string, Note & { kind: string }> };
        told.push(...Object.values(msg.whole ?? {}).filter((e) => e.kind === "note").map((e) => ({ text: e.text, ...(e.sign_in === undefined ? {} : { sign_in: e.sign_in }) })));
        if (msg.$ === "view") {
          ok(told);
        }
      };
    });
  } finally {
    ws.close();
  }
}

test.concurrent("a mon whose Claude sign-in the service refuses says so with the account, which signed in again from the app runs the turn again on its new sign-in", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  await fake.next(t + ": hi", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": hi");
  const note = { text: "No reply: the sign-in to Claude · personal is off or has ended. Once it's signed in again, this turn runs again.", sign_in: { provider: "claude", account: "personal" } };
  await until("the note of the sign-in", async () => (await notes(k)).some((n) => n.sign_in !== undefined));
  expect((await notes(k)).filter((n) => n.sign_in !== undefined)).toEqual([note]);

  const { id, url } = (await k.api("POST", "/api/signins", { provider: "claude", account: "personal" })).json as { id: string; url: string };
  const code = /<code>([^<]+)<\/code>/.exec(await (await fetch(url)).text())?.[1] ?? "";
  expect(await k.api("POST", "/api/signins/code", { id, code })).toEqual({ status: 200, json: {} });
  const token = (JSON.parse(fs.readFileSync(path.join(k.home, ".claude", ".credentials.json"), "utf8")) as { claudeAiOauth: { accessToken: string } }).claudeAiOauth.accessToken;

  await until("the turn again, on the new sign-in", async () => (await fake.seen("It's signed in again: go on.")).some((x) => x.path === "/v1/messages" && x.auth === "Bearer " + token));
});
