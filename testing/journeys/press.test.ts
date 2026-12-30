import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright-core";
import { example } from "../addons.ts";
import { double_press_lasts, held_moment_goes_on, rests, takes_press } from "../press.ts";
import { chat, down, fake, Monland, tag, until } from "../rig.ts";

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
const AWAY = "You were writing somewhere else, so nothing was done. Click or tap the question first, or press Tab.";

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

const PAGE = `import { useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
class Shadowed extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: "open" }).innerHTML = "<input aria-label='Inside'><button>Approve</button>";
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
  const later = useRef(false);
  const [one] = all;
  const ok = () => approve(one);
  const form = (its) => <form onSubmit={(ev) => { ev.preventDefault(); ok(); }}>{one} <input aria-label="Field" onChange={() => setN(1)} /><p style={{ height: 40 * n }} />{its}</form>;
  switch (of) {
    case "one": return <div key={one}><p>{one}</p><div><button onClick={ok}>Approve</button></div></div>;
    case "ticks": return <label data-press={one}><input type="checkbox" style={{ width: 40, height: 40 }} onChange={ok} /> {one}</label>;
    case "named": return <div><p>{one}</p><button data-press={one} onClick={ok}>Approve</button></div>;
    case "named-around": return <div data-press="order"><button key={one} onClick={ok}>Approve {one}</button></div>;
    case "clock": return <p><button onClick={ok}>Approve {n}</button> {one}, asked {n} s ago</p>;
    case "named-anew": return <button key={one + n} data-press={one} onClick={ok}>Approve {one}, {n} s left</button>;
    case "steps": return n === 0 ? <button onClick={() => setN(1)}>Delete</button> : <button onClick={ok}>Really delete</button>;
    case "icons": return <div>{one} <button onClick={() => setN(n + 1)}>{n === 0 ? <i>o</i> : <b>x</b>}</button> <button onClick={ok}>Approve</button></div>;
    case "busy": return <button onClick={() => { later.current ? later.current = false : (ok(), later.current = true); }}>Approve {one}</button>;
    case "saves": return <div><button disabled={n > 0} className="disabled:pointer-events-none" style={{ height: 40 }} onClick={() => setN(1)}>Save</button><p><button onClick={ok}>Approve</button> {one}</p></div>;
    case "closes": return <div><div style={{ height: 300 }}>{n === 0 ? <button onClick={() => setN(1)}>Close</button> : null}</div><button onClick={ok}>Approve</button> {one}</div>;
    case "reached": return form(<button className={n === 0 ? "pointer-events-none" : ""}>Approve</button>);
    case "edge": return <div><p>{one}</p><button style={{ display: "block", height: 40, width: 200, marginTop: 2 * n }} onPointerDown={() => setN(1)} onClick={ok}>Approve</button><p>Asked by Ann</p></div>;
    case "long": return <div style={{ height: 3000, paddingTop: 300 }}><button onClick={ok}>Approve</button> {one}</div>;
    case "below": return form(<>{GONE}<button>Approve</button></>);
    case "hidden": return form(<button style={{ display: "none" }}>Approve</button>);
    case "contents": return all.map((x) => <label key={x} style={{ display: "contents" }}><input type="checkbox" onChange={() => approve(x)} /><b style={{ display: "block", height: 60 }}>{x}</b></label>);
    case "shadow": return <div onClick={ok}>{one} <x-shadowed /></div>;
    case "hover": return <div className="group" style={{ height: 60 }}>{one} <button className="hidden group-hover:block" onClick={ok}>Approve</button></div>;
    case "anew": return <div>{one} <button key={n} onClick={ok}>Approve</button></div>;
    case "anew-held": return <div onPointerDown={() => setN(n + 1)}>{one} <button key={n} data-press="ok" onClick={ok}>Approve</button></div>;
    case "unseen": return <div data-one={one}><button style={{ visibility: one === "5000 euros" ? "visible" : "hidden" }} onClick={ok}>Approve</button></div>;
    case "goes": return <div style={{ position: "relative", height: 40 }}>{one}<button style={{ position: "absolute", inset: 0 }} onClick={ok}>Approve</button>{n === 0 ? <div style={{ position: "absolute", inset: "0 55% 0 0", zIndex: 1, background: "gray" }} data-cover /> : null}</div>;
    case "half": return <div style={{ position: "relative", height: 40 }}>{one}<button style={{ position: "absolute", inset: 0 }} onClick={ok}>Approve</button>{n === 0 ? <div style={{ position: "absolute", inset: "0 60% 0 10%", zIndex: 1, background: "gray" }} data-cover onClick={() => setN(1)} /> : null}</div>;
    case "marks": return <ul>{["Apples", "Pears"].map((x) => <li key={x} style={{ height: 48 }}>{all.includes(x) ? <button style={{ height: 40 }} onClick={() => approve(x)}>Approve</button> : <b>Approved</b>} {x}</li>)}</ul>;
    case "focus": return <ul>{all.map((x, i) => <li key={x}><button ref={(el) => { i === 0 && el?.focus(); }} onClick={() => approve(x)}>Approve</button> {x}</li>)}</ul>;
    case "chip": return <div style={{ position: "relative", width: 300, height: 80 }}><button style={{ width: 300, height: 80 }} onClick={ok}>Approve</button>{n === 0 ? <button style={{ position: "absolute", left: 50, top: 10, width: 60, height: 60 }} onClick={() => setN(1)}>Dismiss</button> : null}{one}</div>;
    case "plus": return <button key={n} data-press="more" ref={(el) => el?.focus()} onClick={() => { setN(n + 1); ok(); }}>More {one}</button>;
    case "field":
    case "field-late": return <div>{one} <input aria-label="Field" onKeyDown={(ev) => ev.key === "Enter" && (of === "field" ? later.current.focus() : setTimeout(() => later.current.focus()))} /><button ref={later} onClick={ok}>Approve</button></div>;
    case "keys": return <div onKeyDown={(ev) => { ev.key === "ArrowDown" && ev.currentTarget.querySelector("button").focus(); }}>
      <input aria-label="Field" /> {["One", "Two"].map((x) => <button key={x} data-press="same" onClick={() => approve(x)}>{x}</button>)}
      <div style={{ display: n === 0 ? "none" : "block" }}><button onClick={() => approve("Shown")}>Shown</button></div>
      <input type="checkbox" aria-label="Tick" onChange={() => approve("Tick")} />
      <form onSubmit={(ev) => { ev.preventDefault(); approve("Form"); }}><input aria-label="First digit" onChange={(ev) => ev.target.nextSibling.focus()} /><input aria-label="Last digit" /><button>Send</button></form>
      <div onClick={() => approve("Shadow")}><x-shadowed /></div>
    </div>;
    case "bar": return <>{one}{Array.from({ length: 60 }, (_, x) => <p key={x} style={{ height: 40 }}>{x}</p>)}<div style={{ position: "sticky", bottom: 0 }}><button style={{ height: 48, width: "100%" }} onClick={ok}>Approve</button></div></>;
    case "next": return <><button onClick={() => { setN(n + 1); approve(["Slow", "Quick"][n]); }}>Approve</button></>;
    case "object": return <button data-press={one} onClick={() => void call(new String("ok"), { what: one }).catch(() => {})}>Approve {one}</button>;
  }
}
export function Panel({ monland }) {
  const [n, setN] = useState(0);
  const [asks, setAsks] = useState(false);
  useEffect(() => {
    const goes = () => setN((n) => n + 1);
    const opens = () => setAsks(true);
    window.addEventListener("draw", goes);
    window.addEventListener("dialog", opens);
    return () => {
      window.removeEventListener("draw", goes);
      window.removeEventListener("dialog", opens);
    };
  }, []);
  const agree = (ev) => { ev.preventDefault(); void monland.call("ok", { what: ev.target[0].value }).catch(() => {}); };
  return <>
    <p>Pay 5000 euros?</p>
    <Dialog.Root open={asks}><Dialog.Portal><Dialog.Popup className="fixed top-60 left-60 z-50 bg-background p-4"><button onClick={() => void monland.call("ok", { what: "the dialog" }).catch(() => {})}>The only button</button></Dialog.Popup></Dialog.Portal></Dialog.Root>
    {n % 2 === 0 ? <form onSubmit={agree}><input aria-label="Note" autoFocus={n > 0} /><button accessKey="y">Agree</button></form> : null}
    <button accessKey="b" onMouseDown={(ev) => ev.preventDefault()}>Bold</button>
    <form onSubmit={agree}><input aria-label="Code" onChange={(ev) => ev.target.nextSibling.focus()} /><input aria-label="Rest of it" /><button>Send it</button></form>
  </>;
}
export function Page({ monland, state, path }) {
  const [n, setN] = useState(0);
  const [open, setOpen] = useState(true);
  const approve = (what) => void monland.call("ok", { what }).catch(() => {});
  const key = path === "/by-place" ? (x, i) => i : (x) => x;
  const list = <ul>{(state ?? []).map((x, i) => <li key={key(x, i)} style={{ height: 60 }}><button style={{ height: 40 }} onClick={() => approve(x)}>Approve</button> {x}</li>)}</ul>;
  if (path === "/under") return <>{list}{open ? <div style={{ position: "fixed", inset: 0, zIndex: 9 }} onClick={() => setOpen(false)}>Cover</div> : null}</>;
  if (path.startsWith("/a/")) return <Shape of={path.slice(3)} all={state ?? []} approve={approve} call={monland.call} />;
  if (path === "/div") return <div onClick={() => monland.call("ok", { what: "Apples" }).catch((e) => setN(e.message))}>No button {n}</div>;
  return <>{list}<p>Drawn</p></>;
}`;

