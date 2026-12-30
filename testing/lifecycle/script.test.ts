import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WIRE } from "../../protocol/app.ts";
import { chat, down, due, fake, gate, procs, ROOT, said, scheduled, script_call, tag, timers, token, Monland, until } from "../rig.ts";

afterAll(down);

type Json = Record<string, unknown>;

// monland run as a script signed in with secret, stdin given
async function monland(k: Monland, secret: string, args: string[], stdin = ""): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bun", path.join(ROOT, "ops/cli.ts"), ...args], { env: { ...(process.env as Record<string, string>), MONLAND_TOKEN: secret, MONLAND_URL: k.url }, stdin: new Response(stdin), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

// a turn of the mon's on a message sent now has begun: whatever was
// sent to it before is in its chat by then
async function settled(k: Monland, t: string): Promise<void> {
  await k.tell(t + ": settle");
  await until("its turn", async () => (await fake.seen(t + ": settle")).some((x) => x.model !== ""));
}

async function mon_add(k: Monland, name: string): Promise<string> {
  return String(((await k.api("POST", "/api/mons", { name, about: "Another mon.", prompt: "You are " + name + "." })).json.mon as Json).id);
}

test.concurrent("a token acts as its mon and nothing more: none, a stranger's or a revoked one is refused, it signs nothing else in, reaches no other mon's submons and calls only the scripts' tools", async () => {
  const k = await Monland.up();
  const t = tag();
  const other = await mon_add(k, "Other");
  const mine = await token(k, "mine");
  const theirs = await token(k, "theirs", other);
  const [s] = await k.submons({ task: t + ": work", name: "kept" });
  await s.status("done");

  expect((await script_call(k, "", "POST", "/api/script/notify", { text: "x" })).status).toBe(401);
  expect((await script_call(k, "monland_" + "0".repeat(43), "POST", "/api/script/notify", { text: "x" })).status).toBe(401);
  expect((await script_call(k, mine.secret, "GET", "/api/me")).status).toBe(401);
  expect((await script_call(k, mine.secret, "POST", "/api/submons/" + s.id + "/stop")).status).toBe(401);
  expect(await script_call(k, mine.secret, "POST", "/api/script/schedule", { message: "x", at: "2099-01-01 10:00", zone: "UTC" })).toEqual({ status: 409, json: { error: "No tool schedule for a script: message, submon, notify, browser__fetch." } });
  expect(await script_call(k, theirs.secret, "POST", "/api/script/submon", { action: "read", name: "kept" })).toEqual({ status: 409, json: { error: "You have no submon \"kept\". Yours: none." } });
  expect((await script_call(k, theirs.secret, "GET", "/api/script/submon/" + s.id)).status).toBe(404);
  expect((await script_call(k, mine.secret, "POST", "/api/script/submon", { action: "read", name: "kept" })).status).toBe(200);

  expect((await k.api("POST", "/api/tokens/" + mine.id + "/revoke", {})).status).toBe(200);
  expect((await script_call(k, mine.secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
  expect((await k.api("POST", "/api/mons/" + other + "/archive", {})).status).toBe(200);
  expect(await script_call(k, theirs.secret, "POST", "/api/script/submon", { action: "list" })).toEqual({ status: 403, json: { error: "Other is archived: restore it first." } });
});

test.concurrent("a script's message starts its mon's turn, as the script's; one to another mon says whose script it is", async () => {
  const k = await Monland.up();
  const t = tag();
  const other = await mon_add(k, "Other");
  const { secret } = await token(k, "nightly");

  expect(await monland(k, secret, ["message", "Monland", t + ": the backup is done"])).toEqual({ code: 0, out: "Sent to Monland.\n", err: "" });
  expect(await monland(k, secret, ["message", "Other", "-"], t + ": hello there")).toEqual({ code: 0, out: "Sent to Other.\n", err: "" });

  await until("its mon's turn on it", async () => (await fake.seen(t + ": the backup is done")).some((x) => x.model !== ""));
  expect((await chat(k)).filter((m) => m.kind === "work").map((m) => m.text)).toEqual(["[Script nightly] " + t + ": the backup is done"]);
  await until("the other's", async () => await said(k, "[Script nightly] Monland's script, " + t + ": hello there", other) === 1);
});

test.concurrent("submon start --wait prints its result; one a script starts reports to no one unless asked to, and one stopped while waited on exits 1", async () => {
  const k = await Monland.up();
  const t = tag();
  const { secret } = await token(k, "jobs");
  await fake.next(t + ": quiet", { what: "reply", text: "quiet-" + t });
  await fake.next(t + ": loud", { what: "reply", text: "loud-" + t });
  await fake.next(t + ": slow", { what: "stall", ms: 25000 });

  const quiet = await monland(k, secret, ["submon", "start", "--wait", "--name", "quiet", "--model", "haiku-7.1", "--task", "-"], t + ": quiet");
  expect([quiet.code, quiet.out]).toEqual([0, "quiet-" + t + "\n"]);
  const loud = await monland(k, secret, ["submon", "start", "--wait", "--name", "loud", "--model", "haiku-7.1", "--report", "mon", "--task", "-"], t + ": loud");
  expect([loud.code, loud.out]).toEqual([0, "loud-" + t + "\n"]);
  await until("loud's done wake", async () => await said(k, "[Submon loud] done: loud-" + t) === 1);
  expect(await said(k, "[Submon quiet]")).toBe(0);

  const slow = monland(k, secret, ["submon", "start", "--wait", "--name", "slow", "--model", "haiku-7.1", "--task", "-"], t + ": slow");
  await until("slow at work", async () => (await fake.seen(t + ": slow")).length > 0);
  expect((await monland(k, secret, ["submon", "stop", "slow"])).code).toBe(0);
  const stopped = await slow;
  expect([stopped.code, stopped.out, stopped.err.split("\n").at(-2)]).toEqual([1, "", "monland: slow stopped: "]);
});

test.concurrent("an ephemeral submon is archived once its run is over, its folder and its transcript removed, its record kept", async () => {
  const k = await Monland.up();
  const t = tag();
  const { secret } = await token(k, "eph");
  await fake.next(t + ": brief", { what: "reply", text: "kept-" + t });

  const r = await script_call(k, secret, "POST", "/api/script/submon", { action: "start", tasks: [{ task: t + ": brief", name: "eph", model: "haiku-7.1", ephemeral: true }] });
  const id = String(((r.json.started as Json[])[0]).id);
  const page = await until("its archive", async () => {
    const p = (await k.api("GET", "/api/submons/" + id)).json;
    return p.archived === true ? p : null;
  });
  expect([page.status, (page.runs as Json[])[0].result]).toEqual(["done", "kept-" + t]);
  expect(fs.existsSync(String(page.worktree))).toBe(false);
  const projects = path.join(k.home, ".claude", "projects");
  expect(fs.readdirSync(projects).filter((f) => f.endsWith("-sessions-eph"))).toEqual([]);
  expect(String((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).json.text).split("\n")[0]).toBe("You have no submons.");
});

test.concurrent("a bare submon is told its brief and how to report, and offered no tool of Monland's but its todo list; one with only pins gets its mon's pins, not another mon's, and no devices; none gets the instructions for all mons, with its view or without", async () => {
  const k = await Monland.up();
  const t = tag();
  expect((await k.api("POST", "/api/mons", { name: "Other", about: "Another mon.", prompt: "You are Other." })).status).toBe(200);
  expect((await k.api("POST", "/api/instructions", { prompt: "rule-" + t })).status).toBe(200);
  await fake.next(t + ": pin", { what: "tool", calls: [["pin", { action: "add", text: "pin-" + t, from: 0 }], ["pin", { action: "add", text: "other-" + t, for: ["Other"], from: 0 }]] });
  await k.tell(t + ": pin");
  await until("the pins", async () => {
    const pins = JSON.stringify((await k.api("GET", "/api/pins")).json);
    return pins.includes("pin-" + t) && pins.includes("other-" + t);
  });
  const { secret } = await token(k, "lean");
  const start = (name: string, parts: string[]) => script_call(k, secret, "POST", "/api/script/submon", { action: "start", tasks: [{ task: t + ": " + name, name, model: "haiku-7.1", parts }] });
  expect((await start("bare", [])).status).toBe(200);
  expect((await start("pinned", ["pins"])).status).toBe(200);
  expect((await start("viewed", ["view", "pins"])).status).toBe(200);

  type Body = { system: unknown; messages: unknown; tools?: Array<{ name: string }> };
  const bare = await until("the bare one's call", async () => (await fake.body(t + ": bare")) as Body | null);
  const pinned = await until("the pinned one's call", async () => (await fake.body(t + ": pinned")) as Body | null);
  const viewed = await until("the viewed one's call", async () => (await fake.body(t + ": viewed")) as Body | null);
  const monland = (b: Body) => (b.tools ?? []).map((x) => x.name).filter((n) => n.startsWith("mcp__monland__"));
  const prompt = (name: string) => JSON.stringify(fs.readFileSync(path.join(ROOT, "prompts", name + ".md"), "utf8").trim()).slice(1, -1);
  const devices = prompt("devices").split("\\n")[0];
  expect(JSON.stringify(bare.system)).toContain(prompt("submon").split("\\n")[0]);
  expect(JSON.stringify(bare.system)).not.toContain("pin-" + t);
  const first = (bare.messages as Array<{ content: Array<{ type: string; text?: string }> }>)[0].content;
  expect(first.flatMap((c) => (c.type === "text" && c.text?.startsWith("<system-reminder>") !== true ? [c.text?.trim()] : []))).toEqual([t + ": bare"]);
  expect(monland(bare)).toEqual(["mcp__monland__todo__steps"]);
  expect(JSON.stringify(pinned.system)).toContain("pin-" + t);
  expect(JSON.stringify(pinned.system)).not.toContain("other-" + t);
  expect([bare, pinned, viewed].map((b) => JSON.stringify([b.system, b.messages]).includes("rule-" + t))).toEqual([false, false, false]);
  expect(JSON.stringify(pinned.messages)).not.toContain(devices);
  expect(monland(pinned)).toEqual(["mcp__monland__todo__steps"]);
});

test.concurrent("a script's notification reaches the owner's browsers through their push service, encrypted to each", async () => {
  const k = await Monland.up();
  const t = tag();
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = "https://push.example.net/sub-" + t;
  expect((await k.api("POST", "/api/webpush", { endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } })).status).toBe(200);
  const { secret } = await token(k, "alerts");

  expect(await monland(k, secret, ["notify", "alert-" + t, "--url", "ftp://example.com/page"])).toEqual({ code: 1, out: "", err: "monland: url is a path of this app (/m/…) or an http(s) address.\n" });
  expect(await monland(k, secret, ["notify", "alert-" + t, "--url", "https://example.com/page"])).toEqual({ code: 0, out: "Sent to the user's notifications.\n", err: "" });
  const [push] = await until("its push", async () => (await fake.pushes("/sub-" + t)).at(0) && (await fake.pushes("/sub-" + t)));
  expect(push.headers["content-encoding"]).toBe("aes128gcm");
  expect(JSON.parse(decrypt(Buffer.from(push.body, "base64"), ua, auth))).toEqual({ text: "alert-" + t, title: "Monland", url: "https://example.com/page", tag: "notify-" + k.mon });
  expect(await fake.pushes("/sub-" + t)).toHaveLength(1);
});

test.concurrent("one more getting in is told by a notification and on the open pages of each browser but the one that said yes, and to no computer", async () => {
  const k = await Monland.up();
  const t = tag();
  const signed = await fetch(k.url + "/auth", { method: "POST", redirect: "manual", body: new URLSearchParams({ code: k.code(), to: "/" }) });
  const other = signed.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("monland=")) ?? "";
  const box = await k.asks("the device attic-pc");
  await k.let_in(box.t, box.code);
  const { sent } = await link(k, "attic-pc", box.key);
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const heard: Record<string, string[]> = { yes: [], other: [] };
  for (const [name, cookie] of [["yes", k.cookie], ["other", other]]) {
    const body = JSON.stringify({ endpoint: "https://push.example.net/sub-" + name + t, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } });
    expect((await fetch(k.url + "/api/webpush", { method: "POST", headers: { cookie }, body })).status).toBe(200);
    k.link("", { cookie }).onmessage = (m) => heard[name].push(String(m.data));
    await until("its page's link", () => heard[name].length > 0);
  }

  const late = await k.asks("the device barn-pc");
  await k.let_in(late.t, late.code);
  const text = "barn-pc is signed in now. Not you? Sign it out in Settings.";
  const note = JSON.stringify({ $: "note", text });
  await until("the note", () => heard.other.includes(note));
  const [push] = await until("the push", async () => (await fake.pushes("/sub-other" + t)).at(0) && (await fake.pushes("/sub-other" + t)));
  expect(JSON.parse(decrypt(Buffer.from(push.body, "base64"), ua, auth))).toEqual({ text, title: "Monland", url: "/settings", tag: "monland-login" });
  await Bun.sleep(300);
  expect([heard.yes.includes(note), sent.some((m) => m.$ === "note"), (await fake.pushes("/sub-yes" + t)).length]).toEqual([false, false, 0]);
});

