import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Hold } from "../../Hold.ts";
import { chat, down, fake, flags_asked, gate, procs, ROOT, SUB, tag, Troop, until, waiting } from "../rig.ts";

afterAll(down);

// the chat's messages from the one that starts with first on
async function since(k: Troop, first: string): Promise<Array<{ kind: string; text: string }>> {
  const all = await chat(k);
  return all.slice(all.findIndex((m) => m.text.startsWith(first)));
}

// the holders of the server's main turns running now
function turns(k: Troop): number[] {
  return procs().filter((p) => p.cmd.includes(" hold " + k.dir + "/agents/")).map((p) => p.pid);
}

for (const [name, more] of [["api", {}], ["claude code", SUB]] as const) {
  test.concurrent(name + ": a held turn's paced tool calls go on through a server killed mid-turn: each in memory once, in order", async () => {
    const k = await Troop.up({ held: "*", ...more });
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["schedules", {}], ["date", { id: 1 }]], pace: 1500 });
    await k.tell(t + ": go");
    await until("its holder", () => turns(k).length === 1);
    // (its answer streams for 3 s: the request asked is mid-stream)
    await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
    await k.kill();
    await k.start();
    await k.login();

    await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply"), 25000);
    const got = (await since(k, t + ": go")).map((m) => [m.kind, m.text.split("\n")[0].replace(/^mcp__montroop__/, "")]);
    expect(got.filter(([kind]) => kind !== "note")).toEqual([["user", t + ": go"], ["tool", 'date {"id":0}'], ["tool", "schedules {}"], ["tool", 'date {"id":1}'], ["reply", "ok"]]);
    expect(got.filter(([kind]) => kind === "note")).toEqual([]);
    await until("its holder gone", () => turns(k).length === 0);
  }, 60e3);
}

test.concurrent("claude code: a mon's Claude Code asks for its feature flags", async () => {
  const k = await Troop.up(SUB);
  const t = tag();
  await k.tell(t + ": go");

  await until("its flags asked for", () => flags_asked(k.home));
});

// what a scenario leaves in the chat from its first message on, each
// message's kind and first line (a tool's name without Claude Code's
// prefix for Montroop's tools), run once held and once not
async function both(more: Record<string, unknown>, scenario: (k: Troop, t: string) => Promise<void>): Promise<[string[][], string[][]]> {
  const run = async (held: boolean) => {
    const k = await Troop.up({ ...(held ? { held: "*" } : {}), ...more });
    const t = tag();
    await scenario(k, t);
    const got = (await since(k, t + ": go")).map((m) => [m.kind, m.text.split("\n")[0].replace(/^mcp__montroop__/, "").replaceAll(t, "T")]);
    if (held) {
      await until("its holders gone", () => turns(k).length === 0);
    }
    return got;
  };
  return await Promise.all([run(true), run(false)]);
}

// a turn's reply logged
async function replied(k: Troop, t: string, n = 1, ms = 25000): Promise<void> {
  await until("its reply", async () => (await since(k, t + ": go")).filter((m) => m.kind === "reply").length >= n, ms);
}

