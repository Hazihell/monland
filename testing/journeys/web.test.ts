import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { get, text_of } from "../../lib/json.ts";
import { click_after, intro_stays, message_stays, server_held } from "../press.ts";
import { chat, fake, gate, ROOT, said, SUB, tag, Monland, repo, until, waiting } from "../rig.ts";
import { hold_frames, off_end, path_of } from "../scroll.ts";
import { replies } from "../reply.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

async function phone(k: Monland, signed: boolean): Promise<Page> {
  const ctx = await k.context(browser, { viewport: { width: 412, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (signed) {
    await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
    // no intro over the chat: a tap that waits for it scrolls the chat meanwhile, and lands where a finger would not
    await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

test.concurrent("on a phone the keyboard goes down once a message is sent", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const box = page.getByRole("textbox", { name: "Message Monland" });
  await box.fill("j-keys: a message");
  await page.getByRole("button", { name: "Send" }).tap();
  await page.getByText("j-keys: a message").first().waitFor();
  expect(await box.evaluate((el) => document.activeElement === el)).toBe(false);
  await k.kill();
});

test.concurrent("the owner signs in with a code, opens a mon and gets its answer", async () => {
  const k = await Monland.up();
  await fake.next("j1: what's the plan?", { what: "reply", text: "The plan is ready." });
  const page = await phone(k, false);
  await page.goto(k.url + "/");
  const out = Bun.spawnSync(["bun", path.resolve(import.meta.dir, "../../ops/cli.ts"), "serve", "login"], { env: k.env() }).stdout.toString();
  await page.getByRole("textbox", { name: "code" }).fill(/\b(\d{6})\b/.exec(out)?.[1] ?? "");
  await page.keyboard.press("Enter");

  await page.getByRole("link", { name: /^Monland(?!'s settings)/ }).click();
  await page.getByRole("textbox", { name: "Message Monland" }).fill("j1: what's the plan?");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("The plan is ready.").first().waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  await k.kill();
});

const SIGNING = ["body", "svg", "h1", "p", "input[name=code]", "button"];

// each thing on a sign-in page: how it looks, and where it is
async function signing(page: Page): Promise<Array<{ of: string; look: string[]; left: number; at: number[] }>> {
  await page.getByRole("button").waitFor();
  await page.locator("input[name=code]:focus").waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((a) => a.finished));
  });
  return await page.evaluate((all) => all.flatMap((of) => [...document.querySelectorAll(of)].slice(0, 1).map((el) => {
    const s = getComputedStyle(el);
    const { x, y, width, height } = el.getBoundingClientRect();
    const look = [s.color, s.backgroundColor, s.fontFamily, s.fontSize, s.fontWeight, s.lineHeight, s.letterSpacing, s.borderRadius, s.borderColor, s.boxShadow];
    return { of, look, left: x, at: [y, width, height] };
  })), SIGNING);
}

test.concurrent.each([["light", 390], ["light", 1440], ["dark", 390], ["dark", 1440]] as const)("the server's own sign-in pages look as the app's does, %s and %i px wide", async (colorScheme, width) => {
  const k = await Monland.up();
  const asked: unknown = await (await fetch(k.url + "/api/login", { method: "POST", body: JSON.stringify({ key: "k".repeat(40), what: "monland device on box" }) })).json();
  const [out, own] = [await phone(k, false), await phone(k, true)];
  await out.addInitScript(() => localStorage.setItem("monland.intro", "1"));
  for (const page of [out, own]) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 900 });
  }
  await out.goto(k.url + "/");
  const app = await signing(out);
  expect(app.map((x) => x.of)).toEqual(SIGNING);
  await out.goto(k.url + "/auth");
  expect(await signing(out)).toEqual(app);

  await own.goto(k.url + "/auth?t=" + text_of(get(asked, "ticket")));
  const looks = (all: Awaited<ReturnType<typeof signing>>) => all.map(({ of, look, left }) => ({ of, look, left }));
  expect(looks(await signing(own))).toEqual(looks(app));
  expect(await own.getByRole("heading").innerText()).toBe("Sign in monland device on box");
  await k.kill();
});

test.concurrent("the owner opens a submon from what runs, reads its result, and sends it on", async () => {
  const k = await Monland.up();
  await fake.next("j2: fix the typo", { what: "reply", text: "Fixed the typo in README.md." });
  await fake.next("j2: and the other one", { what: "reply", text: "Fixed the other one too." });
  const s = await k.work("submon", "typo", "j2: fix the typo", repo());
  await s.status("done");
  await until("its holder ended", () => s.holder() === null);
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);

  await page.getByRole("button", { name: "Monland", exact: true }).click();
  await page.getByRole("menuitem", { name: "Running" }).click();
  await page.getByRole("link", { name: /^typo/ }).click();
  await page.getByRole("heading", { name: "typo" }).waitFor();
  await page.getByText("Fixed the typo in README.md.", { exact: true }).last().waitFor();
  await page.getByRole("textbox", { name: "Message typo" }).fill("j2: and the other one");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Fixed the other one too.", { exact: true }).last().waitFor();
  await until("its second run done", async () => (await s.page()).runs.map((r) => r.status).join() === "done,done");
  await k.kill();
});

test.concurrent("a submon's report shows in its mon's chat as one folded line, which opens to the whole report", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": survey", { what: "reply", text: "## Heron survey\n\n" + t + " herons stay all winter." });
  await fake.next(t + " herons stay all winter.", { what: "reply", text: t + " noted" });
  await k.submons({ task: t + ": survey", name: "survey", memory: false });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByText(t + " noted").waitFor();

  const report = page.getByRole("button", { name: "Heron survey" });
  expect([await report.textContent(), await page.getByText(t + " herons stay all winter.").count()]).toEqual(["surveyDoneHeron survey", 0]);
  await report.tap();
  await page.getByText(t + " herons stay all winter.").waitFor();
  await k.kill();
});

test.concurrent("the owner sees in what runs a submon's task and model, and that it waits on a usage limit till its reset, and opens it", async () => {
  const k = await Monland.up();
  await fake.next("j3: tally the herons", { what: "error", kind: "usage-limit", reset: Date.now() + 3600e3 });
  const [s] = await k.submons({ task: "j3: tally the herons", name: "tally", model: "haiku-7.1", memory: false });
  await until("it waits on the limit", async () => (await s.page()).limited === "limit");
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/running");

  const row = page.getByRole("link", { name: /^tally/ });
  await row.getByText("j3: tally the herons").waitFor();
  await row.getByText(/^haiku-7\.1/).waitFor();
  await row.getByText(/^Usage limit · resets .*\d\d:\d\d$/).waitFor();
  await row.click();
  await page.getByRole("heading", { name: "tally" }).waitFor();
  await page.getByText(/^Hit a usage limit: it goes on by itself at .*\d\d:\d\d\.$/).waitFor();
  expect(await page.getByText(/^Its turn failed/).count()).toBe(0);
  await k.api("POST", "/api/submons/" + s.id + "/stop", {});
  await k.kill();
});

test.concurrent("the owner sees in what runs a lead's submon under it and what the lead waits on, and goes from the submon's page to the lead's", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ task: t + ": work", name: "jw", model: "haiku-7.1", memory: false }] }], ["schedule", { message: t + ": tick", cron: "0 0 1 1 *", zone: "UTC" }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [lead] = await k.submons({ task: t + ": lead", name: "jl", lead: true, memory: false });
  await until("the lead's run over, its submon at work", async () => (await lead.page()).status === "done" && waiting(t));
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/running");

  const rows = page.getByRole("link", { name: /^j[lw]/ });
  await rows.nth(1).waitFor();
  await rows.nth(0).getByText(/^Done · \S+ · 1 submon at work · timer /).waitFor();
  const [first, second] = await rows.evaluateAll((all) => all.map((r) => ({ said: r.textContent?.slice(0, 2), x: r.getBoundingClientRect().x })));
  expect([first.said, second.said]).toEqual(["jl", "jw"]);
  expect(second.x).toBeGreaterThan(first.x);
  await page.getByRole("button", { name: "Stop jl" }).click();
  await page.getByRole("alertdialog", { name: "Stop jl and its submons?" }).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  expect(waiting(t)).toBe(true);
  await page.getByRole("link", { name: /^jw/ }).click();
  await page.getByRole("heading", { name: "jw" }).waitFor();
  await page.getByRole("link", { name: "Lead jl" }).click();
  await page.getByRole("heading", { name: "jl" }).waitFor();
  const kin = page.getByRole("navigation", { name: "Its lead, submons and timers" });
  await kin.getByRole("link", { name: /^jw/ }).waitFor();
  await kin.getByText(/^Timer .*\d\d:\d\d, then again$/).waitFor();
  await page.getByRole("button", { name: "Stop jl" }).click();
  await page.getByRole("alertdialog", { name: "Stop jl and its submons?" }).getByRole("button", { name: "Stop" }).click();
  await until("its submon's command killed", () => !waiting(t));
  await k.kill();
});

async function lines_shown(el: Locator): Promise<string[]> {
  return el.evaluate((root) => {
    const lines: Array<{ y: number; chars: Array<[number, number, string]> }> = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t !== null; t = walk.nextNode()) {
      for (let i = 0; i < (t.textContent ?? "").length; i++) {
        const range = document.createRange();
        range.setStart(t, i);
        range.setEnd(t, i + 1);
        const box = range.getBoundingClientRect();
        const y = box.y + box.height / 2;
        const hit = document.elementFromPoint(box.x + box.width / 2, y);
        if (box.width === 0 || hit === null || t.parentElement?.contains(hit) !== true) {
          continue;
        }
        const line = lines.find((l) => Math.abs(l.y - y) < 6) ?? lines[lines.push({ y, chars: [] }) - 1];
        line.chars.push([box.x, box.right, t.textContent?.[i] ?? ""]);
      }
    }
    return lines.sort((a, b) => a.y - b.y).map((l) => l.chars.sort((a, b) => a[0] - b[0]).map((c, k, all) => (k > 0 && c[0] - all[k - 1][1] > 2 ? " " : "") + c[2]).join("").replace(/\s+/g, " ").trim());
  });
}

test.concurrent("on a phone a line of parts apart by dots wraps between parts, no line starting or ending on a dot", async () => {
  const k = await Monland.up();
  await Bun.write(path.join(k.dir, "pins.json"), JSON.stringify([{ id: 1, text: "Answer in Portuguese.", from: null, until: "2026-12-31", for: null, made: "2026-11-01", used: "2026-11-02" }]));
  const page = await phone(k, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(k.url + "/m/" + k.mon + "/memory");

  const meta = page.getByText("Shared · until 2026-12-31 · used 2026-11-02");
  expect(await lines_shown(meta)).toEqual(["Shared · until 2026-12-31", "used 2026-11-02"]);
  await k.kill();
});

test.concurrent("the owner's settings page open on a mon shows what the mon changes of its own settings, keeping what the owner is typing", async () => {
  const k = await Monland.up();
  const t = tag();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/edit");
  await page.getByText("Prompt history").waitFor();
  await page.getByRole("textbox", { name: "About" }).fill("Typed by the owner.");
  await fake.next(t + ": rename", { what: "tool", calls: [["settings", { action: "set", name: "Nova", about: "Watches the herons.", prompt: "You are Nova. Answer in haiku." }]] });
  await k.tell(t + ": rename");

  await until("the name shown", async () => await page.getByRole("textbox", { name: "Name" }).inputValue() === "Nova");
  expect(await page.getByRole("textbox", { name: "System prompt" }).inputValue()).toBe("You are Nova. Answer in haiku.");
  expect(await page.getByRole("textbox", { name: "About" }).inputValue()).toBe("Typed by the owner.");
  await k.kill();
});

test.concurrent("the owner sees on the memory page who each pin holds for, and shows only one mon's", async () => {
  const k = await Monland.up();
  const pin = (id: number, text: string, mons: string[] | null) => ({ id, text, from: null, until: null, for: mons, made: "2026-11-01", used: "2026-11-02" });
  await Bun.write(path.join(k.dir, "pins.json"), JSON.stringify([pin(1, "Answer in Portuguese.", null), pin(2, "Track the heron count.", [k.mon])]));
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/memory");

  await page.getByText("Shared · lasting · used 2026-11-02").waitFor();
  await page.getByText("Monland · lasting · used 2026-11-02").waitFor();
  await page.getByRole("group", { name: "Show the pins of" }).getByRole("button", { name: "Monland" }).click();
  await page.getByText("Answer in Portuguese.").waitFor({ state: "detached" });
  expect(await page.getByText("Track the heron count.").isVisible()).toBe(true);
  await page.getByRole("button", { name: "Unpin" }).click();
  await page.getByRole("alertdialog", { name: "Unpin this?" }).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  expect(await page.getByText("Track the heron count.").isVisible()).toBe(true);
  await page.getByRole("button", { name: "Unpin" }).click();
  await page.getByRole("alertdialog", { name: "Unpin this?" }).getByRole("button", { name: "Unpin" }).click();
  await page.getByText("Track the heron count.").waitFor({ state: "detached" });

  await page.goto(k.url + "/m/" + k.mon + "/tree");
  const current = page.getByRole("tab").and(page.locator('[aria-current="page"]'));
  await until("the tree's tab the only current one", async () => (await current.allTextContents()).join() === "Tree");
  await page.getByRole("tab", { name: "View" }).click();
  await until("the view's tab the only current one", async () => (await current.allTextContents()).join() === "View");
  await k.kill();
});

test.concurrent("a notification that opens a place not in the app says so, with a way to the list", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/");
  await page.getByRole("heading", { name: "Mons" }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { go: "/nowhere" } })));

  await page.getByRole("heading", { name: "Not found" }).waitFor();
  await page.getByRole("button", { name: "Back to your mons" }).tap();
  await page.getByRole("heading", { name: "Mons" }).waitFor();
  await k.kill();
});

test.concurrent("the owner cancels a timer only after saying yes to it", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["schedule", { message: "Water the plants.", cron: "0 0 1 1 *", zone: "UTC" }]] });
  await k.tell(t + ": plan");
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/running");

  await page.getByText("Water the plants.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Cancel the timer" }).tap();
  await page.getByRole("alertdialog", { name: "Cancel this timer?" }).getByRole("button", { name: "Keep it" }).tap();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  expect(await page.getByText("Water the plants.", { exact: true }).isVisible()).toBe(true);
  await page.getByRole("button", { name: "Cancel the timer" }).tap();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel the timer" }).tap();
  await page.getByText("Nothing runs right now.").waitFor();
  await k.kill();
});

test.concurrent("the owner opens a mon's todo list from its menu, ticks what it works on, adds and edits items, and the list stays after a reload", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Rotate the keys", state: "doing" }, { text: "Tell the team", topic: "ops" }, { text: "Write the notes" }] }]] });
  await k.tell(t + ": plan");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);

  await page.getByRole("button", { name: "Monland", exact: true }).click();
  await page.getByRole("menuitem", { name: "Todo 3 open" }).click();
  await page.getByRole("button", { name: "All", exact: true, pressed: true }).waitFor();
  await page.getByRole("group", { name: "ops" }).getByRole("checkbox", { name: "Open: Tell the team" }).waitFor();
  await page.getByRole("checkbox", { name: "Doing: Rotate the keys" }).click();
  await page.getByRole("checkbox", { name: "Done: Rotate the keys" }).waitFor();
  await page.getByRole("textbox", { name: "Add an item" }).fill("Book the room");
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "Open: Book the room" }).waitFor();
  await page.getByText("Write the notes", { exact: true }).click();
  await page.getByRole("textbox", { name: "The item" }).fill("Forget this");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog", { name: "Edit the item" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Edit: Write the notes" }).press("Enter");
  await page.getByRole("textbox", { name: "The item" }).fill("Write the release notes");
  await page.getByRole("textbox", { name: "Its topic" }).fill("ops");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("group", { name: "ops" }).getByRole("checkbox", { name: "Open: Write the release notes" }).waitFor();

  await page.reload();
  const all = page.getByRole("checkbox");
  await all.first().waitFor();
  const names = () => all.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(await names()).toEqual(["Open: Book the room", "Open: Tell the team", "Open: Write the release notes"]);
  await page.getByRole("button", { name: /^Done/ }).click();
  await until("the done one shown", async () => (await all.count()) === 4);
  expect((await names()).at(-1)).toBe("Done: Rotate the keys");
  await k.kill();
});

test.concurrent("on a phone the owner taps how many items wait on them at the top of a mon's chat, answers each in a list of those alone, and goes back to the chat", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Approve the release", state: "waiting" }, { text: "Pick a name", state: "waiting" }, { text: "Write the notes" }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);

  const rows = page.getByRole("checkbox");
  const names = () => rows.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const both = ["Waiting: Approve the release", "Waiting: Pick a name"];
  await page.getByRole("link", { name: "2 waiting on you" }).tap();
  await page.getByRole("heading", { name: "Todo" }).waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo");
  await page.getByRole("button", { name: "Needs you 2", pressed: true }).waitFor();
  await rows.first().waitFor();
  expect(await names()).toEqual(both);
  await page.getByRole("button", { name: "All", exact: true }).tap();
  await page.getByRole("checkbox", { name: "Open: Write the notes" }).waitFor();
  await page.getByRole("button", { name: "Needs you 2", pressed: false }).tap();
  await page.reload();
  await page.getByRole("button", { name: "Needs you 2", pressed: true }).waitFor();
  await rows.first().waitFor();
  expect(await names()).toEqual(both);

  await page.getByRole("button", { name: "Back to the chat" }).tap();
  await page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  await page.goForward();
  await page.getByRole("checkbox", { name: both[0] }).tap();
  await page.getByRole("button", { name: "Needs you 1", pressed: true }).waitFor();
  expect(await names()).toEqual([both[1]]);
  await page.getByRole("checkbox", { name: both[1] }).tap();
  await page.getByText("Nothing waits on you.").waitFor();
  await page.getByRole("button", { name: "All", exact: true }).tap();
  await page.getByRole("checkbox", { name: "Open: Write the notes" }).waitFor();
  await page.getByRole("button", { name: "Back to the chat" }).tap();
  await page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  await k.kill();
});

