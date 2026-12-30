import { DIR } from "../home.ts";
import { afterAll, beforeAll, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { Addons } from "../../core/addons/addons.ts";
import { Owner } from "../../core/auth/auth.ts";
import { Disk } from "../../core/disk/disk.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Team } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import type { Out } from "../../protocol/model.ts";
import { commit, example, kept, pids, sightings } from "../addons.ts";
import { mon_id } from "../ids.ts";
import { until } from "../rig.ts";

const TOOLS = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [Addons.TOOL]);
const LED = "0a1b2c3d" as SubmonId;
const SAID: string[] = [];
const SHOWN: unknown[][] = [];
const HOME = { uses: () => Promise.resolve(null), says: (mon: MonId, text: string) => Promise.resolve(mon === "deaf" ? "it is archived." : SAID.push(text) > 0 ? null : ""), file: () => null, leads: (_: MonId, submon: SubmonId) => submon === LED, put: () => void SHOWN.push(Addons.puts(mon_id("m")).map((x) => x.state)), whose: (id: string) => (id === "m" ? { mon: mon_id(id) } : id === LED ? { mon: mon_id("m"), submon: LED } : null), links: { owed: () => [], taken: () => {}, runs: () => [] } };

let COOKIE = "";

beforeAll(async () => {
  Team.open();
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  const res = await Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", body: new URLSearchParams({ code, to: "/" }) }), { logins: () => new Set(), tell: () => {}, end: () => {} });
  COOKIE = /^monland=[^;]+/.exec(res?.headers.get("set-cookie") ?? "")?.[0] ?? "";
  for (const id of ["m", "deaf"].map(mon_id)) {
    const mem = Memory.load(DIR + "/mons/" + id, () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
    TOOLS.mons.set(id, { mem, note: () => {}, report: () => {}, timed: () => {}, ran: () => {}, manages: () => true });
  }
  await Addons.boot(TOOLS, 8788, HOME);
});

afterAll(async () => {
  await Promise.all(fs.readdirSync(path.join(DIR, "addons")).map((id) => addon("off", { id })));
});

function run(name: string, args: Record<string, unknown>, mon = "m"): Promise<Out> {
  return Tools.call(TOOLS, mon_id(mon), { id: crypto.randomUUID(), name, args }, new AbortController().signal);
}

function addon(action: string, more: Record<string, unknown> = {}): Promise<Out> {
  return run("addon", { action, ...more });
}

async function ask(id: string, name: string, input: object, more: object = {}, headers: Record<string, string> = { cookie: COOKIE }): Promise<[number, unknown]> {
  const req = new Request("http://127.0.0.1:8788/api/addons/" + id + "/call", { method: "POST", headers, body: JSON.stringify({ mon: "m", name, input, ...more }) });
  const at = new URL(req.url).pathname;
  const res = await Addons.ROUTES.find((r) => r.path.test(at))?.run(req, at, TOOLS) ?? new Response(null, { status: 404 });
  const said = z.object({ text: z.string().optional(), error: z.string().optional() }).parse(await res.json());
  return [res.status, said.text ?? said.error];
}

async function line_answered(id: string, msg: object): Promise<unknown> {
  return JSON.parse((await run(id + "__say", { line: JSON.stringify({ id: "r", ...msg }) })).text);
}

const text = (whose: MonId | SubmonId) => Addons.block(whose).text;
const waits = (mon = "m") => Addons.waiting(mon_id(mon)).flatMap((w) => (w.$ === "put" ? [w] : []));

test("an address another addon that is on has is refused, at an install, an update, a save in development and as it is turned on, saying whose it is", async () => {
  const claims = (id: string) => example(id, (m) => (m.app = { experimental: true, file: "app.tsx", places: ["page"], address: "lake" }), { "app.tsx": "export const Page = () => null;\n" });
  const why = (id: string, of: string) => id + " claims the address /m/<mon>/lake, which is " + of + "'s: turn " + of + " off first, or give one of them another address.";
  const [one, two] = [claims("one"), claims("two")];
  expect((await addon("install", { url: one })).text).toContain("a page at /m/<mon>/lake");
  expect(await addon("install", { url: two })).toMatchObject({ fail: true, text: why("two", "one") });

  await addon("off", { id: "one" });
  expect(await addon("install", { url: two })).toMatchObject({ fail: false });
  expect(await addon("on", { id: "one" })).toMatchObject({ fail: true, text: why("one", "two") });
  commit(two, (m) => (m.app = { ...m.app, address: "pond" }));
  expect(await addon("update", { id: "two" })).toMatchObject({ fail: false });
  expect(await addon("on", { id: "one" })).toMatchObject({ fail: false });
  commit(two, (m) => (m.app = { ...m.app, address: "lake" }));
  expect(await addon("update", { id: "two" })).toMatchObject({ fail: true, text: why("two", "one") });
  expect(Addons.pieces().filter((p) => ["one", "two"].includes(p.addon)).map((p) => [p.addon, p.address])).toEqual([["one", "lake"], ["two", "pond"]] as never);
  expect(await addon("dev", { folder: two })).toMatchObject({ fail: true, text: why("two", "one") });
  commit(two, (m) => (m.app = { ...m.app, address: "pond" }));
  expect(await addon("dev", { folder: two })).toMatchObject({ fail: false });
  commit(two, (m) => (m.app = { ...m.app, address: "lake" }));
  expect((await addon("check", { folder: two })).text).toContain("(what is saved there now doesn't run, so the last version that did goes on: " + why("two", "one") + ")");
});

test("a call for the user's press runs only from the user's browser that marks the press, and what it says goes to the mon as the user's words", async () => {
  await addon("install", { url: sightings() });
  await run("sightings__log", { bird: "heron" });
  const no = "Only the user's own press runs keep: call it at once as they press a button, a link or a field, with nothing awaited before.";
  expect(await ask("sightings", "keep", { key: "1" })).toEqual([400, no]);
  expect(await ask("sightings", "keep", { key: "1", pressed: true })).toEqual([400, no]);
  expect((await ask("sightings", "keep", { key: "1" }, { pressed: true }, {}))[0]).toBe(403);
  expect((await ask("sightings", "keep", { key: "1" }, { pressed: true }, { authorization: "Bearer x" }))[0]).toBe(403);
  expect((await run("sightings__keep", { key: "1" })).fail).toBe(true);
  expect([SAID, waits().map((w) => w.key)]).toEqual([[], ["1"]]);

  expect(await ask("sightings", "keep", { key: "1" }, { pressed: true })).toEqual([200, "kept"]);
  expect([SAID, waits()]).toEqual([["I kept the heron."], []]);
  await run("sightings__log", { bird: "owl" }, "deaf");
  expect(await ask("sightings", "keep", { key: "1" }, { mon: "deaf", pressed: true })).toEqual([400, "It is kept, but the mon wasn't told: it is archived."]);
  await addon("remove", { id: "sightings" });
});

test("what an addon put stays as it was while its process is down and over a restart, is gone while the addon is off, and for good once it is removed", async () => {
  await addon("install", { url: sightings("kept") });
  setSystemTime(new Date("2026-05-04T10:00:00Z"));
  await run("kept__log", { bird: "heron" });
  setSystemTime();
  await ask("kept", "mine", { bird: "gull" }, { submon: LED });
  const all = () => [text(mon_id("m")), text(LED), Addons.puts(mon_id("m")), Addons.puts(LED), waits()];
  const before = all();
  expect(before).toEqual([
    "From the addon kept:\nBirds seen: 1 heron\n\n", "From the addon kept:\nBirds seen: 1 gull\n\n",
    [{ addon: "kept", state: [{ id: 1, bird: "heron", kept: false }] }], [{ addon: "kept", state: [{ id: 1, bird: "gull", kept: false }] }],
    [{ $: "put", addon: "kept", by: "Sightings", key: "1", text: "Keep the **heron**?", needs: "Waiting for your yes", about: "1 seen in all", name: "Sighting 1", open: "Look at it", options: ["Which heron?"], done: "keep", since: Date.parse("2026-05-04T10:00:00Z"), noted: true, stamp: expect.any(String) as string, to: "/m/m/sightings/1" }],
  ] as never);

  const starts = () => pids(DIR, "kept").length;
  const was = starts();
  expect((await ask("kept", "crash", {}))[0]).toBe(400);
  expect(all()).toEqual(before);
  await until("it is started again", () => starts() > was);
  expect(all()).toEqual(before);

  await addon("off", { id: "kept" });
  expect(all()).toEqual(["", "", [], [], []]);
  await addon("on", { id: "kept" });
  expect(all()).toEqual(before);
  await run("kept__log", { bird: "owl" });
  expect(waits().map((w) => [w.key, w.since < Date.parse("2026-05-04T10:00:01Z")])).toEqual([["1", true], ["2", false]]);
  Addons.drop(LED);
  expect(text(LED)).toBe("");
  await addon("remove", { id: "kept" });
  await addon("install", { url: sightings("kept") });
  expect(all()).toEqual(["", "", [], [], []]);
  await addon("remove", { id: "kept" });
});

test("an addon that adopts a table of an earlier Monland is given its rows once, those of a mon or submon that is gone left out, and one again only when it changed", async () => {
  const db = Disk.open();
  db.run("create table sightings (whose text primary key, birds text not null)");
  [["m", "heron owl"], [LED, "gull"], ["gone", "dodo"]].forEach(([whose, birds]) => db.query("insert into sightings values (?, ?)").run(whose, birds));
  const given = (n: number) => until(n + " starts", () => {
    const all = kept(DIR, "sightings", "adopted").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as unknown);
    return all.length === n && all;
  });
  const rows = (birds: string) => [{ mon: "m", submon: LED, row: { whose: LED, birds: "gull" } }, { mon: "m", row: { whose: "m", birds } }];
  await addon("install", { url: sightings() });
  expect(await given(1)).toEqual([rows("heron owl")]);
  await until("them put", () => waits().length === 2);
  expect([text(mon_id("m")), text(LED), waits().map((w) => w.key)]).toEqual(["From the addon sightings:\nBirds seen: 1 heron; 2 owl\n\n", "From the addon sightings:\nBirds seen: 1 gull\n\n", ["1", "2"]]);

  await addon("off", { id: "sightings" });
  await addon("on", { id: "sightings" });
  await given(2);
  db.run("update sightings set birds = 'heron' where whose = 'm'");
  await addon("off", { id: "sightings" });
  await addon("on", { id: "sightings" });
  expect(await given(3)).toEqual([rows("heron owl"), [], [rows("heron")[1]]]);
  expect(db.query("select whose from sightings order by whose").values()).toEqual([[LED], ["gone"], ["m"]]);
  await addon("remove", { id: "sightings" });
  db.run("drop table sightings");
});

