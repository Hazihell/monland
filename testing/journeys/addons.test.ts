import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page, type Route } from "playwright-core";
import type { MonId } from "../../lib/ids.ts";
import type { Card, FromAddon } from "../../protocol/addon.ts";
import { commit, example, kept, pids } from "../addons.ts";
import { click_after, double_press_lasts, drawn_late, intro_stays, message_stays, press_once_gone, rests, type Spot } from "../press.ts";
import { chat, fake, Monland, ROOT, said, tag, until } from "../rig.ts";
import { off_end, path_of } from "../scroll.ts";
import { feature } from "../spec.ts";
import { mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 412, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 900 } };

async function open(k: Monland, at: string, as = PHONE): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

async function installed(k: Monland, id: string, set: object = {}): Promise<string> {
  const dir = example(id);
  await k.api("POST", "/api/addons", { url: dir });
  await until("its process up", () => pids(k.dir, id).length === 1);
  await k.api("POST", "/api/addons/" + id + "/settings", { set });
  return dir;
}

async function says(k: Monland, id: string, line: FromAddon, waits = true): Promise<void> {
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [[id + "__say", { line: JSON.stringify(line), waits }]] });
  await k.tell(t + ": go");
  // one more message before the model is asked would take this one's place
  await until("the model asked", async () => (await fake.seen(t + ": go")).length > 0);
}

async function shows(k: Monland, id: string, card: Partial<Card> & Pick<Card, "blocks">): Promise<void> {
  await says(k, id, { $: "card", id: "r", mon: k.mon as MonId, card: { key: "c", title: "Card of " + id, waits: false, folded: false, ...card } });
}

function did(k: Monland, id: string): unknown[] {
  return kept(k.dir, id, "did").split("\n").filter(Boolean).map((line): unknown => JSON.parse(line));
}

// Playwright scrolls before it tries a refused tap again
async function works_and_stands_still(button: Locator): Promise<void> {
  await until("it works and stands still", async () => {
    const was = await button.boundingBox();
    await Bun.sleep(100);
    return await button.isEnabled() && Bun.deepEquals(await button.boundingBox(), was);
  }, 5000);
}

async function press(button: Locator): Promise<void> {
  await works_and_stands_still(button);
  await button.tap();
}

async function cut_off(box: Locator): Promise<boolean> {
  return await box.evaluate((el) => {
    const { left, right } = el.getBoundingClientRect();
    return [...el.querySelectorAll("*")].some((x) => x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > right || x.getBoundingClientRect().left < left);
  });
}

test.concurrent("a tool that asks shows its question in the chat, saying which addon, what for and with what, and does it on a yes given there or in the waiting list, not on a no", async () => {
  const k = await Monland.up();
  await installed(k, "mail");
  const [no, yes] = [tag(), tag()];
  const text = "Dear heron,\n\n" + "longword".repeat(40);
  await fake.next(no + ": go", { what: "tool", calls: [["mail__post", { text }]] });
  await fake.next("The user said no.", { what: "reply", text: no + " not sent" });
  const page = await open(k, "/m/" + k.mon);
  await k.tell(no + ": go");
  const asked = page.getByRole("group", { name: "Let Example run post?" });
  await asked.getByText("Sends something").waitFor();
  expect(await asked.getByText("mail", { exact: true }).count()).toBe(1);
  expect(await asked.getByRole("definition").allTextContents()).toEqual([text]);
  expect(await asked.getByRole("button").allTextContents()).toEqual(["No", "Yes"]);
  expect(await cut_off(asked)).toBe(false);
  await page.getByRole("button", { name: "Monland, Needs you" }).waitFor();
  await press(asked.getByRole("button", { name: "No" }));
  await page.getByText(no + " not sent").waitFor();
  await asked.waitFor({ state: "detached" });
  expect(kept(k.dir, "mail", "posted")).toBe("");

  await fake.next(yes + ": go", { what: "tool", calls: [["mail__post", { text: yes }]] });
  await k.tell(yes + ": go");
  await press(page.getByRole("link", { name: "1 waiting on you" }));
  await page.getByRole("button", { name: "Needs you 1", pressed: true }).waitFor();
  await asked.waitFor();
  await page.goto(k.url + "/");
  await page.getByRole("link", { name: /^Monland .*1 waiting on you/ }).waitFor();
  await press(page.getByRole("link", { name: /^Waiting on you\s*1$/ }));
  await press(asked.getByRole("button", { name: "Yes" }));
  await until("it posted", () => kept(k.dir, "mail", "posted") === yes + "\n");
  await k.kill();
});

test.concurrent("a double click answers one question, which keeps its place over the one of another mon, and a question in an empty chat takes the place of what its mon is for", async () => {
  const k = await Monland.up();
  await installed(k, "twin");
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const other = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; name: string }> }).mons.find((m) => m.name === "Heron")?.id ?? "";
  const page = await open(k, "/m/" + other, DESK);
  await page.locator("[data-about]").waitFor();
  const ask = (mon: string, id: string, text: string): FromAddon => ({ $: "ask", id, mon: mon as MonId, for: "send", text, scope: id });
  await says(k, "twin", ask(other, "b", "Second?"), false);
  await page.getByRole("group", { name: "Second?" }).waitFor();
  expect(await page.locator("[data-about]").count()).toBe(0);

  await says(k, "twin", ask(k.mon, "a", "First?"), false);
  await page.goto(k.url + "/waiting");
  const both = page.getByRole("group", { name: /^(First|Second)\?$/ });
  await both.nth(1).getByRole("button", { name: "Yes", disabled: false }).waitFor();
  const { x, y } = await both.first().getByRole("button", { name: "Yes" }).boundingBox() ?? { x: 0, y: 0 };
  await page.mouse.click(x + 5, y + 5);
  await page.mouse.click(x + 5, y + 5);
  const left = (n: number) => page.getByRole("link", { name: new RegExp("^Waiting on you\\s*" + n + "$") }).waitFor();
  await left(1);
  await Bun.sleep(300);
  await left(1);
  await both.nth(1).getByRole("button", { name: "Yes" }).click();
  await left(0);
  expect(await both.count()).toBe(2);
  await k.kill();
});

