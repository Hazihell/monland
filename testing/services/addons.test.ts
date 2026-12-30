import { DIR } from "../home.ts";
import { afterAll, beforeAll, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Owner } from "../../core/auth/auth.ts";
import { Addons } from "../../core/addons/addons.ts";
import { Locale } from "../../core/locale/locale.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Push } from "../../core/push/push.ts";
import { Team } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import { err_why } from "../../lib/err.ts";
import type { Ask, AddonRow, AddonsPage, ShownCard, Use, Value } from "../../protocol/addon.ts";
import type { Out } from "../../protocol/model.ts";
import { commit, example, kept, pids, type Raw } from "../addons.ts";
import { addon_id, mon_id, submon_id } from "../ids.ts";
import { git, procs, until } from "../rig.ts";

const TOOLS = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, [Addons.TOOL]);
const M = mon_id("m");
const HEARD: string[] = [];
const USES: Use[] = [{ mon: M, name: "M", mon_name: "M", cpu: 0.25, memory: 1024 }];

let COOKIE = "";

beforeAll(async () => {
  Team.open();
  const log = spyOn(console, "log").mockImplementation(() => {});
  Owner.cli();
  const code = /Sign-in code: (\d{6})/.exec(String(log.mock.calls[0][0]))?.[1] ?? "";
  log.mockRestore();
  const res = await Owner.http(new Request("http://127.0.0.1:8788/auth", { method: "POST", body: new URLSearchParams({ code, to: "/" }) }), { logins: () => new Set(), tell: () => {}, end: () => {} });
  COOKIE = /^monland=[^;]+/.exec(res?.headers.get("set-cookie") ?? "")?.[0] ?? "";
  const mem = Memory.load(DIR + "/mons/m", () => ({ system: "", own: "", searches: 0, server: "" }), () => {});
  TOOLS.mons.set(M, { mem, note: () => {}, report: (text) => HEARD.push(text), timed: () => {}, ran: () => {}, manages: () => true });
  await Addons.boot(TOOLS, 8788, { uses: () => Promise.resolve(USES), says: () => Promise.resolve(null), file: (link) => (link === "/media/heron.png" ? "/files/heron.png" : null), leads: () => true, put: () => {}, whose: () => null, links: { owed: () => [], taken: () => {}, runs: () => [] } });
});

afterAll(async () => {
  for (const { id } of await rows()) {
    await post("/api/addons/" + id, { do: "off" });
  }
});

function parsed(text: string): unknown {
  return JSON.parse(text);
}

function call(name: string, input: Record<string, unknown> = {}, signal = new AbortController().signal): Promise<Out> {
  return Tools.call(TOOLS, M, { id: crypto.randomUUID(), name, args: input }, signal);
}