test("Done runs only for the wait the page showed: not once its words or its note alone changed, or it is gone", async () => {
  await addon("install", { url: sightings("read") });
  const done = async (stamp: string) => await ask("read", "keep", { key: "1" }, { pressed: true, stamp });
  const no = [400, "This changed as you pressed Done, so nothing was done: read it again."];
  await run("read__log", { bird: "heron" });
  const [{ stamp: heron }] = waits();
  await ask("read", "rename", { key: "1", bird: "owl" });
  const said = SAID.length;
  expect(await done(heron)).toEqual(no as never);
  expect([SAID.length, waits().length]).toEqual([said, 1]);
  const [{ stamp: owl }] = waits();
  expect(await done(owl)).toEqual([200, "kept"]);
  expect(await done(owl)).toEqual(no as never);
  await addon("remove", { id: "read" });

  await addon("install", { url: example("noted") });
  const stamped = async (note: string) => {
    await line_answered("noted", { $: "put", mon: "m", waits: [{ key: "a", text: "Order it?", note }] });
    return waits()[0].stamp;
  };
  const cheap = await stamped("It costs 5 euros.");
  expect(await stamped("It costs 5 euros.")).toBe(cheap);
  expect(await stamped("It costs 5000 euros.")).not.toBe(cheap);
  await addon("remove", { id: "noted" });
});

