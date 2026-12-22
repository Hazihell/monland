import "../home.ts";
import { expect, test } from "bun:test";
import * as config from "../../core/config/config.ts";
import { Settings } from "../../features/team-admin/team-admin.ts";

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

  process.env.MONHIVE_ARCHIVE_DAYS = "1";
  config.config_reload();
  expect(config.ARCHIVE_DAYS).toBe(1);
  delete process.env.MONHIVE_ARCHIVE_DAYS;
});

test("a model with a part too many is refused and changes nothing", async () => {
  expect(await save({ default_model: "claude-api:sonnet-5.6:medium:slow:low" })).toEqual({ status: 400, body: { error: "claude-api:sonnet-5.6:medium:slow:low isn't offered by the vendors and models checked: pick another.", key: "default_model" } });
  expect(shown("default_model")?.value).toBe("claude-api:sonnet-5.6:medium:slow");
});
