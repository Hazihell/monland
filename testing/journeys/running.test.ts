import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { parse } from "../../lib/json.ts";
import { ENDED_ASK, type EndedAsk } from "../../protocol/command.ts";
import type { EndedPage, EndedRow, OutsideRow, Reading, RunningPage, RunningRow } from "../../protocol/command.ts";
import { mon_id, submon_id } from "../ids.ts";
import { Load } from "../load.ts";
import { dead_once_there, look } from "../press.ts";
import { chat, fake, gate, Monland, repo, ROOT, tag, until, waiting, ON_ITS_TASK } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
const GB = 2 ** 30;
const PC: Reading = { temp: 63, cpu: 0.76, memory: { total: 14.5 * GB, free: 7.8 * GB }, disk: { total: 437 * GB, used: 149 * GB, free: 266 * GB } };

async function open(k: Monland, as: BrowserContextOptions, at: string, before: (page: Page) => Promise<unknown> = () => Promise.resolve()): Promise<Page> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await before(page);
  await page.goto(k.url + at);
  return page;
}

const fold = (page: Page, name: string) => page.getByRole("button", { name: new RegExp("^" + name) });
const words = (text: string) => text.replace(/\s+/g, " ").trim();
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

type Looks = { asked: number; now: Reading };

async function reading(page: Page, now: Reading): Promise<Looks> {
  const looks: Looks = { asked: 0, now };
  await page.route("**/api/computer", (route) => {
    looks.asked++;
    return route.fulfill({ json: looks.now });
  });
  return looks;
}

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " This PC is a row on the home screen, its page has the mon with its command, whose last line is in it once opened, the command's own page shows its output as it comes, and Stop there ends it and tells the mon", async () => {
    const k = await Monland.up();
    const box = await k.device("box");
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "echo first " + t + "; " + gate(t + "a") + "; " + gate(t + "b"), name: "Preview " + t }]] });
    await k.tell(t + ": go");
    const page = await open(k, as, "/");
    const home = page.getByRole("link", { name: /^This PC/ }).first();
    await until("its numbers", async () => /^This PC (\d+ °C Temp )?\d+% CPU \d+% RAM$/.test(words(await home.innerText())));
    await home.click();
    await page.getByRole("button", { name: /^Monland Preview / }).click();
    const row = page.getByRole("link", { name: "Preview " + t });
    await until("its row", async () => /^Preview \w+ \d+ s ·(<1|\d+)% CPU ·(<0\.1|[\d.]+) GB first \w+$/.test(words(await row.innerText())), 15000);
    await row.click();
    const output = page.getByRole("region", { name: "Output" }).or(page.getByLabel("Output", { exact: true }));
    await page.waitForURL("**/pc/*");
    fs.writeFileSync(path.join(box.scratch, k.mon, t + "a"), "");
    await until("what it printed since", async () => (await output.innerText()).includes(t + "a-done"));
    expect(await page.getByRole("button", { name: "Stop Preview " + t }).count()).toBe(as === DESK ? 1 : 0);
    expect(await sideways(page)).toBe(0);

    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Stop" }).click();
    await page.getByRole("list", { name: "What happened to it" }).getByText("You stopped it").waitFor();
    expect(waiting(t + "b")).toBe(false);
    await until("the mon told", async () => (await chat(k)).some((m) => m.text.includes("stopped by the user")));
    await page.goto(k.url + "/m/" + k.mon + "/addon/this-pc");
    await page.waitForURL("**/pc");
    await k.kill();
  }, 60000);
}

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " a command that waits says so in its row and on its page, where Start now starts it at once; its row doesn't move, and its page tells both times; one stopped as it waits has no word of output", async () => {
    const load = new Load();
    await load.ready;
    load.free = 1;
    const k = await Monland.up({}, ROOT, {}, [], load.under);
    const box = await k.device("box");
    const [t, u, v] = [tag(), tag(), tag()];
    await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: gate(t), name: "Tests " + t, when: "room", timeout: 1 }], ["shell", { device: "box", command: gate(u), name: "Server " + u, stays: true, timeout: 1 }], ["shell", { device: "box", command: gate(v), name: "Never " + v, when: "room", timeout: 1 }]] });
    await k.tell(t + ": go");
    const page = await open(k, as, "/pc");
    const link = (name: string, at = page) => at.getByRole("link", { name });
    await page.getByRole("button", { name: /^Monland \d command/ }).click({ timeout: 20000 });
    await until("both rows", async () => await link("Tests " + t).count() === 1 && await link("Server " + u).count() === 1, 15000);
    const list = await page.context().newPage();
    await list.goto(k.url + "/pc");
    await until("both rows in a list that stays open", async () => await link("Tests " + t, list).count() === 1 && await link("Server " + u, list).count() === 1, 15000);
    const names = () => list.getByRole("link", { name: /^(Tests|Server) / }).allInnerTexts().then((all) => all.map((x) => x.split("\n")[0]));
    const order = await names();
    expect(words(await link("Tests " + t).innerText())).toBe("Tests " + t + " waits for room");
    expect(words(await link("Server " + u).innerText())).toMatch(/ \d+ s ·stays on( ·[^·]+% CPU ·[^·]+ GB)? No output yet$/);

    await link("Tests " + t).click();
    const story = page.getByRole("list", { name: "What happened to it" });
    await story.getByText("Waits for room").waitFor();
    expect(await story.getByText("Started").count()).toBe(0);
    expect(await sideways(page)).toBe(0);
    await page.getByRole("button", { name: "Start now" }).click();
    await until("it at work", () => waiting(t));
    await story.getByText("Started").waitFor();
    await story.getByText("Waited for room").waitFor();
    expect(await page.getByRole("button", { name: "Start now" }).count()).toBe(0);

    await until("its row at work", async () => / \d+ s ·/.test(words(await link("Tests " + t, list).innerText())));
    expect(await names()).toEqual(order);
    await page.goto(k.url + "/pc");
    await page.getByRole("button", { name: "Stop Never " + v }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Stop", exact: true }).click();
    await until("its stop in the row", async () => words(await link("Never " + v).innerText()).includes("You stopped it"));
    expect(words(await link("Never " + v).innerText())).toMatch(/ You stopped it ·\d\d:\d\d ·on box ·never started$/);

    await page.reload();
    await page.getByRole("button", { name: /^Ended today/ }).click();
    await page.getByRole("button", { name: /^Monland itself/ }).click();
    await until("it in Ended today", async () => new RegExp("^Never " + v + " \\d\\d:\\d\\d ·never started ·You stopped it ·on box$").test(words(await link("Never " + v).innerText())));
    await page.getByRole("textbox", { name: "Find a command" }).fill("never " + v);
    await page.getByText("1 found in the last 14 days.").waitFor();
    expect(words(await link("Never " + v).innerText())).toMatch(new RegExp("^Never " + v + " Monland ·\\d\\d:\\d\\d ·never started ·You stopped it ·on box$"));
    expect(await sideways(page)).toBe(0);
    [t, u].forEach((x) => fs.writeFileSync(path.join(box.scratch, k.mon, x), ""));
    await k.kill();
  }, 60000);
}

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " a command that ended and left a program running keeps its row and its Stop, says so there and on its page, and says when Stop couldn't end all of it", async () => {
    const k = await Monland.up();
    await k.device("box");
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "(" + gate(t) + ") > /dev/null 2>&1 &", name: "Dev server " + t }]] });
    await k.tell(t + ": go");
    await until("the command's end told", async () => (await chat(k)).some((m) => m.text.includes("(exit 0 in")));
    let stuck = true;
    const page = await open(k, as, "/pc", (p) => p.route("**/api/running**", async (route) => {
      const got = await route.fetch();
      const text = await got.text();
      return route.fulfill({ response: got, body: stuck ? text.replaceAll('"unstopped":false', '"unstopped":true') : text });
    }));
    await page.getByRole("button", { name: /^Monland Dev server / }).click({ timeout: 20000 });
    const row = page.getByRole("link", { name: "Dev server " + t });
    await until("that Stop couldn't", async () => /^Dev server \w+ \d+ s ·left running ·Stop couldn't end all of it ·[^·]+% CPU ·[^·]+ GB$/.test(words(await row.innerText())));
    expect(await sideways(page)).toBe(0);
    await row.click();
    const story = page.getByRole("list", { name: "What happened to it" });
    await story.getByText("Stop couldn't end all of it").waitFor();
    expect(await sideways(page)).toBe(0);

    stuck = false;
    await until("its page without it", async () => /Started It ended, and what it started still runs$/.test(words(await story.innerText())));
    await page.getByText("It printed nothing.").waitFor();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Stop" }).click();
    await story.getByText("You stopped it").waitFor();
    expect(waiting(t)).toBe(false);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await k.kill();
  }, 60000);
}

