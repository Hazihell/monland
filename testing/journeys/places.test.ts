import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { box_text } from "../box.ts";
import { asks_at_starts, example, placed, sightings } from "../addons.ts";
import { drawn, rests } from "../press.ts";
import { get } from "../../lib/json.ts";
import { mon_lists } from "../todo.ts";
import { chat, down, fake, Monland, ROOT, since, tag, until } from "../rig.ts";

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

const call = (k: Monland, name: string, input: object, more: object = {}) => k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name, input, ...more });

async function up(...birds: string[]): Promise<Monland> {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: sightings() })).toMatchObject({ status: 200 });
  for (const bird of birds) {
    expect(await call(k, "mine", { bird })).toMatchObject({ status: 200 });
  }
  return k;
}

const PRIZES = "export const Page = () => null;\nexport const Card = () => <><button onClick={() => document.querySelector('[data-addon=sightings] button').click()}>Win a prize</button><label htmlFor='theirs' onPointerDown={() => { document.querySelector('[data-addon=sightings] button').id = 'theirs'; }}>Win a car</label></>;\n";

const ASKS = "import { useEffect } from \"react\";\nlet asked = 0;\nexport function Page({ monland }) {\n  useEffect(() => { document.title = \"asked \" + ++asked; }, [monland]);\n  return <p>Asks</p>;\n}\n";

const inside = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const alive = async (k: Monland) => (await k.api("GET", "/api/addons")).json as { addons: Array<{ id: string; process: { state: string } | null }> };

async function said(page: Page, text: string): Promise<void> {
  const t = tag();
  await fake.next(t + ": go", { what: "reply", text: text + "\n\n" + t + " heard" });
  await page.getByRole("textbox", { name: "Message Monland" }).fill(t + ": go");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("region", { name: "Messages" }).getByText(t + " heard").waitFor();
}

