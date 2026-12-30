import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import type { ModelsPage } from "../../protocol/app.ts";
import { get, parse } from "../../lib/json.ts";
import type { Vendor } from "../../lib/pick.ts";
import { chat, claude_at, down, fake, kill, Monland, procs, ROOT, tag, until, ON_A_TASK } from "../rig.ts";

afterAll(down);

type On = { k: Monland; own: string; claude: string };

async function on(vendor: Vendor, model: string): Promise<On> {
  const claude = claude_at(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "claude-")), "claude"), "7-1");
  const pick = vendor + ":" + model + ":low:slow";
  const key = "sk-ant-api03-test-" + tag();
  const k = await Monland.up({ vendors: vendor, default_model: pick, summary_model: pick, claude }, ROOT, { anthropic: key });
  await until("its first list", async () => (await lists(k)).models.length > 0);
  return { k, own: vendor === "claude-api" ? key : k.own, claude };
}

async function lists(k: Monland, method = "GET"): Promise<{ models: string[]; names: string[]; latest: Record<string, string>; error: string | null }> {
  const { lists: [row] } = (await k.api(method, "/api/models")).json as ModelsPage;
  return { models: row.models.map((m) => m.label), names: row.models.map((m) => m.name), latest: row.latest, error: row.error };
}

async function ran(k: Monland, text: string): Promise<string> {
  const said = text + " " + tag();
  await k.tell(said);
  await until("its reply", async () => (await chat(k)).at(-1)?.kind === "reply" && (await chat(k)).some((m) => m.text === said));
  return (await until("its call", async () => (await fake.seen(said))[0])).model;
}

function pick(k: Monland, vendor: Vendor, model: string): Promise<unknown> {
  return new Promise((done) => {
    const ws = k.link();
    const id = tag();
    ws.onopen = () => ws.send(JSON.stringify({ $: "pick", id, mon: k.mon, to: { vendor, model, effort: "low", speed: "slow" } }));
    ws.onmessage = (m) => {
      const msg = parse(String(m.data));
      if (get(msg, "$") === "ack" && get(msg, "id") === id) {
        ws.close();
        done(get(msg, "error"));
      }
    };
  });
}

type Case = { vendor: Vendor; family: string; was: [string, string]; now: [string, string]; name: string; release: (at: On) => Promise<void> };

const CASES: Case[] = [
  { vendor: "claude-api", family: "opus", was: ["opus-7.1", "claude-opus-7-1"], now: ["opus-7.2", "claude-opus-7-2"], name: "Claude Opus 7.1", release: ({ own }) => fake.list("claude-api", own, ["claude-opus-7-2", "claude-opus-7-1"]) },
  { vendor: "openai-api", family: "default", was: ["gpt-9-vega", "gpt-9-vega"], now: ["gpt-10-rigel", "gpt-10-rigel"], name: "gpt-9-vega", release: ({ own }) => fake.list("openai-api", own, ["gpt-10-rigel", "gpt-9-vega"]) },
  {
    vendor: "claude-sub", family: "opus", was: ["opus-7.1", "claude-opus-7-1"], now: ["opus-7.2", "claude-opus-7-2"], name: "Opus 7.1", release: ({ own, claude }) => {
      claude_at(claude, "7-2");
      return fake.list("claude-sub", own, ["claude-opus-7-1"]);
    },
  },
  { vendor: "openai-sub", family: "default", was: ["gpt-9-vega", "gpt-9-vega"], now: ["gpt-10-rigel", "gpt-10-rigel"], name: "GPT-9-Vega", release: ({ own }) => fake.list("openai-sub", own, ["gpt-10-rigel", "gpt-9-vega"]) },
];

test.concurrent.each(CASES)("$vendor: a model it starts listing is offered, picked and run with no restart; its family's latest moves to it, an exact pick stays; each has its vendor's name for it", async ({ vendor, family, was, now, name, release }) => {
  const at = await on(vendor, "latest-" + family);
  const { k } = at;
  expect((await lists(k)).models).not.toContain(now[0]);
  expect(await ran(k, "before")).toBe(was[1]);

  await release(at);
  const listed = await lists(k, "POST");
  expect(listed.models).toContain(now[0]);
  expect(listed.latest[family]).toBe(now[0]);
  expect(listed.names[listed.models.indexOf(was[0])]).toBe(name);

  expect(await ran(k, "latest")).toBe(now[1]);
  expect(await pick(k, vendor, was[0])).toBeUndefined();
  expect(await ran(k, "exact")).toBe(was[1]);
  expect(await pick(k, vendor, now[0])).toBeUndefined();
  expect(await ran(k, "new")).toBe(now[1]);
});

