import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page, type Route } from "playwright-core";
import { chat, Monland, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
const SCREENS: Array<[string, BrowserContextOptions]> = [["a phone", PHONE], ["a wide screen", DESK]];
const KEYBOARD = 344;

type Box = { k: Monland; page: Page; field: Locator };

async function open(as: BrowserContextOptions): Promise<Box> {
  const k = await Monland.up();
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  const field = page.getByRole("textbox", { name: "Message Monland" });
  await page.locator("form [aria-haspopup=menu]").waitFor({ state: "attached" });
  return { k, page, field };
}

const focused = (field: Locator) => field.evaluate((el) => document.activeElement === el);
const caret = (field: Locator, from: number, to = from) => field.evaluate((el: HTMLTextAreaElement, [from, to]) => el.setSelectionRange(from, to), [from, to]);
const high = async (page: Page) => (await page.locator("form").filter({ has: page.getByRole("button", { name: "Attach files" }) }).boundingBox())?.height ?? 0;
const folded = (page: Page) => until("the box folded", async () => await high(page) < 60);
const unfolded = (page: Page) => until("the box open", async () => await high(page) > 80);
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const TEXT = { name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("a plan") };
const attach = (page: Page, ...files: Array<typeof TEXT>) => page.locator("form input[type=file]").setInputFiles(files);
const keyboard = (page: Page, up: boolean) => page.setViewportSize({ width: 390, height: up ? 844 - KEYBOARD : 844 });

async function sent(k: Monland, starts: string): Promise<string> {
  return await until("the message sent", async () => (await chat(k)).find((m) => m.kind === "user" && m.text.startsWith(starts))?.text);
}

async function held_uploads(page: Page): Promise<Route[]> {
  const held: Route[] = [];
  await page.route("**/api/media?*", (route) => void held.push(route));
  return held;
}

async function transfer(page: Page, on: Locator | null, kind: "paste" | "drop", files: string[], text = ""): Promise<boolean> {
  const event = ([el, { kind, files, text }]: [Element | null, { kind: string; files: string[]; text: string }]) => {
    const data = new DataTransfer();
    files.forEach((name) => data.items.add(new File(["x"], name, { type: "text/plain" })));
    text !== "" && data.setData("text/plain", text);
    const ev = kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
    return !(el ?? document.body).dispatchEvent(ev);
  };
  return on === null ? await page.evaluate(event, [null, { kind, files, text }] as [null, { kind: string; files: string[]; text: string }]) : await on.evaluate((el, [run, arg]) => (new Function("return " + run)() as (x: unknown) => boolean)([el, arg]), [event.toString(), { kind, files, text }] as const);
}

test.concurrent("on a phone the box is one slim row till it is used, and again once it is left empty, a frame after", async () => {
  const { k, page, field } = await open(PHONE);
  await folded(page);
  await page.getByText("Message Monland", { exact: true }).tap();
  await unfolded(page);
  expect(await focused(field)).toBe(true);
  const at_once = await field.evaluate(async (el) => {
    const form = el.closest("form");
    const before = form?.clientHeight ?? 0;
    el.blur();
    await Promise.resolve();
    return [before, form?.clientHeight];
  });
  expect(at_once[1]).toBe(at_once[0]);
  await folded(page);
  await field.focus();
  await field.pressSequentially("half");
  await field.blur();
  await page.waitForTimeout(500);
  await unfolded(page);
  await k.kill();
});

test.concurrent("with a mouse the box never folds", async () => {
  const { k, page, field } = await open(DESK);
  await unfolded(page);
  await field.focus();
  await field.blur();
  await page.waitForTimeout(500);
  expect(await high(page)).toBeGreaterThan(80);
  await k.kill();
});

test.concurrent("on a phone a file, a recording and the picker each keep the box open", async () => {
  const { k, page, field } = await open(PHONE);
  await folded(page);
  await attach(page, TEXT);
  await unfolded(page);
  await page.reload();
  await field.waitFor({ state: "attached" });
  await field.fill("");
  await field.blur();
  await folded(page);
  await press(page, "Dictate");
  await page.getByRole("status", { name: "Recording" }).waitFor();
  await unfolded(page);
  await k.kill();
});

test.concurrent("on a phone the keyboard hidden by its own key lets go of the text, and a turned phone does not", async () => {
  const { k, page, field } = await open(PHONE);
  await field.focus();
  await keyboard(page, true);
  await page.waitForTimeout(200);
  expect(await focused(field)).toBe(true);
  await keyboard(page, false);
  await until("the text let go of", async () => !await focused(field));
  await page.setViewportSize({ width: 844, height: 390 });
  await field.focus();
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  expect(await focused(field)).toBe(true);
  await k.kill();
});

test.concurrent("on a phone the picker waits for the keyboard to go down, and keeps the box open till a tap lands outside", async () => {
  const { k, page, field } = await open(PHONE);
  const menu = page.getByRole("menu", { name: "Model and memory" });
  const picker = page.locator("form [aria-haspopup=menu]");
  await field.focus();
  await unfolded(page);
  await keyboard(page, true);
  await page.waitForTimeout(400);
  const pressed = await page.evaluate(() => performance.now());
  await picker.tap();
  expect(await focused(field)).toBe(false);
  await page.waitForTimeout(300);
  expect(await menu.count()).toBe(0);
  await keyboard(page, false);
  await menu.waitFor();
  expect(await page.evaluate(() => performance.now()) - pressed).toBeLessThan(2000);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  await unfolded(page);
  await page.touchscreen.tap(195, 300);
  await folded(page);

  await field.focus();
  await unfolded(page);
  await page.waitForTimeout(400);
  await picker.tap();
  await menu.waitFor();
  await k.kill();
});

test.concurrent("a press on a button of the box leaves the caret and the focus in the text", async () => {
  const { k, page, field } = await open(PHONE);
  await field.focus();
  await field.pressSequentially("one two");
  await caret(field, 3);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).tap();
  await chooser;
  expect([await focused(field), await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)]).toEqual([true, 3]);
  await k.kill();
});

