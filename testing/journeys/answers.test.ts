import { afterAll, beforeAll, expect, test } from "bun:test";
import * as crypto from "node:crypto";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { sightings } from "../addons.ts";
import { chat, down, fake, Monland, tag, until } from "../rig.ts";
import { rests } from "../press.ts";
import { feature } from "../spec.ts";
import { mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await down();
});

const SCREENS: Array<[string, BrowserContextOptions]> = [["a phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["a wide screen", { viewport: { width: 1440, height: 900 } }]];

async function open(k: Monland, at: string, as: BrowserContextOptions): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

const mon = async (k: Monland, name: string) => ((await k.api("POST", "/api/mons", { name, about: "Another mon.", prompt: "You are " + name + "." })).json.mon as { id: string }).id;
const told = async (k: Monland, of = k.mon) => (await chat(k, of)).filter((m) => m.kind === "user" && m.text.startsWith("> ")).map((m) => m.text);
const item = (page: Page, name: RegExp) => page.getByRole("article", { name });
const answer = (page: Page, name: string) => page.getByRole("group", { name: "Answers", exact: true }).getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "Answers to send" });
const says = (page: Page, text: string) => bar(page).getByText(text, { exact: true }).waitFor();
const tops = (page: Page) => page.getByRole("article").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top + (el.closest(".scroll")?.scrollTop ?? 0))));

const REFUND = { text: "Refund to the card, or as credit?", state: "waiting", need: "Yes or no?", options: ["Card", "Credit"] };
const DAYS = { text: "How many days before can a guest cancel?", state: "waiting", need: "Yes or no?", options: ["3 days", "7 days"] };
const PHOTO = { text: "What does a room without a photo say?", state: "waiting", need: "Yes or no?" };