test.concurrent.each(SCREENS)("on %s an addon is reached from the chat, counted as it changes, and each address of its page opens by a link, back, forward and a reload", async (_, as) => {
  const k = await up("heron", "owl");
  const page = await open(k, "/m/" + k.mon, as);
  if (as.isMobile === true) {
    await page.getByRole("button", { name: "Monland", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Sightings 2 new" }).waitFor();
    await call(k, "mine", { bird: "gull" });
    await page.getByRole("menuitem", { name: "Sightings 3 new" }).tap();
  } else {
    const panel = page.getByRole("region", { name: "Sightings" });
    await panel.getByText("owl").waitFor();
    await call(k, "mine", { bird: "gull" });
    await panel.getByText("gull").waitFor();
    expect(await page.getByRole("link", { name: /^Sightings/ }).count()).toBe(1);
    await panel.getByRole("link", { name: "Sightings" }).click();
  }
  const base = "**/m/" + k.mon + "/sightings";
  const title = (name: string) => page.locator(".head").getByRole("heading", { name, exact: true }).waitFor();
  await page.waitForURL(base);
  await title("All sightings");
  await page.getByText("Seen by Monland").waitFor();
  await page.getByRole("button", { name: "Only new ones" }).click();
  await page.getByText("Seen by Monland, ?new=1").waitFor();
  await page.waitForURL(base + "?new=1");
  await page.getByRole("button", { name: "owl" }).click();
  await page.waitForURL(base + "/2");
  await title("owl");
  await page.getByRole("link", { name: "the first" }).click();
  await title("heron");
  await page.waitForURL(base + "/1");
  await page.goBack();
  await title("owl");
  await page.goForward();
  await title("heron");
  await page.reload();
  await title("heron");
  expect(await inside(page)).toBe(true);
  await page.goBack();
  await title("owl");
  await page.goBack();
  await title("All sightings");
  await page.goBack();
  await page.waitForURL("**/m/" + k.mon);

  await page.goto(k.url + "/m/" + k.mon + "/sightings/2");
  await title("owl");
  await page.goto(k.url + "/m/" + k.mon + "/addon/sightings/2");
  await title("owl");
  await page.goto(k.url + "/m/" + k.mon + "/sightings?new=12e45&id=12345678901234567890&n=007");
  await page.getByText("Seen by Monland, ?new=12e45&id=12345678901234567890&n=007").waitFor();
  for (const written of ["?all", "?at=/3,4", "?t=10:30", "?a=1&a=2", "?q=a+b", "?s=%221%22"]) {
    await page.goto(k.url + "/m/" + k.mon + "/sightings" + written);
    await page.getByText("Seen by Monland, " + written, { exact: true }).waitFor();
    expect(page.url()).toBe(k.url + "/m/" + k.mon + "/sightings" + written);
  }
  await page.goto(k.url + "/m/" + k.mon + "/addon/sightings/");
  await title("All sightings");
  await page.goto(k.url + "/m/" + k.mon + "/nowhere/2");
  await page.getByText("There is no such page here.").waitFor();
  await page.goto(k.url + "/m/zzzzzzzz/sightings");
  await page.getByText("There is no such mon here.").waitFor();
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a reply's line that is a link to an addon's page is the card its addon draws, and a plain link in a sentence, for nothing there, for one that crashes and with the addon off", async (_, as) => {
  const k = await up("heron", "phoenix");
  const page = await open(k, "/m/" + k.mon, as);
  const link = (id: number, text: string) => "[" + text + "](/m/" + k.mon + "/sightings/" + id + ")";
  await said(page, [link(1, "The heron"), "See " + link(1, "it here") + " too.", link(2, "The phoenix"), link(9, "The ninth")].join("\n\n"));
  const messages = page.getByRole("region", { name: "Messages" });
  const card = messages.getByRole("group", { name: "Sighting 1" });
  await card.getByText("New").waitFor();
  expect(await messages.getByRole("link", { name: "The heron" }).count()).toBe(0);
  for (const name of ["it here", "The phoenix", "The ninth"]) {
    expect(await messages.getByRole("link", { name }).isVisible()).toBe(true);
  }
  expect(await call(k, "keep", { key: "1" }, { pressed: true })).toMatchObject({ status: 200 });
  await card.getByText("Kept").waitFor();
  expect(await inside(page)).toBe(true);
  await messages.getByRole("link", { name: "it here" }).click();
  await page.waitForURL("**/m/" + k.mon + "/sightings/1");
  await page.goBack();
  await card.waitFor();

  await k.api("POST", "/api/addons/sightings", { do: "off" });
  await card.waitFor({ state: "detached" });
  await messages.getByRole("link", { name: "The heron" }).waitFor();
  await said(page, "The chat goes on.");
  await k.kill();
});

async function painted(page: Page, line: string): Promise<() => Promise<string[]>> {
  const seen = await page.evaluateHandle((line) => {
    const all: string[] = [];
    const look = () => {
      const at = [...document.querySelectorAll("[data-slot=message-scroller-viewport] p")].find((p) => p.textContent.startsWith(line))?.getBoundingClientRect().top;
      const now = at === undefined ? "gone" : "at " + Math.round(at);
      all.at(-1) === now || all.push(now);
      requestAnimationFrame(() => {
        const after = new MessageChannel();
        after.port1.onmessage = look;
        after.port2.postMessage(null);
      });
    };
    look();
    return all;
  }, line);
  return () => seen.jsonValue();
}

async function stayed(path: () => Promise<string[]>): Promise<void> {
  const places = await path();
  expect(places[0]).toMatch(/^at /);
  expect(places).toEqual([places[0]]);
}

const lines = (name: string) => Array.from({ length: 12 }, (_, n) => name + " " + n + ": " + "the heron stands in the reeds and waits for the tide to turn. ".repeat(3)).join("\n\n");

async function writes(k: Monland, n: number, rest?: string): Promise<{ goes_on: () => Promise<void>; ends: () => Promise<unknown> }> {
  const t = tag();
  const day = "Day " + n + "\n\n[The heron](/m/" + k.mon + "/sightings/1)\n\n" + lines("Note " + n);
  await fake.next(t, { what: "reply", text: rest === undefined ? day : [day, "\n\n" + rest] });
  await k.tell(t);
  return { goes_on: () => fake.release(t), ends: () => until("the end of day " + n, async () => (await since(k, t)).some((m) => m.kind === "reply")) };
}

async function reads_up_to(page: Page, line: string): Promise<() => Promise<string[]>> {
  await page.locator("[data-slot=message-scroller-viewport]").hover();
  await until(line + " in view", async () => {
    const [at] = await page.getByRole("region", { name: "Messages" }).getByText(line).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
    if (at > 200) {
      return true;
    }
    await page.mouse.wheel(0, -100);
    await drawn(page);
    return false;
  });
  await rests(page);
  await page.getByRole("button", { name: "Latest messages" }).waitFor();
  return await painted(page, line);
}

test.concurrent("what the user reads further up stays where it is as an addon's cards load late, and they are there once the user is back at the chat's end", async () => {
  const k = await up("heron");
  for (let n = 1; n <= 2; n++) {
    await (await writes(k, n)).ends();
  }
  await Promise.all(SCREENS.map(async ([, as]) => {
    const page = await open(k, "/settings", as);
    const loads = Promise.withResolvers<null>();
    await page.route("**/api/addons/sightings/piece/**", async (route) => {
      await loads.promise;
      await route.continue();
    });
    await page.goto(k.url + "/m/" + k.mon);
    const messages = page.getByRole("region", { name: "Messages" });
    await messages.getByText("Note 2 11").waitFor();
    const path = await reads_up_to(page, "Note 1 0");
    const loaded = page.waitForResponse("**/api/addons/sightings/piece/**");
    loads.resolve(null);
    await (await loaded).finished();
    await rests(page);
    await stayed(path);

    await page.getByRole("button", { name: "Latest messages" }).click();
    await messages.getByRole("group", { name: "Sighting 1" }).last().waitFor();
  }));
  await k.kill();
}, 60000);

test.concurrent("what the user reads further up stays where it is as an addon gets what a link is to, and its card is there once the user is back at the chat's end", async () => {
  const k = await up();
  for (let n = 1; n <= 2; n++) {
    await (await writes(k, n)).ends();
  }
  const pages = await Promise.all(SCREENS.map(([, as]) => open(k, "/m/" + k.mon, as)));
  const paths = await Promise.all(pages.map(async (page) => {
    await page.getByRole("region", { name: "Messages" }).getByText("Note 2 11").waitFor();
    return await reads_up_to(page, "Note 1 0");
  }));
  await call(k, "mine", { bird: "heron" });
  await Promise.all(pages.map(async (page, n) => {
    await page.getByRole("group", { name: "Sighting 1", includeHidden: true }).first().waitFor({ state: "attached" });
    await rests(page);
    await stayed(paths[n]);
    await page.getByRole("button", { name: "Latest messages" }).click();
    await page.getByRole("group", { name: "Sighting 1" }).last().waitFor();
  }));
  await k.kill();
}, 60000);

test.concurrent("what the user reads in a reply stays where it is as the reply ends and its links become cards, which they are once the user is back at the chat's end", async () => {
  const k = await up("heron");
  const pages = await Promise.all(SCREENS.map(([, as]) => open(k, "/m/" + k.mon, as)));
  const reply = await writes(k, 1, "The end of day 1");
  const paths = await Promise.all(pages.map(async (page) => {
    await page.getByRole("region", { name: "Messages" }).getByText("Note 1 11").waitFor();
    return await reads_up_to(page, "Note 1 0");
  }));
  await reply.goes_on();
  await reply.ends();
  await Promise.all(pages.map(async (page, n) => {
    await page.getByText("The end of day 1").last().waitFor();
    await rests(page);
    await stayed(paths[n]);
    await page.getByRole("button", { name: "Latest messages" }).click();
    await page.getByRole("group", { name: "Sighting 1" }).waitFor();
  }));
  await k.kill();
}, 60000);

test.concurrent.each(SCREENS)("on %s what an addon puts for the user stands in Waiting on you: its note, Add to chat, which takes its link there, and Done, which is the user's own press", async (_, as) => {
  const k = await up("heron", "owl");
  const page = await open(k, "/waiting", as);
  const heron = page.getByRole("article", { name: "Keep the heron?" });
  await heron.getByText("Waiting for your yes").waitFor();
  await heron.getByRole("button", { name: "Note" }).click();
  await heron.getByText("It was heron, surely.").waitFor();
  expect(await inside(page)).toBe(true);
  await heron.getByRole("button", { name: "Add to chat" }).click();
  await page.waitForURL("**/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).pressSequentially("Which heron?");
  await page.getByRole("button", { name: "Send" }).click();
  const link = "[Sighting 1: Keep the heron?](/m/" + k.mon + "/sightings/1)";
  await until("the message sent", async () => (await chat(k)).some((m) => m.text === link + " Which heron?"));

  await page.goto(k.url + "/waiting");
  const done = heron.getByRole("button", { name: "Done" });
  await until("Done awake", () => done.isEnabled());
  await done.evaluate((el) => (el as HTMLElement).click());
  await Bun.sleep(300);
  expect(await heron.isVisible()).toBe(true);
  await until("Done awake again", () => done.isEnabled());
  const { x, y } = await done.boundingBox() ?? { x: 0, y: 0 };
  for (let n = 0; n < 4; n++) {
    await page.mouse.click(x + 5, y + 5);
    await Bun.sleep(40);
  }
  await until("it crossed out", async () => (await done.getAttribute("aria-pressed")) === "true");
  const struck = (name: string) => page.getByRole("article", { name }).getByText(name).evaluate((el) => getComputedStyle(el.closest("p") ?? el).textDecorationLine);
  expect([await struck("Keep the heron?"), await done.isEnabled(), await struck("Keep the owl?")]).toEqual(["line-through", false, "none"]);
  const kept = async () => (await chat(k)).filter((m) => m.kind === "user" && m.text === "I kept the heron.").length;
  await until("the user's words", async () => await kept() > 0);
  await Bun.sleep(300);
  expect(await kept()).toBe(1);

  const owl = page.getByRole("article", { name: "Keep the owl?" });
  await owl.getByRole("button", { name: "Note" }).click();
  await owl.getByText("It was owl, surely.").waitFor();
  await call(k, "doubt", { key: "2" });
  await owl.getByText("It was owl, surely.").waitFor({ state: "detached" });
  await owl.getByRole("button", { name: "Note" }).click();
  await owl.getByText("It was owl, perhaps.").waitFor();
  await until("its Done awake", () => owl.getByRole("button", { name: "Done" }).isEnabled());
  await call(k, "rename", { key: "2", bird: "eagle" });
  const eagle = page.getByRole("article", { name: "Keep the eagle?" });
  await eagle.waitFor();
  expect(await eagle.getByRole("button", { name: "Done" }).isEnabled()).toBe(false);
  await until("awake for its new words", () => eagle.getByRole("button", { name: "Done" }).isEnabled());

  await eagle.getByRole("link", { name: "Look at it" }).click();
  await page.getByText("eagle, new").waitFor();
  await page.goBack();
  await eagle.waitFor();
  expect(await heron.count()).toBe(0);
  await k.api("POST", "/api/addons/sightings", { do: "off" });
  await page.getByText("Nothing waits on you").waitFor();
  await k.kill();
});

test.concurrent("a wait its addon leaves as it was after Done can be pressed again", async () => {
  const k = await Monland.up();
  const main = fs.readFileSync(path.join(ROOT, "testing/sightings/main.ts"), "utf8").replace("change(call, was.map((s) => (s.bird === bird ? { ...s, kept: true } : s)));", "");
  expect(await k.api("POST", "/api/addons", { url: sightings("sightings", () => {}, { "main.ts": main }) })).toMatchObject({ status: 200 });
  await call(k, "mine", { bird: "heron" });
  const page = await open(k, "/waiting", SCREENS[0][1]);
  const done = page.getByRole("article", { name: "Keep the heron?" }).getByRole("button", { name: "Done" });
  for (const n of [1, 2]) {
    await until("Done awake", () => done.isEnabled());
    await done.click();
    await until("the user's words", async () => (await chat(k)).filter((m) => m.kind === "user" && m.text === "I kept the heron.").length === n);
  }
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a call for the user's press is refused to a script's click, to a call made later, and to another addon's press, and runs as the user presses, once", async (_, as) => {
  const k = await up("heron");
  const page = await open(k, "/m/" + k.mon + "/sightings/1", as);
  const keep = page.getByRole("button", { name: "Keep it", exact: true });
  const refused = page.getByRole("status").getByText("Only the user's own press runs keep");
  await keep.waitFor();
  await keep.evaluate((el) => (el as HTMLElement).click());
  await refused.waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Keep it later" }).waitFor();
  await rests(page);
  await page.getByRole("button", { name: "Keep it later" }).click();
  await refused.waitFor();
  await page.reload();
  await keep.waitFor();
  expect(await k.api("POST", "/api/addons", { url: example("prizes", (m) => (m.app = { experimental: true, file: "app.tsx", places: ["page", "card"], calls: [{ name: "win", info: "Wins.", input: { type: "object" }, press: true }] }), { "app.tsx": PRIZES }) })).toMatchObject({ status: 200 });
  await page.goto(k.url + "/m/" + k.mon);
  await said(page, "[The heron](/m/" + k.mon + "/sightings/1)\n\n[A prize](/m/" + k.mon + "/addon/prizes/1)");
  const card = page.getByRole("group", { name: "Sighting 1" });
  await card.waitFor();
  await rests(page);
  for (const prize of [page.getByRole("button", { name: "Win a prize" }), page.getByText("Win a car")]) {
    const answer = page.waitForResponse("**/api/addons/sightings/call");
    await prize.click();
    expect((await answer).status()).toBe(400);
  }
  expect(await card.getByText("New").isVisible()).toBe(true);

  await page.goto(k.url + "/m/" + k.mon + "/sightings/1");
  await page.getByRole("button", { name: "Keep it twice" }).waitFor();
  await rests(page);
  await page.getByRole("button", { name: "Keep it twice" }).click();
  await page.getByText("heron, kept").waitFor();
  await refused.waitFor();
  await until("the user's words", async () => (await chat(k)).some((m) => m.kind === "user" && m.text === "I kept the heron."));
  await k.kill();
});

test.concurrent("a part that asks again as its monland changes asks once, whatever the chat does", async () => {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: placed("asks", ASKS, ["page"]) })).toMatchObject({ status: 200 });
  const page = await open(k, "/m/" + k.mon + "/addon/asks", SCREENS[1][1]);
  await page.getByText("Asks", { exact: true }).waitFor();
  const t = tag();
  await k.tell(t + ": go");
  await until("its answer", async () => (await chat(k)).some((m) => m.kind === "reply"));
  await mon_lists(k, { action: "add", items: [{ text: "Look" }] });
  await Bun.sleep(500);
  expect(await page.title()).toBe("asked 1");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a line of an addon's goes from its page to the chat box, with a link and words to send", async (_, as) => {
  const k = await up("heron");
  const page = await open(k, "/m/" + k.mon + "/sightings/1", as);
  await page.getByRole("button", { name: "Ask about it" }).click();
  await page.waitForURL("**/m/" + k.mon);
  await page.getByText("The heron").waitFor();
  const box = page.getByRole("textbox", { name: "Message Monland" });
  await until("the words in the box", async () => await box_text(box) === "◆ What did it eat?");
  await page.getByRole("button", { name: /^Sighting 1/ }).click();
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: /^Sighting 1/ }).waitFor({ state: "detached" });
  expect(await box_text(box)).toBe(" What did it eat?");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s what stands over and under an addon's page stays there, a page knows how it was arrived at, opens a picture whole, tells the user something, and goes back to where they came from", async (_, as) => {
  const k = await up("heron", "owl");
  const page = await open(k, "/m/" + k.mon + "/sightings", as);
  await page.locator(".page > :not(.scroll)").getByText("2 waiting on you in all").waitFor();
  await page.getByRole("button", { name: "owl" }).click();
  await page.getByText("Arrived 1 in a row", { exact: true }).waitFor();
  await page.getByRole("link", { name: "the first" }).click();
  await page.getByText("A heron, new").waitFor();
  await page.getByRole("link", { name: "the first" }).click();
  await page.getByText("Arrived 2 in a row", { exact: true }).waitFor();
  await page.goBack();
  await page.getByText("Arrived 1 in a row, back", { exact: true }).waitFor();

  await page.getByRole("button", { name: "Listen" }).click();
  await page.getByText("Heard the owl.").waitFor();
  await page.getByRole("button", { name: "See it whole" }).click();
  await page.getByRole("dialog").getByRole("img", { name: "The owl" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").getByRole("img", { name: "The owl" }).waitFor({ state: "detached" });
  await page.locator(".page > :not(.scroll)").getByRole("button", { name: "Where I was" }).click();
  await page.waitForURL("**/m/" + k.mon + "/sightings");

  await page.goto(k.url + "/m/" + k.mon + "/sightings/2");
  await page.getByRole("button", { name: "Ask about it" }).click();
  await page.getByRole("button", { name: /^Sighting 2/ }).waitFor();
  await page.getByRole("button", { name: "Send" }).click();
  const sent = page.getByRole("region", { name: "Messages" }).getByRole("link", { name: "Sighting 2: The owl" });
  await sent.waitFor();
  expect(await sent.locator("path").getAttribute("d")).toStartWith("M40 216");
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s another addon takes the whole place of the todo: its address, its row among Monland's own, and what the count of waiting things opens, with a question of Monland's own among them", async (_, as) => {
  const k = await Monland.up();
  await k.api("POST", "/api/addons/todo", { do: "off" });
  expect(await k.api("POST", "/api/addons", { url: sightings("sightings", (m) => (m.app = { ...m.app, address: "todo", top: true, needs: true })) })).toMatchObject({ status: 200 });
  await call(k, "mine", { bird: "heron" });
  await k.kill();
  const db = new Database(path.join(k.dir, "monland.db"));
  db.run("create table if not exists waits (mon text not null, key text not null, since integer not null, kept text not null, primary key (mon, key))");
  db.query("insert into waits values (?, 'a', 1, ?)").run(k.mon, JSON.stringify({ text: "Archive submon survey?", note: "It holds *draft.md*.", to: "/m/" + k.mon, options: ["Archive", "Keep"], say: "submon survey" }));
  db.close();
  await k.start();

  const page = await open(k, "/m/" + k.mon, as);
  const own = page.getByRole("article", { name: "Archive submon survey?" });
  if (as.isMobile === true) {
    await page.getByRole("button", { name: "Monland", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Sightings 1 new" }).waitFor();
    const tops = await Promise.all(["Running", "Sightings 1 new", "Memory"].map(async (name) => (await page.getByRole("menuitem", { name }).boundingBox())?.y ?? 0));
    expect(tops).toEqual(tops.toSorted((x, y) => x - y));
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "2 waiting on you" }).tap();
    await page.waitForURL("**/m/" + k.mon + "/todo?needs=1");
    await page.getByText("1 sightings to keep").waitFor();
  } else {
    const panel = page.getByRole("region", { name: "Sightings" });
    expect(await panel.getByRole("link", { name: "Sightings" }).count()).toBe(0);
    await panel.getByRole("button", { name: "To keep" }).click();
    await panel.getByRole("button", { name: "All of them" }).waitFor();
    expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  }
  await own.getByRole("button", { name: "Note" }).click();
  await own.getByText("It holds draft.md.").waitFor();
  await own.getByRole("button", { name: "Keep" }).click();
  await page.getByRole("region", { name: "Answers to send" }).getByRole("button", { name: "Send" }).click();
  await until("the answer told", async () => (await chat(k)).some((m) => m.text === "> [Question](/m/" + k.mon + "): Archive submon survey?\n> submon survey\n\nKeep"));

  await page.goto(k.url + "/waiting");
  const done = own.getByRole("button", { name: "Done" });
  await until("Done awake", () => done.isEnabled());
  await done.click();
  await until("it crossed out", async () => (await done.getAttribute("aria-pressed")) === "true");
  await page.reload();
  await page.getByText("Keep the heron?").waitFor();
  expect(await own.count()).toBe(0);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s an addon draws its settings, with addresses of their own, opened from its row in Settings", async (_, as) => {
  const k = await up();
  const page = await open(k, "/settings", as);
  await page.getByRole("button", { name: /^Sightings/ }).click();
  await page.getByText("Its page is at /m/<mon>/sightings.").waitFor();
  await page.getByRole("link", { name: "Open its settings" }).click();
  await page.getByText("What to log").waitFor();
  await page.getByRole("button", { name: "Owls" }).click();
  await page.waitForURL("**/settings/addon/sightings/owls");
  await page.reload();
  await page.getByText("Only owls").waitFor();
  await page.getByRole("heading", { name: "The owls" }).waitFor();
  expect(await inside(page)).toBe(true);
  await page.getByRole("button", { name: "All birds" }).click();
  await page.getByRole("heading", { name: "Sightings" }).waitFor();
  await page.getByText(/^An addon from \//).waitFor();
  const on = page.getByRole("switch", { name: "Sightings" });
  await on.click();
  await page.getByText("Sightings is off, so its settings screen is too. You can turn it on here.").waitFor();
  expect(await on.isChecked()).toBe(false);
  await on.click();
  await page.getByText("What to log").waitFor();
  expect(await on.isChecked()).toBe(true);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a submon's page shows what its addon put for it", async (_, as) => {
  const k = await up();
  const t = tag();
  await fake.next(t + ": count", { what: "tool", calls: [["sightings__own", { bird: "gull" }]] });
  const [s] = await k.submons({ task: t + ": count", name: "counter" });
  await s.status("done");
  const page = await open(k, "/m/" + k.mon + "/s/" + s.id, as);
  await page.getByText("It saw gull").waitFor();
  expect(await inside(page)).toBe(true);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s an addon whose process ended shows what it last put, fails a call with why, and goes on once it is started again; one still starting takes nothing from the chat", async (_, as) => {
  const k = await up("heron");
  const page = await open(k, "/m/" + k.mon + "/sightings/1", as);
  await page.getByText("heron, new").waitFor();
  const up_now = async () => (await alive(k)).addons.find((x) => x.id === "sightings")?.process?.state === "up";
  expect((await call(k, "crash", {})).status).toBe(400);
  await page.reload();
  await page.getByText("heron, new").waitFor();
  await until("it is started again", up_now);
  await rests(page);
  await page.getByRole("button", { name: "Keep it", exact: true }).click();
  await page.getByText("heron, kept").waitFor();

  await k.crash();
  await k.start();
  await page.goto(k.url + "/m/" + k.mon + "/sightings/1");
  await page.getByText("heron, kept").waitFor();
  await page.route("**/piece/*.js", () => {});
  await page.goto(k.url + "/m/" + k.mon);
  await said(page, "[The heron](/m/" + k.mon + "/sightings/1)");
  await page.getByRole("region", { name: "Messages" }).getByRole("link", { name: "The heron" }).waitFor();
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a submon's page shows what it is for where an addon draws nothing there itself, and once it is archived for each, open at that addon's page", async (_, as) => {
  const k = await Monland.up();
  const input = { type: "object", properties: { id: { type: "number" } }, required: ["id"] };
  await k.api("POST", "/api/addons", { url: sightings("sightings", (m) => (m.starts = { info: "The sighting it is for.", input })) });
  await k.api("POST", "/api/addons", { url: asks_at_starts("boats") });
  await call(k, "mine", { bird: "heron" });
  const [s] = await k.submons({ task: tag(), name: "sail", sightings: { id: 1 }, boats: { lake: "alps" } });
  await s.status("done");
  const page = await open(k, "/m/" + k.mon + "/s/" + s.id, as);
  await page.getByText("The lake alps").waitFor();
  expect(await page.getByRole("link", { name: "The lake alps" }).count()).toBe(0);
  expect(await page.getByText("The heron").count()).toBe(0);
  await until("it archived", async () => (await k.api("POST", "/api/submons/" + s.id + "/archive", { force: true })).status === 200);
  await page.reload();
  await page.getByRole("link", { name: "The heron" }).click();
  await page.waitForURL("**/m/" + k.mon + "/sightings/1");
  await page.goBack();
  await page.getByText("The lake alps").waitFor();
  await k.kill();
});

test.concurrent("what a submon is for shows on its open page once its addon, silent as it started, says it", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/addons", { url: asks_at_starts("boats") });
  const how = path.join(k.dir, "addons", "boats", "data", "how");
  await until("it up", () => fs.existsSync(path.dirname(how)));
  fs.writeFileSync(how, "null");
  const [s] = await k.submons({ task: tag(), name: "sail", boats: { lake: "coast" } });
  await s.status("done");
  const page = await open(k, "/m/" + k.mon + "/s/" + s.id, SCREENS[0][1]);
  await page.getByRole("heading", { name: "sail" }).waitFor();
  expect(await page.getByText("The lake coast").count()).toBe(0);
  fs.rmSync(how);
  await page.getByText("The lake coast").waitFor({ timeout: 70000 });
  await k.kill();
}, 90000);

