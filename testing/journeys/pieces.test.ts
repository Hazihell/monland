import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright-core";
import type { AddonRow } from "../../protocol/addon.ts";
import { commit, needing, placed } from "../addons.ts";
import { fake, Monland, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
const OPENS = `type Of = { monland: { open: (to: object) => void } };
export const Page = ({ monland }: Of) => ["https://example.com", "../settings", "..", "/settings", "a/../../settings", ""].flatMap((x) => [{ mon: x }, { mon: "m", submon: x }]).concat({}, { mon: 7 }, { mon: { toString: () => "m" } }).map((to, k) => <button key={k} onClick={(ev) => {
  try {
    monland.open(to);
    ev.currentTarget.textContent = "opened";
  } catch (err) {
    ev.currentTarget.textContent = "refused";
  }
}}>Go</button>).concat(<button key="twice" onClick={() => {
  let reads = 0;
  monland.open({ get mon() { return reads++ === 0 ? "m" : "../settings"; } });
}}>Twice</button>);
`;
const PIECE = `import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Meter } from "@base-ui/react/meter";
type Of = { monland: { call: (name: string, input?: object) => Promise<string> } };
export function Menu({ monland }: Of) {
  const [said, setSaid] = useState("…");
  useEffect(() => void monland.call("says", { text: "herons" }).then((got) => setSaid(JSON.parse(got)[0])), [monland]);
  return <div>Lake <b className="text-destructive">{said}</b></div>;
}
export const Page = ({ monland }: Of) => {
  const [why, setWhy] = useState("");
  return <><Meter.Root value={40} aria-label="Water"><Meter.Value /></Meter.Root><Dialog.Root><Dialog.Trigger>Map</Dialog.Trigger><Dialog.Portal><Dialog.Popup className="fixed top-20 left-5 p-11">Reeds<Dialog.Close>Fold</Dialog.Close></Dialog.Popup></Dialog.Portal></Dialog.Root><button onClick={() => monland.call("fails").catch((err) => setWhy(err.message))}>Drain</button><p>{why}</p></>;
};
`;

async function open(k: Monland, at: string, as: BrowserContextOptions): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

async function installed(k: Monland, id: string, code: string): Promise<string> {
  const dir = placed(id, code);
  expect(await k.api("POST", "/api/addons", { url: dir })).toMatchObject({ status: 200 });
  return dir;
}

async function under(low: Locator, high: Locator): Promise<boolean> {
  // at one moment: a menu grows as it opens
  return await low.evaluate((low, high) => high instanceof Element && low.getBoundingClientRect().top >= high.getBoundingClientRect().bottom, await high.elementHandle());
}

async function told(k: Monland, page: Page): Promise<void> {
  const t = tag();
  await fake.next(t + ": go", { what: "reply", text: t + " heard" });
  await page.getByRole("textbox", { name: "Message Monland" }).fill(t + ": go");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("region", { name: "Messages" }).getByText(t + " heard").waitFor();
  expect(await k.up()).toBe(true);
}

test.concurrent("on a phone an addon's row stands under Its look in the mon menu and opens its page, whose address loads again and goes back to the chat, and both are gone at once when the addon is turned off", async () => {
  const k = await Monland.up();
  await installed(k, "lake", PIECE);
  const page = await open(k, "/m/" + k.mon, PHONE);
  const menu = page.getByRole("button", { name: "Monland", exact: true });
  await menu.tap();
  const row = page.getByRole("menuitem", { name: "Lake herons" });
  await row.waitFor();
  expect(await under(row, page.getByRole("menuitem", { name: "Its look" }))).toBe(true);
  await page.keyboard.type("exa");
  await until("the row found by its addon's name", () => row.evaluate((el) => el === document.activeElement));

  await row.tap();
  await page.waitForURL("**/m/" + k.mon + "/addon/lake");
  await page.getByRole("heading", { name: "Example" }).waitFor();
  await page.getByRole("meter", { name: "Water" }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Drain" }).tap();
  await page.getByText("no lamps left").waitFor();
  await page.getByRole("button", { name: "Map" }).tap();
  expect(await page.getByRole("dialog").evaluate((el) => getComputedStyle(el).padding)).toBe("44px");
  await page.getByRole("button", { name: "Fold" }).tap();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goBack();
  await page.waitForURL("**/m/" + k.mon);

  await menu.tap();
  await row.waitFor();
  await k.api("POST", "/api/addons/lake", { do: "off" });
  await row.waitFor({ state: "detached" });
  expect(await page.getByRole("menuitem", { name: "Its look" }).isVisible()).toBe(true);
  await page.goto(k.url + "/m/" + k.mon + "/addon/lake");
  await page.getByText("Example is off, so its page is too. You can turn it on in Settings.").waitFor();
  await k.api("POST", "/api/addons/lake", { do: "on" });
  await page.getByRole("meter", { name: "Water" }).waitFor();
  await k.api("POST", "/api/addons/lake", { do: "off" });
  await page.getByText("Example is off, so its page is too.").waitFor();
  await page.goto(k.url + "/m/" + k.mon + "/addon/nothing");
  await page.getByText("There is no addon nothing here.").waitFor();
  await k.kill();
});

test.concurrent("on a wide screen the same row stands at the end of the side panel, a keyboard opens its page, and its place is held as it loads again", async () => {
  const k = await Monland.up();
  await installed(k, "lake", PIECE);
  const page = await open(k, "/m/" + k.mon, DESK);
  const row = page.getByRole("link", { name: "Lake herons" });
  await row.waitFor();
  expect(await under(row, page.getByRole("link", { name: "Its look" }))).toBe(true);
  await row.press("Enter");
  await page.getByRole("meter", { name: "Water" }).waitFor();
  await page.goBack();
  await row.waitFor();

  const running = page.getByRole("heading", { name: "Running" });
  const at = (await running.boundingBox())?.y;
  const let_in = Promise.withResolvers<null>();
  await page.route("**/piece/*.js", async (route) => {
    await let_in.promise;
    await route.continue();
  });
  await page.reload();
  await page.getByRole("link", { name: "Its look" }).waitFor();
  await running.waitFor();
  expect([await row.count(), (await running.boundingBox())?.y]).toEqual([0, at]);
  let_in.resolve(null);
  await row.waitFor();
  expect((await running.boundingBox())?.y).toBe(at);

  await page.route("**/piece/*.js", (route) => route.abort());
  await page.reload();
  await until("its place given up", async () => ((await running.boundingBox())?.y ?? 0) < (at ?? 0));
  const without = (await running.boundingBox())?.y;
  await page.route("**/piece/*.js", () => {});
  await page.reload();
  await page.getByRole("link", { name: "Its look" }).waitFor();
  expect((await running.boundingBox())?.y).toBe(without);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await row.waitFor();

  await k.api("POST", "/api/addons/lake", { do: "off" });
  await row.waitFor({ state: "detached" });
  await k.kill();
});

test.concurrent("a piece that crashes, one that can't be loaded and one that never finishes loading have no row, and the menu, the side panel and the chat go on", async () => {
  const k = await Monland.up();
  await installed(k, "crashes", "export const Menu = () => { throw new Error('no water'); };\nexport const Page = Menu;\n");
  await installed(k, "unloaded", "throw new Error('no lake');\nexport const Menu = () => <p>Unloaded</p>;\nexport const Page = Menu;\n");
  await installed(k, "endless", "await new Promise(() => {});\nexport const Menu = () => <p>Endless</p>;\nexport const Page = Menu;\n");
  await installed(k, "lake", PIECE);

  const phone = await open(k, "/m/" + k.mon, PHONE);
  await phone.getByRole("button", { name: "Monland", exact: true }).tap();
  await phone.getByRole("menuitem", { name: "Lake herons" }).waitFor();
  const rows = await phone.getByRole("menu").evaluate((menu) => [...menu.querySelectorAll("[data-addon], a[href*='/addon/']")].map((el) => el.getAttribute("data-addon") ?? el.getAttribute("href")?.split("/").at(-1)));
  expect(rows).toContain("lake");
  expect(rows.filter((id) => ["crashes", "unloaded", "endless"].includes(id ?? ""))).toEqual([]);
  await phone.getByRole("menuitem", { name: "Running" }).tap();
  await phone.waitForURL("**/running");
  for (const id of ["crashes", "unloaded"]) {
    await phone.goto(k.url + "/m/" + k.mon + "/addon/" + id);
    await phone.getByText("This page of Example stopped working. Open it again to try once more, or turn Example off in Settings.").waitFor();
  }
  await phone.goto(k.url + "/m/" + k.mon + "/addon/endless");
  await phone.getByRole("heading", { name: "Example" }).waitFor();
  await phone.getByRole("button", { name: "Back to the chat" }).tap();
  await told(k, phone);

  const desk = await open(k, "/m/" + k.mon, DESK);
  await desk.getByRole("link", { name: "Lake herons" }).waitFor();
  await desk.getByRole("link", { name: "Its look" }).waitFor();
  await told(k, desk);
  await k.kill();
});

test.concurrent("a piece that waits for ever for what it draws shows its addon's name, and the menu, the side panel and the chat go on", async () => {
  const k = await Monland.up();
  await installed(k, "waits", "import { use } from 'react';\nconst never = new Promise(() => {});\nexport const Menu = () => <p>{use(never)}</p>;\nexport const Page = Menu;\n");
  const phone = await open(k, "/m/" + k.mon + "/addon/waits", PHONE);
  await phone.getByRole("heading", { name: "Example" }).waitFor();
  await phone.goto(k.url + "/m/" + k.mon);
  await phone.getByRole("button", { name: "Monland", exact: true }).tap();
  await phone.getByRole("menuitem", { name: "Example" }).waitFor();
  await phone.keyboard.press("Escape");
  await told(k, phone);
  const desk = await open(k, "/m/" + k.mon, DESK);
  await desk.getByRole("link", { name: "Example" }).waitFor();
  await told(k, desk);
  await k.kill();
});

test.concurrent("a piece that throws as it leaves takes nothing with it: the menu shut, its page left, and turned off in an open side panel", async () => {
  const k = await Monland.up();
  await installed(k, "leaves", "import { useEffect } from 'react';\nexport const Menu = () => { useEffect(() => () => { throw new Error('no end'); }, []); return <p>Leaves</p>; };\nexport const Page = Menu;\n");
  const phone = await open(k, "/m/" + k.mon, PHONE);
  await phone.getByRole("button", { name: "Monland", exact: true }).tap();
  await phone.getByRole("menuitem", { name: "Leaves" }).waitFor();
  await phone.keyboard.press("Escape");
  await phone.getByRole("menu").waitFor({ state: "detached" });
  await told(k, phone);
  await phone.getByRole("button", { name: "Monland", exact: true }).tap();
  await phone.getByRole("menuitem", { name: "Leaves" }).tap();
  await phone.locator(".scroll").getByText("Leaves").waitFor();
  await phone.goBack();
  await told(k, phone);
  const desk = await open(k, "/m/" + k.mon, DESK);
  await desk.getByRole("link", { name: "Leaves" }).waitFor();
  await k.api("POST", "/api/addons/leaves", { do: "off" });
  await desk.getByRole("link", { name: "Leaves" }).waitFor({ state: "detached" });
  await told(k, desk);
  await k.kill();
});

test.concurrent("a piece in development shows what is saved by itself, keeps the last good one, and its preview shows its row and page to a browser that isn't signed in", async () => {
  const k = await Monland.up();
  const dir = placed("lake", PIECE);
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["addon", { action: "dev", folder: dir }]] });
  await k.tell(t + ": go");
  const page = await open(k, "/m/" + k.mon, DESK);
  await page.getByRole("link", { name: "Lake herons" }).waitFor();
  const code = path.join(dir, "app.tsx");
  const wide = PIECE.replace("Lake <b", "<i className='hidden md:inline'>Wide</i> Pond <b");
  fs.writeFileSync(code, wide);
  await page.getByRole("link", { name: "Wide Pond herons" }).waitFor();
  fs.writeFileSync(code, wide.replace(" md:inline", ""));
  await page.getByRole("link", { name: "Pond herons", exact: true }).waitFor();
  fs.writeFileSync(code, "export const Menu = <;");
  await fake.next(t + ": see", { what: "tool", calls: [["addon", { action: "check", folder: dir }]] });
  await k.tell(t + ": see");
  const link = await until("the link", async () => /http:\S+\/preview\/[\w-]+/.exec((await fake.last("in dev from " + dir)).at(-1)?.text ?? "")?.[0]);
  expect(await page.getByRole("link", { name: "Pond herons" }).isVisible()).toBe(true);

  for (const width of [390, 1440]) {
    const seen = await (await k.context(browser, { viewport: { width, height: 900 } })).newPage();
    await seen.goto(link);
    await seen.getByText("Pond herons").waitFor();
    await seen.getByRole("meter", { name: "Water" }).waitFor();
    await seen.getByRole("button", { name: "Drain" }).click();
    await seen.getByText("A preview answers only the calls its addon.json marks rerun.").waitFor();
    expect(await seen.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await seen.close();
  }

  fs.writeFileSync(code, PIECE);
  commit(dir, (m) => (m.app = { ...m.app, places: ["page"] }));
  await fake.next(t + ": again", { what: "tool", calls: [["addon", { action: "check", folder: dir }]] });
  await k.tell(t + ": again");
  const next = await until("the next link", async () => (await fake.last("in dev from " + dir)).map((m) => /http:\S+\/preview\/[\w-]+/.exec(m.text)?.[0]).findLast((x) => x !== undefined && x !== link));
  const paged = await (await k.context(browser)).newPage();
  await paged.goto(next);
  await paged.getByRole("meter", { name: "Water" }).waitFor();
  await k.kill();
});

