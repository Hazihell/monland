import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { meter } from "../../addons/this-pc/measure.ts";
import { ROOT } from "../rig.ts";

const FROM = z.object({ out: z.object({ text: z.string() }) });
const STAT = "cpu  1000 100 400 8000 400 0 100 0 50 0\ncpu0 1000 100 400 8000 400 0 100 0 50 0\n";
const INFO = "MemTotal:       15219516 kB\nMemFree:          915020 kB\nMemAvailable:    8178892 kB\n";

function computer(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "computer-"));
  Object.entries(files).forEach(([name, text]) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  });
  return root;
}

test("the first look measures the CPU over a moment, waiting for the disk counted as rest, and the next one since the look before", async () => {
  const root = computer({ "proc/stat": STAT, "proc/meminfo": INFO });
  const now = meter(root, root);
  const first = now();
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  1060 100 410 8020 405 0 105 0 90 0\n");
  expect((await first).cpu).toBe(0.75);
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  1070 100 410 8110 405 0 105 0 90 0\n");
  expect((await now()).cpu).toBe(0.1);
});

test("a look long after the last one measures the CPU as it is now, not since then", async () => {
  const root = computer({ "proc/stat": STAT });
  const now = meter(root, root);
  await now();
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  9000 100 400 8000 400 0 100 0 50 0\n");
  const clock = spyOn(performance, "now").mockReturnValue(performance.now() + 60e3);
  const late = now();
  clock.mockRestore();
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  9010 100 400 8090 400 0 100 0 50 0\n");
  expect((await late).cpu).toBe(0.1);
});

test("all who look at once get one measure", async () => {
  const addon = Bun.spawn([process.execPath, path.join(ROOT, "addons/this-pc/main.ts")], { stdin: "pipe", stdout: "pipe" });
  void addon.stdin.write(["a", "b", "c"].map((id) => JSON.stringify({ $: "call", id, name: "now", input: {} }) + "\n").join(""));
  await addon.stdin.flush();
  let said = "";
  for await (const chunk of addon.stdout.pipeThrough(new TextDecoderStream())) {
    said += chunk;
    if (said.split("\n").length > 3) {
      break;
    }
  }
  addon.kill();
  const texts = said.trim().split("\n").map((line) => FROM.parse(JSON.parse(line)).out.text);
  expect([texts.length, new Set(texts).size]).toEqual([3, 1]);
  expect(texts[0]).toMatch(/"cpu":\d/);
});

test("cores are counted once however many threads each runs, apart in each package, die and cluster, and not at all when they can't be read", async () => {
  const cores = async (...threads: string[]) => {
    const root = computer(Object.fromEntries(threads.flatMap((ids, n) => ids.split(" ").map((id, i) => ["sys/devices/system/cpu/cpu" + n + "/topology/" + ["core_id", "physical_package_id", "cluster_id", "die_id"][i], id + "\n"]))));
    return (await meter(root, root)()).cores;
  };
  expect(await cores("0 0", "1 0", "0 0", "1 0")).toBe(2);
  expect(await cores("0 0", "1 0", "2 0", "3 0")).toBe(4);
  expect(await cores("0 0", "0 0", "1 0", "1 0", "0 1", "0 1", "1 1", "1 1")).toBe(4);
  expect(await cores("0 0 0", "1 0 0", "0 0 1", "1 0 1")).toBe(4);
  expect(await cores("0 0 0 0", "1 0 0 0", "0 0 0 1", "1 0 0 1")).toBe(4);
  expect([await cores(), await cores("-1 0", "-1 0")]).toEqual([null, null]);
});

test("the temperature is the hottest processor's, not another part's", async () => {
  const hwmon = (n: number, name: string, degrees: string) => ({ ["sys/class/hwmon/hwmon" + n + "/name"]: name + "\n", ["sys/class/hwmon/hwmon" + n + "/temp1_input"]: degrees + "\n" });
  const root = computer({ ...hwmon(0, "nvme", "91000"), ...hwmon(1, "coretemp", "61500"), ...hwmon(2, "coretemp", "63250"), ...hwmon(3, "amdgpu", "80000") });
  expect((await meter(root, root)()).temp).toBe(63.25);
});

test("memory is all there is and what can still be used, as /proc/meminfo has them", async () => {
  const root = computer({ "proc/meminfo": INFO });
  expect((await meter(root, root)()).memory).toEqual({ total: 15584784384, free: 8375185408 });
});

test("what the computer doesn't give is null, never 0: no processor sensor, one that says 0, no such disk", async () => {
  const bare = computer({ "proc/meminfo": "MemTotal: 15219516 kB\n", "proc/stat": STAT });
  expect(await meter(bare, bare + "/none")()).toMatchObject({ temp: null, cpu: null, memory: null, disk: null });
  const broken = computer({ "sys/class/hwmon/hwmon0/name": "k10temp\n", "sys/class/hwmon/hwmon0/temp1_input": "0\n" });
  expect((await meter(broken, broken)()).temp).toBeNull();
});
