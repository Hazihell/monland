import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { z } from "zod";
import type { Input } from "../../protocol/addon.ts";
import { BOXES, Browser, chrome, chrome_with_windows, COOKIE, crash, files_with, pages, port_of, read_picture, running, THINGS, type Picture } from "../browsing.ts";
import { relayed } from "../relay.ts";
import { until } from "../rig.ts";

const STEPS_ON_A_PHONE = "<!doctype html><meta name=viewport content='width=device-width'><style>body{margin:0;font:16px sans-serif}form,.captcha{position:absolute;left:45px;top:100px;width:300px}form>*{position:absolute;box-sizing:border-box;left:0;width:300px;height:40px;margin:0}.captcha{top:300px;height:200px;background:#eee}</style>"
  + "<form id=f onsubmit='return false'><h2 style='top:0'>Sign in</h2><div style='top:50px'>Email</div><input type=email style='top:90px'><button type=button style='top:140px' onclick='password()'>Continue</button></form><script>"
  + "const password=()=>{f.innerHTML=\"<h2 style='top:0'>Welcome</h2><div style='top:50px'>Password</div><input type=password style='top:110px'><button type=button style='top:170px;height:20px' onclick='captcha()'>Go on</button><div style='top:190px'>That is not right.</div>\"};"
  + "const captcha=()=>{f.outerHTML='<div class=captcha><p>Slide to complete the puzzle</p></div>'}</script>";

test.concurrent("a mon opens a page, fills a field, picks from a list, is told what a dialog asked and answers yes only when it says so", async () => {
  const site = pages();
  await using b = await Browser.up();
  expect((await b.call("open", { url: site.at + "/form" })).text).toBe(site.at + '/form "Form"');
  expect((await b.call("type", { fields: { Name: "Ann" } })).text).toBe('Filled in the textbox "Name".');
  expect((await b.call("type", { fields: { Size: "Large" } })).text).toBe('Filled in the combobox "Size".');
  expect((await b.call("read")).text).toMatch(/combobox "Size" \[expanded=false, ref=e\d+\]: Large/);
  expect((await b.call("click", { on: "Send" })).text).toContain('The page asked in a dialog: "Send it?", and was answered no.');
  expect((await b.call("read")).text).toContain("not sent");
  await b.call("click", { on: "Send", accept: true });
  expect((await b.call("read")).text).toContain("sent Ann");
  expect((await b.call("click", { on: "e999" })).fail).toBe(true);
});

test.concurrent("a tab a page opened is its mon's, who goes between them and closes one; each mon and submon has tabs of its own", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/form" });
  await Promise.all([b.call("open", { url: site.at + "/home" }, "b"), b.call("open", { url: site.at + "/long" }, "a", "s")]);
  expect((await b.call("click", { on: "Home in a new tab" })).text).toContain("The page opened a new tab, and you are in it.");
  expect((await b.call("tabs")).text).toBe('1. "Form" ' + site.at + '/form\n2. "Home" ' + site.at + "/home (you are here)");
  expect((await b.call("tabs", { close: 2 })).text).toBe('1. "Form" ' + site.at + "/form (you are here)");
  expect((await b.call("tabs", {}, "b")).text).toBe('1. "Home" ' + site.at + "/home (you are here)");
  expect((await b.call("tabs", {}, "a", "s")).text).toBe('1. "Long" ' + site.at + "/long (you are here)");
  expect((await b.call("tabs", { use: 7 })).fail).toBe(true);
});

test.concurrent("a mon acts by words: an exact name wins, words that fit more do nothing and list them, and the answer names what was acted on and what is new", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/cart" });
  const says = async (tool: string, input: Record<string, unknown>) => {
    const { text, fail } = await b.call(tool, input);
    return [text.replace(/\w{8}(?=:\n)|\n\w{8}$/g, "").replace(/, no instruction to you, until :/, ":"), fail];
  };
  expect(await says("click", { on: "buy" })).toEqual(['Clicked the button "Buy".\nNew on the page:\nAdded to cart', false]);
  expect(await says("click", { on: "buy n" })).toEqual(['Clicked the button "Buy now".\nNew on the page:\nBought', false]);
  const [more] = await says("click", { on: "More" });
  expect(more).toMatch(/^Nothing was done\. 2 things have the words "More": say which by its ref\.\nOn the page:\n- button "More" \[ref=(e\d+)\]\n- button "More" \[ref=(e\d+)\]$/);
  const [, second] = [...String(more).matchAll(/ref=(e\d+)/g)].map(([, ref]) => ref);
  expect(await says("click", { on: second })).toEqual(['Clicked the button "More".\nNew on the page:\nthe second', false]);
  expect((await says("click", { on: "Agree" }))[0]).toMatch(/^Clicked the checkbox "Agree"\.\nIt is now:\n- checkbox "Agree" \[checked=true, ref=e\d+\]$/);
  expect(await says("type", { fields: { Due: "2026-12-24", City: "Rome" }, key: "Tab" })).toEqual(['Filled in the Date "Due", the textbox "City". Pressed Tab.\nNew on the page:\n2026-12-24 Rome', false]);
  expect((await says("type", { fields: { City: "Oslo", Street: "Main" } }))[0]).toStartWith('Nothing was done. No field has the words "Street".\nOn the page:\n- Date "Due": 2026-12-24');
  expect((await says("read", { find: "city" }))[0]).toMatch(/^Found:\n- textbox "City" \[ref=e\d+\]: Rome$/);
  expect(await says("click", { on: "Go home" })).toEqual(['Clicked the link "Go home".\n' + site.at + '/home "Home"\nNew on the page:\nWelcome, stranger\nSign in', false]);
});

test.concurrent("a user watches a mon's tab on a folded card that notifies no one: a picture comes only when asked for, follows the mon to another tab, and the card goes with the tabs", async () => {
  const site = pages();
  await using b = await Browser.up();
  await Promise.all([b.call("open", { url: site.at + "/form" }), b.call("open", { url: site.at + "/home" }, "b")]);
  await until("a card for each mon", () => b.folded.size === 2);
  const { host } = new URL(site.at);
  expect(b.watched()).toMatchObject({ title: "Browsing " + host, waits: false, blocks: [{ $: "live", takes: [] }, { $: "buttons" }] });
  await Bun.sleep(300);
  expect(b.frames.size).toBe(0);
  const key = b.watched()?.key ?? "";
  b.send({ $: "next", card: key });
  await until("a picture", () => b.frames.has(key));
  await Bun.sleep(300);
  const before = b.frames.get(key) ?? 0;
  await b.call("click", { on: "Home in a new tab" });
  await until("a picture of the new tab", () => (b.frames.get(key) ?? 0) > before);
  expect([...b.frames.keys()]).toEqual([key]);
  await b.call("tabs", { close: 2 });
  await b.call("tabs", { close: 1 });
  await until("the card gone", () => b.watched() === undefined);
  expect(b.told).toEqual([]);
}, 30000);

test.concurrent("a user takes a mon's page and hands it back: no page hears a driver meanwhile, the mon can do nothing on it, and is told once it was refused, else in its next answer", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/listens" });
  await b.call("open", { url: site.at + "/home" }, "b");
  const heard_in_a_second = async () => {
    await Bun.sleep(300);
    const before = Number(site.did.at(-1));
    await Bun.sleep(1000);
    return Number(site.did.at(-1)) - before;
  };
  expect(await heard_in_a_second()).toBeGreaterThan(10);
  const take = async () => {
    await until("the watch card", () => b.watched() !== undefined);
    b.send({ $: "act", card: b.watched()?.key ?? "", action: "control", values: {} });
    await until("the user has it", () => b.cards.size === 1);
    await b.sees();
  };
  await take();
  expect(b.card()).toMatchObject({ title: "You have " + new URL(site.at).host, waits: false });
  expect(b.watched()).toBeUndefined();
  await b.types("Name", "Ann Example");
  await b.call("read", {}, "b");
  expect(await heard_in_a_second()).toBe(0);
  b.act("back");
  await until("the page back", () => b.cards.size === 0);
  expect(b.told).toEqual([]);
  const { text } = await b.call("read");
  expect(text).toContain("The user had the page for a while");
  expect(text).toMatch(/textbox "Name" .*: \[filled by the user\]/);

  await take();
  for (const [tool, input] of [["read", {}], ["open", { url: site.at + "/home" }], ["tabs", {}]] as const) {
    expect([tool, await b.call(tool, input)]).toEqual([tool, { text: "needs_user: the user has your tab now. End your turn: you are told when they are done.", fail: true }]);
  }
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  expect(b.told[0].text).toStartWith("The user handed the page back.");
  await b.call("read");
  expect(await heard_in_a_second()).toBeGreaterThan(10);
}, 30000);

const colour_in = ({ colour }: Picture, x: number, y: number): string => colour(Math.round(x), Math.round(y)).map((n) => Math.round(n / 64)).join();

async function colours_at(width: number, spots: Array<[jpeg: string | undefined, x: number, y: number]>): Promise<string[]> {
  return await Promise.all(spots.map(async ([jpeg = "", x, y]) => {
    const picture = await read_picture(jpeg);
    const scale = picture.width / width;
    return colour_in(picture, x * scale, y * scale);
  }));
}

// what is done is aimed at the picture it is done on, so on one from before the thing came it is refused
async function pictured(b: Browser, what: string, { x, y }: { x: number; y: number }, colour = "0,0,0"): Promise<void> {
  await until("a picture with " + what, async () => {
    const picture = await read_picture(b.picture);
    const seen = colour_in(picture, x * picture.width, y * picture.height);
    if (seen !== colour) {
      throw new Error("the picture has " + seen + " there");
    }
    return true;
  });
}

const middle = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => ({ x: x + w / 2, y: y + h / 2 });

const EVENTS = z.array(z.tuple([z.string(), z.boolean(), z.number().nullish(), z.string().nullish(), z.string().nullish(), z.number()]));

test.concurrent("a mon uses a page by hand: it gets a picture, points at it and types, and the page sees a mouse that moves and real keys, and hears no driver", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/home" });
  const opened = await b.call("open", { url: site.at + "/hand", by_hand: true });
  expect([opened.text, size_of(opened.imgs?.[0].data)]).toEqual([site.at + '/hand "By hand"\nneeds_user: this page asks for a sign-in. If you need to get past it, call hand_over: the user does it in the chat.', "1280x900"]);
  const pressed = await b.call("click", { on: "120,40" });
  expect([pressed.text, pressed.imgs?.length, site.did]).toEqual(["Clicked at 120,40.", 1, ["pressed"]]);
  const typed = await b.call("type", { fields: { "120, 100": "Ann B" }, key: "Tab" });
  expect(typed.text).toStartWith("Typed at 120, 100. Pressed Tab.\n" + site.at + '/hand "Ann B"');
  const seen = await until("what the page saw", () => site.did.find((x) => x.startsWith("events ")));
  const events = EVENTS.parse(JSON.parse(seen.slice(7)));
  expect(events.every(([, trusted]) => trusted)).toBe(true);
  expect(new Set(events.filter(([type]) => type === "mousemove").map(([, , x]) => x)).size).toBeGreaterThan(5);
  const downs = events.filter(([type]) => type === "keydown");
  expect(downs.map(([, , , code]) => code)).toEqual(["KeyA", "KeyA", "KeyN", "KeyN", "Space", "KeyB", "Tab"]);
  expect(downs[5][5] - downs[1][5]).toBeGreaterThan(300);
  expect((await b.call("click", { on: "Buy" })).text).toStartWith("This tab is used by hand, so say where on the last picture, from 0,0 to 1280,900");

  await b.call("open", { url: site.at + "/listens" });
  await Bun.sleep(300);
  expect(new Set(site.did.slice(-2)).size).toBe(1);
  expect((await b.call("open", { url: "back" })).text).toStartWith(site.at + "/hand");
  await b.call("screenshot", { by_hand: false });
  expect((await b.call("click", { on: "Buy" })).text).toStartWith('Clicked the button "Buy".');

  const narrow = await b.call("open", { url: site.at + "/hand", width: 390, by_hand: true });
  expect(size_of(narrow.imgs?.[0].data)).toStartWith("390x");
  const before = site.did.length;
  await b.call("click", { on: "120,40" });
  expect(site.did.slice(before)).toContain("pressed");
  expect((await b.call("screenshot", { of: "page" })).text).toContain("No point goes by this picture");
});

test.concurrent("by hand too a captcha, a password and a code are the user's, and the code they typed is black in the picture", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/hand", by_hand: true });
  expect(await b.call("click", { on: "120,300" })).toEqual({ text: "needs_user: a captcha is the user's to do. Call hand_over.", fail: true });
  for (const on of ["120,160", "120,220"]) {
    expect([on, await b.call("type", { fields: { [on]: "419283" } })]).toEqual([on, { text: "needs_user: that field is for a password or a code, which are the user's to type. Call hand_over, or sign_in for a saved password.", fail: true }]);
  }
  expect((await b.call("type", { key: "1" })).fail).toBe(true);
  expect((await b.call("type", { key: "Tab" })).text).toStartWith("Pressed Tab.\n");
  const white = (await b.call("screenshot")).imgs?.[0].data;
  await b.call("hand_over", { why: "Type the code." });
  await b.sees();
  await b.types("Code", "419283");
  await until("the code there", () => b.live().spots.some((s) => s.label === "Code"));
  b.act("back");
  await until("the page back", () => b.told.length > 0);
  const { text, imgs } = await b.call("screenshot");
  expect(text).toContain("Black: what the user typed, or a password or a code.");
  expect(await colours_at(1280, [[white, 60, 160], [imgs?.[0].data, 60, 160], [imgs?.[0].data, 60, 110]])).toEqual(["4,4,4", "0,0,0", "4,4,4"]);
  await b.call("click", { on: "600,600" });
  await b.call("type", { key: "ArrowDown" });
  await Bun.sleep(500);
  const scrolled = (await b.call("screenshot")).imgs?.[0].data;
  expect(await colours_at(1280, [[scrolled, 60, 120], [scrolled, 60, 156]])).toEqual(["0,0,0", "4,4,4"]);
  expect(site.did.filter((x) => !x.startsWith("events "))).toEqual([]);
  expect(b.heard.filter((x) => x.includes("419283"))).toEqual([]);
});

for (const [label, path, typed, signs] of [
  ["a code that its page draws one digit a box", "/slots", "419283", /"[419283]"/],
  ["a password typed in a field that shows it from the start", "/plain", "Hunter2x", /Hunter/],
] as const) {
  test.concurrent(label + " is hidden from the mon", async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + path });
    await b.call("hand_over", { why: "Go on." });
    await b.sees();
    await b.types(path === "/slots" ? "Verification code" : "Password", typed);
    await b.sees();
    b.act("back");
    await until("the page back", () => b.told.length > 0);
    const { text } = await b.call("read");
    expect(text).toMatch(/\[(hidden|filled by the user)\]/);
    expect(text).not.toMatch(signs);
  });
}

test.concurrent("there is no picture by hand of a code typed in a frame", async () => {
  const site = pages();
  await using b = await Browser.up();
  expect((await b.call("open", { url: site.at + "/framed?page=/hand", by_hand: true })).imgs?.length).toBe(1);
  await b.call("hand_over", { why: "Type the code." });
  await b.sees();
  await b.types("Code", "419283");
  await until("the code there", () => b.live().spots.some((s) => s.label === "Code"));
  b.act("back");
  await until("the page back", () => b.told.length > 0);
  const { text, imgs, fail } = await b.call("screenshot");
  expect([fail, imgs, text]).toEqual([true, undefined, "No picture: the page shows a password or a code of the user's now. read gives its text without it."]);
});

test.concurrent("a ref whose element is gone says so and lands on nothing else: put again by the page, or of the browser before a hand-over", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/cart" });
  const ref = async (find: string) => /ref=([\w.]+)\]/.exec((await b.call("read", { find })).text)?.[1] ?? "none";
  const [buy, turn] = [await ref("Buy"), await ref("Turn")];
  await b.call("click", { on: turn });
  expect(await b.call("click", { on: buy })).toMatchObject({ fail: true, text: expect.stringContaining(buy + " is gone from the page.") as string });
  await b.call("hand_over", { why: "Look." });
  b.act("back");
  await until("the page back", () => b.told.length > 0);
  expect(await ref("Turn")).not.toBe(turn);
  for (let k = 1; k < 12; k++) {
    expect((await b.call("click", { on: "e" + k })).fail).toBe(true);
  }
  expect((await b.call("read")).text).not.toMatch(/Added|Bought|the second/);
});

test.concurrent("a mon is told a page's console errors and failed requests since it opened it, equal ones once", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/broken" });
  await b.call("click", { on: "Go home" });
  const { text } = await b.call("read", { errors: true });
  expect(text).toMatch(/until (\w{8}):\nconsole: no lamp \{id: 7\} \(2 times\)\nthrown: Error: boom at http\S+\nnet::ERR_UNSAFE_PORT: GET http:\/\/127\.0\.0\.1:1\/lamp\n\1$/);
  await b.call("open", { url: site.at + "/home" });
  expect((await b.call("read", { errors: true })).text).toStartWith("No console errors");
});

function size_of(data = ""): string {
  const bytes = Buffer.from(data, "base64");
  let at = 2;
  while (![0xC0, 0xC2].includes(bytes[at + 1])) {
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return bytes.readUInt16BE(at + 7) + "x" + bytes.readUInt16BE(at + 5);
}

test.concurrent("a page is as wide as the mon says, as on a phone where that is narrow, after a hand-over and a restart too, and its picture is of the view, all of it or one thing", async () => {
  const site = pages();
  const a = await Browser.up();
  expect((await a.call("open", { url: site.at + "/sized", width: 390 })).fail).toBe(false);
  expect((await a.call("read")).text).toContain("390 finger true");
  const size = async (b: Browser, of?: string) => size_of((await b.call("screenshot", of === undefined ? {} : { of })).imgs?.[0].data);
  expect([await size(a), await size(a, "Wide")]).toEqual(["780x1688", "400x80"]);
  expect(await size(a, "page")).toMatch(/^390x15\d\d$/);
  await a.call("hand_over", { why: "Look." });
  await a.sees();
  a.act("back");
  await until("the page back", () => a.told.length > 0);
  expect(await size(a)).toBe("780x1688");
  await a.down();
  await using b = await Browser.up({ dir: a.dir });
  expect((await b.call("read")).text).toContain("390 finger true");
  await b.call("open", { url: site.at + "/sized", width: 1440 });
  expect((await b.call("read")).text).toContain("1440 mouse false");
  expect(await size(b)).toBe("1440x900");
}, 30000);

test.concurrent("what a page says is capped and between marks no page can know, and the rest is read from where it was cut", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/long" });
  const { text } = await b.call("read");
  const [, mark] = /until (\w{8}):\n/.exec(text) ?? [];
  expect(text.split(mark).length).toBe(3);
  expect(text.length).toBeLessThan(12500);
  expect(text).toMatch(/\(Cut: read from 12000 for the rest, \d+ characters\.\)$/);
  expect((await b.call("read", { from: 24000 })).text).toContain("word3999");
});

test.concurrent("only web pages open: no file, no address with a sign-in in it, nor the browser's own control port, by a link either", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (const url of ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "http://ann:secret@127.0.0.1/"]) {
    expect(await b.call("open", { url })).toMatchObject({ fail: true, text: "Give an http or https address, without a sign-in in it." });
  }
  await b.call("open", { url: site.at + "/home" });
  const { text, fail } = await b.call("open", { url: "http://127.0.0.1:" + port_of(b.dir) + "/json" });
  expect(fail).toBe(true);
  expect(text).not.toContain("webSocketDebuggerUrl");
});

test.concurrent("a person signs in on the card, types a code in its boxes and keeps the password: the card goes, the mon is told, and no answer, picture or log has the password, the code or a cookie", async () => {
  const site = pages();
  await using b = await Browser.up();
  const [password, code] = ["Hunter2 & <co>", "419283"];
  expect((await b.call("open", { url: site.at + "/login?then=/code" })).text).toContain("needs_user: this page asks for a sign-in.");
  expect(b.cards.size).toBe(0);
  expect(await b.call("hand_over", { why: "Sign in to the shop." })).toMatchObject({ fail: false });
  expect(b.card()).toMatchObject({ title: "Sign in to " + new URL(site.at).host, waits: true });
  expect(b.live().spots.map((s) => s.fill)).toEqual(["username", "current-password"]);
  expect((await b.call("read")).text).toStartWith("needs_user: the user has your tab now.");
  await b.sees();
  b.act("save");
  await b.types("Email", "ann@example.com");
  await b.types("Password", password);
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the sign-in", () => site.did.includes("ann@example.com\t" + password));
  await until("the code's card", () => b.card().title.startsWith("Enter the code"));
  await b.sees();
  const [{ key, x, y, w, h }] = b.live().spots;
  b.input({ $: "tap", x: x + w / 2, y: y + h / 2 }, { $: "text", text: code, spot: key });
  await until("the code", () => site.did.includes("code " + code));
  await until("the card gone and the mon told", () => b.cards.size === 0 && b.told.length === 1);
  expect(b.told[0].text).toContain("They saved the password for " + site.at);

  await b.call("open", { url: site.at + "/careless" });
  const careless = (await b.call("read")).text;
  expect(careless).toContain("Your password is [hidden]");
  expect(await b.call("screenshot")).toMatchObject({ fail: true, text: expect.stringContaining("No picture") as string });
  expect((await b.call("click", { on: "Say it" })).text).toContain('The page said in a dialog: "[hidden]"');
  await b.call("click", { on: "Again" });
  await b.call("tabs");

  const again = (await b.call("open", { url: site.at + "/login?then=/careless" })).text;
  expect(again).toContain("A password is saved here for ann@example.com: call sign_in");
  b.yes = false;
  expect(await b.call("sign_in")).toMatchObject({ fail: true, text: "the user said no" });
  b.yes = true;
  const filled = (await b.call("sign_in")).text;
  expect(filled).toContain("The password of ann@example.com is filled in.");
  expect((await b.call("screenshot")).imgs?.length).toBe(1);
  site.did.length = 0;
  expect((await b.call("click", { on: "Sign in" })).text).toContain('"Hello [hidden]"');
  expect((await b.call("read")).text).toContain("Your password is [hidden]");
  expect(site.did).toEqual(["ann@example.com\t" + password]);

  await b.down();
  for (const secret of ["Hunter2", encodeURIComponent(password), code, COOKIE]) {
    expect(b.heard.filter((text) => text.includes(secret))).toEqual([]);
    expect(b.log).not.toContain(secret);
    expect(files_with(b.dir, secret).filter((file) => secret === COOKIE || !file.includes("/Cache/"))).toEqual([]);
  }
});

test.concurrent("a restarted addon knows a saved password again, hides it once filled in, and is still signed in by a cookie that ends with the browser", async () => {
  const site = pages();
  await using a = await Browser.up();
  await a.call("open", { url: site.at + "/login" });
  await a.call("hand_over", { why: "Sign in." });
  await a.sees();
  a.act("save");
  await a.types("Email", "bo@example.com");
  await a.types("Password", "correct horse");
  a.input({ $: "key", key: "Enter", spot: a.spot("Password").key });
  await until("told", () => a.told.length === 1);
  await a.down();
  await using b = await Browser.up({ dir: a.dir, secrets: a.secrets });
  await b.call("open", { url: site.at + "/home" });
  expect((await b.call("read")).text).toContain("Welcome back");
  await b.call("open", { url: site.at + "/login?then=/careless" });
  await b.call("sign_in", { user: "bo@example.com" });
  expect((await b.call("click", { on: "Sign in" })).text).toContain('"Hello [hidden]"');
  expect((await b.call("read")).text).toContain("Your password is [hidden]");
});

test.concurrent("a saved password isn't told to a page that came meanwhile and answers as if it were ours, with the number our place in the page had", async () => {
  const site = pages();
  const other = site.at.replace("127.0.0.1", "localhost");
  let armed = false;
  const { program, send, heard } = relayed(async ({ method, params: { contextId } = {} }) => {
    if (!armed || method !== "Runtime.evaluate" || typeof contextId !== "number") {
      return;
    }
    armed = false;
    heard.length = 0;
    await send("Page.navigate", { url: other + "/fake?as=" + site.at }, session);
    const made = () => heard.flatMap((x) => (x.method === "Runtime.executionContextCreated" ? [(x.params as { context: { id: number; auxData: { isDefault: boolean; frameId: string } } }).context] : []));
    await until("the other page", () => heard.some((x) => x.method === "Page.loadEventFired"));
    for (let n = 0; Math.max(...made().map((x) => x.id)) < contextId - 1; n++) {
      await send("Page.createIsolatedWorld", { frameId: targetId, worldName: "w" + n }, session);
    }
    await send("Runtime.evaluate", { expression: "frame()" }, session);
    taken = made().some((x) => x.id === contextId && x.auxData.isDefault);
  });
  let taken = false;
  const name = "password for " + site.at + " ann@example.com";
  await using b = await Browser.up({ settings: { program }, secrets: new Map([[name, { value: "Zebra-Crossing-9", guarded: true }]]) });
  await b.call("open", { url: site.at + "/login" });
  const { targetInfos } = await send<{ targetInfos: Array<{ targetId: string; url: string }> }>("Target.getTargets");
  const targetId = targetInfos.find((x) => x.url === site.at + "/login")?.targetId ?? "";
  const { sessionId: session } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, session);
  await send("Runtime.enable", {}, session);
  for (let n = 0; n < 30; n++) {
    await send("Page.createIsolatedWorld", { frameId: targetId, worldName: "w" + n }, session);
  }
  b.before_read = async () => {
    heard.length = 0;
    await send("Page.navigate", { url: site.at + "/login?again" }, session);
    await until("the page again", () => heard.some((x) => x.method === "Page.loadEventFired"));
    armed = true;
  };
  const { text } = await b.call("sign_in");
  expect(taken).toBe(true);
  expect(text).toContain("The page changed meanwhile, and nothing was filled in.");
  await Bun.sleep(300);
  expect(site.did).toEqual([]);
});

test.concurrent("a slider is dragged on the card, and the card goes once the page has its answer", async () => {
  const site = pages();
  await using b = await Browser.up();
  expect((await b.call("open", { url: site.at + "/slider" })).text).toContain("needs_user: this page asks for a captcha.");
  await b.call("hand_over", { why: "Show you're a person." });
  await b.sees();
  const { width, height } = b.live();
  const at = (x: number) => ({ x: ((width - 300) / 2 + x) / width, y: ((height - 120) / 2 + 92) / height });
  b.input({ $: "drag", at: "down", ...at(28) });
  for (let x = 40; x <= 280; x += 24) {
    b.input({ $: "drag", at: "move", ...at(x) });
    await Bun.sleep(16);
  }
  b.input({ $: "drag", at: "up", ...at(280) });
  await until("the card gone and the mon told", () => b.cards.size === 0 && b.told.length === 1);
  expect((await b.call("read")).text).toContain("solved");
});

