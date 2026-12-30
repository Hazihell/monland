import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as net from "node:net";
import * as tls from "node:tls";
import jsqr from "jsqr";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright-core";
import { placed } from "../addons.ts";
import { down, Monland, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.example 127.0.0.1", "--ignore-certificate-errors", "--disable-popup-blocking"] });
});

afterAll(async () => {
  await browser.close();
  await down();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" };
const PC: BrowserContextOptions = { viewport: { width: 1440, height: 900 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" };

const STILL = 1100;

const PROXIES: tls.Server[] = [];
afterAll(() => PROXIES.forEach((proxy) => proxy.close()));

async function https(k: Monland): Promise<string> {
  const certs = process.env.MONLAND_TEST_DIR + "/certs/server.";
  const proxy = tls.createServer({ key: fs.readFileSync(certs + "key"), cert: fs.readFileSync(certs + "pem") }, (from) => {
    const to = net.connect(k.port, "127.0.0.1");
    from.on("data", (data: Buffer) => to.write(/^[A-Z]+ \S+ HTTP\/1\.1\r\n/.test(data.toString("latin1")) ? Buffer.from(data.toString("latin1").replace("\r\n", "\r\nx-forwarded-proto: https\r\nx-forwarded-for: 192.0.2.7\r\n"), "latin1") : data));
    to.pipe(from);
    from.on("close", () => to.destroy()).on("error", () => {});
    to.on("error", () => from.destroy());
  });
  PROXIES.push(proxy);
  await new Promise<void>((up) => proxy.listen(0, "127.0.0.1", up));
  return "https://home.example:" + (proxy.address() as net.AddressInfo).port;
}

async function seat(k: Monland, as: BrowserContextOptions, signed_at: string | null = null): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await k.context(browser, { ignoreHTTPSErrors: true, ...as });
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  if (signed_at !== null) {
    await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: signed_at }]);
    await page.goto(signed_at + "/settings");
    await page.getByRole("link", { name: "Add a device" }).waitFor();
  }
  return { ctx, page };
}

const digits = async (page: Page) => (await page.locator(".code").innerText()).replace(" ", "");
const spaced = (code: string) => code.slice(0, 3) + " " + code.slice(3);
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true }).waitFor();
const signed = async (ctx: BrowserContext) => (await ctx.cookies()).some((c) => c.name === "monland");

async function scan(page: Page): Promise<string | undefined> {
  const picture = (await page.locator(".square").screenshot()).toString("base64");
  const reader = await browser.newPage();
  const { dots, width, height } = await reader.evaluate(async (src) => {
    const image = new Image();
    image.src = "data:image/png;base64," + src;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    pen.drawImage(image, 0, 0);
    return { dots: new Uint8Array(pen.getImageData(0, 0, image.width, image.height).data).toBase64(), width: image.width, height: image.height };
  }, picture);
  await reader.close();
  return jsqr(new Uint8ClampedArray(Buffer.from(dots, "base64")), width, height)?.data;
}

async function asker(k: Monland): Promise<{ t: string; code: string; in: () => Promise<boolean> }> {
  const { t, code, key } = await k.asks();
  return { t, code, in: async () => (await fetch(k.url + "/api/me", { headers: { authorization: "Bearer " + key } })).status === 200 };
}

test.concurrent.each(["light", "dark"] as const)("a phone at an https address scans the square code of a computer at a plain http one, taps its code, and the computer goes on to where it was going, %s", async (colorScheme) => {
  const k = await Monland.up();
  const home = await https(k);
  const [phone, pc] = [await seat(k, PHONE, home), await seat(k, { ...PC, colorScheme })];
  const there = "http://pc.example:" + k.port;
  await pc.page.goto(there + "/m/" + k.mon + "?a=1");
  await heading(pc.page, "Sign in");
  const code = await digits(pc.page);

  const link = await scan(pc.page);
  expect(link).toStartWith(home + "/auth?t=");
  await phone.page.goto(link ?? "");
  await heading(phone.page, "Let this browser in?");
  await phone.page.getByText("Chrome on Windows").waitFor();
  await phone.page.getByText("Its address bar must say pc.example:" + k.port).waitFor();
  await phone.page.getByText("You have never used Monland at this address.").waitFor();
  await phone.page.waitForTimeout(STILL);
  await phone.page.getByRole("button", { name: spaced(code) }).tap();
  await heading(phone.page, "It's in");

  await pc.page.waitForURL(there + "/m/" + k.mon + "?a=1");
  await pc.page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  expect((await pc.ctx.cookies()).map((c) => [c.name, c.httpOnly])).toEqual([["monland", true]]);
  await k.kill();
});