async function middle(what: Locator): Promise<Spot> {
  const box = await what.boundingBox();
  return box === null ? { x: 0, y: 0 } : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// where to press it, once it takes a press: Playwright's own click may scroll
// the chat just before, and what has just moved takes none
async function awake(button: Locator): Promise<Spot> {
  await works_and_stands_still(button);
  return await middle(button);
}

// four questions in a chat, and a browser this wide; what it answers goes
// nowhere: sent counts the answers, and why is what each gets back
async function four_asked(width: number, height = 844, seen = ["monland.intro", "monland.welcomed"]) {
  const k = await Monland.up();
  await installed(k, "twin");
  for (const id of ["a", "b", "c", "d"]) {
    await says(k, "twin", { $: "ask", id, mon: k.mon as MonId, for: "send", text: "Post " + id + "?", scope: id }, false);
  }
  const phone = width < 1000;
  const ctx = await k.context(browser, phone ? { ...PHONE, viewport: { width, height } } : { viewport: { width, height } });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript((keys) => keys.forEach((x) => localStorage.setItem(x, "1")), seen);
  if (!seen.includes("monland.intro")) {
    await intro_stays(ctx);
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const answers = { sent: 0, why: "Refused." };
  await page.route("**/api/asks/*", (route) => {
    answers.sent += 1;
    return route.fulfill({ status: 400, json: { error: answers.why } });
  });
  await page.goto(k.url + "/m/" + k.mon);
  const last = page.getByRole("group", { name: "Post d?" });
  await last.waitFor();
  await page.locator(".talk [data-slot=message-scroller-viewport]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  if (seen.includes("monland.intro")) {
    await awake(last.getByRole("button", { name: "Yes" }));
  }
  const press = (at: Spot) => (phone ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
  const yes = last.getByRole("button", { name: "Yes" });
  const yes_counts = async (sent: number) => {
    // a press before the page has drawn the move is refused, as it should be
    await yes.evaluate(async (el) => {
      el.scrollIntoView({ block: "center" });
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    });
    const at = await awake(yes);
    await press(at);
    await until("a yes that counts", async () => {
      if (answers.sent !== sent) {
        throw new Error("sent " + answers.sent + ", at the press is " + await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button, [role]")?.outerHTML.slice(0, 600) ?? "nothing", at));
      }
      return true;
    }, 5000);
  };
  return { k, page, press, answers, last: yes, no: last.getByRole("button", { name: "No" }), yes_counts };
}

// where the X of the message on screen is, the chat scrolled until a
// question's Yes or Always is under it
async function x_over_yes(page: Page): Promise<Spot> {
  // a message stays for as long as the pointer is on it
  await page.mouse.move((page.viewportSize()?.width ?? 0) / 2, 500);
  await until("the message in its place", () => page.locator("[data-slot=toast]").evaluate((el) => el.getAnimations().length === 0));
  const at = await middle(page.locator("[data-slot=toast-close]"));
  await until("a yes under the X", async () => {
    const ups = await page.evaluate(({ x, y }) => [...document.querySelectorAll(".talk [role=group] button")].flatMap((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return !/^(Yes|Always)$/.test(el.textContent) || x < left || x > right ? [] : [y >= top && y < bottom ? 0 : y - (top + bottom) / 2];
    }), at);
    // at the chat's end only what is above can come to it
    const above = ups.filter((up) => up >= 0);
    const up = above.length > 0 ? Math.min(...above) : Math.max(...ups);
    if (up === 0) {
      return true;
    }
    expect(ups).not.toEqual([]);
    await page.mouse.wheel(0, -up);
    await Bun.sleep(300);
    return false;
  });
  await page.locator(".talk [role=group] button:not([data-disabled])").first().waitFor();
  return at;
}

for (const width of [390, 1440]) {
  for (const pressed of ["twice on the X of a message", "just after a message went by itself"]) {
    test.concurrent("a press " + pressed + " gives no yes to the question under it, at " + width + " px", async () => {
      const { k, page, press, answers, last, yes_counts } = await four_asked(width, 900);
      await page.route("**/api/media?*", (route) => route.abort());
      await page.locator("input[type=file]").setInputFiles({ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") });
      await page.getByText("Could not upload").waitFor();
      await page.getByRole("button", { name: "Send" }).click();
      await page.getByText("A file didn't upload: remove it, then send.").waitFor();
      const x = await x_over_yes(page);
      const twice = pressed === "twice on the X of a message";
      const clicked = await click_after(page, x, 250, twice ? "click" : "gone");
      if (twice) {
        await press(x);
      }
      await clicked();
      await awake(last);
      expect(answers.sent).toBe(0);
      await yes_counts(1);
      await k.kill();
    });
  }

  test.concurrent("a press on the X of a message that a shorter one has just taken the place of gives no yes to the question under it, at " + width + " px", async () => {
    const { k, page, answers, last, no, yes_counts } = await four_asked(width, width < 1000 ? 844 : 700);
    answers.why = "A long message, so that its X stands to the far right of where the X of the shorter one that takes its place will be.";
    const goes = await message_stays(page);
    await no.click();
    await page.getByText(answers.why).waitFor();
    await no.click({ trial: true });
    const x = await x_over_yes(page);
    answers.why = "Short.";
    await goes();
    const clicked = await click_after(page, x, 0, { reads: "Short." });
    await no.evaluate((el: HTMLElement) => el.click());
    await clicked();
    await awake(last);
    expect(answers.sent).toBe(2);
    await yes_counts(3);
    await k.kill();
  });
}

for (const width of [390, 1440]) {
  test.concurrent("a second press on the last question's Yes doesn't answer the one that slides down under it, which then takes a press and Enter, at " + width + " px", async () => {
    const { k, page, press, answers, last } = await four_asked(width, width < 1000 ? 844 : 500);
    await page.route("**/api/asks/*", (route) => {
      answers.sent += 1;
      return route.continue();
    });
    const now_last = page.getByRole("group", { name: /^Post .\?$/ }).last().getByRole("button", { name: "Yes" });
    const at = await middle(last);
    const clicked = await click_after(page, at, 400, "click");
    await press(at);
    await clicked();
    await last.waitFor({ state: "detached" });
    const next = await awake(now_last);
    expect(answers.sent).toBe(1);
    expect(Math.abs(next.y - at.y)).toBeLessThan(10);

    await press(next);
    await page.getByRole("group", { name: "Post c?" }).waitFor({ state: "detached" });
    await now_last.focus();
    await awake(now_last);
    await page.keyboard.press("Enter");
    await page.getByRole("group", { name: "Post b?" }).waitFor({ state: "detached" });
    expect(answers.sent).toBe(3);
    await k.kill();
  });

  test.concurrent("the press that takes the chat to its latest messages, and a second one, give no answer to the question that slides in, at " + width + " px", async () => {
    const { k, page, press, answers, last, yes_counts } = await four_asked(width, width < 1000 ? 844 : 500);
    const always = page.getByRole("group", { name: "Post d?" }).getByRole("button", { name: "Always" });
    const under = await always.boundingBox();
    await page.mouse.move(width / 2, 300);
    await page.mouse.wheel(0, -500);
    const latest = page.getByRole("button", { name: "Latest messages" });
    await latest.click({ trial: true });
    const arrow = await latest.boundingBox();
    if (under === null || arrow === null) {
      throw new Error("Always or the arrow isn't on the page");
    }
    // a phone's chat is so narrow that a part of Always comes to where a part of the arrow was
    const both = { x: (under.x + arrow.x + arrow.width) / 2, y: (arrow.y + under.y + under.height) / 2 };
    const phone = width < 1000;
    expect(both.x > under.x && both.x > arrow.x && both.y > arrow.y && both.y > under.y).toBe(phone);
    const clicked = await click_after(page, phone ? both : { x: under.x + under.width / 2, y: under.y + under.height / 2 }, 500, "click");
    await press(phone ? both : await middle(latest));
    await clicked();
    await awake(last);
    expect(answers.sent).toBe(0);
    await yes_counts(1);
    await k.kill();
  });

  test.concurrent("a second press on a skill picked from the list above the message field gives no answer to the question under it, at " + width + " px", async () => {
    const { k, page, press, answers, last, yes_counts } = await four_asked(width);
    await k.device("box", {}, Object.fromEntries(Array.from({ length: 9 }, (_, n) => ["skill" + n, "What it does."])));
    const field = page.getByRole("textbox", { name: "Message Monland" });
    await field.fill("/");
    await page.getByRole("option").nth(8).waitFor();
    const at = await awake(last);
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=option]") instanceof Element, at)).toBe(true);
    const clicked = await click_after(page, at, 400, "click");
    await press(at);
    await clicked();
    expect(await field.inputValue()).toStartWith("/skill");
    await awake(last);
    expect(answers.sent).toBe(0);
    await yes_counts(1);
    await k.kill();
  });
}

// a card of the addon at the chat's end, and a question under it if there is one
async function card_shown(width: number, blocks: Card["blocks"], question = false, waits = false) {
  const k = await Monland.up();
  await installed(k, "twin", { watcher: k.mon });
  await shows(k, "twin", { title: "Pay", blocks, waits });
  if (question) {
    await says(k, "twin", { $: "ask", id: "q", mon: k.mon as MonId, for: "send", text: "Post it?", scope: "a" }, false);
  }
  const phone = width < 1000;
  const page = await open(k, "/m/" + k.mon, { ...(phone ? PHONE : {}), viewport: { width, height: 640 } });
  const card = page.getByRole("group", { name: /^Pay$| needs you on / });
  await card.waitFor();
  await page.locator(".talk [data-slot=message-scroller-viewport]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const press = (at: Spot) => (phone ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
  const under = (at: Spot, selector: string) => until("it under the press", () => page.evaluate(([{ x, y }, selector]) => document.elementFromPoint(x, y)?.closest(selector) instanceof Element, [at, selector] as const));
  // the first press, on No, whose answer takes longer than a double press may
  const pressed_no = async (meanwhile = async (_: Spot) => {}) => {
    const asked = page.getByRole("group", { name: "Post it?" });
    const at = await awake(asked.getByRole("button", { name: "No" }));
    const { promise: slow, resolve: answer } = Promise.withResolvers<undefined>();
    await page.route("**/api/asks/*", async (route) => {
      await slow;
      await route.continue();
    });
    await press(at);
    await Bun.sleep(700);
    await meanwhile(at);
    const over = await double_press_lasts(page);
    answer(undefined);
    await asked.waitFor({ state: "detached" });
    return { at, over };
  };
  return { k, page, card, press, under, pressed_no, acts: () => kept(k.dir, "twin", "acts").split("\n").filter(Boolean) };
}

const step = (action: string, later = "Later"): Card["blocks"] => [
  { $: "inputs", fields: [{ $: "text", key: "name", label: "Name" }] },
  { $: "buttons", buttons: [{ action, label: action, look: "main" }, { action: "later", label: later, look: "plain" }, { action: "back", label: "Hand back", look: "plain" }] },
];

for (const width of [390, 1440]) {
  test.concurrent("a second press on a question's No, as a slow answer takes it away, presses no button of the addon's card that slides down under it, which then takes a press, Enter and Space, at " + width + " px", async () => {
    const pay = width < 1000 ? "Pay 42 euro" : "Pay 42 euro with the card that ends in 4242, and send the receipt by mail";
    const { k, page, card, press, under, pressed_no, acts } = await card_shown(width, [{ $: "text", text: "A bill." }, { $: "buttons", buttons: [{ action: "cancel", label: "Cancel", look: "plain" }, { action: "pay", label: pay, look: "main" }] }], true);
    const { at, over } = await pressed_no();
    await under(at, "[aria-label=Pay] button");
    await press(at);
    await over();
    expect(acts()).toEqual([]);

    const button = card.getByRole("button", { name: pay });
    await press(await middle(button));
    await until("a press that counts", () => acts().length === 1);
    for (const key of ["Enter", "Space"]) {
      await awake(button);
      await button.focus();
      await page.keyboard.press(key);
      await until(key + " that counts", () => acts().length === (key === "Enter" ? 2 : 3));
    }
    expect(new Set(acts())).toEqual(new Set(["pay"]));
    await k.kill();
  });

  test.concurrent("a second press on a question's No does nothing in the live picture that slides down under it, which says that what is typed goes nowhere and then takes a tap, at " + width + " px", async () => {
    const { k, page, press, pressed_no } = await card_shown(width, [{ $: "live", width: 640, height: 400, takes: ["tap", "scroll", "text"], spots: [{ key: "name", kind: "text", label: "Name", x: 0, y: 0, w: 1, h: 1, focused: false }] }], true);
    const live = page.getByRole("group", { name: "Pay, live" });
    await live.locator("img").waitFor();
    const { at: no, over } = await pressed_no();
    // the question's buttons stand a little over where the picture ends
    const picture = await live.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
    const at = { x: no.x, y: Math.min(no.y, picture.y + picture.height - 5) };
    expect([at.x > picture.x, at.x < picture.x + picture.width, no.y - at.y < 60]).toEqual([true, true, true]);
    await press(at);
    await page.getByText(NOWHERE).waitFor();
    await page.keyboard.type("lost");
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 20);
    await over();
    expect(did(k, "twin")).toEqual([]);

    await press(await middle(live));
    await page.getByText(NOWHERE).waitFor({ state: "detached" });
    await page.keyboard.type("ann");
    await until("what is typed later", () => (did(k, "twin") as Array<{ text?: string }>).map((x) => x.text ?? "").join("") === "ann");
    await k.kill();
  });

  test.concurrent("a second Enter in a card's field answers nothing it asks in the place of what was answered, a later one does, and a held one only once, at " + width + " px", async () => {
    const { k, page, card, acts } = await card_shown(width, step("next"));
    await card.getByRole("textbox", { name: "Name" }).fill("Ada");
    const over = await double_press_lasts(page);
    await page.keyboard.press("Enter");
    await until("the first Enter", () => acts().length === 1);
    await shows(k, "twin", { title: "Pay", blocks: step("pay") });
    await awake(card.getByRole("button", { name: "pay" }));
    await page.keyboard.press("Enter");
    await over();
    expect(acts()).toEqual(["next"]);
    await page.keyboard.down("Enter");
    await until("a later Enter", () => acts().length === 2);
    await awake(card.getByRole("button", { name: "pay" }));
    // the key is held
    await page.keyboard.down("Enter");
    await Bun.sleep(300);
    expect(acts()).toEqual(["next", "pay"]);
    await k.kill();
  });

  test.concurrent("Enter held on a card's button presses it once, not again in the next step, which has it too, at " + width + " px", async () => {
    const { k, page, card, acts } = await card_shown(width, step("next"));
    const later = card.getByRole("button", { name: "Later" });
    await awake(later);
    await later.focus();
    const hold = async (ms: number) => {
      for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(33)) {
        await page.keyboard.down("Enter");
      }
    };
    await hold(400);
    await shows(k, "twin", { title: "Pay", blocks: step("pay") });
    await card.getByRole("button", { name: "pay" }).waitFor();
    await hold(1000);
    expect(acts()).toEqual(["later"]);
    await k.kill();
  });

  for (const [what, was, now, there] of [
    ["another button in its place", step("next"), step("pay"), "pay"],
    ["the next button, as a shorter word on its own makes room", step("next", "Not right now"), step("next"), "Hand back"],
  ] as const) {
    test.concurrent("a second press on a card's button doesn't press " + what + ", which then takes a press, at " + width + " px", async () => {
      const { k, page, card, press, under, acts } = await card_shown(width, was);
      const pressed = card.getByRole("button", { name: there === "pay" ? "next" : "Not right now" });
      await awake(pressed);
      const { x, y, width: wide } = await pressed.boundingBox() ?? { x: 0, y: 0, width: 0 };
      const at = { x: x + wide - 15, y: y + 15 };
      const over = await double_press_lasts(page);
      await press(at);
      await until("the first press", () => acts().length === 1);
      await shows(k, "twin", { title: "Pay", blocks: now });
      await pressed.waitFor({ state: "detached" });
      const button = card.getByRole("button", { name: there });
      await awake(button);
      await under(at, "[aria-label=Pay] button");
      await press(at);
      await over();
      expect(acts()).toHaveLength(1);
      await press(await middle(button));
      await until("a press that counts", () => acts().length === 2);
      await k.kill();
    });
  }

  test.concurrent("a card that gets a line every 400 ms takes a press on its button, at " + width + " px", async () => {
    const k = await Monland.up();
    const grows = `let n = 0;
setInterval(() => send({ $: "card", id: "r", mon: ${JSON.stringify(k.mon)} as MonId, card: { key: "c", title: "Work", waits: false, folded: false, blocks: [{ $: "text", text: Array.from({ length: ++n }, (_, at) => "line " + at).join("\\n\\n") }, { $: "buttons", buttons: [{ action: "stop", label: "Stop", look: "danger" }] }] } }), 400);
`;
    const main = fs.readFileSync(path.join(ROOT, "testing/addon/main.ts"), "utf8").replace("for await", grows + "for await");
    await k.api("POST", "/api/addons", { url: example("twin", () => {}, { "main.ts": main }) });
    await until("its process up", () => pids(k.dir, "twin").length === 1);
    await k.api("POST", "/api/addons/twin/settings", { set: { watcher: k.mon } });
    const phone = width < 1000;
    const page = await open(k, "/m/" + k.mon, { ...(phone ? PHONE : {}), viewport: { width, height: 640 } });
    const card = page.getByRole("group", { name: "Work", exact: true });
    await card.getByText("line 2", { exact: true }).waitFor();
    const acts = () => kept(k.dir, "twin", "acts").split("\n").filter(Boolean);
    const press = (at: Spot) => (phone ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
    const lines = () => card.getByText(/^line \d+$/).count();
    const before = await lines();
    // a line that comes between the look and the press may take the button away from under it
    for (let n = 0; n < 5 && acts().length === 0; n++) {
      await press(await middle(card.getByRole("button", { name: "Stop" })));
      await Bun.sleep(250);
    }
    expect(acts()[0]).toBe("stop");
    await until("one more line", async () => await lines() > before);
    await k.kill();
  });

  test.concurrent("what is typed in a live picture's field pressed just after the chat was scrolled to it reaches the page, at " + width + " px", async () => {
    const { k, page, press } = await card_shown(width, [{ $: "text", text: "line\n\n".repeat(30) }, { $: "live", width: 640, height: 400, takes: ["tap", "text"], spots: [{ key: "name", kind: "text", label: "Name", x: 0.1, y: 0.1, w: 0.8, h: 0.3, focused: false }] }]);
    const field = page.getByRole("textbox", { name: "Name", exact: true });
    await field.waitFor();
    const at = await awake(field);
    await page.mouse.move(width / 2, 100);
    await page.mouse.wheel(0, -150);
    await until("the chat scrolled", async () => (await middle(field)).y - at.y > 140);
    await Bun.sleep(700);
    await page.mouse.wheel(0, 150);
    await until("the field in its place", async () => Math.abs((await middle(field)).y - at.y) < 2);
    await press(at);
    await page.keyboard.type("ann");
    await until("what was typed", () => (did(k, "twin") as Array<{ text?: string }>).map((x) => x.text ?? "").join("") === "ann", 5000);
    await k.kill();
  });
}

for (const [what, meanwhile] of [
  ["another one far from it", async (page: Page, { x, y }: Spot) => {
    await page.touchscreen.tap(x, y - 150);
    await rests(page);
  }],
  ["a scroll", async (page: Page, { x, y }: Spot) => await finger(page, [x, y - 150], [x, y - 90], [x, y - 250])],
] as const) {
  test.concurrent("a press where a question's No was presses nothing under it as a slow answer takes it away, also after " + what, async () => {
    const { k, page, press, under, pressed_no, acts } = await card_shown(390, [{ $: "text", text: "line\n\n".repeat(30) }, { $: "buttons", buttons: [{ action: "cancel", label: "Cancel", look: "plain" }, { action: "pay", label: "Pay 42 euro", look: "main" }] }], true);
    const { at, over } = await pressed_no((at) => meanwhile(page, at));
    await under(at, "[aria-label=Pay] button");
    await press(at);
    await over();
    await Bun.sleep(200);
    expect(acts()).toEqual([]);
    await k.kill();
  });
}

test.concurrent("a press where a question's No was presses nothing under it, however long after the question went that is drawn", async () => {
  const { k, page, press, acts } = await card_shown(390, [{ $: "text", text: "A bill." }, { $: "buttons", buttons: [{ action: "cancel", label: "Cancel", look: "plain" }, { action: "pay", label: "Pay 42 euro", look: "main" }] }], true);
  const at = await awake(page.getByRole("group", { name: "Post it?" }).getByRole("button", { name: "No" }));
  const question = "[role=group][aria-label='Post it?']";
  const pressed = await press_once_gone(page, question, at, 80);
  await drawn_late(page, 700, "gone", question);
  await press(at);
  expect(await pressed()).toBe(true);
  await Bun.sleep(200);
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[aria-label=Pay] button") instanceof Element, at)).toBe(true);
  expect(acts()).toEqual([]);
  await k.kill();
});

test.concurrent("a press on a card's button right after one on a switch far from it counts", async () => {
  const { k, page, card, press, acts } = await card_shown(390, [{ $: "inputs", fields: [{ $: "toggle", key: "keep", label: "Keep me in", def: true }] }, { $: "text", text: "line\n\n".repeat(4) }, { $: "buttons", buttons: [{ action: "go", label: "Go", look: "main" }] }]);
  const [flip, go] = [await awake(card.getByRole("switch", { name: "Keep me in" })), await awake(card.getByRole("button", { name: "Go" }))];
  const over = await double_press_lasts(page);
  await press(flip);
  await press(go);
  await over();
  await until("it", () => acts().length === 1);
  await k.kill();
});

test.concurrent("a press on a card's button counts, also when the card gets one more while the button is held down", async () => {
  const buttons = ["go", "save"].map((action) => ({ action, label: action, look: "plain" as const }));
  const { k, page, card, acts } = await card_shown(1440, [{ $: "buttons", buttons: buttons.slice(0, 1) }]);
  const { x, y } = await awake(card.getByRole("button", { name: "go" }));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await shows(k, "twin", { title: "Pay", blocks: [{ $: "buttons", buttons }] });
  await card.getByRole("button", { name: "save" }).waitFor();
  await page.mouse.up();
  await until("it", () => acts().length === 1);
  expect(acts()).toEqual(["go"]);
  await k.kill();
});

test.concurrent("Open takes a press right after one in its place that came down on a card just going, and pressed nothing", async () => {
  const { k, page, card } = await card_shown(390, [{ $: "text", text: "Sign in." }, { $: "live", width: 390, height: 640, takes: ["tap"], spots: [], screen: { place: "shop.example", done: "back" } }, { $: "buttons", buttons: [{ action: "back", label: "Hand back", look: "plain" }] }], false, true);
  const { x, y } = await awake(card.getByRole("button", { name: "Open", exact: true }));
  await installed(k, "viewer", { watcher: k.mon });
  await shows(k, "viewer", { title: "News", blocks: [{ $: "text", text: "line\n\n".repeat(8) }] });
  const news = page.getByRole("group", { name: "News", exact: true });
  await awake(news);
  await rests(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[aria-label=News]") instanceof Element, { x, y })).toBe(true);
  await says(k, "viewer", { $: "uncard", id: "r", card: "c" });
  await news.waitFor({ state: "detached" });
  await until("Open in its place", async () => Math.abs((await middle(card.getByRole("button", { name: "Open", exact: true }))).y - y) < 2);
  await page.mouse.up();
  await page.mouse.click(x, y);
  await page.getByRole("dialog", { name: "shop.example" }).waitFor();
  await k.kill();
});

for (const [opens, waits] of [["the sheet", true], ["the whole screen", false]] as const) {
  test.concurrent("a second press on a question's No doesn't open " + opens + " of the card that slides down under it, which a later one does, on a phone", async () => {
    const { k, page, press, under, pressed_no } = await card_shown(390, [{ $: "text", text: "Sign in." }, { $: "live", width: 390, height: 640, takes: ["tap"], spots: [], screen: { place: "shop.example", done: "back" } }, { $: "buttons", buttons: [{ action: "back", label: "Hand back", look: "plain" }] }], true, waits);
    const { at, over } = await pressed_no();
    await under(at, "[data-slot=card] button");
    await press(at);
    await over();
    expect(await page.getByRole("dialog").count()).toBe(0);
    await press(await middle(page.getByRole("button", { name: "Open", exact: true })));
    await page.getByRole("dialog", { name: "shop.example" }).waitFor();
    await k.kill();
  });
}

test.concurrent("a finger that scrolls the chat presses nothing: a press on a card's button counts right after it, as does a form a password manager sends", async () => {
  const { k, page, card, press, acts } = await card_shown(390, [{ $: "text", text: "line\n\n".repeat(30) }, ...step("save")]);
  const save = card.getByRole("button", { name: "save" });
  const at = await awake(save);
  await page.mouse.move(195, 200);
  await page.mouse.wheel(0, -100);
  await until("the chat scrolled", async () => (await middle(save)).y - at.y > 90);
  await rests(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  for (const up of [30, 60, 90, 120, 150]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y - up }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await until("the button back in its place", async () => Math.abs((await middle(save)).y - at.y) < 5);
  await press(at);
  await until("a press that counts", () => acts().length === 1);

  await awake(save);
  await card.locator("form").evaluate((form: HTMLFormElement) => form.requestSubmit());
  await until("the form sent", () => acts().length === 2);
  expect(acts()).toEqual(["save", "save"]);
  await k.kill();
});

test.concurrent("the tap that skips the first visit's intro gives no yes to the question under it", async () => {
  const { k, page, press, answers, last, yes_counts } = await four_asked(390, 844, ["monland.welcomed"]);
  await Bun.sleep(800);
  expect(await page.locator(".intro:not(.out)").count()).toBe(1);
  await press(await middle(last));
  await page.locator(".intro").waitFor({ state: "detached" });
  await awake(last);
  expect(answers.sent).toBe(0);
  await yes_counts(1);
  await k.kill();
});

test.concurrent("a second press beside the mon's menu on a phone gives no yes to the question under it", async () => {
  const { k, page, press, answers, last, yes_counts } = await four_asked(390);
  const menu = page.getByRole("menu");
  await awake(last);
  const beside = await middle(last);
  await page.getByRole("button", { name: /^Monland(,|$)/ }).click();
  await menu.waitFor();
  await until("the menu in its place", () => menu.evaluate((el) => el.getAnimations().length === 0));
  const clicked = await click_after(page, beside, 250, "click");
  await press(beside);
  await clicked();
  await menu.waitFor({ state: "detached" });
  await awake(last);
  expect(answers.sent).toBe(0);
  await yes_counts(1);
  await k.kill();
});

test.concurrent("a waiting card opened from what waits on the owner beside the chat is brought into view in the chat, and that list stays", async () => {
  const k = await Monland.up();
  await installed(k, "carder", { watcher: k.mon });
  await k.tell("Hello\n\n" + "a line of a long message\n\n".repeat(60));
  await shows(k, "carder", { title: "One step left", waits: true, blocks: [{ $: "text", text: "Type the code" }] });
  const page = await open(k, "/m/" + k.mon, { viewport: { width: 1440, height: 900 } });
  const panel = page.getByRole("complementary", { name: "The mon" });
  const text = page.getByText("Type the code");
  const seen = async () => await text.evaluate((el) => el.getBoundingClientRect().bottom < innerHeight);
  await panel.getByRole("button", { name: "Needs you 1" }).click();
  await until("the card at the chat's end", seen);
  await page.getByRole("textbox", { name: "Message Monland" }).hover();
  await page.mouse.move(640, 450);
  await page.mouse.wheel(0, -1200);
  await until("the card out of view", async () => !(await seen()));
  await panel.getByRole("group", { name: "One step left" }).getByRole("link", { name: "Open" }).click();
  await until("the card in view", seen);
  await panel.getByRole("button", { name: "Needs you 1", pressed: true }).waitFor();
  await k.kill();
});

test.concurrent("a question moved by a card that grows above it takes no click where it lands until it has stood there", async () => {
  const k = await Monland.up();
  await installed(k, "twin");
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const other = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; name: string }> }).mons.find((m) => m.name === "Heron")?.id ?? "";
  await shows(k, "twin", { title: "One step left", waits: true, blocks: [] });
  await says(k, "twin", { $: "ask", id: "b", mon: other as MonId, for: "send", text: "Second?", scope: "b" }, false);
  const page = await open(k, "/waiting", DESK);
  const yes = page.getByRole("group", { name: "Second?" }).getByRole("button", { name: "Yes" });
  await page.getByRole("group", { name: "One step left" }).waitFor();
  await page.getByRole("group", { name: "Second?" }).getByRole("button", { name: "Yes", disabled: false }).waitFor();
  const answers: string[] = [];
  page.on("request", (r) => r.url().includes("/api/asks/") && answers.push(r.url()));
  const pressed = yes.evaluate((el: HTMLElement) => new Promise<void>((ok) => {
    const from = el.getBoundingClientRect().top;
    const tick = () => (el.getBoundingClientRect().top === from ? requestAnimationFrame(tick) : ok(el.click()));
    tick();
  }));
  await shows(k, "twin", { title: "One step left, ".repeat(10), waits: true, blocks: [] });
  await pressed;
  await page.getByRole("group", { name: "Second?" }).getByRole("button", { name: "Yes", disabled: false }).waitFor();
  expect(answers).toEqual([]);
  await k.kill();
});

test.concurrent("a yes for always is offered where the question has one, holds from then on, and is revoked in the settings, where a saved secret is removed too", async () => {
  const k = await Monland.up();
  await installed(k, "poster");
  const ask: FromAddon = { $: "ask", id: "r", mon: k.mon as MonId, for: "send", text: "Post on a.example?", scope: "a.example" };
  const page = await open(k, "/m/" + k.mon);
  await says(k, "poster", ask);
  const asked = page.getByRole("group", { name: "Post on a.example?" });
  await press(asked.getByRole("button", { name: "Always" }));
  await asked.waitFor({ state: "detached" });
  await says(k, "poster", ask);
  await until("the second one done unasked", async () => (await chat(k)).filter((m) => m.text.includes('"ok":true')).length === 2);

  await says(k, "poster", { $: "save", id: "r", name: "b.example ada", value: "hunter2", guarded: true });
  await until("the secret kept", async () => (await chat(k)).filter((m) => m.text.includes('"ok":true')).length === 3);

  await page.goto(k.url + "/settings");
  await press(page.getByRole("button", { name: /^Example/ }));
  await press(page.getByRole("button", { name: "Remove b.example ada" }));
  await press(page.getByRole("alertdialog").getByRole("button", { name: "Remove" }));
  await page.getByText("Saved secrets").waitFor({ state: "detached" });
  await page.getByText("Send: a.example").waitFor();
  await press(page.getByRole("button", { name: "Revoke a.example" }));
  await page.getByText("Send: a.example").waitFor({ state: "detached" });
  await says(k, "poster", ask);
  await page.goto(k.url + "/m/" + k.mon);
  await asked.waitFor();
  await k.kill();
});

test.concurrent("a card shows its blocks in the chat, its button gives the addon what was filled in, and it waits on the user only while it says so", async () => {
  const k = await Monland.up();
  await installed(k, "carder", { watcher: k.mon });
  const page = await open(k, "/m/" + k.mon);
  const blocks: Card["blocks"] = [
    { $: "text", text: "Some **bold** words" },
    { $: "progress", label: "Pages", done: 3, total: 12 },
    { $: "inputs", fields: [{ $: "text", key: "code", label: "Code" }, { $: "secret", key: "pin", label: "Pin" }, { $: "number", key: "tries", label: "Tries", def: 2 }, { $: "toggle", key: "keep", label: "Keep me in", def: true }, { $: "choice", key: "how", label: "How", options: ["Text", "Call"] }] },
    { $: "buttons", buttons: [{ action: "go", label: "Go on", look: "main" }, { action: "stop", label: "Stop", look: "danger" }] },
  ];
  await shows(k, "carder", { title: "One step left", waits: true, blocks });
  const card = page.getByRole("group", { name: "One step left" });
  await card.getByText("Needs you").waitFor();
  expect([await card.getByText("carder", { exact: true }).count(), await card.locator("strong, b").getByText("bold").count(), await card.getByText("3 of 12").count()]).toEqual([1, 1, 1]);

  await page.goto(k.url + "/waiting");
  await press(page.getByRole("group", { name: "One step left" }).getByRole("link", { name: "Open" }));
  await card.getByRole("textbox", { name: "Code" }).fill("x".repeat(4001));
  await press(card.getByRole("button", { name: "Go on" }));
  await card.getByText("Code is too long: it has 4001 characters and takes 4000.").waitFor();
  expect(await card.getByRole("textbox", { name: "Code" }).inputValue()).toHaveLength(4001);
  await press(card.getByRole("textbox", { name: "Code" }));
  await shows(k, "carder", { title: "One step left", waits: true, blocks: [{ $: "text", text: "A line more" }, ...blocks.map((b) => (b.$ === "inputs" ? { ...b, fields: [{ $: "text" as const, key: "first", label: "First" }, ...b.fields] } : b))] });
  await card.getByText("A line more").waitFor();
  expect(await card.getByRole("textbox", { name: "Code" }).evaluate((el) => el === document.activeElement)).toBe(true);
  await card.getByRole("textbox", { name: "Code" }).fill("123");
  await card.getByLabel("Pin", { exact: true }).fill("0007");
  await card.getByRole("combobox", { name: "How" }).selectOption("Call");
  await press(card.getByRole("switch", { name: "Keep me in" }));
  await rests(page);
  await press(card.getByRole("button", { name: "Go on" }));
  await until("the addon told", async () => await said(k, '[Addon carder] go {"first":"","code":"123","pin":"0007","tries":2,"keep":false,"how":"Call"}') === 1);
  await until("the secret gone from the field", async () => await card.getByLabel("Pin", { exact: true }).inputValue() === "");
  expect(await card.getByRole("textbox", { name: "Code" }).inputValue()).toBe("123");

  await shows(k, "carder", { title: "One step left", waits: false, blocks: [{ $: "text", text: "All done" }] });
  await card.getByText("All done").waitFor();
  await page.getByRole("link", { name: "1 waiting on you" }).waitFor({ state: "detached" });
  await k.kill();
});

test.concurrent("in every frame painted as messages land, motion reduced or not, the question at the chat's end stays in its place, no message over it", async () => {
  const k = await Monland.up();
  await installed(k, "calm");
  const page = await open(k, "/m/" + k.mon);
  await says(k, "calm", { $: "ask", id: "q", mon: k.mon as MonId, for: "send", text: "Post it?", scope: "wall" }, false);
  await page.getByRole("group", { name: "Post it?" }).waitFor();
  const idle = () => page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await idle();

  for (const reducedMotion of ["reduce", "no-preference", "no-preference"] as const) {
    await page.emulateMedia({ reducedMotion });
    const frames = await page.evaluateHandle(() => {
      const seen: Array<{ top: number; under: number }> = [];
      const painted = new MessageChannel();
      painted.port1.onmessage = () => {
        const lines = [...document.querySelectorAll(".talk p")].filter((p) => p.closest("[role=group]") === null);
        const top = document.querySelector(".talk [role=group]")?.getBoundingClientRect().top ?? 0;
        seen.push({ top: Math.round(top), under: Math.max(0, Math.round(Math.max(...lines.map((p) => p.getBoundingClientRect().bottom)) - top)) });
      };
      const frame = () => {
        painted.port2.postMessage(null);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return seen;
    });
    const t = tag();
    await fake.next(t + ": tell", { what: "tool", calls: [1, 2, 3, 4].map((n) => ["calm__echo", { text: t + " " + n }]), pace: 300 });
    await fake.next(t, { what: "reply", text: "A paragraph about herons.\n\n".repeat(20) + t + " told" });
    await k.tell(t + ": tell");
    await page.getByText(t + " told").first().waitFor();
    await idle();
    const seen = await frames.jsonValue();
    expect([[...new Set(seen.map((x) => x.top))].length, Math.max(...seen.map((x) => x.under))]).toEqual([1, 0]);
  }
  await k.kill();
});

test.concurrent("what scrolls on its own in a card, a live picture or a question's long text, leaves the chat at its end", async () => {
  const k = await Monland.up();
  await installed(k, "calm", { watcher: k.mon });
  const page = await open(k, "/m/" + k.mon);
  await shows(k, "calm", { title: "Page", blocks: [{ $: "text", text: "line\n\n".repeat(40) }, { $: "buttons", buttons: [{ action: "go", label: "Go on", look: "main" }] }, { $: "live", width: 400, height: 300, takes: ["scroll"], spots: [] }] });
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const length = () => view.evaluate((el) => el.scrollHeight);
  const off = () => view.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  const went = await path_of(view);
  const grows = async () => {
    const was = await length();
    await k.api("POST", "/api/addons/calm/cards/c", { action: "go", values: {} });
    await until("a row more", async () => await length() > was);
    await Bun.sleep(300);
    return Math.round(await off_end(view));
  };
  const middle = async (el: Locator) => {
    const { x, y, width, height } = await el.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
    return [Math.round(x + width / 2), Math.round(y + height / 2)] as const;
  };
  const live = page.getByRole("group", { name: "Page, live" });
  await live.locator("img").waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await until("the end", async () => await off() === 0);

  const [x, y] = await middle(live);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: number[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map((dy) => ({ x, y: y + dy })) });
  await touch("touchStart", 0);
  for (const dy of [20, 40, 60, 80]) {
    await touch("touchMove", dy);
  }
  await touch("touchEnd");
  await until("the finger told", () => did(k, "calm").length > 0);
  expect(await grows(), await went()).toBe(0);
  const seen = did(k, "calm").length;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -40);
  await until("the wheel told", () => did(k, "calm").length > seen);
  expect(await grows(), await went()).toBe(0);

  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["calm__post", { text: "a long line\n".repeat(100) }]] });
  await k.tell(t + ": go");
  const given = page.getByLabel("What it is given");
  await given.waitFor();
  await until("the end", async () => await off() === 0);
  await page.mouse.move(...await middle(given));
  await page.mouse.wheel(0, 200);
  await until("scrolled", async () => await given.evaluate((el) => el.scrollTop) === 200);
  await page.mouse.wheel(0, -100);
  await until("scrolled back", async () => await given.evaluate((el) => el.scrollTop) === 100);
  expect(await grows(), await went()).toBe(0);
  await k.kill();
});

