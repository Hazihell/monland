import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, repo } from "../rig.ts";

const CLI = path.resolve(import.meta.dir, "../../ops/cli.ts");

// a clone whose main holds the CLI, checked out at main's older commit,
// from before the CLI was there
function behind(): string {
  const r = repo();
  const old = git(r, "rev-parse", "HEAD");
  fs.mkdirSync(path.join(r, "ops"));
  fs.writeFileSync(path.join(r, "ops/cli.ts"), "");
  git(r, "add", ".");
  git(r, "commit", "-qm", "the CLI");
  git(r, "checkout", "-q", "--detach", old);
  return r;
}

function check(src: string, base: string): { code: number | null; err: string } {
  const p = Bun.spawnSync(["bun", CLI, "update", "check", "--src", src, "--base", base], { env: { ...process.env, MONHIVE_UPDATES: path.join(DIR, "updates") }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, err: p.stderr.toString() };
}

test("a clone is taken for the branch it builds, whatever its own checkout holds", () => {
  const r = behind();
  expect(check(r, "main")).toEqual({ code: 0, err: "" });
  expect(fs.readFileSync(path.join(DIR, "updates/src"), "utf8")).toBe(r + "\n");
});

test("a clone whose branch to build has no Monhive is refused, though its checkout has one", () => {
  const r = behind();
  git(r, "checkout", "-q", "main");
  git(r, "branch", "-q", "old", "HEAD~1");
  expect(check(r, "old")).toEqual({ code: 1, err: "monhive update: no Monhive clone at " + r + ": give it with --src DIR (it is remembered)\n" });
});
