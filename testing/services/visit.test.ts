import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { get } from "../../lib/json.ts";
import { Browser, pages, running, tabs_in } from "../browsing.ts";
import { until } from "../rig.ts";

const HTML = { "content-type": "text/html" };
const PRICES = "[...document.querySelectorAll('.price')].map((p) => p.textContent)";
const LIST = "<title>Lamps</title><p class=price>10</p><p class=price>20</p>";
const LONG = "<p>" + "A lamp for every room. ".repeat(100) + "</p>";
const LATER = (ms: number, js: string) => "<script>setTimeout(() => { " + js + " }, " + ms + ")</script>";
const CAPTCHA = "<title>One moment</title><iframe src='/recaptcha/api2/anchor' style='width:300px;height:80px'></iframe>";

function value_of({ text }: { text: string }): unknown {
  return get(JSON.parse(text), "value");
}

function shop() {
  const asked: string[] = [];
  const now = { open: 0, most: 0 };
  const passed = new Set<string>();
  const server: Bun.Server<undefined> = Bun.serve({
    port: 0, hostname: "127.0.0.1", idleTimeout: 0,
    async fetch(req) {
      const { pathname, search, searchParams } = new URL(req.url);
      if (pathname === "/favicon.ico" || pathname.startsWith("/recaptcha")) {
        return new Response(search === "?words" ? LONG : "", { headers: HTML });
      }
      asked.push(pathname + search);
      const page = (body: string, status = 200) => new Response(body, { status, headers: HTML });
      switch (pathname) {
        case "/list": return page(LIST);
        case "/named": return page("<title>" + searchParams.get("n") + "</title><p id=n>" + searchParams.get("n") + "</p>");
        case "/moved": return Response.redirect("/list?from=moved", 302);
        case "/late": return page("<title>Late</title><div id=all></div>" + LATER(3500, "all.innerHTML = '<p class=price>10</p>'"));
        case "/status": return page("<title>No</title><h1>No</h1><p class=price>1</p>", Number(searchParams.get("is")));
        case "/bare": return new Response(null, { status: Number(searchParams.get("is")) });
        case "/check":
          if (passed.has(search)) {
            return page(LIST);
          }
          passed.add(search);
          return page("<title>Just a moment</title>" + LATER(Number(searchParams.get("ms")), "location.reload()"), Number(searchParams.get("is")));
        case "/stern": return page("<title>Just a moment</title>" + LATER(1e6, ""), 403);
        case "/captcha": return page(CAPTCHA + "<input type=password>" + "<div>\n          </div>\n".repeat(200));
        case "/captcha-in-words": return page(CAPTCHA.replace("anchor", "anchor?words"));
        case "/list-first": return page(LIST + LATER(400, "document.body.insertAdjacentHTML('beforeend', '<div aria-busy=true style=height:30px>More</div>')"));
        case "/turns": return page(LIST + "<ul id=all><li>Red</li><li>Blue</li></ul><script>setInterval(() => all.append(all.firstElementChild), 500)</script>");
        case "/picture": return page(LIST + "<img src=/hangs>");
        case "/own": return page("<input type=password value=Tops3cret-77><p>T.o.p.s.3.c.r.e.t.-.7.7</p>");
        case "/form": return page(LIST + LONG + CAPTCHA);
        case "/form-in-shadow": return page("<title>Lamps</title><div id=all></div><script>all.attachShadow({ mode: 'open' }).innerHTML = \"" + LIST + LONG + "\"</script>" + CAPTCHA);
        case "/form-in-frame": return page("<title>Lamps</title><iframe src='/form' style='width:600px;height:400px'></iframe>" + CAPTCHA);
        case "/captcha-later": return page("<title>One moment</title>" + LATER(1000, "document.body.insertAdjacentHTML('beforeend', \"" + CAPTCHA + "\")"));
        case "/captcha-passes": return page(CAPTCHA + LATER(4000, "location.replace('/list')"));
        case "/opens": return page("<title>Opens</title><p class=price>5</p><script>open('/list?popup', '_blank'); alert('Hello'); confirm('Stay?')</script>");
        case "/file": return new Response("a file", { headers: { "content-disposition": "attachment; filename=list.txt" } });
        case "/hangs":
          now.most = Math.max(now.most, ++now.open);
          await new Promise((done) => req.signal.addEventListener("abort", done));
          now.open--;
          return page("");
        default: return page("", 404);
      }
    },
  });
  return { at: "http://127.0.0.1:" + server.port, asked, now, [Symbol.dispose]: () => void server.stop(true) };
}

