import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Cleanup, Submon, Submons } from "../../features/submons/submons.ts";
import * as config from "../../core/config/config.ts";
import { Answers } from "../../core/answers/answers.ts";
import { Owner } from "../../core/auth/auth.ts";
import { DeviceTools } from "../../core/devices/devices.ts";
import { Disk } from "../../core/disk/disk.ts";
import { Team } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import { Waits } from "../../core/waits/waits.ts";
import { Worktree } from "../../core/workspace/workspace.ts";
import type { MonId } from "../../lib/ids.ts";
import { get } from "../../lib/json.ts";
import { git, repo } from "../rig.ts";
import { mon_id, submon_id } from "../ids.ts";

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

function submon(mon: MonId, r: string | null): Submon {
  const name = "sub" + ++made;
  const id = submon_id(crypto.randomUUID().slice(0, 8));
  const worktree = r === null ? path.join(DIR, "folders", name) : path.join(path.dirname(r), name);
  if (r === null) {
    fs.mkdirSync(worktree, { recursive: true });
  } else {
    Worktree.make({ repo: r, base: "main", branch: "monland/" + name, dir: worktree });
  }
  const s = Submon.add({ id, name, mon, ...(r === null ? { repo: null, base: null, branch: null } : { repo: r, base: "main", branch: "monland/" + name }), worktree, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", id), script: null, lead: null, report: "mon", ephemeral: false }, "the task");
  Submon.apply(s.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));
  return s;
}

function mon_add(): MonId {
  return Team.add({ name: "Mon" + ++made, about: "", picture: "", prompt: null, account: "" }).id;
}

async function asked(mon: string): Promise<Array<{ key: string; text: string; note: unknown; options: string[] | undefined }>> {
  return Promise.all(Waits.of(mon).map(async ({ key, text, options }) => {
    const at = "/api/mons/" + mon + "/waits";
    const res = await Waits.ROUTE.run(new Request("http://127.0.0.1:8788" + at + "?key=" + encodeURIComponent(key)), at, Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, []));
    return { key, text, note: get(await res.json(), "note"), options };
  }));
}

test("a finished submon idle for the days set, its work pushed, is archived: its worktree and branch gone, its record kept; one idle for less, or with 0 days set, is not", () => {
  const r = repo();
  const s = submon(mon_id("mon-a"), r);
  git(s.worktree, "commit", "-q", "--allow-empty", "-m", "work");
  git(s.worktree, "push", "-q", "origin", "monland/" + s.name);
  const now = Date.now();

  expect(Submons.sweep(now + 2 * DAY, 3)).toEqual([]);
  expect(Submons.sweep(now + 30 * DAY, 0)).toEqual([]);
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([false, true]);

  expect(Submons.sweep(now + 4 * DAY, 3)).toEqual([]);
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree), git(r, "branch", "--list", "monland/" + s.name)]).toEqual([true, false, ""]);
});

test("an idle submon with commits on no remote keeps its worktree, and the user is asked once whether to archive it, however many sweeps; once pushed, a later sweep archives it", async () => {
  const r = repo();
  const s = submon(mon_id("mon-b"), r);
  git(s.worktree, "commit", "-q", "--allow-empty", "-m", "work");

  tick();
  tick();
  expect(fs.existsSync(s.worktree)).toBe(true);
  expect((await asked("mon-b")).map((w) => [w.text, w.note, w.options])).toEqual([["Archive submon " + s.name + "? It holds 1 commit kept nowhere else.", "1 commit not pushed", ["Archive", "Keep"]]]);

  git(s.worktree, "push", "-q", "origin", "monland/" + s.name);
  tick();
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([true, false]);
  expect(Waits.of("mon-b")).toEqual([]);
});

