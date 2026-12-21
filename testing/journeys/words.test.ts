import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright-core";
import { Monhive, old_words, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

test.concurrent("every page of the app says mon, submon and Monhive, in its text and in what it tells screen readers", async () => {
  const k = await Monhive.up();
  const [s] = await k.submons({ task: "count the herons", name: "hr" });
  await until("its run over", async () => (await s.page()).status === "done");
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name: "monhive", value: k.cookie.slice("monhive=".length), url: k.url }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const mon = "/m/" + k.mon;
  const left: Array<[string, string[]]> = [];
  for (const p of ["/", "/new", "/waiting", "/settings", mon, mon + "/edit", mon + "/look", mon + "/running", mon + "/todo", mon + "/memory", mon + "/tree", mon + "/s/" + s.id]) {
    await page.goto(k.url + p);
    await page.locator("main, .side, h1").first().waitFor();
    await page.waitForTimeout(500);
    const text = await page.evaluate(() => [document.title, document.body.innerText, ...[...document.querySelectorAll("[aria-label], [title], [placeholder]")].flatMap((el) => ["aria-label", "title", "placeholder"].map((a) => el.getAttribute(a) ?? ""))].join("\n"));
    left.push([p, old_words(text)]);
  }
  expect(left.filter(([, words]) => words.length > 0)).toEqual([]);
  await k.kill();
});
