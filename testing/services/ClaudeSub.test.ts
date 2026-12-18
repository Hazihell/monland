import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { ClaudeSub } from "../../ClaudeSub.ts";
import * as config from "../../Config.ts";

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

  const env = ClaudeSub.env(path.join(DIR, "claude-quiet"));
  expect([env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, env.DISABLE_TELEMETRY, env.DO_NOT_TRACK, env.ANTHROPIC_MODEL]).toEqual(["1", "7", "true", undefined]);
});

function troop(args: string[], stdin = "", env: Record<string, string> = {}): { code: number | null; out: string; err: string } {
  const p = Bun.spawnSync(["bun", path.resolve(import.meta.dir, "../../Cli.ts"), "serve", "claude", ...args], { env: { ...process.env, ...env }, stdin: Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

// a browser sign-in of Claude Code's in an account's folder, as `claude
// auth login` keeps it, its fixed end at ends; ended: as Claude Code
// leaves it once that's past
function browser_signed(account: string, ends: number, ended = false): void {
  const dir = path.join(DIR, "claude-" + account);
  fs.mkdirSync(dir);
  const tokens = ended ? { accessToken: "", refreshToken: "", loginEnded: "time_limit" } : { accessToken: "sk-ant-oat01-test-" + account, refreshToken: "sk-ant-ort01-test-" + account, expiresAt: 4102444800000 };
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { ...tokens, refreshTokenExpiresAt: ends, scopes: ["user:inference", "user:profile", "user:sessions:claude_code", "user:mcp_servers"], subscriptionType: "max" } }));
  fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "f0e1d2c3-0000-4000-8000-000000000001", emailAddress: "tester@example.com", organizationUuid: "f0e1d2c3-0000-4000-8000-000000000001" } }));
}

test("a long-lived token given on stdin is kept, private and never shown, as the sign-in Claude Code runs with on the personal account and another, which then counts as signed in; signing out drops it", () => {
  const login = troop(["login", "--token", "--account", "lasting"], " sk-ant-oat01-test-abc\n");
  const kept = path.join(DIR, "claude-lasting", ".montroop-token");
  expect(login.code).toBe(0);
  expect(login.out).toContain("Signed in to Claude (account lasting) with a long-lived token, kept since ");
  expect(login.out).toContain("It can't tell the account's email or plan, and runs without its claude.ai connectors.");
  expect(login.out + login.err).not.toContain("sk-ant-oat01-test-abc");
  expect(fs.readFileSync(kept, "utf8")).toBe("sk-ant-oat01-test-abc");
  expect(fs.statSync(kept).mode & 0o777).toBe(0o600);
  expect(ClaudeSub.env(path.join(DIR, "claude-lasting"))).toMatchObject({ CLAUDE_CONFIG_DIR: path.join(DIR, "claude-lasting"), CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-test-abc" });
  expect(config.claude_accounts()).toContain("lasting");
  expect(troop(["login", "--token"], "sk-ant-oat01-test-own").code).toBe(0);
  expect(ClaudeSub.env(OWN).CLAUDE_CODE_OAUTH_TOKEN).toBe("sk-ant-oat01-test-own");

  const logout = troop(["logout", "--account", "lasting"]);
  expect(logout.out).toContain("Removed its long-lived token.");
  expect(fs.existsSync(kept)).toBe(false);
  expect(troop(["status", "--account", "lasting"])).toMatchObject({ code: 1, out: "Not signed in to Claude (account lasting).\n" });
  expect(config.claude_accounts()).not.toContain("lasting");
});

test("anything but a token claude setup-token makes is refused, unshown, and nothing kept: an API key is pointed to Settings", () => {
  for (const [given, says] of [["sk-ant-api03-test-key", "troop: that's an API key, not a sign-in: set it as the Anthropic key in Settings, for claude-api. Nothing was saved.\n"], ["sk-ant-oat01-test-abc def", "troop: that isn't a token `claude setup-token` makes (sk-ant-oat01-...). Nothing was saved.\n"], ["", "troop: that isn't a token `claude setup-token` makes (sk-ant-oat01-...). Nothing was saved.\n"]]) {
    expect(troop(["login", "--token", "--account", "refused"], given)).toEqual({ code: 1, out: "", err: says });
    expect(fs.existsSync(path.join(DIR, "claude-refused"))).toBe(false);
  }
});

test("a browser sign-in's status tells when it ends, and within a week how to sign in for a year", () => {
  browser_signed("soon", Date.now() + 3 * 864e5 - 60e3);
  browser_signed("later", Date.UTC(2099, 0, 31, 12));

  const soon = troop(["status", "--account", "soon"]);
  expect(soon.code).toBe(0);
  expect(soon.out).toMatch(/^Signed in to Claude \(account soon\) as tester@example\.com \(max plan\); sign-in in .+\. Its browser sign-in ends \d{4}-\d\d-\d\d\.\nClaude's browser sign-in \(account soon\) ends in 3 days, on \d{4}-\d\d-\d\d: `troop serve claude login --token --account soon` on the server signs it in for a year\.\n$/);
  expect(troop(["status", "--account", "later"])).toEqual({ code: 0, out: "Signed in to Claude (account later) as tester@example.com (max plan); sign-in in " + path.join(DIR, "claude-later") + ". Its browser sign-in ends 2099-01-31.\n", err: "" });
});

test("an ended browser sign-in's status says when it ended and how to sign in again, for a year first, also before Claude Code marks it ended", () => {
  browser_signed("old", Date.UTC(2026, 10, 30, 12), true);
  browser_signed("lapsed", Date.UTC(2026, 10, 30, 12));

  for (const account of ["old", "lapsed"]) {
    expect(troop(["status", "--account", account])).toEqual({ code: 1, out: "Not signed in to Claude (account " + account + "): its browser sign-in ended 2026-11-30. Sign in again with `troop serve claude login --token --account " + account + "`, for a year, or `troop serve claude login --account " + account + "`, in the browser.\n", err: "" });
  }
});

test("a browser sign-in made over a kept token replaces it, and one that fails leaves it", () => {
  const claude = path.join(DIR, "claude-stub");
  fs.writeFileSync(claude, "#!/bin/sh\nexit $STUB_EXIT\n", { mode: 0o755 });
  const kept = path.join(DIR, "claude-switch", ".montroop-token");
  troop(["login", "--token", "--account", "switch"], "sk-ant-oat01-test-switch");

  expect(troop(["login", "--account", "switch"], "", { TROOP_CLAUDE: claude, STUB_EXIT: "1" })).toMatchObject({ code: 1, out: "" });
  expect(fs.readFileSync(kept, "utf8")).toBe("sk-ant-oat01-test-switch");
  expect(troop(["login", "--account", "switch"], "", { TROOP_CLAUDE: claude, STUB_EXIT: "0" })).toMatchObject({ code: 0, out: "Removed its long-lived token.\n" });
  expect(fs.existsSync(kept)).toBe(false);
});
