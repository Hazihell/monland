import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as config from "../../core/config/config.ts";
import type { Launch } from "../../core/model/model.ts";
import type { ToolShape } from "../../protocol/model.ts";
import { Setup } from "../../core/workspace/workspace.ts";
import type { Ev, Told } from "../../protocol/hold.ts";
import { account_signed, connect, fake, flags_asked, gate, hold, kill, procs, repo, signed, tag, tell, until, waiting } from "../rig.ts";
import { mon_id } from "../ids.ts";

signed(DIR);
config.config_reload();

// the job of each driver, on a data folder's accounts
const DRIVERS: Record<string, (home: string) => Omit<Launch, "dir">> = {
  "claude-code, native": (home) => ({ ...base(home, "claude", "plan", "claude-haiku-7-1"), context: { resume: "", first: [], run: [], task: "" }, cwd: fs.mkdtempSync(path.join(os.tmpdir(), "cwd-")) }),
  "anthropic api"      : (home) => ({ ...base(home, "claude", "key", "claude-haiku-7-1"), context: { resume: "", first: [], run: [], task: "" } }),
  "openai api"         : (home) => ({ ...base(home, "openai", "key", "gpt-9-vega"), context: { resume: "", first: [], run: [], task: "" } }),
  "codex"              : (home) => ({ ...base(home, "openai", "plan", "gpt-9-vega"), context: { resume: "", first: [], run: [], task: "" }, cwd: fs.mkdtempSync(path.join(os.tmpdir(), "cwd-")) }),
};

function base(home: string, provider: string, kind: "plan" | "key", model: string): Omit<Launch, "dir"> {
  const account = kind === "plan" ? { provider, id: provider === "claude" ? "personal" : "chatgpt", kind, dir: path.join(home, provider === "claude" ? ".claude" : "codex") } : { provider, id: "key", kind, dir: null };
  return { account, model, effort: "low", speed: "slow", system: "You are a test mon.", own: "", context: { resume: "", first: [], run: [], task: "" }, cwd: null, write: true, tools: [], web: 0, dropped: [] };
}

const evs = (told: Told[]): Ev[] => told.map((x) => x.ev);

// one of Monland's tools, which the server runs for the holder
const ECHO: ToolShape = { name: "echo", info: "Say text back.", schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } };

for (const [name, of] of Object.entries(DRIVERS)) {
  test.concurrent(name + ": a tool call of Monland's runs through the holder, its result goes back to the model in the same turn", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    await fake.next(t + ": work", { what: "tool", calls: [["echo", { text: t + " this one" }]] });

    const told = evs(await hold(home, { ...of(home), tools: [ECHO] }, t + ": work", (dir) => serve(dir, (input) => String(input.text))));
    expect(told.some((e) => e.k === "tool" && e.name.endsWith("echo"))).toBe(true);
    expect(told as unknown[]).toContainEqual(expect.objectContaining({ k: "result", text: t + " this one", error: false }));
    expect(told.filter((e) => e.k === "turn")).toEqual([{ k: "turn", ok: true, text: "ok" }]);
    expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
  });

  test.concurrent(name + ": a stalled answer is waited for", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    await fake.next(t + ": work", { what: "stall", ms: 2000 });

    const told = await hold(home, of(home), t + ": work");
    const asked = await fake.seen(t + ": work");
    expect(told.at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
    expect(told.at(-1)?.at ?? 0).toBeGreaterThanOrEqual(Date.parse(asked[0].at) + 2000);
    expect(asked).toHaveLength(1);
  });

  test.concurrent(name + ": an answer cut off halfway is asked for again", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    await fake.next(t + ": work", { what: "cut" });

    const told = evs(await hold(home, of(home), t + ": work"));
    expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
    expect((await fake.seen(t + ": work")).length).toBe(2);
  });

  test.concurrent(name + ": a message that comes in while it works reaches the model in the same run", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    await fake.next(t + ": work", { what: "tool", calls: [["echo", { text: t + " the first" }]] });

    const told = evs(await hold(home, { ...of(home), tools: [ECHO] }, t + ": work", (dir) => serve(dir, (input) => String(input.text), [{ $: "say", id: t + "-1", text: t + " also this" }])));
    expect(told as unknown[]).toContainEqual(expect.objectContaining({ k: "result", text: t + " the first" }));
    expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
    // (Claude Code tells a message that came in mid-turn beside the next
    // tool result, so the model's request has it either way)
    const asked = [...await fake.last(t + " the first"), ...await fake.last(t + " also this")];
    expect(asked.some((m) => m.text.includes(t + " also this"))).toBe(true);
  });
}