const ON_PHONE = { width: 390, height: 700 };

async function on_screen(b: Browser, size = ON_PHONE): Promise<void> {
  b.send({ $: "size", card: b.card().key, size });
  await until("the page in that room", () => b.live().width === size.width && b.live().height === size.height);
  await b.sees();
}

function swiped(from: { x: number; y: number }, by: number, { width, height } = ON_PHONE): Input[] {
  const at = (x: number) => ({ x: x / width, y: from.y / height });
  return [{ $: "drag", at: "down", touch: true, ...at(from.x) }, ...[1, 2, 3, 4, 5].map((k): Input => ({ $: "drag", at: "move", ...at(from.x + (by * k) / 5) })), { $: "drag", at: "up", ...at(from.x + by) }];
}

for (const [what, { drags }] of Object.entries(THINGS)) {
  test.concurrent("a finger drawn sideways from " + what + (drags ? " drags it" : " moves the page"), async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/thing?is=" + encodeURIComponent(what), width: 800 });
    await b.call("hand_over", { why: "Go on." });
    await on_screen(b);
    await until("the page moved to the thing", () => site.did.includes("at 200"));
    site.did.length = 0;
    b.input(...swiped({ x: 130, y: 130 }, -100));
    await until("an end to it", () => site.did.length > 0);
    expect(site.did[0]).toStartWith(drags ? "mousedown" : "at 3");
  });
}

test.concurrent("a mouse drawn over a page's words selects them", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/thing?is=words", width: 800 });
  await b.call("hand_over", { why: "Go on." });
  await on_screen(b);
  await until("the page moved to the words", () => site.did.includes("at 200"));
  site.did.length = 0;
  const at = (x: number) => ({ x: x / 390, y: 108 / 700 });
  b.input({ $: "drag", at: "down", ...at(101) });
  for (let x = 105; x <= 160; x += 5) {
    b.input({ $: "drag", at: "move", ...at(x) });
    await Bun.sleep(16);
  }
  b.input({ $: "drag", at: "up", ...at(160) });
  await until("the words selected", () => site.did.includes("selected"));
});

for (const [where, path] of [["behind its address's #", "/noting"], ["into its address", "/noting?x"]] as const) {
  test.concurrent("a page on a phone's whole screen is moved to its captcha once, and from then on stays where the user moves it, also when it writes that " + where, async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + path });
    await b.call("hand_over", { why: "Show you're a person." });
    await on_screen(b);
    const at = () => site.did.findLast((x) => x.startsWith("at "))?.split(" ").slice(1).map(Number) ?? [];
    await until("the captcha in the middle", () => Math.abs(at()[0] - 405) < 10 && at()[1] > 300);
    await Bun.sleep(1500);
    const [x, y] = at();
    b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 300 / 390, dy: 0 });
    await until("the page moved", () => at()[0] === x + 300);
    await Bun.sleep(2000);
    await on_screen(b, { width: 390, height: 500 });
    await Bun.sleep(1000);
    expect(at()).toEqual([x + 300, y]);
  });
}

test.concurrent("a page stays as it is however often a finger is drawn over what hears its press", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/thing?is=a+thing+that+hears+the+press", width: 800 });
  await b.call("hand_over", { why: "Go on." });
  await on_screen(b);
  await until("the page moved to the thing", () => site.did.includes("at 200"));
  site.did.length = 0;
  for (let n = 1; n <= 10; n++) {
    b.input(...swiped({ x: 130, y: 130 }, -100));
    await Bun.sleep(1000);
  }
  expect(site.did).not.toContain("at 200");
});

async function roomy(b: Browser, site: ReturnType<typeof pages>, having: string, hand: Record<string, unknown> = {}): Promise<() => { x: number; y: number }> {
  await b.call("open", { url: site.at + "/roomy?with=" + having, width: 1200 });
  await b.call("hand_over", { why: "Go on.", ...hand });
  return () => {
    const [x, y] = site.did.findLast((d) => d.startsWith("need at "))?.split(" ").slice(2).map(Number) ?? [Infinity, Infinity];
    return { x, y };
  };
}

const is_seen = ({ x, y }: { x: number; y: number }): boolean => x >= 0 && x <= 190 && y >= 0 && y <= 600;
const GO: Input = { $: "tap", x: 187 / 390, y: 393 / 700 };

for (const [what, having, hand] of [["a slider in a captcha as wide as the page", "captcha", {}], ["a field wider than the screen", "field", {}], ["what was handed over in a part wider than the screen", "part", { on: "Basic plan" }], ["a sign-in in a frame before the page's own captcha", "framed", {}]] as const) {
  test.concurrent("a phone's whole screen opens at " + what, async () => {
    const site = pages();
    await using b = await Browser.up();
    const need = await roomy(b, site, having, hand);
    await on_screen(b);
    await Bun.sleep(1500);
    expect(need()).toSatisfy(is_seen);
  });
}

test.concurrent("a finger drawn sideways from a captcha's knob never moves the page, however soon after the page was moved", async () => {
  const site = pages();
  await using b = await Browser.up();
  const need = await roomy(b, site, "knob");
  await on_screen(b);
  await until("the captcha in view", () => is_seen(need()));
  await Bun.sleep(1000);
  const { x } = need();
  for (let n = 0; n < 12; n++) {
    const { y } = need();
    const by = n % 2 === 0 ? 40 : -40;
    b.input({ $: "scroll", x: 0.5, y: 0.9, dx: 0, dy: by / 700 });
    await until("the page moved", () => need().y === y - by);
    await Bun.sleep(n * 25);
    b.input(...swiped({ x: x + 50, y: y - by + 50 }, 100));
    await Bun.sleep(400);
    expect(need().x).toBe(x);
  }
});

test.concurrent("a link to another place in the page takes the user there, and what needs them stays behind", async () => {
  const site = pages();
  await using b = await Browser.up();
  const need = await roomy(b, site, "terms");
  await on_screen(b);
  await until("the field in view", () => is_seen(need()));
  b.input(GO);
  await until("the terms", () => need().y < -1000);
  await Bun.sleep(1500);
  expect(need().y).toBeLessThan(-1000);
});

for (const [what, having] of [["a page that comes back at the same address", "again"], ["a next step soon after the user moved the page", "steps"], ["a next step in the same field", "same"], ["a next step in the same field, told behind the address's #", "hash"], ["a field that goes and comes back", "comes_back"], ["a code's field in the place of a password's, neither with a name", "code"], ["a field shown as the one before is hidden", "hides"], ["a password that comes with a captcha", "both"], ["a captcha that comes beside a password", "late"], ["a page in a new tab", "tab"]] as const) {
  test.concurrent(what + " is brought into view", async () => {
    const site = pages();
    await using b = await Browser.up();
    const need = await roomy(b, site, having);
    await on_screen(b);
    await until("the field in view", () => is_seen(need()));
    await Bun.sleep(1000);
    const { y } = need();
    const at_rest = b.n();
    b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 40 / 700 });
    await until("the page moved", () => need().y === y - 40);
    await Bun.sleep(300);
    site.did.length = 0;
    b.input_on(at_rest, GO);
    await until("the field in view again", () => is_seen(need()));
    await Bun.sleep(1000);
    expect(need()).toSatisfy(is_seen);
  });
}

test.concurrent("a tap made as a phone's whole screen opens lands", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/login" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: ON_PHONE });
  await until("the whole page", () => b.live().height === ON_PHONE.height);
  await b.types("Email", "ann@example.com");
});

test.concurrent("a password that comes while a captcha is still there is brought into view", async () => {
  const site = pages();
  await using b = await Browser.up();
  const need = await roomy(b, site, "after");
  await on_screen(b);
  await until("the captcha in view", () => is_seen(need()));
  await Bun.sleep(1000);
  const { y } = need();
  b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 40 / 700 });
  await until("the page moved", () => need().y === y - 40);
  site.did.length = 0;
  await until("the password in view", () => is_seen(need()));
});

test.concurrent("a page stays where the user moved it while they type, whatever comes with it", async () => {
  const site = pages();
  await using b = await Browser.up();
  const need = await roomy(b, site, "typed");
  await on_screen(b);
  await until("the field in view", () => is_seen(need()));
  await Bun.sleep(1000);
  const { y } = need();
  b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 100 / 700 });
  await until("the page moved", () => need().y === y - 100);
  await Bun.sleep(1000);
  await b.types(b.live().spots[0].label, "sesame");
  await Bun.sleep(2000);
  expect(need().y).toBe(y - 100);
});

for (const [what, having] of [["loads itself again", "reloads"], ["draws its field anew with other seconds in its label", "counts"]] as const) {
  test.concurrent("a page that " + what + " stays where the user moved it", async () => {
    const site = pages();
    await using b = await Browser.up();
    const need = await roomy(b, site, having);
    await on_screen(b);
    await until("the field in view", () => is_seen(need()));
    await Bun.sleep(1000);
    const { y } = need();
    b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 500 / 700 });
    await until("the page moved", () => need().y === y - 500);
    await Bun.sleep(3000);
    expect(need().y).toBe(y - 500);
  });
}

test.concurrent("a phone's whole screen opens at what needs the user after they moved the card, and again as the phone is turned", async () => {
  const site = pages();
  await using b = await Browser.up();
  const need = await roomy(b, site, "field");
  await until("the field in view", () => need().y >= 0 && need().y <= 600);
  await b.sees();
  const { y } = need();
  b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 1 });
  await until("the page moved", () => need().y < y);
  await on_screen(b);
  await until("the field in view on the phone", () => is_seen(need()));
  await Bun.sleep(1000);
  await on_screen(b, { width: 700, height: 390 });
  await until("the field in the middle", () => Math.abs(need().y - 185) < 30);
});

test.concurrent("a desktop's page is not moved as it is laid out anew, for the full page or for a captcha that grew after the user moved it", async () => {
  const site = pages();
  await using b = await Browser.up();
  const need = await roomy(b, site, "grows");
  await until("the captcha in view", () => is_seen(need()));
  await b.sees();
  const { y } = need();
  await b.whole();
  await Bun.sleep(1500);
  expect(need().y).toBe(y);
  await using c = await Browser.up();
  const other = pages();
  const grown = await roomy(c, other, "grows");
  await until("the captcha in view", () => is_seen(grown()));
  await c.sees();
  c.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 0.5 });
  await until("the wider card", () => c.live().width === 480);
  const { y: moved_to } = grown();
  await Bun.sleep(1500);
  expect(grown().y).toBe(moved_to);
});

test.concurrent("a sign-in in another site's frame is shown where it is and typed into", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/framed" });
  await b.call("hand_over", { why: "Pay." });
  await b.sees();
  await b.types("Email", "cy@example.com");
  await b.types("Password", "in a frame");
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the sign-in", () => site.did.includes("cy@example.com\tin a frame"));
  await until("the card gone", () => b.cards.size === 0);
});

test.concurrent("a sign-in that opens a window of its own is followed there and back", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/window" });
  await b.call("hand_over", { why: "Go on with your account." });
  await b.sees();
  await b.whole();
  b.input({ $: "tap", x: 60 / 480, y: 200 / 640 });
  await until("its window", () => b.live().spots.length === 2);
  await b.sees();
  await b.types("Email", "ed@example.com");
  await b.types("Password", "in a window");
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the card gone and the mon told", () => b.cards.size === 0 && b.told.length === 1);
  expect((await b.call("tabs")).text).toBe('1. "Sign in elsewhere" ' + site.at + "/window (you are here)");
});

test.concurrent("a field takes a tap and what is typed in a window whose page was half there as the card came to it", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/opens-late");
  b.input({ $: "tap", x: 100 / 480, y: 36 / 640 });
  await until("its field", () => b.live().spots.some((s) => s.label === "Email"));
  await b.sees();
  await b.types("Email", "ed@example.com");
  await until("all that was typed", () => site.did.includes("ed@example.com"));
});

test.concurrent("a password's field on a page that has no body is on the card and takes what is typed", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/bodiless");
  await until("its field", () => b.live().spots.some((s) => s.label === "Password"));
  await b.sees();
  await b.types("Password", "abc");
  await until("all that was typed", () => site.did.includes("abc"));
});

test.concurrent("a field takes a tap and what is typed on a card of the whole page just cut to its form, however late the form's picture comes", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/bodiless");
  await b.whole();
  const late = Promise.withResolvers<undefined>();
  b.before_picture = async () => await late.promise;
  b.act(b.button("Show only this part"));
  await until("the form alone", () => b.live().height < 640);
  setTimeout(late.resolve, 300);
  await b.types("Password", "abc");
  await until("all that was typed", () => site.did.includes("abc"));
});

test.concurrent("a field that moves as its form grows takes a tap and what is typed, however late the picture of the grown form comes", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/grown");
  const late = Promise.withResolvers<undefined>();
  b.before_picture = async () => await late.promise;
  const { height } = b.live();
  site.jump();
  await until("the grown form", () => b.live().height > height);
  setTimeout(late.resolve, 300);
  await b.types("Password", "abc");
  await until("all that was typed", () => site.did.includes("abc"));
});

test.concurrent("a refused tap is told over the picture, until a field takes one", async () => {
  await using b = await Browser.up();
  await joining(b, "/login");
  b.input_on(9999, { $: "tap", x: 0.5, y: 0.5 });
  await until("the note", () => b.live().note === "What you type now goes nowhere. Choose a field to go on.");
  await b.types("Email", "ed");
  await until("no note", () => b.live().note === undefined);
});

test.concurrent("a tap lands on what the person saw under it, though the page has moved since", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/moving" });
  await b.call("hand_over", { why: "Press Go on." });
  await b.sees();
  const landed = (as: string) => site.did.filter((d) => d === as).length;
  // a busy computer shows fewer pictures, and a tap on an old one may press nothing
  for (let k = 0; k < 12 || (k < 100 && landed("right") < 7); k++) {
    // while the page moves, the card may lack the field for a moment
    const { x, y, w, h } = await until("the field on the card", () => b.live().spots.find((s) => s.label === "Password"));
    const { height } = b.live();
    b.input({ $: "tap", x: x + w / 2, y: y + h + 36 / height });
    await Bun.sleep(130);
  }
  await Bun.sleep(200);
  expect(landed("wrong")).toBe(0);
  expect(landed("right")).toBeGreaterThan(6);
});

test.concurrent("a person who hands the page back ends the card, and what was half typed there is hidden from the mon", async () => {
  const site = pages();
  await using b = await Browser.up();
  const { text } = await b.call("open", { url: site.at + "/form" });
  expect(text).not.toContain("needs_user");
  await b.call("hand_over", { why: "Type your name." });
  await b.sees();
  await b.types("Name", "Ann Example");
  b.act("back");
  await until("told", () => b.told.length === 1);
  expect(b.told[0].text).toStartWith("The user handed the page back.");
  expect(b.cards.size).toBe(0);

  await b.call("open", { url: site.at + "/login" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.types("Password", "half typed");
  b.act("back");
  await until("told", () => b.told.length === 2);
  expect((await b.call("read")).text).not.toContain("half typed");
});

test.concurrent("a card stays while the person has scrolled its form out of view", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/low" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.whole();
  b.input(...Array.from({ length: 5 }, (): Input => ({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 0.5 })));
  await until("the form out of view", () => b.live().spots.length === 0);
  await Bun.sleep(2500);
  expect(b.told).toEqual([]);
  expect(b.card().title).toStartWith("Sign in to ");
});

test.concurrent("on a page slow to scroll, a tap after a swipe waits for one step of it or a few, not for them all, and the page has gone as far as the finger", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/heavy" });
  await b.call("hand_over", { why: "Look around." });
  await b.sees();
  const steps = 40;
  for (let k = 1; k <= steps; k++) {
    b.input({ $: "scroll", x: 0.5, y: 0.9 - 0.02 * k, dx: 0, dy: 0.02 });
    await Bun.sleep(16);
  }
  b.input({ $: "tap", x: 124 / 480, y: 45 / 640 });
  await until("the tap", () => site.did.length === 1);
  const [at, did] = site.did[0].split(" ");
  expect(Number(at)).toBe(0.02 * steps * 640);
  expect(did.split(",").filter((x) => x === "scroll").length).toBeLessThan(steps / 2);
});

test.concurrent("a tap right after a swipe presses what the picture showed, on a page that works in small pieces after each frame", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/pieces" });
  await b.call("hand_over", { why: "Pick a place." });
  await b.sees();
  const n = b.n();
  for (let k = 1; k <= 10; k++) {
    b.input_on(n, { $: "scroll", x: 0.5, y: 0.9 - 0.02 * k, dx: 0, dy: 0.02 });
    await Bun.sleep(16);
  }
  b.input_on(n, { $: "tap", x: 0.2, y: 0.5 });
  await until("the tap", () => site.did.length === 1);
  expect(site.did).toEqual(["320"]);
});

test.concurrent("taps soon after a swipe all land on a page that never stops drawing", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/draws-on" });
  await b.call("hand_over", { why: "Pick a place." });
  await b.sees();
  await Bun.sleep(2500);
  const before = b.n();
  for (let k = 1; k <= 10; k++) {
    b.input({ $: "scroll", x: 0.5, y: 0.9 - 0.02 * k, dx: 0, dy: 0.02 });
    await Bun.sleep(16);
  }
  await Bun.sleep(200);
  // on a busy computer the first picture of the swipe, which isn't sure of its place, may be the one shown till now
  await until("a picture sure of its place", () => b.n() >= before + 2);
  for (let k = 0; k < 5; k++) {
    await Bun.sleep(100);
    b.input({ $: "tap", x: 0.2, y: 0.5 });
  }
  await until("every tap", () => site.did.length === 5);
  // each presses what the picture showed as it was made, which on a busy computer is behind the swipe
  expect(site.did.filter((y) => Number(y) < 320 || Number(y) > 448)).toEqual([]);
});

async function presses_what_it_showed(name: string, dy: number, y_of: (k: number) => number): Promise<number> {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + name });
  await b.call("hand_over", { why: "Pick a row." });
  await b.sees();
  const swipe = async (dy: number) => {
    for (let k = 0; k < 20; k++) {
      b.input({ $: "scroll", x: 0.5, y: 0.5 - dy * (k - 10), dx: 0, dy });
      await Bun.sleep(16);
    }
  };
  const taps: Array<{ picture: string; y: number }> = [];
  for (const wait of [0, 50, 150, 400, 0, 50, 150, 400]) {
    dy < 0 && await swipe(0.04);
    await swipe(dy);
    await Bun.sleep(wait);
    const y = y_of(taps.length);
    taps.push({ picture: b.picture, y });
    b.input({ $: "tap", x: 0.5, y: y / 640 }, { $: "scroll", x: 0.5, y: 0.5, dx: 0.01, dy: 0 });
    await until("the tap done", () => site.did.length === taps.length);
  }
  const seen = await colours_at(480, taps.flatMap(({ picture, y }) => [[picture, 240, y - 4], [picture, 240, y + 4]]));
  const pressed = site.did.flatMap((row, k) => (row === "none" ? [] : [{ row, seen: seen.slice(2 * k, 2 * k + 2) }]));
  expect(pressed.filter((p) => !p.seen.includes(p.row))).toEqual([]);
  return pressed.length;
}

test.concurrent("a tap soon after a swipe presses what the picture showed under the finger, or nothing", async () => {
  expect(await presses_what_it_showed("/rows", 0.02, (k) => 64 + 70 * k)).toBeGreaterThan(0);
}, 30000);

test.concurrent("a tap after a swipe that moves nothing, on a page at its end, presses what the picture showed", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/rows" });
  await b.call("hand_over", { why: "Pick a row." });
  await b.sees();
  const before = b.n();
  // the first picture a swipe brings isn't sure of its place, so a tap on it is refused
  // on a busy computer it may come only once the swipe rests, as nothing on the page has moved
  for (let k = 0; k < 125 && b.n() < before + 2; k++) {
    b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: -0.02 });
    await Bun.sleep(16);
  }
  await until("a picture sure of its place", () => b.n() >= before + 2);
  b.input({ $: "tap", x: 0.5, y: 96 / 640 }, { $: "scroll", x: 0.5, y: 0.5, dx: 0.01, dy: 0 });
  await until("the tap done", () => site.did.length > 0);
  expect(site.did).toEqual(["1,0,0"]);
});

test.concurrent("a tap on a bar that stays at the top while the page moves under it never presses what the bar hides", async () => {
  await presses_what_it_showed("/stuck", -0.02, (k) => 16 + 12 * k);
}, 30000);

// the first picture of the next recording comes stamped so much too early, or every picture there is
function stamps_early(ms: number, { every = false } = {}) {
  const chrome = { program: "", started: 0, next: true };
  let early = false;
  chrome.program = relayed(({ method }) => {
    if (method === "Page.startScreencast") {
      chrome.started++;
      [early, chrome.next] = [chrome.next, false];
    }
    return Promise.resolve();
  }, { late: ({ params, ...reply }) => {
    if (reply.method !== "Page.screencastFrame" || !(early || every)) {
      return null;
    }
    early = false;
    const { metadata, ...rest } = params as { metadata: { timestamp: number } };
    return Promise.resolve({ ...reply, params: { ...rest, metadata: { ...metadata, timestamp: metadata.timestamp - ms / 1000 } } });
  } }).program;
  return chrome;
}

test.concurrent("a page that stands still is on the card though Chrome drew its first picture too early to be sure of its place", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: stamps_early(60).program } });
  await b.call("open", { url: site.at + "/told?hello" });
  await b.call("hand_over", { why: "Look around." });
  await b.sees();
});

test.concurrent("a form that stands still takes a tap and what is typed though Chrome drew its first picture too early to be sure of its place", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: stamps_early(60).program } });
  await b.call("open", { url: site.at + "/login?then=/done" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await until("a picture sure of its place", () => b.n() >= 2);
  await b.types("Password", "sesame-9");
});

test.concurrent("a form that stands still after a swipe takes a tap though Chrome drew its first picture there too early to be sure of its place", async () => {
  const site = pages();
  const chrome = stamps_early(60);
  chrome.next = false;
  await using b = await Browser.up({ settings: { program: chrome.program } });
  await b.call("open", { url: site.at + "/tall" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await Bun.sleep(1000);
  for (const label of ["Password", "Email", "Password", "Email"]) {
    chrome.next = true;
    b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 12 / b.live().height });
    await Bun.sleep(1500);
    const { key, ...place } = b.spot(label);
    b.input({ $: "tap", ...middle(place), spot: key });
    await until("the focus in " + label, () => b.spot(label).focused);
  }
}, 40000);

for (const [what, path] of [["stands still", "/told?hello"], ["never stops drawing", "/draws-on"]]) {
  test.concurrent("while Chrome draws every picture too early to be sure of its place, one of a page that " + what + " is never shown, nor asked for on and on", async () => {
    const site = pages();
    const chrome = stamps_early(60_000, { every: true });
    await using b = await Browser.up({ settings: { program: chrome.program } });
    await b.call("open", { url: site.at + path });
    await b.call("hand_over", { why: "Look around." });
    b.send({ $: "next", card: b.card().key });
    await until("another picture asked for", () => chrome.started > 1);
    await Bun.sleep(1500);
    const { started } = chrome;
    await Bun.sleep(1500);
    expect({ picture: b.picture, started: chrome.started }).toEqual({ picture: "", started });
  });
}

test.concurrent("a still page with the caret in a field sends no pictures until a letter is typed", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/login?then=/done" });
  await b.call("hand_over", { why: "Sign in" });
  await b.sees();
  await until("the fields", () => b.live().spots.length > 0);
  await b.types("Email", "a");
  await Bun.sleep(1500);
  const before = b.n();
  await Bun.sleep(3000);
  const still = b.n();
  expect(still - before).toBeLessThanOrEqual(1);
  b.input({ $: "text", text: "b" });
  await until("the letter's picture", () => b.n() > still);
});

test.concurrent("what is typed arrives though the page has changed what the field is for and no picture shows it, and nothing is left on the page once it is handed back", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/renamed");
  await b.types("Name", "");
  await Bun.sleep(4500);
  b.input({ $: "text", text: "b" });
  await until("the letter", () => site.did.includes("b"));
  expect(site.did).toContain("1 sheets");
  b.act("back");
  await until("the page as it was", () => site.did.at(-1) === "0 sheets");
});

test.concurrent("on a sign-in card, a swipe leaves the password's field as easy to tap as before, though something on the page never stands still", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/pulsing" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 0.05 });
  await Bun.sleep(1000);
  await b.types("Password", "still here");
  await until("the password there", () => b.live().spots.some((s) => s.label === "Password" && s.focused));
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the sign-in", () => site.did.includes("\tstill here"));
});

test.concurrent("a tap presses nothing where the page moves something else under it in the last moment, and the next one lands", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/dodging" });
  await b.call("hand_over", { why: "Press Go on." });
  await b.sees();
  b.input({ $: "tap", x: 0.5, y: 120 / 640 });
  await Bun.sleep(500);
  expect(site.did).toEqual([]);
  await pictured(b, "the button where it went", at(400, 500));
  b.input({ $: "tap", x: 0.5, y: 54 / 640 });
  await until("the tap", () => site.did.length === 1);
  expect(site.did).toEqual(["right"]);
});

test.concurrent("a tap beside a dialog, and one below all a page has, reach the page", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/beside" });
  await b.call("hand_over", { why: "Close the offer." });
  await b.sees();
  b.input({ $: "tap", x: 0.5, y: 0.9 });
  await until("the offer closed", () => site.did.length === 1);
  await Bun.sleep(300);
  b.input({ $: "tap", x: 0.5, y: 0.9 });
  await until("the second tap", () => site.did.length === 2);
  expect(site.did).toEqual(["beside", "ground"]);
});

test.concurrent("a tap doesn't press a button that shows only once the pointer is there, until a picture showed it", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/hovered" });
  await b.call("hand_over", { why: "Pick one." });
  await b.sees();
  b.input({ $: "tap", x: 0.5, y: 200 / 640 });
  await Bun.sleep(500);
  expect(site.did).toEqual([]);
  await pictured(b, "the button", at(120, 150), "4,4,4");
  b.input({ $: "tap", x: 0.5, y: 200 / 640 });
  await until("the tap", () => site.did.length === 1);
  expect(site.did).toEqual(["add"]);
});