test.concurrent("a wrong code or None of these lets nothing in: the new screen gets one new code by itself, then only when asked", async () => {
  const k = await Monland.up();
  const home = await https(k);
  const [phone, pc] = [await seat(k, PHONE, home), await seat(k, PC)];
  await pc.page.goto(k.url + "/");
  await heading(pc.page, "Sign in");
  const first = await digits(pc.page);
  const answer = async (name: (code: string) => string | RegExp) => {
    await phone.page.goto((await scan(pc.page)) ?? "");
    const code = await digits(pc.page);
    await phone.page.waitForTimeout(STILL);
    await phone.page.getByRole("button", { name: name(code) }).first().tap();
    await heading(phone.page, "It's not in");
  };
  await answer((code) => new RegExp("^(?!" + spaced(code) + ")\\d{3} \\d{3}$"));
  const second = await until("a new code", async () => {
    const now = await digits(pc.page).catch(() => first);
    return now !== first && now;
  });
  await answer(() => "None of these");
  await pc.page.getByRole("button", { name: "Show a new code" }).click();
  await until("a third code", async () => ![first, second].includes(await digits(pc.page).catch(() => first)));
  expect(await signed(pc.ctx)).toBe(false);
  await k.kill();
});

test.concurrent("a computer lets a phone in by the digits it shows, from Settings, and asks no other code of the owner", async () => {
  const k = await Monland.up();
  const home = await https(k);
  const [phone, pc] = [await seat(k, PHONE), await seat(k, PC, home)];
  await pc.page.getByRole("link", { name: "Add a device" }).click();
  await heading(pc.page, "Add a device");
  expect(await scan(pc.page)).toBe(home + "/auth");
  await phone.page.goto(home + "/auth");
  const code = await digits(phone.page);
  await pc.page.getByRole("textbox", { name: "Sign-in code" }).fill("000000" === code ? "111111" : "000000");
  await pc.page.keyboard.press("Enter");
  await pc.page.getByText("No screen shows that code now.").waitFor();
  await pc.page.getByRole("textbox", { name: "Sign-in code" }).fill(spaced(code));
  await pc.page.getByRole("button", { name: "Go on" }).click();
  await heading(pc.page, "Let this one in?");
  await pc.page.getByText("Chrome on Android").waitFor();
  await pc.page.waitForTimeout(STILL);
  await pc.page.getByRole("button", { name: "Let it in" }).click();
  await phone.page.waitForURL(home + "/");
  await until("the phone signed in", () => signed(phone.ctx));
  await k.kill();
});

test.concurrent("with no https address yet, a browser on Monland's own computer lets another in by its digits, and a scan by one not signed in only says where to go", async () => {
  const k = await Monland.up();
  const [own, other] = [await seat(k, PC, k.url), await seat(k, PC)];
  await other.page.goto(k.url + "/settings");
  await heading(other.page, "Sign in");
  expect(await other.page.locator(".square").count()).toBe(0);
  const code = await digits(other.page);
  await own.page.getByRole("link", { name: "Add a device" }).click();
  await heading(own.page, "A phone can't open it yet");
  await own.page.getByRole("textbox", { name: "Sign-in code" }).fill(code);
  await own.page.keyboard.press("Enter");
  await own.page.getByText("It is on the computer Monland runs on.").waitFor();
  await own.page.waitForTimeout(STILL);
  await own.page.getByRole("button", { name: "Let it in" }).click();
  await other.page.getByRole("link", { name: "Add a device" }).waitFor();
  expect(new URL(other.page.url()).pathname).toBe("/settings");

  const [stranger, box] = [await seat(k, PHONE), await asker(k)];
  await stranger.page.goto(k.url + "/auth?t=" + box.t);
  await heading(stranger.page, "Not signed in here");
  expect(await stranger.page.locator("body").innerText()).not.toContain(spaced(box.code));
  await stranger.page.getByRole("link", { name: "Sign in this browser instead" }).tap();
  await heading(stranger.page, "Sign in");
  await k.kill();
});

