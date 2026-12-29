import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { get } from "../../lib/json.ts";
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

const SCREEN = "/settings/addon/todo";

async function opened(k: Monland, width: number): Promise<Page> {
  const ctx = await k.context(browser, { viewport: { width, height: 844 }, deviceScaleFactor: 2, hasTouch: width < 1000, isMobile: width < 1000 });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

const moves = (page: Page) => page.getByRole("button", { name: /^Move / });

const order = async (page: Page) => (await moves(page).evaluateAll((all) => all.map((el) => el.getAttribute("aria-label") ?? ""))).map((name) => name.replace(/^Move (.*), \d+ of \d+$/, "$1"));

const said = (page: Page, text: string) => page.locator("[data-slot=toast-title]").filter({ hasText: text }).waitFor();

async function part(page: Page, name: string, says: string, picture = false): Promise<void> {
  await page.getByRole("button", { name: "Add a part" }).click();
  const sheet = page.getByRole("dialog", { name: "Add a part" });
  await sheet.getByRole("textbox", { name: "Name" }).fill(name);
  await sheet.getByRole("textbox", { name: "What goes in it" }).fill(says);
  if (picture) {
    await sheet.getByRole("switch", { name: "Needs a picture" }).click();
  }
  await sheet.getByRole("button", { name: "Add" }).click();
  await sheet.waitFor({ state: "detached" });
}

async function carry(page: Page, what: Locator, by: number): Promise<void> {
  await what.scrollIntoViewIfNeeded();
  await rests(page);
  const box = await what.boundingBox();
  if (box === null) {
    throw new Error("nothing to carry");
  }
  const [x, y] = [box.x + box.width / 2, box.y + 22];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + by / 2, { steps: 4 });
  await page.mouse.move(x, y + by, { steps: 4 });
}