test("an archive request with no body archives a submon whose work is pushed, and refuses one whose work would be lost, as one with force false", async () => {
  const tools = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, []);
  const key = "k".repeat(43);
  Owner.open().query("insert into logins values (?, 'a browser', 0)").run(new Bun.CryptoHasher("sha256").update(key).digest("hex"));
  const archive = async (s: Submon, body?: string) => {
    const url = "/api/submons/" + s.id + "/archive";
    const req = new Request("http://127.0.0.1:8788" + url, { method: "POST", headers: { authorization: "Bearer " + key }, body });
    return (await Submons.ROUTES.find((r) => r.path.test(url))?.run(req, url, tools))?.status;
  };
  const [pushed, lost] = [submon(mon_id("mon-r"), repo()), submon(mon_id("mon-r"), repo())];
  git(lost.worktree, "commit", "-q", "--allow-empty", "-m", "work");

  expect([await archive(pushed), Submon.get(pushed.id)?.archived]).toEqual([200, true]);
  expect([await archive(lost), await archive(lost, '{"force":false}'), Submon.get(lost.id)?.archived]).toEqual([409, 409, false]);
  expect([await archive(lost, '{"force":true}'), Submon.get(lost.id)?.archived]).toEqual([200, true]);
});

test("an idle submon in a plain folder isn't archived nor its folder deleted, and its mon is told once", async () => {
  const s = submon(mon_id("mon-c"), null);
  fs.writeFileSync(path.join(s.worktree, "notes.txt"), "notes\n");

  tick();
  tick();
  expect([Submon.get(s.id)?.archived, fs.readFileSync(path.join(s.worktree, "notes.txt"), "utf8")]).toEqual([false, "notes\n"]);
  expect((await asked("mon-c")).map((w) => [w.text, w.note])).toEqual([["Archive submon " + s.name + "? It holds 1 file (6 B) kept nowhere else.", "notes.txt: 6 B"]]);
});

test("an idle submon in an empty plain folder isn't archived, and its question says the folder would go though it holds no file", () => {
  const s = submon(mon_id("mon-j"), null);

  tick();
  expect([Submon.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([false, true]);
  expect(Waits.of("mon-j").map((w) => [w.text, w.options])).toEqual([["Archive submon " + s.name + "? Its folder isn't in git, so archiving deletes it, though it holds no file.", ["Archive", "Keep"]]]);
});

test("a lead with a commit on no remote, its submon in an empty plain folder, gets a question naming the commit", async () => {
  const lead = submon(mon_id("mon-k"), repo());
  git(lead.worktree, "commit", "-q", "--allow-empty", "-m", "work");
  const folder = path.join(DIR, "folders", "sub-k");
  fs.mkdirSync(folder, { recursive: true });
  const w = Submon.add({ id: submon_id(crypto.randomUUID().slice(0, 8)), name: "sub-k", mon: mon_id("mon-k"), repo: null, base: null, branch: null, worktree: folder, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "sub-k"), script: null, lead: lead.id, report: "mon", ephemeral: false }, "the task");
  Submon.apply(w.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));

  tick();
  expect((await asked("mon-k")).map((w) => [w.text, w.note])).toEqual([["Archive submon " + lead.name + "? It holds 1 commit kept nowhere else.", "1 commit not pushed"]]);
});

test("a lead with a file not committed, its submon's plain folder gone, gets an item saying Monland couldn't tell, never one saying it holds nothing", () => {
  const lead = submon(mon_id("mon-l"), repo());
  fs.writeFileSync(path.join(lead.worktree, "a.txt"), "a\n");
  const folder = path.join(DIR, "folders", "sub-l");
  const w = Submon.add({ id: submon_id(crypto.randomUUID().slice(0, 8)), name: "sub-l", mon: mon_id("mon-l"), repo: null, base: null, branch: null, worktree: folder, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "sub-l"), script: null, lead: lead.id, report: "mon", ephemeral: false }, "the task");
  Submon.apply(w.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false).forEach((f) => f.do === "deliver" && Submon.sent(f.delivery.id));

  tick();
  expect(Waits.of("mon-l").map((w) => w.text)).toEqual(["Archive submon " + lead.name + "? Monland couldn't tell what archiving it would delete."]);
});

