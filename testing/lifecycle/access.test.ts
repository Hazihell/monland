import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { z } from "zod";
import { chat, down, fake, model, Monland, repo, ROOT, shell, tag, until, VIAS } from "../rig.ts";

let k: Monland;

beforeAll(async () => {
  k = await Monland.up();
});

afterAll(down);

const CALLS = [["GET", "/0123abcd"], ["POST", "/0123abcd/say"], ["POST", "/0123abcd/stop"], ["POST", "/0123abcd/archive"], ["POST", "/0123abcd/resume"]];

test("a page on another port of the same host, or one that hides its own, can't open the owner's socket", async () => {
  const opened = (origin?: string) => new Promise<boolean>((ok) => {
    const ws = k.link("&mon=" + k.mon, origin === undefined ? {} : { origin });
    ws.onopen = () => [ws.close(), ok(true)];
    ws.onerror = () => ok(false);
  });
  expect([await opened(), await opened(k.url), await opened("http://127.0.0.1:1"), await opened("http://127.0.0.1"), await opened("null")]).toEqual([true, true, false, false, false]);
});

test("a page of another port or name of the owner's site, or one that hides its own, can't change anything as the owner, whether or not the browser says how near it is", async () => {
  const add = async (headers: Record<string, string>) => (await fetch(k.url + "/api/addons/todo/call", { method: "POST", headers: { cookie: k.cookie, "content-type": "application/json", ...headers }, body: JSON.stringify({ mon: k.mon, name: "change", input: { action: "add", items: [{ text: "Sign in" }] } }) })).status;
  const from = (host: string, origin: string) => add({ host, origin });
  expect([
    await add({ origin: "http://127.0.0.1:1" }),
    await add({ origin: "null" }),
    await from("box.home.example:8788", "http://laptop.home.example:9999"),
    await from("[::1]:8788", "http://[::1]:9999"),
    await add({ origin: k.url, "sec-fetch-site": "same-site" }),
  ]).toEqual([403, 403, 403, 403, 403]);
  expect([
    await add({ origin: k.url }),
    await from("box.home.example", "http://box.home.example"),
    await from("box.home.example:443", "https://box.home.example"),
    await from("127.0.0.1:8788", "http://box.home.example"),
    await add({ host: "box.home.example", origin: "https://box.home.example:8443", "sec-fetch-site": "same-origin" }),
  ]).toEqual([200, 200, 200, 200, 200]);
});

test("no page can hold the app in a frame, however the browser asks for it", async () => {
  const policy = async (headers: Record<string, string>) => (await fetch(k.url + "/m/" + k.mon, { headers: { cookie: k.cookie, ...headers } })).headers.get("content-security-policy");
  expect([await policy({ "sec-fetch-mode": "navigate" }), await policy({})]).toEqual(["frame-ancestors 'none'", "frame-ancestors 'none'"]);
});

test("no file but Monland's own can be a service worker", async () => {
  const status = async (file: string, headers: Record<string, string> = {}) => (await fetch(k.url + file, { headers: { cookie: k.cookie, ...headers } })).status;
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(await (await fetch(k.url + "/")).text())?.[1] ?? "";
  const as_worker = { "service-worker": "script" };
  expect([await status(script), await status(script, as_worker), await status("/sw.js", as_worker)]).toEqual([200, 403, 200]);
});

test("the sessions' calls answer only the signed-in owner; a malformed sign-in cookie reads as signed out", async () => {
  const stranger = "0".repeat(43);
  for (const [method, p] of CALLS) {
    for (const cookie of ["", "monland=" + stranger, "monland=%E0%A4%A"]) {
      const res = await fetch(k.url + "/api/submons" + p, { method, headers: { cookie, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify({ text: "hello", request: "r-1", force: true }) : undefined });
      expect([method, p, cookie, res.status]).toEqual([method, p, cookie, 401]);
    }
  }
});

async function another(): Promise<string> {
  const res = await fetch(k.url + "/auth", { method: "POST", redirect: "manual", body: new URLSearchParams({ code: k.code(), to: "/" }) });
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("monland=")) ?? "";
}

