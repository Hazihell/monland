import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { z } from "zod";
import { get } from "../../lib/json.ts";
import { rests } from "../press.ts";
import { down, Monland, until } from "../rig.ts";
import { feature } from "../spec.ts";
import { items, mon_lists } from "../todo.ts";

setDefaultTimeout(60000);

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await down();
});

async function open(k: Monland, at: string, width: number): Promise<Page> {
  const ctx = await k.context(browser, { viewport: { width, height: 844 }, deviceScaleFactor: 2, isMobile: width < 1000, hasTouch: width < 1000, serviceWorkers: "block" });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

async function presses(page: Page, what: Locator): Promise<void> {
  await what.waitFor();
  await rests(page);
  await what.click();
}

const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const chips = (page: Page) => page.getByRole("group", { name: "Topics" }).getByRole("button").allTextContents();
const said = (page: Page) => Promise.all(["Title", "Details", "Topic"].map((name) => field(page, name).inputValue()));
const last = async (k: Monland) => (await items(k)).sort((a, b) => a.id - b.id).at(-1);

const LONG = "Refund mails go out in Dutch only, also to guests who booked in English.\nSend them in the language of the booking.";

async function pastes(page: Page, text: string): Promise<void> {
  await page.evaluate((words) => {
    const data = new DataTransfer();
    data.setData("text", words);
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

for (const width of [390, 1440]) {
  test.concurrent("a title and Enter add a task at once, and in that one line's place opens a form with its details and a topic of the list, of its history or new, at " + width + " px", async () => {
    const k = await Monland.up();
    await mon_lists(k, { action: "add", items: [{ text: "Send the bill", topic: "Post office", state: "done" }, { text: "Mend the door", topic: "Website" }, { text: "Order paper", topic: "Office" }] });
    const page = await open(k, "/m/" + k.mon + "/todo", width);
    await field(page, "Add a task").waitFor();
    expect(await field(page, "Details").count()).toBe(0);
    const line = await field(page, "Add a task").boundingBox();
    await presses(page, field(page, "Add a task"));
    await field(page, "Details").waitFor();
    const title = await field(page, "Title").boundingBox();
    expect(Math.abs((title?.y ?? 0) - (line?.y ?? 0))).toBeLessThan(50);
    await page.keyboard.type("Water the plants");
    await page.keyboard.press("Enter");
    await field(page, "Add a task").waitFor();
    expect(await last(k)).toMatchObject({ text: "Water the plants", topic: null });

    await presses(page, field(page, "Add a task"));
    await pastes(page, LONG);
    await page.getByText("That is long for a title, so it is in the details, whole. Write a short title.").waitFor();
    expect(await said(page)).toEqual(["", LONG, ""]);
    expect(await button(page, "Add").isDisabled()).toBe(true);
    await page.keyboard.type("Refund mails");
    const low = (await field(page, "Details").boundingBox())?.height ?? 0;
    await field(page, "Details").press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("1\n2\n3\n4");
    expect((await field(page, "Details").boundingBox())?.height).toBeGreaterThan(low + 80);

    expect(await chips(page)).toEqual(["Office", "Website"]);
    await presses(page, button(page, "Website"));
    expect(await field(page, "Topic").inputValue()).toBe("Website");
    await presses(page, button(page, "Website"));
    expect(await field(page, "Topic").inputValue()).toBe("");
    await field(page, "Topic").fill("OFF");
    expect(await chips(page)).toEqual(["Office", "Post office", "New topic “OFF”"]);
    await presses(page, button(page, "Post office"));
    await presses(page, button(page, "Add"));
    await field(page, "Add a task").waitFor();
    expect(await last(k)).toMatchObject({ text: "Refund mails", note: LONG + "\n1\n2\n3\n4", topic: "Post office" });

    await presses(page, field(page, "Add a task"));
    await page.keyboard.type("Buy ink");
    await field(page, "Topic").fill(" office ");
    await field(page, "Title").press("Enter");
    await field(page, "Add a task").waitFor();
    expect(await last(k)).toMatchObject({ text: "Buy ink", topic: "Office" });
    await mon_lists(k, { action: "add", items: [{ text: "Buy envelopes", topic: "OFFICE" }] });
    await page.getByRole("group", { name: "Office", exact: true }).getByRole("checkbox", { name: "Open: Buy envelopes" }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await k.kill();
  });

  test.concurrent("what the owner typed of a task stays through a failed add, a way off the page and a reload, till it is added or cancelled, at " + width + " px", async () => {
    const k = await Monland.up();
    const page = await open(k, "/m/" + k.mon + "/todo", width);
    let fails = true;
    await page.route("**/api/addons/todo/call", (route) => (fails && get(route.request().postDataJSON(), "name") === "change" ? route.fulfill({ status: 400, json: { error: "The list could not be written." } }) : route.fallback()));
    await presses(page, field(page, "Add a task"));
    await page.keyboard.type("Water the plants");
    await field(page, "Details").fill("Not the cactus.");
    await field(page, "Topic").fill("Garden");
    await presses(page, button(page, "Add"));
    await page.getByText("The list could not be written.").first().waitFor();
    const typed = ["Water the plants", "Not the cactus.", "Garden"];
    expect(await said(page)).toEqual(typed);

    await page.goto(k.url + "/waiting");
    await page.goto(k.url + "/m/" + k.mon + "/todo");
    await field(page, "Title").waitFor();
    expect(await said(page)).toEqual(typed);
    await page.reload();
    await field(page, "Title").waitFor();
    expect(await said(page)).toEqual(typed);
    fails = false;
    await presses(page, button(page, "Add"));
    await field(page, "Add a task").waitFor();
    expect(await last(k)).toMatchObject({ text: "Water the plants", note: "Not the cactus.", topic: "Garden" });

    await presses(page, field(page, "Add a task"));
    await page.keyboard.type("Never mind");
    await presses(page, button(page, "Cancel"));
    await page.reload();
    await field(page, "Add a task").waitFor();
    expect(await field(page, "Add a task").inputValue()).toBe("");
    await k.kill();
  });

  test.concurrent("a task the mon changed while the owner had it open for an edit isn't overwritten: both texts stand there to choose from or put together, at " + width + " px", async () => {
    const k = await Monland.up();
    await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages.", topic: "Mails" }, ...["Post", "Garden", "Website"].map((topic) => ({ text: "Task of " + topic, topic }))] });
    const page = await open(k, "/m/" + k.mon + "/todo/1", width);
    const first = async () => (await items(k)).find((i) => i.id === 1);
    const edits = async (note: string, by_mon: string) => {
      await presses(page, button(page, "Edit the text"));
      await page.getByRole("heading", { name: "Edit", level: 1 }).waitFor();
      await field(page, "Details").fill(note);
      await mon_lists(k, { action: "update", items: [{ id: 1, note: by_mon }] });
      expect(await field(page, "Details").inputValue()).toBe(note);
      await presses(page, button(page, "Save"));
      await page.getByRole("group", { name: "Changed meanwhile" }).getByText(by_mon).waitFor();
      expect((await first())?.note).toBe(by_mon);
      expect(await button(page, "Save").isDisabled()).toBe(true);
    };
    const saved = async (note: string) => {
      await presses(page, button(page, "Save"));
      await page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor();
      expect(await first()).toMatchObject({ text: "Refund mails", note, topic: "Mails" });
    };
    await edits("In three languages.", "In English.");
    await presses(page, button(page, "Put together"));
    expect(await field(page, "Details").inputValue()).toBe("In three languages.\n\nIn English.");
    await saved("In three languages.\n\nIn English.");
    await mon_lists(k, { action: "show", id: 1 });
    await edits("Mine.", "The mon's.");
    await presses(page, button(page, "Take this"));
    await saved("The mon's.");
    await edits("Mine again.", "The mon's again.");
    await rests(page);
    await button(page, "Keep mine").dblclick({ delay: 40 });
    await saved("Mine again.");
    await k.kill();
  });
}

test.concurrent("a title typed on past its 80 characters, or pasted long into the one line, is in the details whole and in order, and a word still being composed waits", async () => {
  const k = await Monland.up();
  const page = await open(k, "/m/" + k.mon + "/todo", 1440);
  const long = "Send every guest who booked in English their refund mail in English, also when they changed the booking in Dutch later on.";
  await presses(page, field(page, "Add a task"));
  await page.keyboard.type(long);
  expect(await said(page)).toEqual(["", long, ""]);
  await page.getByText("That is long for a title, so it is in the details, whole. Write a short title.").waitFor();
  await presses(page, button(page, "Cancel"));

  await field(page, "Add a task").focus();
  await pastes(page, LONG);
  await field(page, "Details").waitFor();
  await page.keyboard.type("Refund mails");
  expect(await said(page)).toEqual(["Refund mails", LONG, ""]);
  await presses(page, button(page, "Cancel"));

  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("a".repeat(74) + " ");
  const keys = await page.context().newCDPSession(page);
  for (const text of ["z", "zhong", "zhongguoren"]) {
    await keys.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  }
  await keys.send("Input.insertText", { text: "中国人" });
  expect(await said(page)).toEqual(["a".repeat(74) + " 中国人", "", ""]);
  await presses(page, button(page, "Cancel"));

  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("  " + "a".repeat(76) + "bb");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("123");
  expect(await said(page)).toEqual(["", "a".repeat(76) + "123bb", ""]);
  await k.kill();
});

// lets each call that writes go on only when told to
async function holds(page: Page): Promise<() => Promise<void>> {
  const lets: Array<() => void> = [];
  await page.route("**/api/addons/todo/call", async (route) => {
    if (["change", "write"].includes(String(get(route.request().postDataJSON(), "name")))) {
      await new Promise<void>((go) => lets.push(go));
    }
    await route.fallback();
  });
  return () => until("what is sent", () => lets.length > 0).then(() => lets.pop()?.());
}

test.concurrent("what the owner types on while a task is added or saved stays, and a second press on Add opens nothing", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages." }, ...Array.from({ length: 12 }, (_, n) => ({ text: "Task " + n }))] });
  const page = await open(k, "/m/" + k.mon + "/todo", 390);
  const goes = await holds(page);
  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("Water the plants");
  await field(page, "Details").fill("Not the cactus.");
  await field(page, "Title").press("Enter");
  await field(page, "Title").fill("Buy ink");
  await goes();
  await until("only what was typed since", async () => (await said(page)).join() === "Buy ink,,");
  expect(await last(k)).toMatchObject({ text: "Water the plants", note: "Not the cactus." });

  await rests(page);
  const at = await button(page, "Add").boundingBox();
  const [x, y] = [(at?.x ?? 0) + (at?.width ?? 0) / 2, (at?.y ?? 0) + (at?.height ?? 0) / 2];
  await page.touchscreen.tap(x, y);
  await goes();
  await field(page, "Add a task").waitFor();
  await page.touchscreen.tap(x, y);
  await rests(page);
  expect([new URL(page.url()).pathname, (await last(k))?.text]).toEqual(["/m/" + k.mon + "/todo", "Buy ink"]);

  await page.goto(k.url + "/m/" + k.mon + "/todo/1/edit");
  await field(page, "Details").fill("In three languages.");
  await presses(page, button(page, "Save"));
  await field(page, "Details").press("Control+End");
  await page.keyboard.type(" And Frisian.");
  await goes();
  await until("the first save", async () => (await items(k)).find((i) => i.id === 1)?.note === "In three languages.");
  expect(await field(page, "Details").inputValue()).toBe("In three languages. And Frisian.");
  await presses(page, button(page, "Save"));
  await goes();
  await page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor();
  expect((await items(k)).find((i) => i.id === 1)?.note).toBe("In three languages. And Frisian.");
  await k.kill();
});

test.concurrent("what the owner typed is the same in two windows, stays when the mon removes the task, and can be typed on a device with no room", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages.", topic: "Mails" }] });
  const page = await open(k, "/m/" + k.mon + "/todo", 1440);
  const other = await page.context().newPage();
  await other.goto(k.url + "/m/" + k.mon + "/todo");
  await field(other, "Add a task").waitFor();
  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("Water the plants");
  await field(other, "Title").waitFor();
  await field(other, "Details").fill("Not the cactus.");
  await until("the words of the other window", async () => (await said(page)).join() === "Water the plants,Not the cactus.,");
  await other.close();
  await presses(page, button(page, "Cancel"));

  await page.goto(k.url + "/m/" + k.mon + "/todo/1/edit");
  await field(page, "Details").fill("In three languages.");
  await mon_lists(k, { action: "remove", ids: [1] });
  await page.getByText("This task is gone. What you typed is still here.").waitFor();
  expect(await said(page)).toEqual(["Refund mails", "In three languages.", "Mails"]);
  await presses(page, button(page, "Add as a new task"));
  await until("the task", async () => (await last(k))?.note === "In three languages.");
  expect(await last(k)).toMatchObject({ id: 2, text: "Refund mails", topic: "Mails" });

  await page.goto(k.url + "/m/" + k.mon + "/todo/2/edit");
  await field(page, "Topic").waitFor();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("No room.", "QuotaExceededError");
    };
  });
  const name = "Guests from outside the Netherlands who booked in English";
  await field(page, "Topic").fill(name);
  await page.getByText("17 characters too many: a topic has at most 40.").waitFor();
  expect([await field(page, "Topic").inputValue(), await button(page, "Save").isDisabled()]).toEqual([name, true]);
  await field(page, "Topic").fill("Guests");
  await presses(page, button(page, "New topic “Guests”"));
  expect(await button(page, "New topic “Guests”").getAttribute("aria-pressed")).toBe("true");
  await presses(page, button(page, "Save"));
  await until("its topic", async () => (await last(k))?.topic === "Guests");
  await k.kill();
});

