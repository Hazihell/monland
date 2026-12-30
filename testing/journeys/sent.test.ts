import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Page, type Route } from "playwright-core";
import { get, text_of } from "../../lib/json.ts";
import { fake, Monland, tag, until } from "../rig.ts";
import { mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const SCREEN = "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='900'><rect width='600' height='900' fill='#cde'/><rect width='600' height='120' fill='#06c'/></svg>";

async function open(k: Monland, width = 390, more: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await k.context(browser, { ...(width < 1000 ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width, height: 900 } }), ...more });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  return page;
}

async function kept(k: Monland, name: string, body: string): Promise<string> {
  const res = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=" + name, { method: "POST", headers: { cookie: k.cookie }, body });
  return text_of(get(await res.json(), "url"));
}

// a submon's report that comes with a message would be the last the model is told
async function heard(k: Monland): Promise<void> {
  await until("its report heard", async () => (await k.team()).some((m) => !m.busy && m.submons?.some((w) => w.status === "done" && !w.untold) === true));
}

async function sent(k: Monland, page: Page, text: string): Promise<ReturnType<Page["locator"]>> {
  const t = tag();
  await fake.next(t, { what: "reply", text: t + " heard" });
  await k.tell(t + " " + text);
  await page.getByRole("region", { name: "Messages" }).getByText(t + " heard").waitFor().catch(async (err: unknown) => {
    throw new Error((err as Error).message + "\n" + await k.turn_report(t), { cause: err });
  });
  return page.locator("[data-slot=bubble-content]").filter({ hasText: t });
}

test.concurrent.each([390, 1440])("at %i px a picture, a file, an item, a mon, a submon and a skill stand in the sentence of the message sent as chips, no line of it higher for them, and a tap opens each", async (width) => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const heron = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; name: string }> }).mons.find((m) => m.name === "Heron")?.id ?? "";
  await mon_lists(k, { action: "add", items: [{ text: "Refunds for a cancelled stay" }] });
  const [submon] = await k.submons({ task: "Look at the page.", name: "review-2" });
  await heard(k);
  const [picture, file] = [await kept(k, "shot.svg", SCREEN), await kept(k, "prices.csv", "a,b\n1,2\n")];
  const page = await open(k, width);
  const at = "/m/" + k.mon;
  const said = await sent(k, page, `the total is cut off ![shot.svg](${picture}) here, see [prices.csv](${file}) and [Todo 1: Refunds for a cancelled stay in the high season](${at}/todo#1) too. Ask [@Heron](/m/${heron}) or [review-2](${at}/s/${submon.id}) first, then run [/review-page](/skill/review-page) on it`);

  expect((await said.innerText()).replace(/\s+/g, " ")).toEndWith("the total is cut off here, see prices.csv and Todo 1: Refunds for a cancelled stay in the high season too. Ask Heron or review-2 first, then run review-page on it");
  const lines = await said.locator("p, div").first().evaluate((el) => el.getBoundingClientRect().height / 28);
  expect(lines).toBe(Math.round(lines));
  expect(await said.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await said.getByRole("img", { name: "shot.svg" }).boundingBox()).toMatchObject({ width: 40, height: 24 });
  for (const name of ["prices.csv", "Todo 1: Refunds for a cancelled stay in the high season", "Heron", "review-2"]) {
    const box = await said.getByRole("link", { name, exact: true }).boundingBox();
    expect(box?.height).toBe(24);
    expect(box?.width).toBeLessThanOrEqual(224);
  }
  expect(await said.getByRole("link", { name: "review-page" }).count()).toBe(0);

  const typed = await sent(k, page, `look at [it](${at}/s/${submon.id})`);
  expect(await typed.getByRole("link", { name: "it" }).evaluate((a) => getComputedStyle(a).textDecorationLine)).toBe("underline");
  await said.getByRole("button", { name: "shot.svg" }).click();
  await page.getByRole("dialog", { name: "shot.svg" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const download = page.waitForEvent("download");
  await said.getByRole("link", { name: "prices.csv" }).click();
  expect((await download).suggestedFilename()).toBe("prices.csv");
  for (const [name, to] of [["Todo 1", at + "/todo#1"], ["review-2", at + "/s/" + submon.id], ["Heron", "/m/" + heron]]) {
    await said.getByRole("link", { name }).click();
    await page.waitForURL("**" + to);
    await page.goBack();
    await said.waitFor();
    // Playwright scrolls a chip it can't click yet, as while the page slides, to where a button comes over it
    await page.locator("html:active-view-transition").waitFor({ state: "detached" });
  }
  await k.kill();
}, 60000);

