import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../..");

type Ran = { code: number; out: string; err: string };

async function ran(cmd: string[], env: Record<string, string>, cwd = ROOT): Promise<Ran> {
  const p = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

function folder(config: object | string): string {
  const dir = fs.mkdtempSync(path.join(DIR, "data-"));
  fs.writeFileSync(path.join(dir, "config.json"), typeof config === "string" ? config : JSON.stringify(config));
  return dir;
}

async function started(config: object | string, env: Record<string, string> = {}): Promise<Ran> {
  return await ran(["bun", path.join(ROOT, "ops/cli.ts"), "serve", "chatgpt", "status"], { MONHIVE_DIR: folder(config), ...env });
}

const PROFILE = "needs, for each profile, a name (up to 60 characters, no \":\") and one to 20 models, and at most 50 profiles";

const REFUSED: Array<[string, object | string, Record<string, string>, string]> = [
  ["text that isn't JSON, which may hold a secret", "{ \"mcp\": Bearer0secret }", {}, "config.json is no JSON"],
  ["a list for a text", { vendors: ["claude-api"] }, {}, "config.json's vendors needs text or a number"],
  ["true for on", { thinking: true }, {}, "config.json's thinking needs text or a number"],
  ["a word that's neither on nor off", { thinking: "yes" }, {}, "thinking is neither on nor off: yes"],
  ["the same from a variable", {}, { MONHIVE_THINKING: "yes" }, "MONHIVE_THINKING is neither on nor off: yes"],
  ["a size that's no number", { media_mb: "lots" }, {}, "config.json's media_mb needs a number of MB, more than 0"],
  ["the same from a variable", {}, { MONHIVE_MEDIA_MB: "-5" }, "MONHIVE_MEDIA_MB needs a number of MB, more than 0"],
  ["a number for a path", { claude: 5 }, {}, "config.json's claude needs a path, as text"],
  ["one name for a list of servers", { mcp_off: "files" }, {}, "config.json's mcp_off needs a list of names"],
  ["a number for a profile's model", { profiles: { work: [5] } }, {}, "config.json's profiles " + PROFILE],
  ["profiles that aren't JSON", {}, { MONHIVE_PROFILES: "work=sonnet" }, "MONHIVE_PROFILES " + PROFILE],
  ["days that are no number, from a variable", {}, { MONHIVE_ARCHIVE_DAYS: "soon" }, "MONHIVE_ARCHIVE_DAYS is no whole number of days (0: never): soon"],
  ["an empty data folder", {}, { MONHIVE_DIR: "" }, "MONHIVE_DIR is empty: give it a value, or unset it"],
  ["an empty server's address", {}, { MONHIVE_URL: "" }, "MONHIVE_URL is empty: give it a value, or unset it"],
  ["a service that's none", {}, { MONHIVE_SERVICE: "both" }, "MONHIVE_SERVICE needs serve or device"],
  ["a supervisor that's no process", {}, { MONHIVE_SUPERVISOR: "me" }, "MONHIVE_SUPERVISOR needs a process id"],
];

for (const [what, config, env, why] of REFUSED) {
  test.concurrent("a setting Monhive can't use is refused at the start by its name: " + what + " (" + why.split(" ")[0] + ")", async () => {
    expect(await started(config, env)).toEqual({ code: 1, out: "", err: "monhive: " + why + "\n" });
  });
}

test.concurrent("numbers, a null for a setting left alone, and keys Monhive doesn't know are taken", async () => {
  expect(await started({ archive_days: 2, worktree_days: "5", media_mb: 10, thinking: null, profiles: null, mcp_off: null, owner: "someone" })).toMatchObject({ out: "Not signed in to ChatGPT.\n", err: "" });
});

test.concurrent("a variable sets a setting over config.json's", async () => {
  const show = "const { Settings } = await import('./features/team-admin/team-admin.ts'); const row = Settings.page().settings.find((r) => r.key === 'archive_days'); console.log(row.value, row.from);";
  const { out } = await ran(["bun", "-e", show], { MONHIVE_DIR: folder({ archive_days: "7" }), MONHIVE_ARCHIVE_DAYS: "1" });
  expect(out).toBe("1 env\n");
});

test.concurrent("a server started on a config that says thinking off keeps it off, and shows it where the config says nothing", async () => {
  const show = "const config = await import('./core/config/config.ts'); console.log(config.section('chat').thinking);";
  const [off, unsaid] = await Promise.all([{ thinking: "off" }, { archive_days: "7" }].map((c) => ran(["bun", "-e", show], { MONHIVE_DIR: folder(c) })));
  expect([off?.out, unsaid?.out]).toEqual(["false\n", "true\n"]);
});

test.concurrent("a data folder named by ~ alone is the home folder, for the server as for a device", async () => {
  const home = fs.mkdtempSync(path.join(DIR, "home-"));
  const cwd = fs.mkdtempSync(path.join(DIR, "cwd-"));
  const { out } = await ran(["bun", path.join(ROOT, "ops/cli.ts"), "serve", "logins"], { HOME: home, MONHIVE_DIR: "~" }, cwd);
  expect(out).toBe("No logins.\n");
  expect([fs.existsSync(path.join(home, "monhive.db")), fs.readdirSync(cwd)]).toEqual([true, []]);
});