type Asks = { k: Monland; page: Page; ask: (...left: string[]) => Promise<void>; press: (n?: number) => Promise<void>; approved: () => Promise<string[]>; refused: (why?: string) => Promise<void> };

async function asks(as: BrowserContextOptions, path: string, ...left: string[]): Promise<Asks> {
  const k = await Monland.up();
  const input = { type: "object" };
  const app = { experimental: true, file: "app.tsx", places: ["page", "panel"], address: "asks", calls: [{ name: "ask", info: "Asks.", input }, { name: "ok", info: "Approves.", input, press: true }] };
  expect(await k.api("POST", "/api/addons", { url: example("asks", (m) => Object.assign(m, { tools: [], settings: [], app }), { "main.ts": MAIN, "app.tsx": PAGE }) })).toMatchObject({ status: 200 });
  const ask = async (...now: string[]) => expect(await k.api("POST", "/api/addons/asks/call", { mon: k.mon, name: "ask", input: { left: now } })).toMatchObject({ status: 200 });
  await ask(...left);
  const ctx = await k.context(browser, as);
  await ctx.addCookies([{ name: "monland", value: k.cookie.slice("monland=".length), url: k.url }]);
  await ctx.addInitScript(() => ["monland.intro", "monland.welcomed"].forEach((x) => localStorage.setItem(x, "1")));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(k.url + "/m/" + k.mon + "/asks" + path);
  const button = page.locator("[data-addon=asks]").locator("button, [type=submit]").first();
  await page.waitForFunction((first) => document.querySelector("[data-addon=asks]")?.innerHTML.includes(first), path === "/div" ? "No button" : left[0] ?? "<button");
  const at = await button.count() === 0 ? null : await button.boundingBox();
  const press = async (n = 0) => {
    const { x, y } = { x: (at?.x ?? 0) + 0.15 * (at?.width ?? 0), y: (at?.y ?? 0) + 8 + 60 * n };
    await (as.hasTouch === true ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  };
  const approved = async () => (await chat(k)).flatMap((m) => (m.kind === "user" ? [m.text] : []));
  return { k, page, ask, press, approved, refused: (why = EARLY) => page.getByText(why).waitFor() };
}

test.concurrent.each(SCREENS.flatMap(([on, as]) => [["a list", ""], ["a list whose buttons stay as its lines change", "/by-place"]].map(([what, path]) => [on, what, path, as] as const)))("on %s, of %s, two quick presses on one spot approve the first alone, and the user reads why; a press after that approves the next", async (_, __, path, as) => {
  const { k, page, press, approved, refused } = await asks(as, path, "Apples", "Pears");
  await rests(page);
  const over = await double_press_lasts(page);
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

test.concurrent.each(SCREENS)("on %s the next button of a list takes a press at once, though the one just pressed has gone from beside it", async (_, as) => {
  const { k, page, approved } = await asks(as, "/a/marks", "Apples", "Pears");
  await rests(page);
  const { x, y } = await page.getByRole("button", { name: "Approve" }).last().boundingBox() ?? { x: 0, y: 0 };
  const over = await double_press_lasts(page);
  const press = (at: number) => (as.hasTouch === true ? page.touchscreen.tap(x + 20, at) : page.mouse.click(x + 20, at));
  await press(y + 20 - 48);
  await page.getByText("Approved").waitFor();
  await press(y + 20);
  await until("both approved", async () => (await approved()).length === 2);
  await over();
  await k.kill();
});

test.concurrent("a second Enter at once is refused where the addon moved the focus to the next button", async () => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "/a/focus", "Apples", "Pears");
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.press("Enter");
  await page.getByText("Apples").waitFor({ state: "detached" });
  await page.keyboard.press("Enter");
  await refused();
  await over();
  expect(await approved()).toEqual(["Approved Apples"]);
  await page.keyboard.press("Enter");
  await until("the next is approved", async () => (await approved()).length === 2);
  await k.kill();
});

test.concurrent.each([["as it goes down", "field"], ["just after, at a second one", "field-late"]])("Enter in a field that moves the focus to a button %s doesn't press that", async (_, of) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "/a/" + of, "Apples");
  await rests(page);
  await page.getByLabel("Field").focus();
  const over = await double_press_lasts(page);
  await page.keyboard.press("Enter");
  if (of === "field-late") {
    await page.waitForFunction(() => document.activeElement?.textContent === "Approve");
    await page.keyboard.press("Enter");
  }
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await page.keyboard.press("Enter");
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

const KEYS = {
  field: (page: Page) => page.getByLabel("Field", { exact: true }),
  button: (page: Page, name: string) => page.getByRole("button", { name, exact: true }),
  inside: (page: Page, what: string) => page.locator("x-shadowed").locator(what),
  // the window left and come back to, as Chrome tells it: in one frame
  back: (what: Locator) => what.evaluate((el: HTMLElement) => {
    el.blur();
    window.dispatchEvent(new Event("focus"));
    el.focus();
  }),
  // past the frame in which a key's own move of the focus counts as the user's
  frames: (page: Page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => setTimeout(() => requestAnimationFrame(() => setTimeout(ok)))))),
};