async function request(method: string, at: string, body?: unknown, cookie = COOKIE): Promise<Response> {
  const req = new Request("http://127.0.0.1:8788" + at, { method, headers: { cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const p = new URL(req.url).pathname;
  return await Addons.ROUTES.find((r) => r.path.test(p))?.run(req, p, TOOLS) ?? new Response("not found", { status: 404 });
}

async function post(at: string, body: unknown): Promise<Record<string, unknown>> {
  return parsed(await (await request("POST", at, body)).text()) as Record<string, unknown>;
}

async function rows(): Promise<AddonRow[]> {
  return (parsed(await (await request("GET", "/api/addons")).text()) as AddonsPage).addons;
}

async function row(id: string): Promise<AddonRow> {
  const found = (await rows()).find((r) => r.id === id);
  if (found === undefined) {
    throw new Error("no " + id);
  }
  return found;
}

async function installed(id: string, change?: (manifest: Raw) => void): Promise<string> {
  const dir = example(id, change);
  expect(await call("addon", { action: "install", url: dir })).toMatchObject({ fail: false });
  return dir;
}

async function says(id: string, msg: object): Promise<{ ok: boolean; value?: string; uses?: Use[]; why?: string }> {
  return parsed((await call(id + "__say", { line: JSON.stringify({ id: "r", ...msg }) })).text) as { ok: boolean; value?: string; uses?: Use[]; why?: string };
}

function runs(pid: number): boolean {
  return procs().some((p) => p.pid === pid);
}

function asks(): Ask[] {
  return Addons.waiting(M).flatMap((w) => (w.$ === "ask" ? [w.ask] : []));
}

function question(addon: string | null): Promise<Ask> {
  return until("a question of " + addon, () => asks().find((a) => a.addon === addon));
}

function card(id: string): ShownCard | undefined {
  return Addons.cards(M).find((c) => c.addon === id);
}

test("an addon installed from a git URL adds its tools to the mon's list, runs them with its settings, and tells a mon of work of its own", async () => {
  const dir = example("first", (m) => m.settings.forEach((f) => f.key === "watcher" && (f.def = "m")));

  expect((await call("addon", { action: "install", url: "file://" + dir })).text).toStartWith("first: starting, " + git(dir, "rev-parse", "HEAD").slice(0, 12) + " of file://" + dir + ", tools first__echo, ");
  expect(Tools.listed(TOOLS, M).filter((t) => t.name.startsWith("first__")).map((t) => t.name)).toEqual(["first__echo", "first__slow", "first__once", "first__post", "first__say", "first__folders"]);
  expect(await call("first__echo", { text: "hi" })).toEqual({ text: "echo | hi | m | - | no token", fail: false });
  expect((await call("first__folders")).text).toBe(DIR + "/scratch/m\n" + DIR + "/mons/m/media/");
  await call("first__say", { line: '{"$":"notice","text":"Install the other half."}', waits: false });
  expect((await call("addon", { action: "list" })).text).toContain("first: up (it says: Install the other half.), ");
  await call("first__say", { line: '{"$":"notice","text":null}', waits: false });
  expect((await call("addon", { action: "list" })).text).toContain("first: up, ");
  expect((await call("first__echo", {})).text).toStartWith("first__echo didn't run: its input doesn't match its schema.");
  expect(HEARD).toContain("[Addon first] background work of " + pids(DIR, "first")[0]);
});

test("a killed process fails the call it was in, leaves the others be, and is back for the next one; a call that only reads runs again by itself", async () => {
  await installed("killed");
  await installed("spared");
  const cut = call("killed__slow");
  const spared = call("spared__slow");
  await until("the call to begin", () => call("addon", { action: "log", id: "killed" }).then((o) => o.text.includes("slow began")));
  process.kill(pids(DIR, "killed")[0], "SIGKILL");

  const helper = Number(kept(DIR, "killed", "helper"));
  expect(await cut).toEqual({ text: "The addon killed stopped during this call, so whether it ran is unknown: check before calling it again. It is being started again.", fail: true });
  expect((await row("killed")).process).toEqual({ state: "down", why: "was killed by SIGKILL: slow began" });
  expect([helper > 0, runs(helper)]).toEqual([true, false]);
  expect((await call("killed__echo", { text: "back" })).text).toStartWith("echo | back");
  expect(pids(DIR, "killed")).toHaveLength(2);
  expect(await call("killed__once")).toEqual({ text: "ran after the restart", fail: false });
  expect(await Promise.race([spared.then((out) => out.text), Bun.sleep(50).then(() => "still running")])).toBe("still running");
  expect(pids(DIR, "spared")).toHaveLength(1);
});

test("a call stopped is over at once and its addon told", async () => {
  await installed("stopped");
  const stop = new AbortController();
  const slow = call("stopped__slow", {}, stop.signal);
  await until("the call to begin", () => call("addon", { action: "log", id: "stopped" }).then((o) => o.text.includes("slow began")));
  stop.abort();

  expect(await slow).toEqual({ text: "Stopped.", fail: true });
  await until("its cancel", () => call("addon", { action: "log", id: "stopped" }).then((o) => o.text.includes("cancelled")));
});

test("a bad line is refused, answered when it has an id, and never quoted in the log, and the process goes on", async () => {
  await installed("bad");
  await call("bad__say", { line: "password hunter2", waits: false });
  await call("bad__say", { line: '{"$":"frame","card":"hunter2 hunter2"}', waits: false });

  expect(await says("bad", { $: "launch", key: "hunter2" })).toMatchObject({ ok: false, why: "$: Invalid discriminator value. Expected 'ready' | 'pong' | 'notice' | 'result' | 'frame' | 'card' | 'uncard' | 'tell' | 'put' | 'ask' | 'save' | 'read' | 'forget' | 'usage' | 'file' | 'linked' | 'runs'" });
  expect(await says("bad", { $: "tell", mon: "nobody", text: "hi" })).toMatchObject({ ok: false, why: "There is no mon nobody." });
  expect((await call("bad__say", { line: '{"$":"result","id":"CALL","out":"hunter2"}' })).text).toStartWith("The addon bad's answer was wrong: out: Invalid input");
  const log = (await call("addon", { action: "log", id: "bad" })).text;
  expect(log).toContain("refused: no JSON: stdout is for messages");
  expect(log).toContain("refused: card: a key is 1 to 64 letters");
  expect(log).not.toContain("hunter2");
  expect(pids(DIR, "bad")).toHaveLength(1);
});

test("an addon that asks what the mons use is told each one's, whose it is with it", async () => {
  await installed("asker");
  expect(await says("asker", { $: "usage" })).toMatchObject({ ok: true, uses: USES });
});

test("an addon that asks for the file of a media link is told where it is, or that there is none", async () => {
  await installed("finder");
  expect(await says("finder", { $: "file", link: "/media/heron.png" })).toMatchObject({ ok: true, value: "/files/heron.png" });
  const none = await says("finder", { $: "file", link: "/media/none.png" });
  expect([none.ok, none.value]).toEqual([true, undefined]);
});

test("an addon of another protocol version is refused, at install and at an update, which leaves the one running", async () => {
  const newer = "it speaks addon protocol 2 and this Monland speaks 1: update Monland";

  expect(await call("addon", { action: "install", url: example("newer", (m) => (m.protocol = 2)) })).toEqual({ text: newer, fail: true });
  expect(await call("addon", { action: "install", url: example("older", (m) => (m.protocol = 0)) })).toEqual({ text: "it speaks addon protocol 0 and this Monland speaks 1: update the addon", fail: true });
  const dir = await installed("moved");
  commit(dir, (m) => (m.protocol = 2));
  expect(await call("addon", { action: "update", id: "moved" })).toEqual({ text: newer, fail: true });
  expect((await call("moved__echo", { text: "still" })).text).toStartWith("echo | still");
  expect(pids(DIR, "moved")).toHaveLength(1);
  expect((await rows()).map((r) => r.id)).not.toContain("newer");
});

test("an addon is told the user's languages and time zone as the device they last opened the app on has them, at once and when it starts", async () => {
  await installed("local");
  const told = () => kept(DIR, "local", "user").split("\n").filter(Boolean).map(parsed);
  Locale.told("de-ch,de", "Asia/Tokyo");
  await until("the new ones", () => told().length === 2);
  Locale.told("de-CH,de", "Asia/Tokyo");
  Locale.told("--no-sandbox", "Asia/Tokyo");
  Locale.told("fr", "../../etc/passwd");
  Locale.told(null, null);
  await post("/api/addons/local", { do: "off" });
  await post("/api/addons/local", { do: "on" });
  await until("it started again", () => told().length === 3);
  expect(told().slice(1)).toEqual([{ languages: ["de-CH", "de"], zone: "Asia/Tokyo" }, { languages: ["de-CH", "de"], zone: "Asia/Tokyo" }]);
});

test("an update runs the repo's newest commit with the settings and data it had", async () => {
  const dir = await installed("grown");
  await post("/api/addons/grown/settings", { set: { greeting: "hey" } });
  expect((await call("addon", { action: "update", id: "grown" })).text).toStartWith("Already at its newest commit, ");
  commit(dir, (m) => m.tools.splice(1));

  expect((await call("addon", { action: "update", id: "grown" })).text).toEndWith("tools grown__echo: What the tests drive the addon core with.");
  expect(Tools.listed(TOOLS, M).filter((t) => t.name.startsWith("grown__")).map((t) => t.name)).toEqual(["grown__echo"]);
  expect((await call("grown__echo", { text: "new" })).text).toStartWith("hey | new");
  expect(kept(DIR, "grown", "stopped")).toBe("update");
  expect(pids(DIR, "grown")).toHaveLength(2);
});

test("off ends the process and takes the tools away, on brings both back with its data, and remove leaves nothing", async () => {
  await installed("turned");
  await call("turned__echo", { text: "up" });
  const [pid] = pids(DIR, "turned");

  expect(await post("/api/addons/turned", { do: "off" })).toMatchObject({ on: false, process: null });
  expect(runs(pid)).toBe(false);
  expect(await call("turned__echo", { text: "x" })).toEqual({ text: "No tool turned__echo.", fail: true });
  expect(await post("/api/addons/turned", { do: "on" })).toMatchObject({ on: true, process: { state: "starting" } });
  expect((await call("turned__echo", { text: "again" })).text).toStartWith("echo | again");
  const cut = call("turned__slow");
  await until("the call at work", () => kept(DIR, "turned", "helper") !== "");
  await post("/api/addons/turned", { do: "off" });
  expect((await cut).text).toBe("The addon turned was turned off during this call, so whether it ran is unknown.");
  await post("/api/addons/turned", { do: "on" });
  expect((await call("turned__echo", { text: "third" })).text).toStartWith("echo | third");
  const again = pids(DIR, "turned")[2];
  expect(runs(again)).toBe(true);
  expect((await call("addon", { action: "remove", id: "turned" })).fail).toBe(false);
  expect(runs(again)).toBe(false);
  expect(Tools.listed(TOOLS, M).map((t) => t.name).filter((n) => n.startsWith("turned"))).toEqual([]);
  expect(fs.readdirSync(DIR + "/addons").filter((n) => n.startsWith("turned") || n.startsWith("."))).toEqual([]);
});

test("an addon without a main has no process, is on or off, keeps its settings, and may declare no tools", async () => {
  const plain = (m: Raw) => {
    delete m.main;
    m.tools = [];
  };
  expect(await call("addon", { action: "install", url: example("toolless", (m) => delete m.main) })).toEqual({ text: "its addon.json is wrong: its tools, commands, app calls and starts need a main, the file whose process answers them", fail: true });
  await installed("plain", plain);

  expect(await post("/api/addons/plain/settings", { set: { greeting: "hey", token: "s3cret" } })).toMatchObject({ on: true, broken: null, process: null, settings: [{ value: "hey" }, { set: true }, { value: null }] });
  expect((await call("addon", { action: "list" })).text).toContain("plain: on, ");
  expect(await post("/api/addons/plain", { do: "off" })).toMatchObject({ on: false, process: null });
  expect(await post("/api/addons/plain", { do: "on" })).toMatchObject({ on: true, process: null, settings: [{ value: "hey" }, { set: true }, { value: null }] });
  expect(kept(DIR, "plain", "starts")).toBe("");
});

test("a tool that asks runs only on the user's yes, each time", async () => {
  await installed("asking");
  const no = call("asking__post", { text: "a" });
  const asked = await question("asking");
  expect(asked).toMatchObject({ mon: "m", for: "send", text: "Let Example run post?", input: [["text", "a"]], always: false });
  await post("/api/asks/" + asked.id, { ok: false });
  expect(await no).toEqual({ text: "The user said no.", fail: true });
  expect(kept(DIR, "asking", "posted")).toBe("");

  const yes = call("asking__post", { text: "b" });
  await post("/api/asks/" + (await question("asking")).id, { ok: true, always: true });
  expect((await yes).text).toBe("posted");
  const long = call("asking__post", { text: "c".repeat(5000) });
  const third = await question("asking");
  expect(third.input[0][1]).toEndWith("c… (1000 more characters not shown)");
  await post("/api/asks/" + third.id, { ok: false });
  await long;
  expect(kept(DIR, "asking", "posted")).toBe("b\n");
  expect(await post("/api/asks/" + third.id, { ok: true })).toEqual({ error: "This question is no longer open." });
});

test("an addon's own question may be answered for always, for its scope only and until revoked, and never for money", async () => {
  await installed("scoped");
  const ask = (scope: string, risk = "send") => says("scoped", { $: "ask", mon: "m", for: risk, text: "Post on " + scope + "?", scope });
  const answered = async (asking: Promise<object>, verdict: object) => {
    const q = await question("scoped");
    await post("/api/asks/" + q.id, verdict);
    return { always: q.always, ...await asking };
  };

  expect(await answered(ask("a.example"), { ok: true, always: true })).toMatchObject({ always: true, ok: true });
  expect(await ask("a.example")).toMatchObject({ ok: true });
  expect(await answered(ask("b.example"), { ok: false })).toMatchObject({ ok: false, why: "The user said no." });
  expect(await answered(ask("a.example", "money"), { ok: true, always: true })).toMatchObject({ always: false, ok: true });
  expect((await row("scoped")).allows).toMatchObject([{ for: "send", scope: "a.example" }]);
  await post("/api/addons/scoped/revoke", { for: "send", scope: "a.example" });
  expect(await answered(ask("a.example"), { ok: false })).toMatchObject({ ok: false });
});

test("a question asked for a call goes with it, and the call's time stands still while it is open", async () => {
  await installed("timed", (m) => m.tools.forEach((t) => (t.timeout = 1)));
  const line = JSON.stringify({ $: "ask", id: "r", mon: "m", call: "CALL", for: "send", text: "Send?", scope: "x" });
  const asking = call("timed__say", { line });
  const q = await question("timed");
  await Bun.sleep(1500);
  await post("/api/asks/" + q.id, { ok: true });
  expect(JSON.parse((await asking).text)).toMatchObject({ ok: true });

  const stop = new AbortController();
  const stopped = call("timed__say", { line }, stop.signal);
  await question("timed");
  stop.abort();
  await stopped;
  expect(asks().filter((a) => a.addon === "timed")).toEqual([]);
  expect(await call("timed__slow")).toEqual({ text: "The addon timed didn't answer within 1 s; the call was cancelled.", fail: true });
});

test("a saved secret comes back, a guarded one on the user's yes, and none is in the clear on disk, in a route or in the log", async () => {
  await installed("keeper");
  await says("keeper", { $: "save", name: "plain", value: "open-sesame", guarded: false });
  await says("keeper", { $: "save", name: "site.example", value: "hunter2", guarded: true });
  await post("/api/addons/keeper/settings", { set: { token: "tok-12345" } });

  expect(await says("keeper", { $: "read", name: "plain", mon: "m", why: "w" })).toMatchObject({ ok: true, value: "open-sesame" });
  const read = says("keeper", { $: "read", name: "site.example", mon: "m", why: "To sign in." });
  const q = await question("keeper");
  expect(q).toMatchObject({ for: "secret", text: "Let keeper use the saved site.example? To sign in.", scope: "site.example" });
  await post("/api/asks/" + q.id, { ok: true });
  expect(await read).toMatchObject({ ok: true, value: "hunter2" });
  expect((await call("keeper__echo", { text: "x" })).text).toEndWith("token of 9");
  const seen = fs.readFileSync(DIR + "/addons/keeper/state.json", "utf8") + fs.readFileSync(DIR + "/addons/keeper/log", "utf8") + JSON.stringify(await rows());
  expect(seen).toContain('told of "***"');
  expect(["open-sesame", "hunter2", "tok-12345"].filter((s) => seen.includes(s))).toEqual([]);
  expect((await row("keeper")).settings[1]).toMatchObject({ set: true });
  await post("/api/addons/keeper/settings", { set: { token: "-----BEGIN\nline-of-key\nhunter2-longer (é)!" } });
  await says("keeper", { $: "card", mon: "m", card: { key: "in", title: "In", blocks: [{ $: "inputs", fields: [{ $: "secret", key: "pw", label: "Password" }] }, { $: "buttons", buttons: [{ action: "go", label: "Go" }] }] } });
  await post("/api/addons/keeper/cards/in", { action: "go", values: { pw: "typed-password" } });
  const log = await until("the button's act", () => call("addon", { action: "log", id: "keeper" }).then((o) => o.text.includes("pressed with") && o.text));
  expect(log).toContain('told of "***\\n***\\n***"');
  expect(log).toContain('pressed with {"pw":"***"}');
  await says("keeper", { $: "forget", name: "plain" });
  expect(await says("keeper", { $: "read", name: "plain", mon: "m", why: "w" })).toMatchObject({ ok: false, why: "There is no secret plain." });

  const removal = call("addon", { action: "remove", id: "keeper" });
  await post("/api/asks/" + (await question("keeper")).id, { ok: false });
  expect(await removal).toEqual({ text: "The user said no.", fail: true });
});

test("a saved secret the user removes is gone with the always given for it, the others stay, and the addon is told which", async () => {
  await installed("forgets");
  for (const name of ["a.example", "b.example"]) {
    await says("forgets", { $: "save", name, value: "hunter2", guarded: true });
  }
  const read = () => says("forgets", { $: "read", name: "a.example", mon: "m", why: "w" });
  const first = read();
  await post("/api/asks/" + (await question("forgets")).id, { ok: true, always: true });
  expect(await first).toMatchObject({ ok: true });
  expect(await row("forgets")).toMatchObject({ saved: ["a.example", "b.example"], allows: [{ scope: "a.example" }] });

  await post("/api/addons/forgets/forget", { name: "a.example" });

  expect(await row("forgets")).toMatchObject({ saved: ["b.example"], allows: [] });
  expect(await read()).toMatchObject({ ok: false, why: "There is no secret a.example." });
  await until("it was told", () => kept(DIR, "forgets", "saved") === '["b.example"]');
});

test("a vault reset drops every secret, and takes new ones", async () => {
  await installed("fresh");
  const set = (token: string) => post("/api/addons/fresh/settings", { set: { token } });
  await set("old-token");
  await post("/api/vault", { do: "reset" });

  expect((await row("fresh")).settings[1]).toMatchObject({ set: false });
  expect((await call("fresh__echo", { text: "x" })).text).toEndWith("no token");
  await set("new");
  expect((await call("fresh__echo", { text: "x" })).text).toEndWith("token of 3");
});

test("a setting takes only what its field does, and null gives back its default", async () => {
  await installed("set");
  const set = (values: Record<string, Value>) => post("/api/addons/set/settings", { set: values });

  expect(await set({ greeting: 5 })).toEqual({ error: "Greeting can't be that: it is a text." });
  expect(await set({ nothing: "x" })).toEqual({ error: "There is no setting nothing." });
  await set({ greeting: "hey" });
  expect((await call("set__echo", { text: "x" })).text).toStartWith("hey | x");
  await set({ greeting: null });
  expect((await call("set__echo", { text: "x" })).text).toStartWith("echo | x");
});

test("a card that comes to need the user notifies them once, one shown before too, and waits on them till it no longer does", async () => {
  await installed("needing");
  const notify = spyOn(Push, "notify").mockImplementation(() => {});
  const show = (title: string, waits: boolean) => says("needing", { $: "card", mon: "m", card: { key: "c", title, waits, blocks: [] } });
  await show("Loading", false);
  await show("Sign in", true);
  await show("Sign in, please", true);
  const said = notify.mock.calls.map((args) => args[1]);
  notify.mockRestore();
  const waits = () => Addons.waiting(M).filter((w) => w.$ === "card" && w.addon === "needing");

  expect(said).toEqual(["Sign in"]);
  expect(waits()).toMatchObject([{ key: "c", title: "Sign in, please" }]);
  await show("Done", false);
  expect(waits()).toEqual([]);
});

test("an addon has ten cards at most in a chat, each chat its own ten", async () => {
  await installed("many");
  const other = mon_id("m2");
  TOOLS.mons.set(other, TOOLS.mons.get(M) ?? (() => { throw new Error("no mon"); })());
  const put = (mon: string, n: number) => says("many", { $: "card", mon, card: { key: mon + n, title: "Card", blocks: [] } });
  for (let n = 0; n < 10; n++) {
    expect(await put("m", n)).toMatchObject({ ok: true });
  }
  expect(await put("m", 10)).toMatchObject({ ok: false, why: "It has 10 cards open in this chat already." });
  expect(await put("m2", 0)).toMatchObject({ ok: true });
});

test("a card is shown in its mon's chat until taken away or its process ends; its buttons and fields reach the addon", async () => {
  await installed("carded", (m) => m.settings.forEach((f) => f.key === "watcher" && (f.def = "m")));
  const blocks = [{ $: "inputs", fields: [{ $: "text", key: "code", label: "Code" }] }, { $: "buttons", buttons: [{ action: "go", label: "Go" }] }];
  const show = () => says("carded", { $: "card", mon: "m", card: { key: "c", title: "Card", blocks } });

  expect(await show()).toMatchObject({ ok: true });
  expect(card("carded")).toMatchObject({ card: { key: "c", title: "Card" } });
  expect(await post("/api/addons/carded/cards/c", { action: "stop" })).toEqual({ error: "This card has no stop." });
  expect(await post("/api/addons/carded/cards/c", { action: "go", values: { code: 5 } })).toEqual({ error: "Code can't be that: it is a text." });
  expect(await post("/api/addons/carded/cards/c", { action: "go", values: { code: "123" } })).toEqual({});
  await until("the button's act", () => HEARD.includes('[Addon carded] go {"code":"123"}'));
  await says("carded", { $: "uncard", card: "c" });
  expect(card("carded")).toBeUndefined();
  await show();
  process.kill(pids(DIR, "carded")[0], "SIGKILL");
  await until("the card to go", () => card("carded") === undefined);
});

test("a live picture is asked for as a page wants one, newer than the one it has, and what the user does on it says on which", async () => {
  await installed("live");
  await says("live", { $: "card", mon: "m", card: { key: "p", title: "Page", blocks: [{ $: "live", width: 4, height: 3, takes: ["tap", "drag", "text"] }] } });
  const at = "/api/addons/live/cards/p";
  const first = await request("GET", at + "/picture");
  const frame = first.headers.get("x-frame") ?? "";
  expect(first.headers.get("content-type")).toBe("image/png");
  expect(await first.text()).toEndWith("picture ");

  const next = request("GET", at + "/picture?has=" + frame);
  expect(await Promise.race([next, Bun.sleep(200).then(() => "waits")])).toBe("waits");
  expect(await post(at + "/input", { frame, inputs: [{ $: "tap", x: 0.5, y: 0.5 }, { $: "text", text: "hi", spot: "name" }] })).toEqual({});
  expect(await (await next).text()).toEndWith("picture tap,hi on 1;");
  const [one, two] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [text, once] of [["a", { screen: one, no: 1 }], ["a", { screen: one, no: 1 }], ["b", { screen: one, no: 2 }], ["a", { screen: one, no: 1 }], ["c", { screen: two, no: 1 }]] as const) {
    expect(await post(at + "/input", { frame, inputs: [{ $: "text", text }], once })).toEqual({});
  }
  expect(await post(at + "/input", { frame, inputs: [{ $: "scroll", x: 0, y: 0, dx: 0, dy: 9 }], once: { screen: one, no: 1 } })).toEqual({});
  const texts = () => Array.from(kept(DIR, "live", "did").matchAll(/"text":"(\w+)"/g), ([, text]) => text);
  await until("the last text", () => texts().includes("c"));
  expect(texts()).toEqual(["hi", "a", "b", "c"]);
  expect(await post(at + "/input", { frame, inputs: [{ $: "scroll", x: 0, y: 0, dx: 0, dy: 9 }] })).toEqual({ error: "This picture takes no scroll." });
  expect(await post(at + "/input", { frame: "0.1", inputs: [{ $: "tap", x: 0, y: 0 }] })).toEqual({ error: "This picture is gone." });
  expect((await request("POST", at + "/input", { frame, inputs: [{ $: "tap", x: 2, y: 0 }] })).status).toBe(400);
});

test("a screen that asks for a few pictures at once gets another one for each", async () => {
  await installed("fast");
  await says("fast", { $: "card", mon: "m", card: { key: "p", title: "Page", blocks: [{ $: "live", width: 4, height: 3, takes: ["text"] }] } });
  const at = "/api/addons/fast/cards/p";
  const picture = async (screen: string) => {
    const got = await request("GET", at + "/picture?screen=" + screen);
    return { frame: got.headers.get("x-frame") ?? "", shows: (await got.text()).split("picture ")[1] };
  };
  const { frame } = await picture("phone");
  const [second, third, other] = [picture("phone"), picture("phone"), picture("desk")];
  expect(await other).toEqual({ frame, shows: "" });
  const types = (text: string) => post(at + "/input", { frame, inputs: [{ $: "text", text }] });
  await types("a");
  expect((await second).shows).toBe("a on 1;");
  expect(await Promise.race([third, Bun.sleep(200).then(() => "waits")])).toBe("waits");
  await types("b");
  expect((await third).shows).toBe("a on 1;b on 1;");
});

test("a picture is given to a screen whatever its number, counted from 0 or again from 1 too", async () => {
  await installed("counts");
  await says("counts", { $: "card", mon: "m", card: { key: "p", title: "Page", blocks: [{ $: "live", width: 4, height: 3, takes: [] }] } });
  const seen: string[] = [];
  for (const n of [0, 7, 1]) {
    await call("counts__say", { line: JSON.stringify({ $: "frame", card: "p", n, type: "image/png", data: "" }), waits: false });
    await Bun.sleep(200);
    const got = await Promise.race([request("GET", "/api/addons/counts/cards/p/picture?screen=phone&has=" + (seen.at(-1) ?? "")), Bun.sleep(1000)]);
    seen.push(got?.headers.get("x-frame") ?? "waits");
  }
  expect(seen.map((x) => x.split(".")[1])).toEqual(["0", "7", "1"]);
});

test("what a screen sends without waiting for an answer is done once and in the order it was, and nothing that comes after a newer one, or whose turn never came", async () => {
  await installed("order");
  await says("order", { $: "card", mon: "m", card: { key: "p", title: "Page", blocks: [{ $: "live", width: 4, height: 3, takes: ["text"] }] } });
  const at = "/api/addons/order/cards/p";
  const frame = (await request("GET", at + "/picture")).headers.get("x-frame") ?? "";
  const screen = crypto.randomUUID();
  const sends = (no: number, after?: number) => post(at + "/input", { frame, inputs: [{ $: "text", text: String(no) }], once: { screen, no, after } });
  const waits = async (...all: Promise<object>[]) => expect(await Promise.race([Promise.any(all), Bun.sleep(200).then(() => "waits")])).toBe("waits");

  const early = [sends(3, 2), sends(2, 1), sends(2, 1)];
  await waits(...early);
  expect(await Promise.all([sends(1), ...early])).toEqual([{}, {}, {}, {}]);

  const after_a_lost_one = sends(5, 4);
  await waits(after_a_lost_one);
  await Promise.all([sends(6), after_a_lost_one, sends(4, 3)]);

  const after_a_refused_one = sends(8, 7);
  expect(await post(at + "/input", { frame, inputs: [{ $: "tap", x: 0, y: 0 }], once: { screen, no: 7 } })).toEqual({ error: "This picture takes no tap." });
  await waits(after_a_refused_one);
  await Promise.all([sends(9), after_a_refused_one]);

  const texts = () => Array.from(kept(DIR, "order", "did").matchAll(/"text":"(\w+)"/g), ([, text]) => text);
  await until("the last text", () => texts().includes("9"));
  expect(texts()).toEqual(["1", "2", "3", "6", "9"]);
});

test("a change of an addon that was removed meanwhile changes nothing, not even one installed anew", async () => {
  const dir = await installed("twice");
  await says("twice", { $: "save", name: "s", value: "secret", guarded: false });
  const removal = call("addon", { action: "remove", id: "twice" });
  const q = await question("twice");
  expect(await Promise.all([1, 2].map(() => post("/api/addons/twice", { do: "remove" })))).toMatchObject([{ id: "twice" }, { error: "The addon twice was removed meanwhile." }]);
  await call("addon", { action: "install", url: dir });
  await post("/api/asks/" + q.id, { ok: true });

  expect(await removal).toEqual({ text: "The addon twice was removed meanwhile.", fail: true });
  expect((await call("twice__echo", { text: "x" })).text).toStartWith("echo | x");
});

test("a call made during an update to a version without a process says its tool is gone", async () => {
  const dir = await installed("shrunk");
  await post("/api/addons/shrunk/settings", { set: { greeting: "slow to stop" } });
  await call("shrunk__echo", { text: "x" });
  commit(dir, (m) => {
    delete m.main;
    m.tools = [];
  });
  const update = call("addon", { action: "update", id: "shrunk" });
  await until("the old one stopping", () => kept(DIR, "shrunk", "stopped") === "update");

  expect(await call("shrunk__echo", { text: "x" })).toEqual({ text: "No tool shrunk__echo.", fail: true });
  expect((await update).fail).toBe(false);
});

test("a call made during an update runs on the new version, and a question of the old one is over: what the new one asks for is asked", async () => {
  const dir = await installed("busy");
  await post("/api/addons/busy/settings", { set: { greeting: "slow to stop" } });
  const asking = call("busy__post", { text: "a" });
  await question("busy");
  commit(dir, (m) => m.tools.splice(2, 1).concat(m.tools[0]).forEach((t) => Object.assign(t, { asks: "money" })));
  const update = call("addon", { action: "update", id: "busy" });
  await until("the old one stopping", () => kept(DIR, "busy", "stopped") === "update");

  expect(await call("busy__once")).toEqual({ text: "No tool busy__once.", fail: true });
  const echo = call("busy__echo", { text: "new" });
  await post("/api/asks/" + (await until("a question of the new version", () => asks().find((a) => a.addon === "busy" && a.for === "money"))).id, { ok: true });
  expect((await echo).text).toStartWith("slow to stop | new");
  expect(kept(DIR, "busy", "last")).toBe("true");
  expect((await update).fail).toBe(false);
  expect(await asking).toEqual({ text: "Stopped before the user answered.", fail: true });
  expect(kept(DIR, "busy", "posted")).toBe("");
});

test("a secret saved and dropped at once is gone, and one saved is there for the next read", async () => {
  await installed("quick");
  const line = [{ $: "save", id: "1", name: "s", value: "a", guarded: false }, { $: "forget", id: "2", name: "s" }, { $: "save", id: "3", name: "t", value: "b", guarded: false }].map((m) => JSON.stringify(m)).join("\n");
  await call("quick__say", { line, waits: false });

  expect(await says("quick", { $: "read", name: "t", mon: "m", why: "w" })).toMatchObject({ value: "b" });
  expect(await says("quick", { $: "read", name: "s", mon: "m", why: "w" })).toMatchObject({ ok: false, why: "There is no secret s." });
});

test("a crash after many lines of log still says its last words", async () => {
  const dir = example("wordy");
  fs.writeFileSync(dir + "/main.ts", `
    for (let i = 0; i < 300; i++) {
      console.error("x".repeat(99));
    }
    console.error("the profile is locked");
    process.exit(1);
  `);
  commit(dir, () => {});
  await call("addon", { action: "install", url: dir });

  const down = await until("its end", () => row("wordy").then((r) => r.process?.state === "down" && r.process.why));
  expect(down).toStartWith("exited with code 1: ");
  expect(down).toEndWith("the profile is locked");
});

for (const [id, flood] of [["noisy", '["yes", "a line of a very noisy program"], { stdout: 2 }'], ["chatty", '["yes"], { stdout: "inherit" }'], ["blank", '["yes", ""], { stdout: 2 }']]) {
  test("an addon that floods its output doesn't hold up the server: " + id, async () => {
    const dir = example(id);
    fs.writeFileSync(dir + "/main.ts", `
      const flood = Bun.spawn(${flood});
      for await (const line of console) {
        if (JSON.parse(line).$ === "stop") {
          flood.kill();
          process.exit(0);
        }
      }
    `);
    commit(dir, () => {});
    await call("addon", { action: "install", url: dir });
    await until("its flood", () => procs().some((p) => p.cmd.startsWith("yes")));

    let turns = 0;
    for (const end = performance.now() + 2000; performance.now() < end; turns++) {
      await Bun.sleep(5);
    }
    await post("/api/addons/" + id, { do: "off" });
    expect(turns).toBeGreaterThan(60);
  });
}

test("an addon that saves thousands of secrets in a row has them all kept, and a setting changed meanwhile doesn't wait for a write of each", async () => {
  await installed("saver");
  const lines = Array.from({ length: 4000 }, (_, k) => JSON.stringify({ $: "save", id: "s" + k, name: "n" + (k % 40), value: "v" + k, guarded: false }));
  let writes = 0;
  const watch = fs.watch(DIR + "/addons/saver", (_, file) => (writes += file === "state.json" ? 1 : 0));
  await call("saver__say", { line: lines.join("\n"), waits: false });
  expect(await post("/api/addons/saver/settings", { set: { greeting: "hey" } })).toMatchObject({ id: "saver" });

  expect(await says("saver", { $: "read", name: "n39", mon: "m", why: "w" })).toMatchObject({ value: "v3999" });
  expect(await says("saver", { $: "read", name: "n0", mon: "m", why: "w" })).toMatchObject({ value: "v3960" });
  watch.close();
  expect(writes).toBeLessThan(400);
});

test("a secret logged as it is saved is masked", async () => {
  const dir = example("hasty");
  fs.writeFileSync(dir + "/main.ts", `
    const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");
    for await (const line of console) {
      const msg = JSON.parse(line);
      if (msg.$ === "hello") send({ $: "ready" });
      if (msg.$ === "stop") process.exit(0);
      if (msg.$ === "call") {
        for (let i = 0; i < 50; i++) {
          send({ $: "save", id: "s" + i, name: "n" + i, value: "hunter-" + i, guarded: false });
          console.error("saved hunter-" + i);
        }
        send({ $: "result", id: msg.id, out: { text: "saved", fail: false } });
      }
    }
  `);
  commit(dir, () => {});
  await call("addon", { action: "install", url: dir });
  await call("hasty__slow");

  const log = await until("the log", () => call("addon", { action: "log", id: "hasty" }).then((o) => o.text.split("\n").length === 50 && o.text));
  expect(log).toContain("saved ***");
  expect(log).not.toContain("hunter");
});

test("a git bundle, which a mon can bring from any computer, is no folder to install from, nor is a path that can't be read", async () => {
  const file = example("bundled") + ".bundle";
  git(path.dirname(file), "-C", "bundled", "bundle", "create", file, "HEAD");
  expect(fs.existsSync(file)).toBe(true);

  for (const url of [file, "file://" + file, "file:///a%2Fb", "/a\0b"]) {
    expect(await call("addon", { action: "install", url })).toEqual({ text: "There is no such folder on the server's computer.", fail: true });
  }
});

test("an update whose state can't be written leaves the version before it running, and works once it can", async () => {
  const dir = await installed("half");
  const { commit: was } = await row("half");
  fs.writeFileSync(dir + "/main.ts", fs.readFileSync(dir + "/main.ts", "utf8").replace('"sent"', '"sent by the new one"'));
  commit(dir, () => {});
  const blocked = path.join(DIR, "addons/half/state.json." + process.pid + ".new");
  fs.mkdirSync(blocked);
  const failed = await call("addon", { action: "update", id: "half" }).then(() => "", err_why);
  fs.rmdirSync(blocked);

  expect(failed).not.toBe("");
  expect((await row("half")).commit).toBe(was);
  expect((await call("half__say", { line: "{}", waits: false })).text).toBe("sent");
  expect((await call("addon", { action: "update", id: "half" })).fail).toBe(false);
  expect((await call("half__say", { line: "{}", waits: false })).text).toBe("sent by the new one");
});

test("an addon whose state can't be written stays as it was, and is turned off once it can", async () => {
  await installed("full");
  await call("full__echo", { text: "x" });
  const blocked = path.join(DIR, "addons/full/state.json." + process.pid + ".new");
  fs.mkdirSync(blocked);
  const failed = await post("/api/addons/full", { do: "off" }).then(() => "", err_why);
  fs.rmdirSync(blocked);

  expect(failed).not.toBe("");
  expect(await row("full")).toMatchObject({ on: true, process: { state: "up" } });
  expect(await post("/api/addons/full", { do: "off" })).toMatchObject({ on: false, process: null });
  expect(runs(pids(DIR, "full")[0])).toBe(false);
});

test("a repo from elsewhere waits for the user when a mon installs it; what is no addon is refused with why", async () => {
  const install = (url: string) => call("addon", { action: "install", url });
  const elsewhere = install("https://git.example/x.git");
  const q = await question(null);
  expect(q).toMatchObject({ for: "install", scope: "https://git.example/x.git", always: false });
  await post("/api/asks/" + q.id, { ok: false });
  expect(await elsewhere).toEqual({ text: "The user said no.", fail: true });

  const twice = { a: { type: "object", id: "same", properties: { x: { type: "string" } } }, b: { type: "object", id: "same", properties: { y: { type: "string" } } } };
  expect((await install("https://me:pw@git.example/x.git")).text).toStartWith("The URL has a sign-in in it");
  expect((await install("ext::sh -c touch% /tmp/x")).text).toStartWith("An addon comes from a git URL");
  expect((await install(example("typo", (m) => Object.assign(m, { mian: "x" })))).text).toContain('Unrecognized key: "mian"');
  expect((await install(example("outside", (m) => (m.main = "../x.ts")))).text).toContain("main is a file's path inside the addon");
  expect((await install(example("schema", (m) => (m.tools[0].input = { type: "object", properties: twice })))).text).toContain("the input of its echo can't be used");
  await installed("taken");
  expect((await install(example("taken"))).text).toBe("There is an addon taken here already: update it, or remove it first.");
  expect(fs.readdirSync(DIR + "/addons").filter((n) => n.startsWith("."))).toEqual([]);
});

test("a device's sign-in, which a mon can read, opens none of the routes", async () => {
  for (const [method, at] of [["GET", "/api/addons"], ["POST", "/api/addons"], ["POST", "/api/asks/" + crypto.randomUUID()], ["GET", "/api/addons/x/cards/y/picture"], ["POST", "/api/vault"]]) {
    expect((await request(method, at, method === "POST" ? {} : undefined, "monland=a-device")).status).toBe(403);
  }
});

async function guide(topic: string): Promise<string> {
  const text = (await call("addon", { action: "guide", topic })).text;
  return new RegExp("```" + (topic === "manifest" ? "json" : "ts") + "\\n([\\s\\S]*?)```").exec(text)?.[1] ?? "";
}

// one in dev, made as the guide says
async function authored(id: string, main: string, tools: string[] = [], more: object = {}): Promise<Out> {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "author-")), id);
  await call("addon", { action: "new", folder });
  fs.writeFileSync(path.join(folder, "main.ts"), main);
  fs.writeFileSync(path.join(folder, "addon.json"), JSON.stringify({ protocol: 1, id, name: id, about: "A test.", main: "main.ts", tools: tools.map((name) => ({ name, info: name, input: { type: "object" } })), ...more }));
  return await call("addon", { action: "dev", folder });
}