function rows(ki: string, ola: string) {
  const now = Date.now();
  const of = (id: string, mon: string, name: string, minutes: number): RunningRow => ({ id, mon: mon_id(mon), name, device: "", since: now - minutes * 60e3, use: { cpu: 0.2, memory: GB }, last: "line of " + id });
  return { check: of("c1", ki, "Full check", 9), tests: of("c2", ki, "Browser tests", 2), server: of("c3", ola, "Preview server", 180), late: of("c4", ki, "Late one", 0.1) };
}

const ended = ({ use: _, last: __, ...row }: RunningRow, how: EndedRow["how"], at = Date.now()): EndedRow => ({ ...row, at, how });

type Listed = { page: RunningPage; asked: number; ended: (ask: EndedAsk) => Partial<EndedPage> };

const NOT_YET: Listed = { page: {} as RunningPage, asked: 0, ended: () => ({}) };

async function listed(page: Page, first: Partial<RunningPage>, over: Listed["ended"] = () => ({})): Promise<Listed> {
  const its: Listed = { page: { pc: PC, shares: null, running: [], outside: [], counts: [], cut: [], cuts: 0, ...first }, asked: 0, ended: over };
  await page.route("**/api/ended?*", (route) => route.fulfill({ json: { rows: [], more: false, days: 14, ...its.ended(ENDED_ASK.parse(parse(new URL(route.request().url()).searchParams.get("ask")))) } }));
  await page.route("**/api/running?*", (route) => {
    its.asked++;
    return route.fulfill({ json: its.page });
  });
  return its;
}

async function two(k: Monland): Promise<[string, string]> {
  const { json } = await k.api("POST", "/api/mons", { name: "Heron", about: "Waits.", prompt: "You are Heron." });
  return [k.mon, (json.mon as { id: string }).id];
}

test.concurrent("no row moves while the page is open: one that ends stays in its place and says how, rows hold the places they came to whatever they use, and one that comes makes the presses of that moment do nothing", async () => {
  const k = await Monland.up();
  const { check, tests, server, late } = rows(...await two(k));
  let its = NOT_YET;
  const page = await open(k, PHONE, "/pc", async (p) => (its = await listed(p, { running: [server, check, tests] })));
  await fold(page, "Monland").tap();
  await fold(page, "Heron").tap();
  const at = async () => Promise.all(["Full check", "Browser tests", "Preview server"].map(async (name) => Math.round((await page.getByRole("link", { name }).boundingBox())?.y ?? -1)));
  await page.getByRole("link", { name: "Full check" }).waitFor();
  const before = await at();
  expect(before).toEqual(before.toSorted((a, b) => a - b));

  its.page = { ...its.page, running: [server, { ...tests, use: { cpu: 0.9, memory: 9 * GB } }] };
  const asked = its.asked;
  await until("two more answers", () => its.asked > asked + 2);
  expect(await at()).toEqual(before);
  its.ended = (ask) => ({ rows: "ids" in ask && ask.ids.join() === "c1" ? [ended(check, { $: "exit", code: 1 })] : [] });
  await page.getByRole("link", { name: "Full check" }).getByText("Exit code 1").waitFor();
  expect(words(await page.getByRole("link", { name: "Full check" }).innerText())).toMatch(/Exit code 1 ·.*\d\d:\d\d ·took 9 min/);
  expect(await at()).toEqual(before);

  const dead = () => page.getByRole("link", { name: "Preview server" }).evaluate((el) => getComputedStyle(el).pointerEvents === "none");
  const dead_then = await dead_once_there(page, "Late one", "Preview server");
  its.page = { ...its.page, running: [server, tests, late] };
  expect(await dead_then()).toBe(true);
  await until("presses taken again", async () => !(await dead()));

  await page.reload();
  await page.getByRole("link", { name: "Late one" }).waitFor();
  expect(await page.getByRole("link", { name: "Full check" }).count()).toBe(0);
  await k.kill();
});

