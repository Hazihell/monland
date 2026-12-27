import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import type { AddonRow } from "../../protocol/addon.ts";
import type { Waiting } from "../../protocol/app.ts";
import { built, example } from "../addons.ts";
import { chrome } from "../browsing.ts";
import { chat, down, fake, git, last_before_addons, Monland, procs, ROOT, said, tag, until } from "../rig.ts";

afterAll(down);

const SECRET = "hunter2-of-the-vpn";

function old_example(id: string): string {
  const dir = example(id);
  git(dir, "mv", "addon.json", "extension.json");
  git(dir, "-c", "user.email=test@example.com", "-c", "user.name=test", "commit", "-qm", "old");
  return dir;
}

function site() {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => new Response("cookies: " + (req.headers.get("cookie") ?? "none"), { headers: new URL(req.url).pathname === "/in" ? [["set-cookie", "day=kept-a-day; Max-Age=86400"], ["set-cookie", "session=kept-open"]] : [] }) });
  return { at: "http://127.0.0.1:" + server.port, stop: () => server.stop(true) };
}

async function uses(k: Monland, tool: string, input: object, text: string): Promise<string> {
  const [t, before] = [tag(), (await chat(k)).length];
  await fake.next(t + ": go", { what: "tool", calls: [[tool, input]] });
  await k.tell(t + ": go");
  return await until(tool + " to answer " + text, async () => (await chat(k)).slice(before).flatMap((m) => (m.kind === "tool" ? [m.text.slice(m.text.indexOf("\n") + 1)] : [])).find((said) => said.includes(text)));
}

async function asked(k: Monland, title: string): Promise<string> {
  await uses(k, "secrets__ask", { title, why: "To connect.", secrets: [{ name: "VPN", label: "Password" }] }, "The user has the card");
  return await until("the card " + title, () => card(k, title));
}

async function card(k: Monland, title: string): Promise<string | undefined> {
  const waiting: Waiting[] = (await k.team()).flatMap((mon) => mon.waiting);
  return waiting.find((w): w is Extract<Waiting, { $: "card" }> => w.$ === "card" && w.title === title)?.key;
}

function add_saved_but_untold(addons: string, mon: string, title: string, file: string): void {
  const waiting = path.join(addons, "secrets", "data", "waiting.json");
  const jobs: unknown = JSON.parse(fs.readFileSync(waiting, "utf8"));
  fs.writeFileSync(waiting, JSON.stringify([...(jobs as object[]), { key: crypto.randomUUID(), mon, title, why: "", secrets: [], said: "the user saved it, for 24 hours:\n" + file, files: [file] }]));
}

function left_running(dir: string): number[] {
  return procs().map((p) => p.pid).filter((pid) => {
    try {
      return fs.readFileSync("/proc/" + pid + "/environ", "utf8").split("\0").some((line) => line.startsWith("MONLAND_HOLD=" + dir + "/"));
    } catch {
      return false;
    }
  });
}

