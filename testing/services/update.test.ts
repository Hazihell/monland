import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, repo } from "../rig.ts";
import { snapshot } from "../../core/disk/disk.ts";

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

test("the cache gate's candidate is the branch asked for, whatever the clone has checked out, and leaves no worktree behind", () => {
  const r = candidate(repo());
  fs.writeFileSync(path.join(r, "package.json"), '{ "name": "candidate" }');
  fs.writeFileSync(path.join(r, "node_modules/kept"), "");
  Bun.spawnSync(["bun", "install", "--cwd", r]);
  git(r, "add", "-f", ".");
  git(r, "commit", "-qm", "the CLI");
  git(r, "checkout", "-qb", "next");
  fs.writeFileSync(path.join(r, "ops/cli.ts"), 'console.log("next " + process.argv.slice(2).join(" "));\n');
  git(r, "commit", "-qam", "the next CLI");
  git(r, "checkout", "-q", "main");

  expect(gate({ MONLAND_SRC: r }, "--base", "next")).toEqual({ code: 0, out: "next update gate\n" });
  expect(gate({}, "--src", r, "--base", "next")).toEqual({ code: 0, out: "next update gate\n" });
  expect(git(r, "worktree", "list").split("\n")).toHaveLength(1);
});

test.each(["SIGINT", "SIGTERM"] as const)("the cache gate of a branch stopped with %s leaves no worktree behind", async (sig) => {
  const r = candidate(repo());
  fs.writeFileSync(path.join(r, "package.json"), '{ "name": "candidate" }');
  fs.writeFileSync(path.join(r, "node_modules/kept"), "");
  fs.writeFileSync(path.join(r, "ops/cli.ts"), 'console.log("running"); await Bun.sleep(20e3);\n');
  Bun.spawnSync(["bun", "install", "--cwd", r]);
  git(r, "add", "-f", ".");
  git(r, "commit", "-qm", "the CLI");
  const { MONLAND_GATE: _, ...env } = process.env;
  const p = Bun.spawn(["bun", CLI, "update", "gate", "--src", r, "--base", "main"], { env: { ...env, MONLAND_UPDATES: path.join(DIR, "updates") }, stdout: "pipe", stderr: "ignore", detached: true });
  await p.stdout.getReader().read();
  process.kill(-p.pid, sig);
  expect(await p.exited).toBe(1);
  expect(git(r, "worktree", "list").split("\n")).toHaveLength(1);
});

test("the cache gate takes a folder or a branch, not both", () => {
  const d = candidate(fs.mkdtempSync(path.join(DIR, "candidate-")));
  expect(gate({}, d, "--base", "main")).toEqual({ code: 1, out: "monland update: gate takes a checkout, or a clone's branch (--src, --base), not both\n" });
});

test("an update's snapshot leaves out the commands, what they printed and their variables, and going back leaves the live ones alone", () => {
  const command = path.join(DIR, "commands", "r1");
  const updates = fs.mkdtempSync(path.join(DIR, "claude-updates-"));
  fs.mkdirSync(command, { recursive: true });
  fs.writeFileSync(path.join(command, "start.json"), "{}");
  fs.writeFileSync(path.join(DIR, "pins.json"), "[]");
  const taken = path.join(updates, "snapshot");
  snapshot(taken);
  expect(["pins.json", "commands"].map((name) => fs.existsSync(path.join(taken, name)))).toEqual([true, false]);

  const bin = path.join(updates, "monland");
  fs.mkdirSync(path.join(updates, "previous"));
  fs.writeFileSync(path.join(updates, "previous", "monland"), "before");
  fs.writeFileSync(path.join(updates, "previous", "info.json"), JSON.stringify({ snapshot: taken }));
  const p = Bun.spawnSync(["bun", CLI, "update", "rollback", "--bin", bin], { env: { ...process.env, MONLAND_UPDATES: updates }, stdout: "pipe", stderr: "pipe" });
  expect([p.exitCode, fs.readFileSync(bin, "utf8"), fs.readdirSync(command)]).toEqual([0, "before", ["start.json"]]);
});
