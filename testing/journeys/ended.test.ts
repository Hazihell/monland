import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import type { Ran } from "../../protocol/command.ts";
import { mon_id } from "../ids.ts";
import { look } from "../press.ts";
import { fake, Monland, repo, tag, until } from "../rig.ts";
import { mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
const HOUR = 3600e3;

async function open(k: Monland, as: BrowserContextOptions, at: string, before?: (page: Page) => Promise<unknown>): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await before?.(page);
  await page.goto(k.url + at);
  return page;
}

function kept(k: Monland, rows: Array<Partial<Ran> & { id: string }>): void {
  const db = new Database(k.dir + "/monland.db");
  const now = Date.now();
  for (const [i, row] of rows.entries()) {
    const ran = { mon: k.mon, name: "Look at " + row.id, command: "cat " + row.id, cwd: "/home/ana/shop", since: now - i - 2 * HOUR, at: now - i, how: { $: "exit", code: 0 }, ...row };
    db.query("insert into ended_commands (id, mon, at, device, ran) values (?, ?, ?, '', ?)").run(ran.id, ran.mon, ran.at, JSON.stringify(ran));
  }
  db.close();
}

function zone_where_it_is(hour: number, at: number): string {
  const off = (hour - new Date(at).getUTCHours() + 24) % 24;
  return off === 0 ? "UTC" : off <= 12 ? "Etc/GMT-" + off : "Etc/GMT+" + (24 - off);
}

const words = (text: string) => text.replace(/\s+/g, " ").trim();
const fold = (page: Page, name: string) => page.getByRole("button", { name: new RegExp("^" + name) });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " what ended today is one closed row with its count; opened it has who ran them, and one of those its commands, 30 at a time; it stays so after a reload and in Running, not on another device, and a command opened and left again finds the list where it was", async () => {
    const k = await Monland.up();
    const heron = mon_id(((await k.api("POST", "/api/mons", { name: "Heron", about: "Waits.", prompt: "You are Heron." })).json.mon as { id: string }).id);
    kept(k, [...Array.from({ length: 45 }, (_, i) => ({ id: "own-" + i })), { id: "theirs", mon: heron }]);
    const page = await open(k, as, "/pc");
    await until("its count", async () => words(await fold(page, "Ended today").innerText()) === "Ended today 46 commands");
    expect(await fold(page, "Ended today").getAttribute("aria-expanded")).toBe("false");
    await page.getByText("Nothing runs right now.").waitFor();
    expect(await page.getByText("Choose a command to see its output.").count()).toBe(as === DESK ? 1 : 0);
    const rows = page.getByRole("link", { name: /^Look at own-/ });
    expect(await rows.count()).toBe(0);

    await fold(page, "Ended today").click();
    expect((await page.getByRole("region", { name: "Monland" }).getByRole("heading").innerText()).split(/\s+/)).toEqual(["Monland", "45"]);
    await fold(page, "Heron itself").waitFor();
    await fold(page, "Monland itself").click();
    await until("the newest 30", async () => await rows.count() === 30);
    expect(words(await rows.first().innerText())).toMatch(/^Look at own-0 \d\d:\d\d ·took 2 h$/);
    await page.getByRole("button", { name: "Show 15 earlier" }).click();
    await until("the rest", async () => await rows.count() === 45);
    expect(await page.getByRole("button", { name: /^Show / }).count()).toBe(0);
    expect(await sideways(page)).toBe(0);

    const list = page.locator(".scroll", { has: fold(page, "Ended today") });
    await rows.nth(40).scrollIntoViewIfNeeded();
    const place = rows.nth(40).evaluate((el) => new Promise<number>((ok) => el.addEventListener("click", () => ok(el.closest(".scroll")?.scrollTop ?? 0))));
    await rows.nth(40).click();
    const at = await place;
    expect(at).toBeGreaterThan(500);
    await page.getByRole("heading", { name: "Look at own-40", exact: true }).waitFor();
    await page.getByText("Command and folder").click();
    await page.getByText("cat own-40", { exact: true }).waitFor();
    await page.goBack();
    await page.waitForURL("**/pc");
    await rows.nth(40).waitFor();
    expect([await rows.count(), await list.evaluate((el) => el.scrollTop)]).toEqual([45, at]);

    await page.reload();
    await until("the newest 30 again", async () => await rows.count() === 30);
    await page.goto(k.url + "/m/" + k.mon + "/running");
    await until("the same open in Running", async () => await rows.count() === 30);
    expect(await fold(page, "Heron itself").count()).toBe(0);
    await fold(page, "Ended today").click();
    await until("closed", async () => await rows.count() === 0);
    await page.goto(k.url + "/pc");
    await fold(page, "Ended today").waitFor();
    expect(await fold(page, "Ended today").getAttribute("aria-expanded")).toBe("false");

    await fold(page, "Ended today").click();
    await rows.first().waitFor();
    const other = await open(k, as, "/pc");
    await fold(other, "Ended today").waitFor();
    expect(await fold(other, "Ended today").getAttribute("aria-expanded")).toBe("false");
    await k.kill();
  }, 60000);
}