test("each refused submon of a mon gets a waiting item of its own, saying in plain words what archiving would delete and how big, the biggest first, its install folders left out, and no absolute path", async () => {
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), "uploads/\nnode_modules/\n");
  fs.writeFileSync(path.join(r, "package.json"), "{}\n");
  git(r, "add", ".");
  git(r, "commit", "-qm", "ignore");
  const photos = submon(mon_id("mon-h"), r);
  const drafts = submon(mon_id("mon-h"), repo());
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
  const items = await asked("mon-h");
  expect(items.map((w) => [w.text, w.note, w.options]).toSorted()).toEqual([
    ["Archive submon " + photos.name + "? It holds 2 commits and 3 files (5.0 KB) kept nowhere else.", "2 commits not pushed\nuploads/: 2 files, 4.0 KB\nnotes.txt: 1.0 KB", ["Archive", "Keep"]],
    ["Archive submon " + drafts.name + "? It holds 6 files (20.5 KB) kept nowhere else.", "a.txt: 5.9 KB\nb.txt: 4.9 KB\nc.txt: 3.9 KB\nd.txt: 2.9 KB\nand 2 more", ["Archive", "Keep"]],
  ].toSorted());
  expect(JSON.stringify(items)).not.toContain(os.tmpdir());
});

test("a refused submon's question answered Keep, marked done, is never asked again", () => {
  const s = submon(mon_id("mon-i"), repo());
  fs.writeFileSync(path.join(s.worktree, "draft.txt"), "draft\n");

  tick();
  Waits.done("mon-i", Waits.of("mon-i")[0].key);
  tick();
  tick();
  expect(Waits.of("mon-i")).toEqual([]);
});

test("an answered question goes at the next tick, the folders' and a submon's kept one; a submon's answered Archive stays while the submon does", async () => {
  const mon = mon_add();
  const kept = submon(mon, repo());
  const archived = submon(mon, repo());
  [kept, archived].forEach((s) => fs.writeFileSync(path.join(s.worktree, "draft.txt"), "draft\n"));
  const notes = path.join(DeviceTools.mon_dir(mon), "notes");
  fs.mkdirSync(notes, { recursive: true });
  fs.utimesSync(notes, new Date("2026-01-02T12:00:00Z"), new Date("2026-01-02T12:00:00Z"));
  const tools = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, []);
  const told: string[] = [];
  Answers.boot({ tools, changed: () => {}, tell: (_, __, text) => {
    told.push(text);
    return Promise.resolve(null);
  } });
  const key = crypto.randomUUID();
  Owner.open().query("insert into logins values (?, 'a browser', 0)").run(new Bun.CryptoHasher("sha256").update(key).digest("hex"));
  tick();
  const picks: Record<string, string> = { ["submon " + kept.id]: "Keep", ["submon " + archived.id]: "Archive", ["folder " + notes]: "Delete what isn't needed" };
  const at = "/api/mons/" + mon + "/answers";
  const answers = Waits.of(mon).map((w) => ({ addon: null, key: w.key, stamp: w.stamp, pick: picks[w.key] }));
  const res = await Answers.ROUTE.run(new Request("http://127.0.0.1:8788" + at, { method: "POST", headers: { cookie: "monland=" + key, "content-type": "application/json" }, body: JSON.stringify({ id: crypto.randomUUID(), answers }) }), at, tools);
  expect(res.status).toBe(200);
  expect(told.join()).toContain(notes + ": not a git worktree, untouched since 2026-01-02\n\nDelete what isn't needed");

  tick();
  expect(Waits.of(mon).map((w) => w.key)).toEqual(["submon " + archived.id]);
});

test("the sweep has a submon's repo forget a worktree whose folder was removed by hand", () => {
  const r = repo();
  const live = Submon.add({ id: submon_id(crypto.randomUUID().slice(0, 8)), name: "live", mon: mon_id("mon-d"), repo: r, base: "main", branch: "monland/live", worktree: path.join(path.dirname(r), "live"), provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "live-d"), script: null, lead: null, report: "mon", ephemeral: false }, "the task");
  Worktree.make({ repo: r, base: "main", branch: "monland/live", dir: live.worktree });
  const gone = path.join(path.dirname(r), "gone");
  git(r, "worktree", "add", "-q", "--detach", gone, "main");
  fs.rmSync(gone, { recursive: true });

  tick();
  expect(git(r, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => path.basename(l))).toEqual(["app", "live"]);
});

