import "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Submons } from "../../features/submons/submons.ts";
import { Setup } from "../../core/workspace/workspace.ts";
import type { Ev } from "../../protocol/hold.ts";
import { mon_id } from "../ids.ts";

// a git repo with one commit, by its top folder
function repo(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "repo-")));
  const git = (...args: string[]) => Bun.spawnSync(["git", "-C", dir, ...args]);
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "README.md"), "# Test app\n");
  git("add", ".");
  git("-c", "user.email=test@example.com", "-c", "user.name=test", "commit", "-qm", "start");
  return dir;
}

test("a mon's worktree setup for a repo is set, shown, listed and cleared with its tools, and no other mon's", () => {
  const r = repo();
  const command = "cp \"$MONHIVE_REPO\"/.env* . 2>/dev/null; bun install --frozen-lockfile";
  expect(Submons.act(mon_id("setter1"), { action: "setup", repo: r }, { as: "mon" })).toEqual({ text: "No worktree setup for " + r + ".", fail: false });
  expect(Submons.act(mon_id("setter1"), { action: "setup", repo: r + "/", command }, { as: "mon" }).text).toStartWith("Set: ");
  expect(Submons.act(mon_id("setter1"), { action: "setup", repo: r }, { as: "mon" })).toEqual({ text: "Worktree setup for " + r + ": " + command, fail: false });
  expect(Submons.act(mon_id("setter1"), { action: "list" }, { as: "mon" }).text).toContain("\nWorktree setup for " + r + ": " + command);
  expect(Submons.act(mon_id("setter2"), { action: "setup", repo: r }, { as: "mon" })).toEqual({ text: "No worktree setup for " + r + ".", fail: false });
  expect(Submons.act(mon_id("setter2"), { action: "list" }, { as: "mon" }).text.split("\n").slice(0, -1)).toEqual(["You have no submons."]);

  expect(Submons.act(mon_id("setter1"), { action: "setup", repo: r, command: "" }, { as: "mon" })).toEqual({ text: "Cleared the worktree setup for " + r + ".", fail: false });
  expect(Submons.act(mon_id("setter1"), { action: "setup", repo: r }, { as: "mon" })).toEqual({ text: "No worktree setup for " + r + ".", fail: false });
});

test("a mon is told to agree a repo's setup once, never for a repo with a setup, and each mon for itself", () => {
  const [bare, set] = [repo(), repo()];
  Submons.act(mon_id("asker1"), { action: "setup", repo: set, command: "true" }, { as: "mon" });
  expect([Setup.mark_asked(mon_id("asker1"), bare), Setup.mark_asked(mon_id("asker1"), bare)]).toEqual([true, false]);
  expect(Setup.mark_asked(mon_id("asker1"), set)).toBe(false);
  expect(Setup.mark_asked(mon_id("asker2"), bare)).toBe(true);
});

test("a setup is for a git repo only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-"));
  const out = Submons.act(mon_id("setter3"), { action: "setup", repo: dir, command: "true" }, { as: "mon" });
  expect(out.fail).toBe(true);
  expect(out.text).toStartWith(dir + " is no git repository");
});

test("a setup command needs its repo", () => {
  expect(Submons.act(mon_id("setter4"), { action: "setup", command: "true" }, { as: "mon" })).toEqual({ text: "A setup is for a repo: give repo with command.", fail: true });
});

test("a failed setup runs once, and is told again to each holder till its run began", async () => {
  const r = repo();
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), "worktree-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "holder-"));
  Submons.act(mon_id("setter5"), { action: "setup", repo: r, command: "echo ran >> ../runs-" + path.basename(worktree) + "; echo broken >&2; exit 2" }, { as: "mon" });
  Setup.arm(mon_id("setter5"), { repo: r, worktree, dir });
  const told: Ev[] = [];

  const first = await Setup.run(dir, (ev) => told.push(ev));
  expect(first).toStartWith("The setup of your worktree failed (it exited with 2).");
  expect(first).toContain("\nIts last lines:\nbroken\n");
  expect(await Setup.run(dir, (ev) => told.push(ev))).toBe(first);
  expect(fs.readFileSync(path.join(path.dirname(worktree), "runs-" + path.basename(worktree)), "utf8")).toBe("ran\n");
  expect(told).toEqual([{ k: "setup", ok: null, text: "echo ran >> ../runs-" + path.basename(worktree) + "; echo broken >&2; exit 2" }, { k: "setup", ok: false, text: "broken" }]);
  Setup.taken(dir);
  expect(await Setup.run(dir, () => {})).toBe("");
});

test("a setup's output and errors are told in the order it wrote them", async () => {
  const r = repo();
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), "worktree-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "holder-"));
  Submons.act(mon_id("setter6"), { action: "setup", repo: r, command: "for i in 1 2 3 4 5 6; do echo out$i; echo err$i >&2; done; exit 1" }, { as: "mon" });
  Setup.arm(mon_id("setter6"), { repo: r, worktree, dir });
  const told: Ev[] = [];

  await Setup.run(dir, (ev) => told.push(ev));
  expect(told.at(-1)).toEqual({ k: "setup", ok: false, text: "out1\nerr1\nout2\nerr2\nout3\nerr3\nout4\nerr4\nout5\nerr5\nout6\nerr6" });
});