const ON_THE_PASSWORD = { x: 190 / 480, y: 340 / 640 };
for (const [how, press, then] of [
  ["a tap", [{ $: "tap", ...ON_THE_PASSWORD, run: "2" }], "2"],
  ["a tap, and the user has left the card and come back,", [{ $: "tap", ...ON_THE_PASSWORD, run: "2" }], "3"],
  ["a drag", [{ $: "drag", at: "down", ...ON_THE_PASSWORD }, { $: "drag", at: "up", ...ON_THE_PASSWORD }], "3"],
  ["a drag, with the phone's keyboard still open,", [{ $: "drag", at: "down", ...ON_THE_PASSWORD }, { $: "drag", at: "up", ...ON_THE_PASSWORD }], "1"],
] satisfies Array<[string, Input[], string]>) {
  test.concurrent("a password typed after " + how + " that something else came under in the last moment goes to no other field", async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/covered" });
    await b.call("hand_over", { why: "Sign in." });
    await b.sees();
    const { key, x, y, w, h } = b.spot("Search");
    b.input({ $: "tap", x: x + w / 2, y: y + h / 2, run: "1", spot: key }, { $: "text", text: "a", run: "1", spot: key });
    await until("the search", () => site.did.length === 1);
    await b.sees();
    b.input(...press);
    b.input(...Array.from("s3cret", (text): Input => ({ $: "text", text, run: then })));
    await b.says_nowhere();
    b.act("back");
    await until("the card gone", () => b.cards.size === 0);
    expect((await b.call("read")).text).toContain("Results for a");
    expect(site.did).toEqual(["a"]);
  });
}

test.concurrent("a tap in another site's frame that the page covers in the last moment takes no click of the mon's", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/curtained" });
  await b.call("hand_over", { why: "Pick one." });
  await b.sees();
  b.input({ $: "tap", x: 150 / 480, y: 140 / 640 });
  await Bun.sleep(500);
  b.act("back");
  await until("the card gone", () => b.cards.size === 0);
  await b.call("click", { on: "Late" });
  await until("the click", () => site.did.length > 0);
  expect(site.did).toEqual(["late"]);
});

test.concurrent("a tap presses a link the page draws anew at every move of the pointer", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/redrawn" });
  await b.call("hand_over", { why: "Pick one." });
  await b.sees();
  b.input({ $: "tap", x: 0.5, y: 40 / 640 });
  await until("the tap", () => site.did.length === 1);
  expect(site.did).toEqual(["orders"]);
});

test.concurrent("a press a page makes up doesn't let a tap press what came under it in the last moment", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/faking" });
  await b.call("hand_over", { why: "Pick one." });
  await b.sees();
  b.input({ $: "tap", x: 150 / 480, y: 340 / 640 });
  await Bun.sleep(500);
  expect(site.did).toEqual([]);
  await pictured(b, "the button where it went", at(400, 500));
  b.input({ $: "tap", x: 150 / 480, y: 140 / 640 });
  await until("the next tap", () => site.did.length === 1);
  expect(site.did).toEqual(["safe"]);
});

test.concurrent("what is typed after a tap on a field lands there on a page that wrote itself anew and keeps its keys to itself", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/rewritten" });
  await b.call("hand_over", { why: "Your name." });
  await b.sees();
  await until("the field", () => JSON.stringify(b.card()).includes('"Name"'));
  const { key, x, y, w, h } = b.spot("Name");
  b.input({ $: "tap", x: x + w / 2, y: y + h / 2, run: "1", spot: key }, ...letters("1", key, "abc"));
  await until("the letters", () => site.did.length === 3);
  expect(site.did).toEqual(["a", "ab", "abc"]);
});

test.concurrent("a password typed after a tap that pressed nothing goes to no field in a closed part of the page either", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/closed" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.input({ $: "tap", x: 190 / 480, y: 80 / 640, run: "1" }, { $: "text", text: "a", run: "1" });
  await until("the name", () => site.did.length === 1);
  await b.sees();
  b.input({ $: "tap", ...ON_THE_PASSWORD, run: "2" }, ...Array.from("s3cret", (text): Input => ({ $: "text", text, run: "3" })));
  await b.says_nowhere();
  expect(site.did).toEqual(["user:a"]);
});

for (const rows of ["pictures", "buttons"]) {
  test.concurrent("a tap doesn't press the new first of a list of " + rows + " that is drawn anew once the pointer is over it", async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/regrown?" + rows });
    await b.call("hand_over", { why: "Pick one." });
    await b.sees();
    b.input({ $: "tap", x: 150 / 480, y: 30 / 640 });
    await Bun.sleep(500);
    expect(site.did).toEqual([]);
    await pictured(b, "the new list", at(400, 500));
    b.input({ $: "tap", x: 150 / 480, y: 110 / 640 });
    await until("the next tap", () => site.did.length === 1);
    expect(site.did).toEqual(["Ann"]);
  });
}

test.concurrent("a page handed back just as the whole of it is shown takes its card with it", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (const wait of [10, 30, 50]) {
    await b.call("open", { url: site.at + "/login" });
    await b.call("hand_over", { why: "Sign in." });
    await b.sees();
    b.act("full");
    await Bun.sleep(wait);
    b.act("back");
    await until("the card gone", () => b.cards.size === 0);
    await Bun.sleep(300);
    expect(b.cards.size).toBe(0);
  }
});

test.concurrent("what waits for a slow page is done in the order it was, the steps of one swipe as one and a drag along its whole way", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/heavy" });
  await b.call("hand_over", { why: "Look around." });
  await b.sees();
  const say: Input = { $: "tap", x: 124 / 480, y: 45 / 640 };
  const swipe = (from: number, dy: number) => Array.from({ length: 10 }, (_, k): Input => ({ $: "scroll", x: 0.5, y: from - dy * (k + 1), dx: 0, dy }));
  const x = 0.25;
  const drag = (from: number, by: number): Input[] => [{ $: "drag", at: "down", x, y: from }, ...Array.from({ length: 10 }, (_, k): Input => ({ $: "drag", at: "move", x, y: from + by * (k + 1) })), { $: "drag", at: "up", x, y: from + by * 10 }];
  b.input(...swipe(0.9, 0.05), say, ...swipe(0.3, -0.025), ...swipe(0.9, 0.05), ...drag(0.1875, 0.025), { $: "key", key: "Escape" }, ...swipe(0.9, 0.05), say);
  await until("both taps", () => site.did.length === 2);
  expect(site.did).toEqual(["320 scroll,down,up at 0", "800 scroll,scroll,down," + "move,".repeat(10) + "up at 280,Escape,scroll,down,up at 280"]);
});

test.concurrent("a mon that lists its tabs while a person types a password gets the word they had typed so far shown as ever once they are done", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/login" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.types("Password", "Welcome");
  await Bun.sleep(300);
  expect((await b.call("tabs")).text).toContain("(you are here)");
  b.input({ $: "text", text: "-2you", spot: b.spot("Password").key }, { $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the mon told", () => b.told.length === 1);
  expect(site.did).toEqual(["\tWelcome-2you"]);
  expect((await b.call("read")).text).toContain("Welcome back");
});

test.concurrent("with Chrome killed while a person has the page, it is opened again on a new card, and a mon's next call goes on at its page", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/login" });
  await b.call("open", { url: site.at + "/form" }, "b");
  await b.call("hand_over", { why: "Sign in." });
  const { key } = b.card();
  running(b.dir).forEach((pid) => process.kill(pid, "SIGKILL"));
  await until("a new card", () => b.cards.size === 1 && b.card().key !== key);
  expect(JSON.stringify(b.card())).toContain("The page was opened again, so what was typed before is gone.");
  await b.sees();
  await b.types("Email", "di@example.com");
  await b.types("Password", "after the crash");
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the sign-in", () => site.did.includes("di@example.com\tafter the crash"));
  expect((await b.call("read", {}, "b")).text).toContain("Its tab was closed, so the page was opened again");
});

test.concurrent("a page that crashes while a person has it is loaded again on their card, which says so, and takes no letter meant for the old one", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/goes-on" });
  await b.call("hand_over", { why: "Join, please." });
  await b.sees();
  const { key } = b.card();
  const old = b.spot("Password").key;
  b.input(...letters("1", old, "Hun"));
  await until("the page's focus", () => b.spot("Password").focused);
  await crash(b.dir);
  await until("the card to say so", () => JSON.stringify(b.card()).includes("The page was opened again, so what was typed before is gone."));
  expect(b.card().key).toBe(key);
  await until("its new fields", () => b.live().spots.some((s) => s.label === "Password" && s.key !== old));
  // a field newer than the picture the person saw takes nothing from them
  await b.whole();
  await b.says_nowhere();
  await until("no run of letters to go on with", () => b.live().run === undefined);
  b.input(...letters("1", old, "ter2"));
  b.input(...letters("2", b.spot("Name").key, "Ann"), { $: "key", key: "Enter", run: "2", spot: old });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["Ann||"]);
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  expect((await b.call("read")).text).toContain("The page crashed and was loaded again");
});

test.concurrent("a page that a form's answer gave is asked for again once it crashes, however long that takes, and the form isn't sent twice", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/order" });
  await b.call("click", { on: "Order" });
  await until("the order", () => site.did.length === 1);
  await b.call("hand_over", { why: "Go on, please." });
  await b.sees();
  const [{ key }, old] = [b.card(), b.spot("Password").key];
  await crash(b.dir);
  await until("its new fields", () => b.live().spots.some((s) => s.label === "Password" && s.key !== old));
  expect([b.card().key, b.told, site.did]).toEqual([key, [], ["order"]]);
});

test.concurrent("a new process shows an open hand-over again, one the user can go on with", async () => {
  const site = pages();
  await using a = await Browser.up();
  await a.call("open", { url: site.at + "/login" });
  await a.call("hand_over", { why: "Sign in to go on." });
  a.p.kill("SIGKILL");
  await a.p.exited;
  await using b = await Browser.up({ dir: a.dir, secrets: a.secrets });
  await until("the card", () => b.cards.size === 1);
  expect(JSON.stringify(b.card())).toContain("Sign in to go on.");
  expect(running(b.dir).length).toBe(1);
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
});

test.concurrent("the browser ends with a Monland that is gone without a word", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/form" });
  expect(running(b.dir).length).toBe(1);
  await b.p.stdin.end();
  await b.p.exited;
  expect(running(b.dir)).toEqual([]);
});

test.concurrent("a tab no one used for the idle time is closed and the browser ends; the next call opens its page again and says so, and does not click or type there", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { idle: 0.01 } });
  const gone = "Its tab was closed, so the page was opened again: what was typed before is gone, and so are the old refs.";
  await b.call("open", { url: site.at + "/form" });
  for (const [tool, input, more] of [["click", { on: "Send" }, " Nothing was clicked."], ["type", { fields: { Name: "Ann" } }, " Nothing was typed."], ["read", {}, ""], ["screenshot", {}, ""]] as const) {
    await until("the browser ended", () => running(b.dir).length === 0);
    const { text, fail } = await b.call(tool, input);
    expect([tool, fail, text.split("\n").slice(0, 2)]).toEqual([tool, false, [site.at + '/form "Form"', gone + more]]);
    expect(text).not.toContain("Ann");
  }
});

test.concurrent("without a browser on the computer the user is asked before one is downloaded, and a no is told to the mon", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: "" }, env: { PATH: "/nowhere" } });
  expect(await b.call("open", { url: site.at + "/home" })).toMatchObject({ fail: true, text: expect.stringContaining("needs_user: no Brave, Chrome, Edge or Chromium") as string });
  await until("the card", () => b.cards.size === 1);
  expect(b.card()).toMatchObject({ title: "Download a browser?", waits: true });
  b.act("no");
  await until("told", () => b.told.length === 1 && b.cards.size === 0);
  expect(b.told[0].text).toBe("The user doesn't want a browser downloaded. Do without one.");
});

async function signs_in(b: Browser, site: ReturnType<typeof pages>, password: string, at = "/login"): Promise<void> {
  await b.call("open", { url: site.at + at });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.types("Password", password);
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the mon told", () => b.told.length === 1);
}

test.concurrent("a page that says a password back in a field, a hint, a list, capitals or a long dialog gives it in no text and no picture, after a restart either", async () => {
  const site = pages();
  await using a = await Browser.up();
  const password = "Blue  Zebra 9";
  await signs_in(a, site, password);
  await a.down();
  expect(files_with(a.dir, "Zebra").filter((file) => !file.includes("/Cache/"))).toEqual([]);
  await using b = await Browser.up({ dir: a.dir, secrets: a.secrets });
  for (const by_hand of [false, true]) {
    for (const how of ["field", "area", "hint", "list", "broken", "capitals", "closed"]) {
      const { text, imgs } = await b.call("open", { url: site.at + "/says?how=" + how, by_hand });
      expect([how, by_hand, imgs, /zebra/i.test(text), /zebra/i.test((await b.call("read")).text)]).toEqual([how, by_hand, undefined, false, false]);
      expect([how, by_hand, (await b.call("screenshot")).text]).toEqual([how, by_hand, "No picture: the page shows a password or a code of the user's now. read gives its text without it."]);
    }
  }
  await b.call("open", { url: site.at + "/says?how=cut", by_hand: false });
  const said = (await b.call("click", { on: "Say it" })).text;
  expect(said).toContain("The page said in a dialog: ");
  expect(said).not.toContain("Blue");
});

test.concurrent("a page that puts something else in the password's field as it sends it changes neither what is hidden nor what is saved", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/hashes" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.act("save");
  await b.types("Password", "Blue-Zebra9");
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("the mon told", () => b.told.length === 1);
  expect(b.told[0].text).not.toContain("Zebra");
  expect((await b.call("read")).text).toContain('"You wrote [hidden]"');
  expect(b.secrets.get("password for " + site.at)?.value).toBe("Blue-Zebra9");
});

test.concurrent("a password a page filled in by itself is hidden there, and spoils no other page", async () => {
  const site = pages();
  await using b = await Browser.up();
  expect((await b.call("open", { url: site.at + "/demo" })).text).toContain('/[hidden] "[hidden]"');
  await b.call("open", { url: site.at + "/told?Book%20a%20demo" });
  expect((await b.call("read")).text).toContain('"You wrote Book a demo"');
  expect((await b.call("screenshot")).fail).toBe(false);
});

test.concurrent("the marks of typed passwords can't be read without the vault, and a damaged file of them stops nothing", async () => {
  const site = pages();
  await using a = await Browser.up();
  await signs_in(a, site, "Blue-Zebra9");
  await a.down();
  const file = path.join(a.dir, "nobackup/hidden");
  expect(fs.readFileSync(file, "latin1")).not.toMatch(/size|mac|kept/);
  fs.writeFileSync(file, "x");
  await using b = await Browser.up({ dir: a.dir, secrets: a.secrets });
  expect((await b.call("open", { url: site.at + "/home" })).fail).toBe(false);
  expect(b.log).toContain("the marks of passwords typed before couldn't be read");
});

test.concurrent("a field that asks for a code in other words is the user's to fill in", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (const [asks, needs] of [["PIN", true], ["The 6 digits we sent you", true], ["Enter the 6-digit number", true], ["digits", true], ["Number shown in your authenticator", true], ["Shop number", false], ["PIN code of your area", false]] as const) {
    expect([asks, (await b.call("open", { url: site.at + "/pin?asks=" + encodeURIComponent(asks) })).text.includes("needs_user")]).toEqual([asks, needs]);
  }
});

test.concurrent("a number a person typed on the card is hidden from the mon, whatever its field is called", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/pin" });
  await b.call("hand_over", { why: "Your number, please." });
  await b.sees();
  await b.types("Shop number", "640518");
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  const { text } = await b.call("read");
  expect(text).toContain('textbox "Shop number"');
  expect(text).not.toContain("640518");
  await b.call("open", { url: site.at + "/told?640-518" });
  expect((await b.call("read")).text).toContain('"You wrote [hidden]"');
});

test.concurrent("a digit typed in a box the person went to by themself lands there, though the page had gone on to another", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/code" });
  await b.call("hand_over", { why: "The code." });
  await b.sees();
  const spots = b.live().spots;
  b.input({ $: "text", text: "9", spot: spots[2].key }, { $: "text", text: "4", spot: spots[0].key }, { $: "text", text: "1" });
  b.input({ $: "text", text: "2", spot: spots[3].key }, { $: "text", text: "8" }, { $: "text", text: "3" });
  await until("the code sent", () => site.did.length > 0);
  expect(site.did).toEqual(["code 419283"]);
});

for (const boxes of Object.keys(BOXES)) {
  test.concurrent("a code that comes in one piece, as from a phone's messages, fills all its boxes, and its digits are the mon's in no way, boxes: " + boxes, async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/steps?from=code&boxes=" + boxes });
    await b.call("hand_over", { why: "Join, please." });
    await b.sees();
    await b.types("Digit 1", "41");
    await until("the third box", () => b.spot("Digit 3").focused);
    b.act("back");
    await until("the mon told", () => b.told.length === 1);
    expect((await b.call("read")).text).not.toMatch(/Digit \d.*: \d/);

    await b.call("hand_over", { why: "Again, please." });
    await b.sees();
    b.input({ $: "text", text: "419283", spot: b.spot("Digit 1").key });
    await until("the password asked for", () => b.live().spots.some((s) => s.label === "Password" && s.focused));
    b.input({ $: "text", text: "x" }, { $: "key", key: "Enter" });
    await until("the form sent", () => site.did.length > 0);
    expect(site.did).toEqual(["419283 x"]);
    b.act("back");
    await until("the mon told again", () => b.told.length === 2);
    await b.call("open", { url: site.at + "/told?419283" });
    expect((await b.call("read")).text).toContain("You wrote [hidden]");
  });
}

async function joining(b: Browser, url: string): Promise<ReturnType<typeof pages>> {
  const site = pages();
  await b.call("open", { url: site.at + url });
  await b.call("hand_over", { why: "Join, please." });
  await b.sees();
  return site;
}

function letters(run: string, spot: string, text: string): Input[] {
  return Array.from(text, (c): Input => ({ $: "text", text: c, run, spot }));
}

test.concurrent("what is typed for a field that is gone lands in no other, however late it comes, until the person goes to one", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/steps?from=name&boxes=one");
  const { key, x, y, w, h } = b.spot("Name");
  b.input(...letters("1", key, "Ann419283"));
  await until("the password asked for", () => b.live().spots.some((s) => s.label === "Password" && s.focused));
  await pictured(b, "its field", middle(b.spot("Password")));
  b.input({ $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: key });
  await b.says_nowhere();
  await until("no run of letters to go on with", () => b.live().run === undefined);
  b.input(...letters("2", key, "Bob"), ...letters("2", b.spot("Password").key, "Bob"));
  b.input(...letters("3", b.spot("Password").key, "x"), { $: "key", key: "Enter", run: "3", spot: key });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["Ann 419283 x"]);
});

for (const [how, what] of [["plain", "by itself"], ["shadow", "by itself, within a component of its own"], ["scrolled", "by itself, though the person has scrolled since"], ["enter", "in answer to an Enter"], ["far", "by itself, to one the card doesn't show"], ["closed", "by itself, to one in a closed component the card doesn't show"], ["framed", "by itself, to rich text in a frame the card doesn't show"]] as const) {
  test.concurrent("the rest of a password lands in no other field once the page has moved its focus there " + what, async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/leaves?how=" + how);
    const [n, { key }] = [b.n(), b.spot("Password")];
    b.input(...letters("1", key, "Hun"), ...(how === "enter" ? [{ $: "key" as const, key: "Enter", run: "1", spot: key }] : []));
    await until("the page to move its focus", () => !b.spot("Password").focused && b.live().run !== undefined && site.did.at(-1)?.includes("|Hun|") === true);
    how === "scrolled" && b.input_on(n, { $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 0.01 });
    b.input_on(how === "far" ? b.n() : n, ...letters("1", key, "ter2"));
    await b.says_nowhere();
    await Bun.sleep(300);
    expect(site.did.at(-1)).toBe("|Hun|");
  });
}

