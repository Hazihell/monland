import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Commands } from "../../core/commands/commands.ts";
import { Holders } from "../../core/holders/holders.ts";
import { AskAI, Limit } from "../../core/model/model.ts";
import { active, halt, transient, readings } from "../../core/service/service.ts";
import { device_name, mon_id } from "../ids.ts";
import { until } from "../rig.ts";

// a user's systemd, faked: systemctl and systemd-run that log how they're
// called, and answer as a manager whose units are all active, each with a
// cgroup folder in CGROUP (told from /sys/fs/cgroup, where cgroups are)
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), "systemd-"));
const CALLS = path.join(BIN, "calls");
const CGROUP = path.join(BIN, "cg");
const TOLD = "/../../.." + CGROUP;
for (const name of ["systemctl", "systemd-run"]) {
  fs.writeFileSync(path.join(BIN, name), "#!/bin/sh\necho \"" + name + " $*\" >> " + CALLS + "\ncase \"$*\" in *unanswered*) exec sleep 20 ;; esac\n[ \"$2\" = is-active ] && echo active\n[ \"$2\" = show ] && echo \"" + TOLD + "/$6\"\nexit 0\n", { mode: 0o755 });
}
process.env.PATH = BIN + ":" + process.env.PATH;

function calls(): string[] {
  const all = fs.readFileSync(CALLS, "utf8").trim().split("\n");
  fs.writeFileSync(CALLS, "");
  return all;
}

test("where the user's systemd answers, a unit runs as a transient systemd user unit, found and stopped through it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-"));
  const unit = { name: "monland-hold-ab12cd34-1", dir };

  expect(transient(unit, "Monland submon fix", ["/usr/bin/monland", "hold", dir], { MONLAND_DIR: "/data", LANG: "C.UTF-8" })).toBeNull();
  expect(calls()).toContain(
    "systemd-run --user --collect --quiet --unit=monland-hold-ab12cd34-1 --description=Monland submon fix -p TimeoutStopSec=10 --setenv=MONLAND_DIR=/data --setenv=LANG=C.UTF-8 -- /usr/bin/monland hold " + dir,
  );
  expect(active(unit)).toBe(true);
  halt(unit);
  expect(calls()).toEqual(["systemctl --user is-active monland-hold-ab12cd34-1", "systemctl --user stop --no-block monland-hold-ab12cd34-1"]);
});

test("commands and submons' holders run in one slice, which weighs less for the processor than Monland and leaves the rest of the computer 2 GB of its memory, or a quarter of a small one's; a mon's turn doesn't", () => {
  let all: string[] = [];
  const slices = () => (all = calls()).flatMap((call) => (call.startsWith("systemd-run ") ? [/ Slice=(\S+) /.exec(call)?.[1] ?? null] : []));
  calls();
  expect(Commands.begin({ id: "weighed", mon: mon_id("m1"), command: "true", cwd: DIR, device: device_name("box") }, { argv: ["true"], env: {} })).toBeNull();
  expect(slices()).toEqual(["app-monland.slice"]);
  const limit = /^systemctl --user set-property --runtime app-monland\.slice CPUWeight=20 MemoryMax=(\d+)$/.exec(all.find((call) => call.includes("set-property")) ?? "")?.[1];
  const left = os.totalmem() - Number(limit);
  expect(left).toBe(os.totalmem() >= 8 * 2 ** 30 ? 2 * 2 ** 30 : Math.floor(os.totalmem() / 4));
  const holder = (id: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "holder-"));
    return Holders.named({ id, dir, n: 1 });
  };
  const its = { model: "claude-haiku-7-1", speed: "", system: "" };
  expect(Holders.launch(holder("5ab30001"), "a submon", { tools: [], message: "", launch: { ...its, account: { provider: "claude-sub", id: "main", kind: "key", dir: null }, effort: "", own: "", context: { resume: "", first: [], run: [], task: "" }, cwd: null, write: true, web: 0, dropped: [] } })).toBeNull();
  expect(Holders.launch(holder("5ab30002"), "a turn", { tools: [], turn: { ask: { ...its, vendor: "claude-api", name: "", effort: null, falls: [], blocks: [], searches: 0 }, notes: {}, shared: { ai: AskAI.shared(), limits: Limit.shared() } } })).toBeNull();
  expect(slices()).toEqual(["app-monland.slice", null]);
});

// a unit's cgroup folder with these files
function cgroup(name: string, files: Record<string, string>): string {
  const dir = path.join(CGROUP, name);
  fs.mkdirSync(dir, { recursive: true });
  Object.entries(files).forEach(([file, text]) => fs.writeFileSync(path.join(dir, file), text));
  return dir;
}

test("a systemd unit uses what its cgroup counts: all the CPU time its processes spent, and their memory but the page cache", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-"));
  cgroup("monland-hold-ef56ab78-2", {
    "cpu.stat": "usage_usec 2903572\nuser_usec 1885277\nsystem_usec 1018295\nnice_usec 0\n",
    "memory.stat": "anon 189616128\nfile 520192\nkernel 3887104\nkernel_stack 245760\nsock 0\nshmem 4096\nfile_mapped 0\n",
  });

  expect(readings([{ name: "monland-hold-ef56ab78-2", dir }]).get("monland-hold-ef56ab78-2")).toEqual({ memory: 189620224, cpu: new Map([["", 2903572]]) });
});

test("a systemd unit whose cgroup keeps no counts (cgroup v1, or its controllers off) uses what the processes in it and in those under it hold and spent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-"));
  const up = path.join(dir, "up");
  const p = Bun.spawn([process.execPath, "-e", "const held = Buffer.alloc(100 * 2 ** 20, 1); require(\"node:fs\").writeFileSync(" + JSON.stringify(up) + ", \"\"); setInterval(() => held[0]++, 1e3);"]);
  try {
    const top = cgroup("monland-hold-0a1b2c3d-1", { "cgroup.procs": "" });
    fs.mkdirSync(path.join(top, "under"));
    fs.writeFileSync(path.join(top, "under", "cgroup.procs"), p.pid + "\n");
    await until("it holds its memory", () => fs.existsSync(up));

    const got = readings([{ name: "monland-hold-0a1b2c3d-1", dir }]).get("monland-hold-0a1b2c3d-1");
    expect(got?.memory).toBeGreaterThanOrEqual(100 * 2 ** 20);
    expect([...(got?.cpu.values() ?? [])].reduce((a, n) => a + n, 0)).toBeGreaterThan(0);
  } finally {
    p.kill();
  }
});

test("a systemd that doesn't answer holds a look at many units up only once, and shortly", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-"));
  const from = Date.now();
  expect(readings([1, 2, 3, 4, 5].map((n) => ({ name: "monland-hold-unanswered-" + n, dir }))).size).toBe(0);
  expect(Date.now() - from).toBeLessThan(4000);
});
