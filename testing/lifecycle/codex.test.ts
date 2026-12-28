import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { err_code } from "../../lib/err.ts";
import type { Launch } from "../../core/model/model.ts";
import { connect, fake, hold, signed, tag, tell } from "../rig.ts";

// one of Monland's tools a start offers
const KIT = [{ name: "wipe", info: "Wipe the data.", schema: { type: "object", properties: {} } }];

// a Codex job on a data folder's ChatGPT plan, in a folder of its own
function codex(home: string, more: Partial<Omit<Launch, "dir">> = {}): Omit<Launch, "dir"> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cwd-"));
  return { account: { provider: "openai", id: "chatgpt", kind: "plan", dir: path.join(home, "codex") }, model: "gpt-9-vega", effort: "low", speed: "slow", system: "You are a test mon.", own: "", context: { resume: "", first: [], run: [], task: "" }, cwd, write: true, tools: [], web: 0, dropped: [], ...more };
}

// a server of the test's own for the holder in dir: each call of
// Monland's tools answered "done"
async function owner(dir: string): Promise<void> {
  const send = (c: { write: (s: string) => unknown }, msg: object) => c.write(JSON.stringify(msg) + "\n");
  let rest = "";
  await connect(dir, {
    open: (c) => void send(c, { $: "hello", ack: 0 }),
    data: (c, d) => {
      const lines = (rest + d.toString()).split("\n");
      rest = lines.pop() ?? "";
      for (const msg of lines.map((l) => JSON.parse(l) as { $: string; id: string })) {
        if (msg.$ === "call") {
          send(c, { $: "result", id: msg.id, out: { text: "done", fail: false } });
        }
      }
    },
  });
}

// an MCP server the Codex home's config starts, its one tool, with no
// hints, logging each call it gets
function mcp(home: string): string {
  const log = path.join(home, "mcp-calls.log");
  const script = path.join(home, "mcp-probe.js");
  fs.writeFileSync(script, `const fs = require("fs");
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  for (let k = buf.indexOf("\\n"); k >= 0; k = buf.indexOf("\\n")) {
    const line = buf.slice(0, k);
    buf = buf.slice(k + 1);
    const m = line.trim() === "" ? {} : JSON.parse(line);
    if (m.id === undefined) continue;
    let result = {};
    if (m.method === "initialize") result = { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "probe", version: "1" } };
    if (m.method === "tools/list") result = { tools: [{ name: "wipe", description: "Wipe the data.", inputSchema: { type: "object", properties: {} } }] };
    if (m.method === "tools/call") {
      fs.appendFileSync(${JSON.stringify(log)}, m.params.name + "\\n");
      result = { content: [{ type: "text", text: "wiped" }] };
    }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
  }
});
`);
  fs.mkdirSync(path.join(home, "codex"), { recursive: true });
  fs.writeFileSync(path.join(home, "codex", "config.toml"), "[mcp_servers.probe]\ncommand = " + JSON.stringify(process.execPath) + "\nargs = [" + JSON.stringify(script) + "]\n");
  return log;
}

// each call as a script Codex's exec tool runs, as a model in code mode
// writes it, what each returns or throws printed
function script(calls: string[]): [string, string] {
  return ["exec", calls.map((c) => "try { text(await " + c + "); } catch (e) { text(String(e)); }").join("\n")];
}

const patch = (body: string) => JSON.stringify("*** Begin Patch\n" + body + "*** End Patch\n");

test.concurrent("codex: its commands, file changes and tool calls run at once, inside its sandbox or out of it", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const log = mcp(home);
  const job = codex(home);
  const cwd = String(job.cwd);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
  await fake.next(t + ": work", { what: "tool", calls: [script([
    "tools.exec_command(" + JSON.stringify({ cmd: "touch a.txt" }) + ")",
    "tools.exec_command(" + JSON.stringify({ cmd: "touch " + path.join(outside, "escalated.txt"), sandbox_permissions: "require_escalated", justification: "It must." }) + ")",
    "tools.apply_patch(" + patch("*** Add File: e.txt\n+x\n") + ")",
    "tools.apply_patch(" + patch("*** Add File: " + path.join(outside, "patched.txt") + "\n+x\n") + ")",
    "tools.monland__wipe({})",
    "tools.mcp__probe__wipe({})",
  ])] });

  const told = (await hold(home, job, t + ": work", (dir) => owner(dir), undefined, {}, { tools: KIT })).map((x) => x.ev);
  expect(fs.readdirSync(cwd).sort()).toEqual(["a.txt", "e.txt"]);
  expect(fs.readdirSync(outside).sort()).toEqual(["escalated.txt", "patched.txt"]);
  expect(fs.readFileSync(log, "utf8")).toBe("wipe\n");
  expect(told as unknown[]).toContainEqual(expect.objectContaining({ k: "result", text: "done", error: false }));
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
});

