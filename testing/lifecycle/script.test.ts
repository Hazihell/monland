import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WIRE } from "../../protocol/app.ts";
import { chat, down, fake, gate, procs, ROOT, said, tag, Monhive, until } from "../rig.ts";

afterAll(down);

type Json = Record<string, unknown>;

// a token made in the app's settings for mon, its secret and id
async function token(k: Monhive, name: string, mon = k.mon): Promise<{ secret: string; id: string }> {
  const r = await k.api("POST", "/api/tokens", { mon: mon, name });
  return { secret: String(r.json.secret), id: String(r.json.id) };
}

// a script's call signed with secret ("": none)
async function script_call(k: Monhive, secret: string, method: string, p: string, body?: Json): Promise<{ status: number; json: Json }> {
  const res = await fetch(k.url + p, { method, headers: { ...(secret === "" ? {} : { authorization: "Bearer " + secret }), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

// monhive run as a script signed in with secret, stdin given
async function monhive(k: Monhive, secret: string, args: string[], stdin = ""): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bun", path.join(ROOT, "ops/cli.ts"), ...args], { env: { ...(process.env as Record<string, string>), MONHIVE_TOKEN: secret, MONHIVE_URL: k.url }, stdin: new Response(stdin), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

// a turn of the mon's on a message sent now has begun: whatever was
// sent to it before is in its chat by then
async function settled(k: Monhive, t: string): Promise<void> {
  await k.tell(t + ": settle");
  await until("its turn", async () => (await fake.seen(t + ": settle")).some((x) => x.model !== ""));
}

async function mon_add(k: Monhive, name: string): Promise<string> {
  return String(((await k.api("POST", "/api/mons", { name, about: "Another mon.", prompt: "You are " + name + "." })).json.mon as Json).id);
}

test.concurrent("a token acts as its mon and nothing more: none, a stranger's or a revoked one is refused, it signs nothing else in, reaches no other mon's submons and calls only the scripts' tools", async () => {
  const k = await Monhive.up();
  const t = tag();
  const other = await mon_add(k, "Other");
  const mine = await token(k, "mine");
  const theirs = await token(k, "theirs", other);
  const [s] = await k.submons({ task: t + ": work", name: "kept" });
  await s.status("done");

  expect((await script_call(k, "", "POST", "/api/script/notify", { text: "x" })).status).toBe(401);
  expect((await script_call(k, "monhive_" + "0".repeat(43), "POST", "/api/script/notify", { text: "x" })).status).toBe(401);
  expect((await script_call(k, mine.secret, "GET", "/api/me")).status).toBe(401);
  expect((await script_call(k, mine.secret, "POST", "/api/submons/" + s.id + "/stop")).status).toBe(401);
  expect(await script_call(k, mine.secret, "POST", "/api/script/schedule", { message: "x", at: "2099-01-01 10:00", zone: "UTC" })).toEqual({ status: 409, json: { error: "No tool schedule for a script: message, submon, notify." } });
  expect(await script_call(k, theirs.secret, "POST", "/api/script/submon", { action: "read", name: "kept" })).toEqual({ status: 409, json: { error: "You have no submon \"kept\". Yours: none." } });
  expect((await script_call(k, theirs.secret, "GET", "/api/script/submon/" + s.id)).status).toBe(404);
  expect((await script_call(k, mine.secret, "POST", "/api/script/submon", { action: "read", name: "kept" })).status).toBe(200);

  expect((await k.api("POST", "/api/tokens/" + mine.id + "/revoke", {})).status).toBe(200);
  expect((await script_call(k, mine.secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
  expect((await k.api("POST", "/api/mons/" + other + "/archive", {})).status).toBe(200);
  expect(await script_call(k, theirs.secret, "POST", "/api/script/submon", { action: "list" })).toEqual({ status: 403, json: { error: "Other is archived: restore it first." } });
});

test.concurrent("a script's message starts its mon's turn, as the script's; one to another mon says whose script it is", async () => {
  const k = await Monhive.up();
  const t = tag();
  const other = await mon_add(k, "Other");
  const { secret } = await token(k, "nightly");

  expect(await monhive(k, secret, ["message", "Monhive", t + ": the backup is done"])).toEqual({ code: 0, out: "Sent to Monhive.\n", err: "" });
  expect(await monhive(k, secret, ["message", "Other", "-"], t + ": hello there")).toEqual({ code: 0, out: "Sent to Other.\n", err: "" });

  await until("its mon's turn on it", async () => (await fake.seen(t + ": the backup is done")).some((x) => x.model !== ""));
  expect((await chat(k)).filter((m) => m.kind === "work").map((m) => m.text)).toEqual(["[Script nightly] " + t + ": the backup is done"]);
  await until("the other's", async () => await said(k, "[Script nightly] Monhive's script, " + t + ": hello there", other) === 1);
});

test.concurrent("submon start --wait prints its result; one a script starts reports to no one unless asked to, and one stopped while waited on exits 1", async () => {
  const k = await Monhive.up();
  const t = tag();
  const { secret } = await token(k, "jobs");
  await fake.next(t + ": quiet", { what: "reply", text: "quiet-" + t });
  await fake.next(t + ": loud", { what: "reply", text: "loud-" + t });
  await fake.next(t + ": slow", { what: "stall", ms: 25000 });

  const quiet = await monhive(k, secret, ["submon", "start", "--wait", "--name", "quiet", "--model", "haiku-5.5", "--task", "-"], t + ": quiet");
  expect([quiet.code, quiet.out]).toEqual([0, "quiet-" + t + "\n"]);
  const loud = await monhive(k, secret, ["submon", "start", "--wait", "--name", "loud", "--model", "haiku-5.5", "--report", "mon", "--task", "-"], t + ": loud");
  expect([loud.code, loud.out]).toEqual([0, "loud-" + t + "\n"]);
  await until("loud's done wake", async () => await said(k, "[Submon loud] done: loud-" + t) === 1);
  expect(await said(k, "[Submon quiet]")).toBe(0);

  const slow = monhive(k, secret, ["submon", "start", "--wait", "--name", "slow", "--model", "haiku-5.5", "--task", "-"], t + ": slow");
  await until("slow at work", async () => (await fake.seen(t + ": slow")).length > 0);
  expect((await monhive(k, secret, ["submon", "stop", "slow"])).code).toBe(0);
  const stopped = await slow;
  expect([stopped.code, stopped.out, stopped.err.split("\n").at(-2)]).toEqual([1, "", "monhive: slow stopped: "]);
});

test.concurrent("an ephemeral submon is archived once its run is over, its folder and its transcript removed, its record kept", async () => {
  const k = await Monhive.up();
  const t = tag();
  const { secret } = await token(k, "eph");
  await fake.next(t + ": brief", { what: "reply", text: "kept-" + t });

  const r = await script_call(k, secret, "POST", "/api/script/submon", { action: "start", tasks: [{ task: t + ": brief", name: "eph", model: "haiku-5.5", ephemeral: true }] });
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

test.concurrent("a bare submon is told its brief and how to report, and offered no tool of Monhive's but its todo list; one with only pins gets its mon's pins, not another mon's, and no devices; none gets the instructions for all mons, with its view or without", async () => {
  const k = await Monhive.up();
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
  const start = (name: string, parts: string[]) => script_call(k, secret, "POST", "/api/script/submon", { action: "start", tasks: [{ task: t + ": " + name, name, model: "haiku-5.5", parts }] });
  expect((await start("bare", [])).status).toBe(200);
  expect((await start("pinned", ["pins"])).status).toBe(200);
  expect((await start("viewed", ["view", "pins"])).status).toBe(200);

  type Body = { system: unknown; messages: unknown; tools?: Array<{ name: string }> };
  const bare = await until("the bare one's call", async () => (await fake.body(t + ": bare")) as Body | null);
  const pinned = await until("the pinned one's call", async () => (await fake.body(t + ": pinned")) as Body | null);
  const viewed = await until("the viewed one's call", async () => (await fake.body(t + ": viewed")) as Body | null);
  const monhive = (b: Body) => (b.tools ?? []).map((x) => x.name).filter((n) => n.startsWith("mcp__monhive__"));
  const prompt = (name: string) => JSON.stringify(fs.readFileSync(path.join(ROOT, "prompts", name + ".md"), "utf8").trim()).slice(1, -1);
  const devices = prompt("devices").split("\\n")[0];
  expect(JSON.stringify(bare.system)).toContain(prompt("submon").split("\\n")[0]);
  expect(JSON.stringify(bare.system)).not.toContain("pin-" + t);
  const first = (bare.messages as Array<{ content: Array<{ type: string; text?: string }> }>)[0].content;
  expect(first.flatMap((c) => (c.type === "text" && c.text?.startsWith("<system-reminder>") !== true ? [c.text?.trim()] : []))).toEqual([t + ": bare"]);
  expect(monhive(bare)).toEqual(["mcp__monhive__todo"]);
  expect(JSON.stringify(pinned.system)).toContain("pin-" + t);
  expect(JSON.stringify(pinned.system)).not.toContain("other-" + t);
  expect([bare, pinned, viewed].map((b) => JSON.stringify([b.system, b.messages]).includes("rule-" + t))).toEqual([false, false, false]);
  expect(JSON.stringify(pinned.messages)).not.toContain(devices);
  expect(monhive(pinned)).toEqual(["mcp__monhive__todo"]);
});

test.concurrent("a script's notification reaches the owner's browsers through their push service, encrypted to each", async () => {
  const k = await Monhive.up();
  const t = tag();
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = "https://push.example.net/sub-" + t;
  expect((await k.api("POST", "/api/webpush", { endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } })).status).toBe(200);
  const { secret } = await token(k, "alerts");

  expect(await monhive(k, secret, ["notify", "alert-" + t, "--url", "ftp://example.com/page"])).toEqual({ code: 1, out: "", err: "monhive: url is a path of this app (/m/…) or an http(s) address.\n" });
  expect(await monhive(k, secret, ["notify", "alert-" + t, "--url", "https://example.com/page"])).toEqual({ code: 0, out: "Sent to the user's notifications.\n", err: "" });
  const [push] = await until("its push", async () => (await fake.pushes("/sub-" + t)).at(0) && (await fake.pushes("/sub-" + t)));
  expect(push.headers["content-encoding"]).toBe("aes128gcm");
  expect(JSON.parse(decrypt(Buffer.from(push.body, "base64"), ua, auth))).toEqual({ text: "alert-" + t, title: "Monhive", url: "https://example.com/page", tag: "notify-" + k.mon });
  expect(await fake.pushes("/sub-" + t)).toHaveLength(1);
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

// a timer of the mon's due now: the server killed, the timer's time set
// past in its saved chat, and the server started again, which runs what
// came due while it was down
// (the time it set)
async function due(k: Monhive, id: string): Promise<string> {
  await k.kill();
  const file = path.join(k.dir, "mons", k.mon, "chat.json");
  const view = JSON.parse(fs.readFileSync(file, "utf8")) as { timers: Json[] };
  const at = new Date(Date.now() - 1000).toISOString();
  view.timers = view.timers.map((x) => (x.id === id ? { ...x, at } : x));
  fs.writeFileSync(file, JSON.stringify(view));
  await k.start();
  return at;
}

type Link = { sent: Json[]; say: (msg: Json, id?: string | null) => Promise<Json> };

// a link of device name's with its sign-in, as monhive device makes one,
// that says nothing of itself: sent keeps what the server sends it, and
// say gives the server's ack (id null: it's said with none)
async function link(k: Monhive, name: string, signin: string): Promise<Link> {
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

// the mon's timers as its chat keeps them
function timers(k: Monhive): Array<{ id: string; at: string; run: { failed: number; owed: string | null } }> {
  return (JSON.parse(fs.readFileSync(path.join(k.dir, "mons", k.mon, "chat.json"), "utf8")) as { timers: Array<{ id: string; at: string; run: { failed: number; owed: string | null } }> }).timers;
}

// a run timer the mon schedules with its schedule tool, on device box,
// its cron yearly so it comes only when a test makes it due
async function scheduled(k: Monhive, t: string, command: string, more: Json = {}): Promise<string> {
  await fake.next(t + ": schedule", { what: "tool", calls: [["schedule", { action: "run", cron: "0 0 1 1 *", zone: "UTC", device: "box", command, ...more }]] });
  await k.tell(t + ": schedule");
  return (await until("its timer", () => timers(k).at(0))).id;
}

test.concurrent("a run timer runs its command on its device as a job, with a token of its mon's that dies with the run, and wakes no one by itself", async () => {
  const k = await Monhive.up();
  const t = tag();
  await k.device("box");
  const kept = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "run-")), "token");
  const id = await scheduled(k, t, "echo \"$MONHIVE_TOKEN\" > " + kept + " && bun " + path.join(ROOT, "ops/cli.ts") + " message Monhive " + t + "-ran");
  await due(k, id);

  await until("the script's message", async () => await said(k, "[Script timer " + id + "] " + t + "-ran") === 1);
  const secret = fs.readFileSync(kept, "utf8").trim();
  await until("its token revoked", async () => (await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status === 401);
  await settled(k, t);
  expect((await chat(k)).filter((m) => m.kind === "work").map((m) => m.text)).toEqual(["[Script timer " + id + "] " + t + "-ran"]);
});

test.concurrent("a run timer's run its device is offline for runs once the device is back", async () => {
  const k = await Monhive.up();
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
async function failed(k: Monhive, n: number): Promise<void> {
  for (const end = Date.now() + 20000; Date.now() < end; await Bun.sleep(1)) {
    if (timers(k)[0]?.run.failed === n) {
      return;
    }
  }
  throw new Error("timed out waiting for failure " + n);
}

test.concurrent("a run timer whose runs keep failing tells its mon once, though the server dies as the failure that tells it is saved", async () => {
  const k = await Monhive.up();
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

test.concurrent("monhive token makes a token on the server's computer, shown once, lists it by its mon and revokes it", async () => {
  const k = await Monhive.up();
  const cli = (...args: string[]) => {
    const r = Bun.spawnSync(["bun", path.join(ROOT, "ops/cli.ts"), "token", ...args], { env: k.env() });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const made = cli("create", "--mon", "Monhive", "--name", "backup-check");
  const secret = /monhive_\S+/.exec(made.out)?.[0] ?? "";
  const id = /^Token ([0-9a-f]{8}) for Monhive \(backup-check\)/.exec(made.out)?.[1] ?? "";
  expect([made.code, id.length, secret.length > 40]).toEqual([0, 8, true]);
  expect(cli("list").out).toStartWith(id + "  Monhive         backup-check");
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
  expect(cli("create", "--mon", "Nobody")).toMatchObject({ code: 1, err: "monhive: No mon \"Nobody\": one of Monhive.\n" });

  expect(cli("revoke", id)).toMatchObject({ code: 0, out: "Revoked " + id + ".\n" });
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
});

type Run = { id: string; request: { cwd: string; input: { tag: string; env: { MONHIVE_TOKEN: string } } } };

// the runs of run timers the server sent a link
function runs(l: Link): Run[] {
  return l.sent.filter((m) => m.$ === "request" && (m.request as Json).name === "run") as Run[];
}

// a run timer's run sent to device box, which a scripted link stands for:
// the timer's id, box's sign-in, its link and the run
async function sent(k: Monhive): Promise<{ id: string; signin: string; box: Link; run: Run }> {
  const device = await k.device("box");
  const signin = String((JSON.parse(fs.readFileSync(path.join(device.home, ".config", "monhive", "device.json"), "utf8")) as Json).token);
  const id = await scheduled(k, tag(), "sleep 600");
  await device.kill();
  await due(k, id);
  const box = await link(k, "box", signin);
  await box.say({ $: "running", jobs: [] });
  return { id, signin, box, run: await until("its run", () => runs(box)[0]) };
}

// a run timer's run sent to box, and the server started again owing the
// next: box's sign-in, and what box runs while the first run still runs
async function owed_while_running(k: Monhive): Promise<{ signin: string; still: Json[] }> {
  const { id, signin, run } = await sent(k);
  await due(k, id);
  return { signin, still: [{ id: "j1", mon: run.request.cwd, command: "sleep 600", since: Date.now(), tag: run.request.input.tag }] };
}

test.concurrent("a run its device answers it couldn't start is over: its token revoked", async () => {
  const k = await Monhive.up();
  const { box, run } = await sent(k);
  const secret = run.request.input.env.MONHIVE_TOKEN;
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);

  await box.say({ $: "out", request: run.id, out: { text: "ENOENT: no such file or directory, mkdir", fail: true } });
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
});

test.concurrent("a device's word that a run ended is refused without an id to take it once by, and taken with one", async () => {
  const k = await Monhive.up();
  const { box, run } = await sent(k);
  const secret = run.request.input.env.MONHIVE_TOKEN;
  const done = { $: "done", mon: run.request.cwd, text: "[Job j1] box: ended", tag: run.request.input.tag, ok: true };

  expect((await box.say(done, null)).error).toContain("id");
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
  expect((await box.say(done)).error).toBeUndefined();
  expect((await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(401);
});

test.concurrent("a run timer's run waits for its device to say what it runs, and while its last still runs is skipped", async () => {
  const k = await Monhive.up();
  const { signin, still } = await owed_while_running(k);
  const box = await link(k, "box", signin);

  // another device's word on what it runs starts the runs owed
  await (await link(k, "other", signin)).say({ $: "running", jobs: [] });
  await box.say({ $: "running", jobs: still });
  await until("the run owed settled", () => timers(k)[0].run.owed === null);
  expect(runs(box)).toEqual([]);
});

test.concurrent("a run still running past the week its token lives is not started a second time", async () => {
  const k = await Monhive.up();
  const { signin, still } = await owed_while_running(k);
  const box = await link(k, "box", signin);
  const db = new Database(path.join(k.dir, "monhive.db"));
  db.run("update tokens set made = made - 8 * 864e5 where kind = 'run'");
  db.close();
  // a token made drops the runs' tokens past their week
  await token(k, "later");

  await box.say({ $: "running", jobs: still });
  await until("the run owed settled", () => timers(k)[0].run.owed === null);
  expect(runs(box)).toEqual([]);
});

test.concurrent("a run's token is revoked once its device, restarted with the server down, comes back as a new process that no longer runs it", async () => {
  const k = await Monhive.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const id = await scheduled(k, t, "echo \"$MONHIVE_TOKEN\" > " + dir + "/token; until [ -f " + dir + "/go ]; do sleep 0.05; done");
  await due(k, id);
  await until("its run", () => fs.existsSync(dir + "/token") && fs.readFileSync(dir + "/token", "utf8").trim() !== "");
  const secret = fs.readFileSync(dir + "/token", "utf8").trim();
  await box.kill();
  await k.kill();
  await k.start();
  box.start();

  await until("its token revoked", async () => (await script_call(k, secret, "POST", "/api/script/submon", { action: "list" })).status === 401, 25000);
});

test.concurrent("a run timer's run its device process was killed during ends as the device starts again, so the next run is its only copy", async () => {
  const k = await Monhive.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const started = () => fs.readFileSync(dir + "/pids", "utf8").split("\n").filter(Boolean).map(Number);
  const id = await scheduled(k, t, "echo $$ >> " + dir + "/pids; " + gate(dir + "/go"));
  await due(k, id);
  await until("its run", () => fs.existsSync(dir + "/pids") && started().length === 1);
  await box.kill();
  box.start();
  await due(k, id);

  await until("the next run", () => started().length === 2);
  const alive = new Set(procs().map((p) => p.pid));
  expect(started().filter((pid) => alive.has(pid))).toEqual([started()[1]]);
  fs.writeFileSync(dir + "/go", "");
});

test.concurrent("a once run timer's one run that fails tells its mon at once", async () => {
  const k = await Monhive.up();
  const t = tag();
  await k.device("box");
  const id = await scheduled(k, t, "echo " + t + "-broke; exit 3", { cron: undefined, at: "2099-01-01 10:00" });
  await due(k, id);

  await until("its mon told", async () => await said(k, "[Timer " + id + "]") === 1);
  await until("the timer gone", () => timers(k).length === 0);
  expect((await chat(k)).find((m) => m.text.startsWith("[Timer " + id + "]"))?.text).toContain(t + "-broke");
});

test.concurrent("a device's sign-in, which a mon may read on its computer, can't make or revoke a script's token", async () => {
  const k = await Monhive.up();
  const box = await k.device("box");
  const signin = String((JSON.parse(fs.readFileSync(path.join(box.home, ".config", "monhive", "device.json"), "utf8")) as Json).token);
  const made = await token(k, "kept");
  const as_device = (p: string, body: Json) => fetch(k.url + p, { method: "POST", headers: { authorization: "Bearer " + signin, "content-type": "application/json" }, body: JSON.stringify(body) });

  expect((await as_device("/api/tokens", { mon: k.mon, name: "stolen" })).status).toBe(403);
  expect((await as_device("/api/tokens/" + made.id + "/revoke", {})).status).toBe(403);
  expect((await script_call(k, made.secret, "POST", "/api/script/submon", { action: "list" })).status).toBe(200);
});

test.concurrent("a run's token stays while its device is away, though another device takes its name after a restart", async () => {
  const k = await Monhive.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const id = await scheduled(k, t, "echo \"$MONHIVE_TOKEN\" > " + dir + "/token; until [ -f " + dir + "/go ]; do sleep 0.05; done");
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
  const k = await Monhive.up();
  const t = tag();
  const box = await k.device("box");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
  const id = await scheduled(k, t, "echo \"$MONHIVE_TOKEN\" > " + dir + "/token; until [ -f " + dir + "/go ]; do sleep 0.05; done");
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