test.concurrent("a live picture takes taps, drags, scrolls and typed text, each on the frame it was done on, and isn't asked for while out of sight", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  const page = await open(k, "/m/" + k.mon, DESK);
  const spot = { key: "name", kind: "text" as const, label: "Name", x: 0.1, y: 0.1, w: 0.5, h: 0.2, focused: false, fill: "username" as const };
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "text", text: "line\n\n".repeat(80) }, { $: "live", width: 400, height: 300, takes: ["tap", "drag", "scroll", "text", "key"], spots: [spot] }] });
  const live = page.getByRole("group", { name: "Page, live" });
  await live.locator("img").waitFor();
  const [box, frame] = [await live.boundingBox() ?? { x: 0, y: 0 }, () => live.locator("img").getAttribute("src")];
  const at = (x: number, y: number) => [box.x + 400 * x, box.y + 300 * y] as const;
  const next = async (what: () => Promise<unknown>) => {
    const was = await frame();
    await what();
    await until("a newer picture", async () => await frame() !== was);
  };

  await next(() => page.mouse.click(...at(0.5, 0.75)));
  await next(async () => {
    await page.mouse.move(...at(0.25, 0.5));
    await page.mouse.down();
    await page.mouse.move(...at(0.75, 0.5), { steps: 2 });
    await page.mouse.up();
  });
  await next(() => page.mouse.wheel(0, 30));
  const field = live.getByRole("textbox", { name: "Name" });
  expect(await field.getAttribute("autocomplete")).toBe("username");
  await next(() => field.pressSequentially("hey"));
  await next(() => field.press("Backspace"));
  await next(() => field.press("Enter"));
  await next(() => field.fill("y".repeat(5000)));
  await until("all of it there", () => did(k, "viewer").length >= 12);
  const all = did(k, "viewer") as Array<{ $: string; at?: string; text?: string; key?: string; spot?: string; x?: number; dy?: number }>;
  expect(all[0]).toMatchObject({ $: "tap", y: 0.75 });
  expect(all[0].x).toBeCloseTo(0.5, 1);
  expect(all.filter((x) => x.$ === "drag").map((x) => x.at)).toEqual(["down", "move", "move", "up"]);
  expect(all.find((x) => x.$ === "scroll")?.dy).toBeCloseTo(0.1, 2);
  expect(all.filter((x) => x.$ === "text").map((x) => x.text).join("")).toBe("hey" + "y".repeat(5000));
  expect(all.filter((x) => x.$ === "key").map((x) => x.key)).toEqual(["Backspace", "Enter"]);
  expect(all.filter((x) => x.$ === "text" || x.$ === "key").every((x) => x.spot === "name")).toBe(true);

  let asked = 0;
  page.on("request", (r) => (asked += r.url().includes("/picture") ? 1 : 0));
  await page.mouse.move(640, 300);
  const away = page.waitForEvent("requestfailed", (r) => r.url().includes("/picture"));
  await page.mouse.wheel(0, -5000);
  await away;
  asked = 0;
  await k.api("POST", "/api/addons/viewer/cards/c/input", { frame: "1.1", inputs: [{ $: "tap", x: 0, y: 0 }] });
  await Bun.sleep(500);
  expect(asked).toBe(0);
  await k.kill();
});

test.concurrent("a live picture that a browser waited for isn't given once it is signed out", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "live", width: 400, height: 300, takes: ["tap"], spots: [] }] });
  const signed = await fetch(k.url + "/auth", { method: "POST", redirect: "manual", body: new URLSearchParams({ code: k.code(), to: "/" }) });
  const cookie = signed.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("monland=")) ?? "";
  const picture = (has: string, as: string) => fetch(k.url + "/api/addons/viewer/cards/c/picture?has=" + has, { headers: { cookie: as } });
  const frame = await until("its picture", async () => (await picture("", cookie)).headers.get("x-frame"));
  const [waits, stays] = [picture(frame, cookie), picture(frame, k.cookie)];
  await Bun.sleep(300);
  await k.api("POST", "/api/logins/revoke-others", {});
  await k.api("POST", "/api/addons/viewer/cards/c/input", { frame, inputs: [{ $: "tap", x: 0, y: 0 }] });
  expect([(await waits).status, (await stays).status]).toEqual([401, 200]);
  await k.kill();
});

test.concurrent("a tap and a drag are told on the picture the finger came down on, though another came before it moved or lifted", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  const page = await open(k, "/m/" + k.mon, DESK);
  let newest = "";
  page.on("response", (r) => (newest = r.url().includes("/picture") ? r.headers()["x-frame"] ?? newest : newest));
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "live", width: 400, height: 300, takes: ["tap", "drag"], spots: [] }] });
  const live = page.getByRole("group", { name: "Page, live" });
  await live.locator("img").waitFor();
  const box = await live.boundingBox() ?? { x: 0, y: 0 };
  const [x, y] = [box.x + 200, box.y + 150];
  const told_on = async (goes_on: () => Promise<unknown>): Promise<[string, string]> => {
    const [on, picture] = [newest, await live.locator("img").getAttribute("src")];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await k.api("POST", "/api/addons/viewer/cards/c/input", { frame: on, inputs: [{ $: "tap", x: 0, y: 0 }] });
    await until("a newer picture", async () => await live.locator("img").getAttribute("src") !== picture);
    const [told] = await Promise.all([page.waitForRequest((r) => r.url().endsWith("/input")), goes_on()]);
    return [(told.postDataJSON() as { frame: string }).frame, on];
  };

  const [tap_on, seen] = await told_on(() => page.mouse.up());
  expect(tap_on).toBe(seen);
  await Bun.sleep(300);
  const [drag_on, seen_next] = await told_on(() => page.mouse.move(x + 60, y));
  expect(drag_on).toBe(seen_next);
  expect(seen_next).not.toBe(seen);
  await k.kill();
});

test.concurrent("a folded card is a line with its title until the user opens it, and its picture is asked for only while it is open", async () => {
  const k = await Monland.up();
  await installed(k, "viewer", { watcher: k.mon });
  const page = await open(k, "/m/" + k.mon);
  const asked: string[] = [];
  page.on("request", (req) => req.url().includes("/picture") && asked.push(req.url()));
  await shows(k, "viewer", { title: "Browsing example.com", folded: true, blocks: [{ $: "live", width: 400, height: 300, takes: [], spots: [] }, { $: "buttons", buttons: [{ action: "go", label: "Go", look: "plain" }] }] });
  const [line, card] = [page.getByRole("button", { name: "Browsing example.com" }), page.getByRole("group", { name: "Browsing example.com", exact: true })];
  await line.waitFor();
  await Bun.sleep(500);
  expect([asked.length, await card.getByRole("button", { name: "Go" }).count(), ((await card.boundingBox())?.height ?? 0) < 60]).toEqual([0, 0, true]);
  await press(line);
  await card.locator("img").waitFor();
  await press(card.getByRole("button", { name: "Go" }));
  await until("the button's act", async () => await said(k, '[Addon viewer] go {}') === 1);
  await press(line);
  await card.locator("img").waitFor({ state: "detached" });
  const before = asked.length;
  await Bun.sleep(1000);
  expect(asked.length - before).toBe(0);
  await k.kill();
});

test.concurrent("what a password manager fills in by itself as a live picture opens isn't sent, what the user picks from it is", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  const page = await open(k, "/m/" + k.mon);
  const spot = { x: 0.1, w: 0.5, h: 0.2, focused: false };
  const spots = [{ ...spot, key: "user", kind: "text" as const, label: "User", y: 0.1, fill: "username" as const }, { ...spot, key: "pass", kind: "password" as const, label: "Password", y: 0.5, fill: "current-password" as const }];
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "live", width: 400, height: 300, takes: ["tap", "text", "key"], spots }] });
  const live = page.getByRole("group", { name: "Page, live" });
  await live.locator("input").nth(1).waitFor();
  const fill = (text: string, focus = false) => live.evaluate((el, [value, goes]) => {
    goes && el.querySelector("input")?.focus();
    el.querySelectorAll("input").forEach((x) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(x, value);
      x.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }, [text, focus] as const);
  await fill("unasked");
  await fill("unasked", true);
  await Bun.sleep(300);
  await fill("picked");
  await until("both there", () => did(k, "viewer").length >= 2);
  expect((did(k, "viewer") as Array<{ text?: string; spot?: string }>).map((x) => x.spot + " " + x.text)).toEqual(["user picked", "pass picked"]);
  await k.kill();
});

type Spots = Extract<Card["blocks"][number], { $: "live" }>["spots"];
type Typed = { $: string; text?: string; key?: string; spot?: string; run?: string };

async function fielded(as = PHONE) {
  const k = await Monland.up();
  await installed(k, "viewer");
  const page = await open(k, "/m/" + k.mon, as);
  const inputs = () => did(k, "viewer") as Typed[];
  let n = 0;
  return {
    k, page,
    run: () => inputs().at(-1)?.run,
    show: async (on: string, labels: string[], run?: string) => {
      const spots: Spots = labels.map((label, at) => ({ key: label, kind: label === "Password" ? "password" : "text", label, x: 0.05 + at * 0.23, y: 0.1, w: 0.2, h: 0.2, focused: label === on }));
      await shows(k, "viewer", { title: "Page", blocks: [{ $: "text", text: "word " + ++n }, { $: "live", width: 400, height: 300, takes: ["tap", "drag", "text", "key"], spots, run }] });
      await page.getByText("word " + n, { exact: true }).waitFor();
      await page.getByRole("group", { name: "Page, live" }).locator("img").waitFor();
    },
    field: (label: string) => page.getByRole("textbox", { name: label, exact: true }),
    keyboard_in: () => page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
    typed: async (letters: number) => {
      const all = () => inputs().filter((x) => x.$ !== "tap");
      await until("what was typed", () => all().length >= letters);
      return [...Map.groupBy(all(), (x) => x.run)].map(([, run]) => run.map((x) => x.text ?? x.key).join("") + " in " + [...new Set(run.map((x) => x.spot))].join());
    },
  };
}