test.concurrent("beside the chat on a wide screen the todo list shows what waits on the owner alone, still after a reload and once an item is added to the chat", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Approve the release", state: "waiting" }, { text: "Write the notes" }] });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon);
  const panel = page.getByRole("complementary", { name: "The mon" });
  const names = () => panel.getByRole("checkbox").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));

  await panel.getByRole("button", { name: "All", pressed: true }).waitFor();
  await panel.getByRole("checkbox", { name: "Open: Write the notes" }).waitFor();
  await panel.getByRole("button", { name: "Needs you 1" }).click();
  await panel.getByRole("checkbox", { name: "Open: Write the notes" }).waitFor({ state: "detached" });
  expect(await names()).toEqual(["Waiting: Approve the release"]);
  await panel.getByRole("button", { name: "Add to chat" }).click();
  await page.getByRole("button", { name: "Remove todo 1" }).waitFor();
  expect(await names()).toEqual(["Waiting: Approve the release"]);
  await page.reload();
  await panel.getByRole("checkbox").first().waitFor();
  expect(await names()).toEqual(["Waiting: Approve the release"]);
  await k.kill();
});

test.concurrent("with only what waits on the owner shown, a double click ticks one item, not the one that takes its place, and an item being edited stays open with its typing as it stops waiting", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  await k.api("POST", url, { action: "add", items: ["Pay the invoice", "Delete the old backups", "Pick a name"].map((text) => ({ text, state: "waiting" })) });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon + "/todo?needs=1");
  const first = page.getByRole("checkbox", { name: "Waiting: Pay the invoice" });
  await first.click({ trial: true });
  const { x, y, width, height } = await first.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.click(x + width / 2, y + height / 2);
  await first.waitFor({ state: "detached" });
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.getByRole("button", { name: "Needs you 2" }).waitFor();
  await page.getByRole("checkbox", { name: "Waiting: Delete the old backups" }).click();
  await page.getByRole("button", { name: "Needs you 1" }).waitFor();

  await page.getByText("Pick a name").click();
  const item = page.getByRole("dialog").getByRole("textbox", { name: "Item" });
  await item.fill("Pick a short name");
  await k.api("POST", url, { action: "update", items: [{ id: 3, state: "open" }] });
  await page.getByText("Nothing waits on you.").waitFor();
  expect(await item.inputValue()).toBe("Pick a short name");
  await k.kill();
});

async function linked(width: number) {
  const k = await Monland.up();
  const t = tag();
  const heron = String(get(get((await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." })).json, "mon"), "id"));
  const add = (mon: string, items: object[]) => k.api("POST", "/api/mons/" + mon + "/todo", { action: "add", items });
  await add(k.mon, [...Array.from({ length: 30 }, (_, n) => ({ text: "Chapter " + (n + 1) })), { text: "The old cover", state: "done" }, { text: "Sign in", spec: { lines: ["It is free."] } }]);
  await add(heron, Array.from({ length: 30 }, (_, n) => ({ text: "Nest " + (n + 1) })));
  const links = { chapter: [k.mon, 25], cover: [k.mon, 31], spec: [k.mon, 32], gone: [k.mon, 99], nest: [heron, 25] };
  await fake.next(t + ": links", { what: "reply", text: Object.entries(links).map(([name, [mon, id]]) => "[the " + name + "](/m/" + mon + "/todo#" + id + ")").join(" and ") });
  await k.tell(t + ": links");
  const page = await phone(k, true);
  await page.setViewportSize({ width, height: 844 });
  await page.goto(k.url + "/m/" + k.mon);
  const link = (name: keyof typeof links) => page.getByRole("link", { name: "the " + name, exact: true });
  await link("spec").waitFor();
  const at = () => page.evaluate(() => location.pathname + location.hash);
  const row = (text: string) => page.locator("[data-slot=item]").filter({ has: page.getByText(text, { exact: true }) });
  const lit = (text: string) => row(text).evaluate((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)");
  const meant = async (text: string, other: string) => {
    await until(text + " lit", () => lit(text));
    expect(await lit(other)).toBe(false);
    const box = await row(text).boundingBox() ?? { y: -1, height: 0 };
    expect(box.y).toBeGreaterThan(0);
    expect(box.y + box.height).toBeLessThan(844);
    await until(text + " plain again", async () => !await lit(text));
  };
  const chat_again = async () => {
    await page.goBack();
    await link("spec").waitFor();
    expect(await at()).toBe("/m/" + k.mon);
  };
  return { k, heron, page, link, at, row, meant, chat_again };
}

const middle = async (what: Locator) => {
  await what.click({ trial: true });
  const { x, y, width, height } = await what.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
  return { x: x + width / 2, y: y + height / 2 };
};

for (const width of [390, 1440]) {
  test.concurrent("a link to an item with a spec opens the item's page, where a second quick press approves nothing, and back from it is the chat, at " + width + " px", async () => {
    const { k, page, link, at, chat_again } = await linked(width);
    const approve = page.getByRole("button", { name: "Approve" });
    await link("spec").click();
    const spot = await middle(approve);
    expect(await at()).toBe("/m/" + k.mon + "/todo/32");
    await chat_again();
    const twice = await click_after(page, spot, 250, "click");
    await link("spec").click();
    await twice();
    await approve.click({ trial: true });
    expect(await said(k, "I approve the spec")).toBe(0);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await link("spec").waitFor();
    expect(await at()).toBe("/m/" + k.mon);

    await page.goto(k.url + "/m/" + k.mon + "/todo#32");
    await approve.click();
    await until("the mon told", async () => await said(k, "I approve the spec, go ahead: [Todo 32: Sign in](/m/" + k.mon + "/todo#32)") === 1);
    await k.kill();
  });

  test.concurrent("a link to any other item opens the list with that item in sight and lit for a moment, each time it is pressed, also one folded as done or of another mon, at " + width + " px", async () => {
    const { k, heron, page, link, at, row, meant, chat_again } = await linked(width);
    await link("chapter").click();
    await meant("Chapter 25", "Chapter 24");
    expect(await at()).toBe("/m/" + k.mon + "/todo#25");
    const spot = await middle(row("Chapter 25").getByRole("checkbox"));
    await chat_again();
    const twice = await click_after(page, spot, 250, "click");
    await link("chapter").click();
    await twice();
    await meant("Chapter 25", "Chapter 24");
    expect(await page.getByRole("checkbox", { name: /^Done: / }).count()).toBe(0);
    await chat_again();
    await link("cover").click();
    await meant("The old cover", "Chapter 30");
    await chat_again();
    await link("nest").click();
    await meant("Nest 25", "Nest 24");
    expect(await at()).toBe("/m/" + heron + "/todo#25");
    await chat_again();
    await k.api("POST", "/api/mons/" + heron + "/todo", { action: "update", items: [{ id: 25, spec: { lines: ["It is dry."] } }] });
    await link("nest").click();
    await page.getByRole("button", { name: "Approve" }).waitFor();
    expect(await at()).toBe("/m/" + heron + "/todo/25");
    await k.kill();
  });

  test.concurrent("in a list opened by a link to an item, two items ticked one right after the other are both done, and no other, at " + width + " px", async () => {
    const k = await Monland.up();
    const url = "/api/mons/" + k.mon + "/todo";
    await k.api("POST", url, { action: "add", items: ["Pay the invoice", "Pick a name", "Approve the release"].map((text) => ({ text, state: "waiting" })) });
    const page = await phone(k, true);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(k.url + "/m/" + k.mon + "/todo#1");
    const spots = [await middle(page.getByRole("checkbox", { name: "Waiting: Pay the invoice" })), await middle(page.getByRole("checkbox", { name: "Waiting: Pick a name" }))];
    for (const { x, y } of spots) {
      await (width < 1000 ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await Bun.sleep(300);
    }
    await until("both ticked", async () => (get((await k.api("POST", url, { action: "show" })).json, "todo") as Array<{ state: string }>).map((i) => i.state).join() === "done,done,waiting", 5000);
    await k.kill();
  });

  test.concurrent("the address of an item in the list does what a link to it does, typed, reloaded or pressed on the list itself, with less motion too, and one of an item that is gone opens the list at its top, at " + width + " px", async () => {
    const { k, page, link, row, meant } = await linked(width);
    await link("gone").click();
    await row("Chapter 1").waitFor();
    expect(await page.locator(".page .scroll").evaluate((el) => el.scrollTop)).toBe(0);
    await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 30, text: "Like [the first](/m/" + k.mon + "/todo#1)" }] });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(k.url + "/m/" + k.mon + "/todo#25");
    await meant("Chapter 25", "Chapter 24");
    await page.reload();
    await meant("Chapter 25", "Chapter 24");
    for (let n = 0; n < 2; n++) {
      await page.getByRole("link", { name: "the first" }).click();
      await meant("Chapter 1", "Chapter 2");
    }
    await k.kill();
  });
}

for (const width of [390, 1440]) {
  test.concurrent("back from an item's page to a list a link opened is that list at its top, taking presses at once, also when the linked item got a spec meanwhile and its page was loaded again, and back within the list is the linked item in it, at " + width + " px", async () => {
    const { k, page, link, at, row, meant } = await linked(width);
    const back = async () => {
      await page.getByRole("button", { name: "Approve" }).waitFor();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await row("Chapter 1").waitFor({ timeout: 3000 });
      expect(await row("Chapter 1").evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("auto");
      expect(await page.locator(".page .scroll").evaluate((el) => el.scrollTop)).toBe(0);
      expect(await at()).toBe("/m/" + k.mon + "/todo#25");
    };
    await link("chapter").click();
    await meant("Chapter 25", "Chapter 24");
    await row("Sign in").getByRole("link", { name: "Read and approve" }).click();
    await back();
    await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 25, spec: { lines: ["It is dry."] } }] });
    await row("Chapter 25").getByRole("link", { name: "Read and approve" }).click();
    await page.getByRole("button", { name: "Approve" }).waitFor();
    await page.reload();
    await back();
    await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 30, text: "Like [the first](/m/" + k.mon + "/todo#1)" }] });
    await page.getByRole("link", { name: "the first" }).click();
    await meant("Chapter 1", "Chapter 2");
    await page.goBack();
    await meant("Chapter 25", "Chapter 24");
    expect(await at()).toBe("/m/" + k.mon + "/todo#25");
    await k.kill();
  });

  for (const [how, id, act] of [
    ["edits an item", 25, "edit"],
    ["edits an item, the linked one not in the browser's list yet,", 33, "edit"],
    ["types a new item, by keyboard alone,", 25, "add"],
  ] as const) {
    test.concurrent("in a list a link opened the page stays, with what was typed, as the server's list comes with a spec on the linked item, once the owner " + how + " at " + width + " px", async () => {
      const { k, page, row } = await linked(width);
      const list = "/m/" + k.mon + "/todo";
      await page.goto(k.url + list);
      await row("Chapter 1").waitFor();
      await page.goto("about:blank");
      const spec = { lines: ["It is dry."] };
      await k.api("POST", "/api/mons/" + k.mon + "/todo", id === 33 ? { action: "add", items: [{ text: "Chapter 33", spec }] } : { action: "update", items: [{ id, spec }] });
      const come = Promise.withResolvers<undefined>();
      await page.routeWebSocket(/\/ws/, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((msg) => void come.promise.then(() => ws.send(msg)));
      });
      await page.goto(k.url + list + "#" + id);
      await row("Chapter 24").waitFor();
      const field = page.getByRole("textbox", { name: act === "edit" ? "The item" : "Add an item" });
      if (act === "edit") {
        await row("Chapter 24").getByText("Chapter 24", { exact: true }).click();
        await field.fill("In new words");
      } else {
        await until("the field reached", async () => {
          await page.keyboard.press("Tab");
          return field.evaluate((el) => el === document.activeElement);
        });
        await page.keyboard.type("In new words");
      }
      come.resolve(undefined);
      await row("Chapter " + id).getByText("Spec, 1 line", { exact: true }).waitFor({ state: "attached", timeout: 5000 });
      expect(await field.inputValue()).toBe("In new words");
      await k.kill();
    });
  }

  test.concurrent("in a list a link opened the page stays as the owner looks at what needs them, though the server's list, with a spec on the linked item, is drawn right after the press, at " + width + " px", async () => {
    const { k, page, row } = await linked(width);
    const list = "/m/" + k.mon + "/todo";
    await page.goto(k.url + list);
    await row("Chapter 1").waitFor();
    await page.goto("about:blank");
    await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 25, spec: { lines: ["It is dry."] } }] });
    const { heard, drawn_with } = await server_held(page);
    await page.goto(k.url + list + "#25");
    await row("Chapter 24").waitFor();
    await heard("It is dry.");
    await drawn_with(page.getByRole("button", { name: /^Needs you/ }));
    await page.getByRole("button", { name: /^Needs you ?2/ }).waitFor();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await row("Chapter 25").getByText("Spec, 1 line", { exact: true }).waitFor();
    await k.kill();
  });

  test.concurrent("from what needs the owner, a link to an item that waits too, and back to it, show it in the whole list, at " + width + " px", async () => {
    const { k, page, row, meant } = await linked(width);
    const list = "/m/" + k.mon + "/todo";
    await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 3, text: "Like [the 25th](" + list + "#25)", state: "waiting" }, { id: 25, state: "waiting" }, { id: 26, text: "Like [the first](" + list + "#1)" }] });
    const needs = page.getByRole("button", { name: /^Needs you/ });
    await page.goto(k.url + list);
    await needs.click();
    await row("Chapter 1").waitFor({ state: "detached" });
    await page.getByRole("link", { name: "the 25th" }).click();
    await meant("Chapter 25", "Chapter 24");
    await page.getByRole("link", { name: "the first" }).click();
    await meant("Chapter 1", "Chapter 2");
    await needs.click();
    await row("Chapter 1").waitFor({ state: "detached" });
    await page.goBack();
    await meant("Chapter 25", "Chapter 24");
    await k.kill();
  });
}