test.concurrent("a script's call gives the page's final address, title, status and the script's value as JSON, and the tab is gone after an answer, a failed script, a time limit and a call taken back; nothing shows in the chat", async () => {
  using site = shop();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/named?n=mine" });
  await until("only its tab", async () => (await tabs_in(b.dir)).length === 1);
  const before = await tabs_in(b.dir);
  const gone = () => until("only the mon's tab", async () => JSON.stringify(await tabs_in(b.dir)) === JSON.stringify(before));

  const out = await b.fetch(site.at + "/moved", "({ prices: " + PRICES + ".map(Number), none: null })");
  expect([out.fail, JSON.parse(out.text)]).toEqual([false, { url: site.at + "/list?from=moved", title: "Lamps", status: 200, value: { prices: [10, 20], none: null } }]);
  await gone();

  expect(await b.fetch(site.at + "/list", "document.nope()")).toEqual({ text: "TypeError: document.nope is not a function", fail: true, exit: 11 });
  expect(await b.fetch(site.at + "/list", "not a script")).toMatchObject({ fail: true, exit: 11 });
  await gone();

  expect(await b.fetch(site.at + "/hangs", "1", 1500)).toEqual({ text: "The page took too long.", fail: true, exit: 3 });
  await gone();
  const taken_back = b.fetch(site.at + "/hangs", "1", 30e3, "call-1");
  await until("its page asked for", () => site.now.open === 1);
  const cancelled_at = Date.now();
  b.send({ $: "cancel", id: "call-1" });
  await taken_back;
  await gone();
  expect(Date.now() - cancelled_at).toBeLessThan(10e3);
  expect(b.folded.size + b.cards.size).toBe(1);
  expect(b.told).toEqual([]);
}, 60000);

test.concurrent("thirty calls in a row, three at once, don't mix and leave no tab and no process", async () => {
  using site = shop();
  await using b = await Browser.up();
  await b.call("open", { url: site.at + "/named?n=mine" });
  await until("only its tab", async () => (await tabs_in(b.dir)).length === 1);
  const run = path.join(process.env.XDG_RUNTIME_DIR ?? "", "monland-browser-" + Bun.hash(b.dir).toString(36));
  const [tabs, pids] = [await tabs_in(b.dir), fs.readdirSync(run).sort()];
  const all = await Promise.all(Array.from({ length: 30 }, (_, n) => b.fetch(site.at + "/named?n=" + n, "document.querySelector('#n').textContent", 100e3)));
  expect(all.map(value_of)).toEqual(Array.from({ length: 30 }, (_, n) => String(n)));
  await until("only the mon's tab", async () => JSON.stringify(await tabs_in(b.dir)) === JSON.stringify(tabs));
  expect(fs.readdirSync(run).sort()).toEqual(pids);
  expect(fs.readFileSync(path.join(b.dir, "tabs.json"), "utf8")).not.toMatch(/n=\d/);
}, 120000);

test.concurrent("three pages at most are open at once, the wait for a turn counts in the time limit, and a call out of time gives its turn up", async () => {
  using site = shop();
  await using b = await Browser.up();
  const held = Array.from({ length: 5 }, (_, n) => b.fetch(site.at + "/hangs?" + n, "1", 7000));
  await until("three asked for", () => site.now.open === 3);
  const began = Date.now();
  expect(await b.fetch(site.at + "/list", PRICES, 1000)).toMatchObject({ fail: true, exit: 3 });
  expect(Date.now() - began).toBeLessThan(2500);
  await Promise.all(held);
  expect(site.now.most).toBe(3);
  expect(site.asked).not.toContain("/list");
  await Promise.all([1, 2, 3].map(() => b.fetch(site.at + "/picture", PRICES, 1500)));
  expect(value_of(await b.fetch(site.at + "/list", PRICES, 3000))).toEqual(["10", "20"]);
}, 60000);

test.concurrent("a page the site refuses is a refusal at once and asked for once; another status is the script's to judge", async () => {
  using site = shop();
  await using b = await Browser.up();
  for (const status of [403, 429, 503]) {
    const began = Date.now();
    expect(await b.fetch(site.at + "/status?is=" + status, PRICES)).toEqual({ text: "The site refused this page (status " + status + ").", fail: true, exit: 10 });
    expect(Date.now() - began).toBeLessThan(6000);
  }
  expect(await b.fetch(site.at + "/bare?is=403", PRICES)).toMatchObject({ fail: true, exit: 10 });
  expect(site.asked).toEqual(["/status?is=403", "/status?is=429", "/status?is=503", "/bare?is=403"]);
  expect(JSON.parse((await b.fetch(site.at + "/status?is=404", PRICES)).text)).toMatchObject({ status: 404, value: ["1"] });
  expect(JSON.parse((await b.fetch(site.at + "/bare?is=404", PRICES)).text)).toMatchObject({ url: site.at + "/bare?is=404", status: 404, value: [] });
}, 60000);

