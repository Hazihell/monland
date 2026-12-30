import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { AddonRow } from "../../protocol/addon.ts";
import { asks_at_starts, commit, kept, pids } from "../addons.ts";
import { addon_id } from "../ids.ts";
import { down, fake, gate, kill, last_before_links, Monland, repo, ROOT, script_call, tag, token, until, waiting } from "../rig.ts";

afterAll(down);

type Json = Record<string, unknown>;

const ASKED = z.object({ starts: z.array(z.object({ name: z.string(), given: z.record(z.string(), z.unknown()).optional(), again: z.boolean() })) });
const RUN = z.object({ key: z.string(), run: z.number(), status: z.string(), at: z.number() });
const PAGE = z.object({ status: z.string(), archived: z.boolean(), links: z.array(z.object({ addon: z.string(), key: z.string(), label: z.string(), mark: z.string().optional() })), runs: z.array(z.object({ status: z.string() })) });
const TOOL = z.object({ parameters: z.object({ properties: z.object({ tasks: z.object({ items: z.object({ required: z.array(z.string()), properties: z.record(z.string(), z.unknown()) }) }) }) }) });

const ALPS = { key: "alps", label: "The lake alps", mark: "~alps" };

// with no other addon that asks at a start
async function plain(): Promise<Monland> {
  const k = await Monland.up();
  await k.api("POST", "/api/addons/todo", { do: "off" });
  return k;
}

async function asking(id = "boats", required = true): Promise<Monland> {
  const k = await plain();
  expect(await k.api("POST", "/api/addons", { url: asks_at_starts(id, required) })).toMatchObject({ status: 200 });
  await up(k, id);
  return k;
}

async function up(k: Monland, id = "boats"): Promise<void> {
  await until(id + " up", async () => ((await k.api("GET", "/api/addons")).json as { addons: AddonRow[] }).addons.find((a) => a.id === id)?.process?.state === "up");
}

function lines<T>(k: Monland, file: string, of: z.ZodType<T>, id = "boats"): T[] {
  return kept(k.dir, id, file).split("\n").filter(Boolean).map((line) => of.parse(JSON.parse(line)));
}

const asked = (k: Monland, id = "boats") => lines(k, "links", ASKED, id).flatMap((x) => x.starts.map(({ name, given, again }) => ({ name, given, again })));
const said = ({ key, run, status }: z.infer<typeof RUN>) => [key, run, status].join(" ");
const runs = (k: Monland) => lines(k, "runs", RUN).map(said);

function how(k: Monland, does: string | null): void {
  const file = path.join(k.dir, "addons", "boats", "data", "how");
  does === null ? fs.rmSync(file) : fs.writeFileSync(file, does);
}

async function refused(k: Monland, tasks: Json[], says: string): Promise<void> {
  const t = tag();
  await fake.next(t, { what: "tool", calls: [["submon", { action: "start", tasks: tasks.map((task) => ({ model: "haiku-7.1", ...task })) }]] });
  await k.tell(t);
  await until("the refusal", async () => (await fake.seen(says)).length === 1);
}

async function scripted(k: Monland): Promise<(tasks: Json[]) => Promise<{ text: string; ids: string[]; ms: number }>> {
  const { secret } = await token(k, "s");
  return async (tasks) => {
    const from = Date.now();
    const { json } = await script_call(k, secret, "POST", "/api/script/submon", { action: "start", tasks: tasks.map((task) => ({ model: "haiku-7.1", ...task })) });
    return { text: String(json.text ?? json.error), ids: ((json.started ?? []) as Json[]).map((s) => String(s.id)), ms: Date.now() - from };
  };
}

async function page(k: Monland, id: string): Promise<z.infer<typeof PAGE>> {
  return PAGE.parse((await k.api("GET", "/api/submons/" + id)).json);
}

