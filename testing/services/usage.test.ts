import { DIR } from "../home.ts";
import { beforeAll, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PIDS } from "../../core/service/service.ts";
import { running_pids } from "../../lib/proc.ts";
import { Usage, type Worker } from "../../core/usage/usage.ts";
import type { Use } from "../../protocol/addon.ts";
import { mon_id, submon_id } from "../ids.ts";

// a user's systemd, faked, whose units have their cgroup folder in CGROUP
// (told from /sys/fs/cgroup, where cgroups are)
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), "systemd-"));
const CGROUP = path.join(BIN, "cg");

beforeAll(() => {
  fs.writeFileSync(path.join(BIN, "systemctl"), "#!/bin/sh\n[ \"$2\" = show ] && echo \"/../../.." + CGROUP + "/$6\"\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, "systemd-run"), "#!/bin/sh\n", { mode: 0o755 });
  process.env.PATH = BIN + ":" + process.env.PATH;
});

const [KI, OLA] = [mon_id("ki"), mon_id("ola")];
const [LEAD, HAND] = [submon_id("0000aaaa"), submon_id("0000bbbb")];
const MB = 2 ** 20;

// cpu and reaped in ticks of 1/100 s; env null: it can't be read; ids: its
// id in each namespace below the computer's
type P = { pid: number; parent?: number; start?: number; cpu?: number; reaped?: number; mb?: number; env?: string[] | null; cmd?: string[]; state?: string; ids?: number[]; cgroup?: string };

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// a computer whose CPUs had this many ticks in all, half of them at rest
function computer(proc: string, ticks: number, all: P[], used_mb = 0): void {
  fs.rmSync(proc, { recursive: true, force: true });
  write(path.join(proc, "meminfo"), "MemTotal:       16384000 kB\nMemFree:          100000 kB\nMemAvailable:   " + (16384000 - used_mb * 1024) + " kB\n");
  write(path.join(proc, "stat"), "cpu  " + ticks / 2 + " 0 0 " + ticks / 2 + " 0 0 0 0 0 0\ncpu0 1 1 1 1\n");
  for (const { pid, parent = 1, start = pid, cpu = 0, reaped = 0, mb = 0, env = [], cmd = [], state = "S", ids = [], cgroup } of all) {
    write(path.join(proc, String(pid), "stat"), [pid, "(a b) c)", state, parent, pid, pid, 0, -1, 0, 0, 0, 0, 0, cpu, 0, reaped, 0, 20, 0, 1, 0, start, 0].join(" "));
    write(path.join(proc, String(pid), "status"), "Name:\tx\nRssAnon:\t" + mb * 1024 + " kB\nNSpid:\t" + [pid, ...ids].join("\t") + "\nRssFile:\t999999 kB\nRssShmem:\t0 kB\n");
    write(path.join(proc, String(pid), "cmdline"), [...cmd, ""].join("\0"));
    cgroup !== undefined && write(path.join(proc, String(pid), "cgroup"), "0::/../../.." + CGROUP + "/" + cgroup + ".service\n");
    env !== null && write(path.join(proc, String(pid), "environ"), ["HOME=/home/x", ...env, ""].join("\0"));
  }
}

function unit(name: string, usec: number, bytes: number, pids: number[]): Worker["units"][number] {
  write(path.join(CGROUP, name, "cpu.stat"), "usage_usec " + usec + "\n");
  write(path.join(CGROUP, name, "memory.stat"), "anon " + bytes + "\nfile 7777777\nshmem 0\n");
  write(path.join(CGROUP, name, "cgroup.procs"), pids.join("\n") + "\n");
  return { name, dir: "/nowhere" };
}

const mon = (id: typeof KI, name: string, ...units: Worker["units"]): Worker => ({ mon: id, name, mon_name: name, units });
const submon = (id: typeof LEAD, name: string, ...units: Worker["units"]): Worker => ({ mon: KI, submon: id, name, mon_name: "Ki", units });

function folder(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "computer-")), "proc");
}