test.concurrent("a check that lets the browser through by itself is waited for; one that doesn't by the time limit is a refusal", async () => {
  using site = shop();
  await using b = await Browser.up();
  for (const page of ["/check?is=403&ms=8000", "/check?is=503&ms=500", "/check?is=202&ms=500"]) {
    const out = await b.fetch(site.at + page, PRICES);
    expect([page, out.fail, out.fail ? out.text : value_of(out)]).toEqual([page, false, ["10", "20"]]);
  }
  expect(value_of(await b.fetch(site.at + "/check?is=200&ms=800", "document.title"))).toBe("Lamps");
  expect(await b.fetch(site.at + "/stern", PRICES, 5000)).toEqual({ text: "The site refused this page (status 403).", fail: true, exit: 10 });
  expect(site.asked.filter((x) => x === "/stern")).toEqual(["/stern"]);
}, 60000);

test.concurrent("a captcha is a refusal, whatever the script gives, unless it passes by itself or stands beside the page's own text", async () => {
  using site = shop();
  await using b = await Browser.up();
  expect(value_of(await b.fetch(site.at + "/captcha-passes", PRICES))).toEqual(["10", "20"]);
  expect(await b.fetch(site.at + "/captcha", "({ page: document.title, prices: " + PRICES + " })", 9000)).toEqual({ text: "The site asks for a captcha.", fail: true, exit: 10 });
  expect(site.asked.filter((x) => x === "/captcha")).toEqual(["/captcha"]);
  expect(await b.fetch(site.at + "/captcha-in-words", "document.title", 5000)).toMatchObject({ exit: 10 });
  for (const script of [PRICES, "document.title", "throw new Error('no prices')"]) {
    expect([script, await b.fetch(site.at + "/captcha-later", script, 7000)]).toMatchObject([script, { exit: 10 }]);
  }
  for (const page of ["/form", "/form-in-shadow", "/form-in-frame"]) {
    expect([page, value_of(await b.fetch(site.at + page, PRICES))]).toEqual([page, ["10", "20"]]);
  }
  expect(value_of(await b.fetch(site.at + "/form", "[...document.querySelectorAll('.sale')]"))).toEqual([]);
}, 90000);

test.concurrent("an empty list is waited for while the page fills in, and given when it stays empty", async () => {
  using site = shop();
  await using b = await Browser.up();
  expect(JSON.parse((await b.fetch(site.at + "/late", PRICES)).text)).toMatchObject({ value: ["10"] });
  expect(JSON.parse((await b.fetch(site.at + "/late", "document.querySelector('.price').textContent")).text)).toMatchObject({ value: "10" });
  expect(value_of(await b.fetch(site.at + "/late", "({ page: document.title, prices: " + PRICES + " })"))).toEqual({ page: "Late", prices: ["10"] });
  const began = Date.now();
  expect(JSON.parse((await b.fetch(site.at + "/list", "[...document.querySelectorAll('.sale')]")).text)).toMatchObject({ value: [] });
  expect(Date.now() - began).toBeLessThan(10e3);
  expect(value_of(await b.fetch(site.at + "/list", "[...document.querySelectorAll('.sale')]", 5000))).toEqual([]);
  expect(value_of(await b.fetch(site.at + "/list-first", PRICES, 3000))).toEqual(["10", "20"]);
  expect(value_of(await b.fetch(site.at + "/turns", "({ prices: " + PRICES + ", reviews: 0 })", 5000))).toEqual({ prices: ["10", "20"], reviews: 0 });
  expect(value_of(await b.fetch(site.at + "/turns", "[...document.querySelectorAll('.sale')]", 5000))).toEqual([]);
}, 60000);

