import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { down, fake, Monland, tag, until } from "../rig.ts";

afterAll(down);

// a device's command busy until its session is let go
function busy(name: string): [string, object] {
  return ["shell", { device: "box", command: "until [ -f " + name + " ]; do :; done; echo " + name + "-done", timeout: 1 }];
}

const NOW = z.object({ using: z.array(z.object({ mon: z.string(), submon: z.string().optional(), name: z.string(), mon_name: z.string(), cpu: z.number() })) });

async function using(k: Monland) {
  const got = await k.api("POST", "/api/addons/this-pc/call", { mon: k.mon, name: "now", input: { mons: true } });
  return NOW.parse(JSON.parse(String(got.json.text))).using;
}

test("what a submon has a device run is the submon's and not its mon's, a mon's own is the mon's, and each is gone once it ends", async () => {
  const k = await Monland.up();
  const t = tag();
  const box = await k.device("box");
  await fake.next(t + ": work", { what: "tool", calls: [busy(t + "s")] });
  const [s] = await k.submons({ task: t + ": work", name: "digger", memory: false });
  const names = async () => (await using(k)).filter((x) => x.cpu > 0).map((x) => [x.name, x.mon_name, x.mon, x.submon].join(" ")).sort();
  const digger = "digger Monland " + k.mon + " " + s.id;
  await until("the submon's alone", async () => (await names()).join() === digger, 20000);

  await fake.next(t + ": go", { what: "tool", calls: [busy(t + "m")] });
  await k.tell(t + ": go");
  await until("both", async () => (await names()).join() === "Monland Monland " + k.mon + " ," + digger, 20000);

  fs.writeFileSync(path.join(box.scratch, k.mon, t + "s"), "");
  fs.writeFileSync(path.join(box.scratch, k.mon, t + "m"), "");
  await until("none", async () => (await using(k)).length === 0, 20000);
  expect(await names()).toEqual([]);
}, 90e3);
