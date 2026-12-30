import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { fake, gate, Monland, tag, until, waiting, type Submon } from "../rig.ts";
import { mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

async function open(k: Monland, at: string, width: number): Promise<Page> {
  const ctx = await k.context(browser, { viewport: { width, height: 844 }, deviceScaleFactor: 2, isMobile: width < 1000, hasTouch: width < 1000 });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + at);
  return page;
}

type Does = { says?: string; result?: object; steps?: string[]; fails?: true };

// one on a task: at a command until the test lets it go, unless it says or fails
async function works(k: Monland, name: string, todo: object, { says, result, steps, fails }: Does = {}): Promise<{ submon: Submon; go: () => void }> {
  const t = tag();
  const notes = steps === undefined && result === undefined ? [] : [["todo__steps", { action: steps === undefined ? "show" : "add", items: steps?.map((text, k) => ({ text, state: k === 0 ? "done" : "open" })), result }]] as [string, object][];
  if (fails === true) {
    // (it asks again without streaming)
    await fake.next(t, { what: "error", kind: "no-model", reset: 0 });
    await fake.next(t, { what: "error", kind: "no-model", reset: 0 });
  } else if (says === undefined) {
    await fake.next(t, { what: "tool", calls: [...notes, ["Bash", { command: gate(t) }]] });
  } else {
    await fake.next(t, { what: "tool", calls: [...notes, ["Bash", { command: "echo " + t }]] });
    await fake.next(t, { what: "reply", text: says });
  }
  const [submon] = await k.submons({ name, todo, task: t + ": work" });
  await until(name + " there", async () => (fails === true || says !== undefined ? (await submon.page()).status !== "running" : waiting(t)));
  return { submon, go: () => submon.open(t) };
}

for (const width of [390, 1440]) {
  test.concurrent("the owner sees on a mon's list who works on a task, on its page what came of each, and goes to a submon and from there back to its task, at " + width + " px", async () => {
    const k = await Monland.up();
    await mon_lists(k, { action: "add", items: [{ text: "Guests change their own booking", links: [{ name: "PR 74", url: "https://example.com/pull/74" }] }, { text: "Search answers" }, { text: "Write to the bank", state: "doing" }] });
    await works(k, "booking-build", { on: 1, as: "Builder" }, { says: "Change and cancel both work. Two tests cover it." });
    await works(k, "booking-review", { on: "#1", as: "Review" }, { says: "## Findings\n\nA change after midnight lands a day off.", result: { line: "2 faults", ok: false } });
    await works(k, "search-build", { on: "search answers", as: "Builder" }, { fails: true });
    const { submon, go } = await works(k, "booking-fix", { on: 1, as: "Fix" }, { steps: ["Read the faults", "Fix the day"] });

    const page = await open(k, "/m/" + k.mon + "/todo", width);
    const row = (id: number) => page.locator("[data-slot=item]").filter({ hasText: "#" + id });
    await row(1).getByText("Fix, < 1 min").waitFor();
    await row(2).getByText(/^Builder failed at \d\d:\d\d, nothing else runs$/).waitFor();
    await row(3).getByText("Nothing runs", { exact: true }).waitFor();

    await row(1).getByText("Guests change their own booking").click();
    const parts = page.getByRole("button", { name: /^Open: (?:Builder|Review|Fix), / });
    await parts.nth(2).waitFor();
    expect(await parts.evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")))).toEqual(["Open: Builder, Done", "Open: Review, 2 faults", "Open: Fix, Running"]);
    await page.getByText("Change and cancel both work.", { exact: true }).waitFor();
    await page.getByText("A change after midnight lands a day off.", { exact: true }).waitFor();
    await page.getByText("Step 2 of 2: Fix the day").waitFor();
    expect(await page.getByRole("link", { name: "PR 74" }).getAttribute("href")).toBe("https://example.com/pull/74");

    await page.getByRole("button", { name: "Open: Fix, Running" }).click();
    await page.waitForURL("**/s/" + submon.id);
    await page.getByRole("button", { name: "Open its task: Guests change their own booking" }).click();
    await page.waitForURL("**/todo/1");
    go();
    await page.getByRole("button", { name: "Open: Fix, Done" }).waitFor();
    await k.kill();
  }, 60000);
}

test.concurrent("in what runs and on its page a submon says its task by the title it has now, with its number", async () => {
  const k = await Monland.up();
  const { submon } = await works(k, "booking-fix", { on: "Guests change a booking", as: "Fix" });
  const page = await open(k, "/m/" + k.mon + "/running", 390);
  await page.getByText("Guests change a booking #1", { exact: true }).waitFor();
  await mon_lists(k, { action: "update", items: [{ id: 1, text: "Guests change their own booking" }] });
  await page.reload();
  await page.getByText("Guests change their own booking #1", { exact: true }).waitFor();
  await page.goto(k.url + "/m/" + k.mon + "/s/" + submon.id);
  await page.getByRole("button", { name: "Open its task: Guests change their own booking" }).waitFor();
  await k.kill();
});
