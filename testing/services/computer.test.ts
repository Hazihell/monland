import "../home.ts";
import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { computer } from "../../core/usage/usage.ts";

const STAT = "cpu  1000 100 400 8000 400 0 100 0 50 0\ncpu0 1000 100 400 8000 400 0 100 0 50 0\n";
const INFO = "MemTotal:       15219516 kB\nMemFree:          915020 kB\nMemAvailable:    8178892 kB\n";

function files_of(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "computer-"));
  Object.entries(files).forEach(([name, text]) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  });
  return root;
}

test("the first look measures the CPU over a moment, waiting for the disk counted as rest, and the next one since the look before", async () => {
  const root = files_of({ "proc/stat": STAT, "proc/meminfo": INFO });
  const now = computer(root, root);
  const first = now();
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  1060 100 410 8020 405 0 105 0 90 0\n");
  expect((await first).cpu).toBe(0.75);
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  1070 100 410 8110 405 0 105 0 90 0\n");
  const clock = spyOn(performance, "now").mockReturnValue(performance.now() + 2000);
  expect((await now()).cpu).toBe(0.1);
  clock.mockRestore();
});

test("a look long after the last one measures the CPU as it is now, not since then", async () => {
  const root = files_of({ "proc/stat": STAT });
  const now = computer(root, root);
  await now();
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  9000 100 400 8000 400 0 100 0 50 0\n");
  const clock = spyOn(performance, "now").mockReturnValue(performance.now() + 60e3);
  const late = now();
  clock.mockRestore();
  fs.writeFileSync(path.join(root, "proc/stat"), "cpu  9010 100 400 8090 400 0 100 0 50 0\n");
  expect((await late).cpu).toBe(0.1);
});

test("all who look at once get one measure", async () => {
  const root = files_of({ "proc/stat": STAT });
  const now = computer(root, root);
  const looks = [now(), now(), now()];
  expect(new Set(await Promise.all(looks)).size).toBe(1);
});

test("the temperature is the hottest processor's, not another part's", async () => {
  const hwmon = (n: number, name: string, degrees: string) => ({ ["sys/class/hwmon/hwmon" + n + "/name"]: name + "\n", ["sys/class/hwmon/hwmon" + n + "/temp1_input"]: degrees + "\n" });
  const root = files_of({ ...hwmon(0, "nvme", "91000"), ...hwmon(1, "coretemp", "61500"), ...hwmon(2, "coretemp", "63250"), ...hwmon(3, "amdgpu", "80000") });
  expect((await computer(root, root)()).temp).toBe(63.25);
});

test("memory is all there is and what can still be used, as /proc/meminfo has them", async () => {
  const root = files_of({ "proc/meminfo": INFO });
  expect((await computer(root, root)()).memory).toEqual({ total: 15584784384, free: 8375185408 });
});

test("what the computer doesn't give is null, never 0: no processor sensor, one that says 0, no such disk", async () => {
  const bare = files_of({ "proc/meminfo": "MemTotal: 15219516 kB\n", "proc/stat": STAT });
  expect(await computer(bare, bare + "/none")()).toMatchObject({ temp: null, cpu: null, memory: null, disk: null });
  const broken = files_of({ "sys/class/hwmon/hwmon0/name": "k10temp\n", "sys/class/hwmon/hwmon0/temp1_input": "0\n" });
  expect((await computer(broken, broken)()).temp).toBeNull();
});
