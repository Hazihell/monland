import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { down, fake, gate, Monland, procs, repo, tag, until, waiting } from "../rig.ts";

// a user's systemd, faked: it starts each unit, but tells the start of one of
// the submon named in lost as failed, and a unit told to stop goes on till
// the test ends it
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), "systemd-"));
const SCRIPTS = {
  "systemd-run": `
for a; do
  shift
  case "$a" in
    --unit=*) unit=\${a#--unit=} ;;
    --setenv=*) export "\${a#--setenv=}" ;;
    --) break ;;
  esac
done
setsid "$@" > /dev/null 2>&1 < /dev/null &
echo $! > "$unit.pid"
case "$unit" in *-"$(cat lost 2> /dev/null || echo none)"-*) echo "Failed to start transient service unit: Connection timed out" >&2; exit 1 ;; esac`,
  systemctl: `
case "$2" in
  stop) touch "$4.stop" ;;
  is-active) if ! kill -0 "$(cat "$3.pid")"; then echo inactive; elif [ -f "$3.stop" ]; then echo deactivating; else echo active; fi 2> /dev/null ;;
esac`,
};
for (const [name, script] of Object.entries(SCRIPTS)) {
  fs.writeFileSync(path.join(BIN, name), "#!/bin/sh\ncd " + BIN + script + "\n", { mode: 0o755 });
}
// first in PATH, as where Monland is started by a command of another one, is
// that one's refusal, which isn't for Monland itself
const REFUSING = path.join(BIN, "refused-commands");
fs.mkdirSync(REFUSING);
fs.writeFileSync(path.join(REFUSING, "systemd-run"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
process.env.PATH = REFUSING + ":" + BIN + ":" + process.env.PATH;

afterAll(down);

test("a submon whose holder runs though its start was told as failed has it stopped, and takes no message and no resume till it's gone, after a server restart too", async () => {
  const k = await Monland.up();
  const [t, lost, next] = [tag(), tag(), tag()];
  await fake.next(t + ": work", { what: "reply", text: "first" });
  await fake.next(lost + ": more", { what: "tool", calls: [["Bash", { command: gate(lost) }]] });
  await fake.next(next + ": third", { what: "reply", text: "third" });
  const s = await k.work("submon", "lo", t + ": work", repo());
  await s.status("done");
  await until("its first holder ended", () => s.holder() === null);

  fs.writeFileSync(path.join(BIN, "lost"), s.id);
  expect((await s.say(lost + ": more", "lost")).json.error).toContain("Connection timed out");
  fs.rmSync(path.join(BIN, "lost"));
  expect((await s.page()).status).toBe("failed");
  await until("its command running all the same", () => waiting(lost));

  const refused = async () => {
    expect((await s.say(next + ": third", "next")).status).toBe(409);
    expect((await k.api("POST", "/api/submons/" + s.id + "/resume", {})).status).toBe(409);
    expect(procs().filter((p) => p.cmd.includes(" hold " + s.dir))).toHaveLength(1);
  };
  await refused();
  await k.kill();
  await k.start();
  await refused();

  const unit = fs.readdirSync(BIN).find((f) => f.includes(s.id) && f.endsWith(".stop"))?.replace(".stop", ".pid") ?? "none told to stop";
  process.kill(-Number(fs.readFileSync(path.join(BIN, unit), "utf8")), "SIGKILL");
  s.open(lost);
  await until("it gone", () => s.holder() === null && !waiting(lost));
  expect((await s.say(next + ": third", "next")).status).toBe(200);
  expect((await s.status("done")).runs.map((r) => [r.status, r.result])).toEqual([["done", "first"], ["failed", ""], ["done", "third"]]);
  await k.kill();
});
