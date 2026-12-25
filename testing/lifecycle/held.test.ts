import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Hold } from "../../core/holders/holders.ts";
import { chat, down, fake, flags_asked, gate, procs, ROOT, SUB, tag, Monland, until, waiting } from "../rig.ts";

afterAll(down);

// the chat's messages from the one that starts with first on
async function since(k: Monland, first: string): Promise<Array<{ kind: string; text: string }>> {
  const all = await chat(k);
  return all.slice(all.findIndex((m) => m.text.startsWith(first)));
}

// the holders of the server's mon turns running now
function turns(k: Monland): number[] {
  return procs().filter((p) => p.cmd.includes(" hold " + k.dir + "/mons/")).map((p) => p.pid);
}

for (const [name, more] of [["api", {}], ["claude code", SUB]] as const) {
  test.concurrent.each(["SIGTERM", "SIGKILL"] as const)(name + ": a mon's paced tool calls go on through a server stopped mid-turn (%s): each in memory once, in order, the reply once", async (sig) => {
    const k = await Monland.up(more);
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["schedules", {}], ["date", { id: 1 }]], pace: 1500 });
    await k.tell(t + ": go");
    await until("its holder", () => turns(k).length === 1);
    // (its answer streams for 3 s: the request asked is mid-stream)
    await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
    await k.kill(sig);
    await k.start();
    await k.login();

    await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply"), 25000);
    const got = (await since(k, t + ": go")).map((m) => [m.kind, m.text.split("\n")[0].replace(/^mcp__monland__/, "")]);
    expect(got.filter(([kind]) => kind !== "note")).toEqual([["user", t + ": go"], ["tool", 'date {"id":0}'], ["tool", "schedules {}"], ["tool", 'date {"id":1}'], ["reply", "ok"]]);
    expect(got.filter(([kind]) => kind === "note")).toEqual([]);
    await until("its holder gone", () => turns(k).length === 0);
  }, 60e3);
}

test.concurrent("claude code: a mon's Claude Code asks for its feature flags", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  await k.tell(t + ": go");

  await until("its flags asked for", () => flags_asked(k.home));
});

async function shown(more: Record<string, unknown>, scenario: (k: Monland, t: string) => Promise<void>): Promise<string[][]> {
  const k = await Monland.up(more);
  const t = tag();
  await scenario(k, t);
  const got = (await since(k, t + ": go")).map((m) => [m.kind, m.text.split("\n")[0].replace(/^mcp__monland__/, "").replaceAll(t, "T")]);
  await until("its holders gone", () => turns(k).length === 0);
  return got;
}

// a turn's reply logged
async function replied(k: Monland, t: string, n = 1, ms = 25000): Promise<void> {
  await until("its reply", async () => (await since(k, t + ": go")).filter((m) => m.kind === "reply").length >= n, ms);
}

for (const [name, more] of [["api", {}], ["claude code", SUB]] as const) {
  test.concurrent(name + ": a message that comes in mid-turn steers a mon's turn: after the results the model had, labelled as ever", async () => {
    const got = await shown(more, async (k, t) => {
      await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["date", { id: 1 }]], pace: 3000 });
      await k.tell(t + ": go");
      await until("its first call", async () => (await fake.seen(t + ": go")).length > 0);
      await k.tell(t + " also this");
      await replied(k, t);
      const asked = (await fake.seen(t + " also this")).filter((s) => s.model !== "").map((s) => s.latest);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toEndWith(t + " also this\n\nAddress the message above as you continue this turn.");
    });
    expect(got).toEqual([["user", "T: go"], ["tool", 'date {"id":0}'], ["tool", 'date {"id":1}'], ["user", "T also this"], ["reply", "ok"]]);
  }, 60e3);

  test.concurrent(name + ": a /name that comes in mid-turn steers a mon's turn with its skill", async () => {
    const got = await shown(more, async (k, t) => {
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
    expect(got).toEqual([["user", "T: go"], ["tool", 'date {"id":0}'], ["tool", 'date {"id":1}'], ["user", "/sk-T also this"], ["tool", 'skill {"device":"box","name":"sk-T"}'], ["reply", "ok"]]);
  }, 60e3);

  test.concurrent(name + ": a mon's turn stopped mid-turn ends, and the next turn is told", async () => {
    const got = await shown(more, async (k, t) => {
      await fake.next(t + ": go", { what: "tool", calls: [["date", { id: 0 }], ["date", { id: 1 }]], pace: 4000 });
      await k.tell(t + ": go");
      await until("its first call", async () => (await fake.seen(t + ": go")).length > 0);
      await Bun.sleep(800);
      expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon)).status).toBe(200);
      await until("its turn over", async () => !(await busy(k)));
      await k.tell(t + ": next");
      await until("the next turn", async () => (await fake.seen(t + ": next")).length > 0);
      expect((await fake.last(t + ": next")).some((m) => m.text.includes("(Your last turn was stopped by the user.)"))).toBe(true);
      await until("the next turn's reply", async () => (await since(k, t + ": next")).some((m) => m.kind === "reply"), 25000);
    });
    expect(got).toEqual([["user", "T: go"], ["tool", 'date {"id":0}'], ["user", "T: next"], ["reply", "ok"]]);
  }, 60e3);

  // (a plan's limit resets; an API key's is its credit spent)
  test.concurrent(name + ": a mon's turn a usage limit stops ends: a plan's waits for its reset and goes on", async () => {
    const got = await shown(more, async (k, t) => {
      await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: Date.now() + 3000 });
      await k.tell(t + ": go");
      await until("its end", async () => (await since(k, t + ": go")).some((m) => m.kind === "reply" || m.text.startsWith("No reply")), 25000);
    });
    expect(got.at(-1)?.[0]).toBe(name === "api" ? "note" : "reply");
  }, 60e3);
}