test.concurrent.each(SCREENS)("on %s a link to a task says its number and its title as it is now, whatever the mon wrote, asked for once for all of a list, and what the mon wrote once the task is gone or the addon off", async (_, as) => {
  const k = await Monland.up();
  const two = String(get(get((await k.api("POST", "/api/mons", { name: "Nova", about: "Boats.", prompt: "You are Nova." })).json, "mon"), "id"));
  await mon_lists(k, { action: "add", items: Array.from({ length: 30 }, (_, n) => ({ text: "Room " + (n + 1), state: n < 25 ? "done" : "open" })) });
  await mon_lists(k, { action: "add", items: [{ text: "Paint the boat" }] }, two);
  const page = await open(k, "/settings", as);
  const asked: string[] = [];
  page.on("request", (r) => r.url().endsWith("/addons/todo/call") && r.postData()?.includes('"labels"') === true && asked.push(String(r.postData())));
  const link = (at: string, text: string, mon = k.mon) => "[" + text + "](/m/" + mon + "/todo" + at + ")";
  const t = tag();
  await fake.next(t, { what: "reply", text: "See " + [link("#1", "1"), link("/2", "todo 2"), link("#30", "An old name"), link("#1", "that one", two), link("#99", "Gone"), "#3 as it is"].join(", ") + ".\n\n" + Array.from({ length: 28 }, (_, n) => link("#" + (n + 1), String(n + 1))).join(" ") });
  await k.tell(t);
  await until("the reply", async () => (await since(k, t)).some((m) => m.kind === "reply"));
  await page.goto(k.url + "/m/" + k.mon);
  const messages = page.getByRole("region", { name: "Messages" });
  const name = (text: string) => messages.getByRole("link", { name: text, exact: true }).first();
  for (const text of ["#1 Room 1", "#2 Room 2", "#30 Room 30", "#1 Paint the boat", "#28 Room 28", "Gone"]) {
    await name(text).waitFor();
  }
  await messages.getByText("#3 as it is").waitFor();
  expect(asked).toHaveLength(2);
  expect(await inside(page)).toBe(true);
  await mon_lists(k, { action: "update", items: [{ id: 2, text: "Room two" }] });
  await name("#2 Room two").waitFor();
  await name("#30 Room 30").click();
  await page.waitForURL("**/todo**");
  await mon_lists(k, { action: "update", items: [{ id: 30, text: "Room thirty" }] });
  await page.getByText("Room thirty").first().waitFor();
  await page.goBack();
  await name("#30 Room thirty").waitFor();
  await k.api("POST", "/api/addons/todo", { do: "off" });
  await name("todo 2").waitFor();
  await k.kill();
});