// what is used between two looks at a computer
async function between(workers: Worker[], first: () => void, then: () => void, proc: string): Promise<Use[] | null> {
  first();
  const got = Usage.meter(proc, () => workers).uses();
  then();
  return await got;
}

const brief = (all: Use[] | null) => all?.map((x) => [x.name, x.mon_name, Math.round(x.cpu * 1e4) / 100, x.memory / MB]);

test("each mon and submon has all it runs, once: its unit, and the commands a device runs for it with all they start; a mon's leaves out its submons, and a lead its own", async () => {
  const proc = folder();
  const names = ["turn-a", "lead-a", "hand-a"];
  const units = (n: number) => names.map((name, i) => unit(name, n * (i + 1) * 1e5, (i + 1) * 100 * MB, [50 + i]));
  const workers = [mon(KI, "Ki", { name: "turn-a", dir: "/nowhere" }), mon(OLA, "OLA"), submon(LEAD, "lead", { name: "lead-a", dir: "/nowhere" }), submon(HAND, "hand", { name: "hand-a", dir: "/nowhere" })];
  const procs = (n: number): P[] => [
    // the units' own processes, one with a mon's mark
    { pid: 50, cpu: n * 10, mb: 100, env: ["MONLAND_MON=ki"] }, { pid: 51, cpu: n * 20, mb: 200 }, { pid: 52, cpu: n * 30, mb: 300 },
    // the device, and the commands it runs
    { pid: 60, cpu: n * 500, mb: 900 },
    { pid: 61, parent: 60, cpu: n * 40, mb: 10, env: ["MONLAND_MON=ki"] },
    { pid: 62, parent: 61, cpu: n * 5, mb: 1, env: null },
    { pid: 63, parent: 1, cpu: n * 5, mb: 1, env: ["MONLAND_MON=ki"] },
    { pid: 64, parent: 60, cpu: n * 70, mb: 20, env: ["MONLAND_MON=ki", "MONLAND_SUBMON=0000bbbb"] },
    // a Monland of its own that a command started, and what its mon runs
    { pid: 65, parent: 64, cpu: n * 10, mb: 5, env: ["MONLAND_MON=other"] },
    // a stranger's, whose value only looks like a mark
    { pid: 66, cpu: n * 90, mb: 50, env: ["NOTE=MONLAND_MON=ki"] },
  ];
  const got = await between(workers, () => (units(1), computer(proc, 10000, procs(1))), () => (units(2), computer(proc, 11000, procs(2))), proc);

  expect(brief(got)).toEqual([["Ki", "Ki", 6, 112], ["lead", "Ki", 2, 200], ["hand", "Ki", 11, 325]]);
  expect(got?.map((x) => [x.mon, x.submon])).toEqual([[KI, undefined], [KI, LEAD], [KI, HAND]]);
});

test("a build's many short processes count once each, seen running or not, and what ended before its parent waited for it takes nothing away", async () => {
  const proc = folder();
  const KIS = { env: ["MONLAND_MON=ki"] };
  const used = async (first: P[], then: P[]) => brief(await between([mon(KI, "Ki")], () => computer(proc, 10000, first), () => computer(proc, 11000, then), proc))?.[0]?.[2];
  const make = { pid: 70, ...KIS };

  // seen at 300 ticks, ended at 310: only 10 are new
  expect(await used([{ ...make, cpu: 5 }, { pid: 71, parent: 70, cpu: 300, ...KIS }], [{ ...make, cpu: 5, reaped: 310 }])).toBe(1);
  // with a child of its own that ended before it
  expect(await used([{ ...make }, { pid: 71, parent: 70, cpu: 100, ...KIS }, { pid: 72, parent: 71, cpu: 200, ...KIS }], [{ ...make, reaped: 320 }])).toBe(2);
  // begun and ended between the looks
  expect(await used([{ ...make, reaped: 50 }], [{ ...make, reaped: 90 }])).toBe(4);
  // begun meanwhile and still at work
  expect(await used([{ ...make }], [{ ...make }, { pid: 71, parent: 70, cpu: 30, reaped: 20, ...KIS }])).toBe(5);
  // ended, never waited for
  expect(await used([{ ...make, reaped: 50 }, { pid: 71, parent: 70, cpu: 300, ...KIS }], [{ ...make, cpu: 10, reaped: 50 }])).toBe(1);
  // all ended, and its id taken by another
  expect(await used([{ ...make, cpu: 900 }], [{ ...make, start: 99, cpu: 20 }])).toBe(2);
  expect(await used([{ ...make, cpu: 900 }], [])).toBeUndefined();
});