test.concurrent("the field finds a command by its words with who ran it, from days ago too, says so when it finds none, and gives the list back when it is cleared; what ends while the list is open only changes the counts", async () => {
  const k = await Monland.up();
  kept(k, [{ id: "one" }, { id: "price", name: "Prices of all rooms" }, { id: "last-week", name: "Copy of the prices", at: Date.now() - 6 * 24 * HOUR, since: Date.now() - 6 * 24 * HOUR - 6000, how: { $: "exit", code: 3 } }]);
  const page = await open(k, PHONE, "/pc");
  await fold(page, "Ended today").tap();
  const field = page.getByRole("textbox", { name: "Find a command" });
  await field.fill("PRICE");
  await page.getByText("2 found in the last 14 days.").waitFor();
  const [now, then] = await page.getByRole("link", { name: /rices of all|Copy of/ }).allInnerTexts();
  expect(words(now)).toMatch(/^Prices of all rooms Monland ·\d\d:\d\d ·took 2 h$/);
  expect(words(then)).toMatch(/^Copy of the prices Monland ·\w+ \w+, \d\d:\d\d ·took 6 s ·Exit code 3$/);
  await field.fill("zebra");
  await page.getByText("Nothing found in the last 14 days.").waitFor();
  await page.getByRole("button", { name: "Clear" }).tap();
  await fold(page, "Monland itself").tap();
  const rows = page.getByRole("link", { name: /^(Look at|Prices)/ });
  await until("today's two", async () => await rows.count() === 2);

  kept(k, [{ id: "late" }]);
  await until("the counts", async () => words(await fold(page, "Ended today").innerText()) === "Ended today 3 commands" && words(await fold(page, "Monland itself").innerText()).endsWith(" 3"));
  expect(await rows.count()).toBe(2);
  await until("a press taken", async () => await fold(page, "Monland itself").evaluate((el) => getComputedStyle(el).pointerEvents) !== "none");
  await fold(page, "Monland itself").tap();
  await until("closed", async () => await rows.count() === 0);
  await fold(page, "Monland itself").tap();
  await until("the late one too", async () => await rows.count() === 3);
  await k.kill();
});

test.concurrent("what was cut off stands under the closed row as the page opens, the newest 3 with who ran each, last night's too, and a line opens the others; one cut meanwhile only changes the red count, and once the row was closed by hand only the count is told", async () => {
  const k = await Monland.up();
  const cut = (id: string, hours = 0) => ({ id, name: "Import " + id, how: { $: "cut" as const, restart: true }, at: Date.now() - hours * HOUR, since: Date.now() - 50 * HOUR });
  kept(k, [cut("a", 23), cut("b", 23.1), cut("c", 23.2), cut("d", 23.3), cut("e", 23.4), cut("old", 25)]);
  const page = await open(k, PHONE, "/pc");
  const cuts = page.getByRole("link", { name: /^Import/ });
  await until("the newest 3", async () => await cuts.count() === 3);
  expect(words(await cuts.first().innerText())).toMatch(/^Import a Cut by a PC restart (yesterday )?\d\d:\d\d ·Monland$/);
  expect(words(await fold(page, "Ended today").innerText())).toEndWith("5 cut off");

  kept(k, [cut("new")]);
  await until("counted", async () => words(await fold(page, "Ended today").innerText()).endsWith("6 cut off"));
  expect(await page.getByRole("link", { name: "Import new" }).count()).toBe(0);
  await fold(page, "2 more cut off").tap();
  await until("the others", async () => await cuts.count() === 5);
  expect(await page.getByRole("link", { name: "Import old" }).count()).toBe(0);
  await look(page, "hidden");
  await look(page, "visible");
  await until("all six on a new visit", async () => (await cuts.allInnerTexts()).map((x) => x.split("\n")[0].slice(7)).join() === "new,a,b,c,d,e");

  await fold(page, "Ended today").tap();
  await page.getByRole("textbox", { name: "Find a command" }).waitFor();
  await fold(page, "Ended today").tap();
  await until("closed", async () => await cuts.count() === 0);
  await page.reload();
  await until("told in words", async () => words(await fold(page, "Ended today").innerText()).endsWith("6 cut off"));
  expect(await cuts.count()).toBe(0);
  await k.kill();
});