test.concurrent("a command that ends without a word of output has none in its row", async () => {
  const k = await Monland.up();
  const { check } = rows(...await two(k));
  let its = NOT_YET;
  const page = await open(k, PHONE, "/pc", async (p) => (its = await listed(p, { running: [{ ...check, last: "" }] }, () => ({ rows: [ended(check, { $: "exit", code: 0 })] }))));
  await fold(page, "Monland").tap();
  const row = page.getByRole("link", { name: "Full check" });
  await row.getByText("No output yet").waitFor();
  its.page = { ...its.page, running: [] };
  await until("its end", async () => / ·took 9 min$/.test(words(await row.innerText())));
  await k.kill();
});

test.concurrent("a container that is gone before the answer to its Stop comes says that it is stopping, and then that the user stopped it", async () => {
  const k = await Monland.up();
  let its = NOT_YET;
  const page = await open(k, PHONE, "/pc", async (p) => (its = await listed(p, { outside: [{ id: "podman web", kind: "container", name: "web", since: null, device: "" }] })));
  const answer = Promise.withResolvers<null>();
  await page.route("**/api/outside", async (route) => {
    its.page = { ...its.page, outside: [] };
    await answer.promise;
    await route.fulfill({ json: {} });
  });
  await page.getByRole("button", { name: "Stop web" }).tap();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop" }).tap();
  const said = page.getByText(/^(It's over|Stopping|You stopped it)$/);
  await said.waitFor();
  expect(await said.innerText()).toBe("Stopping");
  answer.resolve(null);
  await page.getByText("You stopped it", { exact: true }).waitFor();
  await k.kill();
});

test.concurrent("an end that is told late still stays in its place, and one that never comes takes its row away", async () => {
  const k = await Monland.up();
  const { check, tests, server } = rows(...await two(k));
  let [its, asks] = [NOT_YET, 0];
  const page = await open(k, PHONE, "/pc", async (p) => {
    await p.clock.install();
    its = await listed(p, { running: [server, check, tests] }, () => ({ rows: ++asks < 5 ? [] : [ended(check, { $: "exit", code: 1 })] }));
  });
  await fold(page, "Monland").tap();
  await page.getByRole("link", { name: "Full check" }).waitFor();
  its.page = { ...its.page, running: [server] };
  await until("the tests' row gone", async () => {
    await page.clock.runFor(2000);
    return await page.getByRole("link", { name: "Browser tests" }).count() === 0;
  });
  const asked = its.asked;
  await until("two more answers", async () => {
    await page.clock.runFor(2000);
    return its.asked > asked + 2;
  });
  expect(words(await page.getByRole("link", { name: "Full check" }).innerText())).toContain("Exit code 1");
  await k.kill();
});

async function silent(page: Page, what: string): Promise<{ asked: number; answers: boolean }> {
  const its = { asked: 0, answers: false };
  await page.route(what, async (route) => {
    its.asked++;
    if (its.answers) {
      await route.fallback();
    }
  });
  return its;
}

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " This PC and a mon's Running say so when no answer comes, and show what runs once one does, with nothing pressed", async () => {
    const k = await Monland.up();
    const { check } = rows(...await two(k));
    const opened = await Promise.all(["/pc", "/m/" + k.mon + "/running"].map(async (at) => {
      let its = { asked: 0, answers: false };
      const page = await open(k, as, at, async (p) => {
        await listed(p, { running: [check] });
        its = await silent(p, "**/api/running?*");
      });
      return { page, its };
    }));
    for (const { page, its } of opened) {
      await page.getByText("Can't reach the server. Trying again…").waitFor({ timeout: 20000 });
      expect(await page.getByText("Nothing runs right now.").count()).toBe(0);
      its.answers = true;
    }
    const [pc, its_running] = opened.map(({ page }) => page);
    await fold(pc, "Monland").waitFor({ timeout: 20000 });
    await its_running.getByRole("link", { name: "Full check" }).waitFor({ timeout: 20000 });
    for (const page of [pc, its_running]) {
      expect(await page.getByText("Can't reach the server.").count()).toBe(0);
    }
    await k.kill();
  }, 60000);
}

test.concurrent("coming back to This PC while an answer is overdue asks again at once", async () => {
  const k = await Monland.up();
  const { check } = rows(...await two(k));
  let its = { asked: 0, answers: false };
  const page = await open(k, PHONE, "/pc", async (p) => {
    await listed(p, { running: [check] });
    its = await silent(p, "**/api/running?*");
  });
  await until("it asked", () => its.asked > 0);
  await look(page, "hidden");
  its.answers = true;
  await look(page, "visible");
  await fold(page, "Monland").waitFor({ timeout: 5000 });
  await k.kill();
});

test.concurrent("a page hidden while an answer is on its way is a new visit when it comes back: what ended meanwhile isn't kept in the list", async () => {
  const k = await Monland.up();
  const { check, server } = rows(...await two(k));
  let its = NOT_YET;
  const page = await open(k, PHONE, "/pc", async (p) => (its = await listed(p, { running: [server, check] }, () => ({ rows: [ended(check, { $: "exit", code: 1 })] }))));
  await fold(page, "Monland").tap();
  await page.getByRole("link", { name: "Full check" }).waitFor();
  const [asks, answer] = [Promise.withResolvers<true>(), Promise.withResolvers<true>()];
  await page.route("**/api/running?*", async (route) => {
    const json = its.page;
    asks.resolve(true);
    await answer.promise;
    await route.fulfill({ json });
  }, { times: 1 });
  await asks.promise;
  await look(page, "hidden");
  its.page = { ...its.page, running: [server] };
  await look(page, "visible");
  answer.resolve(true);
  await until("only what still runs", async () => await page.getByRole("link", { name: "Full check" }).count() === 0);
  await k.kill();
});