test.concurrent("a save the owner cancels, or leaves for another task, brings no old words back and doesn't take them from where they are", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages." }, { text: "Order paper", note: "A4." }, { text: "Mend the door", topic: "Website" }] });
  const page = await open(k, "/m/" + k.mon + "/todo", 390);
  await presses(page, page.getByText("Refund mails", { exact: true }));
  await presses(page, button(page, "Edit the text"));
  const note = async (id: number) => (await items(k)).find((i) => i.id === id)?.note;
  const goes = await holds(page);
  await field(page, "Details").fill("In three languages.");
  await presses(page, button(page, "Save"));
  await presses(page, button(page, "Cancel"));
  await page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor();
  await goes();
  await page.getByText("In three languages.").waitFor();
  await presses(page, button(page, "Edit the text"));
  expect(await said(page)).toEqual(["Refund mails", "In three languages.", ""]);

  await field(page, "Topic").fill("website");
  await presses(page, button(page, "Save"));
  await field(page, "Details").fill("In four languages.");
  await goes();
  await until("the topic as the list spells it", async () => (await said(page))[2] === "Website");
  await field(page, "Topic").fill("Mails");
  await presses(page, button(page, "Save"));
  await goes();
  await page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor();
  expect((await items(k)).find((i) => i.id === 1)).toMatchObject({ note: "In four languages.", topic: "Mails" });

  await presses(page, button(page, "Edit the text"));
  await field(page, "Details").fill("In five languages.");
  await presses(page, button(page, "Save"));
  await field(page, "Topic").fill("Post");
  await page.goBack();
  await presses(page, page.getByText("Order paper", { exact: true }));
  await presses(page, button(page, "Edit the text"));
  await field(page, "Details").fill("A5.");
  await goes();
  await until("the first save", async () => (await note(1)) === "In five languages.");
  await rests(page);
  expect([new URL(page.url()).pathname, ...(await said(page))]).toEqual(["/m/" + k.mon + "/todo/2/edit", "Order paper", "A5.", ""]);
  await page.goBack();
  await presses(page, page.getByText("Refund mails", { exact: true }));
  await presses(page, button(page, "Edit the text"));
  expect(await said(page)).toEqual(["Refund mails", "In five languages.", "Post"]);
  await presses(page, button(page, "Save"));
  await goes();
  await page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor();
  expect((await items(k)).find((i) => i.id === 1)).toMatchObject({ note: "In five languages.", topic: "Post" });
  await k.kill();
});