test.concurrent("a phone's keyboard stays as the page goes from field to field of one kind, a field that goes away under it too, and moves to one of another kind once the typing stops", async () => {
  const { k, page, run, show, field, keyboard_in, typed } = await fielded();
  await show("none", ["One", "Two", "Three"]);
  await field("One").tap();
  await page.evaluate(() => addEventListener("focusout", () => document.body.setAttribute("data-left", "")));
  await page.keyboard.type("4");
  await typed(1);
  await show("One", ["One", "Two", "Three"], run());
  await show("Two", ["One", "Two", "Three"], run());
  await page.keyboard.type("1");
  await show("Two", ["Two", "Three"], run());
  await Bun.sleep(1200);
  await page.keyboard.type("9");
  expect([await keyboard_in(), await page.locator("body[data-left]").count()]).toEqual(["One", 0]);
  await typed(3);

  let types = true;
  const typing = (async () => {
    while (types) {
      await page.keyboard.type("2");
      await Bun.sleep(50);
    }
  })();
  await show("Password", ["Password"], run());
  await Bun.sleep(1200);
  expect(await keyboard_in()).toBe("One");
  types = false;
  await typing;
  await page.evaluate(() => {
    const till = performance.now() + 1500;
    while (performance.now() < till) {
      performance.mark("still");
    }
  });
  await Bun.sleep(100);
  expect(await keyboard_in()).toBe("One");
  await until("the password's keyboard", async () => await keyboard_in() === "Password");
  await page.keyboard.type("x");
  await until("the last letter", async () => (await typed(4)).length === 1 && (await typed(4))[0].includes("x"));
  expect((await typed(4))[0].replace(/2+/, "2")).toBe("4192x in One,Two,Password");
  await k.kill();
});

test.concurrent("Tab goes to the page, which knows where its focus is, and leaves the picture after as many as it has fields", async () => {
  const { k, page, show, field, keyboard_in, typed } = await fielded(DESK);
  await show("none", ["Name", "Street", "Password"]);
  await field("Name").click();
  await page.keyboard.type("Ann");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Main");
  await page.keyboard.press("Tab");
  await page.keyboard.type("x");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("5");
  expect(await typed(12)).toEqual(["AnnTabMainTabxShift+Tab5 in Name"]);

  const in_picture = () => page.evaluate(() => document.activeElement?.closest("[aria-label='Page, live']") !== null);
  for (let k = 0; k < 3; k++) {
    await page.keyboard.press("Tab");
    expect(await in_picture()).toBe(true);
  }
  await page.keyboard.press("Tab");
  expect(await in_picture()).toBe(false);
  for (let k = 0; k < 2; k++) {
    await page.keyboard.press("Shift+Tab");
    expect(await in_picture()).toBe(true);
  }

  await field("Street").click();
  for (let k = 0; k < 4; k++) {
    await page.keyboard.press("Shift+Tab");
  }
  expect(await keyboard_in()).toBe("Page, live");
  await k.kill();
});

test.concurrent("on a link that drops, what is done in a live picture gets there once and in order, be it the way there or the answer that is lost", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  await show("Name", ["Name", "Street", "Password"]);
  await field("Name").click();
  await page.keyboard.type("5");
  await typed(1);
  for (const reaches of [false, true]) {
    let down = true;
    await page.route("**/input", async (route) => {
      reaches && down && await route.fetch();
      await (down ? route.abort() : route.continue());
    });
    await page.keyboard.press("Tab");
    await page.keyboard.type("6");
    await page.keyboard.press("Enter");
    await page.keyboard.type("7");
    const says = page.getByText("Waiting… What you typed is kept.");
    const top = async () => (await field("Name").boundingBox())?.y;
    const before = await top();
    await says.waitFor();
    expect(await top()).toBe(before);
    down = false;
    await says.waitFor({ state: "detached" });
    await typed(reaches ? 9 : 5);
    await page.unroute("**/input");
  }
  await Bun.sleep(700);
  expect(await typed(9)).toEqual(["5Tab6Enter7Tab6Enter7 in Name"]);
  expect(await page.getByText("Can't reach the server.").count()).toBe(0);
  await k.kill();
});

test.concurrent("on a slow link, neither what the user does nor a newer picture waits for an answer still on its way, and an older picture that comes late isn't shown", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  const { promise: link, resolve: arrives } = Promise.withResolvers<undefined>();
  const on_its_way = new Set<string>();
  let slow = false;
  await page.route(/\/(input|picture\?.*)$/, async (route) => {
    // the app asks for two pictures at once while the link takes longer to answer than to bring one, and the second ask still waits
    const response = await route.fetch({ url: route.request().url().replace("&spare", "") });
    await Bun.sleep(200);
    const what = route.request().method();
    if (slow && !on_its_way.has(what) && response.status() === 200) {
      on_its_way.add(what);
      await link;
    }
    await route.fulfill({ response });
  });
  await show("Name", ["Name"]);
  await field("Name").click();
  await page.keyboard.type("4");
  await typed(1);
  const shows_typed = async (letter: string) => (await page.getByRole("group", { name: "Page, live" }).locator("img").evaluate((img: HTMLImageElement) => fetch(img.src).then((x) => x.text()))).includes(";" + letter + " on ");
  await until("the picture of 4", () => shows_typed("4"));

  slow = true;
  await page.keyboard.type("5");
  await until("both answers on their way", () => on_its_way.size === 2);
  await page.keyboard.type("6");
  await until("the picture of 6", () => shows_typed("6"), 3000);
  expect(await typed(3)).toEqual(["456 in Name"]);
  arrives(undefined);
  await Bun.sleep(300);
  expect(await shows_typed("6")).toBe(true);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await k.kill();
});

for (const [but, first_ms, may_wait] of [["", 10, /^$/], [", but the third after a slow first answer", 150, /^3?$/]] as const) {
  test.concurrent("on a link that brings one picture at a time, none is asked for that would wait behind another" + but, async () => {
    const { k, page, show, field } = await fielded(DESK);
    await page.evaluate((first_ms) => {
      const real = window.fetch.bind(window);
      let [answered, came, coming, last] = [0, 0, 0, Promise.resolve()];
      const waited: number[] = [];
      window.fetch = Object.assign(async (...asked: Parameters<typeof fetch>) => {
        const [at] = asked;
        const began = performance.now();
        const res = await real(...asked);
        if (typeof at !== "string" || !at.includes("/picture") || res.status !== 200) {
          return res;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        answered++;
        coming++ > 0 && waited.push(answered);
        const before = last;
        const body = new ReadableStream({
          start: (to) => {
            last = before.then(() => new Promise((ok) => setTimeout(ok, 200))).then(() => {
              to.enqueue(bytes);
              to.close();
              coming--;
              document.body.setAttribute("data-came", String(++came));
              document.body.setAttribute("data-waited", waited.join(" "));
            });
          },
        });
        const headers = new Headers(res.headers);
        // the answer took as long as the link says, however busy this computer is
        headers.set("x-waited", String(performance.now() - began - (answered === 1 ? first_ms : 10)));
        return new Response(body, { headers });
      }, real);
    }, first_ms);
    await show("Name", ["Name"]);
    await field("Name").click();
    await until("ten pictures", async () => {
      await page.keyboard.type("a");
      return Number(await page.locator("body").getAttribute("data-came")) >= 10;
    });
    expect(await page.locator("body").getAttribute("data-waited")).toMatch(may_wait);
    await k.kill();
  });
}

test.concurrent("a picture that never comes is asked for again", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  let [loses, lost] = [false, 0];
  await page.route(/\/picture\?/, async (route) => {
    const response = await route.fetch();
    if (loses && response.status() === 200) {
      [loses, lost] = [false, lost + 1];
    } else {
      await route.fulfill({ response });
    }
  });
  await show("Name", ["Name"]);
  await field("Name").click();
  await page.keyboard.type("a");
  await typed(1);
  const picture = () => page.getByRole("group", { name: "Page, live" }).locator("img").getAttribute("src");
  await Bun.sleep(1500);
  const before = await picture();
  loses = true;
  await page.keyboard.type("b");
  await until("one to be lost", () => lost === 1);
  await until("the letter's picture", async () => await picture() !== before);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await k.kill();
}, 60e3);

test.concurrent("a note over the picture stands at the field the user is in, above it where there is no room below, and at the top with no field", async () => {
  const { k, page, field } = await fielded();
  const spot = (label: string, y: number) => ({ key: label, kind: "text" as const, label, x: 0.1, y, w: 0.8, h: 0.1, focused: false });
  const live = (note?: string): Card["blocks"] => [{ $: "live", width: 480, height: 640, takes: ["tap", "text", "key"], spots: [spot("Name", 0.4), spot("Street", 0.85)], note }];
  await shows(k, "viewer", { title: "Page", blocks: live() });
  const [picture, note] = [page.getByRole("group", { name: "Page, live" }), page.getByRole("group", { name: "Page, live" }).getByRole("status")];
  await picture.locator("img").waitFor();
  expect(await note.count()).toBe(0);
  await shows(k, "viewer", { title: "Page", blocks: live("It goes nowhere.") });
  await note.getByText("It goes nowhere.").waitFor();
  const box = async (at: Locator) => await at.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
  const from = async (at: Locator) => (await box(note)).y - (await box(at)).y;
  const near = (px: number) => px > 0 && px < 16;
  expect(near(await from(picture))).toBe(true);
  await field("Name").tap();
  await until("it below the field", async () => near(await from(field("Name")) - (await box(field("Name"))).height));
  await field("Street").tap();
  await until("it above the field", async () => near(-await from(field("Street")) - (await box(note)).height));
  await k.kill();
});

for (const [what, height, y, h] of [["fills the picture", 640, 0, 1], ["stands in a picture hardly higher than itself", 120, 0.23, 0.54]] as const) {
  test.concurrent("a note is there to read, whole, at a field that " + what, async () => {
    const { k, page, field } = await fielded();
    const live = (note?: string): Card["blocks"] => [{ $: "live", width: 280, height, takes: ["tap", "text", "key"], spots: [{ key: "Name", kind: "text", label: "Name", x: 0.1, y, w: 0.8, h, focused: false }], note }];
    await shows(k, "viewer", { title: "Page", blocks: live() });
    await field("Name").tap();
    await shows(k, "viewer", { title: "Page", blocks: live("What you type now goes nowhere. Choose a field to go on.") });
    const note = page.getByRole("status").filter({ hasText: "goes nowhere" });
    await note.waitFor();
    await until("all of it in view", () => note.evaluate((el) => new Promise<boolean>((done) => new IntersectionObserver(([seen]) => done(seen.intersectionRatio > 0.99)).observe(el))));
    await k.kill();
  });
}

test.concurrent("what was typed after a tap goes nowhere when the tap is refused, on its way already or not, and so does what is typed next, until a field is chosen", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  const { promise: refused, resolve: refuse } = Promise.withResolvers<undefined>();
  const told: string[] = [];
  let refuses = false;
  await page.route("**/input", async (route) => {
    told.push(route.request().postData() ?? "");
    if (refuses && told.at(-1)?.includes('"tap"')) {
      await refused;
      await route.fulfill({ status: 400, json: { error: "This picture is gone." } });
    } else {
      await route.continue();
    }
  });
  await show("Name", ["Name", "Street"]);
  await field("Name").click();
  await page.keyboard.type("4");
  await typed(1);
  refuses = true;
  const street = await awake(field("Street"));
  await page.mouse.click(street.x, street.y);
  await until("the tap on its way", () => told.at(-1)?.includes('"tap"'));
  await page.keyboard.type("5");
  await until("what was typed on its way", () => told.at(-1)?.includes('"5"'));
  await page.keyboard.type("6");
  refuse(undefined);
  await page.getByText("This picture is gone.").first().waitFor();
  refuses = false;
  await page.keyboard.type("7");
  await typed(2);
  await field("Name").click();
  await page.keyboard.type("8");
  const [before, nowhere, after] = await typed(3);
  expect([before, after]).toEqual(["4 in Name", "8 in Name"]);
  expect(nowhere).toMatch(/^7 in (?!Name$|Street$)/);
  await k.kill();
});

test.concurrent("what is typed on a card put anew under its key gets there while an answer of the one before is on its way", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  const { promise: link, resolve: arrives } = Promise.withResolvers<undefined>();
  await page.route("**/input", async (route) => {
    const response = await route.fetch();
    route.request().postData()?.includes('"text":"4"') === true && await link;
    await route.fulfill({ response });
  });
  await show("Name", ["Name"]);
  await field("Name").click();
  await page.keyboard.type("4");
  await typed(1);
  const picture = () => page.getByRole("group", { name: "Page, live" }).locator("img").getAttribute("src");
  await Bun.sleep(300);
  const before = await picture();
  const spots: Spots = [{ key: "Name", kind: "text", label: "Name", x: 0.05, y: 0.1, w: 0.2, h: 0.2, focused: true }];
  const [t, card] = [tag(), { key: "c", title: "Page", waits: false, folded: false, blocks: [{ $: "text", text: "word 1" }, { $: "live", width: 400, height: 300, takes: ["tap", "drag", "text", "key"], spots }] }];
  const frame = { n: 500, type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AwAAzgDN1GaQsAAAAABJRU5ErkJggg==" };
  const lines = [{ $: "uncard", id: "u", card: "c" }, { $: "card", id: "r", mon: k.mon, card }, { $: "frame", card: "c", ...frame }];
  await fake.next(t + ": go", { what: "tool", calls: [["viewer__say", { line: lines.map((x) => JSON.stringify(x)).join("\n"), waits: false }]] });
  await k.tell(t + ": go");
  await until("the new card's picture", async () => await picture() !== before);
  await rests(page);
  await field("Name").click();
  await page.keyboard.type("5");
  await Bun.sleep(300);
  arrives(undefined);
  await until("the 5", () => (did(k, "viewer") as Typed[]).some((x) => x.text === "5"), 5000);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await k.kill();
});

test.concurrent("still live pictures open in two windows leave the rest of the app its connections", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  const one = await open(k, "/m/" + k.mon, DESK);
  const two = await one.context().newPage();
  await two.goto(k.url + "/m/" + k.mon);
  for (const key of ["a", "b"]) {
    await shows(k, "viewer", { key, title: "Page " + key, blocks: [{ $: "live", width: 200, height: 100, takes: ["tap"], spots: [] }] });
  }
  for (const page of [one, two]) {
    await until("both live", async () => await page.getByRole("group", { name: /^Page \w, live$/ }).count() === 2);
  }
  await Bun.sleep(2500);
  expect(await one.evaluate(async () => {
    const answer = fetch("/api/addons").then(() => "answered");
    return await Promise.race([answer, new Promise((ok) => setTimeout(() => ok("waits"), 5000))]);
  })).toBe("answered");
  await k.kill();
});

test.concurrent("a button of a card waits for what was typed in its live picture, and isn't pressed when that never arrives", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  const page = await open(k, "/m/" + k.mon, DESK);
  // Chrome may let the first requests after a route is set go past it
  let answer = (route: Route) => route.continue();
  await page.route("**/input", (route) => answer(route));
  const spots: Spots = [{ key: "Name", kind: "text", label: "Name", x: 0.1, y: 0.1, w: 0.5, h: 0.2, focused: true }];
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "live", width: 400, height: 300, takes: ["tap", "text", "key"], spots }, { $: "buttons", buttons: [{ action: "back", label: "Hand back", look: "plain" }] }] });
  await page.getByRole("textbox", { name: "Name", exact: true }).click();
  const { promise: link, resolve: back } = Promise.withResolvers<undefined>();
  let pressed = false;
  page.on("request", (r) => (pressed ||= r.method() === "POST" && /\/cards\/[^/]+$/.test(r.url())));
  answer = async (route) => {
    await link;
    await route.continue();
  };
  await page.keyboard.type("5");
  await page.getByRole("button", { name: "Hand back" }).click();
  await Bun.sleep(300);
  expect(pressed).toBe(false);
  back(undefined);
  await until("the button's turn", () => pressed);
  expect((did(k, "viewer") as Typed[]).at(-1)?.text).toBe("5");

  pressed = false;
  const { promise: refused, resolve: refuse } = Promise.withResolvers<undefined>();
  answer = async (route) => {
    await refused;
    await route.fulfill({ status: 400, json: { error: "This picture is gone." } });
  };
  await page.getByRole("textbox", { name: "Name", exact: true }).click();
  await page.keyboard.type("6");
  await page.getByRole("button", { name: "Hand back" }).click();
  refuse(undefined);
  await page.getByText("This picture is gone.").first().waitFor();
  await Bun.sleep(300);
  expect(pressed).toBe(false);
  await page.getByRole("button", { name: "Hand back" }).click();
  await until("the button's turn again", () => pressed);
  await k.kill();
});

test.concurrent("once the server refuses what was done in a live picture, what is typed goes to no field until the user goes to one", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  await show("Name", ["Name", "Street", "Password"]);
  let refuses = false;
  await page.route("**/input", async (route) => {
    const refused = refuses;
    refuses = false;
    await (refused ? route.fulfill({ status: 400, json: { error: "This picture is gone." } }) : route.continue());
  });
  await field("Name").click();
  await page.keyboard.type("5");
  await typed(1);
  refuses = true;
  await page.keyboard.press("Tab");
  await page.getByText("This picture is gone.").first().waitFor();
  await page.keyboard.type("6");
  await page.keyboard.press("Tab");
  await page.keyboard.type("7");
  expect((await typed(4))[1]).toMatch(/^6Tab7 in (?!Name|Street|Password)/);
  await field("Street").click();
  await page.keyboard.type("8");
  expect((await typed(5))[2]).toBe("8 in Street");
  await k.kill();
});

test.concurrent("a card opened again while the app couldn't reach the server shows none of its old picture, and what is typed in the new one arrives", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  await show("Name", ["Name"]);
  await page.context().setOffline(true);
  await k.crash();
  await k.start();
  const { promise: link, resolve: back } = Promise.withResolvers<undefined>();
  await page.route("**/picture*", async (route) => {
    await link;
    await route.continue();
  });
  const spots: Spots = [{ key: "Street", kind: "text", label: "Street", x: 0.1, y: 0.1, w: 0.5, h: 0.2, focused: false }];
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "text", text: "opened again" }, { $: "live", width: 400, height: 300, takes: ["tap", "text"], spots }] });
  await until("the card again", async () => (await k.state()).cards.length === 1);
  await page.context().setOffline(false);
  await page.getByText("opened again", { exact: true }).waitFor();
  const picture = page.getByRole("group", { name: "Page, live" }).locator("img");
  expect(await picture.count()).toBe(0);
  back(undefined);
  await picture.waitFor();
  await field("Street").click();
  await page.keyboard.type("5");
  expect(await typed(1)).toEqual(["5 in Street"]);
  await k.kill();
});

const NOWHERE = "What you type now goes nowhere. Choose a field to go on.";

