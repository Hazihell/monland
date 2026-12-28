import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { example } from "../addons.ts";
import { double_press_lasts, rests } from "../press.ts";
import { chat, down, Monland, until } from "../rig.ts";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await down();
});

const SCREENS: Array<[string, BrowserContextOptions]> = [["a phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["a wide screen", { viewport: { width: 1440, height: 900 } }]];
const EARLY = "What you pressed had only just come there or changed, so nothing was done. Press it again.";

const MAIN = `
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let left = [];
let slow = () => {};
for await (const line of console) {
  const m = JSON.parse(line);
  if (m.$ === "hello") send({ $: "ready" });
  else if (m.$ === "ping") send({ $: "pong" });
  else if (m.$ === "stop") process.exit(0);
  else if (m.$ === "call") {
    left = m.tool === "ask" ? m.input.left : left.filter((x) => x !== m.input.what || x.startsWith("Stay"));
    send({ $: "put", id: "p", mon: m.mon, state: left });
    const answer = () => send({ $: "result", id: m.id, out: { text: "ok", fail: false, ...(m.tool === "ask" ? {} : { say: "Approved " + m.input.what }) } });
    if (m.input.what === "Slow") slow = answer;
    else { answer(); slow(); }
  }
}`;

const PAGE = `import { useEffect, useState } from "react";
class Shadowed extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: "open" }).innerHTML = "<button>Approve</button>";
  }
}
customElements.get("x-shadowed") ?? customElements.define("x-shadowed", Shadowed);
const GONE = <div style={{ height: 2000 }} />;
function Shape({ of, all, approve, call }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const goes = () => setN(1);
    window.addEventListener("draw", goes);
    const ticks = of === "clock" ? setInterval(() => setN((n) => n + 1), 50) : 0;
    return () => {
      window.removeEventListener("draw", goes);
      clearInterval(ticks);
    };
  }, []);
  const [one] = all;
  const ok = () => approve(one);
  const form = (its) => <form onSubmit={(ev) => { ev.preventDefault(); ok(); }}>{one} <input aria-label="Field" onChange={() => setN(1)} /><p style={{ height: 40 * n }} />{its}</form>;
  switch (of) {
    case "one": return <div key={one}><p>{one}</p><div><button onClick={ok}>Approve</button></div></div>;
    case "same": return <div><p>{one}</p><div><button onClick={ok}>Approve</button> <button>Not now</button></div></div>;
    case "words": return <button style={{ width: 250 }} onClick={ok}>Approve {one}</button>;
    case "submit": return <input key={one} type="submit" value={"Approve " + one} style={{ width: 250 }} onClick={ok} />;
    case "clock": return <p><button onClick={ok}>Approve {n}</button> {one + ", asked " + n + " s ago"}</p>;
    case "below": return form(<>{GONE}<button>Approve</button></>);
    case "hidden": return form(<button style={{ display: "none" }}>Approve</button>);
    case "contents": return all.map((x) => <label key={x} style={{ display: "contents" }}><input type="checkbox" onChange={() => approve(x)} /><b style={{ display: "block", height: 60 }}>{x}</b></label>);
    case "shadow": return <div onClick={ok}>{one} <x-shadowed /></div>;
    case "hover": return <div className="group" style={{ height: 60 }}>{one} <button className="hidden group-hover:block" onClick={ok}>Approve</button></div>;
    case "anew": return <div onPointerDown={() => setN(n + 1)}>{one} <button key={n} onClick={ok}>Approve</button></div>;
    case "link": return <div><a href="#x">{one}</a><div><button onClick={ok}>Approve</button></div></div>;
    case "field": return <div><p>Amount</p><input readOnly value={one} /><div><button onClick={ok}>Approve</button></div></div>;
    case "picture": return <div><img alt={one} width="200" height="100" style={{ display: "block" }} /><button onClick={ok}>Approve</button></div>;
    case "title": return <button title={one} onClick={ok}>Approve</button>;
    case "unseen": return <div data-one={one}><button style={{ visibility: one === "5000 euros" ? "visible" : "hidden" }} onClick={ok}>Approve</button></div>;
    case "saving": return <div><p>{n === 1 ? "Saving" : one}</p><button onClick={() => { setN(1); setTimeout(() => setN(0), 300); ok(); }}>Approve</button></div>;
    case "ticks": return <div>{all.map((x) => <p key={x}><label><input type="checkbox" onChange={() => setN((n) => n + 1)} /> {x}</label></p>)}<button onClick={ok}>Approve {n}</button></div>;
    case "letters": return <form onSubmit={(ev) => { ev.preventDefault(); ok(); }}>{one} <input aria-label="Field" onChange={(ev) => setN(ev.target.value.length)} /> <small>{n} of 200</small> <button>Approve</button></form>;
    case "goes": return <div style={{ position: "relative", height: 40 }}>{one}<button style={{ position: "absolute", inset: 0 }} onClick={ok}>Approve</button>{n === 0 ? <div style={{ position: "absolute", inset: "0 55% 0 0", zIndex: 1, background: "gray" }} data-cover /> : null}</div>;
    case "half": return <div style={{ position: "relative", height: 40 }}>{one}<button style={{ position: "absolute", inset: 0 }} onClick={ok}>Approve</button>{n === 0 ? <div style={{ position: "absolute", inset: "0 60% 0 10%", zIndex: 1, background: "gray" }} data-cover onClick={() => setN(1)} /> : null}</div>;
    case "next": return <><button onClick={() => { setN(n + 1); approve(["Slow", "Quick"][n]); }}>Approve</button></>;
    case "object": return <button onClick={() => void call(new String("ok"), { what: one }).catch(() => {})}>Approve {one}</button>;
  }
}
export function Page({ monland, state, path }) {
  const [n, setN] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const draw = () => setN((n) => n + 1);
    window.addEventListener("draw", draw);
    return () => window.removeEventListener("draw", draw);
  }, []);
  const approve = (what) => void monland.call("ok", { what }).catch(() => {});
  const key = { "/by-place": (x, i) => i, "/anew": (x) => x + n }[path] ?? ((x) => x);
  const list = <ul>{(state ?? []).map((x, i) => <li key={key(x, i)} style={{ height: 60 }}><button style={{ height: 40 }} onClick={() => approve(x)}>Approve</button> {x}</li>)}</ul>;
  if (path === "/under") return <>{list}{open ? <div style={{ position: "fixed", inset: 0, zIndex: 9 }} onClick={() => setOpen(false)}>Cover</div> : null}</>;
  if (path.startsWith("/a/")) return <Shape of={path.slice(3)} all={state ?? []} approve={approve} call={monland.call} />;
  if (path === "/div") return <div onClick={() => monland.call("ok", { what: "Apples" }).catch((e) => setN(e.message))}>No button {n}</div>;
  return <>{list}<p>Drawn</p></>;
}`;

const CLOCK_RUNS = () => /asked [4-9]\d/.test(document.body.innerText);

type Asks = { k: Monland; page: Page; ask: (...left: string[]) => Promise<void>; press: (n?: number) => Promise<void>; approved: () => Promise<string[]>; refused: () => Promise<void> };

async function asks(as: BrowserContextOptions, path: string, ...left: string[]): Promise<Asks> {
  const k = await Monland.up();
  const input = { type: "object" };
  const app = { experimental: true, file: "app.tsx", places: ["page"], address: "asks", calls: [{ name: "ask", info: "Asks.", input }, { name: "ok", info: "Approves.", input, press: true }] };
  expect(await k.api("POST", "/api/addons", { url: example("asks", (m) => Object.assign(m, { tools: [], settings: [], app }), { "main.ts": MAIN, "app.tsx": PAGE }) })).toMatchObject({ status: 200 });
  const ask = async (...now: string[]) => expect(await k.api("POST", "/api/addons/asks/call", { mon: k.mon, name: "ask", input: { left: now } })).toMatchObject({ status: 200 });
  await ask(...left);
  const ctx = await browser.newContext(as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon + "/asks" + path);
  const button = page.locator("[data-addon=asks]").locator("button, [type=submit]").first();
  await page.waitForFunction((first) => document.querySelector("[data-addon=asks]")?.innerHTML.includes(first), path === "/div" ? "No button" : left[0] ?? "Approve");
  const at = await button.count() === 0 ? null : await button.boundingBox();
  const press = async (n = 0) => {
    const { x, y } = { x: (at?.x ?? 0) + 0.15 * (at?.width ?? 0), y: (at?.y ?? 0) + 8 + 60 * n };
    await (as.hasTouch === true ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  };
  const approved = async () => (await chat(k)).flatMap((m) => (m.kind === "user" ? [m.text] : []));
  return { k, page, ask, press, approved, refused: () => page.getByText(EARLY).waitFor() };
}

test.concurrent.each(SCREENS.flatMap(([on, as]) => [["a list", ""], ["a list whose buttons stay as its lines change", "/by-place"], ["a list just drawn anew", "/anew"]].map(([what, path]) => [on, what, path, as] as const)))("on %s, of %s, two quick presses on one spot approve the first alone, and the user reads why; a press after that approves the next", async (_, __, path, as) => {
  const { k, page, press, approved, refused } = await asks(as, path, "Apples", "Pears");
  await rests(page);
  const over = await double_press_lasts(page);
  for (let n = 0; n < 3; n++) {
    await page.evaluate(() => new Promise((ok) => (window.dispatchEvent(new Event("draw")), requestAnimationFrame(ok))));
  }
  await press();
  await page.getByText("Apples").waitFor({ state: "detached" });
  await until("Apples approved", async () => (await approved()).length === 1);
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual(["Approved Apples"]);
  await press();
  await until("Pears approved", async () => (await approved()).length === 2);
  expect(await approved()).toEqual(["Approved Apples", "Approved Pears"]);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a press is refused on what just came, on what just slid under the finger, and on what lay under something that just went", async (_, as) => {
  const { k, page, ask, press, approved, refused } = await asks(as, "", "Apples");
  await rests(page);
  let over = await double_press_lasts(page);
  await ask("Apples", "Pears");
  await page.getByText("Pears").waitFor();
  await press(1);
  await refused();
  await over();

  await page.reload();
  await page.getByText("Pears").waitFor();
  await rests(page);
  over = await double_press_lasts(page);
  await ask("Limes", "Apples");
  await page.getByText("Limes").waitFor();
  await press(1);
  await refused();
  await over();

  await page.goto(k.url + "/m/" + k.mon + "/asks/under");
  await page.getByText("Cover").waitFor();
  await rests(page);
  over = await double_press_lasts(page);
  await press();
  await page.getByText("Cover").waitFor({ state: "detached" });
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await press();
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s two buttons that stood still take a press each at once, one after the other", async (_, as) => {
  const { k, page, press, approved } = await asks(as, "", "Stay plums", "Stay figs");
  await rests(page);
  const over = await double_press_lasts(page);
  await press();
  await press(1);
  await until("both approved", async () => (await approved()).length === 2);
  await over();
  expect((await approved()).sort()).toEqual(["Approved Stay figs", "Approved Stay plums"]);
  await k.kill();
});

test.concurrent("a press on what is no button is not the user's word", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/div", "Apples");
  await rests(page);
  await page.getByText("No button").click();
  await page.getByText("No button Only the user's own press runs ok").waitFor();
  expect(await approved()).toEqual([]);
  await k.kill();
});

test.concurrent.each(SCREENS.flatMap(([on, as]) => [["the one question on the page", "one"], ["words beside a button that stays", "same"], ["a button's own words", "words"], ["the words of a form's own button", "submit"], ["a link, the only words by the button", "link"], ["a field by the button", "field"], ["a picture by the button", "picture"], ["the title of a button", "title"], ["words with a clock among them", "clock"], ["what shows a button", "unseen"]].map(([what, of]) => [on, what, of, as] as const)))("on %s, a press as %s just changed is refused, and the reason leaves the button free to be pressed again", async (_, __, of, as) => {
  const { k, page, ask, press, approved, refused } = await asks(as, "/a/" + of, "5 euros");
  await rests(page);
  of === "clock" && await page.waitForFunction(CLOCK_RUNS);
  const over = await double_press_lasts(page);
  await ask("5000 euros");
  await page.waitForFunction(() => document.querySelector(".page")?.innerHTML.includes("5000 euros"));
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await press();
  await until("it is approved", async () => (await approved()).length === 1);
  expect(await approved()).toEqual(["Approved 5000 euros"]);
  await k.kill();
});

test.concurrent.each(SCREENS.flatMap(([on, as]) => ([[on, "at a press", "half", as], [on, "by itself", "goes", as]] as const)))("on %s a press is refused where a button lay under something that just went %s, the rest of it in sight", async (_, __, of, as) => {
  const { k, page, press, approved, refused } = await asks(as, "/a/" + of, "Apples");
  await rests(page);
  const over = await double_press_lasts(page);
  await (of === "half" ? press() : page.evaluate(() => window.dispatchEvent(new Event("draw"))));
  await page.locator("[data-cover]").waitFor({ state: "detached" });
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a press is refused on a label with no box of its own that just slid under the finger", async (_, as) => {
  const { k, page, ask, approved, refused } = await asks(as, "/a/contents", "Apples", "Pears");
  await rests(page);
  const over = await double_press_lasts(page);
  const { x, y } = await page.getByText("Apples").boundingBox() ?? { x: 0, y: 0 };
  await ask("Pears");
  await page.getByText("Apples").waitFor({ state: "detached" });
  await (as.hasTouch === true ? page.touchscreen.tap(x + 8, y + 8) : page.mouse.click(x + 8, y + 8));
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});

test.concurrent.each([["", "same"], [", with Saving in between", "saving"]])("one question after the other, each gone as it is approved%s, does not make a change by itself pass for a clock's", async (_, of) => {
  const { k, page, ask, press, approved, refused } = await asks(SCREENS[1][1], "/a/" + of, "1 euro", "2 euros", "3 euros", "4 euros", "5 euros");
  await rests(page);
  for (const next of ["2 euros", "3 euros", "4 euros", "5 euros"]) {
    await press();
    await page.getByText(next).waitFor();
    await rests(page);
  }
  const over = await double_press_lasts(page);
  await ask("5000 euros");
  await page.getByText("5000 euros").waitFor();
  await press();
  await refused();
  await over();
  expect(await approved()).toHaveLength(4);
  await k.kill();
});

const ENTER = async (page: Page) => {
  await page.getByLabel("Field").press("a");
  await page.getByLabel("Field").press("Enter");
};

test.concurrent.each(SCREENS.flatMap(([on, as]) => ([
  ["a button beside a clock, with one in its own words", "clock", async (page) => {
    await page.waitForFunction(CLOCK_RUNS);
    await page.getByRole("button", { name: "Approve" }).click();
  }],
  ["a button that counts what was just ticked", "ticks", async (page) => {
    await page.getByRole("checkbox").click();
    await page.getByRole("button", { name: "Approve 1" }).click();
  }],
  ["Enter by a count of the letters just typed", "letters", ENTER],
  ["Enter in a form whose button is out of sight", "below", ENTER],
  ["Enter in a form whose button is hidden", "hidden", ENTER],
  ["a label with no box of its own", "contents", (page) => page.getByText("Apples").click()],
  ["a button in a shadow root", "shadow", (page) => page.getByRole("button", { name: "Approve" }).click()],
] as Array<[string, string, ((page: Page) => Promise<void>) | null]>).map(([what, of, how]) => [on, what, of, how, as] as const)))("on %s, %s takes the user's press at once", async (_, __, of, how, as) => {
  const { k, page, press, approved } = await asks(as, "/a/" + of, "Apples");
  await rests(page);
  await (how === null ? press() : how(page));
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent("a button drawn anew as a finger comes down on it takes the user's press at once", async () => {
  const { k, page, press, approved } = await asks(SCREENS[0][1], "/a/anew", "Apples");
  await rests(page);
  await press();
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent("a button shown as its row is hovered takes the user's press once it has stood there", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/a/hover", "Apples");
  await page.getByText("Apples").hover();
  await page.getByRole("button", { name: "Approve" }).waitFor();
  await Bun.sleep(1500);
  await page.getByRole("button", { name: "Approve" }).click();
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent("a second press at once is refused when its call has another input, and later runs though the first call still does", async () => {
  const { k, page, press, approved, refused } = await asks(SCREENS[1][1], "/a/next");
  await rests(page);
  const over = await double_press_lasts(page);
  await press();
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await page.reload();
  await rests(page);
  await press();
  await rests(page);
  await press();
  await until("both approved", async () => (await approved()).length === 2);
  await k.kill();
});

test.concurrent("a call named by what only reads as its name is refused by the same rule", async () => {
  const { k, page, ask, press, approved, refused } = await asks(SCREENS[1][1], "/a/object", "Apples");
  await rests(page);
  const over = await double_press_lasts(page);
  await ask("Pears");
  await page.getByText("Pears").waitFor();
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});
