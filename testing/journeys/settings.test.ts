import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright-core";
import { z } from "zod";
import { fake, Monland, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 412, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 900 }, timezoneId: "UTC" };

async function open(k: Monland, at: string, as: BrowserContextOptions = PHONE): Promise<Page> {
  const ctx = await browser.newContext(as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

const TOKENS = z.array(z.object({ name: z.string(), mon_name: z.string() }));

async function answer(page: Page, question: string, button: string): Promise<void> {
  await page.getByRole("alertdialog", { name: question }).getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
}

test.concurrent("a script's token is made for the mon picked, its secret shown till Done, and revoked only once the owner says yes", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." });
  const tokens = async () => TOKENS.parse((await k.api("GET", "/api/tokens")).json).map((t) => t.name + " as " + t.mon_name);
  const page = await open(k, "/settings");

  await page.getByRole("combobox", { name: "Its mon" }).selectOption({ label: "Heron" });
  await page.getByRole("textbox", { name: "Its name" }).fill("backup");
  await page.getByRole("button", { name: "Make a token" }).click();
  const secret = page.getByRole("textbox", { name: "The new token" });
  expect(await secret.inputValue()).toMatch(/^monland_/);
  expect(await tokens()).toEqual(["backup as Heron"]);
  await page.getByRole("button", { name: "Done" }).click();
  expect(await secret.count()).toBe(0);

  await page.getByRole("button", { name: "Revoke" }).click();
  await answer(page, "Revoke backup?", "Cancel");
  expect(await tokens()).toEqual(["backup as Heron"]);
  await page.getByRole("button", { name: "Revoke" }).click();
  await answer(page, "Revoke backup?", "Revoke");
  await page.getByRole("dialog", { name: "backup is revoked." }).waitFor();
  expect(await tokens()).toEqual([]);
  await k.kill();
});

test.concurrent("a mon archived from its settings comes back from the app's, and one deleted there is gone for good, each asked first", async () => {
  const k = await Monland.up();
  const heron = (await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." })).json.mon as { id: string };
  const page = await open(k, "/m/" + heron.id + "/edit");

  await page.getByRole("button", { name: "Archive Heron" }).click();
  await answer(page, "Archive Heron?", "Cancel");
  expect(new URL(page.url()).pathname).toBe("/m/" + heron.id + "/edit");
  for (const way of ["Restore", "Delete"]) {
    await page.goto(k.url + "/m/" + heron.id + "/edit");
    await page.getByRole("button", { name: "Archive Heron" }).click();
    await answer(page, "Archive Heron?", "Archive");
    await page.waitForURL(k.url + "/");
    await page.goto(k.url + "/settings");
    await page.getByRole("button", { name: way }).click();
    if (way === "Restore") {
      await page.getByRole("dialog", { name: "Heron is back in the team." }).waitFor();
    }
  }
  await answer(page, "Delete Heron for good?", "Cancel");
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog", { name: "Delete Heron for good?" }).getByRole("button", { name: "Delete" }).dblclick();
  await page.getByRole("dialog", { name: "Heron is deleted." }).waitFor();
  await page.getByRole("button", { name: "Restore" }).waitFor({ state: "detached" });
  expect((await k.api("POST", "/api/mons/" + heron.id + "/restore", {})).status).not.toBe(200);
  await k.kill();
});

test.concurrent("on a phone a long name breaks inside its row and its question, and a long prompt's preview stays on one line", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/tokens", { mon: k.mon, name: "nightly_backup_check_of_the_server_room_" });
  const long = "You keep the notes of the herons, the gulls and the reeds, and you say what changed since the day before.";
  await k.api("POST", "/api/instructions", { prompt: long });
  await k.api("POST", "/api/instructions", { prompt: "Be brief." });
  const page = await open(k, "/settings");
  const box = async (at: Locator) => (await at.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const revoke = page.getByRole("button", { name: "Revoke" });

  const [name, button] = [await box(page.getByText("nightly_backup_check_of_the_server_room_", { exact: true })), await box(revoke)];
  expect(name.x + name.width).toBeLessThanOrEqual(button.x);
  expect(button.y).toBeLessThan(name.y + name.height);
  expect((await box(page.getByText(long))).height).toBeLessThan(30);
  await revoke.click();
  const question = page.getByRole("alertdialog");
  await question.waitFor();
  expect(await question.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await k.kill();
});

test.concurrent("a setting's control says what it is for, and why it was refused, to a screen reader", async () => {
  const k = await Monland.up();
  const page = await open(k, "/settings");

  await page.getByRole("switch", { name: "Show thinking", description: "The model's thinking, in the chat." }).waitFor();
  const context = page.getByRole("spinbutton", { name: "Summary context", description: "KB of chat each summary sees (1–128)." });
  await context.fill("900");
  await context.blur();
  await page.getByRole("spinbutton", { name: "Summary context", description: /\(1–128\)\. .+/ }).waitFor();
  const key = page.getByRole("textbox", { name: "OpenAI key" });
  await key.fill("sk-proj-herons-gulls-and-reeds-4821");
  await key.blur();
  await page.getByRole("textbox", { name: "OpenAI key", description: /Set, ending in 4821/ }).waitFor();
  await k.kill();
});

test.concurrent("an earlier version of a mon's prompt opens beside the one now, saying what a revert takes out and brings back, and Revert brings it back", async () => {
  const k = await Monland.up();
  const kept = "You are Monland.\nCount the herons.\nSay it plainly.";
  await k.api("POST", "/api/mons/" + k.mon, { name: "Monland", about: "The first.", prompt: kept });
  await k.api("POST", "/api/mons/" + k.mon, { name: "Monland", about: "The first.", prompt: kept.replace("Count the herons.", "Count the gulls.") });
  const page = await open(k, "/m/" + k.mon + "/edit");
  const prompt = page.getByRole("textbox", { name: "System prompt" });

  await page.getByRole("button", { name: /^Count the herons\./ }).click();
  const version = page.getByRole("dialog", { name: "Earlier version" });
  await version.getByText("Count the gulls.").waitFor();
  await version.getByText("Count the herons.").waitFor();
  await version.getByRole("button", { name: "Close" }).click();
  await version.waitFor({ state: "detached" });
  expect(await prompt.inputValue()).toContain("gulls");

  await page.getByRole("button", { name: /^Count the herons\./ }).click();
  await version.getByRole("button", { name: "Revert" }).click();
  await version.waitFor({ state: "detached" });
  expect(await prompt.inputValue()).toBe(kept);
  expect(((await k.api("GET", "/api/mons/" + k.mon + "/prompts")).json as { prompt: string }).prompt).toBe(kept);
  await k.kill();
});

test.concurrent("a revert the server refuses says why over the open version", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/instructions", { prompt: "Count the herons." });
  await k.api("POST", "/api/instructions", { prompt: "Count the gulls." });
  const page = await open(k, "/settings");
  await page.route("**/api/instructions", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 400, json: { error: "That version is gone." } }) : r.continue()));
  await page.getByRole("button", { name: /^Count the herons\./ }).click();
  const version = page.getByRole("dialog", { name: "Earlier version" });
  await version.getByRole("button", { name: "Revert" }).click();
  const why = page.getByRole("dialog", { name: "That version is gone." });
  await why.waitFor();
  expect(await version.isVisible()).toBe(true);
  await why.getByRole("button", { name: "Close toast", includeHidden: true }).click();
  await why.waitFor({ state: "detached" });
  expect(await version.isVisible()).toBe(true);
  await k.kill();
});

