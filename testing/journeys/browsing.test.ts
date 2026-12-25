import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright-core";
import { BOXES, chrome, COOKIE, files_with, pages, running } from "../browsing.ts";
import { built } from "../extensions.ts";
import { chat, fake, Monland, ROOT, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

async function phone(k: Monland, mon = k.mon, more: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await browser.newContext({ ...more, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + mon);
  return page;
}

async function up(k: Monland): Promise<void> {
  await until("the browser extension up", async () => (await k.api("POST", "/api/extensions/browser/settings", { set: { program: chrome() } })).status === 200);
}

type Step = [tool: string, input: object];

async function does(match: string, ...steps: Step[]): Promise<void> {
  await fake.next(match, { what: "tool", calls: steps.map(([tool, input]) => ["browser__" + tool, input]) });
}

async function texts(k: Monland, mon = k.mon): Promise<string[]> {
  return (await chat(k, mon)).map((m) => m.text);
}

async function type(card: Locator, label: string, text: string): Promise<void> {
  const field = card.getByLabel(label, { exact: true });
  await field.tap();
  await until("the page's own field has it", () => field.evaluate((el) => document.activeElement === el));
  await field.pressSequentially(text);
}

test.concurrent("a mon reaches a sign-in, the user does it in the chat on a phone and keeps the password, the mon goes on and later signs in by itself after a yes, and nothing Monland keeps, sends or logs has the password", async () => {
  const [k, site, t, password] = [await Monland.up(), pages(), tag(), "Hunter2 & co"];
  await up(k);
  const page = await phone(k);
  await does(t + ": orders", ["open", { url: site.at + "/login" }], ["hand_over", { why: "Sign in to the shop, so I can look up your orders." }]);
  await k.tell(t + ": orders");
  const card = page.getByRole("group", { name: "Sign in to " + new URL(site.at).host, exact: true });
  await card.locator("img").waitFor();
  await card.getByText("Sign in to the shop, so I can look up your orders.").waitFor();
  await card.getByRole("button", { name: "Save password" }).tap();
  await card.getByRole("button", { name: "Password will be saved" }).waitFor();
  await type(card, "Email", "ann@example.com");
  await type(card, "Password", password);

  await does("They saved the password for " + site.at, ["open", { url: site.at + "/careless" }], ["read", {}], ["screenshot", {}], ["click", { on: "e999" }], ["open", { url: site.at + "/login?then=/careless" }], ["sign_in", {}]);
  await card.getByLabel("Password", { exact: true }).press("Enter");
  await card.waitFor({ state: "detached" });
  expect(site.did).toEqual(["ann@example.com\t" + password]);

  const asked = page.getByRole("group", { name: "Let browser use the saved password for " + site.at + " ann@example.com?" });
  await asked.getByRole("button", { name: "Yes" }).waitFor();
  await until("it takes a tap", async () => await asked.getByRole("button", { name: "Yes" }).getAttribute("aria-disabled") !== "true");
  await does("is filled in. Press the button to sign in", ["type", { key: "Enter" }], ["read", {}]);
  await asked.getByRole("button", { name: "Yes" }).tap();
  await until("the second sign-in", () => site.did.length === 2);
  expect(site.did[1]).toBe("ann@example.com\t" + password);
  await until("the page after it", async () => (await texts(k)).filter((text) => text.includes("Your password is [hidden]")).length >= 2);
  expect((await texts(k)).some((text) => text.includes("No picture: the page shows a password"))).toBe(true);

  await k.kill("SIGTERM");
  for (const secret of ["Hunter2", encodeURIComponent(password), COOKIE]) {
    expect(files_with(k.home, secret).filter((file) => secret === COOKIE || !file.includes("/Cache/"))).toEqual([]);
  }
  await site.stop();
}, 60000);

test.concurrent("a user on a phone opens the line of what the mon browses, takes control of the page, types in it and hands it back, and the mon is told that they filled it in, not with what", async () => {
  const [k, site, t] = [await Monland.up(), pages(), tag()];
  await up(k);
  const page = await phone(k);
  await does(t, ["open", { url: site.at + "/listens" }]);
  await k.tell(t);
  const host = new URL(site.at).host;
  const line = page.getByRole("button", { name: "Browsing " + host });
  await line.waitFor();
  await line.tap();
  const watched = page.getByRole("group", { name: "Browsing " + host, exact: true });
  await watched.locator("img").waitFor();
  expect(await watched.getByRole("textbox").count()).toBe(0);
  await watched.getByRole("button", { name: "Take control" }).tap();
  const card = page.getByRole("group", { name: "You have " + host, exact: true });
  await card.locator("img").waitFor();
  await line.waitFor({ state: "detached" });
  await type(card, "Name", "Ann Example");
  await card.getByRole("button", { name: "Hand back" }).tap();
  await card.waitFor({ state: "detached" });
  await line.waitFor();
  await does(t + ": go on", ["read", {}]);
  await k.tell(t + ": go on");
  await until("the page read", async () => (await texts(k)).some((text) => text.includes("[filled by the user]") && text.includes("The user had the page for a while")));
  expect((await texts(k)).filter((text) => text.includes("Ann Example"))).toEqual([]);
  await k.kill();
  await site.stop();
});

test.concurrent("the built program's browser works for two mons at once, and an open card is the same on two screens and there again after a restart", async () => {
  const [k, site, t] = [await Monland.up(), pages(), tag()];
  await k.kill();
  k.built = built(path.join(ROOT, "extensions/browser"));
  await k.start();
  await up(k);
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const other = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; name: string }> }).mons.find((m) => m.name === "Heron")?.id ?? "";
  await does(t + ": one", ["open", { url: site.at + "/login" }], ["hand_over", { why: "Sign in." }]);
  await does(t + ": two", ["open", { url: site.at + "/form" }], ["read", {}]);
  await Promise.all([k.tell(t + ": one"), k.tell(t + ": two", other)]);
  await until("the other mon's page", async () => (await texts(k, other)).some((text) => text.includes("Home in a new tab")));

  const name = { name: "Sign in to " + new URL(site.at).host, exact: true };
  const screens = (await Promise.all([phone(k), phone(k)])).map((page) => page.getByRole("group", name));
  await Promise.all(screens.map((card) => card.locator("img").waitFor()));
  await screens[0].getByRole("button", { name: "Save password" }).tap();
  await screens[1].getByRole("button", { name: "Password will be saved" }).waitFor();
  const sent = screens[1].page().waitForRequest("**/input");
  await type(screens[1], "Email", "before a restart");
  const before = await sent;

  await k.kill();
  await k.start();
  const [card] = screens;
  await card.getByText("The page was opened again, so what was typed before is gone.").waitFor();
  await card.locator("img").waitFor();
  expect((await k.api("POST", new URL(before.url()).pathname, before.postDataJSON())).json).toEqual({ error: "This picture is gone." });
  await type(card, "Email", "bo@example.com");
  await type(card, "Password", "after a restart");
  await card.getByLabel("Password", { exact: true }).press("Enter");
  await Promise.all(screens.map((x) => x.waitFor({ state: "detached" })));
  expect(site.did).toEqual(["bo@example.com\tafter a restart"]);
  expect(running(k.dir).length).toBe(1);
  await k.kill();
  await until("no browser left behind", () => running(k.dir).length === 0);
  await site.stop();
}, 60000);

