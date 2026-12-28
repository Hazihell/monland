import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Lookout } from "../../core/commands/commands.ts";
import { Outsiders } from "../outsiders.ts";

test("a sudo that hangs and can't be killed keeps nothing else from the list, and Stop still ends what it can", async () => {
  if (!fs.existsSync("/var/spool/cron")) {
    return;
  }
  const pc = new Outsiders();
  process.env.PATH = pc.bin + ":" + process.env.PATH;
  process.getuid = () => 1000;
  fs.writeFileSync(path.join(pc.bin, "sudo"), "#!/bin/sh\ntrap '' TERM\ni=0; while [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done\n", { mode: 0o755 });
  fs.writeFileSync(path.join(DIR, "outside.json"), JSON.stringify({ first_look: Date.now(), mine: [], roots: true }));
  await Bun.sleep(20);
  pc.unit("web.service");
  expect((await Lookout.answer({ $: "stop", id: "user web.service" })).why).toBeNull();
  expect(pc.up()).toEqual([]);
}, 15e3);