// the focus moved by a script, as an addon's own code does
test.concurrent.each<[string, (page: Page) => Promise<void>, (page: Page) => Promise<void>, string]>([
  ["Enter, after letters in a field", (page) => KEYS.field(page).focus(), async (page) => {
    await page.keyboard.type("two");
    await KEYS.button(page, "One").focus();
    await page.keyboard.press("Enter");
  }, "One"],
  ["Space, after letters in a field", (page) => KEYS.field(page).focus(), async (page) => {
    await page.keyboard.type("two");
    await KEYS.button(page, "One").focus();
    await page.keyboard.press("Space");
  }, "One"],
  ["Enter on a button that was hidden", (page) => KEYS.field(page).focus(), async (page) => {
    await page.keyboard.type("two");
    await page.evaluate(() => window.dispatchEvent(new Event("draw")));
    await KEYS.button(page, "Shown").focus();
    await page.keyboard.press("Enter");
  }, "Shown"],
  ["Space that goes down before the last letter is up", (page) => KEYS.field(page).focus(), async (page) => {
    await page.keyboard.down("o");
    await KEYS.button(page, "One").focus();
    await page.keyboard.down("Space");
    await page.keyboard.up("o");
    await page.evaluate(() => new Promise((ok) => setTimeout(ok)));
    await page.keyboard.up("Space");
  }, "One"],
  ["Enter just after an arrow in a field", (page) => KEYS.field(page).focus(), async (page) => {
    await page.keyboard.press("ArrowLeft");
    await KEYS.frames(page);
    await KEYS.button(page, "One").focus();
    await page.keyboard.press("Enter");
  }, "One"],
  ["Enter as the window comes back", (page) => KEYS.field(page).focus(), async (page) => {
    await KEYS.button(page, "One").focus();
    await KEYS.back(KEYS.button(page, "One"));
    await page.keyboard.press("Enter");
  }, "One"],
  ["Space after a letter on a tick box", (page) => KEYS.field(page).focus(), async (page) => {
    await page.getByLabel("Tick").focus();
    await page.keyboard.type("o");
    await page.keyboard.press("Space");
  }, "Tick"],
  ["Enter at the end of a word that went on into another form", (page) => KEYS.field(page).focus(), async (page) => {
    await page.keyboard.type("tw");
    await KEYS.frames(page);
    await page.getByLabel("Last digit").focus();
    await page.keyboard.type("o");
    await page.keyboard.press("Enter");
  }, "Form"],
  ["Enter on another button of the same name", (page) => KEYS.button(page, "One").focus(), async (page) => {
    await KEYS.button(page, "Two").focus();
    await page.keyboard.press("Enter");
  }, "Two"],
  ["Enter in one shadow root", (page) => KEYS.inside(page, "input").focus(), async (page) => {
    await page.keyboard.type("two");
    await KEYS.inside(page, "button").focus();
    await page.keyboard.press("Enter");
  }, "Shadow"],
  ["Enter on a button that had the focus before", (page) => KEYS.button(page, "One").focus(), async (page) => {
    await KEYS.button(page, "One").blur();
    await KEYS.button(page, "One").focus();
    await page.keyboard.press("Enter");
  }, "One"],
])("%s doesn't press where the addon just moved the focus, and does once it has been there", async (_, starts, goes, what) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "/a/keys");
  await starts(page);
  await rests(page);
  const over = await double_press_lasts(page);
  await goes(page);
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await page.keyboard.press(what === "Tick" ? "Space" : "Enter");
  await until("it is approved", async () => (await approved()).length > 0);
  expect(await approved()).toEqual(["Approved " + what]);
  await k.kill();
});

