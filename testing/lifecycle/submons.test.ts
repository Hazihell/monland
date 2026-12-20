import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chat, down, fake, gate, git, model, shell, Monhive, repo, ROOT, said, SUB, tag, until, waiting, write, type Submon } from "../rig.ts";

afterAll(down);

type Log = Array<{ ev: { k: string; text?: string; error?: boolean; input?: string } }>;

// the results its log has with text in them
function results(log: Log, text: string): Log {
  return log.filter((x) => x.ev.k === "result" && x.ev.text?.includes(text) === true);
}

// the earliest model call whose newest message has match, as ms since 1970
async function asked(match: string): Promise<number> {
  return Math.min(...(await fake.seen(match)).map((s) => Date.parse(s.at)));
}

// its chat on claude-sub, which calls Montroop's subagent tool through Claude Code
test.concurrent("one with no repo starts with its agent's view, in a folder of its own, and zooms its agent's memory", async () => {
  const k = await Monhive.up(SUB);
  const t = tag();
  await fake.next(t + ": remember", { what: "reply", text: "Noted." });
  await k.tell(t + ": remember the heron-" + t);
  await until("the agent's answer", async () => (await chat(k)).some((m) => m.text === "Noted."));
  const id = (await chat(k)).findIndex((m) => m.text.startsWith(t + ": remember"));
  await fake.next(t + ": work", { what: "tool", calls: [["zoom", { id, n: 1 }]] });
  const [s] = await k.submons({ task: t + ": work", name: "mz" });

  const done = await s.status("done");
  expect(done.worktree).toBe(path.join(k.dir, "scratch", k.mon, "sessions", "mz"));
  expect(fs.existsSync(done.worktree)).toBe(true);
  expect(results(done.log, "remember the heron-" + t).map((x) => x.ev.error)).toEqual([false]);
  const first = JSON.stringify((await fake.body(t + ": work") as { messages: unknown[] }).messages[0]);
  expect(first).toContain("<chat>");
  expect(first).toContain("heron-" + t);
  await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
});

test.concurrent("codex: one with no repo starts with its agent's view, in a folder of its own, and zooms its agent's memory", async () => {
  const k = await Monhive.on("codex");
  const t = tag();
  await fake.next(t + ": remember", { what: "reply", text: "Noted." });
  await k.tell(t + ": remember the heron-" + t);
  await until("the agent's answer", async () => (await chat(k)).some((m) => m.text === "Noted."));
  const id = (await chat(k)).findIndex((m) => m.text.startsWith(t + ": remember"));
  await fake.next(t + ": work", { what: "tool", calls: [["zoom", { id, n: 1 }]] });
  const [s] = await k.submons({ task: t + ": work", name: "mz", ...model("codex") });

  const done = await s.status("done");
  expect(done.worktree).toBe(path.join(k.dir, "scratch", k.mon, "sessions", "mz"));
  expect(results(done.log, "remember the heron-" + t).map((x) => x.ev.error)).toEqual([false]);
  const first = JSON.stringify(((await fake.body(t + ": work")) as { input: Array<{ role?: string }> }).input.findLast((i) => i.role === "user"));
  expect(first).toContain("<chat>");
  expect(first).toContain("heron-" + t);
  await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
});

test.concurrent("three started at once: the first at once, the others once it has begun to answer, each waking its agent once", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": one", { what: "stall", ms: 1500 });
  const all = await k.submons({ task: t + ": one", name: "s1" }, { task: t + ": two", name: "s2" }, { task: t + ": three", name: "s3" });

  await Promise.all(all.map((s) => s.status("done")));
  const one = await asked(t + ": one");
  expect(await asked(t + ": two")).toBeGreaterThanOrEqual(one + 1500);
  expect(await asked(t + ": three")).toBeGreaterThanOrEqual(one + 1500);
  for (const s of all) {
    await until(s.name + "'s done wake", async () => await said(k, s.woke("done:")) === 1);
  }
});