test.concurrent("what the owner begins anew while a task is added or removed stays as it is once that is done", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages." }] });
  const page = await open(k, "/m/" + k.mon + "/todo", 390);
  const goes = await holds(page);
  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("Water the plants");
  await presses(page, button(page, "Add"));
  await presses(page, button(page, "Cancel"));
  await presses(page, field(page, "Add a task"));
  await presses(page, field(page, "Details"));
  await goes();
  await page.getByText("Water the plants", { exact: true }).waitFor();
  await rests(page);
  await page.keyboard.type("Blue ink.");
  expect(await said(page)).toEqual(["", "Blue ink.", ""]);
  await presses(page, button(page, "Cancel"));

  const opens = async () => {
    await presses(page, page.getByText("Refund mails", { exact: true }));
    await presses(page, button(page, "Edit the text"));
  };
  await opens();
  await presses(page, button(page, "Remove"));
  await page.goBack();
  await opens();
  await field(page, "Details").fill("In three languages.");
  await goes();
  await page.getByText("This task is gone. What you typed is still here.").waitFor();
  expect(await said(page)).toEqual(["Refund mails", "In three languages.", ""]);
  await k.kill();
});

test.concurrent("what the owner types on in an edit already begun stays as a Remove pressed before is done, in the open form or back in it", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: ["Refund mails", "Order paper"].map((text) => ({ text, note: "Old." })) });
  const page = await open(k, "/m/" + k.mon + "/todo", 390);
  const goes = await holds(page);
  const opens = async (text: string) => {
    await presses(page, page.getByText(text, { exact: true }));
    await presses(page, button(page, "Edit the text"));
  };
  for (const [text, away] of [["Refund mails", true], ["Order paper", false]] as const) {
    await opens(text);
    await field(page, "Details").fill("In three languages.");
    await presses(page, button(page, "Remove"));
    if (away) {
      await page.goBack();
      await opens(text);
    }
    await field(page, "Details").press("Control+End");
    await page.keyboard.type(" And Frisian.");
    await goes();
    await page.getByText("This task is gone. What you typed is still here.").waitFor();
    expect(await said(page)).toEqual([text, "In three languages. And Frisian.", ""]);
    await page.goto(k.url + "/m/" + k.mon + "/todo");
  }
  await k.kill();
});