test.concurrent.each<[string, (page: Page) => Promise<void>, string]>([
  ["the addon moves the focus as an arrow goes down", async (page) => {
    await KEYS.field(page).focus();
    await page.keyboard.press("ArrowDown");
  }, "One"],
  ["the addon moves the focus on as the user types a code", async (page) => {
    await page.getByLabel("First digit").focus();
    await page.keyboard.type("12");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("[aria-label='Last digit']")?.value === "2");
  }, "Form"],
  ["the user types in a field that just took the focus", async (page) => {
    await page.getByLabel("Last digit").focus();
    await page.keyboard.type("2");
  }, "Form"],
  ["the user types in a field that an Enter led to", async (page) => {
    await KEYS.field(page).focus();
    await page.keyboard.type("two");
    await page.keyboard.press("Enter");
    await KEYS.frames(page);
    await page.getByLabel("Last digit").focus();
    await page.keyboard.type("2");
  }, "Form"],
  ["the window comes back with the focus", async (page) => {
    await KEYS.field(page).focus();
    await page.keyboard.press("Tab");
    await KEYS.back(KEYS.button(page, "One"));
  }, "One"],
  ["Tab goes on within a shadow root", async (page) => {
    await KEYS.inside(page, "input").focus();
    await page.keyboard.press("Tab");
  }, "Shadow"],
])("Enter at once presses where %s", async (_, goes, what) => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/a/keys");
  await rests(page);
  const over = await double_press_lasts(page);
  await goes(page);
  await page.keyboard.press("Enter");
  await until("it is approved", async () => (await approved()).length === 1);
  expect(await approved()).toEqual(["Approved " + what]);
  await over();
  await k.kill();
});

test.concurrent.each([
  ["Enter", "a button", ["One"]],
  ["Space", "a button", ["One"]],
  ["Enter", "a field", ["Last digit"]],
  ["Enter", "a button, then a field", ["One", "Last digit"]],
])("%s from a user who types on doesn't press where the addon moved the focus, to %s, however long ago", async (key, _, to) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "/a/keys");
  await KEYS.field(page).focus();
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.type("two");
  for (const name of to) {
    await KEYS.frames(page);
    await (name === "One" ? KEYS.button(page, name) : page.getByLabel(name)).focus();
    for (const letter of "goon") {
      await held_moment_goes_on(page, 250);
      await page.keyboard.type(letter);
    }
  }
  await page.keyboard.press(key);
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});

test.concurrent.each([["the field", 0], ["the button", 0], ["the field", 900], ["the button", 900]])("Enter from a user who writes the next chat message doesn't answer a question that took the focus to %s, %s ms after the last letter", async (to, ms) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.locator("textarea").focus();
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await KEYS.frames(page);
  // as on a phone once a message is sent
  await page.locator("textarea").blur();
  await (to === "the field" ? page.getByLabel("Note") : KEYS.button(page, "Agree")).focus();
  for (const letter of "goon") {
    await held_moment_goes_on(page, 250);
    await page.keyboard.type(letter);
  }
  await held_moment_goes_on(page, ms);
  await page.keyboard.press("Enter");
  await refused(AWAY);
  await over();
  expect(await approved()).toEqual(["one"]);
  await k.kill();
});

const draw = async (page: Page) => {
  await page.evaluate(() => window.dispatchEvent(new Event("draw")));
  await KEYS.frames(page);
};

test.concurrent.each<[string, string, (page: Page) => Promise<void>, (page: Page) => Promise<void>]>([
  ["whose letters move the focus on inside it", "Code", async () => {}, async () => {}],
  ["drawn again after the last letter", "Note", async () => {}, async (page) => {
    await draw(page);
    await draw(page);
  }],
  ["to which the window comes back", "Note", async () => {}, (page) => KEYS.back(page.getByLabel("Note"))],
  ["in which they pressed Ctrl+Tab", "Note", async () => {}, (page) => page.keyboard.press("Control+Tab")],
  ["in which a script pressed Tab", "Note", async () => {}, (page) => page.getByLabel("Note").dispatchEvent("keydown", { key: "Tab" })],
  ["of an addon with a button they pressed from the chat", "Note", (page) => KEYS.button(page, "Bold").click(), async () => {}],
])("Enter from a user who writes the next chat message doesn't answer a question %s", async (_, to, before, after) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.locator("textarea").focus();
  await before(page);
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await KEYS.frames(page);
  await page.getByLabel(to).focus();
  await page.keyboard.type("goon");
  await after(page);
  await held_moment_goes_on(page, 900);
  await page.keyboard.press("Enter");
  await refused(AWAY);
  await over();
  expect(await approved()).toEqual(["one"]);
  await k.kill();
});

