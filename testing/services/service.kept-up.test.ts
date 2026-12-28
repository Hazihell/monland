import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { until } from "../../lib/wait.ts";

const CLI = path.resolve(import.meta.dir, "../../ops/cli.ts");
const CONFIG = path.join(DIR, "config");
const UNIT = path.join(CONFIG, "systemd/user/monland-serve.service");
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), "systemd-"));
const CALLS = path.join(BIN, "calls");

// a user's systemd, faked: it logs how it's called, and a unit it restarts
// is up at once
fs.mkdirSync(path.join(DIR, "logs"), { recursive: true });
fs.writeFileSync(path.join(BIN, "systemctl"), "#!/bin/sh\necho \"$*\" >> " + CALLS + "\n[ \"$2\" = restart ] && echo \"" + process.pid + " 1\" > " + DIR + "/logs/serve.up\nexit 0\n", { mode: 0o755 });
process.env.PATH = BIN + ":" + process.env.PATH;
process.env.XDG_CONFIG_HOME = CONFIG;

// once its folders are set, which it reads as it loads
const { served } = await import("../../core/service/service.ts");

function section(unit: string, name: string): string[] {
  return unit.split("[" + name + "]\n")[1].split("\n\n")[0].split("\n");
}

test("the systemd unit has the server started again after any end but a stop, however often it ended", () => {
  const p = Bun.spawnSync(["bun", CLI, "serve", "-d", "28788"], { env: { ...process.env }, stdout: "pipe", stderr: "pipe" });
  expect(p.stdout.toString()).toContain("monland serve runs in the background");

  const unit = fs.readFileSync(UNIT, "utf8");
  expect(section(unit, "Service")).toContain("Restart=always");
  expect(section(unit, "Unit")).toContain("StartLimitIntervalSec=0");
});

const [HEAD, EXEC] = ["# monland-made: `monland serve -d` wrote this unit, and writes it again; `monland serve stop` removes it.\n[Unit]\nDescription=Monland server (monland serve)\n", '\n[Service]\nExecStart="/home/ann/.local/bin/monland" "serve" "9000"\nEnvironment="PATH=/usr/bin"\n'];
const TAIL = "RestartSec=10\n\n[Install]\nWantedBy=default.target\n";
const BEFORE = HEAD + "StartLimitIntervalSec=300\nStartLimitBurst=5\n" + EXEC + "Restart=on-failure\n" + TAIL;

function runs_with(unit: string): { unit: string; calls: string } {
  fs.mkdirSync(path.dirname(UNIT), { recursive: true });
  fs.writeFileSync(UNIT, unit);
  fs.writeFileSync(CALLS, "");
  served("serve");
  return { unit: fs.readFileSync(UNIT, "utf8"), calls: fs.readFileSync(CALLS, "utf8") };
}

test("a unit an earlier version wrote is brought up to date as its program starts, its command and variables kept", () => {
  const now = HEAD + "StartLimitIntervalSec=0\n" + EXEC + "Restart=always\n" + TAIL;
  expect(runs_with(BEFORE)).toEqual({ unit: now, calls: "--user daemon-reload\n" });
  expect(runs_with(now)).toEqual({ unit: now, calls: "" });
});

test("a unit Monland didn't make is left as it is", () => {
  const theirs = BEFORE.replace(/^#.*\n/, "");
  expect(runs_with(theirs)).toEqual({ unit: theirs, calls: "" });
});

// launchd starts a job again after an exit that isn't 0
for (const [whom, who] of [["the server", 1], ["its supervisor", 0]] as const) {
  test("a polite kill of " + whom + " is no successful exit to launchd, so it starts it again", async () => {
    const [up, pids] = ["up", "pid"].map((end) => path.join(DIR, "logs/serve." + end));
    fs.rmSync(up, { force: true });
    const p = Bun.spawn(["bun", CLI, "serve", "2878" + who, "--service"], { env: { ...process.env }, stdout: "ignore", stderr: "ignore" });
    expect(await until(() => fs.existsSync(up), 50, 20e3)).toBe(true);
    process.kill(Number(fs.readFileSync(pids, "utf8").trim().split(" ")[who]), "SIGTERM");
    expect(await p.exited).not.toBe(0);
  });
}