async function handed(k: Monland, url: string): Promise<Locator> {
  const t = tag();
  await does(t, ["open", { url }], ["hand_over", { why: "Join, please." }]);
  await k.tell(t);
  const page = await phone(k);
  const live = page.getByRole("group", { name: "live" });
  await live.locator("img").waitFor();
  await live.locator("input").first().waitFor();
  return live;
}

for (const boxes of Object.keys(BOXES)) {
  test.concurrent("a name, a code and a password typed without a stop, before the screen has word of any field, go each where the page asks for it, boxes: " + boxes, async () => {
    const [k, site] = [await Monland.up(), pages()];
    await up(k);
    for (const [from, keeps, text] of [["code", "", "419283Hunter2"], ["name", "", "Ann419283Hunter2"], ["name", "&keeps", "Ann419283Hunter2"]] as const) {
      const live = await handed(k, site.at + "/steps?boxes=" + boxes + "&from=" + from + keeps);
      await live.locator("input").first().tap();
      await live.page().keyboard.type(text, { delay: 40 });
      await live.page().keyboard.press("Enter");
      await until("the form sent", () => site.did.length > 0);
      expect([from, keeps, site.did.splice(0)]).toEqual([from, keeps, [text.replace("Ann", "Ann ").replace("419283", "419283 ")]]);
      await live.page().getByRole("button", { name: "Hand back" }).tap();
      await live.waitFor({ state: "detached" });
    }
    await k.kill();
    await site.stop();
  }, 60000);

  test.concurrent("a user who stops in the middle of a code goes on where the page is, and in the password it asks for next, boxes: " + boxes, async () => {
    const [k, site] = [await Monland.up(), pages()];
    await up(k);
    const live = await handed(k, site.at + "/steps?from=code&boxes=" + boxes);
    await live.locator("input").first().tap();
    for (const part of ["41", "9", "283", "Hun", "ter2"]) {
      await live.page().keyboard.type(part);
      await Bun.sleep(1400);
    }
    await live.page().keyboard.press("Enter");
    await until("the form sent", () => site.did.length > 0);
    expect(site.did).toEqual(["419283 Hunter2"]);
    await k.kill();
    await site.stop();
  }, 60000);
}