// as Chrome tells what a phone's keyboard, an input method and dictation write
const WRITES: Record<string, (page: Page, text: string) => Promise<void>> = {
  "a phone's keyboard": async (page, text) => {
    const chrome = await page.context().newCDPSession(page);
    for (const letter of text) {
      await chrome.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Unidentified", windowsVirtualKeyCode: 229 });
      await chrome.send("Input.insertText", { text: letter });
      await chrome.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Unidentified", windowsVirtualKeyCode: 229 });
    }
  },
  "an input method, its words picked with Tab and Enter": async (page, text) => {
    const chrome = await page.context().newCDPSession(page);
    await chrome.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await chrome.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", windowsVirtualKeyCode: 229 });
    await chrome.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", windowsVirtualKeyCode: 9 });
    await chrome.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", windowsVirtualKeyCode: 229 });
    await chrome.send("Input.insertText", { text });
    await chrome.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", windowsVirtualKeyCode: 13 });
  },
  "dictation, its line break too": async (page, text) => {
    await page.keyboard.insertText(text);
    await page.keyboard.insertText("\n");
  },
  "keys, a finger sliding over the question": async (page, text) => {
    const chrome = await page.context().newCDPSession(page);
    const { x, y } = await page.getByText("Pay 5000 euros?").boundingBox() ?? { x: 0, y: 0 };
    await page.keyboard.type(text);
    await chrome.send("Input.synthesizeScrollGesture", { x: x + 20, y: y + 5, yDistance: -80, gestureSourceType: "touch" });
  },
  "keys, with a press on a button by the chat's field": async (page, text) => {
    await page.keyboard.type(text);
    await page.getByRole("button", { name: "Attach files" }).click();
  },
};

test.concurrent.each(Object.entries(WRITES))("Enter from a user who writes the next chat message by %s doesn't answer a question that took the focus", async (_, write) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.locator("textarea").click();
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.type("one");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await until("it is sent", async () => (await approved()).length === 1);
  await page.getByLabel("Note").focus();
  await held_moment_goes_on(page, 900);
  await write(page, "goon");
  await held_moment_goes_on(page, 900);
  await page.keyboard.press("Enter");
  await refused(AWAY);
  await over();
  expect(await approved()).toEqual(["one"]);
  await k.kill();
});

// its field picks from a list with Tab once something is typed
const THEIRS = `class Shadowed extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: "open" }).innerHTML = "<input aria-label='Theirs'>";
    this.shadowRoot.firstChild.addEventListener("keydown", (ev) => { ev.key === "Tab" && ev.target.value !== "" && ev.preventDefault(); });
  }
}
customElements.get("x-theirs") ?? customElements.define("x-theirs", Shadowed);
export const Panel = () => <x-theirs />;`;

async function theirs(k: Monland): Promise<void> {
  expect(await k.api("POST", "/api/addons", { url: example("theirs", (m) => Object.assign(m, { tools: [], settings: [], app: { experimental: true, file: "app.tsx", places: ["panel"], calls: [] } }), { "app.tsx": THEIRS }) })).toMatchObject({ status: 200 });
}

async function tabs_to(page: Page, what: Locator): Promise<void> {
  for (let n = 0; n < 60 && !await what.evaluate((el) => el.matches(":focus")); n++) {
    await page.keyboard.press("Tab");
  }
}

test.concurrent.each<[string, (page: Page) => Promise<void>]>([
  ["wrote on in the chat after Tab picked a command", async (page) => {
    await page.locator("textarea").click();
    await page.keyboard.type("/dep");
    await page.getByRole("option").first().waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.type("it now");
  }],
  ["picked a command with Tab in the chat", async (page) => {
    await page.locator("textarea").click();
    await page.keyboard.type("/dep");
    await page.getByRole("option").first().waitFor();
    await page.keyboard.press("Tab");
  }],
  ["wrote on in the chat after a press in the addon", async (page) => {
    await page.locator("textarea").click();
    await KEYS.button(page, "Bold").click();
    await page.keyboard.type("it now");
  }],
  ["was in the chat as they pressed a button of the addon", async (page) => {
    await page.locator("textarea").click();
    await KEYS.button(page, "Bold").click();
  }],
  ["wrote in the chat once Monland put them back there from the addon", async (page) => {
    await page.getByText("Pay 5000 euros?").click();
    await page.locator("textarea").focus();
    await page.keyboard.type("it now");
  }],
  ["wrote in another addon, whose field had the focus from the start", async (page) => {
    await page.getByLabel("Theirs").focus();
    await page.keyboard.type("it now");
  }],
  ["wrote in another addon after a press in this one", async (page) => {
    await page.getByLabel("Theirs").click();
    await KEYS.button(page, "Bold").click();
    await page.keyboard.type("it now");
  }],
  ["wrote in another addon, which they went to by Tab", async (page) => {
    await page.locator("textarea").click();
    await tabs_to(page, page.getByLabel("Theirs"));
    await page.keyboard.type("it now");
  }],
  ["picked from a list with Tab in another addon", async (page) => {
    await page.getByLabel("Theirs").click();
    await page.keyboard.type("it");
    await page.keyboard.press("Tab");
  }],
])("Enter from a user who %s doesn't answer a question that takes the focus once that field has lost it", async (_, writes) => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "", "Apples");
  await k.device("box", {}, { deploy: "Check a deploy." });
  await theirs(k);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.getByLabel("Theirs").waitFor();
  await writes(page);
  await KEYS.frames(page);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.getByLabel("Note").focus();
  await page.keyboard.type("goon");
  await rests(page);
  await page.keyboard.press("Enter");
  await refused(AWAY);
  expect(await approved()).toEqual([]);
  await k.kill();
});

// some screen readers click with no pointer and no key, as an access key does
async function read_click(page: Page, key: string): Promise<void> {
  const chrome = await page.context().newCDPSession(page);
  await chrome.send("Input.dispatchKeyEvent", { type: "char", modifiers: 1, text: key, unmodifiedText: key });
}