test.concurrent("a message of an older version, its things on lines of their own after its text, has them as chips beside one another, its film still plays, and what was typed as a link stays one", async () => {
  const k = await Monland.up();
  const page = await open(k);
  const [one, two, file, film] = [await kept(k, "one.svg", SCREEN), await kept(k, "two.svg", SCREEN.replace("#cde", "#fed")), await kept(k, "prices.csv", "a,b\n"), await kept(k, "walk.mp4", "film")];
  await mon_lists(k, { action: "add", items: [{ text: "Refunds" }] });
  const said = await sent(k, page, `both are wrong\n\n[Todo 1: Refunds](/m/${k.mon}/todo#1)\n![one.svg](${one})\n![two.svg](${two})\n[prices.csv](${file})`);
  const boxes = await Promise.all([said.getByRole("link", { name: "Todo 1: Refunds" }), said.getByRole("button", { name: "one.svg" }), said.getByRole("button", { name: "two.svg" })].map((chip) => chip.boundingBox()));
  expect(boxes.map((box) => box?.height)).toEqual([24, 24, 24]);
  expect(new Set(boxes.map((box) => box?.y)).size).toBe(1);
  await said.getByRole("link", { name: "prices.csv" }).waitFor();

  const typed = await sent(k, page, `my links: [the *new* list](https://example.com/m/fern), [ask it](/m/${k.mon}), ![walk.mp4](${film}) and [@Gone](/m/gone)\nas typed`);
  expect(await typed.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href"), getComputedStyle(a).textDecorationLine]))).toEqual([
    ["the new list", "https://example.com/m/fern", "underline"], ["ask it", "/m/" + k.mon, "underline"], ["@Gone", "/m/gone", "underline"],
  ]);
  expect(await typed.locator("video").getAttribute("src")).toBe(film);
  await k.kill();
}, 60000);

test.concurrent("one picture alone in a message stays big, one with words is a chip, and a mon's reply keeps its pictures and links as they were", async () => {
  const k = await Monland.up();
  const page = await open(k);
  const url = await kept(k, "shot.svg", SCREEN);
  const t = tag();
  await fake.next("![" + t, { what: "reply", text: `Seen: ![drawn](${url})\n\n[@Monland](/m/${k.mon})` });
  await k.tell(`![${t}](${url})`);
  const [alone, drawn] = [page.getByRole("img", { name: t }), page.getByRole("img", { name: "drawn" })];
  await until("the pictures loaded", async () => (await Promise.all([alone, drawn].map((img) => img.evaluate((el: HTMLImageElement) => el.naturalWidth)))).every((wide) => wide > 0));
  expect((await alone.boundingBox())?.height).toBeCloseTo(320, 0);
  expect((await drawn.boundingBox())?.height).toBeCloseTo(320, 0);
  expect(await page.getByRole("link", { name: "@Monland" }).evaluate((a) => getComputedStyle(a).textDecorationLine)).toBe("underline");
  const said = await sent(k, page, `look\n\n![shot.svg](${url})`);
  expect((await said.getByRole("img").boundingBox())?.height).toBe(24);
  await k.kill();
}, 60000);