test.concurrent("only web pages open, by the rules of open, and a file or a page that isn't there is no value", async () => {
  using site = shop();
  await using b = await Browser.up();
  for (const url of ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "http://ann:secret@127.0.0.1/"]) {
    expect(await b.fetch(url, "1")).toEqual({ text: "Give an http or https address, without a sign-in in it.", fail: true });
  }
  expect(await b.fetch("http://127.0.0.1:1/", "1")).toEqual({ text: "The page didn't open: net::ERR_UNSAFE_PORT", fail: true });
  const files = await Promise.all(Array.from({ length: 40 }, () => b.fetch(site.at + "/file", "1")));
  expect(files.filter((out) => !out.fail)).toEqual([]);
  const downloaded = path.join(b.dir, "nobackup", "downloads");
  await until("no file kept", () => !fs.existsSync(downloaded) || fs.readdirSync(downloaded).length === 0);
}, 60000);

test.concurrent("calls leave the page a user has on a card as it is, its focus and what they type too, and the mon's other tabs; a window their page opens goes with it", async () => {
  using site = shop();
  const other = pages();
  await using b = await Browser.up();
  await b.call("open", { url: other.at + "/home" }, "b");
  await b.call("open", { url: other.at + "/login" });
  await until("only their tabs", async () => (await tabs_in(b.dir)).length === 2);
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  const { key } = b.card();
  await b.types("Email", "ann@");
  const opens = b.fetch(site.at + "/opens", PRICES);
  const lists = [1, 2, 3].map((n) => b.fetch(site.at + "/named?n=" + n, "document.title"));
  b.input({ $: "text", text: "example" });
  expect(JSON.parse((await opens).text)).toMatchObject({ url: site.at + "/opens", value: ["5"] });
  expect((await Promise.all(lists)).map(value_of)).toEqual(["1", "2", "3"]);
  b.input({ $: "text", text: ".com" });
  await b.types("Password", "Zebra-9");
  b.input({ $: "key", key: "Enter" });
  await until("the sign-in as typed", () => other.did.includes("ann@example.com\tZebra-9"));
  expect([...b.cards.keys()].filter((k) => k !== key)).toEqual([]);
  await until("the popup gone", async () => (await tabs_in(b.dir)).length === 2);
  expect((await b.call("tabs", {}, "b")).text).toBe('1. "Home" ' + other.at + "/home (you are here)");
  void other.stop();
}, 60000);

test.concurrent("a password the user typed is in no value, whatever it is in, and the answer stays JSON", async () => {
  using site = shop();
  const other = pages();
  await using b = await Browser.up();
  await b.call("open", { url: other.at + "/login?then=/home" });
  await b.call("hand_over", { why: "Sign in." });
  await b.sees();
  await b.types("Password", "90210345");
  b.input({ $: "key", key: "Enter" });
  await until("signed in", () => other.did.length > 0);
  const { text } = await b.fetch(site.at + "/named?n=90210345", "({ page: document.title, n: 90210345, '90210345': 1, all: [...'90210345'], in: 'it is 90210345.', price: 12.5 })");
  expect(JSON.parse(text)).toEqual({ url: site.at + "/named?n=[hidden]", title: "[hidden]", status: 200, value: { page: "[hidden]", n: "[hidden]", "[hidden]": 1, all: ["[hidden]", "", "", "", "", "", "", ""], in: "it is [hidden].", price: 12.5 } });
  const own = "document.querySelector('p').textContent.replaceAll('.', '')";
  expect(value_of(await b.fetch(site.at + "/own", own))).toBe("[hidden]");
  expect(await b.fetch(site.at + "/own", "throw new Error(" + own + ")")).toEqual({ text: "Error: [hidden]", fail: true, exit: 11 });
  void other.stop();
}, 60000);

test.concurrent("an addon killed or stopped during calls leaves no browser and opens nothing again", async () => {
  using site = shop();
  const first = await Browser.up();
  await first.call("open", { url: site.at + "/list" });
  void first.fetch(site.at + "/hangs", "1");
  await until("its page asked for", () => site.now.open === 1);
  first.p.kill("SIGKILL");
  await first.p.exited;
  const second = await Browser.up({ dir: first.dir });
  await until("the page let go", () => site.now.open === 0);
  await second.call("tabs");
  void second.fetch(site.at + "/hangs", "1");
  await until("asked for by a call of its own", () => site.now.open === 1);
  await second.down();
  await until("no browser", () => running(first.dir).length === 0);
  await using third = await Browser.up({ dir: first.dir });
  await third.call("tabs");
  await Bun.sleep(1000);
  expect(site.asked.filter((x) => x === "/hangs")).toHaveLength(2);
  expect((await tabs_in(first.dir)).filter((url) => url.startsWith("http"))).toEqual([site.at + "/list"]);
}, 60000);