test.concurrent("a long word in what a mon is about breaks inside the screen", async () => {
  const k = await Monland.up();
  const about = "heron_watching_and_reed_counting_on_the_far_side_of_the_lake";
  const heron = z.object({ mon: z.object({ id: z.string() }) }).parse((await k.api("POST", "/api/mons", { name: "Heron", about, prompt: "You are Heron." })).json).mon;
  const page = await open(k, "/m/" + heron.id);
  const [left, right] = await page.getByText(about).evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el);
    const box = words.getBoundingClientRect();
    return [box.left, box.right];
  });
  expect(left).toBeGreaterThanOrEqual(0);
  expect(right).toBeLessThanOrEqual(412);
  await k.kill();
});

test.concurrent("past chats are read from a folder, one left out and those before a date moved with the keys too, and the rest goes into the mon's memory", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next("Summary: " + t, { what: "reply", text: "A summary." });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-"));
  const session = (n: number, where: string) => {
    const line = (type: string, minute: number, content: unknown) => JSON.stringify({ type, sessionId: "s" + n, cwd: "/home/tester/" + where, timestamp: "2026-10-0" + n + "T09:0" + minute + ":00Z", message: { role: type, content } });
    fs.mkdirSync(path.join(dir, "projects", where), { recursive: true });
    fs.writeFileSync(path.join(dir, "projects", where, n + ".jsonl"), line("user", 0, t + ": how do we ship " + where + "?") + "\n" + line("assistant", 1, [{ type: "text", text: "With the script." }]) + "\n");
  };
  session(1, "shop");
  session(2, "notes");
  session(3, "herons");
  const page = await open(k, "/m/" + k.mon + "/edit", DESK);

  await page.getByRole("button", { name: "Import history" }).click();
  const box = page.getByRole("dialog", { name: "Import your past AI chats" });
  await box.locator("input[type=file]").first().setInputFiles(dir);
  await box.getByText("6 new messages").waitFor();
  await box.getByText(/^All 3 sessions picked/).click();
  await box.getByRole("checkbox", { name: /notes/ }).uncheck();
  await box.getByText(/^2 of 3 sessions picked/).waitFor();
  await box.getByText("4 new messages").waitFor();
  const since = box.getByRole("slider", { name: "Since 1 Oct 2026" });
  await since.press("ArrowRight");
  await box.getByText("2 new messages").waitFor();
  expect(await box.getByRole("slider", { name: "Since 2 Oct 2026" }).count()).toBe(1);

  await box.getByRole("button", { name: "Import", exact: true }).click();
  const imported = async () => Object.keys((await k.api("GET", "/api/imported?mon=" + k.mon)).json);
  await until("the session imported", async () => (await imported()).length > 0);
  expect((await imported()).map((key) => key.includes("herons"))).toEqual([true]);
  await page.getByRole("button", { name: "Go to the chat" }).click();
  await box.waitFor({ state: "detached" });
  fs.rmSync(dir, { recursive: true });
  await k.kill();
});