async function missed(k: Monland, from: number): Promise<Array<z.infer<typeof RUN>>> {
  const t = tag();
  await fake.next(t, { what: "tool", calls: [["boats__say", { line: JSON.stringify({ $: "runs", id: "r" + t, since: from }) }]] });
  await k.tell(t);
  const all = await until("the answer", async () => (await fake.last("r" + t)).at(-1)?.text.match(/\{.*\}/s)?.[0]);
  return z.object({ runs: z.array(RUN) }).parse(JSON.parse(all)).runs;
}

const link_of = async (k: Monland, id: string) => (await page(k, id)).links;

test.concurrent("an addon's field is in the submon tool under its id, required when it says so, and once the addon is off the tool is byte for byte what it was before", async () => {
  const k = await plain();
  const tools = async (): Promise<string> => {
    const t = tag();
    await k.tell(t);
    const body = await until("the request", async () => await fake.body(t)) as { tools: Array<{ name: string }> };
    return JSON.stringify(body.tools.find((x) => x.name === "submon"));
  };
  const before = await until("each vendor's models listed", async () => {
    const all = await tools();
    return all.includes("latest-opus") && all.includes("gpt-9-vega") && all;
  });
  await k.api("POST", "/api/addons", { url: asks_at_starts("boats") });
  const on = await tools();
  await k.api("POST", "/api/addons/boats", { do: "off" });
  expect(await tools()).toBe(before);

  const task = TOOL.parse(JSON.parse(on)).parameters.properties.tasks.items;
  expect(task.required).toEqual(["task", "boats"]);
  expect(task.properties.boats).toMatchObject({ description: "The lake it sails on.", type: "object", properties: { lake: { type: "string" } }, required: ["lake"] });
  expect(before).not.toContain("boats");
});

test.concurrent("one refusal starts none of a call's submons and gives the mon the addon's words; what it takes has its link, its text from the first run on, and the link stays when it is archived, after a restart too", async () => {
  const k = await asking();
  const t = tag();
  await refused(k, [{ task: t + ": a", name: "a", boats: { lake: "alps" } }, { task: t + ": b", name: "b" + t, boats: { lake: "dry" } }], "Nothing started: b" + t + " needs a lake with water.");
  await refused(k, [{ task: t + ": c", name: "c" + t }], "Nothing started: c" + t + " needs a lake with water.");
  expect(await k.listed()).toEqual([]);
  expect(fs.existsSync(path.join(k.dir, "scratch", k.mon, "submons"))).toBe(false);

  const [s] = await k.submons({ task: t + ": sail", name: "sail", boats: { lake: "alps" } });
  await s.status("done");
  expect(JSON.stringify(await fake.body(t + ": sail"))).toContain("You sail on alps.");
  expect(lines(k, "links", z.unknown()).at(-1)).toMatchObject({ mon: k.mon, by: null, starts: [{ submon: s.id, name: "sail", given: { lake: "alps" }, again: false }] });
  await until("its end told", () => runs(k).length === 2);
  expect(runs(k)).toEqual(["alps 1 running", "alps 1 done"]);
  expect(asked(k)).toHaveLength(4);

  await until("it archived", async () => (await k.api("POST", "/api/submons/" + s.id + "/archive", { force: true })).status === 200);
  await k.crash();
  await k.start();
  expect(await page(k, s.id)).toMatchObject({ archived: true, links: [{ addon: addon_id("boats"), ...ALPS }] });
});