test.concurrent("the address of a todo item leads to it before the server's own list has come, while the app still waits for it", async () => {
  const { k, page, row } = await linked(390);
  await page.routeWebSocket(/\/ws/, () => undefined);
  const first = (there: () => boolean | Promise<boolean>) => until("there, or the server given up on", async () => await there() ? "there" : await page.locator(".offline").count() > 0 && "given up");
  await page.goto(k.url + "/m/" + k.mon + "/todo#25");
  expect(await first(() => row("Chapter 25").evaluate((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)"))).toBe("there");
  await page.goto(k.url + "/m/" + k.mon + "/todo#32");
  expect(await first(() => new URL(page.url()).pathname === "/m/" + k.mon + "/todo/32")).toBe("there");
  await k.kill();
});

test.concurrent("on a phone the owner opens a spec that waits on them, approves it, reads what its check found, says yes to a changed line and finds the older wording, and the mon is told each yes", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  const change = (item: object) => k.api("POST", url, { action: "update", items: [{ id: 1, ...item }] });
  await k.api("POST", url, { action: "add", items: [{ text: "Sign in on the phone", state: "doing", spec: { lines: ["Open fills the screen.", "Text goes only into the field tapped, never another.", "Close closes it."], not: "speed" } }, { text: "Write the notes" }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/waiting");
  const card = page.getByRole("article", { name: "Sign in on the phone" });
  await card.getByText("Spec, 3 lines").waitFor();
  expect(await card.getByRole("button", { name: "Done" }).count()).toBe(0);
  await card.getByRole("link", { name: "Read and approve" }).tap();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo/1");
  await page.getByText("3 lines", { exact: true }).waitFor();
  await page.getByText("Not part of it: speed").waitFor();
  await page.getByRole("button", { name: "Approve" }).tap();
  await page.getByText("Not checked yet.").waitFor();
  await page.getByText("0 of 3").waitFor();
  expect(await page.getByRole("button", { name: "Approve" }).count()).toBe(0);
  await until("the mon told", async () => await said(k, "I approve the spec, go ahead: [Todo 1: Sign in on the phone]") === 1);

  await change({ results: [{ line: 1, result: "done", proof: "It did." }, { line: 2, result: "different", proof: "Letters went to another field." }, { line: 3, result: "missing", proof: "It stayed open." }], asks: [{ line: 2, text: "Text goes only into the field tapped or the page moved to.", why: "Codes move by themselves." }] });
  await page.getByText("1 missing, 1 different. Checked").waitFor();
  await page.getByRole("button", { name: "Line 3: Missing", expanded: true }).waitFor();
  expect(await page.getByText("It did.").count()).toBe(0);
  await page.getByRole("button", { name: "Line 1: Done", expanded: false }).tap();
  await page.getByText("It did.").waitFor();
  const asked = page.getByRole("group", { name: "Monland asks to change line 2" });
  expect(await asked.locator("ins").allTextContents()).toEqual(["or the page moved to"]);
  expect(await asked.locator("del").allTextContents()).toEqual([", never another"]);
  await asked.getByRole("button", { name: "Read it" }).tap();
  await asked.getByRole("button", { name: "Yes, change it" }).tap();
  await asked.waitFor({ state: "detached" });
  await page.getByText("Text goes only into the field tapped or the page moved to.").waitFor();
  await until("the mon told", async () => await said(k, "Yes, change line 2 of") === 1);
  await page.getByRole("button", { name: /^Version 1/ }).tap();
  const older = page.getByRole("dialog", { name: "Version 1" });
  await older.getByText("What changed: line 2").waitFor();
  expect(await older.getByRole("listitem").allTextContents()).toEqual(["1Open fills the screen.", "2Text goes only into the field tapped, never another.", "3Close closes it."]);
  await older.getByRole("button", { name: "Close" }).tap();

  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByText("Spec, 1 of 3 done").waitFor();
  await page.getByText("Write the notes", { exact: true }).tap();
  await page.getByRole("dialog", { name: "Edit the item" }).waitFor();
  await k.kill();
});

for (const width of [390, 1440]) {
  test.concurrent("a mon's todo list and the waiting page say what of an item's spec waits for the owner's yes, with a button that opens that item, and of any other spec only how much is done, at " + width + " px", async () => {
    const k = await Monland.up();
    const url = "/api/mons/" + k.mon + "/todo";
    const names = ["Herb bed", "Ferry trip", "Bird table", "Old shed"];
    await k.api("POST", url, { action: "add", items: names.map((text) => ({ text, spec: { lines: ["It is small.", "It is cheap."] } })) });
    const items = get((await k.api("POST", url, { action: "show" })).json, "todo") as Array<{ id: number; spec: { id: string } }>;
    for (const { id, spec } of items.slice(1, 3)) {
      await k.api("POST", url + "/answer", { item: id, id: spec.id, yes: true });
    }
    const results = [{ line: 1, result: "done", proof: "Measured." }];
    await k.api("POST", url, { action: "update", items: [{ id: 2, results, asks: [{ line: 2, text: "It is free.", why: "A gift." }] }, { id: 3, results }, { id: 4, state: "done" }] });
    const page = await phone(k, true);
    await page.setViewportSize({ width, height: 844 });
    const list = k.url + "/m/" + k.mon + (width < 1000 ? "/todo" : "");
    const row = (text: string) => page.locator("[data-slot=item]").filter({ has: page.getByRole("checkbox", { name: text }) });
    const card = (name: string) => page.getByRole("article", { name });
    const opens = async (at: string, where: (name: string) => Locator, name: string, says: string, button: string) => {
      await page.goto(at);
      await where(name).getByText(says, { exact: true }).waitFor();
      await where(name).getByRole("link", { name: button, exact: true }).click();
      await page.getByRole("heading", { name, exact: true }).waitFor();
      expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo/" + (names.indexOf(name) + 1));
    };
    for (const [at, where] of [[list, row], [k.url + "/waiting", card]] as const) {
      await opens(at, where, "Herb bed", "Spec, 2 lines", "Read and approve");
      await opens(at, where, "Ferry trip", "Spec, 1 change asked", "Read and answer");
    }
    await k.api("POST", url, { action: "update", items: [{ id: 3, state: "waiting" }] });
    await page.goto(k.url + "/waiting");
    await card("Bird table").getByText("Spec, 1 of 2 done", { exact: true }).waitFor();
    await card("Bird table").getByRole("button", { name: "Done" }).waitFor();
    await page.goto(list);
    await row("Bird table").getByText("Spec, 1 of 2 done", { exact: true }).waitFor();
    await page.getByRole("button", { name: /^Done/ }).click();
    await row("Old shed").getByText("Spec, 2 lines", { exact: true }).waitFor();
    expect(await page.getByRole("link", { name: /^Read and / }).count()).toBe(2);
    await k.kill();
  });
}

test.concurrent("a spec written anew while the owner reads it, or taken off and put back, is approved only once they read it again, one of a done item not at all", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  const change = (item: object) => k.api("POST", url, { action: "update", items: [{ id: 1, ...item }] });
  await k.api("POST", url, { action: "add", items: [{ text: "Sign in", spec: { lines: ["It is free."] } }] });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByRole("button", { name: "Approve" }).waitFor();
  await change({ spec: { lines: ["It costs 5 euro."] } });
  await page.getByText("The spec changed while you had it open.").waitFor();
  expect(await page.getByRole("button", { name: "Approve" }).count()).toBe(0);
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.getByRole("button", { name: "Ask for a change" }).click();
  await page.getByRole("button", { name: "Remove todo 1" }).waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  await page.goBack();
  await page.getByRole("button", { name: "Approve" }).waitFor();
  await change({ spec: null });
  await page.getByRole("button", { name: "Approve" }).waitFor({ state: "detached" });
  await change({ spec: { lines: ["It costs 9 euro."] } });
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.getByRole("checkbox", { name: "Waiting: Sign in" }).click();
  await page.getByText("Not approved.").waitFor();
  expect(await page.getByRole("button", { name: "Approve" }).count()).toBe(0);
  await page.getByRole("checkbox", { name: "Done: Sign in" }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByText("Not checked yet.").waitFor();
  await k.kill();
});

test.concurrent("a spec's line shows every character it holds", async () => {
  const k = await Monland.up();
  const line = 'It never deletes a file.[](https://x.example "Except on Fridays.") &#8238;01&#8236;';
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Sign in", spec: { lines: [line] } }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByText(line, { exact: true }).waitFor();
  await k.kill();
});

test.concurrent("with the server away the app still opens a mon's todo list and an item's page, as they were last seen", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Sign in", spec: { lines: ["It is free."] } }] });
  const page = await phone(k, true);
  const list = k.url + "/m/" + k.mon + "/todo";
  await page.goto(list + "/1");
  await page.getByText("It is free.").waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.reload();
  await page.getByText("It is free.").waitFor();
  await until("the page's copy kept", () => page.evaluate(() => Object.keys(localStorage).some((key) => localStorage.getItem(key)?.includes("It is free.") === true)));
  await k.crash();
  await page.goto(list);
  await page.getByText("Sign in").waitFor();
  await page.goto(list + "/1");
  await page.getByText("It is free.").waitFor();
  await k.kill();
});

async function drawn(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function sleeps(button: Locator, move: () => Promise<unknown>): Promise<boolean> {
  await button.click({ trial: true });
  await button.evaluate((el) => {
    delete el.dataset.slept;
    new MutationObserver(() => el.hasAttribute("data-disabled") && (el.dataset.slept = "")).observe(el, { attributeFilter: ["data-disabled"] });
  });
  await move();
  return await button.evaluate(async (el) => {
    const end = Date.now() + 1000;
    for (let frames = 0; (frames < 5 || Date.now() < end) && !("slept" in el.dataset); frames++) {
      await new Promise(requestAnimationFrame);
    }
    return "slept" in el.dataset;
  });
}

test.concurrent("the buttons under a change to a line take no press as something else on the page moves them, then do again, and stay awake as what is under them grows", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  const kept = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=late.svg", { method: "POST", headers: { cookie: k.cookie }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>' });
  const picture = String(get(await kept.json(), "url"));
  const note = "![drawing](" + picture + ")\n\n" + "A long note. ".repeat(40);
  await k.api("POST", url, { action: "add", items: [{ text: "Sign in", note, spec: { lines: ["It is free.", "It is fast."] } }] });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByText("Not checked yet.").waitFor();
  await k.api("POST", url, { action: "update", items: [{ id: 1, results: [{ line: 2, result: "done", proof: "It took 1 s." }], asks: [{ line: 1, text: "It costs nothing.", why: "Clearer." }] }] });
  await page.getByRole("button", { name: "Monland asks to change line 1" }).waitFor();
  const held = Promise.withResolvers<undefined>();
  await page.route("**" + picture, (route) => held.promise.then(() => route.continue()));
  await page.reload({ waitUntil: "commit" });
  const yes = page.getByRole("button", { name: "Yes, change it" });
  const at = () => yes.evaluate((el) => [el.getBoundingClientRect().left, el.getBoundingClientRect().top].join());
  const moved = async (move: () => unknown) => {
    const from = await at();
    await move();
    await until("the buttons moved", async () => await at() !== from);
  };

  expect(await sleeps(yes, () => moved(() => held.resolve(undefined)))).toBe(true);
  expect(await sleeps(yes, () => moved(() => page.setViewportSize({ width: 1340, height: 900 })))).toBe(true);
  expect(await sleeps(yes, () => moved(() => yes.evaluate((el) => {
    const parts = el.closest(".scroll")?.firstElementChild?.children;
    const [text, last] = [parts?.item(1), parts?.item(parts.length - 1)];
    text instanceof HTMLElement && (text.style.paddingTop = "80px");
    last instanceof HTMLElement && (last.style.marginTop = "-80px");
  })))).toBe(true);
  expect(await sleeps(yes, async () => {
    await page.getByRole("button", { name: "Line 2: Done" }).click();
    await page.getByText("It took 1 s.").waitFor();
  })).toBe(false);
  await page.mouse.move(700, 500);
  expect(await sleeps(yes, () => moved(() => page.mouse.wheel(0, 60)))).toBe(false);
  expect(await sleeps(yes, () => moved(() => k.api("POST", url, { action: "update", items: [{ id: 1, note: null }] })))).toBe(true);
  await yes.click();
  await page.getByText("It costs nothing.", { exact: true }).waitFor();
  await k.kill();
});

// an item with 16 lines approved and a change asked to the first two, on a page
// of this width whose yeses go nowhere: sent counts them
async function two_asked(width: number, note = "") {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  await k.api("POST", url, { action: "add", items: [{ text: "Sign in", ...(note === "" ? {} : { note }), spec: { lines: Array.from({ length: 16 }, (_, n) => "It has part " + n + ".") } }] });
  const page = await phone(k, true);
  await page.setViewportSize({ width, height: 844 });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByText("Not checked yet.").waitFor();
  await k.api("POST", url, { action: "update", items: [{ id: 1, asks: [1, 2].map((line) => ({ line, text: "It costs " + line + " euro.", why: "Clearer." })) }] });
  await page.getByRole("button", { name: "Monland asks for 2 changes" }).waitFor();
  await page.reload();
  let sent = 0;
  await page.route("**/todo/answer", (route) => {
    sent += 1;
    return route.abort();
  });
  const yes = page.getByRole("button", { name: "Yes, change it" });
  const at = async (what: Locator) => {
    const box = await what.boundingBox();
    return box === null ? { x: 0, y: 0 } : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const press = (x: number, y: number) => (width < 1000 ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const scroll = (by: number) => page.locator(".page .scroll").evaluate((el, d) => el.scrollBy(0, d), by);
  return { k, page, yes, at, press, scroll, sent: () => sent };
}

for (const width of [390, 1440]) {
  test.concurrent("a second press on the notice that goes to a change to a line gives it no yes, at " + width + " px", async () => {
    const { k, page, yes, at, press, scroll, sent } = await two_asked(width, "A long note. ".repeat(width < 1000 ? 40 : 150));
    const first = yes.first();
    const notice = page.getByRole("button", { name: "Monland asks for 2 changes" });
    await notice.click();
    const goal = await at(first);
    await first.click({ trial: true });
    await scroll(-1000);
    await scroll((await at(notice)).y - goal.y);
    expect((await at(notice)).y).toBeCloseTo(goal.y, 0);
    const clicked = await click_after(page, goal, 200, "click");
    await press(goal.x, goal.y);
    await clicked();
    expect((await at(first)).y).toBeCloseTo(goal.y, 0);
    await first.click({ trial: true });
    expect(sent()).toBe(0);
    await first.click();
    await until("a yes that counts", () => sent() === 1);
    await k.kill();
  });

  test.concurrent("a second press on the X of a message over a change's yes, or one as the message goes by itself, gives no yes, at " + width + " px", async () => {
    const { k, page, yes, at, press, scroll, sent } = await two_asked(width, "A long note. ".repeat(width < 1000 ? 40 : 150));
    const [first, second] = [yes.first(), yes.nth(1)];
    const message = page.getByText("Can't reach the server.");
    const under_x = async () => {
      await second.click();
      // a message stays for as long as the pointer is on it
      await page.mouse.move(0, 0);
      await until("the message in its place", () => page.locator("[data-slot=toast]").evaluate((el) => el.getAnimations().length === 0));
      const x = await at(page.locator("[data-slot=toast-close]"));
      await scroll((await at(first)).y - x.y);
      return x;
    };
    const x = await under_x();
    const twice = await click_after(page, x, 250, "click");
    await press(x.x, x.y);
    await twice();
    await message.waitFor({ state: "detached" });
    await first.click({ trial: true });
    expect(sent()).toBe(1);

    const then = await under_x();
    await (await click_after(page, then, 200, "gone"))();
    await first.click({ trial: true });
    expect(sent()).toBe(2);
    await first.click();
    await until("a yes that counts", () => sent() === 3);
    await k.kill();
  });

  test.concurrent("a press on the X of a message that a shorter one has just taken the place of gives no yes to the change under it, at " + width + " px", async () => {
    const { k, page, yes, at, scroll } = await two_asked(width, "A long note. ".repeat(width < 1000 ? 40 : 150));
    const [first, second] = [yes.first(), yes.nth(1)];
    let why = "A long message, so that its X stands to the far right of where the X of the shorter one that takes its place will be.";
    let answered = 0;
    await page.route("**/todo/answer", (route) => {
      answered += 1;
      return route.fulfill({ status: 400, json: { error: why } });
    });
    const goes = await message_stays(page);
    await second.click();
    await page.getByText(why).waitFor();
    await page.mouse.move(0, 0);
    await until("the message in its place", () => page.locator("[data-slot=toast]").evaluate((el) => el.getAnimations().length === 0));
    const x = await at(page.locator("[data-slot=toast-close]"));
    await second.click({ trial: true });
    await scroll((await at(first)).y - x.y);
    await until("the yeses awake", () => second.evaluate((el) => !el.hasAttribute("data-disabled")));
    expect((await at(first)).y).toBeCloseTo(x.y, 0);
    why = "Short.";
    await goes();
    const clicked = await click_after(page, x, 0, { reads: "Short." });
    await second.evaluate((el: HTMLElement) => el.click());
    await clicked();
    await first.click({ trial: true });
    expect(answered).toBe(2);
    await first.click();
    await until("a yes that counts", () => answered === 3);
    await k.kill();
  });

  test.concurrent("a press on a change's yes that a picture above has just moved, before the page shows it, gives no yes, at " + width + " px", async () => {
    const { k, page, yes, sent } = await two_asked(width);
    const kept = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=late.svg", { method: "POST", headers: { cookie: k.cookie }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>' });
    await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "update", items: [{ id: 1, note: "![drawing](" + String(get(await kept.json(), "url")) + ")" }] });
    const picture = page.getByRole("img", { name: "drawing" });
    await until("the picture", () => picture.evaluate((el) => el.clientHeight > 200));
    await picture.evaluate((el) => { el.style.height = "0"; });
    await until("no picture", () => picture.evaluate((el) => el.clientHeight === 0));
    await yes.first().click({ trial: true });
    expect(await yes.first().evaluate((el) => {
      el.closest(".scroll")?.scrollTo(0, 0);
      const from = el.getBoundingClientRect().top;
      document.querySelector<HTMLElement>("img[alt=drawing]")?.style.removeProperty("height");
      const moved = el.getBoundingClientRect().top - from;
      const awake = !el.hasAttribute("data-disabled");
      el instanceof HTMLElement && el.click();
      return [moved > 200, awake];
    })).toEqual([true, true]);
    await yes.first().click({ trial: true });
    expect(sent()).toBe(0);
    await yes.first().click();
    await until("a yes that counts", () => sent() === 1);
    await k.kill();
  });
}

test.concurrent("a second press on the editor's Save, or the press that skips the first visit's intro, approves no spec under it", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Sign in", spec: { lines: ["It is free."] } }] });
  const ctx = await k.context(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await intro_stays(ctx);
  const page = await ctx.newPage();
  let sent = 0;
  await page.route("**/todo/answer", (route) => {
    sent += 1;
    return route.abort();
  });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  const approve = page.getByRole("button", { name: "Approve" });
  await approve.waitFor();
  const box = async (what: Locator) => {
    const { x, y, width, height } = await what.boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
    return { left: x, top: y, right: x + width, bottom: y + height };
  };
  const under = await box(approve);
  await Bun.sleep(800);
  await page.touchscreen.tap((under.left + under.right) / 2, (under.top + under.bottom) / 2);
  await page.locator(".intro").waitFor({ state: "detached" });
  await approve.click({ trial: true });
  expect(sent).toBe(0);

  await page.getByRole("button", { name: "Edit the text" }).tap();
  const save = page.getByRole("button", { name: "Save" });
  await save.click({ trial: true });
  const over = await box(save);
  const [x, y] = [(Math.max(over.left, under.left) + Math.min(over.right, under.right)) / 2, (Math.max(over.top, under.top) + Math.min(over.bottom, under.bottom)) / 2];
  expect([y > over.top && y < over.bottom, y > under.top && y < under.bottom]).toEqual([true, true]);
  // a slow page is long done moving the editor away before it takes it as gone
  const editor = page.locator("[data-slot=drawer-popup]");
  await page.addStyleTag({ content: "[data-slot=drawer-popup] { transition: transform 300ms, height 60s !important; }" });
  const clicked = await click_after(page, { x, y }, 1000, "click");
  await page.touchscreen.tap(x, y);
  await clicked();
  expect(await editor.count()).toBe(1);
  await editor.evaluate((el) => el.getAnimations().forEach((a) => a.finish()));
  await save.waitFor({ state: "detached" });
  await approve.click({ trial: true });
  expect(sent).toBe(0);
  await page.touchscreen.tap(x, y);
  await until("a yes that counts", () => sent === 1);
  await k.kill();
});

test.concurrent("a change to a line swapped for another while the owner is at its buttons takes their yes only once they read it", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  const page = await phone(k, true);
  await k.api("POST", url, { action: "add", items: [{ text: "Sign in", spec: { lines: ["It is free."] } }] });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByRole("button", { name: "Approve" }).tap();
  await page.getByText("Not checked yet.").waitFor();

  const ask = (text: string) => k.api("POST", url, { action: "update", items: [{ id: 1, asks: [{ line: 1, text, why: "Clearer." }] }] });
  await ask("It costs 8 euro.");
  await page.reload();
  const yes = page.getByRole("button", { name: "Yes, change it" });
  await yes.waitFor();
  await ask("It costs 99 euro.");
  await page.getByText("This came while you had the page open.").waitFor();
  expect(await yes.count()).toBe(0);
  await page.getByRole("button", { name: "Read it" }).tap();
  await yes.tap();
  await page.getByText("It costs 99 euro.").waitFor();
  await k.kill();
});

test.concurrent("the owner keeps their place in a mon's todo list as it ticks and adds items, taps what waits on them done, adds an item and taps away from the list, and finds the done ones folded next time", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Draft the outline", topic: "docs" }, { text: "Fix the login bug", topic: "code" }, { text: "Proofread the draft", topic: "docs" }, { text: "Approve the release", state: "waiting" }] }]] });
  await fake.next(t + ": go on", { what: "tool", calls: [["todo", { action: "update", items: [{ id: 1, state: "done" }] }], ["todo", { action: "add", items: [{ text: "Index the chapters", topic: "docs" }] }]] });
  await k.tell(t + ": plan");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  const tops = () => Promise.all(["Draft the outline", "Proofread the draft", "Fix the login bug", "Approve the release"].map(async (x) => (await page.getByText(x, { exact: true }).boundingBox())?.y));
  await page.getByRole("checkbox", { name: "Waiting: Approve the release" }).waitFor();
  const before = await tops();
  await k.tell(t + ": go on");
  await page.getByRole("checkbox", { name: "Open: Index the chapters" }).waitFor();
  await page.getByRole("checkbox", { name: "Done: Draft the outline" }).waitFor();
  expect(await tops()).toEqual(before);
  expect((await page.getByText("Index the chapters", { exact: true }).boundingBox())?.y).toBeGreaterThan(before[3] ?? Infinity);
  await page.getByRole("checkbox", { name: "Waiting: Approve the release" }).tap();
  await page.getByRole("checkbox", { name: "Done: Approve the release" }).waitFor();
  await page.getByRole("heading", { name: "Todo" }).tap();
  expect(await tops()).toEqual(before);
  await page.getByRole("textbox", { name: "Add an item" }).tap();
  await page.keyboard.type("Book the room");
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "Open: Book the room" }).waitFor();
  await page.getByRole("heading", { name: "Todo" }).tap();
  expect(await tops()).toEqual(before);

  await page.reload();
  await page.getByRole("checkbox", { name: "Open: Index the chapters" }).waitFor();
  expect(await page.getByRole("checkbox", { name: /^(Open|Doing|Waiting|Done): / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(["Open: Proofread the draft", "Open: Index the chapters", "Open: Fix the login bug", "Open: Book the room"]);
  expect(await page.getByRole("button", { name: /^Done/ }).textContent()).toBe("Done2");
  await k.kill();
});

test.concurrent("the owner edits an item in a sheet and keeps their typing as the mon ticks it, and opens a link in an item without editing it", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Check the tests" }, { text: "Review https://example.com/shop/web/pull/18 before the merge" }] }]] });
  await fake.next(t + ": tick", { what: "tool", calls: [["todo", { action: "update", items: [{ id: 1, state: "done" }] }]] });
  await k.tell(t + ": plan");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  const link = page.getByRole("link", { name: "example.com/…/pull/18" });
  const opened = page.waitForEvent("popup");
  await link.tap();
  await opened;
  expect(await page.getByRole("dialog", { name: "Edit the item" }).count()).toBe(0);

  await page.getByText("Check the tests", { exact: true }).tap();
  const field = page.getByRole("textbox", { name: "The item" });
  await field.press("End");
  await field.pressSequentially(" and the lint");
  await k.tell(t + ": tick");
  await page.locator("[aria-label='Done: Check the tests']").waitFor({ state: "attached" });
  await page.keyboard.type("!");
  expect(await field.inputValue()).toBe("Check the tests and the lint!");
  await page.getByRole("button", { name: "Save" }).tap();
  await page.locator("[aria-label='Done: Check the tests and the lint!']").waitFor({ state: "attached" });
  await k.kill();
});

test.concurrent("the owner taps a file a mon names by its path in a todo item, shown by its file name alone, and the file opens, not the item's edit sheet", async () => {
  const k = await Monland.up();
  const res = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=cabins.html", { method: "POST", headers: { cookie: k.cookie }, body: "<h1>Cabins</h1>" });
  const url = ((await res.json()) as { url: string }).url;
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Pick a cabin, both are in " + url }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: /^[0-9a-f]{16}\.html$/ }).tap();
  const file = await opened;
  await file.getByRole("heading", { name: "Cabins" }).waitFor();
  expect(new URL(file.url()).pathname).toBe(url);
  expect(await page.getByRole("dialog", { name: "Edit the item" }).count()).toBe(0);
  await k.kill();
});

test.concurrent("the owner adds an open item of a mon's todo list to its chat, and the item stays open", async () => {
  const k = await Monland.up();
  const t = tag();
  const url = "/api/mons/" + k.mon + "/todo";
  await k.api("POST", url, { action: "add", items: [{ text: "Write the release notes" }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  await page.getByRole("button", { name: "Add to chat" }).tap();
  await page.getByRole("button", { name: "Remove todo 1" }).waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill(t + ": these first");
  await page.getByRole("button", { name: "Send" }).tap();
  expect(await until("the message kept", async () => (await chat(k)).find((m) => m.text.startsWith(t))?.text)).toBe(t + ": these first\n\n[Todo 1: Write the release notes](/m/" + k.mon + "/todo#1)");
  expect(((await k.api("POST", url, { action: "show" })).json.todo as Array<{ state: string }>).map((i) => i.state)).toEqual(["open"]);
  await k.kill();
});

test.concurrent("on a wide screen the owner's tick holds while it is sent though the list changes meanwhile, and the list growing moves nothing under it", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  await k.api("POST", url, { action: "add", items: [{ text: "Write the report" }, { text: "Check the tests" }, { text: "Ship the build" }] });
  const ctx = await k.context(browser, { viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((k) => localStorage.setItem(k, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  const panel = page.getByRole("complementary", { name: "The mon" });
  const running = async () => (await panel.getByRole("heading", { name: "Running" }).boundingBox())?.y;

  const tick = panel.getByRole("checkbox", { name: "Open: Check the tests" });
  await tick.waitFor();
  await panel.getByRole("link", { name: /^This PC/ }).waitFor();
  const at = await running();
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**" + url, async (route) => {
    await held;
    await route.continue();
  });
  await tick.click();
  const ticked = panel.getByRole("checkbox", { name: /: Check the tests$/ });
  await panel.locator("[aria-label='Done: Check the tests']").waitFor({ state: "attached" });
  await k.api("POST", url, { action: "update", items: [{ id: 3, text: "Ship the build today" }] });
  await panel.getByText("Ship the build today", { exact: true }).waitFor();
  expect(await ticked.isChecked()).toBe(true);
  release();
  await until("the tick is in", async () => ((await k.api("POST", url, { action: "show" })).json as { todo: Array<{ state: string }> }).todo[1].state === "done");

  await k.api("POST", url, { action: "add", items: [{ text: "Tag the release" }, { text: "Tell the team" }, { text: "Write the notes" }] });
  await panel.getByText("Write the notes", { exact: true }).waitFor();
  expect(await running()).toBe(at);
  await ctx.close();
  await k.kill();
});

test.concurrent("a tick answered after the mon's newer list came leaves that list on the screen, ticked", async () => {
  const k = await Monland.up();
  const url = "/api/mons/" + k.mon + "/todo";
  await k.api("POST", url, { action: "add", items: [{ text: "Write the report" }, { text: "Check the tests" }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**" + url, async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });

  await page.getByRole("checkbox", { name: "Open: Check the tests" }).tap();
  await until("the tick is in", async () => ((await k.api("POST", url, { action: "show" })).json.todo as Array<{ state: string }>)[1].state === "done");
  await k.api("POST", url, { action: "add", items: [{ text: "Tag the release" }] });
  await page.getByText("Tag the release", { exact: true }).waitFor();
  const answered = page.waitForResponse("**" + url);
  release();
  await (await answered).finished();
  await drawn(page);

  expect(await page.getByText("Tag the release", { exact: true }).count()).toBe(1);
  expect(await page.getByRole("checkbox", { name: "Open: Check the tests" }).count()).toBe(0);
  await k.api("POST", url, { action: "update", items: [{ id: 2, state: "open" }] });
  await page.getByRole("checkbox", { name: "Open: Check the tests" }).waitFor();
  await k.kill();
});

test.concurrent("a mon's timers show from the copy a browser kept of its chat, as an older version wrote it, with the server out of reach", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  const key = "monland.copy." + k.mon;
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  await until("the copy kept", () => page.evaluate((x) => localStorage.getItem(x) !== null, key));
  await page.goto("about:blank");
  await page.routeWebSocket("**/ws*", (ws) => ws.close());
  const times = { at: "2099-01-01T10:00:00.000Z", zone: "UTC" };
  const run = { device: "box", command: "make backup", tell: 3, failed: 0, told: false, owed: null };
  const timers = [{ id: "t1", text: "Water the plants.", cron: null, ...times }, { id: "t2", text: "The nightly backup", cron: "0 9 * * *", ...times, run }, { id: "t3", text: "", cron: "0 9 * * *", ...times, run }];
  await page.addInitScript(([x, list]) => {
    if (location.protocol !== "about:") {
      localStorage.setItem(x, (localStorage.getItem(x) ?? "").replace("\"timers\":[]", "\"timers\":" + list));
    }
  }, [key, JSON.stringify(timers)]);
  await page.goto(k.url + "/m/" + k.mon + "/running");

  await page.getByText("Water the plants.", { exact: true }).waitFor();
  expect(await page.getByText("The nightly backup", { exact: true }).count()).toBe(1);
  expect(await page.getByText("make backup", { exact: true }).count()).toBe(1);
  expect(await page.getByText(/runs on box/).count()).toBe(2);
  await k.kill();
});

test.concurrent("on a wide screen what the owner ticks folds away once the pointer or the keyboard leaves the list, and not while either is on it", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Write the report" }, { text: "Check the tests" }, { text: "Ship the build" }] });
  const ctx = await k.context(browser, { viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((k) => localStorage.setItem(k, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  const panel = page.getByRole("complementary", { name: "The mon" });
  const shown = () => panel.getByRole("checkbox", { name: /^(Open|Doing|Waiting|Done): / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const folded = (n: number) => until(n + " folded", async () => (await panel.getByRole("button", { name: /^Done/ }).textContent()) === "Done" + n);

  await panel.getByRole("checkbox", { name: "Open: Check the tests" }).click();
  await panel.getByRole("checkbox", { name: "Done: Check the tests" }).waitFor();
  await panel.getByText("Ship the build", { exact: true }).hover();
  expect(await shown()).toEqual(["Open: Write the report", "Done: Check the tests", "Open: Ship the build"]);
  await page.mouse.move(300, 400);
  await folded(1);
  expect(await shown()).toEqual(["Open: Write the report", "Open: Ship the build"]);

  await panel.getByRole("checkbox", { name: "Open: Ship the build" }).focus();
  await page.keyboard.press("Space");
  await panel.getByRole("checkbox", { name: "Done: Ship the build" }).waitFor();
  await panel.getByText("Write the report", { exact: true }).hover();
  await page.mouse.move(300, 400);
  expect(await shown()).toEqual(["Open: Write the report", "Done: Ship the build"]);
  await page.getByRole("textbox", { name: /^Message / }).focus();
  await folded(2);
  expect(await shown()).toEqual(["Open: Write the report"]);

  await panel.getByRole("checkbox", { name: "Open: Write the report" }).click();
  await panel.getByRole("checkbox", { name: "Done: Write the report" }).waitFor();
  await panel.getByText("Write the report", { exact: true }).click();
  await page.getByRole("dialog", { name: "Edit the item" }).getByRole("button", { name: "Cancel" }).click();
  await folded(3);
  expect(await shown()).toEqual([]);
  await ctx.close();
  await k.kill();
});

test.concurrent("a todo item is edited in the middle of a wide screen and at the bottom of a phone's", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Write the notes" }] });
  const page = await phone(k, true);
  const sheet = page.getByRole("dialog", { name: "Edit the item" });
  const room = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(k.url + "/m/" + k.mon + "/todo");
    await page.getByRole("button", { name: "Edit: Write the notes" }).press("Enter");
    await page.getByRole("textbox", { name: "The item" }).waitFor();
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const at = await sheet.boundingBox();
    return at === null ? null : { over: Math.round(at.y), under: Math.round(900 - at.y - at.height) };
  };

  for (const width of [640, 1440]) {
    const wide = await room(width);
    expect(Math.abs((wide?.over ?? 0) - (wide?.under ?? 900))).toBeLessThanOrEqual(1);
  }
  for (const width of [390, 639]) {
    const narrow = await room(width);
    expect(narrow?.under).toBeLessThanOrEqual(8);
  }
  await k.kill();
});

test.concurrent("a todo item is typed on where the caret was as the window gets narrow and wide again, in its text and its topic", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Write the notes", topic: "At work" }] });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByRole("button", { name: "Edit: Write the notes" }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "Edit the item" });
  const under = async () => 900 - (await sheet.boundingBox().then((at) => (at === null ? 900 : at.y + at.height)));
  const cross = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await until("the editor in its place", async () => ((await under()) <= 8) === width < 640);
    await until("its focus", async () => await sheet.evaluate((el) => el.querySelector("input:focus, textarea:focus") !== null));
  };

  for (const [name, right, said] of [["The item", 6, "Write up all the notes"], ["Its topic", 3, "At up all work"]] as const) {
    const field = page.getByRole("textbox", { name });
    await field.press("Home");
    for (let n = 0; n < right; n++) {
      await field.press("ArrowRight");
    }
    await cross(390);
    await page.keyboard.type("up ");
    await cross(700);
    await page.keyboard.type("all ");
    expect(await field.inputValue()).toBe(said);
  }

  // crossed as it closes, the next one opens on its text all the same
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 900 });
  await sheet.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Edit: Write the notes" }).press("Enter");
  await until("its focus", async () => await sheet.evaluate((el) => el.querySelector("textarea:focus") !== null));
  await k.kill();
});

test.concurrent("a change to a todo item that is refused says why where the owner can read it, over the item still open", async () => {
  const k = await Monland.up();
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Write the report" }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.route("**/api/mons/*/todo", (r) => r.fulfill({ status: 400, json: { error: "The list could not be written." } }));

  await page.getByText("Write the report", { exact: true }).tap();
  await page.getByRole("textbox", { name: "The item" }).fill("Write it today");
  await page.getByRole("button", { name: "Save" }).tap();
  const why = page.getByText("The list could not be written.").first();
  await why.waitFor();
  await until("nothing over it", async () => await why.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.contains(el) === true;
  }));
  expect(await page.getByRole("textbox", { name: "The item" }).inputValue()).toBe("Write it today");
  await k.kill();
});

test.concurrent("on a phone the mon's menu opens over a note that is up, its first places in reach", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill("/nope");
  await page.getByRole("button", { name: "Send" }).tap();
  await page.getByText(/is no command or skill/).first().waitFor();
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  const running = page.getByRole("menuitem", { name: "Running" });
  await until("Running in reach of a tap, the note up", () => running.evaluate((item) => {
    const { x, y, width, height } = item.getBoundingClientRect();
    return document.querySelector("[data-slot=toast]:not([data-ending-style])") !== null && item.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }));
  await running.tap();
  await page.waitForURL("**/running");
  await k.kill();
});

test.concurrent("on a wide screen a note is as wide as its words, up to the chat's column", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon);
  const box = page.getByRole("textbox", { name: "Message Monland" });
  const width = async (of: Locator) => (await of.boundingBox())?.width ?? 0;
  const noted = async (word: string) => {
    await box.fill(word);
    await page.getByRole("button", { name: "Send" }).click();
    const note = page.getByRole("dialog").filter({ hasText: word + " is no command" });
    await note.waitFor();
    return width(note);
  };

  const short = await noted("/no");
  const longer = await noted("/nosuchcommand");
  const longest = await noted("/" + "no".repeat(100));
  expect(short).toBeLessThan(longer);
  expect(longer).toBeLessThan(longest);
  expect(longest).toBeCloseTo(await width(page.locator("form").filter({ has: box })), 0);
  await k.kill();
});

test.concurrent("a page older than its server loads itself again, a note up or not", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  const server = { cut: () => {}, newer: false };
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    if (server.newer) {
      ws.send(JSON.stringify({ $: "error", text: "", wire: 99, build: "another" }));
      return;
    }
    const to = ws.connectToServer();
    to.onMessage((d) => ws.send(d));
    server.cut = () => {
      server.newer = true;
      void ws.close();
    };
  });
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill("/nope");
  await page.getByRole("button", { name: "Send" }).tap();
  await page.getByText(/is no command or skill/).first().waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  const again = page.waitForEvent("load");
  server.cut();
  await again;
  await k.kill();
});

test.concurrent("the owner adds the first item to the todo list of a submon that keeps none", async () => {
  const k = await Monland.up();
  const t = tag();
  const [s] = await k.submons({ task: t + ": rest", name: "rest", memory: false });
  await s.status("done");
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/s/" + s.id);

  await page.getByRole("button", { name: "Todo", exact: true }).click();
  await page.getByRole("textbox", { name: "Add an item" }).fill("Check the " + t + " logs");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Check the " + t + " logs 0/1" }).waitFor();
  expect((await s.page()).todo).toEqual([{ id: 1, text: "Check the " + t + " logs", state: "open", topic: null }]);
  await k.kill();
});

test.concurrent("the owner sees a submon's todo list folded to what it works on and how much is done, and ticks an item", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": survey", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Walk the shore", state: "doing" }, { text: "Count the gulls" }] }]] });
  const [s] = await k.submons({ task: t + ": survey", name: "survey", memory: false });
  await s.status("done");
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/s/" + s.id);

  const plan = page.getByRole("button", { name: /^Walk the shore/ });
  await plan.getByText("Walk the shore").waitFor();
  await plan.getByText("0/2").click();
  await page.getByRole("checkbox", { name: "Open: Count the gulls" }).click();
  await plan.getByText("1/2").waitFor();
  await until("the tick saved", async () => (await s.page()).todo.map((i) => i.state).join() === "doing,done");
  await k.kill();
});

test.concurrent("archiving a submon asks first, and once more, saying why, when it has work found nowhere else", async () => {
  const k = await Monland.up();
  const t = tag();
  const [s] = await k.submons({ task: t + ": rest", name: "rest", repo: repo(), base: "main", memory: false });
  await s.status("done");
  fs.writeFileSync(path.join((await s.page()).worktree, "draft.md"), "Not saved anywhere else.");
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon + "/s/" + s.id);
  const archived = async () => (await s.page()).archived;

  await page.getByRole("button", { name: "Archive" }).tap();
  await page.getByRole("alertdialog", { name: "Archive rest?" }).getByRole("button", { name: "Cancel" }).tap();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  expect(await archived()).toBe(false);
  await page.getByRole("button", { name: "Archive" }).tap();
  await page.getByRole("alertdialog", { name: "Archive rest?" }).getByRole("button", { name: "Archive" }).tap();
  const again = page.getByRole("alertdialog", { name: "Archive it anyway?" });
  await again.getByRole("button", { name: "Archive anyway" }).dispatchEvent("click");
  await again.getByText("1 file not committed: push it first, or force. Work found nowhere else is lost for good.").waitFor();
  await again.getByRole("button", { name: "Archive anyway" }).click({ trial: true });
  expect(await archived()).toBe(false);
  await again.getByRole("button", { name: "Archive anyway" }).tap();
  await until("the submon archived", archived);
  await k.kill();
});