test.concurrent.each<[string, string, (page: Page) => Promise<void>, "Enter" | null, string]>([
  ["a click on an empty part of its addon, which then moves the focus", "Note", async (page) => {
    await page.getByText("Pay 5000 euros?").click();
    await KEYS.button(page, "Agree").focus();
  }, "Enter", "two"],
  ["a click in its addon that leaves the focus where it is", "Note", (page) => KEYS.button(page, "Bold").click(), "Enter", "two"],
  ["Tab and back", "Note", async (page) => {
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
  }, "Enter", "two"],
  ["a screen reader's click on it", "Note", (page) => read_click(page, "y"), null, "two"],
  ["a screen reader's click in its addon", "Note", async (page) => {
    await read_click(page, "b");
    await page.getByLabel("Note").focus();
  }, "Enter", "two"],
  ["Tab to it from a field of Monland's own", "Note", async (page) => {
    await page.getByRole("link", { name: "Example", exact: true }).evaluate((el) => { el.tabIndex = -1; });
    // (a tap opens the whole form there, with fields and buttons of its own)
    await page.getByPlaceholder("Add a task").click();
    await page.getByLabel("Details").waitFor();
    await until("the focus in the question", async () => {
      await page.keyboard.press("Tab");
      return await page.evaluate(() => document.activeElement?.closest("[data-addon=asks]") != null);
    });
  }, "Enter", "two"],
  ["Tab in a dialog, on its only button", "dialog", (page) => page.keyboard.press("Tab"), "Enter", "the dialog"],
])("a question that took the focus from the chat is answered after %s", async (_, to, goes, key, what) => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.locator("textarea").click();
  if (to === "dialog") {
    await page.evaluate(() => window.dispatchEvent(new Event("dialog")));
    await page.waitForFunction(() => document.activeElement?.textContent === "The only button");
  } else {
    await page.getByLabel(to).focus();
    await page.keyboard.type("two");
  }
  await rests(page);
  await goes(page);
  await rests(page);
  key === null || await page.keyboard.press(key);
  await until("it is approved", async () => (await approved()).length > 0);
  expect(await approved()).toEqual(["Approved " + what]);
  await k.kill();
});

test.concurrent("a button that leaves the focus in the chat takes a click", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await KEYS.button(page, "Agree").evaluate((el) => { el.addEventListener("mousedown", (ev) => ev.preventDefault()); });
  await KEYS.button(page, "Agree").scrollIntoViewIfNeeded();
  await page.locator("textarea").click();
  await rests(page);
  await KEYS.button(page, "Agree").click();
  await until("it is approved", async () => (await approved()).length > 0);
  expect(await page.locator("textarea").evaluate((el) => el === document.activeElement)).toBe(true);
  await k.kill();
});

test.concurrent("Enter answers a question the user went to by Tab from another addon's field", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await theirs(k);
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.getByLabel("Theirs").click();
  await rests(page);
  await page.keyboard.press("Tab");
  await tabs_to(page, page.getByLabel("Note"));
  await page.keyboard.press("Enter");
  await until("it is approved", async () => (await approved()).length > 0);
  expect(await approved()).toEqual(["Approved "]);
  await k.kill();
});

test.concurrent.each<[string, (page: Page, link: Locator) => Promise<void>]>([
  ["a click", (_, link) => link.click()],
  ["Enter", async (page, link) => {
    await page.locator("textarea").click();
    for (let n = 0; n < 40 && !await link.evaluate((el) => el === document.activeElement); n++) {
      await page.keyboard.press("Shift+Tab");
    }
    await page.keyboard.press("Enter");
  }],
])("Enter answers a page that takes the focus as the user opens it by %s on a link in the chat", async (_, opens) => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  const t = tag();
  await fake.next(t, { what: "reply", text: "[Question](/m/" + k.mon + "/asks/a/focus)" });
  await page.locator("textarea").fill(t);
  await page.keyboard.press("Enter");
  await opens(page, page.getByRole("link", { name: "Question", exact: true }));
  await page.waitForFunction(() => document.activeElement?.textContent === "Approve");
  await takes_press(page.getByRole("button", { name: "Approve" }));
  await page.keyboard.press("Enter");
  await until("it is approved", async () => (await approved()).length > 1);
  expect(await approved()).toEqual([t, "Approved Apples"]);
  await k.kill();
});

test.concurrent("Enter answers a page the user has had open for a moment, also when it took long to look at what was there before", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await rests(page);
  const slow = await page.evaluateHandle(() => {
    const at = document.elementFromPoint.bind(document);
    const seen = { looks: 0, over: () => { document.elementFromPoint = at; } };
    document.elementFromPoint = (x, y) => {
      seen.looks += 1;
      const end = performance.now() + 40;
      while (performance.now() < end) { /* busy */ }
      return at(x, y);
    };
    return seen;
  });
  await draw(page);
  await until("a slow look", () => slow.evaluate(({ looks }) => looks >= 30));
  await slow.evaluate(({ over }) => over());
  await page.evaluate((to) => {
    history.pushState(null, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, "/m/" + k.mon + "/asks/a/focus");
  await page.waitForFunction(() => document.activeElement?.textContent === "Approve");
  await rests(page);
  await page.keyboard.press("Enter");
  await until("it is approved", async () => (await approved()).length > 0);
  expect(await approved()).toEqual(["Approved Apples"]);
  await k.kill();
});

test.concurrent("Enter sends a form that was gone while the last was kept, though the user pressed a key meanwhile", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").click();
  await rests(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await draw(page);
  await page.keyboard.press("Shift");
  await draw(page);
  await rests(page);
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  const note = page.locator("[data-slot=toast-title]");
  await until("both are there, or a note why not", async () => (await approved()).length === 2 || await note.count() > 0);
  expect([await approved(), await note.allInnerTexts()]).toEqual([["Approved one", "Approved two"], []]);
  await k.kill();
});

test.concurrent("Enter at once answers a question that took the focus from the chat, once the user clicked its field", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Apples");
  await page.goto(k.url + "/m/" + k.mon);
  await page.getByLabel("Note").waitFor();
  await page.locator("textarea").click();
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.getByLabel("Note").focus();
  await page.getByLabel("Note").click();
  await page.keyboard.press("Enter");
  await until("both are there", async () => (await approved()).length === 2);
  expect(await approved()).toEqual(["one", "Approved "]);
  await over();
  await k.kill();
});