for (const width of [390, 1440]) {
  test.concurrent("the user picks when a spec is written, makes a format and drags its parts into order, at " + width + " px", async () => {
    const k = await Monland.up();
    const page = await opened(k, width);
    await page.goto(k.url + SCREEN);
    await page.getByRole("radio", { name: /^For every new feature/, checked: true }).waitFor();
    await page.getByRole("radio", { name: /^Only when I ask/ }).click();
    await page.getByRole("radio", { name: /^Only when I ask/, checked: true }).waitFor();

    await page.getByRole("button", { name: "New format" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("Bug");
    await page.getByRole("textbox", { name: "Used for" }).fill("Something that broke");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("status").filter({ hasText: "part" }).waitFor();
    await part(page, "Fix", "What will be true once fixed");
    await part(page, "Cause", "Why it happens");
    await part(page, "What goes wrong", "What was seen, and where", true);
    expect(await order(page)).toEqual(["Fix", "Cause", "What goes wrong"]);

    await carry(page, moves(page).nth(2), -300);
    await page.mouse.up();
    expect(await order(page)).toEqual(["What goes wrong", "Fix", "Cause"]);
    await moves(page).nth(1).press("ArrowDown");
    expect(await order(page)).toEqual(["What goes wrong", "Cause", "Fix"]);
    expect(await page.getByRole("dialog").count()).toBe(0);
    await page.getByRole("button", { name: "Save" }).click();
    await said(page, "Bug is saved.");
    await page.reload();
    await until("the parts as saved", async () => (await order(page)).join() === "What goes wrong,Cause,Fix");
    await k.kill();
  });

  test.concurrent("the user changes a format of their own, goes back to the version before and removes it, at " + width + " px", async () => {
    const k = await Monland.up();
    await app_call(k, "format", { name: "Bug", use: "Something that broke", mons: "all", parts: ["What goes wrong", "Cause", "Fix"].map((name) => ({ name, says: "Of it", picture: false })) });
    const page = await opened(k, width);
    await page.goto(k.url + SCREEN + "/bug");
    await page.getByRole("textbox", { name: "Used for" }).fill("Something that broke, too big to just fix");
    await page.getByText("Not saved yet.").waitFor();
    await page.getByRole("button", { name: /^Cause/ }).click();
    await page.getByRole("dialog", { name: "Edit the part" }).getByRole("button", { name: "Remove the part" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByText("Versions before").waitFor();
    expect(await order(page)).toEqual(["What goes wrong", "Fix"]);

    await page.getByRole("button", { name: /^Version 1/ }).click();
    await page.getByRole("dialog", { name: "Version 1" }).getByRole("button", { name: "Bring it back" }).click();
    await said(page, "Version 1 is back.");
    await until("the parts of version 1", async () => (await order(page)).join() === "What goes wrong,Cause,Fix");
    expect(await page.getByRole("textbox", { name: "Used for" }).inputValue()).toBe("Something that broke");

    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).last().click();
    await page.getByRole("button", { name: /^Feature/ }).waitFor();
    await page.getByRole("button", { name: /^Bug/ }).waitFor({ state: "detached" });
    await k.kill();
  });
}

test.concurrent("the format that comes with the todo is changed for one mon and brought back to its original, which its mons are told", async () => {
  const k = await Monland.up();
  const t = tag();
  const page = await opened(k, 390);
  await page.goto(k.url + SCREEN);
  await page.getByRole("button", { name: /^Feature Default/ }).click();
  await page.getByRole("heading", { name: "Feature", exact: true }).waitFor();
  expect(new URL(page.url()).pathname).toBe(SCREEN + "/feature");
  expect(await page.getByRole("button", { name: "Back to the original" }).isDisabled()).toBe(true);
  await page.getByRole("button", { name: /^Design/ }).click();
  await page.getByRole("dialog", { name: "Edit the part" }).getByRole("textbox", { name: "Name" }).fill("Looks");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await said(page, "Feature is saved.");
  await k.tell(t + ": one");
  await until("the changed format told", async () => JSON.stringify(await fake.body(t + ": one") ?? "").includes("How it works, Architecture, Looks"));

  await page.getByRole("button", { name: "Back to the original" }).click();
  await said(page, "This format is as it came.");
  expect(await order(page)).toEqual(["How it works", "Architecture", "Design"]);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("heading", { name: "Todo", exact: true }).waitFor();
  await k.kill();
});

test.concurrent("a mon changes a format while the user is at it: the user keeps what they wrote, is told, and finds the mon's among the versions", async () => {
  const k = await Monland.up();
  const t = tag();
  const page = await opened(k, 1440);
  await page.goto(k.url + SCREEN);
  await page.getByRole("textbox", { name: "Used for" }).fill("My own words");
  await fake.next(t + ": change it", { what: "tool", calls: [["todo__formats", { action: "change", id: "feature", use: "The mon's words" }]] });
  await k.tell(t + ": change it");
  await page.getByText("This format changed while you were at it.").waitFor();
  expect(await page.getByRole("textbox", { name: "Used for" }).inputValue()).toBe("My own words");
  await page.getByRole("button", { name: "Save" }).click();
  await said(page, "Feature is saved.");
  await page.getByRole("button", { name: /^Version 2/ }).click();
  await page.getByRole("dialog", { name: "Version 2" }).getByText("The mon's words").waitFor();
  await k.kill();
});

test.concurrent("a part takes another's place once it is half over it, not before, and one held still at the page's end stays where it is", async () => {
  const k = await Monland.up();
  const names = ["A", "B", "C", "D", "E", "F", "G", "H"];
  await app_call(k, "format", { name: "Long", use: "Much", mons: "all", parts: names.map((name) => ({ name, says: "Of it", picture: false })) });
  const page = await opened(k, 390);
  await page.goto(k.url + SCREEN + "/long");
  const [a, b] = [await moves(page).nth(0).boundingBox(), await moves(page).nth(1).boundingBox()];
  const apart = (b?.y ?? NaN) - (a?.y ?? NaN);
  const drag = async (at: number, by: number) => {
    await carry(page, moves(page).nth(at), by);
    await page.mouse.up();
    return (await order(page)).slice(0, 3).join("");
  };
  expect([await drag(0, apart * 0.4), await drag(1, apart * -0.4), await drag(0, apart * 0.7), await drag(1, apart * -0.7)]).toEqual(["ABC", "ABC", "BAC", "ABC"]);

  await page.evaluate(() => {
    const draws = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (then) => window.setTimeout(() => draws(then), 1500);
    window.setTimeout(() => (window.requestAnimationFrame = draws), 1500);
  });
  const flicked = await moves(page).nth(0).boundingBox();
  await page.mouse.move((flicked?.x ?? 0) + 18, (flicked?.y ?? 0) + 20);
  await page.mouse.down();
  await page.mouse.move((flicked?.x ?? 0) + 18, (flicked?.y ?? 0) + 20 + apart);
  await page.mouse.up();
  await until("a flick between two frames", async () => (await order(page)).slice(0, 3).join("") === "BAC");
  await rests(page);
  await moves(page).nth(1).press("ArrowUp");

  const held = moves(page).nth(4);
  await held.evaluate((el) => {
    const page_of = el.closest(".scroll");
    page_of?.scrollBy(0, el.getBoundingClientRect().top + 44 - page_of.getBoundingClientRect().bottom);
  });
  await rests(page);
  const box = await held.boundingBox();
  const top = () => page.locator(".scroll").evaluate((el) => el.scrollTop);
  const was = await top();
  await page.mouse.move((box?.x ?? 0) + 18, (box?.y ?? 0) + 20);
  await page.mouse.down();
  await page.waitForTimeout(500);
  expect(await top()).toBe(was);
  await page.mouse.up();
  expect(await order(page)).toEqual(names);
  await k.kill();
});

test.concurrent("what the user types while a format is saved stays, unsaved, and typed back to what is saved it is no change", async () => {
  const k = await Monland.up();
  const page = await opened(k, 390);
  const gate = Promise.withResolvers<undefined>();
  await page.route("**/api/addons/todo/call", async (route) => {
    if (get(route.request().postDataJSON(), "name") === "format") {
      await gate.promise;
    }
    await route.fallback();
  });
  const constructed = { name: "Constructor", use: "Of it", mons: "all", parts: [{ name: "A", says: "It", picture: false }] };
  expect((await app_call(k, "format", constructed)).status).toBe(200);
  await page.goto(k.url + SCREEN + "/constructor");
  const use = page.getByRole("textbox", { name: "Used for" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await use.fill("One");
  await save.click();
  await use.fill("One and more");
  expect([await page.getByRole("button", { name: /^A It/ }).isDisabled(), await page.getByRole("button", { name: "Add a part" }).isDisabled()]).toEqual([true, true]);
  gate.resolve(undefined);
  await said(page, "Constructor is saved.");
  expect(await use.inputValue()).toBe("One and more");
  await page.getByText("Not saved yet.").waitFor();
  await use.fill("One");
  await until("nothing to save", () => save.isDisabled());
  await app_call(k, "format", { ...constructed, id: "constructor", use: "Two" });
  await until("the format as it is now", async () => await use.inputValue() === "Two");
  await k.kill();
});

test.concurrent("a spec's page shows the parts of the format it was written with, each with its pictures over its lines, why a part doesn't apply, and the notes for the builder folded, whatever becomes of the format", async () => {
  const k = await Monland.up();
  const media = path.join(k.dir, "mons", k.mon, "media");
  fs.mkdirSync(media, { recursive: true });
  fs.writeFileSync(path.join(media, "00000000000000a1.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"600\" height=\"700\"><rect width=\"100%\" height=\"100%\" fill=\"#abc\"/></svg>");
  await app_call(k, "format", { name: "Trip", use: "A trip", mons: "all", parts: [{ name: "Route", says: "Where it goes", picture: true }, { name: "Price", says: "What it costs", picture: false }, { name: "Dates", says: "When", picture: false }] });
  await mon_lists(k, { action: "add", items: [
    { text: "Cross by ferry", spec: { format: "trip", builder: "The **harbor** has a map.", parts: [{ name: "Dates", lines: ["It leaves in May."] }, { name: "Route", lines: ["It stops at the island.", "It ends at the pier."], pictures: [{ name: "The map", url: "/media/" + k.mon + "/00000000000000a1.svg" }] }, { name: "Price", none: "A gift." }] } },
    { text: "Fix the fence", spec: feature(["It stands."]) },
  ] });
  await app_call(k, "drop", { id: "trip" });
  const page = await opened(k, 390);
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByText("Format: Trip").waitFor();
  expect(await page.getByRole("heading", { level: 3 }).allTextContents()).toEqual(["Route", "Price", "Dates"]);
  const route = page.getByRole("region", { name: "Route" });
  expect(await route.getByRole("listitem").allTextContents()).toEqual(["1It stops at the island.", "2It ends at the pier."]);
  const above = async (a: Locator, b: Locator) => ((await a.boundingBox())?.y ?? NaN) < ((await b.boundingBox())?.y ?? NaN);
  expect(await above(route.getByRole("img", { name: "The map" }), route.getByRole("listitem").first())).toBe(true);
  await route.getByRole("button", { name: "Open The map" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("region", { name: "Price" }).getByText("Doesn't apply: A gift.").waitFor();
  expect(await page.getByRole("region", { name: "Dates" }).getByRole("listitem").allTextContents()).toEqual(["3It leaves in May."]);
  expect(await page.getByText("has a map.").count()).toBe(0);
  await page.getByRole("button", { name: "For the builder", expanded: false }).click();
  await page.getByText("has a map.").waitFor();

  await app_call(k, "answer", { item: 1, id: get((await items(k))[0].spec, "id"), yes: true }, { pressed: true });
  await mon_lists(k, { action: "update", items: [{ id: 1, asks: [{ part: "Price", text: "Food is paid.", why: "It has a kitchen." }] }] });
  const asked = page.getByRole("region", { name: "Price" }).getByRole("group", { name: "Monland asks to add a line" });
  await asked.getByRole("button", { name: "Read it" }).click();
  await rests(page);
  await asked.getByRole("button", { name: "Yes, add it" }).click();
  await until("the line in its part", async () => (await page.getByRole("region", { name: "Price" }).getByRole("listitem").allTextContents()).join() === "4Food is paid.");

  await page.goto(k.url + "/m/" + k.mon + "/todo/2");
  await page.getByRole("region", { name: "How it works" }).waitFor();
  expect(await page.getByText("Format:").count()).toBe(0);
  await k.kill();
});