test.concurrent.each(SCREENS)("on %s answers are marked on their questions, taken back, changed and written, are still there after a reload, and go with one Send as one message for each mon, no card moving", async (_, as) => {
  const k = await Monland.up();
  const nova = await mon(k, "Nova");
  await mon_lists(k, { action: "add", items: [REFUND, DAYS] });
  await mon_lists(k, { action: "add", items: [PHOTO] }, nova);
  const page = await open(k, "/waiting", as);
  const [refund, days, photo] = [item(page, /^Refund/), item(page, /^How many/), item(page, /^What does/)];
  const on = () => page.getByRole("article").getByRole("button", { pressed: true }).allTextContents();

  await photo.waitFor();
  const before = await tops(page);
  await refund.getByRole("button", { name: "Card" }).click();
  await says(page, "1 answer");
  await refund.getByRole("button", { name: "Credit" }).click();
  expect(await on()).toEqual(["Credit"]);
  await refund.getByRole("button", { name: "Credit" }).click();
  await bar(page).waitFor({ state: "detached" });
  await refund.getByRole("button", { name: "Card" }).click();
  await days.getByRole("button", { name: "3 days" }).click();
  await says(page, "2 answers");
  expect(await tops(page)).toEqual(before);
  await days.getByRole("button", { name: "Write" }).click();
  await page.keyboard.type("but 7 in August");
  await photo.getByRole("textbox", { name: "Your answer" }).fill("Photos are coming soon");
  await says(page, "3 answers");
  expect(new URL(page.url()).pathname).toBe("/waiting");

  await page.reload();
  await says(page, "3 answers");
  expect(await on()).toEqual(["Card", "3 days"]);
  expect(await days.getByRole("textbox").inputValue()).toBe("but 7 in August");
  expect([await told(k), await told(k, nova)]).toEqual([[], []]);
  const written = await tops(page);
  await bar(page).getByRole("button", { name: "Send" }).click();
  await until("all sent", async () => await page.getByText(/^Sent \d\d:\d\d$/).count() === 3);
  await bar(page).waitFor({ state: "detached" });
  expect(await tops(page)).toEqual(written);
  expect(await on()).toEqual(["Card", "3 days"]);
  const list = "/m/" + k.mon + "/todo#";
  expect(await told(k)).toEqual(["> [Todo 1](" + list + "1): Refund to the card, or as credit?\n> Yes or no?\n\nCard\n\n> [Todo 2](" + list + "2): How many days before can a guest cancel?\n> Yes or no?\n\n3 days\nbut 7 in August"]);
  expect(await told(k, nova)).toEqual(["> [Todo 1](/m/" + nova + "/todo#1): What does a room without a photo say?\n> Yes or no?\n\nPhotos are coming soon"]);

  await refund.getByRole("button", { name: "Credit" }).click();
  await refund.getByText(/^Sent \d\d:\d\d: Card$/).waitFor();
  await says(page, "1 answer");
  await bar(page).getByRole("button", { name: "Send" }).click();
  await until("the change told", async () => (await told(k)).at(-1) === "> [Todo 1](" + list + "1): Refund to the card, or as credit?\n> Yes or no?\n\nCredit");
  await mon_lists(k, { action: "update", items: [{ id: 1, state: "doing" }] });
  await until("it struck", () => refund.getByText("Refund").first().evaluate((el) => getComputedStyle(el.closest("p") ?? el).textDecorationLine === "line-through"));
  expect(await tops(page)).toEqual(written);
  await page.goto(k.url + "/");
  await page.getByRole("link", { name: "Waiting on you 0" }).waitFor();
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a mon's own list takes the same answers under the item, its bar counting that mon's alone, and no row moves", async (_, as) => {
  const k = await Monland.up();
  const nova = await mon(k, "Nova");
  await mon_lists(k, { action: "add", items: [REFUND, { text: "Write the notes" }, PHOTO] });
  await mon_lists(k, { action: "add", items: [PHOTO] }, nova);
  const page = await open(k, "/waiting", as);
  await page.getByRole("group", { name: "Nova" }).getByRole("textbox").fill("Soon");
  await says(page, "1 answer");

  await page.goto(k.url + "/m/" + k.mon + (as.isMobile === true ? "/todo" : ""));
  const rows = () => page.locator("[data-slot=item]:has([role=checkbox])").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top - (el.parentElement?.parentElement?.getBoundingClientRect().top ?? 0))));
  await answer(page, "Card").waitFor();
  const before = await rows();
  expect(before).toHaveLength(3);
  expect(await bar(page).count()).toBe(0);
  await answer(page, "Card").click();
  await page.getByRole("textbox", { name: "Your answer" }).fill("A drawing");
  await says(page, "2 answers");
  await bar(page).getByRole("button", { name: "Send" }).click();
  await until("both sent", async () => await page.getByText(/^Sent \d\d:\d\d$/).count() === 2);
  expect(await rows()).toEqual(before);
  await mon_lists(k, { action: "update", items: [{ id: 1, state: "done" }] });
  await page.getByRole("checkbox", { name: /^Done: Refund/ }).waitFor();
  expect(await rows()).toEqual(before);
  expect([(await told(k)).length, (await told(k, nova)).length]).toEqual([1, 0]);

  await page.goto(k.url + "/waiting");
  await says(page, "1 answer");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a question changed or withdrawn once it was marked says so, shows what was marked, and is left out of the Send", async (_, as) => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [REFUND, DAYS, PHOTO] });
  const page = await open(k, "/waiting", as);
  const [days, photo] = [item(page, /^How many/), item(page, /^What does/)];
  await page.getByRole("button", { name: "Card" }).click();
  await days.getByRole("button", { name: "3 days" }).click();
  await photo.getByRole("textbox").fill("Photos are coming soon");
  await says(page, "3 answers");
  await mon_lists(k, { action: "update", items: [{ id: 2, options: ["7 days", "14 days"] }, { id: 3, state: "open" }] });
  await days.getByText("Monland changed the question. You had marked: 3 days").waitFor();
  await photo.getByText("No longer asked. You had marked: Photos are coming soon").waitFor();
  await says(page, "1 answer");
  expect(await page.getByRole("article").getByRole("button", { pressed: true }).allTextContents()).toEqual(["Card", ""]);

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: k.url });
  await photo.getByRole("button", { name: "Copy" }).click();
  await until("the words copied", async () => await page.evaluate(() => navigator.clipboard.readText()) === "Photos are coming soon");
  await bar(page).getByRole("button", { name: "Send" }).click();
  await bar(page).waitFor({ state: "detached" });
  await days.getByText("You had marked: 3 days").waitFor();
  await days.getByRole("button", { name: "14 days" }).click();
  await bar(page).getByRole("button", { name: "Send" }).click();
  await days.getByText(/^Sent /).waitFor();
  expect((await told(k)).map((text) => text.split("\n").at(-1))).toEqual(["Card", "14 days"]);

  if (as.isMobile === true) {
    await page.getByRole("button", { name: "Back to your mons" }).click();
    await page.getByRole("link", { name: /^Waiting on you/ }).click();
  } else {
    await page.getByRole("group", { name: "Monland" }).getByRole("link", { name: "Monland", exact: true }).click();
    await photo.waitFor({ state: "detached" });
    await page.goBack();
  }
  await days.waitFor();
  expect(await photo.count()).toBe(0);
  await k.kill();
});