test("the weekly sweep removes a mon's old scratch worktree that is clean and pushed, keeping its branch; spares a dirty, an unpushed, a young one and a live submon's; tells of an old plain folder once and never deletes it", async () => {
  const mon = mon_add();
  const home = DeviceTools.mon_dir(mon);
  const r = repo();
  const at = (name: string) => path.join(home, "submons", name);
  for (const name of ["old", "dirty", "unpushed", "young", "live"]) {
    Worktree.make({ repo: r, base: "main", branch: "scratch/" + name, dir: at(name) });
  }
  git(at("old"), "push", "-q", "origin", "scratch/old");
  git(at("dirty"), "push", "-q", "origin", "scratch/dirty");
  fs.writeFileSync(path.join(at("dirty"), "draft.txt"), "draft\n");
  git(at("unpushed"), "commit", "-q", "--allow-empty", "-m", "mine");
  git(at("young"), "push", "-q", "origin", "scratch/young");
  git(at("live"), "push", "-q", "origin", "scratch/live");
  Submon.add({ id: submon_id(crypto.randomUUID().slice(0, 8)), name: "live", mon, repo: r, base: "main", branch: "scratch/live", worktree: at("live"), provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "live-e"), script: null, lead: null, report: "mon", ephemeral: false }, "the task");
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
  expect((await asked(mon)).map((w) => [w.text, w.note, w.options])).toEqual([["Clean up 1 old scratch folder? Monland can't tell what in it is still needed.", notes + ": not a git worktree, untouched since 2026-01-02", ["Delete what isn't needed", "Keep"]]]);
});

test("the sweep spares the worktree of a submon whose record a later version left in a status this one doesn't know", () => {
  const mon = mon_add();
  const r = repo();
  const dir = path.join(DeviceTools.mon_dir(mon), "submons", "later");
  Worktree.make({ repo: r, base: "main", branch: "scratch/later", dir });
  git(dir, "push", "-q", "origin", "scratch/later");
  const id = submon_id("6d000001");
  Submon.add({ id, name: "later", mon, repo: r, base: "main", branch: "scratch/later", worktree: dir, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", id), script: null, lead: null, report: "mon", ephemeral: false }, "the task");
  Disk.open().query("update submons set status = 'paused' where id = ?").run(id);

  tick();
  expect(fs.existsSync(dir)).toBe(true);
});

test("with worktree_days 0 the sweep removes no scratch worktree", () => {
  const home = DeviceTools.mon_dir(mon_add());
  const r = repo();
  const dir = path.join(home, "submons", "old");
  Worktree.make({ repo: r, base: "main", branch: "scratch/off", dir });
  git(dir, "push", "-q", "origin", "scratch/off");
  config.config_save({ worktree_days: 0 });
  config.config_reload();
  try {
    tick();
  } finally {
    config.config_save({ worktree_days: null });
    config.config_reload();
  }
  expect(fs.existsSync(dir)).toBe(true);
});

test("an idle pushed submon whose report its mon hasn't received, or whose submon's report its lead hasn't, isn't archived till it has", () => {
  const r = repo();
  const lead = submon(mon_id("mon-g"), r);
  git(lead.worktree, "push", "-q", "origin", "monland/" + lead.name);
  const worktree = path.join(path.dirname(r), "sub-g");
  Worktree.make({ repo: r, base: "main", branch: "monland/sub-g", dir: worktree });
  git(worktree, "push", "-q", "origin", "monland/sub-g");
  const w = Submon.add({ id: submon_id(crypto.randomUUID().slice(0, 8)), name: "sub-g", mon: mon_id("mon-g"), repo: r, base: "main", branch: "monland/sub-g", worktree, provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir: path.join(DIR, "submons", "sub-g"), script: null, lead: lead.id, report: "mon", ephemeral: false }, "the task");
  const wakes = Submon.apply(w.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Found it." } }, () => false).flatMap((f) => (f.do === "deliver" ? [f.delivery.id] : []));
  const now = Date.now();

  const refused = () => Submons.sweep(now + 4 * DAY, 3).filter((x) => x.mon === "mon-g");

  expect(refused()).toEqual([]);
  expect([Submon.get(lead.id)?.archived, Submon.get(w.id)?.archived]).toEqual([false, false]);

  wakes.forEach(Submon.sent);
  expect(refused()).toEqual([]);
  expect([Submon.get(lead.id)?.archived, Submon.get(w.id)?.archived]).toEqual([true, true]);
});