test("a put is refused, with why, when it can't be shown: for a submon that isn't the mon's, a wait of a submon's, one whose call or page isn't there, or too much", async () => {
  await addon("install", { url: example("raw") });
  const put = (more: object) => line_answered("raw", { $: "put", mon: "m", ...more });
  const wait = { key: "a", text: "Look" };
  expect(await put({ submon: "ffffffff", text: "x" })).toMatchObject({ ok: false, why: "The mon m has no submon ffffffff." });
  expect(await put({ submon: LED, waits: [wait] })).toMatchObject({ ok: false, why: "What waits on the user, or is worked on, is a mon's, not a submon's." });
  expect(await put({ waits: [{ ...wait, done: "keep" }] })).toMatchObject({ ok: false, why: "Its addon.json has no app call keep." });
  expect(await put({ waits: [{ ...wait, path: "/1" }] })).toMatchObject({ ok: false, why: "A wait or a work has a path, but the addon has no page." });
  for (const much of ["x".repeat(320 * 1024), "€".repeat(120 * 1024)]) {
    expect(await put({ state: much })).toMatchObject({ ok: false, why: "A state is 320 KB at most." });
  }
  expect(await put({ waits: [wait], text: "Words", state: 1 })).toMatchObject({ ok: true });
  expect(await put({ state: null })).toMatchObject({ ok: true });
  expect([text(mon_id("m")), waits().map((w) => w.key), Addons.puts(mon_id("m"))]).toEqual(["From the addon raw:\nWords\n\n", ["a"], []]);
});