for (const [name, more] of [["api", {}], ["claude code", SUB]] as const) {
  test.concurrent(name + ": a message that comes in mid-turn steers a held turn as the server's own call: after the results the model had, labelled as ever", async () => {
    const [held, own] = await both(more, async (k, t) => {
      await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["date", { id: 1 }]], pace: 3000 });
      await k.tell(t + ": go");
      await until("its first call", async () => (await fake.seen(t + ": go")).length > 0);
      await k.tell(t + " also this");
      await replied(k, t);
      const asked = (await fake.seen(t + " also this")).filter((s) => s.model !== "").map((s) => s.latest);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toEndWith(t + " also this\n\nAddress the message above as you continue this turn.");
    });
    expect(held).toEqual(own);
    expect(held).toEqual([["user", "T: go"], ["tool", 'date {"id":0}'], ["tool", 'date {"id":1}'], ["user", "T also this"], ["reply", "ok"]]);
  }, 60e3);

  test.concurrent(name + ": a /name that comes in mid-turn steers a held turn with its skill, as the server's own call", async () => {
    const [held, own] = await both(more, async (k, t) => {
      await k.device("box", {}, { ["sk-" + t]: "Its skill." });
      await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["date", { id: 1 }]], pace: 3000 });
      await k.tell(t + ": go");
      await until("its first call", async () => (await fake.seen(t + ": go")).length > 0);
      await k.tell("/sk-" + t + " also this");
      await replied(k, t);
      const steered = (await fake.last("/sk-" + t)).map((m) => m.text).find((text) => text.includes("/sk-" + t + " also this")) ?? "";
      expect(steered).toContain("/sk-" + t + " also this\n\nIts /name called your skill tool for you, as if you had: skill {\"device\":\"box\",\"name\":\"sk-" + t + "\"}, which gave:\n\nSkill sk-" + t + ", in ");
      expect(steered).toContain("description: Its skill.");
    });
    expect(held).toEqual(own);
    expect(held).toEqual([["user", "T: go"], ["tool", 'date {"id":0}'], ["tool", 'date {"id":1}'], ["user", "/sk-T also this"], ["tool", 'skill {"device":"box","name":"sk-T"}'], ["reply", "ok"]]);
  }, 60e3);

  test.concurrent(name + ": a held turn stopped mid-turn ends as the server's own call does, and the next turn is told", async () => {
    const [held, own] = await both(more, async (k, t) => {
      await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["date", { id: 1 }]], pace: 4000 });
      await k.tell(t + ": go");
      await until("its first call", async () => (await fake.seen(t + ": go")).length > 0);
      await Bun.sleep(800);
      expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&agent=" + k.agent)).status).toBe(200);
      await until("its turn over", async () => !(await busy(k)));
      await k.tell(t + ": next");
      await until("the next turn", async () => (await fake.seen(t + ": next")).length > 0);
      expect((await fake.last(t + ": next")).some((m) => m.text.includes("(Your last turn was stopped by the user.)"))).toBe(true);
      await until("the next turn's reply", async () => (await since(k, t + ": next")).some((m) => m.kind === "reply"), 25000);
    });
    expect(held).toEqual(own);
  }, 60e3);

  // (a plan's limit resets; an API key's is its credit spent)
  test.concurrent(name + ": a held turn a usage limit stops ends as the server's own call does: a plan's waits for its reset and goes on", async () => {
    const [held, own] = await both(more, async (k, t) => {
      await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: Date.now() + 3000 });
      await k.tell(t + ": go");
      await until("its end", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply" || m.text.startsWith("No reply")), 25000);
    });
    expect(held).toEqual(own);
    expect(held.at(-1)?.[0]).toBe(name === "api" ? "note" : "reply");
  }, 60e3);
}

// whether the agent's turn runs
async function busy(k: Troop): Promise<boolean> {
  const agents = (await k.api("GET", "/api/agents")).json as { agents: Array<{ id: string; busy: boolean }> };
  return agents.agents.find((a) => a.id === k.agent)?.busy === true;
}

// (the search's result has the message, so the request after it takes the
// stall)
test.concurrent("a held turn whose holder is killed starts again, told the server restarted, what it logged kept once", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["search", { query: t }]] });
  await fake.next(t + ": go", { what: "stall", ms: 8000 });
  await k.tell(t + ": go");
  await until("the request after its call", async () => (await fake.seen(t + ": go")).length === 2);
  const [holder] = turns(k);
  process.kill(holder, "SIGKILL");

  await replied(k, t);
  const got = (await since(k, t + ": go")).map((m) => [m.kind, m.text.split("\n")[0]]);
  expect(got).toEqual([["user", t + ": go"], ["tool", 'search {"query":"' + t + '"}'], ["note", "The server restarted, cutting your turn; nothing was lost: go on."], ["reply", "ok"]]);
}, 60e3);

