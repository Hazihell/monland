import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { example } from "../addons.ts";
import { down, fake, Monland, ROOT, tag, until } from "../rig.ts";

// a program of view_video's, busy until its file has a "-done" beside it
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), "video-"));
fs.writeFileSync(path.join(BIN, "ffmpeg"), "", { mode: 0o755 });
fs.writeFileSync(path.join(BIN, "ffprobe"), "#!/bin/sh\nfor file; do :; done\ntouch \"$file-on\"\nuntil [ -f \"$file-done\" ]; do :; done\n", { mode: 0o755 });
process.env.PATH = BIN + ":" + process.env.PATH;

const THREADS = os.availableParallelism();

afterAll(down);

// a device's command busy until its session is let go
function busy(name: string): [string, object] {
  return ["shell", { device: "box", command: "touch " + name + "-on; until [ -f " + name + " ]; do :; done; echo " + name + "-done", timeout: 1 }];
}

const USED = z.object({ uses: z.array(z.object({ mon: z.string(), submon: z.string().optional(), name: z.string(), mon_name: z.string(), cpu: z.number(), commands: z.array(z.object({ name: z.string(), cpu: z.number(), memory: z.number() }).strict()) })) });

async function installed(): Promise<Monland> {
  const k = await Monland.up();
  const main = 'import { start, usage } from "./monland.ts";\nstart({ tools: { now: async () => JSON.stringify({ uses: await usage() }) } });\n';
  const url = example("meter", (m) => Object.assign(m, { tools: [], app: { experimental: true, file: "app.tsx", places: ["page"], calls: [{ name: "now", info: "Who uses what.", input: { type: "object" }, rerun: true }] } }), { "main.ts": main, "monland.ts": fs.readFileSync(path.join(ROOT, "core/addons/template/monland.ts"), "utf8"), "app.tsx": "export const Page = () => null;\n" });
  expect((await k.api("POST", "/api/addons", { url })).status).toBe(200);
  return k;
}

async function using(k: Monland) {
  const got = await k.api("POST", "/api/addons/meter/call", { mon: k.mon, name: "now", input: {} });
  return USED.parse(JSON.parse(String(got.json.text))).uses;
}

test("what a submon has a device run is the submon's and not its mon's, a mon's own is the mon's, and each is gone once it ends", async () => {
  const k = await installed();
  const t = tag();
  const box = await k.device("box");
  await fake.next(t + ": work", { what: "tool", calls: [busy(t + "s")] });
  const [s] = await k.submons({ task: t + ": work", name: "digger", memory: false });
  const names = async () => (await using(k)).filter((x) => x.cpu > 0).map((x) => [x.name, x.mon_name, x.mon, x.submon].join(" ")).sort();
  const digger = "digger Monland " + k.mon + " " + s.id;
  const at = path.join(box.scratch, k.mon, t);
  await until("the submon's command at work", () => fs.existsSync(at + "s-on"), 20000);
  await until("the submon's alone", async () => (await names()).join() === digger, 20000);

  await fake.next(t + ": go", { what: "tool", calls: [busy(t + "m")] });
  await k.tell(t + ": go");
  await until("the mon's command at work", () => fs.existsSync(at + "m-on"), 20000);
  await until("both", async () => (await names()).join() === "Monland Monland " + k.mon + " ," + digger, 20000);

  fs.writeFileSync(at + "s", "");
  fs.writeFileSync(at + "m", "");
  await until("none", async () => (await using(k)).length === 0, 20000);
  expect(await names()).toEqual([]);
}, 90e3);

test("a device's command that begins and ends between two looks counts whole", async () => {
  const k = await installed();
  const t = tag();
  const box = await k.device("box");
  const at = path.join(box.scratch, k.mon, t);
  const work = "bun -e 'while (process.cpuUsage().user < 3e5);'";
  await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command: "until [ -f " + t + " ]; do sleep 0.5; done; for i in 1 2 3; do " + work + " & done; wait; touch " + t + "-worked", timeout: 1 }]] });
  await k.tell(t + ": go");
  await until("it waits, and nothing else runs", async () => (await using(k)).every((x) => x.cpu < 0.1 / THREADS), 20000);

  await Bun.sleep(1000);
  await using(k);
  const from = performance.now();
  fs.writeFileSync(at, "");
  await until("it worked", () => fs.existsSync(at + "-worked"), 9000);
  await Bun.sleep(300);
  const [its] = await using(k);
  expect(its.cpu * THREADS * (performance.now() - from) / 1000).toBeGreaterThan(0.85);
}, 90e3);

test("what view_video runs is of the submon that looks at the video", async () => {
  const k = await installed();
  const t = tag();
  await k.device("box");
  const video = path.join(BIN, t);
  fs.writeFileSync(video, "a video");
  await fake.next(t + ": watch", { what: "tool", calls: [["view_video", { device: "box", path: video }]] });
  const [s] = await k.submons({ task: t + ": watch", name: "watcher", memory: false });
  await until("ffprobe at work", () => fs.existsSync(video + "-on"), 20000);
  const seen: boolean[] = [];
  for (let n = 0; n < 4; n++) {
    await Bun.sleep(1100);
    seen.push((await using(k)).some((x) => x.submon === s.id && x.cpu > 0.2 / THREADS));
  }
  fs.writeFileSync(video + "-done", "");
  // the first look may have the submon's own start in it
  expect(seen.slice(1)).toEqual([true, true, true]);
}, 90e3);

test("an addon reads the names and figures of the commands that took over 2 seconds, a mon's and its submon's apart, and nothing of what they print", async () => {
  const k = await installed();
  const t = tag();
  await k.device("box");
  const command = (name: string) => ({ device: "box", command: "echo secret-" + t + "; until [ -f " + t + " ]; do sleep 0.1; done", name });
  await fake.next(t + ": work", { what: "tool", calls: [["shell", command("Its check")]] });
  const [s] = await k.submons({ task: t + ": work", name: "digger", memory: false });
  await fake.next(t + ": go", { what: "tool", calls: [["shell", command("Preview")]] });
  await k.tell(t + ": go");
  const named = async () => (await using(k)).map((x) => [x.submon ?? x.mon, x.commands.map((c) => c.name)]);
  await until("both", async () => (await named()).flatMap(([, names]) => names).length === 2, 20000);
  expect((await named()).toSorted()).toEqual([[k.mon, ["Preview"]], [s.id, ["Its check"]]].toSorted());
  expect(JSON.stringify(await k.api("POST", "/api/addons/meter/call", { mon: k.mon, name: "now", input: {} }))).not.toContain("secret-" + t);
}, 90e3);