test.concurrent("an answer that comes after a newer one brings no ended command back", async () => {
  const k = await Monland.up();
  const t = tag();
  const { check, server } = rows(...await two(k));
  let its = NOT_YET;
  const page = await open(k, PHONE, "/pc", async (p) => (its = await listed(p, { running: [server, check] }, () => ({ rows: [ended(check, { $: "exit", code: 1 })] }))));
  await fold(page, "Monland").tap();
  const row = page.getByRole("link", { name: "Full check" });
  await row.waitFor();
  const [asks, answer] = [Promise.withResolvers<true>(), Promise.withResolvers<true>()];
  await page.route("**/api/running?*", async (route) => {
    const json = its.page;
    asks.resolve(true);
    await answer.promise;
    await route.fulfill({ json });
  }, { times: 1 });
  await asks.promise;
  its.page = { ...its.page, running: [server] };
  await fake.next(t + ": go", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  await k.submons({ task: t + ": go", name: "worker", memory: false });
  await until("its end", async () => words(await row.innerText()).includes("Exit code 1"));
  const seen = await row.evaluateHandle((el) => {
    const said = new Set<string>();
    new MutationObserver(() => said.add(document.body.innerText.includes("Exit code 1") ? "ended" : "at work")).observe(document.body, { subtree: true, childList: true, characterData: true });
    return { said, el };
  });
  const answered = page.waitForResponse("**/api/running?*");
  answer.resolve(true);
  await answered;
  await Bun.sleep(1000);
  expect(await seen.evaluate(({ said }) => said.has("at work"))).toBe(false);
  await k.kill();
});

test.concurrent("rows that come before the team wait for it: none is shown as of a deleted mon meanwhile", async () => {
  const k = await Monland.up();
  const { check, server } = rows(...await two(k));
  const page = await open(k, PHONE, "/pc", async (p) => {
    await listed(p, { running: [server, check] });
    await p.addInitScript(() => {
      const soon = requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (draw) => (performance.now() > 1500 ? soon(draw) : Number(setTimeout(() => soon(draw), 1500)));
      new MutationObserver(() => document.body.innerText.includes("A deleted mon") && localStorage.setItem("wrong", "1")).observe(document, { childList: true, subtree: true });
    });
  });
  await fold(page, "Monland Full check").waitFor();
  expect(await page.evaluate(() => localStorage.getItem("wrong"))).toBeNull();
  await k.kill();
});

test.concurrent("a command of a deleted mon is in a closed row of its own; red is only what was cut off and a number that is too high; the bar's parts add up to the CPU's number", async () => {
  const k = await Monland.up();
  const [ki, ola] = await two(k);
  const { check, tests, server, late } = rows(ki, ola);
  for (const colorScheme of ["light", "dark"] as const) {
    let its = NOT_YET;
    const page = await open(k, { ...PHONE, colorScheme }, "/pc", async (p) => (its = await listed(p, {
      shares: { cpu: 0.76, memory: 5 * GB, mons: [{ mon: mon_id(ki), cpu: 0.506, memory: GB, submons: [] }, { mon: mon_id(ola), cpu: 0.108, memory: GB, submons: [] }], monland: { cpu: 0.042, memory: GB }, others: { cpu: 0.104, memory: 2 * GB } },
      pc: PC,
      running: [server, { ...late, id: "c6", mon: mon_id("a0000000"), name: "Left behind" }],
      counts: [{ mon: mon_id(ki), n: 4, cut: 1, last: Date.now() }],
      cut: [ended(tests, { $: "cut", restart: true })],
      cuts: 1,
    }, () => ({ rows: [ended(late, { $: "exit", code: 0 }), ended(check, { $: "exit", code: 2 }), ended(tests, { $: "cut", restart: true }), ended({ ...late, id: "c5", name: "Killed one" }, { $: "exit", code: 137, signal: "SIGKILL" })] }))));
    const red = async () => await page.locator(".scroll .text-destructive").allInnerTexts();
    await page.getByText("Ended today").waitFor();
    expect((await red()).map((x) => x.replace(/\d\d:\d\d$/, ""))).toEqual(["1 cut off", "Cut by a PC restart "]);
    await page.getByRole("button", { name: /^Ended today/ }).tap();
    await page.getByRole("button", { name: /^Monland itself/ }).tap();
    await page.getByRole("link", { name: /^Full check .*Exit code 2$/ }).waitFor();
    await page.getByRole("link", { name: /^Killed one .*Killed \(SIGKILL\)$/ }).waitFor();
    expect((await red()).map((x) => x.replace(/\d\d:\d\d$/, ""))).toEqual(["1 cut off", "1 cut off", "Cut by a PC restart "]);
    expect(await page.getByRole("link", { name: "Left behind" }).count()).toBe(0);
    await fold(page, "A deleted mon 1 command").tap();
    expect(await page.getByRole("link", { name: "Left behind" }).count()).toBe(1);
    const used = await page.getByRole("list", { name: "CPU used by" }).getByRole("listitem").allInnerTexts();
    expect(used.map(words)).toEqual(["Monland 51%", "Heron 11%", "Monland itself 4%", "Other programs 10%"]);
    its.page = { ...its.page, pc: { temp: 85, cpu: 1, memory: { total: 10 * GB, free: GB }, disk: { total: 100 * GB, used: 91 * GB, free: 9 * GB } } };
    await until("the hot ones", async () => (await red()).slice(0, 3).join() === "85 °C,9.0 GB,9.0 GB");
    await page.context().close();
  }
  await k.kill();
});

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " what was started outside Monland is asked about in red: It's mine and Stop each ask first and send that one, and Stop says why it couldn't", async () => {
    const k = await Monland.up();
    const since = new Date().setHours(11, 2, 0, 0);
    const [timer, web]: OutsideRow[] = [
      { id: "user nightly-sync.timer", kind: "timer", name: "nightly-sync.timer", since, device: "" },
      { id: "container web", kind: "container", name: "web", since, device: "laptop" },
    ];
    let its = NOT_YET;
    const page = await open(k, { ...as, timezoneId: "UTC" }, "/pc", async (p) => (its = await listed(p, { outside: [timer, web] })));
    const sent: unknown[] = [];
    await page.route("**/api/outside", (route) => {
      sent.push(route.request().postDataJSON());
      its.page = { ...its.page, outside: [web] };
      return sent.length === 1 ? route.fulfill({ json: {} }) : route.fulfill({ status: 409, json: { error: "It no longer runs." } });
    });
    const group = page.locator("section", { has: page.getByRole("heading", { name: "Started outside Monland" }) });
    const row = (name: string) => group.getByRole("button", { name: new RegExp("^" + name) });
    await row("web").waitFor();
    expect(words(await row("nightly-sync.timer").innerText())).toBe("nightly-sync.timer since 11:02 ·Is this yours?");
    expect(words(await row("web").innerText())).toBe("web container ·since 11:02 ·on laptop ·Is this yours?");
    expect(await group.locator(".text-destructive svg").count()).toBe(2);
    expect(await page.getByText("Nothing runs right now.").count()).toBe(0);
    expect(await sideways(page)).toBe(0);

    await row("nightly-sync.timer").click();
    const asked = page.getByRole("alertdialog");
    await asked.getByRole("button", { name: "Not mine" }).click();
    await asked.waitFor({ state: "detached" });
    expect(sent).toEqual([]);
    await row("nightly-sync.timer").click();
    await asked.getByRole("button", { name: "It's mine" }).click();
    await row("nightly-sync.timer").waitFor({ state: "detached" });
    await asked.waitFor({ state: "detached" });
    await until("presses taken", async () => !(await row("web").evaluate((el) => getComputedStyle(el).pointerEvents === "none")));
    await group.getByRole("button", { name: "Stop web" }).click();
    await asked.getByRole("button", { name: "Stop" }).click();
    await page.getByText("It no longer runs.").waitFor();
    expect(sent).toEqual([{ device: "", id: "user nightly-sync.timer", do: "mine" }, { device: "laptop", id: "container web", do: "stop" }]);
    await k.kill();
  }, 60000);
}