test("what outlives its parent in a namespace of its own counts once, and hides no other work, as the first process there waits for it", async () => {
  const proc = folder();
  const KIS = { env: ["MONLAND_MON=ki"] };
  const used = async (first: P[], then: P[]) => brief(await between([mon(KI, "Ki")], () => computer(proc, 10000, first), () => computer(proc, 11000, then), proc))?.[0]?.[2];
  const suite = { pid: 70, ids: [1], ...KIS };
  const runner = { pid: 71, parent: 70, ids: [2], ...KIS };
  const browser = { pid: 72, parent: 71, cpu: 10, ids: [3], ...KIS };
  const page = { pid: 73, parent: 72, cpu: 300, ids: [4], ...KIS };

  // the page seen at 300 ticks and ended at 320
  expect(await used([suite, runner, browser, page], [{ ...suite, reaped: 320 }, { ...runner, reaped: 10 }])).toBe(2);
  // the browser ended, not yet waited for
  expect(await used([suite, runner, browser, page], [{ ...suite, reaped: 320 }, runner, { ...browser, state: "Z" }])).toBe(2);
  // the runner waits for none of its children: what the suite waited for is other work
  expect(await used([suite, runner, { ...page, parent: 71 }], [{ ...suite, reaped: 40 }, runner])).toBe(4);

  // the same in a sandbox inside the suite
  const sandbox = { pid: 74, parent: 70, ids: [5, 1], ...KIS };
  const inner = [{ ...runner, parent: 74, ids: [6, 2] }, { ...browser, ids: [7, 3] }, { ...page, ids: [8, 4] }];
  expect(await used([suite, sandbox, ...inner], [{ ...suite, reaped: 40 }, { ...sandbox, reaped: 320 }, { ...inner[0], reaped: 10 }])).toBe(6);
  // its first process hasn't waited for them all
  expect(await used([suite, sandbox, { ...browser, parent: 74, ids: [7, 3] }, inner[2]], [{ ...suite, reaped: 40 }, sandbox])).toBe(4);
});

test("a look goes from the one before: what ran for long before it was first seen doesn't count at once, and a name is the one it has now", async () => {
  const proc = folder();
  const workers = [mon(KI, "Ki")];
  const now = Usage.meter(proc, () => workers).uses;
  computer(proc, 10000, [{ pid: 80, cpu: 5000, env: ["MONLAND_MON=ki"] }]);
  const first = now();
  computer(proc, 11000, [{ pid: 80, cpu: 5100, env: ["MONLAND_MON=ki"] }]);
  expect(brief(await first)).toEqual([["Ki", "Ki", 10, 0]]);

  // a unit that had run for an hour, and a submon archived
  workers.splice(0, 1, mon(KI, "Kai", unit("late-a", 3600e6, 0, [])));
  const later = performance.now();
  const clock = spyOn(performance, "now").mockReturnValue(later + 2000);
  computer(proc, 12000, [{ pid: 80, cpu: 5100, env: ["MONLAND_MON=ki"] }, { pid: 81, cpu: 100, env: ["MONLAND_MON=ki", "MONLAND_SUBMON=0000aaaa"] }]);
  const second = await now();
  unit("late-a", 3602e6, 0, []);
  computer(proc, 13000, []);
  clock.mockReturnValue(later + 4000);
  const third = await now();
  clock.mockRestore();
  expect([brief(second), brief(third)]).toEqual([[["Kai", "Kai", 10, 0]], [["Kai", "Kai", 20, 0]]]);
});

