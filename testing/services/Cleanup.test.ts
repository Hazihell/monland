import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Cleanup } from "../../features/submons/Cleanup.ts";
import * as config from "../../core/config/Config.ts";
import { DeviceTools } from "../../core/devices/DeviceTools.ts";
import { Submon } from "../../features/submons/Submon.ts";
import { Submons } from "../../features/submons/Submons.ts";
import { Team } from "../../core/team/Team.ts";
import { Todo } from "../../features/todo/Todo.ts";
import { Worktree } from "../../core/workspace/Worktree.ts";
import { git, repo } from "../rig.ts";

const DAY = 864e5;

// one tick to the next: past the week a scratch sweep waits
const NEXT = 8 * DAY;

Team.open();

let clock = Date.now() + 20 * DAY;

function tick(): number {
  clock += NEXT;
  Cleanup.tick(clock);
  return clock;
}

let made = 0;

function submon(mon: string, r: string | null): Submon {
  const name = "sub" + ++made;
  const id = crypto.randomUUID().slice(0, 8);
  const worktree = r === null ? path.join(DIR, "folders", name) : path.join(path.dirname(r), name);
  if (r === null) {
    fs.mkdirSync(worktree, { recursive: true });
  } else {
    Worktree.make(r, "main", "monhive/" + name, worktree);
  }
  const s = Submon.add({ id, name, mon, repo: r ?? "", base: r === null ? "" : "main", branch: r === null ? "" : "monhive/" + name, worktree, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "submons", id), script: "", lead: "", report: "mon", ephemeral: 0 }, "the task");
  Submon.apply(s.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));
  return s;
}

function mon_add(): string {
  return Team.add({ name: "Mon" + ++made, about: "", picture: "", prompt: null, account: "" }).id;
}

test("a finished submon idle for the days set, its work pushed, is archived: its worktree and branch gone, its record kept; one idle for less, or with 0 days set, is not", () => {
  const r = repo();
  const s = submon("mon-a", r);
  git(s.worktree, "commit", "-q", "--allow-empty", "-m", "work");
  git(s.worktree, "push", "-q", "origin", s.branch);
  const now = Date.now();

  expect(Submons.sweep(now + 2 * DAY, 3)).toEqual([]);
  expect(Submons.sweep(now + 30 * DAY, 0)).toEqual([]);
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([0, true]);

  expect(Submons.sweep(now + 4 * DAY, 3)).toEqual([]);
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree), git(r, "branch", "--list", s.branch)]).toEqual([1, false, ""]);
});

test("an idle submon with commits on no remote keeps its worktree, and its mon gets one waiting item asking whether to archive it, however many sweeps; once pushed, a later sweep archives it", () => {
  const r = repo();
  const s = submon("mon-b", r);
  git(s.worktree, "commit", "-q", "--allow-empty", "-m", "work");

  tick();
  tick();
  expect(fs.existsSync(s.worktree)).toBe(true);
  expect(Todo.items("mon-b").map((i) => [i.state, i.topic, i.text, i.note, i.options])).toEqual([["waiting", "Cleanup", "Archive submon " + s.name + "? It holds 1 commit kept nowhere else.", "1 commit not pushed", ["Archive", "Keep"]]]);

  git(s.worktree, "push", "-q", "origin", s.branch);
  tick();
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([1, false]);
  expect(Todo.items("mon-b")).toHaveLength(1);
});

test("an idle submon in a plain folder isn't archived nor its folder deleted, and its mon is told once", () => {
  const s = submon("mon-c", null);
  fs.writeFileSync(path.join(s.worktree, "notes.txt"), "notes\n");

  tick();
  tick();
  expect([Submon.get(s.id)?.archived, fs.readFileSync(path.join(s.worktree, "notes.txt"), "utf8")]).toEqual([0, "notes\n"]);
  expect(Todo.items("mon-c").map((i) => [i.state, i.topic, i.text, i.note])).toEqual([["waiting", "Cleanup", "Archive submon " + s.name + "? It holds 1 file (6 B) kept nowhere else.", "notes.txt: 6 B"]]);
});

test("an idle submon in an empty plain folder isn't archived, and its item says the folder would go though it holds no file", () => {
  const s = submon("mon-j", null);

  tick();
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([0, true]);
  expect(Todo.items("mon-j").map((i) => [i.text, i.options])).toEqual([["Archive submon " + s.name + "? Its folder isn't in git, so archiving deletes it, though it holds no file.", ["Archive", "Keep"]]]);
});