// a push's body decrypted with its browser's keys (RFC 8291 3.4, RFC 8188 2)
function decrypt(body: Buffer, ua: crypto.ECDH, auth: Buffer): string {
  const hmac = (key: Buffer, data: Buffer) => crypto.createHmac("sha256", key).update(data).digest();
  const salt = body.subarray(0, 16);
  const as = body.subarray(21, 21 + body[20]);
  const record = body.subarray(21 + body[20]);
  const ikm = hmac(hmac(auth, ua.computeSecret(as)), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const decipher = crypto.createDecipheriv("aes-128-gcm", hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
  decipher.setAuthTag(record.subarray(-16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, -16)), decipher.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString("utf8");
}

type Link = { sent: Json[]; say: (msg: Json, id?: string | null) => Promise<Json> };

async function link(k: Monland, name: string, signin: string): Promise<Link> {
  const sent: Json[] = [];
  const ws = new WebSocket(k.url.replace("http", "ws") + "/ws?wire=" + WIRE + "&tab=" + crypto.randomUUID() + "&device=" + name, { headers: { authorization: "Bearer " + signin } } as unknown as string[]);
  ws.onmessage = (m) => String(m.data).startsWith("{") && sent.push(JSON.parse(String(m.data)) as Json);
  await until("its link", () => sent.length > 0);
  return {
    sent,
    say: async (msg, id = crypto.randomUUID()) => {
      ws.send(JSON.stringify(id === null ? msg : { id, ...msg }));
      return await until("its ack", () => sent.find((m) => m.$ === "ack" && m.id === (id ?? "")));
    },
  };
}

test.concurrent("a run timer runs its command on its device as a job, with a token of its mon's that dies with the run, and wakes no one by itself", async () => {
  const k = await Monland.up();
  const t = tag();
  await k.device("box");
  const kept = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "run-")), "token");
  const id = await scheduled(k, t, "echo \"$MONLAND_TOKEN\" > " + kept + " && bun " + path.join(ROOT, "ops/cli.ts") + " message Monland " + t + "-ran");
  await due(k, id);

  await until("the script's message", async () => await said(k, "[Script timer " + id + "] " + t + "-ran") === 1);
  const secret = fs.readFileSync(kept, "utf8").trim();
  await until("its token revoked", async () => (await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status === 401);
  await settled(k, t);
  expect((await chat(k)).filter((m) => m.kind === "work").map((m) => m.text)).toEqual(["[Script timer " + id + "] " + t + "-ran"]);
});