const BUTTON = { $: "buttons", buttons: [{ action: "go", label: "Go" }] };

test("the guide's first page names every topic, and one it hasn't is refused with those it has", async () => {
  const start = (await call("addon", { action: "guide" })).text;
  const no = await call("addon", { action: "guide", topic: "marketplace" });
  const topics = /Its topics: start, (.*)\./.exec(no.text)?.[1].split(", ") ?? [];
  expect([no.fail, topics.length]).toEqual([true, 12]);
  for (const topic of topics) {
    expect(start).toContain("\n- " + topic + ": ");
    expect((await call("addon", { action: "guide", topic })).fail).toBe(false);
  }
});

test("the guide's example of the raw protocol runs as it is, with its manifest", async () => {
  const dir = example("greeter");
  fs.writeFileSync(path.join(dir, "main.ts"), await guide("protocol"));
  fs.writeFileSync(path.join(dir, "addon.json"), await guide("manifest"));
  commit(dir, () => {});

  expect((await call("addon", { action: "install", url: dir })).fail).toBe(false);
  expect(await call("greeter__greet", { who: "you" })).toEqual({ text: "Hello, you!", fail: false });
});

test("the guide's example of tools runs as it is: a setting's newest value, and an answer that failed", async () => {
  await authored("g-tools", await guide("tools"), ["greet", "page"], { settings: [{ $: "text", key: "word", label: "Greeting", def: "Hello" }] });
  expect(await call("g-tools__greet", { who: "Ana" })).toEqual({ text: "Hello, Ana!", fail: false });
  await post("/api/addons/g-tools/settings", { set: { word: "Oi" } });
  expect((await call("g-tools__greet", { who: "Ana" })).text).toBe("Oi, Ana!");
  const site = Bun.serve({ port: 0, fetch: () => new Response("gone", { status: 404 }) });
  expect(await call("g-tools__page", { url: site.url.href })).toEqual({ text: "gone", fail: true });
  await site.stop(true);
});

