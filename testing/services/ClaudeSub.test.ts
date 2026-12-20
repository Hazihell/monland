import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { ClaudeSub } from "../../ClaudeSub.ts";

// the owner's own Claude Code folder, in the test's home (home.ts)
const OWN = path.join(DIR, ".claude");

test("the personal account runs Claude Code on its own default folder, with no config folder of Montroop's", () => {
  expect(ClaudeSub.home(OWN)).toEqual({});
});

test("another account runs on its own folder, on the owner's settings, instructions, rules and skills, but its own instructions win", () => {
  fs.mkdirSync(path.join(OWN, "skills", "a-skill"), { recursive: true });
  fs.mkdirSync(path.join(OWN, "rules"), { recursive: true });
  fs.writeFileSync(path.join(OWN, "rules", "models.md"), "Owner's always-on rule.");
  fs.writeFileSync(path.join(OWN, "settings.json"), "{\"autoCompactWindow\":350000}");
  fs.writeFileSync(path.join(OWN, "CLAUDE.md"), "Owner's rule.");
  const work = path.join(DIR, "claude-work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "CLAUDE.md"), "Its own rule.");

  expect(ClaudeSub.home(work)).toEqual({ CLAUDE_CONFIG_DIR: work });
  expect(fs.readFileSync(path.join(work, "settings.json"), "utf8")).toBe("{\"autoCompactWindow\":350000}");
  expect(fs.readdirSync(path.join(work, "skills"))).toEqual(["a-skill"]);
  expect(fs.readFileSync(path.join(work, "rules", "models.md"), "utf8")).toBe("Owner's always-on rule.");
  expect(fs.readFileSync(path.join(work, "CLAUDE.md"), "utf8")).toBe("Its own rule.");
  expect(fs.existsSync(path.join(work, "hooks"))).toBe(false);
});

test("the owner's settings' word to Claude Code to send nothing beyond its model calls holds for a mon's on any account, and nothing else in their env steers it", () => {
  fs.writeFileSync(path.join(OWN, "settings.json"), JSON.stringify({ env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: 7, DO_NOT_TRACK: true, ANTHROPIC_MODEL: "claude-opus-4" } }));

  // a Claude Code that prints the environment it runs in
  const printer = path.join(DIR, "claude-env.sh");
  fs.writeFileSync(printer, "#!/bin/sh\nenv\n", { mode: 0o755 });
  fs.writeFileSync(path.join(DIR, "config.json"), JSON.stringify({ claude: printer }));
  try {
    const env = new Map(status("quiet").out.trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
    expect(["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_TELEMETRY", "DO_NOT_TRACK", "ANTHROPIC_MODEL"].map((k) => env.get(k))).toEqual(["1", "7", "true", undefined]);
  } finally {
    fs.rmSync(path.join(DIR, "config.json"));
  }
});

function status(account: string): { code: number | null; out: string; err: string } {
  const p = Bun.spawnSync(["bun", path.resolve(import.meta.dir, "../../Cli.ts"), "serve", "claude", "status", "--account", account], { env: process.env, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

function browser_signed(account: string, ends: number, ended = false): void {
  const dir = path.join(DIR, "claude-" + account);
  fs.mkdirSync(dir);
  const tokens = ended ? { accessToken: "", refreshToken: "", loginEnded: "time_limit" } : { accessToken: "sk-ant-oat01-test-" + account, refreshToken: "sk-ant-ort01-test-" + account, expiresAt: 4102444800000 };
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { ...tokens, refreshTokenExpiresAt: ends, scopes: ["user:inference", "user:profile", "user:sessions:claude_code", "user:mcp_servers"], subscriptionType: "max" } }));
  fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "f0e1d2c3-0000-4000-8000-000000000001", emailAddress: "tester@example.com", organizationUuid: "f0e1d2c3-0000-4000-8000-000000000001" } }));
}

test("a browser sign-in's status tells when it ends", () => {
  browser_signed("later", Date.UTC(2099, 0, 31, 12));

  expect(status("later")).toEqual({ code: 0, out: "Signed in to Claude (account later) as tester@example.com (max plan); sign-in in " + path.join(DIR, "claude-later") + ". It ends 2099-01-31.\n", err: "" });
});

test("an ended browser sign-in's status says when it ended and how to sign in again, also before Claude Code marks it ended", () => {
  browser_signed("old", Date.UTC(2026, 10, 30, 12), true);
  browser_signed("lapsed", Date.UTC(2026, 10, 30, 12));

  for (const account of ["old", "lapsed"]) {
    expect(status(account)).toEqual({ code: 1, out: "Not signed in to Claude (account " + account + "): its sign-in ended 2026-11-30. Sign in again in Montroop's Settings, or with `troop serve claude login --account " + account + "` here.\n", err: "" });
  }
});