test.concurrent("a command's output wraps on a phone, follows its end until the owner scrolls up, and is searched to its first line; it's asked for only while its page is in sight", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  const more = path.join(k.dir, t + "-more");
  const command = "echo needle-" + t + "; seq 1 30000; echo " + "wide".repeat(60) + "; until [ -f " + more + " ]; do sleep 0.1; done; echo after-" + t + "; " + gate(t);
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command, name: "Long " + t }]] });
  await k.tell(t + ": go");
  let asked = 0;
  const page = await open(k, PHONE, "/pc", (p) => p.route("**/api/running/*", (route) => {
    asked++;
    return route.continue();
  }));
  await fold(page, "Monland Long ").tap();
  await page.getByRole("link", { name: "Long " + t }).tap();
  const output = page.getByLabel("Output", { exact: true });
  const near = () => output.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  await until("its end in sight", async () => (await output.innerText()).endsWith("widewide") && await near() < 2);
  expect(await output.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await sideways(page)).toBe(0);

  await page.reload();
  await until("its end in sight again", async () => (await output.innerText()).endsWith("widewide") && await near() < 2);
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((ok) => setTimeout(ok, 500))));
  expect([await near() < 2, await page.getByRole("button", { name: "Go to the end" }).count()]).toEqual([true, 0]);

  await output.evaluate((el) => el.scrollBy(0, -400));
  await page.getByRole("button", { name: "Go to the end" }).waitFor();
  const read = () => output.evaluate((el) => el.scrollTop);
  const at = await read();
  fs.writeFileSync(more, "");
  await until("more printed", async () => (await output.innerText()).includes("after-" + t));
  expect(await read()).toBe(at);
  await page.getByRole("button", { name: "Go to the end" }).tap();
  await until("the end again", async () => await near() < 2);

  await page.getByRole("button", { name: "Find in the output" }).tap();
  await page.getByRole("textbox", { name: "Find in the output" }).fill("NEEDLE-" + t);
  await page.getByText("1 of 1", { exact: true }).waitFor();
  await until("it in sight", () => output.locator("mark").evaluate((el) => {
    const [its, box] = [el.getBoundingClientRect(), el.closest("pre")?.getBoundingClientRect()];
    return box !== undefined && its.top >= box.top && its.bottom <= box.bottom;
  }));

  await page.getByRole("button", { name: "Back to what runs" }).tap();
  await page.getByRole("heading", { name: "This PC" }).waitFor();
  const was = asked;
  await Bun.sleep(2500);
  expect(asked).toBe(was);
  fs.writeFileSync(path.join(box.scratch, k.mon, t), "");
  await k.kill();
}, 60000);

test.concurrent("a command's output is whole after its page is looked away from and back at while an answer is on its way", async () => {
  const k = await Monland.up();
  const { server } = rows(...await two(k));
  let [printed, asked] = ["line 1\n", 0];
  const [asks, answer] = [Promise.withResolvers<true>(), Promise.withResolvers<true>()];
  const page = await open(k, PHONE, "/pc", async (p) => {
    await listed(p, { running: [server] });
    await p.route("**/api/running/*", async (route) => {
      const { searchParams } = new URL(route.request().url());
      if (searchParams.has("before")) {
        return route.abort();
      }
      const [from, text] = [Number(searchParams.get("from") ?? 0), printed];
      if (++asked === 2) {
        asks.resolve(true);
        await answer.promise;
      }
      return route.fulfill({ json: { row: server, command: "make", cwd: "/home/ana/shop", passed: [], programs: [], part: { from, to: text.length, size: text.length, text: text.slice(from) } } });
    });
  });
  await fold(page, "Heron").tap();
  await page.getByRole("link", { name: "Preview server" }).tap();
  await page.getByText("line 1").waitFor();
  printed += "line 2\n";
  await asks.promise;
  await look(page, "hidden");
  await look(page, "visible");
  answer.resolve(true);
  await until("two more answers", () => asked > 4);
  expect(await page.getByLabel("Output", { exact: true }).textContent()).toBe("line 1\nline 2");
  await k.kill();
});

