import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { sightings } from "../addons.ts";
import { down, fake, Monland, repo, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await down();
});

const SCREENS: Array<[string, BrowserContextOptions]> = [["a phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["a wide screen", { viewport: { width: 1440, height: 900 } }]];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function open(k: Monland, at: string, as: BrowserContextOptions, first = () => {}): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  await ctx.addInitScript(first);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

async function rested(page: Page): Promise<{ address: string; down: number[]; typed: string[] }> {
  const now = () => page.evaluate(() => ({
    address: location.href,
    down: [...document.querySelectorAll("*")].filter((el) => el.scrollTop > 0).map((el) => Math.round(el.scrollTop)),
    typed: [...document.querySelectorAll("textarea")].map((el) => el.value),
  }));
  let last = await now();
  let since = Date.now();
  return await until("the page at rest", async () => {
    const was = last;
    last = await now();
    since = Bun.deepEquals(was, last) ? since : Date.now();
    return Date.now() - since > 700 && last;
  });
}

async function opened(page: Page, name: string): Promise<void> {
  await page.getByRole("dialog", { name }).waitFor();
  await until("the focus in it", () => page.evaluate(() => document.activeElement?.closest("[role=dialog]") instanceof Element));
}
const closed = (page: Page) => page.getByRole("dialog").waitFor({ state: "detached" });

async function in_chat(as: BrowserContextOptions, first = () => {}): Promise<{ k: Monland; page: Page }> {
  const k = await Monland.up();
  const t = tag();
  const [dawn, dusk] = await Promise.all(["dawn", "dusk"].map(async (name) => {
    const kept = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=" + name + ".png", { method: "POST", headers: { cookie: k.cookie }, body: PNG });
    return "![" + name + "](" + /\/media\/[^"]+/.exec(await kept.text())?.[0] + ")";
  }));
  const lines = Array.from({ length: 30 }, (_, n) => "Line " + n + ".").join("\n\n");
  await fake.next(t, { what: "reply", text: [lines, dawn, dusk, lines, "The end."].join("\n\n") });
  const page = await open(k, "/m/" + k.mon, as, first);
  await k.tell(t + ": two pictures");
  await page.getByText("The end.").waitFor();
  await page.getByRole("textbox", { name: "Message Monland" }).fill("Half a thought");
  await rested(page);
  await page.mouse.move((page.viewportSize()?.width ?? 0) * 0.6, 400);
  await until("the picture in view", async () => {
    await page.mouse.wheel(0, -100);
    return ((await page.getByRole("button", { name: "dawn" }).boundingBox())?.y ?? 0) > 300;
  });
  return { k, page };
}

test.concurrent.each(SCREENS)("on %s back closes only the picture open over a chat, which stays where it was, and the next back leaves the chat", async (_, as) => {
  const { k, page } = await in_chat(as);
  const before = await rested(page);
  expect(before.down).not.toEqual([]);

  await page.getByRole("button", { name: "dawn" }).click();
  await opened(page, "dawn");
  await page.keyboard.press("ArrowRight");
  await opened(page, "dusk");
  // the browser's own back by key, which a test's keys don't set off
  await page.keyboard.press("Alt+ArrowLeft");
  await opened(page, "dusk");
  await page.goBack();
  await closed(page);
  expect(await rested(page)).toEqual(before);

  await page.getByRole("button", { name: "dawn" }).click();
  await opened(page, "dawn");
  await page.evaluate(() => { history.back(); history.back(); });
  await page.waitForURL(k.url + "/");
  await closed(page);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a picture closed by hand leaves no step behind, and neither forward nor a reload opens it again", async (_, as) => {
  const { k, page } = await in_chat(as);
  const before = await rested(page);
  const ways = [
    () => page.getByRole("dialog").getByRole("button", { name: "Close" }).click(),
    () => page.keyboard.press("Escape"),
    async () => {
      await page.mouse.move(200, 300);
      await page.mouse.down();
      await page.mouse.move(200, 600);
      await page.mouse.up();
    },
  ];
  for (const close of ways) {
    await page.getByRole("button", { name: "dawn" }).click();
    await opened(page, "dawn");
    await close();
    await closed(page);
    expect(await rested(page)).toEqual(before);
  }
  await page.evaluate(() => { history.forward(); });
  await Bun.sleep(500);
  expect(await page.getByRole("dialog").count()).toBe(0);
  expect(await rested(page)).toEqual(before);

  await page.getByRole("button", { name: "dawn" }).click();
  await opened(page, "dawn");
  await page.reload();
  await page.getByRole("button", { name: "dawn" }).waitFor();
  expect(await page.getByRole("dialog").count()).toBe(0);
  await until("back out of the chat", async () => {
    await page.goBack();
    return new URL(page.url()).pathname === "/";
  });
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s back closes only the picture of a submon's page, of the message box and of an addon's page", async (_, as) => {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: sightings() })).toMatchObject({ status: 200 });
  expect(await k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name: "mine", input: { bird: "owl" } })).toMatchObject({ status: 200 });
  const [s] = await k.submons({ task: tag() + ": rest", name: "rest", repo: repo(), base: "main", memory: false });
  await s.status("done");
  const media = path.join(k.dir, "submons", s.id, "media");
  fs.mkdirSync(media, { recursive: true });
  fs.writeFileSync(path.join(media, "proof.png"), PNG);

  const page = await open(k, "/m/" + k.mon + "/s/" + s.id, as);
  const back_closes = async (press: string, name: string) => {
    await page.getByRole("button", { name: press }).waitFor();
    const before = await rested(page);
    await page.getByRole("button", { name: press }).click();
    await opened(page, name);
    await page.goBack();
    await closed(page);
    expect(await rested(page)).toEqual(before);
  };
  await back_closes("proof.png", "proof.png");

  await page.goto(k.url + "/m/" + k.mon);
  await page.locator("input[type=file]").setInputFiles({ name: "waits.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("textbox", { name: "Message Monland" }).pressSequentially("Look at this");
  await back_closes("Open waits.png", "waits.png");

  await page.goto(k.url + "/m/" + k.mon + "/sightings/1");
  await back_closes("See it whole", "The owl");
  await page.getByText("Arrived 1 in a row", { exact: true }).waitFor();
  await k.kill();
});

test.concurrent("in an iPhone's home-screen app a swipe from the left edge closes only the picture, and one further in goes to the picture before", async () => {
  const { k, page } = await in_chat(SCREENS[0][1], () => Object.defineProperty(navigator, "standalone", { value: true }));
  const before = await rested(page);
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (from: number) => {
    for (const [type, x] of [["touchStart", from], ["touchMove", from + 80], ["touchMove", from + 200], ["touchEnd", null]] as const) {
      await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === null ? [] : [{ x, y: 400 }] });
    }
  };
  await page.getByRole("button", { name: "dusk" }).click();
  await opened(page, "dusk");
  await swipe(100);
  await opened(page, "dawn");
  await page.keyboard.press("ArrowRight");
  await opened(page, "dusk");
  const names = page.evaluate(() => new Promise((done) => {
    const seen = new Set<string>();
    const look = () => {
      const title = document.querySelector("[role=dialog] h2")?.textContent;
      if (title === undefined) {
        done([...seen]);
        return;
      }
      seen.add(title);
      requestAnimationFrame(look);
    };
    look();
  }));
  await swipe(10);
  expect(await names).toEqual(["dusk"]);
  expect(await rested(page)).toEqual(before);
  await k.kill();
});