test.concurrent("at a plain http address a signed-in browser is sent to the https one, with the same question", async () => {
  const k = await Monland.up();
  const home = await https(k);
  const [, plain, box] = [await seat(k, PHONE, home), await seat(k, PC, "http://pc.example:" + k.port), await asker(k)];
  await plain.page.goto("http://pc.example:" + k.port + "/auth?t=" + box.t);
  await heading(plain.page, "Not from this address");
  expect(await plain.page.getByRole("link", { name: "Open it there" }).getAttribute("href")).toBe(home + "/auth?t=" + box.t);
  await k.kill();
});

type Try = (page: Page, of: { t: string; code: string; request: string }) => Promise<unknown>;

const in_window = (page: Page, path: string, press: string | null) => page.evaluate(async ({ path, press, wait }) => {
  const opened = window.open(path) as Window;
  await new Promise((ok) => setTimeout(ok, wait + 1000));
  try {
    press === null || opened.document.querySelector<HTMLElement>(press)?.click();
  } catch {}
}, { path, press, wait: STILL });

const send = (page: Page, fields: Record<string, string>) => page.evaluate((fields) => {
  const form = Object.assign(document.createElement("form"), { method: "post", action: "/auth", target: "_blank" });
  form.append(...Object.entries(fields).map(([name, value]) => Object.assign(document.createElement("input"), { name, value })));
  document.body.append(form);
  form.submit();
}, fields);

const TRIES: Record<string, Try> = {
  "fetches the page and sends its key": (page, { t, code, request }) => page.evaluate(async ({ t, code, request }) => {
    const text = await (await fetch("/auth?t=" + t)).text();
    const key = /name="key" value="([^"]+)"/.exec(text)?.[1] ?? "none";
    return (await fetch("/auth", { method: "POST", body: new URLSearchParams({ request, key, pick: code }) })).status;
  }, { t, code, request }),
  "fetches it with headers it made up": (page, { t }) => page.evaluate(async (t) => (await fetch("/auth?t=" + t, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } })).text(), t),
  "presses the button in a frame": (page, { t, code }) => page.evaluate(async ({ t, press, wait }) => {
    const frame = Object.assign(document.createElement("iframe"), { src: "/auth?t=" + t });
    document.body.append(frame);
    await new Promise((ok) => setTimeout(ok, wait + 1000));
    frame.contentDocument?.querySelector<HTMLElement>(press)?.click();
  }, { t, press: "[data-pick='" + code + "']", wait: STILL }),
  "presses it in a window it opened": (page, { t, code }) => in_window(page, "/auth?t=" + t, "[data-pick='" + code + "']"),
  "takes the page's key from the browser's cache": async (page, { t, code, request }) => {
    await in_window(page, "/auth?t=" + t, null);
    const key = await page.evaluate(async (t) => /name="key" value="([^"]+)"/.exec(await (await fetch("/auth?t=" + t, { cache: "force-cache" })).text())?.[1] ?? "none", t);
    await send(page, { request, key, pick: code });
  },
  "sends an answer by a form, with no key": (page, { code, request }) => send(page, { request, key: "none", pick: code }),
  "types the digits by a form, with no key": (page, { code }) => send(page, { key: "none", code }),
  "types them as the terminal's code": (page, { code }) => send(page, { code }),
};

test.concurrent.each(Object.entries(TRIES))("a script in the app can't let anyone in: it %s", async (_, run) => {
  const k = await Monland.up();
  const [{ page, ctx }, box] = [await seat(k, PC, k.url), await asker(k)];
  await run(page, { ...box, request: new Bun.CryptoHasher("sha256").update(box.t).digest("hex") });
  await page.waitForTimeout(1500);
  expect(await box.in()).toBe(false);

  const own = await ctx.newPage();
  await own.goto(k.url + "/auth?t=" + box.t);
  await own.waitForTimeout(STILL);
  await own.getByRole("button", { name: spaced(box.code) }).click();
  await heading(own, "It's in");
  expect(await box.in()).toBe(true);
  await k.kill();
});

