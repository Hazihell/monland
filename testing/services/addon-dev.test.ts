import { DIR } from "../home.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Extensions } from "../../core/extensions/extensions.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Team } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import type { Out } from "../../protocol/model.ts";
import { mon_id } from "../ids.ts";
import { git, procs, ROOT, until } from "../rig.ts";

const TOOLS = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, taken: () => false }, [Extensions.TOOL]);
const M = mon_id("m");
const ENDED: string[] = [];

// says who it is, counts its starts in its data, and has one setting
const MAIN = (word: string) => `import { appendFileSync, readFileSync } from "node:fs";
import { read, save, saved, settings, start } from "./monland.ts";
appendFileSync("starts", process.pid + "\\n");
start({ tools: { greet: async ({ who }: { who: string }, call) => {
  if (who === "keep") await save("key", "of-" + settings.greeting, false);
  const key = saved.includes("key") ? await read(call, "key", "") : "no key";
  return ["${word}", settings.greeting, who, key, readFileSync("starts", "utf8").trim().split("\\n").length].join(" | ");
} } });
`;

beforeAll(async () => {
  Team.open();
  const mem = Memory.load(DIR + "/mons/m", () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
  TOOLS.mons.set(M, { mem, note: () => {}, report: () => {}, timed: () => {}, ran: () => {}, manages: () => true });
  await Extensions.boot(TOOLS, 8788);
});

afterAll(async () => {
  await Promise.all(ENDED.map((id) => extension("off", { id })));
});

function call(name: string, input: Record<string, unknown>): Promise<Out> {
  return Tools.call(TOOLS, M, { id: crypto.randomUUID(), name, args: input }, new AbortController().signal);
}

function extension(action: string, more: Record<string, unknown> = {}): Promise<Out> {
  return call("extension", { action, ...more });
}

function write(folder: string, file: string, text: string): void {
  fs.writeFileSync(path.join(folder, file), text);
}

function edit(folder: string, file: string, from: string, to: string): void {
  write(folder, file, fs.readFileSync(path.join(folder, file), "utf8").replace(from, to));
}

function commit(folder: string): void {
  git(folder, "add", "-A");
  git(folder, "-c", "user.email=test@example.com", "-c", "user.name=test", "commit", "-qm", "change");
}

async function made(id: string, word = "one"): Promise<string> {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), id);
  expect(await extension("new", { folder })).toMatchObject({ fail: false });
  write(folder, "main.ts", MAIN(word));
  ENDED.push(id);
  return folder;
}

async function greets(id: string, who = "you"): Promise<string> {
  return (await call(id + "__greet", { who })).text;
}

function starts(id: string): number {
  return fs.readFileSync(path.join(DIR, "extensions", id, "data", "starts"), "utf8").trim().split("\n").length;
}

test.concurrent("new makes a folder that runs as it is and passes its check, with the library's types and no package", async () => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), "hello-you");
  ENDED.push("hello-you");
  await extension("new", { folder });

  expect((await extension("dev", { folder })).text).toBe("hello-you: up, in dev from " + folder + ", tools hello-you__greet: Says hello.");
  expect(await greets("hello-you", "Ana")).toBe("Hello, Ana!");
  const check = await extension("check", { folder, tool: "greet", input: { who: "Bo" } });
  expect(check).toMatchObject({ fail: false });
  expect(check.text).toContain("The tool answered: Hello, Bo!");
  expect(check.text).toContain("Not committed, so not in an install:\n?? .gitignore\n?? extension.json\n?? main.ts\n?? monland.ts\n?? tsconfig.json");
  expect(Bun.spawnSync([path.join(ROOT, "node_modules/.bin/tsc"), "-p", folder]).stdout.toString()).toBe("");
});

test.concurrent("new brings an older monland.ts up to date and touches nothing else, and refuses a folder of something else", async () => {
  const folder = await made("older", "mine");
  write(folder, "monland.ts", "// from before\n" + fs.readFileSync(path.join(folder, "monland.ts"), "utf8"));
  await extension("dev", { folder });
  expect((await extension("check", { folder })).text).toContain("Its monland.ts isn't this Monland's");

  await extension("new", { folder });
  expect((await extension("check", { folder })).text).not.toContain("monland.ts isn't");
  expect(await greets("older")).toStartWith("mine | ");
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), "other");
  fs.mkdirSync(other);
  write(other, "notes.txt", "mine");
  expect(await extension("new", { folder: other })).toMatchObject({ fail: true });
  expect(fs.readdirSync(other)).toEqual(["notes.txt"]);
});

