import { afterEach, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Card, FromExtension, ToExtension, Value } from "../../protocol/extension.ts";
import { mon_id, submon_id } from "../ids.ts";
import { ROOT, until } from "../rig.ts";

const MAIN = path.join(ROOT, "extensions/secrets/main.ts");
const PSK = " gr3en/heron+'7\"ç ";
const DAY = 24 * 3600e3;
const kills: Array<() => void> = [];
afterEach(() => kills.splice(0).forEach((kill) => kill()));

type Kind<K extends FromExtension["$"]> = Extract<FromExtension, { $: K }>;

// its minutes pass in a tenth of a second
const FAST = "const every = setInterval; globalThis.setInterval = (run, ms) => every(run, ms / 600); await import(" + JSON.stringify(MAIN) + ");";

function up(data: string, refused?: FromExtension["$"], fast = false) {
  const child = Bun.spawn([process.execPath, ...(fast ? ["-e", FAST] : [MAIN])], { cwd: data, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  kills.push(() => child.kill("SIGKILL"));
  const all: FromExtension[] = [];
  const say = (msg: ToExtension): void => {
    void child.stdin.write(JSON.stringify(msg) + "\n");
    void child.stdin.flush();
  };
  void (async () => {
    let rest = "";
    const decoder = new TextDecoder();
    for await (const piece of child.stdout) {
      const lines = (rest + decoder.decode(piece, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        const got: unknown = JSON.parse(line);
        const msg = got as FromExtension;
        all.push(msg);
        if (msg.$ !== "result" && "id" in msg) {
          say(msg.$ === refused ? { $: "answer", id: msg.id, ok: false, why: "too many" } : { $: "answer", id: msg.id, ok: true });
        }
      }
    }
  })();
  const comes = async <K extends FromExtension["$"]>(kind: K, from = 0): Promise<Kind<K>> => {
    for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(10)) {
      const hit = all.slice(from).find((msg): msg is Kind<K> => msg.$ === kind);
      if (hit !== undefined) {
        return hit;
      }
    }
    throw new Error("no " + kind + " came; got " + JSON.stringify(all));
  };
  say({ $: "hello", protocol: 1, data, settings: {}, saved: [], user: { languages: [], zone: "UTC" } });
  const call = async (names: string[], submon?: string) => {
    const from = all.length;
    say({ $: "call", id: crypto.randomUUID(), tool: "ask", mon: mon_id("m1"), ...(submon === undefined ? {} : { submon: submon_id(submon) }), folders: [data], input: { title: "Office VPN", why: "To connect it.", secrets: names.map((name) => ({ name, label: "The " + name })) } });
    return (await comes("result", from)).out;
  };
  const asked = async (names = ["VPN_PSK"], submon?: string): Promise<Card> => {
    const from = all.length;
    expect((await call(names, submon)).fail).toBe(false);
    return (await comes("card", from)).card;
  };
  const press = async <K extends FromExtension["$"]>(card: Card, action: string, values: Record<string, Value>, then: K): Promise<Kind<K>> => {
    const from = all.length;
    say({ $: "act", card: card.key, action, values });
    return await comes(then, from);
  };
  return { child, all, say, comes, call, asked, press };
}

const folder = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "secrets-")));
const files = (text: string) => text.split("\n").slice(1);
const mode = (file: string) => (fs.statSync(file).mode & 0o777).toString(8);

test("what the user saves is in a file only they can read, and only its path is told", async () => {
  const data = folder();
  const x = up(data);
  const card = await x.asked(["VPN_PSK"], "s1");
  expect(card.waits).toBe(true);
  const msg = await x.press(card, "save", { VPN_PSK: PSK }, "tell");
  expect(msg).toMatchObject({ mon: "m1", submon: "s1" });
  const [file, ...more] = files(msg.text);
  expect([path.basename(file), more.length]).toEqual(["VPN_PSK", 0]);
  expect(file.startsWith(data + "/nobackup/")).toBe(true);
  expect(fs.readFileSync(file, "utf8")).toBe(PSK);
  expect([mode(file), mode(path.dirname(file))]).toEqual(["600", "700"]);
  expect(JSON.stringify(x.all)).not.toContain("gr3en");
  expect(fs.readFileSync(path.join(data, "waiting.json"), "utf8")).not.toContain("gr3en");
  expect(x.all.some((m) => m.$ === "uncard" && m.card === card.key)).toBe(true);
});

test("a decline saves nothing, and a press after it does nothing", async () => {
  const data = folder();
  const x = up(data, "tell");
  const card = await x.asked();
  const msg = await x.press(card, "no", { VPN_PSK: PSK }, "tell");
  expect(msg.text).toContain("the user declined");
  x.say({ $: "act", card: card.key, action: "save", values: { VPN_PSK: PSK } });
  await Bun.sleep(200);
  expect(fs.existsSync(path.join(data, "nobackup"))).toBe(false);
  expect(x.all.filter((m) => m.$ === "tell").length).toBe(1);
});

