import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { built, commit, example, kept, needing, pids, placed } from "../addons.ts";
import type { AddonRow } from "../../protocol/addon.ts";
import { down, fake, git, kill, Monland, procs, said, tag, until } from "../rig.ts";

afterAll(down);

async function installed(id: string): Promise<Monland> {
  const k = await Monland.up();
  const res = await k.api("POST", "/api/addons", { url: example(id) });
  expect(res).toMatchObject({ status: 200, json: { id, on: true } });
  await until("its process up", () => pids(k.dir, id).length === 1);
  return k;
}

async function rows(k: Monland): Promise<AddonRow[]> {
  return ((await k.api("GET", "/api/addons")).json as { addons: AddonRow[] }).addons;
}

function gone(pid: number): boolean {
  return !procs().some((p) => p.pid === pid);
}

test.concurrent("an addon killed in the middle of a mon's turn fails that call alone: the same turn calls it again once it is back, and ends with its reply", async () => {
  const k = await installed("cut");
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["cut__slow", {}]] });
  await fake.next("The addon cut stopped during this call", { what: "tool", calls: [["cut__echo", { text: t }]] });
  await fake.next("echo | " + t, { what: "reply", text: t + " done" });
  await k.tell(t + ": go");
  await until("the call at work", () => kept(k.dir, "cut", "helper") !== "");
  kill(pids(k.dir, "cut")[0]);

  await until("the turn's reply", async () => await said(k, t + " done") === 1);
  expect(pids(k.dir, "cut")).toHaveLength(2);
});

test.concurrent("a server killed outright and started again ends what its addon left running and has its tool back, with its settings, after an update cut short too", async () => {
  const k = await installed("left");
  const t = tag();
  await k.api("POST", "/api/addons/left/settings", { set: { greeting: "hey", token: "tok-1" } });
  await fake.next(t + ": go", { what: "tool", calls: [["left__slow", {}]] });
  await k.tell(t + ": go");
  const helper = Number(await until("the call at work", () => kept(k.dir, "left", "helper") || null));
  await k.kill();
  expect(gone(helper)).toBe(false);
  const dir = path.join(k.dir, "addons");
  fs.renameSync(path.join(dir, "left", "code"), path.join(dir, ".old-left"));
  fs.mkdirSync(path.join(dir, ".new-half", "code"), { recursive: true });
  await k.start();

  await until("the helper gone", () => gone(helper));
  await fake.next(t + ": again", { what: "tool", calls: [["left__echo", { text: t }]] });
  await k.tell(t + ": again");
  await until("the tool's answer", async () => (await fake.seen("hey | " + t)).length === 1);
  expect((await fake.seen("hey | " + t))[0].latest).toContain("token of 5");
  expect(fs.readdirSync(dir).filter((name) => /left|^\./.test(name))).toEqual(["left"]);
});

test.concurrent("an addon whose vault can't be read is told its new secret isn't kept, and one it forgets in the same breath goes", async () => {
  const k = await installed("signed");
  const says = async (line: string) => {
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [["signed__say", { line }]] });
    await k.tell(t + ": go");
  };
  const state = () => fs.readFileSync(path.join(k.dir, "addons", "signed", "state.json"), "utf8");
  await says(JSON.stringify({ $: "save", id: "r", name: "old", value: "a", guarded: false }));
  await until("the secret kept", () => state().includes('"old"'));
  await k.kill();
  fs.writeFileSync(path.join(k.dir, "vault.json"), "{");
  await k.start();

  await until("its process up", () => pids(k.dir, "signed").length === 2);
  await says([{ $: "save", id: "r", name: "new", value: "b", guarded: false }, { $: "forget", id: "f", name: "old" }].map((m) => JSON.stringify(m)).join("\n"));
  await until("the old one gone", () => state().includes('"saved": {}'));
  await until("the save refused", async () => (await fake.seen("vault.json can't be read")).length > 0);
});

