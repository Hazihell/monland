import { DIR } from "../home.ts";
import { beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Lookout } from "../../core/commands/commands.ts";
import type { Outside, OutsideAsk } from "../../protocol/command.ts";
import { Outsiders } from "../outsiders.ts";
import { until } from "../rig.ts";

const pc = new Outsiders();
process.env.PATH = pc.bin + ":" + process.env.PATH;

const NOW = new Date(Date.now() + 60e3).toISOString().slice(0, 19).replace("T", " ") + " +0000 UTC";

async function ask(a: OutsideAsk): Promise<string | null> {
  return (await Lookout.answer(a)).why;
}

// (after a stop it looks again at once)
async function listed(): Promise<Outside[]> {
  return (await Lookout.answer({ $: "stop", id: "none" })).rows;
}

const names = async () => (await listed()).map((r) => r.name).sort();

beforeAll(async () => {
  pc.unit("vpn.service");
  pc.file("notes.service");
  pc.cron("MAILTO=ana", "# backups", "0 3 * * * backup");
  pc.container("aaa1", "shop-db", "2026-12-24 23:56:08 -0300 -03");
  await Bun.sleep(20);
  Lookout.boot();
  await until("the first look", () => fs.existsSync(path.join(DIR, "outside.json")));
});

test("what was there before the first look is the user's: not listed, nor a unit of theirs that starts later, nor a container of theirs made anew", async () => {
  pc.unit("notes.service");
  fs.writeFileSync(path.join(pc.dir, "containers"), "");
  pc.container("aaa2", "shop-db", NOW);
  expect(await listed()).toEqual([]);
});

test("a service, a timer, a cron line and a container started since are listed, a timer once for itself and the service it starts, and neither Monland's units nor the computer's own, nor one that has nothing left to run", async () => {
  ["monland-serve.service", "monland-device.service", "monland-tailscale.service", "monland-hold-ab12-1.service", "monland-cmd-x1.service"].forEach((name) => pc.unit(name));
  ["app-gnome-editor.service", "dbus-:1.2-org.x@0.service", "snap.hwctl.daemon.service"].forEach((name) => pc.unit(name));
  pc.unit("linked.service", { link: "/usr/bin/env" });
  pc.unit("once.service", { state: "exited" });
  pc.unit("sync.service");
  pc.unit("nightly.timer");
  pc.unit("nightly.service", { by: "nightly.timer" });
  pc.cron("*/5 * * * * curl example.com");
  pc.container("bbb1", "web", NOW);

  const rows = await listed();
  expect(rows.map((r) => [r.kind, r.name]).sort()).toEqual([["container", "web"], ["cron", "*/5 * * * * curl example.com"], ["service", "sync.service"], ["timer", "nightly.timer"]]);
  expect(rows.find((r) => r.name === "sync.service")?.since).toBe(Date.UTC(2026, 11, 28, 14, 2));
});

test("Stop ends that thing alone: a service, one that starts with the computer no longer does, a timer with its service, a cron line becomes a comment, a container by its id", async () => {
  pc.unit("boots.service", { enabled: true });
  const before = pc.up();
  const id = async (name: string) => (await listed()).find((r) => r.name === name)?.id ?? "none";

  expect(await ask({ $: "stop", id: await id("sync.service") })).toBeNull();
  expect(await ask({ $: "stop", id: await id("boots.service") })).toBeNull();
  expect(pc.read("disabled")).toBe("--quiet\n--\nboots.service\n");
  expect(await ask({ $: "stop", id: await id("nightly.timer") })).toBeNull();
  expect(before.filter((name) => !pc.up().includes(name))).toEqual(["boots.service", "nightly.service", "nightly.timer", "sync.service"]);

  expect(await ask({ $: "stop", id: await id("*/5 * * * * curl example.com") })).toBeNull();
  expect(pc.read("crontab")).toMatch(/^MAILTO=ana\n# backups\n0 3 \* \* \* backup\n# stopped in Monland \d{4}-\d\d-\d\d: \*\/5 \* \* \* \* curl example\.com\n$/);

  expect(await ask({ $: "stop", id: await id("web") })).toBeNull();
  expect(pc.read("containers")).toStartWith("aaa2\t");
  expect(pc.calls("docker").filter((call) => call.startsWith("docker stop"))).toEqual(["docker stop bbb1"]);
  expect(await listed()).toEqual([]);
}, 30e3);

test("Stop of anything that isn't listed ends nothing: Monland's, the computer's own, the user's", async () => {
  const before = [pc.up(), pc.read("crontab"), pc.read("containers")];
  for (const id of ["user monland-serve.service", "user monland-hold-ab12-1.service", "user app-gnome-editor.service", "user linked.service", "user vpn.service", "cron 0 3 * * * backup", "container shop-db"]) {
    expect(await ask({ $: "stop", id })).toBe("It no longer runs.");
  }
  expect([pc.up(), pc.read("crontab"), pc.read("containers")]).toEqual(before);
});

test("a unit whose file names others to disable with it is stopped and not disabled, and that is said", async () => {
  const disabled = pc.read("disabled");
  pc.unit("pair.service", { enabled: true, text: "[Install]\nWantedBy=default.target\nAlso=dbus.socket\n" });
  expect(await names()).toEqual(["pair.service"]);
  expect(await ask({ $: "stop", id: "user pair.service" })).toContain("starts again with the computer");
  expect(pc.up()).not.toContain("pair.service");
  expect(pc.read("disabled")).toBe(disabled);
});

test("one that is the user's isn't listed again, a timer's service with it", async () => {
  pc.unit("mine.timer");
  pc.unit("mine.service", { by: "mine.timer" });
  expect(await names()).toEqual(["mine.timer"]);
  expect(await ask({ $: "mine", id: "user mine.timer" })).toBeNull();
  expect(await names()).toEqual([]);
  expect(pc.up()).toContain("mine.timer");
});

test("one of the whole computer's is listed and stopped too, and the user's of the same name goes on", async () => {
  pc.unit("twin.service");
  pc.unit("twin.service", { scope: "--system" });
  pc.unit("ssh.service", { scope: "--system", link: "/usr/bin/env" });
  expect((await listed()).map((r) => r.id).sort()).toEqual(["system twin.service", "user twin.service"]);
  expect(await ask({ $: "stop", id: "system twin.service" })).toBeNull();
  expect([pc.up("--system"), pc.up().includes("twin.service")]).toEqual([["ssh.service"], true]);
});

test("a crontab that didn't change isn't read again", async () => {
  if (!fs.existsSync("/var/spool/cron")) {
    return;
  }
  await listed();
  const before = pc.calls("crontab").length;
  await listed();
  expect(pc.calls("crontab").length).toBe(before);
});

test("where there is no systemd, cron or Docker nothing is listed and nothing fails", async () => {
  const PATH = process.env.PATH;
  process.env.PATH = path.join(DIR, "none");
  expect(await Lookout.answer({ $: "list" })).toMatchObject({ why: null });
  expect(await listed()).toEqual([]);
  process.env.PATH = PATH;
});