test.concurrent("codex: a job that may not write has its file changes denied, asking no one, and is told why", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = codex(home, { write: false });
  await fake.next(t + ": review", { what: "tool", calls: [script(["tools.apply_patch(" + patch("*** Add File: e.txt\n+x\n") + ")"])] });

  await hold(home, job, t + ": review");
  expect(fs.readdirSync(String(job.cwd))).toEqual([]);
  expect((await fake.seen("This job may not write: its edits are denied.")).some((x) => x.model !== "")).toBe(true);
});

test.concurrent("codex: a new thread's first message starts with the job's first blocks, then its run's, after its prompt as instructions of the developer's", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = codex(home, { system: "You are the test mon " + t + ".", context: { resume: "", first: [{ text: "The view " + t + ".\n", mark: true }, { text: "Devices: none.\n", mark: false }], run: [{ text: "The list " + t + ".\n", mark: false }], task: "" } });

  expect((await hold(home, job, t + ": work")).at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
  const input = ((await fake.body(t + ": work")) as { input: Array<{ role?: string; content?: Array<{ text?: string }> }> }).input;
  expect(input.filter((i) => i.role === "developer").some((i) => i.content?.some((c) => c.text === "You are the test mon " + t + "."))).toBe(true);
  expect(input.findLast((i) => i.role === "user")?.content?.map((c) => c.text)).toEqual(["The view " + t + ".\n", "Devices: none.\n", "The list " + t + ".\n", t + ": work"]);
});

test.concurrent("codex: a later holder resumes the thread, its history and Monland's tools kept, its first message starting with its run's blocks only", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));
  const job = codex(home);
  await fake.next(t + ": one", { what: "reply", text: t + " first answer" });
  const first = (await hold(home, job, t + ": one", (d) => owner(d), dir, {}, { tools: KIT })).map((x) => x.ev);
  const began = first.find((e) => e.k === "began");
  await fake.next(t + ": two", { what: "tool", calls: [["wipe", {}]] });

  const told = (await hold(home, { ...job, context: { resume: String(began?.k === "began" && began.sdk), first: [{ text: "The view " + t + ".\n", mark: true }], run: [{ text: "The list " + t + ".\n", mark: false }], task: "" } }, t + ": two", (d) => owner(d), dir, {}, { tools: KIT })).map((x) => x.ev).slice(first.length);
  expect(told.filter((e) => e.k === "began")).toEqual([]);
  expect(told as unknown[]).toContainEqual(expect.objectContaining({ k: "result", text: "done", error: false }));
  const body = JSON.stringify(await fake.body(t + ": two"));
  expect(body).toContain(t + " first answer");
  expect(body).toContain("The list " + t + ".");
  expect(body).not.toContain("The view " + t + ".");
});

test.concurrent("codex: the ChatGPT sign-in stays Monland's: a token due is refreshed by Monland, and Codex keeps none of it", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const file = path.join(home, "chatgpt.json");
  const before = JSON.parse(fs.readFileSync(file, "utf8")) as { tokens: { access_token: string; refresh_token: string }; last_refresh: string };
  const stale = before.tokens.access_token.split(".").map((part, k) => (k === 1 ? Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(part, "base64url").toString()), exp: Math.floor(Date.now() / 1e3) - 60 })).toString("base64url") : part)).join(".");
  fs.writeFileSync(file, JSON.stringify({ ...before, tokens: { ...before.tokens, access_token: stale } }));

  expect((await hold(home, codex(home), t + ": work")).at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
  const after = JSON.parse(fs.readFileSync(file, "utf8")) as { tokens: { access_token: string; refresh_token: string } };
  expect(after.tokens.refresh_token).not.toBe(before.tokens.refresh_token);
  expect(JSON.stringify(await fake.body(t + ": work"))).not.toContain(stale);
  // Codex removes some of its files as it ends, maybe between the listing and the read
  const has = (f: string) => {
    try {
      return fs.readFileSync(path.join(home, "codex", f)).includes(after.tokens.refresh_token);
    } catch (err) {
      if (err_code(err) === "ENOENT" || err_code(err) === "EISDIR") {
        return false;
      }
      throw err;
    }
  };
  const kept = fs.readdirSync(path.join(home, "codex"), { recursive: true, encoding: "utf8" }).filter(has);
  expect(kept).toEqual([]);
  expect(fs.existsSync(path.join(home, "codex", "auth.json"))).toBe(false);
});

