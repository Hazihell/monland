import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Worktree } from "../../core/workspace/workspace.ts";
import { git, repo } from "../rig.ts";

function place(r: string, name: string): string {
  return path.join(path.dirname(r), name);
}

test("a session's worktree is made on the branch it names, from its base", () => {
  const r = repo();
  const dir = place(r, "wt");
  expect(Worktree.make({ repo: r, base: "main", branch: "feat/42-custom", dir })).toBeNull();
  expect(git(dir, "symbolic-ref", "--short", "HEAD")).toBe("feat/42-custom");
  expect(git(dir, "rev-parse", "HEAD")).toBe(git(r, "rev-parse", "main"));
});

test("a session's branch made from a remote branch tracks nothing, so a plain push can't land on that branch", () => {
  const r = repo();
  const origin = place(r, "origin.git");
  const start = git(origin, "rev-parse", "main");
  git(r, "config", "push.default", "upstream");
  const dir = place(r, "wt");
  expect(Worktree.make({ repo: r, base: "origin/main", branch: "feat/mine", dir })).toBeNull();
  expect(git(dir, "for-each-ref", "--format=%(upstream)", "refs/heads/feat/mine")).toBe("");
  git(dir, "commit", "-q", "--allow-empty", "-m", "mine");
  git(dir, "push", "-q");
  expect(git(origin, "rev-parse", "main")).toBe(start);
});

test("a branch name git refuses is refused", () => {
  const r = repo();
  expect(Worktree.make({ repo: r, base: "main", branch: "bad..name", dir: place(r, "wt") })).toBe("bad..name is no valid branch name (see git check-ref-format): pick another, or leave branch out for the default");
  expect(fs.existsSync(place(r, "wt"))).toBe(false);
});

test("a branch the repo has already, locally or on a remote, is refused", () => {
  const r = repo();
  git(r, "branch", "fix/taken", "main");
  git(r, "push", "-q", "origin", "main:feat/remote-only");
  git(r, "fetch", "-q", "origin");
  expect(Worktree.make({ repo: r, base: "main", branch: "fix/taken", dir: place(r, "a") })).toBe("The repo has a branch fix/taken already: a submon works on a new branch, so pick another name");
  expect(Worktree.make({ repo: r, base: "main", branch: "feat/remote-only", dir: place(r, "b") })).toBe("The repo has a branch origin/feat/remote-only already: a submon works on a new branch, so pick another name");
});

test("a branch git couldn't keep beside one the repo or its remote has, a folder of it or its parent, is refused", () => {
  const r = repo();
  git(r, "branch", "feat/x", "main");
  git(r, "push", "-q", "origin", "main:release/1");
  git(r, "fetch", "-q", "origin");
  expect(Worktree.make({ repo: r, base: "main", branch: "feat", dir: place(r, "a") })).toBe("The repo has a branch feat/x already, so git can't keep feat beside it: pick another name");
  expect(Worktree.make({ repo: r, base: "main", branch: "release/1/hotfix", dir: place(r, "b") })).toBe("The repo has a branch origin/release/1 already, so release/1/hotfix couldn't be pushed to origin: pick another name");
  expect(Worktree.make({ repo: r, base: "main", branch: "feat-x", dir: place(r, "c") })).toBeNull();
});

test("a session started from HEAD starts from the repo's branch", () => {
  const r = repo();
  expect(Worktree.named(r, "HEAD")).toBe("main");
});

test("archiving removes the worktree and its branch, and no other branch", () => {
  const r = repo();
  git(r, "branch", "keep", "main");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/done", dir });
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/done", dir }, false)).toBeNull();
  expect(fs.existsSync(dir)).toBe(false);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["keep", "main"]);
});

test("archiving refuses to lose work found nowhere else, unless forced", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/work", dir });
  git(dir, "commit", "-q", "--allow-empty", "-m", "mine");
  fs.writeFileSync(path.join(dir, "draft.txt"), "draft\n");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/work", dir }, false)).toBe(dir + " has 1 commit not pushed and 1 file not committed: push it first, or force");
  expect(fs.existsSync(path.join(dir, "draft.txt"))).toBe(true);
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/work", dir }, true)).toBeNull();
  expect([fs.existsSync(dir), git(r, "branch", "--list", "monhive/work")]).toEqual([false, ""]);
});