for (const does of ["silent", "crash", "garbage", "null", "down"]) {
  test.concurrent("an addon that can't say (" + does + ") doesn't stop a start, which waits 5 s at most, and is handed it once it can, with the runs it had", async () => {
    const k = await asking();
    const begin = await scripted(k);
    const t = tag();
    how(k, does);
    const broken = path.join(k.dir, "addons", "boats", "data", "broken");
    if (does === "down") {
      fs.writeFileSync(broken, "");
      kill(pids(k.dir, "boats")[0]);
      await until("it down", async () => ((await k.api("GET", "/api/addons")).json as { addons: AddonRow[] }).addons.find((a) => a.id === "boats")?.process?.state === "down");
    }
    const { text, ids: [id], ms } = await begin([{ task: t + ": sail", name: "sail", boats: { lake: "alps" } }]);
    expect(text).toStartWith("Started sail (");
    expect(ms).toBeLessThan(does === "silent" ? 9000 : 4900);
    expect(ms).toBeGreaterThan(does === "silent" ? 4900 : 0);
    expect(await link_of(k, id)).toEqual([]);
    await until("it done", async () => (await page(k, id)).status === "done");

    how(k, null);
    fs.rmSync(broken, { force: true });
    await until("its link", async () => (await link_of(k, id)).length === 1, 60000);
    expect(await link_of(k, id)).toMatchObject([{ addon: addon_id("boats"), ...ALPS }]);
    expect(asked(k).at(-1)).toEqual({ name: "sail", given: { lake: "alps" }, again: true });
    await until("its runs told", () => runs(k).length === 2);
    expect(runs(k)).toEqual(["alps 1 running", "alps 1 done"]);
  }, 90000);
}

test.concurrent("two addons that say nothing hold up a start no longer than one", async () => {
  const k = await asking("boats");
  await k.api("POST", "/api/addons", { url: asks_at_starts("ships") });
  await up(k, "ships");
  for (const id of ["boats", "ships"]) {
    fs.writeFileSync(path.join(k.dir, "addons", id, "data", "how"), "silent");
  }
  const begin = await scripted(k);
  const { text, ms } = await begin([{ task: tag(), name: "sail", boats: { lake: "alps" }, ships: { lake: "alps" } }]);
  expect(text).toStartWith("Started sail (");
  expect(ms).toBeLessThan(9000);
});

test.concurrent("a name is taken from the moment its start is asked about", async () => {
  const k = await asking();
  const begin = await scripted(k);
  how(k, "silent");
  const first = begin([{ task: tag(), name: "sail", boats: { lake: "alps" } }]);
  await until("it asked", () => asked(k).length === 1);
  expect((await begin([{ task: tag(), name: "sail", boats: { lake: "alps" } }])).text).toContain("you have a submon sail already");
  expect((await first).text).toStartWith("Started sail (");
  expect((await k.listed()).map((s) => s.name)).toEqual(["sail"]);
});

test.concurrent("a branch is taken from the moment a start on it is asked about: a second call for it starts none of its submons", async () => {
  const k = await asking();
  const begin = await scripted(k);
  const on = { repo: repo(), branch: "lake", boats: { lake: "alps" } };
  how(k, "silent");
  const first = begin([{ task: tag(), name: "sail", ...on }]);
  await until("it asked", () => asked(k).length === 1);
  expect((await begin([{ task: tag(), name: "row", ...on }, { task: tag(), name: "swim", boats: { lake: "alps" } }])).text).toContain("a submon that is just starting works on branch lake in this repo: pick another name. Nothing started.");
  expect((await first).text).toStartWith("Started sail (");
  expect((await k.listed()).map((s) => s.name)).toEqual(["sail"]);
});

test.concurrent("a server killed while an addon is asked starts nothing; one killed before a start was handed over hands it over once it is back", async () => {
  const k = await asking();
  const begin = await scripted(k);
  const t = tag();
  how(k, "silent");
  void begin([{ task: t + ": cut", name: "cut", boats: { lake: "alps" } }]).catch(() => {});
  await until("it asked", () => asked(k).length === 1);
  await k.crash();
  await k.start();
  expect(await k.listed()).toEqual([]);

  const { ids: [id] } = await begin([{ task: t + ": sail", name: "sail", boats: { lake: "alps" } }]);
  await k.crash();
  how(k, null);
  await k.start();
  await until("its link", async () => (await link_of(k, id)).length === 1);
  expect(asked(k).filter((x) => x.name === "sail").at(-1)).toEqual({ name: "sail", given: { lake: "alps" }, again: true });
}, 60000);

