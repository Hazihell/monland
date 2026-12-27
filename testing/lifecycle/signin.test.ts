import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WIRE } from "../../protocol/app.ts";
import { account_signed, down, fake, SUB, tag, Monland, until } from "../rig.ts";

afterAll(down);

type Note = { text: string; signed_out?: unknown };

async function notes(k: Monland): Promise<Note[]> {
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&mon=" + k.mon, { headers: { cookie: k.cookie } } as unknown as string[]);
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

async function sign_in(k: Monland): Promise<void> {
  const { id, url } = (await k.api("POST", "/api/signins", { provider: "claude", account: "personal" })).json as { id: string; url: string };
  const code = /<code>([^<]+)<\/code>/.exec(await (await fetch(url)).text())?.[1] ?? "";
  expect(await k.api("POST", "/api/signins/code", { id, code })).toEqual({ status: 200, json: {} });
}

test.concurrent("a mon whose Claude sign-in the service refuses says so with the account, which signed in again from the app runs the turn again on its new sign-in", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  await fake.next(t + ": hi", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": hi");
  const note = { text: "No reply: the sign-in to Claude · personal is off or has ended. Once it's signed in again, this turn runs again.", signed_out: { provider: "claude", account: "personal" } };
  await until("the note of the sign-in", async () => (await notes(k)).some((n) => n.signed_out !== undefined));
  expect((await notes(k)).filter((n) => n.signed_out !== undefined)).toEqual([note]);

  await sign_in(k);
  const token = (JSON.parse(fs.readFileSync(path.join(k.home, ".claude", ".credentials.json"), "utf8")) as { claudeAiOauth: { accessToken: string } }).claudeAiOauth.accessToken;

  await until("the turn again, on the new sign-in", async () => (await fake.seen("It's signed in again: go on.")).some((x) => x.path === "/v1/messages" && x.auth === "Bearer " + token));
});

test.concurrent("a message that joins a turn whose sign-in is refused gets one note, and the model has it once signed in again", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  const refused = async () => (await notes(k)).filter((n) => n.signed_out !== undefined).length;
  await fake.next(t + ": hi", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": hi");
  await until("the first note", async () => (await refused()) === 1);

  await fake.next(t + ": again", { what: "error", kind: "auth-expired", reset: 0 });
  await sign_in(k);
  await k.tell(t + ": again");
  await until("the refused turn's end", async () => (await refused()) > 1 && !(await k.state()).busy);
  expect(await refused()).toBe(2);

  await sign_in(k);
  await k.tell(t + ": more");
  await until("the message in the next call", async () => (await fake.last(t + ": more")).some((m) => m.text.includes(t + ": again")));
});

// a turn that did work, joined by a message, then refused
async function joined(k: Monland, t: string): Promise<void> {
  await fake.next(t + ": hi", { what: "tool", calls: [["schedules", {}], ["schedules", {}]], pace: 2000 });
  await k.tell(t + ": hi");
  await until("the first call", async () => (await fake.seen(t + ": hi"))[0]);
  await fake.next(t + ": again", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": again");
}

test.concurrent("a message that joins a turn whose sign-in is refused after it did work goes to the fallback at once, not only once signed in", async () => {
  const k = await Monland.up({ default_model: "best", profiles: { best: [SUB.default_model, "openai-api:gpt-9-vega:low:slow"] } });
  const t = tag();
  await joined(k, t);

  await until("the note", async () => (await notes(k)).some((n) => n.signed_out !== undefined));
  await until("the fallback's call", async () => (await fake.seen(t + ": again")).some((c) => c.vendor === "openai-api"));
});

test.concurrent("a message that joins a turn whose sign-in is refused is answered at once on the Claude account the mon was switched to meanwhile", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  account_signed(path.join(k.dir, "claude-work"));
  await joined(k, t);
  expect((await k.api("POST", "/api/mons/" + k.mon, { account: "work" })).json.error).toBeUndefined();

  await until("the new account's call", async () => (await fake.seen(t + ": again")).length === 2);
  expect(new Set((await fake.seen(t + ": again")).map((c) => c.auth)).size).toBe(2);
});

test.concurrent("a sign-in link Claude Code writes in pieces is given whole", async () => {
  const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pieces-")), "claude");
  fs.writeFileSync(bin, "#!/bin/sh\nprintf 'Opening browser… visit:\\nhttps://claude.ai/oauth/authorize?z-'\nsleep 0.3\nprintf 'pieces\\nPaste code here if prompted > '\nread code\n", { mode: 0o755 });
  const k = await Monland.up({ ...SUB, claude: bin });

  expect((await k.api("POST", "/api/signins", { provider: "claude", account: "personal" })).json).toMatchObject({ url: "https://claude.ai/oauth/authorize?z-pieces" });
});
