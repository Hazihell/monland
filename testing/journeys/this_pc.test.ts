import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import type { Reading } from "../../addons/this-pc/measure.ts";
import type { MonId } from "../../lib/ids.ts";
import type { Use } from "../../protocol/addon.ts";
import { mon_id, submon_id } from "../ids.ts";
import { fake, Monland, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
const GB = 2 ** 30;
const NORMAL: Reading = { on: 129700, threads: 12, cores: 6, temp: 63, cpu: 0.76, memory: { total: 14.5 * GB, free: 7.8 * GB }, disk: { total: 437 * GB, used: 149 * GB, free: 266 * GB } };

type Looks = { asked: number; for_mons: number; answers: () => Promise<Reading | null> };

async function open(k: Monland, as: BrowserContextOptions, answers: Looks["answers"], at = "/m/" + k.mon): Promise<{ page: Page; looks: Looks }> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const looks: Looks = { asked: 0, for_mons: 0, answers };
  await page.route("**/api/addons/this-pc/call", async (route) => {
    looks.asked++;
    looks.for_mons += route.request().postData()?.includes("mons") === true ? 1 : 0;
    const reading = await looks.answers();
    await (reading === null ? route.fulfill({ status: 400, json: { error: "it stopped" } }) : route.fulfill({ json: { text: JSON.stringify(reading) } })).catch(() => {});
  });
  await page.goto(k.url + at);
  return { page, looks };
}

async function menu(page: Page): Promise<string> {
  const row = page.getByRole("menuitem", { name: /^This PC/ });
  await row.waitFor();
  return await page.locator("[data-addon=this-pc]").innerText().then((text) => text.replace(/\s+/g, " ").trim());
}

test.concurrent("the menu of a new Monland shows this computer's own numbers, a tap on them opens its page, and turned off in the settings it is gone", async () => {
  const k = await Monland.up();
  const { page } = await open(k, PHONE, () => Promise.resolve(NORMAL));
  await page.unroute("**/api/addons/this-pc/call");
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  await until("its numbers", async () => /\d+% CPU \d+% RAM/.test(await menu(page)));
  await page.locator("[data-addon=this-pc]").getByText("RAM").tap({ force: true });
  await page.waitForURL("**/addon/this-pc");
  await page.getByRole("heading", { name: "This PC" }).waitFor();
  await page.getByText(/^On for /).waitFor();
  await page.getByText(/^of [\d.]+ GB, [\d.]+ GB can still be used$/).waitFor();

  await page.goto(k.url + "/settings");
  await page.getByRole("button", { name: /^This PC/ }).tap();
  await page.getByRole("switch", { name: "On", exact: true }).tap();
  await until("it off", async () => (await k.state()).pieces.length === 0);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Its look" }).waitFor();
  expect(await page.getByRole("menuitem", { name: /^This PC/ }).count()).toBe(0);
  await k.kill();
});

test.concurrent("the menu has three numbers, red when hot, the disk's as a fourth only once it is nearly full, and no column for a sensor that isn't there; as they come none moves another, and the menu keeps its height", async () => {
  const k = await Monland.up();
  const first = Promise.withResolvers<Reading>();
  const { page, looks } = await open(k, PHONE, () => first.promise);
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  expect(await menu(page)).toBe("This PC");
  const high = async () => (await page.getByRole("menu").boundingBox())?.height;
  await until("the menu open", async () => {
    const was = await high();
    await Bun.sleep(100);
    return await high() === was;
  });
  const before = await high();
  first.resolve(NORMAL);
  await until("the numbers", async () => await menu(page) === "This PC 63 °C Temp 76% CPU 46% RAM");
  expect(await high()).toBe(before);
  const red = () => page.locator("[data-addon=this-pc] .text-destructive").allInnerTexts();
  expect(await red()).toEqual([]);

  looks.answers = () => Promise.resolve({ ...NORMAL, temp: 88, cpu: 1, disk: { total: 437 * GB, used: 390 * GB, free: 25 * GB } });
  await until("the hot ones", async () => await menu(page) === "This PC 88 °C Temp 100% CPU 46% RAM 94% Disk");
  expect(await red()).toEqual(["88 °C", "94%"]);
  expect(await page.locator("[data-addon=this-pc]").evaluate((box) => [...box.querySelectorAll("*")].some((x) => x.scrollWidth > x.clientWidth + 1))).toBe(false);

  looks.answers = () => Promise.resolve({ ...NORMAL, temp: null });
  await until("no sensor", async () => await menu(page) === "This PC 76% CPU 46% RAM");

  const later = Promise.withResolvers<Reading>();
  looks.answers = () => later.promise;
  await page.reload();
  await until("the columns it had", async () => await menu(page) === "This PC – CPU – RAM");
  await until("the menu open", async () => {
    const was = await high();
    await Bun.sleep(100);
    return await high() === was;
  });
  const cpu = page.locator("[data-addon=this-pc]").getByText("CPU");
  const at = await cpu.boundingBox();
  later.resolve({ ...NORMAL, temp: null });
  await until("their numbers", async () => await menu(page) === "This PC 76% CPU 46% RAM");
  expect(await cpu.boundingBox()).toEqual(at);
  await k.kill();
});