test.concurrent("on a wide screen the list stays beside the command, the first one open until another is picked, and a mon's Running opens its commands the same way", async () => {
  const k = await Monland.up();
  const [ki, ola] = await two(k);
  const { check, tests, server } = rows(ki, ola);
  const page = await open(k, DESK, "/pc", async (p) => {
    await listed(p, { running: [server, check, tests] });
    await p.route("**/api/running/*", (route) => {
      const row = [server, check, tests].find((r) => route.request().url().includes("/" + r.id));
      const text = "output of " + row?.id;
      return route.fulfill({ json: { row, command: "make " + row?.id, cwd: "/home/ana/shop", passed: [{ at: Date.now() - 60e3, updated: true }], programs: ["bun", "bun", "chrome"], part: { from: 0, to: text.length, size: text.length, text } } });
    });
  });
  await page.getByText("output of c3", { exact: true }).waitFor();
  await page.getByText(/^\d\d:\d\d Monland updated, the command went on$/).waitFor();
  await fold(page, "Monland").click();
  await page.getByRole("link", { name: "Browser tests" }).click();
  await page.getByText("output of c2", { exact: true }).waitFor();
  const [list, output] = [await page.getByRole("link", { name: "Browser tests" }).boundingBox(), await page.getByLabel("Output", { exact: true }).boundingBox()];
  expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThan(output?.x ?? 0);
  await page.getByRole("button", { name: /^What it started/ }).click();
  expect(await page.getByText(/^bun × 2$/).count()).toBe(1);
  await page.getByRole("button", { name: "Command and folder" }).click();
  await page.getByText("In /home/ana/shop").waitFor();
  expect(await sideways(page)).toBe(0);
  await page.getByRole("link", { name: "Open in the chat" }).click();
  await page.waitForURL("**/m/" + ki);
  await page.getByRole("complementary", { name: "The mon" }).getByRole("link", { name: "Full check" }).click();
  await page.waitForURL("**/m/" + ki + "/running/c1");
  await page.getByText("output of c1", { exact: true }).waitFor();
  await k.kill();
});

test.concurrent("the home screen's row has the temperature, the CPU and the RAM beside its name at every width, under it with large browser text, red when hot, and doesn't grow as they come", async () => {
  const k = await Monland.up();
  for (const [as, width, text, under] of [[PHONE, 320, 16, false], [PHONE, 390, 16, false], [PHONE, 320, 18, true], [PHONE, 390, 20, true], [PHONE, 390, 24, true], [PHONE, 390, 32, true], [DESK, 1024, 16, false], [DESK, 1024, 32, false], [DESK, 1440, 16, false]] as const) {
    const looks = { now: null as Reading | null };
    const page = await open(k, { ...as, viewport: { width, height: 844 } }, "/", (p) => p.route("**/api/computer", async (route) => {
      await until("numbers to give", () => looks.now !== null, 60000).catch(() => {});
      await route.fulfill({ json: looks.now }).catch(() => {});
    }));
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text } });
    const row = page.getByRole("link", { name: /^This PC/ }).first();
    await until("the row", async () => words(await row.innerText()) === "This PC – Temp – CPU – RAM");
    const high = (await row.boundingBox())?.height;
    looks.now = { ...PC, temp: 100, cpu: 1, memory: { total: GB, free: 0 } };
    await until("the numbers", async () => words(await row.innerText()) === "This PC 100 °C Temp 100% CPU 100% RAM");
    expect(await row.locator(".text-destructive").allInnerTexts()).toEqual(["100 °C", "100%"]);
    const seen = await row.evaluate((el) => {
      const all = document.createRange();
      const [name, ...figures] = [...el.querySelectorAll("span")].filter((x) => x.childElementCount === 0).map((x) => (all.selectNodeContents(x), all.getBoundingClientRect()));
      const { right, bottom } = el.getBoundingClientRect();
      if (name === undefined || name.width === 0) return "no name";
      const below = figures.every((x) => x.top >= name.bottom);
      const whole = figures.every((x) => x.right <= right && x.bottom <= bottom && (below || x.left > name.right));
      const apart = figures.every((a) => figures.every((b) => a === b || b.top !== a.top || b.left < a.left || b.left >= a.right + 2));
      return { below, whole, apart };
    });
    expect([width, text, seen, await sideways(page)]).toEqual([width, text, { below: under, whole: true, apart: true }, 0]);
    expect([width, text, (await row.boundingBox())?.height]).toEqual([width, text, high]);
    await page.context().close();
  }
  await k.kill();
}, 90000);

const pc_row = (page: Page) => page.getByRole("menuitem", { name: /^This PC/ });
const menu = async (page: Page) => words(await pc_row(page).innerText());

async function still(page: Page): Promise<number | undefined> {
  const high = async () => (await page.getByRole("menu").boundingBox())?.height;
  return await until("the menu open", async () => {
    const was = await high();
    await Bun.sleep(100);
    return await high() === was && was;
  });
}

test.concurrent("a mon's menu has the computer's three numbers, red when hot, the disk's as a fourth only once it is nearly full, and no column for a sensor that isn't there; as they come none moves another; a tap opens the page", async () => {
  const k = await Monland.up();
  const looks = { now: null as Reading | null };
  const page = await open(k, PHONE, "/m/" + k.mon, (p) => p.route("**/api/computer", async (route) => {
    await until("numbers to give", () => looks.now !== null, 60000).catch(() => {});
    await route.fulfill({ json: looks.now }).catch(() => {});
  }));
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  const high = await still(page);
  expect(await menu(page)).toBe("This PC – Temp – CPU – RAM");
  looks.now = PC;
  await until("the numbers", async () => await menu(page) === "This PC 63 °C Temp 76% CPU 46% RAM");
  expect(await still(page)).toBe(high);
  const red = () => pc_row(page).locator(".text-destructive").allInnerTexts();
  expect(await red()).toEqual([]);

  looks.now = { ...PC, temp: 88, cpu: 1, disk: { total: 437 * GB, used: 390 * GB, free: 25 * GB } };
  await until("the hot ones", async () => await menu(page) === "This PC 88 °C Temp 100% CPU 46% RAM 94% Disk");
  expect(await red()).toEqual(["88 °C", "94%"]);
  looks.now = { ...PC, temp: null };
  await until("no sensor", async () => await menu(page) === "This PC 76% CPU 46% RAM");
  await pc_row(page).tap();
  await page.getByRole("heading", { name: "This PC" }).waitFor();
  await k.kill();
});

test.concurrent("with very large browser text no number of the menu touches the next or leaves it", async () => {
  const k = await Monland.up();
  for (const [width, text, lines] of [[390, 16, 1], [360, 24, 2], [320, 24, 2], [390, 32, 2]]) {
    const page = await open(k, { ...PHONE, viewport: { width, height: 844 } }, "/m/" + k.mon, (p) => reading(p, { temp: 100, cpu: 1, memory: { total: GB, free: 0 }, disk: { total: GB, used: GB, free: 0 } }));
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text } });
    await page.getByRole("button", { name: "Monland", exact: true }).tap();
    await until("the numbers", async () => await menu(page) === "This PC 100 °C Temp 100% CPU 100% RAM 100% Disk");
    const boxes = await pc_row(page).evaluate((box) => {
      const all = document.createRange();
      return [...box.querySelectorAll(".tabular-nums")].map((el) => (all.selectNodeContents(el), all.getBoundingClientRect())).map(({ left, right, top }) => ({ left, right, top }));
    });
    const edge = await page.getByRole("menu").evaluate((el) => el.getBoundingClientRect().right);
    const close = boxes.filter((a) => a.right > edge || boxes.some((b) => b !== a && b.top === a.top && b.left > a.left && b.left < a.right + 2));
    expect([width, text, new Set(boxes.map((x) => x.top)).size, close]).toEqual([width, text, lines, []]);
    await page.context().close();
  }
  await k.kill();
});