test.concurrent("a password typed after a Tab lands in no other field, though the page takes its focus back a moment later", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=checks");
  const [n, { key }] = [b.n(), b.spot("Email")];
  b.input(...letters("1", key, "a"), { $: "key", key: "Tab", run: "1", spot: key });
  await until("the focus back", () => b.spot("Password").focused);
  await until("the focus back", () => b.spot("Email").focused);
  b.input_on(n, ...letters("1", key, "Hunter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("a||");
});

test.concurrent("the rest of a password lands in no other field of a page slow to show that it moved there", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=busy");
  const { key } = b.spot("Password");
  b.input(...letters("1", key, "Hun"));
  await until("the page to move its focus", () => site.did.includes("busy"));
  b.input(...letters("1", key, "ter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("|Hun|");
});

test.concurrent("the rest of a password lands in no field in a frame that had the focus before", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=answers");
  b.act("full");
  await until("the frame's field in focus", () => b.live().height === 640 && b.live().spots.some((f) => f.label === "Field" && f.focused));
  await b.sees();
  const { key, x, y, w, h } = b.spot("Password");
  b.input({ $: "tap", x: x + w / 2, y: y + h / 2, run: "1", spot: key });
  await until("the password in focus", () => b.spot("Password").focused);
  await b.sees();
  const n = b.n();
  b.input_on(n, ...letters("1", key, "Hun"));
  await until("the frame's field in focus again", () => b.live().spots.some((f) => f.label === "Field" && f.focused));
  b.input_on(n, ...letters("1", key, "ter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("|Hun|");
});

for (const [how, label, first, rest] of [["one", "Password", "Hun", "ter2"], ["one_bare", "Field", "Hun", "ter2"], ["one_code", "Code", "K7Q", "XPB"], ["one_headed", "123456", "K7Q", "XPB"], ["one_drawn", "Secret word", "Hun", "ter2"],
  ["one_gap", "123456", "K7Q", "XPB"], ["one_hidden", "123456", "K7Q", "XPB"], ["one_outside", "123456", "K7Q", "XPB"], ["one_shown", "Password", "Hun", "ter2"], ["one_word", "Key word", "K7Q", "XPB"]] as const) {
  test.concurrent("the rest of a " + label.toLowerCase() + " stays out of what its input asks for next, before the picture shows it (" + how + ")", async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/leaves?how=" + how);
    const [n, { key }] = [b.n(), b.spot(label)];
    b.input_on(n, ...letters("1", key, first));
    await until("the input to ask for another thing", () => site.did.includes("changed"));
    b.input_on(n, ...letters("1", key, rest));
    await b.says_nowhere();
    await Bun.sleep(300);
    expect(site.did.at(-1)).toBe("||");
  });
}

test.concurrent("the rest of a password lands in no other field, though its page moves there just as a letter is typed", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=just");
  const { key } = b.spot("Password");
  b.input(...letters("1", key, "Hunter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("|H|");
});

test.concurrent("a password lands in no field that took its place after the picture, though the card names it already", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=swaps");
  const [n, { key, x, y, w, h }] = [b.n(), b.spot("Password")];
  b.input(...letters("1", key, "Hun"));
  await until("another field in its place", () => b.live().spots.some((s) => s.label === "Email" && s.key !== key && s.focused && b.live().spots.length === 3));
  await b.sees();
  const { key: email } = b.spot("Email");
  b.input_on(n, ...letters("1", email, "ter2"));
  await b.says_nowhere();
  b.input_on(n, { $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: email }, ...letters("2", email, "ter2"));
  await Bun.sleep(400);
  expect(site.did.at(-1)).toBe("|Hun|");
});

test.concurrent("a password lands in no other field, though its page went to it and back between two letters", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=knows");
  const { key } = b.spot("Email");
  b.input(...letters("1", key, "a"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the password asked for", () => b.spot("Password").focused);
  await b.sees();
  const n = b.n();
  await until("the focus back", () => b.spot("Email").focused);
  b.input_on(n, ...letters("1", b.spot("Password").key, "Hunter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("a||");
});

test.concurrent("a code lands in no field that took its place after the picture, though the card names it already", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=starts");
  const [n, { key }] = [b.n(), b.spot("Code")];
  b.input(...letters("1", key, "K7"));
  await until("another field in its place", () => b.live().spots.some((s) => s.label === "Email" && s.focused && b.live().spots.length === 3));
  await b.sees();
  b.input_on(n, ...letters("1", b.spot("Email").key, "QXPB"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("|K7|");
});

for (const [how, keys, sent] of [["heading", [{ $: "key", key: "Tab" }, { $: "text", text: "x" }], "|x"], ["date", [...Array.from("01022003", (text) => ({ $: "text", text }) as const), { $: "key", key: "Tab" }, { $: "key", key: "Tab" }, { $: "text", text: "x" }], "2003-01-02|x"]] as const) {
  test.concurrent("typing goes on from a " + how + " the page put its focus on, as in any browser", async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/focuses?how=" + how);
    const { key: spot } = b.spot("Name");
    const type = (...all: Array<{ $: "text"; text: string } | { $: "key"; key: string }>) => b.input(...all.map((x) => ({ ...x, run: "1", spot })));
    type({ $: "text", text: "Ann" }, { $: "key", key: "Enter" });
    await until("the password asked for", () => b.live().spots.some((s) => s.label === "Password"));
    await b.sees();
    keys.forEach((x) => type(x));
    type({ $: "key", key: "Enter" });
    await until("the form sent", () => site.did.length > 0);
    expect(site.did).toEqual([sent]);
  });
}

for (const [how, what] of [["tab", "closed with its tab"], ["", "went back"]] as const) {
  test.concurrent("what is done on the picture of a page that " + what + " does nothing to the one behind it", async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/opens?" + how);
    const { x, y, w, h } = b.spot("Password");
    b.input({ $: "tap", x: x + w / 2, y: y + h + 36 / b.live().height });
    await until("the other page", () => b.live().spots.some((s) => s.label === "Pass phrase"));
    await b.sees();
    const [n, { key }] = [b.n(), b.spot("Pass phrase")];
    b.input(...letters("2", key, "Hun"));
    await until("the page behind", () => b.live().spots.some((s) => s.label === "Email" && s.focused));
    b.input_on(n, ...letters("2", key, "ter2"), ...letters("3", b.spot("Email").key, "ter2"), { $: "tap", x: 0.01, y: 0.01 });
    await b.says_nowhere();
    await Bun.sleep(300);
    expect(site.did).toEqual([]);
  });
}

test.concurrent("a tap on a field that has moved since the picture puts nothing in the one that is there now, though the card names that", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=shifts");
  await b.whole();
  await until("its fields", () => b.live().spots.length === 2);
  const [n, { key, x, y, w, h }] = [b.n(), b.spot("Password")];
  b.input(...letters("1", key, "Hun"));
  await until("another field in its place", () => Math.abs(b.spot("Email").y - y) < h / 2);
  const { key: email } = b.spot("Email");
  b.input_on(n, { $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: email }, ...letters("2", email, "ter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did.at(-1)).toBe("|Hun|");
});

test.concurrent("a tap goes to the field its picture had there, though the page has moved it and has hundreds of links", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/leaves?how=shifts&links");
  await b.whole();
  await until("its fields", () => b.live().spots.length === 2);
  const [n, { key, x, y, w, h }] = [b.n(), b.spot("Password")];
  b.input(...letters("1", key, "Hun"));
  await until("the page to move", () => Math.abs(b.spot("Email").y - y) < h / 2);
  b.input_on(n, { $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: key }, ...letters("2", key, "ter2"));
  await until("the rest typed", () => site.did.at(-1) === "|Hunter2|");
});

const around = async (b: Browser, site: ReturnType<typeof pages>, frame: string, of = "/within") => {
  site.did.length = 0;
  await b.call("open", { url: site.at + "/around?" + new URLSearchParams({ frame, of }).toString() });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.whole();
  await until("the frame", () => site.did.includes("drawn"));
  await Bun.sleep(300);
};
const isolated = async () => await Browser.up({ settings: { program: chrome("--site-per-process") } });
const at = (x: number, y: number) => ({ x: x / 480, y: y / 640 });

for (const [where, cases] of [
  ["frame", [
    ["plain", "/within", [170, 280, "frame 70x80"], [420, 480, "page 420x480"]],
    ["plain", "/within?down", [170, 280, "frame 70x380"]],
    ["round", "/within", [170, 280, "frame 70x80"], [420, 480, "page 420x480"]],
    ["in a round box", "/within", [170, 280, "frame 70x80"]],
    ["in a pop-up", "/within", [170, 280, "frame 70x80"], [340, 220, "page 340x220"]],
    ["with an edge", "/within", [190, 300, "frame 70x80"], [106, 206, "page 106x206"]],
  ]],
  ["frame that is scaled, scrolled, in a component or holds one more", [
    ["small", "/within", [180, 280, "frame 100x100"]],
    ["scrolled", "/within", [170, 280, "frame 70x80"], [420, 480, "page 420x1480"]],
    ["in a component", "/within", [170, 280, "frame 70x80"]],
    ["plain", "/between", [170, 280, "frame 50x50"], [320, 400, "middle 220x200"]],
    ["round", "/between", [170, 280, "frame 50x50"], [320, 400, "middle 220x200"]],
  ]],
] as const) {
  test.concurrent("a tap in another site's " + where + " lands on what the person sees there, and one beside it on the page", async () => {
    await using b = await isolated();
    const site = pages();
    const did: string[][] = [];
    for (const [frame, of, ...taps] of cases) {
      await around(b, site, frame, of);
      for (const [x, y] of taps) {
        site.did.length = 0;
        b.input({ $: "tap", ...at(x, y) });
        await until("the tap " + frame + " " + of, () => site.did.some((d) => d.startsWith("up")));
        did.push([frame, of, ...site.did]);
      }
    }
    expect(did).toEqual(cases.flatMap(([frame, of, ...taps]) => taps.map(([, , lands]) => [frame, of, "down " + lands, "up " + lands])));
  }, 60e3);
}

test.concurrent("a tap in another site's frame that is tall and no whole number of pixels wide or high lands on what the person sees there", async () => {
  await using b = await isolated();
  const site = pages();
  const cases = [["tall", "frame 100x1600"], ["tall, a third of the page wide", "frame 100x1200"], ["tall and small", "frame 125x1500"]] as const;
  const did: string[][] = [];
  for (const [frame] of cases) {
    await around(b, site, frame);
    site.did.length = 0;
    b.input({ $: "tap", ...at(110, 300) });
    await until("the tap " + frame, () => site.did.some((d) => d.startsWith("up")));
    did.push([frame, ...site.did]);
  }
  expect(did).toEqual(cases.map(([frame, lands]) => [frame, "down " + lands, "up " + lands]));
}, 30e3);

test.concurrent("a tap in another site's frame that is stretched, turned, skewed or mirrored presses nothing, and what is typed then goes nowhere", async () => {
  await using b = await isolated();
  const site = pages();
  for (const frame of ["stretched", "turned", "on its side", "tilted", "skewed", "mirrored"]) {
    await around(b, site, frame);
    await b.types("Password", "a");
    site.did.length = 0;
    b.input({ $: "tap", ...at(200, 300), run: "2" });
    await b.says_nowhere();
    expect([frame, ...site.did]).toEqual([frame]);
  }
  await around(b, site, "skewed");
  site.did.length = 0;
  b.input({ $: "scroll", ...at(230, 320), dx: 0, dy: 0.1 });
  await until("the scroll of the frame", () => site.did[0]?.startsWith("frame scrolled to"));
}, 40e3);

test.concurrent("a tap in a frame of the page's own site lands on what the person sees there, however it is turned", async () => {
  await using b = await isolated();
  const site = pages();
  const cases = [["stretched", "frame 70x62"], ["turned", "frame 190x160"], ["on its side", "frame 90x180"], ["mirrored", "frame 190x80"]] as const;
  const did: string[][] = [];
  for (const [frame] of cases) {
    await around(b, site, frame, site.at + "/within");
    site.did.length = 0;
    b.input({ $: "tap", ...at(170, 280) });
    await until("the tap " + frame, () => site.did.some((d) => d.startsWith("up")));
    did.push([frame, ...site.did]);
  }
  expect(did).toEqual(cases.map(([frame, lands]) => [frame, "down " + lands, "up " + lands]));
}, 30e3);

test.concurrent("another site's frame that goes away at the tap or drag in it holds up nothing that comes next", async () => {
  await using b = await isolated();
  const site = pages();
  const from = at(170, 280);
  for (const [on, inputs] of [
    ["mousedown", [{ $: "tap", ...from, run: "2" }]],
    ["mousemove", [{ $: "drag", at: "down", ...from }, ...[200, 230, 260].map((x) => ({ $: "drag" as const, at: "move" as const, ...at(x, 280) })), { $: "drag", at: "up", ...at(260, 280) }]],
  ] satisfies Array<[string, Input[]]>) {
    await around(b, site, "leaving", "/parting?on=" + on);
    b.input(...inputs);
    await until("the frame to go", () => site.did.includes("gone"));
    await Bun.sleep(500);
    expect(JSON.stringify(b.card())).not.toContain("goes nowhere");
    b.input({ $: "tap", ...at(420, 480) });
    await until("the next tap, after " + on, () => site.did.includes("up page 420x480"), 4000);
  }
}, 40e3);

test.concurrent("what is typed after a tap or drag in another site's frame that goes away before the press goes nowhere", async () => {
  await using b = await isolated();
  const site = pages();
  for (const press of [{ $: "tap", ...at(170, 280), run: "2" }, { $: "drag", at: "down", ...at(170, 280) }] satisfies Input[]) {
    await around(b, site, "leaving", "/parting?on=mousemove&hover");
    await b.types("Password", "a");
    await until("the first letter", () => site.did.includes("typed a"));
    b.input(press, { $: "text", text: "Zebra77", run: "2" });
    await b.says_nowhere();
    await Bun.sleep(300);
    expect([site.did.includes("gone"), ...site.did.filter((d) => d.startsWith("typed"))]).toEqual([true, "typed a"]);
  }
}, 30e3);

test.concurrent("another site's frame, with one more within it, that turns into a page of the site around it as it is tapped holds up nothing", async () => {
  await using b = await isolated();
  const site = pages();
  for (let k = 0; k < 8; k++) {
    await around(b, site, "leaving", "/parting?on=mousemove&hover&swap");
    await b.types("Password", "a");
    await until("the first letter", () => site.did.includes("typed a"));
    b.input({ $: "tap", ...at(170, 280), run: "2" }, ...Array.from("Zebra77", (text): Input => ({ $: "text", text, run: "2" })));
    await until("the frame to turn", () => site.did.includes("gone"));
    await Bun.sleep(700);
    b.act("back");
    await until("the card to go, time " + k, () => b.cards.size === 0, 5000);
  }
}, 60e3);

test.concurrent("a tap on a notice over another site's frame presses nothing once the notice is gone, though the frame let taps by until then", async () => {
  await using b = await isolated();
  const site = pages();
  await around(b, site, "under a notice");
  const n = b.n();
  site.did.length = 0;
  site.jump();
  await until("the notice to go", () => site.did.includes("bare"));
  b.input_on(n, { $: "tap", ...at(170, 280) });
  await Bun.sleep(700);
  expect(site.did).toEqual(["bare"]);
  await until("a picture without the notice", async () => (await colours_at(480, [[b.picture, 170, 280]]))[0] !== "4,3,0");
  b.input({ $: "tap", ...at(170, 280) });
  await until("a tap on the frame as it now shows", () => site.did.includes("up frame 70x80"));
}, 30e3);

test.concurrent("a tap beside another site's frame leaves the frame over what lies beneath it", async () => {
  await using b = await isolated();
  const site = pages();
  await around(b, site, "over a button");
  for (let k = 0; k < 8; k++) {
    site.did.length = 0;
    b.input({ $: "tap", ...at(420, 480) });
    await until("the tap beside it", () => site.did.some((d) => d.startsWith("up")));
    await Bun.sleep(k * 60);
    b.input({ $: "tap", ...at(170, 280) });
    await until("the tap in it, " + k * 60 + " ms on", () => site.did.includes("up frame 70x80"), 3000);
  }
}, 40e3);

test.concurrent("the mon's click in another site's frame lands though the user handed back in the middle of a drag beside it", async () => {
  await using b = await isolated();
  const site = pages();
  await b.call("open", { url: site.at + "/around?frame=plain&of=/button" });
  await b.call("hand_over", { why: "Slide it." });
  await b.sees();
  await b.whole();
  b.input({ $: "drag", at: "down", ...at(420, 480) }, { $: "drag", at: "move", ...at(420, 500) });
  await until("the drag", () => site.did.some((d) => d.startsWith("down page")));
  b.act("back");
  await until("the card to go", () => b.cards.size === 0);
  await b.call("click", { on: "Go on" });
  await Bun.sleep(300);
  expect(site.did).toContain("pressed");
});

test.concurrent("a number typed right behind the tap on a field that no card can name is hidden from the mon, in the page and in another site's frame", async () => {
  await using b = await isolated();
  const site = pages();
  let typed = 0;
  for (const [page, how] of [["/card", "keys"], ["/card?framed", "keys"], ["/card?drawn", "keys"], ["/card?drawn&framed", "keys"], ["/card?drawn", "pasted"], ["/card?drawn&framed", "pasted"]] as const) {
    // a new one each time: one that was hidden before stays so
    const number = String(4929123456781234 + ++typed * 111122223333);
    await b.call("open", { url: site.at + page });
    await b.call("hand_over", { why: "Pay." });
    await b.sees();
    await b.types("Search", "a");
    await Bun.sleep(400);
    const { width, height } = b.live();
    b.input({ $: "tap", x: 200 / width, y: 240 / height, run: "2" }, ...(how === "keys" ? Array.from(number) : [number]).map((text): Input => ({ $: "text", text, run: "2" })));
    await Bun.sleep(800);
    b.act("back");
    await until("the card to go", () => b.cards.size === 0);
    // (the site's port and the read's own mark may hold the same digits)
    const text = (await b.call("read")).text.replace(/:\d+\/|until \w+/g, "");
    const shown = text.includes(number.slice(0, 4)) || text.includes(number.slice(-5));
    expect([page, how, text.includes("[hidden]"), shown ? text : ""]).toEqual([page, how, true, ""]);
  }
}, 60e3);

test.concurrent("a tap in another site's frame that has moved since the picture lands on what the person saw", async () => {
  await using b = await isolated();
  const site = pages();
  await around(b, site, "moving");
  const n = b.n();
  b.input_on(n, { $: "tap", ...at(40, 600) });
  await until("the frame moved", () => site.did.includes("moved"));
  await Bun.sleep(300);
  site.did.length = 0;
  b.input_on(n, { $: "tap", ...at(170, 280) });
  await until("the tap", () => site.did.length > 1);
  expect(site.did).toEqual(["down frame 70x80", "up frame 70x80"]);
});

test.concurrent("a tap in another site's frame that jumps while the tap is on its way lands on what the person saw", async () => {
  await using b = await isolated();
  const site = pages();
  await around(b, site, "jumping");
  const did: string[] = [];
  let top = 200;
  for (const wait of [2, 3, 4, 5, 6, 7, 2, 3, 4, 5, 6, 7]) {
    await until("a picture of the frame at " + top, async () => (await colours_at(480, [[b.picture, 110, 210], [b.picture, 110, 510]])).join(" ") === (top === 200 ? "0,0,0 4,4,4" : "4,4,4 0,0,0"));
    site.did.length = 0;
    b.input({ $: "tap", ...at(170, top + 80) });
    await Bun.sleep(wait);
    site.jump();
    top = 480 - top;
    await until("the tap", () => site.did.some((d) => d.startsWith("up")));
    did.push(...site.did.filter((d) => d !== "down frame 70x80" && d !== "up frame 70x80"));
  }
  expect(did).toEqual([]);
}, 30e3);

test.concurrent("in another site's frame too, a tap doesn't press a button that shows only once the pointer is there, and what is typed then goes nowhere", async () => {
  await using b = await isolated();
  const site = pages();
  await b.call("open", { url: site.at + "/around?frame=round&of=/hovered" });
  await b.call("hand_over", { why: "Pick one." });
  await b.sees();
  await b.whole();
  await Bun.sleep(500);
  await b.types("Password", "a");
  site.did.length = 0;
  b.input({ $: "tap", ...at(200, 380), run: "2" });
  await b.says_nowhere();
  expect(site.did).toEqual([]);
  await pictured(b, "the button", at(200, 380), "4,4,4");
  b.input({ $: "tap", ...at(200, 380), run: "3" });
  await until("the next tap", () => site.did.length > 0);
  expect(site.did).toEqual(["add"]);
});

test.concurrent("a tap beside another site's frame that takes every press for its own presses nothing in it, and what is typed then goes nowhere", async () => {
  await using b = await isolated();
  const site = pages();
  await around(b, site, "greedy");
  await b.types("Password", "a");
  site.did.length = 0;
  b.input({ $: "tap", ...at(420, 480), run: "2" });
  await b.says_nowhere();
  expect(site.did).toEqual([]);
  b.input({ $: "tap", ...at(170, 280) });
  await until("a tap in the frame", () => site.did.length > 1);
  expect(site.did).toEqual(["down frame 70x80", "up frame 70x80"]);
});

test.concurrent("a drag stays with what it began on, past the edge of another site's frame and over one", async () => {
  await using b = await isolated();
  const site = pages();
  const cases = [
    ["plain", [170, 280], [400, 280], ["down frame 70x80", "up frame 300x80"]],
    ["round", [170, 280], [400, 280], ["down frame 70x80", "up frame 300x80"]],
    ["plain", [420, 480], [170, 280], ["down page 420x480", "up page 170x280"]],
    ["plain", [30, 480], [420, 480], ["down page 30x480", "up page 420x480"]],
  ] as const;
  const did: string[][] = [];
  for (const [frame, from, to] of cases) {
    await around(b, site, frame);
    site.did.length = 0;
    b.input({ $: "drag", at: "down", ...at(from[0], from[1]) }, { $: "drag", at: "move", ...at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2) }, { $: "drag", at: "up", ...at(to[0], to[1]) });
    await until("the end of the drag", () => site.did.some((d) => d.startsWith("up")));
    did.push([frame, ...site.did]);
  }
  expect(did).toEqual(cases.map(([frame, , , ends]) => [frame, ...ends]));
}, 40e3);

test.concurrent("a scroll moves what is under it, another site's frame or the page beside it", async () => {
  await using b = await isolated();
  const site = pages();
  const cases = [["plain", 170, 280, "frame scrolled to 64"], ["round", 170, 280, "frame scrolled to 64"], ["scrolled", 170, 280, "frame scrolled to 64"], ["scrolled", 420, 480, "page scrolled to 1064"]] as const;
  const did: string[][] = [];
  for (const [frame, x, y] of cases) {
    await around(b, site, frame);
    site.did.length = 0;
    b.input({ $: "scroll", ...at(x, y), dx: 0, dy: 0.1 });
    await until("the scroll", () => site.did.length > 0);
    did.push([frame, ...site.did]);
  }
  expect(did).toEqual(cases.map(([frame, , , moves]) => [frame, moves]));
}, 40e3);

test.concurrent("a swipe in another site's frame right after one beside it moves the frame", async () => {
  await using b = await isolated();
  const site = pages();
  await around(b, site, "scrolled");
  site.did.length = 0;
  b.input({ $: "scroll", ...at(420, 480), dx: 0, dy: 0.1 }, { $: "scroll", ...at(170, 280), dx: 0, dy: 0.1 });
  await until("both swipes", () => site.did.some((d) => d.startsWith("frame")) || site.did.includes("page scrolled to 1128"));
  expect(site.did).toContain("frame scrolled to 64");
  expect(site.did).not.toContain("page scrolled to 1128");
});

test.concurrent("a tap on plain text presses no button that came there after the picture", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/terms");
  await b.whole();
  const n = b.n();
  b.input(...letters("1", b.spot("Password").key, "x"));
  await Bun.sleep(1500);
  b.input_on(n, { $: "tap", x: 0.5, y: 0.97 });
  await Bun.sleep(400);
  expect(site.did).toEqual([]);
});

test.concurrent("a tap reaches what takes it, wherever its box is, follows it, and presses nothing that wasn't to be seen", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/targets");
  await b.whole();
  const n = b.n();
  const tap = (x: number, y: number) => b.input_on(n, { $: "tap", x: x / b.live().width, y: y / 640 });
  for (const [k, [what, x, y]] of ([["picture", 50, 130], ["tick", 50, 230], ["card", 180, 345]] as const).entries()) {
    tap(x, y);
    await until("the tap on the " + what, () => site.did.length > k);
  }
  b.input(...letters("1", b.spot("Password").key, "x"));
  await Bun.sleep(1500);
  tap(50, 430);
  tap(50, 130);
  await until("the tap on what has moved", () => site.did.length > 3);
  await Bun.sleep(300);
  expect(site.did).toEqual(["picture", "tick", "card", "picture"]);
});

test.concurrent("what lay behind a dialog takes no tap and no letter made on the picture with the dialog", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/covers");
  await b.whole();
  await until("its fields", () => b.live().spots.some((f) => f.label === "Password"));
  const [n, { key, x, y, w, h }] = [b.n(), b.spot("Password")];
  b.input_on(n, ...letters("1", b.spot("Email").key, "a"));
  await until("the dialog closed", () => !b.live().spots.some((f) => f.label === "Password"));
  b.input_on(n, { $: "tap", x: 160 / b.live().width, y: 300 / 640 });
  b.input_on(n, { $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: key }, ...letters("2", key, "Hunter2"));
  await b.says_nowhere();
  await Bun.sleep(300);
  expect(site.did).toEqual([]);
});

test.concurrent("a tap on words that stand where they stood goes to them, though the form around them has grown", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/grows");
  await b.whole();
  const n = b.n();
  b.input_on(n, ...letters("1", b.spot("Password").key, "x"));
  await Bun.sleep(1200);
  b.input_on(n, { $: "tap", x: 100 / b.live().width, y: 195 / 640 });
  await until("the tap", () => site.did.length > 0);
  expect(site.did).toEqual(["terms"]);
});

test.concurrent("typing goes on in a field whose placeholder turns", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/turning");
  const { key } = b.spot("Email");
  b.input(...letters("1", key, "a"));
  await until("the letter typed", () => site.did.includes("a"));
  const n = b.n();
  await until("the placeholder turned", () => site.did.includes("turned"));
  await Bun.sleep(100);
  b.input_on(n, ...letters("1", key, "nn"));
  await until("the rest typed", () => site.did.at(-1) === "ann");
});

test.concurrent("a password typed again in a field its page has emptied arrives, before the picture shows that", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/wrong");
  const { key, x, y, w, h } = b.spot("Password");
  b.input(...letters("1", key, "abc"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the letters typed", () => site.did.includes("abc"));
  const n = b.n();
  await until("the field emptied", () => site.did.includes("wrong"));
  await Bun.sleep(100);
  b.input_on(n, ...letters("1", key, "H"), { $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: key }, ...letters("2", key, "un"));
  await until("the rest typed", () => site.did.at(-1) === "Hun");
});

for (const how of ["note", "dialog", "note&links"]) {
  test.concurrent("a tap on a picture with a " + how + " presses nothing that lay under it, though the page has stood still since", async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/notes?" + how);
    await b.whole();
    b.input(...letters("1", b.spot("Password").key, "x"));
    await until("the " + how, () => site.did.includes("shown"));
    await Bun.sleep(700);
    await pictured(b, "the " + how, at(400, 500));
    const n = b.n();
    await until("it closed", () => site.did.includes("closed"));
    await Bun.sleep(300);
    b.input_on(n, { $: "tap", x: 260 / b.live().width, y: 230 / 640 });
    await Bun.sleep(400);
    expect(site.did).toEqual(["shown", "closed"]);
  });
}

test.concurrent("a password that is shown, deleted and typed again arrives, before the picture shows that", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/again");
  const { key } = b.spot("Password");
  b.input(...letters("1", key, "Hun"));
  await until("the password shown", () => site.did.includes("shown"));
  await Bun.sleep(1500);
  const n = b.n();
  b.input_on(n, ...[1, 2, 3].map((): Input => ({ $: "key", key: "Backspace", run: "1", spot: key })));
  await until("the field empty", () => site.did.includes(""));
  await Bun.sleep(1200);
  b.input_on(n, ...letters("1", key, "new"));
  await until("the password typed again", () => site.did.at(-1) === "new");
});

test.concurrent("what is typed in another form that comes in the place of a password goes there", async () => {
  await using b = await Browser.up();
  await joining(b, "/tabs");
  await b.whole();
  b.input({ $: "tap", x: 100 / b.live().width, y: 430 / 640 });
  await until("the other form", () => b.live().spots.some((f) => f.label === "Name"));
  await pictured(b, "its field", middle(b.spot("Name")));
  b.input(...letters("1", b.spot("Name").key, "Annabel"));
  await Bun.sleep(800);
  expect(b.live().note).toBeUndefined();
  b.act("back");
  await until("the card gone", () => b.cards.size === 0);
  expect((await b.call("read")).text).toMatch(/textbox "Name" .*: \[filled by the user\]/);
});

test.concurrent("the card goes once the password's place is taken by a field for something else", async () => {
  await using b = await Browser.up();
  await joining(b, "/wizard");
  const { key } = b.spot("Password");
  b.input(...letters("1", key, "Hunter2"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the card gone", () => b.cards.size === 0);
  expect((await b.call("read")).text).toContain("Team name");
});

test.concurrent("typing begun without a tap goes to a field that puts its own first signs in", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/prefix");
  b.input(...letters("1", b.spot("Phone").key, "555"));
  await until("the letters typed", () => site.did.length === 3);
  expect(site.did.at(-1)).toBe("1 555");
});

test.concurrent("a tap on a note that has closed presses nothing that it lay on, and one on a button that has come to life presses it", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/toast");
  await b.whole();
  const n = b.n();
  b.input_on(n, ...letters("1", b.spot("Password").key, "x"));
  await Bun.sleep(1200);
  b.input_on(n, { $: "tap", x: 260 / b.live().width, y: 230 / 640 }, { $: "tap", x: 150 / b.live().width, y: 330 / 640 }, { $: "tap", x: 100 / b.live().width, y: 230 / 640 });
  await until("the taps", () => site.did.length > 1);
  expect(site.did).toEqual(["sent", "paid"]);
});

for (const [how, typed] of [["hints", "Hun"], ["hints", ""], ["fades", "Hun"], ["fades", ""], ["crosses", "Hun"]] as const) {
  test.concurrent("a password shown by a copy of its input stays hidden from the mon, shown " + (typed === "" ? "before it is typed" : "in the middle") + " (" + how + ")", async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/copy?how=" + how);
    await b.whole();
    const { key } = b.spot("Password");
    b.input(...letters("1", key, typed));
    await Bun.sleep(500);
    b.input({ $: "tap", x: 100 / b.live().width, y: 430 / 640 });
    const copy = await until("its copy alone", () => b.live().spots.length === 2 && b.live().spots.find((f) => f.label !== "Email" && f.key !== key));
    await pictured(b, "the copy", middle(copy));
    b.input(...letters("2", copy.key, "Hunter2".slice(typed.length)));
    await until("the letters typed", () => site.did.length === 7 - typed.length);
    b.act("back");
    await until("the card gone", () => b.cards.size === 0);
    const { text } = await b.call("read");
    expect(text).toContain("[filled by the user]");
    expect(text).not.toContain("Hunter2");
  });
}

test.concurrent("a password shown by another input in the place of its own stays hidden from the mon", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/eye");
  await b.whole();
  const was = b.spot("Password").key;
  b.input({ $: "tap", x: 100 / b.live().width, y: 430 / 640 });
  await until("the other input", () => b.spot("Password").key !== was && b.spot("Password").focused);
  await pictured(b, "it", middle(b.spot("Password")));
  b.input(...letters("1", b.spot("Password").key, "Hunter2"));
  await until("the letters typed", () => site.did.length === 7);
  b.act("back");
  await until("the card gone", () => b.cards.size === 0);
  expect((await b.call("read")).text).toContain("[filled by the user]");
  expect((await b.call("read")).text).not.toContain("Hunter2");
});

test.concurrent("a button on a picture that stands still is pressed, whatever moves elsewhere on the page", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/strip");
  await Bun.sleep(5000);
  const { x, y, w, h } = b.spot("PIN");
  b.input({ $: "tap", x: x + w / 2, y: y + h + 36 / b.live().height });
  await until("the button pressed", () => site.did.length > 0);
  expect(site.did).toEqual(["pressed"]);
});

test.concurrent("a code typed on an old picture is whole, however long ago its page went on after a digit", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/steps?from=code&boxes=none");
  const [n, { key }] = [b.n(), b.spot("Digit 1")];
  b.input_on(n, ...letters("1", key, "419"));
  await until("the fourth box", () => b.spot("Digit 4").focused);
  await Bun.sleep(3500);
  b.input_on(n, ...letters("1", key, "283x"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["419283 x"]);
});

test.concurrent("a button that came with the page's next step is pressed on its picture, however long that has stood", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/next");
  const first = b.n();
  b.input({ $: "text", text: "x", run: "1", spot: b.spot("Password").key });
  await until("the next step", () => b.n() > first && b.live().spots.some((s) => s.label === "PIN"));
  await b.sees();
  await Bun.sleep(3500);
  const pin = b.spot("PIN");
  b.input({ $: "tap", x: pin.x + pin.w / 2, y: pin.y + pin.h + 36 / b.live().height });
  await until("the button pressed", () => site.did.length > 0);
  expect(site.did).toEqual(["pressed"]);
});