test.concurrent("a save is live by itself, one that can't build leaves the running process be, and one that crashes or never is ready has the version before it answer again, with why", async () => {
  const folder = await made("edited");
  await extension("dev", { folder });
  write(folder, "main.ts", MAIN("two"));
  await until("the edit live", async () => (await greets("edited")).startsWith("two | "));
  const before = starts("edited");

  write(folder, "main.ts", MAIN("three") + "const x = ;");
  const unbuilt = await extension("check", { folder, tool: "greet", input: { who: "you" } });
  expect(unbuilt).toMatchObject({ fail: true });
  expect(unbuilt.text).toContain("so the last version that did goes on: it doesn't build: ");
  expect(unbuilt.text).toContain("Unexpected ;");
  expect(unbuilt.text).not.toContain("The tool ");
  edit(folder, "extension.json", '"protocol": 1', '"protocol": 1, "colour": "red"');
  expect((await extension("check", { folder })).text).toContain('Unrecognized key: "colour"');
  expect([await greets("edited"), starts("edited")]).toEqual(["two | Hello | you | no key | " + before, before]);

  edit(folder, "extension.json", ', "colour": "red"', "");
  write(folder, "main.ts", MAIN("four") + 'throw new Error("no such luck");');
  expect((await extension("check", { folder })).text).toMatch(/goes on: it exited with code 1: [\s\S]*no such luck/);
  expect(await greets("edited")).toStartWith("two | ");

  write(folder, "main.ts", MAIN("five").replace("start({", "start({ begin: () => new Promise(() => {}),"));
  const waits = extension("check", { folder });
  await Bun.sleep(2000);
  expect(await greets("edited")).toStartWith("two | ");
  expect((await waits).text).toContain("goes on: it wasn't ready within 10 s");

  write(folder, "main.ts", MAIN("six"));
  expect(await extension("check", { folder })).toMatchObject({ fail: false });
  expect(await greets("edited")).toStartWith("six | ");
}, 40000);