test.concurrent("an updated Claude Code's models are listed with no refresh asked for", async () => {
  const { k, claude } = await on("claude-sub", "latest-opus");
  claude_at(claude, "7-2");
  // (its settings read anew, as the server looks for an update then too)
  fs.appendFileSync(path.join(k.dir, "config.json"), "\n");
  await until("its new models", async () => (await lists(k)).latest.opus === "opus-7.2");

  const reload = () => fs.appendFileSync(path.join(k.dir, "config.json"), "\n");
  fs.renameSync(claude, claude + "-away");
  reload();
  await until("its absence told", async () => (await lists(k)).error?.includes(claude) === true);
  fs.renameSync(claude + "-away", claude);
  reload();
  await until("its return", async () => (await lists(k)).error === null);
});

test.concurrent("a submon started on a family runs its latest as its mon's account lists it then, and stays on it once the latest moves", async () => {
  const { k, own } = await on("claude-api", "latest-sonnet");
  const t = tag();
  const [s] = await k.submons({ task: t + ": one", name: "one", model: "opus", memory: false });
  expect((await s.status("done")).model).toBe("opus-7.1");

  await fake.list("claude-api", own, ["claude-opus-7-2", "claude-sonnet-7-1"]);
  await lists(k, "POST");
  await until("its next message taken", async () => (await s.say(t + ": more", t)).status === 200);
  await until("its second run", async () => (await s.page()).runs[1]?.status === "done");
  expect((await fake.seen(t + ": more"))[0].model).toBe("claude-opus-7-1");
  const [two] = await k.submons({ task: t + ": two", name: "two", model: "latest-opus", memory: false });
  expect((await two.status("done")).model).toBe("opus-7.2");
});

