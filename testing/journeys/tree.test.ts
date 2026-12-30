import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "playwright-core";
import { parse, rec } from "../../lib/json.ts";
import type { MonRow, SubmonRow } from "../../protocol/app.ts";
import { ENDED_ASK, type EndedRow, type OutsideRow, type Reading, type RunningPage, type RunningRow } from "../../protocol/command.ts";
import { mon_id, submon_id } from "../ids.ts";
import { dead_once_there, drawn, look, rests } from "../press.ts";
import { Monland, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "UTC" };
const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 900 }, timezoneId: "UTC" };
const GB = 2 ** 30;
const MIN = 60e3;
const PC: Reading = { temp: 63, cpu: 0.7, memory: { total: 32 * GB, free: 16 * GB }, disk: { total: 437 * GB, used: 149 * GB, free: 266 * GB } };

type World = { mons: Array<Partial<MonRow> & Pick<MonRow, "id" | "name">>; page: RunningPage; ends: EndedRow[]; asked: number; tell: () => void };

const words = async (at: Locator) => (await at.innerText()).replace(/\s+/g, " ").trim();
const button = (page: Page, name: string) => page.getByRole("button", { name: new RegExp("^" + name) });
const link = (page: Page, name: string) => page.getByRole("link", { name: new RegExp("^" + name.replaceAll(" ·", "\\s*·\\s*")) });
const top = async (at: Locator) => Math.round((await at.boundingBox())?.y ?? -1);

function world(k: Monland): World {
  const now = Date.now();
  const [atlas, nova] = [mon_id(k.mon), mon_id("nova")];
  const submon = (id: string, minutes: number, more: Partial<SubmonRow> = {}): SubmonRow => ({
    id: submon_id(id), name: id, mon: atlas, lead: "", branch: "", task: "Do " + id, model: "", effort: "", script: "", status: "running", limited: null, until: null, meter: null, last: "Says " + id, tool: false, started: now - minutes * MIN, ended: null, at: now, untold: false, next: null, ...more,
  });
  const row = (id: string, minutes: number, cpu: number, by?: string): RunningRow => ({ id, name: id, mon: atlas, device: "", since: now - minutes * MIN, use: { cpu, memory: GB }, last: "line of " + id, ...(by === undefined ? {} : { submon: submon_id(by), submon_name: by }) });
  const use = (cpu: number, gb: number) => ({ cpu, memory: gb * GB });
  return {
    mons : [
      { id: atlas, name: "Atlas", going: 4, submons: [submon("mails", 6), submon("form", 20, { lead: submon_id("checkout") }), submon("booking", 40), submon("checkout", 90)] },
      { id: nova, name: "Nova", going: 1 },
    ],
    page : {
      pc: PC, outside: [], counts: [], cut: [], cuts: 0,
      running : [row("Full check", 9, 0.2), { ...row("Import", 4, 0.05), mon: nova }, row("Browser tests", 3, 0.1, "booking"), row("Types", 2, 0.05, "booking"), row("Form tests", 1, 0.04, "form")],
      shares  : { ...use(0.7, 16), mons: [{ mon: atlas, ...use(0.5, 8), submons: [{ submon: submon_id("booking"), ...use(0.17, 2.5) }, { submon: submon_id("checkout"), ...use(0.01, 0.5) }, { submon: submon_id("form"), ...use(0.05, 1.5) }, { submon: submon_id("mails"), ...use(0.03, 0.5) }] }, { mon: nova, ...use(0.06, 1.5), submons: [] }], monland: use(0.04, 1), others: use(0.1, 5.5) },
    },
    ends : [], asked: 0, tell: () => {},
  };
}

async function context(k: Monland, as: BrowserContextOptions): Promise<BrowserContext> {
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  return ctx;
}

async function open(k: Monland, ctx: BrowserContext, w: World, at: string, before_link?: (page: Page) => Promise<void>): Promise<Page> {
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.routeWebSocket(/\/ws/, (ws) => {
    const server = ws.connectToServer();
    const shown = before_link?.(page) ?? Promise.resolve();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => void shown.then(() => {
      const told = parse(String(m));
      if (!rec(told) || told.$ !== "team") {
        ws.send(m);
        return;
      }
      w.tell = () => ws.send(JSON.stringify({ ...told, mons: w.mons.map((mon) => ({ about: "", picture: "", unread: 0, last: "", busy: false, archived: 0, submons: [], waiting: [], going: 0, ...mon })) }));
      w.tell();
    }));
  });
  await page.route("**/api/running?*", (route) => {
    w.asked++;
    const mon = new URL(route.request().url()).searchParams.get("mon");
    const mine = (x: { mon: string }) => mon === null || x.mon === mon;
    return route.fulfill({ json: { ...w.page, running: w.page.running.filter(mine), outside: mon === null ? w.page.outside : [] } });
  });
  await page.route("**/api/ended?*", (route) => {
    const ask = ENDED_ASK.parse(parse(new URL(route.request().url()).searchParams.get("ask")));
    return route.fulfill({ json: { rows: "ids" in ask ? w.ends.filter((row) => ask.ids.includes(row.id)) : w.ends, more: false, days: 14 } });
  });
  await page.route("**/api/running/*", (route) => {
    const row = [...w.page.running, ...w.ends].find((x) => route.request().url().endsWith("/" + encodeURIComponent(x.id)));
    return row === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json: { row, command: "make", cwd: "", passed: [], programs: [], part: { from: 0, to: 9, size: 9, text: "output of " + row.id } } });
  });
  await page.goto(k.url + at);
  return page;
}

const told = async (w: World) => {
  const was = w.asked;
  await until("two more answers", () => w.asked > was + 1);
};

