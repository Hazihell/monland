import "../home.ts";
import { expect, spyOn, test } from "bun:test";
import { z } from "zod";
import { Owner } from "../../core/auth/auth.ts";
import { get, text_of } from "../../lib/json.ts";

const URL = "http://127.0.0.1:8788/api/mons";

function code_new(): string {
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  return code;
}

function typed(fields: Record<string, string>, cookie = ""): Promise<Response | null> {
  return Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", headers: { cookie }, body: new URLSearchParams(fields) }));
}

function cookie_of(res: Response | null): string {
  return /^monland=([^;]+)/.exec(res?.headers.get("set-cookie") ?? "")?.[1] ?? "";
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
    const res = await Owner.http(new Request("http://127.0.0.1:8788/api/logout", { method: "POST", headers: { cookie: name + "=" + value } }));
    expect(res?.headers.getSetCookie()).toEqual(["monland=; Path=/; Max-Age=0", "monhive=; Path=/; Max-Age=0"]);
    expect(Owner.is(new Request(URL, { headers: { cookie: "monland=" + value } }))).toBe(false);
  }
});

test("signing out of a browser with a login under each cookie leaves it signed out", async () => {
  const cookie = "monland=" + (await signed_in()) + "; monhive=" + (await signed_in());
  await Owner.http(new Request("http://127.0.0.1:8788/api/logout", { method: "POST", headers: { cookie } }));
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

test("a device is signed in by the owner typing the code it shows, and its link opens no browser's sign-in", async () => {
  const key = "k".repeat(43);
  const asked = await Owner.http(new Request("http://127.0.0.1:8788/api/login", { method: "POST", body: JSON.stringify({ key, what: "the device box" }) }));
  const link: unknown = await asked?.json();
  const [ticket, code] = [text_of(get(link, "ticket")), text_of(get(link, "code"))];
  const owner = "monland=" + (await signed_in());
  const signed = () => Owner.is(new Request(URL, { headers: { authorization: "Bearer " + key } }));

  expect(await (await typed({ t: ticket, code: wrong(code) }, owner))?.text()).toContain("That code didn't match.");
  expect(await (await typed({ t: ticket, code }))?.text()).toContain("This sign-in link expired");
  expect(signed()).toBe(false);
  expect(await (await typed({ t: ticket, code }, owner))?.text()).toContain("go back to the device box.");
  expect(signed()).toBe(true);
});

test("a device's login lets no other login in, and one named a browser that a browser lets in is no browser", async () => {
  const browser = await signed_in();
  const joins = async (as: string, what: string) => {
    const key = crypto.randomUUID().repeat(2);
    const asked = await Owner.http(new Request("http://127.0.0.1:8788/api/login", { method: "POST", body: JSON.stringify({ key, what }) }));
    const { ticket, code } = z.object({ ticket: z.string(), code: z.string() }).parse(await asked?.json());
    await Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", headers: { cookie: "monland=" + as }, body: new URLSearchParams({ t: ticket, code }) }));
    const req = new Request(URL, { headers: { cookie: "monland=" + key } });
    return { key, is: Owner.is(req), browser: Owner.browser(req) };
  };
  const device = await joins(browser, "a browser");

  expect(device).toMatchObject({ is: true, browser: false });
  expect(await joins(device.key, "a browser")).toMatchObject({ is: false, browser: false });
});

test("a login that names itself as a browser reads, whatever its capitals, spaces and punctuation, is a device on the confirm page and in the logins", async () => {
  const cookie = "monland=" + (await signed_in());
  const shown = async (what: string) => {
    const asked = await Owner.http(new Request("http://127.0.0.1:8788/api/login", { method: "POST", body: JSON.stringify({ key: crypto.randomUUID().repeat(2), what }) }));
    const { ticket, code } = z.object({ ticket: z.string(), code: z.string() }).parse(await asked?.json());
    const page = await (await Owner.http(new Request("http://127.0.0.1:8788/auth?t=" + ticket, { headers: { cookie } })))?.text();
    await typed({ t: ticket, code }, cookie);
    const log = spyOn(console, "log").mockImplementation(() => {});
    await Owner.logins();
    const line = String(log.mock.calls.at(-2)?.[0]);
    log.mockRestore();
    return [/<h1>(.*)<\/h1>/.exec(page ?? "")?.[1], line.replace(/^ *\d+\. | signed in .*$/g, "")];
  };

  for (const what of ["A Browser", " a browser", "a browser ", "a  browser", "é a browser", "a browser.", "(a-browser)"]) {
    expect([what, ...(await shown(what))]).toEqual([what, "Sign in a device", "-        " + "a device".padEnd(32)]);
  }
  expect(await shown(" the  device box ")).toEqual(["Sign in the device box", "device   " + "the device box".padEnd(32)]);
});