test("a command that ended between two looks counts whole, or for what no look had told of it, when its end is told a look late too; not one that ended before the first, nor another computer's; an archived submon's is its mon's", async () => {
  const proc = folder();
  const device = { pid: 60 };
  const KIS = { env: ["MONLAND_MON=ki"] };
  const meter = Usage.meter(proc, () => [mon(KI, "Ki"), submon(LEAD, "lead")]);
  const start = performance.now();
  const clock = spyOn(performance, "now").mockReturnValue(start);
  const ended = (pid: number, cpu: number, ms: number, more: object = {}) => {
    meter.spent({ pids: PIDS, pid, mon: KI, cpu: cpu * 1e4, ms, ...more });
  };
  let n = 1;
  const look = async (...procs: P[]) => {
    clock.mockReturnValue(start + ++n * 2000);
    computer(proc, 10000 + n * 1000, [device, ...procs]);
    return (await meter.uses())?.map((x) => [x.name, Math.round(x.cpu * 1e4) / 100]);
  };

  ended(69, 5000, 60000);
  computer(proc, 10000, [device, { pid: 70, parent: 60, cpu: 6000, ...KIS }]);
  const first = meter.uses();
  // ended before the first look, and told after it
  ended(69, 5000, 60000);
  computer(proc, 11000, [device, { pid: 70, parent: 60, cpu: 6010, ...KIS }]);
  expect((await first)?.map((x) => [x.name, x.cpu])).toEqual([["Ki", 0.01]]);

  clock.mockReturnValue(start + 1500);
  ended(71, 40, 900);
  ended(72, 30, 900, { submon: LEAD });
  ended(73, 90, 900, { submon: HAND });
  ended(74, 90, 900, { pids: "another" });
  expect(await look({ pid: 70, parent: 60, cpu: 6010, reaped: 20, ...KIS }, { pid: 75, parent: 70, cpu: 100, ...KIS })).toEqual([["Ki", 25], ["lead", 3]]);
  // seen at 6130 ticks in all, with its child
  ended(70, 6180, 60000);
  expect(await look({ pid: 76, parent: 60, cpu: 200, ...KIS })).toEqual([["Ki", 25]]);
  expect(await look()).toEqual([]);
  ended(76, 210, 2500);
  expect(await look()).toEqual([["Ki", 1]]);
  expect(await look()).toEqual([]);
  clock.mockRestore();
});

test("without systemd, a unit's processes are those with its mark", async () => {
  const proc = folder();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-"));
  fs.writeFileSync(path.join(dir, "held-a.pid"), "90 1");
  const procs = (n: number): P[] => [{ pid: 90, cpu: n * 30, mb: 40, env: ["MONLAND_HOLD=held-a"] }, { pid: 91, parent: 90, cpu: n * 20, mb: 2, env: ["MONLAND_HOLD=held-a"] }];
  const got = await between([mon(KI, "Ki"), submon(LEAD, "lead", { name: "held-a", dir })], () => computer(proc, 10000, procs(1)), () => computer(proc, 11000, procs(2)), proc);
  expect(brief(got)).toEqual([["lead", "Ki", 5, 42]]);
});

test("where there is no /proc no program is listed", () => {
  expect(running_pids(path.join(folder(), "none"))).toEqual([]);
});