test.concurrent("a second Space at once doesn't press where the addon moved the focus, on a page still busy with the first", async () => {
  const { k, page, approved, refused } = await asks(SCREENS[1][1], "/a/keys");
  await KEYS.button(page, "One").focus();
  await KEYS.button(page, "One").evaluate((el) => el.addEventListener("click", () => {
    (el.nextElementSibling as HTMLElement).focus();
    const until = performance.now() + 250;
    while (performance.now() < until);
  }));
  await rests(page);
  const cdp = await page.context().newCDPSession(page);
  const space = (type: "keyDown" | "keyUp") => cdp.send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32, ...(type === "keyDown" ? { text: " " } : {}) });
  await Promise.all([space("keyDown"), space("keyUp"), space("keyDown")]);
  await KEYS.frames(page);
  await space("keyUp");
  await refused();
  expect(await approved()).toEqual(["Approved One"]);
  await k.kill();
});

test.concurrent("Enter at once presses a button that has the focus as what covered half of it goes", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/a/goes", "Apples");
  await page.getByRole("button", { name: "Approve" }).focus();
  await rests(page);
  const over = await double_press_lasts(page);
  await page.evaluate(() => window.dispatchEvent(new Event("draw")));
  await page.locator("[data-cover]").waitFor({ state: "detached" });
  await page.keyboard.press("Enter");
  await until("it is approved", async () => (await approved()).length === 1);
  await over();
  await k.kill();
});

test.concurrent("quick Enters on a button each of them draws anew under the same name all run", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/a/plus", "Stay plums");
  await rests(page);
  const over = await double_press_lasts(page);
  for (let n = 1; n <= 3; n++) {
    await page.keyboard.press("Enter");
    await until("approved " + n, async () => (await approved()).length === n);
  }
  await over();
  await k.kill();
});

test.concurrent.each(["a key", "a click"])("a second Enter at once runs where the user went to the next button by %s", async (by) => {
  const { k, page, approved } = await asks(SCREENS[1][1], "", "Stay plums", "Stay figs");
  const buttons = page.getByRole("button", { name: "Approve" });
  await buttons.first().focus();
  await rests(page);
  const over = await double_press_lasts(page);
  await page.keyboard.press("Enter");
  await (by === "a key" ? page.keyboard.press("Tab") : buttons.last().click());
  await page.keyboard.press("Enter");
  const all = by === "a key" ? 2 : 3;
  await until("all approved", async () => (await approved()).length === all);
  await over();
  await k.kill();
});

test.concurrent.each(SCREENS.flatMap(([on, as]) => ([[on, "elsewhere on it", 100, as], [on, "a little beside it", 43, as]] as const)))("on %s the second half of a double press on a button that went with the first, %s, doesn't press what lay under it", async (_, __, to, as) => {
  const { k, page, approved, refused } = await asks(as, "/a/chip", "Apples");
  await rests(page);
  const { x, y } = await page.getByRole("button", { name: "Approve" }).boundingBox() ?? { x: 0, y: 0 };
  const hit = (left: number) => (as.hasTouch === true ? page.touchscreen.tap(x + left, y + 40) : page.mouse.click(x + left, y + 40));
  const over = await double_press_lasts(page);
  await hit(55);
  await page.getByText("Dismiss").waitFor({ state: "detached" });
  await hit(to);
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});

test.concurrent("a finger that has just scrolled the page from beside a button that stayed presses it at once", async () => {
  const { k, page, approved } = await asks(SCREENS[0][1], "/a/bar", "Apples");
  await rests(page);
  const { x, y } = await page.getByRole("button", { name: "Approve" }).boundingBox() ?? { x: 0, y: 0 };
  const cdp = await page.context().newCDPSession(page);
  const over = await double_press_lasts(page);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: x + 90, y: at }] });
  await finger("touchStart", y - 12);
  for (let n = 1; n <= 6; n++) {
    await finger("touchMove", y - 12 - 20 * n);
  }
  await until("it scrolled", () => page.evaluate(() => [...document.querySelectorAll("*")].some((el) => el.scrollTop > 50)));
  await Bun.sleep(100);
  await finger("touchMove", y - 133);
  await finger("touchEnd");
  await page.touchscreen.tap(x + 90, y + 5);
  await until("it is approved", async () => (await approved()).length === 1);
  await over();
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