test.concurrent("in Running what ended has the submons that ended too, each with its state and a link to its page, and one that failed stays in sight above", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": rooms", { what: "reply", text: "All rooms done." });
  const [rooms] = await k.submons({ task: t + ": rooms", name: "rooms-" + t, repo: repo(), base: "main" });
  await rooms.status("done");
  const [idle] = await k.submons({ task: t + ": idle", name: "idle-" + t, repo: repo(), base: "main" });
  await idle.status("done");
  kept(k, [{ id: "one", submon: rooms.id as Ran["submon"] }]);
  const page = await open(k, PHONE, "/m/" + k.mon + "/running");
  await until("both counted", async () => words(await fold(page, "Ended today").innerText()) === "Ended today 2 submons, 1 command");
  expect(await page.getByText("Nothing runs right now.").count()).toBe(1);
  await fold(page, "Ended today").tap();
  expect(words(await fold(page, "rooms-" + t).innerText())).toMatch(/^rooms-\w+ Done \d\d:\d\d 1$/);
  await fold(page, "rooms-" + t).tap();
  await page.getByRole("link", { name: "Look at one" }).waitFor();
  await page.getByRole("link", { name: "Open rooms-" + t }).tap();
  await page.waitForURL("**/s/" + rooms.id);
  await page.goBack();
  await page.getByRole("link", { name: new RegExp("^idle-" + t) }).tap();
  await page.waitForURL("**/s/" + idle.id);
  await k.kill();
}, 60000);

test.concurrent("last night's cuts can be opened in the open row though today has three of its own", async () => {
  const k = await Monland.up();
  const cut = (id: string, hours: number) => ({ id, name: "Import " + id, how: { $: "cut" as const }, at: Date.now() - hours * HOUR });
  kept(k, [cut("a", 0), cut("b", 1), cut("c", 2), cut("night-1", 14), cut("night-2", 15)]);
  const page = await open(k, { ...PHONE, timezoneId: zone_where_it_is(12, Date.now()) }, "/pc");
  await fold(page, "Ended today").tap();
  await fold(page, "2 cut off before today").tap();
  const cuts = page.getByRole("link", { name: /^Import/ });
  await until("both", async () => await cuts.count() === 2);
  expect((await cuts.allInnerTexts()).map((x) => x.split("\n")[0])).toEqual(["Import night-1", "Import night-2"]);
  await k.kill();
});

test.concurrent("last night's cuts stay open when the day's first command ends", async () => {
  const k = await Monland.up();
  kept(k, Array.from({ length: 5 }, (_, i) => ({ id: "night-" + i, name: "Import " + i, how: { $: "cut" as const }, at: Date.now() - (14 + i) * HOUR, since: Date.now() - 20 * HOUR })));
  const page = await open(k, { ...PHONE, timezoneId: zone_where_it_is(12, Date.now()) }, "/pc");
  await fold(page, "Ended today").tap();
  await fold(page, "2 more cut off").tap();
  const cuts = page.getByRole("link", { name: /^Import/ });
  await until("all five", async () => await cuts.count() === 5);
  kept(k, [{ id: "today" }]);
  await fold(page, "Monland itself").waitFor();
  expect(await cuts.count()).toBe(5);
  await k.kill();
});

test.concurrent("in Running, where nothing is at work, the count starts over at midnight too", async () => {
  const k = await Monland.up();
  const midnight = Math.ceil(Date.now() / HOUR) * HOUR;
  kept(k, [{ id: "evening" }]);
  const page = await open(k, { ...PHONE, timezoneId: zone_where_it_is(0, midnight) }, "/m/" + k.mon + "/running", (p) => p.clock.install({ time: midnight - 20e3 }));
  await until("the evening's", async () => words(await fold(page, "Ended today").innerText()) === "Ended today 1 command");
  await page.clock.fastForward(21e3);
  await until("the new day", async () => words(await fold(page, "Ended today").innerText()) === "Ended today Nothing yet");
  await k.kill();
});

test.concurrent("a list that got no answer is asked for again by itself; that answer, come late, takes nothing away of what Try again and Show earlier brought meanwhile", async () => {
  const k = await Monland.up();
  kept(k, Array.from({ length: 45 }, (_, i) => ({ id: "own-" + i })));
  const second = Promise.withResolvers<true>();
  let asked = 0;
  const page = await open(k, PHONE, "/pc", (p) => p.route("**/api/ended?*", async (route) => {
    asked++;
    if (asked === 1) {
      return route.abort();
    }
    if (asked === 2) {
      await second.promise;
    }
    return route.continue();
  }));
  await fold(page, "Ended today").tap();
  await until("a press taken", async () => await fold(page, "Monland itself").evaluate((el) => getComputedStyle(el).pointerEvents) !== "none");
  await fold(page, "Monland itself").tap();
  await until("asked again by itself", () => asked === 2);
  await page.getByRole("button", { name: "Try again" }).tap();
  const rows = page.getByRole("link", { name: /^Look at own-/ });
  await until("the newest 30", async () => await rows.count() === 30);
  await page.getByRole("button", { name: "Show 15 earlier" }).tap();
  await until("the rest", async () => await rows.count() === 45);
  const answered = page.waitForResponse("**/api/ended?*");
  second.resolve(true);
  await answered;
  await Bun.sleep(300);
  expect(await rows.count()).toBe(45);
  await k.kill();
});

