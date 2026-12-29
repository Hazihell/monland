import "../home.ts";
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import * as os from "node:os";
import { z } from "zod";
import { type Open, Owner, Token } from "../../core/auth/auth.ts";
import type { ListedLogin } from "../../protocol/app.ts";
import type { LoginHash, MonId } from "../../lib/ids.ts";

const URL = "http://127.0.0.1:8788/api/mons";

// the notes told to open pages, each with whom it leaves out; and the logins
// that have something open
const TOLD: Array<[string, string | null]> = [];
const LIVE = new Set<LoginHash>();
const OPEN: Open = { logins: () => LIVE, tell: (text, but) => TOLD.push([text, but]), end: () => {} };

afterEach(() => {
  setSystemTime();
  TOLD.length = 0;
  LIVE.clear();
  Owner.open().run("delete from logins; delete from tickets");
});

function code_new(): string {
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  return code;
}

function typed(fields: Record<string, string>, cookie = ""): Promise<Response | null> {
  return Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", headers: { cookie }, body: new URLSearchParams(fields) }), OPEN);
}

function cookie_of(res: Response | null, name = "monland"): string {
  return res?.headers.getSetCookie().map((c) => new RegExp("^" + name + "=([^;]+)").exec(c)?.[1]).find((value) => value !== undefined) ?? "";
}

async function signed_in(): Promise<string> {
  return cookie_of(await typed({ code: code_new(), to: "/" }));
}

const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

test("a login's token under the cookie of the app's old name signs nothing in", async () => {
  const value = await signed_in();
  expect(Owner.is(new Request(URL, { headers: { cookie: "monland=" + value } }))).toBe(true);
  expect(Owner.is(new Request(URL, { headers: { cookie: "montroop=" + value } }))).toBe(false);
});

test("a browser signed in under the old monhive cookie stays signed in and gets the monland cookie in its place", async () => {
  const value = await signed_in();
  for (const cookie of ["monhive=" + value, "monland=not-a-login; monhive=" + value]) {
    const old = new Request(URL, { headers: { cookie } });
    expect(Owner.is(old)).toBe(true);
    expect(Owner.browser(old)).toBe(true);
    expect(Owner.cookie_renamed(old, new Response("ok")).headers.getSetCookie()).toEqual(["monland=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000", "monhive=; Path=/; Max-Age=0"]);
  }
  const next = new Request(URL, { headers: { cookie: "monland=" + value } });
  expect(Owner.cookie_renamed(next, new Response("ok")).headers.getSetCookie()).toEqual([]);
});

test("an old monhive cookie that no login has is turned away and not swapped, and leaves a monland one be", async () => {
  const old = new Request(URL, { headers: { cookie: "monhive=not-a-login" } });
  expect(Owner.is(old)).toBe(false);
  expect(Owner.cookie_renamed(old, new Response("sign in first", { status: 401 })).headers.getSetCookie()).toEqual([]);
  const both = new Request(URL, { headers: { cookie: "monhive=not-a-login; monland=" + (await signed_in()) } });
  expect(Owner.is(both)).toBe(true);
  expect(Owner.cookie_renamed(both, new Response("ok")).headers.getSetCookie()).toEqual([]);
});

test("signing out clears the cookie, the old one too, and the login", async () => {
  for (const name of ["monland", "monhive"]) {
    const value = await signed_in();
    const res = await Owner.http(new Request("http://127.0.0.1:8788/api/logout", { method: "POST", headers: { cookie: name + "=" + value } }), OPEN);
    expect(res?.headers.getSetCookie()).toEqual(["monland=; Path=/; Max-Age=0", "monhive=; Path=/; Max-Age=0", "monland_wait=; Path=/; Max-Age=0"]);
    expect(Owner.is(new Request(URL, { headers: { cookie: "monland=" + value } }))).toBe(false);
  }
});

test("signing out of a browser with a login under each cookie leaves it signed out", async () => {
  const cookie = "monland=" + (await signed_in()) + "; monhive=" + (await signed_in());
  await Owner.http(new Request("http://127.0.0.1:8788/api/logout", { method: "POST", headers: { cookie } }), OPEN);
  expect(Owner.is(new Request(URL, { headers: { cookie } }))).toBe(false);
});