test.concurrent("a question told no while its yes is on the way stays closed, whatever the server says", async () => {
  const k = await Monland.up();
  const [s] = await k.submons({ task: tag() + ": rest", name: "rest", repo: repo(), base: "main", memory: false });
  await s.status("done");
  const page = await phone(k, true);
  const refuse = Promise.withResolvers<undefined>();
  await page.route("**/archive", async (r) => { await refuse.promise; await r.fulfill({ status: 409, json: { error: "1 file not committed" } }); });
  await page.goto(k.url + "/m/" + k.mon + "/s/" + s.id);
  await page.getByRole("button", { name: "Archive" }).tap();
  const ask = page.getByRole("alertdialog");
  const sent = page.waitForRequest("**/archive");
  await ask.getByRole("button", { name: "Archive" }).tap();
  await sent;
  await ask.getByRole("button", { name: "Cancel" }).tap();
  await ask.waitFor({ state: "detached" });
  const told = page.waitForResponse("**/archive");
  refuse.resolve(undefined);
  await told;
  await page.waitForTimeout(300);
  expect(await ask.count()).toBe(0);
  await k.kill();
});

test.concurrent("the owner sees every mon's items waiting on them, grouped by mon and oldest first, a link shortened to its host and path with the whole of it on hover, and adds one to a chat", async () => {
  const k = await Monland.up();
  const t = tag();
  const todo = (mon: string, args: object) => k.api("POST", "/api/mons/" + mon + "/todo", args);
  const two = ((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.mon as { id: string }).id;
  await todo(k.mon, { action: "add", items: [{ text: "Pick a name" }] });
  await todo(k.mon, { action: "add", items: [{ text: "Approve PR 18 https://example.com/pr/18", state: "waiting", note: "Tests **pass**." }] });
  await Bun.sleep(5);
  await todo(two, { action: "add", items: [{ text: "Answer: which colour?", state: "waiting" }] });
  await Bun.sleep(5);
  await todo(k.mon, { action: "update", items: [{ id: 1, state: "waiting" }] });
  const page = await phone(k, true);
  await page.goto(k.url + "/");

  await page.getByRole("link", { name: "Waiting on you 3" }).click();
  const texts = page.getByRole("article").locator("p:first-child");
  await texts.first().waitFor();
  expect(await texts.allTextContents()).toEqual(["Approve PR 18 example.com/pr/18", "Pick a name", "Answer: which colour?"]);
  await page.getByRole("group", { name: "Other" }).getByText("Answer: which colour?").waitFor();
  const link = page.getByRole("link", { name: "example.com/pr/18" });
  expect(await link.getAttribute("href")).toBe("https://example.com/pr/18");
  await link.hover();
  await page.getByText("https://example.com/pr/18", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Note" }).click();
  await page.getByText("Tests pass.").waitFor();

  await page.getByRole("article").first().getByRole("button", { name: "Add to chat" }).click();
  await page.getByRole("button", { name: "Remove todo 2" }).waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill(t + ": merged");
  await page.getByRole("button", { name: "Send" }).click();
  const chip = page.getByRole("link", { name: "Todo 2: Approve PR 18" });
  expect(await chip.getAttribute("href")).toBe("/m/" + k.mon + "/todo#2");
  expect(await chip.getAttribute("target")).toBeNull();
  expect(await page.getByRole("button", { name: "Remove todo 2" }).count()).toBe(0);
  expect(await until("the message kept", async () => (await chat(k)).find((m) => m.text.startsWith(t))?.text)).toBe(t + ": merged\n\n[Todo 2: Approve PR 18](/m/" + k.mon + "/todo#2)");
  await k.kill();
});

test.concurrent("down the list of mons, on a phone and beside a chat, what waits on the owner starts at one place, the unread counts end at one place and the last words end at one place, whether a mon has unread or not", async () => {
  const k = await Monland.up();
  const t = tag();
  const mon_add = async (name: string) => ((await k.api("POST", "/api/mons", { name, about: "Keeps the garden plans, the seed orders and the watering rota in order.", prompt: "You are " + name + "." })).json as { mon: { id: string } }).mon.id;
  const [alder, birch] = [await mon_add("Alder"), await mon_add("Birch")];
  for (const mon of [k.mon, alder]) {
    await k.api("POST", "/api/mons/" + mon + "/todo", { action: "add", items: [{ text: "Approve the release", state: "waiting" }] });
  }
  const unread = async (mon: string) => ((await k.api("GET", "/api/mons")).json as { mons: Array<{ id: string; unread: number }> }).mons.find((a) => a.id === mon)?.unread;
  for (const [mon, n] of [[k.mon, 10], [birch, 1]] as const) {
    for (let i = 1; i <= n; i++) {
      await k.tell(t + ": " + i, mon);
      await until("reply " + i + " unread", async () => await unread(mon) === i);
    }
  }
  const phone_page = await phone(k, true);
  const wide = await k.context(browser, { viewport: { width: 1440, height: 900 } });
  await wide.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);

  for (const page of [phone_page, await wide.newPage()]) {
    await page.goto(k.url + "/");
    const list = page.locator("section", { has: page.getByRole("heading", { name: "Mons" }) });
    const row = (name: RegExp) => list.getByRole("link", { name });
    const [monland, a, b] = [row(/^Monland(?!'s settings)/), row(/^Alder/), row(/^Birch/)];
    const left = (l: Locator) => l.evaluate((el) => Math.round(el.getBoundingClientRect().left));
    const right = (l: Locator) => l.evaluate((el) => Math.round(el.getBoundingClientRect().right));
    await monland.getByLabel("10 unread").waitFor();

    expect(await left(a.getByLabel("1 waiting on you"))).toBe(await left(monland.getByLabel("1 waiting on you")));
    await until("the unread counts end at one place", async () => {
      const unread_end = await right(monland.getByLabel("10 unread"));
      const ends = [await right(b.getByLabel("1 unread")), await right(list.getByRole("link", { name: "Waiting on you 2" }).getByText("2", { exact: true }))];
      return ends.every((x) => Math.abs(x - unread_end) <= 1);
    }, 5000);
    const words = (l: Locator) => l.locator("[data-slot=item-description]");
    const said_end = await right(words(monland));
    expect([await right(words(a)), await right(words(b))]).toEqual([said_end, said_end]);
  }
  await k.kill();
});

test.concurrent("on a narrow phone a waiting item's long unbroken path and link wrap, in its text and note on the waiting screen and on its mon's todo list", async () => {
  const k = await Monland.up();
  const file = "storage_state_for_the_checkout_flow_of_the_shop_submon_kept_here.json";
  const url = "https://example.com/" + "a".repeat(90);
  await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "add", items: [{ text: "Archive submon tidy-owl? It holds " + file + " " + url, state: "waiting", note: "src/e2e/.auth/" + file + ": 2 KB\n\n`" + file + "`\n\n" + url, options: ["Archive", "Keep"] }] });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 360, height: 800 });
  const over = (selector: string) => page.evaluate((s) => {
    const width = document.documentElement.clientWidth;
    return [...(document.documentElement.scrollWidth > width ? ["the page"] : []), ...[...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().right > width).map((e) => e.className || e.tagName)];
  }, selector);

  await page.goto(k.url + "/waiting");
  await page.getByRole("button", { name: "Note" }).click();
  await page.getByRole("article").locator("code").waitFor();
  expect(await over("article, article *")).toEqual([]);

  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByRole("group", { name: "Answers" }).waitFor();
  expect(await over("section, section *")).toEqual([]);
  await k.kill();
});