test.concurrent("a run timer's run its device is offline for runs once the device is back", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  const ran = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "run-")), "ran");
  const id = await scheduled(k, t, "touch " + ran);
  await box.kill();
  await due(k, id);

  await until("its run owed", () => timers(k)[0].run.owed !== null);
  await Bun.sleep(1000);
  expect(fs.existsSync(ran)).toBe(false);
  box.start();
  await until("its run", () => fs.existsSync(ran));
  await until("its run no longer owed", () => timers(k)[0].run.owed === null);
});

// the timer's failures in a row come to n as saved, watched closely, so
// that the server killed next dies right after the save
async function failed(k: Monland, n: number): Promise<void> {
  for (const end = Date.now() + 20000; Date.now() < end; await Bun.sleep(1)) {
    if (timers(k)[0]?.run.failed === n) {
      return;
    }
  }
  throw new Error("timed out waiting for failure " + n);
}

test.concurrent("a run timer whose runs keep failing tells its mon once, though the server dies as the failure that tells it is saved", async () => {
  const k = await Monland.up();
  const t = tag();
  await k.device("box");
  const id = await scheduled(k, t, "echo " + t + "-broke; exit 3", { failures: 1 });
  await due(k, id);
  await failed(k, 1);
  await due(k, id);
  await failed(k, 2);

  await until("its mon told", async () => await said(k, "[Timer " + id + "]") === 1);
  await settled(k, t);
  const told = (await chat(k)).filter((m) => m.kind === "work" && m.text.startsWith("[Timer " + id + "]"));
  expect([told.length, told[0].text.includes(t + "-broke")]).toEqual([1, true]);
});

