import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright-core";
import { box_text } from "../box.ts";
import { Monland } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

test("a browser the owner used while the app was Monhive opens signed in, with its look and unsent draft, and keeps nothing under the old name", async () => {
  const k = await Monland.up();
  const ctx = await k.context(browser, { viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "monhive", value: k.cookie.slice("monland=".length), url: k.url }]);
  const page = await ctx.newPage();
  await page.goto(k.url + "/mark.svg");
  await page.evaluate((mon) => {
    localStorage.setItem("monhive.look", "1fa971 dark");
    localStorage.setItem("monhive.intro", "1");
    localStorage.setItem("monhive.welcomed", "1");
    sessionStorage.setItem("monhive.draft." + mon, "half a thought");
    sessionStorage.setItem("monhive.refs." + mon, JSON.stringify([{ id: 1, label: "the pond" }]));
  }, k.mon);

  await page.goto(k.url + "/m/" + k.mon);
  expect(await page.getByText("One single chat.").count()).toBe(0);
  expect(await page.getByRole("textbox", { name: "Message Monland" }).inputValue()).toStartWith("half a thought");
  await page.getByRole("button", { name: "Todo 1: the pond" }).waitFor();
  expect(await box_text(page.getByRole("textbox", { name: "Message Monland" }))).toBe("half a thought ◆ ");
  expect(await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.style.getPropertyValue("--act")])).toEqual(["dark", "#1fa971"]);
  expect((await ctx.cookies()).map((c) => c.name)).toEqual(["monland"]);
  expect(await page.evaluate(() => [localStorage, sessionStorage].flatMap((s) => Object.keys(s)).filter((key) => key.startsWith("monhive")))).toEqual([]);
  await k.kill();
});
