import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { example, kept, pids } from "../addons.ts";
import { chrome, running, tabs_in } from "../browsing.ts";
import { down, fake, Monland, ROOT, tag, until } from "../rig.ts";

afterAll(down);

const JOB = path.join(ROOT, "ops/cli.ts");

async function signed(): Promise<{ k: Monland; secret: string; revoke: () => Promise<unknown> }> {
  const k = await Monland.up();
  const { json } = await k.api("POST", "/api/tokens", { mon: k.mon, name: "prices" });
  return { k, secret: String(json.secret), revoke: () => k.api("POST", "/api/tokens/" + String(json.id) + "/revoke", {}) };
}

const NONE = { type: "object", properties: {} };
const COMMANDS = [
  { name: "says", info: "Says how it was called.", input: { type: "object", properties: { text: { type: "string" }, more: { type: "string" } }, required: ["text"], additionalProperties: false } },
  { name: "fails", info: "Fails with an exit of its own.", input: NONE },
  { name: "hangs", info: "Never answers.", input: NONE },
];

async function with_example(id: string): Promise<Awaited<ReturnType<typeof signed>>> {
  const it = await signed();
  await it.k.api("POST", "/api/addons", { url: example(id, (m) => (m.commands = COMMANDS)) });
  await until("its process up", () => pids(it.k.dir, id).length === 1);
  return it;
}

function started(url: string, secret: string, args: string[], stdin: "pipe" | Response = new Response("")) {
  return Bun.spawn(["bun", JOB, "addon", ...args], { env: { ...process.env, MONLAND_TOKEN: secret, MONLAND_URL: url }, stdin, stdout: "pipe", stderr: "pipe" });
}

