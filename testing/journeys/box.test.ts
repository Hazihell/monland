import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page, type Route } from "playwright-core";
import { sightings } from "../addons.ts";
import { box_text } from "../box.ts";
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
  return open_at(await Monland.up(), as);
}

async function open_at(k: Monland, as: BrowserContextOptions): Promise<Box> {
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
const shot = (name: string, color = "#06c") => ({ name, mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns='http://www.w3.org/2000/svg' width='600' height='900'><rect width='600' height='900' fill='#cde'/><rect width='600' height='300' fill='${color}'/></svg>`) });
const attach = (page: Page, ...files: Array<typeof TEXT>) => page.locator("form input[type=file]").setInputFiles(files);
const chip = (page: Page, name: string | RegExp) => page.locator("form").getByRole("button", { name, exact: true });
const up = (page: Page) => until("the files up", async () => await page.locator("form [aria-busy=true]").count() === 0 && await page.locator("form [aria-busy=false]").count() > 0);
const type = (field: Locator, text: string) => field.pressSequentially(text);
const keyboard = (page: Page, up: boolean) => page.setViewportSize({ width: 390, height: up ? 844 - KEYBOARD : 844 });

async function sent(k: Monland, starts: string): Promise<string> {
  return await until("the message sent", async () => (await chat(k)).find((m) => m.kind === "user" && m.text.startsWith(starts))?.text);
}

async function drawn(page: Page, field: Locator, ways: string[]): Promise<Buffer[]> {
  const shots: Buffer[] = [];
  for (const way of ways) {
    await page.evaluate((way) => {
      document.body.className = way;
    }, way);
    shots.push(await field.locator("..").screenshot());
  }
  return shots;
}

// from a page with none of the app's code, which would take it up at once
async function left_in_tab(k: Monland, page: Page, all: Record<string, string>): Promise<void> {
  await page.route("**/blank", (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await page.goto(k.url + "/blank");
  await page.evaluate((all) => Object.entries(all).forEach(([key, what]) => sessionStorage.setItem(key, what)), all);
}

async function held_uploads(page: Page): Promise<Route[]> {
  const held: Route[] = [];
  await page.route("**/api/media?*", (route) => void held.push(route));
  return held;
}

async function transfer(page: Page, on: string, kind: "paste" | "drop", files: string[], text = ""): Promise<boolean> {
  return await page.evaluate(({ on, kind, files, text }) => {
    const data = new DataTransfer();
    files.forEach((name) => data.items.add(new File(["x"], name, { type: name.endsWith(".png") ? "image/png" : "text/plain" })));
    text !== "" && data.setData("text/plain", text);
    const how = { bubbles: true, cancelable: true };
    return document.querySelector(on)?.dispatchEvent(kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, ...how }) : new DragEvent("drop", { dataTransfer: data, ...how })) === false;
  }, { on, kind, files, text });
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
  await until("the text let go", async () => !(await focused(field)));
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

// a long press and Firefox's click place the caret before the focus comes
test.concurrent("a press into a box out of use leaves the caret and the selection where it puts them", async () => {
  const { k, page, field } = await open(PHONE);
  await field.focus();
  await type(field, "one two three");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await field.evaluate((el: HTMLTextAreaElement) => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    el.setSelectionRange(4, 7);
    el.focus();
    return [el.selectionStart, el.selectionEnd];
  })).toEqual([4, 7]);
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

test.concurrent.each(SCREENS)("on %s dictated words go over what is selected, with a space where one is needed, the sound's level stands in the text's place meanwhile, and the text has the focus after", async (_, as) => {
  const { k, page, field } = await open(as);
  await page.route("**/api/act?*voice*", (route) => route.fulfill({ json: { text: "three herons" } }));
  await field.focus();
  await field.pressSequentially("I saw");
  await press(page, "Dictate");
  await page.getByRole("status", { name: "Recording" }).waitFor();
  expect([await page.locator("textarea:focus").count(), await field.isVisible()]).toEqual([0, false]);
  await page.waitForTimeout(300);
  await press(page, "Stop recording");
  await until("the words in the text", async () => await field.inputValue() === "I saw three herons");
  expect(await focused(field)).toBe(true);
  await field.pressSequentially("!");
  expect(await field.inputValue()).toBe("I saw three herons!");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s files pasted into the text and files dropped anywhere on the page go with the message", async (_, as) => {
  const { k, page, field } = await open(as);
  const t = tag();
  await field.focus();
  await field.pressSequentially(t);
  expect(await transfer(page, "form textarea", "paste", ["pasted.txt"])).toBe(true);
  expect(await transfer(page, "body", "drop", ["dropped.txt"])).toBe(true);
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
  await field.focus();
  await type(field, "a thought on ");
  await attach(page, TEXT);
  await up(page);
  await press(page, "Send");
  await until("the box empty", async () => await field.inputValue() === "");
  await refuse();
  await page.getByText("Not now.").first().waitFor();
  expect([await box_text(field), await chip(page, "plan.txt").count()]).toEqual(["a thought on ◆ ", 1]);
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

const IS_UP = String.raw`/media/[a-z0-9-]+/[0-9a-f]{16}`;

test.concurrent.each(SCREENS)("on %s a file goes in where the cursor is, what was typed stays as it was, and the message has each thing's link at its place", async (_, as) => {
  const { k, page, field } = await open(as);
  const t = tag();
  await field.focus();
  await type(field, t + " cut off here and gone here, see");
  await caret(field, t.length + 13);
  await attach(page, shot("one.svg"));
  expect(await box_text(field)).toBe(t + " cut off here ◆ and gone here, see");
  await type(field, "too");
  await caret(field, t.length + 33);
  await attach(page, shot("two.svg", "#c60"));
  await caret(field, (await field.inputValue()).length);
  await attach(page, TEXT);
  await type(field, "now");
  expect(await box_text(field)).toBe(t + " cut off here ◆too and gone here ◆, see ◆ now");
  await up(page);
  await press(page, "Send");
  expect(await sent(k, t)).toMatch(new RegExp(`^${t} cut off here !\\[one\\.svg\\]\\(${IS_UP}\\.svg\\)too and gone here !\\[two\\.svg\\]\\(${IS_UP}\\.svg\\), see \\[plan\\.txt\\]\\(${IS_UP}\\.txt\\) now$`));
  expect(await box_text(field)).toBe("");
  await k.kill();
});

test.concurrent("the cursor steps over a chip in one move, Backspace takes it whole, and undo brings it back as it was", async () => {
  const { k, page, field } = await open(DESK);
  const at = () => field.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
  await field.focus();
  await type(field, "see  here");
  await caret(field, 4);
  await attach(page, shot("one.svg"));
  await up(page);
  await page.keyboard.press("ArrowLeft");
  expect(await at()).toBe(4);
  await page.keyboard.press("ArrowRight");
  expect(await at()).toBe(6);
  await page.keyboard.press("Backspace");
  expect([await box_text(field), await chip(page, "Open one.svg").count()]).toEqual(["see  here", 0]);
  await page.keyboard.press("Control+z");
  expect([await box_text(field), await chip(page, "Open one.svg").getAttribute("aria-busy")]).toEqual(["see ◆ here", "false"]);
  await page.keyboard.press("Control+Shift+z");
  expect(await box_text(field)).toBe("see  here");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect(await box_text(field)).toBe("see  here");
  await k.kill();
});

test("copy, cut and paste keep chips, also into another mon's box, and give another app the text with each thing's name and link", async () => {
  const { k, page, field } = await open(DESK);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  await field.focus();
  await type(field, "see ");
  await attach(page, shot("one.svg"), { ...TEXT, name: " plan.txt" });
  await up(page);
  await type(field, "here");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  expect(await clip()).toMatch(new RegExp(`^see !\\[one\\.svg\\]\\(${IS_UP}\\.svg\\) \\[plan\\.txt\\]\\(${IS_UP}\\.txt\\) here$`));
  await page.keyboard.press("Control+x");
  expect(await box_text(field)).toBe("");
  await page.keyboard.press("Control+z");
  expect(await box_text(field)).toBe("see ◆ ◆ here");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+v");
  expect([await box_text(field), await chip(page, "plan.txt").count()]).toEqual(["see ◆ ◆ heresee ◆ ◆ here", 2]);

  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  await page.goto(k.url + "/");
  await page.getByRole("link", { name: /^Heron(?!'s settings)/ }).click();
  const heron = page.getByRole("textbox", { name: "Message Heron" });
  await heron.focus();
  await page.keyboard.press("Control+v");
  expect([await box_text(heron), await chip(page, "Open one.svg").count()]).toEqual(["see ◆ ◆ here", 1]);
  await page.evaluate((text) => navigator.clipboard.writeText(text), `[@Heron](/m/heron) said "[this](https://example.com/a)"`);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+v");
  expect([await box_text(heron), await chip(page, "Heron").count()]).toEqual([`◆ said "[this](https://example.com/a)"`, 1]);
  await k.kill();
});

test("a chip cut while its file goes up and put elsewhere in the text still gets the file", async () => {
  const { k, page, field } = await open(DESK);
  const held = await held_uploads(page);
  const t = tag();
  await field.focus();
  await type(field, t + " ");
  await attach(page, TEXT);
  await until("the upload going", () => held.length === 1);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+x");
  await type(field, "in ");
  await page.keyboard.press("Control+v");
  await until("it going again", () => held.length === 2);
  await held[1]?.continue();
  await up(page);
  await press(page, "Send");
  expect(await sent(k, t)).toMatch(/ in \[plan\.txt\]\(\/media\/\S+\.txt\)$/);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a tap on a picture opens it, back closes only that with the draft and the cursor kept, and a tap on any other chip selects it for Backspace", async (_, as) => {
  const { k, page, field } = await open(as);
  await field.focus();
  await type(field, "cut off  here");
  await caret(field, 8);
  await attach(page, shot("one.svg"));
  await caret(field, 0);
  await attach(page, TEXT);
  await up(page);
  await caret(field, 6);
  const url = page.url();
  await chip(page, "Open one.svg").click();
  await page.getByRole("dialog", { name: "one.svg" }).waitFor();
  await page.goBack();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  expect([page.url(), await box_text(field), await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)]).toEqual([url, "◆ cut off ◆ here", 6]);
  await until("the focus back in the text", () => focused(field));

  const file = chip(page, "plan.txt");
  const ring = () => file.evaluate((el) => getComputedStyle(el).boxShadow.includes("0px 0px 0px 2px"));
  expect(await ring()).toBe(false);
  await file.click();
  await until("a ring on it", ring);
  await page.keyboard.press("Backspace");
  expect(await box_text(field)).toBe(" cut off ◆ here");
  await k.kill();
});

test.concurrent("a file is a chip at once with a line that fills, typing goes on meanwhile, and a Send pressed too early goes with every letter typed since", async () => {
  const { k, page, field } = await open(PHONE);
  const held = await held_uploads(page);
  const t = tag();
  await field.focus();
  await type(field, t + " look ");
  await attach(page, shot("one.svg"));
  expect(await box_text(field)).toBe(t + " look ◆ ");
  expect(await chip(page, "Open one.svg").locator("[data-part]").boundingBox()).toMatchObject({ height: 3 });
  await until("the upload going", () => held.length === 1);
  await type(field, "it is off");
  await page.getByRole("button", { name: "Send" }).tap();
  await page.getByText("Sends once uploaded.").waitFor();
  await field.focus();
  await type(field, " by a mile");
  await held[0]?.continue();
  expect(await sent(k, t)).toMatch(new RegExp(`^${t} look !\\[one\\.svg\\]\\(${IS_UP}\\.svg\\) it is off by a mile$`));
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s an upload that failed is red and holds the message, a tap tries it again, and Backspace removes one", async (_, as) => {
  const { k, page, field } = await open(as);
  const t = tag();
  let fails = 2;
  await page.route("**/api/media?*", (route) => (fails-- > 0 ? route.abort() : route.continue()));
  const red = (name: string) => chip(page, name).evaluate((el) => {
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { className: "text-bad" }));
    const [bad, color] = [getComputedStyle(probe).color, getComputedStyle(el).color];
    probe.remove();
    return color === bad;
  });
  await field.focus();
  await type(field, t + " ");
  await attach(page, shot("one.svg"));
  await chip(page, "Try one.svg again").waitFor();
  await attach(page, TEXT);
  await chip(page, "Try plan.txt again").waitFor();
  expect([await red("Try one.svg again"), await red("Try plan.txt again")]).toEqual([true, true]);
  await press(page, "Send");
  await page.getByText("A file didn't upload: retry it or remove it.").waitFor();
  expect([await box_text(field), (await chat(k)).some((m) => m.text.includes(t))]).toEqual([t + " ◆ ◆ ", false]);
  await chip(page, "Try one.svg again").click();
  await chip(page, "Open one.svg").waitFor();
  await until("it up", async () => await chip(page, "Open one.svg").getAttribute("aria-busy") === "false");
  expect(await red("Open one.svg")).toBe(false);
  await field.focus();
  await caret(field, (await field.inputValue()).length);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await press(page, "Send");
  expect(await sent(k, t)).toMatch(new RegExp(`^${t} !\\[one\\.svg\\]\\(${IS_UP}\\.svg\\)$`));
  await k.kill();
});

test.concurrent("removing an upload that runs stops it, and undo starts it again", async () => {
  const { k, page, field } = await open(DESK);
  const held = await held_uploads(page);
  const stopped = page.waitForEvent("requestfailed", (r) => r.url().includes("/api/media"));
  await field.focus();
  await attach(page, TEXT);
  await until("the upload going", () => held.length === 1);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await stopped;
  await page.keyboard.press("Control+z");
  await until("it going again", () => held.length === 2);
  await held[1]?.continue();
  await up(page);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s text and pictures pasted together are both kept, the pictures after the text", async (_, as) => {
  const { k, page, field } = await open(as);
  await field.focus();
  await type(field, "from the mail: ");
  expect(await transfer(page, "form textarea", "paste", ["one.png", "two.png"], "the total is off")).toBe(true);
  expect(await box_text(field)).toBe("from the mail: the total is off ◆ ◆ ");
  await until("both up", async () => await page.locator("form [aria-busy=false]").filter({ has: page.getByRole("img") }).count() === 2);
  await k.kill();
});

test.concurrent("ten pictures take two lines of a phone, in the order they were added, each 40 by 24 px with no name on it, in lines as high as those with none", async () => {
  const { k, page, field } = await open(PHONE);
  await field.focus();
  await type(field, "All of these are from the small phone:");
  const line = (await field.boundingBox())?.height ?? 0;
  await page.keyboard.press("Enter");
  const names = Array.from({ length: 10 }, (_, i) => "shot-" + i + ".svg");
  await attach(page, ...names.map((name) => shot(name)));
  await up(page);
  const all = chip(page, /^Open shot/);
  expect(await all.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual(names.map((name) => "Open " + name));
  expect(await all.allInnerTexts()).toEqual(names.map(() => ""));
  const at = await all.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map(({ width, height, top }) => ({ width, height, top })));
  expect([...new Set(at.map(({ width, height }) => width + " x " + height))]).toEqual(["40 x 24"]);
  const tops = [...new Set(at.map(({ top }) => top))];
  expect([tops.length, tops[1] - tops[0]]).toEqual([2, 28]);
  expect((await field.boundingBox())?.height).toBe(line + 56);
  await k.kill();
});

test.concurrent("a draft keeps its text, chips and finished uploads through a reload, another mon's chat and a closed app", async () => {
  const { k, page, field } = await open(PHONE);
  const t = tag();
  await field.focus();
  await type(field, t + " cut off ");
  await attach(page, shot("one.svg"));
  await up(page);
  await type(field, "here");
  const whole = async (at: Page) => {
    const box = at.getByRole("textbox", { name: "Message Monland" });
    await until("the draft whole", async () => await box_text(box) === t + " cut off ◆ here");
    await until("its picture", () => at.locator("form").getByRole("img", { name: "one.svg" }).evaluate((img: HTMLImageElement) => img.naturalWidth > 0));
  };
  await page.reload();
  await whole(page);
  await page.goto(k.url + "/");
  await page.getByRole("link", { name: /^Monland(?!'s settings)/ }).click();
  await whole(page);
  const later = await page.context().newPage();
  await page.close();
  await later.goto(k.url + "/m/" + k.mon);
  await whole(later);
  await later.getByRole("button", { name: "Send" }).tap();
  expect(await sent(k, t)).toMatch(new RegExp(`^${t} cut off !\\[one\\.svg\\]\\(${IS_UP}\\.svg\\) here$`));
  await until("the draft gone", () => later.evaluate(() => Object.keys(localStorage).every((key) => !/^monland\.(draft|chips)\./.test(key))));
  await k.kill();
});

test.concurrent("a draft a version before kept in its tab opens with the things that stood over it, and stands when another tab has one too", async () => {
  const { k, page, field } = await open(DESK);
  await left_in_tab(k, page, {
    ["monland.draft." + k.mon]: "half a thought",
    ["monland.refs." + k.mon]: JSON.stringify([{ to: "/m/" + k.mon + "/todo#1", label: "the pond", name: "Todo 1" }]),
  });
  await page.goto(k.url + "/m/" + k.mon);
  await until("the old draft", async () => await box_text(field) === "half a thought ◆ ");
  await chip(page, "Todo 1: the pond").waitFor();
  await page.evaluate((mon) => localStorage.setItem("monland.draft." + mon, "of another tab"), k.mon);
  await page.reload();
  await until("the tab's own", async () => await box_text(field) === "half a thought ◆ ");
  await k.kill();
});

test.concurrent("two windows with one chat each keep their own text through a reload, whatever the other sends or writes", async () => {
  const { k, page, field } = await open(DESK);
  await field.focus();
  await type(field, "a long thought ");
  await attach(page, shot("one.svg"));
  await up(page);
  const whole = () => until("the first window's text", async () => await box_text(field) === "a long thought ◆ ");
  const other = await page.context().newPage();
  await other.goto(k.url + "/m/" + k.mon);
  const box = other.getByRole("textbox", { name: "Message Monland" });
  await until("the last change, in a new window", async () => await box_text(box) === "a long thought ◆ ");
  const t = tag();
  await box.fill(t);
  await box.press("Enter");
  await sent(k, t);
  await page.reload();
  await whole();
  await chip(page, "Open one.svg").waitFor();
  await box.fill("something else");
  await page.reload();
  await whole();
  await other.reload();
  await until("the other window's text", async () => await box_text(box) === "something else");
  await k.kill();
});

// the user's own window and a way to open more, for the chats of two mons
async function open_two() {
  const { k, page, field } = await open(DESK);
  const heron = ((await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." })).json as { mon: { id: string } }).mon.id;
  const window_of = async (mon: string, name: string) => {
    const at = await page.context().newPage();
    await at.goto(k.url + "/m/" + mon);
    await at.locator("form [aria-haspopup=menu]").waitFor({ state: "attached" });
    return { at, box: at.getByRole("textbox", { name: "Message " + name }) };
  };
  const shows = async (name: string) => {
    await page.getByRole("link", { name: new RegExp("^" + name + "(?!'s settings)") }).click();
    await page.getByRole("textbox", { name: "Message " + name }).waitFor();
  };
  return { k, page, field, heron, window_of, shows };
}

test.concurrent("a chat a window doesn't show has there what another window wrote to it or sent", async () => {
  const { k, page, heron, window_of, shows } = await open_two();
  const box = page.getByRole("textbox", { name: "Message Heron" });
  const first = await window_of(heron, "Heron");
  await type(first.box, "three of them");
  await first.at.close();
  await shows("Heron");
  await until("what the other window wrote", async () => await box.inputValue() === "three of them");
  await shows("Monland");
  const second = await window_of(heron, "Heron");
  await second.box.press("End");
  await type(second.box, ", by the pond");
  await shows("Heron");
  await until("what it wrote since", async () => await box.inputValue() === "three of them, by the pond");
  await shows("Monland");
  await second.box.press("Enter");
  await until("it sent", async () => await second.box.inputValue() === "");
  await shows("Heron");
  await until("the box empty", async () => await box.inputValue() === "");
  await k.kill();
});

test.concurrent("a text in a chat left loses nothing to a window that never saw it, and that one's Send", async () => {
  const { k, page, heron, window_of, shows } = await open_two();
  const second = await window_of(heron, "Heron");
  const box = page.getByRole("textbox", { name: "Message Heron" });
  await shows("Heron");
  await type(box, "a long thought not sent");
  await second.box.focus();
  await shows("Monland");
  await type(second.box, "ok");
  await second.box.press("Enter");
  await until("the other text sent", async () => await second.box.inputValue() === "");
  await shows("Heron");
  expect(await box.inputValue()).toBe("a long thought not sent");
  await page.reload();
  await until("the text it never saw kept", async () => await box.inputValue() === "a long thought not sent");
  await k.kill();
});

test.concurrent("a file that is up in a chat left goes into what another window wrote there meanwhile", async () => {
  const { k, page, field, window_of, shows } = await open_two();
  const held = await held_uploads(page);
  await field.focus();
  await type(field, "see ");
  await attach(page, TEXT);
  await until("the upload going", () => held.length === 1);
  await shows("Heron");
  const other = await window_of(k.mon, "Monland");
  await other.box.press("End");
  await type(other.box, "and more");
  await other.at.close();
  await held[0].continue();
  await until("the file in the longer text", async () => (await page.evaluate((mon) => localStorage.getItem("monland.chips." + mon), k.mon))?.includes("/media/") === true);
  await shows("Monland");
  expect(await box_text(field)).toBe("see ◆ and more");
  await k.kill();
});

test.concurrent("a sent text stays in the window that has it on screen, and comes back in no other", async () => {
  const { k, field, window_of } = await open_two();
  const t = tag();
  await type(field, t);
  const other = await window_of(k.mon, "Monland");
  await field.press("Enter");
  await sent(k, t);
  await other.at.reload();
  await until("its own text", async () => await other.box.inputValue() === t);
  await other.at.close();
  expect(await (await window_of(k.mon, "Monland")).box.inputValue()).toBe("");
  await k.kill();
});

test.concurrent("a window opened again with its own text takes nothing from what another left in that chat", async () => {
  const { k, field, window_of, shows } = await open_two();
  const other = await window_of(k.mon, "Monland");
  await type(other.box, "a long thought");
  await type(field, "another note");
  await other.at.reload();
  await until("its own text", async () => await other.box.inputValue() === "a long thought");
  await shows("Heron");
  await other.box.press("End");
  await type(other.box, "!");
  await shows("Monland");
  expect(await field.inputValue()).toBe("another note");
  await k.kill();
});

test.concurrent("a file that goes up slowly in a chat left cuts nothing off what another window writes there", async () => {
  const { k, page, field, window_of, shows } = await open_two();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 1_000_000 });
  await type(field, "see ");
  await attach(page, { ...TEXT, buffer: Buffer.alloc(12_000_000, "x") });
  await shows("Heron");
  const other = await window_of(k.mon, "Monland");
  const words = "the herons came back to the pond at dawn and stood there while the fog went away over the fields";
  await other.box.press("End");
  await other.box.pressSequentially(words, { delay: 40 });
  await other.at.close();
  await shows("Monland");
  expect(await box_text(field)).toBe("see ◆ " + words);
  await k.kill();
});

test.concurrent("a Send that waits for a file another window took out doesn't send what is written there since", async () => {
  const { k, page, field, window_of, shows } = await open_two();
  const held = await held_uploads(page);
  await type(field, "see this ");
  await attach(page, TEXT);
  await field.press("Enter");
  await page.getByText("Sends once uploaded.").waitFor();
  await shows("Heron");
  const other = await window_of(k.mon, "Monland");
  await other.box.press("End");
  await other.box.press("Backspace");
  await other.box.press("Backspace");
  await type(other.box, "wait, I was");
  await attach(page, TEXT);
  await until("the next upload", () => held.length === 2);
  await held[1].continue();
  await up(page);
  await page.waitForTimeout(500);
  expect((await chat(k)).filter((m) => m.kind === "user")).toEqual([]);
  await shows("Monland");
  expect(await field.inputValue()).toBe("see this wait, I was");
  await k.kill();
});

test.concurrent("an upload goes on while another mon's chat is open, and a Send that waits for it goes to the mon it was written to", async () => {
  const { k, page, field } = await open(PHONE);
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const held = await held_uploads(page);
  const t = tag();
  await field.focus();
  await type(field, t + " ");
  await attach(page, TEXT);
  await until("the upload going", () => held.length === 1);
  await page.getByRole("button", { name: "Send" }).tap();
  await page.getByText("Sends once uploaded.").waitFor();
  await page.getByRole("button", { name: "Back to your mons" }).tap();
  await page.getByRole("link", { name: /^Heron(?!'s settings)/ }).tap();
  await page.getByRole("textbox", { name: "Message Heron" }).waitFor({ state: "attached" });
  await held[0]?.continue();
  expect(await sent(k, t)).toMatch(/\[plan\.txt\]\(\/media\/\S+\.txt\)$/);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s an upload a reload cut comes back as failed, and a tap asks for the file again", async (_, as) => {
  const { k, page, field } = await open(as);
  const held = await held_uploads(page);
  await field.focus();
  await type(field, "see  here");
  await caret(field, 4);
  await attach(page, shot("one.svg"));
  await until("the upload going", () => held.length === 1);
  await page.reload();
  const chooser = page.waitForEvent("filechooser");
  await chip(page, "Try one.svg again").click();
  await (await chooser).setFiles([TEXT]);
  await until("the file chosen again going", () => held.length === 2);
  await held[1]?.continue();
  await up(page);
  expect([await box_text(field), await chip(page, "plan.txt").count(), await chip(page, "Try one.svg again").count()]).toEqual(["see ◆ here", 1, 0]);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s Add to chat puts the item where the cursor was in the draft, and the words that come with it after what is typed", async (_, as) => {
  const { k, page, field } = await open(as);
  expect(await k.api("POST", "/api/addons", { url: sightings() })).toMatchObject({ status: 200 });
  await k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name: "mine", input: { bird: "heron" } });
  const draft_with_item = async () => {
    await page.goto(k.url + "/m/" + k.mon + "/sightings/1");
    await page.getByRole("button", { name: "Ask about it" }).click();
    await chip(page, /^Sighting 1/).first().waitFor();
  };
  await draft_with_item();
  expect(await box_text(field)).toBe("◆ What did it eat?");
  await field.fill("see  here");
  await caret(field, 4);
  await page.waitForTimeout(100);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.evaluate((to) => {
    history.pushState({}, "", to);
    dispatchEvent(new PopStateEvent("popstate"));
  }, "/m/" + k.mon + "/sightings/1");
  await page.getByRole("button", { name: "Ask about it" }).click();
  await chip(page, /^Sighting 1/).first().waitFor();
  expect(await box_text(field)).toBe("see ◆ here\nWhat did it eat?");
  await field.fill("I asked: What did it eat? Nobody knew");
  await draft_with_item();
  expect(await box_text(field)).toBe("I asked: What did it eat? Nobody knew ◆ \nWhat did it eat?");
  await k.kill();
});

test.concurrent("words composed and corrected as a phone's keyboard does it stay whole beside a chip and around one put in the middle of a word", async () => {
  const { k, page, field } = await open(PHONE);
  const chrome = await page.context().newCDPSession(page);
  const compose = (text: string, over: { replacementStart?: number; replacementEnd?: number } = {}) => chrome.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length, ...over });
  const commit = (text: string) => chrome.send("Input.insertText", { text });
  await field.focus();
  for (const part of ["h", "he", "hel", "helo"]) {
    await compose(part);
  }
  await commit("helo ");
  await attach(page, shot("one.svg"));
  for (const part of ["p", "po", "pod", "pode", "você"]) {
    await compose(part);
  }
  expect(await box_text(field)).toBe("helo ◆ você");
  await commit("você");
  await compose("hello", { replacementStart: 0, replacementEnd: 4 });
  await commit("hello");
  expect(await box_text(field)).toBe("hello ◆ você");
  await caret(field, 2);
  await compose("y");
  await attach(page, TEXT);
  expect(await box_text(field)).toBe("hey ◆ llo ◆ você");
  await up(page);
  await compose("a");
  await commit("ab");
  expect(await box_text(field)).toBe("hey ◆ abllo ◆ você");
  await k.kill();
});

test.concurrent("a / command nobody knows is refused, and stays in the box", async () => {
  const { k, page, field } = await open(DESK);
  await field.fill("/nope do it");
  await press(page, "Send");
  await page.getByText(/is no command or skill/).first().waitFor();
  expect(await field.inputValue()).toBe("/nope do it");
  await k.kill();
});

test("the text a chip is drawn in wraps and stands exactly as the field's own, whatever the text, the width and the zoom", async () => {
  const k = await Monland.up();
  const texts = [
    "![a.png](/media/a/0123456789abcdef.png) the screenshot https://example.com/very/long/path/without/any/spaces/at/all/abcdefghijklmnopqrstuvwxyz [@Item](/m/x1), voc\u00ea a\u00e7\u00e3o 12,5% \u2014 \u201cyes\u201d (no) \u65e5\u672c\u8a9e\u30c6\u30ad\u30b9\u30c8 [@Quite a long name that is cut](/m/x2)",
    "fi ffl i.e. \t ![a.png](/media/a/0123456789abcdef.png)![b.png](/media/a/0123456789abcdef.png) \u{1f469}\u200d\u{1f469}\u200d\u{1f467} wrapping supercalifragilisticexpialidocious\n\n    x [@Item](/m/x1) \n",
  ];
  for (const [width, zoom] of [[320, 1], [390, 1.25], [1440, 1]]) {
    const { page, field } = await open_at(k, { viewport: { width, height: 900 }, deviceScaleFactor: 2 });
    await page.addStyleTag({ content: `body { zoom: ${zoom} } form * { background: none !important; box-shadow: none !important; caret-color: transparent !important; transition: none !important } form button { visibility: hidden } .under textarea, .over textarea + div, .moved textarea + div { color: #000 !important } .over textarea, .moved textarea { color: transparent !important } .moved textarea + div { translate: 0.5px }` });
    for (const text of texts) {
      await field.focus();
      await page.keyboard.press("Control+a");
      await field.evaluate((el, text) => {
        const data = new DataTransfer();
        data.setData("text/plain", text);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
      const [under, over, moved] = await drawn(page, field, ["under", "over", "moved"]);
      expect({ width, text, same: under.equals(over), seen: under.equals(moved) }).toEqual({ width, text, same: true, seen: false });
    }
  }
  await k.kill();
});

const stored = (page: Page) => page.evaluate(() => [...new Set([localStorage, sessionStorage].flatMap((s) => Object.keys(s)))].filter((key) => /^monland\.(draft|chips|refs)\./.test(key)));

async function signs_out(page: Page): Promise<void> {
  await page.evaluate(() => {
    history.pushState({}, "", "/settings");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
}

async function signs_in(k: Monland, page: Page): Promise<void> {
  await k.login();
  await page.context().addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
}

test.concurrent.each(SCREENS)("on %s signing out deletes every draft of the browser, one another tab holds and one with a file on its way too, and none comes back", async (_, as) => {
  const { k, page, field } = await open(as);
  const heron = ((await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." })).json as { mon: { id: string } }).mon.id;
  await field.focus();
  await type(field, "half a thought ");
  await attach(page, shot("one.svg"));
  await up(page);
  await page.evaluate((heron) => sessionStorage.setItem("monland.refs." + heron, JSON.stringify([{ id: 1, label: "the pond" }])), heron);
  const other = await page.context().newPage();
  await other.goto(k.url + "/m/" + heron);
  const box = other.getByRole("textbox", { name: "Message Heron" });
  await box.waitFor({ state: "attached" });
  const held = await held_uploads(other);
  await box.focus();
  await type(box, "another ");
  await attach(other, TEXT);
  await until("the upload going", () => held.length === 1);
  const all = ["monland.chips." + heron, "monland.chips." + k.mon, "monland.draft." + heron, "monland.draft." + k.mon, "monland.refs." + heron].toSorted().join();
  await until("every draft kept", async () => (await stored(page)).toSorted().join() === all);
  await page.evaluate(() => localStorage.setItem("monland.sightings.words.1", "an addon's own"));
  const stopped = other.waitForEvent("requestfailed", (r) => r.url().includes("/api/media"));

  await signs_out(page);
  await page.waitForURL(/\/auth\b/);
  await stopped;
  await other.waitForURL(/\/auth\b/);
  expect([await stored(page), await stored(other), await page.evaluate(() => localStorage.getItem("monland.sightings.words.1"))]).toEqual([[], [], null]);
  await signs_in(k, page);
  for (const [at, mon, name] of [[page, k.mon, "Monland"], [other, heron, "Heron"], [page, heron, "Heron"]] as const) {
    await at.goto(k.url + "/m/" + mon);
    await at.locator("form [aria-haspopup=menu]").waitFor({ state: "attached" });
    expect(await at.getByRole("textbox", { name: "Message " + name }).inputValue()).toBe("");
  }
  expect([await stored(page), await stored(other)]).toEqual([[], []]);
  await k.kill();
});

test.concurrent.each([["comes after the page's link has ended", 7000], ["never comes", null]])("a sign-out whose answer %s deletes the draft too", async (_, late) => {
  const { k, page, field } = await open(DESK);
  await field.focus();
  await type(field, "half a thought");
  await page.route("**/api/logout", async (route) => {
    const response = await route.fetch();
    await (late === null ? route.abort() : Bun.sleep(late).then(() => route.fulfill({ response })));
  });
  await signs_out(page);
  await page.waitForURL(/\/auth\b/);
  await signs_in(k, page);
  await page.goto(k.url + "/m/" + k.mon);
  await field.waitFor();
  expect([await field.inputValue(), await stored(page)]).toEqual(["", []]);
  await k.kill();
});

test.concurrent("a draft of a tab that was asleep during a sign-out doesn't come back with it", async () => {
  const { k, page, field } = await open(DESK);
  await field.focus();
  await type(field, "half a thought");
  const asleep = await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage).map(([key, what]) => [key, String(what)])));
  await signs_out(page);
  await page.waitForURL(/\/auth\b/);
  await signs_in(k, page);
  const woken = await page.context().newPage();
  await left_in_tab(k, woken, asleep);
  await woken.goto(k.url + "/m/" + k.mon);
  const box = woken.getByRole("textbox", { name: "Message Monland" });
  await box.waitFor();
  expect([await box.inputValue(), await stored(woken)]).toEqual(["", []]);
  await box.fill("a new one");
  await woken.reload();
  await until("what is typed after it kept", async () => await box.inputValue() === "a new one");
  await k.kill();
});

test.concurrent("a draft stays when a sign-out doesn't go through, and when the session ends by itself", async () => {
  const { k, page, field } = await open(DESK);
  await field.focus();
  await type(field, "half a thought ");
  await attach(page, TEXT);
  await up(page);
  const whole = async () => {
    await page.goto(k.url + "/m/" + k.mon);
    await until("the draft", async () => await box_text(field) === "half a thought ◆ ");
    await chip(page, "plan.txt").waitFor();
  };
  await page.route("**/api/logout", (route) => route.abort());
  await signs_out(page);
  await page.getByText("Can't reach the server.").waitFor();
  await whole();

  await page.context().clearCookies();
  await page.reload();
  await page.waitForURL(/\/auth\b/);
  await signs_in(k, page);
  await whole();
  await k.kill();
});

test.concurrent("words dictated before the user opens another mon's chat go into the draft of the chat they were said in", async () => {
  const { k, page, field } = await open(PHONE);
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  let answer = (): Promise<void> => Promise.resolve();
  const heard = page.waitForRequest(/voice/);
  await page.route("**/api/act?*voice*", (route) => {
    answer = () => route.fulfill({ json: { text: "three herons" } });
  });
  await field.focus();
  await type(field, "I saw");
  await press(page, "Dictate");
  await page.getByRole("status", { name: "Recording" }).waitFor();
  await page.waitForTimeout(300);
  await press(page, "Stop recording");
  await heard;
  await page.getByRole("button", { name: "Back to your mons" }).tap();
  await page.getByRole("link", { name: /^Heron(?!'s settings)/ }).tap();
  const heron = page.getByRole("textbox", { name: "Message Heron" });
  await heron.waitFor({ state: "attached" });
  await answer();
  await until("the words kept", () => page.evaluate((mon) => localStorage.getItem("monland.draft." + mon)?.endsWith("herons") === true, k.mon));
  expect(await heron.inputValue()).toBe("");
  await page.goBack();
  await page.getByRole("link", { name: /^Monland(?!'s settings)/ }).tap();
  await until("the words in the draft", async () => await field.inputValue() === "I saw three herons");
  await k.kill();
});