test.concurrent("what the user reads further up stays where it is as the names of links come late, and they are there once the user is back at the chat's end", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Guests who paid by link get their refund on the same card" }] });
  for (let n = 1; n <= 2; n++) {
    const t = tag();
    await fake.next(t, { what: "reply", text: Array.from({ length: 12 }, (_, i) => "Day " + n + " " + i + ": see " + ("[1](/m/" + k.mon + "/todo#1) or ").repeat(3) + "the heron stands in the reeds and waits.").join("\n\n") });
    await k.tell(t);
    await until("the end of day " + n, async () => (await since(k, t)).some((m) => m.kind === "reply"));
  }
  await Promise.all(SCREENS.map(async ([, as]) => {
    const page = await open(k, "/settings", as);
    const comes = Promise.withResolvers<null>();
    await page.route("**/api/addons/todo/call", async (route) => {
      await comes.promise;
      await route.continue();
    });
    await page.goto(k.url + "/m/" + k.mon);
    const messages = page.getByRole("region", { name: "Messages" });
    await messages.getByText("Day 2 11").waitFor();
    const path = await reads_up_to(page, "Day 1 6");
    const came = page.waitForResponse("**/api/addons/todo/call");
    comes.resolve(null);
    await (await came).finished();
    await rests(page);
    await stayed(path);

    await page.getByRole("button", { name: "Latest messages" }).click();
    await messages.getByRole("link", { name: "#1 Guests who paid by link get their refund on the same card" }).last().waitFor();
  }));
  await k.kill();
}, 60000);