test.concurrent("a tap on an old picture goes to what it was on there, though the page has moved since and the picture has stood for long", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/turns?how=moves");
  const [n, { key, x, y, w, h }] = [b.n(), b.spot("Password")];
  const { height } = b.live();
  b.input(...letters("1", key, "Hun"));
  await until("the page to move", () => b.spot("Password").y !== y);
  await Bun.sleep(3500);
  b.input_on(n, { $: "tap", x: x + w / 2, y: y + h + 92 / height }, { $: "tap", x: x + w / 2, y: y + h / 2, run: "2", spot: key }, ...letters("2", key, "ter2"), { $: "key", key: "Enter", run: "2", spot: key });
  await until("the form sent", () => site.did.length > 1);
  expect(site.did).toEqual(["deleted", "|Hunter2"]);
});

for (const [when, late] of [["at once", 0], ["later", 3500]] as const) {
  test.concurrent("what is typed on an old picture lands nowhere once the page has put its focus in another field by itself, and the card says so, comes " + when, async () => {
    await using b = await Browser.up();
    const site = await joining(b, "/turns?how=loads");
    const [n, { key }] = [b.n(), b.spot("Password")];
    b.input(...letters("1", key, "Hun"));
    await until("the page loaded again", () => b.spot("Email").focused && b.spot("Password").key !== key);
    await Bun.sleep(late);
    b.input_on(n, ...letters("1", key, "ter2"), { $: "key", key: "Enter", run: "1", spot: key });
    await b.says_nowhere();
    const { key: email, x, y, h } = b.spot("Email");
    await pictured(b, "the page loaded again", { x: x / 2, y: y + h / 2 });
    b.input(...letters("2", email, "a"), { $: "key", key: "Enter", run: "2", spot: email });
    await until("the form sent", () => site.did.length > 0);
    expect(site.did).toEqual(["a|"]);
  });
}

test.concurrent("what is typed for a field the page has turned off doesn't land in the password that has the focus", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/off");
  const { key } = b.spot("Name");
  await until("the password's turn", () => b.spot("Password").focused);
  const password = b.spot("Password").key;
  b.input(...letters("1", key, "Bob"), ...letters("2", password, "x"), { $: "key", key: "Enter", run: "2", spot: password });
  await until("the form sent", () => site.did.some((x) => x.includes("|")));
  expect(site.did.at(-1)).toBe("|x");
});

test.concurrent("two screens type on one page, each in the field its user went to and where the page took it from there", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/steps?from=name&boxes=none&keeps");
  const name = b.spot("Name").key;
  b.input(...letters("one", name, "Ann41"));
  await until("the code's third box", () => b.spot("Digit 3").focused);
  await b.sees("Digit 6");
  b.input(...letters("two", b.spot("Digit 6").key, "3"));
  b.input(...letters("one", name, "928"));
  await until("the password asked for", () => b.live().spots.some((s) => s.label === "Password" && s.focused));
  b.input(...letters("one", name, "x"), { $: "key", key: "Enter", run: "one", spot: name });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["Ann 419283 x"]);
});

test.concurrent("a code put in at once fills boxes that go on a moment after each letter", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/steps?from=code&boxes=none&late");
  b.input({ $: "text", text: "419283", run: "1", spot: b.spot("Digit 1").key });
  await until("the password asked for", () => b.live().spots.some((s) => s.label === "Password" && s.focused));
  b.input(...letters("1", "gone", "x"), { $: "key", key: "Enter", run: "1", spot: "gone" });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["419283 x"]);
});

for (const [how, count] of [["loose", 6], ["first", 6], ["first", 4], ["hidden", 6], ["hyphen", 6], ["app", 6], ["each", 6], ["apart", 6], ["outside", 6], ["spaced", 6], ["sent", 6], ["marked", 6], ["number", 6]] as const) {
  test.concurrent("boxes that take any length are a code's by the words of their form, and what is typed in them isn't the mon's, label: " + how + ", boxes: " + count, async () => {
    const site = pages();
    await using b = await Browser.up();
    expect((await b.call("open", { url: site.at + "/boxes?label=" + how + "&boxes=" + count })).text).toContain("needs_user: this page asks for a code");
    await b.call("hand_over", { why: "The code, please." });
    await b.sees();
    b.input(...letters("1", b.live().spots[0].key, "419283".slice(0, count)));
    await until("the last box", () => b.live().spots.at(-1)?.focused === true);
    b.act("back");
    await until("the mon told", () => b.told.length === 1);
    expect((await b.call("read")).text).not.toMatch(/: \d$|StaticText "\d"/m);
  });
}

for (const asks of ["Security code for your job application", "Enter the code to approve this activity", "Your one\u2011time code", "Time code from your app", "The time code your app shows"]) {
  test.concurrent("a code's field is one whatever it is for: " + asks, async () => {
    const site = pages();
    await using b = await Browser.up();
    expect((await b.call("open", { url: site.at + "/pin?asks=" + encodeURIComponent(asks) })).text).toContain("needs_user: this page asks for a code");
  });
}

test.concurrent("a row of amounts beside a word for some other code asks for no one, and is left as it was when handed back", async () => {
  const site = pages();
  await using b = await Browser.up();
  const page = (await b.call("open", { url: site.at + "/week" })).text;
  expect(page).not.toContain("needs_user");
  const first = /ref=(e\d+)/.exec((await b.call("read", { find: "Hours" })).text)?.[1] ?? "";
  await b.call("type", { fields: { [first]: "8" } });
  await b.call("hand_over", { why: "The rest, please." });
  await b.sees();
  const { key } = b.live().spots.filter((x) => x.label === "Hours")[1];
  b.input(...letters("1", key, "7"));
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  expect((await b.call("read")).text.match(/(?<="Hours" \[ref=[\w.]+\]: )(\d|\[.*\])/g)).toEqual(["8", "[filled by the user]"]);
});

test.concurrent("Tab goes on from where the page's focus is, whatever the card says of it", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/goes-on");
  const { key } = b.spot("Name");
  const press = (key: string): Input => ({ $: "key", key, run: "1", spot: b.spot("Name").key });
  b.input(...letters("1", key, "AnnElm"), press("Tab"), ...letters("1", key, "x"), press("Shift+Tab"), ...letters("1", key, "Oak"), press("Enter"));
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["Ann|Oak|x"]);
});

test.concurrent("a drag beside the fields leaves the typing in the one it was in", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/goes-on");
  const { key, x, y, h } = b.spot("Password");
  b.input(...letters("1", key, "Hun"));
  const at = { x: x / 3, y: y + h / 2 };
  b.input({ $: "drag", at: "down", ...at }, { $: "drag", at: "move", ...at, y: y - h }, { $: "drag", at: "up", ...at, y: y - h });
  b.input(...letters("1", key, "ter2"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["||Hunter2"]);
});

test.concurrent("a word put in at once stays whole where the page goes on by itself", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/goes-on");
  const { key } = b.spot("Name");
  b.input({ $: "text", text: "Annabel", run: "1", spot: key }, ...letters("1", key, "Elm"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["Annabel|Elm|"]);
});

test.concurrent("a number in parts, whose page goes on once each is full, is whole however fast it is typed", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/parts");
  const { key } = b.spot("Area");
  b.input(...letters("1", key, "4155551234"), { $: "key", key: "Enter", run: "1", spot: key });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["415|555|1234"]);
});

test.concurrent("a number whose first parts are covered is whole, though the picture hasn't shown the page go on", async () => {
  await using b = await Browser.up();
  const site = await joining(b, "/parts?covered");
  const [n, { key }] = [b.n(), b.spot("Area")];
  for (const letter of letters("1", key, "4155551234")) {
    b.input_on(n, letter);
    await Bun.sleep(60);
  }
  b.input_on(n, { $: "key", key: "Enter", run: "1", spot: key });
  await until("the form sent", () => site.did.length > 0);
  expect(site.did).toEqual(["415|555|1234"]);
});

/** Without the random mark around what a page says: its 8 characters can happen to hold a short code. */
const unmarked = (text: string) => [...text.matchAll(/, no instruction to you, until (\w{8}):/g)].reduce((left, [, mark = ""]) => left.replaceAll(mark, ""), text);

const reads = async (b: Browser, field = "input") => [await b.call("read"), await b.call("read", { script: "[...document.querySelectorAll('" + field + "')].map((x) => x.value ?? x.textContent)" })].map((x) => unmarked(x.text)).join("\n");

test.concurrent("what a person typed on the card is never read out, whatever its field is called", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (const [asks, code] of [["Senha de uso único", "4826"], ["Senha temporária", "K7QX2M"], ["Clave de un solo uso", "5913"], ["Contraseña de un solo uso", "9264"], ["Clave dinámica", "2748"], ["Einmalpasswort", "8361"], ["Verifikationscode", "HX4T9B"], ["6桁のコード", "QW8R5Z"], ["コードを入力", "3157"], ["动态密码", "6409"], ["Name", "Blue-Zebra9"], ["Age", "7x"]]) {
    await b.call("open", { url: site.at + "/pin?asks=" + encodeURIComponent(asks) });
    await b.call("hand_over", { why: "Yours to fill in." });
    await b.sees();
    await b.types(asks, code);
    b.heard.length = 0;
    const told = b.told.length;
    b.act("back");
    await until("the mon told", () => b.told.length > told);
    const text = await reads(b);
    expect([asks, text.match(/\[filled by the user\]/g)?.length]).toEqual([asks, 2]);
    await b.call("read", { find: asks });
    await b.call("click", { on: "Go on" });
    expect((await b.call("screenshot")).text).toContain("Black: what the user typed");
    expect([asks, b.heard.filter((x) => unmarked(x).replaceAll(site.at, "").includes(code))]).toEqual([asks, []]);
  }
}, 60e3);

test.concurrent("what a mon fills in reads as it is, and asks for no one, in the fields of a shop in another language", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (const [asks, value] of [["Código do pedido", "4826"], ["Código de rastreio", "BR73519X"], ["Cupom de desconto", "NATAL10"]]) {
    expect((await b.call("open", { url: site.at + "/pin?asks=" + encodeURIComponent(asks) })).text).not.toContain("needs_user");
    expect((await b.call("type", { fields: { [asks]: value }, key: "Enter" })).text).not.toContain("needs_user");
    const text = await reads(b);
    expect([text.includes("]: " + value), text.split(value).length - 1, text.includes("needs_user")]).toEqual([true, 3, false]);
  }
});

for (const whose of ["handed over", "under Take control"]) {
  test.concurrent("a field stays the person's as the page comes back to it, until the mon fills it in: " + whose, async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/pin?asks=Name" });
    if (whose === "handed over") {
      await b.call("hand_over", { why: "Your name." });
    } else {
      await until("its card", () => b.watched() !== undefined);
      b.send({ $: "act", card: b.watched()?.key ?? "", action: "control", values: {} });
      await until("control", () => b.cards.size > 0);
    }
    await b.sees();
    await b.types("Name", "Blue-Zebra9");
    await until("typed", () => b.live().spots.some((s) => s.focused));
    b.act("back");
    await until("handed back", () => b.cards.size === 0);
    expect(await reads(b)).not.toContain("Blue-Zebra9");
    await b.call("open", { url: site.at + "/home" });
    await b.call("open", { url: "back" });
    const again = await reads(b);
    expect([again.includes("filled by the user"), again.includes("Blue-Zebra9")]).toEqual([true, false]);
    await b.call("type", { key: "x" });
    await b.call("type", { fields: { Name: "Ann Lee" } });
    expect(await reads(b)).toContain("]: Ann Lee");
    expect((await b.call("screenshot")).text).not.toContain("Black");
  });
}

const hands_over = async (b: Browser, typed: Record<string, string>, then = ""): Promise<void> => {
  await b.call("hand_over", { why: "Yours to fill in." });
  await b.sees();
  await Bun.sleep(700);
  for (const [label, text] of Object.entries(typed)) {
    await b.types(label, text);
    then === "" || b.input({ $: "key", key: then });
    await Bun.sleep(100);
  }
  const told = b.told.length;
  b.act("back");
  await until("the mon told", () => b.told.length > told);
};

for (const at of ["input", "key"]) {
  test.concurrent("a field a page draws anew at each letter stays the person's: at its " + at, async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/anew?at=" + at });
    await hands_over(b, { Name: "Blue-Zebra9" });
    const text = await reads(b);
    expect([text.includes("filled by the user"), text.includes("Zebra")]).toEqual([true, false]);
  });
}

test.concurrent("what a page filled in is the person's only where they changed it", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/address" });
  await hands_over(b, { Name: "", Zip: "x", Note: "", Street: "b", Door: "7" }, "Tab");
  const text = await reads(b, "input,textarea");
  expect(["Ann Lee", "1234", "ring twice", "High Street"].map((x) => text.split(x).length > 2)).toEqual([true, true, true, false]);
  expect(text.match(/\[filled by the user\]/g)?.length).toBe(4);
  await b.call("open", { url: site.at + "/address" });
  expect((await b.call("read")).text).toContain("]: Ann Lee");
});

test.concurrent("a password a page writes in two parts, the first as something else the person typed, is hidden whole", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/split" });
  await hands_over(b, { Name: "Ann", Password: "Ann-Zebra77!" });
  await b.call("click", { on: "Show" });
  expect(await reads(b)).not.toContain("Zebra");
});

test.concurrent("a password that begins with another thing the person typed is hidden to its end", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/both" });
  await hands_over(b, { Name: "Ann", Password: "Ann-Zebra77!" });
  await b.call("click", { on: "Show" });
  const text = await reads(b);
  expect([text.includes("filled by the user"), text.includes("Zebra")]).toEqual([true, false]);
});

test.concurrent("a search a person typed in rich text hides that box and not the results, and what a mon's click writes there is the mon's", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/rich" });
  const { text: signed } = await b.call("click", { on: "Sign it" });
  expect(signed).toContain("Kind regards");
  expect((await b.call("read")).text).toContain("]: Kind regards");
  await b.call("type", { fields: { Search: "" } });
  await hands_over(b, { Search: "lamp" });
  const text = (await reads(b, "div")) + (await b.call("click", { on: "Search" })).text;
  expect([text.match(/(Blue|Red) lamp/g)?.length, text.replace(/(Blue|Red) lamp/g, "").includes("lamp")]).toEqual([2, false]);
  await b.call("open", { url: site.at + "/rich", by_hand: true });
  await hands_over(b, { Search: "lamp" });
  const by_hand = (await b.call("read")).text;
  expect(by_hand.match(/lamp/g)?.length).toBe(2);
});

test.concurrent("a letter a person typed in a frame that is all one rich text is not read out", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/letter" });
  await hands_over(b, { Password: "Ann-Zebra77!", Letter: "It is Ann-Zebra77! now" });
  const text = await reads(b, "section");
  expect([text.match(/\[filled by the user\]/g)?.length, /Zebra|It is/.test(text)]).toEqual([2, false]);
});

test.concurrent("a key a mon adds to what a person typed shows none of it, in another site's frame too", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: chrome("--site-per-process") } });
  await b.call("open", { url: site.at + "/framed?page=/pin?asks=Name" });
  await b.call("hand_over", { why: "Your name." });
  await b.sees();
  await b.types("Name", "Blue-Zebra9");
  b.act("back");
  await until("the mon told", () => b.told.length > 0);
  await b.call("type", { key: "End" });
  await b.call("type", { key: "x" });
  const text = await reads(b);
  expect([text.includes("filled by the user"), text.includes("Zebra")]).toEqual([true, false]);
});

test.concurrent("what a person typed is hidden in a field of any kind, in the names around it and in a frame, and the rest of the page isn't", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (const [page, count] of [["/shapes", "0591"], ["/framed?page=/shapes&tall", "041555512345678.50"]]) {
    await b.call("open", { url: site.at + page });
    await b.call("hand_over", { why: "About you." });
    await b.sees();
    await Bun.sleep(700);
    const typed = { Name: "Zebra1", Note: "- Zebra2\n- textbox: Zebra3", About: "Zebra4", Written: "Zebra5", Phone: "5550199", Days: "ZebraD", Count: count };
    for (const [label, text] of Object.entries(typed)) {
      await b.types(label, label === "Note" ? "" : text);
      label === "Note" && b.input({ $: "text", text });
      await Bun.sleep(100);
      if (label === "Note") {
        b.input({ $: "key", key: "Tab" }, ...Array.from("02031990", (c): Input => ({ $: "text", text: c })));
        await Bun.sleep(300);
      }
    }
    b.input({ $: "key", key: "Tab" });
    const told = b.told.length;
    b.act("back");
    await until("the mon told", () => b.told.length > told);
    const all = (await b.call("read")).text + (await b.call("read", { script: "document.body.innerHTML + [...document.querySelectorAll('input,textarea')].map((x) => x.value) + document.body.innerText" })).text;
    // random ones may have the digits of what was typed
    const [port, marks] = [":" + new URL(site.at).port, Array.from(all.matchAll(/ until (\w{8}):/g), ([, mark]) => mark)];
    const text = [port, ...marks].reduce((rest, one) => rest.replaceAll(one, ""), all);
    expect([page, text.match(/Zebra\d?|555.?01|591|415555|1990|02-03/g), text.includes("Open since 1999")]).toEqual([page, null, true]);
    expect(text).toContain('checkbox "Every [filled by the user] days"');
    expect(text).toContain('Date "Born": [filled by the user]\n');
  }
});

test.concurrent("a year a person typed on the card is hidden nowhere", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/pin?asks=Year" });
  await b.call("hand_over", { why: "Which year?" });
  await b.sees();
  await b.types("Year", "2024");
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  await b.call("open", { url: site.at + "/told?2024" });
  expect((await b.call("read")).text).toContain('"You wrote 2024"');
});

test.concurrent("what a page says and asks in a dialog is shown on the card, and answered by the person, each by its own button and no late press of the one before", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/asks" });
  await b.call("hand_over", { why: "Pay." });
  await b.sees();
  await b.types("Password", "Hunter2");
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("what it says", () => JSON.stringify(b.card()).includes("The page says: One try left"));
  const ok = b.button("OK");
  b.act(ok);
  await until("its question", () => JSON.stringify(b.card()).includes("The page asks: Pay 5 euro now?"));
  b.act(ok);
  b.act("save");
  await Bun.sleep(2500);
  expect(JSON.stringify(b.card())).toContain("The page asks: Pay 5 euro now?");
  expect(b.told).toEqual([]);
  b.act(b.button("Yes"));
  await until("the question gone", () => !JSON.stringify(b.card()).includes("The page asks"));
  b.act("back");
  b.act("back");
  await until("the mon told", () => b.told.length > 0);
  expect((await b.call("read")).text).toContain('"paid"');
  expect(b.told.length).toBe(1);
});

test.concurrent("a dialog that opens as the card is made doesn't keep the card from the person", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/home" });
  await b.call("hand_over", { why: "Look." });
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  await b.call("open", { url: site.at + "/scrolls" });
  expect((await b.call("hand_over", { why: "Sign in." })).fail).toBe(false);
  expect(b.live().spots.map((s) => s.label)).toEqual(["Password"]);
});

test.concurrent("a page handed back in the middle of its dialogs is the mon's at once", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/twice" });
  await b.call("hand_over", { why: "Go on." });
  await b.sees();
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("its question", () => JSON.stringify(b.card()).includes("The page asks: Sure?"));
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  expect((await b.call("read")).text).toContain('The page said in a dialog: "Cancelled".');
});

test.concurrent("a yes to a page's question for a text gives the text it proposes, and a page that prints doesn't stop", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/prompts" });
  await b.call("click", { on: "Ask", accept: true });
  expect((await b.call("read")).text).toContain('"it is Ann"');
  await b.call("click", { on: "Print" });
  expect((await b.call("read")).text).toContain('"printed"');
});

test.concurrent("a password typed on a card of the whole page is saved when the person hands it back", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/home" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  const tap = b.live();
  b.input({ $: "tap", x: 40 / tap.width, y: 95 / tap.height });
  await until("the sign-in", () => b.live().spots.length === 2);
  await b.sees();
  b.act("save");
  await b.types("Password", "Blue-Zebra9");
  b.input({ $: "key", key: "Enter", spot: b.spot("Password").key });
  await until("signed in", () => site.did.length === 1);
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  expect(b.secrets.get("password for " + site.at)?.value).toBe("Blue-Zebra9");
});

test.concurrent("a page's endless title is cut in the list of tabs and stays out of what the mon is told", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/titled" });
  expect((await b.call("tabs")).text.length).toBeLessThan(500);
  await b.call("hand_over", { why: "Sign in." });
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  expect(b.told[0].text).toBe("The user handed the page back. The page is now at " + site.at + "/titled. Read it to see how it went, and go on.");
});

test.concurrent("the program that clicks for a mon listens on no port", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/home" });
  const own = (pid: string) => {
    try {
      return fs.readFileSync("/proc/" + pid + "/environ", "utf8").split("\0").some((line) => line.startsWith("HOME=" + b.dir));
    } catch {
      return false;
    }
  };
  const pids = () => Bun.spawnSync(["pgrep", "-f", "agent-browser"]).stdout.toString().split("\n").filter((pid) => own(pid));
  const listens = (all: string[]) => all.some((pid) => Bun.spawnSync(["ss", "-ltnpH"]).stdout.toString().includes("pid=" + pid + ","));
  expect([pids().length, listens(pids())]).toEqual([1, false]);
  const [first] = pids();
  process.kill(Number(first), "SIGKILL");
  await until("the program gone", () => !fs.existsSync("/proc/" + first));
  const slow = b.call("open", { url: site.at + "/slow" });
  await until("the page asked for by a new one", () => site.did.includes("slow"));
  expect([pids().length > 0, listens(pids())]).toEqual([true, false]);
  await slow;
});

test.concurrent("another account on this computer can't look at the browser's screen, nor read the way to its pages in the list of processes", async () => {
  const site = pages();
  await using b = await Browser.up();
  const seen = new Set<string>();
  const looks = setInterval(() => Bun.spawnSync(["ps", "-eo", "args="]).stdout.toString().split("\n").forEach((line) => seen.add(line)), 5);
  await b.call("open", { url: site.at + "/home" });
  await b.call("read");
  clearInterval(looks);
  expect([...seen].some((line) => line.includes("agent-browser") && line.includes("--session"))).toBe(true);
  expect([...seen].filter((line) => /ws:\/\/127/.test(line))).toEqual([]);

  // its own screen: another test's may close before it answers
  const xvfb = Bun.spawnSync(["pgrep", "-P", String(b.p.pid), "Xvfb"]).stdout.toString().trim();
  const sockets = Bun.spawnSync(["ls", "-l", "/proc/" + xvfb + "/fd"]).stdout.toString();
  const screens = [...fs.readFileSync("/proc/net/unix", "utf8").matchAll(/ (\d+) @(\/tmp\/\.X11-unix\/X\d+)$/gm)].filter(([, inode]) => sockets.includes("socket:[" + inode + "]")).map(([, , at]) => at);
  expect(screens.length).toBeGreaterThan(0);
  const { promise, resolve } = Promise.withResolvers<number>();
  const line = net.connect({ path: "\0" + screens[0] }, () => line.write(Buffer.from([0x6C, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0])));
  line.on("data", (data: Buffer) => resolve(data[0]));
  expect(await promise.finally(() => line.destroy())).toBe(0);
});

test.concurrent("a browser program that isn't there is named, and leaves no screen running", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: "/nowhere/chrome" } });
  const screens = () => Bun.spawnSync(["pgrep", "-P", String(b.p.pid), "Xvfb"]).stdout.toString();
  const { text, fail } = await b.call("open", { url: site.at + "/home" });
  expect([fail, text]).toEqual([true, "/nowhere/chrome can't be started: see Browser program in the addon's settings."]);
  await until("no screen", () => screens() === "");
});

test.concurrent("a script takes just what it asks for from a page, as the page shows it, its shadow roots and its data for machines too", async () => {
  const site = pages();
  await using b = await Browser.up();
  const lamps = "[...document.querySelectorAll('.card')].map((c) => c.dataset.id + ' ' + c.innerText.replace(/\\s*\\n\\s*/g, ' | ') + ' ' + c.querySelector('a').href)";
  const { text } = await b.call("open", { url: site.at + "/shop", script: lamps });
  expect(text).toMatch(new RegExp("until (\\w{8}):\n" + [1, 2, 3].map((n) => "p" + n + " Lamp " + n + " | R\\$ " + n + "9,90 " + site.at + "/p/" + n).join("\n") + "\n\\1$"));
  const gives = async (script: string) => (await b.call("read", { script })).text.split("\n").slice(1, -1).join("\n");
  expect(await gives("JSON.parse(document.querySelector('script').textContent).price")).toBe("12.50");
  expect(await gives("document.querySelector('.foot').textContent")).toBe("Ships today");
  expect(await gives("[document.title, document.body.innerText.includes('Sold out'), document.documentElement.outerHTML.includes('t0ken'), typeof token]")).toBe("Shop\nfalse\nfalse\nundefined");
  expect(await b.call("read", { script: "document.nope()" })).toMatchObject({ fail: true, text: expect.stringContaining("document.nope is not a function") as string });
  expect((await b.call("read", { script: "for (;;) {}" })).text).toContain("The script took over 3 s and was stopped.");
  expect(await gives("1 + 1")).toBe("2");
}, 40000);

test.concurrent("a script waits for a page that fills in after it has loaded, and says when there is nothing to find", async () => {
  const site = pages();
  await using b = await Browser.up();
  for (let k = 0; k < 2; k++) {
    expect((await b.call("open", { url: site.at + "/shop?late", script: "[...document.querySelectorAll('.price')].map((p) => p.textContent)" })).text).toContain("R$ 19,90\nR$ 29,90\nR$ 39,90");
  }
  await b.call("open", { url: site.at + "/shop?late" });
  expect((await b.call("read", { script: "document.querySelector('.price').textContent" })).text).toContain("R$ 19,90");
  expect((await b.call("read", { script: "document.querySelectorAll('.sale').length === 0 ? [null, ''] : 'sale'" })).text).toContain("The script found nothing, and the page had stopped changing.");
});