test.concurrent("every key typed in the form as the window gets too narrow for the list and the task, or for a computer's page, and wide again goes where the caret was", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages.", topic: "Mails" }] });
  const page = await open(k, "/m/" + k.mon + "/todo", 1440);
  const beside = page.getByText("Choose one to see it here.");
  const typed = async (seen: Locator, by: string) => {
    for (const [width, text] of [[1200, "a"], [600, "b"], [700, "c"], [1440, "d"]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await seen.waitFor({ state: width === 1440 ? "visible" : "hidden" });
      await page.keyboard.type(by + text);
    }
  };
  await beside.waitFor();
  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("Book room");
  for (let n = 0; n < 5; n++) {
    await page.keyboard.press("ArrowLeft");
  }
  await typed(beside, " ");
  expect(await said(page)).toEqual(["Book a b c d room", "", ""]);
  await presses(page, button(page, "Cancel"));

  await presses(page, page.getByText("Refund mails", { exact: true }));
  await presses(page, button(page, "Edit the text"));
  for (const [name, by] of [["Details", " "], ["Topic", "-"], ["Title", " "]] as const) {
    await field(page, name).press("End");
    await typed(field(page, "Add a task"), by);
  }
  expect(await said(page)).toEqual(["Refund mails a b c d", "In two languages. a b c d", "Mails-a-b-c-d"]);
  await k.kill();
});

