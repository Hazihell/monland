import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page, type Route } from "playwright-core";
import { get } from "../../lib/json.ts";
import { click_after, double_press_lasts, drawn, rests, server_held, takes_press } from "../press.ts";
import { chat, fake, Monland, said, tag, until } from "../rig.ts";
import { feature } from "../spec.ts";
import { app_call, items, items_of, mon_lists } from "../todo.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

async function phone(k: Monland, more: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await k.context(browser, { viewport: { width: 412, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ...more });
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((key) => localStorage.setItem(key, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

async function presses(what: Locator): Promise<void> {
  await takes_press(what);
  await what.click();
}

async function edits(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: "Open: " + text }).press("Enter");
  await page.getByRole("button", { name: "Edit the text" }).click();
}

// for a page with no service worker: one that takes a slow page over as this is set lets its calls past it
async function called(page: Page, name: string, does: (route: Route) => unknown): Promise<void> {
  await page.route("**/api/addons/todo/call", (route) => (get(route.request().postDataJSON(), "name") === name ? does(route) : route.fallback()));
}

test.concurrent("the owner opens a mon's todo list from its menu, ticks what it works on, adds and edits items, and the list stays after a reload", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: "Rotate the keys", state: "doing" }, { text: "Tell the team", topic: "ops" }, { text: "Write the notes" }] }]] });
  await k.tell(t + ": plan");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon);

  await page.getByRole("button", { name: "Monland", exact: true }).click();
  await page.getByRole("menuitem", { name: "Todo 3 open" }).click();
  await page.getByRole("button", { name: "All", exact: true, pressed: true }).waitFor();
  await page.getByRole("group", { name: "ops" }).getByRole("checkbox", { name: "Open: Tell the team" }).waitFor();
  await page.getByRole("checkbox", { name: "Doing: Rotate the keys" }).click();
  await page.getByRole("checkbox", { name: "Done: Rotate the keys" }).waitFor();
  await page.getByRole("textbox", { name: "Add a task" }).fill("Book the room");
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "Open: Book the room" }).waitFor();
  await page.getByText("Write the notes", { exact: true }).click();
  await page.getByRole("button", { name: "Edit the text" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Forget this");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("heading", { name: "Write the notes", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Edit the text" }).press("Enter");
  await page.getByRole("textbox", { name: "Title" }).fill("Write the release notes");
  await page.getByRole("textbox", { name: "Topic", exact: true }).fill("ops");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("heading", { name: "Write the release notes" }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("group", { name: "ops" }).getByRole("checkbox", { name: "Open: Write the release notes" }).waitFor();

  await page.reload();
  const all = page.getByRole("checkbox");
  await all.first().waitFor();
  const names = () => all.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(await names()).toEqual(["Open: Tell the team", "Open: Write the release notes", "Open: Book the room"]);
  await page.getByRole("button", { name: "History, 1 done" }).click();
  await page.getByRole("button", { name: "Open: Rotate the keys" }).waitFor();
  await k.kill();
});

test.concurrent("on a phone the owner taps how many items wait on them at the top of a mon's chat, answers each in a list of those alone, and goes back to the chat", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Approve the release", state: "waiting", need: "Yes or no?" }, { text: "Pick a name", state: "waiting", need: "Yes or no?" }, { text: "Write the notes" }] });
  const page = await phone(k);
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
  expect(await names()).toEqual(["Done: Approve the release", both[1]]);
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
  await mon_lists(k, { action: "add", items: [{ text: "Approve the release", state: "waiting", need: "Yes or no?" }, { text: "Write the notes" }] });
  const page = await phone(k);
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

test.concurrent("with only what waits on the owner shown, an item ticked leaves the others where they are", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: ["Pay the invoice", "Delete the old backups", "Pick a name"].map((text) => ({ text, state: "waiting", need: "Yes or no?" })) });
  const page = await phone(k);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon + "/todo?needs=1");
  const first = page.getByRole("checkbox", { name: "Waiting: Pay the invoice" });
  const second = page.getByRole("checkbox", { name: "Waiting: Delete the old backups" });
  await first.waitFor();
  const at = await second.boundingBox();
  await first.click();
  await page.getByRole("checkbox", { name: "Done: Pay the invoice" }).waitFor();
  await page.getByRole("button", { name: "Needs you 2" }).waitFor();
  expect(await second.boundingBox()).toEqual(at);
  await second.click();
  await page.getByRole("button", { name: "Needs you 1" }).waitFor();
  await k.kill();
});

async function linked(width: number) {
  const k = await Monland.up();
  const t = tag();
  const heron = String(get(get((await k.api("POST", "/api/mons", { name: "Heron", about: "Watches herons.", prompt: "You are Heron." })).json, "mon"), "id"));
  const add = (mon: string, items: object[]) => mon_lists(k, { action: "add", items }, mon);
  await add(k.mon, [...Array.from({ length: 30 }, (_, n) => ({ text: "Chapter " + (n + 1) })), { text: "The old cover", state: "done" }, { text: "Sign in", spec: feature(["It is free."]) }]);
  await add(heron, Array.from({ length: 30 }, (_, n) => ({ text: "Nest " + (n + 1) })));
  const links = { chapter: [k.mon, 25], cover: [k.mon, 31], spec: [k.mon, 32], gone: [k.mon, 99], nest: [heron, 25] };
  await fake.next(t + ": links", { what: "reply", text: Object.entries(links).map(([name, [mon, id]]) => "[the " + name + "](/m/" + mon + "/todo#" + id + ")").join(" and ") });
  await k.tell(t + ": links");
  const page = await phone(k);
  await page.setViewportSize({ width, height: 844 });
  await page.goto(k.url + "/m/" + k.mon);
  const link = (name: keyof typeof links) => page.getByRole("region", { name: "Messages" }).locator(`a[href="/m/${links[name].join("/todo#")}"]`);
  await link("spec").waitFor();
  const at = () => page.evaluate(() => location.pathname + location.hash);
  const row = (text: string) => page.locator("[data-slot=item]").filter({ has: page.locator(`[role=checkbox][aria-label$=": ${text}"]`) });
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
    await page.getByRole("button", { name: width < 1280 ? "Back" : "Back to the chat", exact: true }).click();
    await link("spec").waitFor();
    expect(await at()).toBe("/m/" + k.mon);

    await page.goto(k.url + "/m/" + k.mon + "/todo#32");
    await presses(approve);
    await until("the mon told", async () => await said(k, "I approve the spec, go ahead: [Todo 32: Sign in](/m/" + k.mon + "/todo#32)") === 1);
    await k.kill();
  }, 60000);

  test.concurrent("a link to any other item opens the list with that item in sight and lit for a moment, each time it is pressed, at " + width + " px", async () => {
    const { k, page, link, at, row, meant, chat_again } = await linked(width);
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
    await k.kill();
  });

  test.concurrent("a task with details opens on its page, where they stand, from the list and by a link, at " + width + " px", async () => {
    const { k, page, link, chat_again } = await linked(width);
    await mon_lists(k, { action: "update", items: [{ id: 25, note: "It ends at the lighthouse." }] });
    await link("chapter").click();
    await page.getByText("It ends at the lighthouse.").waitFor();
    await page.waitForURL("**/m/" + k.mon + "/todo/25");
    await chat_again();
    await page.goto(k.url + "/m/" + k.mon + "/todo");
    await page.getByText("Chapter 25", { exact: true }).click();
    await page.getByText("It ends at the lighthouse.").waitFor();
    expect(await page.getByRole("dialog").count()).toBe(0);
    await k.kill();
  });

  test.concurrent("a link to an item of another mon opens the list with that item in sight and lit for a moment, and the item's page once it has a spec, at " + width + " px", async () => {
    const { k, heron, page, link, at, meant, chat_again } = await linked(width);
    await link("nest").click();
    await meant("Nest 25", "Nest 24");
    expect(await at()).toBe("/m/" + heron + "/todo#25");
    await chat_again();
    await mon_lists(k, { action: "update", items: [{ id: 25, spec: feature(["It is dry."]) }] }, heron);
    await link("nest").click();
    await page.getByRole("button", { name: "Approve" }).waitFor();
    expect(await at()).toBe("/m/" + heron + "/todo/25");
    await k.kill();
  });

  test.concurrent("in a list opened by a link to an item, two items ticked one right after the other are both done, and no other, at " + width + " px", async () => {
    const k = await Monland.up();
    await mon_lists(k, { action: "add", items: ["Pay the invoice", "Pick a name", "Approve the release"].map((text) => ({ text, state: "waiting", need: "Yes or no?" })) });
    const page = await phone(k);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(k.url + "/m/" + k.mon + "/todo#1");
    const spots = [await middle(page.getByRole("checkbox", { name: "Waiting: Pay the invoice" })), await middle(page.getByRole("checkbox", { name: "Waiting: Pick a name" }))];
    for (const { x, y } of spots) {
      await (width < 1000 ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await Bun.sleep(300);
    }
    await until("both ticked", async () => (await items(k)).filter((i) => i.state === "done").length === 2, 5000);
    expect((await items(k)).find((i) => i.state !== "done")).toMatchObject({ id: 3, state: "waiting" });
    await k.kill();
  });

  test.concurrent("the address of an item in the list does what a link to it does, typed, reloaded or pressed on the list itself, with less motion too, one of a done item opens its page and one of an item that is gone says so, at " + width + " px", async () => {
    const { k, page, link, at, meant, chat_again } = await linked(width);
    await link("gone").click();
    await page.getByText("This task is gone.").waitFor();
    await chat_again();
    await link("cover").click();
    await page.getByRole("heading", { name: "The old cover" }).waitFor();
    expect(await at()).toBe("/m/" + k.mon + "/todo/31");
    await mon_lists(k, { action: "update", items: [{ id: 30, text: "Like [the first](/m/" + k.mon + "/todo#1)" }] });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(k.url + "/m/" + k.mon + "/todo#25");
    await meant("Chapter 25", "Chapter 24");
    await page.reload();
    await meant("Chapter 25", "Chapter 24");
    for (let n = 0; n < 2; n++) {
      await page.getByRole("link", { name: "#1 Chapter 1" }).click();
      await meant("Chapter 1", "Chapter 2");
    }
    await k.kill();
  }, 60000);
}

