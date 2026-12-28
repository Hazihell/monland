import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { example } from "../addons.ts";
import { double_press_lasts, rests } from "../press.ts";
import { chat, down, Monland, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await down();
});

const SCREENS: Array<[string, BrowserContextOptions]> = [["a phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["a wide screen", { viewport: { width: 1440, height: 900 } }]];
const EARLY = "What you pressed had only just come there or changed, so nothing was done. Press it again.";

const MAIN = `
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let left = [];
for await (const line of console) {
  const m = JSON.parse(line);
  if (m.$ === "hello") send({ $: "ready" });
  else if (m.$ === "ping") send({ $: "pong" });
  else if (m.$ === "stop") process.exit(0);
  else if (m.$ === "call") {
    left = m.tool === "ask" ? m.input.left : left.filter((x) => x !== m.input.what || x.startsWith("Stay"));
    send({ $: "put", id: "p", mon: m.mon, state: left });
    send({ $: "result", id: m.id, out: { text: "ok", fail: false, ...(m.tool === "ask" ? {} : { say: "Approved " + m.input.what }) } });
  }
}`;

const PAGE = `import { useEffect, useState } from "react";
export function Page({ monland, state, path }) {
  const [n, setN] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const draw = () => setN((n) => n + 1);
    window.addEventListener("draw", draw);
    return () => window.removeEventListener("draw", draw);
  }, []);
  const approve = (what) => void monland.call("ok", { what }).catch(() => {});
  const key = { "/by-place": (x, i) => i, "/anew": (x) => x + n }[path] ?? ((x) => x);
  const list = <ul>{(state ?? []).map((x, i) => <li key={key(x, i)} style={{ height: 60 }}><button style={{ height: 40 }} onClick={() => approve(x)}>Approve</button> {x}</li>)}</ul>;
  if (path === "/under") return <>{list}{open ? <div style={{ position: "fixed", inset: 0, zIndex: 9 }} onClick={() => setOpen(false)}>Cover</div> : null}</>;
  if (path === "/div") return <div onClick={() => monland.call("ok", { what: "Apples" }).catch((e) => setN(e.message))}>No button {n}</div>;
  return <>{list}<p>Drawn</p></>;
}`;

type Asks = { k: Monland; page: Page; ask: (...left: string[]) => Promise<void>; press: (n?: number) => Promise<void>; approved: () => Promise<string[]>; refused: () => Promise<void> };

async function asks(as: BrowserContextOptions, path: string, ...left: string[]): Promise<Asks> {
  const k = await Monland.up();
  const input = { type: "object" };
  const app = { experimental: true, file: "app.tsx", places: ["page"], address: "asks", calls: [{ name: "ask", info: "Asks.", input }, { name: "ok", info: "Approves.", input, press: true }] };
  expect(await k.api("POST", "/api/addons", { url: example("asks", (m) => Object.assign(m, { tools: [], settings: [], app }), { "main.ts": MAIN, "app.tsx": PAGE }) })).toMatchObject({ status: 200 });
  const ask = async (...now: string[]) => expect(await k.api("POST", "/api/addons/asks/call", { mon: k.mon, name: "ask", input: { left: now } })).toMatchObject({ status: 200 });
  await ask(...left);
  const ctx = await browser.newContext(as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon + "/asks" + path);
  await page.getByText(path === "/div" ? "No button" : left[0]).waitFor();
  const at = path === "/div" ? null : await page.getByRole("button", { name: "Approve" }).first().boundingBox();
  const press = async (n = 0) => {
    const { x, y } = { x: (at?.x ?? 0) + 8, y: (at?.y ?? 0) + 8 + 60 * n };
    await (as.hasTouch === true ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  };
  const approved = async () => (await chat(k)).flatMap((m) => (m.kind === "user" ? [m.text] : []));
  return { k, page, ask, press, approved, refused: () => page.getByText(EARLY).waitFor() };
}

test.concurrent.each(SCREENS.flatMap(([on, as]) => [["a list", ""], ["a list whose buttons stay as its lines change", "/by-place"], ["a list just drawn anew", "/anew"]].map(([what, path]) => [on, what, path, as] as const)))("on %s, of %s, two quick presses on one spot approve the first alone, and the user reads why; a press after that approves the next", async (_, __, path, as) => {
  const { k, page, press, approved, refused } = await asks(as, path, "Apples", "Pears");
  await rests(page);
  const over = await double_press_lasts(page);
  for (let n = 0; n < 3; n++) {
    await page.evaluate(() => new Promise((ok) => (window.dispatchEvent(new Event("draw")), requestAnimationFrame(ok))));
  }
  await press();
  await page.getByText("Apples").waitFor({ state: "detached" });
  await until("Apples approved", async () => (await approved()).length === 1);
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual(["Approved Apples"]);
  await press();
  await until("Pears approved", async () => (await approved()).length === 2);
  expect(await approved()).toEqual(["Approved Apples", "Approved Pears"]);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a press is refused on what just came, on what just slid under the finger, and on what lay under something that just went", async (_, as) => {
  const { k, page, ask, press, approved, refused } = await asks(as, "", "Apples");
  await rests(page);
  let over = await double_press_lasts(page);
  await ask("Apples", "Pears");
  await page.getByText("Pears").waitFor();
  await press(1);
  await refused();
  await over();

  await page.reload();
  await page.getByText("Pears").waitFor();
  await rests(page);
  over = await double_press_lasts(page);
  await ask("Limes", "Apples");
  await page.getByText("Limes").waitFor();
  await press(1);
  await refused();
  await over();

  await page.goto(k.url + "/m/" + k.mon + "/asks/under");
  await page.getByText("Cover").waitFor();
  await rests(page);
  over = await double_press_lasts(page);
  await press();
  await page.getByText("Cover").waitFor({ state: "detached" });
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await press();
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s two buttons that stood still take a press each at once, one after the other", async (_, as) => {
  const { k, page, press, approved } = await asks(as, "", "Stay plums", "Stay figs");
  await rests(page);
  const over = await double_press_lasts(page);
  await press();
  await press(1);
  await until("both approved", async () => (await approved()).length === 2);
  await over();
  expect((await approved()).sort()).toEqual(["Approved Stay figs", "Approved Stay plums"]);
  await k.kill();
});

test.concurrent("a press on what is no button is not the user's word", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/div", "Apples");
  await rests(page);
  await page.getByText("No button").click();
  await page.getByText("No button Only the user's own press runs ok").waitFor();
  expect(await approved()).toEqual([]);
  await k.kill();
});
