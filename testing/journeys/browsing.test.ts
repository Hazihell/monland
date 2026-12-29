import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page, type Request } from "playwright-core";
import { z } from "zod";
import { BOXES, chrome, COOKIE, files_with, pages, port_of, running } from "../browsing.ts";
import { built } from "../addons.ts";
import { rests } from "../press.ts";
import { chat, fake, Monland, ROOT, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 }, isMobile: false };

async function phone(k: Monland, mon = k.mon, more: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await k.context(browser, { ...PHONE, ...more });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + mon);
  return page;
}

async function up(k: Monland): Promise<void> {
  await until("the browser addon up", async () => (await k.api("POST", "/api/addons/browser/settings", { set: { program: chrome() } })).status === 200);
}

type Step = [tool: string, input: object];

async function does(match: string, ...steps: Step[]): Promise<void> {
  await fake.next(match, { what: "tool", calls: steps.map(([tool, input]) => ["browser__" + tool, input]) });
}

async function texts(k: Monland, mon = k.mon): Promise<string[]> {
  return (await chat(k, mon)).map((m) => m.text);
}

function on_phone(page: Page, title = / needs you on /) {
  const small = page.getByRole("group", { name: title });
  const screen = page.getByRole("dialog");
  const sheet = async () => await small.getByRole("button", { name: "Open", exact: true }).tap();
  const show = async () => {
    await sheet();
    await screen.getByRole("button", { name: "Full screen" }).tap();
    await until("it fills the screen", async () => (await box_of(screen)).y === 0 && (await box_of(screen)).height === page.viewportSize()?.height);
  };
  return { small, screen, sheet, show };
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
  const { small, screen: card, sheet } = on_phone(page, new RegExp(" needs you on " + new URL(site.at).host + "$"));
  await small.getByText("Sign in to the shop, so I can look up your orders.").waitFor();
  await sheet();
  await card.locator("img").waitFor();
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

test.concurrent("a user on a phone opens the line of what the mon browses, takes control of the page, which fills the screen at once, types in it and hands it back, and the mon is told that they filled it in, not with what", async () => {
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
  await rests(page);
  await watched.getByRole("button", { name: "Take control" }).tap();
  const { small, screen: card, sheet } = on_phone(page, new RegExp("^You have " + host + "$"));
  await card.locator("img").waitFor();
  await line.waitFor({ state: "detached" });
  await type(card, "Name", "Ann Example");
  await card.getByRole("button", { name: "Close" }).tap();
  await card.waitFor({ state: "detached" });
  await small.waitFor();
  await sheet();
  await card.getByRole("button", { name: "Done", exact: true }).tap();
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
  await k.crash();
  k.built = built(path.join(ROOT, "addons/browser"));
  await k.start();
  await up(k);
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const other = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; name: string }> }).mons.find((m) => m.name === "Heron")?.id ?? "";
  await does(t + ": one", ["open", { url: site.at + "/login" }], ["hand_over", { why: "Sign in." }]);
  await does(t + ": two", ["open", { url: site.at + "/form" }], ["read", {}]);
  await Promise.all([k.tell(t + ": one"), k.tell(t + ": two", other)]);
  await until("the other mon's page", async () => (await texts(k, other)).some((text) => text.includes("Home in a new tab")));

  const name = { name: "Sign in to " + new URL(site.at).host, exact: true };
  const screens = (await Promise.all([phone(k, k.mon, DESK), phone(k, k.mon, DESK)])).map((page) => page.getByRole("group", name));
  await Promise.all(screens.map((card) => card.locator("img").waitFor()));
  await screens[0].getByRole("button", { name: "Save password" }).tap();
  await screens[1].getByRole("button", { name: "Password will be saved" }).waitFor();
  const sent = screens[1].page().waitForRequest("**/input");
  await type(screens[1], "Email", "before a restart");
  const before = await sent;

  await k.crash();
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
  await on_phone(page).sheet();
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
      await live.page().getByRole("button", { name: "Done", exact: true }).tap();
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
  await k.crash();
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
  const page = await phone(k, k.mon, DESK);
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
    await page.mouse.wheel(0, 400);
  }
  await until("what is below", async () => await colour(0.03) === "blue" && await colour(0.95) === "blue");
  await k.kill();
  await site.stop();
});