for (const width of [390, 1024]) {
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
    await row("Sign in").getByText("Spec to approve, ").click();
    await back();
    await mon_lists(k, { action: "update", items: [{ id: 25, spec: feature(["It is dry."]) }] });
    await row("Chapter 25").getByText("Spec to approve, 1 line").click();
    await page.getByRole("button", { name: "Approve" }).waitFor();
    await page.reload();
    await back();
    await mon_lists(k, { action: "update", items: [{ id: 30, text: "Like [the first](/m/" + k.mon + "/todo#1)" }] });
    await page.getByRole("link", { name: "#1 Chapter 1" }).click();
    await meant("Chapter 1", "Chapter 2");
    await page.goBack();
    await meant("Chapter 25", "Chapter 24");
    expect(await at()).toBe("/m/" + k.mon + "/todo#25");
    await k.kill();
  }, 60000);
}

for (const width of [390, 1440]) {
  for (const [which, id] of [["the linked item", 25], ["the linked item, not in the browser's list yet,", 33]] as const) {
    test.concurrent("in a list a link opened the page stays, with what was typed, as the server's list comes with a spec on " + which + " once the owner types a new item, by keyboard alone, at " + width + " px", async () => {
      const { k, page, row } = await linked(width);
      const list = "/m/" + k.mon + "/todo";
      await page.goto(k.url + list);
      await row("Chapter 1").waitFor();
      await page.goto("about:blank");
      const spec = feature(["It is dry."]);
      await mon_lists(k, id === 33 ? { action: "add", items: [{ text: "Chapter 33", spec }] } : { action: "update", items: [{ id, spec }] });
      const come = Promise.withResolvers<undefined>();
      await page.routeWebSocket(/\/ws/, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((msg) => void come.promise.then(() => ws.send(msg)));
      });
      await page.goto(k.url + list + "#" + id);
      await row("Chapter 24").waitFor();
      const field = page.getByRole("textbox", { name: /^(Add a task|Title)$/ });
      await until("the field reached", async () => {
        await page.keyboard.press("Tab");
        return field.evaluate((el) => el === document.activeElement);
      });
      await page.keyboard.type("In new words");
      come.resolve(undefined);
      await row("Chapter " + id).getByText("Spec to approve, 1 line", { exact: true }).waitFor({ state: "attached", timeout: 5000 });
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
    await mon_lists(k, { action: "update", items: [{ id: 25, spec: feature(["It is dry."]) }] });
    const { heard, drawn_with } = await server_held(page);
    await page.goto(k.url + list + "#25");
    await row("Chapter 24").waitFor();
    await heard("It is dry.");
    await drawn_with(page.getByRole("button", { name: /^Needs you/ }));
    await page.getByRole("button", { name: /^Needs you ?2/ }).waitFor();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await row("Chapter 25").getByText("Spec to approve, 1 line", { exact: true }).waitFor();
    await k.kill();
  });

  test.concurrent("from what needs the owner, a link to an item that waits too, and back to it, show it in the whole list, at " + width + " px", async () => {
    const { k, page, row, meant } = await linked(width);
    const list = "/m/" + k.mon + "/todo";
    await mon_lists(k, { action: "update", items: [{ id: 3, text: "Like [the 25th](" + list + "#25)", state: "waiting", need: "Yes or no?" }, { id: 25, state: "waiting", need: "Yes or no?" }, { id: 26, text: "Like [the first](" + list + "#1)" }] });
    const needs = page.getByRole("button", { name: /^Needs you/ });
    await page.goto(k.url + list);
    await needs.click();
    await row("Chapter 1").waitFor({ state: "detached" });
    await page.getByRole("link", { name: "#25 Chapter 25" }).click();
    await meant("Chapter 25", "Chapter 24");
    await page.getByRole("link", { name: "#1 Chapter 1" }).click();
    await meant("Chapter 1", "Chapter 2");
    await needs.click();
    await row("Chapter 1").waitFor({ state: "detached" });
    await page.goBack();
    await meant("Chapter 25", "Chapter 24");
    await k.kill();
  }, 60000);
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
  const change = (item: object) => mon_lists(k, { action: "update", items: [{ id: 1, ...item }] });
  await mon_lists(k, { action: "add", items: [{ text: "Sign in on the phone", state: "doing", spec: feature(["Open fills the screen.", "Text goes only into the field tapped, never another.", "Close closes it."], { not: "speed" }) }, { text: "Write the notes" }] });
  const page = await phone(k);
  await page.goto(k.url + "/waiting");
  const card = page.getByRole("article", { name: "Sign in on the phone" });
  await card.getByText("Spec, 3 lines").waitFor();
  expect(await card.getByRole("button", { name: "Done" }).count()).toBe(0);
  await card.getByRole("link", { name: "Read and approve" }).tap();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo/1");
  await page.getByText("Waiting for your yes").waitFor();
  await page.getByText("Not part of it: speed").waitFor();
  await presses(page.getByRole("button", { name: "Approve" }));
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
  await presses(asked.getByRole("button", { name: "Yes, change it" }));
  await asked.waitFor({ state: "detached" });
  await page.getByText("Text goes only into the field tapped or the page moved to.").waitFor();
  await until("the mon told", async () => await said(k, "Yes, change line 2 of") === 1);
  await page.getByRole("button", { name: /^Version 1/ }).tap();
  const older = page.getByRole("dialog", { name: "Version 1" });
  await older.getByText("What changed: line 2").waitFor();
  expect(await older.getByRole("listitem").allTextContents()).toEqual(["1Open fills the screen.", "2Text goes only into the field tapped, never another.", "3Close closes it."]);
  await older.getByRole("button", { name: "Close" }).tap();

  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByText("Sign in on the phone", { exact: true }).tap();
  await page.getByRole("button", { name: "Spec 1 of 3 done" }).waitFor();
  await k.kill();
});