for (const via of ["subagent", "codex"] as const) {
  test.concurrent(via + ": a review with write false works on a worktree on no branch, its edit tools denied, removed when its run ends", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    const r = repo();
    const file = path.join(k.dir, "scratch", k.mon, "sessions", "rv", "written-" + t);
    await fake.next(t + ": review", { what: "tool", calls: [write(via, file, "x")] });
    const [s] = await k.submons({ task: t + ": review", name: "rv", repo: r, base: "main", write: false, ...model(via) });

    const done = await s.status("done");
    expect(done.log.find((x) => x.ev.k === "result")?.ev).toMatchObject({ error: true });
    await until("its worktree removed", () => !fs.existsSync(done.worktree));
    expect(fs.existsSync(file)).toBe(false);
    expect(git(r, "branch", "--list", "troop/rv")).toBe("");
    await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
  });
}

test.concurrent("one given a branch works on that new branch, its start says so, and archive removes it", async () => {
  const k = await Monhive.up();
  const t = tag();
  const r = repo();
  const branch = "feat/" + t + "-named";
  const [s] = await k.submons({ task: t + ": work", name: "nb", repo: r, base: "main", branch });

  await s.status("done");
  expect(git(s.worktree, "symbolic-ref", "--short", "HEAD")).toBe(branch);
  expect(git(r, "branch", "--list", "troop/nb")).toBe("");
  expect(await fake.seen("branch " + branch + " in " + r + ")")).not.toEqual([]);
  await fake.next(t + ": archive", { what: "tool", calls: [["subagent", { action: "archive", name: "nb" }]] });
  await k.tell(t + ": archive");
  await until("its branch removed", () => git(r, "branch", "--list", branch) === "");
});

test.concurrent("a Claude Code subagent's own isolated helpers get their worktrees beside the subagent's, from its HEAD, with the files .worktreeinclude names, none in the repo's checkout, and those that keep nothing go when its run ends", async () => {
  const k = await Monhive.up();
  const t = tag();
  const r = repo();
  fs.writeFileSync(path.join(r, ".gitignore"), ".env\n");
  git(r, "add", ".");
  git(r, "commit", "-qm", "ignore");
  fs.writeFileSync(path.join(r, ".worktreeinclude"), ".env\n");
  fs.writeFileSync(path.join(r, ".env"), "SECRET=" + t + "\n");
  const helper = (prompt: string): [string, unknown] => ["Agent", { description: "helper", prompt, subagent_type: "general-purpose", isolation: "worktree", run_in_background: false }];
  await fake.next(t + ": spawn", { what: "tool", calls: [helper(t + ": inside"), helper(t + ": idle")] });
  await fake.next(t + ": inside", { what: "tool", calls: [["Bash", { command: "git commit -q --allow-empty -m helper-" + t }]] });
  const [s] = await k.submons({ task: t + ": spawn", name: "hp", repo: r, base: "main" });

  await s.status("done");
  const nest = s.worktree + ".worktrees";
  const kept = fs.readdirSync(nest).map((name) => path.join(nest, name));
  expect(kept).toHaveLength(1);
  expect(git(kept[0], "log", "-1", "--format=%s")).toBe("helper-" + t);
  expect(git(kept[0], "rev-parse", "HEAD^")).toBe(git(s.worktree, "rev-parse", "HEAD"));
  expect(fs.readFileSync(path.join(kept[0], ".env"), "utf8")).toBe("SECRET=" + t + "\n");
  expect(git(r, "branch", "--list", "worktree-*").trim()).toBe("+ worktree-" + path.basename(kept[0]));
  expect(fs.existsSync(path.join(r, ".claude", "worktrees"))).toBe(false);
});

test.concurrent("a subagent with no repo that made its folder a repo keeps its isolated helper's worktree in that folder, so it goes with it", async () => {
  const k = await Monhive.up();
  const t = tag();
  const commit = (what: string) => "git -c user.email=a@example.com -c user.name=a commit -q --allow-empty -m " + what;
  await fake.next(t + ": init", { what: "tool", calls: [["Bash", { command: "git init -q -b main . && " + commit("init") }]] });
  const [s] = await k.submons({ task: t + ": init", name: "fr" });
  await s.status("done");
  await fake.next(t + ": spawn", { what: "tool", calls: [["Agent", { description: "helper", prompt: t + ": inside", subagent_type: "general-purpose", isolation: "worktree", run_in_background: false }]] });
  await fake.next(t + ": inside", { what: "tool", calls: [["Bash", { command: commit("helper-" + t) }]] });
  await until("its second run sent", async () => (await s.say(t + ": spawn", "r-" + t)).status === 200);
  await until("its second run done", async () => (await s.page()).runs.length === 2 && (await s.page()).status === "done");

  expect(fs.readdirSync(path.join(s.worktree, ".claude", "worktrees"))).toHaveLength(1);
  await fake.next(t + ": archive", { what: "tool", calls: [["subagent", { action: "archive", name: "fr", force: true }]] });
  await k.tell(t + ": archive");
  await until("its folder removed", () => !fs.existsSync(s.worktree));
  expect(fs.existsSync(s.worktree + ".worktrees")).toBe(false);
});