test.concurrent("a phone's card and bar name the site the page is really on, as it goes to a sign-in window of another site and back, and the user does all of it on the whole screen", async () => {
  const [k, site, t] = [await Monland.up(), pages(), tag()];
  await up(k);
  const page = await phone(k);
  await does(t, ["open", { url: site.at + "/fits" }], ["hand_over", { why: "Sign in, please." }]);
  await k.tell(t);
  const host = new URL(site.at).host;
  const other = host.replace("127.0.0.1", "localhost");
  const { small, screen, show } = on_phone(page);
  await small.getByText("needs you on " + host).waitFor();
  expect(await screen.count()).toBe(0);
  await show();
  await screen.getByRole("heading", { name: host }).waitFor();
  const live = page.getByRole("group", { name: "live" });
  const under_bar = async () => 844 - ((await screen.locator("header").boundingBox())?.height ?? 0);
  await until("the page as large as the screen under the bar", async () => site.did.includes("390x" + await under_bar()) && (await live.boundingBox())?.height === await under_bar());
  await live.tap({ position: { x: 100, y: 45 } });
  await screen.getByRole("heading", { name: other }).waitFor();
  await screen.getByRole("button", { name: "Close" }).tap();
  await small.getByText("needs you on " + other).waitFor();
  await show();
  await type(screen, "Email", "ann@example.com");
  await type(screen, "Password", "sesame-9");
  await screen.getByLabel("Password", { exact: true }).press("Enter");
  await until("the sign-in", () => site.did.includes("ann@example.com\tsesame-9"));
  await screen.getByRole("heading", { name: host }).waitFor();
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent.each(["sheet", "show"] as const)("a page on a phone (%s) as Monland starts again is there again by itself, not another page of the same chat, and the user goes on in it", async (opens) => {
  const [k, site, t] = [await Monland.up(), pages(), tag()];
  await up(k);
  const page = await phone(k);
  const { screen, [opens]: open_it } = on_phone(page);
  await does(t + ": one", ["open", { url: site.at + "/listens" }], ["hand_over", { why: "Look at this, please." }]);
  await k.tell(t + ": one");
  await open_it();
  await screen.getByRole("button", { name: "Done", exact: true }).tap();
  await screen.waitFor({ state: "detached" });
  await rests(page);
  await does(t + ": two", ["open", { url: site.at + "/login" }], ["hand_over", { why: "Sign in, please." }]);
  await k.tell(t + ": two");
  await open_it();
  await screen.locator("img").waitFor();
  const open = page.url();
  await type(screen, "Email", "ann@example.com");
  await page.setViewportSize({ width: 390, height: 460 });
  await Bun.sleep(500);

  await k.crash("SIGTERM");
  await k.start();
  // the keyboard goes with the field it was open for
  await until("no field", () => page.evaluate(() => !(document.activeElement instanceof HTMLInputElement)));
  await page.setViewportSize({ width: 390, height: 844 });
  const told = screen.getByRole("status").filter({ hasText: "The page was opened again, so what was typed before is gone." });
  await until("all of the note in view", () => told.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
  }));
  await screen.locator("img").waitFor();
  expect(page.url()).toBe(open);
  await type(screen, "Email", "bo@example.com");
  await told.waitFor({ state: "detached" });
  await type(screen, "Password", "after a restart");
  await screen.getByLabel("Password", { exact: true }).press("Enter");
  await until("the sign-in", () => site.did.includes("bo@example.com\tafter a restart"));
  await screen.waitFor({ state: "detached" });
  await k.kill();
  await site.stop();
}, 60000);

async function knob_in(live: Locator): Promise<{ x: number; y: number } | null> {
  return await live.locator("img").evaluate((img: HTMLImageElement) => {
    const [w, h] = [img.naturalWidth, img.naturalHeight];
    const ctx = new OffscreenCanvas(w, h).getContext("2d");
    ctx?.drawImage(img, 0, 0);
    const data = ctx?.getImageData(0, 0, w, h).data ?? [];
    const blue = Array.from({ length: w * h }, (_, k) => k).filter((k) => Math.abs(data[4 * k] - 34) + Math.abs(data[4 * k + 1] - 102) + Math.abs(data[4 * k + 2] - 204) < 30);
    const middle = (all: number[], size: number) => (Math.min(...all) + Math.max(...all)) / 2 / size;
    return blue.length < 500 ? null : { x: middle(blue.map((k) => k % w), w) * img.clientWidth, y: middle(blue.map((k) => Math.floor(k / w)), h) * img.clientHeight };
  });
}