async function opened_again({ k, page }: { k: Monland; page: Page }, fields: Array<[key: string, label: string]>): Promise<(without_picture?: () => Promise<void>) => Promise<void>> {
  const { promise: link, resolve: back } = Promise.withResolvers<undefined>();
  await page.routeWebSocket("**/ws*", async (ws) => {
    await Promise.all([link, Bun.sleep(1500)]);
    ws.connectToServer();
  });
  let [n, held] = [0, false];
  // a picture that moves all the time
  await page.route("**/picture*", async (route) => {
    await Bun.sleep(100);
    const url = new URL(route.request().url());
    url.searchParams.set("has", "");
    url.searchParams.set("screen", crypto.randomUUID());
    const response = await route.fetch({ url: url.href }).catch(() => null);
    if (response === null) {
      await route.abort();
      return;
    }
    await until("a picture let through", () => !held);
    const [opening, of] = (response.headers()["x-frame"] ?? "").split(".");
    await route.fulfill({ response, headers: { ...response.headers(), "x-frame": [opening, of, 1000 + ++n].join(".") } });
  });
  await k.crash();
  await k.start();
  const spots: Spots = fields.map(([key, label], at) => ({ key, kind: label === "Email" ? "text" : "password", label, x: 0.05 + at * 0.23, y: 0.1, w: 0.2, h: 0.2, focused: false }));
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "text", text: "opened again" }, { $: "live", width: 400, height: 300, takes: ["tap", "text", "key"], spots }] });
  const picture = page.getByRole("group", { name: "Page, live" }).locator("img");
  await until("no picture", async () => await picture.count() === 0);
  expect(await page.getByText("opened again", { exact: true }).count()).toBe(0);
  return async (without_picture) => {
    held = without_picture !== undefined;
    back(undefined);
    await page.getByText("opened again", { exact: true }).waitFor();
    await without_picture?.();
    held = false;
    await picture.waitFor();
  };
}

test.concurrent("a card opened again shows no picture until the app knows it, doesn't keep a slow link from opening, and takes no letter until the user goes to a field, which it says", async () => {
  const { k, page, show } = await fielded(DESK);
  const spot = (key: string, label: string, at: number, on: string) => ({ key, kind: "password" as const, label, x: 0.05 + at * 0.23, y: 0.1, w: 0.2, h: 0.2, focused: key === on });
  const fields = (on: string, run?: string) => shows(k, "viewer", { title: "Page", blocks: [{ $: "text", text: "in " + on }, { $: "live", width: 400, height: 300, takes: ["tap", "text", "key"], spots: [spot("k0", "Password", 0, on), spot("k1", "Repeat password", 1, on)], run }] });
  await show("none", ["Name"]);
  await fields("k0");
  await page.getByText("in k0", { exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Password", exact: true }).click();
  await page.keyboard.press("Tab");
  const typed = () => (did(k, "viewer") as Typed[]).filter((x) => x.$ !== "tap");
  await until("the Tab", () => typed().length === 1);
  await fields("k1", typed()[0].run);
  await page.getByText("in k1", { exact: true }).waitFor();
  await Bun.sleep(1200);
  await page.keyboard.type("a");
  await until("a letter", () => typed().length === 2);

  const back = await opened_again({ k, page }, [["k0", "Password"], ["k1", "Email"]]);
  await back();
  await page.getByText(NOWHERE).waitFor();
  await page.keyboard.type("b");
  await page.getByRole("textbox", { name: "Password", exact: true }).click();
  await page.getByText(NOWHERE).waitFor({ state: "detached" });
  await page.keyboard.type("c");
  await until("the next letter", () => typed().length > 2);
  expect(typed().slice(2).map((x) => x.text + " in " + x.spot)).toEqual(["c in k0"]);
  await k.kill();
});

test.concurrent("a card that is gone for a moment as Monland restarts says once it is back, under another key too, that what is typed goes nowhere, until the user goes to a field or elsewhere", async () => {
  const { k, page, show, field, typed } = await fielded(DESK);
  await show("none", ["Name"]);
  await field("Name").click();
  const live = page.getByRole("group", { name: "Page, live" });
  const restart = async (key: string) => {
    await k.crash();
    await k.start();
    await live.waitFor({ state: "detached" });
    const spots: Spots = [{ key: "Name", kind: "text", label: "Name", x: 0.1, y: 0.1, w: 0.5, h: 0.2, focused: true }];
    await shows(k, "viewer", { key, title: "Page", blocks: [{ $: "live", width: 400, height: 300, takes: ["tap", "text"], spots }] });
    await live.locator("img").waitFor();
  };
  await restart("c");
  await page.getByText(NOWHERE).waitFor();
  await page.keyboard.type("b");
  await field("Name").click();
  await page.getByText(NOWHERE).waitFor({ state: "detached" });
  await page.keyboard.type("c");
  expect(await typed(1)).toEqual(["c in Name"]);
  await restart("d");
  await page.getByText(NOWHERE).waitFor();
  await page.getByRole("textbox", { name: "Message Monland" }).click();
  await page.getByText(NOWHERE).waitFor({ state: "detached" });
  await k.kill();
}, 60000);

test.concurrent("a card opened again whose picture doesn't come says that, and only once it has come to choose a field", async () => {
  const { k, page, show, field } = await fielded(DESK);
  await show("none", ["Name"]);
  await field("Name").click();
  let fails = true;
  await page.route("**/picture*", (route) => (fails ? route.abort() : route.continue()));
  await page.context().setOffline(true);
  await k.crash();
  await k.start();
  const spots: Spots = [{ key: "Name", kind: "text", label: "Name", x: 0.1, y: 0.1, w: 0.5, h: 0.2, focused: true }];
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "text", text: "opened again" }, { $: "live", width: 400, height: 300, takes: ["tap", "text"], spots }] });
  await until("the card again", async () => (await k.state()).cards.length === 1);
  await page.context().setOffline(false);
  await page.getByText("opened again", { exact: true }).waitFor();
  await page.getByText("The picture doesn't come. Trying again…").waitFor();
  expect(await page.getByText(NOWHERE).count()).toBe(0);
  fails = false;
  await page.getByText(NOWHERE).waitFor();
  expect(await page.getByRole("group", { name: "Page, live" }).locator("img").count()).toBe(1);
  await k.kill();
});

test.concurrent("a tap before the picture has come on a card that takes no typing says nothing of typing", async () => {
  const { k, page } = await fielded(DESK);
  const { promise: link, resolve: back } = Promise.withResolvers<undefined>();
  await page.route("**/picture*", async (route) => {
    await link;
    await route.continue();
  });
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "live", width: 400, height: 300, takes: ["tap"], spots: [] }] });
  const live = page.getByRole("group", { name: "Page, live" });
  await live.click();
  expect(await live.locator("img").count()).toBe(0);
  await Bun.sleep(300);
  expect(await page.getByText(NOWHERE).count()).toBe(0);
  back(undefined);
  await live.locator("img").waitFor();
  await live.click();
  await until("the tap", () => did(k, "viewer").length === 1);
  expect(await page.getByText(NOWHERE).count()).toBe(0);
  await k.kill();
});

test.concurrent("a tap on a card opened again that has no picture yet chooses no field, and it says so until the user goes to one", async () => {
  const { k, page, show, field } = await fielded(DESK);
  await show("none", ["Name"]);
  const back = await opened_again({ k, page }, [["k0", "Password"], ["k1", "Email"]]);
  await back(async () => {
    await page.getByRole("group", { name: "Page, live" }).click();
    await page.getByText(NOWHERE).waitFor();
  });
  await page.keyboard.type("b");
  expect(await page.getByText(NOWHERE).count()).toBe(1);
  await field("Password").click();
  await page.getByText(NOWHERE).waitFor({ state: "detached" });
  await page.keyboard.type("c");
  await until("the next letter", () => (did(k, "viewer") as Typed[]).some((x) => x.text === "c"));
  expect((did(k, "viewer") as Typed[]).filter((x) => x.$ !== "tap").map((x) => x.text + " in " + x.spot)).toEqual(["c in k0"]);
  await k.kill();
});

test.concurrent("no part of a word typed as a card without fields is opened again arrives without the rest", async () => {
  const { k, page, show } = await fielded(DESK);
  await show("none", []);
  const box = page.getByRole("textbox", { name: "Type into Page" });
  await box.click();
  const back = await opened_again({ k, page }, []);
  await page.getByText(NOWHERE).waitFor();
  await back(async () => {
    await box.click({ force: true });
    await page.keyboard.type("he");
  });
  await page.keyboard.type("llo");
  await box.click();
  await page.keyboard.type("!");
  await until("the last letter", () => (did(k, "viewer") as Typed[]).some((x) => x.text === "!"));
  expect(did(k, "viewer")).toHaveLength(1);
  await k.kill();
});

test.concurrent("what a password manager fills in by itself as a card is opened again isn't sent", async () => {
  const { k, page, show, field } = await fielded(DESK);
  await show("none", ["Password"]);
  await field("Password").click();
  await Bun.sleep(300);
  const back = await opened_again({ k, page }, [["Password", "Password"]]);
  await back();
  const fill = (text: string) => field("Password").evaluate((el: HTMLInputElement, value) => {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
  await fill("unasked");
  await Bun.sleep(300);
  await fill("picked");
  await until("what the user picked", () => (did(k, "viewer") as Typed[]).some((x) => x.text === "picked"));
  expect((did(k, "viewer") as Typed[]).flatMap((x) => x.text ?? [])).toEqual(["picked"]);
  await k.kill();
});

test.concurrent("a finger drawn sideways over a text field goes nowhere, one drawn beside it is a drag", async () => {
  const { k, page, show, field } = await fielded();
  await show("Name", ["Name", "Street"]);
  const at = await field("Street").boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
  const cdp = await page.context().newCDPSession(page);
  const swipes = async (y: number) => {
    const touch = (type: string, x?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: x === undefined ? [] : [{ x, y }] });
    await touch("touchStart", at.x + 5);
    await touch("touchMove", at.x + 30);
    await touch("touchMove", at.x + 50);
    await touch("touchEnd");
  };
  await swipes(at.y + at.height / 2);
  await swipes(at.y + 2 * at.height);
  await until("the drag", () => did(k, "viewer").length >= 3);
  expect((did(k, "viewer") as Array<{ $: string; at?: string; y?: number }>).filter((x) => x.at === "down").map((x) => (x.y ?? 0) > 0.3)).toEqual([true]);
  await k.kill();
});

test.concurrent("a letter typed into a word where the user tapped takes none of the others away", async () => {
  const { k, page, show, field, typed } = await fielded();
  await show("Name", ["Name"]);
  await field("Name").tap();
  await page.keyboard.type("Barclona");
  await field("Name").evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
  await field("Name").tap({ position: { x: 5, y: 5 } });
  await page.keyboard.type("e");
  expect((await typed(9)).join()).toBe("Barclona in Name,e in Name");
  await k.kill();
});

test.concurrent("a user who leaves the window for the code and comes back goes on in the same run", async () => {
  const { k, page, run, show, field, typed } = await fielded();
  await show("none", ["One", "Two"]);
  await field("One").tap();
  await page.keyboard.type("4");
  await typed(1);
  await show("Two", ["One", "Two"], run());
  await field("One").evaluate((el) => {
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  await page.keyboard.type("1");
  expect((await typed(2)).length).toBe(1);
  await k.kill();
});

test.concurrent("a phone's keyboard leaves the field it opened for in view, in a card taller than what it leaves of the chat as a reply grows, and the chat is at its end again once it closes", async () => {
  const k = await Monland.up();
  await installed(k, "viewer");
  const page = await open(k, "/m/" + k.mon);
  const spots = ["Email", "Password"].map((label, n) => ({ key: label, kind: "text" as const, label, x: 0.1, y: 0.1 + n * 0.5, w: 0.8, h: 0.1, focused: false }));
  await shows(k, "viewer", { title: "Page", blocks: [{ $: "live", width: 400, height: 500, takes: ["tap", "text", "key"], spots }, { $: "buttons", buttons: [{ action: "back", label: "Hand back", look: "plain" }] }] });
  const field = page.getByRole("textbox", { name: "Email" });
  const last = page.getByRole("button", { name: "Hand back" });
  const seen = () => field.evaluate((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return top > 100 && document.elementFromPoint(left + width / 2, top + height / 2) === el;
  });
  await field.tap();
  const t = tag();
  // what is left of it is too short to push the field, which is under it, out of view
  await fake.next(t, { what: "reply", text: "word ".repeat(55) });
  // as the keyboard makes it, in the frame in which the reply gets a line longer
  const shorter = page.locator(".talk [data-slot=message-scroller-viewport]").evaluate((chat) => new Promise<void>((done) => {
    let tall = chat.scrollHeight;
    const watch = new MutationObserver(() => {
      const grown = chat.scrollHeight > tall;
      tall = chat.scrollHeight;
      if (grown && chat.textContent.includes("word ".repeat(20))) {
        watch.disconnect();
        document.body.style.height = "520px";
        done();
      }
    });
    watch.observe(chat, { subtree: true, childList: true, characterData: true });
  }));
  await k.tell(t);
  await shorter;
  await until("the field in view", seen);
  await Bun.sleep(400);
  expect(await seen()).toBe(true);
  await page.evaluate(() => { document.body.style.height = ""; });
  await until("the chat at its end", async () => ((await last.boundingBox())?.y ?? Infinity) < 800);
  await page.locator("button[aria-label='Latest messages'][inert]").waitFor();
  await k.kill();
});

test.concurrent("an addon is installed only after saying where its code comes from and that it runs with the user's access, then set, turned off, updated and removed", async () => {
  const k = await Monland.up();
  const dir = example("helper");
  const page = await open(k, "/settings");
  const confirm = async (title: string, button: string) => {
    await press(page.getByRole("alertdialog", { name: title }).getByRole("button", { name: button, exact: true }));
    await page.getByRole("alertdialog").waitFor({ state: "detached" });
  };
  const rows = async () => ((await k.api("GET", "/api/addons")).json as { addons: Array<{ id: string; on: boolean; settings: unknown }> }).addons.filter((x) => x.id === "helper");
  await page.getByRole("textbox", { name: "The repo's address" }).fill(dir);
  await press(page.getByRole("button", { name: "Install", exact: true }));
  const asked = page.getByRole("alertdialog", { name: "Install this addon?" });
  await asked.getByText("Its code comes from " + dir).waitFor();
  await asked.getByText("runs on the server's computer with your access").waitFor();
  await confirm("Install this addon?", "Cancel");
  expect(await rows()).toEqual([]);
  await press(page.getByRole("button", { name: "Install", exact: true }));
  await confirm("Install this addon?", "Install");

  await press(page.getByRole("button", { name: /^Example\s*Running/ }));
  await page.getByText("Sends the text out.").waitFor();
  await page.getByRole("textbox", { name: "Greeting" }).fill("hey");
  const token = page.getByLabel("Token", { exact: true });
  const eye = page.getByRole("button", { name: "Show what you typed in Token" });
  expect(await eye.isDisabled()).toBe(true);
  await token.fill("tok-1");
  await press(eye);
  expect(await token.getAttribute("type")).toBe("text");
  expect(await rows()).toMatchObject([{ settings: [{ value: "hey" }, { set: false }, {}] }]);

  const desk = await open(k, "/settings", DESK);
  await desk.getByRole("button", { name: /^Example\s*Running/ }).click();
  const half = desk.getByLabel("Token", { exact: true });
  await half.fill("half");
  const field = desk.locator("[data-slot=input-group]", { has: half });
  const { edge, y } = await field.evaluate((el) => ({ edge: el.clientWidth, y: el.clientHeight / 2 }));
  await field.click({ position: { x: edge - 3, y } });
  await field.click({ position: { x: edge, y } });
  await desk.keyboard.type("way");
  expect([await half.inputValue(), await half.getAttribute("type")]).toEqual(["halfway", "password"]);
  expect(await rows()).toMatchObject([{ settings: [{ value: "hey" }, { set: false }, {}] }]);
  await desk.context().close();

  await token.press("Tab");
  await eye.press("Enter");
  expect(await token.getAttribute("type")).toBe("password");
  await eye.press("Enter");
  expect(await rows()).toMatchObject([{ settings: [{ value: "hey" }, { set: false }, {}] }]);
  await page.getByRole("button", { name: "Remove Token" }).waitFor({ state: "detached" });
  await eye.blur();
  await page.getByRole("button", { name: "Remove Token" }).waitFor();
  expect([await token.inputValue(), await token.getAttribute("type")]).toEqual(["", "password"]);
  expect(await rows()).toMatchObject([{ settings: [{ value: "hey" }, { set: true }, {}] }]);

  await press(page.getByRole("switch", { name: "On", exact: true }));
  await page.getByRole("button", { name: /^Example\s*Off/ }).waitFor();
  commit(dir, (m) => Object.assign(m, { name: "Better example" }));
  await press(page.getByRole("button", { name: "Update", exact: true }));
  await page.getByRole("button", { name: /^Better example\s*Off/ }).waitFor();
  await press(page.getByRole("button", { name: "Remove", exact: true }));
  await page.getByRole("alertdialog").getByText("turn it off instead").waitFor();
  await confirm("Remove Better example?", "Remove");
  await page.getByRole("button", { name: /^Better example/ }).waitFor({ state: "detached" });
  expect(await rows()).toEqual([]);
  await k.kill();
});

test.concurrent("a vault whose key was lost can be reset, and only then: the addon stuck on it runs again, its secret not set", async () => {
  const k = await Monland.up();
  await installed(k, "locked", { token: "tok-1" });
  const page = await open(k, "/settings");
  const row = page.getByRole("button", { name: /^Example/ });
  await row.getByText("Running").waitFor();
  expect(await page.getByRole("button", { name: "Reset the vault" }).count()).toBe(0);
  await k.crash();
  fs.writeFileSync(path.join(k.dir, "vault.json"), JSON.stringify({ key: Buffer.alloc(32, 7).toString("base64") }));
  await k.start();

  await page.goto(k.url + "/settings");
  await row.getByText(/^Down: it couldn't start: the secret "setting token" doesn't open/).waitFor();
  await press(page.getByRole("button", { name: "Reset the vault" }));
  await press(page.getByRole("alertdialog", { name: "Reset the vault?" }).getByRole("button", { name: "Reset", exact: true }));
  await row.getByText("Running").waitFor();
  expect(await page.getByRole("button", { name: "Reset the vault" }).count()).toBe(0);
  await press(row);
  expect(await page.getByLabel("Token", { exact: true }).getAttribute("placeholder")).toBe("Not set");
  await k.kill();
});

test.concurrent("the page a check links to shows an addon's cards and settings to a browser that isn't signed in, phone and desktop wide, and does nothing for it", async () => {
  const k = await Monland.up();
  const dir = await installed(k, "seen", { greeting: "hey", token: "tok-1" });
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["addon", { action: "dev", folder: dir }]] });
  await fake.next("in dev from " + dir, { what: "reply", text: t + " runs" });
  await k.tell(t + ": go");
  await until("dev", async () => await said(k, t + " runs") === 1);
  await shows(k, "seen", { title: "Office VPN", blocks: [{ $: "text", text: "To connect it." }, { $: "inputs", fields: [{ $: "secret", key: "psk", label: "VPN password" }] }, { $: "buttons", buttons: [{ action: "save", label: "Save", look: "main" }] }] });
  await until("the card", async () => (await k.state()).cards.length === 1 && !(await k.state()).busy);
  await fake.next(t + ": see", { what: "tool", calls: [["addon", { action: "check", folder: dir }]] });
  await k.tell(t + ": see");
  const link = await until("the link", async () => /http:\S+\/preview\/[\w-]+/.exec((await fake.last("in dev from " + dir)).at(-1)?.text ?? "")?.[0]);

  for (const width of [390, 1440]) {
    const page = await (await k.context(browser, { viewport: { width, height: 900 } })).newPage();
    await page.goto(link);
    const card = page.getByRole("group", { name: "Office VPN" });
    await card.getByLabel("VPN password", { exact: true }).waitFor();
    expect(await page.getByLabel("Greeting").inputValue()).toBe("hey");
    expect(await page.content()).not.toContain("tok-1");
    expect(await cut_off(page.locator("main"))).toBe(false);
    await card.getByRole("button", { name: "Save" }).click();
    await card.getByText("HTTP 401").waitFor();
    expect(await page.context().cookies()).toEqual([]);
    await page.close();
  }
  const own = await open(k, new URL(link).pathname, DESK);
  await own.getByRole("button", { name: "Save" }).click();
  await own.getByRole("group", { name: "Office VPN" }).getByText("HTTP 401").waitFor();
  fs.appendFileSync(path.join(dir, "main.ts"), "const x = ;");
  const late = await (await k.context(browser)).newPage();
  await until("the page to say that what is saved doesn't run", async () => {
    await late.goto(link);
    return await late.getByText("What is saved in its folder now doesn't run. The version before it still does.").waitFor({ timeout: 1000 }).then(() => true, () => false);
  });
  expect((await fetch(k.url + "/api/previews/" + crypto.randomUUID())).status).toBe(404);
  expect((await fetch(k.url + "/api/addons")).status).toBe(401);
  await k.kill();
});

