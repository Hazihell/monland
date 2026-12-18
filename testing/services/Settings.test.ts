import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as config from "../../Config.ts";
import { Settings } from "../../Settings.ts";

async function save(set: Record<string, string>): Promise<{ status: number; body: object }> {
  const req = new Request("http://127.0.0.1/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: Settings.page().version, set }) });
  const out = await Settings.save(req);
  return { status: out.status, body: out.body };
}

function shown(key: string): { value: string; def: string } | undefined {
  const row = Settings.page().settings.find((r) => r.key === key);
  return row === undefined ? undefined : { value: row.value, def: row.def };
}

test("a submon is archived after 3 idle days and a scratch worktree removed after 14, unless set to other whole days, 0 for never; any other value is refused and changes nothing", async () => {
  expect([config.ARCHIVE_DAYS, config.WORKTREE_DAYS, shown("archive_days"), shown("worktree_days")]).toEqual([3, 14, { value: "3", def: "3" }, { value: "14", def: "14" }]);

  expect((await save({ archive_days: "7", worktree_days: "0" })).status).toBe(200);
  expect([config.ARCHIVE_DAYS, config.WORKTREE_DAYS]).toEqual([7, 0]);

  for (const bad of ["-1", "2.5", "soon"]) {
    expect(await save({ archive_days: bad })).toEqual({ status: 400, body: { error: "archive_days is no whole number of days (0: never): " + bad + ".", key: "archive_days" } });
  }
  expect(await save({ worktree_days: "a week" })).toEqual({ status: 400, body: { error: "worktree_days is no whole number of days (0: never): a week.", key: "worktree_days" } });
  expect([config.ARCHIVE_DAYS, config.WORKTREE_DAYS]).toEqual([7, 0]);

  process.env.TROOP_ARCHIVE_DAYS = "1";
  config.config_reload();
  expect(config.ARCHIVE_DAYS).toBe(1);
  delete process.env.TROOP_ARCHIVE_DAYS;
});

test("the settings page tells of a Claude account whose browser sign-in ends within a week or has ended, with how to sign it in for a year, and of none further off", () => {
  for (const [account, days] of [["soon", 3], ["later", 8]] as const) {
    const dir = path.join(DIR, "claude-" + account);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-test-" + account, refreshToken: "sk-ant-ort01-test-" + account, expiresAt: 4102444800000, refreshTokenExpiresAt: Date.now() + days * 864e5 - 60e3 } }));
  }
  fs.mkdirSync(path.join(DIR, "claude-old"));
  fs.writeFileSync(path.join(DIR, "claude-old", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "", refreshTokenExpiresAt: Date.UTC(2026, 10, 30, 12), loginEnded: "time_limit" } }));

  const ending = Settings.page().ending;
  expect(ending).toHaveLength(2);
  expect(ending[0]).toBe("Claude's browser sign-in (account old) ended on 2026-11-30: `troop serve claude login --token --account old` on the server signs it in for a year");
  expect(ending[1]).toMatch(/^Claude's browser sign-in \(account soon\) ends in 3 days, on \d{4}-\d\d-\d\d: `troop serve claude login --token --account soon` on the server signs it in for a year$/);
});