test("all who ask at once get one measure, and a computer with no /proc says that it can't tell", async () => {
  const proc = folder();
  computer(proc, 10000, []);
  let asked = 0;
  const now = Usage.meter(proc, () => (asked++, [])).uses;
  expect(await Promise.all([now(), now(), now()])).toEqual([[], [], []]);
  expect(asked).toBe(2);
  expect(await Usage.meter(path.join(proc, "none"), () => [mon(KI, "Ki")]).uses()).toBeNull();
});

test("one look tells what the mons, each of their submons, Monland's own programs and the rest use, which add up to the computer's CPU and memory", async () => {
  const proc = folder();
  const procs = (n: number): P[] => [
    { pid: 60, cpu: n * 40, mb: 300, cmd: ["/usr/bin/monland", "serve"] },
    { pid: 61, cpu: n * 10, mb: 50, cmd: ["bun", "/src/ops/cli.ts", "device"] },
    { pid: 62, parent: 61, cpu: n * 100, mb: 30, env: ["MONLAND_MON=ki"] },
    { pid: 63, parent: 61, cpu: n * 50, mb: 20, env: ["MONLAND_MON=ki", "MONLAND_SUBMON=0000aaaa"] },
    { pid: 66, parent: 61, cpu: n * 30, mb: 15, env: ["MONLAND_MON=ki", "MONLAND_SUBMON=0000cccc"] },
    { pid: 64, cpu: n * 60, mb: 500, cmd: ["vim", "monland"] },
    { pid: 65, cpu: n * 25, mb: 10, env: ["MONLAND_MON=ola"] },
  ];
  const look = async (used: number) => {
    computer(proc, 10000, procs(1), used);
    const got = Usage.meter(proc, () => [mon(KI, "Ki"), mon(OLA, "OLA"), submon(LEAD, "lead")]).shares();
    computer(proc, 11000, procs(2), used);
    const shares = await got;
    const brief = (x = { cpu: 0, memory: 0 }) => [Math.round(x.cpu * 1000) / 10, x.memory / MB];
    return { all: brief(shares ?? undefined), mons: shares?.mons.map((x) => [x.mon, ...brief(x), ...x.submons.map((s) => [s.submon, ...brief(s)])]), monland: brief(shares?.monland), others: brief(shares?.others) };
  };
  expect(await look(1000)).toEqual({ all: [50, 1000], mons: [[KI, 18, 65, [LEAD, 5, 20]], [OLA, 2.5, 10]], monland: [5, 350], others: [24.5, 575] });
  expect(await look(400)).toEqual({ all: [50, 425], mons: [[KI, 18, 65, [LEAD, 5, 20]], [OLA, 2.5, 10]], monland: [5, 350], others: [24.5, 0] });
});