test("a sign-in code signs one browser in, once, and works no more after 5 wrong ones", async () => {
  const once = code_new();
  expect((await typed({ code: once, to: "/m/x" }))?.headers.get("location")).toBe("/m/x");
  expect(cookie_of(await typed({ code: once, to: "/" }))).toBe("");

  const code = code_new();
  for (let k = 1; k < 5; k++) {
    expect(await (await typed({ code: wrong(code), to: "/" }))?.text()).toContain("That code didn't sign in.");
  }
  expect(await (await typed({ code: wrong(code), to: "/" }))?.text()).toContain("5 wrong codes: this sign-in code works no more.");
  expect(cookie_of(await typed({ code, to: "/" }))).toBe("");
});

const HOME = "home-pc.reeds.ts.net";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

const PERSON = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };

type Seat = { host?: string; agent?: string; cookie?: string; headers?: Record<string, string> };

async function open(path: string, { host = "127.0.0.1:8788", agent = WINDOWS, cookie = "", headers = PERSON }: Seat, form?: Record<string, string>): Promise<Response> {
  const res = await Owner.http(new Request("http://" + host + path, { method: form === undefined ? "GET" : "POST", headers: { host, "user-agent": agent, cookie, ...headers }, body: form && new URLSearchParams(form) }), OPEN);
  return res as Response;
}

const HTTPS = { ...PERSON, "x-forwarded-proto": "https", "x-forwarded-for": "192.0.2.7" };

async function browser(seat: Seat = {}): Promise<Seat> {
  const at = { ...seat, cookie: "monland=" + (await signed_in()) };
  await open("/", at);
  return at;
}

const text_in = (html: string) => html.replace(/<(script|title)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replaceAll("&nbsp;", " ").replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c))).replace(/\s+/g, " ").trim();
const title = (html: string) => text_in(/<h1>.*?<\/h1>/.exec(html)?.[0] ?? "");
const field = (html: string, name: string) => new RegExp('name="' + name + '" value="([^"]*)"').exec(html)?.[1] ?? "";
const picks = (html: string) => [...html.matchAll(/data-pick="(\d*)"/g)].map((m) => m[1]);

async function asks(seat: Seat = {}, path = "/auth"): Promise<{ res: Response; html: string; code: string; cookie: string }> {
  const res = await open(path, seat);
  const html = await res.text();
  return { res, html, code: (/class="code">(\d{3} \d{3})</.exec(html)?.[1] ?? "").replace(" ", ""), cookie: "monland_wait=" + cookie_of(res, "monland_wait") };
}

async function computer(what: string, key = crypto.randomUUID().repeat(2)): Promise<{ t: string; code: string; key: string }> {
  const res = await Owner.http(new Request("http://127.0.0.1:8788/api/login", { method: "POST", body: JSON.stringify({ key, what }) }), OPEN);
  const { ticket, code } = z.object({ ticket: z.string(), code: z.string() }).parse(await res?.json());
  return { t: ticket, code, key };
}

async function typed_question(owner: Seat, code: string): Promise<string> {
  return await (await open("/auth", owner, { key: field(await (await open("/auth", owner)).text(), "key"), code })).text();
}

const answer = (owner: Seat, question: string, pick: string) => open("/auth", owner, { request: field(question, "request"), key: field(question, "key"), pick });

const signed = (key: string) => Owner.is(new Request(URL, { headers: { authorization: "Bearer " + key } }));

const wait = (cookie: string) => open("/api/wait", { cookie, headers: {} });