test.concurrent("Enter is a new line on a phone, and sends on a wide screen, where Shift+Enter is one", async () => {
  const on_phone = await open(PHONE);
  await on_phone.field.focus();
  await on_phone.field.pressSequentially("one");
  await on_phone.page.keyboard.press("Enter");
  await on_phone.field.pressSequentially("two");
  expect([await on_phone.field.inputValue(), await on_phone.field.getAttribute("enterkeyhint")]).toEqual(["one\ntwo", "enter"]);
  await on_phone.k.kill();

  const { k, page, field } = await open(DESK);
  const t = tag();
  await field.focus();
  await field.pressSequentially(t);
  await page.keyboard.press("Shift+Enter");
  await field.pressSequentially("two");
  expect(await field.getAttribute("enterkeyhint")).toBe("send");
  await page.keyboard.press("Enter");
  expect(await sent(k, t)).toBe(t + "\ntwo");
  expect(await field.inputValue()).toBe("");
  await k.kill();
});

test.concurrent("Enter that ends a word an input method composes sends nothing", async () => {
  const { k, page, field } = await open(DESK);
  const chrome = await page.context().newCDPSession(page);
  await field.focus();
  await chrome.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  await chrome.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", windowsVirtualKeyCode: 229 });
  await chrome.send("Input.insertText", { text: "日本" });
  await chrome.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", windowsVirtualKeyCode: 13 });
  await page.waitForTimeout(300);
  expect(await field.inputValue()).toBe("日本");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s dictated words go into the text, the sound's level stands in the text's place meanwhile, and the text has the focus after", async (_, as) => {
  const { k, page, field } = await open(as);
  await page.route("**/api/act?*voice*", (route) => route.fulfill({ json: { text: "three herons" } }));
  await field.focus();
  await press(page, "Dictate");
  await page.getByRole("status", { name: "Recording" }).waitFor();
  expect([await page.locator("textarea:focus").count(), await field.isVisible()]).toEqual([0, false]);
  await page.waitForTimeout(300);
  await press(page, "Stop recording");
  await until("the words in the text", async () => await field.inputValue() === "three herons");
  expect(await focused(field)).toBe(true);
  await field.pressSequentially("!");
  expect(await field.inputValue()).toBe("three herons!");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s files pasted into the text and files dropped anywhere on the page go with the message", async (_, as) => {
  const { k, page, field } = await open(as);
  const t = tag();
  await field.focus();
  await field.pressSequentially(t);
  expect(await transfer(page, field, "paste", ["pasted.txt"])).toBe(true);
  expect(await transfer(page, null, "drop", ["dropped.txt"])).toBe(true);
  await page.getByText("dropped.txt").waitFor();
  await press(page, "Send");
  const text = await sent(k, t);
  expect(text).toMatch(/\[pasted\.txt\]\(\/media\/\S+\.txt\)/);
  expect(text).toMatch(/\[dropped\.txt\]\(\/media\/\S+\.txt\)/);
  await k.kill();
});

test.concurrent("a Send during an upload waits, says so, and goes once the file is up", async () => {
  const { k, page, field } = await open(PHONE);
  const held = await held_uploads(page);
  const t = tag();
  await field.fill(t);
  await attach(page, TEXT);
  await until("the upload going", () => held.length === 1);
  await press(page, "Send");
  await page.getByText("Sends once uploaded.").waitFor();
  expect(await field.inputValue()).toStartWith(t);
  expect((await chat(k)).filter((m) => m.kind === "user")).toEqual([]);
  await held[0]?.continue();
  expect(await sent(k, t)).toMatch(/\[plan\.txt\]\(\/media\/\S+\.txt\)$/);
  await until("the box empty", async () => await field.inputValue() === "");
  await k.kill();
});

test.concurrent("a Send the server refused puts the text back, and only into an empty box", async () => {
  const { k, page, field } = await open(DESK);
  let refuse = (): Promise<void> => Promise.resolve();
  await page.route("**/api/act?*say*", (route) => {
    refuse = () => route.fulfill({ json: { error: "Not now." } });
  });
  await field.fill("a thought");
  await press(page, "Send");
  await until("the box empty", async () => await field.inputValue() === "");
  await refuse();
  await page.getByText("Not now.").first().waitFor();
  expect(await field.inputValue()).toBe("a thought");
  refuse = () => Promise.resolve();
  await press(page, "Send");
  await field.fill("the next one");
  await refuse();
  await page.waitForTimeout(500);
  expect(await field.inputValue()).toBe("the next one");
  await k.kill();
});

test.concurrent("a long text scrolls in a box of at most 40% of the screen's height, the caret in view as it is typed", async () => {
  const { k, page, field } = await open(PHONE);
  await field.focus();
  await page.keyboard.insertText(Array.from({ length: 40 }, (_, i) => "Line " + i).join("\n"));
  await field.pressSequentially(" and on");
  expect(await high(page)).toBeLessThanOrEqual(844 * 0.4 + 60);
  expect(await high(page)).toBeGreaterThan(844 * 0.4);
  const below = await field.evaluate((el) => {
    let box: Element = el;
    while (box.scrollHeight <= box.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) {
      box = box.parentElement ?? document.body;
    }
    return box.scrollHeight - box.clientHeight - box.scrollTop;
  });
  expect(below).toBeLessThan(28);
  await k.kill();
});