test.concurrent("the owner types on in a task the mon removes under them, with no room to keep it either, and while it is added again", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages." }] });
  const page = await open(k, "/m/" + k.mon + "/todo/1/edit", 390);
  await field(page, "Details").waitFor();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("No room.", "QuotaExceededError");
    };
  });
  await field(page, "Details").press("Control+End");
  await page.keyboard.type(" A");
  await mon_lists(k, { action: "remove", ids: [1] });
  await page.getByText("This task is gone. What you typed is still here.").waitFor();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(" And in Frisian.");
  expect(await said(page)).toEqual(["Refund mails", "In two languages. And in Frisian.", ""]);
  const goes = await holds(page);
  await presses(page, button(page, "Add as a new task"));
  await field(page, "Topic").fill("Mails");
  await goes();
  await until("what was typed since", async () => (await said(page)).join() === ",,Mails");
  expect(await last(k)).toMatchObject({ id: 2, text: "Refund mails", note: "In two languages. And in Frisian.", topic: null });
  await k.kill();
});

test.concurrent("a second task typed right after the first is added too, a space alone is nothing typed, and a new topic picked stays picked", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages." }] });
  const page = await open(k, "/m/" + k.mon + "/todo", 1440);
  await presses(page, field(page, "Add a task"));
  await page.keyboard.type("Water the plants");
  await page.keyboard.press("Enter");
  await until("the line, empty", async () => (await field(page, "Add a task").inputValue().catch(() => null)) === "");
  await page.keyboard.insertText("Buy ink");
  await page.keyboard.press("Enter");
  await until("both", async () => (await items(k)).map((i) => i.text).join() === "Refund mails,Water the plants,Buy ink");

  await presses(page, field(page, "Add a task"));
  await field(page, "Topic").fill("Garden");
  await presses(page, button(page, "New topic “Garden”"));
  await page.reload();
  await until("the topic picked", async () => (await button(page, "New topic “Garden”").getAttribute("aria-pressed")) === "true");
  await presses(page, button(page, "Cancel"));

  await page.goto(k.url + "/m/" + k.mon + "/todo/1/edit");
  await field(page, "Details").press("Control+End");
  await page.keyboard.type(" ");
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await mon_lists(k, { action: "update", items: [{ id: 1, note: "In English." }] });
  await page.getByText("In English.").waitFor();
  await presses(page, button(page, "Edit the text"));
  expect(await said(page)).toEqual(["Refund mails", "In English.", ""]);
  await k.kill();
});

