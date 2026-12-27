import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { down, fake, Monland, tag, until } from "../rig.ts";

// a program of view_video's, busy until its file has a "-done" beside it
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), "video-"));
fs.writeFileSync(path.join(BIN, "ffmpeg"), "", { mode: 0o755 });
fs.writeFileSync(path.join(BIN, "ffprobe"), "#!/bin/sh\nfor file; do :; done\ntouch \"$file-on\"\nuntil [ -f \"$file-done\" ]; do :; done\n", { mode: 0o755 });
process.env.PATH = BIN + ":" + process.env.PATH;

const THREADS = os.availableParallelism();

afterAll(down);

// a device's command busy until its session is let go
function busy(name: string): [string, object] {
  return ["shell", { device: "box", command: "until [ -f " + name + " ]; do :; done; echo " + name + "-done", timeout: 1 }];
}

const NOW = z.object({ using: z.array(z.object({ mon: z.string(), submon: z.string().optional(), name: z.string(), mon_name: z.string(), cpu: z.number() })) });

async function using(k: Monland) {
  const got = await k.api("POST", "/api/addons/this-pc/call", { mon: k.mon, name: "now", input: { mons: true } });
  return NOW.parse(JSON.parse(String(got.json.text))).using;
}

test("what a submon has a device run is the submon's and not its mon's, a mon's own is the mon's, and each is gone once it ends", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  await fake.next(t + ": work", { what: "tool", calls: [busy(t + "s")] });
  const [s] = await k.submons({ task: t + ": work", name: "digger", memory: false });
  const names = async () => (await using(k)).filter((x) => x.cpu > 0).map((x) => [x.name, x.mon_name, x.mon, x.submon].join(" ")).sort();
  const digger = "digger Monland " + k.mon + " " + s.id;
  await until("the submon's alone", async () => (await names()).join() === digger, 20000);

  await fake.next(t + ": go", { what: "tool", calls: [busy(t + "m")] });
  await k.tell(t + ": go");
  await until("both", async () => (await names()).join() === "Monland Monland " + k.mon + " ," + digger, 20000);

  fs.writeFileSync(path.join(box.scratch, k.mon, t + "s"), "");
  fs.writeFileSync(path.join(box.scratch, k.mon, t + "m"), "");
  await until("none", async () => (await using(k)).length === 0, 20000);
  expect(await names()).toEqual([]);
}, 90e3);

test("a device's command that begins and ends between two looks counts whole", async () => {
  const k = await Monland.up();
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
  const k = await Monland.up();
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