test("with one missing nothing is saved, and what was typed needn't be typed again", async () => {
  const data = folder();
  const x = up(data);
  const card = await x.asked(["A_ONE", "B_TWO"]);
  const again = await x.press(card, "save", { A_ONE: null, B_TWO: "second2" }, "card");
  expect(again.card.blocks.flatMap((b) => (b.$ === "inputs" ? b.fields.map((f) => f.info) : []))).toEqual(["Still needed.", "Typed. Type it again to change it."]);
  expect(JSON.stringify(again)).not.toContain("second2");
  expect(fs.existsSync(path.join(data, "nobackup"))).toBe(false);
  const { text } = await x.press(card, "save", { A_ONE: "first1" }, "tell");
  expect(files(text).map((file) => fs.readFileSync(file, "utf8"))).toEqual(["first1", "second2"]);
});

test("the files go after a day, also when it wasn't running then, and newer ones stay", async () => {
  const data = folder();
  const [old, fresh] = [DAY + 1000, DAY - 60e3].map((ago) => path.join(data, "nobackup", Date.now() - ago + "-abc"));
  for (const dir of [old, fresh]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "KEY"), "x");
  }
  await up(data).comes("ready");
  expect([old, fresh].map((dir) => fs.existsSync(dir))).toEqual([false, true]);
});

test("turned off it deletes the files, and an update keeps them", async () => {
  for (const [why, stays] of [["off", false], ["update", true]] as const) {
    const x = up(folder());
    const card = await x.asked();
    const [file] = files((await x.press(card, "save", { VPN_PSK: PSK }, "tell")).text);
    x.say({ $: "stop", why });
    await x.child.exited;
    expect(fs.existsSync(file)).toBe(stays);
  }
});

test("a folder that can't be deleted doesn't keep the others, after a day or turned off", async () => {
  for (const [ago, stop] of [[DAY + 1000, false], [1000, true]] as const) {
    const data = folder();
    const dirs = ["a", "b", "c"].map((x) => path.join(data, "nobackup", Date.now() - ago + "-" + x));
    dirs.forEach((dir) => fs.mkdirSync(path.join(dir, "in"), { recursive: true }));
    dirs.forEach((dir) => fs.writeFileSync(path.join(dir, "in", "KEY"), "x"));
    const locked = path.join(data, "nobackup", fs.readdirSync(path.join(data, "nobackup"))[0]);
    expect(Bun.spawnSync(["mount", "-t", "tmpfs", "tmpfs", path.join(locked, "in")]).success).toBe(true);
    const x = up(data);
    await x.comes("ready");
    if (stop) {
      x.say({ $: "stop", why: "off" });
      await x.child.exited;
    }
    expect(dirs.filter((dir) => fs.existsSync(dir))).toEqual([locked]);
    Bun.spawnSync(["umount", path.join(locked, "in")]);
  }
});

test("a mon told late isn't given the path of a file that is gone", async () => {
  const data = folder();
  const one = up(data, "tell");
  const card = await one.asked();
  const [file] = files((await one.press(card, "save", { VPN_PSK: PSK }, "tell")).text);
  one.say({ $: "stop", why: "off" });
  await one.child.exited;
  const { text } = await up(data).comes("tell");
  expect(text).toContain("it was deleted before you could be told");
  expect(text).not.toContain(file);
});

test("after a restart a waiting card is back, and what the mon wasn't told yet is told", async () => {
  const data = folder();
  const one = up(data, "tell");
  const waiting = await one.asked(["A_ONE"]);
  const saved = await one.asked(["B_TWO"]);
  const first = await one.press(saved, "save", { B_TWO: PSK }, "tell");
  await Bun.sleep(100);
  one.child.kill("SIGKILL");
  await one.child.exited;
  const two = up(data);
  expect((await two.comes("card")).card.key).toBe(waiting.key);
  expect((await two.comes("tell")).text).toBe(first.text);
  await two.press(waiting, "save", { A_ONE: PSK }, "tell");
  await Bun.sleep(100);
  expect(fs.readFileSync(path.join(data, "waiting.json"), "utf8")).toBe("[]");
});

test("a card that can't be shown fails the call and is forgotten", async () => {
  const data = folder();
  const x = up(data, "card");
  expect(await x.call(["VPN_PSK"])).toEqual({ text: "The card couldn't be shown: too many", fail: true });
  expect(fs.readFileSync(path.join(data, "waiting.json"), "utf8")).toBe("[]");
});

test("when the disk can't be written to, the user is told and can press again", async () => {
  const data = folder();
  const x = up(data);
  const card = await x.asked();
  fs.writeFileSync(path.join(data, "nobackup"), "");
  const again = await x.press(card, "save", { VPN_PSK: PSK }, "card");
  expect(JSON.stringify(again)).toContain("It couldn't be saved");
  fs.rmSync(path.join(data, "nobackup"));
  const { text } = await x.press(card, "save", {}, "tell");
  expect(fs.readFileSync(files(text)[0], "utf8")).toBe(PSK);
});

test("a broken file of waiting cards doesn't stop it", async () => {
  const data = folder();
  fs.writeFileSync(path.join(data, "waiting.json"), "[{");
  expect((await up(data).call(["VPN_PSK"])).fail).toBe(false);
});

test("a file goes after its day while it runs too", async () => {
  const data = folder();
  const dir = path.join(data, "nobackup", Date.now() - DAY + 2000 + "-abc");
  fs.mkdirSync(dir, { recursive: true });
  await up(data, undefined, true).comes("ready");
  expect(fs.existsSync(dir)).toBe(true);
  await until("it gone", () => !fs.existsSync(dir), 10000);
});