test.concurrent("the owner adds a waiting item to its mon's chat from its todo list, picks one of the answers it offers, from the waiting screen or its todo list, without sending a thing, then edits it in the chat and sends it", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": ask", { what: "tool", calls: [["todo", { action: "add", items: [{ text: "Which database for the cache?", state: "waiting", options: ["Postgres, it scales", "SQLite for now"] }] }]] });
  await k.tell(t + ": ask");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k, true);
  const box = page.getByRole("textbox", { name: "Message Monland" });
  const typed = () => box.evaluate((el: HTMLTextAreaElement) => [el.value, document.activeElement === el, el.selectionStart, el.selectionEnd]);
  const answers = page.getByRole("group", { name: "Answers" }).getByRole("button");
  const users = async () => (await chat(k)).filter((m) => m.kind === "user").length;
  const show = async () => ((await k.api("POST", "/api/mons/" + k.mon + "/todo", { action: "show" })).json as { todo: Array<Record<string, unknown>> }).todo;
  const chip = page.getByRole("button", { name: "Remove todo 1" });

  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByRole("button", { name: "Add to chat" }).tap();
  await chip.waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  expect(await box.inputValue()).toBe("");
  await chip.tap();
  await chip.waitFor({ state: "detached" });

  await page.goto(k.url + "/waiting");
  await answers.first().waitFor();
  expect(await answers.allTextContents()).toEqual(["Postgres, it scales", "SQLite for now"]);
  await answers.getByText("SQLite for now").tap();
  await chip.waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  expect(await typed()).toEqual(["SQLite for now", true, 14, 14]);
  await chip.tap();
  await chip.waitFor({ state: "detached" });

  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await answers.first().waitFor();
  expect(await answers.allTextContents()).toEqual(["Postgres, it scales", "SQLite for now"]);
  await answers.getByText("Postgres, it scales").tap();
  await chip.waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  expect(await typed()).toEqual(["Postgres, it scales", true, 19, 19]);
  expect(await users()).toBe(1);
  expect((await show()).map((i) => [i.state, i.options])).toEqual([["waiting", ["Postgres, it scales", "SQLite for now"]]]);

  await page.keyboard.type(", with a pool");
  await page.getByRole("button", { name: "Send" }).tap();
  expect(await until("the message kept", async () => (await chat(k)).find((m) => m.kind === "user" && m.text.startsWith("Postgres"))?.text)).toBe("Postgres, it scales, with a pool\n\n[Todo 1: Which database for the cache?](/m/" + k.mon + "/todo#1)");
  await k.kill();
});

test.concurrent("the owner watches a mon's turn go on through a server restart, its live text and its answer shown without a reload", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": go on", { what: "tool", calls: [["date", { id: 7 }], ["schedules", {}], ["date", { id: 8 }]], pace: 4000 });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill(t + ": go on");
  await page.getByRole("button", { name: "Send" }).click();
  await until("its call asked", async () => (await fake.seen(t + ": go on")).length > 0);
  await k.crash();
  await k.start();

  // the call it makes after the restart, live, before any is logged
  await page.getByText(/^schedules/).first().waitFor({ timeout: 20000 });
  expect((await chat(k)).filter((m) => m.kind === "tool")).toEqual([]);
  await page.getByText("Used 3 tools").waitFor({ timeout: 20000 });
  await k.kill();
});

test.concurrent("the owner writes the instructions for all mons in Settings, saved when left, and the ones before show in their history, a long line cut to the phone's width", async () => {
  const k = await Monland.up();
  const t = tag();
  const page = await phone(k, true);
  await page.goto(k.url + "/settings");
  const box = page.getByRole("textbox", { name: "Instructions" });
  const first = "Be brief about " + t + ", and keep every answer to one short line, whatever the user asks.";

  await box.fill(first);
  await box.blur();
  await until("them saved", async () => ((await k.api("GET", "/api/instructions")).json as { prompt: string }).prompt === first);
  await box.fill("Answer in Portuguese.");
  await box.blur();
  const row = page.getByRole("navigation", { name: "Earlier instructions" }).getByRole("button", { name: first });
  await row.waitFor();
  const edge = await row.evaluate((b) => b.getBoundingClientRect().right);
  expect(edge).toBeLessThanOrEqual(412);
  expect(((await k.api("GET", "/api/instructions")).json as { prompt: string }).prompt).toBe("Answer in Portuguese.");
  await k.kill();
});