for (const [where, path] of [["in the page itself", "/wide"], ["in another site's frame", "/wide?framed"]]) {
  test.concurrent("a page wider than the phone opens at its slider captcha, a finger drawn sideways beside it moves the page and selects nothing, and one on its knob solves it, " + where, async () => {
    const [k, site, t] = [await Monland.up(), pages(), tag()];
    await up(k);
    await does(t, ["open", { url: site.at + path }], ["hand_over", { why: "Show you're a person." }]);
    await k.tell(t);
    const page = await phone(k);
    const { screen, show } = on_phone(page);
    await show();
    const live = page.getByRole("group", { name: "live" });
    await live.locator("img").waitFor();
    const knob_at = async (x: number) => {
      let at: { x: number; y: number } | null = null;
      await until("the knob at " + x, async () => (at = await knob_in(live).catch(() => null)) !== null && Math.abs(at.x - x) < 12);
      return at ?? { x: 0, y: 0 };
    };
    const cdp = await page.context().newCDPSession(page);
    const swipe = async ({ x, y }: { x: number; y: number }, by: number) => {
      const { x: left, y: top } = await box_of(live);
      const touch = async (type: "touchStart" | "touchMove" | "touchEnd", to?: number) => await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: to === undefined ? [] : [{ x: left + to, y: top + y }] });
      await touch("touchStart", x);
      for (let n = 1; n <= 10; n++) {
        await touch("touchMove", x + (by * n) / 10);
        await Bun.sleep(16);
      }
      await touch("touchEnd");
    };

    const { y } = await knob_at(74);
    expect(y > 200 && y < 600).toBe(true);
    await Bun.sleep(1000);
    await swipe({ x: 150, y: y - 280 }, 80);
    await knob_at(154);
    await swipe({ x: 250, y: y - 280 }, -80);
    await until("the captcha solved", async () => {
      await swipe(await knob_at(74), 250);
      await Bun.sleep(1000);
      return site.did.includes("solved");
    });
    expect(site.did).not.toContain("selected");
    await screen.waitFor({ state: "detached" });
    await k.kill();
    await site.stop();
  }, 60000);
}

function tells(body: string) {
  const [did, asked]: [string[], string[]] = [[], []];
  const told_at: number[] = [];
  const site = Bun.serve({
    port: 0, hostname: "127.0.0.1", idleTimeout: 60,
    async fetch(req) {
      const { pathname, searchParams } = new URL(req.url);
      asked.push(pathname);
      if (pathname === "/slow") {
        await Bun.sleep(12000);
      }
      if (pathname === "/did") {
        did.push(searchParams.get("x") ?? "");
        told_at.push(Date.now());
        return new Response();
      }
      return new Response("<!doctype html><meta name=viewport content='width=device-width'><style>body{margin:0}button{display:block;width:100%;height:50px}input{display:block;height:44px;margin:40px 24px}</style>" + body + "<script>const tell=(x)=>fetch('/did?x='+encodeURIComponent(x),{keepalive:true});const size=()=>tell('size '+innerWidth);size();addEventListener('resize',size);addEventListener('input',(e)=>tell('typed '+e.target.value));addEventListener('click',(e)=>e.target.tagName==='BUTTON'&&tell('pressed'))</script>", { headers: { "content-type": "text/html" } });
    },
  });
  return { did, told_at, asked, at: "http://127.0.0.1:" + site.port, stop: async () => await site.stop(true) };
}

const EMAIL = "<input aria-label=Email>";

async function given(url: string, as: BrowserContextOptions = {}) {
  const [k, t] = [await Monland.up(), tag()];
  await up(k);
  await does(t, ["open", { url }], ["hand_over", { why: "Go on here, please." }]);
  await k.tell(t);
  const page = await phone(k, k.mon, as);
  return { k, page, ...on_phone(page) };
}

