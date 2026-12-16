// Worktree
// ========
// A subagent's own branch and worktree of a repo: made from a base ref
// when it starts, kept when it ends, removed when it's archived, but not
// while it holds work found nowhere else (unless forced); or a worktree on
// no branch, for work that keeps nothing. The worktrees its own helpers
// make go in a folder beside it (nest): each removed once it holds nothing
// to keep (tidy), or with it.

import * as fs from "node:fs";
import * as path from "node:path";
import { output, run } from "./Service.ts";

// the branch a helper's worktree is made on, before its name
const HELPER = "worktree-";

// how much of two files is compared at a time
const CHUNK = 2 ** 20;

// the ignored file last found kept nowhere else, by worktree
const LOST = new Map<string, string>();

export namespace Worktree {

  function git(dir: string, args: string[]): { ok: boolean; out: string } {
    const r = run(["git", "-C", dir, ...args], { GIT_TERMINAL_PROMPT: "0" });
    return { ok: r.code === 0, out: output(r) };
  }

  // the repo's top folder and the git folder its worktrees share, or why
  // it's none
  export function top(repo: string): { dir: string; git: string } | { why: string } {
    const r = git(repo, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]);
    const [dir, shared] = r.out.split("\n");
    return r.ok ? { dir, git: shared } : { why: repo + " is no git repository: " + r.out };
  }

  // the folder beside a session's worktree dir that its helpers'
  // worktrees go in
  function nest(dir: string): string {
    return dir + ".worktrees";
  }

  // whether git can't keep branches a and b in one repo: the same name,
  // or one a folder of the other
  export function clash(a: string, b: string): boolean {
    return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
  }

  // the ref a session starts from, as one that means the same in its
  // worktree: HEAD is the repo's branch (its commit when detached), a ref
  // relative to HEAD its commit; so archive later counts the session's own
  // commits, not the ones its branch adds to HEAD
  export function named(repo: string, ref: string): string {
    if (!/^HEAD([~^@]|$)/.test(ref)) {
      return ref;
    }
    const branch = ref === "HEAD" ? git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]) : { ok: false, out: "" };
    const commit = branch.ok ? branch : git(repo, ["rev-parse", "--verify", ref + "^{commit}"]);
    return commit.ok ? commit.out : ref;
  }

  // why branch can't be a session's new branch: no valid name, or one
  // the repo has already, locally or on a remote, or can't keep beside
  // one it has; null: it can
  export function taken(repo: string, branch: string): string | null {
    const name = git(repo, ["check-ref-format", "--branch", branch]);
    if (!name.ok || name.out !== branch) {
      return branch + " is no valid branch name (see git check-ref-format): pick another, or leave branch out for the default";
    }
    const remotes = git(repo, ["remote"]).out.split("\n").filter((r) => r !== "");
    const spaces = [{ at: "refs/heads/", remote: "" }, ...remotes.map((r) => ({ at: "refs/remotes/" + r + "/", remote: r }))];
    const refs = git(repo, ["for-each-ref", "--format=%(refname)", ...spaces.map((x) => x.at)]).out.split("\n");
    for (const ref of refs) {
      const space = spaces.find((x) => ref.startsWith(x.at) && clash(ref.slice(x.at.length), branch));
      if (space !== undefined) {
        const had = ref.slice(space.at.length);
        const why = had === branch ? ": a session works on a new branch, so pick another name" : space.remote === "" ? ", so git can't keep " + branch + " beside it: pick another name" : ", so " + branch + " couldn't be pushed to " + space.remote + ": pick another name";
        return "The repo has a branch " + (space.remote === "" ? "" : space.remote + "/") + had + " already" + why;
      }
    }
    return null;
  }

  // null: made; else why not
  export function make(repo: string, base: string, branch: string, dir: string): string | null {
    const why = taken(repo, branch);
    if (why !== null) {
      return why;
    }
    if (fs.existsSync(dir)) {
      return dir + " exists already";
    }
    const r = git(repo, ["worktree", "add", "--no-track", "-b", branch, dir, base]);
    return r.ok ? null : "git worktree add failed: " + r.out;
  }

  // a worktree for a helper of the session in dir, named name, in dir's
  // nest on a new branch of its own from the HEAD of from (dir, or another
  // helper's worktree); its folder, or why not
  export function helper(dir: string, from: string, name: string): { dir: string } | { why: string } {
    const at = path.join(nest(dir), name);
    const why = make(from, "HEAD", HELPER + name, at);
    return why === null ? { dir: at } : { why };
  }

  // the helpers of the session in dir removed that hold nothing found
  // nowhere else (on a remote, or its HEAD)
  export function tidy(dir: string): void {
    const head = git(dir, ["rev-parse", "HEAD"]);
    for (const h of head.ok ? helpers(dir, dir) : []) {
      remove(dir, head.out, h.branch, h.dir, false);
    }
    unnest(dir, false);
  }

  // a worktree at base on no branch, for work that keeps nothing (a
  // review); null: made, else why not
  export function detach(repo: string, base: string, dir: string): string | null {
    if (fs.existsSync(dir)) {
      return dir + " exists already";
    }
    const r = git(repo, ["worktree", "add", "--detach", dir, base]);
    return r.ok ? null : "git worktree add failed: " + r.out;
  }

  function ahead(dir: string, ref: string, base: string): number | null {
    const r = git(dir, ["rev-list", "--count", ref, "--not", "--remotes", ...(base === "" ? [] : [base])]);
    return r.ok ? Number(r.out) || 0 : null;
  }

  // what removing it would lose: its commits found nowhere else, changes
  // not committed, whatever the repo's own settings hide, and ignored files
  // the main worktree has no same copy of (what git couldn't check counts
  // as lost)
  function unsaved(dir: string, base: string): string[] {
    const status = git(dir, ["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--ignored=matching"]);
    const entries = status.ok ? status.out.split("\0").filter((e) => e !== "") : null;
    const main = git(dir, ["worktree", "list", "--porcelain"]).out.split("\n")[0].slice("worktree ".length);
    const changed = entries?.filter((e) => !e.startsWith("!! ")).length ?? null;
    const ignored = main === "" || entries === null ? null : kept_nowhere(dir, main, entries.filter((e) => e.startsWith("!! ")).map((e) => e.slice(3)));
    const count = (n: number | null, what: string, not: string) => (n === null ? [what + "s not checkable"] : n > 0 ? [n + " " + what + (n === 1 ? "" : "s") + " " + not] : []);
    return [...count(ahead(dir, "HEAD", base), "commit", "not pushed"), ...count(changed, "file", "not committed"), ...(ignored === null ? ["ignored files not checkable"] : ignored ? ["ignored files kept nowhere else"] : [])];
  }

  // whether an ignored file (or one in an ignored folder) has no same copy
  // in the main worktree; the one found is looked at first the next time,
  // so a worktree refused for it isn't read through again
  function kept_nowhere(dir: string, main: string, ignored: string[]): boolean {
    const known = LOST.get(dir);
    if (known !== undefined && ignored.some((e) => known === e || (e.endsWith("/") && known.startsWith(e))) && a_file(path.join(dir, known)) && !copied(path.join(dir, known), path.join(main, known))) {
      return true;
    }
    for (const file of files_first(dir, ignored)) {
      if (!copied(path.join(dir, file), path.join(main, file))) {
        LOST.set(dir, file);
        return true;
      }
    }
    LOST.delete(dir);
    return false;
  }

  function a_file(file: string): boolean {
    try {
      return !fs.lstatSync(file).isDirectory();
    } catch {
      return false;
    }
  }

  function* files_first(dir: string, ignored: string[]): Generator<string> {
    yield* ignored.filter((e) => !e.endsWith("/"));
    for (const folder of ignored.filter((e) => e.endsWith("/"))) {
      yield* walk(dir, folder);
    }
  }

  // the files and links under folder in dir, as paths from dir, read as
  // they're asked for; one it can't read is given as itself, to count as lost
  function* walk(dir: string, folder: string): Generator<string> {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(dir, folder), { withFileTypes: true });
    } catch {
      yield folder;
      return;
    }
    for (const e of entries) {
      const rel = path.join(folder, e.name);
      if (e.isDirectory()) {
        yield* walk(dir, rel + "/");
      } else {
        yield rel;
      }
    }
  }

  // one it can't read counts as lost
  function copied(file: string, copy: string): boolean {
    try {
      const [a, b] = [fs.lstatSync(file), fs.lstatSync(copy)];
      if (a.isSymbolicLink() || b.isSymbolicLink()) {
        return a.isSymbolicLink() && b.isSymbolicLink() && fs.readlinkSync(file) === fs.readlinkSync(copy);
      }
      return a.isFile() && b.isFile() && a.size === b.size && (a.size <= CHUNK ? fs.readFileSync(file).equals(fs.readFileSync(copy)) : same(file, copy));
    } catch {
      return false;
    }
  }

  function same(file: string, copy: string): boolean {
    const [fa, fb] = [fs.openSync(file, "r"), fs.openSync(copy, "r")];
    const [ba, bb] = [Buffer.allocUnsafe(CHUNK), Buffer.allocUnsafe(CHUNK)];
    try {
      for (;;) {
        const n = fs.readSync(fa, ba, 0, CHUNK, null);
        if (n !== fs.readSync(fb, bb, 0, CHUNK, null) || !ba.subarray(0, n).equals(bb.subarray(0, n))) {
          return false;
        }
        if (n === 0) {
          return true;
        }
      }
    } finally {
      fs.closeSync(fa);
      fs.closeSync(fb);
    }
  }

  // the worktree and its branch removed, its helpers' with theirs; none
  // while one on a branch holds work found nowhere else (a helper's work
  // on the worktree's branch counts as saved), unless forced; null: done
  // (or gone already), else why not
  export function remove(repo: string, base: string, branch: string, dir: string, force: boolean): string | null {
    const all = [...helpers(repo, dir).map((h) => ({ ...h, base: branch === "" ? base : branch })), { dir, branch, base }];
    for (const w of force ? [] : all.filter((x) => x.branch !== "" && fs.existsSync(x.dir))) {
      const lost = unsaved(w.dir, w.base);
      if (lost.length > 0) {
        return w.dir + " has " + lost.join(" and ") + (lost.some((l) => l.endsWith("not checkable")) ? ": check them, then force" : ": push it first, or force");
      }
    }
    for (const w of all.filter((x) => fs.existsSync(x.dir))) {
      const r = git(repo, ["worktree", "remove", "--force", w.dir]);
      if (!r.ok) {
        return "git worktree remove failed: " + r.out;
      }
    }
    unnest(dir, force);
    Worktree.prune(repo);
    for (const w of all.filter((x) => x.branch !== "")) {
      if (git(repo, ["rev-parse", "--verify", "--quiet", "refs/heads/" + w.branch]).ok && (force || ahead(repo, w.branch, w.base) === 0)) {
        git(repo, ["branch", "-D", w.branch]);
      }
    }
    return null;
  }

  export function prune(repo: string): void {
    git(repo, ["worktree", "prune"]);
  }

  // the worktree in dir removed, its branch kept, once it holds nothing
  // found nowhere else (on a remote) and nothing touched it since before
  export function retire(dir: string, before: number): void {
    const at = git(dir, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"]);
    const [top, own, shared] = at.out.split("\n");
    if (!at.ok || top !== fs.realpathSync(dir) || own === shared) {
      return;
    }
    const touched = Math.max(...[dir, ...["HEAD", "index", "logs/HEAD"].map((f) => path.join(own, f))].map((f) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0)));
    if (touched < before && unsaved(dir, "").length === 0 && git(shared, ["worktree", "remove", "--force", dir]).ok) {
      Worktree.prune(shared);
    }
  }

  // whether the repo in dir has worktrees elsewhere that still exist
  export function linked(dir: string): boolean {
    const listed = git(dir, ["worktree", "list", "--porcelain"]).out.split("\n").filter((l) => l.startsWith("worktree ")).slice(1);
    return listed.some((l) => fs.existsSync(l.slice("worktree ".length)));
  }

  // dir's nest removed: with all it holds when forced, else once empty
  function unnest(dir: string, force: boolean): void {
    if (force || (fs.existsSync(nest(dir)) && fs.readdirSync(nest(dir)).length === 0)) {
      fs.rmSync(nest(dir), { recursive: true, force: true });
    }
  }

  // the worktrees of repo in dir's nest, each with the branch it was made
  // on (helper), whichever it has checked out now
  function helpers(repo: string, dir: string): Array<{ dir: string; branch: string }> {
    if (!fs.existsSync(nest(dir))) {
      return [];
    }
    const at = fs.realpathSync(nest(dir)) + path.sep;
    return git(repo, ["worktree", "list", "--porcelain"]).out.split("\n").filter((l) => l.startsWith("worktree " + at)).map((l) => {
      const helper = l.slice("worktree ".length);
      return { dir: helper, branch: HELPER + path.basename(helper) };
    });
  }

}