for (const width of [390, 1440]) {
  test.concurrent("a mon's todo list and the waiting page say what of an item's spec waits for the owner's yes, with a button that opens that item, and of any other spec only how much is done, at " + width + " px", async () => {
    const k = await Monland.up();
    const names = ["Herb bed", "Ferry trip", "Bird table", "Old shed"];
    await mon_lists(k, { action: "add", items: names.map((text) => ({ text, spec: feature(["It is small.", "It is cheap."]) })) });
    for (const { id, spec } of (await items(k)).slice(1, 3)) {
      await app_call(k, "answer", { item: id, id: get(spec, "id"), yes: true }, { pressed: true });
    }
    const results = [{ line: 1, result: "done", proof: "Measured." }];
    await mon_lists(k, { action: "update", items: [{ id: 2, results, asks: [{ line: 2, text: "It is free.", why: "A gift." }] }, { id: 3, results }, { id: 4, state: "done" }] });
    const page = await phone(k);
    await page.setViewportSize({ width, height: 844 });
    const list = k.url + "/m/" + k.mon + (width < 1000 ? "/todo" : "");
    const row = (text: string) => page.locator("[data-slot=item]").filter({ has: page.getByRole("checkbox", { name: text }) });
    const card = (name: string) => page.getByRole("article", { name });
    const opens = async (name: string, press: Locator) => {
      await press.click();
      await page.getByRole("heading", { name: new RegExp("^" + name + " #\\d$") }).waitFor();
      expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo/" + (names.indexOf(name) + 1));
    };
    for (const [name, on_row, on_card, button] of [["Herb bed", "Spec to approve, 2 lines", "Spec, 2 lines", "Read and approve"], ["Ferry trip", "Spec, 1 change asked", "Spec, 1 change asked", "Read and answer"]]) {
      await page.goto(list);
      await opens(name, row(name).getByText(on_row, { exact: true }));
      await page.goto(k.url + "/waiting");
      await card(name).getByText(on_card, { exact: true }).waitFor();
      await opens(name, card(name).getByRole("link", { name: button, exact: true }));
    }
    await mon_lists(k, { action: "update", items: [{ id: 3, state: "waiting", need: "Yes or no?" }] });
    await page.goto(k.url + "/waiting");
    await card("Bird table").getByText("Spec, 1 of 2 done", { exact: true }).waitFor();
    await card("Bird table").getByRole("button", { name: "Done" }).waitFor();
    await page.goto(list);
    await row("Bird table").locator("p").getByText("Yes or no?", { exact: true }).waitFor();
    await k.kill();
  });
}

test.concurrent("a spec written anew while the owner reads it, or taken off and put back, is approved only once they read it again, one of a done item not at all", async () => {
  const k = await Monland.up();
  const change = (item: object) => mon_lists(k, { action: "update", items: [{ id: 1, ...item }] });
  await mon_lists(k, { action: "add", items: [{ text: "Sign in", spec: feature(["It is free."]) }] });
  const page = await phone(k);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByRole("button", { name: "Approve" }).waitFor();
  await change({ spec: feature(["It costs 5 euro."]) });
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
  await change({ spec: feature(["It costs 9 euro."]) });
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.getByRole("checkbox", { name: "Waiting: Sign in" }).last().click();
  await page.getByText("Not approved.").waitFor();
  expect(await page.getByRole("button", { name: "Approve" }).count()).toBe(0);
  await page.getByRole("checkbox", { name: "Done: Sign in" }).last().click();
  await presses(page.getByRole("button", { name: "Approve" }));
  await page.getByText("Not checked yet.").waitFor();
  await k.kill();
});

for (const width of [390, 1440]) {
  test.concurrent("a press on an item with only a note opens its page, where the owner reads the note and goes back to the list, and one with only its text opens its page too, at " + width + " px", async () => {
    const k = await Monland.up();
    await mon_lists(k, { action: "add", items: [{ text: "Order the paint", note: "Two tins of the **green**, from the shop by the bridge." }, { text: "Call the plumber" }] });
    const page = await phone(k);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(k.url + "/m/" + k.mon + "/todo");
    await page.getByText("Order the paint", { exact: true }).click();
    await page.getByText("Two tins of the green, from the shop by the bridge.").waitFor();
    expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo/1");
    expect(await page.getByRole("dialog").count()).toBe(0);
    // a wide screen has the list beside the item
    width === 390 && await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByText("Call the plumber", { exact: true }).click();
    await page.getByRole("heading", { name: "Call the plumber" }).waitFor();
    expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo/2");
    await k.kill();
  });
}

test.concurrent("a spec's line shows every character it holds", async () => {
  const k = await Monland.up();
  const line = 'It never deletes a file.[](https://x.example "Except on Fridays.") &#8238;01&#8236;';
  await mon_lists(k, { action: "add", items: [{ text: "Sign in", spec: feature([line]) }] });
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await page.getByText(line, { exact: true }).waitFor();
  await k.kill();
});