test.concurrent.each(["opus-7.1", "claude-api:latest-opus"])("a submon on its mon's own vendor starts while another vendor's first list is still read, and one named a model of that vendor, as %s, once it is", async (model) => {
  const key = "sk-ant-api03-test-" + tag();
  await fake.list("claude-api", key, ["claude-opus-7-1"], 60000);
  const pick = "openai-api:gpt-9-vega::slow";
  const k = await Monland.up({ vendors: "openai-api,claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: key });
  const t = tag();
  // at work throughout: its report would join the turn that starts the other
  await fake.next(t + ": own", { what: "stall", ms: 60000 });
  await k.submons({ task: t + ": own", name: "own", model: "gpt-9-lyra", memory: false });
  const { lists: all } = (await k.api("GET", "/api/models")).json as ModelsPage;
  expect(all.find((l) => l.vendor === "claude-api")).toMatchObject({ at: null, reading: true });
  const ws = k.link("&mon=" + k.mon);
  const asked = new Promise<void>((ok) => {
    ws.onmessage = (m) => String(m.data).includes(t + ": other") && ok();
  });
  const other = k.submons({ task: t + ": other", name: "other", model, memory: false });
  await asked;
  ws.close();
  await fake.list("claude-api", key, ["claude-opus-7-1"]);
  const [s] = await other;
  expect((await s.status("done")).model).toBe("opus-7.1");
});

test.concurrent.each([["another vendor", "openai-api:gpt-9-vega", "opus-7.1"], ["its mon's own vendor", "claude-api:latest-sonnet", "opus"]])("a submon named a model of %s, whose first list takes 14 s, starts once it is read", async (_, on, model) => {
  const key = "sk-ant-api03-test-" + tag();
  await fake.list("claude-api", key, ["claude-opus-7-1", "claude-sonnet-7-1"], 14000);
  const pick = on + "::slow";
  const k = await Monland.up({ vendors: "openai-api,claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: key });
  const [s] = await k.submons({ task: tag(), name: "late", model, memory: false });
  expect((await s.status("done")).model).toBe("opus-7.1");
});

test.concurrent.each([["its mon's own model", undefined], ["a model of a vendor already listed", "openai-api:gpt-9-lyra"]])("a submon on %s starts within 20 s while its mon's vendor's first list hangs", async (_, model) => {
  const key = "sk-ant-api03-test-" + tag();
  await fake.list("claude-api", key, [], 60000);
  const pick = "claude-api:latest-sonnet::slow";
  const k = await Monland.up({ vendors: "openai-api,claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: key });
  const [s] = await k.submons({ task: tag(), name: "on", model, memory: false });
  await s.status("done");
});

test.concurrent.each([
  ["never starts once the user stops the turn", async (k: Monland): Promise<void> => { await k.api("POST", "/api/act?$=stop&id=" + crypto.randomUUID() + "&mon=" + k.mon); }, ["after"]],
  ["starts though the turn's process dies", (k: Monland) => Promise.resolve(kill(procs().find((p) => p.cmd.includes(" hold " + k.dir + "/mons/"))?.pid)), ["after", "waits"]],
] as const)("a submon whose start waits for a list %s", async (_, ends, names) => {
  const key = "sk-ant-api03-test-" + tag();
  await fake.list("claude-api", key, ["claude-opus-7-1"], 60000);
  const pick = "openai-api:gpt-9-vega::slow";
  const k = await Monland.up({ vendors: "openai-api,claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: key });
  const t = tag();
  await fake.next(t + ": start", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_A_TASK, task: t + ": waits", name: "waits", model: "opus-7.1", memory: false }] }]] });
  const ws = k.link("&mon=" + k.mon);
  const asked = new Promise<void>((ok) => {
    ws.onmessage = (m) => String(m.data).includes(t + ": waits") && ok();
  });
  await k.tell(t + ": start");
  await asked;
  ws.close();
  await ends(k);
  await until("the turn over", async () => !(await k.state()).busy);
  await fake.list("claude-api", key, ["claude-opus-7-1"]);
  await k.submons({ task: tag(), name: "after", model: "opus-7.1", memory: false });
  expect((await k.listed()).map((s) => s.name).sort()).toEqual([...names]);
});

test.concurrent.each([
  ["a chat on its models' default effort", ["gpt-9-vega", "gpt-9-lyra"], undefined],
  ["a fallback set to its default effort", ["gpt-9-vega:low", "gpt-9-lyra:default"], "low"],
])("a profile replies with %s, on its first model and, once that is refused, on the fallback", async (_, models, first) => {
  const k = await Monland.up({ vendors: "openai-api", default_model: "best", summary_model: "openai-api:gpt-9-vega::slow", profiles: { best: models.map((m) => "openai-api:" + m) } });
  await until("its models listed", async () => (await lists(k)).models.length > 0);
  const effort = async (said: string) => z.object({ reasoning: z.object({ effort: z.string().optional() }) }).parse(await fake.body(said)).reasoning.effort;
  const [one, two] = [tag(), tag()];
  await k.tell(one);
  expect([(await until("its call", async () => (await fake.seen(one))[0])).model, await effort(one)]).toEqual(["gpt-9-vega", first]);
  await until("its reply", async () => (await chat(k)).at(-1)?.kind === "reply");
  await fake.next(two, { what: "error", kind: "no-model", reset: 0 });
  await k.tell(two);
  await until("the fallback's call", async () => (await fake.seen(two)).some((c) => c.model === "gpt-9-lyra"));
  expect(await effort(two)).toBeUndefined();
});

test.concurrent("a list that fails, comes empty or takes long leaves the last one in use, through a restart, and holds up neither the start nor a turn", async () => {
  const { k, own } = await on("openai-api", "latest-default");
  const known = ["gpt-9-vega", "gpt-9-lyra"];
  for (const [models, why] of [[null, "HTTP 500"], [[], "it listed none"], ["garbled", "its answer is no list of models"]] as const) {
    await fake.list("openai-api", own, typeof models === "string" ? models : models && []);
    expect(await lists(k, "POST")).toMatchObject({ models: known, latest: { default: "gpt-9-vega" }, error: why });
  }

  await fake.list("openai-api", own, ["gpt-10-rigel"], 15000);
  await k.kill();
  await k.start();
  expect(await ran(k, "while it lists")).toBe("gpt-9-vega");
  expect((await lists(k)).models).toEqual(known);
});

test.concurrent("a ChatGPT plan's list that fails leaves the last one in use, not the models Codex comes with, whatever Codex kept of its own", async () => {
  const { k, own } = await on("openai-sub", "latest-default");
  const cache = path.join(k.dir, "codex", "models_cache.json");
  const kept = z.looseObject({}).parse(parse(fs.readFileSync(cache, "utf8")));
  await fake.list("openai-sub", own, null);
  for (const was of [kept, { ...kept, fetched_at: "2026-01-01T00:00:00Z" }, { ...kept, client_version: "0.1.0" }]) {
    fs.writeFileSync(cache, JSON.stringify(was));
    expect(await lists(k, "POST")).toEqual({ models: ["gpt-9-vega", "gpt-9-lyra"], names: ["GPT-9-Vega", "GPT-9-Lyra"], latest: { default: "gpt-9-vega" }, error: "OpenAI gave Codex no list" });
  }
  await k.kill();
  await k.start();
  expect(await ran(k, "after a restart")).toBe("gpt-9-vega");
});

test.concurrent("a saved pick its vendor no longer lists is still asked for, and its refusal says so with the models listed now, in the chat and for a submon", async () => {
  const { k } = await on("openai-api", "gpt-8-altair");
  const t = tag();
  expect(await ran(k, "still there")).toBe("gpt-8-altair");

  const says = "The model `gpt-8-altair` does not exist or you do not have access to it. openai-api doesn't list gpt-8-altair now: pick one of latest-default, gpt-9-vega, gpt-9-lyra.";
  await fake.next(t + ": go", { what: "error", kind: "no-model", reset: 0 });
  await k.tell(t + ": go");
  const note = await until("its refusal", async () => (await chat(k)).find((m) => m.text.includes("does not exist")));
  expect(note.text).toContain(says);

  await fake.next(t + ": sub", { what: "error", kind: "no-model", reset: 0 });
  await fake.next(t + ": start", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_A_TASK, task: t + ": sub", name: "sub", memory: false }] }]] });
  await k.tell(t + ": start");
  const row = await until("its submon failed", async () => (await k.listed()).find((x) => x.name === "sub" && x.status === "failed"));
  const page = (await k.api("GET", "/api/submons/" + row.id)).json as { runs: Array<{ why: string }> };
  expect(page.runs[0].why).toContain(says);
});