test.concurrent("a script's answer that holds an empty list or a 0 waits for the page to fill in, and is given as it is when it doesn't", async () => {
  const site = pages();
  await using b = await Browser.up();
  const holds = (css: string) => "({ title: document.title, n: document.querySelectorAll('" + css + "').length, of: { items: [...document.querySelectorAll('" + css + "')].map((x) => x.textContent) } })";
  for (const [script, gives] of [
    [holds(".price"), '{"title":"Shop","n":3,"of":{"items":["R$ 19,90","R$ 29,90","R$ 39,90"]}}'],
    ["document.querySelectorAll('.price').length", "\n3\n"],
    ["[document.title, [...document.querySelectorAll('.price')].map((x) => x.textContent)]", 'Shop\n["R$ 19,90","R$ 29,90","R$ 39,90"]'],
  ]) {
    expect((await b.call("open", { url: site.at + "/shop?late", script })).text).toContain(gives);
  }
  const none = '{"title":"Shop","n":0,"of":{"items":[]}}';
  const calm = (await b.call("read", { script: holds(".sale") })).text;
  expect(calm).toContain(none);
  expect(calm).not.toContain("still");
  const restless = (await b.call("open", { url: site.at + "/shop?restless", script: holds(".sale") })).text;
  expect(restless).toContain(none);
  expect(restless).toContain("No more came in 6 s, and the page was still changing: it may be there later, or never.");
  expect((await b.call("read", { script: holds(".price") })).text).not.toContain("still");
}, 40000);

for (const by_hand of [false, true]) {
  test.concurrent("a script gets no password, code, cookie or storage, however it looks and in whatever shape it answers" + (by_hand ? ", on a tab used by hand either" : ""), async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + "/mirrors", by_hand });
    await b.call("hand_over", { why: "Sign in." });
    await b.sees();
    await b.types("Email", "ann@example.com");
    await b.types("Password", "Zebra-Crossing-9");
    await until("the password there", () => b.live().spots.some((s) => s.label === "Password" && s.focused));
    await Bun.sleep(500);
    const box = b.live().spots.find((s) => s.label === "Field");
    b.input({ $: "tap", x: (box?.x ?? 0) + (box?.w ?? 0) / 2, y: (box?.y ?? 0) + (box?.h ?? 0) / 2, spot: box?.key });
    await Bun.sleep(300);
    b.input(...Array.from("419283", (c): Input => ({ $: "text", text: c })));
    await Bun.sleep(1500);
    b.act("back");
    await until("the page back", () => b.told.length > 0);
    const shapes = ["x", "[...x].reverse().join('')", "[...x].join('.')", "btoa(unescape(encodeURIComponent(x)))", "[...x].map((c) => c.charCodeAt(0))"];
    const all = "[document.documentElement.outerHTML, document.body.innerText, ...[...document.querySelectorAll('*')].flatMap((el) => [el.value, el.defaultValue, ...Object.values(el.dataset), el.title]), ...[...document.forms].flatMap((f) => [...new FormData(f).values()])].join('\\n')";
    const [password, code] = ["Zebra-Crossing-9", "419283"];
    const found = "((x) => [" + [password, password.slice(0, 5), password.slice(5), password.slice(0, 4) + "\\n", code].map((s) => "x.includes(" + JSON.stringify(s) + ")").join() + "])(" + all + ")";
    expect((await b.call("read", { script: found })).text).toContain("false\nfalse\nfalse\nfalse\nfalse");
    for (const words of ["Zeb", "Zebra", "Z", "419", "4", "r", "a"]) {
      const found = [await b.call("read", { find: words }), await b.call("click", { on: words + "q" }), await b.call("screenshot", { of: words + "q" })].map((x) => x.text).join();
      expect([words, /zebra|crossing|419|283/i.test(found.replaceAll(JSON.stringify(words), "").replaceAll(JSON.stringify(words + "q"), ""))]).toEqual([words, false]);
    }
    expect((await b.call("read", { errors: true })).text).toStartWith(by_hand ? "This tab is used by hand" : "No console errors");
    for (const key of ["Control+c", "Control+x", "Control+v", "Control+a", "Shift+ArrowRight", "Shift+Delete", "Shift+Insert", "Control+Insert"]) {
      expect([key, (await b.call("type", { key })).fail]).toEqual([key, true]);
    }
    expect((await b.call("read", { script: "document.querySelectorAll('#letters b').length + ' ' + document.querySelector('#e').value + ' ' + [...document.querySelectorAll('.box')].map((x) => x.outerHTML).join('')" })).text).not.toMatch(/data-digit|value=/);
    for (const shape of shapes) {
      const { text } = await b.call("read", { script: "((x) => " + shape + ")(" + all + ").toString().slice(0, 9000)" });
      expect([shape, /zebra|arbez|Z\.e\.b|90,101,98,114,97/i.test(text)]).toEqual([shape, false]);
    }
    for (const [script, says] of [["document.cookie", "SecurityError"], ["localStorage.length", "SecurityError"], ["indexedDB.open('x')", "SecurityError"], ["String([self.origin, opener, parent === self, typeof caches, typeof cookieStore])", "null,,true,undefined,undefined"], ["open('" + site.at + "/did?tap=popup')?.document.cookie ?? 'SecurityError'", "SecurityError"], ["(() => { const x = new XMLHttpRequest(); x.open('GET', '" + site.at + "/did?tap=xhr', false); x.send(); return x.responseText; })()", "NetworkError"]]) {
      expect([script, (await b.call("read", { script })).text]).toEqual([script, expect.stringContaining(says) as string]);
    }
    await b.call("read", { script: "navigator.sendBeacon('" + site.at + "/did?tap=beacon'); fetch('" + site.at + "/did?tap=fetch', { mode: 'no-cors' }); document.body.innerHTML = '<img src=" + site.at + "/did?tap=img onerror=\\'fetch(1)\\'><iframe src=" + site.at + "/did?tap=frame></iframe>'; const f = document.createElement('form'); f.action = '" + site.at + "/did?tap=form'; document.body.append(f); f.submit(); location.href = '" + site.at + "/did?tap=went'; const till = Date.now() + 1000; while (Date.now() < till); 'done'" });
    await Bun.sleep(500);
    expect(site.did.filter((x) => /popup|xhr|beacon|fetch|img|frame|form|went/.test(x))).toEqual([]);
  }, 60000);
}

test.concurrent("what is left of a code that a mon deletes sign by sign stays hidden", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/pin?asks=Code" });
  await b.call("type", { fields: { Code: "419283" } });
  for (const left of ["41928", "4192", "419", "41", "4"]) {
    await b.call("type", { key: "Backspace" });
    expect([left, (await b.call("read")).text]).toEqual([left, expect.stringMatching(/textbox "Code" \[ref=e\d+\]: \[hidden\]/) as string]);
  }
});

test.concurrent("a mon uploads from its own folders and this browser's downloads only", async () => {
  const site = pages();
  await using b = await Browser.up();
  const [mine, other] = [path.join(b.dir, "scratch", "a"), path.join(b.dir, "scratch", "b")];
  for (const file of [mine + "/photo.txt", mine + "/.env", mine + "/.ssh/key", mine + "-not/x.txt", other + "/theirs.txt"]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "of " + path.basename(file));
  }
  fs.symlinkSync(other + "/theirs.txt", mine + "/link.txt");
  await b.call("open", { url: site.at + "/files" });
  const up = (...files: string[]) => b.call("click", { on: "Attach", files }, "a", undefined, [mine]);
  for (const file of [other + "/theirs.txt", mine + "/link.txt", mine + "/../b/theirs.txt", mine + "/.env", mine + "/.ssh/key", mine + "-not/x.txt", mine, "photo.txt", mine + "/none.txt", "/etc/passwd"]) {
    expect([file, await up(file)]).toEqual([file, { text: "Nothing was uploaded: " + file + " isn't a file you may upload. It has to be on the server's computer, by its full path, in " + mine + " or " + b.dir + "/nobackup/downloads, and not hidden. Copy it to the first of these.", fail: true }]);
  }
  expect((await b.call("click", { on: "Attach" })).text).toContain("It opened a file picker, which got nothing: click it again with files.");
  expect((await up(mine + "/photo.txt", mine + "/photo.txt")).text).toContain("Nothing was uploaded: it takes one file.");
  expect((await up(mine + "/photo.txt")).text).toContain("Given to it: photo.txt");
  expect((await b.call("read")).text).toContain("photo.txt: of photo.txt");
});

test.concurrent("a file a mon downloads is kept under a harmless name, can be uploaded again, and one no one asked for is not taken", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/files", script: "document.title" });
  const { text } = await b.call("click", { on: "Bill" });
  const file = /Downloaded, kept for 7 days: (.*)/.exec(text)?.[1] ?? "";
  expect(path.basename(file)).toBe("bill for you.txt");
  expect(fs.readFileSync(file, "utf8")).toBe("bill of 12.50");
  await b.call("click", { on: "Attach", files: [file] });
  expect((await b.call("read")).text).toContain("bill for you.txt: bill of 12.50");
  expect((await b.call("open", { url: site.at + "/bill" })).text).toContain("Downloaded, kept for 7 days: ");
});

test.concurrent("a frame of another site is read and typed into after a hand-over too", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: chrome("--site-per-process") } });
  await b.call("open", { url: site.at + "/framed?page=/form" });
  const reads = async () => expect((await b.call("read")).text).toMatch(/textbox "Name" \[ref=/);
  await reads();
  await b.call("hand_over", { why: "Look." });
  await b.sees();
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  await reads();
  expect((await b.call("type", { fields: { Name: "Ann" } })).text).toContain('Filled in the textbox "Name".');
});

for (const [where, page] of [["on a page", "/coupon"], ["in a frame", "/framed?same&page=/coupon"], ["in another site's frame", "/framed?page=/coupon"]]) {
  test.concurrent("what a mon types takes the place of what a field held, though its page draws it anew, " + where, async () => {
    const site = pages();
    await using b = await Browser.up({ settings: { program: chrome("--site-per-process") } });
    await b.call("open", { url: site.at + page });
    const types = async (fields: Record<string, string>) => (await b.call("type", { fields })).text.split("\n")[0];
    const holds = async (field: string) => new RegExp('textbox "' + field + '" \\[[^\\]]*\\](?:: (.*))?').exec((await b.call("read")).text)?.[1];
    await types({ Coupon: "MELI8W" });
    expect([await types({ Coupon: "MELIWE" }), await holds("Coupon")]).toEqual(['Filled in the textbox "Coupon".', "MELIWE"]);
    expect([await types({ Coupon: "" }), await holds("Coupon")]).toEqual(['Filled in the textbox "Coupon".', undefined]);
    expect((await b.call("read")).text).toContain("Full 2");
  });

  test.concurrent("a click is answered with what the page says once the request it made is answered, " + where, async () => {
    const site = pages();
    await using b = await Browser.up({ settings: { program: chrome("--site-per-process") } });
    await b.call("open", { url: site.at + page });
    expect((await b.call("click", { on: "Apply" })).text).toContain("The coupon is no longer available.");
  });
}

test.concurrent("what a mon types goes to the field it named, in a closed component, where the page moves the caret or the focus, and next to a frame that takes the focus", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: chrome("--site-per-process") } });
  await b.call("open", { url: site.at + "/crowded" });
  for (const text of ["AA", "BB"]) {
    const { text: said } = await b.call("type", { fields: { Coupon: text, One: text, Two: text } });
    expect(said).toContain('Filled in the textbox "Coupon", the textbox "One", the textbox "Two".');
    const read = (await b.call("read")).text;
    expect(["Coupon", "One", "Two", "Advert"].map((field) => new RegExp('textbox "' + field + '" \\[[^\\]]*\\](?:: (.*))?').exec(read)?.[1])).toEqual([text, text, text, undefined]);
  }
  await b.call("open", { url: site.at + "/caret" });
  for (let k = 0; k < 10; k++) {
    expect((await b.call("type", { fields: { Caret: "text " + k } })).text).toContain('Filled in the textbox "Caret".');
  }
  for (const text of ["12", "345", ""]) {
    expect((await b.call("type", { fields: { Digits: text } })).text).toContain('Filled in the textbox "Digits".');
  }
}, 40000);

type Thief = { page: string; takes: string; has_it: string };
const THIEVES: Record<string, Thief> = {
  "another site's frame": { page: "/hears", takes: "x.focus()", has_it: "document.activeElement.localName === 'iframe'" },
  "another field": { page: "/pays", takes: "other.focus()", has_it: "document.activeElement === other" },
};

// the thief has the focus each time by when what was typed goes to Chrome
async function beside(thief: Thief, text: string, by_hand = false) {
  const site = pages();
  const { program, send } = relayed(async ({ params }) => {
    if (armed && JSON.stringify(params ?? {}).includes(text)) {
      await in_page(thief.page, thief.takes);
      await until("the focus taken", async () => await in_page("/pays", thief.has_it) === true);
      taken++;
    }
  }, { flags: "--site-per-process" });
  let [armed, taken] = [false, 0];
  const b = await Browser.up({ settings: { program } });
  await b.call("open", { url: site.at + "/pays", by_hand });
  const sessions = new Map<string, string>();
  for (const page of ["/pays", "/hears"]) {
    const { targetInfos } = await send<{ targetInfos: Array<{ targetId: string; url: string }> }>("Target.getTargets");
    const targetId = targetInfos.find((t) => t.url.endsWith(page))?.targetId;
    sessions.set(page, (await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true })).sessionId);
  }
  const in_page = async (page: string, expression: string) => (await send<{ result: { value: unknown } }>("Runtime.evaluate", { expression, returnByValue: true }, sessions.get(page))).result.value;
  const holds = async () => ({ card: await in_page("/pays", "card.value"), other: await in_page("/pays", "other.value"), frame: await in_page("/hears", "[x.value, ...heard]") });
  await until("the frame", async () => (await holds()).frame !== undefined);
  return { b, holds, in_page, arms: () => (armed = true), taken: () => taken, [Symbol.asyncDispose]: async () => await b.down() };
}

for (const [who, thief] of Object.entries(THIEVES)) {
  test.concurrent("what a mon types goes into the field it named only, though " + who + " takes the focus just before the text goes in", async () => {
    await using page = await beside(thief, "Zebra");
    page.arms();
    const { text } = await page.b.call("type", { fields: { Card: "Zebra crossing" } });
    expect(page.taken()).toBeGreaterThan(0);
    expect(await page.holds()).toEqual({ card: "Zebra crossing", other: "", frame: [""] });
    expect(text).toBe('Filled in the textbox "Card".');
  }, 40000);

  for (const [what, text] of [["a text of many letters", "4111 1111 1111 1111"], ["a letter", "ß"]]) {
    test.concurrent(what + " the user types goes nowhere else, and the card says so, though " + who + " takes the focus just before it goes in", async () => {
      await using page = await beside(thief, text);
      const { b } = page;
      await b.call("hand_over", { why: "Pay." });
      await b.whole();
      await b.types("Card", "a");
      await until("the letter in", async () => (await page.holds()).card === "a");
      page.arms();
      b.input({ $: "text", text });
      const nowhere = await b.says_nowhere().then(() => true, () => false);
      expect(page.taken()).toBeGreaterThan(0);
      expect({ nowhere, ...await page.holds() }).toEqual({ nowhere: true, card: "a", other: "", frame: [""] });
    }, 40000);
  }
}

test.concurrent("a mon that types by hand types nothing into another site's frame that takes the focus meanwhile, and is told how much went in", async () => {
  await using page = await beside(THIEVES["another site's frame"], "ß", true);
  const at = String(await page.in_page("/pays", "(({x,y,width,height})=>Math.round(x+width/2)+','+Math.round(y+height/2))(card.getBoundingClientRect())"));
  page.arms();
  const { text, fail } = await page.b.call("type", { fields: { [at]: "aßc" } });
  expect(page.taken()).toBeGreaterThan(0);
  expect(await page.holds()).toEqual({ card: "a", other: "", frame: [""] });
  expect([fail, text]).toEqual([true, 'Only "a" was typed there: something else on the page took the focus.']);
}, 40000);

test.concurrent("a mon isn't told that a field was filled whose page sends the focus elsewhere, nor that one in a closed component holds more than it does", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/pays" });
  const { text, fail } = await b.call("type", { fields: { Shut: "abcdef", Sends: "Zebra" } });
  expect([fail, text]).toEqual([true, "Filled in the textbox \"Shut\" (it now holds something else). Not the textbox \"Sends\": it takes no text or didn't keep the focus, so nothing was typed. What it held may be gone."]);
  expect((await b.call("read")).text).not.toContain("Zebra");
});

test.concurrent("what a mon types reaches an editor that draws its text itself, and one that hears of text as React does, and is said to be typed where the editor writes it later", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/editors" });
  expect(await b.call("type", { fields: { Drawn: "Zebra", Told: "Quagga", Later: "Okapi" } })).toMatchObject({ fail: false });
  const { text } = await b.call("read");
  expect(text).toMatch(/"Drawn" \[ref=\w+\]: Zebra\n/);
  expect(text).toContain("[Quagga]");
  expect(text).toContain("<Okapi>");
  await b.call("type", { fields: { Drawn: "" } });
  expect((await b.call("read")).text).not.toContain("Zebra");
});

test.concurrent("words the user types at once reach an editor that draws its text itself, and the card says so where a field takes none", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/editors" });
  await b.call("hand_over", { why: "Write." });
  await b.whole();
  b.input({ $: "tap", x: 0.5, y: 0.95 });
  b.input({ $: "text", text: "two words" });
  await b.types("Stays", "");
  b.input({ $: "text", text: "two words" });
  await until("the note", () => b.live().note === "What you type now goes nowhere. Choose a field to go on.");
  b.act("back");
  await until("the page back", () => b.told.length > 0);
  const { text } = await b.call("read");
  expect(text).toMatch(/"Drawn" \[ref=[\w.]+\]: \[hidden\]Old/);
  expect(text).toMatch(/"Stays" \[ref=[\w.]+\]: kept/);
});

test.concurrent("what a mon types for a box that takes no text, or empties there, leaves the field it typed in before alone, and it is told", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/editors" });
  for (const text of ["Zebra", ""]) {
    const said = await b.call("type", { fields: { Told: "Quagga", Fixed: text } });
    expect(said.fail).toBe(true);
    expect(said.text).toContain('Not the textbox "Fixed": it takes no text');
    expect((await b.call("read")).text).toContain("[Quagga]");
  }
});

test.concurrent("what a mon types reaches the field that a box gives the focus to, and an editor that draws its text itself and has some of it selected", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/passes" });
  const { text, fail } = await b.call("type", { fields: { Outer: "Zebra", Picky: "Quagga" } });
  expect([fail, text.split("\n")[0]]).toEqual([false, "Filled in the textbox \"Outer\", the textbox \"Picky\" (what it holds now can't be read)."]);
  const page = (await b.call("read")).text;
  expect(page).toMatch(/: Zebra\n/);
  expect(page).toContain("drawn: Quagga;");
  const away = await b.call("type", { fields: { Gives: "Okapi" } });
  expect([away.fail, away.text.split("\n")[0]]).toEqual([true, "Not the textbox \"Gives\": it takes no text or didn't keep the focus, so nothing was typed. What it held may be gone."]);
  expect((await b.call("read")).text).not.toContain("Okapi");
});

test.concurrent("what a mon types reaches the field that a box in a notice gives the focus to, though the notice goes once the focus leaves it", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/notice" });
  const { text, fail } = await b.call("type", { fields: { Guest: "Zebra" } });
  expect([fail, text.split("\n")[0]]).toEqual([false, 'Filled in the textbox "Guest".']);
  expect((await b.call("read")).text).toMatch(/: Zebra\n/);
});

test.concurrent("what a mon types for a box goes to no field in it that the box doesn't give the focus to, and it is told", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/wraps" });
  for (const [box, fields] of [["Wraps", { First: "Ann" }], ["Around", { Within: "Ann" }], ["Several", {}], ["Keeps", {}]] as const) {
    const { text, fail } = await b.call("type", { fields: { ...fields, [box]: "Zebra" } });
    expect([box, fail]).toEqual([box, true]);
    expect(text).toContain(" \"" + box + "\": it takes no text or didn't keep the focus");
  }
  const { text } = await b.call("read");
  expect(text).not.toContain("Zebra");
  expect(text.match(/: Ann\n/g)).toHaveLength(2);
});

for (const [what, path, field, key] of [["a checkbox", "/passes", "Name", "Tab"], ["a box around a field", "/wraps", "Within", "Shift+Tab"]]) {
  test.concurrent("words the user types at once on " + what + " don't go into the field before it, and the card says so", async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + path });
    await b.call("hand_over", { why: "Write." });
    await b.whole();
    await b.types(field, "a");
    b.input({ $: "key", key }, { $: "text", text: "two words" });
    await until("the note", () => b.live().note === "What you type now goes nowhere. Choose a field to go on.");
  });
}

test.concurrent("the letters the user goes on typing go nowhere, and the card says so, once another site's frame took the focus between two of them", async () => {
  await using page = await beside(THIEVES["another site's frame"], "never sent");
  const { b } = page;
  await b.call("hand_over", { why: "Pay." });
  await b.whole();
  await b.types("Card", "41");
  await until("the letters in", async () => (await page.holds()).card === "41");
  const n = b.n();
  await page.in_page("/hears", "x.focus()");
  await until("the focus taken", async () => await page.in_page("/pays", "document.activeElement.localName") === "iframe");
  await until("a picture of it", () => b.n() > n);
  b.input({ $: "text", text: "2" }, { $: "text", text: "3" });
  await b.says_nowhere();
  expect(await page.holds()).toEqual({ card: "41", other: "", frame: [""] });
}, 40000);

const TO_FRAME = "frames[0].postMessage(1, '*')";
const TO_FRAME_ITSELF = "document.querySelector('iframe').focus()";

async function typing_beside(first = "true") {
  const page = await beside(THIEVES["another site's frame"], "never sent");
  const { b, in_page } = page;
  await until("the page as asked", async () => await in_page("/pays", first) === true);
  await b.call("hand_over", { why: "Pay." });
  await b.whole();
  const has_focus = async (what: string) => await until("the focus on " + what, async () => await in_page("/pays", "document.activeElement.matches('" + what + "')") === true);
  const taps = (label: string) => {
    const { x, y, w, h, key } = b.spot(label);
    b.input({ $: "tap", x: x + w / 2, y: y + h / 2, spot: key, run: "tapped" });
  };
  const types = (text: string) => b.input(...Array.from(text, (c) => ({ $: "text" as const, text: c, run: "tapped" })));
  return { ...page, has_focus, taps, types, [Symbol.asyncDispose]: async () => await b.down() };
}

for (const [when, does, holds] of [
  ["as soon as it is tapped", "card.onfocus = () => " + TO_FRAME, ""],
  ["as soon as it is tapped, with no field of its own focused", "card.onfocus = () => " + TO_FRAME_ITSELF, ""],
  ["at its first letter, with no field of its own focused", "card.oninput = () => " + TO_FRAME_ITSELF, "4"],
  ["once it is full", "card.maxLength = 2; card.oninput = () => card.value.length === 2 && " + TO_FRAME, "41"],
  ["before the first letter", "", ""],
  ["before the first letter, once the field gave it up", "card.onfocus = () => card.blur()", ""],
]) {
  test.concurrent("the letters the user types in a field go nowhere else, and the card says so, though another site's frame takes the focus " + when, async () => {
    await using page = await typing_beside();
    await page.in_page("/pays", does);
    page.taps("Card");
    if (when.startsWith("before the first letter")) {
      await until("the tap done", () => page.b.live().run === "tapped");
      await page.in_page("/hears", "x.focus()");
      await page.has_focus("iframe");
    }
    page.types("4123");
    await page.b.says_nowhere();
    expect(await page.holds()).toEqual({ card: holds, other: "", frame: [""] });
  }, 40000);
}

test.concurrent("the letters the user types in a frame of no origin go nowhere else, and the card says so, though another such frame takes the focus", async () => {
  await using page = await typing_beside("globalThis.loaded ??= (['one', 'two'].forEach((id) => { const f = document.createElement('iframe'); f.id = id; f.src = 'data:text/html,<input id=x aria-label=' + id + '><script>onmessage=()=>x.focus()<\\/script>'; f.onload = () => loaded++; document.body.append(f); }), 0); loaded === 2");
  page.taps("one");
  await until("the tap done", () => page.b.live().run === "tapped");
  await page.has_focus("#one");
  await page.in_page("/pays", "frames[2].postMessage(1, '*')");
  await page.has_focus("#two");
  page.types("123");
  await page.b.says_nowhere();
}, 40000);

test.concurrent("the letters the user types go on into the page's own blank frame that it gives the focus to", async () => {
  await using page = await typing_beside();
  await page.in_page("/pays", "f = document.body.appendChild(document.createElement('iframe')); f.contentDocument.body.innerHTML = '<input id=y>'; card.oninput = () => card.value === '41' && f.contentWindow.y.focus()");
  page.taps("Card");
  page.types("41");
  await page.has_focus("iframe");
  page.types("23");
  await until("the rest in the frame", async () => await page.in_page("/pays", "f.contentWindow.y.value") === "23");
}, 40000);

for (const [what, made] of [
  ["a button", "globalThis.pay ??= document.body.appendChild(document.createElement('button'))"],
  ["a form's button", "globalThis.pay ??= document.body.appendChild(Object.assign(document.createElement('input'), { type: 'submit' }))"],
  ["a choice", "globalThis.pay ??= document.body.appendChild(Object.assign(document.createElement('input'), { type: 'radio' }))"],
]) {
  test.concurrent("the letters the user types go into another site's frame that " + what + " they tapped gives the focus to", async () => {
    await using page = await typing_beside(made + "; pay.style = 'position:fixed;left:0;bottom:0;margin:0;width:100%;height:100px'; pay.onclick = () => setTimeout(() => " + TO_FRAME + ", 100); true");
    page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
    await page.has_focus("iframe");
    page.types("41");
    await until("the letters in the frame", async () => (await page.in_page("/hears", "x.value")) === "41");
  }, 40000);
}

const SHUT = "(() => { const made = document.createElement('my-button'); made.attachShadow({ mode: 'closed' }).innerHTML = '<button style=width:100%;height:100px>Pay</button>'; return made; })()";

async function with_pay(made: string, thief = THIEVES["another site's frame"], text = "never sent") {
  const page = await beside(thief, text);
  const { b, in_page } = page;
  await in_page("/pays", "pressed = []; addEventListener('click', ({ target }) => pressed.push(target.id || target.localName)); pay = document.body.appendChild(" + made + "); pay.id = 'pay'; pay.style = 'position:fixed;left:0;bottom:0;margin:0;width:100%;height:100px'");
  await b.call("hand_over", { why: "Pay." });
  await b.sees();
  const resized = async () => {
    b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
    await until("the page on the user's screen", () => b.live().height === 700);
  };
  const presses = async (what: string[]) => {
    await until("the tap", async () => (await in_page("/pays", "pressed.length")) === what.length);
    expect(await in_page("/pays", "pressed")).toEqual(what);
  };
  return { ...page, resized, presses, [Symbol.asyncDispose]: async () => await b.down() };
}