test.concurrent("one mon of three that isn't reached keeps its answers marked as not sent, and Try again tells it alone, once, whether its Send or only the reply was lost", async () => {
  const k = await Monland.up();
  const [nova, pip] = [await mon(k, "Nova"), await mon(k, "Pip")];
  for (const id of [k.mon, nova, pip]) {
    await mon_lists(k, { action: "add", items: [DAYS] }, id);
  }
  const page = await open(k, "/waiting", SCREENS[0][1]);
  const of = (name: string) => page.getByRole("group", { name, exact: true });
  for (const name of ["Monland", "Nova", "Pip"]) {
    await of(name).getByRole("button", { name: "3 days" }).click();
  }
  await page.route("**/api/mons/" + nova + "/answers", (r) => r.abort());
  await bar(page).getByRole("button", { name: "Send" }).click();
  await of("Nova").getByText("Not sent, Nova wasn't reached").waitFor();
  await says(page, "1 answer not sent");
  await until("the others sent", async () => await page.getByText(/^Sent \d\d:\d\d$/).count() === 2);
  await page.reload();
  await of("Nova").getByText("Not sent, Nova wasn't reached").waitFor();
  expect([(await told(k)).length, (await told(k, nova)).length, (await told(k, pip)).length]).toEqual([1, 0, 1]);

  await page.unroute("**/api/mons/" + nova + "/answers");
  await page.route("**/api/mons/" + nova + "/answers", async (r) => {
    await r.fetch();
    await r.abort();
  });
  await bar(page).getByRole("button", { name: "Try again" }).click();
  await of("Nova").getByText(/^Sent \d\d:\d\d$/).waitFor();
  await bar(page).waitFor({ state: "detached" });
  expect([(await told(k)).length, (await told(k, nova)).length, (await told(k, pip)).length]).toEqual([1, 1, 1]);
  await k.kill();
});

test.concurrent("Send pressed again and again while it goes, and a server killed as it takes it, tell the mon once", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [DAYS] });
  const page = await open(k, "/waiting", SCREENS[1][1]);
  let cut = false;
  await page.routeWebSocket("**/ws*", (ws) => {
    const server = ws.connectToServer();
    server.onMessage((news) => cut || ws.send(news));
  });
  await page.reload();
  await page.getByRole("button", { name: "3 days" }).click();
  const posts: string[] = [];
  await page.route("**/answers", async (r) => {
    posts.push(r.request().postData() ?? "");
    cut = true;
    await r.fetch();
    await k.crash();
    await r.abort();
  });
  const send = bar(page).getByRole("button", { name: "Send" });
  await until("Send awake", () => send.isEnabled());
  const { x, y } = await send.boundingBox() ?? { x: 0, y: 0 };
  for (let n = 0; n < 5; n++) {
    await page.mouse.click(x + 20, y + 20);
  }
  await page.getByText("Not sent, Monland wasn't reached").waitFor();
  expect(posts).toHaveLength(1);
  await page.unroute("**/answers");
  await bar(page).getByRole("button", { name: "Try again" }).click();
  await until("still not reached", () => bar(page).getByRole("button", { name: "Try again" }).isEnabled());
  cut = false;
  await k.start();
  await page.getByText(/^Sent \d\d:\d\d$/).waitFor();
  await bar(page).waitFor({ state: "detached" });
  expect(await told(k)).toHaveLength(1);
  await k.kill();
});