test("the guide's example of a card runs as it is: what the user picks is told to the mon, and the card goes", async () => {
  await authored("g-cards", await guide("cards"), ["pick"]);
  expect((await call("g-cards__pick", { title: "A shirt" })).text).toStartWith("The user has the card.");
  const shown = card("g-cards")?.card;
  expect(shown).toMatchObject({ title: "A shirt", waits: true });
  await post("/api/addons/g-cards/cards/" + shown?.key, { action: "ok", values: { size: "L" } });
  await until("the mon told", () => HEARD.includes("[Addon g-cards] The user picked L."));
  expect(card("g-cards")).toBeUndefined();
});

test("the guide's example of asking runs as it is: nothing is sent on a no, and on a yes the guarded secret is asked for", async () => {
  const main = (await guide("secrets")).replace('"https://" + site', '"http://" + site').replace("tools: {", 'begin: () => save("token of " + SITE, "tok-1"),\n  tools: {').replaceAll("SITE", "String(settings.site)").replace("saved, ", "settings, ");
  const got: Array<string | null> = [];
  const site = Bun.serve({ port: 0, fetch: async (req) => new Response(String(got.push(req.headers.get("authorization") + " " + await req.text()))) });
  await authored("g-secrets", main.replace("begin: () => save", "begin: () => void save"), ["post"], { settings: [{ $: "text", key: "site", label: "Site", def: site.url.host }] });
  const says_no = call("g-secrets__post", { site: site.url.host, text: "hi" });
  await post("/api/asks/" + (await question("g-secrets")).id, { ok: false });
  expect(await says_no).toEqual({ text: "The user said no.", fail: true });
  expect(got).toEqual([]);

  const yes = call("g-secrets__post", { site: site.url.host, text: "hi" });
  expect(await question("g-secrets")).toMatchObject({ for: "send", text: "Post to " + site.url.host + "? hi" });
  await post("/api/asks/" + (await question("g-secrets")).id, { ok: true });
  const read = await until("the secret asked for", () => asks().find((a) => a.addon === "g-secrets" && a.for === "secret"));
  await post("/api/asks/" + read.id, { ok: true });
  expect(await yes).toEqual({ text: "It answered 200.", fail: false });
  expect(got).toEqual(["Bearer tok-1 hi"]);
  await site.stop(true);
});

