import "../home.ts";
import { expect, spyOn, test } from "bun:test";
import { Owner } from "../../core/auth/auth.ts";

const URL = "http://127.0.0.1:8788/api/mons";

async function signed_in(): Promise<string> {
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  const res = await Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", body: new URLSearchParams({ code, to: "/" }) }));
  return /^monhive=([^;]+)/.exec(res?.headers.get("set-cookie") ?? "")?.[1] ?? "";
}

test("a login's token under the cookie of the app's old name signs nothing in", async () => {
  const value = await signed_in();
  expect(Owner.is(new Request(URL, { headers: { cookie: "monhive=" + value } }))).toBe(true);
  expect(Owner.is(new Request(URL, { headers: { cookie: "montroop=" + value } }))).toBe(false);
});

test("signing out clears the cookie and the login", async () => {
  const value = await signed_in();
  const res = await Owner.http(new Request("http://127.0.0.1:8788/api/logout", { method: "POST", headers: { cookie: "monhive=" + value } }));
  expect(res?.headers.getSetCookie()).toEqual(["monhive=; Path=/; Max-Age=0"]);
  expect(Owner.is(new Request(URL, { headers: { cookie: "monhive=" + value } }))).toBe(false);
});