test.concurrent("an addon that comes with the built program is there and on from its first start, takes the code of a newer program and keeps its settings, and is off with nothing kept once its data is deleted", async () => {
  const [k, dir, t] = [await Monland.up(), example("ours", (m) => (m.name = "First")), tag()];
  const row = async () => (await rows(k)).find((x) => x.id === "ours");
  await k.kill();
  k.built = built(dir);
  await k.start();
  await until("its process up", () => pids(k.dir, "ours").length === 1);
  expect(await row()).toMatchObject({ name: "First", shipped: true, on: true });
  expect(await k.api("POST", "/api/addons/ours", { do: "update" })).toMatchObject({ status: 400, json: { error: "ours comes with Monland, and is updated with it." } });
  await k.api("POST", "/api/addons/ours/settings", { set: { greeting: "hey", token: "tok-1" } });

  await k.kill();
  commit(dir, (m) => (m.name = "Second"));
  k.built = built(dir);
  await k.start();
  await until("its process up again", () => pids(k.dir, "ours").length === 2);
  expect(await row()).toMatchObject({ name: "Second" });
  await fake.next(t + ": go", { what: "tool", calls: [["ours__echo", { text: t }]] });
  await k.tell(t + ": go");
  await until("the tool's answer", async () => (await fake.seen("hey | " + t)).length === 1);

  await k.api("POST", "/api/addons/ours", { do: "remove" });
  for (const again of [false, true]) {
    if (again) {
      await k.kill();
      await k.start();
    }
    expect(await row()).toMatchObject({ shipped: true, on: false, process: null });
    expect(fs.readdirSync(path.join(k.dir, "addons", "ours", "data"))).toEqual([]);
    expect(fs.readFileSync(path.join(k.dir, "addons", "ours", "state.json"), "utf8")).not.toContain("hey");
  }
}, 60000);

test.concurrent("an addon that comes with the built program and was turned off before its first start is there but off: no process, no tools for a mon, until it is turned on", async () => {
  const [k, t] = [await Monland.up(), tag()];
  await k.kill();
  const dir = path.join(k.dir, "addons", "quiet");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "state.json"), '{"on":false}');
  k.built = built(example("quiet"));
  await k.start();

  expect((await rows(k)).find((x) => x.id === "quiet")).toMatchObject({ name: "Example", shipped: true, on: false, broken: null, process: null });
  expect(fs.existsSync(path.join(dir, "code", "main.ts"))).toBe(true);
  await fake.next(t + ": off", { what: "tool", calls: [["quiet__echo", { text: t }]] });
  await k.tell(t + ": off");
  await until("no such tool", async () => (await fake.seen("quiet__echo")).some((c) => /no such tool|not found|No tool/i.test(c.latest)));
  expect(pids(k.dir, "quiet")).toEqual([]);

  await k.api("POST", "/api/addons/quiet", { do: "on" });
  await fake.next(t + ": on", { what: "tool", calls: [["quiet__echo", { text: t }]] });
  await k.tell(t + ": on");
  await until("the tool's answer", async () => (await fake.seen("echo | " + t)).length === 1);
}, 60000);

test.concurrent("the built program builds and serves the part in the app of an addon that comes with it, there from the first answer after a start", async () => {
  const [k, t] = [await Monland.up(), tag()];
  await k.kill();
  k.built = built(placed("drawn", "export const Menu = () => <b className=\"text-destructive\">" + t + "</b>;\n", ["menu"]));
  await k.start();
  const src = (await k.state()).pieces[0]?.src;
  const res = await fetch(k.url + src, { headers: { cookie: k.cookie } });
  expect(res.status).toBe(200);
  const code = await res.text();
  expect([t, "globalThis.$monland([\"react/jsx-runtime\"], \"drawn\")", " .text-destructive {"].filter((part) => !code.includes(part))).toEqual([]);
}, 60000);