function submon_now(w: World, id: string, now: Partial<SubmonRow>): void {
  w.mons = w.mons.map((m) => ({ ...m, submons: m.submons?.map((x) => (x.id === id ? { ...x, ...now } : x)) }));
}

function end(w: World, id: string, how: EndedRow["how"]): void {
  w.ends = [...w.ends, ...w.page.running.filter((row) => row.id === id).map(({ use: _, last: __, ...row }) => ({ ...row, at: Date.now(), how }))];
  w.page = { ...w.page, running: w.page.running.filter((row) => row.id !== id) };
}

function use_cpu(w: World, cpu: Record<string, number>): void {
  const { shares, running } = w.page;
  w.page = {
    ...w.page,
    running : running.map((row) => (row.id in cpu && row.use !== null ? { ...row, use: { ...row.use, cpu: cpu[row.id] } } : row)),
    shares  : shares === null ? null : { ...shares, mons: shares.mons.map((m) => ({ ...m, cpu: cpu[m.mon] ?? m.cpu, submons: m.submons.map((x) => ({ ...x, cpu: cpu[x.submon] ?? x.cpu })) })) },
  };
}

const NAMES = ["Atlas", "Nova", "booking", "checkout", "mails", "Browser tests", "Types", "Full check", "Import", "Late one"];

const standing = (page: Page) => page.evaluate((names) => [...document.querySelectorAll<HTMLElement>(".scroll a, .scroll button, .panel a, .panel button")]
  .filter((el) => el.checkVisibility() && !/\/m\/[^/]+$/.test(el.getAttribute("href") ?? "")).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
  .flatMap((el) => names.find((name) => el.textContent.startsWith(name)) ?? []), NAMES);