for (const name of ["claude-code, native", "anthropic api"]) {
  test.concurrent(name + ": a new conversation's first message starts with the job's first blocks, a marked one ending a cache entry, then its run's", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    const job = { ...DRIVERS[name](home), context: { resume: "", first: [{ text: "The view " + t + ".\n", mark: true }, { text: "Devices: none.\n", mark: false }], run: [{ text: "The list " + t + ".\n", mark: false }], task: "" } };

    expect(evs(await hold(home, job, t + ": work")).at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
    const first = ((await fake.body(t + ": work")) as { messages: Array<{ content: Array<{ text?: string; cache_control?: unknown }> }> }).messages[0].content.filter((b) => !(b.text ?? "").startsWith("<system-reminder>"));
    expect(first.map((b) => b.text)).toEqual(["The view " + t + ".\n", "Devices: none.\n", "The list " + t + ".\n", t + ": work"]);
    expect(first[0].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
  });
}

test.concurrent("claude-code, native: another account runs on the owner's own instructions for Claude Code, the files they import, and the owner's rules and skills", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = DRIVERS["claude-code, native"](home);
  const user = path.join(home, ".claude");
  fs.writeFileSync(path.join(user, "CLAUDE.md"), "Owner's rule " + t + ".\n\n@more.md\n");
  fs.writeFileSync(path.join(user, "more.md"), "Imported rule " + t + ".\n");
  fs.mkdirSync(path.join(user, "rules"));
  fs.writeFileSync(path.join(user, "rules", "always.md"), "Always-on rule " + t + ".\n");
  fs.mkdirSync(path.join(user, "skills", "herons"), { recursive: true });
  fs.writeFileSync(path.join(user, "skills", "herons", "SKILL.md"), "---\nname: herons\ndescription: Count the " + t + " herons.\n---\n\nCount them.\n");
  const account = { provider: "claude", id: "work", kind: "plan" as const, dir: account_signed(path.join(home, "claude-work")) };

  expect(evs(await hold(home, { ...job, account }, t + ": work")).at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
  const body = JSON.stringify(await fake.body(t + ": work"));
  expect(body).toContain("Owner's rule " + t + ".");
  expect(body).toContain("Imported rule " + t + ".");
  expect(body).toContain("Always-on rule " + t + ".");
  expect(body).toContain("Count the " + t + " herons.");
});

// the window its context is measured against, as Claude Code resolves it
// from the owner's settings: the personal account's in the owner's own
// folder, another's linked from there
for (const id of ["personal", "work"]) {
  test.concurrent("claude-code, native: on the " + id + " account, the owner's auto-compact window is the one its usage is told against", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ autoCompactWindow: 350000 }));
    const job = DRIVERS["claude-code, native"](home);
    const account = id === "personal" ? job.account : { provider: "claude", id, kind: "plan" as const, dir: account_signed(path.join(home, "claude-" + id)) };
    await fake.next(t + ": work", { what: "tool", calls: [["echo", { text: t + " this one" }]] });

    const told = evs(await hold(home, { ...job, account, tools: [ECHO] }, t + ": work", (dir) => serve(dir, (input) => String(input.text))));
    expect(told.filter((e) => e.k === "used").at(-1)).toMatchObject({ window: 350000 });
  });
}

test.concurrent("claude-code, native: Claude Code asks for its feature flags", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));

  expect(evs(await hold(home, DRIVERS["claude-code, native"](home), t + ": work")).at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
  expect(await flags_asked(home)).toBe(true);
});

test.concurrent("claude-code, native: a task and the server's latest word on its context are told again after a compaction", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = { ...DRIVERS["claude-code, native"](home), context: { resume: "", first: [], run: [{ text: "The list " + t + " at first.\n\n", mark: false }], task: "The task " + t + "." } };
  await fake.next(t + ": work", { what: "stall", ms: 2000 });

  const told = evs(await hold(home, job, t + ": work", async (dir) => {
    await tell(dir, { $: "context", text: "The list " + t + " now.\n\n" }, { $: "say", id: t + "-1", text: "/compact" }, { $: "say", id: t + "-2", text: t + ": after" });
  }));
  expect(told).toContainEqual({ k: "compacted" });
  expect(JSON.stringify(await fake.body(t + ": after"))).toContain("Your task, as you were first given it:\\n\\nThe task " + t + ".\\n\\nThe list " + t + " now.");
});