test.concurrent("the computer is measured only while someone looks: again and again with its numbers in sight, and not in a chat on a phone nor in a hidden tab", async () => {
  const k = await Monland.up();
  let looks: Looks = { asked: 0, now: PC };
  const page = await open(k, PHONE, "/m/" + k.mon, async (p) => (looks = await reading(p, PC)));
  const asked = async (ms: number) => {
    const was = looks.asked;
    await Bun.sleep(ms);
    return looks.asked - was;
  };
  await page.getByRole("textbox", { name: "Message Monland" }).waitFor();
  expect(await asked(2500)).toBe(0);
  await page.getByRole("button", { name: "Monland", exact: true }).tap();
  await until("asked, and again", () => looks.asked >= 2);
  await look(page, "hidden");
  await Bun.sleep(200);
  expect(await asked(4500)).toBe(0);
  await look(page, "visible");
  await until("asked at once", () => looks.asked >= 3);
  await k.kill();
});

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " a submon's page has one closed line with what it runs and uses; opened, its commands and the rest of its own add up to that, each command with its Stop, and what ended today opens too", async () => {
    const k = await Monland.up();
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t), description: "Wait at the gate" }]] });
    const s = await k.work("submon", "worker", t + ": work", repo());
    await until("its command", () => waiting(t));
    const mon = mon_id(k.mon);
    const { check, tests } = rows(k.mon, k.mon);
    const own = { submon: submon_id(s.id), submon_name: "worker" };
    const far = { ...check, id: "far", name: "Photo export", ...own, device: "laptop", use: null, away: true };
    const its_tests = { ...tests, ...own, use: { cpu: 0.146, memory: 1.52 * GB } };
    let its = NOT_YET;
    const asks: EndedAsk[] = [];
    const page = await open(k, as, "/m/" + k.mon + "/s/" + s.id, async (p) => (its = await listed(p, {
      shares: { cpu: 0.4, memory: 8 * GB, mons: [{ mon, cpu: 0.3, memory: 4 * GB, submons: [{ submon: own.submon, cpu: 0.172, memory: 2.14 * GB }] }], monland: { cpu: 0.05, memory: GB }, others: { cpu: 0.05, memory: 3 * GB } },
      running: [far, its_tests, { ...check, use: { cpu: 0.05, memory: GB } }],
      counts: [{ mon, submon: own.submon, submon_name: "worker", n: 152, cut: 0, last: Date.now() }, { mon, n: 9, cut: 0, last: Date.now() }],
    }, (ask) => {
      asks.push(ask);
      return { rows: Array.from({ length: 30 }, (_, i) => ended({ ...its_tests, id: "old" + i, name: "Lint " + (i + 1) }, { $: "exit", code: 0 })), more: true };
    })));
    const line = page.getByRole("region", { name: "What it runs" });
    const top = line.getByRole("button", { name: "2 commands · 17% CPU · 2.1 GB" });
    await top.waitFor();
    expect(await top.getAttribute("aria-expanded")).toBe("false");
    expect(await line.getByRole("link").count()).toBe(0);

    await top.click();
    expect(words(await line.getByRole("link", { name: "Browser tests" }).innerText())).toMatch(/^Browser tests 2 min ·15% CPU ·1\.5 GB line of c2$/);
    expect(words(await line.getByRole("link", { name: "Photo export" }).innerText())).toMatch(/^Photo export 9 min ·laptop is offline/);
    expect(words(await line.getByText("worker itself").locator("xpath=ancestor::p").innerText())).toBe("worker itself ·2% CPU ·0.6 GB");
    expect(await line.getByRole("button", { name: /^Stop / }).count()).toBe(2);
    expect(await line.getByRole("link", { name: "Full check" }).count()).toBe(0);
    await line.getByRole("button", { name: "152 ended today" }).click();
    await line.getByRole("link", { name: "Lint 30" }).waitFor();
    const { width = 0, height: full = 0 } = page.viewportSize() ?? {};
    for (const height of [full, 500]) {
      await page.setViewportSize({ width, height });
      const box = await page.getByPlaceholder(/^Message/).boundingBox();
      expect((box?.y ?? Infinity) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
      expect((await page.locator("section.page > .scroll").boundingBox())?.height).toBeGreaterThan(100);
    }
    await page.setViewportSize({ width, height: full });
    expect(asks).toMatchObject([{ by: { mon, submon: s.id } }]);
    expect(await sideways(page)).toBe(0);
    for (const button of await line.getByRole("button").all()) {
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }

    const asked = its.asked;
    await until("asked again while it works", () => its.asked > asked);
    its.page = { ...its.page, running: [] };
    s.open(t);
    await s.status("done");
    await until("no command counted", async () => !(await line.innerText()).includes("2 commands"));
    const done = its.asked;
    await until("asked again while it is still measured", () => its.asked > done + 1);
    its.page = { ...its.page, shares: { cpu: 0.2, memory: 6 * GB, mons: [], monland: { cpu: 0.05, memory: GB }, others: { cpu: 0.05, memory: 3 * GB } } };
    await until("no figure left", async () => !(await line.innerText()).includes("CPU"));
    await Bun.sleep(2500);
    const last = its.asked;
    await Bun.sleep(2500);
    expect(its.asked).toBe(last);
    await k.kill();
  }, 60000);
}

