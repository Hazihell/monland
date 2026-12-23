import { expect, test } from "bun:test";
import * as path from "node:path";

const CLI = path.resolve(import.meta.dir, "../../ops/cli.ts");

test("help asked of monland update, however asked, prints its subcommands", () => {
  for (const args of [["update", "help"], ["update", "--help"], ["update", "-h"], ["help", "update"], ["update", "apply", "--help"]]) {
    const p = Bun.spawnSync(["bun", CLI, ...args]);
    const out = p.stdout.toString();
    for (const use of ["monland update check", "monland update apply [sdk[=VERSION]] [--dry-run]", "monland update apply current", "monland update apply --resume", "monland update rollback", "monland update gate"]) {
      expect(out).toContain(use);
    }
    expect(p.exitCode).toBe(0);
  }
});