test.concurrent.each(SCREENS.flatMap(([on, as]) => [["the one question on the page", "one"], ["what the addon says a button is for", "named"], ["the same, on a button drawn anew with it", "named-anew"], ["a button in a part with a name", "named-around"], ["what shows a button", "unseen"]].map(([what, of]) => [on, what, of, as] as const)))("on %s, a press as %s just changed is refused, and the reason leaves the button free to be pressed again", async (_, __, of, as) => {
  const { k, page, ask, press, approved, refused } = await asks(as, "/a/" + of, "5 euros");
  await rests(page);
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

test.concurrent.each(SCREENS)("on %s the second half of a double press does not run the step that took its button's place", async (_, as) => {
  const { k, page, press, approved, refused } = await asks(as, "/a/steps");
  await rests(page);
  const over = await double_press_lasts(page);
  await press();
  await page.getByText("Really delete").waitFor();
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});

const one_after = async (page: Page, first: string) => {
  await page.getByRole("button", { name: first }).click();
  await page.getByRole("button", { name: "Approve" }).click();
};

const ENTER = async (page: Page) => {
  await page.getByLabel("Field").press("a");
  await page.getByLabel("Field").press("Enter");
};

test.concurrent.each(SCREENS.flatMap(([on, as]) => ([
  ["a button beside a clock, with one in its own words", "clock", null],
  ["a button just drawn anew with other words, for what the addon says is the same", "named-anew", async (page) => {
    await page.evaluate(() => window.dispatchEvent(new Event("draw")));
    await page.getByRole("button", { name: "1 s left" }).click();
  }],
  ["a button by one whose icon was just swapped", "icons", async (page) => {
    await page.getByRole("button", { name: "o", exact: true }).click();
    await page.getByRole("button", { name: "Approve" }).click();
  }],
  ["a button below one that went out of reach as it was pressed", "saves", (page) => one_after(page, "Save")],
  ["a button far from one that just went", "closes", (page) => one_after(page, "Close")],
  ["Enter in a form whose button could just now be reached", "reached", ENTER],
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

test.concurrent.each(SCREENS)("on %s a user who goes on pressing after a refusal is heard", async (_, as) => {
  const { k, page, ask, press, approved, refused } = await asks(as, "/a/one", "5 euros");
  await rests(page);
  await ask("Stay euros");
  await page.getByText("Stay euros").waitFor();
  await press();
  await refused();
  for (let n = 0; n < 8; n++) {
    await press();
    await Bun.sleep(250);
  }
  expect((await approved()).length).toBeGreaterThan(0);
  await k.kill();
});

test.concurrent.each(["Enter", "Space"])("%s held down is one press, however long", async (key) => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/a/named", "Apples", "Pears", "Plums");
  await page.getByRole("button", { name: "Approve" }).focus();
  await rests(page);
  for (let n = 0; n < 15; n++) {
    await page.keyboard.down(key);
    await Bun.sleep(100);
  }
  await page.keyboard.up(key);
  await until("it is approved", async () => (await approved()).length > 0);
  await rests(page);
  expect(await approved()).toEqual(["Approved Apples"]);
  await page.keyboard.press(key);
  await until("the next is approved", async () => (await approved()).length === 2);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a tick box whose label says what it is for is refused as that just changed", async (_, as) => {
  const { k, page, ask, approved, refused } = await asks(as, "/a/ticks", "5 euros");
  await rests(page);
  const over = await double_press_lasts(page);
  await ask("5000 euros");
  await page.getByText("5000 euros").waitFor();
  await page.getByRole("checkbox").click();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await k.kill();
});

test.concurrent("a finger that comes down a little beside a button that sinks as it is pressed presses it", async () => {
  const { k, page, approved } = await asks(SCREENS[0][1], "/a/edge", "Apples");
  await rests(page);
  const at = await page.getByRole("button", { name: "Approve" }).boundingBox() ?? { x: 0, y: 0 };
  await page.touchscreen.tap(at.x + 80, at.y - 3);
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a button half of which just came in sight takes a press at once on its other half", async (_, as) => {
  const { k, page, approved } = await asks(as, "/a/goes", "Apples");
  await rests(page);
  const at = await page.getByRole("button", { name: "Approve" }).boundingBox() ?? { x: 0, y: 0, width: 0 };
  await page.evaluate(() => window.dispatchEvent(new Event("draw")));
  await page.locator("[data-cover]").waitFor({ state: "detached" });
  await (as.hasTouch === true ? page.touchscreen.tap(at.x + 0.9 * at.width, at.y + 20) : page.mouse.click(at.x + 0.9 * at.width, at.y + 20));
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent("a button scrolled into place takes the user's press once it has stood there", async () => {
  const { k, page, approved } = await asks(SCREENS[1][1], "/a/long", "Stay plums");
  for (let n = 1; n <= 5; n++) {
    await page.getByRole("button", { name: "Approve" }).evaluate((el, by) => {
      let at = el.parentElement;
      while (at !== null && at.scrollHeight - at.clientHeight < 200) {
        at = at.parentElement;
      }
      (at ?? document.documentElement).scrollTop += by;
    }, n % 2 === 1 ? 100 : -100);
    const { x, y } = await page.getByRole("button", { name: "Approve" }).boundingBox() ?? { x: 0, y: 0 };
    await rests(page);
    await page.mouse.click(x + 8, y + 8);
    await until("approved " + n, async () => (await approved()).length === n);
  }
  await k.kill();
});

test.concurrent("a third press at once still takes the call of the first, though the second made none", async () => {
  const { k, page, press, approved } = await asks(SCREENS[1][1], "/a/busy", "Stay plums");
  await rests(page);
  const over = await double_press_lasts(page);
  await press();
  await press();
  await press();
  await until("approved twice", async () => (await approved()).length === 2);
  await over();
  await k.kill();
});

test.concurrent.each(SCREENS)("on %s a button without a name just drawn anew is a new one", async (_, as) => {
  const { k, page, press, approved, refused } = await asks(as, "/a/anew", "Apples");
  await rests(page);
  const over = await double_press_lasts(page);
  await page.evaluate(() => new Promise((ok) => (window.dispatchEvent(new Event("draw")), requestAnimationFrame(ok))));
  await press();
  await refused();
  await over();
  expect(await approved()).toEqual([]);
  await press();
  await until("it is approved", async () => (await approved()).length === 1);
  await k.kill();
});

test.concurrent("a button drawn anew under its name as a finger comes down on it takes the user's press at once", async () => {
  const { k, page, press, approved } = await asks(SCREENS[0][1], "/a/anew-held", "Apples");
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
  await page.getByRole("button", { name: "Approve" }).waitFor();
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