test.concurrent("a message is as high before its pictures load as after", async () => {
  const k = await Monland.up();
  // a worker that takes a slow page over as page.route is set lets its requests past it
  const page = await open(k, 390, { serviceWorkers: "block" });
  const urls = await Promise.all(["#111", "#222", "#333"].map((color, i) => kept(k, i + ".svg", SCREEN.replace("#cde", color))));
  const held: Route[] = [];
  await page.route("**/media/**", (route) => void held.push(route));
  const said = await sent(k, page, "three\n\n" + urls.map((url, i) => `![${i}.svg](${url})`).join("\n"));
  const before = (await said.boundingBox())?.height;
  await until("the pictures asked for", () => held.length === 3);
  await Promise.all(held.map((route) => route.continue()));
  await until("the pictures drawn", () => said.getByRole("img").evaluateAll((all) => all.length === 3 && all.every((img) => (img as HTMLImageElement).naturalWidth > 0)));
  expect((await said.boundingBox())?.height).toBe(before);
  await k.kill();
}, 60000);

test.concurrent.each([320, 390, 1440])("at %i px a name that fits is whole in a chip that is the widest thing of its message, and a long one leaves no empty room beside it", async (width) => {
  const k = await Monland.up();
  const page = await open(k, width);
  const [url, long] = [await kept(k, "prices.csv", "a,b\n"), "the-prices-of-every-room-in-the-high-season-of-next-year.csv"];
  const said = await sent(k, page, `x\n\n[prices-2027.csv](${url})\n\n| a |\n|---|\n| [rooms-2027.csv](${url}) |`);
  expect(await said.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.lastElementChild?.scrollWidth === a.lastElementChild?.clientWidth]))).toEqual([["prices-2027.csv", true], ["rooms-2027.csv", true]]);
  const chip = page.getByRole("region", { name: "Messages" }).getByRole("link", { name: long });
  await k.tell(`[${long}](${url})`);
  await chip.waitFor();
  const room = await chip.evaluate((a) => (a.closest("[data-slot=bubble-content]")?.getBoundingClientRect().right ?? 0) - a.getBoundingClientRect().right);
  expect(room).toBeLessThan(20);
  expect(room).toBeGreaterThan(10);
  await k.kill();
}, 60000);

test.concurrent("the picture's chip the keyboard is on has a ring", async () => {
  const k = await Monland.up();
  const page = await open(k, 1440);
  const said = await sent(k, page, `see ![shot.svg](${await kept(k, "shot.svg", SCREEN)}) here`);
  const outline = () => said.getByRole("button", { name: "shot.svg" }).evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(await outline()).toBe("none");
  for (let i = 0; i < 60 && await said.locator(":focus").count() === 0; i++) {
    await page.keyboard.press("Tab");
  }
  expect(await outline()).toBe("solid");
  await k.kill();
}, 60000);

test.concurrent("a comma or a full stop after a chip stays in its line", async () => {
  const k = await Monland.up();
  const page = await open(k);
  const url = await kept(k, "shot.svg", SCREEN);
  const said = await sent(k, page, Array.from({ length: 24 }, (_, i) => "o".repeat(1 + i % 8) + ` ![${i}.svg](${url})` + (i % 2 === 0 ? "," : ").")).join(" "));
  const apart = await said.getByRole("button").evaluateAll((all) => all.map((chip) => {
    const text = document.createTreeWalker(chip.parentElement?.closest("p, div") ?? chip, NodeFilter.SHOW_TEXT);
    text.currentNode = chip.querySelector("img") ?? chip;
    const after = document.createRange();
    after.selectNodeContents(text.nextNode() ?? chip);
    return Math.round(after.getClientRects()[0].left - chip.getBoundingClientRect().right);
  }));
  expect(apart).toEqual(Array.from({ length: 24 }, () => 2));
  await k.kill();
}, 60000);