test.concurrent("a start with a task whose branch can't be made starts none of its tasks, and says why", async () => {
  const k = await Monhive.up();
  const t = tag();
  const r = repo();
  const linked = path.join(path.dirname(r), "linked");
  git(r, "worktree", "add", "-q", "-b", "side-" + t, linked, "main");
  git(r, "branch", "troop/kept", "main");
  const fine = { task: t + ": fine", name: "fine", repo: r, base: "main" };
  const starts: Array<[Array<Record<string, unknown>>, string]> = [
    [[fine, { task: t + ": kept", name: "kept", repo: r }], "Task 2 (\"" + t + ": kept\"): The repo has a branch troop/kept already"],
    [[fine, { task: t + ": invalid", repo: r, branch: "bad.." + t }], "Task 2 (\"" + t + ": invalid\"): bad.." + t + " is no valid branch name"],
    [[fine, { task: t + ": twice", repo: r, branch: "troop/fine" }], "Task 2 (\"" + t + ": twice\"): another of these tasks works on branch troop/fine in this repo already: give each its own. Nothing started."],
    [[{ task: t + ": here", repo: r, branch: "feat/" + t }, { task: t + ": linked", repo: linked, branch: "feat/" + t }], "Task 2 (\"" + t + ": linked\"): another of these tasks works on branch feat/" + t + " in this repo already: give each its own. Nothing started."],
    [[{ task: t + ": parent", repo: r, branch: "feat/" + t }, { task: t + ": child", repo: r, branch: "feat/" + t + "/more" }], "Task 2 (\"" + t + ": child\"): another of these tasks works on branch feat/" + t + " in this repo, so git can't keep feat/" + t + "/more beside it: pick another name. Nothing started."],
    [[{ task: t + ": review", repo: r, write: false, branch: "feat/" + t }], "Task 1 (\"" + t + ": review\"): branch needs write true: with write false it works on no branch. Nothing started."],
    [[{ task: t + ": folder", branch: "feat/" + t }], "Task 1 (\"" + t + ": folder\"): branch needs a repo: without one it works in a folder of its own. Nothing started."],
  ];
  await fake.next(t + ": start", { what: "tool", calls: starts.map(([tasks]) => ["subagent", { action: "start", tasks: tasks.map((x) => ({ model: "haiku-5.5", ...x })) }]) });
  await k.tell(t + ": start");

  const told = await until("the starts' answers", async () => (await fake.last("(\"" + t + ": ")).map((m) => m.text).join("\n") || null);
  for (const [, why] of starts) {
    expect(told).toContain(why);
  }
  expect((await k.api("GET", "/api/sessions?agent=" + k.mon)).json as unknown).toEqual([]);
  expect(git(r, "branch", "--format=%(refname:short)").split("\n")).toEqual(["main", "side-" + t, "troop/kept"]);
});

test.concurrent("a review stopped mid-run has its worktree removed once its holder has ended", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": review", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [s] = await k.submons({ task: t + ": review", name: "rs", repo: repo(), base: "main", write: false });
  await until("the command running", () => waiting(t));
  expect((await k.api("POST", "/api/sessions/" + s.id + "/stop", {})).status).toBe(200);

  await until("its worktree removed", () => !fs.existsSync(s.worktree));
  expect(waiting(t)).toBe(false);
});

test.concurrent("one lists with its task, model and effort, and how full its context was at its latest request", async () => {
  const k = await Monhive.up();
  const t = tag();
  await fake.next(t + ": count the herons", { what: "reply", text: "Twelve.", used: { input: 1200, read: 30000, write: 800 } });
  const [s] = await k.submons({ task: t + ": count the herons", name: "ls", model: "haiku-5.5", effort: "low", memory: false });

  const done = await s.status("done");
  expect(done).toMatchObject({ task: t + ": count the herons", model: "haiku-5.5", effort: "low", meter: { tokens: 32000 } });
  expect(done.meter?.window).toBeGreaterThan(0);
});

