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
  expect([config.section("cleanup").archive_days, config.section("cleanup").worktree_days, shown("archive_days"), shown("worktree_days")]).toEqual([3, 14, { value: "3", def: "3" }, { value: "14", def: "14" }]);

  expect((await save({ archive_days: "7", worktree_days: "0" })).status).toBe(200);
  expect([config.section("cleanup").archive_days, config.section("cleanup").worktree_days]).toEqual([7, 0]);

  for (const bad of ["-1", "2.5", "soon"]) {
    expect(await save({ archive_days: bad })).toEqual({ status: 400, body: { error: "archive_days is no whole number of days (0: never): " + bad + ".", key: "archive_days" } });
  }
  expect(await save({ worktree_days: "a week" })).toEqual({ status: 400, body: { error: "worktree_days is no whole number of days (0: never): a week.", key: "worktree_days" } });
  expect([config.section("cleanup").archive_days, config.section("cleanup").worktree_days]).toEqual([7, 0]);
});

test("a model with a part too many is refused and changes nothing", async () => {
  expect(await save({ default_model: "claude-api:sonnet-7.1:medium:slow:low" })).toEqual({ status: 400, body: { error: "claude-api:sonnet-7.1:medium:slow:low isn't offered by the vendors checked: pick another.", key: "default_model" } });
  expect(shown("default_model")?.value).toBe("claude-api:latest-default::slow");
});

test("thinking is shown until the user turns it off, and saving another setting leaves it unsaved", async () => {
  const thinking = (): object | undefined => Settings.page().settings.find((r) => r.key === "thinking");
  expect((await save({ archive_days: "5" })).status).toBe(200);
  expect(thinking()).toMatchObject({ value: "on", def: "on", from: "default" });
  expect(config.section("chat").thinking).toBe(true);

  expect((await save({ thinking: "off" })).status).toBe(200);
  expect((await save({ archive_days: "6" })).status).toBe(200);
  expect(thinking()).toMatchObject({ value: "off", from: "file" });
  expect(config.section("chat").thinking).toBe(false);
});