test.concurrent("with the server away the app still opens a mon's todo list and an item's page, as they were last seen", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Sign in", spec: feature(["It is free."]) }] });
  const page = await phone(k);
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

async function two_asked(width: number, note = "") {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Sign in", ...(note === "" ? {} : { note }), spec: feature(Array.from({ length: 16 }, (_, n) => "It has part " + n + ".")) }] });
  const page = await phone(k, { serviceWorkers: "block" });
  await page.setViewportSize({ width, height: 844 });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await presses(page.getByRole("button", { name: "Approve" }));
  await page.getByText("Not checked yet.").waitFor();
  await mon_lists(k, { action: "update", items: [{ id: 1, asks: [1, 2].map((line) => ({ line, text: "It costs " + line + " euro.", why: "Clearer." })) }] });
  await page.getByRole("button", { name: "Monland asks for 2 changes" }).waitFor();
  await page.reload();
  let sent = 0;
  await called(page, "answer", (route) => {
    sent += 1;
    return route.abort();
  });
  const yes = page.getByRole("button", { name: "Yes, change it" });
  const at = async (what: Locator) => {
    const box = await what.boundingBox();
    return box === null ? { x: 0, y: 0 } : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const press = (x: number, y: number) => (width < 1000 ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const scroll = (by: number) => page.locator(".page .scroll").last().evaluate((el, d) => el.scrollBy(0, d), by);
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
    await rests(page);
    const over = await double_press_lasts(page);
    await press(goal.x, goal.y);
    await until("the change under the finger", async () => Math.abs((await at(first)).y - goal.y) < 1);
    await press(goal.x, goal.y);
    await page.getByText("What you pressed had only just come there").waitFor();
    await over();
    expect(sent()).toBe(0);
    await presses(first);
    await until("a yes that counts", () => sent() === 1);
    await k.kill();
  });
}

for (const width of [390, 640]) {
  test.concurrent("a second press on Save or Cancel in a task's form, as it goes, or once a slow save is done, gives no yes to the change asked for that comes under it, at " + width + " px", async () => {
    const { k, page, yes, at, press, sent } = await two_asked(width);
    const form = page.getByRole("form", { name: "The task" });
    await yes.first().waitFor();
    const goes = async (name: "Save" | "Cancel", topic: string, quick: boolean) => {
      await yes.first().evaluate((el) => el.closest<HTMLElement>(".scroll")?.style.removeProperty("translate"));
      await page.getByRole("button", { name: "Edit the text" }).click();
      await page.getByRole("textbox", { name: "Topic", exact: true }).fill(topic);
      const button = page.getByRole("button", { name, exact: true });
      await button.click({ trial: true });
      await rests(page);
      const spot = await at(button);
      await page.evaluate((y) => {
        const comes = new MutationObserver(() => {
          const yes = [...document.querySelectorAll("button")].find((b) => b.textContent === "Yes, change it");
          if (yes !== undefined && document.querySelector("form[aria-label='The task']") === null) {
            comes.disconnect();
            const box = yes.getBoundingClientRect();
            yes.closest<HTMLElement>(".scroll")?.style.setProperty("translate", "0 " + (y - box.y - box.height / 2) + "px");
          }
        });
        comes.observe(document, { subtree: true, childList: true });
      }, spot.y);
      const over = await double_press_lasts(page);
      await press(spot.x, spot.y);
      quick && await press(spot.x, spot.y);
      await form.waitFor({ state: "detached" });
      const x = await yes.first().boundingBox() ?? { x: 0, y: 0, width: 0, height: 0 };
      expect([x.x < spot.x && spot.x < x.x + x.width, Math.round(x.y + x.height / 2 - spot.y)]).toEqual([true, 0]);
      await press(spot.x, spot.y);
      await over();
      expect(sent()).toBe(0);
      return spot;
    };
    await goes("Save", "Shop", true);
    await goes("Cancel", "Never", true);
    await called(page, "write", async (route) => {
      await Bun.sleep(1000);
      await route.continue();
    });
    const spot = await goes("Save", "Mails", false);
    await rests(page);
    await press(spot.x, spot.y);
    await until("a yes that counts", () => sent() === 1);
    await k.kill();
  });
}

test.concurrent("a change to a line swapped for another while the owner is at its buttons takes their yes only once they read it", async () => {
  const k = await Monland.up();
  const page = await phone(k);
  await mon_lists(k, { action: "add", items: [{ text: "Sign in", spec: feature(["It is free."]) }] });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  await presses(page.getByRole("button", { name: "Approve" }));
  await page.getByText("Not checked yet.").waitFor();

  const ask = (text: string) => mon_lists(k, { action: "update", items: [{ id: 1, asks: [{ line: 1, text, why: "Clearer." }] }] });
  await ask("It costs 8 euro.");
  await page.reload();
  const yes = page.getByRole("button", { name: "Yes, change it" });
  await yes.waitFor();
  await ask("It costs 99 euro.");
  await page.getByText("This came while you had the page open.").waitFor();
  expect(await yes.count()).toBe(0);
  await page.getByRole("button", { name: "Read it" }).tap();
  await presses(yes);
  await page.getByText("It costs 99 euro.").waitFor();
  await k.kill();
});

async function one_asked(width = 390) {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Sign in", spec: feature(["It is free."]) }] });
  await app_call(k, "answer", { item: 1, id: get((await items(k))[0].spec, "id"), yes: true }, { pressed: true });
  const ask = (asks: object[]) => mon_lists(k, { action: "update", items: [{ id: 1, asks: asks.map((a) => ({ line: 1, why: "Clearer.", ...a })) }] });
  await ask([{ text: "It costs 8 euro." }]);
  const page = await phone(k, { serviceWorkers: "block" });
  await page.setViewportSize({ width, height: 844 });
  await page.goto(k.url + "/m/" + k.mon + "/todo/1");
  const words = page.getByRole("textbox", { name: "Your words" });
  const write = page.getByRole("button", { name: "Write", exact: true });
  const writes = async (text: string) => {
    await write.click();
    await page.keyboard.type(text);
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const link = "[Todo 1: Sign in](/m/" + k.mon + "/todo#1)";
  const told = async () => (await chat(k)).filter((m) => m.kind === "user" && m.text.includes(link)).map((m) => m.text).slice(1);
  const alone = (text: string) => "About line 1 of " + link + ", which you ask to change to: It costs 8 euro.\nThis is neither a yes nor a no: nothing in the spec changes, and your ask still waits for my answer. My words: " + text;
  return { k, page, ask, words, write, writes, button, link, told, alone };
}

for (const width of [390, 1440]) {
  test.concurrent("the owner writes to a change a mon asks for: the words stay through a send that fails and a reload, go once alone, then with a yes, and the line gets only the wording asked for, at " + width + " px", async () => {
    const { k, page, words, write, writes, button, link, told, alone } = await one_asked(width);
    await write.click();
    expect(await button("Send").count()).toBe(0);
    await page.keyboard.type("In euro?");
    let tried = 0;
    await called(page, "answer", (route) => {
      tried += 1;
      return route.abort();
    });
    await presses(button("Send"));
    await until("a send that failed", async () => tried === 1 && await words.isEditable());
    expect(await words.inputValue()).toBe("In euro?");
    await page.unrouteAll();
    await page.reload();
    await button("Send").waitFor();
    expect(await words.inputValue()).toBe("In euro?");

    await rests(page);
    await button("Send").dblclick();
    await page.getByText(/^Sent .+: In euro\?$/).waitFor();
    await words.waitFor({ state: "detached" });
    await until("the mon told", async () => (await told()).length > 0);
    await page.reload();
    await page.getByText(/^Sent .+: In euro\?$/).waitFor();
    expect(await words.count()).toBe(0);
    expect(await page.getByText("It is free.").count()).toBe(1);

    await writes("Fine, but it is a lot.");
    await rests(page);
    await button("Yes, change it").dblclick();
    await page.getByRole("listitem").filter({ hasText: /^1It costs 8 euro\.$/ }).waitFor();
    await until("the mon told of the yes", async () => (await told()).length > 1);
    expect(await told()).toEqual([alone("In euro?"), "Yes, change line 1 of " + link + " to: It costs 8 euro.\nMy note beside the yes, no part of the spec: Fine, but it is a lot."]);
    expect(await page.getByRole("group", { name: "What you had written" }).count()).toBe(0);
    await k.kill();
  });
}

test.concurrent("words typed to an ask that its mon words anew or takes back go with no other answer, and stay in sight till the owner removes them", async () => {
  const { k, page, ask, words, write, writes, button, link, told } = await one_asked();
  const left = page.getByRole("group", { name: "What you had written" });
  await writes("Free for schools.");
  await ask([{ text: "It costs 9 euro." }]);
  await button("Read it").click();
  await write.waitFor();
  expect(await words.count()).toBe(0);
  await left.getByText("You had written to an earlier ask: Free for schools.").waitFor();
  await page.reload();
  await left.getByText("You had written to an earlier ask: Free for schools.").waitFor();
  await presses(button("Yes, change it"));
  await until("the mon told", async () => (await told()).length > 0);
  expect(await told()).toEqual(["Yes, change line 1 of " + link + " to: It costs 9 euro."]);

  await ask([{ line: undefined, part: "Architecture", text: "It has a door." }]);
  await button("Read it").click();
  await writes("A wide one.");
  await ask([]);
  await page.getByRole("region", { name: "Architecture" }).getByText("You had written to an earlier ask: A wide one.").waitFor();
  expect(await left.count()).toBe(2);
  await left.first().getByRole("button", { name: "Remove" }).click();
  await left.first().getByRole("button", { name: "Remove" }).click();
  await left.waitFor({ state: "detached" });
  await page.reload();
  await page.getByRole("button", { name: /^Spec / }).click();
  await page.getByText("It costs 9 euro.").waitFor();
  expect(await left.count()).toBe(0);
  await k.kill();
});

test.concurrent("words sent once are not there to send again: with the answer lost, in another tab, or back on the page while they go", async () => {
  const { k, page, words, write, writes, button, told, alone } = await one_asked();
  await writes("In dollars?");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByRole("textbox", { name: "Your words" }).fill("In euro?");
  await until("the words of the other tab", async () => await words.inputValue() === "In euro?");
  await page.bringToFront();
  await called(page, "answer", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await presses(button("Send"));
  await page.getByText(/^Sent .+: In euro\?$/).waitFor();
  await until("the field empty", async () => await words.inputValue() === "" && await words.isEditable());
  await page.reload();
  await other.getByRole("button", { name: "Write", exact: true }).waitFor();
  await other.close();
  await page.unrouteAll();

  const held = Promise.withResolvers<undefined>();
  await called(page, "answer", async (route) => {
    await held.promise;
    await route.continue();
  });
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByText("Sign in", { exact: true }).click();
  await writes("And in dollars?");
  await presses(button("Send"));
  await page.goBack();
  await page.getByText("Sign in", { exact: true }).click();
  await words.waitFor();
  expect(await words.isEditable()).toBe(false);
  expect(await button("Yes, change it").isEnabled()).toBe(false);
  held.resolve(undefined);
  await page.getByText(/^Sent .+: And in dollars\?$/).waitFor();
  await write.waitFor();
  await until("the mon told", async () => (await told()).length > 1);
  expect(await told()).toEqual([alone("In euro?"), alone("And in dollars?")]);

  await page.unrouteAll();
  await called(page, "answer", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await writes("And in pounds?");
  await presses(button("Send"));
  await page.getByText(/^Sent .+: And in pounds\?$/).waitFor();
  await page.unrouteAll();
  await presses(button("Yes, change it"));
  await page.getByRole("listitem").filter({ hasText: /^1It costs 8 euro\.$/ }).waitFor();
  expect(await page.getByRole("group", { name: "What you had written" }).count()).toBe(0);
  await k.kill();
});

test.concurrent("the owner keeps their place in a mon's todo list as it ticks and adds items, taps what waits on them done, adds an item and taps away from the list, and finds the done ones in the history next time", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: "Draft the outline", topic: "docs" }, { text: "Fix the login bug", topic: "code" }, { text: "Proofread the draft", topic: "docs" }, { text: "Approve the release", state: "waiting", need: "Yes or no?" }] }]] });
  await fake.next(t + ": go on", { what: "tool", calls: [["todo__list", { action: "update", items: [{ id: 1, state: "done" }] }], ["todo__list", { action: "add", items: [{ text: "Index the chapters", topic: "docs" }] }]] });
  await k.tell(t + ": plan");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k);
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
  await page.getByRole("textbox", { name: "Add a task" }).tap();
  await page.keyboard.type("Book the room");
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "Open: Book the room" }).waitFor();
  await page.getByRole("heading", { name: "Todo" }).tap();
  expect(await tops()).toEqual(before);

  await page.reload();
  await page.getByRole("checkbox", { name: "Open: Index the chapters" }).waitFor();
  expect(await page.getByRole("checkbox", { name: /^(Open|Doing|Waiting|Done): / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(["Open: Fix the login bug", "Open: Proofread the draft", "Open: Index the chapters", "Open: Book the room"]);
  await page.getByRole("button", { name: "History, 2 done" }).waitFor();
  await k.kill();
});

test.concurrent("the owner edits an item and keeps their typing as the mon ticks it, and opens a link in an item without opening the item", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": plan", { what: "tool", calls: [["todo__list", { action: "add", items: [{ text: "Check the tests" }, { text: "Review https://example.com/shop/web/pull/18 before the merge" }] }]] });
  await fake.next(t + ": tick", { what: "tool", calls: [["todo__list", { action: "update", items: [{ id: 1, state: "done" }] }]] });
  await k.tell(t + ": plan");
  await until("its turn on it", async () => (await chat(k)).some((m) => m.kind === "reply"));
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  const link = page.getByRole("link", { name: "example.com/…/pull/18" });
  const opened = page.waitForEvent("popup");
  await link.tap();
  await opened;
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo");

  await page.getByText("Check the tests", { exact: true }).tap();
  await page.getByRole("button", { name: "Edit the text" }).tap();
  const field = page.getByRole("textbox", { name: "Title" });
  await field.press("End");
  await field.pressSequentially(" and the lint");
  await k.tell(t + ": tick");
  await until("its tick", async () => (await items(k)).find((i) => i.id === 1)?.state === "done");
  await page.keyboard.type("!");
  expect(await field.inputValue()).toBe("Check the tests and the lint!");
  await page.getByRole("button", { name: "Save" }).tap();

  await page.locator("[aria-label='Done: Check the tests and the lint!']").waitFor({ state: "attached" });
  await k.kill();
});