test.concurrent("what one device sent shows on the other, whose own mark of the same goes and of another stays to send", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [REFUND, DAYS] });
  const [one, two] = [await open(k, "/waiting", SCREENS[0][1]), await open(k, "/waiting", SCREENS[1][1])];
  for (const page of [one, two]) {
    await page.getByRole("button", { name: "Card" }).click();
  }
  await one.getByRole("button", { name: "3 days" }).click();
  await two.getByRole("button", { name: "7 days" }).click();
  await says(two, "2 answers");
  await bar(one).getByRole("button", { name: "Send" }).click();
  await item(two, /^Refund/).getByText(/^Sent \d\d:\d\d$/).waitFor();
  await item(two, /^How many/).getByText(/^Sent \d\d:\d\d: 3 days$/).waitFor();
  await says(two, "1 answer");
  await bar(two).getByRole("button", { name: "Send" }).click();
  await until("the one page has it", async () => (await one.getByRole("article").getByRole("button", { pressed: true }).allTextContents()).join() === "Card,7 days");
  await until("the mon told of the change", async () => (await told(k)).map((text) => text.split("\n").at(-1)).join() === "3 days,7 days");
  await k.kill();
});

test.concurrent("an answer another device changed after this one's Send lost its reply goes again when it is given again", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [DAYS] });
  const [phone, laptop] = [await open(k, "/waiting", SCREENS[0][1]), await open(k, "/waiting", SCREENS[1][1])];
  await phone.route("**/answers", async (r) => {
    await r.fetch();
    await r.abort();
  });
  await phone.getByRole("button", { name: "3 days" }).click();
  await bar(phone).getByRole("button", { name: "Send" }).click();
  await laptop.getByText(/^Sent \d\d:\d\d$/).waitFor();
  await laptop.getByRole("button", { name: "7 days" }).click();
  await bar(laptop).getByRole("button", { name: "Send" }).click();
  await phone.getByRole("button", { name: "7 days", pressed: true }).waitFor();
  await phone.unroute("**/answers");
  await phone.getByRole("button", { name: "3 days" }).click();
  await phone.getByText(/^Sent \d\d:\d\d: 7 days$/).waitFor();
  await bar(phone).getByRole("button", { name: "Send" }).click();
  await laptop.getByRole("button", { name: "3 days", pressed: true }).waitFor();
  await until("the last word told", async () => (await told(k)).map((text) => text.split("\n").at(-1)).join() === "3 days,7 days,3 days");
  await k.kill();
});