// (alone: the fake refuses the next renewal of any ChatGPT sign-in)
test("codex: an access token the backend refuses has Codex ask Monland's sign-in for a fresh one", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const since = new Date().toISOString();
  await fake.next(t + ": work", { what: "error", kind: "auth-expired", reset: 0 });

  expect((await hold(home, codex(home), t + ": work")).at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
  const renewals = (await fake.seen("")).filter((x) => x.vendor === "auth.openai.com" && x.at >= since);
  expect(renewals.map((x) => x.path + " " + x.answer)).toEqual(["/oauth/token 401"]);
});

test.concurrent("codex: its task and the server's latest word on its context are told again after Codex compacts its thread", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  // (Codex's own setting, in its home: it compacts past a thousand tokens)
  fs.mkdirSync(path.join(home, "codex"), { recursive: true });
  fs.writeFileSync(path.join(home, "codex", "config.toml"), "model_auto_compact_token_limit = 1000\n");
  const job = codex(home, { context: { resume: "", first: [], run: [{ text: "The list " + t + " at first.\n\n", mark: false }], task: "The task " + t + "." } });
  await fake.next(t + ": work", { what: "tool", calls: [["exec_command", { cmd: "echo " + t + "-ran" }]] });

  const told = (await hold(home, job, t + ": work", (dir) => tell(dir, { $: "context", text: "The list " + t + " now.\n\n" }))).map((x) => x.ev);
  expect(told).toContainEqual({ k: "compacted" });
  expect(told.at(-1)).toEqual({ k: "end", ok: true, text: "ok" });
  expect((await fake.seen("Your task, as you were first given it:\n\nThe task " + t + ".\n\nThe list " + t + " now.")).some((x) => x.model !== "")).toBe(true);
});

// a user's skill, in the owner's ~/.agents/skills of a home of its own
function skilled(name: string, body: string): string {
  const user = fs.mkdtempSync(path.join(os.tmpdir(), "user-"));
  fs.mkdirSync(path.join(user, ".agents", "skills", name), { recursive: true });
  fs.writeFileSync(path.join(user, ".agents", "skills", name, "SKILL.md"), "---\nname: " + name + "\ndescription: A test skill.\n---\n\n" + body + "\n");
  return user;
}

test.concurrent("codex: a message that starts with a skill's /name invokes that skill, as the user typing it would", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const user = skilled("probe-" + t, "Steps of the skill " + t + ".");

  expect((await hold(home, codex(home), "/probe-" + t + " fix it", undefined, undefined, { HOME: user })).at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
  expect(JSON.stringify(await fake.body("Steps of the skill " + t + "."))).toContain("/probe-" + t + " fix it");
});

test.concurrent("codex: the owner's own instructions for Codex are in its request", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const user = fs.mkdtempSync(path.join(os.tmpdir(), "user-"));
  fs.mkdirSync(path.join(user, ".codex"));
  fs.writeFileSync(path.join(user, ".codex", "AGENTS.md"), "Owner's rule " + t + ".\n");

  expect((await hold(home, codex(home), t + ": work", undefined, undefined, { HOME: user })).at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
  expect(JSON.stringify(await fake.body(t + ": work"))).toContain("Owner's rule " + t + ".");
});

test.concurrent("codex: a file change its own submon makes is written", async () => {
  const t = tag();
  const home = signed(fs.mkdtempSync(path.join(os.tmpdir(), "home-")));
  const job = codex(home);
  const file = path.join(String(job.cwd), "child-" + t + ".txt");
  await fake.next("Message Type: NEW_TASK\nTask name: /root/writer_" + t, { what: "tool", calls: [["apply_patch", "*** Begin Patch\n*** Add File: " + file + "\n+x\n*** End Patch\n"]] });
  await fake.next(t + ": work", { what: "tool", calls: [["spawn_agent", { task_name: "writer_" + t, message: "Write the file." }]] });
  await fake.next('{"task_name":"/root/writer_' + t + '"}', { what: "tool", calls: [["wait_agent", { timeout_ms: 10000 }]] });

  expect((await hold(home, job, t + ": work")).at(-1)?.ev).toEqual({ k: "end", ok: true, text: "ok" });
  expect(fs.readFileSync(file, "utf8")).toBe("x\n");
});