const ROOM = { width: 390, height: 844 };
const HANDED: Card["blocks"] = [
  { $: "text", text: "Sign in, so I can look up your orders." },
  { $: "live", width: 390, height: 700, takes: ["tap", "drag", "scroll", "text", "key"], spots: [{ key: "pass", kind: "password", label: "Password", x: 0.1, y: 0.9, w: 0.8, h: 0.05, focused: false }], screen: { place: "shop.example", done: "back" } },
  { $: "buttons", buttons: [{ action: "save", label: "Save password", look: "plain" }, { action: "back", label: "Hand back", look: "plain" }] },
];

function presses(k: Monland): string[] {
  return kept(k.dir, "viewer", "presses").split("\n").filter(Boolean);
}

function brought_by(press: string): Card["blocks"] {
  return HANDED.map((b) => (b.$ === "live" ? { ...b, screen: { place: "shop.example", done: "back", press } } : b));
}

async function handed(as: BrowserContextOptions = { ...PHONE, viewport: ROOM }, blocks = HANDED) {
  const k = await Monland.up();
  await installed(k, "viewer", { watcher: k.mon });
  const page = await open(k, "/m/" + k.mon, as);
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks });
  const lines = (file: string) => kept(k.dir, "viewer", file).split("\n").filter(Boolean);
  const card = page.getByRole("group", { name: / needs you on /, exact: true });
  const screen = page.getByRole("dialog", { name: "shop.example" });
  return {
    k, page, card, screen,
    show: async () => {
      await press(card.getByRole("button", { name: "Open", exact: true }));
      await screen.getByRole("button", { name: "Full screen" }).tap();
    },
    sheet: async () => await press(card.getByRole("button", { name: "Open", exact: true })),
    sizes: () => lines("sizes"),
    acts: () => lines("acts"),
  };
}

// an iPhone's keyboard: it covers the page, which is as high as before
async function keyboard(page: Page, leaves: number | null): Promise<void> {
  await page.evaluate((to) => {
    to === null ? Reflect.deleteProperty(visualViewport ?? {}, "height") : Object.defineProperty(visualViewport, "height", { configurable: true, value: to });
    visualViewport?.dispatchEvent(new Event("resize"));
  }, leaves);
}

async function box_of(what: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return await what.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
}

test.concurrent("on a phone a card with a screen says which mon needs the user, where and why, with no picture, and its page fills the screen under a bar", async () => {
  const { k, page, card, screen, show, sizes } = await handed();
  let asked = 0;
  page.on("request", (r) => (asked += r.url().includes("/picture") ? 1 : 0));
  const name = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; name: string }> }).mons.find((m) => m.id === k.mon)?.name ?? "";
  await card.getByText(name + " needs you on shop.example").waitFor();
  await card.getByText("Sign in, so I can look up your orders.").waitFor();
  expect(await card.getByRole("button").allInnerTexts()).toEqual(["Open"]);
  await Bun.sleep(300);
  expect([asked, await card.locator("img").count(), await screen.count()]).toEqual([0, 0, 0]);

  await show();
  await screen.locator("img").waitFor();
  await until("it fills the screen", async () => Bun.deepEquals(await box_of(screen), { x: 0, y: 0, ...ROOM }));
  const [picture, bar] = [await box_of(screen.locator("img")), await box_of(screen.locator("header"))];
  expect([picture.x, picture.width, bar.y, bar.height < 60]).toEqual([0, 390, 0, true]);
  expect(await page.getByRole("textbox", { name: /message/i }).count()).toBe(0);
  await until("the room told", () => sizes().length > 0);
  expect(sizes()).toEqual(["390x" + (ROOM.height - bar.height)]);
  await k.kill();
});

const LEAVES: Record<string, (page: Page) => Promise<unknown>> = {
  Close: async (page) => await page.getByRole("button", { name: "Close", exact: true }).dblclick(),
  "the phone's back button": async (page) => await page.goBack(),
};

for (const [how, leave] of Object.entries(LEAVES)) {
  test.concurrent(how + " only shows the chat again: the card still waits and opens again", async () => {
    const { k, page, card, screen, show, sizes, acts } = await handed();
    for (let n = 1; n <= 2; n++) {
      await show();
      await screen.locator("img").waitFor();
      await until("the room told", () => sizes().filter((x) => x !== "none").length === n);
      await leave(page);
      await screen.waitFor({ state: "detached" });
      await until("the room given back", () => sizes().filter((x) => x === "none").length === n);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/m/" + k.mon);
      expect(await card.isVisible()).toBe(true);
    }
    expect(acts()).toEqual([]);
    await k.kill();
  });
}

test.concurrent("Done presses the card's button once, after what was typed, and a double tap no more than once; the card's other buttons stand under the picture", async () => {
  const { k, screen, show, acts } = await handed();
  await show();
  await screen.getByRole("textbox", { name: "Password" }).tap();
  await screen.page().keyboard.type("sesame");
  await screen.getByRole("button", { name: "Save password" }).tap();
  await until("the other button", () => acts().length === 1);
  await screen.getByRole("button", { name: "Done", exact: true }).dblclick();
  await screen.waitFor({ state: "detached" });
  await Bun.sleep(300);
  expect(acts()).toEqual(["save", "back"]);
  expect((did(k, "viewer") as Array<{ text?: string }>).map((x) => x.text ?? "").join("")).toBe("sesame");
  await k.kill();
});

test.concurrent("a screen open as the page is loaded again is open after it, and one whose card ends by itself closes and says why", async () => {
  const { k, page, card, screen, show, acts } = await handed();
  await show();
  await screen.locator("img").waitFor();
  await page.reload();
  await screen.locator("img").waitFor();
  await says(k, "viewer", { $: "uncard", id: "r", card: "c", why: "What needed you is gone from the page." });
  await screen.waitFor({ state: "detached" });
  await page.getByText("What needed you is gone from the page.").waitFor();
  expect([new URL(page.url()).search, await card.count(), acts().length]).toEqual(["", 0, 0]);
  await k.kill();
});

test.concurrent("the phone's keyboard takes from what is seen of the picture, not from its layout, and the field typed in and a note at it stay over it", async () => {
  const [text, live, buttons] = HANDED;
  const noted = [text, { ...live, note: "What you type now goes nowhere." }, buttons] as Card["blocks"];
  const { k, page, screen, show, sizes } = await handed(undefined, noted);
  await show();
  await screen.locator("img").waitFor();
  await until("the room told", () => sizes().length === 1);
  await until("it stands still", async () => (await box_of(screen)).width === ROOM.width);
  const [field, note] = [screen.getByRole("textbox", { name: "Password" }), screen.getByRole("status")];
  const picture = await box_of(screen.locator("img"));
  await field.tap();
  const over = async (what: Locator, till: number) => {
    const [{ y, height }, bar] = [await box_of(what), await box_of(screen.locator("header"))];
    return y >= bar.y + bar.height && y + height <= till && height > 0;
  };
  for (const covers of [true, false]) {
    await (covers ? keyboard(page, 460) : page.setViewportSize({ ...ROOM, height: 460 }));
    await until("the field and its note over the keyboard", async () => await over(field, 460) && await over(note, 460));
    expect((await box_of(screen.locator("img"))).height).toBe(picture.height);
    expect(await screen.getByRole("button", { name: "Save password" }).count()).toBe(0);
    await Bun.sleep(600);
    await (covers ? keyboard(page, null) : page.setViewportSize(ROOM));
    await until("the picture where it was", async () => Bun.deepEquals(await box_of(screen.locator("img")), picture));
    await Bun.sleep(600);
  }
  expect(new Set(sizes()).size).toBe(1);

  await page.setViewportSize({ width: 844, height: 390 });
  await until("the room of the turned phone", () => sizes().at(-1)?.startsWith("844x") === true);
  await k.kill();
});

// closes the sheet, and taps an Open at each spot once the sheet, still on its
// way out, is off it
async function open_as_it_leaves(page: Page, screen: Locator, ...spots: Spot[]): Promise<void> {
  const going = await screen.elementHandle();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await until("Open uncovered", () => page.evaluate((at) => at.every(({ x, y }) => document.elementFromPoint(x, y)?.textContent === "Open"), spots));
  expect(await going?.evaluate((el) => el.isConnected)).toBe(true);
  for (const { x, y } of spots) {
    await page.touchscreen.tap(x, y);
  }
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await until("the sheet gone", async () => await going?.evaluate((el) => !el.isConnected));
}

test.concurrent("Open takes a press as soon as the sheet on its way out is off it, before that has gone", async () => {
  const { k, page, screen, card, sheet } = await handed(undefined, parted(PART));
  await sheet();
  await stands(screen);
  await open_as_it_leaves(page, screen, await middle(page.getByText("Open", { exact: true })));
  await screen.locator("img").waitFor();
  await page.goBack();
  await screen.waitFor({ state: "detached" });
  await card.waitFor();
  await k.kill();
});

test.concurrent("a picture open over a card's sheet goes with the sheet as the card ends, and the chat has no step of either left", async () => {
  const { k, page, screen, sheet } = await handed(undefined, [{ $: "text", text: "![hill](/media/0123456789abcdef.png)" }, ...HANDED.slice(1)]);
  await sheet();
  await stands(screen);
  await screen.getByRole("button", { name: "hill" }).tap();
  await page.getByRole("dialog", { name: "hill" }).waitFor();
  await says(k, "viewer", { $: "uncard", id: "r", card: "c", why: "The shop closed." });
  await until("the chat alone", async () => await page.getByRole("dialog", { name: "hill" }).count() === 0 && new URL(page.url()).search === "");
  await page.goBack();
  await page.waitForURL(k.url + "/");
  await k.kill();
});

test.concurrent("back from a screen opened while another one's sheet was on its way out is the chat, not that sheet", async () => {
  const { k, page, screen, card } = await handed(undefined, parted(PART));
  const other = HANDED.map((b) => (b.$ === "live" ? { ...b, screen: { place: "other.example", done: "back" } } : b));
  await says(k, "viewer", { $: "card", id: "s", mon: k.mon as MonId, card: { key: "d", title: "Sign in to other.example", waits: true, folded: false, blocks: other } });
  await card.nth(1).waitFor();
  const at = await awake(card.nth(1).getByRole("button", { name: "Open", exact: true }));
  await card.first().getByRole("button", { name: "Open", exact: true }).dispatchEvent("click");
  await stands(screen);
  await open_as_it_leaves(page, screen, at);
  const opened = page.getByRole("dialog", { name: "other.example" });
  await opened.waitFor();
  await page.goBack();
  await opened.waitFor({ state: "detached" });
  expect([new URL(page.url()).search, await page.getByRole("dialog").count()]).toEqual(["", 0]);
  await k.kill();
});

test.concurrent("back from a card that opened by itself as another one's sheet was left is the chat, not the page before it", async () => {
  const { k, page, screen, sheet } = await handed();
  await sheet();
  await stands(screen);
  await screen.getByRole("button", { name: "Save password" }).tap();
  await until("the press", () => presses(k).length === 1);
  const brought = HANDED.map((b) => (b.$ === "live" ? { ...b, screen: { place: "other.example", done: "back", press: presses(k)[0] } } : b));
  await says(k, "viewer", { $: "card", id: "s", mon: k.mon as MonId, card: { key: "d", title: "Sign in to other.example", waits: true, folded: false, blocks: brought } }, false);
  await page.getByRole("group", { name: / needs you on other.example/, includeHidden: true }).waitFor({ state: "attached" });
  await page.goBack();
  const opened = page.getByRole("dialog", { name: "other.example" });
  await opened.waitFor();
  await page.goBack();
  await opened.waitFor({ state: "detached" });
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/m/" + k.mon);
  await k.kill();
});

test.concurrent("of two cards' Open pressed while a sheet is on its way out, the last one opens", async () => {
  const { k, page, screen, card } = await handed();
  const other = HANDED.map((b) => (b.$ === "live" ? { ...b, screen: { place: "other.example", done: "back" } } : b));
  await says(k, "viewer", { $: "card", id: "s", mon: k.mon as MonId, card: { key: "d", title: "Sign in to other.example", waits: true, folded: false, blocks: other } }, false);
  await card.nth(1).waitFor();
  const second = await awake(card.nth(1).getByRole("button", { name: "Open", exact: true }));
  const first = await middle(card.first().getByRole("button", { name: "Open", exact: true }));
  await card.first().getByRole("button", { name: "Open", exact: true }).dispatchEvent("click");
  await stands(screen);
  await open_as_it_leaves(page, screen, first, second);
  await Bun.sleep(500);
  expect(await page.getByRole("dialog", { name: "other.example" }).count()).toBe(1);
  await k.kill();
});

test.concurrent("a screen opened again while the browser is still on its way back from it opens", async () => {
  const { k, page, screen, card, sheet } = await handed();
  await sheet();
  await stands(screen);
  const open_at = await middle(page.getByText("Open", { exact: true }));
  await page.evaluate(() => {
    const back = history.back.bind(history);
    history.back = () => void setTimeout(back, 400);
  });
  const opened = await press_once_gone(page, "[role=dialog]", open_at, 100);
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await opened();
  await screen.locator("img").waitFor();
  await page.goBack();
  await screen.waitFor({ state: "detached" });
  await card.waitFor();
  await k.kill();
});

test.concurrent("a screen closed and opened again at once keeps its room, and gives it back only once it stays closed", async () => {
  const { k, page, screen, sheet, sizes } = await handed();
  await sheet();
  await stands(screen);
  const open_at = await middle(page.getByText("Open", { exact: true }));
  await page.touchscreen.tap(open_at.x, open_at.y);
  const opened = await press_once_gone(page, "[role=dialog]", open_at, 100);
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await opened();
  await screen.locator("img").waitFor();
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await until("the room given back", () => sizes().includes("none"));
  expect([sizes().indexOf("none"), new Set(sizes()).size]).toEqual([sizes().length - 1, 2]);
  await k.kill();
});

test.concurrent("what stands under the picture comes and goes without its room being told anew", async () => {
  const { k, screen, show, sizes } = await handed();
  await show();
  await until("the room told", () => sizes().length === 1);
  const save = screen.getByRole("button", { name: "Save password" });
  await save.waitFor();
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: HANDED.slice(0, 2) });
  await save.waitFor({ state: "detached" });
  await Bun.sleep(600);
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: HANDED });
  await save.waitFor();
  await Bun.sleep(600);
  expect(sizes().length).toBe(1);
  await k.kill();
});

for (const [what, height, y, h] of [["fills the picture", 780, 0, 1], ["stands in a picture hardly higher than itself", 120, 0.23, 0.54]] as const) {
  test.concurrent("on the whole screen too a note is there to read, whole, at a field that " + what + ", with the phone's keyboard open or not", async () => {
    const [text, live] = HANDED;
    const { k, page, screen, show } = await handed(undefined, [text, { ...live, height, spots: [{ key: "pass", kind: "password", label: "Password", x: 0.1, y, w: 0.8, h, focused: false }], note: "What you type now goes nowhere. Choose a field to go on." } as Card["blocks"][number]]);
    await show();
    await screen.getByRole("textbox", { name: "Password" }).tap();
    const note = screen.getByRole("status");
    for (const till of [ROOM.height, 460]) {
      await keyboard(page, till);
      await until("all of it in view", async () => {
        const [{ y, height }, seen] = [await box_of(note), await note.evaluate((el) => new Promise<number>((done) => new IntersectionObserver(([x]) => done(x.intersectionRatio)).observe(el)))];
        return seen > 0.99 && height > 0 && y + height <= till;
      });
    }
    await k.kill();
  });
}

type Part = { n: number; x: number; y: number; w: number; h: number };
const PART: Part = { n: 1, x: 0.1, y: 0.5, w: 0.8, h: 0.3 };

function parted(part?: Part, spots: Array<{ key: string; y: number }> = [{ key: "Password", y: 0.6 }]): Card["blocks"] {
  return HANDED.map((b) => (b.$ === "live" ? { ...b, spots: spots.map(({ key, y }) => ({ key, kind: "text" as const, label: key, x: 0.2, y, w: 0.6, h: 0.05, focused: false })), screen: { place: "shop.example", done: "back", ...(part === undefined ? {} : { part }) } } : b));
}