// the first task as an earlier version wrote it
async function from_before(k: Monland, more: object): Promise<void> {
  await k.crash("SIGTERM");
  const db = new Database(path.join(k.dir, "addons/todo/data/tasks.db"));
  const { body } = z.object({ body: z.string() }).parse(db.query("select body from tasks where id = 1").get());
  db.query("update tasks set body = ? where id = 1").run(JSON.stringify({ ...z.looseObject({}).parse(JSON.parse(body)), ...more }));
  db.close();
  await k.start();
}

test.concurrent("a task whose title is a long text from before opens for an edit with that text whole in its details, and saves with a short title", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails" }] });
  const old = LONG.replace("\n", " ").replace(".", ",");
  await from_before(k, { text: old });
  const page = await open(k, "/m/" + k.mon + "/todo/1", 390);
  await presses(page, button(page, "Edit the text"));
  await field(page, "Title").waitFor();
  expect(await said(page)).toEqual(["", old, ""]);
  await field(page, "Topic").fill("Mails");
  await presses(page, button(page, "Save"));
  await until("its topic", async () => (await last(k))?.topic === "Mails");
  await presses(page, button(page, "Edit the text"));
  await field(page, "Title").fill("Refund mails in two languages");
  await presses(page, button(page, "Save"));
  await page.getByRole("heading", { name: "Refund mails in two languages #1", level: 1 }).waitFor();
  expect(await last(k)).toMatchObject({ text: "Refund mails in two languages", note: old, topic: "Mails" });
  await k.kill();
});