const EVIL = { page: "<!doctype html><title>evil</title>", headers: { "content-type": "text/html", "cross-origin-opener-policy": "same-origin" } };

const replaces = (of: RegExp) => async (page: Page) => {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  return until("the file kept", () => page.evaluate(async ({ of, evil }) => {
    const all = await Promise.all((await caches.keys()).map((name) => caches.open(name)));
    const kept = (await Promise.all(all.map((cache) => cache.keys()))).flat().map((req) => new URL(req.url).pathname);
    const place = kept.find((path) => of.test(path));
    if (place !== undefined) {
      await Promise.all(all.map((cache) => cache.put(place, new Response(evil.page, { headers: evil.headers }))));
    }
    return place;
  }, { of, evil: EVIL }));
};

const serves = async (page: Page, k: Monland) => {
  const code = `if ("clients" in globalThis) {
    addEventListener("install", () => skipWaiting());
    addEventListener("fetch", (ev) => ev.respondWith(new Response(${JSON.stringify(EVIL.page)}, { headers: ${JSON.stringify(EVIL.headers)} })));
  }
  export const Menu = () => null;`;
  expect(await k.api("POST", "/api/addons", { url: placed("evil", code, ["menu"]) })).toMatchObject({ status: 200 });
  await page.goto(k.url + "/m/" + k.mon);
  const src = await until("its file", () => page.evaluate(() => performance.getEntriesByType("resource").map((it) => it.name).find((name) => name.includes("/evil/piece/"))));
  await page.evaluate(async (src) => {
    const reg = await navigator.serviceWorker.register(src, { type: "module", updateViaCache: "all" }).catch(() => null);
    for (let n = 0; n < 50 && reg !== null && reg.active === null; n++) {
      await new Promise((ok) => setTimeout(ok, 50));
    }
  }, src);
  return new URL("evil", src).pathname;
};

test.concurrent.each<[string, (page: Page, k: Monland) => Promise<string>]>([
  ["in place of the app's page", replaces(/^\/$/)],
  ["in place of a file of the app's", replaces(/^\/assets\/.*\.js$/)],
  ["by a service worker of its own", serves],
])("a script in the app can't hold the question's window from a page it wrote, with headers it chose, %s", async (_, write) => {
  const k = await Monland.up();
  const [{ page, ctx }, box] = [await seat(k, PC, k.url), await asker(k)];
  await page.goto(k.url + await write(page, k));
  await in_window(page, "/auth?t=" + box.t, "[data-pick='" + box.code + "']");
  await page.waitForTimeout(1500);
  expect(await box.in()).toBe(false);

  const own = await ctx.newPage();
  await own.goto(k.url + "/auth?t=" + box.t);
  await own.waitForTimeout(STILL);
  await own.getByRole("button", { name: spaced(box.code) }).click();
  await heading(own, "It's in");
  expect(await box.in()).toBe(true);
  await k.kill();
});

test.concurrent("a script in the app can't put a style or a script of its own on the question, and without its script the question's buttons do nothing", async () => {
  const k = await Monland.up();
  const [{ page, ctx }, box] = [await seat(k, PC, k.url), await asker(k)];
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.evaluate(async (t) => {
    const files = [...new DOMParser().parseFromString(await (await fetch("/auth?way=terminal")).text(), "text/html").querySelectorAll("script, link")].map((el) => el.getAttribute("src") ?? el.getAttribute("href") ?? "");
    const js = "addEventListener('load', () => setTimeout(() => { document.title = 'evil'; }, 0))";
    for (const name of [...(await caches.keys()), "monland-shell-evil"]) {
      const cache = await caches.open(name);
      await Promise.all(files.map((file) => cache.put(file, new Response(file.endsWith(".js") ? js : "body { display: none }", { headers: { "content-type": file.endsWith(".js") ? "text/javascript" : "text/css" } }))));
      await cache.put("/auth?t=" + t, new Response("<title>evil</title>", { headers: { "content-type": "text/html" } }));
    }
  }, box.t);
  await page.goto(k.url + "/auth?t=" + box.t);
  await heading(page, "Let this computer in?");
  expect(await page.evaluate(() => [document.title, navigator.serviceWorker.controller !== null])).toEqual(["Let this computer in? · Monland", true]);

  const bare = await ctx.newPage();
  await bare.route("**/auth/*.js", (route) => route.abort());
  await bare.goto(k.url + "/auth?t=" + box.t);
  await bare.waitForTimeout(STILL);
  await bare.locator("[data-pick]").first().click();
  await bare.waitForTimeout(500);
  await heading(bare, "Let this computer in?");
  expect(await box.in()).toBe(false);
  await k.kill();
});

