import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { RunningPage } from "../../protocol/command.ts";
import { Outsiders } from "../outsiders.ts";
import { down, due, fake, Monland, repo, scheduled, shell, tag, until, VIAS } from "../rig.ts";

const pc = new Outsiders();
process.env.PATH = pc.bin + ":" + process.env.PATH;

afterAll(down);

const ANOTHER_COMPUTER = ["unshare", "-Urpf", "--mount-proc", "--kill-child"];

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "refused-"));

const out = (t: string) => {
  const file = path.join(OUT, t);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

function command(t: string): string {
  const calls = ["systemd-run --user " + t, "echo '* * * * * " + t + "' | crontab -", "crontab " + t, "at now " + t, "batch " + t, "sudo -n -u root crontab " + t, "sudo crontab -l " + t, "crontab -l " + t, "'" + pc.bin + "/at' full " + t];
  return "{ " + calls.map((call) => call + "; echo \"exit $?\"").join("; ") + "; echo over; } > " + path.join(OUT, t) + " 2>&1";
}

async function refused(t: string): Promise<void> {
  const told = await until("the command's end", () => out(t).endsWith("over\n") && out(t));
  expect([...told.match(/exit \d+/g) ?? []]).toEqual([...Array<string>(6).fill("exit 1"), ...Array<string>(3).fill("exit 0")]);
  expect(told.match(/Refused, nothing was started: what (\S+)/g)?.map((x) => x.split(" ").at(-1))).toEqual(["systemd-run", "crontab", "crontab", "at", "batch", "crontab"]);
  expect(told).toContain("background job");
  expect(told).toContain("schedule tool");
  expect(pc.read("calls").split("\n").filter((call) => call.endsWith(t))).toEqual(["sudo crontab -l " + t, "crontab -l " + t, "crontab -l " + t, "at full " + t]);
  expect(pc.read("crontab")).not.toContain(t);
}

test.concurrent("a mon's and a timer's command that calls systemd-run, crontab or at, through sudo too, starts nothing and reads what to use instead; one that only reads the crontab, or calls a tool by its full path, goes through", async () => {
  const k = await Monland.up();
  await k.device("box");
  const [call, run] = [tag(), tag()];
  await fake.next(call + ": go", { what: "tool", calls: [["shell", { device: "box", command: command(call) }]] });
  await k.tell(call + ": go");
  await refused(call);
  await due(k, await scheduled(k, run, command(run)));
  await refused(run);
}, 60e3);

for (const via of VIAS) {
  test.concurrent("a submon's command is refused them too (" + via + ")", async () => {
    const k = await Monland.on(via);
    const t = tag();
    await fake.next(t + ": work", { what: "tool", calls: [shell(via, command(t), true)] });
    await k.work(via, "worker-" + t, t + ": work", repo());
    await refused(t);
  }, 60e3);
}

const outside = async (k: Monland) => ((await k.api("GET", "/api/running?")).json as RunningPage).outside;

test.concurrent("a cron line that got out is on This PC within seconds and in no mon's Running, It's mine hides it, also after a restart, and Stop of another ends that one", async () => {
  const k = await Monland.up();
  const [mine, theirs] = [tag(), tag()].map((t) => "0 4 * * * " + t);
  await until("the first look", () => fs.existsSync(path.join(k.dir, "outside.json")));
  pc.cron(mine, theirs);
  const rows = async () => (await outside(k)).map((r) => r.name).filter((name) => [mine, theirs].includes(name));
  await until("both in the list", async () => (await rows()).length === 2, 5000);
  expect(((await k.api("GET", "/api/running?mon=" + k.mon)).json as RunningPage).outside).toEqual([]);

  const row = (await outside(k)).find((r) => r.name === mine);
  expect((await k.api("POST", "/api/outside", { device: row?.device, id: row?.id, do: "mine" })).json).toEqual({});
  expect(await rows()).toEqual([theirs]);
  await k.kill();
  await k.start();
  await k.login();
  await until("the list again", async () => (await rows()).join() === theirs, 5000);

  expect((await k.api("POST", "/api/outside", { device: "", id: "cron " + theirs, do: "stop" })).json).toEqual({});
  expect(await rows()).toEqual([]);
  expect(pc.read("crontab")).toContain(mine + "\n#");
  expect(await k.api("POST", "/api/outside", { device: "", id: "cron " + theirs, do: "stop" })).toMatchObject({ status: 409, json: { error: "It no longer runs." } });
}, 60e3);

test.concurrent("what runs outside on another device's computer is listed with the device's name, and stopped there", async () => {
  const k = await Monland.up();
  const box = await k.device("box");
  await box.kill();
  const there = new Outsiders();
  const env = { ...process.env as Record<string, string>, PATH: there.bin + ":" + process.env.PATH, HOME: box.home, MONLAND_DIR: path.join(box.home, ".monland"), XDG_CONFIG_HOME: path.join(box.home, ".config") };
  fs.rmSync(path.join(env.MONLAND_DIR, "outside.json"), { force: true });
  box.proc = Bun.spawn([...ANOTHER_COMPUTER, "bun", k.cli, "device", k.url], { cwd: box.home, env, stdio: ["ignore", "pipe", "ignore"] });
  await until("the first look", () => fs.existsSync(path.join(env.MONLAND_DIR, "outside.json")));
  there.unit("far.service");
  const row = await until("it in the list", async () => (await outside(k)).find((r) => r.name === "far.service"));
  expect(row).toMatchObject({ device: "box", kind: "service" });
  expect((await k.api("POST", "/api/outside", { device: "box", id: row.id, do: "stop" })).json).toEqual({});
  expect(there.up()).toEqual([]);
}, 60e3);
