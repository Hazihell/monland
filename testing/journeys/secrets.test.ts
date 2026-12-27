import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import { chromium, type Browser, type BrowserContextOptions } from "playwright-core";
import { chat, fake, Monland, tag, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

const SCREENS: Record<string, BrowserContextOptions> = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
};

for (const [name, as] of Object.entries(SCREENS)) {
  test.concurrent("what the user types on a mon's secrets card reaches the mon as the paths of files, and is nowhere else, on a " + name, async () => {
    const [k, t] = [await Monland.up(), tag()];
    const typed = { VPN_PSK: "gr3en/heron+'7", VPN_PASSWORD: "hunter2hunter2" };
    const ctx = await browser.newContext(as);
    await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
    await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(k.url + "/m/" + k.mon);

    const secrets = [{ name: "VPN_PSK", label: "Shared key" }, { name: "VPN_PASSWORD", label: "Password" }];
    await fake.next(t + ": go", { what: "tool", calls: [["secrets__ask", { title: "Office VPN", why: "To connect this computer to the office network.", secrets }]] });
    await k.tell(t + ": go");
    const card = page.getByRole("group", { name: "Office VPN", exact: true });
    const password = card.getByLabel("Password", { exact: true });
    const shared = card.getByLabel("Shared key", { exact: true });
    await password.fill(typed.VPN_PASSWORD);
    const eye = card.getByRole("button", { name: "Show what you typed in Password" });
    const types = () => Promise.all([shared, password].map((field) => field.evaluate((el: HTMLInputElement) => `${el.type} ${el.autocomplete}`)));
    expect(await types()).toEqual(["password new-password", "password new-password"]);
    await (as.hasTouch === true ? eye.tap() : eye.click());
    expect(await types()).toEqual(["password new-password", "text off"]);
    expect([await password.inputValue(), await password.evaluate((el) => el === document.activeElement)]).toEqual([typed.VPN_PASSWORD, true]);
    await (as.hasTouch === true ? eye.tap() : eye.click());
    expect(await types()).toEqual(["password new-password", "password new-password"]);
    await card.getByRole("button", { name: "Save" }).click();
    await card.getByText("Not saved yet").waitFor();
    await shared.fill(typed.VPN_PSK);
    await card.getByRole("button", { name: "Save" }).click();
    await card.waitFor({ state: "detached" });

    const files = await until("the mon told", async () => (await chat(k)).map((m) => m.text.match(/^\s*\/\S+\/VPN_(PSK|PASSWORD)\s*$/gm)?.map((line) => line.trim())).find((found) => found?.length === 2));
    expect(files.map((file) => fs.readFileSync(file, "utf8"))).toEqual(Object.values(typed));
    await until("the mon's next turn", async () => (await fake.seen(files[0])).length > 0);
    const seen = JSON.stringify(await fake.seen(""));
    expect(Object.values(typed).filter((value) => seen.includes(value))).toEqual([]);
    const found = Bun.spawnSync(["grep", "-rlaF", ...Object.values(typed).flatMap((value) => ["-e", value]), k.dir]).stdout.toString();
    expect(found.trim().split("\n").sort()).toEqual([...files].sort());
    await ctx.close();
    await k.kill();
  }, 60000);
}