// a server of the test's own for a holder: each call of Monland's tools
// answered with what out makes of its input, says sent to the run just
// before the first result
async function serve(dir: string, out: (input: Record<string, unknown>) => string | Promise<string>, says: object[] = []): Promise<void> {
  const send = (c: { write: (s: string) => unknown }, msg: object) => c.write(JSON.stringify(msg) + "\n");
  let rest = "";
  await connect(dir, {
    open: (c) => void send(c, { $: "hello", ack: 0 }),
    data: (c, d) => {
      const lines = (rest + d.toString()).split("\n");
      rest = lines.pop() ?? "";
      for (const msg of lines.map((l) => JSON.parse(l) as { $: string; id: string; input: Record<string, unknown> })) {
        if (msg.$ === "call") {
          says.splice(0).forEach((say) => send(c, say));
          void Promise.resolve(out(msg.input)).then((text) => send(c, { $: "result", id: msg.id, out: { text, fail: false } }));
        }
      }
    },
  });
}

// a holder's variables for the Agent SDK to wait 1 s, not 10 minutes, before
// it takes a turn for over with no word of it; waited: whether it began to
function hasty(): { env: Record<string, string>; waited: () => boolean } {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hasty-")), "hasty.ts");
  fs.writeFileSync(file, `
    const wait = globalThis.setTimeout;
    globalThis.setTimeout = (f, ms, ...rest) => {
      if (ms === 600000) {
        require("node:fs").writeFileSync(${JSON.stringify(file + ".waited")}, "");
      }
      return wait(f, ms === 600000 ? 1000 : ms, ...rest);
    };
    delete process.env.BUN_OPTIONS;
  `);
  return { env: { BUN_OPTIONS: "--preload=" + file }, waited: () => fs.existsSync(file + ".waited") };
}

const slowly = async (input: Record<string, unknown>) => {
  await Bun.sleep(2000);
  return String(input.text);
};

test.concurrent("claude-code, native: a run that goes on after a cut that stopped its background commands keeps its tools through a long call", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));
  const job = { ...DRIVERS["claude-code, native"](home), tools: [ECHO] };
  const { env, waited } = hasty();
  const left = [t + "-a", t + "-b"];
  await fake.next(t + ": work", { what: "tool", calls: [...left.map((name): [string, unknown] => ["Bash", { command: gate(name), run_in_background: true }]), ["Bash", { command: gate(t) }]] });
  const cut = evs(await hold(home, job, t + ": work", async () => {
    await until("its commands running", () => [...left, t].every(waiting));
    // (what it reads of them once it goes on)
    await until("its transcript telling of them", () => {
      const kept = fs.globSync(path.join(home, ".claude", "projects", "*", "*.jsonl")).map((f) => fs.readFileSync(f, "utf8")).join("");
      return kept.split('"content":"Command running in background').length > left.length;
    });
    const all = procs();
    const under = (pid: number | undefined): number[] => all.filter((p) => p.ppid === pid).flatMap((p) => [p.pid, ...under(p.pid)]);
    for (const pid of under(all.find((p) => p.cmd.endsWith("hold " + dir))?.pid)) {
      try {
        kill(pid);
      } catch {} // (a gate's own sleep, ended by itself)
    }
  }, dir));
  const sdk = cut.flatMap((e) => (e.k === "began" ? [e.sdk] : []))[0];

  await fake.next(t + ": go on", { what: "tool", calls: [["echo", { text: t + " first" }]] });
  await fake.next(t + " first", { what: "tool", calls: [["echo", { text: t + " second" }]] });
  await fake.next(t + " second", { what: "reply", text: t + " finished" });
  const told = evs(await hold(home, { ...job, context: { ...job.context, resume: sdk } }, t + ": go on", (at) => serve(at, slowly), dir, env)).slice(cut.length);
  // (the commands' ends come first, in a turn with no answer)
  expect(told.filter((e) => e.k === "turn").map((e) => e.text)).toEqual(["", t + " finished"]);
  expect(told.filter((e) => e.k === "result")).toMatchObject([{ text: t + " first", error: false }, { text: t + " second", error: false }]);
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: t + " finished" });
  expect(waited()).toBe(true);
});

