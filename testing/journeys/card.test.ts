import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { rests } from "../press.ts";
import { fake, Monland, tag, until } from "../rig.ts";
import { feature } from "../spec.ts";
import { app_call, items, mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const SCREENS: Array<[string, BrowserContextOptions]> = [["a phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["a wide screen", { viewport: { width: 1440, height: 900 } }]];

async function opened(k: Monland, as: BrowserContextOptions): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  return page;
}

const chat_of = (page: Page) => page.getByRole("region", { name: "Messages" });

async function said(k: Monland, page: Page, text: string): Promise<void> {
  const t = tag();
  await fake.next(t, { what: "reply", text: text + "\n\n" + t + " heard" });
  await k.tell(t);
  await chat_of(page).getByText(t + " heard").waitFor();
}

function picture(k: Monland, id: string): { name: string; url: string } {
  const dir = path.join(k.dir, "mons", k.mon, "media");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + ".svg"), "<svg xmlns='http://www.w3.org/2000/svg' width='300' height='600'><rect width='300' height='600' fill='#88a'/></svg>");
  return { name: "Screen " + id.at(-1), url: "/media/" + k.mon + "/" + id + ".svg" };
}

test.concurrent.each(SCREENS)("on %s a spec comes into the chat as its card, by the link its mon is told, which leads to its page and always says how the spec stands now", async (_, as) => {
  const k = await Monland.up();
  const page = await opened(k, as);
  const calls: string[] = [];
  page.on("request", (req) => req.method() === "POST" && req.url().includes("/api/addons/todo/") && calls.push(req.url()));
  const t = tag();
  const [arch, ...screens] = ["1", "2", "3"].map((n) => picture(k, "00000000000000a" + n));
  const spec = { format: "feature", parts: [{ name: "How it works", lines: ["A tap books the room.", "A taken room says by whom."] }, { name: "Architecture", none: "Nothing new runs." }, { name: "Design", lines: ["The list is by the map."], pictures: [arch, ...screens] }] };
  const card_link = "[Todo 1: Book room " + t + "](/m/" + k.mon + "/todo/1)";
  await fake.next(t, { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: "Book room " + t, spec }] }]] });
  await k.tell(t);
  await until("the link the mon is told", async () => JSON.stringify(await fake.last("Book room " + t)).includes("\\n" + card_link));
  await said(k, page, "The spec is written.\n\n" + card_link);

  const card = chat_of(page).getByRole("group", { name: "Book room " + t });
  await card.getByText("Waiting for your yes").waitFor();
  await card.getByText("How it works, architecture, design. 3 lines.").waitFor();
  await until("its pictures", () => card.locator("img").evaluateAll((all) => all.length === 3 && all.every((img) => (img as HTMLImageElement).naturalWidth > 0)));
  expect(await card.getByRole("button").allTextContents()).toEqual(["Read and approve"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await said(k, page, "Your yes goes on the spec itself.");
  expect(calls).toEqual([]);

  await card.getByRole("button", { name: "Read and approve" }).dblclick();
  await page.waitForURL("**/m/" + k.mon + "/todo/1");
  expect(await items(k)).toMatchObject([{ spec: { $: "asked" } }]);
  const approve = page.getByRole("button", { name: "Approve" });
  await approve.waitFor();
  await rests(page);
  await approve.click();
  await until("the yes", async () => JSON.stringify(await items(k)).includes('"approved"'));
  await page.goBack();
  await card.getByText("Approved", { exact: true }).waitFor();
  await card.getByText("How it works, architecture, design. 0 of 3 done.").waitFor();

  await mon_lists(k, { action: "update", items: [{ id: 1, results: [{ line: 1, result: "done", proof: "It did." }] }] });
  await card.getByText("1 of 3 done.").waitFor();
  await mon_lists(k, { action: "update", items: [{ id: 1, asks: [{ line: 1, text: "Two taps book the room.", why: "Slips." }] }] });
  await card.getByText("1 change asked", { exact: true }).waitFor();
  expect(await card.getByRole("button").allTextContents()).toEqual(["Read and answer"]);

  await app_call(k, "change", { action: "remove", ids: [1] });
  await chat_of(page).getByText("Todo 1 is gone.").waitFor();
  expect(await card.count()).toBe(0);

  await k.api("POST", "/api/addons/todo", { do: "off" });
  await chat_of(page).locator("a[href$='/todo/1']").waitFor();
  expect(await chat_of(page).getByText("Todo 1 is gone.").count()).toBe(0);
  await k.kill();
});

test.concurrent("the card of a spec set done without a yes says so, an item with no spec stays a link, and one of a list too big to send whole keeps its card", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Never built", spec: feature(["One."]) }, { text: "Buy bread" }, { text: "Too big", spec: feature(["One."]) }] });
  await mon_lists(k, { action: "update", items: [{ id: 1, state: "done" }] });
  await k.kill();
  const file = path.join(k.dir, "addons/todo/data/mon-" + k.mon + ".json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/("text":"Too big".*?"lines":\[)[^\]]*/, (_, before: string) => before + Array.from({ length: 60 }, (_, n) => JSON.stringify({ n: n + 1, text: "水".repeat(1500), part: 0 })).join(",")));
  await k.start();
  const page = await opened(k, SCREENS[0][1]);
  await said(k, page, [1, 2, 3].map((id) => "[Item " + id + "](/m/" + k.mon + "/todo/" + id + ")").join("\n\n"));
  const chat = chat_of(page);
  await chat.getByRole("group", { name: "Never built" }).getByText("Not approved", { exact: true }).waitFor();
  expect(await chat.getByRole("group", { name: "Never built" }).getByRole("button").allTextContents()).toEqual(["Open the spec"]);
  await chat.getByRole("link", { name: "Item 2" }).waitFor();
  const big = chat.getByRole("group", { name: "Too big" });
  await big.getByText("60 lines.").waitFor();
  expect(await big.getByRole("button").allTextContents()).toEqual(["Read and approve"]);
  await k.kill();
});