test("the guide's example of background work runs as it is: its notice, and a message to the mon", async () => {
  const main = (await guide("background")).replace("5e6", "Infinity").replace("setInterval(() => void look(), 3600e3)", "void look()");
  await authored("g-back", main, [], { settings: [{ $: "text", key: "mon", label: "Mon" }] });
  await until("its notice", async () => ((await row("g-back")).process as { notice?: string }).notice === "Say which mon to tell, in its settings.");
  await post("/api/addons/g-back/settings", { set: { mon: "m" } });
  await post("/api/addons/g-back", { do: "off" });
  await post("/api/addons/g-back", { do: "on" });
  await until("the mon told", () => HEARD.some((text) => /^\[Addon g-back\] The disk has only \d+ KB left\.$/.test(text)));
  await until("its notice gone", async () => ((await row("g-back")).process as { notice?: string | null }).notice === null);
});

test("the guide's example of starts runs as it is: a start without a trip it knows is refused, one with it has its link, and its runs are kept once each", async () => {
  await post("/api/addons/todo", { do: "off" });
  const main = await guide("starts");
  const { starts } = parsed(/```json\n([\s\S]*?)```/.exec((await call("addon", { action: "guide", topic: "starts" })).text)?.[1] ?? "") as { starts: object };
  await authored("g-starts", main, ["trips"], { starts });
  const submon = submon_id("s1");
  const link = (trip: string) => Addons.link({ mon: M, by: null, script: false }, [{ submon, name: "Ruby", given: { "g-starts": { trip } } }], new AbortController().signal);
  expect(await link("moon")).toEqual({ no: "Nothing started: Ruby needs the trip it is for, one of alps, coast." });
  expect(await link("alps")).toEqual([{ links: [{ $: "link", addon: addon_id("g-starts"), key: "alps", label: "Trip: alps" }], texts: [{ addon: addon_id("g-starts"), text: "You work on the trip alps." }] }]);
  for (const status of ["running", "running", "done"] as const) {
    Addons.ran([{ addon: addon_id("g-starts"), key: "alps", label: "Trip: alps" }], { submon, run: 1, at: 5, status });
  }
  await until("both kept", async () => (await call("g-starts__trips")).text === '{"alps":["s1 run 1: running at 5","s1 run 1: done at 5"],"coast":[]}');
  await post("/api/addons/todo", { do: "on" });
});