test("a new browser is let in by the digits it shows: its waiting key opens nothing before, and is its sign-in after", async () => {
  const owner = await browser();
  const pc = await asks({ host: HOME, headers: HTTPS });
  const key = pc.cookie.slice("monland_wait=".length);
  expect(pc.res.headers.getSetCookie()).toEqual([pc.cookie + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure"]);
  expect([signed(key), Owner.is(new Request(URL, { headers: { cookie: pc.cookie } }))]).toEqual([false, false]);

  const question = await typed_question(owner, pc.code);
  expect(text_in(question)).toContain("Let this one in? Chrome on Windows Asked just now Its address bar must say " + HOME);
  const waiting = wait(pc.cookie);
  expect(title(await (await answer(owner, question, pc.code)).text())).toBe("It's in");

  const told = await waiting;
  expect([told.status, told.headers.getSetCookie()]).toEqual([200, ["monland=" + key + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000", "monland_wait=; Path=/; Max-Age=0"]]);
  expect(Owner.browser(new Request(URL, { headers: { cookie: "monland=" + key } }))).toBe(true);
});

test("a browser that was signed out and is let in again gets the new key, though it still sends the old one", async () => {
  const owner = await browser();
  const pc = await asks({ cookie: "monland=signed-out-since" });
  await answer(owner, await typed_question(owner, pc.code), pc.code);
  expect(cookie_of(await wait("monland=signed-out-since; " + pc.cookie))).toBe(pc.cookie.slice("monland_wait=".length));
});

test("a yes that came while the new screen slept lets it in as it opens the page again, on its way to where it was going", async () => {
  const owner = await browser();
  const pc = await asks({}, "/auth?to=%2Fm%2Fx%3Fa%3D1");
  await answer(owner, await typed_question(owner, pc.code), pc.code);
  const res = await open("/auth?to=%2Fm%2Fx%3Fa%3D1", { cookie: pc.cookie });
  expect([res.status, res.headers.get("location"), cookie_of(res)]).toEqual([303, "/m/x?a=1", pc.cookie.slice("monland_wait=".length)]);
});

test("the question after a scan has three codes, the same at every look, and only the one on the screen lets it in; any other answer ends the request", async () => {
  const owner = await browser({ host: HOME, agent: ANDROID, headers: HTTPS });
  for (const wrong_pick of [false, true]) {
    const box = await computer("the device attic-pc");
    const look = async () => await (await open("/auth?t=" + box.t, owner)).text();
    const question = await look();
    expect([title(question), picks(question).length, picks(question).includes(box.code), picks(question).at(-1)]).toEqual(["Let this computer in?", 4, true, ""]);
    expect(picks(await look())).toEqual(picks(question));
    const last = await look();
    expect(text_in(last)).toContain("attic-pc Asked just now Your mons will run commands on it. It can't let others in. Tap the code its terminal shows:");
    const other = wrong_pick ? picks(last).find((c) => c !== box.code) ?? "" : "";
    expect(title(await (await answer(owner, last, other)).text())).toBe("It's not in");
    expect((await open("/api/wait", { headers: { authorization: "Bearer " + box.key } })).status).toBe(410);
    expect([signed(box.key), title(await look())]).toEqual([false, "This code ran out"]);
  }
  const box = await computer("the device attic-pc");
  await answer(owner, await (await open("/auth?t=" + box.t, owner)).text(), box.code);
  expect(signed(box.key)).toBe(true);
});

test("of two answers at once the first counts, and a question's page answers only with its own key, once", async () => {
  const owner = await browser();
  const box = await computer("the device box");
  const [old, question] = [await (await open("/auth?t=" + box.t, owner)).text(), await (await open("/auth?t=" + box.t, owner)).text()];
  for (const page of [old, old.replace(/name="key" value="[^"]*"/, 'name="key" value="x"')]) {
    expect(title(await (await answer(owner, page, box.code)).text())).toBe("Let this computer in?");
  }
  expect(signed(box.key)).toBe(false);
  const now = await (await open("/auth?t=" + box.t, owner)).text();
  expect(field(now, "key")).not.toBe(field(question, "key"));
  const all = await Promise.all([box.code, box.code, ""].map(async (pick) => title(await (await answer(owner, now, pick)).text())));
  expect(all).toEqual(["It's in", "This code ran out", "This code ran out"]);
  expect(signed(box.key)).toBe(true);
});

test("a computer's login, a script's token and a signed-out browser get no question and give no yes", async () => {
  const owner = await browser();
  const worker = await computer("a browser");
  await answer(owner, await (await open("/auth?t=" + worker.t, owner)).text(), worker.code);
  expect(signed(worker.key)).toBe(true);
  const { secret } = Token.make("m" as MonId, "a script", "script");
  const box = await computer("the device box");
  const question = await (await open("/auth?t=" + box.t, owner)).text();
  const add = field(await (await open("/auth", owner)).text(), "key");
  for (const seat of [{ cookie: "monland=" + worker.key }, { cookie: "monland=" + secret }, { headers: { ...PERSON, authorization: "Bearer " + secret } }, {}]) {
    const page = await (await open("/auth?t=" + box.t, seat)).text();
    expect([title(page), picks(page), field(page, "key"), page.includes(box.code)]).toEqual(["Not signed in here", [], "", false]);
    expect(title(await (await answer(seat, question, box.code)).text())).toBe("Not signed in here");
    expect(title(await (await open("/auth", seat, { key: add, code: box.code })).text())).toBe("Not signed in here");
  }
  expect(signed(box.key)).toBe(false);
});

test("a question is drawn and answered only for the browser itself opening a page of its own, and digits need the key of Add a device", async () => {
  const owner = await browser();
  const box = await computer("the device box");
  const question = await (await open("/auth?t=" + box.t, owner)).text();
  for (const headers of [{ "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }, { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }, { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "document" }, { "sec-fetch-mode": "navigate" }]) {
    const seat = { ...owner, headers: headers as Record<string, string> };
    for (const res of [await open("/auth?t=" + box.t, seat), await open("/auth", seat), await answer(seat, question, box.code)]) {
      expect([res.status, await res.text()]).toEqual([403, "open this page itself"]);
    }
  }
  for (const key of ["x", field(question, "key")]) {
    expect(title(await (await open("/auth", owner, { key, code: box.code })).text())).toBe("Add a device");
  }
  expect(signed(box.key)).toBe(false);
});

test("every answer of /auth is kept out of caches, frames and other pages' windows, whatever it is", async () => {
  const owner = await browser();
  const answers = [await open("/auth", {}), await open("/auth", owner), await open("/auth?to=/", owner), await open("/auth?t=none", owner), await open("/auth", { ...owner, headers: {} }), await open("/auth", { ...owner, headers: { "sec-fetch-mode": "cors" } }), await open("/auth", {}, { code: "" })];
  expect(answers.map((res) => res.status)).toEqual([200, 200, 303, 200, 200, 403, 200]);
  for (const res of answers) {
    expect(["cache-control", "cross-origin-opener-policy", "content-security-policy"].map((name) => res.headers.get(name))).toEqual(["no-store", "same-origin", "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"]);
  }
});

test("a browser that waits asks anew each time it opens the page, and its request before is over", async () => {
  await browser();
  const first = await asks();
  const older = wait(first.cookie);
  const next = await asks({ cookie: first.cookie });
  expect([(await older).status, (await wait(first.cookie)).status, next.cookie === first.cookie, next.code === ""]).toEqual([410, 410, false, false]);
});

test("a yes reaches every wait of the key, and one that ended leaves the others", async () => {
  const owner = await browser();
  const pc = await asks();
  const gone = new AbortController();
  const [left, stays] = [Owner.http(new Request("http://127.0.0.1:8788/api/wait", { headers: { cookie: pc.cookie }, signal: gone.signal }), OPEN), wait(pc.cookie)];
  gone.abort();
  expect((await left)?.status).toBe(408);
  const third = wait(pc.cookie);
  await answer(owner, await typed_question(owner, pc.code), pc.code);
  expect([(await stays).status, (await third).status]).toEqual([200, 200]);
});

test("a browser's code works for 5 minutes and a computer's for 15", async () => {
  const owner = await browser();
  const [pc, box, start] = [await asks(), await computer("the device box"), Date.now()];
  const found = async (code: string) => title(await typed_question(owner, code));
  setSystemTime(start + 4.9 * 60e3);
  expect([await found(pc.code), await found(box.code)]).toEqual(["Let this one in?", "Let this computer in?"]);
  setSystemTime(start + 5.1 * 60e3);
  expect([await found(pc.code), await found(box.code)]).toEqual(["Add a device", "Let this computer in?"]);
  setSystemTime(start + 15.1 * 60e3);
  expect([await found(box.code), title(await (await open("/auth?t=" + box.t, owner)).text())]).toEqual(["Add a device", "This code ran out"]);
});

test("100 browsers wait at most, and as many computers; past them the sign-in page has the terminal's way", async () => {
  await browser();
  for (let k = 0; k < 100; k++) {
    await asks();
  }
  const full = await asks();
  expect([full.code, text_in(full.html)]).toEqual(["", expect.stringContaining("Run monland serve login on the computer it runs on") as string]);
  expect((await computer("the device box")).code).toMatch(/^\d{6}$/);
});

test("a signed-in browser or script that names no proper Host keeps no one from signing in", async () => {
  const owner = await browser();
  for (const host of ["", "a b", "[", "a:b:c"]) {
    await open("/api/me", { ...owner, headers: { host } });
  }
  expect((await asks()).code).toMatch(/^\d{6}$/);
});

test("the square code has the https address a phone used last, then any browser's, and none is drawn without one", async () => {
  const square = async () => (await asks()).html.includes('class="square"');
  const there = async (seat: Seat) => /Open Monland at (\S+) and/.exec(text_in(await (await open("/auth", { ...seat, headers: {} })).text()))?.[1];
  const plain = await browser({ host: "192.168.1.20:8788", headers: {} });
  expect([await square(), await there(plain)]).toEqual([false, undefined]);
  setSystemTime(Date.now() + 10 * 60e3);
  await browser({ host: "phone.reeds.ts.net", agent: IPHONE, headers: HTTPS });
  setSystemTime(Date.now() + 10 * 60e3);
  await browser({ host: "pc.reeds.ts.net", headers: HTTPS });
  expect([await square(), await there(plain)]).toEqual([true, "https://phone.reeds.ts.net"]);
});

test("a proxy that doesn't say it was asked over https is known by what the browser says", async () => {
  const owner = await browser({ host: HOME });
  expect(text_in(await (await open("/auth", owner)).text())).toContain("Scan this with the new one, or open " + HOME);
});

test("a signed-in browser at a plain http address is told where to say yes, and its answer isn't taken", async () => {
  const plain = await browser({ host: "192.168.1.20:8788", headers: {} });
  const box = await computer("the device box");
  const none = text_in(await (await open("/auth?t=" + box.t, plain)).text());
  expect(none).toContain("This one is http://192.168.1.20:8788 This Monland has no https address.");
  const owner = await browser({ host: HOME, headers: HTTPS });
  const question = await (await open("/auth?t=" + box.t, owner)).text();
  expect(await (await open("/auth?t=" + box.t, plain)).text()).toContain('href="https://' + HOME + "/auth?t=" + box.t + '"');
  expect(title(await (await answer(plain, question, box.code)).text())).toBe("Not from this address");
  expect(signed(box.key)).toBe(false);
});

test("with nothing signed in that can say yes the terminal's way comes first, with no way back to a code", async () => {
  const first = async () => {
    const { html } = await asks();
    return [html.includes("monland serve login"), html.includes("Use a signed-in phone or computer")];
  };
  expect(await first()).toEqual([true, false]);
  await browser({ host: "192.168.1.20:8788", headers: {} });
  expect(await first()).toEqual([true, false]);
  await browser({ host: HOME, headers: HTTPS });
  expect(await first()).toEqual([false, false]);
  expect(text_in((await asks({}, "/auth?way=terminal&to=%2Fm%2Fx")).html)).toContain("Use a signed-in phone or computer");
});

test("the question warns of an address no signed-in browser has used, and of a browser on this computer", async () => {
  const own = Object.values(os.networkInterfaces()).flat()[0]?.address ?? "";
  const owner = await browser({ host: HOME, headers: HTTPS });
  const warned = async (seat: Seat) => {
    const said = text_in(await typed_question(owner, (await asks(seat)).code));
    return [said.includes("You have never used Monland at this address."), said.includes("It is on the computer Monland runs on.")];
  };
  expect(await warned({ host: HOME, headers: HTTPS })).toEqual([false, false]);
  expect(await warned({ host: "monland-login.example", headers: HTTPS })).toEqual([true, false]);
  expect(await warned({ host: HOME, headers: { ...HTTPS, "x-forwarded-for": "192.0.2.7, " + own } })).toEqual([false, true]);
  expect(await warned({ host: "localhost:8788" })).toEqual([true, true]);
  expect(await warned({ host: "192.168.1.20:8788", headers: {} })).toEqual([true, false]);
});

test("what a stranger's browser or computer calls itself is words on the page, never markup", async () => {
  const owner = await browser();
  const agent = "<b>Chrome/1</b> (\"><script>alert(1)</script>)";
  const named = await typed_question(owner, (await asks({ agent, host: "a.example" })).code);
  expect(text_in(named)).toContain("Chrome Asked just now");
  const box = await computer("the device <img src=x>\"'&");
  expect(await typed_question(owner, box.code)).toContain("<b>img srcx</b>");
  const to = await (await open("/auth?to=" + encodeURIComponent('/"><script>x</script>'), {})).text();
  expect(to).not.toContain("<script>x");
  expect((await asks({ headers: { ...PERSON, host: 'a.example"<x>' } })).code).toBe("");
});

test("the way on after signing in is a page of this server, never another site or a call", async () => {
  for (const [to, goes] of [["/m/x?a=1#view", "/m/x?a=1#view"], ["//evil.example", "/"], ["/\\evil.example", "/"], ["https://evil.example", "/"], ["/x/..//evil.example", "/"], ["/api/logout", "/"], ["/x/../api/logout", "/"]]) {
    expect([to, (await typed({ code: code_new(), to }))?.headers.get("location")]).toEqual([to, goes]);
  }
});

test("a browser is named by its user agent, from a fixed list", async () => {
  const owner = await browser();
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/";
  const named = {
    [WINDOWS]: "Chrome on Windows",
    [WINDOWS + " Edg/140.0.0.0"]: "Edge on Windows",
    [ANDROID]: "Chrome on Android",
    [ANDROID.replace("Chrome/", "SamsungBrowser/28.0 Chrome/")]: "Samsung Internet on Android",
    [IPHONE]: "Safari on iPhone",
    [IPHONE.replace("Version/18.5", "CriOS/140.0.0.0")]: "Chrome on iPhone",
    [IPHONE.replace(/ Version.*/, " Mobile/15E148")]: "Safari on iPhone",
    [mac + "605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15"]: "Safari on Mac",
    "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0": "Firefox on Linux",
    "curl/8.5.0": "A browser",
  };
  for (const [agent, name] of Object.entries(named)) {
    expect([agent, text_in(await typed_question(owner, (await asks({ agent })).code))]).toEqual([agent, expect.stringContaining("Let this one in? " + name + " Asked") as string]);
  }
});

test("`monland serve login` and signing out from the terminal are refused in a mon's command, by each of its marks, and work without", async () => {
  await signed_in();
  for (const mark of ["MONLAND_MON", "MONLAND_SUBMON", "MONLAND_COMMAND", "MONLAND_HOLD", "CODEX_TOOL_CALL_ID"]) {
    process.env[mark] = "x";
    try {
      expect(() => Owner.cli()).toThrow("a mon's command can't sign a browser in or out");
      expect(await Owner.logins("--all").catch(String)).toContain("a mon's command can't sign a browser in or out");
    } finally {
      delete process.env[mark];
    }
  }
  expect(Owner.kept().size).toBe(1);
  expect(code_new()).toMatch(/^\d{6}$/);
});

test("`monland serve logins` names each login and says when it was last used, written at most every 5 minutes", async () => {
  setSystemTime(new Date("2026-12-03T09:12:00Z"));
  const owner = await browser({ host: HOME, headers: HTTPS });
  const worker = await computer("the device attic-pc");
  await answer(owner, await (await open("/auth?t=" + worker.t, owner)).text(), worker.code);
  const listed = async () => {
    const log = spyOn(console, "log").mockImplementation(() => {});
    await Owner.logins();
    const lines = log.mock.calls.slice(0, -1).map(([line]) => String(line).replace(/ +/g, " ").trim());
    log.mockRestore();
    return lines;
  };
  setSystemTime(new Date("2026-12-03T09:16:00Z"));
  await open("/api/me", owner);
  expect(await listed()).toEqual(["1. browser Chrome on Windows signed in 2026-12-03 09:12 UTC, last used 2026-12-03 09:12 UTC", "2. device the device attic-pc signed in 2026-12-03 09:12 UTC, not used yet"]);
  setSystemTime(new Date("2026-12-03T09:18:00Z"));
  await open("/api/me", owner);
  expect((await listed())[0]).toEndWith("last used 2026-12-03 09:18 UTC");
});

const login = (seat: Seat) => Owner.login_of(new Request(URL, { headers: { cookie: seat.cookie ?? "", ...seat.headers } }));

const LISTED: z.ZodType<ListedLogin[]> = z.array(z.object({
  id: z.string(), kind: z.enum(["browser", "computer", "unknown"]), name: z.string(), what: z.string(), at: z.number(), let_in_by: z.string(),
  used: z.number(), address: z.string().nullable(), mine: z.boolean(), open: z.boolean(),
}));

async function listed(seat: Seat): Promise<ListedLogin[]> {
  return LISTED.parse(await (await open("/api/logins", seat)).json());
}

async function post(seat: Seat, path: string, body = {}): Promise<number> {
  const res = await Owner.http(new Request("http://127.0.0.1:8788/api/logins/" + path, { method: "POST", headers: { host: "127.0.0.1:8788", "user-agent": seat.agent ?? WINDOWS, cookie: seat.cookie ?? "", ...seat.headers }, body: JSON.stringify(body) }), OPEN);
  return res?.status ?? 401;
}

async function let_in(owner: Seat, seat: Seat): Promise<Seat> {
  const { code, cookie } = await asks(seat);
  await answer(owner, await typed_question(owner, code), code);
  const at = { ...seat, cookie: cookie.replace("monland_wait", "monland") };
  await open("/api/me", at);
  return at;
}

test("what is signed in: what each is, who let it in, where it was last used, and which one asks, the last used first", async () => {
  setSystemTime(new Date("2026-12-03T09:12:00Z"));
  const pc = await browser();
  setSystemTime(new Date("2026-12-04T10:00:00Z"));
  const attic = await computer("the device attic-pc");
  await answer(pc, await typed_question(pc, attic.code), attic.code);
  const phone = await let_in(pc, { agent: ANDROID, host: HOME, headers: HTTPS });
  LIVE.add(login(phone));
  setSystemTime(new Date("2026-12-04T11:00:00Z"));
  const rows = await listed(pc);
  expect(rows.map(({ id, ...row }) => ({ ...row, id: /^[a-z0-9]{8}$/.test(id) }))).toEqual([
    { id: true, kind: "browser", name: "", what: "Chrome on Windows", at: Date.parse("2026-12-03T09:12:00Z"), let_in_by: "monland serve login", used: Date.parse("2026-12-04T11:00:00Z"), address: "http://127.0.0.1:8788", mine: true, open: false },
    { id: true, kind: "browser", name: "", what: "Chrome on Android", at: Date.parse("2026-12-04T10:00:00Z"), let_in_by: "Chrome on Windows", used: Date.parse("2026-12-04T10:00:00Z"), address: "https://" + HOME, mine: false, open: true },
    { id: true, kind: "computer", name: "", what: "attic-pc", at: Date.parse("2026-12-04T10:00:00Z"), let_in_by: "Chrome on Windows", used: 0, address: null, mine: false, open: false },
  ]);
});

test("a login is named, and signed out by its id once", async () => {
  const pc = await browser();
  const phone = await let_in(pc, { agent: ANDROID });
  const id = (await listed(pc)).find((l) => !l.mine)?.id ?? "";
  expect(await post(pc, id, { name: "  Kitchen\u202e phone " })).toBe(200);
  expect((await listed(pc)).find((l) => l.id === id)?.name).toBe("Kitchen phone");
  await post(pc, id, { name: "\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u0645\u06cc\u200c\u062e\u0648" });
  expect((await listed(pc)).find((l) => l.id === id)?.name).toBe("\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u0645\u06cc\u200c\u062e\u0648");
  await post(pc, id, { name: "x".repeat(41) });
  expect((await listed(pc)).find((l) => l.id === id)?.name).toBe("x".repeat(40));
  expect(await post(pc, id, { name: 7 })).toBe(400);
  expect(await post(pc, id + "/revoke")).toBe(200);
  expect(Owner.is(new Request(URL, { headers: { cookie: phone.cookie ?? "" } }))).toBe(false);
  expect(await post(pc, id + "/revoke")).toBe(404);
  expect(await post(pc, id, { name: "Kitchen phone" })).toBe(404);
  expect((await listed(pc)).map((l) => l.mine)).toEqual([true]);
});

test("signing out all others leaves the one that asks and the computers", async () => {
  const pc = await browser();
  await let_in(pc, { agent: ANDROID });
  await let_in(pc, { agent: IPHONE });
  const attic = await computer("the device attic-pc");
  await answer(pc, await typed_question(pc, attic.code), attic.code);
  expect(await post(pc, "revoke-others")).toBe(200);
  expect((await listed(pc)).map((l) => [l.what, l.mine]).sort()).toEqual([["Chrome on Windows", true], ["attic-pc", false]]);
});

test("a login whose kind was never kept is listed as not known, and goes with all others", async () => {
  const pc = await browser();
  Owner.open().run("insert into logins values ('of-an-older-version', '', 0)");
  Owner.open().run("insert into login_facts (login, id) values ('of-an-older-version', 'older')");
  expect((await listed(pc)).map((l) => [l.kind, l.what, l.mine]).sort()).toEqual([["browser", "Chrome on Windows", true], ["unknown", "Not known", false]]);
  expect(await post(pc, "revoke-others")).toBe(200);
  expect((await listed(pc)).map((l) => l.mine)).toEqual([true]);
});

test("a computer that gives no name that can be shown is a device, not of an unknown kind", async () => {
  const pc = await browser();
  const box = await computer("<>");
  await answer(pc, await typed_question(pc, box.code), box.code);
  expect((await listed(pc)).map((l) => [l.kind, l.what]).sort()).toEqual([["browser", "Chrome on Windows"], ["computer", "a device"]]);
});

test("a computer's login, a waiting browser and a stranger neither see nor change what is signed in", async () => {
  const pc = await browser();
  const attic = await computer("the device attic-pc");
  await answer(pc, await typed_question(pc, attic.code), attic.code);
  const id = (await listed(pc)).find((l) => l.mine)?.id ?? "";
  const device = { headers: { authorization: "Bearer " + attic.key } };
  const waits = { cookie: (await asks()).cookie };
  for (const path of [id, id + "/revoke", "revoke-others"]) {
    expect(await post(device, path, { name: "x" })).toBe(403);
    expect(await post(waits, path, { name: "x" })).toBe(401);
    expect(await post({}, path, { name: "x" })).toBe(401);
  }
  expect((await open("/api/logins", device)).status).toBe(403);
  expect(await Owner.http(new Request("http://127.0.0.1:8788/api/logins"), OPEN)).toBeNull();
  expect((await listed(pc)).map((l) => [l.what, l.name]).sort()).toEqual([["Chrome on Windows", ""], ["attic-pc", ""]]);
});

test("the open pages are told of each that gets in, by any way, but for the one that said yes", async () => {
  const pc = await browser();
  expect(TOLD.splice(0)).toEqual([["A browser is signed in now. Not you? Sign it out in Settings.", null]]);
  await let_in(pc, { agent: IPHONE });
  const attic = await computer("the device attic-pc");
  await answer(pc, await typed_question(pc, attic.code), attic.code);
  const refused = await asks({ agent: ANDROID });
  await answer(pc, await typed_question(pc, refused.code), "");
  expect(TOLD).toEqual([["Safari on iPhone is signed in now. Not you? Sign it out in Settings.", login(pc)], ["attic-pc is signed in now. Not you? Sign it out in Settings.", login(pc)]]);
});

test("where it was last used is the address of its latest use, back at one it had used before too", async () => {
  const at = { ...await browser(), headers: HTTPS };
  const used = async (host: string) => {
    await open("/api/me", { ...at, host });
    return (await listed({ ...at, host }))[0].address;
  };
  expect([await used("one.example"), await used("two.example"), await used("one.example")]).toEqual(["https://one.example", "https://two.example", "https://one.example"]);
});