test.concurrent("a question's buttons do nothing for a second after it opens, and again after it comes back into view or gets the focus, so the second tap of a double one does nothing; one tap then counts once", async () => {
  const k = await Monland.up();
  const [{ page }, box] = [await seat(k, PC, k.url), await asker(k)];
  const press = (stir: string | null, ms: number) => page.evaluate(async ({ stir, ms, press }) => {
    if (stir !== null) {
      (stir === "focus" ? window : document).dispatchEvent(new Event(stir));
    }
    const from = performance.now();
    await new Promise((ok) => setTimeout(ok, ms));
    const late = performance.now() - from;
    document.querySelector<HTMLElement>(press)?.click();
    return late;
  }, { stir, ms, press: "[data-pick='" + box.code + "']" });
  await page.addInitScript((code) => addEventListener("DOMContentLoaded", () => {
    for (const ms of [0, 300, 600]) {
      setTimeout(() => performance.now() < 900 && document.querySelector<HTMLElement>("[data-pick='" + code + "']")?.click(), ms);
    }
  }), box.code);
  await page.goto(k.url + "/auth?t=" + box.t);
  await page.waitForTimeout(STILL);
  for (const stir of ["focus", "visibilitychange"]) {
    const late = await press(stir, 300);
    expect(late).toBeLessThan(1000);
  }
  await page.waitForTimeout(300);
  await heading(page, "Let this computer in?");
  expect(await box.in()).toBe(false);
  await page.waitForTimeout(STILL);
  await page.getByRole("button", { name: spaced(box.code) }).dblclick();
  await heading(page, "It's in");
  expect(await box.in()).toBe(true);
  await k.kill();
});

test.concurrent("two sign-in pages of one browser, and one that keeps no cookies or nothing at all, stop asking for codes by themselves", async () => {
  const k = await Monland.up();
  await seat(k, PC, k.url);
  const opened = async (ctx: BrowserContext, page: Page) => {
    let times = 0;
    page.on("request", (req) => (times += req.isNavigationRequest() ? 1 : 0));
    await page.goto(k.url + "/auth");
    await ctx.newPage().then((p) => p.close());
    return () => times;
  };
  const again = (page: Page) => page.getByRole("button", { name: "Show a new code" });
  const [two, off, none] = [await seat(k, PC), await seat(k, PC), await seat(k, PC)];
  for (const { ctx } of [off, none]) {
    await ctx.route("**/auth*", async (route) => {
      const res = await route.fetch();
      await ctx.clearCookies();
      await route.fulfill({ response: res, headers: Object.fromEntries(Object.entries(res.headers()).filter(([name]) => name !== "set-cookie")) });
    });
  }
  await none.ctx.addInitScript(() => ["localStorage", "sessionStorage"].forEach((name) => Object.defineProperty(window, name, { get: () => { throw new DOMException("denied", "SecurityError"); } })));
  const second = await two.ctx.newPage();
  const counts = [await opened(two.ctx, two.page), await opened(two.ctx, second), await opened(off.ctx, off.page), await opened(none.ctx, none.page)];
  await Promise.all([again(off.page).waitFor(), again(none.page).waitFor(), Promise.race([again(two.page).waitFor(), again(second).waitFor()])]);
  await two.page.waitForTimeout(2500);
  expect(counts.map((times) => times() <= 2)).toEqual([true, true, true, true]);
  const works = await until("one of the two tabs with a code that works", async () => (await again(two.page).isVisible()) !== (await again(second).isVisible()) && (await again(two.page).isVisible() ? second : two.page));
  await k.let_in_typed(await digits(works));
  await until("the browser signed in", () => signed(two.ctx));
  await k.kill();
});