test.concurrent("codex: one lists with its task and model, and how full its context was at its latest request", async () => {
  const k = await Monhive.on("codex");
  const t = tag();
  await fake.next(t + ": count the herons", { what: "reply", text: "Twelve.", used: { input: 1200, read: 30000, write: 800 } });
  const [s] = await k.submons({ task: t + ": count the herons", name: "ls", memory: false, ...model("codex") });

  expect(await s.status("done")).toMatchObject({ task: t + ": count the herons", model: "gpt-6-luna", meter: { tokens: 32000, window: 272e3 } });
});

for (const via of ["subagent", "codex"] as const) {
  test.concurrent(via + ": one waiting out a usage limit lists as waiting on it, with its reset, till it is stopped, and not once resumed", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    const reset = Date.now() + 3600e3;
    await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
    const [s] = await k.submons({ task: t + ": work", name: "lw", memory: false, ...model(via) });

    const parked = await until("it waits on the limit", async () => {
      const p = await s.page();
      return p.waits === "limit" ? p : null;
    });
    expect(parked).toMatchObject({ status: "running", meter: null });
    // the reset as the provider tells it, in whole seconds
    expect(Math.abs((parked.until ?? 0) - reset)).toBeLessThan(1000);
    expect((await k.api("POST", "/api/sessions/" + s.id + "/stop", {})).status).toBe(200);
    expect(await s.status("stopped")).toMatchObject({ waits: null, until: null });
    await fake.lift(reset);
    await fake.next(t + ": work", { what: "stall", ms: 3000 });
    await until("its holder gone", () => s.holder() === null);
    expect((await k.api("POST", "/api/sessions/" + s.id + "/resume", {})).status).toBe(200);

    expect(await s.status("running")).toMatchObject({ waits: null, until: null });
  });

  test.concurrent(via + ": a usage limit is waited out in its holder, and it goes on by itself at the reset", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    const reset = Date.now() + 3000;
    await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
    const [s] = await k.submons({ task: t + ": work", name: "ul", memory: false, ...model(via) });

    const done = await s.status("done");
    expect(done.runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
    expect(done.log.find((x) => x.ev.k === "end")?.at ?? 0).toBeGreaterThanOrEqual(reset);
    await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
    expect(await said(k, s.woke("failed:"))).toBe(0);
  });

  test.concurrent(via + ": a long usage limit shows on its row, and the user's word that it was reset early (resume) has it ask again", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    const reset = Date.now() + 3600e3;
    await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });
    const [s] = await k.submons({ task: t + ": work", name: "lr", memory: false, ...model(via) });
    await until("its row waiting on the limit", async () => (await s.page()).waits === "limit");
    await fake.lift(reset);
    await fake.next(t + ": it was reset", { what: "tool", calls: [["resume", {}]] });
    await k.tell(t + ": it was reset");

    expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1 }]);
    await until("the done wake", async () => await said(k, s.woke("done:")) === 1);
  });

  test.concurrent(via + ": one at work through a server restart goes on in the same holder, and wakes its agent once", async () => {
    const k = await Monhive.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, gate(t))] });
    await fake.next(t + "-done", { what: "reply", text: t + " finished" });
    const [s] = await k.submons({ task: t + ": work", name: "sr", memory: false, ...model(via) });
    await until("the command running", () => waiting(t));
    const holder = s.holder();
    await k.kill();
    await k.start();

    expect(s.holder()).toBe(holder);
    s.open(t);
    expect((await s.status("done")).runs).toMatchObject([{ n: 1, status: "done", attempts: 1, report: t + " finished" }]);
    await until("the done wake", async () => await said(k, s.woke("done: ") + t + " finished") === 1);
    expect(await said(k, s.woke("failed:"))).toBe(0);
  });
}

