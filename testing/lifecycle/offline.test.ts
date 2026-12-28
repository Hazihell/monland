import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { chat, claude_at, down, fake, gate, model, Monland, shell, SUB, tag, until, waiting } from "../rig.ts";

afterAll(down);

const CLAUDE = ["api.anthropic.com"];
const OPENAI = ["api.openai.com"];
const CHATGPT = ["chatgpt.com", "auth.openai.com"];

// a Claude Code that gives up on a request at its second try, not its
// tenth, minutes later
function claude_soon_done(): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "claude-")), "claude");
  fs.writeFileSync(file, "#!/bin/sh\nCLAUDE_CODE_MAX_RETRIES=1 exec " + claude_at(file + "-code", "7-1") + " \"$@\"\n", { mode: 0o755 });
  return file;
}

// a command that adds a line to file each time it's run, then waits at gate t
function counted(file: string, t: string): string {
  return "echo ran >> " + file + "; " + gate(t);
}

async function busy(k: Monland): Promise<boolean> {
  return (await k.team()).find((m) => m.id === k.mon)?.busy === true;
}

async function since(k: Monland, first: string): Promise<Array<{ kind: string; text: string }>> {
  const all = await chat(k);
  return all.slice(all.findIndex((m) => m.text.startsWith(first)));
}

// a mon's turn whose connection is lost while its command runs, once it
// waits for it
async function lost(k: Monland, t: string): Promise<{ ran: string }> {
  const box = await k.device("box");
  const ran = path.join(box.home, "ran");
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: counted(ran, t) }]] });
  await k.tell(t + ": go");
  await until("the command running", () => waiting(t));
  k.line?.cut();
  fs.writeFileSync(path.join(box.scratch, k.mon, t), "");
  await until("the chat to say it waits", async () => (await k.state()).offline !== null, 40e3);
  return { ran };
}

const CHATS = [
  ["api", "openai-api", {}, OPENAI],
  ["claude code", "claude-sub", SUB, CLAUDE],
] as const;

for (const [name, vendor, more, hosts] of CHATS) {
  test.concurrent(name + ": a mon's turn that loses its connection waits for it, over a server restart too, then goes on, its command run once", async () => {
    const k = await Monland.up({ ...more, claude: claude_soon_done() }, undefined, {}, [...hosts]);
    const t = tag();
    const { ran } = await lost(k, t);
    expect(await k.state()).toMatchObject({ busy: true, offline: vendor });

    await k.kill();
    await k.start();
    await k.login();
    await until("it still to wait", async () => (await k.state()).offline === vendor);
    // (longer than Claude Code itself asks again for)
    await Bun.sleep(10e3);
    expect(await k.state()).toMatchObject({ busy: true, offline: vendor });

    k.line?.back();
    await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply"), 30e3);
    await until("its turn over", async () => !(await busy(k)));
    expect((await k.state()).offline).toBeNull();
    expect((await since(k, t + ": go")).map((m) => m.kind)).toEqual(["user", "tool", "reply"]);
    expect(fs.readFileSync(ran, "utf8")).toBe("ran\n");
  }, 120e3);

  test.concurrent(name + ": a mon's turn that waits for its connection is stopped by the user", async () => {
    const k = await Monland.up({ ...more, claude: claude_soon_done() }, undefined, {}, [...hosts]);
    const t = tag();
    await lost(k, t);

    expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon)).status).toBe(200);
    await until("its turn over", async () => !(await busy(k)));
    expect((await k.state()).offline).toBeNull();
  }, 120e3);

  test.concurrent(name + ": a mon's turn whose sign-in is refused ends at once", async () => {
    const k = await Monland.up({ ...more, claude: claude_soon_done() }, undefined, {}, [...hosts]);
    const t = tag();
    await fake.next(t + ": go", { what: "error", kind: "auth-expired", reset: 0 });
    await k.tell(t + ": go");

    await until("its end", async () => (await since(k, t + ": go")).some((m) => m.text.startsWith("No reply")), 15e3);
    expect((await fake.seen(t + ": go")).filter((s) => s.model !== "")).toHaveLength(1);
  }, 60e3);
}

test.concurrent("a mon's turn whose reply is cut midway by a lost connection says it once, whole, once it's back", async () => {
  const k = await Monland.up({}, undefined, {}, OPENAI);
  const t = tag();
  await fake.next(t + ": go", { what: "reply", text: ["the first half,", " the second"] });
  await fake.next(t + ": go", { what: "reply", text: "the whole reply" });
  await k.tell(t + ": go");
  await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
  k.line?.cut();
  await until("the chat to say it waits", async () => (await k.state()).offline === "openai-api");
  k.line?.back();

  await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply"), 30e3);
  expect(await since(k, t + ": go")).toEqual([{ kind: "user", text: t + ": go" }, { kind: "reply", text: "the whole reply" }]);
}, 60e3);

test.concurrent("a mon's turn goes to its fallback at once when only its first model's service can't be reached", async () => {
  const k = await Monland.up({ vendors: "claude-sub,claude-api,openai-api", profiles: { both: ["openai-api:gpt-9-vega:low:slow", "claude-api:haiku-7.1:low:slow"] }, default_model: "both" }, undefined, { anthropic: "sk-ant-api03-test-" + tag() }, OPENAI);
  const t = tag();
  k.line?.cut();
  await k.tell(t + ": go");

  await until("the fallback's reply", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply"));
  expect((await fake.seen(t + ": go")).filter((s) => s.model !== "").map((s) => s.vendor)).toEqual(["claude-api"]);
}, 60e3);

const SUBMONS = [
  ["claude code", "submon", {}, CLAUDE],
  ["codex", "codex", model("codex"), CHATGPT],
  ["api", "submon", { model: "gpt-9-vega" }, OPENAI],
] as const;

for (const [name, via, picked, hosts] of SUBMONS) {
  test.concurrent(name + ": a submon's run that loses its connection waits for it, over a server restart too, then ends well, its command run once", async () => {
    const k = await Monland.on(via, { claude: claude_soon_done() }, [...hosts]);
    const t = tag();
    const [ran, go] = [path.join(k.home, "ran"), path.join(k.home, t)];
    const command = counted(ran, go);
    if (name === "api") {
      await k.device("box");
    }
    const call: [string, unknown] = name === "api" ? ["shell", { device: "box", command }] : shell(via, command, true);
    await fake.next(t + ": work", { what: "tool", calls: [call] });
    const [s] = await k.submons({ task: t + ": work", name: "cut", memory: false, ...picked });
    await until("the command running", () => waiting(go));
    k.line?.cut();
    fs.writeFileSync(go, "");
    await until("it to wait for the connection", async () => (await s.page()).limited === "offline", 40e3);

    await k.kill();
    await k.start();
    await k.login();
    await Bun.sleep(10e3);
    expect(await s.page()).toMatchObject({ status: "running", limited: "offline" });

    k.line?.back();
    const page = await s.status("done", 30e3);
    expect(page).toMatchObject({ limited: null, runs: [{ n: 1, status: "done", attempts: 1 }] });
    expect(fs.readFileSync(ran, "utf8")).toBe("ran\n");
  }, 120e3);
}