test.concurrent("what is marked is still marked after its addon was off for a while", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [DAYS] });
  const page = await open(k, "/waiting", SCREENS[0][1]);
  await page.getByRole("button", { name: "3 days" }).click();
  await says(page, "1 answer");
  await k.api("POST", "/api/addons/todo", { do: "off" });
  await item(page, /^How many/).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Back to your mons" }).click();
  await k.api("POST", "/api/addons/todo", { do: "on" });
  await page.getByRole("link", { name: /^Waiting on you\s*1/ }).click();
  await page.getByRole("button", { name: "3 days", pressed: true }).waitFor();
  await says(page, "1 answer");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a spec, an addon's entry that asks for a yes and what Monland itself asks have nothing to mark, and Add to chat leaves what is typed as it is", async (_, as) => {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: sightings() })).toMatchObject({ status: 200 });
  await k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name: "mine", input: { bird: "heron" } });
  await mon_lists(k, { action: "add", items: [{ text: "Rooms on a map", spec: feature(["A map shows each room."]) }, DAYS] });
  const page = await open(k, "/m/" + k.mon, as);
  const box = page.getByRole("textbox", { name: "Message Monland" });
  await box.fill("Wait with the prices");
  await page.goto(k.url + "/waiting");
  await item(page, /^How many/).waitFor();
  expect(await page.getByRole("group", { name: "Answers" }).count()).toBe(1);
  expect(await item(page, /^Rooms/).getByRole("button").evaluateAll((all) => all.map((el) => el.getAttribute("aria-label") ?? el.textContent))).toEqual(["Add to chat"]);
  await item(page, /^Rooms/).getByRole("link", { name: "Read and approve" }).waitFor();
  await item(page, /^Keep the heron/).getByRole("link", { name: "Look at it" }).waitFor();

  await item(page, /^How many/).getByRole("button", { name: "Add to chat" }).click();
  await page.getByRole("button", { name: "Remove todo 2" }).waitFor();
  expect(await box.inputValue()).toBe("Wait with the prices");
  await page.goto(k.url + "/m/" + k.mon + "/sightings/1");
  await page.getByRole("button", { name: "Ask about it" }).click();
  await page.getByRole("button", { name: "Remove Sighting 1" }).waitFor();
  expect(await box.inputValue()).toBe("Wait with the prices\nWhat did it eat?");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a tap on a question opens it, and any addon's page draws an answer of its own question as Waiting on you does", async (_, as) => {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: sightings() })).toMatchObject({ status: 200 });
  await k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name: "wonder", input: { bird: "heron" } });
  const page = await open(k, "/waiting", as);
  await page.getByRole("button", { name: "A male" }).click();
  await says(page, "1 answer");
  await page.getByRole("article").getByRole("link", { name: "Which heron?" }).click();
  await page.waitForURL("**/m/" + k.mon + "/sightings/1");
  await page.getByRole("button", { name: "A male", pressed: true }).waitFor();
  await page.getByRole("button", { name: "A female" }).click();
  await says(page, "1 answer");
  await bar(page).getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Sent \d\d:\d\d$/).waitFor();
  expect(await told(k)).toEqual(["> [The heron](/m/" + k.mon + "/sightings/1): Which **heron**?\n\nA female"]);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s what is to check from two mons is counted apart in grey and sends no notification; Done goes at once, Not right asks why and goes with the answers, and no card moves", async (_, as) => {
  const k = await Monland.up();
  const nova = await mon(k, "Nova");
  await k.api("POST", "/api/addons", { url: sightings() });
  const t = tag();
  await mon_lists(k, { action: "add", items: [REFUND] });
  const page = await open(k, "/", as);
  const home = (name: string) => page.getByRole("link", { name, exact: true }).waitFor();
  await home("Waiting on you 1");
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  await k.api("POST", "/api/webpush", { endpoint: "https://push.example.net/sub-" + t, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") } });
  for (const [of, bird] of [[k.mon, "heron"], [k.mon, "ghost"], [nova, "crane"], [nova, "stork"]]) {
    await k.api("POST", "/api/addons/sightings/call", { mon: of, name: "show", input: { bird } });
  }
  await home("Waiting on you 4 to check 1");
  expect(await page.getByLabel(/waiting on you$/).allTextContents()).toEqual(["1"]);

  await page.goto(k.url + "/waiting");
  const [heron, ghost, crane, stork] = ["heron", "ghost", "crane", "stork"].map((bird) => item(page, new RegExp("^The " + bird)));
  const filter = (name: string) => page.getByRole("group", { name: "Show" }).getByRole("button", { name: new RegExp("^" + name) }).click();
  await filter("To check");
  await heron.getByText("The map in winter.").waitFor();
  expect(await heron.getByRole("link", { name: "Open the map" }).getAttribute("href")).toBe("https://example.com/map");
  await crane.getByRole("button", { name: "Done", exact: true }).scrollIntoViewIfNeeded();
  await rests(page);
  const before = await tops(page);
  await crane.getByRole("button", { name: "Done", exact: true }).click();
  await until("it struck", () => crane.getByText("The crane is on the map").evaluate((el) => getComputedStyle(el.closest("p") ?? el).textDecorationLine === "line-through"));
  expect(await crane.getByRole("button").count()).toBe(0);
  expect(await tops(page)).toEqual(before);

  await heron.getByRole("button", { name: "Not right" }).click();
  expect(await bar(page).count()).toBe(0);
  await page.keyboard.type("It is a bittern");
  await says(page, "1 answer");
  await heron.getByRole("button", { name: "Not right" }).click();
  await bar(page).waitFor({ state: "detached" });
  await heron.getByRole("button", { name: "Not right" }).click();
  await ghost.getByRole("button", { name: "Not right" }).click();
  await page.keyboard.type("No one there");
  await stork.getByRole("button", { name: "Not right" }).click();
  await page.keyboard.type("Too small");
  await filter("Needs you");
  await answer(page, "Card").click();
  await says(page, "4 answers");
  await filter("To check");
  await page.reload();
  await says(page, "4 answers");
  expect(await heron.getByRole("textbox").inputValue()).toBe("It is a bittern");
  expect(await fake.pushes("/sub-" + t)).toEqual([]);
  await bar(page).getByRole("button", { name: "Send" }).click();
  await ghost.getByText("Not sent. The lake is closed.").waitFor();
  await says(page, "1 answer not sent");
  await until("the others sent", async () => await page.getByText(/^Sent \d\d:\d\d$/).count() === 2);
  const link = (of: string, n: number, bird: string) => "> [The " + bird + "](/m/" + of + "/sightings/" + n + "): The " + bird + " is on the map\n\nNot right\n";
  expect([await told(k), await told(k, nova)]).toEqual([[link(k.mon, 1, "heron") + "It is a bittern\n\n> [Todo 1](/m/" + k.mon + "/todo#1): Refund to the card, or as credit?\n> Yes or no?\n\nCard"], [link(nova, 2, "stork") + "Too small"]]);

  await page.goto(k.url + "/");
  await home("Waiting on you 1 to check 0");
  await k.kill();
});