const ROWS = z.array(z.object({ id: z.string(), used: z.number(), mine: z.boolean() }));
const others = async () => ROWS.parse((await k.api("GET", "/api/logins")).json).filter((l) => !l.mine);
const sign_out = async () => {
  for (const { id } of await others()) {
    expect((await k.api("POST", "/api/logins/" + id + "/revoke", {})).status).toBe(200);
  }
};

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const NAMES = z.array(z.object({ id: z.string(), name: z.string(), mine: z.boolean() }));
const mine = async () => NAMES.parse((await k.api("GET", "/api/logins")).json).find((l) => l.mine);
const version = async () => z.object({ version: z.string() }).parse((await k.api("GET", "/api/settings")).json).version;

const media = () => path.join(k.dir, "mons", k.mon, "media");

test.each<[string, () => Promise<string> | string, (t: string) => Promise<string> | string | Buffer, () => Promise<unknown> | number]>([
  ["a message", () => "/api/act?$=say&id=" + crypto.randomUUID() + "&sizes=&mon=" + k.mon, (t) => t + ": hi", async () => (await chat(k)).length],
  ["a setting", () => "/api/settings", async (t) => JSON.stringify({ version: await version(), set: { hidden_models: t } }), version],
  ["a name", async () => "/api/logins/" + (await mine())?.id, (t) => JSON.stringify({ name: t }), async () => (await mine())?.name],
  ["a file", () => "/api/media?name=dot.png&mon=" + k.mon, () => PIXEL, () => (fs.existsSync(media()) ? fs.readdirSync(media()).length : 0)],
])("%s whose browser is signed out while it is on its way isn't taken", async (_, at, text, kept) => {
  const sent = async (cookie: string, meanwhile: () => Promise<void>) => {
    const body = Buffer.from(await text(tag()));
    const req = http.request(k.url + await at(), { method: "POST", headers: { cookie, "content-type": "application/json", "content-length": body.length } });
    const status = new Promise<number | undefined>((ok, no) => req.on("response", (res) => ok(res.resume().statusCode)).on("error", no));
    req.write(body.subarray(0, 1));
    await meanwhile();
    req.end(body.subarray(1));
    return status;
  };
  const before = await kept();
  expect(await sent(await another(), async () => {
    await until("the start of it at the server", async () => (await others()).some((l) => l.used > 0));
    await sign_out();
  })).toBeGreaterThanOrEqual(400);
  expect(await kept()).toEqual(before);
  expect(await sent(k.cookie, async () => {})).toBe(200);
  await until("the same of one signed in", async () => (await kept()) !== before);
});

test.each([
  ["is signed out by another", async (_: string) => sign_out()],
  ["signs itself out", async (cookie: string) => expect((await fetch(k.url + "/api/logout", { method: "POST", headers: { cookie } })).status).toBe(204)],
])("what a browser has open ends at once as it %s", async (_, out_of) => {
  const cookie = await another();
  const ws = k.link("&mon=" + k.mon, { cookie });
  let ended = 0;
  ws.onclose = () => { ended = Date.now(); };
  await until("its link", async () => (await others()).some((l) => l.used > 0) && ws.readyState === WebSocket.OPEN);
  await out_of(cookie);
  const out = Date.now();
  await until("its end", () => ended > 0);
  expect(ended - out).toBeLessThan(1000);
});

const LOGIN = "bun " + path.join(ROOT, "ops/cli.ts") + " serve login; echo ";
const REFUSED = "a mon's command can't sign a browser in or out";

test.each(VIAS)("`monland serve login` is refused in the command of a submon (%s)", async (via) => {
  const own = await Monland.on(via);
  const t = tag();
  await fake.next(t + ": work", { what: "tool", calls: [shell(via, LOGIN + t + "-ran", true)] });
  await own.submons({ task: t + ": work", name: "login", repo: repo(), base: "main", ...model(via) });
  const told = await until("what its command said", async () => (await fake.last(t + "-ran")).at(-1)?.text);
  expect(told).toContain(REFUSED);
  expect(told).not.toContain("Sign-in code");
});

test("`monland serve login` is refused in a command a mon runs on the server's computer", async () => {
  await k.device("box");
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "MONLAND_DIR=" + k.dir + " " + LOGIN + t + "-ran" }]] });
  await k.tell(t + ": go");
  const told = await until("what its command said", async () => (await fake.last(t + "-ran")).at(-1)?.text);
  expect(told).toContain(REFUSED);
  expect(k.code()).toMatch(/^\d{6}$/);
});