// (its second request runs within the minute that holds back the lift it
// tells; the server is down as it ends, so its holder's log stays to read)
test.concurrent("a held turn tells its account's lifts before its end, the last thing it tells", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["search", { query: t }]] });
  await fake.next(t + ": go", { what: "stall", ms: 8000 });
  await k.tell(t + ": go");
  await until("the request after its call", async () => (await fake.seen(t + ": go")).length === 2);
  const dir = procs().find((p) => p.cmd.includes(" hold " + k.dir + "/agents/"))?.cmd.split(" hold ")[1] ?? "";
  await k.kill();

  const told = await until("its end", () => {
    const kinds = Hold.told(dir).map((x) => x.ev.k);
    return kinds.includes("end") ? kinds : null;
  });
  expect(told.filter((kind) => kind === "lifted")).toHaveLength(2);
  expect(told.at(-1)).toBe("end");
  await k.start();
  await until("its holder gone", () => turns(k).length === 0);
}, 60e3);

test.concurrent("a held turn's call that can't be noted isn't run, and the model is told so", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  const box = await k.device("box");
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: gate(t) }]] });
  await fake.next(t + "-done", { what: "tool", calls: [["search", { query: t }]] });
  await fake.next("couldn't be noted", { what: "reply", text: t + " told" });
  await k.tell(t + ": go");
  await until("the command running", () => waiting(t));
  const held = path.join(k.dir, "agents", k.agent, "held");
  const calls = path.join(held, fs.readdirSync(held)[0], "calls.jsonl");
  fs.rmSync(calls);
  fs.mkdirSync(calls);
  fs.writeFileSync(path.join(box.scratch, k.agent, t), "");

  await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.text === t + " told"), 25000);
  const tools = (await since(k, t + ": go")).filter((m) => m.kind === "tool").map((m) => m.text);
  expect(tools[1]).toContain("Not run: the call couldn't be noted");
}, 60e3);

test.concurrent("a held turn's fallback to the next model of its profile is told once, as the server's own call tells it", async () => {
  const [held, own] = await both({ vendors: "claude-sub,openai-api,claude-api", profiles: { duo: ["claude-api:haiku-5.5:low", "openai-api:gpt-6-luna:low"] }, pick: "duo" }, async (k, t) => {
    await k.tell(t + ": go");
    await replied(k, t);
  });
  expect(held).toEqual(own);
  expect(held.map(([kind]) => kind)).toEqual(["user", "note", "reply"]);
}, 60e3);

test.concurrent("a held turn's call of a device's tool runs once through a server killed while it runs, and its result reaches the model", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  const box = await k.device("box");
  const file = path.join(box.scratch, k.agent, "ran-" + t);
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "sleep 2; echo once >> " + file + "; echo " + t + "-ran" }]] });
  await fake.next(t + "-ran", { what: "reply", text: t + " done" });
  await k.tell(t + ": go");
  await until("the command running", () => procs().some((p) => p.cmd.includes("echo once >> " + file)));
  await k.kill();
  await k.start();
  await k.login();

  await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.text === t + " done"), 25000);
  expect(fs.readFileSync(file, "utf8")).toBe("once\n");
  const got = (await since(k, t + ": go")).map((m) => m.kind);
  expect(got).toEqual(["user", "tool", "reply"]);
}, 60e3);

test.concurrent("claude code: its process killed under a held turn ends it as under the server's own call", async () => {
  const [held, own] = await both(SUB, async (k, t) => {
    await fake.next(t + ": go", { what: "tool", calls: [["search", { query: t }]] });
    await fake.next(t + ": go", { what: "stall", ms: 8000 });
    await k.tell(t + ": go");
    await until("the request after its call", async () => (await fake.seen(t + ": go")).length === 2);
    const parents = [k.proc?.pid, ...turns(k)];
    const code = await until("its Claude Code", () => procs().find((p) => /\/claude(\s|$)/.test(p.cmd) && parents.includes(p.ppid)));
    process.kill(code.pid, "SIGKILL");
    await until("its end", async () => (await since(k, t + ": go")).some((m) => m.kind === "note"), 25000);
  });
  expect(held).toEqual(own);
  expect(held.at(-1)).toEqual(["note", "No reply: Claude Code process terminated by signal SIGKILL. Send a message to try again."]);
}, 60e3);