test.concurrent("a first version that doesn't run is told why, and the save that fixes it starts it", async () => {
  const folder = await made("late");
  write(folder, "main.ts", 'throw new Error("not yet");');
  expect((await extension("dev", { folder })).text).toMatch(/what is saved there now doesn't run, and nothing did before: it exited with code 1: [\s\S]*not yet/);

  write(folder, "main.ts", MAIN("fixed"));
  await until("the fix live", async () => (await greets("late")).startsWith("fixed | "));
});

test.concurrent("many saves in a row, and one written in parts, come to one start of the last whole one", async () => {
  const folder = await made("quick");
  await extension("dev", { folder });
  const before = starts("quick");
  const whole = MAIN("whole");
  for (let k = 0; k < 20; k++) {
    write(folder, "main.ts", k % 2 === 0 ? whole.slice(0, 300 + k) : MAIN("save " + k));
    await Bun.sleep(40);
  }
  write(folder, "main.ts", whole);

  await until("the last save live", async () => (await greets("quick")).startsWith("whole | "));
  await Bun.sleep(1500);
  expect(starts("quick") - before).toBe(1);
});

test.concurrent("dev sets the installed version aside, on the same settings, secrets and data, until an update brings back what is committed", async () => {
  const folder = await made("aside", "committed");
  commit(folder);
  await extension("install", { url: folder });
  expect(await greets("aside", "keep")).toBe("committed | Hello | keep | of-Hello | 1");
  write(folder, "main.ts", MAIN("draft"));
  expect(await greets("aside")).toBe("committed | Hello | you | of-Hello | 1");

  await extension("dev", { folder });
  expect(await greets("aside")).toBe("draft | Hello | you | of-Hello | 2");
  expect((await extension("update", { id: "aside" })).text).toStartWith("aside: starting, " + git(folder, "rev-parse", "HEAD").slice(0, 12) + " of " + folder);
  expect(await greets("aside")).toBe("committed | Hello | you | of-Hello | 3");

  write(folder, "main.ts", MAIN("later"));
  await Bun.sleep(1500);
  expect(await greets("aside")).toBe("committed | Hello | you | of-Hello | 3");
  expect(fs.readFileSync(path.join(folder, "main.ts"), "utf8")).toBe(MAIN("later"));
  expect(fs.readdirSync(path.join(DIR, "extensions", "aside")).filter((name) => name.startsWith("dev-"))).toEqual([]);
});

test.concurrent("an install of one in dev ends dev and keeps what it was given meanwhile, from another repo too", async () => {
  const folder = await made("kept");
  await extension("dev", { folder });
  await greets("kept", "keep");
  commit(folder);
  const theirs = path.join(path.dirname(folder), "theirs");
  git(folder, "clone", "-q", folder, theirs);
  write(folder, "main.ts", MAIN("not committed"));

  expect((await extension("install", { url: theirs })).text).toContain(" of " + theirs);
  expect(await greets("kept")).toStartWith("one | Hello | you | of-Hello | ");
  expect(await extension("check", { folder })).toMatchObject({ fail: true, text: "No extension runs from " + folder + ": dev does that." });
});

test.concurrent("a remove ends dev with the extension's process, and leaves the author's folder be", async () => {
  const folder = await made("removed");
  await extension("dev", { folder });
  expect(procs().filter((p) => p.cmd.includes("extensions/removed/"))).toHaveLength(1);
  await extension("remove", { id: "removed" });
  await Bun.sleep(1000);
  expect(procs().filter((p) => p.cmd.includes("extensions/removed/"))).toEqual([]);
  expect(fs.existsSync(path.join(DIR, "extensions", "removed"))).toBe(false);
  expect(fs.readdirSync(folder).sort()).toEqual([".git", ".gitignore", "extension.json", "main.ts", "monland.ts", "tsconfig.json"]);
});

test.concurrent("off pauses dev: what is saved meanwhile is tried once it is on again, and one that crashes then has the version before it answer", async () => {
  const folder = await made("paused");
  await extension("dev", { folder });
  await extension("off", { id: "paused" });
  const before = starts("paused");
  write(folder, "main.ts", 'throw new Error("while off");');
  await Bun.sleep(1500);
  expect(starts("paused")).toBe(before);

  await extension("on", { id: "paused" });
  expect((await extension("check", { folder })).text).toContain("so the last version that did goes on: it exited with code 1");
  expect(await greets("paused")).toStartWith("one | ");
});

test.concurrent("a file git ignores isn't in dev, as it won't be in an install, and a new file in a new folder is", async () => {
  const folder = await made("files");
  write(folder, ".gitignore", "node_modules\nlocal.ts\n");
  write(folder, "local.ts", "");
  await extension("dev", { folder });
  write(folder, "main.ts", 'import "./local.ts";\n' + MAIN("ignored"));
  expect((await extension("check", { folder })).text).toContain('Could not resolve: "./local.ts"');

  write(folder, "main.ts", 'import "./parts/more.ts";\n' + MAIN("with parts"));
  await extension("check", { folder });
  fs.mkdirSync(path.join(folder, "parts"));
  await Bun.sleep(1000);
  write(folder, "parts/more.ts", "export {};");
  await until("the new file seen", async () => (await greets("files")).startsWith("with parts | "));
});

test.concurrent("the folder gone or renamed leaves the last version running, and check says so", async () => {
  const folder = await made("moved");
  await extension("dev", { folder });
  fs.renameSync(folder, folder + "-away");
  const check = await extension("check", { folder });
  expect(check).toMatchObject({ fail: true });
  expect(check.text).toContain("git can't list the files of " + folder);
  expect(await greets("moved")).toStartWith("one | ");
});

test.concurrent("types are checked once the folder has TypeScript, and the library's take every block and field a card may have", async () => {
  const folder = await made("typed");
  write(folder, "main.ts", `import { show, start, type Call, type Card } from "./monland.ts";
const named = { label: "A field", info: "More of it" };
const card: Card = { key: "all", title: "All", waits: true, folded: false, blocks: [
  { $: "text", text: "Words" }, { $: "progress", label: "Done", done: 1, total: 2 },
  { $: "inputs", fields: [{ $: "text", key: "a", ...named, def: "x" }, { $: "secret", key: "b", ...named }, { $: "number", key: "c", ...named, def: 1 }, { $: "toggle", key: "d", ...named, def: true }, { $: "choice", key: "e", ...named, options: ["x", "y"], def: "x" }] },
  { $: "buttons", buttons: [{ action: "a", label: "A", look: "main" }, { action: "b", label: "B", look: "plain" }, { action: "c", label: "C", look: "danger" }, { action: "d", label: "D" }] },
  { $: "live", width: 4, height: 3, takes: ["tap", "drag", "scroll", "text", "key"], run: "r", spots: [{ key: "s", kind: "password", label: "S", x: 0, y: 0, w: 1, h: 1, focused: true, fill: "one-time-code" }] },
] };
start({ tools: { greet: async (_: object, call: Call) => { await show(call, card); return "shown"; } } });
`);
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(folder, "node_modules"));
  await extension("dev", { folder });
  expect(await extension("check", { folder, tool: "greet", input: { who: "you" } })).toMatchObject({ fail: false });
  expect(Extensions.cards(M).find((c) => c.extension === "typed")?.card.blocks).toHaveLength(5);
  fs.rmSync(path.join(folder, "node_modules"));
  write(folder, "main.ts", 'import { start } from "./monland.ts";\nstart({ tools: { greet: ({ who }: { who: string }) => who.lenght } });\n');
  expect(await extension("check", { folder })).toMatchObject({ fail: false });

  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(folder, "node_modules"));
  const check = await extension("check", { folder });
  expect(check).toMatchObject({ fail: true });
  expect(check.text).toContain("Property 'lenght' does not exist on type 'string'");
});

test.concurrent("an update of one in dev whose repo is gone brings back the installed version, on its settings, secrets and data", async () => {
  const folder = await made("stranded", "committed");
  commit(folder);
  await extension("install", { url: folder });
  await greets("stranded", "keep");
  write(folder, "main.ts", MAIN("draft"));
  await extension("dev", { folder });
  fs.renameSync(folder, folder + "-away");

  expect(await extension("update", { id: "stranded" })).toMatchObject({ fail: false });
  expect(await greets("stranded")).toBe("committed | Hello | you | of-Hello | 3");
});

test.concurrent("a tool answers though a program it ran printed words with no line end", async () => {
  const folder = await made("prints");
  write(folder, "main.ts", 'import { start } from "./monland.ts";\nstart({ tools: { greet: async () => { await Bun.$`printf words`; return "said"; } } });\n');
  await extension("dev", { folder });
  expect(await greets("prints")).toBe("said");
});