test.concurrent("a server starts with the pieces it can build within a second, and without waiting for one that takes longer", async () => {
  const k = await Monland.up();
  const held = path.join(k.home, "held");
  const slow = placed("slow", "import { slow } from './slow.ts' with { type: 'macro' };\nconst n = slow();\nexport const Menu = () => <p>{n}</p>;\n", ["menu"]);
  fs.writeFileSync(path.join(slow, "slow.ts"), "export async function slow() { while (await Bun.file(" + JSON.stringify(held) + ").exists()) { await Bun.sleep(50); } return 1; }\n");
  commit(slow, () => {});
  for (const url of [placed("quick", "export const Menu = () => <p>Quick</p>;\n", ["menu"]), slow]) {
    expect(await k.api("POST", "/api/addons", { url })).toMatchObject({ status: 200 });
  }
  const pieces = async () => (await k.state()).pieces.map((piece): string => piece.addon).filter((id) => id === "quick" || id === "slow");
  await k.kill();
  await k.start();
  expect(await pieces()).toEqual(["quick", "slow"]);
  fs.writeFileSync(held, "");
  await k.kill();
  await k.start();
  expect(await pieces()).toEqual(["quick"]);
  fs.rmSync(held);
  await until("the slow one", async () => (await pieces()).includes("slow"));
}, 60000);

test.concurrent("a piece that can't be built is tried once as the server starts, not again as its addon's process keeps ending, and once more when the addon is turned off and on", async () => {
  const k = await Monland.up();
  const needs = path.join(k.home, "needs");
  fs.writeFileSync(needs, "herons");
  expect(await k.api("POST", "/api/addons", { url: needing("lake", needs) })).toMatchObject({ status: 200 });
  await k.kill();
  fs.rmSync(needs);
  fs.rmSync(needs + ".builds");
  await k.start();
  const failed = async () => (await rows(k)).find((x) => x.id === "lake")?.app?.failed;
  const builds = () => fs.readFileSync(needs + ".builds", "utf8").split("\n").length - 1;
  await until("the build failed", async () => typeof await failed() === "string");
  for (let ends = 0; ends < 3; ends++) {
    const all = await until("its process", () => { const now = pids(k.dir, "lake"); return !gone(now.at(-1) ?? 0) && now; });
    kill(all.at(-1) ?? 0);
    await until("its process again", () => pids(k.dir, "lake").length > all.length);
  }
  expect(builds()).toBe(1);

  fs.writeFileSync(needs, "herons");
  for (const to of ["off", "on"]) {
    await k.api("POST", "/api/addons/lake", { do: to });
  }
  await until("its piece", async () => (await k.state()).pieces.some((piece) => piece.addon === "lake"));
  expect([await failed(), builds()]).toEqual([null, 2]);
}, 60000);

test.concurrent("the user's own addon runs in place of one with its id that comes with the built program", async () => {
  const k = await installed("twice");
  await k.kill();
  k.built = built(example("twice", (m) => (m.name = "Shipped")));
  await k.start();

  await until("its process up", () => pids(k.dir, "twice").length === 2);
  expect((await rows(k)).find((x) => x.id === "twice")).toMatchObject({ name: "Example", shipped: false });
}, 60000);

test.concurrent("dev on a copy of an addon that comes with the built program runs in its place, over a restart too, until an update puts Monland's own back with the settings set meanwhile", async () => {
  const [k, dir, t] = [await Monland.up(), example("lent", (m) => (m.name = "Shipped")), tag()];
  await k.kill();
  k.built = built(dir);
  await k.start();
  const row = async () => (await rows(k)).find((x) => x.id === "lent");
  commit(dir, (m) => (m.name = "Mine"));
  await fake.next(t + ": go", { what: "tool", calls: [["addon", { action: "dev", folder: dir }]] });
  await k.tell(t + ": go");
  await until("the author's one up", async () => (await row())?.name === "Mine" && (await row())?.process?.state === "up");
  await k.api("POST", "/api/addons/lent/settings", { set: { greeting: "hey" } });
  await k.kill();
  await k.start();
  await until("the author's one up again", async () => (await row())?.process?.state === "up");
  expect(await row()).toMatchObject({ name: "Mine", shipped: true, dev: { from: dir, failed: null } });

  expect((await k.api("POST", "/api/addons/lent", { do: "update" })).status).toBe(200);
  await until("Monland's own up", async () => (await row())?.process?.state === "up");
  expect(await row()).toMatchObject({ name: "Shipped", shipped: true, dev: null });
  expect((await row())?.settings.find((s) => s.field.key === "greeting")).toMatchObject({ value: "hey" });
}, 60000);

