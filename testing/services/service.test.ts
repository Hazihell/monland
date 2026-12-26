import "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { active, halt, transient, readings } from "../../core/service/service.ts";
import { procs, tag, until } from "../rig.ts";

// the suite has no systemd: units run detached

function folder(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "unit-"));
}

// a script in dir that runs for long, named so its process can be found
function long(dir: string, name: string): string {
  const file = path.join(dir, name + ".sh");
  fs.writeFileSync(file, "sleep 300\n");
  return file;
}

// a script in dir running these lines
function script(dir: string, ...lines: string[]): string[] {
  const file = path.join(dir, "main.sh");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return ["sh", file];
}

// whether a process whose command line has text runs
function runs(text: string): boolean {
  return procs().some((p) => p.cmd.includes(text));
}

test("a detached unit runs with the variables it's given and its starter's home, none of the rest", async () => {
  const dir = folder();
  process.env.MONLAND_UNIT_TEST_SECRET = "leaked";
  const why = transient({ name: "u-" + tag(), dir }, "a test unit", ["sh", "-c", "echo \"$GIVEN|$HOME|$MONLAND_UNIT_TEST_SECRET\" > " + path.join(dir, "env")], { GIVEN: "yes" });

  expect(why).toBeNull();
  // the shell makes the file before it writes the line
  const line = () => (fs.existsSync(path.join(dir, "env")) ? fs.readFileSync(path.join(dir, "env"), "utf8") : "");
  expect(await until("its output", () => line().endsWith("\n") && line())).toBe("yes|" + process.env.HOME + "|\n");
});

test("a detached unit is active till it's halted, and halting it ends what it started too", async () => {
  const dir = folder();
  const t = tag();
  const unit = { name: "u-" + t, dir };
  expect(transient(unit, "a test unit", script(dir, "sh " + long(dir, "a-" + t) + " &", "sh " + long(dir, "b-" + t)), {})).toBeNull();
  await until("both its processes", () => runs("a-" + t) && runs("b-" + t));
  expect(active(unit)).toBe(true);

  halt(unit);
  await until("it ended", () => !active(unit));
  await until("what it started ended", () => !runs("a-" + t) && !runs("b-" + t));
});

test("a detached unit whose main process ended is inactive, and what it left running is ended once it's found so", async () => {
  const dir = folder();
  const t = tag();
  const unit = { name: "u-" + t, dir };
  expect(transient(unit, "a test unit", script(dir, "sh " + long(dir, "c-" + t) + " &", "touch " + path.join(dir, "up")), {})).toBeNull();
  await until("what it left running", () => runs("c-" + t) && fs.existsSync(path.join(dir, "up")));

  await until("it inactive", () => !active(unit));
  await until("what it left ended", () => !runs("c-" + t));
});

test("a detached unit whose variables can't be read is active till it ends", async () => {
  const unit = { name: "u-" + tag(), dir: folder() };
  const file = long(unit.dir, "long");
  // as on a busy computer, where they can't be read till its program is loaded
  expect(transient(unit, "a test unit", ["env", "-i", "tail", "-f", file], {})).toBeNull();
  const { pid } = await until("its process", () => procs().find((p) => p.cmd === "tail -f " + file));
  expect(fs.readFileSync("/proc/" + pid + "/environ", "utf8")).toBe("");
  expect(active(unit)).toBe(true);

  process.kill(pid, "SIGKILL");
  await until("it ended", () => !active(unit));
});

test("a detached unit is inactive once its main process's memory is gone, though it's still ending", async () => {
  const unit = { name: "u-" + tag(), dir: folder() };
  const held = path.join(unit.dir, "held");
  // 400 MB, which take the kernel a while to free
  expect(transient(unit, "a test unit", ["bash", "-c", "printf -v x '%*s' 400000000; mkfifo " + held + "; read <> " + held], {})).toBeNull();
  await until("its memory held", () => fs.existsSync(held));
  const { pid } = await until("its process", () => procs().find((p) => p.cmd.startsWith("bash -c") && p.cmd.includes(held)));
  process.kill(pid, "SIGKILL");
  while (fs.readFileSync("/proc/" + pid + "/cmdline", "utf8") !== "");

  expect(active(unit)).toBe(false);
});

test("a detached unit that ended is inactive when another process has its id", async () => {
  const unit = { name: "u-" + tag(), dir: folder() };
  const file = long(unit.dir, "long");
  expect(transient(unit, "a test unit", ["tail", "-f", file], {})).toBeNull();
  const { pid } = await until("its process", () => procs().find((p) => p.cmd === "tail -f " + file));
  process.kill(pid, "SIGKILL");
  const other = await until("its id used again", () => {
    fs.writeFileSync("/proc/sys/kernel/ns_last_pid", String(pid - 1));
    const p = Bun.spawn(["sleep", "300"]);
    if (p.pid === pid) {
      return p;
    }
    p.kill();
    return null;
  });

  expect(active(unit)).toBe(false);
  expect(other.exitCode).toBeNull();
  other.kill();
});

test("a unit that can't start says why", () => {
  expect(transient({ name: "u-" + tag(), dir: folder() }, "a test unit", ["/nonexistent/program"], {})).toStartWith("its process didn't start: ");
});

test("a detached unit uses what its processes and all they started hold and spent, another unit's not counted", async () => {
  const dir = folder();
  const t = tag();
  const [unit, other] = [{ name: "u-" + t, dir }, { name: "o-" + t, dir }];
  const spent = path.join(dir, "spent");
  // its shell's child holds 200 MB and spends more than half a second of
  // CPU time (what /proc tells is rounded down to whole ticks)
  const child = path.join(dir, "child.ts");
  fs.writeFileSync(child, [
    "const held = Buffer.alloc(200 * 2 ** 20, 1);",
    "while (process.cpuUsage().user + process.cpuUsage().system < 6e5) {}",
    "require(\"node:fs\").writeFileSync(" + JSON.stringify(spent) + ", \"\");",
    "setInterval(() => held[0]++, 1e3);",
  ].join("\n"));
  expect(transient(unit, "a test unit", script(dir, process.execPath + " " + child), {})).toBeNull();
  expect(transient(other, "a test unit", ["sleep", "300"], {})).toBeNull();
  await until("its CPU time spent", () => fs.existsSync(spent));

  const got = readings([unit, other]);
  const its = got.get(unit.name);
  expect(its?.memory).toBeGreaterThanOrEqual(200 * 2 ** 20);
  expect([...(its?.cpu.values() ?? [])].reduce((a, n) => a + n, 0)).toBeGreaterThanOrEqual(5e5);
  expect(got.get(other.name)?.memory).toBeLessThan(20 * 2 ** 20);
  halt(unit);
  halt(other);
});