test.concurrent("a version in development that crashed is drawn again once it is saved again, and no longer crashes", async () => {
  const k = await Monland.up();
  const dir = placed("lake", PIECE);
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["addon", { action: "dev", folder: dir }]] });
  await k.tell(t + ": go");
  const page = await open(k, "/m/" + k.mon, DESK);
  const save = (code: string) => fs.writeFileSync(path.join(dir, "app.tsx"), code);
  const good = page.getByRole("link", { name: "Lake herons" });
  const mended = page.getByRole("link", { name: "Pond herons" });
  await good.waitFor();
  const dry = PIECE.replace("Lake <b", "Pond <b").replace("export function Menu({ monland }: Of) {", "let first = true;\nexport function Menu({ monland }: Of) {\n  useEffect(() => { if (first) { first = false; throw new Error('no water'); } }, []);");
  save(dry);
  await good.waitFor({ state: "detached" });
  save(PIECE);
  await good.waitFor();
  save(dry);
  await mended.waitFor();
  await k.kill();
});

test.concurrent("the settings say where in the app an addon is, that its code runs in the app's page and what it asks its program for, and load none of it", async () => {
  const k = await Monland.up();
  await installed(k, "lake", PIECE);
  const page = await open(k, "/settings", PHONE);
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.reload();
  await page.getByRole("button", { name: /^Example/ }).tap();
  await page.getByText("A row in each mon's menu and a page. Its code runs in the app's page, where it can do what you can.").waitFor();
  await page.getByText("says: Says the text back.").waitFor();
  expect(asked.filter((at) => at.includes("/piece/"))).toEqual([]);
  await k.kill();
});