// at every frame, in each chat page: the drawn rows that say whose chat they
// are of (`ALPHA 0` or `BETA 0`) not the one the header names, and rows
// painted over each other
function watch(whose: Record<string, string>): void {
  const w = window as unknown as { wrong: string[]; frames: number };
  [w.wrong, w.frames] = [[], 0];
  const tick = () => {
    for (const page of document.querySelectorAll("section.page")) {
      const name = page.querySelector(".isl b")?.textContent ?? "";
      const rows = [...page.querySelectorAll("[data-slot=row]")].map((el) => ({ text: el.textContent ?? "", box: el.getBoundingClientRect(), shown: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) }))
        .filter((r) => r.shown && r.box.height > 0 && r.box.bottom > 0 && r.box.top < innerHeight);
      w.frames += rows.length > 0 ? 1 : 0;
      for (const [k, r] of rows.entries()) {
        const of = /\b(ALPHA|BETA) \d/.exec(r.text)?.[1];
        if (of !== undefined && of !== whose[name]) {
          w.wrong.push(name + "'s chat shows " + r.text.slice(0, 24));
        }
        for (const q of rows.slice(k + 1)) {
          if (Math.min(r.box.bottom, q.box.bottom) - Math.max(r.box.top, q.box.top) > 1) {
            w.wrong.push(name + "'s chat paints " + q.text.slice(0, 24) + " over " + r.text.slice(0, 24));
          }
        }
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

test.concurrent("the owner switches between two mons, fast and while one replies, and each chat shows only its own rows, none over another", async () => {
  const k = await Monland.up();
  const t = tag();
  const other = ((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json as { mon: { id: string } }).mon.id;
  const long = (who: string, n: number) => Array.from({ length: 4 }, (_, p) => who + " " + n + "." + p + " " + "lorem ipsum dolor sit amet ".repeat(12)).join("\n\n");
  for (const [mon, who] of [[k.mon, "ALPHA"], [other, "BETA"]]) {
    for (const n of [0, 1]) {
      await fake.next(t + ": " + who + " " + n, { what: "reply", text: long(who, n) });
      await k.tell(t + ": " + who + " " + n, mon);
      await until(who + " " + n + " answered", async () => await said(k, who + " " + n, mon) > 0);
    }
  }
  const ctx = await k.context(browser, { viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((k) => localStorage.setItem(k, "1")));
  await ctx.addInitScript(watch, { Monland: "ALPHA", Other: "BETA" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  const side = page.locator("#mons");
  const mons = { ALPHA: side.getByRole("link", { name: /^Monland(?!.s settings)/ }), BETA: side.getByRole("link", { name: /^Other/ }) };
  const open = async (who: "ALPHA" | "BETA", last: string) => {
    await mons[who].click();
    await page.locator(".talk").getByText(last).first().waitFor();
  };
  await page.locator(".talk").getByText("ALPHA 1.3").first().waitFor();

  await open("BETA", "BETA 1.3");
  await open("ALPHA", "ALPHA 1.3");
  for (let i = 0; i < 5; i++) {
    await mons.BETA.click();
    await mons.ALPHA.click();
  }
  await open("BETA", "BETA 1.3");
  await fake.next(t + ": BETA 2", { what: "reply", think: "", text: long("BETA", 2) });
  await k.tell(t + ": BETA 2", other);
  await page.locator(".talk").getByText("Thinking").first().waitFor();
  await open("ALPHA", "ALPHA 1.3");
  await until("BETA 2 answered", async () => await said(k, "BETA 2", other) > 0);
  await open("BETA", "BETA 2.3");
  await open("ALPHA", "ALPHA 1.3");

  const seen = await page.evaluate(() => {
    const w = window as unknown as { wrong: string[]; frames: number };
    return { wrong: w.wrong, frames: w.frames };
  });
  expect(seen.frames).toBeGreaterThan(0);
  expect([...new Set(seen.wrong)]).toEqual([]);
  await k.kill();
}, 60000);

test.concurrent("the owner opens another mon as a note goes, before the next frame, and its chat stays open", async () => {
  const k = await Monland.up();
  const other = ((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json as { mon: { id: string } }).mon.id;
  const ctx = await k.context(browser, { viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((k) => localStorage.setItem(k, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill("/nope");
  await page.getByRole("button", { name: "Send" }).click();
  const dismiss = page.getByLabel("Close toast");
  await dismiss.waitFor();

  const go = await hold_frames(page);
  await page.locator("#mons").getByRole("link", { name: /^Other/ }).click();
  await page.getByRole("textbox", { name: "Message Other" }).waitFor();
  await dismiss.click();
  await go();

  await page.locator(".talk").waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + other);
  await k.kill();
});

test.concurrent("a mon's thinking is one line that says it goes on, then how long it took, and a tap opens the thought", async () => {
  const k = await Monland.up();
  const t = tag();
  const thought = Array.from({ length: 9 }, (_, n) => t + " weighs option " + n + ".").join("\n\n");
  await fake.next(t + ": weigh it", { what: "reply", think: thought, text: t + " picks the first." });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await k.tell(t + ": weigh it");

  await page.locator(".talk").getByText("Thinking…").waitFor();
  await page.getByText(t + " picks the first.").waitFor();
  const line = page.getByRole("button", { name: /^Thought for \d+s$/ });
  expect(await line.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(44);
  expect(await page.getByText(t + " weighs option 8.").count()).toBe(0);
  await line.tap();
  await page.getByText(t + " weighs option 8.").waitFor();
  // the chat holds its end, so the line slides up as the thought opens
  const top = () => line.evaluate((el) => el.getBoundingClientRect().top);
  await until("the line still", async () => {
    const was = await top();
    await Bun.sleep(250);
    return await top() === was;
  });
  await line.tap();
  await page.getByText(t + " weighs option 8.").waitFor({ state: "detached" });
  await k.kill();
});

async function tops(el: Locator): Promise<() => Promise<number[]>> {
  const seen = await el.evaluateHandle((node) => {
    const all: number[] = [];
    const tick = () => {
      all.push(Math.round(node.isConnected ? node.getBoundingClientRect().top : -1));
      requestAnimationFrame(tick);
    };
    tick();
    return all;
  });
  return () => seen.evaluate((all) => [...all]);
}

test.concurrent("a reader who scrolls up as a reply streams in, by a notch or a pixel at a time, stays where they are until they are back at the chat's end, and a tap or a sideways swipe doesn't leave it", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const t = tag();
  await fake.next(t + ": tell", { what: "reply", text: ("A paragraph about herons.\n\n").repeat(4000) + t + " told" });
  await k.tell(t + ": tell");
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const length = () => view.evaluate((el) => el.scrollHeight);
  const off = () => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  const grows = async () => {
    const from = await length();
    await until("more of the reply", async () => await length() > from + 300);
  };
  await until("a reply longer than the page", async () => await length() > 2000);
  await page.mouse.move(200, 400);

  const wheel = () => page.mouse.wheel(0, 99999);
  const button = () => page.getByRole("button", { name: "Latest messages" }).tap();
  const places = () => view.evaluateHandle((el) => {
    const all = new Set<number>();
    const tick = () => {
      all.add(el.scrollTop);
      requestAnimationFrame(tick);
    };
    tick();
    return all;
  });
  for (const [notch, times, back] of [[40, 1, wheel], [1, 30, button]] as const) {
    for (let n = 0; n < times; n++) {
      await page.mouse.wheel(0, -notch);
      await drawn(page);
    }
    const seen = await places();
    await grows();
    expect(await seen.evaluate((all) => all.size)).toBe(1);

    await back();
    await until("the end", async () => await off() <= 1);
    await grows();
    expect(await off_end(view)).toBeLessThanOrEqual(1);
  }

  for (let n = 0; n < 6; n++) {
    await page.mouse.wheel(-30, -1);
    await drawn(page);
  }
  await page.evaluate(() => {
    const target = document.elementFromPoint(200, 400) ?? document.body;
    [["touchstart", 400], ["touchmove", 402], ["touchmove", 404]].forEach(([type, clientY]) => target.dispatchEvent(new TouchEvent(String(type), { bubbles: true, touches: [new Touch({ identifier: 1, target, clientX: 200, clientY: Number(clientY) })] })));
    target.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
  });
  await grows();
  expect(await off_end(view)).toBeLessThanOrEqual(1);

  await page.mouse.wheel(0, -40);
  await grows();
  const seen = await places();
  await k.tell(t + ": and reeds?");
  await grows();
  expect(await seen.evaluate((all) => all.size)).toBe(1);
  await page.getByRole("button", { name: "Stop", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });

  await page.mouse.wheel(0, -4000);
  await until("far above", async () => await off() > 3000);
  await button();
  await until("the end", async () => await off() <= 1);
  await fake.next(t + ": more", { what: "reply", text: "A paragraph about ponds.\n\n".repeat(100) });
  await k.tell(t + ": more");
  await grows();
  expect(await off_end(view)).toBeLessThanOrEqual(1);
  await k.kill();
}, 120000);

test.concurrent("a reader a little above the chat's end is taken to their own message and its reply when both come between two frames, and one far above it isn't", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  const got: string[] = [];
  page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => got.push(String(payload))));
  await page.goto(k.url + "/m/" + k.mon);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  const says = async (text: string) => {
    const t = tag();
    await fake.next(t, { what: "reply", text: t + " told" });
    const go = await hold_frames(page);
    await k.tell(text + t);
    await until("the page has the reply", () => got.some((msg) => msg.startsWith('{"$":"entry"') && msg.includes(t + " told")));
    await go();
    return page.getByText(t + " told");
  };
  await (await says("A line about herons.\n".repeat(60))).waitFor();
  await until("the end", async () => await off() === 0);
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, -40);
  await until("a little up", async () => await off() === 40);
  await (await says("A line about reeds.\n".repeat(20))).waitFor();
  await until("the end", async () => await off() === 0);

  await page.mouse.wheel(0, -300);
  await until("far above", async () => await off() === 300);
  const at = () => view.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight }));
  const { top, height } = await at();
  await says("A line about ponds.\n".repeat(20));
  await until("the chat longer", async () => (await at()).height > height);
  await Bun.sleep(300);
  expect((await at()).top).toBe(top);
  await k.kill();
});

test.concurrent("a reader back at the chat's end, by a notch, by their own message after a small scroll up or as a keyboard closes or a draft goes under them, has the next message in view, and one still above it doesn't", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  const replied = replies(k, page);
  await page.goto(k.url + "/m/" + k.mon);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  const says = async (text: string) => {
    const t = tag();
    await fake.next(text + t, { what: "reply", text: t + " told" });
    await k.tell(text + t);
    await replied(t, t + " told");
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
    return await off();
  };
  await says("A line about herons.\n".repeat(60));
  await page.mouse.move(200, 400);
  const notch = async (px: number, to: number) => {
    await page.mouse.wheel(0, px);
    await until("scrolled", async () => await off() === to);
    await Bun.sleep(300);
  };

  await notch(-40, 40);
  await notch(40, 0);
  expect(await says("A line about ponds.\n".repeat(20))).toBe(0);
  await notch(-40, 40);
  expect(await says("A line about reeds.\n".repeat(20))).toBe(0);

  // on the page's clock, so after the app's own wait however busy the computer is
  const stood = async () => await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  const thinks = async () => {
    const t = tag();
    await fake.next(t, { what: "reply", text: ["", "A paragraph about herons.\n\n".repeat(40) + t + " told"] });
    await k.tell(t);
    await page.getByText(t).waitFor();
    // as its message is taken the chat gets shorter, and its end would come to a reader a little above it
    await page.getByText("Queued").waitFor({ state: "detached" });
    await until("the end", async () => await off() === 0);
    return async () => {
      await stood();
      await fake.release(t);
      await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
    };
  };
  const up = async () => {
    await page.mouse.wheel(0, -60);
    await until("a little up", async () => await off() > 30);
    await Bun.sleep(300);
  };
  await page.setViewportSize({ width: 412, height: 500 });
  const told = await thinks();
  await up();
  await page.setViewportSize({ width: 412, height: 900 });
  await told();
  expect(await off()).toBe(0);

  const draft = page.getByRole("textbox", { name: /^Message/ });
  const slow = tag();
  // the second part is four lines: past where they stood, short of the room the draft leaves
  await fake.next(slow, { what: "reply", text: ["o ".repeat(300) + "Low water. ", ("o".repeat(30) + " ").repeat(3) + "High water. ", "o ".repeat(300) + slow + " told"] });
  await draft.fill("a\nb\nc\nd\ne\nf");
  await k.tell(slow);
  await page.getByText("Low water.").waitFor();
  await until("the end", async () => await off() === 0);
  await notch(-40, 40);
  await draft.fill("");
  await until("the end came up to them", async () => await off() === 0);
  await fake.release(slow);
  await page.getByText("High water.").waitFor();
  await stood();
  await fake.release(slow);
  await page.getByText(slow + " told").waitFor();
  await until("the end is followed", async () => await off() === 0);
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });

  const over = await thinks();
  await up();
  await page.mouse.wheel(0, 5);
  await over();
  expect(await off()).toBeGreaterThan(500);
  await k.kill();
}, 60000);

test.concurrent("the way down to the latest messages never comes up as replies land for a reader at the end, however slowly the page draws, and does for one who left it", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (then) => window.setTimeout(() => frame(then), 150);
    window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  });
  await page.goto(k.url + "/m/" + k.mon);
  const tells = async () => {
    const t = tag();
    await fake.next(t, { what: "reply", text: "A line about herons.\n\n".repeat(12) + t + " told" });
    await k.tell(t);
    await page.getByText(t + " told").waitFor();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  };
  await tells();
  const down = page.locator("[aria-label='Latest messages']");
  await until("no way down", async () => await down.getAttribute("inert") !== null);
  await Bun.sleep(1000);
  const came = await down.evaluateHandle((el) => {
    const seen = { times: 0 };
    new MutationObserver(() => (seen.times += el.hasAttribute("inert") ? 0 : 1)).observe(el, { attributeFilter: ["inert"] });
    return seen;
  });
  await tells();
  await tells();
  await Bun.sleep(1000);
  expect(await came.evaluate(({ times }) => times)).toBe(0);
  await page.mouse.move(200, 400);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  for (const leaves of [
    async () => await page.mouse.wheel(0, -300),
    async () => await view.press("PageUp"),
    // as by its scrollbar
    async () => await view.evaluate((el) => { el.scrollTop -= 300; }),
  ]) {
    await leaves();
    await page.getByRole("button", { name: "Latest messages" }).tap();
    await until("the end again, and no way down", () => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 1 && document.querySelector("[aria-label='Latest messages'][inert]") !== null));
  }
  await k.kill();
});

test.concurrent("a reader who scrolls down to the end of a streaming reply is followed again on a page that draws slowly", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const off = () => page.locator(".talk [data-slot=message-scroller-viewport]").evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  const t = tag();
  await fake.next(t, { what: "reply", text: "o ".repeat(12000) });
  await k.tell(t);
  await page.getByText("o ".repeat(100)).waitFor();
  await page.evaluate(() => {
    const draws = () => {
      const till = performance.now() + 150;
      while (performance.now() < till);
      requestAnimationFrame(draws);
    };
    draws();
  });
  await page.mouse.move(200, 400);
  for (let n = 0; n < 5; n++) {
    await page.mouse.wheel(0, -40);
    await until("a little up", async () => await off() > 30);
    await page.mouse.wheel(0, 5000);
    await until("the end", async () => await off() <= 1);
  }
  await k.kill();
}, 60000);

test.concurrent("a reader the chat's end comes to isn't taken to it if it was only for a moment, or if they go on up", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  const t = tag();
  await fake.next(t, { what: "reply", text: "A paragraph about herons.\n\n".repeat(60) + t + " told" });
  await k.tell(t);
  await page.getByText(t + " told").waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await page.mouse.move(200, 300);
  const from = async (height: number) => {
    await page.setViewportSize({ width: 412, height });
    await page.mouse.wheel(0, 5000);
    await until("the end", async () => await off() === 0);
    await Bun.sleep(300);
    await page.mouse.wheel(0, -40);
    await until("a little up", async () => await off() === 40);
    await Bun.sleep(300);
  };

  const went = await path_of(view);
  await from(800);
  await page.setViewportSize({ width: 412, height: 860 });
  await until("met", async () => await off() === 0);
  await page.setViewportSize({ width: 412, height: 800 });
  await Bun.sleep(500);
  expect(await off(), await went()).toBeGreaterThan(30);

  await from(600);
  await page.setViewportSize({ width: 412, height: 900 });
  await until("met", async () => await off() === 0);
  await page.mouse.wheel(0, -40);
  await until("a little up again", async () => await off() === 40);
  await Bun.sleep(500);
  expect(await off(), await went()).toBe(40);

  await from(600);
  await page.setViewportSize({ width: 412, height: 900 });
  await until("met", async () => await off() === 0);
  await drawn(page);
  // as a fling goes on once the finger is off
  await view.evaluate((el) => el.scrollBy(0, -300));
  await Bun.sleep(500);
  expect(await off(), await went()).toBe(300);
  await k.kill();
});

test.concurrent("a finger that turns in one touch leaves a streaming reply as it pulls up, from past the end or after a rest, and is back once it returns to where it pulled from", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  const top = () => view.evaluate((el) => el.scrollTop);
  const t = tag();
  await fake.next(t + ": tell", { what: "reply", text: "A paragraph about herons.\n\n".repeat(4000) + t + " told" });
  await k.tell(t + ": tell");
  const grows = async () => {
    const from = await view.evaluate((el) => el.scrollHeight);
    await until("more of the reply", async () => await view.evaluate((el) => el.scrollHeight) > from + 300);
  };
  await grows();
  const cdp = await page.context().newCDPSession(page);
  const finger = async (from: number, ...stops: number[]) => {
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: number[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map((y) => ({ x: 200, y })) });
    await touch("touchStart", from);
    await grows();
    let at = from;
    for (const to of stops) {
      while (at !== to) {
        at += Math.sign(to - at) * Math.min(15, Math.abs(to - at));
        await touch("touchMove", at);
        await Bun.sleep(12);
      }
    }
    await touch("touchEnd");
  };

  await finger(300, 400, 240);
  await grows();
  expect(await off_end(view)).toBeLessThanOrEqual(1);

  for (const stops of [[350, 430], [600, 590]]) {
    await finger(500, ...stops);
    await Bun.sleep(300);
    const place = await top();
    await grows();
    expect(await top()).toBe(place);
    await page.getByRole("button", { name: "Latest messages" }).tap();
    await until("the end", async () => await off() <= 1);
  }
  await k.kill();
}, 60000);

test.concurrent("a message that waits under a streaming reply neither carries down a reader who scrolled up nor keeps them from being back", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  const length = () => view.evaluate((el) => el.scrollHeight);
  const grows = async (px: number) => {
    const from = await length();
    await until("more of the reply", async () => await length() > from + px);
  };
  const t = tag();
  await fake.next(t + ": tell", { what: "reply", text: Array.from({ length: 2000 }, (_, n) => "Heron " + n + ".\n\n").join("") + t + " told" });
  await k.tell(t + ": tell");
  await until("a reply longer than the page", async () => await length() > 1500);
  await k.tell("And the ponds, " + t + "?");
  await page.getByText("And the ponds, " + t + "?").waitFor();
  await page.mouse.move(700, 400);
  await until("the end", async () => await off() <= 1);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: number[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map((y) => ({ x: 700, y })) });
  await touch("touchStart", 300);
  for (const y of [320, 340, 360, 380, 400, 370, 340, 310, 280, 250, 220]) {
    await touch("touchMove", y);
    await Bun.sleep(15);
  }
  await touch("touchEnd");
  await grows(300);
  await until("the end", async () => await off() <= 1);
  await grows(300);
  expect(await off_end(view)).toBeLessThanOrEqual(1);

  const seen = await view.evaluateHandle((el) => {
    const all: number[] = [];
    el.addEventListener("scroll", () => all.push(el.scrollTop));
    return all;
  });
  await page.mouse.wheel(0, -60);
  await until("a step up", () => seen.evaluate((all) => all.some((at, n) => n > 0 && at < all[n - 1])));
  const read = await view.locator("p", { hasText: /^Heron/ }).evaluateAll((all) => all.find((p) => p.getBoundingClientRect().top > 300)?.textContent ?? "");
  const place = () => view.getByText(read, { exact: true }).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const was = await place();
  await grows(600);
  expect(await place()).toBe(was);
  await k.kill();
});

test.concurrent("a reader who goes on up with the keyboard after a small scroll isn't thrown to the chat's end by a long message drawn above", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon);
  for (let n = 0; n < 16; n++) {
    const t = tag();
    await fake.next(t, { what: "reply", text: (n === 1 ? "A paragraph about herons, long enough to take its lines.\n\n".repeat(90) : "") + t + " told" });
    await k.tell(t);
    await page.getByText(t + " told").first().waitFor({ state: "attached" });
  }
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await page.reload();
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await page.locator(".talk p").first().waitFor();
  await until("the end", async () => await off() <= 1);
  await Bun.sleep(500);
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, -60);
  await until("a little up", async () => await off() > 30);
  const went = await path_of(view);
  const offs = await view.evaluateHandle((el) => {
    const all: number[] = [];
    const tick = () => {
      all.push(el.scrollHeight - el.clientHeight - el.scrollTop);
      requestAnimationFrame(tick);
    };
    tick();
    el.tabIndex = 0;
    el.focus({ preventScroll: true });
    return all;
  });
  for (let n = 0; n < 5; n++) {
    await page.keyboard.press("PageUp");
    await Bun.sleep(300);
  }
  const all = await offs.jsonValue();
  const gone = all.findIndex((px) => px > 600);
  expect(Math.max(...all), await went()).toBeGreaterThan(2000);
  expect(Math.min(...all.slice(gone)), await went()).toBeGreaterThan(500);
  await k.kill();
}, 60000);