async function in_sheet(screen: Locator): Promise<number[]> {
  return await screen.locator("img").evaluate((img) => {
    const [all, seen] = [img, img.parentElement?.parentElement ?? img].map((el) => el.getBoundingClientRect());
    return [(seen.left - all.left) / all.width, (seen.top - all.top) / all.height, seen.width / all.width, seen.height / all.height].map((x) => Math.round(x * 100));
  });
}

async function finger(page: Page, ...path: Array<[x: number, y: number]>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", at?: [number, number]) => await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: at[0], y: at[1] }] });
  await touch("touchStart", path[0]);
  for (const [k, [x, y]] of path.slice(1).entries()) {
    const [was_x, was_y] = path[k];
    for (let n = 1; n <= 10; n++) {
      await touch("touchMove", [was_x + ((x - was_x) * n) / 10, was_y + ((y - was_y) * n) / 10]);
      await Bun.sleep(16);
    }
  }
  await touch("touchEnd");
}

async function stands(screen: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await screen.locator("img").waitFor();
  let was = await box_of(screen);
  await until("the sheet to stand still", async () => {
    await Bun.sleep(700);
    const now = await box_of(screen);
    const same = Bun.deepEquals(now, was);
    was = now;
    return same;
  });
  await rests(screen.page());
  return was;
}

test.concurrent("Open brings up a sheet over the chat with what to do and only what needs the user of the picture, a button there fills the screen with all of it and goes back", async () => {
  const { k, page, card, screen, sheet, sizes } = await handed(undefined, parted(PART));
  await sheet();
  const at = await stands(screen);
  expect([at.x, at.width, at.y + at.height]).toEqual([0, ROOM.width, ROOM.height]);
  expect(at.y).toBeGreaterThan(200);
  const why = page.getByText("Sign in, so I can look up your orders.");
  expect([await why.count(), await why.first().isVisible(), await screen.getByText("Sign in, so I can look up your orders.").isVisible()]).toEqual([2, true, true]);
  expect(await screen.locator("header").getByRole("button").evaluateAll((all) => all.map((x) => x.getAttribute("aria-label") ?? x.textContent))).toEqual(["Full screen", "Done", "Close"]);
  expect(await in_sheet(screen)).toEqual([10, 50, 80, 30]);

  await screen.getByRole("button", { name: "Full screen" }).tap();
  await until("it fills the screen", async () => Bun.deepEquals(await box_of(screen), { x: 0, y: 0, ...ROOM }));
  expect((await box_of(screen.locator("img"))).width).toBe(ROOM.width);
  await Bun.sleep(700);
  await screen.getByRole("button", { name: "Back to the sheet" }).tap();
  await until("the sheet again", async () => Bun.deepEquals(await box_of(screen), at));
  expect(await in_sheet(screen)).toEqual([10, 50, 80, 30]);
  await Bun.sleep(500);
  const bar = 49;
  expect(sizes()).toEqual(["390x" + (ROOM.height - bar)]);
  await page.goBack();
  await screen.waitFor({ state: "detached" });
  expect(await card.isVisible()).toBe(true);
  await k.kill();
});

test.concurrent("the whole screen starts at what needs the user, also at the end of a picture that rows over and under it leave less room", async () => {
  const { k, screen, show } = await handed(undefined, parted({ ...PART, y: 0.7 }));
  await show();
  await stands(screen);
  const { y, height } = await box_of(screen.locator("img"));
  const under = await box_of(screen.getByRole("button", { name: "Save password" }));
  expect(y + height).toBeLessThanOrEqual(under.y);
  await k.kill();
});

test.concurrent("a picture with no part that needs the user is whole in the sheet", async () => {
  const { k, screen, sheet } = await handed(undefined, parted());
  await sheet();
  const { y } = await stands(screen);
  const [left, top, wide] = await in_sheet(screen);
  expect([left, top, wide, y > 0]).toEqual([0, 0, 100, true]);
  await k.kill();
});

test.concurrent("a swipe on the sheet's picture moves the page and never the sheet, a sideways one is a drag from where the finger came down, and a tap on the chat behind closes nothing", async () => {
  const { k, page, screen, sheet } = await handed(undefined, parted(PART));
  await sheet();
  const at = await stands(screen);
  const room = await box_of(screen.locator("img").locator("../.."));
  const inside = (x: number, y: number): [number, number] => [room.x + room.width * x, room.y + room.height * y];
  await finger(page, inside(0.05, 0.1), inside(0.05, 0.95));
  await until("the picture moved down", async () => (await in_sheet(screen))[1] < 45);
  expect(await box_of(screen)).toEqual(at);
  await finger(page, inside(0.05, 0.1), [room.x + 20, ROOM.height - 2]);
  await finger(page, inside(0.05, 0.1), [room.x + 20, ROOM.height - 2]);
  const dids = () => did(k, "viewer") as Array<{ $: string; at?: string; x: number; y: number; dy?: number }>;
  await until("the page scrolled by the rest", () => dids().some((x) => x.$ === "scroll" && Number(x.dy) < 0));
  expect(await box_of(screen)).toEqual(at);

  const [, top, wide, high] = (await in_sheet(screen)).map((x) => x / 100);
  await finger(page, inside(0.1, 0.9), inside(0.8, 0.9));
  await until("the drag", () => dids().some((x) => x.at === "up"));
  const [from, to] = ["down", "up"].map((when) => dids().find((x) => x.at === when) ?? { x: 0, y: 0 });
  expect(from.x).toBeCloseTo(0.1 + 0.1 * wide, 1);
  expect(from.y).toBeCloseTo(top + 0.9 * high, 1);
  expect(to.x).toBeCloseTo(0.1 + 0.8 * wide, 1);
  await page.touchscreen.tap(195, 40);
  await Bun.sleep(700);
  expect(await box_of(screen)).toEqual(at);
  await k.kill();
});

test.concurrent("the sheet's handle pulled down closes it, and the card stays and opens again", async () => {
  const { k, page, card, screen, sheet, acts } = await handed(undefined, parted(PART));
  for (let n = 0; n < 2; n++) {
    await sheet();
    const { y } = await stands(screen);
    await finger(page, [195, y + 6], [195, ROOM.height - 20]);
    await screen.waitFor({ state: "detached" });
    expect([await card.isVisible(), new URL(page.url()).search]).toEqual([true, ""]);
  }
  expect(acts()).toEqual([]);
  await k.kill();
}, 60000);

test.concurrent("the sheet goes to what needs the user as that changes, and stays where the user swiped it until it is something else", async () => {
  const { k, page, screen, sheet } = await handed(undefined, parted(PART));
  const goes = async (part: Part) => await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: parted(part) });
  const until_in = async (...part: number[]) => await until("the part " + part.join(), async () => Bun.deepEquals(await in_sheet(screen), part));
  await sheet();
  await stands(screen);
  await goes({ ...PART, h: 0.4 });
  await until_in(10, 50, 80, 40);
  await rests(page);
  const room = await box_of(screen.locator("img").locator("../.."));
  await finger(page, [room.x + 60, room.y + 20], [room.x + 160, room.y + 20]);
  await goes({ ...PART, x: 0.2, h: 0.4 });
  await Bun.sleep(500);
  expect(await in_sheet(screen)).toEqual([10, 50, 80, 40]);
  await goes({ ...PART, x: 0.2, w: 0.7, h: 0.4 });
  await until_in(20, 50, 70, 40);
  await goes({ ...PART, h: 0.4 });
  await until_in(10, 50, 80, 40);
  await rests(page);
  await finger(page, [room.x + 10, room.y + 20], [room.x + 10, room.y + 120]);
  await until("the picture moved down", async () => (await in_sheet(screen))[1] < 45);
  const [, top] = await in_sheet(screen);
  await goes({ ...PART, y: 0.3 });
  await Bun.sleep(500);
  expect(await in_sheet(screen)).toEqual([10, top, 80, 40]);
  await goes({ n: 2, x: 0, y: 0.2, w: 1, h: 0.2 });
  await until_in(0, 20, 100, 20);
  await k.kill();
}, 60000);

test.concurrent("the sheet sits right above the phone's keyboard with the field typed in in view, and what is typed goes on in that field as the sheet fills the screen and comes back", async () => {
  const { k, page, screen, sheet, sizes } = await handed(undefined, parted({ ...PART, h: 0.5 }, [{ key: "Email", y: 0.75 }, { key: "Password", y: 0.9 }]));
  await sheet();
  await stands(screen);
  await until("the room told", () => sizes().length === 1);
  const field = screen.getByRole("textbox", { name: "Password" });
  await field.tap();
  await keyboard(page, 460);
  const above = async () => {
    const [sheet, { y, height }, bar] = [await box_of(screen), await box_of(field), await box_of(screen.locator("header"))];
    return sheet.y + sheet.height === 460 && height > 0 && y >= bar.y + bar.height && y + height <= 460;
  };
  await page.keyboard.type("se");
  await until("the field over the keyboard", above);
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  for (const [to, text] of [["Full screen", "sa"], ["Back to the sheet", "me"]] as const) {
    await Bun.sleep(700);
    await screen.getByRole("button", { name: to }).tap();
    await screen.getByRole("button", { name: to }).waitFor({ state: "detached" });
    expect(await focused()).toBe("Password");
    await page.keyboard.type(text);
    await until("the field over the keyboard", async () => {
      const { y, height } = await box_of(field);
      return height > 0 && y > 0 && y + height <= 460;
    });
  }
  await screen.getByRole("textbox", { name: "Email" }).tap();
  await page.keyboard.type("ann");
  const typed = () => (did(k, "viewer") as Typed[]).filter((x) => x.text !== undefined);
  await until("all of it", () => typed().map((x) => x.text).join("") === "sesameann");
  expect(["Password", "Email"].map((at) => typed().filter((x) => x.spot === at).map((x) => x.text).join(""))).toEqual(["sesame", "ann"]);
  expect(new Set(sizes()).size).toBe(1);
  await k.kill();
});

// presses what is at the middle of this button, ms after the sheet's bar next moves
async function press_once_moved(page: Page, name: string, ms: number): Promise<() => Promise<string>> {
  const pressed = await page.evaluateHandle(({ name, ms }) => {
    const button = [...document.querySelectorAll("[role=dialog] header button")].find((el) => el.textContent === name);
    const top = () => Math.round(button?.getBoundingClientRect().top ?? 0);
    const was = top();
    return { at: new Promise<string>((done) => {
      const look = () => {
        if (top() === was) {
          requestAnimationFrame(look);
          return;
        }
        setTimeout(() => {
          const { x, y, width, height } = button?.getBoundingClientRect() ?? new DOMRect();
          document.elementFromPoint(x + width / 2, y + height / 2)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
          done(top() > was ? "lower" : "higher");
        }, ms);
      };
      look();
    }) };
  }, { name, ms });
  return () => pressed.evaluate(({ at }) => at);
}

test.concurrent("Done takes no press as it comes to where the page was, with a lower step, a question answered, the keyboard gone or the sheet on its way out, and does once the sheet has stood", async () => {
  const { k, page, screen, sheet, acts } = await handed(undefined, parted({ ...PART, y: 0.1, h: 0.8 }));
  await sheet();
  await stands(screen);
  const done = screen.getByRole("button", { name: "Done", exact: true });
  const goes = async (blocks: Card["blocks"]) => await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks });
  const pressed_as = async (change: () => Promise<unknown>, ms = 300) => {
    await done.click({ trial: true });
    const pressed = await press_once_moved(page, "Done", ms);
    await change();
    const moved = await pressed();
    await Bun.sleep(200);
    return [moved, ...acts()];
  };
  const low = parted({ ...PART, n: 2, h: 0.2 });
  expect(await pressed_as(() => goes(low))).toEqual(["lower"]);
  const [why, ...rest] = low;
  await goes([why, { $: "text", text: "The page asks: Stay signed in?" }, { $: "buttons", buttons: [{ action: "yes-1", label: "Yes", look: "plain" }] }, ...rest]);
  await screen.getByRole("button", { name: "Yes" }).waitFor();
  expect(await pressed_as(() => goes(low))).toEqual(["lower"]);
  await screen.getByRole("textbox", { name: "Password" }).tap();
  await keyboard(page, 460);
  await until("the sheet over the keyboard", async () => (await box_of(screen)).y + (await box_of(screen)).height === 460);
  expect(await pressed_as(() => keyboard(page, null))).toEqual(["lower"]);
  // so slowly that no computer draws its way out in one frame
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  expect(await pressed_as(() => screen.getByRole("button", { name: "Close", exact: true }).tap(), 0)).toEqual(["lower"]);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await screen.waitFor({ state: "detached" });
  await sheet();
  await done.tap();
  await screen.waitFor({ state: "detached" });
  expect(acts()).toEqual(["back"]);
  await k.kill();
}, 60000);

test.concurrent("Done takes no press as it is seen to come to where the page was, however long after its move that is drawn", async () => {
  const { k, page, screen, sheet, acts } = await handed(undefined, parted({ ...PART, y: 0.1, h: 0.8 }));
  await sheet();
  await stands(screen);
  const pressed = await press_once_moved(page, "Done", 300);
  await drawn_late(page, 400, "moved", "[role=dialog] header");
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: parted({ ...PART, n: 2, h: 0.2 }) });
  expect(await pressed()).toBe("lower");
  await Bun.sleep(200);
  expect(acts()).toEqual([]);
  await k.kill();
});

test.concurrent("Done takes no press as it comes down only once a finger held on the page lifts, long after the page's lower step came", async () => {
  const { k, page, screen, sheet, acts } = await handed(undefined, parted({ ...PART, y: 0.1, h: 0.8 }));
  await sheet();
  const { y, height } = await stands(screen);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 60, y: y + height / 2 }] });
  const [, ...low] = parted({ ...PART, n: 2, h: 0.2 });
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: [{ $: "text", text: "Now the code." }, ...low] });
  await screen.getByText("Now the code.").waitFor();
  await Bun.sleep(800);
  expect((await box_of(screen)).y).toBe(y);
  const pressed = await press_once_moved(page, "Done", 300);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  expect(await pressed()).toBe("lower");
  await Bun.sleep(200);
  expect(acts()).toEqual([]);
  await screen.getByRole("button", { name: "Done", exact: true }).tap();
  await screen.waitFor({ state: "detached" });
  expect(acts()).toEqual(["back"]);
  await k.kill();
});

// a card with four buttons that say Yes; sent counts what they send, which goes nowhere
async function four_cards() {
  const k = await Monland.up();
  await installed(k, "twin", { watcher: k.mon });
  await shows(k, "twin", { title: "Pay", waits: false, blocks: ["a", "b", "c", "d"].flatMap((x): Card["blocks"] => [{ $: "text", text: "Pay " + x + "?\n\n".repeat(3) }, { $: "buttons", buttons: [{ action: "yes-" + x, label: "Yes", look: "plain" }] }]) });
  const page = await open(k, "/m/" + k.mon, { ...PHONE, viewport: { width: 390, height: 1200 } });
  const answers = { sent: 0 };
  await page.route("**/api/addons/twin/cards/*", (route) => {
    answers.sent += 1;
    return route.fulfill({ status: 400, json: { error: "Refused." } });
  });
  const last = page.getByRole("group", { name: "Pay", exact: true }).getByRole("button", { name: "Yes" }).last();
  await last.waitFor();
  return { k, page, answers, last };
}

for (const [opens, under] of [["the sheet", "question"], ["the whole screen", "question"], ["the sheet", "addon's card"]] as const) {
  for (const by of [[...(opens === "the sheet" ? ["handle"] : []), "X"], ["back", "back, drawn late"], ["a fast Done", "a slow Done"], ["its card gone"]]) {
    test.concurrent("a press just after " + opens + " of a page has gone gives no yes to the " + under + " under it, by " + by.join(" or "), async () => {
      const { k, page, answers, last } = await (under === "question" ? four_asked(390, 1200) : four_cards());
      await installed(k, "viewer", { watcher: k.mon });
      await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: parted(PART) });
      const screen = page.getByRole("dialog", { name: "shop.example" });
      const done = screen.getByRole("button", { name: "Done", exact: true });
      const ways: Record<string, () => Promise<unknown>> = {
        handle: async () => await finger(page, [195, (await box_of(screen)).y + 6], [195, 1180]),
        X: async () => await screen.getByRole("button", { name: "Close", exact: true }).tap(),
        back: async () => await page.goBack(),
        "back, drawn late": async () => {
          await drawn_late(page, 700, "gone", "[role=dialog]");
          await page.goBack();
        },
        "a fast Done": async () => await done.tap(),
        "a slow Done": async () => {
          await page.route("**/api/addons/viewer/cards/*", async (route) => {
            await Bun.sleep(800);
            await route.continue();
          });
          await done.tap();
        },
        "its card gone": async () => await says(k, "viewer", { $: "uncard", id: "r", card: "c" }),
      };
      for (const [way, leave] of Object.entries(ways).filter(([way]) => by.includes(way))) {
        await press(page.getByRole("group", { name: / needs you on /, exact: true }).getByRole("button", { name: "Open", exact: true }));
        opens === "the sheet" || await screen.getByRole("button", { name: "Full screen" }).tap();
        await done.tap({ trial: true });
        await rests(page);
        const pressed = await press_once_gone(page, "[role=dialog]", "Yes", 80);
        await leave();
        const found = await pressed();
        await Bun.sleep(200);
        expect([way, found, answers.sent]).toEqual([way, true, 0]);
      }
      await rests(page);
      await press(last);
      await until("a yes that counts", () => answers.sent === 1);
      await k.kill();
    });
  }
}

test.concurrent("the sheet follows a lower keyboard only once that has stayed, and one that is higher or gone at once", async () => {
  const { k, page, screen, sheet } = await handed(undefined, parted(PART));
  await sheet();
  await stands(screen);
  await screen.getByRole("textbox", { name: "Password" }).tap();
  await keyboard(page, 460);
  await stands(screen);
  const bottoms = await page.evaluateHandle(() => {
    const seen: number[] = [];
    const look = () => {
      const bottom = Math.round(document.querySelector("[role=dialog]")?.getBoundingClientRect().bottom ?? 0);
      seen.at(-1) === bottom || seen.push(bottom);
      requestAnimationFrame(look);
    };
    look();
    return seen;
  });
  await page.evaluate(async () => {
    for (const height of [524, 460]) {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
      visualViewport?.dispatchEvent(new Event("resize"));
      await new Promise((done) => setTimeout(done, 100));
    }
  });
  await Bun.sleep(600);
  expect(await bottoms.evaluate((all) => all)).toEqual([460]);
  await keyboard(page, 524);
  await until("the sheet on the lower keyboard", async () => (await bottoms.evaluate((all) => all)).at(-1) === 524);
  await keyboard(page, 460);
  await until("the sheet on the higher one", async () => (await bottoms.evaluate((all) => all)).at(-1) === 460);
  await k.kill();
});