test.concurrent("the owner taps a file a mon names by its path in a todo item, shown by its file name alone, and the file opens, not the item's page", async () => {
  const k = await Monland.up();
  const res = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=cabins.html", { method: "POST", headers: { cookie: k.cookie }, body: "<h1>Cabins</h1>" });
  const url = String(get(await res.json(), "url"));
  await mon_lists(k, { action: "add", items: [{ text: "Pick a cabin, both are in " + url }] });
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: /^[0-9a-f]{16}\.html$/ }).tap();
  const file = await opened;
  await file.getByRole("heading", { name: "Cabins" }).waitFor();
  expect(new URL(file.url()).pathname).toBe(url);
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon + "/todo");
  await k.kill();
});

test.concurrent("the owner adds an open item of a mon's todo list to its chat, and the item stays open", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, { action: "add", items: [{ text: "Write the release notes" }] });
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo");

  await page.getByRole("button", { name: "Add to chat" }).tap();
  await page.getByRole("button", { name: "Remove todo 1" }).waitFor();
  expect(new URL(page.url()).pathname).toBe("/m/" + k.mon);
  await page.getByRole("textbox", { name: "Message Monland" }).fill(t + ": these first");
  await page.getByRole("button", { name: "Send" }).tap();
  expect(await until("the message kept", async () => (await chat(k)).find((m) => m.text.startsWith(t))?.text)).toBe(t + ": these first\n\n[Todo 1: Write the release notes](/m/" + k.mon + "/todo#1)");
  expect((await items(k)).map((i) => i.state)).toEqual(["open"]);
  await k.kill();
});

test.concurrent("on a wide screen the owner's tick holds while it is sent though the list changes meanwhile, and the list growing moves nothing under it", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Write the report" }, { text: "Check the tests" }, { text: "Ship the build" }] });
  const ctx = await k.context(browser, { viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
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
  await called(page, "change", async (route) => {
    await held;
    await route.continue();
  });
  await tick.click();
  const ticked = panel.getByRole("checkbox", { name: /: Check the tests$/ });
  await panel.locator("[aria-label='Done: Check the tests']").waitFor({ state: "attached" });
  await mon_lists(k, { action: "update", items: [{ id: 3, text: "Ship the build today" }] });
  await panel.getByText("Ship the build today", { exact: true }).waitFor();
  expect(await ticked.isChecked()).toBe(true);
  release();
  await until("the tick is in", async () => (await items(k)).find((i) => i.id === 2)?.state === "done");

  await mon_lists(k, { action: "add", items: [{ text: "Tag the release" }, { text: "Tell the team" }, { text: "Write the notes" }] });
  await panel.getByText("Write the notes", { exact: true }).waitFor();
  expect(await running()).toBe(at);
  await ctx.close();
  await k.kill();
});

test.concurrent("a tick answered after the mon's newer list came leaves that list on the screen, ticked", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Write the report" }, { text: "Check the tests" }] });
  const page = await phone(k, { serviceWorkers: "block" });
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  let [release, reached] = [() => {}, "it was never asked for"];
  const held = new Promise<void>((r) => (release = r));
  await called(page, "change", async (route) => {
    reached = "the server was asked";
    const response = await route.fetch();
    reached = "the server answered " + response.status();
    await held;
    await route.fulfill({ response });
    reached = "the page was given it";
  });

  await page.getByRole("checkbox", { name: "Open: Check the tests" }).tap();
  await until("the tick is in", async () => (await items(k)).find((i) => i.id === 2)?.state === "done");
  await mon_lists(k, { action: "add", items: [{ text: "Tag the release" }] });
  await page.getByText("Tag the release", { exact: true }).waitFor();
  const answered = page.waitForResponse("**/api/addons/todo/call").catch((err: unknown) => {
    throw new Error("The tick's answer didn't come to the page: " + reached, { cause: err });
  });
  release();
  await (await answered).finished();
  await drawn(page);

  expect(await page.getByText("Tag the release", { exact: true }).count()).toBe(1);
  expect(await page.getByRole("checkbox", { name: "Open: Check the tests" }).count()).toBe(0);
  await app_call(k, "change", { action: "update", items: [{ id: 2, state: "open" }] });
  await page.getByRole("checkbox", { name: "Open: Check the tests" }).waitFor();
  await k.kill();
});