test("a helper's worktree is made beside the session's, on a branch of its own, from the HEAD it's made from", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/lead", dir });
  git(dir, "commit", "-q", "--allow-empty", "-m", "lead");
  expect(Worktree.helper({ dir, from: dir, name: "agent-a1" })).toEqual({ dir: dir + ".worktrees/agent-a1" });
  expect(git(dir + ".worktrees/agent-a1", "symbolic-ref", "--short", "HEAD")).toBe("worktree-agent-a1");
  expect(git(dir + ".worktrees/agent-a1", "rev-parse", "HEAD")).toBe(git(dir, "rev-parse", "HEAD"));
});

test("tidying removes the helpers that hold nothing found nowhere else, with their branches, and keeps the rest", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/lead", dir });
  for (const name of ["agent-idle", "agent-merged", "agent-busy"]) {
    Worktree.helper({ dir, from: dir, name });
  }
  git(dir + ".worktrees/agent-merged", "commit", "-q", "--allow-empty", "-m", "merged");
  git(dir, "merge", "-q", "--ff-only", "worktree-agent-merged");
  git(dir + ".worktrees/agent-busy", "commit", "-q", "--allow-empty", "-m", "busy");
  Worktree.tidy(dir);
  expect(fs.readdirSync(dir + ".worktrees")).toEqual(["agent-busy"]);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main", "monhive/lead", "worktree-agent-busy"]);
  git(dir, "merge", "-q", "--no-edit", "worktree-agent-busy");
  Worktree.tidy(dir);
  expect(fs.existsSync(dir + ".worktrees")).toBe(false);
});

test("archiving removes the worktrees of its helpers, and their branches, a helper's commits on its branch counting as saved", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/lead", dir });
  Worktree.helper({ dir, from: dir, name: "agent-a1" });
  Worktree.helper({ dir, from: dir, name: "agent-a2" });
  git(dir + ".worktrees/agent-a2", "commit", "-q", "--allow-empty", "-m", "helped");
  git(dir, "merge", "-q", "--ff-only", "worktree-agent-a2");
  git(dir, "push", "-q", "origin", "monhive/lead");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lead", dir }, false)).toBeNull();
  expect([fs.existsSync(dir), fs.existsSync(dir + ".worktrees")]).toEqual([false, false]);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main"]);
});

test("archiving refuses to lose a helper's work found nowhere else, unless forced, and a refusal removes none of them", () => {
  const r = repo();
  const dir = place(r, "wt");
  const [idle, busy] = [dir + ".worktrees/agent-a1", dir + ".worktrees/agent-a2"];
  Worktree.make({ repo: r, base: "main", branch: "monhive/lead", dir });
  Worktree.helper({ dir, from: dir, name: "agent-a1" });
  Worktree.helper({ dir, from: dir, name: "agent-a2" });
  git(busy, "commit", "-q", "--allow-empty", "-m", "helped");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lead", dir }, false)).toBe(busy + " has 1 commit not pushed: push it first, or force");
  expect([fs.existsSync(dir), fs.existsSync(idle), fs.existsSync(busy)]).toEqual([true, true, true]);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main", "monhive/lead", "worktree-agent-a1", "worktree-agent-a2"]);
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lead", dir }, true)).toBeNull();
  expect([fs.existsSync(dir), fs.existsSync(dir + ".worktrees")]).toEqual([false, false]);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main"]);
});

test("archiving a helper that switched to another branch removes the helper's own branch, not that one", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/lead", dir });
  git(r, "branch", "release", "main");
  git(r, "push", "-q", "origin", "release");
  Worktree.helper({ dir, from: dir, name: "agent-a1" });
  git(dir + ".worktrees/agent-a1", "switch", "-q", "release");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lead", dir }, true)).toBeNull();
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main", "release"]);
});

test("archiving keeps a helper's changes while git can't list its worktrees", () => {
  const r = repo();
  const dir = place(r, "wt");
  const draft = dir + ".worktrees/agent-a1/draft.txt";
  Worktree.detach({ repo: r, base: "main", dir });
  Worktree.helper({ dir, from: dir, name: "agent-a1" });
  fs.writeFileSync(draft, "draft\n");
  fs.renameSync(r, r + "-moved");
  expect(Worktree.remove({ repo: r, base: "main", branch: null, dir }, false)).not.toBeNull();
  expect(fs.readFileSync(draft, "utf8")).toBe("draft\n");
});