test.concurrent("with very large browser text no number touches the next or leaves the menu", async () => {
  const k = await Monland.up();
  for (const [width, text, lines] of [[390, 16, 1], [360, 24, 2], [320, 24, 2], [390, 32, 2]]) {
    const { page } = await open(k, { ...PHONE, viewport: { width, height: 844 } }, () => Promise.resolve({ ...NORMAL, temp: 100, cpu: 1, memory: { total: GB, free: 0 }, disk: { total: GB, used: GB, free: 0 } }));
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text } });
    await page.getByRole("button", { name: "Monland", exact: true }).tap();
    await until("the numbers", async () => await menu(page) === "This PC 100 °C Temp 100% CPU 100% RAM 100% Disk");
    const boxes = await page.locator("[data-addon=this-pc]").evaluate((box) => {
      const words = document.createRange();
      return [...box.querySelectorAll(".tabular-nums")].map((el) => (words.selectNodeContents(el), words.getBoundingClientRect())).map(({ left, right, top }) => ({ left, right, top }));
    });
    const edge = await page.getByRole("menu").evaluate((el) => el.getBoundingClientRect().right);
    const close = boxes.filter((a) => a.right > edge || boxes.some((b) => b !== a && b.top === a.top && b.left > a.left && b.left < a.right + 2));
    expect([width, text, new Set(boxes.map((x) => x.top)).size, close]).toEqual([width, text, lines, []]);
    await page.context().close();
  }
  await k.kill();
});

test.concurrent("its page tells each number with its bar and a line on it, what the computer doesn't say as not available, and why when it can't be read", async () => {
  const k = await Monland.up();
  for (const as of [PHONE, DESK]) {
    const { page, looks } = await open(k, as, () => Promise.resolve(NORMAL), "/m/" + k.mon + "/addon/this-pc");
    await page.getByText("On for 1 day and 12 hours").waitFor();
    const lines = async () => (await page.locator(".scroll [data-addon=this-pc]").innerText()).split("\n").map((x) => x.trim()).filter(Boolean).slice(1);
    expect(await lines()).toEqual(["Temperature", "63 °C", "Processor. Gets hot from 85 °C", "CPU", "76%", "6 cores, 12 threads", "Memory", "6.7 GB", "of 14.5 GB, 7.8 GB can still be used", "Disk", "149 GB", "of 437 GB, 266 GB free", "Using the most", "–"]);
    expect(await page.getByRole("meter").evaluateAll((all) => all.map((x) => x.getAttribute("aria-valuetext")))).toEqual(["63 °C", "76%", "6.7 GB", "149 GB"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    looks.answers = () => Promise.resolve({ ...NORMAL, temp: null, memory: { total: 14.5 * GB, free: GB } });
    await page.getByText("Not available").waitFor();
    expect((await lines()).slice(0, 3)).toEqual(["Temperature", "Not available", "This computer doesn't say."]);
    expect(await page.locator(".scroll .text-destructive").allInnerTexts()).toEqual(["13.5 GB"]);
    looks.answers = () => Promise.resolve(null);
    await page.getByText("The numbers can't be read now: it stopped").waitFor();
    expect(await lines()).not.toContain("63 °C");
    await page.context().close();
  }
  await k.kill();
});

async function asked(looks: Looks, ms: number): Promise<number> {
  const was = looks.asked;
  await Bun.sleep(ms);
  return looks.asked - was;
}

test.concurrent("on a phone it is asked again and again only while the menu is open, and not in a hidden tab", async () => {
  const k = await Monland.up();
  const hide = (page: Page, hidden: boolean) => page.evaluate((to) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => to });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden ? "hidden" : "visible");

  const { page, looks } = await open(k, PHONE, () => Promise.resolve(NORMAL));
  await page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  expect(await asked(looks, 2500)).toBe(0);
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  await until("asked, and again", () => looks.asked >= 2);
  expect([looks.for_mons, await page.getByText("Using the most").count()]).toEqual([0, 0]);
  await hide(page, true);
  await Bun.sleep(200);
  expect(await asked(looks, 4500)).toBe(0);
  await hide(page, false);
  await until("asked at once", () => looks.asked >= 3);
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  expect(await asked(looks, 4500)).toBe(0);
  await k.kill();
});

test.concurrent("on a wide screen it is asked again and again only while its row is in view: not scrolled away, nor in a side panel put away", async () => {
  const k = await Monland.up();
  const desk = await open(k, DESK, () => Promise.resolve(NORMAL));
  await desk.page.getByRole("link", { name: "This PC 63 °C Temp 76% CPU 46% RAM" }).waitFor();
  await until("asked again", () => desk.looks.asked >= 2);
  await desk.page.setViewportSize({ width: 1440, height: 260 });
  const panel = desk.page.getByRole("complementary", { name: "The mon" });
  await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await Bun.sleep(200);
  expect(await asked(desk.looks, 4500)).toBe(0);
  await desk.page.getByRole("link", { name: /^This PC/ }).scrollIntoViewIfNeeded();
  await until("asked once back in view", () => desk.looks.asked >= 3);
  await desk.page.evaluate(() => localStorage.setItem("monland.panel", "off"));
  await desk.page.reload();
  await desk.page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  await Bun.sleep(500);
  expect(await asked(desk.looks, 4500)).toBe(0);
  await k.kill();
});