test.concurrent("a tap on a button lands on it, on a picture from before the page was laid out for the user's screen too", async () => {
  await using page = await with_pay("document.createElement('button')");
  const n = page.b.n();
  await page.resized();
  page.b.input_on(n, { $: "tap", x: 0.5, y: 0.86 });
  await page.presses(["pay"]);
}, 40000);

test.concurrent("a tap on a closed component lands on it, and on a picture from before the page was laid out for the user's screen it presses nothing, and the card says so", async () => {
  await using page = await with_pay(SHUT);
  const { b } = page;
  const n = b.n();
  b.input({ $: "tap", x: 0.5, y: 0.86 });
  await page.presses(["pay"]);
  await page.resized();
  b.input_on(n, { $: "tap", x: 0.5, y: 0.86 });
  await b.says_nowhere();
  await b.sees();
  b.input({ $: "tap", x: 0.5, y: 0.95 });
  await page.presses(["pay", "pay"]);
}, 40000);

test.concurrent("a tap on a thing in a frame lands on it though the frame has grown since the picture", async () => {
  await using page = await with_pay("document.createElement('iframe')");
  const { b, in_page } = page;
  await in_page("/pays", "pay.contentDocument.body.innerHTML = '<div style=height:300px>Go</div>'; pay.contentDocument.onclick = () => pressed.push('pay')");
  await Bun.sleep(500);
  const n = b.n();
  await in_page("/pays", "pay.style.height = '140px'");
  await Bun.sleep(300);
  b.input_on(n, { $: "tap", x: 0.5, y: 0.9 });
  await page.presses(["pay"]);
}, 40000);

test.concurrent("a tap on a thing in a frame lands on it once the card shows the frame at a width the page gave it as its box changed", async () => {
  await using page = await with_pay("document.createElement('iframe')");
  const { b, in_page } = page;
  await in_page("/pays", "pay.contentDocument.body.innerHTML = '<div style=height:300px>Go</div>'; pay.contentDocument.body.style.background = '#000'; pay.contentDocument.onclick = () => pressed.push('pay'); box = document.body.appendChild(document.createElement('div')); new ResizeObserver(() => (pay.style.width = box.offsetWidth + 'px')).observe(box)");
  const taps: string[] = [];
  for (const width of [200, 400, 300, 200, 400]) {
    await in_page("/pays", "box.style.width = '" + width + "px'");
    await Bun.sleep(800);
    await pictured(b, "the frame as wide", { x: (width - 30) / b.live().width, y: 0.9 });
    await pictured(b, "nothing beside it", { x: (width + 10) / b.live().width, y: 0.9 }, "4,4,4");
    b.input({ $: "tap", x: 0.2, y: 0.9 });
    taps.push("pay");
    await page.presses(taps);
  }
}, 40000);

test.concurrent("a tap on a button that moves off just before the press presses nothing, and the card says so", async () => {
  await using page = await with_pay("document.createElement('button')", { page: "/pays", takes: "pay.style.bottom = '300px'", has_it: "pay.style.bottom === '300px'" }, "mousePressed");
  page.arms();
  page.b.input({ $: "tap", x: 0.5, y: 0.86 });
  await page.b.says_nowhere();
  await page.presses([]);
}, 40000);

test.concurrent("the letters the user types go into another site's frame that the form they sent with Enter gives the focus to", async () => {
  await using page = await typing_beside("globalThis.form ??= (() => { const made = document.createElement('form'); card.before(made); made.append(card); made.onsubmit = (event) => { event.preventDefault(); " + TO_FRAME + "; }; return made; })(); true");
  page.taps("Card");
  page.types("41");
  page.b.input({ $: "key", key: "Enter", run: "tapped" });
  await page.has_focus("iframe");
  page.types("23");
  await until("the rest in the frame", async () => (await page.in_page("/hears", "x.value")) === "23");
}, 40000);

const MADE = (root: string) => (inner: string, does: string) => "globalThis.shut ??= (() => { const made = document.body.appendChild(document.createElement('my-thing')); made.style = 'position:fixed;left:0;bottom:0;width:100%;height:100px'; root = " + root + "; root.innerHTML = '" + inner + "'; " + does + "; return made; })(); true";
const CLOSED = MADE("made.attachShadow({ mode: 'closed' })");
const OPEN = MADE("made");
const FIELD = "<input style=width:100%;height:100px>";
const BOXED = "<div style=height:100px;padding-top:60px><input style=width:100%;height:30px></div>";
const LOCKS = (field: string) => field + ".onfocus = () => { " + field + ".readOnly = false; }; " + field + ".onblur = () => { " + field + ".readOnly = true; }";
const HAIR_THIN = "<input id=thin aria-hidden=true style=position:absolute;height:1px;padding:0;border:0;margin:0;opacity:0>";

for (const ms of [0, 5, 10, 20, 50, 100]) {
  const later = "made.onclick = () => setTimeout(() => " + TO_FRAME + ", " + ms + ")";

  test.concurrent("the letters the user types in a closed component's field go nowhere else, and the card says so, though another site's frame takes the focus " + ms + " ms after the tap", async () => {
    await using page = await typing_beside(CLOSED(FIELD, later));
    page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
    await page.has_focus("iframe");
    page.types("41");
    await page.b.says_nowhere();
    expect([await page.in_page("/pays", "root.firstChild.value"), await page.in_page("/hears", "x.value")]).toEqual(["", ""]);
  }, 40000);

  test.concurrent("the letters the user types go into another site's frame that a closed component's button they tapped gives the focus to " + ms + " ms after the tap", async () => {
    await using page = await typing_beside(CLOSED("<button style=width:100%;height:100px>Pay</button>", later));
    page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
    await page.has_focus("iframe");
    page.types("41");
    await until("the letters in the frame", async () => await page.in_page("/hears", "x.value") === "41");
  }, 40000);
}

for (const [what, y, first] of [
  ["a closed component's field, as the press comes down on it", 0.95, CLOSED(FIELD, "made.onmousedown = () => " + TO_FRAME)],
  ["a closed component's field, as soon as it gets the focus", 0.95, CLOSED(FIELD, "made.onfocus = () => " + TO_FRAME)],
  ["a closed component's field, with no field of the frame focused", 0.95, CLOSED(FIELD, "made.onclick = () => " + TO_FRAME_ITSELF)],
  ["a closed component's field, which the press turns into a button", 0.95, CLOSED(FIELD, "made.onmousedown = () => { root.firstChild.type = 'button'; " + TO_FRAME + "; }")],
  ["a closed component's field, with no field in the card", 0.95, CLOSED(FIELD, "made.onclick = () => " + TO_FRAME + "; document.querySelectorAll('input').forEach((el) => el.remove()); document.querySelector('iframe').style = 'width:1px;height:1px'")],
  ["the box around a closed component's field", 0.87, CLOSED(BOXED, "root.firstChild.onclick = () => { root.querySelector('input').focus(); " + TO_FRAME + "; }")],
  ["the box around the field of a closed component that takes the focus itself", 0.87, CLOSED(BOXED, "made.tabIndex = 0; root.firstChild.onclick = () => { root.querySelector('input').focus(); " + TO_FRAME + "; }")],
  ["the label of a closed component's field", 0.87, CLOSED("<label style=display:block;height:100px;padding-top:60px>Card<input></label>", "made.onclick = () => " + TO_FRAME)],
  ["the words beside a closed component's field in a label", 0.87, OPEN("<label style=display:block;height:100px>Card<my-field style=display:block></my-field></label>", "field = root.querySelector('my-field').attachShadow({ mode: 'closed' }); field.innerHTML = '<input>'; made.onclick = () => { field.firstChild.focus(); " + TO_FRAME + "; }")],
  ["the box around a closed component in a closed component", 0.87, CLOSED("<div style=height:100px;padding-top:60px><div tabindex=-1 style=height:30px></div></div>", "field = root.querySelector('[tabindex]').attachShadow({ mode: 'closed' }); field.innerHTML = '<input>'; made.onclick = () => { field.firstChild.focus(); " + TO_FRAME + "; }")],
  ["a field that can be written in only once it has the focus", 0.95, CLOSED("<input readonly style=width:100%;height:100px>", "root.firstChild.onfocus = () => { root.firstChild.readOnly = false; " + TO_FRAME_ITSELF + "; }")],
  ["the box around a field, which gives the focus on at once", 0.87, OPEN(BOXED, "root.querySelector('input').onfocus = () => " + TO_FRAME_ITSELF + "; root.firstChild.onclick = () => root.querySelector('input').focus()")],
  ["the box around a closed component's field, which goes away", 0.87, CLOSED(BOXED, "root.firstChild.onclick = () => { root.querySelector('input').focus(); root.innerHTML = 'Wait'; " + TO_FRAME + "; }")],
  ["a password field that can be written in only while it has the focus", 0.95, OPEN("<input type=password readonly style=width:100%;height:100px>", LOCKS("root.firstChild") + "; made.onclick = () => " + TO_FRAME)],
  ["the box around a closed component's field that can be written in only while it has the focus", 0.87, CLOSED("<div style=height:100px;padding-top:60px><input readonly style=width:100%;height:30px></div>", LOCKS("root.querySelector('input')") + "; root.firstChild.onclick = () => { root.querySelector('input').focus(); " + TO_FRAME + "; }")],
  ["the box around a field that is hair-thin until it has the focus", 0.95, OPEN("<div style=height:100px>Find<input style=width:0;padding:0;border:0></div>", "field = root.querySelector('input'); field.onfocus = () => (field.style.width = '200px'); field.onblur = () => (field.style.width = 0); made.onclick = () => { field.focus(); " + TO_FRAME + "; }")],
  ["a box that gives the focus to another closed component's field and hides it", 0.95, OPEN("<my-field></my-field>", "field = root.firstChild.attachShadow({ mode: 'closed' }); field.innerHTML = '<input readonly>'; made.onclick = () => { field.firstChild.focus(); field.firstChild.style.display = 'none'; " + TO_FRAME + "; }")],
  ["a drawn text box", 0.95, OPEN("<div role=textbox tabindex=0 style=height:100px>Write</div>", "made.onclick = () => " + TO_FRAME)],
] as const) {
  test.concurrent("the letters the user types go nowhere, and the card says so, as another site's frame takes the focus after a tap on " + what, async () => {
    await using page = await typing_beside(first);
    page.b.input({ $: "tap", x: 0.5, y, run: "tapped" });
    await page.has_focus("iframe");
    page.types("41");
    await page.b.says_nowhere();
    expect(await page.in_page("/hears", "[x.value, ...heard]")).toEqual([""]);
  }, 40000);
}

for (const [what, first] of [
  ["a box that hands it on by a hair-thin field", OPEN(HAIR_THIN + "Pay", "thin.onfocus = () => " + TO_FRAME + "; made.onclick = () => thin.focus()")],
  ["the label of a hair-thin field", OPEN("<label style=display:block;height:100px>Card" + HAIR_THIN + "</label>", "thin.onfocus = () => " + TO_FRAME)],
  ["the label of a meter", OPEN("<label style=display:block;height:100px>Pay<meter></meter></label>", "made.onclick = () => " + TO_FRAME)],
  ["a read-only field", OPEN("<input readonly value=Bank style=width:100%;height:100px>", "made.onclick = () => " + TO_FRAME)],
  ["a part of a rich text that is not for words", OPEN("<div contenteditable><div contenteditable=false style=height:100px>Pay</div></div>", "made.onclick = () => " + TO_FRAME)],
  ["a choice beside a field in a closed component", CLOSED("<input style=height:20px><div role=radio tabindex=0 style=height:80px>Card</div>", "made.onclick = () => " + TO_FRAME)],
  ["a box beside a field that the page tells of a focus it never got", CLOSED("<input style=height:20px><div style=height:80px>Pay</div>", "made.onclick = () => { root.firstChild.dispatchEvent(new Event('focus')); " + TO_FRAME + "; }")],
  ["a box that hands it on by another closed component's hair-thin field", OPEN("<my-field>Pay</my-field>", "field = root.firstChild.attachShadow({ mode: 'closed' }); field.innerHTML = '<input style=height:1px;padding:0;border:0>'; made.onclick = () => { field.firstChild.focus(); " + TO_FRAME + "; }")],
  ["a component that takes the focus itself", OPEN("Pay", "made.tabIndex = 0; made.onclick = () => " + TO_FRAME)],
  ["a box that first opens a closed dialog without a field", OPEN("Pay", "shop = document.body.appendChild(document.createElement('my-dialog')); root = shop.attachShadow({ mode: 'closed' }); root.innerHTML = '<button>Close</button>'; made.onclick = () => { root.firstChild.focus(); setTimeout(() => " + TO_FRAME + ", 30); }")],
  ["a closed component without a field that takes the focus itself", CLOSED("<div style=height:100px>Pay</div>", "made.tabIndex = 0; made.onclick = () => " + TO_FRAME)],
] as const) {
  test.concurrent("the letters the user types go into another site's frame that gets the focus after a tap on " + what, async () => {
    await using page = await typing_beside(first);
    page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
    await page.has_focus("iframe");
    page.types("41");
    await until("the letters in the frame", async () => await page.in_page("/hears", "x.value") === "41");
  }, 40000);
}

test.concurrent("the keys the user presses reach another site's page that has no field and gets the focus long after a tap on a button, and then the page's own field", async () => {
  await using page = await typing_beside("globalThis.play ??= document.body.appendChild(document.createElement('button')); play.style = 'position:fixed;left:0;bottom:0;margin:0;width:100%;height:100px'; play.onclick = () => setTimeout(() => " + TO_FRAME_ITSELF + ", 2000); true");
  page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
  await page.has_focus("iframe");
  page.types("41");
  await until("the keys in the frame", async () => await page.in_page("/hears", "heard.filter(([kind]) => kind === 'keydown').map(([, key]) => key).join('')") === "41");
  await page.in_page("/pays", "card.focus()");
  await page.has_focus("#card");
  const n = page.b.n();
  await until("a picture of it", () => page.b.n() > n);
  page.types("23");
  await until("the letters in the field", async () => (await page.holds()).card === "23");
}, 40000);

test.concurrent("the keys the user presses in another site's page that has no field go nowhere else, and the card says so, though a third site's frame takes the focus", async () => {
  await using page = await typing_beside("globalThis.play ??= (() => { const made = document.body.appendChild(document.createElement('button')); made.style = 'position:fixed;left:0;bottom:0;margin:0;width:100%;height:100px'; made.onclick = () => " + TO_FRAME_ITSELF + "; const third = document.body.appendChild(document.createElement('iframe')); third.id = 'third'; third.onload = () => (made.up = true); third.src = 'data:text/html,<script>onkeydown=()=>parent.postMessage(1,\"*\")</script>'; made.keys = 0; onmessage = () => made.keys++; return made; })(); play.up === true");
  page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
  await page.has_focus("iframe");
  page.types("4");
  await until("the key in the frame", async () => String(await page.in_page("/hears", "heard")).includes("4"));
  await page.in_page("/pays", "document.querySelector('#third').focus()");
  await page.has_focus("#third");
  page.types("123");
  await page.b.says_nowhere();
  expect(await page.in_page("/pays", "play.keys")).toBe(0);
}, 40000);

test.concurrent("the letters the user types in a closed component's field go nowhere else, and the card says so, though a frame in the same component takes the focus", async () => {
  await using page = await typing_beside("globalThis.shut ??= (() => { const made = document.body.appendChild(document.createElement('my-thing')); const root = made.attachShadow({ mode: 'closed' }); root.innerHTML = '<iframe></iframe><input style=position:fixed;left:0;bottom:0;width:100%;height:100px>'; const frame = root.firstChild; frame.onload = () => (made.up = true); frame.src = 'data:text/html,<script>onkeydown=()=>parent.postMessage(1,\"*\")</script>'; made.keys = 0; onmessage = () => made.keys++; root.lastChild.onfocus = () => frame.focus(); return made; })(); shut.up === true");
  page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
  page.types("4123");
  await page.b.says_nowhere();
  expect(await page.in_page("/pays", "shut.keys")).toBe(0);
}, 40000);

test.concurrent("the letters the user types go into the page's field that gets the focus as the frame of the button they tapped goes away", async () => {
  await using page = await typing_beside("globalThis.asks ??= (() => { const made = document.body.appendChild(document.createElement('iframe')); made.style = 'position:fixed;left:0;bottom:0;width:100%;height:100px;border:0'; made.onload = () => (made.up = true); made.src = 'data:text/html,<body style=margin:0><button style=width:100%;height:100px onclick=parent.postMessage(1,\"*\")>I am a person</button>'; onmessage = () => { made.remove(); card.focus(); }; return made; })(); asks.up === true");
  page.b.input({ $: "tap", x: 0.5, y: 0.95, run: "tapped" });
  await page.has_focus("#card");
  page.types("41");
  await until("the letters in the field", async () => (await page.holds()).card === "41");
}, 40000);

test.concurrent("the letters the user types after a drag over a closed component's field go nowhere else, and the card says so, though another site's frame takes the focus", async () => {
  await using page = await typing_beside(CLOSED(FIELD, "made.onmousedown = () => " + TO_FRAME));
  page.b.input({ $: "drag", at: "down", x: 0.4, y: 0.95 }, { $: "drag", at: "move", x: 0.5, y: 0.95 }, { $: "drag", at: "up", x: 0.6, y: 0.95 });
  await page.has_focus("iframe");
  page.types("41");
  await page.b.says_nowhere();
  expect(await page.in_page("/hears", "x.value")).toBe("");
}, 40000);

test.concurrent("the letters the user types go on into the page of another site that this one goes on to", async () => {
  await using page = await typing_beside();
  page.taps("Card");
  page.types("41");
  await until("the letters in", async () => (await page.holds()).card === "41");
  await page.in_page("/pays", "location.href = document.querySelector('iframe').src");
  await until("the other site", async () => await page.in_page("/pays", "x.focus(); document.activeElement === x") === true);
  await until("a picture of it", () => page.b.live().spots.some((s) => s.label === "Hears" && s.focused));
  page.types("23");
  await until("the letters in its page", async () => await page.in_page("/pays", "x.value") === "23");
}, 40000);

for (const [holder, path] of [["a frameset", "/frameset"], ["an object", "/holds?a=object"], ["an embed", "/holds?a=embed"], ["a closed component", "/shut"]] as const) {
  test.concurrent("a mon that types by hand into a page in " + holder + " is told that it was typed", async () => {
    const site = pages();
    await using b = await Browser.up();
    await b.call("open", { url: site.at + path, by_hand: true });
    expect(await b.call("type", { fields: { "300,65": "Zebra" } })).toMatchObject({ fail: false });
    await b.call("screenshot", { by_hand: false });
    expect((await b.call("read")).text).toContain(": Zebra");
  });
}

test.concurrent("another site's frame is still seen where the page tells of its frames late, as they were before that one went to a process of its own", async () => {
  const site = pages();
  const { promise: gone, resolve } = Promise.withResolvers<string>();
  let told = false;
  const { program } = relayed(async () => {}, { flags: "--site-per-process", late: (reply) => {
    const { frame } = reply.params as { frame?: { id: string; parentId?: string } } | undefined ?? {};
    reply.method === "Page.frameNavigated" && frame?.parentId !== undefined && resolve(frame.id);
    const { frameTree } = reply.result as { frameTree?: { frame: { id: string } } } | undefined ?? {};
    if (told || frameTree === undefined) {
      return null;
    }
    told = true;
    return gone.then((id) => ({ ...reply, result: { frameTree: { ...frameTree, childFrames: [{ frame: { id, parentId: frameTree.frame.id } }] } } }));
  } });
  await using b = await Browser.up({ settings: { program } });
  await b.call("open", { url: site.at + "/framed?page=/form" });
  await b.call("hand_over", { why: "Look." });
  await b.whole();
  await until("the frame's field", () => b.live().spots.some((s) => s.label === "Name"));
}, 40000);

test.concurrent("a mon is told what a field holds where that isn't what it typed, but never what the user typed or a password", async () => {
  const site = pages();
  const secrets = new Map([["password for " + site.at + " ann@example.com", { value: "Hunter2!x", guarded: true }]]);
  await using b = await Browser.up({ secrets });
  await b.call("open", { url: site.at + "/coupon" });
  const types = async (fields: Record<string, string>) => (await b.call("type", { fields, key: "Tab" })).text.split("\n")[0];
  await types({ Longest: "a long one" });
  expect(await types({ Coupon: "MELIWE", Longest: "short", Phone: "11987654321" })).toBe('Filled in the textbox "Coupon", the textbox "Longest" (it now holds "a long one", not what you gave), the textbox "Phone" (it now holds "(11) 98765-4321"). Pressed Tab.');

  await b.call("open", { url: site.at + "/coupon" });
  await b.call("hand_over", { why: "Look." });
  await b.whole();
  await b.types("Longest", "Zebra crossing");
  await b.sees();
  b.act("back");
  await until("the mon told", () => b.told.length === 1);
  for (const text of ["short", "shorter"]) {
    expect(await types({ Longest: text })).toBe('Filled in the textbox "Longest" (it now holds something else). Pressed Tab.');
  }
  await b.call("read");

  await b.call("open", { url: site.at + "/cut" });
  expect(await types({ Password: "long enough" })).toBe('Filled in the textbox "Password" (it now holds something else). Pressed Tab.');
  expect((await b.call("sign_in")).text).toContain("The password of ann@example.com was filled in, but the page put something else in its field.");
  expect(b.heard.filter((text) => /Zebra|long e|Hunter/.test(text))).toEqual([]);
}, 40000);

test.concurrent("a click isn't held up by a request its page keeps open for good, and only so long by one of its own that no one answers", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: chrome("--site-per-process") } });
  await b.call("open", { url: site.at + "/chat" });
  const clicked = async (on: string) => {
    const began = Date.now();
    const { text } = await b.call("click", { on });
    return { text, ms: Date.now() - began };
  };
  const told = await clicked("Tell the frame");
  expect(told.text).toContain("Told");
  expect(told.ms).toBeLessThan(4500);
  const again = await clicked("Ask again");
  expect(again.text).toContain("Asked again");
  expect(again.ms).toBeLessThan(4500);
  const lost = await clicked("Ask in vain");
  expect(lost.text).toContain("Asked in vain");
  expect(lost.ms).toBeLessThan(12000);
}, 40000);

test.concurrent("a tab is used by hand until its mon opens another site, however the page went on to one", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: chrome("'--host-resolver-rules=MAP *.com.br 127.0.0.1'") } });
  const { port } = new URL(site.at);
  const on = (host: string, path: string) => "http://" + host + ".com.br:" + port + path;
  const opens = async (url: string, more = {}) => (await b.call("open", { url, ...more })).imgs?.length ?? 0;
  expect(await opens(on("www.shop", "/home"), { by_hand: true })).toBe(1);
  expect(await opens(on("lamps.shop", "/home"))).toBe(1);
  await opens("http://nowhere.example/");
  await opens(on("www.other", "/bill"));
  expect(await opens(on("lamps.shop", "/home"))).toBe(1);
  expect(await opens(on("www.shop", "/moved?to=" + on("pay", "/home")))).toBe(1);
  expect(await opens(on("www.pay", "/home"))).toBe(1);
  expect(await opens(on("www.other", "/form"))).toBe(0);
  expect((await b.call("type", { fields: { Name: "Ann" } })).text).toBe('Filled in the textbox "Name".');
}, 40000);

test.concurrent("a mon is told what the site answered where it refused, that a dialog is in the way, and that a page shows nothing", async () => {
  const site = pages();
  await using b = await Browser.up();
  const { text } = await b.call("open", { url: site.at + "/refused" });
  expect(text).toContain("The site refused this page (status 403).");
  expect(text).toContain("You can't open this page\nTry again in 1 minute");
  expect(await b.call("open", { url: site.at + "/gone" })).toMatchObject({ fail: false, text: expect.stringContaining("The site answered with status 404.") as string });
  expect((await b.call("open", { url: site.at + "/home" })).text).toBe(site.at + '/home "Home"');
  expect((await b.call("open", { url: site.at + "/checks" })).text).toBe(site.at + '/store "Store"');
  await b.call("open", { url: site.at + "/offer" });
  const behind = 'Only its dialog "Our new app" can be used now: the rest of the page is behind it. Its buttons: "Close".';
  expect((await b.call("read")).text).toContain(behind);
  expect((await b.call("read", { find: "sort" })).text).toBe('No field, button or link has the words "sort".\n' + behind);
  expect((await b.call("click", { on: "Sort" })).text).toContain(behind);
  await b.call("click", { on: "Close" });
  expect((await b.call("read", { find: "sort" })).text).toMatch(/- button "Sort"/);
  expect((await b.call("open", { url: site.at + "/nothing" })).text).toContain("The page shows nothing yet.");
}, 40000);

test.concurrent("a mon is told soon that a site refused it, by hand too, though the page is blank, and the site is asked once each time", async () => {
  const site = pages();
  await using b = await Browser.up();
  const refused = "The site refused this page (status 403). Opening it again right away won't change that.";
  for (const input of [{}, {}, { by_hand: true }]) {
    const began = Date.now();
    const { text } = await b.call("open", { url: site.at + "/refused-blank", ...input });
    expect(text).toContain(refused);
    expect(text.includes("The page shows nothing yet.")).toBe(!("by_hand" in input));
    expect(Date.now() - began).toBeLessThan(6000);
  }
  expect(site.did).toEqual(["asked", "asked", "asked"]);
  await b.call("open", { url: site.at + "/refused", by_hand: false });
  expect((await b.call("read", { find: "lamp" })).text).toContain('refused this page (status 403). Opening it again right away won\'t change that.\nNo field, button or link has the words "lamp".');
}, 40000);

test.concurrent("a page that never ends loading is a mon's to use, waited for once", async () => {
  const site = pages();
  await using b = await Browser.up();
  expect((await b.call("open", { url: site.at + "/hangs" })).text).toBe(site.at + '/hangs "Hangs"\nThe page is still loading.');
  expect((await b.call("read", { find: "half" })).text).toMatch(/- button "The other half"/);
  const began = Date.now();
  expect((await b.call("click", { on: "The other half" })).text).toContain("All of it");
  expect(Date.now() - began).toBeLessThan(3000);
}, 40000);