async function ran(url: string, secret: string, args: string[], stdin?: "pipe" | Response): Promise<{ code: number; out: string; err: string }> {
  const p = started(url, secret, args, stdin);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

test.concurrent("a script calls a command an addon declares, as its token's mon, with texts, a file or stdin; nothing else of an addon can be called, and no mon is offered the command", async () => {
  const { k, secret, revoke } = await with_example("shop");
  const file = path.join(k.home, "script.js");
  fs.writeFileSync(file, "of a file");
  const says = async (args: string[], stdin?: Response) => await ran(k.url, secret, ["shop", "says", ...args], stdin);
  expect(await says(["--text", "a b", "--timeout", "20"])).toEqual({ code: 0, out: JSON.stringify(["a b", null, k.mon, 20]) + "\n", err: "" });
  expect((await says(["--text", "@" + file, "--more", "-"], new Response("of stdin"))).out).toBe(JSON.stringify(["of a file", "of stdin", k.mon, 60]) + "\n");
  const long = "é".repeat(200_000);
  expect(JSON.parse((await says(["--text", "-"], new Response(long))).out)).toEqual([long, null, k.mon, 60]);

  expect(await says(["--word", "x"])).toMatchObject({ code: 1, err: expect.stringContaining("shop__says didn't run: its input doesn't match its schema.") as string });
  for (const [addon, command] of [["shop", "echo"], ["browser", "open"], ["browser", "read"], ["secrets", "ask"], ["nowhere", "says"]]) {
    const { code, err } = await ran(k.url, secret, [addon, command]);
    expect([addon, command, code, err.split(":")[1]]).toEqual([addon, command, 1, " No tool " + addon + "__" + command + " for a script"]);
  }
  expect(await ran(k.url, secret, ["shop", "fails"])).toEqual({ code: 42, out: "", err: "monland: no lamps left\n" });
  for (const wrong of [["--text"], ["text"], ["--text", "a", "--timeout", "301"], ["--text", "a", "--timeout", "0"]]) {
    expect([wrong, (await says(wrong)).code]).toEqual([wrong, 2]);
  }

  const t = tag();
  await k.tell(t + ": hello");
  const [asked] = await until("its turn", async () => {
    const seen = (await fake.seen(t + ": hello")).filter((x) => x.model !== "");
    return seen.length > 0 ? seen : null;
  });
  expect(JSON.stringify(asked)).not.toMatch(/shop__says|browser__fetch/);

  expect(await ran(k.url, "", ["shop", "says", "--text", "a"])).toMatchObject({ code: 1, err: expect.stringContaining("no MONLAND_TOKEN") as string });
  await revoke();
  expect(await ran(k.url, secret, ["shop", "says", "--text", "a"])).toEqual({ code: 1, out: "", err: "monland: No token, or one revoked: a script signs in with MONLAND_TOKEN.\n" });
}, 60000);

test.concurrent("a call ends by its time limit with the command, the server or stdin hanging, and at once with no server; its addon is told when the caller is killed", async () => {
  const { k, secret } = await with_example("slow");
  const timed = async (args: string[], stdin?: "pipe") => {
    const began = Date.now();
    const { code, err } = await ran(k.url, secret, ["slow", ...args], stdin);
    return { code, err, soon: Date.now() - began < 5000 };
  };
  expect(await timed(["hangs", "--timeout", "2"])).toEqual({ code: 3, err: expect.stringMatching(/took (too long and was stopped|over 2 s)\.\n$/) as string, soon: true });
  expect(await timed(["says", "--text", "-", "--timeout", "2"], "pipe")).toEqual({ code: 3, err: "monland: slow says took over 2 s.\n", soon: true });

  const hanging = () => kept(k.dir, "slow", "hanging");
  const last = hanging();
  const caller = started(k.url, secret, ["slow", "hangs"]);
  const id = await until("the call at work", () => (hanging() !== last ? hanging() : null));
  caller.kill("SIGKILL");
  await until("the addon told", () => kept(k.dir, "slow", "cancelled") === id);

  k.proc?.kill("SIGSTOP");
  expect(await timed(["says", "--text", "a", "--timeout", "2"])).toEqual({ code: 3, err: "monland: slow says took over 2 s.\n", soon: true });
  k.proc?.kill("SIGCONT");
  await k.kill();
  expect(await timed(["says", "--text", "a"])).toEqual({ code: 4, err: expect.stringContaining("can't reach the server") as string, soon: true });
}, 60000);

test.concurrent("a script reads a page in the browser; its tab goes when the caller is killed, and with a server killed outright, which opens it no more", async () => {
  const { k, secret } = await signed();
  let [asked, open] = [0, 0];
  using site = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: async (req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/hangs") {
      [asked, open] = [asked + 1, open + 1];
      await new Promise((done) => req.signal.addEventListener("abort", done));
      open--;
    }
    return new Response("<title>Lamps</title><p class=price>10</p>", { status: pathname === "/no" ? 403 : 200, headers: { "content-type": "text/html" } });
  } });
  const at = "http://127.0.0.1:" + site.port;
  const data = path.join(k.dir, "addons", "browser", "data");
  await k.api("POST", "/api/addons/browser/settings", { set: { program: chrome() } });
  const args = (page: string) => ["browser", "fetch", "--url", at + page, "--script", "-"];
  const script = () => new Response("[...document.querySelectorAll('.price')].map((p) => p.textContent)");
  const got = await ran(k.url, secret, args("/list"), script());
  expect([got.code, JSON.parse(got.out)]).toEqual([0, { url: at + "/list", title: "Lamps", status: 200, value: ["10"] }]);
  expect(await ran(k.url, secret, args("/no"), script())).toEqual({ code: 10, out: "", err: "monland: The site refused this page (status 403).\n" });

  const caller = started(k.url, secret, args("/hangs"), script());
  await until("its page asked for", () => open === 1);
  caller.kill("SIGKILL");
  await until("its page let go", () => open === 0);
  await until("no tab", async () => (await tabs_in(data)).length === 0);

  const cut = ran(k.url, secret, args("/hangs"), script());
  await until("its page asked for", () => open === 1);
  await k.kill();
  expect((await cut).code).toBe(4);
  await until("no browser", () => running(data).length === 0);
  await k.start();
  expect((await ran(k.url, secret, args("/list"), script())).code).toBe(0);
  expect([asked, open]).toEqual([2, 0]);
}, 60000);