test.concurrent("claude-code, native: the turn a background command's end starts keeps its tools through a long call, though the command ended as the turn before gave its answer", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = { ...DRIVERS["claude-code, native"](home), tools: [ECHO] };
  const { env, waited } = hasty();
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t), run_in_background: true }], ["echo", { text: t + " started" }]] });
  await fake.next(t + " started", { what: "reply", text: [t + " waits", " for it"] });
  await fake.next(t + "-done", { what: "tool", calls: [["echo", { text: t + " first" }]] });
  await fake.next(t + " first", { what: "tool", calls: [["echo", { text: t + " second" }]] });
  await fake.next(t + " second", { what: "reply", text: t + " finished" });

  const told = evs(await hold(home, job, t + ": work", async (dir) => {
    await serve(dir, (input) => (input.text === t + " started" ? t + " started" : slowly(input)));
    await until("its answer begun", async () => (await fake.seen(t + " started")).length > 0);
    fs.writeFileSync(path.join(String(job.cwd), t), "");
    await until("the command's end", () => !waiting(t));
    await Bun.sleep(500);
    await fake.release(t + " started");
  }, undefined, env));
  expect(told.filter((e) => e.k === "turn").map((e) => e.text)).toEqual([t + " waits for it", t + " finished"]);
  expect(told.filter((e) => e.k === "result").slice(-2)).toMatchObject([{ text: t + " first", error: false }, { text: t + " second", error: false }]);
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: t + " finished" });
  expect(waited()).toBe(true);
});

test.concurrent("claude-code, native: a run ends after a turn that took more messages than its result names", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  await fake.next(t + ": work", { what: "tool", calls: [["echo", { text: t + " first" }]] });
  const says = Array.from({ length: 70 }, (_, i) => ({ $: "say", id: t + "-" + i, text: t + " also " + i }));

  const told = evs(await hold(home, { ...DRIVERS["claude-code, native"](home), tools: [ECHO] }, t + ": work", (dir) => serve(dir, slowly, says)));
  expect(told.filter((e) => e.k === "heard")).toHaveLength(70);
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
});

test.concurrent("claude-code, native: a run ends though a hook of the owner's blocked a message sent to it", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "grep -q ' also' && exit 2; exit 0" }] }] } }));
  await fake.next(t + ": work", { what: "tool", calls: [["echo", { text: t + " first" }]] });

  const told = evs(await hold(home, { ...DRIVERS["claude-code, native"](home), tools: [ECHO] }, t + ": work", (dir) => serve(dir, slowly, [{ $: "say", id: t + "-1", text: t + " also" }])));
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
});

test.concurrent("claude-code, native: a run ends on a Claude Code that doesn't tell when it's idle", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const quiet = path.join(home, "claude");
  fs.writeFileSync(quiet, "#!/bin/sh\nunset CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS\nexec \"" + Bun.which("claude") + "\" \"$@\"\n", { mode: 0o755 });

  const told = evs(await hold(home, DRIVERS["claude-code, native"](home), t + ": work", undefined, undefined, { MONLAND_CLAUDE: quiet }));
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
});

test.concurrent("claude-code, native: a run its model refuses ends with Claude Code's word on why", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  // (it asks again without streaming)
  await fake.next(t + ": work", { what: "error", kind: "no-model", reset: 0 });
  await fake.next(t + ": work", { what: "error", kind: "no-model", reset: 0 });

  const end = evs(await hold(home, DRIVERS["claude-code, native"](home), t + ": work")).at(-1);
  expect(end).toMatchObject({ k: "end", ok: false });
  expect(end?.k === "end" ? end.text : "").toContain("There's an issue with the selected model");
});

test.concurrent("claude-code, native: a run whose Claude Code is killed while a background command runs fails, though its turn gave an answer", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = DRIVERS["claude-code, native"](home);
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t), run_in_background: true }]] });

  const told = evs(await hold(home, job, t + ": work", async (dir) => {
    await until("its answer", () => fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").includes('"k":"turn"'));
    const all = procs();
    const under = (pid: number | undefined): typeof all => all.filter((p) => p.ppid === pid).flatMap((p) => [p, ...under(p.pid)]);
    under(all.find((p) => p.cmd.endsWith("hold " + dir))?.pid).filter((p) => p.cmd.includes("--output-format")).forEach((p) => kill(p.pid));
    fs.writeFileSync(path.join(String(job.cwd), t), "");
  }));
  expect(told.find((e) => e.k === "turn")).toMatchObject({ ok: true, text: "ok" });
  expect(told.at(-1)).toMatchObject({ k: "end", ok: false });
});