test.concurrent("a task edited while its spec waits for the owner's yes comes back with its spec to approve", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", spec: feature(["They go out in two languages."]) }] });
  const page = await open(k, "/m/" + k.mon + "/todo/1", 390);
  for (const leaves of ["Save", "Cancel"]) {
    await button(page, "Approve").waitFor();
    await presses(page, button(page, "Edit the text"));
    await field(page, "Topic").fill("Mails " + leaves);
    expect(await button(page, "Approve").count()).toBe(0);
    await presses(page, button(page, leaves));
  }
  await page.getByText("They go out in two languages.").waitFor();
  await presses(page, button(page, "Approve"));
  await page.getByText("Not checked yet.").waitFor();
  await k.kill();
});

test.concurrent("what the owner types on during a slow save that gives an old question its title is no change of someone else's", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails" }] });
  const old = LONG.replace("\n", " ").replace(".", ",");
  await from_before(k, { text: old, needs: { since: 5 } });
  const page = await open(k, "/m/" + k.mon + "/todo/1/edit", 390);
  const goes = await holds(page);
  await field(page, "Title").fill("Refund mails");
  await presses(page, button(page, "Save"));
  await field(page, "Details").press("Control+End");
  await page.keyboard.type(" And in Frisian.");
  await goes();
  await until("the first save", async () => (await last(k))?.text === "Refund mails");
  await presses(page, button(page, "Save"));
  await goes();
  await page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor();
  expect(await last(k)).toMatchObject({ text: "Refund mails", note: old + " And in Frisian.", ask: old });
  await k.kill();
});

test.concurrent("a save whose answer never came, the page loaded again, is the owner's own once they save again, with other words or those from before it", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refund mails", note: "In two languages." }] });
  const page = await open(k, "/m/" + k.mon + "/todo/1/edit", 390);
  const goes: Array<"taken" | "not sent"> = [];
  let taken = 0;
  await page.route("**/api/addons/todo/call", async (route) => {
    const what = get(route.request().postDataJSON(), "name") === "write" ? goes.shift() : undefined;
    if (what === undefined) {
      return route.fallback();
    }
    if (what === "not sent") {
      return route.abort();
    }
    await route.fetch();
    taken += 1;
  });
  const saves = async (note: string, what?: "taken" | "not sent") => {
    const before = taken;
    what !== undefined && goes.push(what);
    await field(page, "Details").fill(note);
    await presses(page, button(page, "Save"));
    await (what === "taken" ? until("it is taken", () => taken > before) : what === undefined ? page.getByRole("heading", { name: "Refund mails #1", level: 1 }).waitFor() : page.getByText("Can't reach the server.").first().waitFor());
    await page.reload();
  };
  await saves("In three languages.", "taken");
  await saves("In four languages.", "not sent");
  await saves("In five languages.");
  expect(await last(k)).toMatchObject({ note: "In five languages." });

  await presses(page, button(page, "Edit the text"));
  await saves("In six languages.", "taken");
  expect(await last(k)).toMatchObject({ note: "In six languages." });
  await saves("In five languages.");
  expect(await last(k)).toMatchObject({ note: "In five languages." });
  await k.kill();
});