// a subagent (more: its task's options) whose call of a device's shell
// moves to the background as a job, once its run is over (it replies t
// waiting) with the job at work; go lets the job end (its report's run
// replies t job over)
async function backgrounded(k: Monhive, t: string, more: Record<string, unknown> = {}): Promise<{ s: Submon; go: () => void }> {
  const box = await k.device("box");
  await fake.next(t + ": work", { what: "tool", calls: [["shell", { device: "box", command: "echo " + t + "-bg; " + gate(t), timeout: 1 }]] });
  await fake.next(t + "-bg", { what: "reply", text: t + " waiting" });
  await fake.next(t + "-done", { what: "reply", text: t + " job over" });
  const [s] = await k.submons({ task: t + ": work", name: "jb", memory: false, ...more });
  await until("its run over, its job at work", async () => (await s.page()).status === "done" && waiting(t));
  return { s, go: () => fs.writeFileSync(path.join(box.scratch, k.mon, t), "") };
}

test.concurrent("a device's job a subagent's call moved to the background reports to that subagent, whose next run it starts, not to its agent", async () => {
  const k = await Monhive.up();
  const t = tag();
  const { s, go } = await backgrounded(k, t);
  go();

  const done = await until("its next run done", async () => {
    const p = await s.page();
    return p.runs.length === 2 && p.status === "done" ? p : null;
  });
  expect(done.runs[1].prompt).toMatch(new RegExp("^\\[Job j\\d+\\] box: exit 0 in \\d+ s, [\\s\\S]*" + t + "-done"));
  expect(done.runs[1].report).toBe(t + " job over");
  expect(await said(k, "[Job ")).toBe(0);
});

test.concurrent("a subagent whose device job outlasts its run wakes its agent once, after the run the job's report started, with that run's reply", async () => {
  const k = await Monhive.up();
  const t = tag();
  const { s, go } = await backgrounded(k, t);
  go();

  await until("the done wake", async () => await said(k, s.woke("done: " + t + " job over")) === 1);
  expect(await said(k, s.woke("done:"))).toBe(1);
});

test.concurrent("a message to a subagent whose job for its task before still runs wakes its agent with its answer, and the job's report later with its own", async () => {
  const k = await Monhive.up();
  const t = tag();
  const { s, go } = await backgrounded(k, t);
  await fake.next(t + ": and", { what: "reply", text: t + " answered" });
  await until("its holder ended", () => s.holder() === null);
  expect((await s.say(t + ": and", "q1")).status).toBe(200);

  await until("the answer's done wake", async () => await said(k, s.woke("done: " + t + " answered")) === 1);
  expect(waiting(t)).toBe(true);
  go();
  await until("the job's done wake", async () => await said(k, s.woke("done: " + t + " job over")) === 1);
  expect(await said(k, s.woke("done:"))).toBe(2);
});

test.concurrent("an ephemeral subagent whose device job outlasts its run is archived only after the run its report started, which wakes its agent", async () => {
  const k = await Monhive.up();
  const t = tag();
  const { s, go } = await backgrounded(k, t, { ephemeral: true });
  go();

  await until("the done wake", async () => await said(k, s.woke("done: " + t + " job over")) === 1);
  expect(await said(k, "[Job ")).toBe(0);
  await until("archived", async () => (await s.page()).archived);
});