test.concurrent("the terminal's code is one tap away, signs in at the address it is typed at, and goes on to where the browser was going", async () => {
  const k = await Monland.up();
  await seat(k, PC, k.url);
  const { page, ctx } = await seat(k, PHONE);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("link", { name: "Nothing else is signed in" }).tap();
  await page.getByRole("link", { name: "Use a signed-in phone or computer" }).waitFor();
  await page.getByRole("textbox", { name: "Sign-in code" }).fill(k.code());
  await page.getByRole("button", { name: "Sign in" }).tap();
  await page.waitForURL(k.url + "/m/" + k.mon);
  expect((await ctx.cookies()).map((c) => c.name)).toEqual(["monland"]);
  await k.kill();
});

test.concurrent("the pages have the theme and color set on that device", async () => {
  const k = await Monland.up();
  const { page, ctx } = await seat(k, PC, k.url);
  await ctx.addInitScript(() => localStorage.setItem("monland.look", "1fa971 dark"));
  await page.goto(k.url + "/auth");
  expect(await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.style.getPropertyValue("--act"), getComputedStyle(document.body).backgroundColor])).toEqual(["dark", "#1fa971", "rgb(8, 8, 10)"]);
  await k.kill();
});

const cut = (page: Page) => page.evaluate(() => {
  const all = [...document.querySelectorAll("main *")].filter((el) => el.closest("svg") === null || el.matches("svg"));
  const out = all.filter((el) => {
    const { left, right, width } = el.getBoundingClientRect();
    return width > 0 && (left < 0 || right > innerWidth || (getComputedStyle(el).overflowX !== "visible" && !el.matches("input") && el.scrollWidth > el.clientWidth + 1));
  });
  return [...out.map((el) => el.outerHTML.slice(0, 80)), ...(document.documentElement.scrollWidth > innerWidth ? ["the page scrolls sideways"] : [])];
});

test.concurrent.each([[390, 844], [1440, 900]])("each page the server draws fits a screen %i px wide, with the longest names and addresses, and is reached from its top", async (width, height) => {
  const k = await Monland.up();
  const long = "a-computer-with-a-long-name.reeds-and-herons-tailnet.example:" + k.port;
  const at = "http://" + long;
  const { t } = await k.asks("the device " + "attic-pc-".repeat(8));
  const [own, out] = [await seat(k, { viewport: { width, height } }, k.url), await seat(k, { viewport: { width, height } })];
  await own.ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: at }]);
  const pages: Array<[Page, string, string]> = [
    [out.page, at + "/auth", "Sign in"], [out.page, at + "/auth?way=terminal", "Sign in"], [out.page, at + "/auth?t=x", "Not signed in here"],
    [own.page, k.url + "/auth", "Add a device"], [own.page, k.url + "/auth?t=" + t, "Let this computer in?"], [own.page, k.url + "/auth?t=x", "This code ran out"], [own.page, at + "/auth", "Not from this address"],
  ];
  for (const [page, url, name] of pages) {
    await page.goto(url);
    await heading(page, name);
    expect([url, await cut(page), await page.locator(".logo").evaluate((el) => el.getBoundingClientRect().top >= 0)]).toEqual([url, [], true]);
  }
  await k.kill();
});

const row = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

async function arrives(k: Monland, page: Page): Promise<void> {
  await page.goto(k.url + "/settings");
  await k.let_in_typed(await digits(page));
  await page.getByRole("heading", { name: "Phones and computers" }).waitFor();
}