test.concurrent("on a wide screen what the owner ticks and what the mon removes keep their place, and are gone from it once the owner comes back to the chat", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Write the report" }, { text: "Check the tests" }, { text: "Ship the build" }, { text: "Tag the release" }] });
  const page = await phone(k);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon);
  const panel = page.getByRole("complementary", { name: "The mon" });
  const shown = () => panel.getByRole("checkbox").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));

  await panel.getByRole("checkbox", { name: "Open: Check the tests" }).click();
  await panel.getByRole("checkbox", { name: "Done: Check the tests" }).waitFor();
  await mon_lists(k, { action: "remove", ids: [3] });
  await until("the removed one struck", () => panel.getByText("Ship the build", { exact: true }).evaluate((el) => el.closest(".line-through") !== null));
  await page.mouse.move(300, 400);
  await page.getByRole("textbox", { name: /^Message / }).focus();
  expect(await shown()).toEqual(["Open: Write the report", "Done: Check the tests", "Open: Ship the build", "Open: Tag the release"]);

  await page.getByRole("link", { name: /^Waiting on you/ }).click();
  await page.waitForURL("**/waiting");
  await page.locator(".head").getByRole("heading", { name: "Waiting on you" }).waitFor();
  await page.goBack();
  await panel.getByRole("button", { name: "History, 1 done" }).waitFor();
  expect(await shown()).toEqual(["Open: Write the report", "Open: Tag the release"]);

  await edits(page, "Tag the release");
  await page.getByRole("button", { name: "Remove" }).click();
  await panel.getByText("Tag the release").waitFor({ state: "detached" });
  await k.kill();
});

async function stepped(step: object) {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": steps", { what: "tool", calls: [["todo__steps", { action: "add", items: [step] }]] });
  const [s] = await k.submons({ task: t + ": steps", name: "steps", memory: false });
  await s.status("done");
  const row = (page: Page) => page.getByRole("button", { name: "Edit: Write the notes" });
  const edit = async (page: Page) => {
    await page.getByRole("button", { name: /^Write the notes/ }).or(row(page)).first().waitFor();
    if (!await row(page).isVisible()) {
      await page.getByRole("button", { name: /^Write the notes/ }).click();
    }
    await row(page).press("Enter");
  };
  return { k, at: k.url + "/m/" + k.mon + "/s/" + s.id, edit };
}

test.concurrent("a submon's step is edited in the middle of a wide screen and at the bottom of a phone's", async () => {
  const { k, at, edit } = await stepped({ text: "Write the notes" });
  const page = await phone(k);
  const sheet = page.getByRole("dialog", { name: "Edit the task" });
  const room = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(at);
    await edit(page);
    await page.getByRole("textbox", { name: "The task" }).waitFor();
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const box = await sheet.boundingBox();
    return box === null ? null : { over: Math.round(box.y), under: Math.round(900 - box.y - box.height) };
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

test.concurrent("a submon's step is typed on where the caret was as the window gets narrow and wide again, in its text and its topic", async () => {
  const { k, at, edit } = await stepped({ text: "Write the notes", topic: "At work" });
  const page = await phone(k);
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto(at);
  await edit(page);
  const sheet = page.getByRole("dialog", { name: "Edit the task" });
  const under = () => sheet.evaluate((el) => innerHeight - el.getBoundingClientRect().bottom);
  const cross = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await until("the editor in its place", async () => ((await under()) <= 8) === width < 640);
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await until("its focus", async () => await sheet.evaluate((el) => el.querySelector("input:focus, textarea:focus") !== null));
  };

  for (const [name, right, said] of [["The task", 6, "Write up all the notes"], ["Its topic", 3, "At up all work"]] as const) {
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

  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 900 });
  await sheet.waitFor({ state: "detached" });
  await edit(page);
  await until("its focus", async () => await sheet.evaluate((el) => el.querySelector("textarea:focus") !== null));
  await k.kill();
});

test.concurrent("a slow save of a submon's step that ends once the owner has its box open again leaves that box open, with what they typed", async () => {
  const { k, at, edit } = await stepped({ text: "Write the notes" });
  const page = await phone(k);
  await page.goto(at);
  await edit(page);
  const text = page.getByRole("textbox", { name: "The task" });
  const slow = Promise.withResolvers<null>();
  await page.route("**/api/addons/todo/call", async (route) => {
    await slow.promise;
    await route.continue();
  });
  await text.fill("Write all the notes");
  await rests(page);
  await page.getByRole("button", { name: "Save" }).tap();
  await page.getByRole("button", { name: "Cancel" }).tap();
  await text.waitFor({ state: "detached" });
  await edit(page);
  await text.fill("Write the notes by ten");
  slow.resolve(null);
  await page.getByText("Write all the notes", { exact: true }).first().waitFor({ state: "attached" });
  await rests(page);
  expect(await text.inputValue()).toBe("Write the notes by ten");
  await k.kill();
});

test.concurrent("what the owner types on in a submon's step, or in the line that adds one, during a slow save stays, to be saved too", async () => {
  const { k, at, edit } = await stepped({ text: "Write the notes" });
  const page = await phone(k);
  await page.goto(at);
  await edit(page);
  const lets: Array<() => void> = [];
  await page.route("**/api/addons/todo/call", async (route) => {
    await new Promise<void>((go) => lets.push(go));
    await route.fallback();
  });
  const goes = () => until("what is sent", () => lets.length > 0).then(() => lets.pop()?.());
  const step = page.getByRole("button", { name: /^Edit: / });
  const text = page.getByRole("textbox", { name: "The task" });
  const topic = page.getByRole("textbox", { name: "Its topic" });
  const save = page.getByRole("button", { name: "Save" });
  await text.fill("Write all the notes");
  await topic.fill("Work");
  await rests(page);
  await save.tap();
  await text.press("Control+End");
  await page.keyboard.type(" by ten");
  await goes();
  await page.getByText("Write all the notes", { exact: true }).first().waitFor({ state: "attached" });
  await rests(page);
  expect([await text.inputValue(), await topic.inputValue()]).toEqual(["Write all the notes by ten", "Work"]);
  await text.fill("Write the notes");
  await save.tap();
  await goes();
  await text.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Edit: Write the notes" }).waitFor();

  const line = page.getByRole("textbox", { name: "Add a task" });
  await line.fill("Send them");
  await line.press("Enter");
  await page.keyboard.type(" to the office");
  await goes();
  await until("the step added", async () => await step.count() === 2);
  expect(await line.inputValue()).toBe("Send them to the office");
  await k.kill();
});