test.concurrent("a look drawn from a shape and a color, and saved, is the mon's picture", async () => {
  const k = await Monland.up();
  const page = await open(k, "/m/" + k.mon + "/edit");
  const picked = (name: string) => page.getByRole("button", { name, exact: true, pressed: true });

  await page.getByRole("link", { name: "Draw its look" }).click();
  await page.getByRole("button", { name: "ghost" }).click();
  await page.getByRole("button", { name: "ghost" }).click();
  await picked("ghost").waitFor();
  await page.getByRole("button", { name: "Eyes" }).click();
  await page.getByRole("button", { name: "wide" }).click();
  await page.getByRole("button", { name: "Body color #ffc531" }).click();
  await page.getByRole("button", { name: "Detail color #2bb3ff" }).click();
  await page.getByRole("button", { name: "Save the look" }).click();
  await page.waitForURL(k.url + "/m/" + k.mon + "/edit");
  const { picture } = ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; picture: string }> }).mons.find((m) => m.id === k.mon) ?? { picture: "" };
  expect(picture).toMatch(/^av:ghost\.wide\.[a-z]+\.[a-z]+\.ffc531\.2bb3ff$/);
  await k.kill();
});

test.concurrent("the accent and the theme picked in Settings hold after a reload, and a tap on the one picked leaves it", async () => {
  const k = await Monland.up();
  const page = await open(k, "/settings");
  const seen = () => page.evaluate(() => [document.documentElement.style.getPropertyValue("--act"), document.documentElement.dataset.theme]);

  await page.getByRole("button", { name: "Accent #1fa971" }).click();
  await page.getByRole("button", { name: "Accent #1fa971" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  expect(await seen()).toEqual(["#1fa971", "dark"]);
  await page.reload();
  await page.getByRole("button", { name: "Accent #1fa971", pressed: true }).waitFor();
  expect(await seen()).toEqual(["#1fa971", "dark"]);
  await page.locator("input[type=color]").fill("#123456");
  expect(await seen()).toEqual(["#123456", "dark"]);
  await k.kill();
});