// presses what stands where a row did, in the very moment the row's new figure is there
async function press_as_it_changes(page: Page, name: string, figure: string): Promise<() => Promise<string>> {
  const got = await page.evaluateHandle(({ name, figure }) => {
    const row = () => [...document.querySelectorAll("a")].find((a) => a.textContent.startsWith(name));
    const box = row()?.getBoundingClientRect();
    const { promise, resolve } = Promise.withResolvers<string>();
    const watch = new MutationObserver(() => {
      if (box !== undefined && row()?.textContent.includes(figure) === true) {
        watch.disconnect();
        const at = document.elementFromPoint(box.x + 60, box.y + box.height / 2);
        at?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        resolve(at?.closest("a")?.textContent ?? "nothing");
      }
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return { promise };
  }, { name, figure });
  return () => got.evaluate(({ promise }) => promise);
}

// whether a row takes no press in the very moment it comes to stand above another
async function dead_once_above(page: Page, upper: string, lower: string): Promise<() => Promise<boolean>> {
  const got = await page.evaluateHandle((names) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const watch = new MutationObserver(() => {
      const [up, low] = names.map((name) => [...document.querySelectorAll("a, .scroll button")].find((el) => el.textContent.startsWith(name)));
      if (up !== undefined && low !== undefined && up.getBoundingClientRect().top < low.getBoundingClientRect().top) {
        watch.disconnect();
        resolve(getComputedStyle(up).pointerEvents === "none");
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return { promise };
  }, [upper, lower]);
  return () => got.evaluate(({ promise }) => promise);
}

for (const [size, as] of [["phone", PHONE], ["wide screen", DESK]] as const) {
  test.concurrent("on a " + size + " This PC has what uses the most on top as someone comes; then only the numbers change, what comes is last, and a press as they change opens the row it was aimed at; a group opened anew has a new order", async () => {
    const k = await Monland.up();
    const w = world(k);
    const page = await open(k, await context(k, as), w, "/pc");
    const press = (at: Locator) => (as === PHONE ? at.tap() : at.click());
    await press(button(page, "Nova"));
    await press(button(page, "Atlas"));
    await press(button(page, "2 commands"));
    await link(page, "Types").waitFor();
    const before = ["Atlas", "booking", "Browser tests", "Types", "checkout", "mails", "Full check", "Nova", "Import"];
    expect(await standing(page)).toEqual(before);
    const rows = before.map((name) => (name === "Atlas" || name === "Nova" ? button(page, name) : link(page, name)));
    const places = async () => await Promise.all(rows.map(top));
    const were = await places();

    const flipped = { [k.mon]: 0.9, nova: 0.95, mails: 0.3, checkout: 0.1, booking: 0.06, Types: 0.05, "Browser tests": 0.01, Import: 0.5 };
    use_cpu(w, flipped);
    await link(page, "mails 6 min ·30% CPU").waitFor();
    await button(page, "Nova Import 95% CPU").waitFor();
    await told(w);
    expect(await places()).toEqual(were);

    const late = await dead_once_there(page, "Late one", "Full check");
    w.page = { ...w.page, running: [{ ...w.page.running[0], id: "Late one", name: "Late one", since: Date.now() - 50 * MIN, use: { cpu: 0.11, memory: GB } }, ...w.page.running] };
    expect(await late()).toBe(true);
    expect(await standing(page)).toEqual(before.toSpliced(7, 0, "Late one"));
    await until("presses taken again", async () => await link(page, "Full check").evaluate((el) => getComputedStyle(el).pointerEvents !== "none"));

    await press(button(page, "2 commands"));
    await link(page, "Types").waitFor({ state: "detached" });
    await press(button(page, "2 commands"));
    await link(page, "Types").waitFor();
    expect(await standing(page)).toEqual(["Atlas", "booking", "Types", "Browser tests", "checkout", "mails", "Full check", "Late one", "Nova", "Import"]);
    await press(button(page, "Atlas"));
    await link(page, "mails").waitFor({ state: "detached" });
    await press(button(page, "Atlas"));
    await link(page, "mails").waitFor();
    expect(await standing(page)).toEqual(["Atlas", "mails", "checkout", "booking", "Types", "Browser tests", "Full check", "Late one", "Nova", "Import"]);

    const pressed = await press_as_it_changes(page, "checkout", "20% CPU");
    use_cpu(w, { ...flipped, checkout: 0.15 });
    expect(await pressed()).toStartWith("checkout");
    await page.waitForURL("**/s/checkout");
    await k.kill();
  }, 60000);

  test.concurrent("on a " + size + " what a mon runs has a new order as someone comes back to it, and holds it while they look; a moment after they left it is by the last figures they saw, so the answer that follows moves nothing", async () => {
    const k = await Monland.up();
    const w = world(k);
    w.page = { ...w.page, running: [...w.page.running, { ...w.page.running[0], id: "Late one", name: "Late one", use: { cpu: 0.02, memory: GB } }] };
    const ctx = await context(k, as);
    await ctx.addInitScript(() => {
      const [now, ahead] = [performance.now.bind(performance), { ms: 0 }];
      performance.now = () => now() + ahead.ms;
      addEventListener("clock", (ev) => ev instanceof CustomEvent && (ahead.ms = Number(ev.detail) - now()));
    });
    const list = "/m/" + k.mon + (as === PHONE ? "/running" : "");
    const page = await open(k, ctx, w, list);
    // a submon's page asks for the figures too, and would know newer ones than the list showed
    await page.route("**/api/running?*", (route) => (page.url().includes("/s/") ? route.fulfill({ status: 500 }) : route.fallback()));
    await link(page, "Late one").waitFor();
    await link(page, "mails").first().waitFor();
    const first = ["booking", "checkout", "mails", "Full check", "Late one"];
    expect(await standing(page)).toEqual(first);

    use_cpu(w, { [k.mon]: 0.95, mails: 0.3, "Late one": 0.21 });
    await link(page, "Late one 9 min ·21% CPU").waitFor();
    expect(await standing(page)).toEqual(first);
    await look(page, "hidden");
    await look(page, "visible");
    const second = ["mails", "booking", "checkout", "Late one", "Full check"];
    await until("the new order", async () => (await standing(page)).join() === second.join());

    const away = async () => {
      const at = await page.evaluate(() => performance.now());
      await link(page, "mails").click();
      await page.getByLabel("Back to what runs").waitFor();
      return at;
    };
    const back = async (at: number) => {
      await page.evaluate((detail) => dispatchEvent(new CustomEvent("clock", { detail })), at);
      await page.goBack();
      await link(page, "mails").waitFor();
    };
    use_cpu(w, { mails: 0.01, booking: 0.05, checkout: 0.1 });
    await link(page, "mails 6 min ·1% CPU").waitFor();
    await until("presses taken again", async () => await link(page, "mails").evaluate((el) => getComputedStyle(el).pointerEvents !== "none"));
    const left = await away();
    use_cpu(w, { booking: 0.4, "Full check": 0.4 });
    await back(left + 1e3);
    const third = ["checkout", "booking", "mails", "Late one", "Full check"];
    await link(page, "booking 40 min ·40% CPU").waitFor();
    expect(await standing(page)).toEqual(third);
    await told(w);
    expect(await standing(page)).toEqual(third);

    await back(await away() + 60e3);
    const fourth = ["booking", "checkout", "mails", "Full check", "Late one"];
    await until("the new order", async () => (await standing(page)).join() === fourth.join());
    await k.kill();
  }, 60000);

  test.concurrent("on a " + size + " presses are held up as what a submon or a deleted mon runs gets a new order, as a command that waited starts and has a line more, and as a submon's line leads to its first command", async () => {
    const k = await Monland.up();
    const w = world(k);
    const row = w.page.running[0];
    const waits: RunningRow = { ...row, id: "Late one", name: "Late one", last: "line of Late one", waits: true, use: null };
    w.page = { ...w.page, running: [...w.page.running, waits, ...["Old build", "Old tests"].map((id, i) => ({ ...row, id, name: id, mon: mon_id("deleted"), use: { cpu: 0.2 - i / 10, memory: GB } }))] };
    const ctx = await context(k, as);
    await ctx.route("**/api/submons/booking*", (route) => route.fulfill({ json: { id: "booking", name: "booking", mon: k.mon, branch: "", status: "running", archived: false, limited: null, runs: [], messages: [], media: [], timers: [], puts: [], links: [], log: [] } }));

    const submon = await open(k, ctx, w, "/m/" + k.mon + "/s/booking");
    await button(submon, "2 commands").click();
    await link(submon, "Types").waitFor();
    const pc = await open(k, ctx, w, "/pc");
    await button(pc, "Atlas").click();
    await button(pc, "A deleted mon").click();
    await link(pc, "Old tests").waitFor();
    const back = async (page: Page, cpu: Record<string, number>, upper: string, lower: string) => {
      await look(page, "hidden");
      use_cpu(w, cpu);
      const dead = await dead_once_above(page, upper, lower);
      await look(page, "visible");
      return await dead();
    };
    expect(await back(pc, { "Old build": 0.01, "Old tests": 0.3 }, "Old tests", "Old build")).toBe(true);
    await rests(pc);

    const started = await dead_once_there(pc, "line of Late one", "Late one");
    w.page = { ...w.page, running: w.page.running.map((x) => (x.id === "Late one" ? { ...x, waits: false, use: { cpu: 0.1, memory: GB } } : x)) };
    expect(await started()).toBe(true);
    await rests(pc);
    const leads = await dead_once_there(pc, "Mail build", "Mail build");
    w.page = { ...w.page, running: [...w.page.running, { ...row, id: "Mail build", name: "Mail build", submon: submon_id("mails"), use: null }] };
    expect(await leads()).toBe(true);
    expect(await back(submon, { booking: 0.4, Types: 0.3, "Browser tests": 0.01 }, "Types", "Browser tests")).toBe(true);
    await k.kill();
  }, 60000);

  test.concurrent("on a " + size + " a mon that starts to answer gets a row under the others, which leads to its chat; it turns grey in its place as the answer ends, and is the same row through another answer and a command", async () => {
    const k = await Monland.up();
    const w = world(k);
    const [full] = w.page.running;
    w.page = { ...w.page, running: w.page.running.filter((row) => row.id !== "Import") };
    const page = await open(k, await context(k, as), w, "/pc");
    const nova = page.getByRole("region", { name: "Nova" });
    const now_nova = (now: Partial<MonRow>) => {
      w.mons = w.mons.map((m) => (m.name === "Nova" ? { ...m, ...now } : m));
      w.tell();
    };
    const face = (mood: string) => nova.locator(".av.s-" + mood).waitFor();
    await button(page, "Atlas").waitFor();
    await rests(page);
    expect(await nova.count()).toBe(0);
    const above = await top(button(page, "Atlas"));

    const came = await dead_once_there(page, "Answering", "Answering");
    now_nova({ busy: true });
    expect(await came()).toBe(true);
    expect(await words(nova)).toBe("Nova Answering 6% CPU 1.5 GB");
    await face("working");
    expect(await nova.getByRole("button").count()).toBe(0);
    const places = async () => [await top(button(page, "Atlas")), await top(nova), await top(button(page, "Ended today"))];
    const were = await places();
    expect(were[0]).toBe(above);
    expect(were[1]).toBeGreaterThan(above);

    now_nova({ busy: false });
    await nova.getByText("Nothing at work").waitFor();
    await face("idle");
    expect(await places()).toEqual(were);
    now_nova({ busy: true });
    await nova.getByText("Answering").waitFor();
    await rests(page);
    const presses_as = (what: "a" | "button") => page.waitForFunction((tag) => {
      const row = document.querySelector("section[aria-label=Nova] " + tag);
      return row === null ? null : getComputedStyle(row).pointerEvents;
    }, what);
    const folds = presses_as("button");
    w.page = { ...w.page, running: [...w.page.running, { ...full, id: "Import", name: "Import", mon: mon_id("nova") }] };
    await button(page, "Nova Import 6% CPU").waitFor();
    expect(await (await folds).jsonValue()).toBe("none");
    now_nova({ busy: false });
    end(w, "Import", { $: "exit", code: 0 });
    await nova.getByText("took").waitFor();
    now_nova({ busy: true });
    await button(page, "Nova Answering").waitFor();
    expect(await places()).toEqual(were);

    await page.reload();
    await nova.getByText("Answering").waitFor();
    await rests(page);
    await button(page, "Atlas").click();
    await button(page, "Atlas").click();
    w.page = { ...w.page, running: [...w.page.running, { ...full, id: "Late one", name: "Late one", mon: mon_id("nova") }] };
    await button(page, "Nova Late one").waitFor();
    await look(page, "hidden");
    w.page = { ...w.page, running: w.page.running.filter((row) => row.id !== "Late one") };
    const leads = presses_as("a");
    await look(page, "visible");
    expect(await (await leads).jsonValue()).toBe("none");
    await rests(page);
    await (as === PHONE ? nova.getByRole("link").tap() : nova.getByRole("link").click());
    await page.waitForURL("**/m/nova");
    await k.kill();
  }, 60000);

  test.concurrent("on a " + size + " This PC has a row for each mon with what is at work in it and its use; opened in place it has its submons, then its own commands, and what is left of it, which add up to its row; it stays so after a reload and in Running, not in another browser", async () => {
    const k = await Monland.up();
    const w = world(k);
    const ctx = await context(k, as);
    const page = await open(k, ctx, w, "/pc");
    const list = page.locator(".scroll").filter({ hasText: "Ended today" });
    const atlas = button(page, "Atlas");
    await atlas.waitFor();
    expect([await words(atlas), await words(button(page, "Nova"))]).toEqual(["Atlas 4 submons, 4 commands 50% CPU 8.0 GB", "Nova Import 6% CPU 1.5 GB"]);
    expect(await atlas.getAttribute("aria-expanded")).toBe("false");
    expect(await link(page, "Full check").count()).toBe(0);

    await atlas.click();
    expect(await words(page.getByRole("region", { name: "Atlas" }))).toBe([
      "Atlas 4 submons, 4 commands 50% CPU 8.0 GB",
      "booking 40 min ·17% CPU ·2.5 GB Do booking 2 commands",
      "checkout 1 h 30 min ·6% CPU ·2.0 GB Do checkout 1 submon, 1 command",
      "mails 6 min ·3% CPU ·0.5 GB Do mails Says mails",
      "Full check 9 min ·20% CPU ·1.0 GB line of Full check",
      "Atlas itself ·4% CPU ·2.0 GB",
    ].join(" "));
    await button(page, "2 commands").click();
    await link(page, "Browser tests 3 min ·10% CPU ·1.0 GB").waitFor();
    await list.getByText("booking itself").waitFor();
    await button(page, "1 submon, 1 command").click();
    await link(page, "form 20 min ·5% CPU ·1.5 GB").waitFor();
    expect(await link(page, "Form tests").count()).toBe(1);
    expect(await list.getByRole("button", { name: /^Stop (checkout|booking|mails|form|Full check|Browser tests|Types)$/ }).count()).toBe(7);
    expect(await list.getByRole("button", { name: "Stop Atlas" }).count()).toBe(0);
    for (const it of [...await list.getByRole("button").all(), ...await list.getByRole("link").all()]) {
      expect((await it.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

    await page.reload();
    await link(page, "Browser tests").waitFor();
    await button(page, "Atlas").click();
    await link(page, "Browser tests").waitFor({ state: "detached" });
    const running = await open(k, ctx, w, "/m/" + k.mon + "/running");
    await running.getByText("Atlas uses 50% CPU and 8.0 GB now.").waitFor();
    expect(await link(running, "Browser tests").count()).toBe(1);
    const other = await open(k, await context(k, as), w, "/m/" + k.mon + "/running");
    await button(other, "2 commands").waitFor();
    expect(await link(other, "Browser tests").count()).toBe(0);
    await k.kill();
  }, 60000);
}

test.concurrent("nothing moves while someone looks: what ends stays grey in its place with its result, what comes is last in its open group and holds the presses up, and a closed group only changes its words; what is over goes as its group closes", async () => {
  const k = await Monland.up();
  const w = world(k);
  const page = await open(k, await context(k, PHONE), w, "/pc");
  await button(page, "Atlas").tap();
  await button(page, "2 commands").tap();
  const rows = ["booking", "Browser tests", "Types", "checkout", "mails", "Full check"].map((name) => link(page, name));
  const places = async () => [...await Promise.all(rows.map(top)), await top(button(page, "Nova"))];
  const before = await places();
  expect(before).toEqual(before.toSorted((a, b) => a - b));

  end(w, "Browser tests", { $: "exit", code: 1 });
  submon_now(w, "mails", { status: "done", ended: Date.now() });
  w.tell();
  await link(page, "Browser tests Exit code 1").waitFor();
  await link(page, "mails Done").waitFor();
  expect(await places()).toEqual(before);
  end(w, "Form tests", { $: "exit", code: 0 });
  await until("told in words only", async () => await button(page, "1 submon").count() === 1);
  expect(await places()).toEqual(before);

  const late = { ...w.page.running[0], id: "Late one", name: "Late one", since: Date.now() - 50 * MIN };
  const dead = () => link(page, "Full check").evaluate((el) => getComputedStyle(el).pointerEvents === "none");
  const dead_then = await dead_once_there(page, "Late one", "Full check");
  w.page = { ...w.page, running: [late, ...w.page.running] };
  expect(await dead_then()).toBe(true);
  expect(await top(link(page, "Late one"))).toBeGreaterThan(await top(link(page, "Full check")));
  expect((await places()).slice(0, -1)).toEqual(before.slice(0, -1));
  await until("presses taken again", async () => !(await dead()));

  await button(page, "1 command").tap();
  await button(page, "1 command").waitFor({ state: "detached" });
  await link(page, "Types").waitFor();
  expect(await link(page, "Browser tests").count()).toBe(0);
  await button(page, "Atlas").tap();
  await button(page, "Atlas").tap();
  await link(page, "Late one").waitFor();
  expect(await link(page, "mails").count()).toBe(0);
  await k.kill();
}, 60000);

test.concurrent("on a phone the rows stay where they are as a command with a long name is stopped, a submon that failed runs again, and a group has nothing left of its own", async () => {
  const k = await Monland.up();
  const w = world(k);
  end(w, "Form tests", { $: "exit", code: 0 });
  submon_now(w, "form", { lead: "", status: "failed", ended: Date.now() - 5 * MIN });
  const long = "One more check with a name so long that it takes a second and a third line on a phone, in each of the languages";
  w.page = { ...w.page, running: [...w.page.running, { ...w.page.running[0], id: long, name: long, since: Date.now() - MIN, submon: submon_id("mails"), submon_name: "mails" }] };
  const page = await open(k, await context(k, PHONE), w, "/pc");
  await button(page, "Atlas").tap();
  await button(page, "2 commands").tap();
  const itself = page.getByText(/^booking itself/);
  const rows = [...["checkout", "booking", "Browser tests", "Types", "form", "mails", "Full check"].map((name) => link(page, name)), itself, button(page, "Nova")];
  await itself.waitFor();
  const places = async () => await Promise.all(rows.map(top));
  const before = await places();

  end(w, "Browser tests", { $: "stopped", by: "owner" });
  end(w, long, { $: "exit", code: 0 });
  submon_now(w, "form", { status: "running", ended: null });
  const { shares } = w.page;
  w.page = { ...w.page, shares: shares === null ? null : { ...shares, mons: shares.mons.map((m) => ({ ...m, submons: m.submons.map((x) => (x.submon === "booking" ? { ...x, cpu: 0.05, memory: GB } : x)) })) } };
  w.tell();
  await link(page, "Browser tests You stopped it").waitFor();
  await button(page, "Says mails").waitFor();
  await page.getByText(/^booking itself · <1% CPU · <0.1 GB$/).waitFor();
  await link(page, "form 20 min").waitFor();
  expect(await places()).toEqual(before);
  await k.kill();
}, 60000);

test.concurrent("what makes a row higher holds the presses up: a usage limit, told whole, the line of a submon that failed as someone came, and what is left of a mon that begins to answer", async () => {
  const k = await Monland.up();
  const w = world(k);
  const { shares, running } = w.page;
  end(w, "Form tests", { $: "exit", code: 0 });
  submon_now(w, "form", { lead: "", status: "failed", ended: Date.now() - 5 * MIN });
  w.page = { ...w.page, shares: shares === null ? null : { ...shares, mons: [] } };
  const page = await open(k, await context(k, PHONE), w, "/m/" + k.mon + "/running");
  await link(page, "form Failed").waitFor();
  const taken = () => until("presses taken again", async () => await link(page, "Full check").evaluate((el) => getComputedStyle(el).pointerEvents !== "none"));

  const limit = await dead_once_there(page, "Usage limit", "Full check");
  submon_now(w, "mails", { limited: "limit", until: Date.now() + 3 * 24 * 60 * MIN });
  w.tell();
  expect(await limit()).toBe(true);
  await taken();
  expect(await page.getByText(/^Usage limit · resets .+:\d\d$/).evaluate((el) => {
    const all = document.createRange();
    all.selectNodeContents(el);
    const end = [...all.getClientRects()].at(-1);
    return end !== undefined && el.contains(document.elementFromPoint(end.right - 2, end.top + end.height / 2));
  })).toBe(true);

  const line = await dead_once_there(page, "Form types", "Full check");
  submon_now(w, "form", { status: "running", ended: null });
  w.page = { ...w.page, running: [...w.page.running, { ...running[0], id: "Form types", name: "Form types", since: Date.now(), submon: submon_id("form"), submon_name: "form" }] };
  w.tell();
  expect(await line()).toBe(true);
  await taken();

  const itself = page.waitForFunction(() => {
    const [own, row] = ["p", "a"].map((what) => [...document.querySelectorAll(what)].find((x) => x.textContent.startsWith(what === "p" ? "Atlas itself" : "Full check")));
    return own === undefined || row === undefined ? null : getComputedStyle(row).pointerEvents;
  });
  w.page = { ...w.page, shares };
  expect(await (await itself).jsonValue()).toBe("none");
  await k.kill();
}, 60000);

test.concurrent("a mon whose own program used the most keeps its rows while someone looks, also once another group is opened and the program is over", async () => {
  const k = await Monland.up();
  const w = world(k);
  const { shares, pc } = w.page;
  w.mons = w.mons.map((m) => (m.name === "Nova" ? { ...m, going: 0 } : m));
  const mons = (cpu: number | null) => (shares === null ? null : { ...shares, mons: [...shares.mons.slice(0, 1).map((m) => ({ ...m, cpu: 0.2, submons: [] })), ...(cpu === null ? [] : [{ mon: mon_id("nova"), cpu, memory: GB, submons: [] }])] });
  w.page = { ...w.page, pc: { ...pc, temp: 85 }, running: [], shares: mons(0.4) };
  const page = await open(k, await context(k, PHONE), w, "/pc");
  await page.getByText(/^Nova itself · 40% CPU/).waitFor();
  w.page = { ...w.page, pc, shares: mons(0.01) };
  await told(w);
  await button(page, "Atlas").tap();
  await link(page, "checkout").waitFor();
  expect(await page.getByText(/^Nova itself/).count()).toBe(1);
  const before = await top(button(page, "Ended today"));
  w.page = { ...w.page, shares: mons(null) };
  await page.getByText("Nova itself", { exact: true }).waitFor();
  expect(await top(button(page, "Ended today"))).toBe(before);
  await k.kill();
}, 60000);

test.concurrent("a server's row fits a phone in one line with its port last, and says that it stays on only without a port", async () => {
  const k = await Monland.up();
  const w = world(k);
  const server: RunningRow = { ...w.page.running[0], since: Date.now() - 185 * MIN, stays: true, use: { cpu: 0.012, memory: 0.3 * GB } };
  w.page = { ...w.page, running: [{ ...server, id: "Preview", name: "Preview", port: 5173 }, { ...server, id: "Worker", name: "Worker" }] };
  const page = await open(k, await context(k, PHONE), w, "/m/" + k.mon + "/running");
  const facts = [link(page, "Preview").getByText("port 5173"), link(page, "Worker").getByText("stays on")].map((at) => at.locator("xpath=ancestor::span[contains(@class, 'block')][1]"));
  expect(await Promise.all(facts.map(words))).toEqual(["3 h ·1% CPU ·0.3 GB ·port 5173", "3 h ·1% CPU ·0.3 GB ·stays on"]);
  for (const at of facts) {
    expect((await at.boundingBox())?.height).toBeLessThan(30);
  }
  await k.kill();
}, 60000);

test.concurrent("a submon's closed line has the name of the one command it runs, also beside one that ended meanwhile, and its latest words once it runs none; words that open nothing lead to its page", async () => {
  const k = await Monland.up();
  const w = world(k);
  const page = await open(k, await context(k, PHONE), w, "/m/" + k.mon + "/running");
  await button(page, "2 commands").waitFor();
  const running = w.page.running;
  w.page = { ...w.page, running: running.map((row) => (row.id === "Types" ? { ...row, waits: true, use: null } : row)) };
  await button(page, "2 commands, 1 waits for room").waitFor();
  w.page = { ...w.page, running };
  await page.getByRole("button", { name: "2 commands", exact: true }).waitFor();
  end(w, "Browser tests", { $: "exit", code: 0 });
  await button(page, "Types").waitFor();
  end(w, "Types", { $: "exit", code: 0 });
  await button(page, "Says booking").waitFor();
  await link(page, "Says mails").tap();
  await page.waitForURL("**/s/mails");
  await k.kill();
}, 60000);

test.concurrent("with a mouse what is over goes as it leaves the list, also after a press in the field that finds a command", async () => {
  const k = await Monland.up();
  const w = world(k);
  const page = await open(k, await context(k, DESK), w, "/pc");
  await button(page, "Atlas").click();
  await button(page, "Ended today").click();
  await page.getByRole("textbox", { name: "Find a command" }).click();
  end(w, "Full check", { $: "exit", code: 0 });
  await link(page, "Full check \\d\\d:\\d\\d ·took 9 min").waitFor();
  await link(page, "Full check").hover();
  await told(w);
  expect(await link(page, "Full check").count()).toBe(1);
  await page.getByLabel("Output", { exact: true }).hover();
  await link(page, "Full check").waitFor({ state: "detached" });
  await k.kill();
}, 60000);

test.concurrent("a submon that failed stands under its closed mon as the page opens, also where a team kept from before is shown first, and once it runs again its row says so; one that fails meanwhile is told in red words alone, and so is all trouble in a group closed by hand, also on the next visit", async () => {
  const k = await Monland.up();
  const w = world(k);
  submon_now(w, "mails", { status: "failed", ended: Date.now() - 5 * MIN });
  submon_now(w, "form", { name: "form-with-all-its-fields-checked" });
  const page = await open(k, await context(k, PHONE), w, "/pc", (at) => button(at, ".* commands").waitFor());
  const [atlas, nova] = [button(page, "Atlas"), button(page, "Nova")];
  await link(page, "mails Failed \\d\\d:\\d\\d ·ran 1 min").waitFor();
  expect([await words(atlas), await page.locator(".scroll .text-destructive").count()]).toEqual(["Atlas 3 submons, 4 commands 50% CPU 8.0 GB", 1]);
  const before = await top(nova);

  submon_now(w, "form", { status: "failed", ended: Date.now() });
  w.tell();
  await until("in words", async () => await words(atlas) === "Atlas form-with-all-its-fields-checked failed 50% CPU 8.0 GB");
  expect([await top(nova), await link(page, "form").count()]).toEqual([before, 0]);
  submon_now(w, "mails", { status: "running", started: Date.now(), ended: null });
  w.tell();
  await link(page, "mails at work again").waitFor();
  submon_now(w, "mails", { status: "failed", ended: Date.now() + 1000 });
  w.tell();
  await link(page, "mails Failed").waitFor();

  await atlas.tap();
  await atlas.tap();
  await until("both in words", async () => await words(atlas) === "Atlas mails failed and 1 more 50% CPU 8.0 GB");
  expect(await link(page, "mails").count()).toBe(0);
  await page.reload();
  await until("still in words", async () => await words(atlas) === "Atlas mails failed and 1 more 50% CPU 8.0 GB");
  expect(await link(page, "mails").count()).toBe(0);

  await page.goto(k.url + "/m/" + k.mon + "/running");
  await link(page, "form-with-all-its-fields-checked Failed").waitFor();
  expect(await words(button(page, "1 command"))).toBe("1 command");
  await page.close();
  await k.kill();
}, 60000);

// This PC as a page opens that has the team only from the browser's copy, mons, until link is over
async function open_before_link(k: Monland, w: World, mons: World["mons"], link: (page: Page) => Promise<void>): Promise<Page> {
  const ctx = await context(k, PHONE);
  const before = await open(k, ctx, { ...w, mons }, "/pc");
  await before.waitForFunction(() => localStorage.getItem("monland.team")?.includes("booking"));
  await before.close();
  await ctx.addInitScript(() => {
    const find = document.getElementById.bind(document);
    document.getElementById = (id) => (id === "opening" ? null : find(id));
    localStorage.setItem("monland.folds", JSON.stringify({ "long gone": "open" }));
  });
  const page = await open(k, ctx, w, "/pc", link);
  await page.waitForFunction(() => localStorage.getItem("monland.folds") === "{}");
  await drawn(page);
  return page;
}

test.concurrent("a mon that a team kept from before lacks stands by what it uses once the server's own team is there, and presses rest as it comes", async () => {
  const k = await Monland.up();
  const w = world(k);
  use_cpu(w, { nova: 0.95 });
  let dead = () => Promise.resolve(false);
  const page = await open_before_link(k, w, w.mons.slice(0, 1), async (at) => {
    await button(at, "Atlas").waitFor();
    dead = await dead_once_above(at, "Nova", "Atlas");
  });
  expect(await standing(page)).toEqual(["Nova", "Atlas"]);
  expect(await dead()).toBe(true);
  await page.close();
  await k.kill();
}, 60000);

test.concurrent("a server's own team that brings nothing new moves nothing, whatever the figures are by then", async () => {
  const k = await Monland.up();
  const w = world(k);
  const page = await open_before_link(k, w, w.mons, async (at) => {
    await button(at, "Atlas").waitFor();
    use_cpu(w, { nova: 0.95 });
    await button(at, "Nova Import 95% CPU").waitFor();
  });
  expect(await standing(page)).toEqual(["Atlas", "Nova"]);
  await page.close();
  await k.kill();
}, 60000);

test.concurrent("too hot, the one thing that uses the most CPU stands under its closed mon with its Stop, as the page opens; when it cools down the row stays, and says it did", async () => {
  const k = await Monland.up();
  const w = world(k);
  const cool = w.page.pc;
  w.page = { ...w.page, pc: { ...cool, temp: 85 } };
  const page = await open(k, await context(k, PHONE), w, "/pc");
  await page.getByText("Uses the most CPU now").waitFor();
  await link(page, "Full check 9 min ·20% CPU ·1.0 GB").waitFor();
  expect(await page.getByRole("button", { name: "Stop Full check" }).count()).toBe(1);
  expect(await page.locator(".scroll .text-destructive").allInnerTexts()).toEqual(["85 °C", "50% CPU", "Uses the most CPU now", "20% CPU"]);
  const before = await top(button(page, "Nova"));
  await page.clock.install();
  w.page = { ...w.page, pc: cool };
  await told(w);
  await page.clock.runFor(32e3);
  await page.getByText("Used the most CPU").waitFor();
  expect([await page.locator(".scroll .text-destructive").count(), await top(button(page, "Nova"))]).toEqual([0, before]);
  await k.kill();
}, 60000);

test.concurrent("too hot on a wide screen, the command that stands under its closed mon is marked and not the mon; of a submon that uses the most as a whole its own program is not red", async () => {
  const k = await Monland.up();
  const w = world(k);
  w.page = { ...w.page, pc: { ...w.page.pc, temp: 85 } };
  const page = await open(k, await context(k, DESK), w, "/pc");
  await page.getByText("output of Full check").waitFor();
  const marked = (at: Locator) => at.evaluate((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)");
  await page.getByText("Uses the most CPU now").waitFor();
  expect([await marked(link(page, "Full check").locator("..")), await marked(button(page, "Atlas"))]).toEqual([true, false]);

  const cpu = new Map([["Full check", 0.1], ["Browser tests", 0.08], ["Types", 0.07]]);
  w.page = { ...w.page, running: w.page.running.map((row) => ({ ...row, use: { cpu: cpu.get(row.id) ?? 0.01, memory: GB / 2 } })) };
  await button(page, "Atlas").click();
  await button(page, "2 commands").click();
  await until("the submon's figure in red", async () => (await page.locator(".scroll .text-destructive").allInnerTexts()).join() === "85 °C,50% CPU,17% CPU");
  await k.kill();
}, 60000);

test.concurrent("where nothing tells who uses what the rows are there without figures, a command on a computer that is offline says so, and with nothing at work the page does; what was started outside Monland keeps its place once answered", async () => {
  const k = await Monland.up();
  const w = world(k);
  const timer: OutsideRow = { id: "user sync.timer", kind: "timer", name: "sync.timer", since: null, device: "" };
  w.page = { ...w.page, shares: null, outside: [timer], running: w.page.running.map((row) => ({ ...row, use: null, ...(row.name === "Import" ? { device: "laptop", away: true } : {}) })) };
  const page = await open(k, await context(k, PHONE), w, "/pc");
  await button(page, "Nova").waitFor();
  expect([await words(button(page, "Atlas")), await words(button(page, "Nova"))]).toEqual(["Atlas 4 submons, 4 commands", "Nova Import ·laptop is offline"]);
  w.mons = w.mons.map((m) => (m.name === "Nova" ? { ...m, busy: true } : m));
  w.page = { ...w.page, running: w.page.running.filter((row) => row.id !== "Import") };
  await page.reload();
  const answers = page.getByRole("region", { name: "Nova" });
  await answers.waitFor();
  expect(await words(answers)).toBe("Nova Answering");

  await page.route("**/api/outside", (route) => {
    w.page = { ...w.page, outside: [] };
    return route.fulfill({ json: {} });
  });
  await button(page, "sync.timer").tap();
  await page.getByRole("alertdialog").getByRole("button", { name: "It's mine" }).tap();
  await page.getByText("It's yours").waitFor();
  w.mons = w.mons.map((m) => ({ ...m, submons: [], going: 0, busy: false }));
  w.page = { ...w.page, running: [] };
  await page.reload();
  await page.getByText("Nothing runs right now.").waitFor();
  expect(await page.getByText("sync.timer").count()).toBe(0);
  await k.kill();
}, 60000);

test.concurrent("on a wide screen the closed row of the command being read is marked, its output stays beside the list, and the keyboard opens and closes a group without losing its place", async () => {
  const k = await Monland.up();
  const w = world(k);
  const page = await open(k, await context(k, DESK), w, "/pc");
  const atlas = button(page, "Atlas");
  const marked = (at: Locator) => at.evaluate((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)");
  await page.getByText("output of Full check").waitFor();
  expect([await marked(atlas), await marked(button(page, "Nova"))]).toEqual([true, false]);
  await atlas.focus();
  await page.keyboard.press("Enter");
  await link(page, "Full check").waitFor();
  expect([await marked(atlas), await atlas.getAttribute("aria-expanded"), await atlas.evaluate((el) => el === document.activeElement)]).toEqual([false, "true", true]);
  await page.keyboard.press("Tab");
  expect(await link(page, "booking").evaluate((el) => el === document.activeElement)).toBe(true);
  await told(w);
  expect(await link(page, "booking").evaluate((el) => el === document.activeElement)).toBe(true);
  await atlas.focus();
  await page.keyboard.press("Space");
  await link(page, "Full check").waitFor({ state: "detached" });
  await page.getByText("output of Full check").waitFor();

  await atlas.click();
  await link(page, "Says mails").focus();
  const run = (name: string) => {
    w.page = { ...w.page, running: [...w.page.running, { ...w.page.running[0], id: name, name, since: Date.now(), submon: submon_id("mails"), submon_name: "mails" }] };
  };
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  run("Mail tests");
  await until("the focus on its command", async () => await focused() === "Mail tests");
  run("Mail types");
  await until("the focus on its commands", async () => await focused() === "2 commands");
  await k.kill();
}, 60000);

test.concurrent("Running says that its mon answers with nothing else at work, and that nothing runs once it has answered", async () => {
  const k = await Monland.up();
  const w = world(k);
  w.mons = [{ id: mon_id(k.mon), name: "Atlas", busy: true }];
  w.page = { ...w.page, running: [] };
  const page = await open(k, await context(k, PHONE), w, "/m/" + k.mon + "/running");
  await page.getByText("Answering, with nothing else at work.").waitFor();
  w.mons = [{ id: mon_id(k.mon), name: "Atlas" }];
  w.tell();
  await page.getByText("Nothing runs right now.").waitFor();
  await k.kill();
}, 60000);

test.concurrent("a command that ended while its page was left isn't the one shown on the way back", async () => {
  const k = await Monland.up();
  const w = world(k);
  const page = await open(k, await context(k, DESK), w, "/pc");
  await page.getByText("output of Full check").waitFor();
  await link(page, "Nova").first().click();
  await page.waitForURL("**/m/nova");
  end(w, "Full check", { $: "exit", code: 0 });
  await link(page, "This PC").first().click();
  await page.getByText("output of Import").waitFor();
  await k.kill();
}, 60000);