test.concurrent("on the built program a mon makes an addon: new, dev, an edit seen live, a broken one with the last good version still answering, a restart meanwhile, a fix, check, and an install of the folder", async () => {
  const [k, id] = [await Monland.up(), "made-" + tag().replace(/[^a-z0-9]/g, "")];
  await k.kill();
  k.built = built();
  await k.start();
  const folder = path.join(k.home, id);
  // a mon's turn that makes one call, whose answer has text
  const uses = async (tool: string, input: object, text: string): Promise<string> => {
    const t = tag();
    await fake.next(t + ": go", { what: "tool", calls: [[tool, input]] });
    await k.tell(t + ": go");
    return await until(tool + " to answer " + text, async () => (await fake.last(text)).at(-1)?.text);
  };
  const greets = (who: string, text: string) => uses(id + "__greet", { who }, text);
  const save = (from: string, to: string) => fs.writeFileSync(path.join(folder, "main.ts"), fs.readFileSync(path.join(folder, "main.ts"), "utf8").replace(from, to));
  const row = async () => (await rows(k)).find((x) => x.id === id);

  await uses("addon", { action: "new", folder }, folder + " has a working addon");
  await uses("addon", { action: "dev", folder }, id + ": up, in dev from " + folder);
  await greets("Ana", "Hello, Ana!");
  save('+ "!"', '+ "?"');
  await until("the edit live", async () => (await row())?.process?.state === "up" && (await row())?.dev?.failed === null);
  await uses("addon", { action: "check", folder, tool: "greet", input: { who: "Bea" } }, "The tool answered: Hello, Bea?");
  save('+ "?"', '+ ?');
  await until("the broken edit tried", async () => (await row())?.dev?.failed?.startsWith("it doesn't build: "));
  await greets("Caio", "Hello, Caio?");

  await k.kill();
  await k.start();
  await greets("Davi", "Hello, Davi?");
  await until("the broken edit tried again", async () => (await row())?.dev?.failed?.startsWith("it doesn't build: "));
  save('+ ?', '+ "."');
  const check = await uses("addon", { action: "check", folder, tool: "greet", input: { who: "Eva" } }, "The tool answered: Hello, Eva.");
  const preview = /http:\S+\/preview\/([\w-]+)/.exec(check);
  expect((await fetch(preview?.[0] ?? "")).headers.get("content-type")).toStartWith("text/html");
  expect(await (await fetch(k.url + "/api/previews/" + preview?.[1])).json()).toMatchObject({ addon: { id }, cards: [] });

  git(folder, "add", "-A");
  git(folder, "-c", "user.email=test@example.com", "-c", "user.name=test", "commit", "-qm", "first");
  await uses("addon", { action: "install", url: folder }, git(folder, "rev-parse", "HEAD").slice(0, 12) + " of " + folder);
  save('+ "."', '+ "..."');
  await greets("Fia", "Hello, Fia.");
  expect(await row()).toMatchObject({ dev: null, commit: git(folder, "rev-parse", "HEAD"), process: { state: "up" } });
}, 90000);

test.concurrent("the This PC addon of a version that came with it leaves no row, no error and no place in the app, and its folder stays for that version", async () => {
  const k = await Monland.up();
  await k.kill();
  const dir = path.join(k.dir, "addons", "this-pc");
  const manifest = { protocol: 1, id: "this-pc", name: "This PC", about: "How hot it is.", tools: [], settings: [], app: { experimental: true, file: "app.tsx", places: ["menu", "page"], calls: [] } };
  const files = { "state.json": JSON.stringify({ url: "monland", commit: "c1", on: true }), "code/addon.json": JSON.stringify(manifest), "code/app.tsx": "export const Menu = () => null;" };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  await k.start();
  expect((await rows(k)).map((x): string => x.id)).toEqual(["browser", "secrets", "todo"]);
  expect((await k.state()).pieces.map((x): string => x.addon)).toEqual(["todo"]);
  expect(Object.keys(files).map((name) => fs.readFileSync(path.join(dir, name), "utf8"))).toEqual(Object.values(files));
});