// whether the mon's turn runs
async function busy(k: Monland): Promise<boolean> {
  return (await k.team()).find((m) => m.id === k.mon)?.busy === true;
}

// (the search's result has the message, so the request after it takes the
// stall)
test.concurrent("a mon's turn whose holder is killed starts again, told the server restarted, what it logged kept once", async () => {
  const k = await Monland.up();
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
test.concurrent("a mon's turn tells its account's lifts before its end, the last thing it tells", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["search", { query: t }]] });
  await fake.next(t + ": go", { what: "stall", ms: 8000 });
  await k.tell(t + ": go");
  await until("the request after its call", async () => (await fake.seen(t + ": go")).length === 2);
  const dir = procs().find((p) => p.cmd.includes(" hold " + k.dir + "/mons/"))?.cmd.split(" hold ")[1] ?? "";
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

test.concurrent("a mon's turn's call that can't be noted isn't run, and the model is told so", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: gate(t) }]] });
  await fake.next(t + "-done", { what: "tool", calls: [["search", { query: t }]] });
  await fake.next("couldn't be noted", { what: "reply", text: t + " told" });
  await k.tell(t + ": go");
  await until("the command running", () => waiting(t));
  const held = path.join(k.dir, "mons", k.mon, "turns");
  const calls = path.join(held, fs.readdirSync(held)[0], "calls.jsonl");
  fs.rmSync(calls);
  fs.mkdirSync(calls);
  fs.writeFileSync(path.join(box.scratch, k.mon, t), "");

  await until("its reply", async () => (await since(k, t + ": go")).some((m) => m.text === t + " told"), 25000);
  const tools = (await since(k, t + ": go")).filter((m) => m.kind === "tool").map((m) => m.text);
  expect(tools[1]).toContain("Not run: the call couldn't be noted");
}, 60e3);

test.concurrent("a mon's turn's fallback to the next model of its profile is told once", async () => {
  const got = await shown({ vendors: "claude-sub,openai-api,claude-api", profiles: { duo: ["claude-api:haiku-7.1:low", "openai-api:gpt-9-vega:low"] }, default_model: "duo" }, async (k, t) => {
    await k.tell(t + ": go");
    await replied(k, t);
  });
  expect(got.map(([kind]) => kind)).toEqual(["user", "note", "reply"]);
}, 60e3);