test.concurrent("a held turn's word on its prompt cache is in the server's log, as the server's own call's is", async () => {
  const [held, own] = await Promise.all([true, false].map(async (on) => {
    const k = await Troop.up(on ? { held: "*" } : {});
    const t = tag();
    await k.tell(t + ": go");
    await replied(k, t);
    return fs.readFileSync(path.join(k.home, "serve.log"), "utf8").split("\n").filter((l) => l.startsWith("cache ") && l.includes(" " + k.agent + ": ")).map((l) => l.replace(k.agent, "A"));
  }));
  expect(held).toEqual(own);
  expect(held).toHaveLength(1);
}, 60e3);

test.concurrent("a held turn the user stops just before a server restart stays stopped, and the next turn is told", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  await fake.next(t + ": go", { what: "stall", ms: 15000 });
  await k.tell(t + ": go");
  await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
  const [holder] = turns(k);
  process.kill(holder, "SIGSTOP");
  expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&agent=" + k.agent)).status).toBe(200);
  await k.kill();
  process.kill(holder, "SIGCONT");
  await k.start();
  await k.login();

  await until("its turn over", async () => !(await busy(k)) && turns(k).length === 0, 25000);
  await k.tell(t + ": next");
  await until("the next turn", async () => (await fake.seen(t + ": next")).length > 0);
  expect((await fake.last(t + ": next")).some((m) => m.text.includes("(Your last turn was stopped by the user.)"))).toBe(true);
  await replied(k, t);
  expect((await since(k, t + ": go")).map((m) => m.kind)).toEqual(["user", "user", "reply"]);
}, 60e3);

test.concurrent("a held turn stopped as soon as it's sent ends at once, its holder gone, and the next turn is told", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  await fake.next(t + ": go", { what: "stall", ms: 15000 });
  await k.tell(t + ": go");
  const at = Date.now();
  expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&agent=" + k.agent)).status).toBe(200);
  await until("its turn over", async () => !(await busy(k)), 8000);
  expect(Date.now() - at).toBeLessThan(8000);
  await until("its holder gone", () => turns(k).length === 0);
  await k.tell(t + ": next");
  await until("the next turn", async () => (await fake.seen(t + ": next")).length > 0);
  expect((await fake.last(t + ": next")).some((m) => m.text.includes("(Your last turn was stopped by the user.)"))).toBe(true);
}, 60e3);

// (a limit a minute or more away as the call meets it parks the chat in
// the server, Limit.ts LONG; its reset starts the call again)
const PARK = 75e3;

test.concurrent("claude code: a held turn's usage limit parks the chat with no holder running, and its reset goes on, as the server's own call does", async () => {
  const [held, own] = await both(SUB, async (k, t) => {
    await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: Date.now() + PARK });
    await k.tell(t + ": go");
    await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
    await until("its turn parked, no holder running", async () => !(await busy(k)) && turns(k).length === 0, 20000);
    expect((await since(k, t + ": go")).map((m) => m.kind)).toEqual(["user"]);
    await replied(k, t, 1, PARK + 30e3);
  });
  expect(held).toEqual(own);
  expect(held).toEqual([["user", "T: go"], ["note", "The AI service's usage limit cut your last turn short. It has reset: go on."], ["reply", "ok"]]);
}, 150e3);

test.concurrent("claude code: a server restart while a held turn's chat waits on a usage limit goes as with the server's own call", async () => {
  const [held, own] = await both(SUB, async (k, t) => {
    await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: Date.now() + PARK });
    await k.tell(t + ": go");
    await until("its turn parked", async () => (await fake.seen(t + ": go")).length > 0 && !(await busy(k)) && turns(k).length === 0, 20000);
    await k.kill();
    await k.start();
    await k.login();
    await replied(k, t, 1, PARK + 30e3);
  });
  expect(held).toEqual(own);
  expect(held.at(-1)).toEqual(["reply", "ok"]);
}, 150e3);

