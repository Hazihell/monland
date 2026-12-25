import { afterAll, beforeAll, expect, test } from "bun:test";
import { down, Monland } from "../rig.ts";

let k: Monland;

beforeAll(async () => {
  k = await Monland.up();
});

afterAll(down);

const CALLS = [["GET", "/0123abcd"], ["POST", "/0123abcd/say"], ["POST", "/0123abcd/stop"], ["POST", "/0123abcd/archive"], ["POST", "/0123abcd/resume"]];

test("a page on another port of the same host can't open the owner's socket", async () => {
  const opened = (origin?: string) => new Promise<boolean>((ok) => {
    const ws = k.link("&mon=" + k.mon, origin === undefined ? {} : { origin });
    ws.onopen = () => [ws.close(), ok(true)];
    ws.onerror = () => ok(false);
  });
  expect([await opened(), await opened(k.url), await opened("http://127.0.0.1:1"), await opened("http://127.0.0.1")]).toEqual([true, true, false, false]);
});

test("the sessions' calls answer only the signed-in owner; a malformed sign-in cookie reads as signed out", async () => {
  const stranger = "0".repeat(43);
  for (const [method, p] of CALLS) {
    for (const cookie of ["", "monland=" + stranger, "monland=%E0%A4%A"]) {
      const res = await fetch(k.url + "/api/submons" + p, { method, headers: { cookie, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify({ text: "hello", request: "r-1", force: true }) : undefined });
      expect([method, p, cookie, res.status]).toEqual([method, p, cookie, 401]);
    }
  }
});