test.concurrent("the way down lands from under an open message box with motion reduced, and glides to the end of a reply that streams in without", async () => {
  const k = await Monland.up();
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const view = page.locator(".talk [data-slot=message-scroller-viewport]");
  const off = () => view.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  const t = tag();
  await fake.next(t + ": tell", { what: "reply", text: "A paragraph about herons.\n\n".repeat(70) + "o ".repeat(12000) });
  await k.tell(t + ": tell");
  await page.getByText("o ".repeat(20)).waitFor();
  await page.mouse.move(200, 400);
  const down = page.getByRole("button", { name: "Latest messages" });

  // an end more than two screens away is jumped to: the reply grows slowly by now
  const glide_ms = async () => {
    const seen = await view.evaluateHandle((el) => {
      const button = document.querySelector<HTMLElement>("[aria-label='Latest messages']");
      const glided = { from: 0, to: 0, at: 0, ms: 0 };
      let [top, still] = [el.scrollTop, 0];
      const tick = (now: number) => {
        const end = el.scrollHeight - el.clientHeight;
        still = el.scrollTop === top && end - top >= 500 ? still + 1 : 0;
        top = el.scrollTop;
        if (glided.at === 0 && still === 3) {
          Object.assign(glided, { from: top, to: end, at: now });
          button?.click();
          button?.click();
        } else if (glided.at > 0 && top > glided.from + 1 && top < glided.to - 1) {
          glided.ms = now - glided.at;
        }
        if (glided.at === 0 || top < glided.to - 1) {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
      return glided;
    });
    await page.mouse.wheel(0, -500);
    await until("pressed", async () => await seen.evaluate(({ at }) => at) > 0);
    await until("the end", async () => await off() <= 1);
    return await seen.evaluate(({ ms }) => ms);
  };
  // a busy computer may draw none of its later frames
  let ms = 0;
  for (let n = 0; n < 5 && ms <= 200; n++) {
    ms = await glide_ms();
  }
  expect(ms).toBeGreaterThan(200);
  await page.getByRole("button", { name: "Stop", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.wheel(0, -700);
  await until("far above", async () => await off() >= 700);
  await page.getByRole("textbox", { name: "Message Monland" }).focus();
  await down.tap();
  await until("the end", async () => await off() <= 1);
  await k.kill();
});

test.concurrent("a thought and a call join the line of the calls and thoughts before them, which the owner has open, and it stays open and in place, live and once the turn is over", async () => {
  const k = await Monland.up();
  const t = tag();
  const d = await k.device("box");
  const step = (name: string): [string, unknown] => ["shell", { device: "box", command: "echo " + t + "-" + name }];
  const long = Array.from({ length: 30 }, (_, n) => t + " weighs option " + n + ".").join("\n\n");
  await fake.next(t + ": go", { what: "tool", think: long, calls: [step("one")] });
  const held = path.join(d.home, t + "-two");
  await fake.next(t + "-one", { what: "tool", calls: [["shell", { device: "box", command: gate(held) }]] });
  await fake.next(t + "-two-done", { what: "tool", think: t + " thinks again.", calls: [step("three")] });
  await fake.next(t + "-three", { what: "reply", think: t + " thinks at last.", text: t + " is done." });
  const page = await phone(k, true);
  // what comes before the page's link is up is drawn still, and a busy computer may take more than one try to link it
  const link = { up: false };
  page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => (link.up ||= String(payload).includes('"$":"live"'))));
  await page.goto(k.url + "/m/" + k.mon);
  await until("the page's link up", () => link.up);
  await drawn(page);
  const talk = page.locator(".talk");
  await talk.waitFor();
  const slid = await page.evaluateHandle(() => {
    const all: string[] = [];
    document.addEventListener("animationstart", ({ target }) => target instanceof HTMLElement && target.dataset.slot === "row" && all.push(target.textContent));
    return all;
  });
  await k.tell(t + ": go");

  await until("the second command at work", () => waiting(held));
  await page.getByRole("button", { name: gate(held) }).waitFor();
  const came = await slid.evaluate((all) => all.splice(0));
  await page.getByRole("button", { name: "Ran 1 command, thought once" }).tap();
  await page.getByRole("button", { name: /^Thought for \d+s$/ }).tap();
  const last = talk.getByText(t + " weighs option 29.");
  await until("the thought open to its end", () => last.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.left + 1, box.top + box.height / 2));
  }));
  const head = page.getByRole("button", { name: /^Ran \d commands?, thought/ });
  const top = () => head.evaluate((el) => el.getBoundingClientRect().top);
  await page.mouse.move(200, 500);
  await page.mouse.wheel(0, await top() - 400);
  await until("the line in view", async () => await top() > 0);
  await page.locator("[aria-label='Latest messages']:not([inert])").waitFor();
  const seen = await tops(head);
  fs.writeFileSync(held, "");
  await page.getByRole("button", { name: "Ran 2 commands, thought once" }).waitFor();
  await page.getByRole("button", { name: "Ran 3 commands, thought 2 times" }).waitFor();
  await page.getByRole("button", { name: "Ran 3 commands, thought 3 times" }).waitFor();
  await until("the turn over", async () => !(await k.state()).busy);
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });

  const [first, ...rest] = await seen();
  expect(rest.filter((at) => at !== first)).toEqual([]);
  expect(await head.getAttribute("aria-expanded")).toBe("true");
  // what comes slides in; the rows of the line the owner opens do not
  expect(came).toContain("Thinking…");
  expect((await slid.evaluate((all) => [...all])).filter((text) => /^Thought for|-one/.test(text))).toEqual([]);
  await talk.getByText(t + " weighs option 0.").waitFor();
  await page.getByRole("button", { name: "Latest messages" }).tap();
  await talk.getByText(t + " is done.").waitFor();
  const lines = await talk.getByRole("button", { name: /^Thought for|^shell/ }).allTextContents();
  expect(lines.map((text) => text.replace(/\d+s$/, "Ns"))).toEqual(["Thought for Ns", "shellecho " + t + "-onebox", "shell" + gate(held) + "box", "Thought for Ns", "shellecho " + t + "-threebox", "Thought for Ns"]);
  await d.kill();
  await k.kill();
}, 60000);

test.concurrent("the line of a run says what its calls did, by two kinds and how many more, then how often the mon thought", async () => {
  const k = await Monland.up();
  const t = tag();
  const d = await k.device("box");
  await fake.next(t + ": when", { what: "tool", think: t + " wonders.", calls: [["date", { id: 1 }]] });
  await fake.next(t + ": work", { what: "tool", think: t + " plans.", calls: [["shell", { device: "box", command: "true" }], ["shell", { device: "box", command: "true" }], ["write", { device: "box", path: path.join(d.home, "a.txt"), content: "a" }], ["date", { id: 1 }]] });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);

  await k.tell(t + ": when");
  await page.getByRole("button", { name: "Used 1 tool, thought once" }).waitFor();
  await until("the turn over", async () => !(await k.state()).busy);
  await k.tell(t + ": work");
  const line = page.getByRole("button", { name: "Ran 2 commands, edited 1 file, 1 more, thought once" });
  expect(await line.locator("[data-slot=trace-title]").evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await d.kill();
  await k.kill();
});

test.concurrent("a run the owner opened in a mon's chat is open there alone, and still open as they come back", async () => {
  const k = await Monland.up();
  const t = tag();
  // two new mons, whose chats give their calls the same ids
  const mons = await Promise.all(["Alpha", "Beta"].map(async (name) => {
    const { id } = ((await k.api("POST", "/api/mons", { name, about: "A mon.", prompt: "You are " + name + "." })).json as { mon: { id: string } }).mon;
    await fake.next(t + ": go " + name, { what: "tool", calls: [["date", { id: 1 }], ["date", { id: 1 }]] });
    await k.tell(t + ": go " + name, id);
    return id;
  }));
  const page = await phone(k, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + mons[0]);
  const line = page.getByRole("button", { name: "Used 2 tools" });
  const go = async (name: string) => {
    await page.locator("#mons").getByRole("link", { name: new RegExp("^" + name + "(?!.s settings)") }).click();
    await page.locator(".talk").getByText(t + ": go " + name).waitFor();
    await line.waitFor();
  };
  await line.click();
  await page.getByRole("button", { name: "Used 2 tools", expanded: true }).waitFor();

  await go("Beta");
  expect(await line.getAttribute("aria-expanded")).toBe("false");
  await go("Alpha");
  expect(await line.getAttribute("aria-expanded")).toBe("true");
  await k.kill();
});

test.concurrent("the owner types / and picks one of the devices' skills from the list, by tap or by keys", async () => {
  const k = await Monland.up();
  const t = tag();
  await k.device("box", {}, { ["deploy-" + t]: "Check a deploy.", ["release-" + t]: "Draft release notes.", ["review-" + t]: "Review a pull request." });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const box = page.getByRole("textbox", { name: "Message Monland" });
  const skills = page.getByRole("listbox", { name: "Skills" }).getByRole("option");

  await box.fill("/");
  await until("the skills listed", async () => (await skills.allInnerTexts()).length === 3);
  expect((await skills.allInnerTexts()).map((s) => s.split("\n")[0])).toEqual(["/deploy-" + t, "/release-" + t, "/review-" + t]);
  await skills.first().click();
  expect(await box.inputValue()).toBe("/deploy-" + t + " ");
  await page.getByRole("listbox", { name: "Skills" }).waitFor({ state: "detached" });

  await box.fill("/re");
  await until("the list filtered", async () => (await skills.allInnerTexts()).length === 2);
  await box.press("ArrowDown");
  expect(await skills.nth(1).getAttribute("aria-selected")).toBe("true");
  await box.press("Enter");
  expect(await box.inputValue()).toBe("/review-" + t + " ");

  await box.fill("/");
  await skills.first().waitFor();
  await box.press("Escape");
  await page.getByRole("listbox", { name: "Skills" }).waitFor({ state: "detached" });
  expect(await box.inputValue()).toBe("/");
  await k.kill();
});

test.concurrent("on a phone a reply's code block of long lines and its table fit the column, each line wrapping two characters past its indent and clear of the copy button, which copies it as written, as does a selection by hand, and code's last brace wraps with the word before it", async () => {
  const k = await Monland.up();
  const lines = [
    "- Payers: finished the payer explorer filters so a search by plan, state and renewal month comes back in one go",
    "    - by state: the map view loads the fifty state totals in one request instead of fifty separate ones",
    "- Claims: the nightly import retries a dropped file twice before it pages anyone, and logs which batch it skipped",
    "- Next: watch https://dashboard.example.com/payers/explorer/filters?range=7d&device=mobile-safari&compare=last-week",
  ];
  const table = "| Provider | Card fee | Payout | Switching effort |\n| --- | --- | --- | --- |\n| Stripe (today) | 2.9% + 30¢ | 2 days | none |\n| Ledgerline | 2.6% + 30¢ | 3 days | medium: new checkout widget |";
  const ts = "export async function pay(cents: number, tries = 2): Promise<string> {\n\n}";
  await fake.next("j-wrap: standup", { what: "reply", text: "Ready to paste:\n\n```\n" + lines.join("\n") + "\n```\n\n" + table + "\n\n```ts\n" + ts + "\n```\n\nThat's the lot." });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill("j-wrap: standup");
  await page.getByRole("button", { name: "Send" }).click();
  const block = page.locator(".talk pre").filter({ hasText: "- Payers:" }).last();
  const box = page.locator(".talk [data-slot=table-container]").filter({ hasText: "checkout widget" }).last();
  await page.getByText("That's the lot.").waitFor();
  // the streamed reply's rows give way to the stored ones as the turn ends,
  // so the block is measured once the turn is over, in the row that stays
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });

  expect(await block.evaluate((pre) => pre.scrollWidth <= pre.clientWidth)).toBe(true);
  const fit = await until("the block measured where it is drawn", () => block.evaluate((pre) => {
    if (!pre.isConnected) {
      return null;
    }
    const copy = (pre.parentElement?.querySelector("[data-slot=code-block-copy-button]") as Element).getBoundingClientRect(), column = (pre.closest("[data-slot=message-content]") as Element).getBoundingClientRect();
    const range = document.createRange(), text: DOMRect[] = [], hangs: number[][] = [];
    for (const line of pre.querySelectorAll("code > span > span")) {
      range.setStart(line.firstChild as Node, 0);
      range.setEnd(line.firstChild as Node, 1);
      const ch = range.getBoundingClientRect().width;
      range.selectNodeContents(line);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0), starts = rects.filter((r) => !rects.some((o) => o.top === r.top && o.left < r.left)).map((r) => r.left);
      text.push(...rects);
      hangs.push([...new Set(starts.slice(1).map((left) => Math.round((left - starts[0]) / ch)))]);
    }
    const under = (r: DOMRect) => r.left < copy.right && r.right > copy.left && r.top < copy.bottom && r.bottom > copy.top;
    return { outside: text.filter((r) => r.left < column.left || r.right > column.right).length, under: text.filter(under).length, hangs };
  }));
  expect(fit).toEqual({ outside: 0, under: 0, hangs: [[2], [6], [2], [2]] });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await block.locator("..").getByRole("button", { name: "Copy" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(lines.join("\n"));
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const code = page.locator(".talk pre").filter({ hasText: "export async" }).last();
  const last_row = await code.evaluate((pre) => {
    const line = pre.querySelector("code > span > span") as Element, range = document.createRange();
    range.setStart(line.firstChild as Node, 0);
    range.setEnd(line.firstChild as Node, 1);
    const ch = range.getBoundingClientRect().width;
    range.selectNodeContents(line);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0), last = Math.max(...rects.map((r) => r.top)), row = rects.filter((r) => r.top === last);
    return Math.round((Math.max(...row.map((r) => r.right)) - Math.min(...row.map((r) => r.left))) / ch);
  });
  expect(last_row).toBeGreaterThan(1);
  await code.locator("..").getByRole("button", { name: "Copy" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ts);
  expect(await code.evaluate((pre) => {
    getSelection()?.selectAllChildren(pre.querySelector("code") as Node);
    return getSelection()?.toString();
  })).toBe(ts);
  await k.kill();
});

test.concurrent("the owner pastes a long link with no spaces and sees it wrap in the box, with Send on screen, and in the message sent", async () => {
  const k = await Monland.up();
  const link = "https://example.com/" + "a1b2c3d4e5".repeat(30);
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  const right = (el: Element) => el.getBoundingClientRect().right;

  const box = page.getByRole("textbox", { name: "Message Monland" });
  await box.fill(link);
  expect(await box.evaluate(right)).toBeLessThanOrEqual(412);
  await page.getByRole("button", { name: "Send" }).click();
  const sent = page.locator(".talk").getByRole("link", { name: link });
  await sent.waitFor();
  expect(await sent.evaluate(right)).toBeLessThanOrEqual(412);
  await k.kill();
});

test.concurrent("a mon's turn that failed on its sign-in has Sign in in its note, which gives the provider's page and a field for its code", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  await fake.next(t + ": hi", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": hi");
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);

  const note = page.locator("[data-slot=message]").filter({ hasText: "No reply: the sign-in to Claude · personal is off or has ended." });
  await note.getByRole("button", { name: "Sign in" }).tap();
  expect(await note.getByRole("link", { name: "Open the sign-in page" }).getAttribute("href")).toStartWith("https://claude.ai/oauth/authorize?z-");
  await note.getByRole("textbox", { name: "The code" }).waitFor();
  await k.kill();
});

