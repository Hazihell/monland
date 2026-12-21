import "../home.ts";
import { expect, spyOn, test } from "bun:test";
import { Owner } from "../../core/auth/Owner.ts";

const URL = "http://127.0.0.1:8788/api/mons";

async function signed_in(): Promise<string> {
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  const res = await Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", body: new URLSearchParams({ code, to: "/" }) }));
  return /^monhive=([^;]+)/.exec(res?.headers.get("set-cookie") ?? "")?.[1] ?? "";
}

test("a browser signed in under the old montroop cookie stays signed in and gets the monhive cookie in its place", async () => {
  const value = await signed_in();
  const old = new Request(URL, { headers: { cookie: "montroop=" + value } });
  expect(Owner.is(old)).toBe(true);
  const swapped = Owner.renamed(old, new Response("ok"));
  expect(await swapped.text()).toBe("ok");
  expect(swapped.headers.getSetCookie()).toEqual(["monhive=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000", "montroop=; Path=/; Max-Age=0"]);
  const next = new Request(URL, { headers: { cookie: "monhive=" + value } });
  expect(Owner.is(next)).toBe(true);
  expect(Owner.renamed(next, new Response("ok")).headers.getSetCookie()).toEqual([]);
});

test("an old montroop cookie that no login has is turned away and not swapped", () => {
  const old = new Request(URL, { headers: { cookie: "montroop=not-a-login" } });
  expect(Owner.is(old)).toBe(false);
  expect(Owner.renamed(old, new Response("sign in first", { status: 401 })).headers.getSetCookie()).toEqual([]);
});

test("signing out under the old montroop cookie signs the browser out and clears both cookies", async () => {
  const value = await signed_in();
  const old = new Request("http://127.0.0.1:8788/api/logout", { method: "POST", headers: { cookie: "montroop=" + value } });
  const res = await Owner.http(old);
  expect(res?.headers.getSetCookie()).toEqual(["monhive=; Path=/; Max-Age=0", "montroop=; Path=/; Max-Age=0"]);
  expect(Owner.is(new Request(URL, { headers: { cookie: "monhive=" + value } }))).toBe(false);
});