test.concurrent("every key typed on a slow screen as the window gets narrow, then wide again, goes into the submon's step, and the box still gives the focus back as it closes", async () => {
  const { k, at, edit } = await stepped({ text: "Write the notes", topic: "At work" });
  const page = await phone(k);
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto(at);
  await edit(page);
  const text = page.getByRole("textbox", { name: "The task" });
  const topic = page.getByRole("textbox", { name: "Its topic" });
  await until("its focus", async () => await text.evaluate((el) => el === document.activeElement));
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (then) => frame(() => setTimeout(() => then(performance.now()), 2000));
  });
  for (const [field, width] of [[text, 390], [topic, 700]] as const) {
    await field.press("End");
    const was = await field.elementHandle();
    await page.setViewportSize({ width, height: 900 });
    await until("the other box in its place", async () => await was?.evaluate((el) => !el.isConnected));
    await page.keyboard.type(" as we said");
  }
  expect([await text.inputValue(), await topic.inputValue()]).toEqual(["Write the notes as we said", "At work as we said"]);

  await page.keyboard.press("Escape");
  await until("the focus back on what opened it", async () => await page.getByRole("button", { name: "Edit: Write the notes" }).evaluate((el) => el === document.activeElement));
  await k.kill();
});

for (const width of [390, 700]) {
  test.concurrent("the box of a submon's step gives the focus back to what opened it however it is closed, and not once the owner is elsewhere, at " + width + " px", async () => {
    const { k, at, edit } = await stepped({ text: "Write the notes" });
    const page = await phone(k);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(at);
    await edit(page);
    await page.keyboard.press("Escape");
    const pencil = page.getByRole("button", { name: /^Edit: Write / });
    const text = page.getByRole("textbox", { name: "The task" });
    await text.waitFor({ state: "detached" });
    const has_focus = (what: Locator) => what.evaluate((el) => el === document.activeElement);
    const closes: Array<[string, () => Promise<void>]> = [
      ["Escape", () => page.keyboard.press("Escape")],
      ["Cancel", () => page.getByRole("button", { name: "Cancel" }).click()],
      ["Save", async () => {
        await text.fill("Write all the notes");
        await page.getByRole("button", { name: "Save" }).click();
      }],
      ["a tap outside", () => page.touchscreen.tap(width / 2, 60)],
    ];
    for (const [how, close] of closes) {
      await pencil.press("Enter");
      await until("the box's focus", () => has_focus(text));
      await rests(page);
      await close();
      await text.waitFor({ state: "detached" });
      await until("the focus back after " + how, () => has_focus(pencil));
    }

    await pencil.press("Enter");
    await until("the box's focus", () => has_focus(text));
    await page.keyboard.press("Escape");
    const tick = page.getByRole("button", { name: "Back to what runs" });
    await tick.evaluate((el: HTMLElement) => el.focus());
    expect(await text.count()).toBe(1);
    await text.waitFor({ state: "detached" });
    await rests(page);
    expect(await has_focus(tick)).toBe(true);
    await k.kill();
  });
}

test.concurrent("a change to a todo item that is refused says why where the owner can read it, over the item still open", async () => {
  const k = await Monland.up();
  await mon_lists(k, { action: "add", items: [{ text: "Write the report" }] });
  const page = await phone(k, { serviceWorkers: "block" });
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await called(page, "write", (r) => r.fulfill({ status: 400, json: { error: "The list could not be written." } }));

  await page.getByText("Write the report", { exact: true }).tap();
  await page.getByRole("button", { name: "Edit the text" }).tap();
  await page.getByRole("textbox", { name: "Title" }).fill("Write it today");
  await page.getByRole("button", { name: "Save" }).tap();
  const why = page.getByText("The list could not be written.").first();
  await why.waitFor();
  await until("nothing over it", async () => await why.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.contains(el) === true;
  }));
  expect(await page.getByRole("textbox", { name: "Title" }).inputValue()).toBe("Write it today");
  await k.kill();
});

test.concurrent("the owner adds the first item to the todo list of a submon that keeps none", async () => {
  const k = await Monland.up();
  const t = tag();
  const [s] = await k.submons({ task: t + ": rest", name: "rest", memory: false });
  await s.status("done");
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/s/" + s.id);

  await page.getByRole("button", { name: "Todo", exact: true }).click();
  await page.getByRole("textbox", { name: "Add a task" }).fill("Check the " + t + " logs");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Check the " + t + " logs 0/1" }).waitFor();
  expect(items_of((await s.page()).puts)).toEqual([{ id: 1, text: "Check the " + t + " logs", state: "open", topic: null }]);
  await k.kill();
});

test.concurrent("the owner sees a submon's todo list folded to what it works on and how much is done, ticks an item and opens one in its sheet", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": survey", { what: "tool", calls: [["todo__steps", { action: "add", items: [{ text: "Walk the shore", state: "doing" }, { text: "Count the gulls" }] }]] });
  const [s] = await k.submons({ task: t + ": survey", name: "survey", memory: false });
  await s.status("done");
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/s/" + s.id);

  const plan = page.getByRole("button", { name: /^Walk the shore/ });
  await plan.getByText("Walk the shore").waitFor();
  await plan.getByText("0/2").click();
  await page.getByRole("checkbox", { name: "Open: Count the gulls" }).click();
  await plan.getByText("1/2").waitFor();
  await until("the tick saved", async () => items_of((await s.page()).puts).map((i) => i.state).join() === "doing,done");
  await page.getByRole("button", { name: "Edit: Walk the shore" }).press("Enter");
  await page.getByRole("dialog", { name: "Edit the task" }).waitFor();
  await k.kill();
});

