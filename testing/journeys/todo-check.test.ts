import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { rests } from "../press.ts";
import { chat, down, Monland, until } from "../rig.ts";
import { items, mon_lists } from "../todo.ts";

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