test.concurrent("a page is told the languages and time zone of the device the user has the app open on", async () => {
  const [k, site, t] = [await Monland.up(), pages(), tag()];
  await up(k);
  const kept = () => (fs.existsSync(k.dir + "/locale.json") ? fs.readFileSync(k.dir + "/locale.json", "utf8") : "");
  const other = await phone(k, k.mon, { locale: "pt-BR", timezoneId: "America/Bahia" });
  await until("the first device", () => kept().includes("pt-BR"));
  const last = await phone(k, k.mon, { locale: "de-CH", timezoneId: "Asia/Tokyo" });
  await until("the second device", () => kept().includes("de-CH"));
  await last.close();
  const again = other.waitForEvent("websocket", { predicate: async (ws) => await ws.waitForEvent("framereceived").then(() => true, () => false), timeout: 30000 });
  await k.kill();
  await k.start();
  await again;
  expect(kept()).toContain("de-CH");
  await up(k);
  await does(t, ["open", { url: site.at + "/locale" }]);
  await k.tell(t);
  await until("page, frame and worker", () => site.did.length === 3);
  expect(site.did.toSorted()).toEqual(["frame", "page", "worker"].map((where) => where + " de-CH de-CH de Asia/Tokyo -540"));
  await k.kill();
  await site.stop();
});

test.concurrent("the picture is of what the page shows where it is scrolled to, a form far down it and then the whole page as the user scrolls on", async () => {
  const [k, site, t] = [await Monland.up(), pages(), tag()];
  await up(k);
  const page = await phone(k);
  await does(t, ["open", { url: site.at + "/low" }], ["hand_over", { why: "Sign in." }]);
  await k.tell(t);
  const live = page.getByRole("group", { name: "live" });
  const colour = (y: number) => live.locator("img").evaluate((img: HTMLImageElement, at) => {
    const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const ctx = canvas.getContext("2d");
    ctx?.drawImage(img, 0, 0);
    const [r, g, b] = ctx?.getImageData(img.naturalWidth * 0.5, img.naturalHeight * at, 1, 1).data ?? [];
    return r > 200 && g > 200 && b > 200 ? "white" : r > 200 ? "red" : g > 200 ? "green" : b > 200 ? "blue" : "none";
  }, y);
  await until("the form", async () => await colour(0.9) === "green");
  await page.getByRole("button", { name: "Open full page" }).tap();
  await until("the page around it", async () => await colour(0.03) === "red" && await colour(0.95) === "green");
  await live.hover();
  for (let n = 0; n < 5; n++) {
    await page.mouse.wheel(0, 200);
  }
  await until("what is below", async () => await colour(0.03) === "blue" && await colour(0.95) === "blue");
  await k.kill();
  await site.stop();
});