test.concurrent("monland token makes a token on the server's computer, shown once, lists it by its mon and revokes it", async () => {
  const k = await Monland.up();
  const cli = (...args: string[]) => {
    const r = Bun.spawnSync(["bun", path.join(ROOT, "ops/cli.ts"), "token", ...args], { env: k.env() });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const made = cli("create", "--mon", "Monland", "--name", "backup-check");
  const secret = /monland_\S+/.exec(made.out)?.[0] ?? "";
  const id = /^Token ([0-9a-f]{8}) for Monland \(backup-check\)/.exec(made.out)?.[1] ?? "";
  expect([made.code, id.length, secret.length > 40]).toEqual([0, 8, true]);
  expect(cli("list").out).toStartWith(id + "  Monland         backup-check");
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
  expect(cli("create", "--mon", "Nobody")).toMatchObject({ code: 1, err: "monland: No mon \"Nobody\": one of Monland.\n" });

  expect(cli("revoke", id)).toMatchObject({ code: 0, out: "Revoked " + id + ".\n" });
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
});

type Run = { id: string; request: { cwd: string; input: { tag: string; env: { MONLAND_TOKEN: string } } } };

// the runs of run timers the server sent a link
function runs(l: Link): Run[] {
  return l.sent.filter((m) => m.$ === "request" && (m.request as Json).name === "run") as Run[];
}

// a run timer's run sent to device box, which a scripted link stands for:
// the timer's id, box's sign-in, its link and the run
async function sent(k: Monland): Promise<{ id: string; signin: string; box: Link; run: Run }> {
  const device = await k.device("box");
  const signin = String((JSON.parse(fs.readFileSync(path.join(device.home, ".config", "monland", "device.json"), "utf8")) as Json).token);
  const id = await scheduled(k, tag(), "sleep 600");
  await device.kill();
  await due(k, id);
  const box = await link(k, "box", signin);
  await box.say({ $: "running", jobs: [] });
  return { id, signin, box, run: await until("its run", () => runs(box)[0]) };
}

// a run timer's run sent to box, and the server started again owing the
// next: box's sign-in, and what box runs while the first run still runs
async function owed_while_running(k: Monland): Promise<{ signin: string; still: Json[] }> {
  const { id, signin, run } = await sent(k);
  await due(k, id);
  return { signin, still: [{ id: "j1", request: run.id, mon: run.request.cwd, command: "sleep 600", since: Date.now(), tag: run.request.input.tag }] };
}

test.concurrent("a run its device answers it couldn't start is over: its token revoked", async () => {
  const k = await Monland.up();
  const { box, run } = await sent(k);
  const secret = run.request.input.env.MONLAND_TOKEN;
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);

  await box.say({ $: "out", request: run.id, out: { text: "ENOENT: no such file or directory, mkdir", fail: true } });
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
});