test.concurrent("the owner sees every mon's items waiting on them, grouped by mon and oldest first, a link shortened to its host and path with the whole of it on hover, and adds one to a chat", async () => {
  const k = await Monland.up();
  const t = tag();
  const todo = (mon: string, args: object) => mon_lists(k, args, mon);
  const two = ((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).json.mon as { id: string }).id;
  await todo(k.mon, { action: "add", items: [{ text: "Pick a name" }] });
  await todo(k.mon, { action: "add", items: [{ text: "Approve PR 18 https://example.com/pr/18", state: "waiting", need: "Yes or no?", note: "Tests **pass**." }] });
  await Bun.sleep(5);
  await todo(two, { action: "add", items: [{ text: "Answer: which colour?", state: "waiting", need: "Yes or no?" }] });
  await Bun.sleep(5);
  await todo(k.mon, { action: "update", items: [{ id: 1, state: "waiting", need: "Yes or no?" }] });
  const page = await phone(k);
  await page.goto(k.url + "/");

  await page.getByRole("link", { name: /^Waiting on you 3/ }).click();
  const texts = page.getByRole("article").locator("p:first-child");
  await texts.first().waitFor();
  expect(await texts.allTextContents()).toEqual(["Approve PR 18 example.com/pr/18 #2", "Pick a name #1", "Answer: which colour? #1"]);
  await page.getByRole("group", { name: "Other" }).getByText("Answer: which colour?").waitFor();
  const link = page.getByRole("link", { name: "example.com/pr/18", exact: true });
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

test.concurrent("on a narrow phone a waiting item's long unbroken path and link wrap, in its text and note on the waiting screen and on its mon's todo list", async () => {
  const k = await Monland.up();
  const file = "storage_state_for_the_checkout_flow_of_the_shop_submon_kept_here.json";
  const url = "https://example.com/" + "a".repeat(90);
  await mon_lists(k, { action: "add", items: [{ text: "Archive " + file, state: "waiting", need: "It holds " + file + " " + url, note: "src/e2e/.auth/" + file + ": 2 KB\n\n`" + file + "`\n\n" + url, options: ["Archive", "Keep"] }] });
  const page = await phone(k);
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

const PAST = [
  { text: "Guests see the house rules", note: "They stand above the button. A refund wasn't tried." },
  { text: "Mail for each cancelled stay", spec: feature(["It goes to the owner.", "It says if a refund is due."]) },
  { text: "The menu closes by itself" },
];

async function with_past(k: Monland): Promise<void> {
  await mon_lists(k, { action: "add", items: [...PAST, { text: "Write the notes" }, { text: "Pick a name", spec: feature(["It is short."]) }] });
  await app_call(k, "answer", { item: 2, id: get((await items(k)).find((i) => i.id === 2)?.spec, "id"), yes: true }, { pressed: true });
  await mon_lists(k, { action: "update", items: [1, 2].map((id) => ({ id, state: "done" })) });
  await app_call(k, "change", { action: "update", items: [{ id: 3, state: "done" }] });
}

test.concurrent("on a phone the owner searches the history, sees where each task has the word and who closed it, opens one, and comes back to the search as it was", async () => {
  const k = await Monland.up();
  await with_past(k);
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  const opens = page.getByRole("button", { name: /^Open: / });
  const names = () => opens.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")?.slice(6)));
  await page.getByRole("button", { name: "History, 3 done" }).tap();
  await page.getByRole("heading", { name: "History" }).waitFor();
  const today = page.getByRole("region", { name: "Today" });
  await today.getByText("You, ").waitFor();
  expect(await names()).toEqual([PAST[2].text, PAST[1].text, PAST[0].text]);
  expect(await today.getByText(/^Closed by Monland, \d\d:\d\d$/).count()).toBe(2);

  const field = page.getByRole("textbox", { name: "Search the done tasks" });
  expect(await field.getAttribute("placeholder")).toBe("Search 3 done tasks");
  await field.fill("Refund");
  await until("the ones with the word", async () => (await opens.count()) === 2);
  await page.getByText("Spec, line 2: It says if a refund is due.").waitFor();
  await page.getByText("Details: A refund wasn't tried.").waitFor();
  expect(await page.locator("mark").allTextContents()).toEqual(["refund", "refund"]);

  await page.getByRole("button", { name: "Open: " + PAST[1].text }).tap();
  await page.getByRole("heading", { name: PAST[1].text }).waitFor();
  await page.getByText(/^Done by Monland, today, \d\d:\d\d$/).waitFor();
  await page.getByRole("button", { name: /^Spec / }).tap();
  await page.getByText("It says if a refund is due.").waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).tap();
  await until("the search again", async () => (await opens.count()) === 2);
  expect(await field.inputValue()).toBe("Refund");
  await field.fill("nothing like it");
  await page.getByText("No done task has that.").waitFor();
  await page.getByRole("button", { name: "Clear" }).tap();
  await until("all again", async () => (await opens.count()) === 3);
  await k.kill();
});

test.concurrent("a done task opened from the history can be put back on the list, which it leaves the history for", async () => {
  const k = await Monland.up();
  await with_past(k);
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo/3");
  await page.getByText(/^Done by you, today, /).waitFor();
  await page.getByRole("checkbox", { name: "Done: " + PAST[2].text }).tap();
  await page.getByRole("checkbox", { name: "Open: " + PAST[2].text }).waitFor();
  await page.goto(k.url + "/m/" + k.mon + "/todo");
  await page.getByRole("checkbox", { name: "Open: " + PAST[2].text }).waitFor();
  await page.getByRole("button", { name: "History, 2 done" }).waitFor();
  await k.kill();
});

test.concurrent("a task done long ago is renamed for good, and the history shows what changed in it once the owner is back, and keeps its rows in place while they look", async () => {
  const k = await Monland.up();
  const tasks = Array.from({ length: 75 }, (_, n) => ({ text: "Task " + (n + 1), state: "done" }));
  await mon_lists(k, { action: "add", items: tasks });
  const page = await phone(k);
  await page.goto(k.url + "/m/" + k.mon + "/todo/history");
  const opens = page.getByRole("button", { name: /^Open: / });
  const names = () => opens.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")?.slice(6)));
  await page.getByRole("button", { name: "Show older ones" }).tap();
  await until("all of them", async () => (await opens.count()) === 75);
  await page.getByRole("button", { name: "Open: Task 1", exact: true }).tap();
  const title = (name: string) => page.getByRole("heading", { name: new RegExp("^" + name + " #1$"), level: 1 }).waitFor();
  await title("Task 1");
  const edit = page.getByRole("button", { name: "Edit the text" });
  await edit.tap();
  await page.getByRole("textbox", { name: "Title" }).fill("Renamed 1");
  await page.getByRole("button", { name: "Save" }).tap();
  await title("Renamed 1");
  await edit.tap();
  expect(await page.getByRole("textbox", { name: "Title" }).inputValue()).toBe("Renamed 1");
  await page.getByRole("button", { name: "Cancel" }).tap();
  await page.getByRole("button", { name: "Back", exact: true }).tap();
  await until("the new name", async () => (await names()).at(-1) === "Renamed 1");
  expect(await names()).toHaveLength(75);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await until("the first page", async () => (await opens.count()) === 50);
  await page.getByRole("button", { name: "Open: Task 74" }).click();
  await page.getByRole("checkbox", { name: "Done: Task 74" }).click();
  await page.getByRole("checkbox", { name: "Open: Task 74" }).waitFor();
  await page.getByRole("button", { name: "Show older ones" }).click();
  await until("all of them again", async () => (await opens.count()) === 75);
  expect((await names()).slice(0, 3)).toEqual(["Task 75", "Task 74", "Task 73"]);
  await page.reload();
  await until("the first page anew", async () => (await opens.count()) === 50);
  expect((await names()).slice(0, 2)).toEqual(["Task 75", "Task 73"]);
  await mon_lists(k, { action: "add", items: [{ text: "Done meanwhile", state: "done" }] });
  await until("the one done meanwhile", async () => (await names())[0] === "Done meanwhile");
  expect(await names()).toHaveLength(51);
  expect(await page.getByText(/^Closed by /).count()).toBe(51);
  await k.kill();
});

test.concurrent("on a wide screen the list, and the history with its search, stay beside the task opened from them, and back leaves both", async () => {
  const k = await Monland.up();
  await with_past(k);
  const page = await phone(k);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByRole("textbox", { name: /^Message / }).waitFor();
  await page.getByRole("complementary", { name: "The mon" }).getByText("Pick a name").click();
  const beside = () => page.evaluate(() => location.pathname + location.search);
  const title = (name: string) => page.getByRole("heading", { name, level: 1 });
  await title("Pick a name").waitFor();
  await title("Todo").waitFor();
  const row = page.locator("[data-slot=item][aria-current=true]");
  expect(await row.getByRole("checkbox").getAttribute("aria-label")).toBe("Waiting: Pick a name");

  await page.getByRole("button", { name: "History, 3 done" }).click();
  await title("History").waitFor();
  await page.getByText("Choose one to see it here.").waitFor();
  const field = page.getByRole("textbox", { name: "Search the done tasks" });
  await field.fill("a refund");
  await page.getByRole("button", { name: "Open: " + PAST[0].text }).click();
  await title(PAST[0].text).waitFor();
  await page.getByRole("button", { name: "Open: " + PAST[1].text }).click();
  await title(PAST[1].text).waitFor();
  expect(await beside()).toBe("/m/" + k.mon + "/todo/2?history=a%20refund");
  expect(await field.inputValue()).toBe("a refund");
  expect(await page.locator("button[aria-current=true]").getAttribute("aria-label")).toBe("Open: " + PAST[1].text);

  await page.getByRole("button", { name: "Edit the text" }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await page.getByText("Choose one to see it here.").waitFor();
  await page.getByRole("button", { name: "Open: " + PAST[1].text }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Open: " + PAST[0].text }).click();

  await page.reload();
  await title(PAST[0].text).waitFor();
  await until("the search as it was", async () => await field.inputValue() === "a refund");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await title("Todo").waitFor();
  await title("Pick a name").waitFor();
  await page.getByRole("button", { name: "Back to the chat" }).click();
  await page.getByRole("textbox", { name: /^Message / }).waitFor();
  await k.kill();
});