test("a worktree on no branch goes with its changes, but not while a helper of its holds work found nowhere else, unless forced", () => {
  const r = repo();
  const dir = place(r, "wt");
  const helper = dir + ".worktrees/agent-a1";
  Worktree.detach({ repo: r, base: "main", dir });
  fs.writeFileSync(path.join(dir, "notes.txt"), "notes\n");
  Worktree.helper({ dir, from: dir, name: "agent-a1" });
  git(helper, "commit", "-q", "--allow-empty", "-m", "helped");
  expect(Worktree.remove({ repo: r, base: "main", branch: null, dir }, false)).toBe(helper + " has 1 commit not pushed: push it first, or force");
  git(helper, "push", "-q", "origin", "worktree-agent-a1");
  expect(Worktree.remove({ repo: r, base: "main", branch: null, dir }, false)).toBeNull();
  expect([fs.existsSync(dir), fs.existsSync(dir + ".worktrees")]).toEqual([false, false]);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main"]);
});

test("a branch pushed to a remote counts as saved", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/pushed", dir });
  git(dir, "commit", "-q", "--allow-empty", "-m", "mine");
  git(dir, "push", "-q", "origin", "monhive/pushed");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/pushed", dir }, false)).toBeNull();
});

test("archiving refuses to lose an ignored file, in an ignored folder too, that the main worktree has no same copy of, or an untracked one the repo's settings hide", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), ".env\nuploads/\nnode_modules/\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  git(r, "config", "status.showUntrackedFiles", "no");
  fs.writeFileSync(path.join(r, ".env"), "KEY=same\n");
  fs.mkdirSync(path.join(r, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(r, "node_modules", "x", "index.js"), "1\n");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/ignored", dir });
  fs.writeFileSync(path.join(dir, ".env"), "KEY=same\n");
  fs.mkdirSync(path.join(dir, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "x", "index.js"), "1\n");
  fs.mkdirSync(path.join(dir, "uploads"));
  fs.writeFileSync(path.join(dir, "uploads", "photo.jpg"), "only here\n");
  fs.writeFileSync(path.join(dir, "notes.txt"), "only here\n");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/ignored", dir }, false)).toBe(dir + " has 1 file not committed and ignored files kept nowhere else: push it first, or force");
  fs.rmSync(path.join(dir, "uploads"), { recursive: true });
  fs.rmSync(path.join(dir, "notes.txt"));
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/ignored", dir }, false)).toBeNull();
  expect(fs.existsSync(dir)).toBe(false);
});

test("archiving refuses, not fails, when an ignored file can't be compared with the main worktree's", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "build\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  fs.writeFileSync(path.join(r, "build"), "a file here\n");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/unreadable", dir });
  fs.mkdirSync(path.join(dir, "build"));
  fs.writeFileSync(path.join(dir, "build", "out.js"), "only here\n");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/unreadable", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
  expect(fs.existsSync(path.join(dir, "build", "out.js"))).toBe(true);
});

test("archiving goes on refusing while any ignored file kept nowhere else is left, and takes the worktree once none is", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "uploads/\nnotes.txt\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/lost", dir });
  fs.mkdirSync(path.join(dir, "uploads"));
  fs.writeFileSync(path.join(dir, "uploads", "a.jpg"), "a\n");
  fs.writeFileSync(path.join(dir, "notes.txt"), "n\n");
  const refused = dir + " has ignored files kept nowhere else: push it first, or force";

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lost", dir }, false)).toBe(refused);
  fs.rmSync(path.join(dir, "notes.txt"));
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lost", dir }, false)).toBe(refused);
  fs.rmSync(path.join(dir, "uploads", "a.jpg"));
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/lost", dir }, false)).toBeNull();
});

test("an ignored file kept nowhere else stops counting once it's committed and pushed", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "notes.txt\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  git(r, "push", "-q", "origin", "main");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/kept", dir });
  fs.writeFileSync(path.join(dir, "notes.txt"), "n\n");

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/kept", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
  git(dir, "add", "-f", "notes.txt");
  git(dir, "commit", "-qm", "notes");
  git(dir, "push", "-q", "origin", "monhive/kept");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/kept", dir }, false)).toBeNull();
});

test("archiving takes a worktree once the ignored file it was refused for is gone, even when a file of the same name took its folder's place", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "build/\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  fs.mkdirSync(path.join(r, "build"));
  fs.writeFileSync(path.join(r, "build", "x"), "same\n");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/swapped", dir });
  fs.mkdirSync(path.join(dir, "build", "x"), { recursive: true });
  fs.writeFileSync(path.join(dir, "build", "x", "y.js"), "only here\n");

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/swapped", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
  fs.rmSync(path.join(dir, "build", "x"), { recursive: true });
  fs.writeFileSync(path.join(dir, "build", "x"), "same\n");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/swapped", dir }, false)).toBeNull();
});