test("a copy of Monland that a mon's command started is the mon's, with all it runs, also once its marks are cleared, when they name another of the mons, or when what started it has ended; Monland's own server, device, keepers and holders stay its own, and a copy in a container is another program", async () => {
  const proc = folder();
  const kept = (id: string, its: object) => {
    const dir = path.join(path.dirname(proc), "commands", id);
    write(path.join(dir, "command.json"), JSON.stringify({ id, unit: "monland-cmd-" + id, ...its }));
    return ["/usr/bin/monland", "keep", dir];
  };
  const [tests, left] = [kept("tests", { mon: KI, submon: LEAD }), kept("left", { mon: OLA })];
  const inside = { cgroup: "monland-cmd-tests" };
  unit("monland-cmd-left.service", 0, 0, [90, 91, 92, 93]);
  const procs = (n: number): P[] => [
    { pid: 60, cpu: n * 10, mb: 100, cmd: ["/usr/bin/monland", "serve"] },
    { pid: 61, cpu: n * 10, mb: 50, cmd: ["/usr/bin/monland", "device"] },
    { pid: 62, cpu: n * 10, mb: 40, cmd: ["/usr/bin/monland", "hold", "/home/x/.monland/submons/a"] },
    { pid: 70, cpu: n * 10, mb: 5, cmd: tests, ...inside },
    { pid: 71, parent: 70, cpu: n * 10, mb: 10, env: ["MONLAND_MON=ki", "MONLAND_SUBMON=0000aaaa"], ...inside },
    { pid: 72, parent: 71, cpu: n * 200, mb: 300, cmd: ["bun", "/src/ops/cli.ts", "serve", "20800"], ...inside },
    { pid: 73, parent: 72, cpu: n * 90, mb: 30, cmd: ["bun", "/src/ops/cli.ts", "keep", "/tmp/commands/x"], ...inside },
    { pid: 74, parent: 71, ids: [1], ...inside },
    { pid: 75, parent: 74, cpu: n * 50, mb: 20, ids: [9], cmd: ["bun", "/src/ops/cli.ts", "hold", "/tmp/submons/b"], ...inside },
    { pid: 76, parent: 73, cpu: n * 10, mb: 3, env: ["MONLAND_MON=ola"], ...inside },
    { pid: 90, cpu: n * 10, mb: 5, cmd: left, cgroup: "monland-cmd-left" },
    { pid: 91, cpu: n * 40, mb: 60, cmd: ["bun", "/src/ops/cli.ts", "serve", "20801"], cgroup: "monland-cmd-left" },
    { pid: 92, parent: 91, cpu: n * 20, mb: 7, cgroup: "monland-cmd-left" },
    { pid: 93, cpu: n * 10, mb: 3, env: ["MONLAND_MON=ki"], cgroup: "monland-cmd-left" },
    { pid: 95, cpu: n * 40, mb: 90, ids: [12], cmd: ["bun", "/app/ops/cli.ts", "serve", "8788"] },
  ];
  computer(proc, 10000, procs(1), 1000);
  const got = Usage.meter(proc, () => [mon(KI, "Ki"), mon(OLA, "OLA"), submon(LEAD, "lead")]).shares();
  computer(proc, 11000, procs(2), 1000);
  const shares = await got;
  const brief = (x = { cpu: 0, memory: 0 }) => [Math.round(x.cpu * 1000) / 10, x.memory / MB];
  expect(shares?.mons.map((x) => [x.mon, ...brief(x), ...x.submons.map((s) => [s.submon, ...brief(s)])])).toEqual([[OLA, 7, 70], [KI, 36, 363, [LEAD, 36, 363]]]);
  expect([brief(shares?.monland), brief(shares?.others)]).toEqual([[5, 200], [2, 367]]);
});

test("without systemd, a server and a device that a mon's command started again take none of the other mons' work to it", async () => {
  const proc = folder();
  const KIS = { env: ["MONLAND_MON=ki"] };
  const procs = (n: number): P[] => [
    { pid: 60, cpu: n * 10, mb: 5, ...KIS },
    { pid: process.pid, parent: 60, cpu: n * 10, mb: 100, cmd: ["/usr/bin/monland", "serve"], ...KIS },
    { pid: 61, parent: 60, cpu: n * 10, mb: 50, cmd: ["/usr/bin/monland", "device"], ...KIS },
    { pid: 62, parent: 61, cpu: n * 10, mb: 5, cmd: ["/usr/bin/monland", "keep", path.join(DIR, "commands", "x")], ...KIS },
    { pid: 63, parent: 62, cpu: n * 200, mb: 900, env: ["MONLAND_MON=ola"] },
    { pid: 64, parent: process.pid, cpu: n * 30, mb: 40, env: ["MONLAND_MON=ki", "MONLAND_SUBMON=0000aaaa"] },
  ];
  const got = await between([mon(KI, "Ki"), mon(OLA, "OLA"), submon(LEAD, "lead")], () => computer(proc, 10000, procs(1)), () => computer(proc, 11000, procs(2)), proc);
  expect(brief(got)).toEqual([["Ki", "Ki", 2, 55], ["OLA", "OLA", 20, 900], ["lead", "Ki", 3, 40]]);
});