test.concurrent("the settings say of an addon that runs, before it is opened, that its part in the app can't be shown", async () => {
  const k = await Monland.up();
  const needs = path.join(k.home, "needs");
  fs.writeFileSync(needs, "herons");
  expect(await k.api("POST", "/api/addons", { url: needing("lake", needs) })).toMatchObject({ status: 200 });
  const page = await open(k, "/settings", PHONE);
  await page.getByRole("button", { name: /^Example\s*Running/ }).waitFor();
  await k.crash();
  fs.rmSync(needs);
  await k.start();
  await until("its process up", async () => ((await k.api("GET", "/api/addons")).json as { addons: AddonRow[] }).addons.find((x) => x.id === "lake")?.process?.state === "up");
  await page.reload();
  await page.getByRole("button", { name: /^Example\s*On, but its part of the app can't be shown\./ }).waitFor();
  await k.kill();
});

test.concurrent("with the server away the app still opens an addon's page, as it was last seen", async () => {
  const k = await Monland.up();
  await installed(k, "lake", PIECE);
  const page = await open(k, "/m/" + k.mon + "/addon/lake", PHONE);
  const water = page.getByRole("meter", { name: "Water" });
  await water.waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.reload();
  await water.waitFor();
  await until("the copy kept", () => page.evaluate(() => Object.keys(localStorage).some((key) => localStorage.getItem(key)?.includes("/api/addons/lake/piece/") === true)));
  await k.crash();
  await page.goto(k.url + "/m/" + k.mon + "/addon/lake");
  await page.getByRole("heading", { name: "Example" }).waitFor();
  await water.waitFor();

  // the copy an older Monland kept says nothing of calls for a press
  await page.addInitScript(() => localStorage.setItem("monland.team", (localStorage.getItem("monland.team") ?? "").replaceAll(/,"press":\[[^\]]*\]/g, "")));
  await page.reload();
  await page.getByRole("heading", { name: "Example" }).waitFor();
  await water.waitFor();
  await k.kill();
});

test.concurrent("with the server away an addon turned off while another mon was open has no row under the mon last seen with it", async () => {
  const k = await Monland.up();
  const other = ((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.mon as { id: string }).id;
  await installed(k, "lake", PIECE);
  await installed(k, "pond", PIECE.replace("Lake <b", "Pond <b"));
  const page = await open(k, "/m/" + k.mon, DESK);
  const [lake, pond] = [/^Lake/, /^Pond/].map((name) => page.getByRole("link", { name }));
  await lake.waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.goto(k.url + "/m/" + other);
  await lake.waitFor();
  await k.api("POST", "/api/addons/lake", { do: "off" });
  await lake.waitFor({ state: "detached" });
  await k.crash();
  await page.goto(k.url + "/m/" + k.mon);
  await pond.waitFor();
  expect(await lake.count()).toBe(0);
  await k.kill();
});

test.concurrent("a piece can open no address but a mon's chat and a submon's page", async () => {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: placed("lake", OPENS, ["page"]) })).toMatchObject({ status: 200 });
  const page = await open(k, "/m/" + k.mon + "/addon/lake", DESK);
  await page.getByRole("button", { name: "Go" }).first().waitFor();
  const at = page.url();
  for (let left = 15; left > 0; left--) {
    expect(await page.getByRole("button", { name: "Go" }).count()).toBe(left);
    await page.getByRole("button", { name: "Go" }).first().click();
  }
  expect([await page.getByRole("button", { name: "refused" }).count(), page.url()]).toEqual([15, at]);
  // the app goes on from there at once: no mon has that id
  const there = page.waitForURL("**/m/m");
  await page.getByRole("button", { name: "Twice" }).click();
  await there;
  await k.kill();
});