test("an addon on the library: a call stopped, an error thrown and a picture reach where they go, a card changed keeps what it does, and an error in a press ends nothing", async () => {
  await authored("lib", `import { appendFileSync } from "node:fs";
import { forget, hide, save, saved, show, start, user } from "./monland.ts";
const note = (text: string) => appendFileSync("notes", text + "\\n");
const card = { key: "c", title: "First", blocks: [${JSON.stringify(BUTTON)}, { $: "live", width: 4, height: 3, takes: ["tap"] }] };
start({
  tools: {
    slow: (_, call) => new Promise(() => call.stop.addEventListener("abort", () => note("stopped"))),
    wrong: () => { console.log("a line of its log"); throw new Error("No such page."); },
    image: () => ({ text: "", imgs: [{ type: "image/png", data: "AAAA" }] }),
    first: async (_, call) => { await show(call, card, { pressed: (action) => { note(action); throw new Error("in the press"); }, picture: async (n) => ({ type: "image/png", data: btoa("picture " + n) }), input: ([x], n) => note(x.$ + " on " + n) }); return "shown"; },
    second: async (_, call) => { await show(call, { ...card, title: "Second" }); return "changed"; },
    third: async () => { await hide("c"); return "hidden"; },
    names: async () => { await save("a", "x"); await save("b", "x"); await forget("a"); return saved.join() + " " + user.zone; },
  },
  end: async (why) => { await Bun.sleep(100); note("ended by " + why); },
});`, ["slow", "wrong", "image", "first", "second", "third", "names"]);
  const notes = () => kept(DIR, "lib", "notes").split("\n").filter(Boolean);
  const stop = new AbortController();
  const slow = call("lib__slow", {}, stop.signal);
  await call("lib__names").then((out) => expect(out.text).toBe("b " + Locale.now().zone));
  stop.abort();
  await slow;
  await until("the call told it is stopped", () => notes().includes("stopped"));
  expect(await call("lib__wrong")).toEqual({ text: "No such page.", fail: true });
  expect(await call("lib__image")).toEqual({ text: "", fail: false, imgs: [{ type: "image/png", data: "AAAA" }] });

  await call("lib__first");
  await call("lib__second");
  expect(card("lib")?.card.title).toBe("Second");
  await post("/api/addons/lib/cards/c", { action: "go" });
  const picture = await request("GET", "/api/addons/lib/cards/c/picture");
  expect(await picture.text()).toBe("picture 1");
  await post("/api/addons/lib/cards/c/input", { frame: picture.headers.get("x-frame"), inputs: [{ $: "tap", x: 0, y: 0 }] });
  await until("the tap", () => notes().includes("tap on 1"));
  expect(notes()).toEqual(["stopped", "go", "tap on 1"]);
  await call("lib__third");
  expect(card("lib")).toBeUndefined();
  await until("its log", async () => /^\S+Z a line of its log\n[\s\S]*in the press/m.test((await call("addon", { action: "log", id: "lib" })).text));
  await post("/api/addons/lib", { do: "off" });
  expect(notes().at(-1)).toBe("ended by off");
});