test("a lead with a commit on no remote, its submon in an empty plain folder, gets an item naming the commit", () => {
  const lead = submon("mon-k", repo());
  git(lead.worktree, "commit", "-q", "--allow-empty", "-m", "work");
  const folder = path.join(DIR, "folders", "sub-k");
  fs.mkdirSync(folder, { recursive: true });
  const w = Submon.add({ id: crypto.randomUUID().slice(0, 8), name: "sub-k", mon: "mon-k", repo: "", base: "", branch: "", worktree: folder, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "submons", "sub-k"), script: "", lead: lead.id, report: "mon", ephemeral: 0 }, "the task");
  Submon.apply(w.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));

  tick();
  expect(Todo.items("mon-k").map((i) => [i.text, i.note])).toEqual([["Archive submon " + lead.name + "? It holds 1 commit kept nowhere else.", "1 commit not pushed"]]);
});

test("a lead with a file not committed, its submon's plain folder gone, gets an item saying Monhive couldn't tell, never one saying it holds nothing", () => {
  const lead = submon("mon-l", repo());
  fs.writeFileSync(path.join(lead.worktree, "a.txt"), "a\n");
  const folder = path.join(DIR, "folders", "sub-l");
  const w = Submon.add({ id: crypto.randomUUID().slice(0, 8), name: "sub-l", mon: "mon-l", repo: "", base: "", branch: "", worktree: folder, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "submons", "sub-l"), script: "", lead: lead.id, report: "mon", ephemeral: 0 }, "the task");
  Submon.apply(w.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));

  tick();
  expect(Todo.items("mon-l").map((i) => i.text)).toEqual(["Archive submon " + lead.name + "? Monhive couldn't tell what archiving it would delete."]);
});

test("each refused submon of a mon gets a waiting item of its own, saying in plain words what archiving would delete and how big, the biggest first, its install folders left out, and no absolute path", () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "uploads/\nnode_modules/\n");
  fs.writeFileSync(path.join(r, "package.json"), "{}\n");
  git(r, "add", ".");
  git(r, "commit", "-qm", "ignore");
  const photos = submon("mon-h", r);
  const drafts = submon("mon-h", repo());
  git(photos.worktree, "commit", "-q", "--allow-empty", "-m", "one");
  git(photos.worktree, "commit", "-q", "--allow-empty", "-m", "two");
  const put = (dir: string, file: string, bytes: number) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "x".repeat(bytes));
  };
  put(photos.worktree, "uploads/a.jpg", 3072);
  put(photos.worktree, "uploads/b.jpg", 1024);
  put(photos.worktree, "notes.txt", 1024);
  put(photos.worktree, "node_modules/left-pad/index.js", 100000);
  ["a", "b", "c", "d", "e", "f"].forEach((f, k) => put(drafts.worktree, f + ".txt", 6000 - 1000 * k));

  tick();
  const items = Todo.items("mon-h");
  expect(items.map((i) => [i.state, i.topic, i.text, i.note, i.options]).toSorted()).toEqual([
    ["waiting", "Cleanup", "Archive submon " + photos.name + "? It holds 2 commits and 3 files (5.0 KB) kept nowhere else.", "2 commits not pushed\nuploads/: 2 files, 4.0 KB\nnotes.txt: 1.0 KB", ["Archive", "Keep"]],
    ["waiting", "Cleanup", "Archive submon " + drafts.name + "? It holds 6 files (20.5 KB) kept nowhere else.", "a.txt: 5.9 KB\nb.txt: 4.9 KB\nc.txt: 3.9 KB\nd.txt: 2.9 KB\nand 2 more", ["Archive", "Keep"]],
  ].toSorted());
  expect(JSON.stringify(items)).not.toContain(os.tmpdir());
});

test("a refused submon's item answered Keep, ticked done, is never posted again", () => {
  const s = submon("mon-i", repo());
  fs.writeFileSync(path.join(s.worktree, "draft.txt"), "draft\n");

  tick();
  const [item] = Todo.items("mon-i");
  Todo.change("mon-i", { action: "update", items: [{ id: item.id, state: "done" }] });
  tick();
  tick();
  expect(Todo.items("mon-i").map((i) => [i.state, i.text])).toEqual([["done", "Archive submon " + s.name + "? It holds 1 file (6 B) kept nowhere else."]]);
});

test("the sweep has a submon's repo forget a worktree whose folder was removed by hand", () => {
  const r = repo();
  const live = Submon.add({ id: crypto.randomUUID().slice(0, 8), name: "live", mon: "mon-d", repo: r, base: "main", branch: "monhive/live", worktree: path.join(path.dirname(r), "live"), provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "submons", "live-d"), script: "", lead: "", report: "mon", ephemeral: 0 }, "the task");
  Worktree.make(r, "main", live.branch, live.worktree);
  const gone = path.join(path.dirname(r), "gone");
  git(r, "worktree", "add", "-q", "--detach", gone, "main");
  fs.rmSync(gone, { recursive: true });

  tick();
  expect(git(r, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => path.basename(l))).toEqual(["app", "live"]);
});