test.concurrent("anthropic api: a later holder resumes the conversation from its transcript", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));
  const job = DRIVERS["anthropic api"](home);
  await fake.next(t + ": one", { what: "reply", text: t + " first answer" });
  const began = evs(await hold(home, job, t + ": one", undefined, dir)).find((e) => e.k === "began");
  await fake.next(t + ": two", { what: "reply", text: t + " second answer" });

  const told = evs(await hold(home, { ...job, context: { resume: String(began?.sdk), first: [], run: [], task: "" } }, t + ": two", undefined, dir));
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: t + " second answer" });
  expect((await fake.last(t + ": two")).map((m) => [m.role, m.text])).toEqual([["user", t + ": one"], ["assistant", t + " first answer"], ["user", t + ": two"]]);
});

test.concurrent("anthropic api: a failed worktree setup is told in the first message of a resumed run, and not again to the holder after", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));
  const job = DRIVERS["anthropic api"](home);
  await fake.next(t + ": one", { what: "reply", text: t + " first answer" });
  const began = evs(await hold(home, job, t + ": one", undefined, dir)).find((e) => e.k === "began");
  const resumed = { ...job, context: { resume: String(began?.sdk), first: [], run: [], task: "" } };
  const r = repo();
  Setup.tool(mon_id("setup-" + t), { repo: r, command: "echo broken-" + t + "; exit 4" });
  Setup.arm(mon_id("setup-" + t), { repo: r, worktree: fs.mkdtempSync(path.join(os.tmpdir(), "worktree-")), dir });
  await fake.next(t + ": two", { what: "reply", text: t + " second answer" });
  await hold(home, resumed, t + ": two", undefined, dir);
  await fake.next(t + ": three", { what: "reply", text: t + " third answer" });
  await hold(home, resumed, t + ": three", undefined, dir);

  const said = (await fake.last(t + ": three")).filter((m) => m.role === "user").map((m) => m.text);
  expect(said[1]).toStartWith("The setup of your worktree failed (it exited with 4).");
  expect(said[1]).toContain("broken-" + t);
  expect(said[2]).toBe(t + ": three");
});

test.concurrent("claude-code, native: a job that may not write has its edit tools denied", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = { ...DRIVERS["claude-code, native"](home), write: false };
  const file = path.join(String(job.cwd), "written-" + t);
  await fake.next(t + ": work", { what: "tool", calls: [["Write", { file_path: file, content: "x" }]] });

  const told = evs(await hold(home, job, t + ": work"));
  expect(told.find((e) => e.k === "result")).toMatchObject({ error: true });
  expect(fs.existsSync(file)).toBe(false);
});

test.concurrent("claude-code, native: Claude Code's tools that act past its holder or its run, or ask the user, are neither offered nor run", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = DRIVERS["claude-code, native"](home);
  await fake.next(t + ": work", { what: "tool", calls: [["ScheduleWakeup", { delaySeconds: 60, prompt: t + ": again", reason: "to look again" }]] });

  const told = evs(await hold(home, job, t + ": work"));
  const offered = (await fake.seen(t + ": work"))[0].tools;
  expect(["Agent", "Bash", "Read", "Edit", "Write", "Skill"].filter((n) => !offered.includes(n))).toEqual([]);
  expect(offered.filter((n) => ["Workflow", "ListAgents", "SendMessage", "ScheduleWakeup", "CronCreate", "CronDelete", "CronList", "RemoteTrigger", "Monitor", "PushNotification", "EnterWorktree", "ExitWorktree", "AskUserQuestion"].includes(n))).toEqual([]);
  expect(told.find((e) => e.k === "result")).toMatchObject({ error: true });
});