test.concurrent("the built program takes over all that an install kept while addons were extensions: settings, secrets, sign-ins, an open card, saved files, one off and one in dev, and ends what still ran", async () => {
  const [k, shop] = [await Monland.up({}, last_before_addons()), site()];
  const [was, now] = [path.join(k.dir, "extensions"), path.join(k.dir, "addons")];
  for (const id of ["kept", "quiet"]) {
    expect((await k.api("POST", "/api/extensions", { url: old_example(id) })).status).toBe(200);
  }
  await k.api("POST", "/api/extensions/kept/settings", { set: { greeting: "hey", token: "tok-1" } });
  await uses(k, "kept__say", { line: JSON.stringify({ $: "save", id: "r", name: "door", value: "4711", guarded: false }) }, '"id":"r","ok":true');
  await k.api("POST", "/api/extensions/quiet", { do: "off" });
  const folder = path.join(k.home, "mine");
  await uses(k, "extension", { action: "new", folder }, folder + " has a working extension");
  await uses(k, "extension", { action: "dev", folder }, "mine: up, in dev from " + folder);
  await k.api("POST", "/api/extensions/browser/settings", { set: { program: chrome() } });
  await uses(k, "browser__open", { url: shop.at + "/in" }, "cookies: none");
  expect(await k.api("POST", "/api/extensions/secrets/cards/" + await asked(k, "Office VPN"), { action: "save", values: { VPN: SECRET } })).toMatchObject({ status: 200 });
  const file = await until("the file told", async () => /\/\S+\/extensions\/\S+\/VPN/.exec((await chat(k)).map((m) => m.text).join("\n"))?.[0]);
  const open = await asked(k, "Home VPN");
  const states = ["kept", "quiet", "mine", "browser"].map((id) => fs.readFileSync(path.join(was, id, "state.json"), "utf8"));
  const t = tag();
  await fake.next(t + ": go", { what: "tool", calls: [["kept__slow", {}]] });
  await k.tell(t + ": go");
  await until("a process that outlives its own", () => fs.existsSync(path.join(was, "kept", "data", "helper")));

  await k.kill();
  expect(left_running(was)).not.toEqual([]);
  add_saved_but_untold(was, k.mon, "Lab VPN", file);
  k.root = ROOT;
  k.built = built(path.join(ROOT, "addons/browser"), path.join(ROOT, "addons/secrets"));
  await k.start();

  expect(left_running(was)).toEqual([]);
  expect(fs.existsSync(was)).toBe(false);
  expect(["kept", "quiet", "mine"].map((id) => fs.readFileSync(path.join(now, id, "state.json"), "utf8"))).toEqual(states.slice(0, 3));
  await until("the untold told, with where its file is now", async () => await said(k, "[Addon secrets] \"Lab VPN\": the user saved it, for 24 hours:\n" + file.replace("/extensions/", "/addons/")) === 1);
  expect(fs.readFileSync(file.replace("/extensions/", "/addons/"), "utf8")).toBe(SECRET);
  expect(await until("the open card", () => card(k, "Home VPN"))).toBe(open);
  await k.api("POST", "/api/addons/secrets/cards/" + open, { action: "save", values: { VPN: SECRET } });
  await until("the open card's file told", async () => await said(k, "[Addon secrets] \"Home VPN\": the user saved it") === 1);

  const text = tag();
  expect(await uses(k, "kept__echo", { text }, "hey | " + text)).toContain("token of 5");
  await uses(k, "kept__say", { line: JSON.stringify({ $: "read", id: "r", name: "door", mon: k.mon, why: "" }) }, '"value":"4711"');
  await uses(k, "mine__greet", { who: "Ana" }, "Hello, Ana!");
  expect(await uses(k, "browser__open", { url: shop.at + "/back" }, "cookies: day")).toContain("day=kept-a-day; session=kept-open");
  const rows = ((await k.api("GET", "/api/addons")).json as { addons: AddonRow[] }).addons;
  expect(rows.map(({ id, on, broken, dev, shipped }) => [id, on, broken, dev?.from ?? null, shipped])).toEqual([["browser", true, null, null, true], ["kept", true, null, null, false], ["mine", true, null, folder, false], ["quiet", false, null, null, false], ["secrets", true, null, null, true]]);
  void shop.stop();
}, 90000);

