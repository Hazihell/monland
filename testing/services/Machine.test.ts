import "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Machine } from "../../Machine.ts";

const ROOT = path.resolve(import.meta.dir, "../..");

// a device process on this test's dir that starts a run timer's job and
// stays, with the pid of the job's shell
async function device(): Promise<{ proc: Bun.Subprocess; job: number }> {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "job-")), "pid");
  const code = "import { Machine } from './Machine.ts'; await Machine.run({ name: 'run', input: { command: process.env.CMD, tag: '{}' }, cwd: 'a' }, new AbortController().signal); setInterval(() => {}, 1e3);";
  const proc = Bun.spawn([process.execPath, "-e", code], { cwd: ROOT, env: { ...process.env, CMD: "echo $$ > " + file + "; sleep 600" } });
  for (const end = Date.now() + 10000; Date.now() < end; await Bun.sleep(20)) {
    const job = Number(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : 0);
    if (job > 0) {
      return { proc, job };
    }
  }
  throw new Error("its job didn't start");
}

function runs(pid: number): boolean {
  try {
    const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

async function gone(pid: number): Promise<void> {
  for (const end = Date.now() + 5000; runs(pid) && Date.now() < end; await Bun.sleep(20));
  expect(runs(pid)).toBe(false);
}

test("a device process ends the jobs a device process on its dir that was killed left running, and none of one there that still runs", async () => {
  const [dead, live] = await Promise.all([device(), device()]);
  dead.proc.kill("SIGKILL");
  await dead.proc.exited;

  Machine.end_orphans();
  await gone(dead.job);
  expect(runs(live.job)).toBe(true);

  live.proc.kill("SIGKILL");
  await live.proc.exited;
  Machine.end_orphans();
  await gone(live.job);
});