test.concurrent("claude-code, native: the tools an addon stands in for don't run, even with the owner's settings turning them on, and its own list does when none does", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" } }));
  const both = async (say: string, dropped: string[]) => {
    await fake.next(t + say, { what: "tool", calls: [["TaskCreate", { subject: "Count the " + t + " herons", description: "All of them." }]] });
    return evs(await hold(home, { ...DRIVERS["claude-code, native"](home), dropped }, t + say)).filter((e) => e.k === "result").map((e) => e.k === "result" && e.error);
  };
  expect([await both(": work", ["TaskCreate"]), await both(": more", [])]).toEqual([[true], [false]]);
});

test.concurrent.each(["auto", "dontAsk"])("claude-code, native: the owner's own permission mode (%s) doesn't reach it: a command Claude Code asks about runs", async (mode) => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ permissions: { defaultMode: mode } }));
  const job = DRIVERS["claude-code, native"](home);
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "ls \"$PWD\" && touch \"made-$((1+1))\"" }]] });

  await hold(home, job, t + ": work");
  expect(fs.existsSync(path.join(String(job.cwd), "made-2"))).toBe(true);
});

test.concurrent("claude-code, native: Claude Code starts with no warning on the holder's output", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));

  await hold(home, DRIVERS["claude-code, native"](home), t + ": work", undefined, dir);
  expect(fs.readFileSync(path.join(dir, "stderr"), "utf8")).not.toContain("Warning");
});

test.concurrent("claude-code, native: a folder's AGENTS.md is read under a CLAUDE.md further up", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const up = fs.mkdtempSync(path.join(os.tmpdir(), "up-"));
  const cwd = path.join(up, "inner");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(up, "CLAUDE.md"), "Upper rule " + t + ".\n");
  fs.writeFileSync(path.join(cwd, "AGENTS.md"), "Folder's rule " + t + ".\n");

  await hold(home, { ...DRIVERS["claude-code, native"](home), cwd }, t + ": work");
  expect(JSON.stringify(await fake.body(t + ": work"))).toContain("Folder's rule " + t);
});

test.concurrent.each([
  ["on PATH", "", "Claude Code isn't here: install it (curl -fsSL https://claude.ai/install.sh | bash), or set claude in config.json to its path."],
  ["where config.json points", "/nowhere/claude", "Claude Code isn't at /nowhere/claude, where claude in config.json points: install it there, or point claude at it."],
])("claude-code, native: with no Claude Code %s, the run ends saying what to install and what to set", async (_, claude, text) => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  fs.symlinkSync(process.execPath, path.join(bin, "bun"));

  const told = evs(await hold(home, DRIVERS["claude-code, native"](home), t + ": work", undefined, undefined, { PATH: bin, MONLAND_CLAUDE: claude }));
  expect(told.at(-1)).toEqual({ k: "end", ok: false, text });
});

// a job no driver can run is refused before any call
test.concurrent.each([
  ["no such provider", { ...DRIVERS["anthropic api"](DIR), account: { provider: "acme", id: "key", kind: "key" as const, dir: null } }, "No provider acme; one of claude, openai."],
  ["Claude Code with no folder", { ...DRIVERS["claude-code, native"](DIR), cwd: null }, "Claude Code works in a folder, and this job names none."],
])("%s: refused", async (_what, job, why) => {
  expect(evs(await hold(DIR, job, "work")).at(-1)).toEqual({ k: "end", ok: false, text: why });
});

// a plan's usage limit is waited out: the fake refuses each call till
// its reset, so a run that ends well asked again after it
for (const name of ["claude-code, native", "codex"]) {
  test.concurrent(name + ": a usage limit is waited out till its reset, then the run goes on", async () => {
    const t = tag();
    const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
    const reset = Date.now() + 3000;
    await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset });

    const end = (await hold(home, DRIVERS[name](home), t + ": work")).at(-1);
    expect(end?.ev).toEqual({ k: "end", ok: true, text: "ok" });
    expect(end?.at ?? 0).toBeGreaterThanOrEqual(reset);
  });
}

// an API key's usage limit is its credit spent: no reset to wait for
test.concurrent.each([["anthropic api", "usage limits"], ["openai api", "quota"]])("%s: a usage limit ends the run with the vendor's word", async (name, word) => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  await fake.next(t + ": work", { what: "error", kind: "usage-limit", reset: Date.now() + 3000 });

  const end = evs(await hold(home, DRIVERS[name](home), t + ": work")).at(-1);
  expect(end).toMatchObject({ k: "end", ok: false });
  expect(end?.k === "end" ? end.text : "").toContain(word);
});