test("what an addon puts as it is told it is removed goes with it, so another of its id starts with nothing", async () => {
  const main = fs.readFileSync(path.join(import.meta.dir, "../addon/main.ts"), "utf8").replace('fs.writeFileSync("stopped", msg.why);', 'send({ $: "put", id: "z", mon: "m" as MonId, state: 1, text: "Old", waits: [{ key: "a", text: "Old" }] });\n      fs.writeFileSync("stopped", msg.why);');
  const its = () => [text(mon_id("m")).includes("From the addon leaver"), waits().filter((w) => w.addon === "leaver"), Addons.puts(mon_id("m")).filter((x) => String(x.addon) === "leaver")];
  await addon("install", { url: example("leaver", () => {}, { "main.ts": main }) });
  await addon("off", { id: "leaver" });
  await addon("on", { id: "leaver" });
  expect(its()).toMatchObject([true, [{ key: "a" }], [{ state: 1 }]]);
  await addon("remove", { id: "leaver" });
  await addon("install", { url: example("leaver") });
  expect(its()).toEqual([false, [], []]);
  await addon("remove", { id: "leaver" });
});

test("puts one after another are shown at once, then together, the last one too", async () => {
  await addon("install", { url: example("fast") });
  const before = SHOWN.length;
  for (let n = 0; n < 30; n++) {
    await line_answered("fast", { $: "put", mon: "m", state: n });
  }
  await until("the last shown", () => SHOWN.at(-1)?.includes(29));
  expect(SHOWN.length - before).toBeLessThan(30);
  await addon("remove", { id: "fast" });
});

test("the guide's example of putting runs as it is, beside its examples of an app: what is logged waits, is told to the mon and shown, and Done keeps it", async () => {
  const guide = async (topic: string, lang: string) => [...(await addon("guide", { topic })).text.matchAll(new RegExp("```" + lang + "\\n([\\s\\S]*?)```", "g"))].map((x) => x[1]);
  const [counts, draws] = await guide("app", "tsx");
  const counted = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), "herons");
  await addon("new", { folder: counted, app: true });
  fs.writeFileSync(path.join(counted, "app.tsx"), counts);
  expect((await addon("dev", { folder: counted })).text).toStartWith("herons: up");
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), "birds");
  await addon("new", { folder, app: true });
  fs.writeFileSync(path.join(folder, "main.ts"), (await guide("put", "ts"))[0]);
  fs.writeFileSync(path.join(folder, "app.tsx"), draws);
  const input = { type: "object" };
  const app = { experimental: true, file: "app.tsx", places: ["page", "head", "card"], address: "birds", calls: [{ name: "keep", info: "K.", input, press: true }] };
  fs.writeFileSync(path.join(folder, "addon.json"), JSON.stringify({ protocol: 1, id: "birds", name: "Birds", about: "Logs birds.", main: "main.ts", tools: [{ name: "log", info: "L.", input }], app }));
  expect((await addon("dev", { folder })).text).toStartWith("birds: up");

  expect((await run("birds__log", { name: "heron" })).text).toContain("[heron](/m/m/birds/1)");
  const [wait] = waits().filter((w) => w.addon === "birds");
  expect(wait).toMatchObject({ text: "Keep the heron?", to: "/m/m/birds/1", done: "keep" });
  expect(await ask("birds", "keep", { key: "77" }, { pressed: true })).toEqual([400, "No bird 77 waits to be kept."]);
  expect(await ask("birds", "keep", { key: wait.key }, { pressed: true })).toEqual([200, "Kept."]);
  expect([SAID.at(-1), waits().filter((w) => w.addon === "birds")]).toEqual(["I kept the heron.", []]);
  expect(text(mon_id("m"))).toContain("From the addon birds:\nBirds logged: heron\n\n");
  expect((await run("birds__log", { name: "owl" })).text).toContain("/birds/2)");
  Addons.mons([]);
  await until("the mon gone forgotten", async () => (await run("birds__log", { name: "gull" })).text.includes("/birds/1)"));
});
