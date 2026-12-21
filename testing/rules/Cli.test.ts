import { expect, test } from "bun:test";
import * as path from "node:path";

const CLI = path.resolve(import.meta.dir, "../../ops/Cli.ts");

test("help asked of monhive update, however asked, prints its subcommands", () => {
  for (const args of [["update", "help"], ["update", "--help"], ["update", "-h"], ["help", "update"], ["update", "apply", "--help"]]) {
    const p = Bun.spawnSync(["bun", CLI, ...args]);
    const out = p.stdout.toString();
    for (const use of ["monhive update check", "monhive update apply [sdk[=VERSION]] [--dry-run]", "monhive update apply current", "monhive update apply --resume", "monhive update rollback", "monhive update gate"]) {
      expect(out).toContain(use);
    }
    expect(p.exitCode).toBe(0);
  }
});