const LISTED = `import { useState } from "react";
type Of = { monland: { go: (path: string) => void }; path: string; open?: string };
const of = (path: string) => (path.startsWith("/apart") ? null : path.startsWith("/broken") ? JSON.parse("no") : path.startsWith("/") ? "" : path);
export { of as beside };
const List = ({ monland, open }: Of) => {
  const [count, setCount] = useState(0);
  return <><button onClick={() => setCount(count + 1)}>Seen {count}</button>{["/1", "/2", "/apart", "/broken"].map((to) => <button key={to} aria-current={open === to} onClick={() => monland.go(to)}>Bird {to}</button>)}</>;
};
export const Page = (all: Of) => (all.path === "" ? <List {...all} /> : <p>Page {all.path}</p>);
`;

test.concurrent("a list an addon says a page is of stays beside it on a wide screen as it was, each page in the place of the one before, and a page of none, or one its addon can't tell of, stands alone", async () => {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: placed("lake", LISTED, ["page", "beside"]) })).toMatchObject({ status: 200 });
  const at = "/m/" + k.mon + "/addon/lake";
  const page = await open(k, at, DESK);
  await page.getByText("Choose one to see it here.").waitFor();
  await page.getByRole("button", { name: "Seen 0" }).click();
  await page.getByRole("button", { name: "Bird /1" }).click();
  await page.getByText("Page /1").waitFor();
  await page.getByRole("button", { name: "Bird /2" }).click();
  await page.getByText("Page /2").waitFor();
  await page.getByRole("button", { name: "Seen 1" }).waitFor();
  expect(await page.locator("button[aria-current=true]").textContent()).toBe("Bird /2");
  for (const alone of ["/apart", "/broken"]) {
    await page.getByRole("button", { name: "Bird " + alone }).click();
    await page.getByText("Page " + alone).waitFor();
    expect(await page.getByRole("button", { name: /^Bird/ }).count()).toBe(0);
    await page.goBack();
    await page.getByText("Page /2").waitFor();
  }

  const small = await open(k, at, PHONE);
  await small.getByRole("button", { name: "Bird /1" }).tap();
  await small.getByText("Page /1").waitFor();
  expect(await small.getByRole("button", { name: /^Bird/ }).count()).toBe(0);
  await k.kill();
});
