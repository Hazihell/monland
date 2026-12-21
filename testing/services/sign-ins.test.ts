import { DIR } from "../home.ts";
import { expect, jest, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as config from "../../core/config/config.ts";
import type { Whose } from "../../protocol/model.ts";
import type { SignInLine as Line } from "../../protocol/app.ts";
import { SignIns } from "../../features/providers/providers.ts";

process.env.MONHIVE_VENDORS = "claude-sub";
config.config_reload();

const OVER = { error: "This sign-in is over: start it again." };

function signed_until(account: string, ends: number): void {
  const dir = path.join(DIR, "claude-" + account);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-test-" + account, refreshToken: "sk-ant-ort01-test-" + account, expiresAt: ends, refreshTokenExpiresAt: ends, scopes: ["user:inference", "user:profile"], subscriptionType: "max" } }));
}

async function api(p: string, body?: unknown, signed: (whose: Whose) => void = () => {}): Promise<unknown> {
  const req = new Request("http://127.0.0.1" + p, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
  return await (await SignIns.http(req, p, signed)).json();
}

async function lines(): Promise<Line[]> {
  return (await api("/api/signins")) as Line[];
}

async function started(account: string): Promise<{ id: string; url: string }> {
  const out = (await api("/api/signins", { provider: "claude", account })) as { id: string; url: string } | { error: string };
  if ("error" in out) {
    throw new Error(out.error);
  }
  return out;
}

async function code(id: string, text: string, signed?: (whose: Whose) => void): Promise<unknown> {
  return await api("/api/signins/code", { id, code: text }, signed);
}

async function code_at(url: string): Promise<string> {
  return /<code>([^<]+)<\/code>/.exec(await (await fetch(url)).text())?.[1] ?? "";
}

test("a sign-in started again ends the one under way, whose code is then refused, and the new one's link gives the code that signs in", async () => {
  const first = await started("again");
  const second = await started("again");
  const signed: Whose[] = [];

  expect(await code(first.id, await code_at(first.url), (w) => signed.push(w))).toEqual(OVER);
  expect(second.url).toStartWith("https://claude.ai/oauth/authorize?z-");
  expect(await code(second.id, await code_at(second.url), (w) => signed.push(w))).toEqual({});
  expect(signed).toEqual([{ provider: "claude", account: "again" }]);
  expect((await lines()).find((l) => l.account === "again")?.state.$).toBe("in");
});

test("a sign-in left unused for 10 minutes is over", async () => {
  jest.useFakeTimers();
  try {
    const { id, url } = await started("idle");
    jest.advanceTimersByTime(10 * 60e3);

    expect(await code(id, await code_at(url), () => {})).toEqual(OVER);
  } finally {
    jest.useRealTimers();
  }
});

test("a code cut short is refused before Claude Code sees it, and one claude.ai didn't give fails the sign-in with Claude Code's word", async () => {
  const cut = await started("wrong");
  const made = await started("wrong-too");

  expect(await code(cut.id, "abc", () => {})).toEqual({ error: "That isn't the whole code: copy all of it, with the # in the middle." });
  expect(await code(made.id, "not-given#by-claude", () => {})).toEqual({ error: "Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code." });
  expect(fs.existsSync(path.join(DIR, "claude-wrong-too", ".credentials.json"))).toBe(false);
});

test("an account whose refresh Claude Code was refused reads as signed out, though its end date is still ahead", async () => {
  const dir = path.join(DIR, "claude-refused");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0, refreshTokenExpiresAt: Date.parse("2099-01-31T12:00:00Z"), scopes: ["user:inference", "user:profile"], subscriptionType: "max" } }));

  expect((await lines()).find((l) => l.account === "refused")?.state).toEqual({ $: "out" });
});

test("a provider the install doesn't offer lists no sign-ins", async () => {
  signed_until("unoffered", Date.parse("2099-01-31T12:00:00Z"));
  process.env.MONHIVE_VENDORS = "openai-api";
  config.config_reload();
  try {
    expect(await lines()).toEqual([]);
  } finally {
    process.env.MONHIVE_VENDORS = "claude-sub";
    config.config_reload();
  }
});