test.concurrent("a page the user took opens on the whole screen, with no sheet to go back to", async () => {
  const k = await Monland.up();
  await installed(k, "viewer", { watcher: k.mon });
  const page = await open(k, "/m/" + k.mon, { ...PHONE, viewport: ROOM });
  await shows(k, "viewer", { title: "You have shop.example", blocks: HANDED });
  await page.getByRole("group", { name: "You have shop.example" }).getByRole("button", { name: "Open", exact: true }).tap();
  const screen = page.getByRole("dialog", { name: "shop.example" });
  await until("it fills the screen", async () => Bun.deepEquals(await box_of(screen), { x: 0, y: 0, ...ROOM }));
  expect(await screen.locator("header").getByRole("button").count()).toBe(2);
  await k.kill();
});

test.concurrent("a finger moves up what the keyboard hides of the picture first, and only then scrolls the page", async () => {
  const { k, page, screen, show } = await handed();
  await show();
  await screen.locator("img").waitFor();
  const field = screen.getByRole("textbox", { name: "Password" });
  await field.tap();
  await keyboard(page, 460);
  const top = async () => (await box_of(screen.locator("img"))).y;
  await until("the picture moved up", async () => await top() < 0);
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (from: number, by: number) => {
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd", y?: number) => await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: 20, y }] });
    await touch("touchStart", from);
    for (let n = 1; n <= 10; n++) {
      await touch("touchMove", from + (by * n) / 10);
    }
    await touch("touchEnd");
  };
  const scrolls = () => (did(k, "viewer") as Array<{ $: string; dy: number }>).filter((x) => x.$ === "scroll");
  const was = await top();
  await swipe(150, 100);
  await until("the picture moved down with it", async () => await top() === was + 100);
  expect(scrolls()).toEqual([]);
  await swipe(90, 340);
  const bar = await box_of(screen.locator("header"));
  await until("the picture's top", async () => await top() === bar.y + bar.height);
  await until("the page scrolled by the rest", () => scrolls().length > 0);
  expect(scrolls().every((x) => x.dy < 0)).toBe(true);
  await k.kill();
});

test.concurrent("what was typed and hadn't left the phone as the screen was closed is not sent once it is open again", async () => {
  const { k, page, screen, show } = await handed();
  let holds = true;
  await page.route("**/input", async (route) => await (holds ? route.abort() : route.continue()));
  await show();
  await screen.getByRole("textbox", { name: "Password" }).tap();
  await page.keyboard.type("Hunter2");
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await screen.waitFor({ state: "detached" });
  await rests(page);
  holds = false;
  await show();
  await screen.getByRole("textbox", { name: "Password" }).tap();
  await page.keyboard.type("x");
  const texts = () => (did(k, "viewer") as Array<{ text?: string }>).flatMap((x) => x.text ?? []);
  await until("the new letter", () => texts().length > 0);
  await Bun.sleep(1000);
  expect(texts()).toEqual(["x"]);
  await k.kill();
});

test.concurrent("a screen closed before the last letters are known to have arrived says so in the chat, and says nothing when they all have", async () => {
  const { k, page, screen, show } = await handed();
  let holds = false;
  await page.route("**/input", async (route) => {
    holds || await route.continue();
  });
  const says = page.getByText("The last of what you did may not have reached the page.");
  const texts = () => (did(k, "viewer") as Typed[]).map((x) => x.text ?? "").join("");
  const type = async (text: string) => {
    await show();
    await screen.getByRole("textbox", { name: "Password" }).click();
    await page.keyboard.type(text);
  };
  await type("Hunter2");
  await until("all of it", () => texts() === "Hunter2");
  await Bun.sleep(300);
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await screen.waitFor({ state: "detached" });
  await Bun.sleep(500);
  expect(await says.count()).toBe(0);
  holds = true;
  await type("z");
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await says.waitFor();
  expect([await screen.count(), texts()]).toEqual([0, "Hunter2"]);
  await k.kill();
}, 60000);

test.concurrent("a screen closed before a tap is known to have arrived says so in the chat too", async () => {
  const { k, page, screen, show } = await handed();
  await page.route("**/input", () => {});
  const says = page.getByText("The last of what you did may not have reached the page.");
  await show();
  await screen.locator("img").waitFor();
  expect(await says.count()).toBe(0);
  await screen.locator("img").click({ position: { x: 100, y: 100 } });
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await says.waitFor();
  await k.kill();
});

test.concurrent("a long place keeps its end, the host's own name, in the bar", async () => {
  const place = "accounts.google.com.sign-in.session-4821.secure-login.check.evil.example";
  const [text, live, buttons] = HANDED;
  const { k, page, sheet } = await handed(undefined, [text, { ...live, screen: { place, done: "back" } }, buttons] as Card["blocks"]);
  await page.getByText("needs you on " + place).waitFor();
  await sheet();
  const title = page.getByRole("dialog").getByRole("heading", { name: place });
  await title.waitFor();
  const [ends, begins] = await title.evaluate((el) => {
    const [whole, text] = [el.getBoundingClientRect(), el.firstElementChild?.getBoundingClientRect()];
    return [text !== undefined && text.right <= whole.right + 1, text !== undefined && text.left >= whole.left];
  });
  expect([ends, begins]).toEqual([true, false]);
  await k.kill();
});

test.concurrent("on a desktop a card with a screen has its picture and all its buttons in the chat, and opens none", async () => {
  const { k, page } = await handed(DESK);
  const card = page.getByRole("group", { name: "Sign in to shop.example", exact: true });
  await card.locator("img").waitFor();
  expect((await card.getByRole("button").allInnerTexts())).toEqual(["Save password", "Hand back"]);
  expect([await page.getByRole("dialog").count(), kept(k.dir, "viewer", "sizes")]).toEqual([0, ""]);
  await k.kill();
});

test.concurrent("a card that comes from a button opens by itself on the phone it was pressed on, once, and on no other; one the mon shows never does", async () => {
  const { k, page, card, screen } = await handed();
  const other = await open(k, "/m/" + k.mon, { ...PHONE, viewport: ROOM });
  await other.getByRole("group", { name: / needs you on /, exact: true }).waitFor();
  await Bun.sleep(500);
  expect(await screen.count()).toBe(0);
  await says(k, "viewer", { $: "uncard", id: "r", card: "c" });
  await shows(k, "viewer", { key: "watch", title: "Browsing", blocks: [{ $: "buttons", buttons: [{ action: "control", label: "Take control", look: "plain" }] }] });
  await press(page.getByRole("button", { name: "Take control" }));
  await until("the press", () => presses(k).length === 1);
  await shows(k, "viewer", { title: "You have shop.example", blocks: brought_by(presses(k)[0]) });
  await screen.locator("img").waitFor();
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await screen.waitFor({ state: "detached" });
  const small = { name: "You have shop.example", exact: true };
  await page.getByRole("group", small).getByRole("button", { name: "Open", exact: true }).waitFor();
  await other.getByRole("group", small).waitFor();
  await Bun.sleep(500);
  expect([await screen.count(), await other.getByRole("dialog").count(), await card.count()]).toEqual([0, 0, 0]);
  await k.kill();
});

test.concurrent("a press that brings no card opens nothing later, when one from another phone brings its card", async () => {
  const { k, page, card, screen } = await handed();
  await card.waitFor();
  await shows(k, "viewer", { key: "watch", title: "Browsing", blocks: [{ $: "buttons", buttons: [{ action: "control", label: "Take control", look: "plain" }] }] });
  const other = await open(k, "/m/" + k.mon, { ...PHONE, viewport: ROOM });
  for (const [n, phone] of [page, other].entries()) {
    await press(phone.getByRole("button", { name: "Take control" }));
    await until("the press", () => presses(k).length === n + 1);
  }
  await shows(k, "viewer", { title: "You have shop.example", blocks: brought_by(presses(k)[1]) });
  await other.getByRole("dialog").locator("img").waitFor();
  await page.getByRole("group", { name: "You have shop.example", exact: true }).getByRole("button", { name: "Open", exact: true }).waitFor();
  await Bun.sleep(500);
  expect(await screen.count()).toBe(0);
  await k.kill();
});

test.concurrent("what stands over the picture may say something new all the time, and the picture still takes taps", async () => {
  const [text, live, buttons] = HANDED;
  const left = (n: number): Card["blocks"] => [text, { $: "text", text: "The code runs out in " + n + " s." }, { $: "progress", label: "Time left", done: n, total: 60 }, live, buttons];
  const { k, page, screen, show } = await handed(undefined, left(60));
  await show();
  await screen.locator("img").waitFor();
  await Bun.sleep(1000);
  const taps = () => (did(k, "viewer") as Typed[]).filter((x) => x.$ === "tap").length;
  for (const n of [1, 2, 3]) {
    await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: left(60 - n) });
    await screen.getByText("The code runs out in " + (60 - n) + " s.").waitFor();
    await page.touchscreen.tap(200, 300);
    await until("the tap", () => taps() === n);
  }
  await k.kill();
});

test.concurrent("with the keyboard open, a tap on another field puts the keyboard in that one, though the picture moves to show it", async () => {
  const [text, live, buttons] = HANDED;
  const spot = (key: string, y: number, h: number) => ({ key, kind: "text", label: key, x: 0.1, y, w: 0.8, h, focused: false });
  const { k, page, screen, show } = await handed(undefined, [text, { ...live, spots: [spot("Email", 0.3, 0.1), spot("Password", 0.6, 0.05), spot("Promo", 0.9, 0.05)] }, buttons] as Card["blocks"]);
  await show();
  await screen.getByRole("textbox", { name: "Promo" }).tap();
  await keyboard(page, 460);
  const top = async () => (await box_of(screen.locator("img"))).y;
  await until("the picture moved up", async () => await top() < -200);
  const was = await top();
  const { x, y, width, height } = await box_of(screen.getByRole("textbox", { name: "Password" }));
  await page.touchscreen.tap(x + width / 2, y + height / 2);
  await page.keyboard.type("sesame");
  const typed = () => (did(k, "viewer") as Array<{ text?: string; spot?: string }>).filter((d) => d.text !== undefined);
  await until("all that was typed", () => typed().map((d) => d.text).join("") === "sesame");
  expect([...new Set(typed().map((d) => d.spot))]).toEqual(["Password"]);
  await until("the picture moved to the field", async () => await top() > was);
  await k.kill();
});

test.concurrent("Done whose answer comes after its card has gone closes the screen, not the chat too", async () => {
  const { k, page, screen, show, acts } = await handed();
  await page.goto(k.url + "/");
  await page.locator("a[href*='" + k.mon + "']").first().tap();
  await show();
  await screen.locator("img").waitFor();
  const { promise: answered, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route("**/cards/c", async (route) => {
    const response = await route.fetch();
    route.request().method() === "POST" && await answered;
    await route.fulfill({ response });
  });
  await screen.getByRole("button", { name: "Done", exact: true }).tap();
  await until("it pressed", () => acts().length === 1);
  await says(k, "viewer", { $: "uncard", id: "r", card: "c" });
  await screen.waitFor({ state: "detached" });
  answer(undefined);
  await Bun.sleep(500);
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  await k.kill();
});

test.concurrent("a screen open as the server starts again is open once its card is there again, and no one is told it is gone", async () => {
  const { k, page, screen, show } = await handed();
  await show();
  await screen.locator("img").waitFor();
  await k.crash();
  await k.start();
  await until("its process up again", () => pids(k.dir, "viewer").length === 2);
  await screen.waitFor({ state: "detached" });
  await Bun.sleep(1000);
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: HANDED });
  await screen.locator("img").waitFor();
  expect(await page.getByText("gone from the chat").count()).toBe(0);
  await k.kill();
});

test.concurrent("a room whose telling never gets an answer doesn't keep the next one from being told", async () => {
  const { k, page, screen, show, sizes } = await handed();
  let held = 0;
  await page.route("**/size", async (route) => {
    held++ > 0 && await route.continue();
  });
  await show();
  await screen.waitFor();
  await until("the first held", () => held > 0);
  await page.setViewportSize({ width: 844, height: 390 });
  await until("the room of the turned phone", () => sizes().at(-1)?.startsWith("844x") === true);
  await k.kill();
});

test.concurrent("a keyboard's Escape on the whole screen's picture goes to the page and doesn't close the screen", async () => {
  const { k, page, screen, show } = await handed();
  await show();
  await screen.locator("img").waitFor();
  await screen.getByRole("group", { name: "live" }).focus();
  await page.keyboard.press("Escape");
  await until("the key", () => (did(k, "viewer") as Array<{ key?: string }>).some((d) => d.key === "Escape"));
  expect(await screen.count()).toBe(1);
  await k.kill();
});

test.concurrent("what a page asks stands between the bar and the picture, over the phone's keyboard too, and the answer leaves the screen open", async () => {
  const [text, live, buttons] = HANDED;
  const asks: Card["blocks"] = [{ $: "text", text: "The page asks: Pay 5 euro now?" }, { $: "buttons", buttons: [{ action: "yes", label: "Yes", look: "plain" }, { action: "no", label: "No", look: "plain" }] }];
  const { k, page, screen, show, acts } = await handed(undefined, [text, ...asks, live, buttons]);
  await show();
  await screen.locator("img").waitFor();
  const [question, yes] = [screen.getByText("The page asks: Pay 5 euro now?"), screen.getByRole("button", { name: "Yes", exact: true })];
  await until("one under the other", async () => {
    const [bar, asked, answer, picture] = await Promise.all([screen.locator("header"), question, yes, screen.locator("img")].map(box_of));
    return bar.height > 0 && bar.y + bar.height <= asked.y && asked.y + asked.height <= answer.y && answer.y + answer.height <= picture.y;
  });
  await screen.getByRole("textbox", { name: "Password" }).tap();
  await keyboard(page, 460);
  await screen.getByRole("button", { name: "Save password" }).waitFor({ state: "detached" });
  const { y, height } = await box_of(yes);
  expect(height > 0 && y + height <= 460).toBe(true);
  await yes.tap();
  await until("the answer", () => acts().length === 1);
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: HANDED });
  await question.waitFor({ state: "detached" });
  expect([acts(), await screen.count()]).toEqual([["yes"], 1]);
  await k.kill();
});

test.concurrent("a screen whose card isn't there again after the server starts says that its page is gone, though the phone loaded the app again meanwhile", async () => {
  const { k, page, screen, show } = await handed();
  await show();
  await screen.locator("img").waitFor();
  await k.crash();
  await k.start();
  await page.reload();
  await page.getByText("This page is gone from the chat.").waitFor({ timeout: 20000 });
  await until("the chat alone", () => new URL(page.url()).search === "");
  expect(await screen.count()).toBe(0);
  await k.kill();
}, 60000);

test.concurrent("a page that doesn't come back is said to be gone within 15 seconds of leaving the screen, though the server starts once more meanwhile", async () => {
  const { k, page, screen, show } = await handed();
  await show();
  await screen.locator("img").waitFor();
  await k.crash();
  await k.start();
  await screen.waitFor({ state: "detached" });
  const from = Date.now();
  await Bun.sleep(6000);
  await k.crash();
  await k.start();
  await page.getByText("This page is gone from the chat.").waitFor({ timeout: 30000 });
  expect(Date.now() - from).toBeLessThan(15000);
  await k.kill();
}, 60000);

test.concurrent("a server away for longer than a page has to come back, and an app loaded again meanwhile, still leave its card the time to be there again", async () => {
  const { k, page, screen, show } = await handed();
  await show();
  await screen.locator("img").waitFor();
  await k.crash();
  await page.clock.install();
  await page.reload();
  // its card comes back with a whole turn of a mon, for which a busy computer takes longer than the 3 s the app then waits
  await page.evaluate(() => {
    const later = window.setTimeout.bind(window);
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => later(run, ms === 3000 ? 30e3 : ms) });
  });
  await Bun.sleep(15000);
  const asks_why = page.waitForRequest("**/cards/c", { timeout: 20000 });
  await k.start();
  await asks_why;
  await page.clock.pauseAt(Date.now() + 1000);
  await shows(k, "viewer", { title: "Sign in to shop.example", waits: true, blocks: HANDED });
  await page.clock.resume();
  await screen.locator("img").waitFor();
  expect(await page.getByText("gone from the chat").count()).toBe(0);
  await k.kill();
}, 60000);

test.concurrent("what stands under the picture is there only once the picture is, as it may be another by then", async () => {
  const { k, page, screen, show, sizes } = await handed();
  const { promise: comes, resolve: come } = Promise.withResolvers<undefined>();
  await page.route("**/picture?*", async (route) => {
    await comes;
    await route.continue();
  });
  await show();
  await until("the room told", () => sizes().length === 1);
  const save = screen.getByRole("button", { name: "Save password" });
  expect([await screen.locator("img").count(), await save.count(), await screen.getByRole("button", { name: "Done", exact: true }).count()]).toEqual([0, 0, 1]);
  come(undefined);
  await save.waitFor();
  expect(await screen.locator("img").count()).toBe(1);
  await k.kill();
});

for (const width of [1440, 1920]) {
  test.concurrent("a press on a question in the list just after Escape closed what asks whether to remove the task beside it, or Cancel its form, gives no yes, at " + width + " px", async () => {
    const { k, page, answers, last, yes_counts } = await four_asked(width);
    await k.api("POST", "/api/addons/todo/call", { mon: k.mon, name: "change", input: { action: "add", items: [{ text: "Buy milk" }] } });
    await mon_lists(k, { action: "update", items: [{ id: 1, spec: feature(["It is free."]) }] });
    await page.goto(k.url + "/m/" + k.mon + "/todo/1");
    await last.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Edit the text" }).click();
    const gives_none = async (box: string, closes: () => Promise<void>) => {
      await Bun.sleep(800);
      const pressed = await press_once_gone(page, box, "Yes", 80);
      await closes();
      expect(await pressed()).toBe(true);
      await awake(last);
      expect(answers.sent).toBe(0);
    };
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").waitFor();
    await gives_none("[role=alertdialog]", () => page.keyboard.press("Escape"));
    await gives_none("form[aria-label='The task']", () => page.getByRole("button", { name: "Cancel" }).click());
    await yes_counts(1);
    await k.kill();
  });
}