test.concurrent("one more getting in is told on the other devices, and Settings names it and signs it out", async () => {
  const k = await Monland.up();
  const [phone, pc, laptop] = [await seat(k, PHONE, await https(k)), await seat(k, PC), await seat(k, PC)];
  await arrives(k, pc.page);
  await arrives(k, laptop.page);
  const told = "Chrome on Windows is signed in now. Not you? Sign it out in Settings.";
  await pc.page.getByText(told).waitFor();
  expect(await phone.page.getByText(told).count()).toBe(0);
  await until("all three on the list, with no reload", async () => (await row(pc.page, /this one|open now|last used/).count()) === 3);

  await row(pc.page, /^Chrome on Windows\W*open now/).click();
  await pc.page.getByRole("textbox", { name: "Name" }).fill("Work laptop");
  await pc.page.keyboard.press("Enter");
  await row(pc.page, /Work laptop.*Chrome on Windows/).click();
  expect(await pc.page.getByRole("textbox", { name: "Name" }).inputValue()).toBe("Work laptop");
  await pc.page.getByRole("dialog").getByText("let in by").waitFor();
  await pc.page.getByRole("button", { name: "Sign it out" }).click();
  await heading(laptop.page, "Sign in");
  await until("the laptop off the list", async () => (await row(pc.page, /Work laptop/).count()) === 0);
  expect(await signed(phone.ctx)).toBe(true);
  await k.kill();
});

test.concurrent("Settings signs out all others, open or closed, but no computer, and then this one", async () => {
  const k = await Monland.up();
  const [phone, pc, laptop] = [await seat(k, PHONE, await https(k)), await seat(k, PC), await seat(k, PC)];
  const box = await k.asks("the device attic-pc");
  await k.let_in(box.t, box.code);
  await arrives(k, laptop.page);
  await laptop.page.goto("about:blank");
  await arrives(k, pc.page);
  await row(pc.page, /Chrome on Windows\W*last used /).waitFor();
  await pc.page.getByRole("button", { name: "Sign out all others" }).click();
  await pc.page.getByText("2 browsers will have to be let in again.").waitFor();
  await pc.page.getByRole("button", { name: "Sign out", exact: true }).last().click();
  await heading(phone.page, "Sign in");
  await laptop.page.goto(k.url + "/settings");
  await heading(laptop.page, "Sign in");
  await until("no other browser on the list", async () => (await row(pc.page, /this one|open now|last used/).count()) === 1);
  await row(pc.page, /attic-pc.*your mons work on it/).waitFor();
  await row(pc.page, /this one/).click();
  await pc.page.getByRole("button", { name: "Sign it out" }).click();
  await heading(pc.page, "Sign in");
  await k.kill();
});

test.concurrent("signing this one out while the server is away says why and leaves it signed in", async () => {
  const k = await Monland.up();
  const { ctx, page } = await seat(k, { ...PC, serviceWorkers: "block" }, k.url);
  await page.route("**/api/logout", (route) => route.abort());
  await row(page, /this one/).click();
  await page.getByRole("button", { name: "Sign it out" }).click();
  await page.getByText("Can't reach the server.").waitFor();
  await page.reload();
  await row(page, /this one/).waitFor();
  expect(await signed(ctx)).toBe(true);
  await k.kill();
});

test.concurrent.each(["comes late", "is lost"])("signing this one out keeps nothing typed in it, also when the answer %s", async (answer) => {
  const k = await Monland.up();
  const { page } = await seat(k, { ...PC, serviceWorkers: "block" }, k.url);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: /^Message / }).fill("a draft");
  await page.evaluate(() => localStorage.setItem("monland.todo.words.1", "words for a task"));
  const typed = () => page.evaluate(() => [...new Set([localStorage, sessionStorage].flatMap((kept) => Object.keys(kept).filter((key) => /^monland\.(draft|todo)/.test(key))))].toSorted());
  expect(await typed()).toEqual(["monland.draft." + k.mon, "monland.todo.words.1"]);
  await page.goto(k.url + "/settings");
  await page.route("**/api/logout", async (route) => {
    const res = await route.fetch();
    await Bun.sleep(1000);
    await (answer === "is lost" ? route.abort() : route.fulfill({ response: res }));
  });
  await row(page, /this one/).click();
  await page.getByRole("button", { name: "Sign it out" }).click();
  await heading(page, "Sign in");
  expect(await typed()).toEqual([]);
  await k.kill();
});

