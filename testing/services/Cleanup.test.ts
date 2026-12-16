import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Cleanup } from "../../Cleanup.ts";
import * as config from "../../Config.ts";
import { Machine } from "../../Machine.ts";
import { Session } from "../../Session.ts";
import { Sessions } from "../../Sessions.ts";
import { Team } from "../../Team.ts";
import { Todo } from "../../Todo.ts";
import { Worktree } from "../../Worktree.ts";
import { git, repo } from "../rig.ts";

const DAY = 864e5;

Team.open();

// each tick a week and a day after the last, so each sweeps the scratch
// folders too, long after anything here was last touched
let clock = Date.now() + 20 * DAY;

function tick(): number {
  clock += 8 * DAY;
  Cleanup.tick(clock);
  return clock;
}

let made = 0;

// a subagent of agent's whose run is done: on a branch of its own in a
// worktree of r, or with no repo in a folder of its own
function submon(agent: string, r: string | null): Session {
  const name = "sub" + ++made;
  const id = crypto.randomUUID().slice(0, 8);
  const worktree = r === null ? path.join(DIR, "folders", name) : path.join(path.dirname(r), name);
  if (r === null) {
    fs.mkdirSync(worktree, { recursive: true });
  } else {
    Worktree.make(r, "main", "troop/" + name, worktree);
  }
  const s = Session.add({ id, name, agent, repo: r ?? "", base: r === null ? "" : "main", branch: r === null ? "" : "troop/" + name, worktree, provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", id), script: "", parent: "", report: "agent", ephemeral: 0 }, "the task");
  Session.apply(s.id, { seq: 1, at: 1, ev: { k: "end", ok: true, text: "Done." } }, () => false);
  return s;
}

function mon(): string {
  return Team.add({ name: "Mon" + ++made, about: "", picture: "", prompt: null, claude: "" }).id;
}

test("a finished submon idle for the days set, its work pushed, is archived: its worktree and branch gone, its record kept; one idle for less, or with 0 days set, is not", () => {
  const r = repo();
  const s = submon("agent-a", r);
  git(s.worktree, "commit", "-q", "--allow-empty", "-m", "work");
  git(s.worktree, "push", "-q", "origin", s.branch);
  const now = Date.now();

  expect(Sessions.sweep(now + 2 * DAY, 3)).toEqual([]);
  expect(Sessions.sweep(now + 30 * DAY, 0)).toEqual([]);
  expect([Session.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([0, true]);

  expect(Sessions.sweep(now + 4 * DAY, 3)).toEqual([]);
  expect([Session.get(s.id)?.archived, fs.existsSync(s.worktree), git(r, "branch", "--list", s.branch)]).toEqual([1, false, ""]);
});

test("an idle submon with commits on no remote keeps its worktree, and its mon gets one waiting item naming it and why, however many sweeps; once pushed, a later sweep archives it", () => {
  const r = repo();
  const s = submon("agent-b", r);
  git(s.worktree, "commit", "-q", "--allow-empty", "-m", "work");

  tick();
  tick();
  expect(fs.existsSync(s.worktree)).toBe(true);
  expect(Todo.items("agent-b").map((i) => [i.state, i.topic, i.text, i.note])).toEqual([["waiting", "Cleanup", "1 finished submon not archived: archiving would delete work kept nowhere else", s.name + ": " + s.worktree + " has 1 commit not pushed: push it first, or force"]]);

  git(s.worktree, "push", "-q", "origin", s.branch);
  tick();
  expect([Session.get(s.id)?.archived, fs.existsSync(s.worktree)]).toEqual([1, false]);
  expect(Todo.items("agent-b")).toHaveLength(1);
});

test("an idle submon in a plain folder isn't archived nor its folder deleted, and its mon is told once", () => {
  const s = submon("agent-c", null);
  fs.writeFileSync(path.join(s.worktree, "notes.txt"), "notes\n");

  tick();
  tick();
  expect([Session.get(s.id)?.archived, fs.readFileSync(path.join(s.worktree, "notes.txt"), "utf8")]).toEqual([0, "notes\n"]);
  expect(Todo.items("agent-c").map((i) => [i.state, i.topic, i.text, i.note])).toEqual([["waiting", "Cleanup", "1 finished submon not archived: archiving would delete work kept nowhere else", s.name + ": its folder isn't a git worktree, so archiving would delete it"]]);
});

test("the sweep has a submon's repo forget a worktree whose folder was removed by hand", () => {
  const r = repo();
  const live = Session.add({ id: crypto.randomUUID().slice(0, 8), name: "live", agent: "agent-d", repo: r, base: "main", branch: "troop/live", worktree: path.join(path.dirname(r), "live"), provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", "live-d"), script: "", parent: "", report: "agent", ephemeral: 0 }, "the task");
  Worktree.make(r, "main", live.branch, live.worktree);
  const gone = path.join(path.dirname(r), "gone");
  git(r, "worktree", "add", "-q", "--detach", gone, "main");
  fs.rmSync(gone, { recursive: true });

  tick();
  expect(git(r, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => path.basename(l))).toEqual(["app", "live"]);
});

test("the weekly sweep removes a mon's old scratch worktree that is clean and pushed, keeping its branch; spares a dirty, an unpushed, a young one and a live submon's; tells of an old plain folder once and never deletes it", () => {
  const agent = mon();
  const home = Machine.agent_dir(agent);
  const r = repo();
  const at = (name: string) => path.join(home, "sessions", name);
  for (const name of ["old", "dirty", "unpushed", "young", "live"]) {
    Worktree.make(r, "main", "scratch/" + name, at(name));
  }
  git(at("old"), "push", "-q", "origin", "scratch/old");
  git(at("dirty"), "push", "-q", "origin", "scratch/dirty");
  fs.writeFileSync(path.join(at("dirty"), "draft.txt"), "draft\n");
  git(at("unpushed"), "commit", "-q", "--allow-empty", "-m", "mine");
  git(at("young"), "push", "-q", "origin", "scratch/young");
  git(at("live"), "push", "-q", "origin", "scratch/live");
  Session.add({ id: crypto.randomUUID().slice(0, 8), name: "live", agent, repo: r, base: "main", branch: "scratch/live", worktree: at("live"), provider: "claude", account: "", model: "claude-haiku-5-5", effort: "low", memory: 0, write: 1, dir: path.join(DIR, "sessions", "live-e"), script: "", parent: "", report: "agent", ephemeral: 0 }, "the task");
  const notes = path.join(home, "notes");
  fs.mkdirSync(notes, { recursive: true });
  fs.utimesSync(notes, new Date("2026-01-02T12:00:00Z"), new Date("2026-01-02T12:00:00Z"));
  const soon = new Date(clock + 8 * DAY);
  fs.utimesSync(at("young"), soon, soon);

  tick();
  expect(["old", "dirty", "unpushed", "young", "live"].filter((name) => fs.existsSync(at(name)))).toEqual(["dirty", "unpushed", "young", "live"]);
  expect(git(r, "branch", "--list", "scratch/old")).toBe("scratch/old");
  tick();
  expect(fs.existsSync(notes)).toBe(true);
  expect(Todo.items(agent).map((i) => [i.state, i.topic, i.text, i.note])).toEqual([["waiting", "Cleanup", "1 old scratch folder kept: only a clean worktree whose work is on a remote is removed", notes + ": no git repository, untouched since 2026-01-02"]]);
});

test("with worktree_days 0 the sweep removes no scratch worktree", () => {
  const home = Machine.agent_dir(mon());
  const r = repo();
  const dir = path.join(home, "sessions", "old");
  Worktree.make(r, "main", "scratch/off", dir);
  git(dir, "push", "-q", "origin", "scratch/off");
  process.env.TROOP_WORKTREE_DAYS = "0";
  config.config_reload();
  try {
    tick();
  } finally {
    delete process.env.TROOP_WORKTREE_DAYS;
    config.config_reload();
  }
  expect(fs.existsSync(dir)).toBe(true);
});
