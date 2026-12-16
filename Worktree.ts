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

// the install folders a package manager makes again from the manifest
// beside them
const INSTALLS = new Map([["node_modules", "package.json"], [".venv", "pyproject.toml"], ["vendor", "composer.json"]]);

// the fields of a git status --porcelain=v2 entry before its path, by its
// kind; a rename's (2) path is followed by the one it had
const FIELDS = new Map([["1", 8], ["2", 9], ["u", 10], ["?", 1], ["!", 1]]);

// a file or folder (ending in /) from a worktree's top, with how many files
// in it would be lost, of how many bytes
export type Loss = { path: string; files: number; bytes: number };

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

  // what git status lists in the worktree in dir, as paths from its top (a
  // folder's ending in /): changed or untracked, and ignored; null: git
  // couldn't list it all
  function listed(dir: string): { changed: string[]; ignored: string[] } | null {
    const r = run(["git", "-C", dir, "--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignored=matching"], { GIT_TERMINAL_PROMPT: "0" });
    if (r.code !== 0 || r.err !== "") {
      return null;
    }
    const seen = { changed: [] as string[], ignored: [] as string[] };
    const tokens = r.out.split("\0").filter((t) => t !== "");
    for (let i = 0; i < tokens.length; i++) {
      const kind = tokens[i].slice(0, 1);
      const before = FIELDS.get(kind);
      if (before === undefined) {
        return null;
      }
      (kind === "!" ? seen.ignored : seen.changed).push(tokens[i].split(" ").slice(before).join(" "));
      i += kind === "2" ? 1 : 0;
    }
    return seen;
  }

  // the main worktree of the repo of dir, where its ignored files' copies
  // are; "": not known
  function main(dir: string): string {
    return git(dir, ["worktree", "list", "--porcelain"]).out.split("\n")[0].slice("worktree ".length);
  }

  // whether a path from the top of the worktree in dir (a folder's ending
  // in /) is, or is in, what's made again: an install folder beside its
  // manifest, tracked, or a path the repo lists in troop.rebuildable
  function rebuilt(dir: string): (p: string) => boolean {
    const set = git(dir, ["config", "--get-all", "troop.rebuildable"]);
    const declared = set.ok ? set.out.split("\n").map((d) => path.posix.normalize(d).replace(/^\/+|\/+$/g, "")).filter((d) => d !== "" && d !== ".") : [];
    const manifests = new Map<string, boolean>();
    const tracked = (m: string) => {
      if (!manifests.has(m)) {
        manifests.set(m, a_file(path.join(dir, m)) && git(dir, ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", m]).ok);
      }
      return manifests.get(m) === true;
    };
    return (p) => {
      const folders = p.split("/").slice(0, -1);
      return declared.some((d) => p === d || p.startsWith(d + "/")) || folders.some((f, i) => {
        const manifest = INSTALLS.get(f);
        return manifest !== undefined && tracked(path.posix.join(...folders.slice(0, i), manifest));
      });
    };
  }

  // what removing it would lose: its commits found nowhere else, changes
  // not committed, whatever the repo's own settings hide, and ignored files
  // not made again that the main worktree has no same copy of (what git
  // couldn't check counts as lost)
  function unsaved(dir: string, base: string): string[] {
    const seen = listed(dir);
    const copies = main(dir);
    const skip = rebuilt(dir);
    const ignored = copies === "" || seen === null ? null : kept_nowhere(dir, copies, seen.ignored.filter((e) => !skip(e)), skip);
    const count = (n: number | null, what: string, not: string) => (n === null ? [what + "s not checkable"] : n > 0 ? [n + " " + what + (n === 1 ? "" : "s") + " " + not] : []);
    return [...count(ahead(dir, "HEAD", base), "commit", "not pushed"), ...count(seen?.changed.length ?? null, "file", "not committed"), ...(ignored === null ? ["ignored files not checkable"] : ignored ? ["ignored files kept nowhere else"] : [])];
  }

  // whether an ignored file (or one in an ignored folder, not in one made
  // again) has no same copy in the main worktree; the one found is looked at
  // first the next time, so a worktree refused for it isn't read through
  // again
  function kept_nowhere(dir: string, main: string, ignored: string[], skip: (p: string) => boolean): boolean {
    const known = LOST.get(dir);
    if (known !== undefined && !skip(known) && ignored.some((e) => known === e || (e.endsWith("/") && known.startsWith(e))) && a_file(path.join(dir, known)) && !copied(path.join(dir, known), path.join(main, known))) {
      return true;
    }
    for (const file of files_first(dir, ignored, skip)) {
      if (!copied(path.join(dir, file), path.join(main, file))) {
        LOST.set(dir, file);
        return true;
      }
    }
    LOST.delete(dir);
    return false;
  }

  // what's in the worktree in dir found nowhere else: each changed file, and
  // each ignored file or folder not made again, with what of it the main
  // worktree has no same copy of; null: not checkable
  function held(dir: string): Loss[] | null {
    const seen = listed(dir);
    const copies = main(dir);
    if (seen === null || copies === "") {
      return null;
    }
    const skip = rebuilt(dir);
    const ignored = seen.ignored.filter((e) => !skip(e)).map((e) => measured(dir, e, [...files_first(dir, [e], skip)].filter((f) => !copied(path.join(dir, f), path.join(copies, f)))));
    return [...seen.changed.map((e) => measured(dir, e, [e])), ...ignored.filter((e) => e.files > 0)];
  }

  // what removing the worktree in dir and its helpers' (as remove does)
  // would lose, a helper's under its name; null: not checkable
  export function lost(repo: string, base: string, branch: string, dir: string): { commits: number | null; entries: Loss[] | null } {
    const each = worktrees(repo, base, branch, dir).filter((w) => w.branch !== "" && fs.existsSync(w.dir)).map((w) => ({ under: w.dir === dir ? "" : path.basename(w.dir) + "/", commits: ahead(w.dir, "HEAD", w.base), entries: held(w.dir) }));
    return {
      commits : each.some((w) => w.commits === null) ? null : each.reduce((n, w) => n + (w.commits ?? 0), 0),
      entries : each.some((w) => w.entries === null) ? null : each.flatMap((w) => (w.entries ?? []).map((e) => ({ ...e, path: w.under + e.path }))),
    };
  }

  // each file and folder in dir, a folder that is no worktree, measured;
  // null: it can't be read
  export function contents(dir: string): Loss[] | null {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? e.name + "/" : e.name)).map((e) => measured(dir, e, [...files_first(dir, [e], () => false)]));
    } catch {
      return null;
    }
  }

  function measured(dir: string, entry: string, files: string[]): Loss {
    return { path: entry, files: files.length, bytes: files.reduce((n, f) => n + size(path.join(dir, f)), 0) };
  }

  // 0: it's gone
  function size(file: string): number {
    try {
      return fs.lstatSync(file).size;
    } catch {
      return 0;
    }
  }

  function a_file(file: string): boolean {
    try {
      return !fs.lstatSync(file).isDirectory();
    } catch {
      return false;
    }
  }

  function* files_first(dir: string, entries: string[], skip: (p: string) => boolean): Generator<string> {
    yield* entries.filter((e) => !e.endsWith("/"));
    for (const folder of entries.filter((e) => e.endsWith("/"))) {
      yield* walk(dir, folder, skip);
    }
  }

  // the files and links under folder in dir, as paths from dir, but those
  // skipped, read as they're asked for; one it can't read is given as
  // itself, to count as lost
  function* walk(dir: string, folder: string, skip: (p: string) => boolean): Generator<string> {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(dir, folder), { withFileTypes: true });
    } catch {
      yield folder;
      return;
    }
    for (const e of entries) {
      const rel = path.join(folder, e.name) + (e.isDirectory() ? "/" : "");
      if (skip(rel)) {
        continue;
      }
      if (e.isDirectory()) {
        yield* walk(dir, rel, skip);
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
    const all = worktrees(repo, base, branch, dir);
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

  // the worktree in dir and its helpers', each with the branch it was made
  // on and the base its own work is counted from
  function worktrees(repo: string, base: string, branch: string, dir: string): Array<{ dir: string; branch: string; base: string }> {
    return [...helpers(repo, dir).map((h) => ({ ...h, base: branch === "" ? base : branch })), { dir, branch, base }];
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