test.concurrent("a sign-in done in the open app gives a later failure's note, and the Settings line once it's off again, Sign in again", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  await fake.next(t + ": hi", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": hi");
  const off = () => (JSON.parse(fs.readFileSync(path.join(k.home, ".claude", ".credentials.json"), "utf8")) as { claudeAiOauth: { refreshToken: string } }).claudeAiOauth.refreshToken === "";
  await until("the sign-in refused", off);
  const page = await phone(k, true);
  await page.goto(k.url + "/");
  const line = page.getByRole("group", { name: "Claude · personal", exact: true });
  const notes = page.locator("[data-slot=message]").filter({ hasText: "No reply: the sign-in to Claude · personal is off or has ended." });

  await page.getByRole("link", { name: "Monland's settings" }).tap();
  await line.getByText("Not signed in.").waitFor();
  await line.getByRole("button", { name: "Sign in" }).tap();
  const url = await line.getByRole("link", { name: "Open the sign-in page" }).getAttribute("href");
  await line.getByRole("textbox", { name: "The code" }).fill(/<code>([^<]+)<\/code>/.exec(await (await fetch(url ?? "")).text())?.[1] ?? "");
  await line.getByRole("button", { name: "Sign in" }).tap();
  await line.getByText("Signed in", { exact: true }).waitFor();
  await page.goBack();
  await fake.next(t + ": again", { what: "error", kind: "auth-expired", reset: 0 });
  await k.tell(t + ": again");
  await page.getByRole("link", { name: /^Monland(?!'s settings)/ }).tap();
  await until("the second note", async () => (await notes.count()) === 2 && off());

  await notes.nth(1).getByRole("button", { name: "Sign in" }).waitFor();
  await page.goBack();
  await page.getByRole("link", { name: "Monland's settings" }).tap();
  await line.getByText("Not signed in.").waitFor();
  await line.getByRole("button", { name: "Sign in" }).waitFor();
  await k.kill();
});

test.concurrent("Settings tells when each Claude sign-in ends, in the browser's time; one within a week, ended or signed out has a warning and Sign in on its line", async () => {
  const k = await Monland.up();
  const signed = (account: string, oauth: object) => {
    fs.mkdirSync(path.join(k.dir, "claude-" + account));
    fs.writeFileSync(path.join(k.dir, "claude-" + account, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-test-" + account, refreshToken: "sk-ant-ort01-test-" + account, ...oauth } }));
  };
  signed("far", { refreshTokenExpiresAt: Date.parse("2099-06-30T12:00:00Z") });
  signed("soon", { refreshTokenExpiresAt: Date.parse("2099-03-05T15:30:00Z") });
  signed("close", { refreshTokenExpiresAt: Date.parse("2099-03-04T11:00:00Z") });
  signed("today", { refreshTokenExpiresAt: Date.parse("2099-03-01T20:00:00Z") });
  signed("tomorrow", { refreshTokenExpiresAt: Date.parse("2099-03-02T13:00:00Z") });
  signed("old", { accessToken: "", refreshToken: "", refreshTokenExpiresAt: Date.parse("2026-11-30T12:00:00Z"), loginEnded: "time_limit" });
  signed("off", { accessToken: "", refreshToken: "", expiresAt: 0, refreshTokenExpiresAt: Date.parse("2099-01-31T12:00:00Z") });
  const ctx = await k.context(browser, { viewport: { width: 412, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "en-GB", timezoneId: "America/Sao_Paulo" });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.clock.setFixedTime(new Date("2099-03-01T12:00:00Z"));
  await page.goto(k.url + "/settings");
  const line = (account: string) => page.getByRole("group", { name: "Claude · " + account, exact: true });
  await line("off").waitFor();

  const seen = async (account: string) => ({ says: await line(account).locator("[data-slot=field-description]").textContent(), warned: await line(account).locator("[data-slot=field-description] svg").count(), sign_in: await line(account).getByRole("button", { name: "Sign in" }).count() });
  expect([await seen("far"), await seen("soon"), await seen("close"), await seen("today"), await seen("tomorrow"), await seen("old"), await seen("off")]).toEqual([
    { says: "Signed in till 30 Jun 2099, 09:00.", warned: 0, sign_in: 0 },
    { says: "Its sign-in ends in 4 days, on 5 Mar 2099, 12:30.", warned: 1, sign_in: 1 },
    { says: "Its sign-in ends in 3 days, on 4 Mar 2099, 08:00.", warned: 1, sign_in: 1 },
    { says: "Its sign-in ends today, on 1 Mar 2099, 17:00.", warned: 1, sign_in: 1 },
    { says: "Its sign-in ends tomorrow, on 2 Mar 2099, 10:00.", warned: 1, sign_in: 1 },
    { says: "Its sign-in ended 30 Nov 2026, 09:00.", warned: 1, sign_in: 1 },
    { says: "Not signed in.", warned: 1, sign_in: 1 },
  ]);
  await k.kill();
});

test.concurrent("Settings sends what the server refused once, not again and again, and saves the rest once what it was refused over is changed back", async () => {
  const best = ["claude-sub:opus-7.1:high:slow", "openai-api:gpt-9-vega:low:slow"];
  const k = await Monland.up({ profiles: { best } });
  const page = await phone(k, true);
  const saves: number[] = [];
  page.on("response", (res) => {
    if (res.request().method() === "POST" && res.url() === k.url + "/api/settings") {
      saves.push(res.status());
    }
  });
  await page.goto(k.url + "/settings");
  const claude = page.getByRole("checkbox", { name: "claude-sub", exact: true });
  const thinking = page.getByRole("switch", { name: /^Show thinking/ });
  const refused = page.getByRole("alert").filter({ hasText: "opus-7.1" });
  const thinks = await thinking.isChecked();

  await claude.uncheck();
  await page.getByRole("button", { name: "Move opus-7.1 down" }).click();
  await thinking.click();
  await Bun.sleep(1500);
  expect(saves.length).toBeLessThan(10);
  expect(saves.filter((status) => status !== 400)).toEqual([]);
  expect(await refused.count()).toBe(1);

  await claude.check();
  await until("the profile's new order and the switch saved", async () => {
    const now = (await k.api("GET", "/api/settings")).json as { profiles: Record<string, string[]>; settings: Array<{ key: string; value: string }> };
    return now.profiles.best.join() === best.toReversed().join() && now.settings.find((x) => x.key === "thinking")?.value === (thinks ? "off" : "on");
  });
  expect(await refused.count()).toBe(0);

  const openai = page.getByRole("checkbox", { name: "openai-api", exact: true });
  const unoffered = page.getByRole("alert").filter({ hasText: "gpt-9-vega" });
  await openai.uncheck();
  await unoffered.first().waitFor();
  await openai.check();
  await unoffered.waitFor({ state: "detached" });
  await k.kill();
});

test.concurrent("a profile's name changed in Settings while the save of the one before, refused, is on its way is saved, and one changed from another's is no longer said to be the same", async () => {
  const k = await Monland.up({ profiles: { best: ["openai-api:gpt-9-vega:low:slow"] } });
  const page = await phone(k, true);
  let go = () => {};
  const typed = new Promise<void>((ok) => (go = ok));
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "POST") {
      await typed;
    }
    await route.continue();
  });
  await page.goto(k.url + "/settings");
  const name = page.getByRole("textbox", { name: "Name", exact: true });

  await name.fill("a:b");
  await Promise.all([page.waitForRequest((r) => r.method() === "POST" && r.url() === k.url + "/api/settings"), name.blur()]);
  await name.fill("first");
  await name.blur();
  go();
  await until("the new name saved", async () => Object.keys(((await k.api("GET", "/api/settings")).json as { profiles: object }).profiles).join() === "first");

  await page.getByRole("button", { name: "Add profile" }).click();
  await name.last().fill("first");
  await name.last().blur();
  const twice = page.getByRole("alert").filter({ hasText: "Two profiles have the same name." });
  await twice.waitFor();
  await name.last().fill("second");
  await name.last().blur();
  await twice.waitFor({ state: "detached" });
  await k.kill();
});

test.concurrent("a default model refused over its profile stays, and is said to be, till the profile is made, and one reset while its profile's deletion is on its way is reset", async () => {
  const k = await Monland.up({ profiles: {} });
  const page = await phone(k, true);
  const saved = async () => {
    const now = (await k.api("GET", "/api/settings")).json as { profiles: object; settings: Array<{ key: string; from: string; value: string }> };
    const model = now.settings.find((x) => x.key === "default_model");
    return [now.settings.find((x) => x.key === "thinking")?.value, Object.keys(now.profiles).join(), model?.from === "default" ? "default" : model?.value];
  };
  await page.goto(k.url + "/settings");
  const refused = page.getByRole("alert").filter({ hasText: "mine" });

  await page.getByRole("button", { name: "Add profile" }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("mine");
  await name.blur();
  await page.getByRole("combobox", { name: "Vendor" }).first().selectOption("mine");
  await refused.waitFor();
  await name.fill("other");
  await name.blur();
  await page.getByRole("alert").filter({ hasText: "other" }).waitFor();
  expect(await refused.count()).toBe(0);
  await name.fill("mine");
  await name.blur();
  await refused.waitFor();
  await page.getByRole("button", { name: "Add profile" }).click();
  expect(await refused.count()).toBe(1);
  await page.getByRole("switch", { name: /^Show thinking/ }).click();
  await until("the switch saved", async () => (await saved())[0] === "off");
  expect(await refused.count()).toBe(1);
  await page.getByRole("button", { name: "Delete" }).last().click();
  await page.getByRole("combobox", { name: "Add model" }).selectOption({ label: "gpt-9-vega" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await until("the profile and the default saved", async () => (await saved()).join(" ") === "off mine mine");

  let go = () => {};
  const reset = new Promise<void>((ok) => (go = ok));
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "POST") {
      await reset;
    }
    await route.continue();
  });
  await Promise.all([page.waitForRequest((r) => r.method() === "POST" && r.url() === k.url + "/api/settings"), page.getByRole("button", { name: "Delete" }).click()]);
  await page.getByRole("button", { name: "Reset Default model" }).click();
  go();
  await until("the profile gone and the default reset", async () => (await saved()).join(" ") === "off  default");
  await k.kill();
});

test.concurrent("the picker says what a family's latest stands for, moves it to a new model and offers that one as soon as it's listed, and keeps a picked one listed no more, marked and still asked for", async () => {
  const key = "sk-ant-api03-test-" + tag();
  const pick = "claude-api:latest-opus:low:slow";
  const k = await Monland.up({ vendors: "claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: key });
  const page = await phone(k, true);
  const list = async (...ids: string[]) => {
    await fake.list("claude-api", key, ids);
    await k.api("POST", "/api/models");
  };
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).focus();
  await page.getByRole("button", { name: "Opus, latest: 7.1 · low" }).waitFor();

  await list("claude-opus-7-2", "claude-opus-7-1");
  await page.getByRole("button", { name: "Opus, latest: 7.2 · low" }).tap();
  const picker = page.getByRole("menu", { name: "Model and memory" });
  await picker.getByRole("menuitemradio", { name: "Opus, latest: 7.2", checked: true }).waitFor();
  await picker.getByRole("menuitemradio", { name: "opus-7.2", exact: true }).tap();
  await page.getByRole("button", { name: "opus-7.2 · low" }).tap();

  await list("claude-opus-7-1");
  await picker.getByRole("menuitemradio", { name: "opus-7.2 not listed now", checked: true }).waitFor();
  await page.keyboard.press("Escape");
  const said = "still there " + tag();
  await k.tell(said);
  expect((await until("its call", async () => (await fake.seen(said))[0])).model).toBe("claude-opus-7-2");
  await k.kill();
});

test.concurrent("a long model name shortens in the pill beside its effort, and a long effort typed widens neither the pill, the picker nor Settings past the phone", async () => {
  const id = "gpt-9-" + "vega-".repeat(12) + "long";
  const effort = "e".repeat(60);
  const key = "sk-proj-test-" + tag();
  const pick = "openai-api:" + id + ":high:slow";
  await fake.list("openai-api", key, [id, "gpt-9-lyra"]);
  const k = await Monland.up({ vendors: "openai-api", default_model: pick, summary_model: pick, profiles: { best: ["openai-api:" + id + ":" + effort] } }, ROOT, { openai: key });
  const page = await phone(k, true);
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = async (of: Locator) => await of.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > innerWidth).length);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).focus();
  const pill = page.getByRole("button", { name: id + " · high" });
  await pill.waitFor();
  const cut = (of: Locator) => of.locator("span").evaluateAll((all) => all.map((el) => el.scrollWidth > el.clientWidth));
  expect(await cut(pill)).toEqual([true, false]);

  await pill.tap();
  await page.getByRole("menuitemradio", { name: "gpt-9-lyra" }).tap();
  const short = page.getByRole("button", { name: "gpt-9-lyra · high" });
  await short.waitFor();
  expect(await cut(short)).toEqual([false, false]);

  await page.getByRole("menu").waitFor({ state: "detached" });
  await short.tap();
  await page.getByRole("textbox", { name: "Other effort" }).fill(effort);
  await page.keyboard.press("Enter");
  await page.getByRole("menuitemradio", { name: effort, checked: true }).waitFor();
  expect(await wide(page.getByRole("menu", { name: "Model and memory" }))).toBe(0);
  await page.keyboard.press("Escape");
  expect(await wide(page.getByRole("button", { name: "gpt-9-lyra · " + effort }))).toBe(0);

  await page.goto(k.url + "/settings");
  await page.getByText(/^2 models, read /).waitFor();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await wide(page.getByRole("listitem").filter({ hasText: effort }))).toBe(0);
  await k.kill();
});

test.concurrent("the focus stays by the hidden models: on the Show that takes a shown one's place, and on the last one once every model is hidden", async () => {
  const key = "sk-ant-api03-test-" + tag();
  const pick = "claude-api:latest-default::slow";
  await fake.list("claude-api", key, ["claude-opus-7-1", "claude-sonnet-7-1", "claude-haiku-7-1"]);
  const k = await Monland.up({ vendors: "claude-api", default_model: pick, summary_model: pick, hidden_models: "opus-7.1,sonnet-7.1" }, ROOT, { anthropic: key });
  const page = await phone(k, true);
  await page.goto(k.url + "/settings");
  const show = (name: string) => page.getByRole("button", { name: "Show " + name });
  const hide = page.getByRole("combobox", { name: "Hide a model" });
  const focused = async (of: Locator) => await of.evaluate((el) => el === document.activeElement);

  await hide.selectOption("haiku-7.1");
  await page.getByRole("button", { name: "Hide", exact: true }).press("Enter");
  expect([await hide.count(), await focused(show("haiku-7.1"))]).toEqual([0, true]);
  await show("opus-7.1").press("Enter");
  expect(await focused(show("sonnet-7.1"))).toBe(true);
  await show("haiku-7.1").press("Enter");
  expect(await focused(show("sonnet-7.1"))).toBe(true);
  await show("sonnet-7.1").press("Enter");
  expect(await focused(hide)).toBe(true);
  await k.kill();
});

test.concurrent("with a mouse, the picker opens on the effort in use, and an effort being typed there keeps the caret as the pointer passes over the choices", async () => {
  const k = await Monland.up({ vendors: "openai-api", default_model: "openai-api:latest-default::slow" });
  const ctx = await k.context(browser, { viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((k) => localStorage.setItem(k, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("button", { name: "Default: gpt-9-vega · default" }).click();
  await page.getByRole("menuitemradio", { name: "default", exact: true }).and(page.locator(":focus")).waitFor();
  const effort = page.getByRole("textbox", { name: "Other effort" });
  await effort.click();
  await page.keyboard.type("tur");
  await page.getByRole("menuitemradio", { name: "Standard" }).hover();
  await page.getByRole("menuitemradio", { name: "Conversation" }).hover();
  await page.keyboard.type("bo");
  expect(await effort.inputValue()).toBe("turbo");
  await k.kill();
});

test.concurrent("a picture of a reply opens over the chat at a tap, and the browser's own menu on it is the picture's", async () => {
  const k = await Monland.up();
  const t = tag();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const kept = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=dawn.png", { method: "POST", headers: { cookie: k.cookie }, body: png });
  const url = /\/media\/[^"]+/.exec(await kept.text())?.[0];
  await fake.next(t, { what: "reply", text: "![dawn](" + url + ")\n\nThat's it." });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await k.tell(t + ": a picture");
  await page.getByText("That's it.").waitFor();
  await page.getByRole("img", { name: "dawn" }).click({ button: "right", trial: true });
  await page.getByRole("button", { name: "dawn" }).tap();
  await page.getByRole("dialog", { name: "dawn" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await k.kill();
});

test.concurrent("a change to a file copied from the chat by hand keeps which lines went and which came", async () => {
  const k = await Monland.up();
  const t = tag();
  const d = await k.device("box");
  const file = path.join(d.home, "a.txt");
  fs.writeFileSync(file, "one\ntwo\nthree\n");
  await fake.next(t, { what: "tool", calls: [["edit", { device: "box", edits: [{ path: file, old: "two", new: "2 " + t }] }]] });
  await fake.next("2 " + t, { what: "reply", text: "Edited." });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await k.tell(t + ": edit it");
  await page.getByText("Edited.").first().waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: /a\.txt/ }).tap();
  const copied = await until("the lines selected", async () => await page.locator(".talk pre").filter({ hasText: "2 " + t }).last().evaluate((pre) => {
    getSelection()?.selectAllChildren(pre);
    return getSelection()?.toString().trimEnd() || null;
  }));
  expect(copied).toBe("  one\n- two\n+ 2 " + t + "\n  three");
  await d.kill();
  await k.kill();
});

test.concurrent("an effort is typed in the picker and in Settings where the vendor tells none, and sent as typed", async () => {
  const k = await Monland.up({ vendors: "openai-api", default_model: "openai-api:latest-default::slow" });
  const page = await phone(k, true);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).focus();
  await page.getByRole("button", { name: "Default: gpt-9-vega · default" }).tap();
  await page.getByRole("textbox", { name: "Other effort" }).tap();
  await page.keyboard.type("turbo");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Default: gpt-9-vega · turbo" }).waitFor();
  const said = "how hard " + tag();
  await k.tell(said);
  await until("its call", async () => (await fake.seen(said))[0]);
  expect(await fake.body(said)).toMatchObject({ model: "gpt-9-vega", reasoning: { effort: "turbo" } });

  await page.goto(k.url + "/settings");
  const effort = page.getByRole("combobox", { name: "Effort" }).first();
  await effort.fill("mighty");
  await effort.blur();
  await until("the default's effort saved", async () => JSON.stringify((await k.api("GET", "/api/settings")).json).includes("openai-api:latest-default:mighty:slow"));
  await effort.fill("Default");
  await effort.blur();
  await until("the vendor's default saved", async () => ((await k.api("GET", "/api/settings")).json as { settings: Array<{ key: string; value: string }> }).settings.find((x) => x.key === "default_model")?.value === "openai-api:latest-default::slow");
  await k.kill();
});

test.concurrent("Settings refreshes the lists and says when one failed, offers what is new, hides a model and shows it again, and keeps a default listed no more as its effort changes", async () => {
  const key = "sk-ant-api03-test-" + tag();
  const pick = "claude-api:opus-7.1:low:slow";
  const k = await Monland.up({ vendors: "claude-api", default_model: pick, summary_model: pick, profiles: { best: [pick] } }, ROOT, { anthropic: key });
  const page = await phone(k, true);
  const saved = async (name: string) => ((await k.api("GET", "/api/settings")).json as { settings: Array<{ key: string; value: string }> }).settings.find((x) => x.key === name)?.value;
  await page.goto(k.url + "/settings");
  const refresh = page.getByRole("button", { name: "Refresh" });
  const model = page.getByRole("combobox", { name: "Model", exact: true }).first();
  const options = () => model.locator("option").allTextContents();
  await page.getByText(/^4 models, read /).waitFor();

  await fake.list("claude-api", key, ["claude-opus-7-2", "claude-haiku-7-1"]);
  await refresh.tap();
  await page.getByText(/^2 models, read /).waitFor();
  expect(await options()).toEqual(["opus-7.1 (not listed now)", "Default: Claude Opus 7.2", "Opus, latest: 7.2", "Haiku, latest: 7.1", "opus-7.2", "haiku-7.1"]);

  const hide = page.getByRole("combobox", { name: "Hide a model" });
  await hide.press("ArrowDown");
  await hide.selectOption("haiku-7.1");
  await page.getByRole("button", { name: "Hide", exact: true }).tap();
  await until("the model hidden", async () => (await saved("hidden_models")) === "haiku-7.1");
  expect(await options()).toEqual(["opus-7.1 (not listed now)", "Default: Claude Opus 7.2", "Opus, latest: 7.2", "opus-7.2"]);
  await page.getByRole("button", { name: "Show haiku-7.1" }).tap();
  await until("the model shown", async () => (await saved("hidden_models")) === "");

  const effort = page.getByRole("combobox", { name: "Effort" }).first();
  await effort.fill("high");
  await effort.blur();
  await until("the default's effort saved", async () => (await saved("default_model")) === "claude-api:opus-7.1:high:slow");
  await page.getByRole("combobox", { name: "Add model" }).selectOption({ label: "Opus, latest: 7.2" });
  await page.getByRole("button", { name: "Add", exact: true }).tap();
  await until("the profile saved", async () => JSON.stringify((await k.api("GET", "/api/settings")).json).includes("\"best\":[\"" + pick + "\",\"claude-api:latest-opus\"]"));

  await fake.list("claude-api", key, null);
  await refresh.tap();
  await page.getByText(/^Couldn't be listed: HTTP 500\. Still using the 2 models read .+\.$/).waitFor();
  expect(await options()).toContain("opus-7.2");

  await hide.selectOption("haiku-7.1");
  const other = "sk-ant-api03-test-" + tag();
  await fake.list("claude-api", other, ["claude-opus-7-3"], 1500);
  const box = page.getByRole("textbox", { name: "Anthropic key" });
  await box.fill(other);
  await box.blur();
  await page.getByText("Reading its list…").waitFor();
  await page.getByText(/^1 model, read /).waitFor();
  expect(await options()).toContain("Opus, latest: 7.3");
  expect(await page.getByRole("button", { name: "Hide", exact: true }).isDisabled()).toBe(true);
  await k.kill();
});