test.concurrent("a mon's turn's call of a device's tool runs once through a server killed while it runs, and its result reaches the model", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  const file = path.join(box.scratch, k.mon, "ran-" + t);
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

test.concurrent("claude code: its process killed under a mon's turn ends it with a note", async () => {
  const got = await shown(SUB, async (k, t) => {
    await fake.next(t + ": go", { what: "tool", calls: [["search", { query: t }]] });
    await fake.next(t + ": go", { what: "stall", ms: 8000 });
    await k.tell(t + ": go");
    await until("the request after its call", async () => (await fake.seen(t + ": go")).length === 2);
    const parents = [k.proc?.pid, ...turns(k)];
    const code = await until("its Claude Code", () => procs().find((p) => /\/claude\s.*--model/.test(p.cmd) && parents.includes(p.ppid)));
    process.kill(code.pid, "SIGKILL");
    await until("its end", async () => (await since(k, t + ": go")).some((m) => m.kind === "note"), 25000);
  });
  expect(got.at(-1)).toEqual(["note", "No reply: Claude Code process terminated by signal SIGKILL. Send a message to try again."]);
}, 60e3);

test.concurrent("a mon's turn's word on its prompt cache is in the server's log once", async () => {
  const k = await Monland.up();
  const t = tag();
  await k.tell(t + ": go");
  await replied(k, t);
  const got = fs.readFileSync(path.join(k.home, "serve.log"), "utf8").split("\n").filter((l) => l.startsWith("cache ") && l.includes(" " + k.mon + ": ")).map((l) => l.replace(k.mon, "A"));
  expect(got).toHaveLength(1);
  expect(got[0]).toMatch(/^cache openai-api gpt-9-vega A: read 0, write \d+, uncached \d+$/);
}, 60e3);

// a turn whose first command's result couldn't be logged, the day's file
// away till restore(); its second command waits for go_on()
async function unlogged(k: Monland, t: string): Promise<{ restore: () => void; go_on: () => void }> {
  const box = await k.device("box");
  const call = (name: string) => ({ what: "tool" as const, calls: [["shell", { device: "box", command: gate(name) }]] as Array<[string, object]> });
  const open = (name: string) => fs.writeFileSync(path.join(box.scratch, k.mon, name), "");
  await fake.next(t + ": go", call(t + "-1"));
  await fake.next(t + "-1-done", call(t + "-2"));
  await k.tell(t + ": go");
  await until("its first command", () => waiting(t + "-1"));
  const main = path.join(k.dir, "mons", k.mon, "main");
  const day = path.join(main, fs.readdirSync(main).filter((f) => f.endsWith(".jsonl")).sort().at(-1) ?? "");
  fs.renameSync(day, day + "-away");
  fs.mkdirSync(day);
  open(t + "-1");
  await until("its second command", () => waiting(t + "-2"));
  return {
    restore : () => {
      fs.rmdirSync(day);
      fs.renameSync(day + "-away", day);
    },
    go_on   : () => open(t + "-2"),
  };
}

test.concurrent("a mon's turn part of which couldn't be saved says so in the chat, once", async () => {
  const k = await Monland.up();
  const t = tag();
  const { restore, go_on } = await unlogged(k, t);
  restore();
  go_on();
  await replied(k, t);
  await until("its turn over", async () => !(await busy(k)));
  const notes = (await since(k, t + ": go")).filter((m) => m.kind === "note");
  expect(notes).toHaveLength(1);
  expect(notes[0].text).toMatch(/^Part of this turn couldn't be saved: EISDIR.*[^.]\.$/);
}, 60e3);

test.concurrent("a mon's turn whose own record alone couldn't be written says nothing of it in the chat, all of it saved", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: gate(t + "-1") }]] });
  await k.tell(t + ": go");
  await until("its command", () => waiting(t + "-1"));
  const record = path.join(k.dir, "mons", k.mon, "turn.json.new");
  fs.mkdirSync(record);
  await Bun.sleep(1200);
  fs.writeFileSync(path.join(box.scratch, k.mon, t + "-1"), "");
  await replied(k, t);
  await until("its turn over", async () => !(await busy(k)));
  fs.rmdirSync(record);
  expect(fs.readFileSync(path.join(k.home, "serve.log"), "utf8")).toContain("held call: EISDIR");
  expect((await since(k, t + ": go")).map((m) => m.kind)).toEqual(["user", "tool", "reply"]);
}, 60e3);

test.concurrent("a mon's turn that can't be saved to its end says so to the open pages, and ends", async () => {
  const k = await Monland.up();
  const t = tag();
  const ws = k.link("&mon=" + k.mon);
  const told: string[] = [];
  ws.onmessage = (m) => told.push(String(m.data));
  const { restore, go_on } = await unlogged(k, t);
  go_on();
  await until("its word", () => told.some((m) => m.includes('"note"') && m.includes("Part of this turn couldn't be saved: EISDIR")));
  await until("its turn over", async () => !(await busy(k)));
  restore();
  ws.close();
  await k.tell(t + ": next");
  await until("the next turn's reply", async () => (await since(k, t + ": next")).some((m) => m.kind === "reply"), 25000);
}, 60e3);

test.concurrent("a mon's turn the user stops just before a server restart stays stopped, and the next turn is told", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": go", { what: "stall", ms: 15000 });
  await k.tell(t + ": go");
  await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
  const [holder] = turns(k);
  process.kill(holder, "SIGSTOP");
  expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon)).status).toBe(200);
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

