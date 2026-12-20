import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WIRE } from "../../protocol/app.ts";
import { down, fake, SUB, tag, Monhive, until } from "../rig.ts";

afterAll(down);

type Note = { text: string; signed_out?: unknown };

async function notes(k: Monhive): Promise<Note[]> {
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&agent=" + k.mon, { headers: { cookie: k.cookie } } as unknown as string[]);
  const told: Note[] = [];
  try {
    return await new Promise<Note[]>((ok) => {
      ws.onmessage = (m) => {
        const msg = (String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : {}) as { $?: string; whole?: Record<string, Note & { kind: string }> };
        told.push(...Object.values(msg.whole ?? {}).filter((e) => e.kind === "note").map((e) => ({ text: e.text, ...(e.signed_out === undefined ? {} : { signed_out: e.signed_out }) })));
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
  const k = await Monhive.up(SUB);
  const t = tag();
  await fake.next(t + ": hi", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": hi");
  const note = { text: "No reply: the sign-in to Claude · personal is off or has ended. Once it's signed in again, this turn runs again.", signed_out: { provider: "claude", account: "personal" } };
  await until("the note of the sign-in", async () => (await notes(k)).some((n) => n.signed_out !== undefined));
  expect((await notes(k)).filter((n) => n.signed_out !== undefined)).toEqual([note]);

  const { id, url } = (await k.api("POST", "/api/signins", { provider: "claude", account: "personal" })).json as { id: string; url: string };
  const code = /<code>([^<]+)<\/code>/.exec(await (await fetch(url)).text())?.[1] ?? "";
  expect(await k.api("POST", "/api/signins/code", { id, code })).toEqual({ status: 200, json: {} });
  const token = (JSON.parse(fs.readFileSync(path.join(k.home, ".claude", ".credentials.json"), "utf8")) as { claudeAiOauth: { accessToken: string } }).claudeAiOauth.accessToken;

  await until("the turn again, on the new sign-in", async () => (await fake.seen("It's signed in again: go on.")).some((x) => x.path === "/v1/messages" && x.auth === "Bearer " + token));
});

test.concurrent("a sign-in link Claude Code writes in pieces is given whole", async () => {
  const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pieces-")), "claude");
  fs.writeFileSync(bin, "#!/bin/sh\nprintf 'Opening browser… visit:\\nhttps://claude.ai/oauth/authorize?z-'\nsleep 0.3\nprintf 'pieces\\nPaste code here if prompted > '\nread code\n", { mode: 0o755 });
  const k = await Monhive.up({ ...SUB, claude: bin });

  expect((await k.api("POST", "/api/signins", { provider: "claude", account: "personal" })).json).toMatchObject({ url: "https://claude.ai/oauth/authorize?z-pieces" });
});