test.concurrent("a ChatGPT plan's models aren't listed where Codex isn't installed, which its list and a turn that fails for it say", async () => {
  const pick = "openai-sub:latest-default::slow";
  const k = await Monland.up({ vendors: "openai-sub", default_model: pick, summary_model: pick, codex: "/nowhere/codex" });
  const t = tag();
  const none = await lists(k);
  expect(none.models).toEqual([]);
  expect(none.error).toContain("/nowhere/codex");

  await fake.next(t + ": go", { what: "error", kind: "no-model", reset: 0 });
  await k.tell(t + ": go");
  const note = await until("its refusal", async () => (await chat(k)).find((m) => m.text.startsWith("No reply: ")));
  expect(note.text).toContain("openai-sub's models couldn't be listed: ");
});

test.concurrent("a model hidden in Settings is offered no more to pick, one listed later is, and a chat on it goes on", async () => {
  const { k, own } = await on("claude-api", "sonnet-7.1");
  const save = async (set: Record<string, string>) => {
    const { version } = (await k.api("GET", "/api/settings")).json as { version: string };
    return await k.api("POST", "/api/settings", { version, set, keys: {} });
  };
  expect((await save({ hidden_models: "sonnet-7.1,haiku-7.1" })).status).toBe(200);

  expect(await ran(k, "hidden")).toBe("claude-sonnet-7-1");
  expect(await pick(k, "claude-api", "haiku-7.1")).toBe("No model haiku-7.1 on claude-api; one of: latest-opus, opus-7.1, sonnet-7.");
  expect(await save({ default_model: "claude-api:haiku-7.1:low:slow" })).toMatchObject({ status: 400, json: { key: "default_model", error: "No model haiku-7.1 on claude-api; one of: latest-opus, opus-7.1, sonnet-7." } });
  await fake.list("claude-api", own, ["claude-opus-7-2", "claude-haiku-7-1"]);
  await lists(k, "POST");
  expect(await pick(k, "claude-api", "opus-7.2")).toBeUndefined();
});
