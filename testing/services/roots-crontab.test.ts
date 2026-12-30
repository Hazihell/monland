import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Lookout } from "../../core/commands/commands.ts";
import { Outsiders } from "../outsiders.ts";
import { until } from "../rig.ts";

const pc = new Outsiders();
process.env.PATH = pc.bin + ":" + process.env.PATH;
process.getuid = () => 1000;

const ROOTS = path.join(pc.dir, "roots");
const listed = async () => (await Lookout.answer({ $: "stop", id: "none" })).rows.map((r) => r.id).filter((id) => !id.startsWith("cron /etc/"));

test("root's crontab, read for the first time after the first look, holds the user's lines; one added since is listed, and Stop changes that line alone", async () => {
  if (!fs.existsSync("/var/spool/cron")) {
    return;
  }
  fs.writeFileSync(path.join(DIR, "outside.json"), JSON.stringify({ first_look: Date.now(), mine: [], roots: false }));
  fs.writeFileSync(ROOTS, "MAILTO=ana\n0 3 * * * old\n");
  pc.cron("5 5 * * * same");
  expect(await listed()).toEqual(["cron 5 5 * * * same"]);
  fs.appendFileSync(ROOTS, "5 5 * * * same\n6 6 * * * other\n");
  expect((await listed()).sort()).toEqual(["cron 5 5 * * * same", "cron root's 5 5 * * * same", "cron root's 6 6 * * * other"]);
  expect((await Lookout.answer({ $: "stop", id: "cron root's 5 5 * * * same" })).why).toBeNull();
  expect(fs.readFileSync(ROOTS, "utf8")).toMatch(/^MAILTO=ana\n0 3 \* \* \* old\n# stopped in Monland \S+: 5 5 \* \* \* same\n6 6 \* \* \* other\n$/);
  expect(pc.read("crontab")).toBe("5 5 * * * same\n");
});

test("a Stop whose sudo goes on only after the user has changed root's crontab leaves it as it is", async () => {
  if (!fs.existsSync("/var/spool/cron")) {
    return;
  }
  const before = fs.readFileSync(ROOTS, "utf8");
  fs.writeFileSync(path.join(pc.dir, "meanwhile"), "echo '# mine' >> \"$HERE/roots\"\n");
  expect((await Lookout.answer({ $: "stop", id: "cron root's 6 6 * * * other" })).why).toBe("It was changed meanwhile.");
  expect(fs.readFileSync(ROOTS, "utf8")).toBe(before + "# mine\n");
  fs.rmSync(path.join(pc.dir, "meanwhile"));
});

test("a sudo that wants a password is asked once", async () => {
  if (!fs.existsSync("/var/spool/cron")) {
    return;
  }
  fs.rmSync(ROOTS);
  const asked = () => pc.calls("sudo").length;
  const before = asked();
  expect(await listed()).toEqual(["cron 5 5 * * * same"]);
  pc.cron("7 7 * * * more");
  await listed();
  await listed();
  expect(asked() - before).toBe(1);
});

test("where cron is installed after the first look, a command's line in root's crontab is listed", () => {
  if (!fs.existsSync("/var/spool")) {
    return;
  }
  const script = `
    process.getuid = () => 1000;
    const { Lookout } = await import(process.argv[1]);
    const fs = await import("node:fs");
    Lookout.boot();
    while (!fs.existsSync(process.env.MONLAND_DIR + "/outside.json")) await Bun.sleep(20);
    fs.mkdirSync("/var/spool/cron");
    fs.writeFileSync(process.argv[2], "8 8 * * * late\\n");
    console.log((await Lookout.answer({ $: "stop", id: "none" })).rows.map((r) => r.id).filter((id) => id.startsWith("cron root")).join());`;
  const { stdout } = Bun.spawnSync(["unshare", "-m", "sh", "-c", "mount -t tmpfs tmpfs /var/spool && exec \"$@\"", "sh", "bun", "-e", script, path.resolve("core/commands/commands.ts"), ROOTS], { env: { ...process.env, MONLAND_DIR: fs.mkdtempSync(path.join(DIR, "late-")) }, stdout: "pipe", stderr: "inherit" });
  expect(stdout.toString()).toBe("cron root's 8 8 * * * late\n");
});

test("root's container is listed by its name, one of another program's or with no id isn't, and Stop ends it by its id", async () => {
  const conmon = (id: string, name: string, exits: string) => Bun.spawn(["bash", "-c", "exec -a /usr/bin/conmon bun -e 'setInterval(() => {}, 1e6)' -- \"$@\"", "bash", "--api-version", "1", "-c", id, "-u", id, "-n", name, "--exit-dir", exits]);
  const all = [conmon("e".repeat(64), "roots-web", "/run/libpod/exits"), conmon("f".repeat(64), "k8s", "/var/run/crio/exits"), conmon("--all", "photos", "/run/libpod/exits")];
  try {
    const rows = await until("it in the list", async () => {
      const got = (await Lookout.answer({ $: "stop", id: "none" })).rows.filter((r) => r.kind === "container");
      return got.length > 0 && got;
    }, 5000);
    expect(rows.map((r) => r.name)).toEqual(["roots-web"]);
    expect((await Lookout.answer({ $: "stop", id: rows[0].id })).why).toBeNull();
    expect(pc.calls("sudo").at(-1)).toBe("sudo -n podman stop " + "e".repeat(64));
  } finally {
    all.forEach((p) => p.kill());
  }
});