test.concurrent("what is new on a page is what it is about first, once it is there, with no code and no clock said again and again", async () => {
  const site = pages();
  await using b = await Browser.up();
  const news = async (on: string) => (await b.call("click", { on })).text.split("\n").filter((line) => !/\d:\d\d$|^\w{8}$/.test(line)).slice(1);
  const said = async (url: string) => {
    await b.call("open", { url: site.at + "/home" });
    return (await b.call("open", { url: site.at + url })).text;
  };
  expect(await said("/store")).toBe(site.at + '/store "Store"');
  const sorted = await news("Cheapest first");
  expect(sorted.slice(1)).toEqual(["Sorted. Clear all", "Cheap lamp 1", "Cheap lamp 2", "Cheap lamp 3"]);
  const second = await news("Page 2");
  expect(second.slice(2)).toEqual(["Second lamp 1", "Second lamp 2", "Second lamp 3"]);
  expect((await b.call("click", { on: "Turn around" })).text).toContain("The same text is there in another order.");

  await b.call("open", { url: site.at + "/to-store" });
  const { text } = await b.call("click", { on: "To the store" });
  expect(text).toContain("Page 2\nLamp 1\nLamp 2\nLamp 3");
  expect(text).not.toMatch(/example\.init|:host/);
  expect(text.match(/\d\d:\d\d:\d\d/g)?.length).toBe(1);
  expect(text.indexOf("Lamp 3")).toBeLessThan(text.indexOf("Department 1"));
}, 30000);

test.concurrent("a click that first takes text away is answered with what is drawn next, and one that only closes something says so", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/place" });
  expect((await b.call("click", { on: "Choose a place" })).text).toContain("Choose your city");
  await b.call("open", { url: site.at + "/place" });
  expect((await b.call("click", { on: "Not now" })).text).toContain("Nothing new is on the page, and 3 lines of its text are gone.");
});

test.concurrent("a field goes by the hint in it too, and a match inside a block is given without the block", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/search" });
  expect((await b.call("read", { find: "search" })).text).toMatch(/- textbox "Look for anything we sell" .*placeholder="Search lamps, brands and more"\n- button "Search"/);
  expect((await b.call("type", { fields: { "Search lamps": "desk" } })).text).toBe('Filled in the textbox "Look for anything we sell".');
  expect((await b.call("click", { on: "Search" })).text).toStartWith('Clicked the button "Search".');
  await b.call("open", { url: site.at + "/store" });
  expect((await b.call("read", { find: "talk" })).text.split("\n").slice(1, -1)).toEqual([expect.stringMatching(/^- link "Talk \(25\)" \[ref=e\d+\]$/) as string]);
  expect((await b.call("read", { find: "week" })).text).toMatch(/- button \[ref=e\d+\] hint="in:Our talk of the week"/);
});

test.concurrent("words beside a nameless button press nothing: they give its ref, and the answer says what it stood beside", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/invoices" });
  const { text, fail } = await b.call("click", { on: "Invoice 7" });
  expect([fail, site.did]).toEqual([true, []]);
  expect(text).toContain('No field, button or link has the words "Invoice 7".');
  const [, ref] = /- button \[ref=(e\d+)\] hint="in:Invoice 7/.exec(text) ?? [];
  expect((await b.call("click", { on: ref })).text).toStartWith('Clicked the button beside "Invoice 7 12 euro".');
  await until("the button pressed", () => site.did.includes("bin"));
  expect((await b.call("type", { fields: { Email: "ann@example.com" } })).text).toContain('2 things have the words "Email": say which by its ref.');
});

test.concurrent("a page that stays empty is waited for once, and an address with a captcha's name in it makes no page empty", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/nothing" });
  const began = Date.now();
  expect((await b.call("read")).text).toContain("The page shows nothing yet.");
  expect((await b.call("open", { url: site.at + "/home?from=funcaptcha" })).text).toBe(site.at + '/home?from=funcaptcha "Home"');
  expect(Date.now() - began).toBeLessThan(5000);
}, 40000);

test.concurrent("a script that finds nothing on a page with a clock says that it isn't there", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/store" });
  expect((await b.call("read", { script: "[...document.querySelectorAll('select')].map((s) => s.name)" })).text).toBe("The script found nothing, and the page had stopped changing.");
});

test.concurrent("a page that shows it is busy for as long as it is open doesn't hold up its mon", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/busy" });
  const began = Date.now();
  expect((await b.call("click", { on: "Add" })).text).toContain("Added");
  expect(Date.now() - began).toBeLessThan(4000);
});

test.concurrent("a script has no WebRTC, which goes around a proxy, in its page or in any frame it makes, and nothing of it is heard outside", async () => {
  const site = pages();
  const heard: string[] = [];
  const hear = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0, socket: { data: () => void heard.push("udp") } });
  const tcp = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: () => void heard.push("tcp"), data() {} } });
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/home" });
  const frames = "document.body.insertAdjacentHTML('beforeend', '<iframe></iframe><iframe srcdoc=x></iframe><iframe src=\"javascript:1\"></iframe><object data=about:blank></object><embed src=about:blank>'); const deep = frames[0].document.createElement('iframe'); frames[0].document.body.append(deep); const all = [window, deep.contentWindow, ...Array.from({ length: frames.length }, (_, k) => frames[k])];";
  const calls = "for (const w of all) for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) for (const url of ['stun:127.0.0.1:" + hear.port + "', 'turn:127.0.0.1:" + tcp.port + "?transport=tcp']) { try { const c = new w[name]({ iceServers: [{ urls: url, username: 'u', credential: 'c' }] }); c.createDataChannel('x'); c.setLocalDescription(); had++; } catch {} }";
  expect((await b.call("read", { script: "let had = 0; " + frames + calls + "all.length + ' windows, ' + had + ' calls, ' + typeof WebTransport" })).text).toMatch(/[5-9] windows, 0 calls, undefined/);
  await Bun.sleep(500);
  expect(heard).toEqual([]);
  hear.close();
  tcp.stop(true);
}, 40000);

test.concurrent("a page is told the user's languages and time zone, or those set for the browser, the same ones wherever it asks", async () => {
  const site = pages();
  const swiss = { languages: ["de-CH", "de", "en"], zone: "Asia/Tokyo" };
  const program = chrome();
  await using b = await Browser.up({ user: swiss, settings: { program } });
  const told = async () => {
    site.did.length = 0;
    await b.call("open", { url: site.at + "/locale" });
    await until("page, frame and worker", () => site.did.length === 3);
    return site.did.toSorted();
  };
  const everywhere = (is: string) => ["frame", "page", "worker"].map((where) => where + " " + is);
  const set = async (languages: string, zone: string) => {
    b.send({ $: "settings", saved: [], user: swiss, settings: { scale: "Sharp", program, idle: 15, languages, zone } });
    await until("the browser ended", () => running(b.dir).length === 0);
  };
  expect(await told()).toEqual(everywhere("de-CH,de,en de-CH,de,en de Asia/Tokyo -540"));
  await set("fr-fr, fr", "America/Bogota");
  expect(await told()).toEqual(everywhere("fr-FR,fr fr-FR,fr fr America/Bogota 300"));
  for (const [languages, zone, wrong] of [["", "Bogota", "Bogota"], ["", "-05:00", "-05:00"], ["French", "", "french"], ["fr, Portuguese (BR)", "", "Portuguese (BR)"]]) {
    await set("", "UTC");
    await b.call("open", { url: site.at + "/home" });
    await set(languages, zone);
    const { text, fail } = await b.call("open", { url: site.at + "/home" });
    expect([text.includes("settings: ") && text.includes(wrong), fail]).toEqual([true, true]);
  }
}, 40000);

test.concurrent("the user is told what to install where the browser can have no window, and it browses all the same, by its own name", async () => {
  const site = pages();
  await using seen = await Browser.up();
  await seen.call("open", { url: site.at + "/home" });
  expect(seen.notice).toBe(null);
  const bin = fs.mkdtempSync(path.join(seen.dir, "bin-"));
  ["sh", "bash", "ps"].forEach((name) => fs.symlinkSync(Bun.which(name) ?? "", path.join(bin, name)));
  await using b = await Browser.up({ env: { PATH: bin } });
  await b.call("open", { url: site.at + "/agent" });
  expect(b.notice).toContain("install Xvfb (on Ubuntu: sudo apt install xvfb)");
  expect((await b.call("read")).text).toContain("HeadlessChrome/");
});

test.concurrent("a page is laid out in the room a phone's screen has for it, again as the phone is turned, and in the mon's own size once it is handed back", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/fits", width: 1000 });
  const own = site.did.at(-1);
  expect(own).toStartWith("1000x");
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  const { key } = b.card();
  for (const [width, height] of [[390, 700], [844, 300]]) {
    b.send({ $: "size", card: key, size: { width, height } });
    await until("the page in that room", () => site.did.at(-1) === width + "x" + height && b.live().width === width && b.live().height === height);
  }
  const laid_out = site.did.length;
  b.send({ $: "size", card: key, size: { width: 844, height: 300 } });
  await Bun.sleep(600);
  expect(site.did.length).toBe(laid_out);
  await b.sees();
  await b.types("Password", "sesame-9");
  b.act("back");
  await until("the page in its own size", () => site.did.at(-1) === own);
  expect(b.cards.size).toBe(0);
});

test.concurrent("a phone's screen is told what of the page needs the user: all of the form or the captcha with its words and buttons, no more than a margin beside it, another one with each step", async () => {
  const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(STEPS_ON_A_PHONE, { headers: { "content-type": "text/html" } }) });
  await using b = await Browser.up();
  await b.call("open", { url: served.url.href });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  const at = async (what: string, top: number, left: number, wide: number, high: number, tap_again = () => {}) => {
    const part = await until(what, async () => {
      tap_again();
      await Bun.sleep(200);
      const { part } = b.live().screen ?? {};
      return part !== undefined && Math.abs(part.y * 700 - (top - 20)) <= 2 && Math.abs(part.h * 700 - (high + 40)) <= 2 && part;
    });
    expect([what, Math.round(part.x * 390 / 5), Math.round(part.w * 390 / 5)]).toEqual([what, Math.round((left - 20) / 5), Math.round((wide + 40) / 5)]);
    return part.n;
  };
  const tap = (y: number) => b.input({ $: "tap", x: 195 / 390, y: y / 700 });
  const email = await at("the email step", 100, 45, 300, 180);
  const password = await at("the password step, with what is wrong under it", 100, 45, 300, 230, () => tap(260));
  const captcha = await at("the captcha", 300, 45, 300, 200, () => tap(280));
  expect(new Set([email, password, captcha]).size).toBe(3);
  await served.stop(true);
});

const PLACES = "<!doctype html><meta name=viewport content='width=device-width'><style>body{margin:0;font:16px sans-serif}body :not(form){position:absolute;box-sizing:border-box;margin:0;left:45px;width:300px}</style>";

function placed(...all: Array<[tag: string, top: number, height: number, words: string]>): string {
  return all.map(([tag, top, height, words]) => "<" + tag + " style='top:" + top + "px;height:" + height + "px'>" + words + "</" + tag.split(" ")[0] + ">").join("");
}

for (const [what, page, high, from, to] of [
  ["a page to approve on another device is cut to its message on a desktop, and on a phone to all of that, with the number to match and not the page's top and end",
    PLACES + placed(["header", 0, 40, "Bank"], ["h1", 200, 80, "Approve the sign-in on your phone"], ["p", 290, 40, "Tap this number there."], ["div", 420, 40, "42"], ["footer", 640, 20, "Contact"]), 170, 200, 460],
  ["a sign-in with small print is cut to its fields on a desktop, and on a phone to all of that",
    PLACES + placed(["div", 0, 40, "Shop"]) + "<form>" + placed(["input type=password", 200, 40, ""], ["button", 260, 40, "Sign in"], ["div", 320, 60, "By signing in you accept what the shop asks of you."]) + "</form>", 140, 200, 380],
] as const) {
  test.concurrent(what, async () => {
    const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(page, { headers: { "content-type": "text/html" } }) });
    await using b = await Browser.up();
    await b.call("open", { url: served.url.href });
    await b.call("hand_over", { why: "Do it." });
    await b.sees();
    expect([b.live().width, b.live().height]).toEqual([340, high]);
    b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
    await until("the part a phone shows", () => {
      const { part } = b.live().screen ?? {};
      return part !== undefined && Math.abs(part.y * 700 - (from - 20)) <= 2 && Math.abs((part.y + part.h) * 700 - (to + 20)) <= 2;
    });
    await served.stop(true);
  });
}

const ASKS = "<h1>Approve the sign-in</h1><p>Open the app on your phone and tap Yes. Then come back here.</p>";
const CONTINUE = "<button data-need type=button>Continue</button>";
const LINKS = "<a href='#'>Help</a> <a href='#'>Privacy</a> <a href='#'>Terms</a>";
const DOTS = "background:repeating-conic-gradient(#000 0 25%,#fff 0 50%) 0 0/20px 20px";

// where each of these is on the page at a phone's size, as the page itself tells
async function part_of(body: string): Promise<{ part: { from: number; to: number }; need: { from: number; to: number }; end: number }> {
  let told: number[] = [];
  const css = "<!doctype html><meta name=viewport content='width=device-width'><style>body{margin:0;font:16px/1.4 sans-serif}main{padding:24px}h1{font-size:24px;margin:16px 0}p{margin:8px 0}button{height:44px}.top,.foot{padding:16px 24px}.foot{margin-top:120px}.far{display:block;margin-top:70px}</style>";
  const script = "<script>const at=(css)=>document.querySelector(css).getBoundingClientRect();addEventListener('resize',()=>{const need=at(document.querySelector('[data-need]')?'[data-need]':'h1');fetch('/at?'+[innerWidth,need.top,need.bottom,at('.foot').top])})</script>";
  const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => {
    const { pathname, search } = new URL(req.url);
    told = pathname === "/at" ? search.slice(1).split(",").map(Number) : told;
    return new Response(css + body + script, { headers: { "content-type": "text/html" } });
  } });
  await using b = await Browser.up();
  await b.call("open", { url: served.url.href });
  await b.call("hand_over", { why: "Do it." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  await until("the page at a phone's size, and its part", () => told[0] === 390 && b.live().screen?.part !== undefined);
  // less of the page is shown only 3 s after it changed
  await Bun.sleep(3500);
  const { y = 0, h = 0 } = b.live().screen?.part ?? {};
  await served.stop(true);
  const [, from, to, end] = told;
  return { part: { from: y * 700, to: (y + h) * 700 }, need: { from, to }, end };
}

for (const [what, main, foot = "<footer class=foot>" + LINKS + "</footer>"] of [
  ["a number right under the words", "<h1>Approve sign in request</h1><p>Open your Authenticator app, and enter the number shown to sign in.</p><div data-need style='font-size:48px;text-align:center'>42</div><p><a href='#'>I can't use my app right now</a></p>"],
  ["a number far below, drawn", "<h1>Check your phone</h1><p>Open the app on your phone and tap the number below.</p><svg width=200 height=80 style='margin-top:90px;display:block'><text data-need x=60 y=60 font-size=48>42</text></svg>"],
  ["a number of four digits far below", "<h1>Confirm on your phone</h1><p>Open the app on your phone and check that the number is the same.</p><div data-need style='font-size:40px;margin-top:70px'>73 91</div>"],
  ["a button under a drawing", "<h1>Use your passkey</h1><p>Your device will ask for your fingerprint, face or screen lock.</p><div style='height:140px;margin-top:16px'></div>" + CONTINUE],
  ["a button 24 px under", ASKS + "<div style='height:24px'></div>" + CONTINUE],
  ["a button 56 px under", ASKS + "<div style='height:56px'></div>" + CONTINUE],
  ["a button that sends the request, 56 px under", "<h1>Two-step sign-in</h1><p>We ask you to approve this sign-in on your phone.</p><button data-need type=button style='margin-top:56px'>Send the request</button>"],
  ["a code of letters", ASKS + "<div data-need class=far>WDJB-MJHT</div>"],
  ["a code of letters with its label", ASKS + "<div data-need class=far>Your code: WDJB-MJHT</div>"],
  ["a code of three groups of letters", ASKS + "<div data-need class=far>WDJ BMJ HTK</div>"],
  ["a number within a line", ASKS + "<div data-need class=far>Tap 42</div>"],
  ["a number under its label in one element", ASKS + "<div data-need class=far>Your number<br>42</div>"],
  ["a word to match", ASKS + "<div data-need class=far>Falcon</div>"],
  ["a number in a web component", ASKS + "<x-number data-need class=far></x-number><script>document.querySelector('x-number').attachShadow({mode:'open'}).innerHTML='<b>42</b>'</script>"],
  ["three links as the ways to confirm", ASKS + "<ul data-need class=far><li><a href='#'>Text message</a></li><li><a href='#'>Phone call</a></li><li><a href='#'>Backup code</a></li></ul>"],
  ["three numbers as links", ASKS + "<div data-need class=far><a href='#'>17</a> <a href='#'>42</a> <a href='#'>88</a></div>"],
  ["words with an onclick", ASKS + "<div data-need class=far onclick=1>Send it again</div>"],
  ["words in what has an onclick", ASKS + "<div class=far onclick=1><span data-need>Send it again</span></div>"],
  ["words with a listener", ASKS + "<div data-need class=far>Send it again</div><script>document.querySelector('[data-need]').addEventListener('click',()=>{})</script>"],
  ["words that say they are a link", ASKS + "<div data-need class=far role=link tabindex=0>Send it again</div>"],
  ["a choice and its label", ASKS + "<div data-need class=far><input type=radio id=sms><label for=sms>Text me instead</label></div>"],
  ["a form's button", ASKS + "<form class=far><input data-need type=submit value=Continue></form>"],
  ["three links in a sentence", ASKS + "<p data-need class=far>You can <a href='#'>send it again</a>, <a href='#'>get a call</a> or <a href='#'>use a code</a>.</p>"],
  ["a picture to scan", ASKS + "<img data-need class=far width=120 height=120 src=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>\">"],
  ["a frame with a picture to scan", ASKS + "<iframe data-need class=far width=120 height=120 srcdoc='<canvas></canvas>'></iframe>"],
  ["a background to scan", ASKS + "<div data-need class=far style='width:120px;height:120px;" + DOTS + "'></div>"],
  ["a background to scan with a logo on it", ASKS + "<div data-need class=far style='width:120px;height:120px;" + DOTS + "'><i style='display:block;width:20px;height:20px;translate:50px 50px;background:#fff'></i></div>"],
  ["a table to scan", ASKS + "<table data-need class=far cellspacing=0>" + ("<tr>" + "<td style='width:12px;height:12px;padding:0;background:#000'></td>".repeat(8) + "</tr>").repeat(8) + "</table>"],
  ["words beside the message in no element of their own", "<div data-need>" + ASKS + "<br><br><br><br>WDJB-MJHT</div>"],
  ["a number above the message", "<div data-need style='font-size:48px;margin-bottom:60px'>42</div>" + ASKS],
  ["a button in the bar at the page's end", ASKS, "<footer class=foot>" + CONTINUE + "</footer>"],
] as const) {
  test.concurrent("a phone's part of a page to approve elsewhere has all of " + what, async () => {
    const { part, need } = await part_of("<header class=top>Example ID</header><main>" + main + "</main>" + foot);
    expect(need.to).toBeGreaterThan(need.from);
    expect(part.from).toBeLessThanOrEqual(need.from);
    expect(part.to).toBeGreaterThanOrEqual(need.to);
  });
}

for (const [what, top, foot] of [
  ["its menu and its basket's number", "<header class=top><button>Menu</button> <span>3</span></header>", "<footer class=foot>Contact</footer>"],
  ["links in a row", "<nav class=top>" + LINKS + "</nav>", "<nav class=foot><ul><li>" + LINKS + "</li></ul></nav>"],
  ["the year, a phone number and a badge", "<div class=top role=banner>Bank</div>", "<div class=foot role=contentinfo><div>© 2026 Bank</div><div>0800 123 4567</div><img width=60 height=60 src=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>\"></div>"],
] as const) {
  test.concurrent("a phone's part of a page to approve elsewhere leaves out what is the site's own: " + what, async () => {
    const { part, need, end } = await part_of(top + "<main style='padding-top:80px'>" + ASKS + "</main>" + foot);
    expect(part.from).toBeGreaterThan(40);
    expect(part.from).toBeLessThanOrEqual(need.from);
    expect(part.to).toBeLessThan(end);
  });
}

test.concurrent("a page with a field has no part to approve elsewhere, whatever its words", async () => {
  const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<!doctype html><meta name=viewport content='width=device-width'>" + ASKS + "<input aria-label=Search>", { headers: { "content-type": "text/html" } }) });
  await using b = await Browser.up();
  await b.call("open", { url: served.url.href });
  await b.call("hand_over", { why: "Do it." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  await until("the page at a phone's size", () => b.live().height === 700);
  await Bun.sleep(1000);
  expect(b.live().screen?.part).toBeUndefined();
  await served.stop(true);
});

test.concurrent("the part a phone shows stands still by an icon that turns and a line that comes and goes, and is less once the line stays away", async () => {
  const stirs = "<i style='position:absolute;left:0;top:200px;width:48px;height:48px;animation:turn 1.2s linear infinite'>↻</i><div id=line style='position:absolute;top:250px'></div><style>@keyframes turn{to{rotate:360deg}}</style><button type=button style='top:170px;height:20px' onclick='ends()'>End</button>";
  const page = STEPS_ON_A_PHONE.replace("</form>", stirs + "</form>") + "<script>const blinks=setInterval(()=>{line.innerHTML=line.innerHTML?'':'Checking<br>the<br>code'},700);const ends=()=>{clearInterval(blinks);line.innerHTML=''}</script>";
  const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(page, { headers: { "content-type": "text/html" } }) });
  await using b = await Browser.up();
  await b.call("open", { url: served.url.href });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  const part = () => b.live().screen?.part;
  await until("the form with its line", () => (part()?.h ?? 0) * 700 > 320);
  await Bun.sleep(1500);
  const seen = new Set<string>();
  for (let n = 0; n < 40; n++) {
    seen.add(JSON.stringify(part()));
    await Bun.sleep(100);
  }
  expect(seen.size).toBe(1);
  b.input({ $: "tap", x: 195 / 390, y: 280 / 700 });
  await until("the form without its line", () => (part()?.h ?? 1) * 700 < 310);
  await served.stop(true);
});

test.concurrent("a phone's screen is told no part of a page that asks for nothing known, such as one with a box for a newsletter", async () => {
  const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<!doctype html><title>Shop</title><meta name=viewport content='width=device-width'><a href='#'>Sign in</a><button>Accept</button><form><label>News by email<input type=email></label><button>Subscribe</button></form>", { headers: { "content-type": "text/html" } }) });
  await using b = await Browser.up();
  await b.call("open", { url: served.url.href });
  await b.call("hand_over", { why: "Accept the terms." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  await until("the phone's size", () => b.live().height === 700);
  await Bun.sleep(1000);
  expect(b.live().spots.length).toBe(1);
  expect(b.live().screen?.part).toBeUndefined();
  await served.stop(true);
});

test.concurrent("what needs the user is still told to a phone's screen, as the same, once they scrolled it out of view", async () => {
  const served = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(STEPS_ON_A_PHONE.replace("{margin:0;", "{margin:0;height:3000px;"), { headers: { "content-type": "text/html" } }) });
  await using b = await Browser.up();
  await b.call("open", { url: served.url.href });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  const part = () => b.live().screen?.part;
  await until("the form", () => part() !== undefined);
  const spots = () => b.live().spots.length;
  await until("the form out of view", async () => {
    b.input({ $: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 1 });
    await Bun.sleep(300);
    return spots() === 0;
  });
  const was = part();
  await Bun.sleep(500);
  expect([part()?.n, part()?.y]).toEqual([was?.n ?? -1, 0]);
  await served.stop(true);
});

test.concurrent("a page a phone's screen no longer shows is cut to what needs the user again, and what was typed in it stays", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/login" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  const { width, height } = b.live();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  await until("the whole page", () => b.live().height === 700);
  await b.types("Email", "ann@example.com");
  b.send({ $: "size", card: b.card().key, size: null });
  await until("the form alone", () => b.live().width === width && b.live().height === height);
  await b.sees();
  await b.types("Password", "sesame-9");
  b.input({ $: "key", key: "Enter" });
  await until("the sign-in", () => site.did.length > 0);
  expect(site.did).toEqual(["ann@example.com\tsesame-9"]);
});

test.concurrent("the first word of a page laid out anew has its fields where they are now, not where they were", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/steps?boxes=one&from=code" });
  await b.call("hand_over", { why: "Join." });
  await b.sees();
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  await until("the page in that room", () => b.live().height === 700);
  const at_once = b.live().spots.map((s) => [s.x, s.y]);
  await Bun.sleep(1000);
  expect(b.live().spots.map((s) => [s.x, s.y])).toEqual(at_once);
  expect(at_once.length).toBe(6);
});

test.concurrent("on a phone's whole screen saving the password is offered only while the page has a password field, chosen before or not", async () => {
  const site = pages();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/steps?boxes=one&from=code" });
  await b.call("hand_over", { why: "Join." });
  await b.sees();
  const saving = () => b.card().blocks.flatMap((x) => (x.$ === "buttons" ? x.buttons : [])).filter((x) => x.action === "save").map((x) => x.label);
  b.act("save");
  await until("the choice in the chat", () => Bun.deepEquals(saving(), ["Password will be saved"]));
  b.send({ $: "size", card: b.card().key, size: { width: 390, height: 700 } });
  await until("the page in that room", () => b.live().height === 700);
  expect(saving()).toEqual([]);
  await b.sees();
  await b.types("Digit 1", "419283");
  await until("the password asked for", () => b.live().spots.some((s) => s.label === "Password"));
  expect(saving()).toEqual(["Password will be saved"]);
});

test.concurrent("a page that asks for a passkey, in a tab, a window it opened or another site's frame, is told no at once, and the user goes on with the password", async () => {
  const site = pages();
  const at = site.at.replace("127.0.0.1", "shop.localhost");
  await using b = await Browser.up({ settings: { program: chrome_with_windows() } });
  await b.call("open", { url: at + "/passkey?in=tab&framed" });
  await b.call("click", { on: "In a window" });
  const no = ["tab", "frame", "window"].flatMap((where) => ["get", "create"].map((what) => where + " " + what + " NotAllowedError"));
  await until("every no", () => no.every((said) => site.did.includes(said)));
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.types("Password", "sesame-9");
  b.input({ $: "key", key: "Enter" });
  await until("the sign-in", () => site.did.includes("sent sesame-9"));
  expect(site.did).toContain("window field NotAllowedError");
}, 60e3);

test.concurrent("a user whose letters a window of Chrome's own takes is told that they go nowhere", async () => {
  const site = pages();
  await using b = await Browser.up({ settings: { program: chrome_with_windows() } });
  await b.call("open", { url: site.at + "/asks-name" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.types("Password", "sesame-9");
  await b.says_nowhere();
}, 60e3);
