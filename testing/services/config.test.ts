import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { DIR } from "../home.ts";

const ROOT = path.resolve(import.meta.dir, "../..");

type Ran = { code: number; out: string; err: string };

async function ran(cmd: string[], env: Record<string, string>, cwd = ROOT): Promise<Ran> {
  const p = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

// a data folder holding config.json, its text or what it says
function folder(config: object | string): string {
  const dir = fs.mkdtempSync(path.join(DIR, "data-"));
  fs.writeFileSync(path.join(dir, "config.json"), typeof config === "string" ? config : JSON.stringify(config));
  return dir;
}

// a command that reads the settings and ends
async function started(config: object | string, env: Record<string, string> = {}): Promise<Ran> {
  return await ran(["bun", path.join(ROOT, "ops/cli.ts"), "serve", "chatgpt", "status"], { MONHIVE_DIR: folder(config), ...env });
}

const REFUSED: Array<[string, object | string, Record<string, string>, string]> = [
  ["an empty data folder", {}, { MONHIVE_DIR: "" }, "MONHIVE_DIR is empty: give it a path, or unset it"],
  ["a server's address that's none", {}, { MONHIVE_URL: "localhost:8788" }, "MONHIVE_URL needs a server's address: http://… or https://…"],
  ["a service that's none", {}, { MONHIVE_SERVICE: "both" }, "MONHIVE_SERVICE needs serve or device"],
  ["a supervisor that's no process", {}, { MONHIVE_SUPERVISOR: "me" }, "MONHIVE_SUPERVISOR needs a process id"],
];

for (const [what, config, env, why] of REFUSED) {
  test.concurrent("a setting Monhive can't use is refused at the start by its name: " + what + " (" + why.split(" ")[0] + ")", async () => {
    expect(await started(config, env)).toEqual({ code: 1, out: "", err: "monhive: " + why + "\n" });
  });
}

test.concurrent("a data folder named by ~ alone is the home folder, for the server as for a device", async () => {
  const home = fs.mkdtempSync(path.join(DIR, "home-"));
  const cwd = fs.mkdtempSync(path.join(DIR, "cwd-"));
  const { out } = await ran(["bun", path.join(ROOT, "ops/cli.ts"), "serve", "logins"], { HOME: home, MONHIVE_DIR: "~" }, cwd);
  expect(out).toBe("No logins.\n");
  expect([fs.existsSync(path.join(home, "monhive.db")), fs.readdirSync(cwd)]).toEqual([true, []]);
});