test("archiving takes a worktree once the ignored file it was refused for became a folder the same as the main worktree's", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "build/\n");
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  fs.mkdirSync(path.join(r, "build", "x"), { recursive: true });
  fs.writeFileSync(path.join(r, "build", "x", "y.js"), "same\n");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/folded", dir });
  fs.mkdirSync(path.join(dir, "build"));
  fs.writeFileSync(path.join(dir, "build", "x"), "only here\n");

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/folded", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
  fs.rmSync(path.join(dir, "build", "x"));
  fs.mkdirSync(path.join(dir, "build", "x"));
  fs.writeFileSync(path.join(dir, "build", "x", "y.js"), "same\n");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/folded", dir }, false)).toBeNull();
});

function ignoring(patterns: string, branch: string): { r: string; dir: string; put: (file: string, text: string) => void } {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), patterns);
  git(r, "add", ".gitignore");
  git(r, "commit", "-qm", "ignore");
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch, dir });
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  return { r, dir, put };
}

test("archiving deletes an ignored install folder beside its manifest, the main worktree having none of it, but keeps a worktree for photos ignored beside it", () => {
  const { r, dir, put } = ignoring("node_modules/\n.venv/\nvendor/\nuploads/\n", "monhive/deps");
  for (const manifest of ["package.json", "api/pyproject.toml", "web/composer.json"]) {
    fs.mkdirSync(path.dirname(path.join(r, manifest)), { recursive: true });
    fs.writeFileSync(path.join(r, manifest), "{}\n");
  }
  git(r, "add", ".");
  git(r, "commit", "-qm", "manifests");
  git(dir, "merge", "-q", "--ff-only", "main");
  git(r, "push", "-q", "origin", "main");
  put("node_modules/left-pad/index.js", "module.exports = 1;\n");
  put("api/.venv/lib/site.py", "x = 1\n");
  put("web/vendor/autoload.php", "<?php\n");
  put("uploads/photo.jpg", "only here\n");

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/deps", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
  fs.rmSync(path.join(dir, "uploads"), { recursive: true });
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/deps", dir }, false)).toBeNull();
  expect(fs.existsSync(dir)).toBe(false);
});

test("archiving keeps an ignored install folder with no tracked manifest beside it", () => {
  const { r, dir, put } = ignoring("node_modules/\npackage.json\n", "monhive/bare");
  put("lib/node_modules/x/index.js", "1\n");
  put("tools/package.json", "{}\n");
  put("tools/node_modules/y/index.js", "2\n");

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/bare", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
  fs.rmSync(path.join(dir, "lib"), { recursive: true });
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/bare", dir }, false)).toBe(dir + " has ignored files kept nowhere else: push it first, or force");
});

test("archiving deletes ignored paths the repo lists in monhive.rebuildable, and keeps the worktree for them while it lists none", () => {
  const { r, dir, put } = ignoring(".generated\nsrc/e2e/\n", "monhive/declared");
  put(".generated/schema.ts", "export {};\n");
  put("src/e2e/.auth/state.json", "{\"token\":\"t\"}\n");
  const refused = dir + " has ignored files kept nowhere else: push it first, or force";

  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/declared", dir }, false)).toBe(refused);
  git(r, "config", "--add", "monhive.rebuildable", ".generated");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/declared", dir }, false)).toBe(refused);
  git(r, "config", "--add", "monhive.rebuildable", "src/e2e/.auth/");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/declared", dir }, false)).toBeNull();
  expect(fs.existsSync(dir)).toBe(false);
});

test("archiving deletes an ignored folder that holds only empty folders", () => {
  const { r, dir } = ignoring("cache/\n", "monhive/empty");
  fs.mkdirSync(path.join(dir, "cache", "a", "b"), { recursive: true });
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/empty", dir }, false)).toBeNull();
  expect(fs.existsSync(dir)).toBe(false);
});

test("a file renamed and not committed counts as one file", () => {
  const r = repo();
  const dir = place(r, "wt");
  Worktree.make({ repo: r, base: "main", branch: "monhive/renamed", dir });
  git(dir, "mv", "README.md", "READ.md");
  expect(Worktree.remove({ repo: r, base: "main", branch: "monhive/renamed", dir }, false)).toBe(dir + " has 1 file not committed: push it first, or force");
});