const PAGE = "/addon/this-pc";
const use = (name: string, cpu: number, gb: number, mon: MonId, submon?: string): Use => ({ mon, name, mon_name: submon === undefined ? name : "Ki", cpu, memory: gb * GB, ...(submon === undefined ? {} : { submon: submon_id(submon) }) });

test.concurrent("its page says which mons and submons use the most, up to three, each with whose it is, and new numbers every 2 seconds; none, or a computer that doesn't tell, in words", async () => {
  const k = await Monland.up();
  const [ki, ola] = [mon_id("ki"), mon_id("ola")];
  for (const as of [PHONE, DESK]) {
    const { page, looks } = await open(k, as, () => Promise.resolve({ ...NORMAL, using: [use("OLA", 0.03, 0.4, ola), use("tests", 0.02, 1, ki, "0000000b"), use("Ki", 0.41, 2.1, ki), use("todo-specs", 0.12, 0.6, ki, "0000000a")] }), "/m/" + k.mon + PAGE);
    const block = page.getByRole("region", { name: "Using the most" });
    const lines = () => block.getByRole("button").allInnerTexts().then((all) => all.map((x) => x.replace(/\s+/g, " ").trim()));
    await until("three", async () => (await lines()).length === 3);
    expect(await lines()).toEqual(["Ki 41% CPU · 2.1 GB", "todo-specs (Ki) 12% CPU · 0.6 GB", "OLA 3% CPU · 0.4 GB"]);
    const [disk, most] = [await page.getByText("of 437 GB, 266 GB free").boundingBox(), await block.boundingBox()];
    expect(most?.y).toBeGreaterThan(disk?.y ?? Infinity);

    const asked = looks.asked;
    const from = performance.now();
    await until("asked twice more", () => looks.asked >= asked + 2);
    expect(performance.now() - from).toBeLessThan(6000);
    expect(looks.for_mons).toBe(looks.asked);

    looks.answers = () => Promise.resolve({ ...NORMAL, using: [use("a-submon-with-quite-a-long-name-that-goes-on", 0.004, 0.3, ki, "0000000a"), use("OLA", 0, 0.4, ola)] });
    await until("one", async () => (await lines()).join() === "a-submon-with-quite-a-long-name-that-goes-on (Ki) <1% CPU · 0.3 GB");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    looks.answers = () => Promise.resolve({ ...NORMAL, using: [] });
    await block.getByText("No mon is using the PC now", { exact: true }).waitFor();
    looks.answers = () => Promise.resolve({ ...NORMAL, using: null });
    await block.getByText("This computer doesn't say.").waitFor();
    expect(await page.getByText("76%").isVisible()).toBe(true);
    await page.context().close();
  }
  await k.kill();
});

test.concurrent("a tap on a mon opens its chat and one on a submon that submon, whatever its name is by then, archived too, and the way back is this page", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": work", { what: "reply", text: t + " dug" });
  const [s] = await k.submons({ task: t + ": work", name: "digger", memory: false });
  await s.status("done");
  const other = ((await k.api("POST", "/api/mons", { name: "Heron", about: "Waits.", prompt: "You are Heron." })).json.mon as { id: string }).id;
  const at = "/m/" + k.mon + PAGE;
  const { page, looks } = await open(k, PHONE, () => Promise.resolve({ ...NORMAL, using: [use("Old name", 0.4, 1, mon_id(other)), use("digger", 0.1, 1, mon_id(k.mon), s.id)] }), at);
  await page.getByRole("button", { name: /^Old name/ }).tap();
  await page.waitForURL("**/m/" + other);
  await page.getByRole("textbox", { name: "Message Heron" }).waitFor();
  await page.goBack();
  await page.getByRole("button", { name: /^digger/ }).tap();
  await page.waitForURL("**/m/" + k.mon + "/s/" + s.id);
  await page.getByText(t + " dug").waitFor();
  await page.getByRole("button", { name: "Back to what runs" }).tap();
  await page.waitForURL("**" + at);

  expect((await k.api("POST", "/api/submons/" + s.id + "/archive", { force: true })).status).toBe(200);
  expect((await k.api("POST", "/api/mons/" + other + "/archive", {})).status).toBe(200);
  await page.getByRole("button", { name: /^digger/ }).tap();
  await page.getByText("Archived").waitFor();
  await page.getByText(t + " dug").waitFor();
  await page.goBack();
  await page.getByRole("button", { name: /^Old name/ }).tap();
  await page.getByRole("button", { name: "Heron, Archived" }).waitFor();
  await page.goBack();

  looks.answers = () => Promise.resolve({ ...NORMAL, using: [use("Gone", 0.4, 1, mon_id("nobody"))] });
  await page.getByRole("button", { name: /^Gone/ }).tap();
  await page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  await k.kill();
});
