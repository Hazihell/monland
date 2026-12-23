import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, repo } from "../rig.ts";

const CLI = path.resolve(import.meta.dir, "../../ops/cli.ts");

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
  const p = Bun.spawnSync(["bun", CLI, "update", "check", "--src", src, "--base", base], { env: { ...process.env, MONLAND_UPDATES: path.join(DIR, "updates") }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, err: p.stderr.toString() };
}

test("a clone is taken for the branch it builds, whatever its own checkout holds", () => {
  const r = behind();
  expect(check(r, "main")).toEqual({ code: 0, err: "" });
  expect(fs.readFileSync(path.join(DIR, "updates/src"), "utf8")).toBe(r + "\n");
});

test("a clone whose branch to build has no Monland is refused, though its checkout has one", () => {
  const r = behind();
  git(r, "checkout", "-q", "main");
  git(r, "branch", "-q", "old", "HEAD~1");
  expect(check(r, "old")).toEqual({ code: 1, err: "monland update: no Monland clone at " + r + ": give it with --src DIR (it is remembered)\n" });
});

function candidate(dir: string): string {
  fs.mkdirSync(path.join(dir, "ops"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "ops/cli.ts"), 'console.log("candidate " + process.argv.slice(2).join(" ") + " in " + process.env.MONLAND_GATE);\n');
  return dir;
}

function gate(env: Record<string, string>, ...dir: string[]): { code: number | null; out: string } {
  const { MONLAND_GATE: _, ...rest } = process.env;
  const p = Bun.spawnSync(["bun", CLI, "update", "gate", ...dir], { env: { ...rest, MONLAND_UPDATES: path.join(DIR, "updates"), ...env }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

test("the cache gate runs the candidate's own CLI on the candidate", () => {
  const d = candidate(fs.mkdtempSync(path.join(DIR, "candidate-")));
  expect(gate({}, d)).toEqual({ code: 0, out: "candidate update gate in " + d + "\n" });
});

test("the cache gate's default candidate is the clone as checked out, whatever its origin names", () => {
  const r = candidate(repo());
  git(r, "add", ".");
  git(r, "commit", "-qm", "the CLI");
  expect(gate({ MONLAND_SRC: r })).toEqual({ code: 0, out: "candidate update gate in " + r + "\n" });
});
