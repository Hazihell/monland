import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { rests } from "../press.ts";
import { chat, down, Monland, until } from "../rig.ts";
import { app_call, items, mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await down();
});

async function open(k: Monland, at: string, width: number): Promise<Page> {
  const ctx = await k.context(browser, { viewport: { width, height: 844 }, deviceScaleFactor: 2, isMobile: width < 1000, hasTouch: width < 1000 });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

const told = async (k: Monland, mon = k.mon) => (await chat(k, mon)).filter((m) => m.kind === "user" && m.text.startsWith("> ")).map((m) => m.text);
const state = async (k: Monland, id: number) => (await items(k)).find((i) => i.id === id)?.state;
const BOOKING = "Guests change their own booking";
const SEARCH = "Search answers while you type";
const released = (id: number, changed: string, more: object = {}) => ({ id, state: "check", check: { changed, where: "Open any booking.", ...more } });
async function presses(page: Page, what: Locator): Promise<void> {
  await what.waitFor();
  await rests(page);
  await what.click();
}

const row = (page: Page, id: number) => page.locator("[data-slot=item]").filter({ hasText: "#" + id });
const card = (page: Page, text: string) => page.getByRole("article", { name: text });
const button = (at: Page | ReturnType<typeof card>, name: string | RegExp) => at.getByRole("button", { name, ...(typeof name === "string" ? { exact: true } : {}) });

for (const width of [390, 1440]) {
  test.concurrent("a released task says on its page what changed, where to look and what wasn't tested; a Not right goes out from there at once and stands on top when the task comes back, and Done puts it in the history, where it can still turn out not right, at " + width + " px", async () => {
    const k = await Monland.up();
    const at = "/m/" + k.mon + "/todo";
    const again = "The new price only shows after the change. Show it before.";
    await mon_lists(k, { action: "add", items: [{ text: BOOKING, note: "The front desk asked for it." }, { text: SEARCH }] });
    await mon_lists(k, { action: "update", items: [released(1, "A guest changes the dates and pays the difference.", { look: { name: "Open a test booking", url: "https://example.com/booking" }, untested: "Bookings paid in cash." })] });

    const page = await open(k, at, width);
    await row(page, 1).getByText(/^Since \d\d:\d\d$/).waitFor();
    await page.getByRole("button", { name: /^To check/ }).click();
    await row(page, 2).waitFor({ state: "detached" });
    await row(page, 1).getByText(BOOKING).click();
    await page.getByText("A guest changes the dates and pays the difference.").waitFor();
    expect(await page.getByRole("heading", { level: 2 }).allTextContents()).toEqual(["What changed", "Where to look", "Not tested"]);
    expect(await page.getByRole("link", { name: "Open a test booking" }).getAttribute("href")).toBe("https://example.com/booking");
    expect(await page.getByText("The front desk asked for it.").count()).toBe(0);
    await button(page, "Details").click();
    await page.getByText("The front desk asked for it.").waitFor();

    await button(page, "Not right").click();
    const why = page.getByRole("textbox", { name: "What isn't right" });
    const send = page.getByRole("button", { name: /^Send to / });
    expect(await send.getAttribute("aria-disabled")).toBe("true");
    await why.fill(again);
    await button(page, "Details").click();
    expect(await why.inputValue()).toBe(again);
    await presses(page, send);
    await until("the mon has it", async () => (await told(k)).length === 1);
    expect(await told(k)).toEqual(["> [Todo 1: " + BOOKING + "](" + at + "/1)\n\nNot right\n" + again]);
    expect(await state(k, 1)).toBe("doing");
    await page.getByRole("heading", { name: /^You said, \d\d:\d\d$/ }).waitFor();
    await page.getByText(again).waitFor();

    await mon_lists(k, { action: "update", items: [released(1, "The new price stands above the button.")] });
    await page.getByText("The new price stands above the button.").waitFor();
    expect((await page.getByRole("heading", { level: 2 }).allTextContents()).map((h) => h.replace(/ \d\d:\d\d$/, ""))).toEqual(["You said,", "What changed", "Where to look"]);
    await presses(page, button(page, "Done"));
    await button(page, "Not right after all").waitFor();
    expect(await told(k)).toHaveLength(1);
    expect(await state(k, 1)).toBe("done");

    await button(page, "Not right after all").click();
    await why.fill("It is gone again.");
    await presses(page, send);
    await until("the mon has that too", async () => (await told(k)).length === 2);
    expect(await state(k, 1)).toBe("doing");
    await k.kill();
  }, 60000);

  test.concurrent("after a day away the owner finds under Waiting on you what needs them, what is worked on and what to check of every mon: Done strikes a card and can be put back, one button does the rest, and the Not rights go with one Send, at " + width + " px", async () => {
    const k = await Monland.up();
    const nova = ((await k.api("POST", "/api/mons", { name: "Nova", about: "Another mon.", prompt: "You are Nova." })).json.mon as { id: string }).id;
    await mon_lists(k, { action: "add", items: [{ text: BOOKING }, { text: SEARCH }, { text: "Rooms on a map" }, { text: "Write to the bank", state: "doing" }] });
    await mon_lists(k, { action: "update", items: [released(1, "Dates and price."), released(2, "From the first letter."), released(3, "Every room.")] });
    await mon_lists(k, { action: "add", items: [{ text: "Photos load as you scroll" }, { text: "Refunds", state: "waiting", need: "Card or credit?", options: ["Card", "Credit"] }] }, nova);
    await mon_lists(k, { action: "update", items: [released(1, "They come one by one.")] }, nova);

    const page = await open(k, "/", width);
    await page.getByRole("link", { name: "Waiting on you 4 to check 1", exact: true }).click();
    const filters = page.getByRole("group", { name: "Show" }).getByRole("button");
    await card(page, "Refunds").or(card(page, "Card or credit?")).first().waitFor();
    expect(await filters.allTextContents()).toEqual(["Needs you1", "Doing1", "To check4"]);

    await button(page, /^Doing/).click();
    await card(page, "Write to the bank").getByText("Nothing runs").waitFor();
    await button(page, /^To check/).click();
    const booking = card(page, BOOKING);
    await booking.getByText("Dates and price.").waitFor();
    await presses(page, button(booking, "Done"));
    await presses(page, button(booking, "Put back"));
    await button(booking, "Not right").waitFor();
    expect(await state(k, 1)).toBe("check");

    await button(booking, "Not right").click();
    await page.keyboard.type("The price is old.");
    await button(card(page, "Photos load as you scroll"), "Not right").click();
    await page.keyboard.type("They jump.");
    await presses(page, button(page, "Done with the rest"));
    await until("the rest is done", async () => await state(k, 2) === "done" && await state(k, 3) === "done");
    expect(await state(k, 1)).toBe("check");
    expect([await told(k), await told(k, nova)]).toEqual([[], []]);
    await page.getByRole("region", { name: "Answers to send" }).getByRole("button", { name: "Send" }).click();
    await until("both know", async () => (await told(k)).length + (await told(k, nova)).length === 2);
    expect((await told(k))[0]).toEndWith("Not right\nThe price is old.");
    expect((await told(k, nova))[0]).toEndWith("Not right\nThey jump.");
    expect(await state(k, 1)).toBe("doing");
    await k.kill();
  }, 60000);
}

test.concurrent("a filter with nothing in it isn't shown, and what only is worked on is found from the home screen", async () => {
  const k = await Monland.up();
  const page = await open(k, "/waiting", 390);
  await page.getByText("Nothing waits on you", { exact: true }).waitFor();
  await mon_lists(k, { action: "add", items: [{ text: "Write to the bank", state: "doing" }] });
  await page.goto(k.url + "/");
  await page.getByRole("link", { name: "Waiting on you 0", exact: true }).click();
  await card(page, "Write to the bank").waitFor();
  expect(await page.getByRole("group", { name: "Show" }).getByRole("button").allTextContents()).toEqual(["Doing1"]);
  await k.kill();
}, 60000);

for (const width of [390, 1440]) {
  test.concurrent("what the owner began to say of a task outlives a reload and the task going back to work, goes out from a device with no room to keep it, and a second press on Done opens nothing, at " + width + " px", async () => {
    const k = await Monland.up();
    const at = "/m/" + k.mon + "/todo/1";
    await mon_lists(k, { action: "add", items: [{ text: BOOKING }, { text: SEARCH }] });
    await mon_lists(k, { action: "update", items: [released(1, "Dates and price."), released(2, "From the first letter.")] });
    const page = await open(k, at, width);
    const why = page.getByRole("textbox", { name: "What isn't right" });
    await button(page, "Not right").click();
    await why.fill("The price is old.");
    await page.reload();
    await page.getByText("Dates and price.").waitFor();
    expect(await why.inputValue()).toBe("The price is old.");

    await mon_lists(k, { action: "update", items: [{ id: 1, state: "doing" }] });
    await page.getByText("This is being worked on again, so your words weren't sent.").waitFor();
    expect(await why.inputValue()).toBe("The price is old.");
    await presses(page, button(page, "Add to chat").last());
    await page.waitForURL("**/m/" + k.mon + "*");
    await page.getByText("The price is old.").waitFor();
    expect(await told(k)).toEqual([]);

    await mon_lists(k, { action: "update", items: [released(1, "Now the price too.")] });
    await page.goto(k.url + at);
    await button(page, "Not right").waitFor();
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("No room.", "QuotaExceededError");
      };
    });
    await button(page, "Not right").click();
    await why.fill("Still old.");
    await mon_lists(k, { action: "update", items: [{ id: 1, state: "doing" }] });
    await page.getByText("This is being worked on again, so your words weren't sent.").waitFor();
    expect(await why.inputValue()).toBe("Still old.");
    await mon_lists(k, { action: "update", items: [released(1, "Now the price too.")] });
    await page.route("**/api/addons/todo/call", async (route) => {
      await route.fetch();
      await route.abort();
    }, { times: 1 });
    await presses(page, page.getByRole("button", { name: /^Send to / }));
    await page.getByRole("heading", { name: /^You said, / }).waitFor();
    await why.waitFor({ state: "detached" });
    expect(await page.getByText("your words weren't sent").count()).toBe(0);
    expect((await told(k)).map((text) => text.split("\n").at(-1))).toEqual(["Still old."]);

    await page.goto(k.url + "/m/" + k.mon + "/todo/2");
    await button(page, "Done").waitFor();
    await rests(page);
    await button(page, "Done").dblclick();
    await button(page, "Not right after all").waitFor();
    await rests(page);
    expect([await state(k, 2), await why.count()]).toEqual(["done", 0]);
    await k.kill();
  }, 60000);

  test.concurrent("no row moves as a task is marked done in the list, a reason is there again after Put back, and one taken back elsewhere can be done again, at " + width + " px", async () => {
    const k = await Monland.up();
    await mon_lists(k, { action: "add", items: [{ text: BOOKING }, { text: SEARCH }, { text: "Rooms on a map", state: "doing" }, { text: "Refunds", state: "waiting", need: "Card or credit?", options: ["Card", "Credit"] }, { text: "Mails" }] });
    await mon_lists(k, { action: "update", items: [released(1, "Dates and price."), released(2, "From the first letter.")] });
    const page = await open(k, "/m/" + k.mon + "/todo", width);
    await row(page, 3).waitFor();
    await rests(page);
    const tops = () => page.locator("[data-slot=item]").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
    const before = await tops();
    await mon_lists(k, { action: "update", items: [released(4, "To the card.")] });
    await page.getByRole("checkbox", { name: "To check: Refunds" }).waitFor();
    for (const [id, was, name] of [[1, "To check: ", BOOKING], [3, "Doing: ", "Rooms on a map"], [4, "To check: ", "Refunds"]] as const) {
      await page.getByRole("checkbox", { name: was + name }).click();
      await page.getByRole("checkbox", { name: "Done: " + name }).waitFor();
      await until("it is done", async () => await state(k, id) === "done");
    }
    await rests(page);
    expect(await tops()).toEqual(before);

    await page.goto(k.url + "/waiting");
    const search = card(page, SEARCH);
    await presses(page, button(search, "Not right"));
    await page.keyboard.type("Too slow.");
    await presses(page, button(search, "Done"));
    await presses(page, button(search, "Put back"));
    await search.getByRole("textbox").waitFor();
    expect(await search.getByRole("textbox").inputValue()).toBe("Too slow.");
    await presses(page, button(search, "Done"));
    await button(search, "Put back").waitFor();
    await page.getByRole("link", { name: "Monland", exact: true }).first().click();
    await search.waitFor({ state: "detached" });
    await app_call(k, "change", { action: "update", items: [{ id: 2, state: "open" }] });
    await until("it is to check again", async () => await state(k, 2) === "check");
    await page.goBack();
    await presses(page, button(search, "Done"));
    await until("it is done", async () => await state(k, 2) === "done");
    await k.kill();
  }, 60000);
}

test.concurrent("on a computer, a day later, the home screen opens on what needs the owner, not on what was worked on the day before", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Write to the bank", state: "doing" }, { text: "Refunds" }] });
  const page = await open(k, "/", 1440);
  await card(page, "Write to the bank").waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
  await page.reload();
  await card(page, "Write to the bank").waitFor();
  const ctx = page.context();
  await page.close();
  await mon_lists(k, { action: "update", items: [{ id: 1, state: "done" }, { id: 2, state: "waiting", need: "Card or credit?" }] });
  const next = await ctx.newPage();
  await next.goto(k.url + "/");
  await card(next, "Refunds").getByText("Card or credit?").waitFor();
  expect(await next.getByRole("group", { name: "Show" }).getByRole("button").allTextContents()).toEqual(["Needs you1"]);
  await k.kill();
}, 60000);