test.concurrent("at midnight the open row starts over with the new day, empty until the first command of it ends", async () => {
  const k = await Monland.up();
  const heron = mon_id(((await k.api("POST", "/api/mons", { name: "Heron", about: "Waits.", prompt: "You are Heron." })).json.mon as { id: string }).id);
  const midnight = Math.ceil(Date.now() / HOUR) * HOUR;
  kept(k, [{ id: "evening" }]);
  const page = await open(k, { ...PHONE, timezoneId: zone_where_it_is(0, midnight) }, "/pc", (p) => p.clock.install({ time: midnight - 20e3 }));
  await fold(page, "Ended today").tap();
  await fold(page, "Monland itself").tap();
  await page.getByRole("link", { name: "Look at evening" }).waitFor();
  await page.clock.fastForward(21e3);
  await until("the new day", async () => words(await fold(page, "Ended today").innerText()) === "Ended today Nothing yet");
  expect(await fold(page, "Monland itself").count()).toBe(0);
  kept(k, [{ id: "night", mon: heron, at: midnight + 1000, since: midnight - HOUR }]);
  await fold(page, "Heron itself").waitFor();
  expect(words(await fold(page, "Ended today").innerText())).toBe("Ended today 1 command");
  await k.kill();
});

test.concurrent("the field stays where it is at every letter, however slow the answers and few the finds, and the keyboard's Search puts the keyboard away", async () => {
  const k = await Monland.up();
  kept(k, [...Array.from({ length: 40 }, (_, i) => ({ id: "price-" + i })), { id: "prix" }]);
  const page = await open(k, { ...PHONE, viewport: { width: 390, height: 460 } }, "/pc", (p) => p.route("**/api/ended?*", async (r) => {
    await Bun.sleep(300);
    await r.continue();
  }));
  await fold(page, "Ended today").tap();
  await fold(page, "Monland itself").tap();
  const rows = page.getByRole("link", { name: /^Look at/ });
  await until("the list", async () => await rows.count() === 30);
  const field = page.getByRole("textbox", { name: "Find a command" });
  await field.evaluate((el) => el.closest(".scroll")?.scrollBy(0, el.getBoundingClientRect().top - 60));
  await field.focus();
  const seen = await page.evaluateHandle(() => {
    const [el, tops] = [document.activeElement, new Set<number>()];
    const go = () => {
      tops.add(Math.round(el?.getBoundingClientRect().top ?? 0));
      requestAnimationFrame(go);
    };
    go();
    return tops;
  });
  for (const [letters, found] of [["pri", 30], ["x", 1], ["y", 0]] as const) {
    await page.keyboard.type(letters);
    await until(found + " found", async () => await rows.filter({ visible: true }).count() === found);
  }
  for (const found of [1, 30]) {
    await page.keyboard.press("Backspace");
    await until(found + " found", async () => await rows.filter({ visible: true }).count() === found);
  }
  await page.getByRole("button", { name: "Show earlier ones" }).waitFor();
  for (let left = 3; left > 0; left--) {
    await page.keyboard.press("Backspace");
  }
  await page.getByRole("button", { name: "Show 11 earlier" }).waitFor();
  await page.evaluate(() => new Promise((ok) => setTimeout(ok, 700)));
  expect((await seen.evaluate((tops) => [...tops])).length).toBe(1);
  await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })));
  expect(await field.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press("Enter");
  expect(await field.evaluate((el) => el === document.activeElement)).toBe(false);
  await k.kill();
});

test.concurrent("beside the chat the todo list stays where it is when what runs and what ended comes", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Write the report" }] });
  const answer = Promise.withResolvers<true>();
  const page = await open(k, DESK, "/m/" + k.mon, (p) => p.route("**/api/running?*", async (route) => {
    await answer.promise;
    await route.fallback();
  }));
  const item = page.getByRole("complementary", { name: "The mon" }).getByRole("checkbox", { name: "Open: Write the report" });
  await item.waitFor();
  const at = await item.boundingBox();
  answer.resolve(true);
  await fold(page, "Ended today").waitFor();
  expect(await item.boundingBox()).toEqual(at);
  await k.kill();
});