test.concurrent("a server killed in the middle of taking the old folder over leaves it whole, and the next start takes all of it", async () => {
  const k = await Monland.up();
  await k.kill();
  const [was, now] = [path.join(k.dir, "extensions"), path.join(k.dir, "addons")];
  fs.renameSync(now, was);
  const manifest = JSON.stringify({ protocol: 1, id: "plain", name: "Plain", about: "It has no program.", tools: [], settings: [] });
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(was, file)), { recursive: true });
    fs.writeFileSync(path.join(was, file), text);
  };
  put("plain/state.json", JSON.stringify({ on: true, url: "/repos/plain", commit: "c1" }));
  put("plain/code/extension.json", manifest);
  put("plain/data/notes", "mine");
  // reading a pipe nobody writes to holds the start there
  const waiting = path.join(was, "secrets", "data", "waiting.json");
  fs.rmSync(waiting, { force: true });
  Bun.spawnSync(["mkfifo", waiting]);
  k.proc = k.spawn();
  await until("the first half done", () => fs.existsSync(path.join(was, "plain", "code", "addon.json")));
  await k.kill();

  expect([fs.existsSync(now), fs.readFileSync(path.join(was, "plain", "code", "extension.json"), "utf8"), fs.readFileSync(path.join(was, "plain", "data", "notes"), "utf8")]).toEqual([false, manifest, "mine"]);
  fs.rmSync(waiting);
  await k.start();
  expect([fs.existsSync(was), fs.readFileSync(path.join(now, "plain", "data", "notes"), "utf8")]).toEqual([false, "mine"]);
  expect((await k.api("GET", "/api/addons")).json).toMatchObject({ addons: [{ id: "browser" }, { id: "plain", on: true, broken: null, commit: "c1" }, { id: "secrets", on: true }, { id: "this-pc", on: true }] });
});

test.concurrent("with both folders there the addons are used, the old folder is left as it is, and what still ran from it is ended", async () => {
  const k = await Monland.up();
  await k.kill();
  const was = path.join(k.dir, "extensions");
  fs.mkdirSync(path.join(was, "plain"), { recursive: true });
  fs.writeFileSync(path.join(was, "plain", "state.json"), '{"on":true}');
  const saved = (dir: string, ago: number) => path.join(dir, "secrets", "data", "nobackup", Date.now() - ago * 3600e3 + "-abc", "VPN");
  const [old, fresh] = [25, 1].map((ago) => saved(was, ago));
  const copied = saved(was, 2);
  for (const file of [old, fresh, copied, copied.replace("/extensions/", "/addons/")]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SECRET);
  }
  const left = Bun.spawn(["sleep", "600"], { env: { ...process.env, MONLAND_HOLD: path.join(was, "plain") } });
  await until("it to run", () => left_running(was).length === 1);
  await k.start();

  expect(await left.exited).not.toBe(0);
  expect(fs.readFileSync(path.join(was, "plain", "state.json"), "utf8")).toBe('{"on":true}');
  expect((await k.api("GET", "/api/addons")).json).toMatchObject({ addons: [{ id: "browser" }, { id: "secrets" }, { id: "this-pc" }] });
  await until("the private file past 24 hours deleted", () => ![old, old.replace("/extensions/", "/addons/")].some((file) => fs.existsSync(file)));
  expect([fresh, copied].map((file) => fs.readFileSync(file.replace("/extensions/", "/addons/"), "utf8"))).toEqual([SECRET, SECRET]);
  expect(fs.existsSync(copied)).toBe(false);
});

test.concurrent("an addon whose manifest can't be read stays as broken as it was, and the others are taken over", async () => {
  const k = await Monland.up();
  await k.kill();
  const [was, now] = [path.join(k.dir, "extensions"), path.join(k.dir, "addons")];
  fs.renameSync(now, was);
  for (const id of ["odd", "plain"]) {
    fs.mkdirSync(path.join(was, id, "code"), { recursive: true });
    fs.writeFileSync(path.join(was, id, "state.json"), JSON.stringify({ on: true, url: "/repos/" + id, commit: "c1" }));
  }
  fs.symlinkSync("gone.json", path.join(was, "odd", "code", "extension.json"));
  fs.writeFileSync(path.join(was, "plain", "code", "extension.json"), JSON.stringify({ protocol: 1, id: "plain", name: "Plain", about: "It has no program.", tools: [], settings: [] }));
  await k.start();
  expect((await k.api("GET", "/api/addons")).json).toMatchObject({ addons: [{ id: "browser" }, { id: "odd", broken: "it has no addon.json" }, { id: "plain", broken: null }, { id: "secrets" }, { id: "this-pc" }] });
});