test.concurrent("a device's word that a run ended is refused without an id to take it once by, and taken with one", async () => {
  const k = await Monland.up();
  const { box, run } = await sent(k);
  const secret = run.request.input.env.MONLAND_TOKEN;
  const done = { $: "done", mon: run.request.cwd, text: "[Job j1] box: ended", tag: run.request.input.tag, ok: true };

  expect((await box.say(done, null)).error).toContain("id");
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
  expect((await box.say(done)).error).toBeUndefined();
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
});

test.concurrent("a run timer's run waits for its device to say what it runs, and while its last still runs is skipped", async () => {
  const k = await Monland.up();
  const { signin, still } = await owed_while_running(k);
  const box = await link(k, "box", signin);

  // another device's word on what it runs starts the runs owed
  await (await link(k, "other", signin)).say({ $: "running", jobs: [] });
  await box.say({ $: "running", jobs: still });
  await until("the run owed settled", () => timers(k)[0].run.owed === null);
  expect(runs(box)).toEqual([]);
});

test.concurrent("a run still running past the week its token lives is not started a second time", async () => {
  const k = await Monland.up();
  const { signin, still } = await owed_while_running(k);
  const box = await link(k, "box", signin);
  const db = new Database(path.join(k.dir, "monland.db"));
  db.run("update tokens set made = made - 8 * 864e5 where kind = 'run'");
  db.close();
  // a token made drops the runs' tokens past their week
  await token(k, "later");

  await box.say({ $: "running", jobs: still });
  await until("the run owed settled", () => timers(k)[0].run.owed === null);
  expect(runs(box)).toEqual([]);
});