test("the weekly sweep removes a mon's old scratch worktree that is clean and pushed, keeping its branch; spares a dirty, an unpushed, a young one and a live submon's; tells of an old plain folder once and never deletes it", () => {
  const mon = mon_add();
  const home = DeviceTools.mon_dir(mon);
  const r = repo();
  const at = (name: string) => path.join(home, "submons", name);
  for (const name of ["old", "dirty", "unpushed", "young", "live"]) {
    Worktree.make(r, "main", "scratch/" + name, at(name));
  }
  git(at("old"), "push", "-q", "origin", "scratch/old");
  git(at("dirty"), "push", "-q", "origin", "scratch/dirty");
  fs.writeFileSync(path.join(at("dirty"), "draft.txt"), "draft\n");
  git(at("unpushed"), "commit", "-q", "--allow-empty", "-m", "mine");
  git(at("young"), "push", "-q", "origin", "scratch/young");
  git(at("live"), "push", "-q", "origin", "scratch/live");
  Submon.add({ id: crypto.randomUUID().slice(0, 8), name: "live", mon, repo: r, base: "main", branch: "scratch/live", worktree: at("live"), provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "submons", "live-e"), script: "", lead: "", report: "mon", ephemeral: 0 }, "the task");
  const notes = path.join(home, "notes");
  fs.mkdirSync(notes, { recursive: true });
  fs.utimesSync(notes, new Date("2026-01-02T12:00:00Z"), new Date("2026-01-02T12:00:00Z"));
  const soon = new Date(clock + NEXT);
  fs.utimesSync(at("young"), soon, soon);

  tick();
  expect(["old", "dirty", "unpushed", "young", "live"].filter((name) => fs.existsSync(at(name)))).toEqual(["dirty", "unpushed", "young", "live"]);
  expect(git(r, "branch", "--list", "scratch/old")).toBe("scratch/old");
  tick();
  expect(fs.existsSync(notes)).toBe(true);
  expect(Todo.items(mon).map((i) => [i.state, i.topic, i.text, i.note])).toEqual([["waiting", "Cleanup", "1 old scratch folder kept: only a clean worktree whose work is on a remote is removed", notes + ": not a git worktree, untouched since 2026-01-02"]]);
});

test("with worktree_days 0 the sweep removes no scratch worktree", () => {
  const home = DeviceTools.mon_dir(mon_add());
  const r = repo();
  const dir = path.join(home, "submons", "old");
  Worktree.make(r, "main", "scratch/off", dir);
  git(dir, "push", "-q", "origin", "scratch/off");
  process.env.MONHIVE_WORKTREE_DAYS = "0";
  config.config_reload();
  try {
    tick();
  } finally {
    delete process.env.MONHIVE_WORKTREE_DAYS;
    config.config_reload();
  }
  expect(fs.existsSync(dir)).toBe(true);
});

test("an idle pushed submon whose report its mon hasn't received, or whose submon's report its lead hasn't, isn't archived till it has", () => {
  const r = repo();
  const lead = submon("mon-g", r);
  git(lead.worktree, "push", "-q", "origin", lead.branch);
  const worktree = path.join(path.dirname(r), "sub-g");
  Worktree.make(r, "main", "monhive/sub-g", worktree);
  git(worktree, "push", "-q", "origin", "monhive/sub-g");
  const w = Submon.add({ id: crypto.randomUUID().slice(0, 8), name: "sub-g", mon: "mon-g", repo: r, base: "main", branch: "monhive/sub-g", worktree, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "submons", "sub-g"), script: "", lead: lead.id, report: "mon", ephemeral: 0 }, "the task");
  const wakes = Submon.apply(w.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Found it." } }, () => false).flatMap((f) => (f.do === "deliver" ? [f.delivery.id] : []));
  const now = Date.now();

  const refused = () => Submons.sweep(now + 4 * DAY, 3).filter((x) => x.mon === "mon-g");

  expect(refused()).toEqual([]);
  expect([Submon.get(lead.id)?.archived, Submon.get(w.id)?.archived]).toEqual([0, 0]);

  wakes.forEach(Submon.sent);
  expect(refused()).toEqual([]);
  expect([Submon.get(lead.id)?.archived, Submon.get(w.id)?.archived]).toEqual([1, 1]);
});