test.concurrent("a mon's turn stopped as soon as it's sent ends at once, its holder gone, and the next turn is told", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": go", { what: "stall", ms: 15000 });
  await k.tell(t + ": go");
  const at = Date.now();
  expect((await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon)).status).toBe(200);
  await until("its turn over", async () => !(await busy(k)), 8000);
  expect(Date.now() - at).toBeLessThan(8000);
  await until("its holder gone", () => turns(k).length === 0);
  await k.tell(t + ": next");
  await until("the next turn", async () => (await fake.seen(t + ": next")).length > 0);
  expect((await fake.last(t + ": next")).some((m) => m.text.includes("(Your last turn was stopped by the user.)"))).toBe(true);
}, 60e3);

// (a limit a minute or more away as the call meets it parks the chat in
// the server, core/model/limit.ts LONG; its reset starts the call again)
const PARK = 75e3;

test.concurrent("claude code: a mon's turn's usage limit parks the chat with no holder running, and its reset goes on", async () => {
  const got = await shown(SUB, async (k, t) => {
    await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: Date.now() + PARK });
    await k.tell(t + ": go");
    await until("its call asked", async () => (await fake.seen(t + ": go")).length > 0);
    await until("its turn parked, no holder running", async () => !(await busy(k)) && turns(k).length === 0, 20000);
    expect((await since(k, t + ": go")).map((m) => m.kind)).toEqual(["user"]);
    await replied(k, t, 1, PARK + 30e3);
  });
  expect(got).toEqual([["user", "T: go"], ["note", "The AI service's usage limit cut your last turn short. It has reset: go on."], ["reply", "ok"]]);
}, 150e3);

test.concurrent("claude code: a server restart while a mon's chat waits on a usage limit, its reset goes on", async () => {
  const got = await shown(SUB, async (k, t) => {
    await fake.next(t + ": go", { what: "error", kind: "usage-limit", reset: Date.now() + PARK });
    await k.tell(t + ": go");
    await until("its turn parked", async () => (await fake.seen(t + ": go")).length > 0 && !(await busy(k)) && turns(k).length === 0, 20000);
    await k.kill();
    await k.start();
    await k.login();
    await replied(k, t, 1, PARK + 30e3);
  });
  expect(got.at(-1)).toEqual(["reply", "ok"]);
}, 150e3);

// a device's command of the test's own that runs till it's stopped
function sleeper(t: string): string {
  return "sleep 60; echo " + t + "-woke";
}

function sleeping(t: string): boolean {
  return procs().some((p) => p.cmd.includes("sleep 60; echo " + t + "-woke"));
}

test.concurrent("a mon's turn whose holder is killed mid device call has the command stopped, and starts again told the server restarted", async () => {
  const k = await Monland.up();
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

test.concurrent("claude code: its process killed mid device call under a mon's turn stops the command and ends the turn", async () => {
  const got = await shown(SUB, async (k, t) => {
    await k.device("box");
    await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: sleeper(t) }]] });
    await k.tell(t + ": go");
    await until("the command running", () => sleeping(t));
    const parents = [k.proc?.pid, ...turns(k)];
    process.kill((await until("its Claude Code", () => procs().find((p) => /\/claude\s.*--model/.test(p.cmd) && parents.includes(p.ppid)))).pid, "SIGKILL");
    await until("its end", async () => (await since(k, t + ": go")).some((m) => m.kind === "note"), 25000);
    await until("the command stopped", () => !sleeping(t));
  });
  expect(got).toEqual([["user", "T: go"], ["tool", "shell " + JSON.stringify({ device: "box", command: sleeper("T") })], ["note", "No reply: Claude Code process terminated by signal SIGKILL. Send a message to try again."]]);
}, 60e3);

// a device's MCP tool whose name Claude Code's prefix leaves out (with its
// server's prefix, box_long__, over 114 characters)
const LONG = "look_up_" + "the_heron_count_".repeat(6) + "now";

test.concurrent("claude code: the notes a mon's turn's tools give are in its first request once", async () => {
  const k = await Monland.up(SUB);
  const t = tag();
  await k.device("box", { long: { command: "bun", args: [path.join(ROOT, "testing", "fake", "mcp.ts"), LONG] } });
  const notes = async (text: string) => (await fake.last(text)).flatMap((m) => m.text.split("\n").filter((l) => l.startsWith("Note: ")));
  await k.tell(t + ": go");
  await replied(k, t, 1);
  await k.tell(t + ": again");
  await replied(k, t, 2);
  const got = [await notes(t + ": go"), await notes(t + ": again")];
  expect(got).toEqual([["Note: MCP tools left out, their names over the 114 characters this model takes (128, with mcp__monland__ before each): box_long__" + LONG + "."], []]);
}, 60e3);

test.concurrent("claude code: a mon's turn whose holder keeps dying is started again three times, then fails with a note", async () => {
  const k = await Monland.up(SUB);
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
