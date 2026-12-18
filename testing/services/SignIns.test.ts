import { DIR } from "../home.ts";
import { expect, jest, test } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as config from "../../Config.ts";
import { Owner } from "../../Owner.ts";
import { SignIns, type Whose } from "../../SignIns.ts";
import { decrypt, fake, tag, until } from "../rig.ts";

process.env.TROOP_VENDORS = "claude-sub";
config.config_reload();

const DAY = 864e5;

const OVER = { ok: false, why: "This sign-in is over: start it again." };

function signed_until(account: string, ends: number): void {
  const dir = path.join(DIR, "claude-" + account);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-test-" + account, refreshToken: "sk-ant-ort01-test-" + account, expiresAt: ends, refreshTokenExpiresAt: ends, scopes: ["user:inference", "user:profile"], subscriptionType: "max" } }));
}

function browser(): () => Promise<Array<Record<string, string>>> {
  const at = "/signin-" + tag();
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  Owner.open().query("insert into web_pushes values (?, ?, ?, ?)").run("https://push.example.net" + at, ua.getPublicKey().toString("base64url"), auth.toString("base64url"), "test");
  return async () => (await fake.pushes(at)).map((p) => JSON.parse(decrypt(Buffer.from(p.body, "base64"), ua, auth)) as Record<string, string>);
}

async function started(account: string): Promise<{ id: string; url: string }> {
  const out = await SignIns.start({ provider: "claude", account });
  if ("error" in out) {
    throw new Error(out.error);
  }
  return out;
}

async function code_at(url: string): Promise<string> {
  return /<code>([^<]+)<\/code>/.exec(await (await fetch(url)).text())?.[1] ?? "";
}

test("a sign-in's reminders reach the owner's browsers a week before it ends, a day before, and once it has, each once; a new sign-in's start over", async () => {
  const read = browser();
  const db = Owner.open();
  const ends = Date.parse("2027-03-01T12:00:00Z");
  const told = async () => (await read()).filter((m) => m.tag === "signin-claude-soon");
  signed_until("soon", ends);

  SignIns.remind(db, ends - 8 * DAY);
  SignIns.remind(db, ends - 7 * DAY);
  SignIns.remind(db, ends - 7 * DAY);
  await until("the week's reminder", async () => (await told()).length >= 1);
  SignIns.remind(db, ends - DAY);
  SignIns.remind(db, ends - DAY);
  await until("the day's reminder", async () => (await told()).length >= 2);
  SignIns.remind(db, ends + 60e3);
  SignIns.remind(db, ends + DAY);
  await until("the end's reminder", async () => (await told()).length >= 3);
  const later = Date.parse("2027-05-01T12:00:00Z");
  signed_until("soon", later);
  SignIns.remind(db, later - 7 * DAY);
  await until("the new sign-in's reminder", async () => (await told()).length >= 4);
  await Bun.sleep(300);

  expect(await told()).toEqual([
    { text: "Claude · soon: its sign-in ends in a week, on 2027-03-01. Tap to sign in again.", title: "Montroop", url: "/settings?signin=claude%3Asoon", tag: "signin-claude-soon" },
    { text: "Claude · soon: its sign-in ends within a day, on 2027-03-01. Tap to sign in again.", title: "Montroop", url: "/settings?signin=claude%3Asoon", tag: "signin-claude-soon" },
    { text: "Claude · soon: its sign-in has ended, so its mons get no reply. Tap to sign in again.", title: "Montroop", url: "/settings?signin=claude%3Asoon", tag: "signin-claude-soon" },
    { text: "Claude · soon: its sign-in ends in a week, on 2027-05-01. Tap to sign in again.", title: "Montroop", url: "/settings?signin=claude%3Asoon", tag: "signin-claude-soon" },
  ]);
});

test("a sign-in started again ends the one under way, whose code is then refused, and the new one's link gives the code that signs in", async () => {
  const first = await started("again");
  const second = await started("again");
  const signed: Whose[] = [];

  expect(await SignIns.code(first.id, await code_at(first.url), (w) => signed.push(w))).toEqual(OVER);
  expect(second.url).toStartWith("https://claude.ai/oauth/authorize?z-");
  expect(await SignIns.code(second.id, await code_at(second.url), (w) => signed.push(w))).toEqual({ ok: true });
  expect(signed).toEqual([{ provider: "claude", account: "again" }]);
  expect(SignIns.lines().find((l) => l.account === "again")?.state.$).toBe("in");
});

test("a sign-in left unused for 10 minutes is over", async () => {
  jest.useFakeTimers();
  try {
    const { id, url } = await started("idle");
    jest.advanceTimersByTime(10 * 60e3);

    expect(await SignIns.code(id, await code_at(url), () => {})).toEqual(OVER);
  } finally {
    jest.useRealTimers();
  }
});

test("a code cut short is refused before Claude Code sees it, and one claude.ai didn't give fails the sign-in with Claude Code's word", async () => {
  const cut = await started("wrong");
  const made = await started("wrong-too");

  expect(await SignIns.code(cut.id, "abc", () => {})).toEqual({ ok: false, why: "That isn't the whole code: copy all of it, with the # in the middle." });
  expect(await SignIns.code(made.id, "not-given#by-claude", () => {})).toEqual({ ok: false, why: "Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code." });
  expect(fs.existsSync(path.join(DIR, "claude-wrong-too", ".credentials.json"))).toBe(false);
});

test("an account whose refresh Claude Code was refused reads as signed out, though its end date is still ahead", () => {
  const dir = path.join(DIR, "claude-refused");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0, refreshTokenExpiresAt: Date.parse("2099-01-31T12:00:00Z"), scopes: ["user:inference", "user:profile"], subscriptionType: "max" } }));

  expect(SignIns.lines().find((l) => l.account === "refused")?.state).toEqual({ $: "out" });
});

test("a provider the install doesn't offer lists no sign-ins", () => {
  signed_until("unoffered", Date.parse("2099-01-31T12:00:00Z"));
  process.env.TROOP_VENDORS = "openai-api";
  config.config_reload();
  try {
    expect(SignIns.lines()).toEqual([]);
  } finally {
    process.env.TROOP_VENDORS = "claude-sub";
    config.config_reload();
  }
});