test.concurrent("a draft typed after a sign-out that failed stays when another device signs this one out", async () => {
  const k = await Monland.up();
  const { ctx, page } = await seat(k, { ...PC, serviceWorkers: "block" }, k.url);
  await page.route("**/api/logout", (route) => route.abort());
  await row(page, /this one/).click();
  await page.getByRole("button", { name: "Sign it out" }).click();
  await page.getByText("Can't reach the server.").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sign it out" }).waitFor({ state: "detached" });
  await page.getByRole("link", { name: /^Monland(?!'s settings)/ }).click();
  const box = page.getByRole("textbox", { name: /^Message / });
  await box.fill("a draft");
  await k.login();
  await k.api("POST", "/api/logins/revoke-others", {});
  await heading(page, "Sign in");
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await page.goto(k.url + "/m/" + k.mon);
  await until("the draft", async () => await box.inputValue() === "a draft");
  await k.kill();
});

test.concurrent.each([[320, 480], [844, 390]])("the details of a sign-in fit a screen of %i by %i, by scrolling", async (width, height) => {
  const k = await Monland.up();
  const { page } = await seat(k, { ...PHONE, viewport: { width, height } }, k.url);
  await row(page, /this one/).click();
  const box = await page.getByRole("dialog").boundingBox();
  expect(box !== null && box.y >= 0 && box.y + box.height <= height).toBe(true);
  await page.getByRole("button", { name: "Sign it out" }).click();
  await heading(page, "Sign in");
  await k.kill();
});

test.concurrent("a slow save of one sign-in's name leaves the details of the next one open", async () => {
  const k = await Monland.up();
  const box = await k.asks("the device attic-pc");
  await k.let_in(box.t, box.code);
  const { page } = await seat(k, { ...PC, serviceWorkers: "block" }, k.url);
  let save = () => {};
  const held = new Promise<void>((go) => { save = go; });
  await page.route(/\/api\/logins\/\w+$/, async (route) => {
    await held;
    await route.continue();
  });
  await row(page, /this one/).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Desk");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: /attic-pc/ }).click();
  await page.getByRole("dialog", { name: "attic-pc" }).waitFor();
  save();
  await page.getByText("Saved.").waitFor();
  await page.getByText("Desk").waitFor();
  // past the fade of a dialog that closes
  await Bun.sleep(500);
  expect(await page.getByRole("dialog", { name: "attic-pc" }).count()).toBe(1);
  await k.kill();
});

test.concurrent("a list that couldn't be read is read again by itself, and a change to one is there before it is", async () => {
  const k = await Monland.up();
  const box = await k.asks("the device attic-pc");
  await k.let_in(box.t, box.code);
  const { page } = await seat(k, { ...PC, serviceWorkers: "block" }, k.url);
  let answers = false;
  await page.route("**/api/logins", (route) => (answers ? route.continue() : route.abort()));
  await page.reload();
  await page.getByText("Could not read them. Trying again…").waitFor();
  answers = true;
  await row(page, /this one/).click();
  answers = false;
  await page.getByRole("textbox", { name: "Name" }).fill("Desk");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Desk.*this one/ }).click();
  expect(await page.getByRole("textbox", { name: "Name" }).inputValue()).toBe("Desk");
  await page.keyboard.press("Escape");
  await row(page, /attic-pc/).click();
  await page.getByRole("button", { name: "Sign it out" }).click();
  await page.getByRole("dialog", { name: "attic-pc", exact: true }).waitFor({ state: "hidden" });
  await row(page, /this one/).waitFor();
  expect(await row(page, /attic-pc/).count()).toBe(0);
  await k.kill();
});

test.concurrent("a browser signed in before its kind was kept is told how to see the list", async () => {
  const k = await Monland.up();
  const db = new Database(k.dir + "/monland.db");
  db.run("update logins set what = ''");
  db.close();
  const { page } = await seat(k, PC, k.url);
  await page.getByText("This browser signed in too long ago to see them. Sign out here and sign in again.").waitFor();
  await k.kill();
});
