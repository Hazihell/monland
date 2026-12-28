import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Lookout } from "../../core/commands/commands.ts";
import { Outsiders } from "../outsiders.ts";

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