test.concurrent("a check that comes back in the same words after a Done or a Not right is one to answer anew, on the page that answered it too", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/addons", { url: sightings() });
  const call = (name: string, input: object) => k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name, input, pressed: true });
  await call("show", { bird: "heron" });
  await call("show", { bird: "crane" });
  const page = await open(k, "/waiting", SCREENS[0][1]);
  const heron = item(page, /^The heron/);
  const wrong = async () => {
    await heron.getByRole("button", { name: "Not right", pressed: false }).click();
    await page.keyboard.type("It is a bittern");
    await says(page, "1 answer");
    await rests(page);
    const before = await tops(page);
    await bar(page).getByRole("button", { name: "Send" }).click();
    await heron.getByText(/^Sent/).waitFor();
    expect(await tops(page)).toEqual(before);
  };
  await wrong();
  await until("the mon told", async () => (await told(k)).length === 1);
  expect((await call("back", { key: "1" })).status).toBe(200);
  await heron.getByText(/^Sent/).waitFor({ state: "detached" });
  await wrong();
  await until("the mon told again", async () => (await told(k)).length === 2);

  await call("back", { key: "1" });
  await heron.getByRole("button", { name: "Not right", pressed: false }).waitFor();
  await rests(page);
  await heron.getByRole("button", { name: "Done", exact: true }).click();
  await heron.getByText("Done", { exact: true }).waitFor();
  await until("it gone", async () => await heron.getByRole("button").count() === 0);
  await call("back", { key: "1" });
  await heron.getByRole("button", { name: "Done", exact: true }).waitFor();
  await call("seen", { key: "1" });
  await heron.getByText("No longer to check").waitFor();

  await call("back", { key: "1" });
  await heron.getByRole("button", { name: "Not right", pressed: false }).click();
  await page.keyboard.type("It is a bittern");
  await says(page, "1 answer");
  await call("seen", { key: "1" });
  await heron.getByText("No longer to check").waitFor();
  expect(await heron.getByRole("button", { name: "Not right" }).count()).toBe(0);
  await k.kill();
});

test.concurrent("a long name of what to look at stays inside its check on a narrow phone", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/addons", { url: sightings() });
  await k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name: "show", input: { bird: "of_the_lake_".repeat(3) } });
  const page = await open(k, "/waiting", { ...SCREENS[0][1], viewport: { width: 320, height: 640 } });
  const look = page.getByRole("link", { name: /^the of_the_lake/ });
  await look.waitFor();
  const card = await page.getByRole("article").boundingBox();
  const over = await look.evaluate((el) => Math.max(...[el, ...el.children].map((x) => x.getBoundingClientRect().right)));
  expect(over).toBeLessThanOrEqual((card?.x ?? 0) + (card?.width ?? 0));
  await k.kill();
});

test.concurrent("an answer sent to a question that says all by itself stays on it as its mon gives the item another title", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Refunds", state: "waiting", need: "Does a refund for a cancelled stay go back to the card it was paid with, or to the guest as credit?", options: ["Card", "Credit"] }] });
  const page = await open(k, "/waiting", SCREENS[0][1]);
  await item(page, /^Refunds/).getByRole("button", { name: "Card" }).click();
  await bar(page).getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Sent \d\d:\d\d$/).waitFor();
  await mon_lists(k, { action: "update", items: [{ id: 1, text: "Refunds for a cancelled stay" }] });
  await item(page, /^Refunds for a cancelled stay/).getByText(/^Sent \d\d:\d\d$/).waitFor();
  await k.kill();
});
