import { afterAll, beforeAll, expect, test } from "bun:test";
import * as path from "node:path";
import { down, fake, model, Monland, repo, ROOT, shell, tag, until, VIAS } from "../rig.ts";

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