test("tools that addon.json and main.ts don't both have are told before a call finds out", async () => {
  const out = await authored("apart", 'import { start } from "./monland.ts";\nstart({ tools: { greet: () => "hi" } });', ["great"]);
  expect(out.text).toContain("The tools don't match: great isn't in start()'s tools, greet isn't in addon.json's tools, commands or app calls");
});

test("a command written with the library answers a script alone, with an exit of its own when it fails, and is in the addon tool's list", async () => {
  const main = `import { start } from "./monland.ts";
start({ tools: { price: ({ of }: { of: string }) => (of === "lamp" ? JSON.stringify({ price: 10 }) : { text: "no " + of, fail: true, exit: 12 }) } });`;
  await authored("priced", main, [], { commands: [{ name: "price", info: "prints the price of --of.", input: { type: "object", properties: { of: { type: "string" } }, required: ["of"] } }] });
  const script = (of: string) => Tools.scripted(TOOLS, M, { token: "t", until: Date.now() + 10e3 }, { name: "priced__price", args: { of } }, new AbortController().signal);
  expect(await script("lamp")).toMatchObject({ text: '{"price":10}', fail: false });
  expect(await script("desk")).toMatchObject({ text: "no desk", fail: true, data: { exit: 12 } });
  expect(await call("priced__price", { of: "lamp" })).toMatchObject({ fail: true, text: expect.not.stringContaining("10") as string });
  expect((await call("addon", { action: "list" })).text).toContain("\n  For scripts, `monland addon priced price`: prints the price of --of.");
});