test.concurrent("a submon's chip is a plain link once the submon is archived", async () => {
  const k = await Monland.up();
  const [submon] = await k.submons({ task: "Look at the page.", name: "review-2" });
  await heard(k);
  const page = await open(k);
  const said = await sent(k, page, `[Question](/m/${k.mon}/s/${submon.id}) for [review-2](/m/${k.mon}/s/${submon.id})`);
  const drawn = () => said.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, getComputedStyle(a).textDecorationLine]));
  expect(await drawn()).toEqual([["Question", "underline"], ["review-2", "none"]]);
  await until("it archived", async () => (await k.api("POST", "/api/submons/" + submon.id + "/archive", { force: true })).status === 200);
  await said.locator("svg, img").waitFor({ state: "detached" });
  expect(await drawn()).toEqual([["Question", "underline"], ["review-2", "underline"]]);
  await k.kill();
}, 60000);

test.concurrent("an item's chip is a plain link while its addon is off", async () => {
  const k = await Monland.up();
  const page = await open(k);
  const said = await sent(k, page, `as in [Todo 1: Refunds](/m/${k.mon}/todo#1)`);
  const item = said.getByRole("link", { name: "Todo 1: Refunds" });
  expect((await item.boundingBox())?.height).toBe(24);
  await k.api("POST", "/api/addons/todo", { do: "off" });
  await item.locator("svg").waitFor({ state: "detached" });
  expect(await item.evaluate((a) => [a.getAttribute("href"), getComputedStyle(a).textDecorationLine])).toEqual(["/m/" + k.mon + "/todo#1", "underline"]);
  await k.kill();
}, 60000);

test.concurrent.each([390, 1440])("at %i px a message of several answers has each question's item as a chip in its quote, in the ink of the message, and what an answer names as a chip too", async (width) => {
  const k = await Monland.up();
  const page = await open(k, width);
  const file = await kept(k, "prices.csv", "a,b\n");
  const at = `/m/${k.mon}/todo#`;
  const t = tag();
  await fake.next(t, { what: "reply", text: "Clear." });
  await k.tell(`> [Todo 1](${at}1): Refund to the card, ${t}?\n\nCard\n\n> [Todo 2](${at}2): How many days before can a guest cancel?\n\n3 days\nbut 7 in August, see [prices.csv](${file}).`);
  await page.getByRole("region", { name: "Messages" }).getByText("Clear.").waitFor();
  const said = page.locator("[data-slot=bubble-content]").filter({ hasText: t });
  const ink = await said.evaluate((el) => getComputedStyle(el).color);
  expect(await said.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.closest("blockquote") !== null, a.getBoundingClientRect().height, getComputedStyle(a).color]))).toEqual([["Todo 1", true, 24, ink], ["Todo 2", true, 24, ink], ["prices.csv", false, 24, ink]]);
  expect(await said.textContent()).toBe(`Todo 1: Refund to the card, ${t}?CardTodo 2: How many days before can a guest cancel?3 daysbut 7 in August, see prices.csv.`);
  await said.getByRole("link", { name: "Todo 2" }).click();
  await page.getByText("This task is gone.").waitFor();
  await k.kill();
}, 60000);

test.concurrent.each([390, 1440])("at %i px back closes the picture a chip opened and leaves the chat where it was", async (width) => {
  const k = await Monland.up();
  const page = await open(k, width);
  const url = await kept(k, "shot.svg", SCREEN);
  const lines = Array.from({ length: 40 }, (_, i) => "Line " + i + ".").join("\n\n");
  await sent(k, page, lines);
  const said = await sent(k, page, `cut off ![shot.svg](${url}) here\n\n${lines}`);
  const chip = said.getByRole("button", { name: "shot.svg" });
  await page.mouse.move(width * 0.6, 400);
  await until("the chip in view", async () => {
    await page.mouse.wheel(0, -100);
    return ((await chip.boundingBox())?.y ?? 0) > 300;
  });
  const top = async () => (await chip.boundingBox())?.y;
  let last = await top();
  await until("the chat at rest", async () => {
    const was = last;
    await page.waitForTimeout(300);
    last = await top();
    return was === last;
  });
  const address = page.url();
  await chip.click();
  await page.getByRole("dialog", { name: "shot.svg" }).waitFor();
  await page.goBack();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  expect([page.url(), await top()]).toEqual([address, last]);
  await k.kill();
}, 60000);