test.concurrent("one on an API key runs Montroop's loop, told to read a folder's instructions, and its calls of Montroop's tools, on a device and on its agent's memory, are answered; its latest request's tokens make its meter", async () => {
  const model = "claude-api:haiku-5.5:low:slow";
  const k = await Monhive.up({ vendors: "claude-api", pick: model, compactor: model }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  await k.device("box");
  await fake.next(t + ": work", { what: "tool", calls: [["shell", { device: "box", command: "echo " + t + "-ran" }], ["search", { query: "heron-" + t }]] });
  await fake.next(t + "-ran", { what: "reply", text: t + " finished", used: { input: 900, read: 40000, write: 600 } });
  const [s] = await k.submons({ task: t + ": work", name: "ak" });

  const done = await s.status("done");
  expect(results(done.log, t + "-ran").map((x) => x.ev.error)).toEqual([false]);
  expect(results(done.log, "Nothing in this chat matches.").map((x) => x.ev.error)).toEqual([false]);
  expect(new Set((await fake.seen(t + ": work")).map((x) => x.vendor))).toEqual(new Set(["claude-api"]));
  expect(done.runs[0].report).toBe(t + " finished");
  expect(done.meter).toEqual({ tokens: 41500, window: 1e6 });
  expect(JSON.stringify(await fake.body(t + ": work"))).toContain("read its AGENTS.md");
});

// what the computer is told as, with whatever numbers it has now
const FACTS = /\d+ cores, \d+% busy; memory \d+\.\d GB available of \d+\.\d GB; /;

test.concurrent("the subagent tool starts every task it's given, however many, and its start and list tell the computer's resources", async () => {
  const k = await Monhive.up();
  const t = tag();
  const names = Array.from({ length: 11 }, (_, n) => "w" + n + "-" + t);
  await fake.next(t + ": start", { what: "tool", calls: [["subagent", { action: "start", tasks: names.map((name) => ({ task: t + ": " + name, name, model: "gpt-6-luna", memory: false })) }]] });
  await fake.next("Started w0-" + t, { what: "tool", calls: [["subagent", { action: "list" }]] });
  await k.tell(t + ": start");

  const started = await until("the start", async () => (await fake.last("Started w0-" + t)).at(-1)?.text);
  expect(started).toStartWith("Started w0-" + t + " (gpt-6-luna");
  expect(started).toMatch(new RegExp("This computer now: " + FACTS.source));
  const listed = await until("the list", async () => (await fake.last("w10-" + t + ": ")).at(-1)?.text);
  expect(listed).toMatch(new RegExp("This computer: " + FACTS.source));
  expect(((await k.api("GET", "/api/sessions?agent=" + k.mon)).json as unknown as Array<{ name: string }>).map((x) => x.name).sort()).toEqual([...names].sort());
});

test.concurrent("a mon is told to split work into subagents and judge how many from the computer's resources, which each turn tells", async () => {
  const k = await Monhive.up();
  const t = tag();
  await k.tell(t + ": hello");
  await until("its turn", async () => (await fake.seen(t + ": hello")).length > 0);

  const asked = JSON.stringify(await fake.body(t + ": hello"));
  expect(asked).toContain("Split large or parallel work into");
  expect(asked).toContain("How many is your judgment:");
  expect(asked).toMatch(new RegExp("This computer as this turn started: " + FACTS.source));
});

test.concurrent("one is told the devices' skills, but not those Claude Code lists to it itself", async () => {
  const k = await Monhive.up();
  const t = tag();
  const d = await k.device("box", {}, { ["both-" + t]: "On the device and in Claude Code's own.", ["box-" + t]: "On the device only." });
  fs.mkdirSync(path.join(k.home, ".claude", "skills"), { recursive: true });
  fs.symlinkSync(path.join(d.home, ".agents", "skills", "both-" + t), path.join(k.home, ".claude", "skills", "both-" + t));
  const [s] = await k.submons({ task: t + ": work", name: "sk" });

  await s.status("done");
  const first = JSON.stringify((await fake.body(t + ": work") as { messages: unknown[] }).messages[0]);
  expect(first).toContain("- box: box-" + t + ": On the device only.");
  expect(first).not.toContain("- box: both-" + t);
});

test.concurrent("one on a repo whose .agents/skills Claude Code doesn't list is told where they are; on one that links them into .claude/skills it isn't", async () => {
  const k = await Monhive.up();
  const t = tag();
  const [apart, linked] = [repo(), repo()];
  for (const r of [apart, linked]) {
    fs.mkdirSync(path.join(r, ".agents", "skills", "a"), { recursive: true });
    fs.writeFileSync(path.join(r, ".agents", "skills", "a", "SKILL.md"), "---\nname: a\ndescription: A.\n---\n");
  }
  fs.mkdirSync(path.join(linked, ".claude"));
  fs.symlinkSync("../.agents/skills", path.join(linked, ".claude", "skills"));
  for (const r of [apart, linked]) {
    git(r, "add", ".");
    git(r, "commit", "-qm", "skills");
  }
  const [a, b] = await k.submons({ task: t + ": apart", name: "ap", repo: apart, base: "main" }, { task: t + ": linked", name: "ln", repo: linked, base: "main" });

  await Promise.all([a.status("done"), b.status("done")]);
  const hint = "This repository's skills in .agents/skills/ aren't listed for you";
  expect(JSON.stringify(await fake.body(t + ": apart"))).toContain(hint);
  expect(JSON.stringify(await fake.body(t + ": linked"))).not.toContain(hint);
});