test.concurrent("an addon off while a submon with a link of its runs, goes on by a message and ends is told none of it, and gets it all when it asks, those archived too", async () => {
  const k = await asking();
  const t = tag();
  await fake.next(t + ": sail", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [s] = await k.submons({ task: t + ": sail", name: "sail", boats: { lake: "alps" } });
  await until("the command running", () => waiting(t));
  await until("its start told", () => runs(k).length === 1);
  await k.api("POST", "/api/addons/boats", { do: "off" });
  s.open(t);
  await s.status("done");
  expect((await s.say(t + ": on", "r1")).status).toBe(200);
  await until("its second run over", async () => (await page(k, s.id)).runs.filter((r) => r.status === "done").length === 2);
  await until("it archived", async () => (await k.api("POST", "/api/submons/" + s.id + "/archive", { force: true })).status === 200);
  await k.api("POST", "/api/addons/boats", { do: "on" });
  await up(k);
  expect(runs(k)).toEqual(["alps 1 running"]);
  expect((await missed(k, 0)).map(said)).toEqual(["alps 1 running", "alps 1 done", "alps 2 running", "alps 2 done"]);
}, 60000);

test.concurrent("a script may leave the field out: its submon starts, with no link and the addon not asked", async () => {
  const k = await asking();
  const begin = await scripted(k);
  const { text, ids: [id] } = await begin([{ task: tag(), name: "sail" }]);
  expect(text).toStartWith("Started sail (");
  expect([await link_of(k, id), asked(k)]).toEqual([[], []]);
});

test.concurrent("the version before runs on a database with links, and what it starts and the links are there for this version again", async () => {
  const k = await asking();
  const [s] = await k.submons({ task: tag(), name: "sail", boats: { lake: "alps" } });
  await s.status("done");
  await k.api("POST", "/api/addons/boats", { do: "off" });
  await k.kill();
  k.root = last_before_links();
  await k.start();
  const [old] = await k.submons({ task: tag(), name: "row" });
  await old.status("done");
  expect((await k.listed()).map((x) => x.name).sort()).toEqual(["row", "sail"]);
  await k.kill();
  k.root = ROOT;
  await k.start();
  expect([await link_of(k, s.id), await link_of(k, old.id)]).toEqual([[{ addon: addon_id("boats"), ...ALPS }], []]);
}, 60000);

test.concurrent("a run stopped and resumed is told as running again, later than its stop, and an addon off meanwhile gets that when it asks from the stop on", async () => {
  const k = await asking();
  const t = tag();
  await fake.next(t + ": sail", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [s] = await k.submons({ task: t + ": sail", name: "sail", boats: { lake: "alps" } });
  await until("the command running", () => waiting(t));
  await k.api("POST", "/api/submons/" + s.id + "/stop", {});
  await until("its stop told", () => runs(k).length === 2);
  const stop = lines(k, "runs", RUN)[1].at;
  await k.api("POST", "/api/addons/boats", { do: "off" });
  await until("it resumed", async () => (await k.api("POST", "/api/submons/" + s.id + "/resume", {})).status === 200);
  await s.status("done");
  await k.api("POST", "/api/addons/boats", { do: "on" });
  await up(k);
  const again = await missed(k, stop + 1);
  expect(again.map(said)).toEqual(["alps 1 running", "alps 1 done"]);
  expect(again[0].at).toBeGreaterThan(stop);
}, 60000);

test.concurrent("two addons whose fields name a part of theirs alike are both asked, and a mon still answers", async () => {
  const k = await plain();
  for (const id of ["boats", "ships"]) {
    const url = asks_at_starts(id);
    commit(url, (m) => (m.starts = { info: "The lake.", input: { type: "object", properties: { lake: { id: "lake", type: "string" } }, required: ["lake"] } }));
    expect(await k.api("POST", "/api/addons", { url })).toMatchObject({ status: 200 });
    await up(k, id);
  }
  const [s] = await k.submons({ task: tag(), name: "sail", boats: { lake: "alps" }, ships: { lake: "coast" } });
  await s.status("done");
  expect((await link_of(k, s.id)).map((x) => x.key).sort()).toEqual(["alps", "coast"]);
});