test.concurrent("a run's token lives while its command does, through its device and the server killed and started again, and is revoked once the command is cut off", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const id = await scheduled(k, t, "echo \"$MONLAND_TOKEN\" > " + dir + "/token; until [ -f " + dir + "/go ]; do sleep 0.05; done");
  await due(k, id);
  await until("its run", () => fs.existsSync(dir + "/token") && fs.readFileSync(dir + "/token", "utf8").trim() !== "");
  const secret = fs.readFileSync(dir + "/token", "utf8").trim();
  const status = async () => (await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status;
  await box.kill();
  await k.kill();
  await k.start();
  await k.login();
  box.start();
  await until("the run listed again", async () => (await k.state()).bg.length === 1);
  expect(await status()).toBe(200);

  box.end();
  box.start();
  await until("its token revoked", async () => await status() === 401, 25000);
});

test.concurrent("a run timer's run goes on when its device process is killed, and the next one due meanwhile is skipped, so it's the only copy", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const started = () => fs.readFileSync(dir + "/pids", "utf8").split("\n").filter(Boolean).map(Number);
  const id = await scheduled(k, t, "echo $$ >> " + dir + "/pids; " + gate(dir + "/go"));
  await due(k, id);
  await until("its run", () => fs.existsSync(dir + "/pids") && started().length === 1);
  await box.kill();
  await due(k, id);
  await until("the next run owed", () => timers(k)[0].run.owed !== null);
  box.start();

  await until("the next run skipped", () => timers(k)[0].run.owed === null);
  expect(started()).toHaveLength(1);
  expect(procs().some((p) => p.pid === started()[0])).toBe(true);
  fs.writeFileSync(dir + "/go", "");
});

test.concurrent("a once run timer's one run that fails tells its mon at once", async () => {
  const k = await Monland.up();
  const t = tag();
  await k.device("box");
  const id = await scheduled(k, t, "echo " + t + "-broke; exit 3", { cron: undefined, at: "2099-01-01 10:00" });
  await due(k, id);

  await until("its mon told", async () => await said(k, "[Timer " + id + "]") === 1);
  await until("the timer gone", () => timers(k).length === 0);
  expect((await chat(k)).find((m) => m.text.startsWith("[Timer " + id + "]"))?.text).toContain(t + "-broke");
});

test.concurrent("a device's sign-in, which a mon may read on its computer, can't make or revoke a script's token", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  const signin = String((JSON.parse(fs.readFileSync(path.join(box.home, ".config", "monland", "device.json"), "utf8")) as Json).token);
  const made = await token(k, "kept");
  const as_device = (p: string, body: Json) => fetch(k.url + p, { method: "POST", headers: { authorization: "Bearer " + signin, "content-type": "application/json" }, body: JSON.stringify(body) });

  expect((await as_device("/api/tokens", { mon: k.mon, name: "stolen" })).status).toBe(403);
  expect((await as_device("/api/tokens/" + made.id + "/revoke", {})).status).toBe(403);
  expect((await script_call(k, made.secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
});

test.concurrent("a run's token stays while its device is away, though another device takes its name after a restart", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const id = await scheduled(k, t, "echo \"$MONLAND_TOKEN\" > " + dir + "/token; until [ -f " + dir + "/go ]; do sleep 0.05; done");
  await due(k, id);
  await until("its run", () => fs.existsSync(dir + "/token") && fs.readFileSync(dir + "/token", "utf8").trim() !== "");
  const secret = fs.readFileSync(dir + "/token", "utf8").trim();
  const other = await k.device("box");
  await Promise.all([box.kill(), other.kill()]);
  await k.kill();
  await k.start();
  other.forget();
  other.start();
  await until("the other device back, as box", () => other.used());

  await Bun.sleep(1000);
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
  fs.writeFileSync(dir + "/go", "");
});

test.concurrent("a run's token stays while its device is away, though another device of the same sign-in links", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const id = await scheduled(k, t, "echo \"$MONLAND_TOKEN\" > " + dir + "/token; until [ -f " + dir + "/go ]; do sleep 0.05; done");
  await due(k, id);
  await until("its run", () => fs.existsSync(dir + "/token") && fs.readFileSync(dir + "/token", "utf8").trim() !== "");
  const secret = fs.readFileSync(dir + "/token", "utf8").trim();
  const lab = await k.twin(box, "lab");
  await Promise.all([box.kill(), lab.kill()]);
  await k.kill();
  await k.start();
  lab.forget();
  lab.start();
  await until("lab back", () => lab.used());

  await Bun.sleep(1000);
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
  fs.writeFileSync(dir + "/go", "");
});
