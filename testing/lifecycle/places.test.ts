import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { commit, placed, sightings } from "../addons.ts";
import { chat, down, fake, gate, Monland, tag, until, waiting } from "../rig.ts";

afterAll(down);

const MONS = z.array(z.object({ id: z.string(), submons: z.array(z.object({ id: z.string(), name: z.string(), runs: z.boolean() })) }));

const sent = async (match: string) => JSON.stringify(await until("a request with " + match, async () => await fake.body(match)));
const birds = (text: string) => JSON.stringify("From the addon sightings:\nBirds seen: " + text + "\n\n").slice(1, -1);
const tools = async (match: string) => (await fake.seen(match))[0].tools.map((name) => name.replace("mcp__monland__", ""));

async function up(): Promise<Monland> {
  const k = await Monland.up();
  expect(await k.api("POST", "/api/addons", { url: sightings() })).toMatchObject({ status: 200 });
  return k;
}

async function turn(k: Monland, text: string): Promise<void> {
  const before = (await chat(k)).filter((m) => m.kind === "reply").length;
  await k.tell(text);
  await until("its turn on " + text, async () => (await chat(k)).filter((m) => m.kind === "reply").length > before);
}

test.concurrent("a mon is told its addon's text in each turn, the same words over a restart, and none of it once the addon is off", async () => {
  const k = await up();
  const t = tag();
  await fake.next(t + ": log", { what: "tool", calls: [["sightings__log", { bird: "heron " + t }]] });
  await turn(k, t + ": log");
  await turn(k, t + ": two");
  const two = await sent(t + ": two");
  expect(two).toContain(birds("1 heron " + t));
  expect(two.indexOf("From the addon sightings")).toBeGreaterThan(two.indexOf("Devices: the user's computers"));
  expect(await tools(t + ": two")).toContain("sightings__log");
  expect(await tools(t + ": two")).not.toContain("sightings__own");
  await k.kill();
  await k.start();
  await turn(k, t + ": three");
  expect(await sent(t + ": three")).toContain(birds("1 heron " + t));
  expect(await k.api("POST", "/api/addons/sightings/call", { mon: k.mon, name: "keep", input: { key: "1" }, pressed: true })).toMatchObject({ status: 200 });
  await until("the user's words", async () => (await chat(k)).some((m) => m.kind === "user" && m.text === "I kept the heron " + t + "."));
  expect(await sent("I kept the heron " + t)).toContain(birds("1 heron " + t + ", kept"));
  await k.api("POST", "/api/addons/sightings", { do: "off" });
  await turn(k, t + ": four");
  expect(await sent(t + ": four")).not.toContain("From the addon sightings");
});

test.concurrent("a bare submon has the addon's tool for it in place of the one it replaces, and is told what was put for it at each run; the addon hears of it as it starts, ends and is archived", async () => {
  const k = await up();
  const t = tag();
  await fake.next(t + ": count", { what: "tool", calls: [["sightings__own", { bird: "gull " + t }]] });
  await fake.next(t + ": wait", { what: "tool", calls: [["Bash", { command: gate(t), run_in_background: true }]] });
  const [s] = await k.submons({ task: t + ": count", name: "counter", parts: [] });
  await s.status("done");
  const offered = await tools(t + ": count");
  expect([offered.includes("sightings__own"), offered.includes("sightings__log"), offered.includes("ReportFindings")]).toEqual([true, false, false]);
  expect((await k.api("GET", "/api/submons/" + s.id)).json.puts).toContainEqual({ addon: "sightings", state: [{ id: 1, bird: "gull " + t, kept: false }] });

  expect((await s.say(t + ": wait", t + "-1")).status).toBe(200);
  expect(await sent(t + ": wait")).toContain(birds("1 gull " + t));
  await until("its command running", () => waiting(t));
  const heard = () => fs.readFileSync(path.join(k.dir, "addons", "sightings", "data", "mons"), "utf8").trim().split("\n").map((line) => {
    const its = MONS.parse(JSON.parse(line)).find((m) => m.id === k.mon)?.submons.find((x) => x.id === s.id);
    return its === undefined ? "gone" : its.name + (its.runs ? " runs" : " rests");
  });
  await until("its run heard", () => heard().at(-1) === "counter runs");
  s.open(t);
  await s.status("done");
  await until("its end heard", () => heard().at(-1) === "counter rests");
  await until("its archive", async () => (await k.api("POST", "/api/submons/" + s.id + "/archive", { force: true })).status === 200);
  await until("its archive heard", () => heard().at(-1) === "gone");
  await k.api("POST", "/api/addons/sightings", { do: "off" });
  await k.submons({ task: t + ": plain", name: "plain", parts: [] });
  await sent(t + ": plain");
  expect((await tools(t + ": plain")).includes("ReportFindings")).toBe(true);
});

test.concurrent("Monland starts with two addons on one address, as an update of it can bring: one keeps it, the other is off, and the chat says why", async () => {
  const k = await Monland.up();
  const claims = (id: string, address: string) => {
    const dir = placed(id, "export const Page = () => null;\n", ["page"]);
    commit(dir, (m) => (m.app = { ...m.app, address }));
    return dir;
  };
  for (const dir of [claims("one", "lake"), claims("two", "pond")]) {
    expect(await k.api("POST", "/api/addons", { url: dir })).toMatchObject({ status: 200 });
  }
  await k.kill();
  const file = path.join(k.dir, "addons", "two", "code", "addon.json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("\"pond\"", "\"lake\""));
  await k.start();
  const { addons } = (await k.api("GET", "/api/addons")).json as { addons: Array<{ id: string; on: boolean }> };
  expect(addons.filter((x) => ["one", "two"].includes(x.id)).map((x) => [x.id, x.on])).toEqual([["one", false], ["two", true]]);
  await until("why in the chat", async () => (await chat(k)).some((m) => m.text.includes("The addon one is off now: one claims the address /m/<mon>/lake, which is two's")));
});

test.concurrent("a mon that is deleted takes with it what was put for it and for its submons", async () => {
  const k = await up();
  const t = tag();
  const { mon } = z.object({ mon: z.object({ id: z.string() }) }).parse((await k.api("POST", "/api/mons", { name: "Second", about: "Two.", prompt: "You are Second." })).json);
  k.mon = mon.id;
  expect(await k.api("POST", "/api/addons/sightings/call", { mon: mon.id, name: "mine", input: { bird: "heron" } })).toMatchObject({ status: 200 });
  await fake.next(t + ": count", { what: "tool", calls: [["sightings__own", { bird: "gull" }]] });
  const [s] = await k.submons({ task: t + ": count", name: "counter" });
  await s.status("done");
  const whose = () => {
    const db = new Database(path.join(k.dir, "monland.db"), { readonly: true });
    try {
      return z.array(z.object({ whose: z.string() })).parse(db.query("select whose from puts where addon = 'sightings'").all()).map((x) => x.whose).sort();
    } finally {
      db.close();
    }
  };
  expect(whose()).toEqual([mon.id, s.id].sort());
  expect(await k.api("POST", "/api/mons/" + mon.id + "/archive", {})).toMatchObject({ status: 200 });
  await until("it deleted", async () => (await k.api("DELETE", "/api/mons/" + mon.id)).status === 200);
  expect(whose()).toEqual([]);
});