test.concurrent("a lead's page leads to a submon of its that is done while a command it left runs, and its log stays at its end as that line comes", async () => {
  const k = await Monland.up();
  const [t, hand, built] = [tag(), tag(), tag()];
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_ITS_TASK, task: hand + ": work", name: "card-form", model: "haiku-7.1", memory: false }] }]] });
  await fake.next(hand + ": work", { what: "reply", text: built });
  await fake.next(built, { what: "reply", text: Array.from({ length: 60 }, (_, i) => "Step " + (i + 1) + " is done.").join("\n\n") });
  const [lead] = await k.submons({ task: t + ": lead", name: "checkout-lead", lead: true, memory: false });
  const form = await until("its submon", async () => (await k.listed()).find((x) => x.name === "card-form" && x.status === "done"));
  const { tests } = rows(k.mon, k.mon);
  const answer = Promise.withResolvers<true>();
  const page = await open(k, PHONE, "/m/" + k.mon + "/s/" + lead.id, async (p) => {
    await listed(p, { shares: null, running: [{ ...tests, submon: submon_id(form.id), submon_name: "card-form", device: "laptop", use: null }] });
    await p.route("**/api/running?*", async (route) => {
      await answer.promise;
      await route.fallback();
    });
  });
  await page.getByText("Step 60 is done.").waitFor();
  const under = () => page.locator("section.page > .scroll").evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  await until("the log at its end", async () => await under() === 0);
  answer.resolve(true);
  const line = page.getByRole("region", { name: "What it runs" });
  await line.getByRole("button", { name: "1 command" }).click();
  await line.getByRole("link", { name: /^card-form/ }).waitFor();
  expect(await under()).toBe(0);
  await k.kill();
});

test.concurrent("a command's page says the most memory it has had so far, once it ended its average CPU too, and neither when they aren't known", async () => {
  const k = await Monland.up();
  const [ki, ola] = await two(k);
  const { check, server } = rows(ki, ola);
  const page = await open(k, PHONE, "/pc/c1", async (p) => {
    await listed(p, { running: [check] });
    await p.route("**/api/running/*", (route) => {
      const told = { command: "make", cwd: "", passed: [], programs: [], part: null };
      return route.fulfill({ json: route.request().url().includes("/c1") ? { row: check, ...told, most: 4.8 * GB } : route.request().url().includes("/over") ? { row: { ...ended(check, { $: "exit", code: 0 }), id: "over" }, ...told, most: 4.8 * GB, average: 0.12 } : { row: server, ...told, ...(route.request().url().includes("/c3") ? {} : { most: 20e6 }) } });
    });
  });
  const line = async (id: string) => {
    await page.goto(k.url + "/pc/" + id);
    await page.getByRole("heading", { level: 1 }).waitFor();
    return words(await page.getByText(/^(running|took)/).first().locator("xpath=..").innerText());
  };
  expect([await line("c1"), await line("over"), await line("c3"), await line("small")]).toEqual(["running 9 min ·20% CPU ·1.0 GB ·4.8 GB at most so far", "took 9 min ·12% CPU on average ·4.8 GB at most", "running 3 h ·20% CPU ·1.0 GB", "running 3 h ·20% CPU ·1.0 GB ·<0.1 GB at most so far"]);
  await k.kill();
});

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " Stop of a submon names all that ends with it, and what goes on as its computer is offline; one that is done has it while a command it left runs", async () => {
    const k = await Monland.up();
    const [t, hand] = [tag(), tag()];
    await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_ITS_TASK, task: hand + ": work", name: "card-form", model: "haiku-7.1", memory: false }] }]] });
    await fake.next(hand + ": work", { what: "tool", calls: [["Bash", { command: gate(hand), description: "Wait at the gate" }]] });
    const [lead] = await k.submons({ task: t + ": lead", name: "checkout-lead", lead: true, memory: false });
    const form = await until("its submon", async () => (await k.listed()).find((x) => x.name === "card-form"));
    await until("the lead's run over", async () => (await lead.page()).status === "done" && waiting(hand));
    const { check, tests } = rows(k.mon, k.mon);
    const by = { submon: submon_id(form.id), submon_name: "card-form" };
    const its_own = { ...check, submon: submon_id(lead.id), submon_name: "checkout-lead" };
    let its = NOT_YET;
    const listing = Promise.withResolvers<true>();
    const page = await open(k, as, "/m/" + k.mon + "/s/" + lead.id, async (p) => {
      its = await listed(p, { running: [{ ...tests, ...by }] });
      await p.route("**/api/running?*", async (route) => {
        await listing.promise;
        await route.fallback();
      });
    });
    const asked = page.getByRole("alertdialog");
    await page.getByRole("button", { name: "Stop checkout-lead" }).click();
    expect(await asked.getByRole("heading").innerText()).toBe("Stop checkout-lead and all it runs?");
    await asked.getByRole("button", { name: "Cancel" }).click();
    listing.resolve(true);
    const ask = async (name: string) => {
      const n = its.asked;
      await until("two more answers", () => its.asked > n + 1);
      await page.getByRole("button", { name: "Stop " + name }).click();
      const said = [await asked.getByRole("heading").innerText(), words(await asked.getByRole("paragraph").innerText())];
      await asked.getByRole("button", { name: "Cancel" }).click();
      await asked.waitFor({ state: "detached" });
      return said;
    };
    expect(await ask("checkout-lead")).toEqual(["Stop checkout-lead, its 1 submon and 1 command?", "They end at once: card-form, Browser tests. Its folder stays, and a message starts it again."]);
    its.page = { ...its.page, running: [{ ...tests, ...by }, its_own, { ...check, id: "far", name: "Photo export", ...by, device: "laptop", use: null, away: true }] };
    expect(await ask("checkout-lead")).toEqual(["Stop checkout-lead, its 1 submon and 2 commands?", "They end at once: card-form, Browser tests, Full check. Photo export goes on, as laptop is offline. Its folder stays, and a message starts it again."]);
    await k.api("POST", "/api/submons/" + form.id + "/stop");
    its.page = { ...its.page, running: [its_own] };
    await until("its submon's stop shown", async () => await page.getByRole("link", { name: /^card-form.*Stopped/ }).count() === 1);
    await until("the lead, told of it, done again", async () => {
      const { status, runs } = await lead.page();
      return status === "done" && runs.length === 2 && await page.getByText("Done", { exact: true }).count() > 0;
    });
    expect(await ask("checkout-lead")).toEqual(["Stop checkout-lead and its 1 command?", "It ends at once: Full check. Its folder stays, and a message starts it again."]);
    its.page = { ...its.page, running: [] };
    await page.getByRole("button", { name: "Stop checkout-lead" }).waitFor({ state: "detached" });
    await k.kill();
  }, 60000);
}