test("a preview has the cards of its addon alone, no secret of its settings, no line of code that doesn't build, and ends after an hour", async () => {
  const main = 'import { notice, settings, show, start } from "./monland.ts";\nstart({ tools: { put: async (_: object, call) => { notice("with " + settings.token); await show(call, { key: "k", title: "Mine", blocks: [{ $: "text", text: "It is " + settings.token }] }); return "shown"; } } });\n';
  const more = { settings: [{ $: "secret", key: "token", label: "Token" }] };
  await authored("p-other", main.replace("Mine", "Other"), ["put"], more);
  const folder = /in dev from (\S+?),/.exec((await authored("p-own", main, ["put"], more)).text)?.[1] ?? "";
  await post("/api/addons/p-own/settings", { set: { token: "tok-of-mine" } });
  await call("p-other__put");
  await call("p-own__put");
  fs.writeFileSync(path.join(folder, "main.ts"), main + 'const key = "in-the-code" + ;');
  const link = /preview\/(\S+)/.exec((await call("addon", { action: "check", folder })).text)?.[1] ?? "";

  const page = await request("GET", "/api/previews/" + link, undefined, "");
  const text = await page.text();
  expect(parsed(text)).toMatchObject({ addon: { id: "p-own", process: { state: "up", notice: "with ***" } }, cards: [{ addon: "p-own", card: { title: "Mine", blocks: [{ text: "It is ***" }] } }] });
  expect(text).not.toContain("Other");
  expect(text).not.toContain("tok-of-mine");
  expect(text).not.toContain("in-the-code");
  setSystemTime(Date.now() + 3601e3);
  const late = await request("GET", "/api/previews/" + link, undefined, "");
  setSystemTime();
  expect(late.status).toBe(404);
});