test.concurrent("Done waits for the last letters on a slow link and hands the page back with them, though the user closes the screen meanwhile", async () => {
  const site = tells(EMAIL);
  const { k, page, small, screen, show } = await given(site.at);
  const { promise: closed, resolve: close } = Promise.withResolvers<undefined>();
  await page.route("**/input", async (route) => {
    await closed;
    await route.continue();
  });
  await show();
  await type(screen, "Email", "ann@example.com");
  await screen.getByRole("button", { name: "Done", exact: true }).tap();
  await screen.getByRole("button", { name: "Close", exact: true }).tap();
  await screen.waitFor({ state: "detached" });
  close(undefined);
  await small.waitFor({ state: "detached" });
  await until("the mon told", async () => (await texts(k)).some((text) => text.includes("handed the page back")));
  expect(site.did.filter((x) => x.startsWith("typed ")).at(-1)).toBe("typed ann@example.com");
  expect(await page.getByText("may not have reached the page").count()).toBe(0);
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("a tablet's keyboard, which makes the view as low as a phone's, leaves the page in the chat and the user typing in it, where a phone on its side has the small card", async () => {
  const site = tells(EMAIL);
  const { k, page } = await given(site.at, { viewport: { width: 1024, height: 768 } });
  const live = page.getByRole("group", { name: "live" });
  await live.locator("img").waitFor();
  await type(live, "Email", "abc");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 400, screenWidth: 1024, screenHeight: 768, deviceScaleFactor: 2, mobile: true });
  await until("the lower view", () => page.evaluate(() => innerHeight === 400));
  await Bun.sleep(500);
  await page.keyboard.type("def");
  await until("all of it", () => site.did.includes("typed abcdef"));
  expect([await live.count(), await page.getByRole("button", { name: "Open", exact: true }).count()]).toEqual([1, 0]);
  const turned = await phone(k, k.mon, { viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 } });
  await turned.getByRole("button", { name: "Open", exact: true }).waitFor();
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("a page on a phone's whole screen has the phone's width again after a restart so quick that the phone never saw it gone", async () => {
  const site = tells(EMAIL);
  const { k, page, screen, show } = await given(site.at);
  // the phone hears of the restart only once the card is there again
  let through = true;
  let again: () => void = () => {};
  await page.routeWebSocket("**/*", (ws) => {
    const go = () => {
      ws.connectToServer();
    };
    through ? go() : (again = go);
  });
  await page.reload();
  await show();
  await screen.locator("img").waitFor();
  const widths = () => site.did.filter((x) => x.startsWith("size "));
  await until("the phone's width", () => widths().at(-1) === "size 390");
  through = false;
  const before = widths().length;
  await k.crash();
  await k.start();
  await until("the page again", () => widths().length > before);
  await Bun.sleep(1500);
  expect(await screen.count()).toBe(1);
  through = true;
  again();
  await until("the phone's width again", () => widths().at(-1) === "size 390" && widths().length > before + 1);
  await Bun.sleep(1000);
  expect([widths().at(-1), await screen.getByRole("button", { name: "Open full page" }).count()]).toEqual(["size 390", 0]);
  await k.kill();
  await site.stop();
}, 60000);

// how long after what finds came the last finger came down: a busy computer
// can make the second tap of a double tap a tap of its own
async function lateness(page: Page, finds: string): Promise<() => Promise<number>> {
  await page.evaluate((finds) => {
    let came = 0;
    const look = () => {
      came = document.querySelector(finds) === null ? 0 : came || performance.now();
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
    addEventListener("pointerdown", () => (document.body.dataset.late = String(came === 0 ? 0 : performance.now() - came)), true);
  }, finds);
  return async () => Number(await page.locator("body").getAttribute("data-late"));
}

const QUICK_MS = 550;

async function box_of(what: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return await what.boundingBox({ timeout: 1000 }).catch(() => null) ?? { x: 0, y: 0, width: 0, height: 0 };
}

// from which to which of the page's own pixels on the screen the user sees
async function sees_of(screen: Locator): Promise<number[]> {
  return await screen.locator("img").evaluate((el) => {
    const [all, seen] = [el, el.parentElement?.parentElement ?? el].map((x) => x.getBoundingClientRect());
    return [seen.top - all.top, seen.bottom - all.top].map((y) => (y * 390) / all.width);
  });
}

async function swipe_up(page: Page, screen: Locator, by: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { x, y, width, height } = await screen.locator("img").evaluate((el) => (el.parentElement?.parentElement ?? el).getBoundingClientRect().toJSON() as Record<"x" | "y" | "width" | "height", number>);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", gone = 0) => await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x + width / 2, y: y + (height + by) / 2 - by * gone }] });
  await touch("touchStart");
  for (let n = 1; n <= 20; n++) {
    await touch("touchMove", n / 20);
    await Bun.sleep(16);
  }
  await touch("touchEnd");
  await Bun.sleep(1200);
}

const TELLS_PLACE = "<script>const told=()=>{const r=words.getBoundingClientRect();tell('words '+[innerWidth,r.top,r.bottom]);tell('y '+scrollY)};addEventListener('resize',told);addEventListener('scroll',told)</script>";
const place_in = (did: string[], what: "words" | "y") => did.findLast((x) => x.startsWith(what + " "))?.slice(what.length + 1).split(",").map(Number) ?? [];

const APPROVE = "<main style='padding:24px'><h1 id=words>Open the app\n on your phone</h1><p>Then enter this code there.</p><div style='margin-top:70px;font-size:32px'>WDJB-MJHT</div></main>";

for (const [what, body] of [
  ["a short page", APPROVE],
  ["a tall page", APPROVE + "<p style='height:1500px'>How it works</p>"],
  ["a tall page with a drawing over its message", "<div style='height:640px;background:#cde'></div>" + APPROVE + "<p style='height:1500px'>How it works</p>"],
  ["a page with its message at its end", "<div style='height:640px;background:#cde'></div><main style='padding:24px'><h1 id=words>Open the app on your phone</h1><p>Then come back here.</p></main>"],
  ["a page with a chat bubble", APPROVE + "<div style='position:fixed;right:16px;bottom:16px;width:56px;height:56px;background:#26c'></div>"],
  ["a page with a cookie bar", APPROVE + "<div style='position:fixed;left:0;right:0;bottom:0;padding:16px;background:#eee'>We use cookies.<button>Fine</button></div>"],
] as const) {
  test.concurrent("the sheet opens with an approval's message in view: " + what, async () => {
    const site = tells(body + TELLS_PLACE);
    const { k, screen, sheet } = await given(site.at);
    await sheet();
    await screen.locator("img").waitFor();
    await until("the page at a phone's size", () => place_in(site.did, "words")[0] === 390);
    await Bun.sleep(4000);
    const [, top, bottom] = place_in(site.did, "words");
    const [from, to] = await sees_of(screen);
    expect(from).toBeLessThanOrEqual(top);
    expect(to).toBeGreaterThanOrEqual(bottom);
    await k.kill();
    await site.stop();
  }, 60000);
}

test.concurrent("an approval's message under the first screen leaves the page at its top, and swipes in the sheet reach it", async () => {
  const site = tells("<div style='height:900px;background:#cde'></div>" + APPROVE + "<p style='height:1500px'>How it works</p>" + TELLS_PLACE);
  const { k, page, screen, sheet } = await given(site.at);
  await sheet();
  await screen.locator("img").waitFor();
  await until("the page at a phone's size", () => place_in(site.did, "words")[0] === 390);
  await Bun.sleep(4000);
  expect((await sees_of(screen))[0]).toBeCloseTo(0, 0);
  expect(place_in(site.did, "y")).toEqual([0]);
  await until("the message in view", async () => {
    await swipe_up(page, screen, 500);
    const [[, top, bottom], [from, to]] = [place_in(site.did, "words"), await sees_of(screen)];
    return from <= top && bottom <= to;
  });
  await k.kill();
  await site.stop();
}, 60000);

async function answer_of(ws: WebSocket, method: string, params: object): Promise<string> {
  const from = Date.now();
  const answer = new Promise<string>((ok) => (ws.onmessage = ({ data }) => ok(String(data).slice(0, 300))));
  ws.send(JSON.stringify({ id: 1, method, params }));
  return method + ": " + await Promise.race([answer, Bun.sleep(2000).then(() => "no answer")]) + " after " + (Date.now() - from) + " ms";
}

async function chrome_now(k: Monland, at: string): Promise<string[]> {
  const all: unknown = await (await fetch("http://127.0.0.1:" + port_of(k.dir) + "/json/list")).json();
  const ws = new WebSocket(z.array(z.object({ url: z.string(), webSocketDebuggerUrl: z.string() })).parse(all).find((t) => t.url.startsWith(at))?.webSocketDebuggerUrl ?? "");
  await Promise.race([new Promise((ok) => (ws.onopen = ok)), Bun.sleep(2000)]);
  const place = { expression: "JSON.stringify([scrollY, innerWidth, innerHeight, document.visibilityState])" };
  const got = [await answer_of(ws, "Runtime.evaluate", place), await answer_of(ws, "Input.dispatchMouseEvent", { type: "mouseWheel", x: 195, y: 300, deltaX: 0, deltaY: 100 }), await answer_of(ws, "Runtime.evaluate", place)];
  ws.close();
  return got;
}

async function swipes_seen(k: Monland, page: Page, screen: Locator, site: ReturnType<typeof tells>) {
  const began = Date.now();
  const all: Array<[at: number, what: string]> = [];
  const note = (what: string) => void all.push([Date.now(), what]);
  const open = new Map<Request, number>();
  page.on("request", (req) => req.url().endsWith("/input") && open.set(req, Date.now()));
  const ends = (how: string) => (req: Request) => {
    const from = open.get(req);
    from !== undefined && open.delete(req) && all.push([from, "input " + how + " after " + (Date.now() - from) + " ms: " + (req.postData() ?? "").slice(0, 120)]);
  };
  page.on("requestfinished", ends("answered"));
  page.on("requestfailed", ends("failed"));
  await page.evaluate(() => {
    const touched: Array<[number, string]> = [];
    Object.assign(window, { touched });
    for (const kind of ["pointerdown", "pointerup", "pointercancel"]) {
      addEventListener(kind, (ev) => ev.target instanceof Element && touched.push([Date.now(), kind + (ev.target.closest("[data-press^=picture]") === null ? " beside" : " on") + " the picture: " + ev.target.outerHTML.slice(0, 80)]), true);
    }
  });
  const told = async (): Promise<string> => {
    const until_now = [...site.did.map((did, n): [number, string] => [site.told_at[n], "the page: " + did]), ...all, ...[...open].map(([req, from]): [number, string] => [from, "input UNANSWERED: " + (req.postData() ?? "").slice(0, 120)])];
    const [touched, sheet, answers, log] = await Promise.allSettled([
      Promise.race([page.evaluate((): unknown => Reflect.get(window, "touched")), Bun.sleep(2000)]).then((x) => z.array(z.tuple([z.number(), z.string()])).parse(x)),
      screen.evaluate((el) => el.outerHTML.replace(/ (?:class|d|src)="[^"]*"/g, "").slice(0, 3000), undefined, { timeout: 2000 }),
      chrome_now(k, site.at),
      fs.promises.readFile(path.join(k.dir, "addons/browser/log"), "utf8"),
    ]);
    const line = [...until_now, ...(touched.status === "fulfilled" ? touched.value : [[Date.now(), "the touches can't be read: " + String(touched.reason)] satisfies [number, string]])].toSorted(([a], [b]) => a - b).map(([at, what]) => String(at - began).padStart(6) + " " + what);
    return [...line, "the sheet: " + JSON.stringify(sheet), "Chrome: " + JSON.stringify(answers), "the addon's log, 0 is " + new Date(began).toISOString() + ": " + JSON.stringify(log)].join("\n");
  };
  return { note, told };
}

test.concurrent("an approval page stays where the user swiped it as its message goes and comes back", async () => {
  const site = tells(APPROVE + "<p style='height:1500px'>How it works</p>" + TELLS_PLACE + "<script>const says=words.textContent;setInterval(()=>{words.textContent='Checking';setTimeout(()=>{words.textContent=says;tell('back')},500)},4000)</script>");
  const { k, page, screen, sheet } = await given(site.at);
  const { note, told } = await swipes_seen(k, page, screen, site);
  await sheet();
  await screen.locator("img").waitFor();
  await until("the page swiped down", async () => {
    note("a swipe begins");
    await swipe_up(page, screen, 300);
    note("it ended");
    return place_in(site.did, "y")[0] > 0;
  }).catch(async (err: unknown) => {
    throw new Error(String(err) + "\n" + await told());
  });
  const after_it_is_back = async (times: number) => {
    const from = site.did.length;
    await until("the message back", () => site.did.slice(from).filter((did) => did === "back").length === times);
    await Bun.sleep(1000);
    return [place_in(site.did, "y")[0], ...await sees_of(screen)].map(Math.round);
  };
  const stood = await after_it_is_back(1);
  expect(stood[1]).toBeGreaterThan(100);
  expect(await after_it_is_back(2)).toEqual(stood);
  await k.kill();
  await site.stop();
}, 60000);

const HOURS = "<footer><p id=words>Open Monday to Friday, 9 to 18. Phone 555 0100</p></footer>";
const CLINIC = "<header>Example Clinic</header><main><button onclick=\"location='/two'\">Our doctors</button>" + "<p style='height:50px'>We are near the old market.</p>".repeat(16) + "</main>" + HOURS + TELLS_PLACE + "<script>if(location.pathname==='/no-hours')words.textContent='Welcome';addEventListener('load',()=>tell('at '+location.pathname))</script>";

for (const [when, first] of [["as the user takes control of it", "/"], ["as the user goes to it by a link", "/no-hours"]] as const) {
  test.concurrent("a page with its opening hours at its end stays at its top " + when, async () => {
    const site = tells(CLINIC);
    const [k, t] = [await Monland.up(), tag()];
    await up(k);
    const page = await phone(k);
    await does(t, ["open", { url: site.at + first }]);
    await k.tell(t);
    const host = new URL(site.at).host;
    await page.getByRole("button", { name: "Browsing " + host }).tap();
    await rests(page);
    await page.getByRole("group", { name: "Browsing " + host, exact: true }).getByRole("button", { name: "Take control" }).tap();
    const { screen } = on_phone(page);
    await screen.locator("img").waitFor();
    await until("the page at a phone's size", () => place_in(site.did, "words")[0] === 390);
    if (first === "/no-hours") {
      await Bun.sleep(2000);
      const { x, y } = await box_of(screen.locator("img"));
      await page.touchscreen.tap(x + 195, y + 40);
      await until("the next page", () => site.did.includes("at /two"));
    }
    await Bun.sleep(3000);
    expect(place_in(site.did, "y")).toEqual([0]);
    await k.kill();
    await site.stop();
  }, 60000);
}

test.concurrent("a page with its opening hours at its end opens at its top when the mon needs something else there", async () => {
  const site = tells(CLINIC);
  const { k, screen, sheet } = await given(site.at);
  await sheet();
  await screen.locator("img").waitFor();
  await until("the page at a phone's size", () => place_in(site.did, "words")[0] === 390);
  await Bun.sleep(4000);
  expect(place_in(site.did, "y")).toEqual([0]);
  expect((await sees_of(screen))[0]).toBeCloseTo(0, 0);
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("a short page with its opening hours on the first screen has its top within reach of a swipe in the sheet", async () => {
  const site = tells("<main><h1>Choose a delivery time</h1>" + "<button>Morning</button>".repeat(10) + "</main>" + HOURS + TELLS_PLACE);
  const { k, page, screen, sheet } = await given(site.at);
  await sheet();
  await screen.locator("img").waitFor();
  await Bun.sleep(4000);
  await swipe_up(page, screen, -300);
  await swipe_up(page, screen, -300);
  expect((await sees_of(screen))[0]).toBeCloseTo(0, 0);
  await k.kill();
  await site.stop();
}, 60000);

const PUZZLE = "<div style='width:900px;height:1px'></div><div class=captcha style='position:absolute;left:45px;top:500px;width:300px;height:180px;background:#eee'><h2 style='margin:0;padding:10px;height:60px'>Slide to complete the puzzle</h2><div id=knob style='position:absolute;left:4px;bottom:8px;width:48px;height:40px;background:#26c;touch-action:none'></div></div><script>"
  + "addEventListener('scrollend',()=>tell('at '+Math.round(scrollX/20)*20));let from=null;knob.onmousedown=e=>{from=e.clientX};onmousemove=e=>{if(from!==null)knob.style.left=4+Math.max(0,Math.min(240,e.clientX-from))+'px'};onmouseup=()=>{tell('knob '+Math.round(parseFloat(knob.style.left)/20));from=null}</script>";

test.concurrent("a slider captcha fills the sheet, a finger drawn sideways beside its knob moves the page, and one that starts on the knob takes it along", async () => {
  const site = tells(PUZZLE);
  const { k, page, screen, sheet } = await given(site.at);
  await sheet();
  const img = screen.locator("img");
  await img.waitFor();
  const shown = async () => await img.evaluate((el) => {
    const [all, seen] = [el, el.parentElement?.parentElement ?? el].map((x) => x.getBoundingClientRect());
    return [Math.round((seen.width / all.width) * 390), seen.left, seen.right, seen.bottom];
  });
  await until("the captcha as wide as the sheet", async () => Bun.deepEquals((await shown()).slice(0, 3), [340, 12, 378]));
  await Bun.sleep(800);
  const [, left, right, bottom] = await shown();
  const [scale, sheet_at] = [(right - left) / 340, await box_of(screen)];
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (x: number, y: number, by: number) => {
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd", n = 0) => await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x + (by * scale * n) / 20, y }] });
    await touch("touchStart");
    for (let n = 1; n <= 20; n++) {
      await touch("touchMove", n);
      await Bun.sleep(16);
    }
    await touch("touchEnd");
  };
  const words = bottom - 170 * scale;
  await swipe(left + 200 * scale, words, -100);
  await until("the page moved", () => site.did.includes("at 100"));
  await Bun.sleep(500);
  expect((await shown())[0]).toBe(340);
  expect(site.did.some((did) => did.startsWith("knob "))).toBe(false);
  await swipe(left + 200 * scale, words, 100);
  await until("the page back", () => site.did.includes("at 0"));
  await Bun.sleep(500);
  await swipe(left + (20 + 28) * scale, bottom - (20 + 28) * scale, 200);
  await until("the knob let go", () => site.did.some((did) => did.startsWith("knob ")));
  expect(site.did.filter((did) => did.startsWith("knob "))).toEqual(["knob 10"]);
  expect(await box_of(screen)).toEqual(sheet_at);
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("the second of two quick taps on Open presses nothing on the page that has come, and a tap after them does", async () => {
  const site = tells("<button>Buy</button>".repeat(30));
  const { k, page, small, screen } = await given(site.at);
  const button = small.getByRole("button", { name: "Open", exact: true });
  const late = await lateness(page, "[role=dialog] img");
  let tap = async () => {};
  await button.waitFor();
  // the mon's last word moves the card
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  for (let quick = false; !quick;) {
    let at = await button.boundingBox();
    await until("Open stands still", async () => {
      const was = at;
      await rests(page);
      at = await button.boundingBox();
      return at !== null && Bun.deepEquals(at, was);
    });
    const { x, y, width, height } = at ?? { x: 0, y: 0, width: 0, height: 0 };
    tap = async () => await page.touchscreen.tap(x + width / 2, y + height / 2);
    await tap();
    await screen.locator("img").waitFor();
    await tap();
    quick = await late() < QUICK_MS;
    await rests(page);
    if (!quick) {
      await screen.getByRole("button", { name: "Close", exact: true }).tap();
      await screen.waitFor({ state: "detached" });
      site.did.length = 0;
    }
  }
  expect(site.did.filter((did) => did === "pressed")).toEqual([]);
  await tap();
  await until("the press", () => site.did.includes("pressed"));
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("a user who takes control while the mon waits for a slow page has it on the whole screen once it has come", async () => {
  const site = tells(EMAIL);
  const [k, t] = [await Monland.up(), tag()];
  await up(k);
  const page = await phone(k);
  await does(t + ": one", ["open", { url: site.at }]);
  await k.tell(t + ": one");
  const host = new URL(site.at).host;
  await page.getByRole("button", { name: "Browsing " + host }).tap();
  const control = page.getByRole("group", { name: "Browsing " + host, exact: true }).getByRole("button", { name: "Take control" });
  await control.waitFor();
  await does(t + ": two", ["open", { url: site.at + "/slow" }]);
  await k.tell(t + ": two");
  await until("the slow page asked for", () => site.asked.includes("/slow"));
  await rests(page);
  await control.tap();
  const { screen } = on_phone(page);
  await screen.locator("img").waitFor({ timeout: 30000 });
  await type(screen, "Email", "ann");
  await until("it in the page", () => site.did.includes("typed ann"));
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("the second of two quick taps on a page's button gives no answer to the question that comes under the finger, however far apart a double tap's are, and one on purpose does", async () => {
  const site = tells("<button>Look</button><button onclick=\"tell('answer ' + confirm('Pay 5 euro now?'))\">Buy</button>");
  const { k, page, screen, show } = await given(site.at);
  await show();
  await screen.locator("img").waitFor();
  const [yes, no] = ["Yes", "No"].map((name) => screen.getByRole("button", { name, exact: true }));
  const answers = () => site.did.filter((did) => did.startsWith("answer "));
  const late = await lateness(page, "[role=dialog] form button");
  const at = { x: 40, y: 115 };
  const tap = async () => await page.touchscreen.tap(at.x, at.y);
  for (const gap of [100, 300, 600]) {
    for (let quick = false; !quick;) {
      await rests(page);
      site.did.length = 0;
      await tap();
      await Bun.sleep(gap);
      await tap();
      await until("the question", async () => await yes.count() + answers().length > 0);
      quick = await late() < QUICK_MS;
      await rests(page);
      quick && expect([gap, answers(), await screen.count()]).toEqual([gap, [], 1]);
      const { x, y, width, height } = await box_of(yes);
      quick && expect(x < at.x && at.x < x + width && y < at.y && at.y < y + height).toBe(true);
      if (quick && gap === 600) {
        await tap();
        await until("a yes on purpose", () => answers().includes("answer true"));
      }
      // two taps on the page before its question shows make it ask twice
      await until("no question left", async () => {
        await no.count() > 0 && await no.tap();
        await Bun.sleep(700);
        return site.did.includes("pressed") && await no.count() === 0;
      });
      quick && gap < 600 && expect(answers()).not.toContain("answer true");
    }
  }
  await k.kill();
  await site.stop();
}, 60000);

test.concurrent("a double tap on Yes answers one question of a page that asks the same twice, and a tap after it the other", async () => {
  const site = tells("<button>Look</button><button onclick=\"for (const _ of [1, 2]) tell('answer ' + confirm('Pay 5 euro now?'))\">Buy</button>");
  const { k, page, screen, show } = await given(site.at);
  await show();
  await screen.locator("img").waitFor();
  const yes = screen.getByRole("button", { name: "Yes", exact: true });
  const answers = () => site.did.filter((did) => did === "answer true").length;
  for (let quick = false; !quick;) {
    await rests(page);
    site.did.length = 0;
    await page.touchscreen.tap(40, 115);
    await yes.waitFor();
    await rests(page);
    const from = Date.now();
    await page.touchscreen.tap(40, 115);
    await Bun.sleep(200);
    await page.touchscreen.tap(40, 115);
    quick = Date.now() - from < QUICK_MS;
    await Bun.sleep(1000);
    quick && expect([answers(), await yes.count()]).toEqual([1, 1]);
    await until("both answered", async () => {
      await yes.count() > 0 && await page.touchscreen.tap(40, 115);
      await Bun.sleep(700);
      return site.did.includes("pressed");
    });
  }
  expect(answers()).toBe(2);
  await k.kill();
  await site.stop();
}, 60000);