// a device's command of the test's own that runs till it's stopped
function sleeper(t: string): string {
  return "sleep 60; echo " + t + "-woke";
}

function sleeping(t: string): boolean {
  return procs().some((p) => p.cmd.includes("sleep 60; echo " + t + "-woke"));
}

test.concurrent("a held turn whose holder is killed mid device call has the command stopped, and starts again told the server restarted", async () => {
  const k = await Troop.up({ held: "*" });
  const t = tag();
  await k.device("box");
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: sleeper(t) }]] });
  await k.tell(t + ": go");
  await until("the command running", () => sleeping(t));
  process.kill(turns(k)[0], "SIGKILL");

  await replied(k, t);
  await until("the command stopped", () => !sleeping(t));
  expect((await since(k, t + ": go")).map((m) => [m.kind, m.text.split("\n")[0]])).toEqual([["user", t + ": go"], ["tool", "shell " + JSON.stringify({ device: "box", command: sleeper(t) })], ["note", "The server restarted, cutting your turn; nothing was lost: go on."], ["reply", "ok"]]);
}, 60e3);

test.concurrent("claude code: its process killed mid device call under a held turn stops the command and ends the turn, as under the server's own call", async () => {
  const [held, own] = await both(SUB, async (k, t) => {
    await k.device("box");
    await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: sleeper(t) }]] });
    await k.tell(t + ": go");
    await until("the command running", () => sleeping(t));
    const parents = [k.proc?.pid, ...turns(k)];
    process.kill((await until("its Claude Code", () => procs().find((p) => /\/claude(\s|$)/.test(p.cmd) && parents.includes(p.ppid)))).pid, "SIGKILL");
    await until("its end", async () => (await since(k, t + ": go")).some((m) => m.kind === "note"), 25000);
    await until("the command stopped", () => !sleeping(t));
  });
  expect(held).toEqual(own);
}, 60e3);

// a device's MCP tool whose name Claude Code's prefix leaves out (with its
// server's prefix, box_long__, over 113 characters)
const LONG = "look_up_" + "the_heron_count_".repeat(6) + "now";

test.concurrent("claude code: the notes a held turn's tools give are in its first request once, as the server's own call gives them", async () => {
  const [held, own] = await Promise.all([true, false].map(async (on) => {
    const k = await Troop.up({ ...(on ? { held: "*" } : {}), ...SUB });
    const t = tag();
    await k.device("box", { long: { command: "bun", args: [path.join(ROOT, "testing", "fake", "mcp.ts"), LONG] } });
    const notes = async (text: string) => (await fake.last(text)).flatMap((m) => m.text.split("\n").filter((l) => l.startsWith("Note: ")));
    await k.tell(t + ": go");
    await replied(k, t, 1);
    await k.tell(t + ": again");
    await replied(k, t, 2);
    return [await notes(t + ": go"), await notes(t + ": again")];
  }));
  expect(held).toEqual(own);
  expect(held).toEqual([["Note: MCP tools left out, their names over the 113 characters this model takes (128, with mcp__montroop__ before each): box_long__" + LONG + "."], []]);
}, 60e3);

test.concurrent("claude code: a held turn whose holder keeps dying is started again three times, then fails with a note", async () => {
  const k = await Troop.up({ held: "*", ...SUB });
  const t = tag();
  await k.tell(t + ": go");
  const killed: number[] = [];
  for (let n = 0; n < 4; n++) {
    const holder = await until("a new holder", () => turns(k).find((pid) => !killed.includes(pid)));
    process.kill(holder, "SIGKILL");
    killed.push(holder);
  }

  await until("its end", async () => (await since(k, t + ": go")).some((m) => m.text.startsWith("No reply")), 25000);
  const restarted = "The server restarted, cutting your turn; nothing was lost: go on.";
  expect((await since(k, t + ": go")).map((m) => m.text)).toEqual([t + ": go", restarted, restarted, restarted, "No reply: its holder ended before the call did. Send a message to try again."]);
  await until("no holder", () => turns(k).length === 0);
}, 60e3);