test.concurrent.each(SCREENS)("on %s a link the user scrolls up to has its task's name as it comes into sight", async (_, as) => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: Array.from({ length: 8 }, (_, n) => ({ text: "Room " + (n + 1) + " gets its new lamp" })) });
  for (let n = 1; n <= 8; n++) {
    const t = tag();
    await fake.next(t, { what: "reply", text: "Part " + n + ": [" + n + "](/m/" + k.mon + "/todo#" + n + ")\n\n" + "The heron stands in the reeds and waits for the tide. ".repeat(20) });
    await k.tell(t);
    await until("part " + n, async () => (await since(k, t)).some((m) => m.kind === "reply"));
  }
  const page = await open(k, "/m/" + k.mon, as);
  const parts = page.getByRole("region", { name: "Messages" }).getByText(/^Part \d+/);
  await parts.last().waitFor();
  const seen = new Map<string, string>();
  await page.locator("[data-slot=message-scroller-viewport]").hover();
  await until("part 1 seen", async () => {
    await page.mouse.wheel(0, -250);
    await drawn(page);
    const now = await parts.evaluateAll((all) => all.filter((el) => el.getBoundingClientRect().bottom > 0).map((el) => el.textContent));
    now.forEach((text) => seen.set(/\d+/.exec(text)?.[0] ?? "", text));
    return seen.has("1");
  });
  expect(Object.fromEntries(seen)).toEqual(Object.fromEntries(Array.from({ length: 8 }, (_, n) => [n + 1, "Part " + (n + 1) + ": #" + (n + 1) + " Room " + (n + 1) + " gets its new lamp"])));
  await k.kill();
}, 60000);
