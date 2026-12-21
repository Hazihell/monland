import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Holders } from "../../Holders.ts";
import type { Told } from "../../Wire.ts";

// a holder that, linked to, tells an event of a newer version's and then
// one this side knows, and prints each ack it gets
const HOLDER = `
const net = require("node:net");
net.createServer((s) => {
  s.setEncoding("utf8");
  s.on("data", (chunk) => {
    for (const line of chunk.split("\\n").filter((l) => l !== "")) {
      const msg = JSON.parse(line);
      if (msg.$ === "hello") {
        s.write(JSON.stringify({ $: "welcome", seq: 0 }) + "\\n");
        s.write(JSON.stringify({ $: "ev", seq: 1, at: 1, ev: { k: "newer" } }) + "\\n");
        s.write(JSON.stringify({ $: "ev", seq: 2, at: 2, ev: { k: "text", text: "known" } }) + "\\n");
      } else if (msg.$ === "ack") {
        console.log(msg.seq);
      }
    }
  });
}).listen(process.argv[1]);
setTimeout(() => process.exit(0), 1500);
`;

async function linked(id: string, acks: boolean): Promise<{ told: Told[]; acked: number[] }> {
  const dir = path.join(DIR, id);
  fs.mkdirSync(dir);
  const holder = { id, dir, unit: "monhive-hold-" + id + "-1", sock: path.join(dir, "hold-1.sock") };
  const told: Told[] = [];
  Holders.boot({
    mine: (x) => x === id, acks, holder: () => ({ holder, ack: 0 }),
    told: (_, t) => {
      told.push(t);
      if (acks) {
        Holders.ack(id, t.seq);
      }
      return () => {};
    },
    welcome: () => {}, gone: () => {}, call: () => {}, took: () => {},
  });
  const p = Bun.spawn(["bun", "-e", HOLDER, holder.sock], { env: { ...process.env, MONHIVE_HOLD: holder.unit }, stdout: "pipe" });
  fs.writeFileSync(path.join(dir, holder.unit + ".pid"), String(p.pid));
  while (!fs.existsSync(holder.sock)) {
    await Bun.sleep(10);
  }
  Holders.adopt(id);
  const out = await new Response(p.stdout).text();
  Holders.forget(holder);
  return { told, acked: out.split("\n").filter((l) => l !== "").map(Number) };
}

test("an event a holder tells that this side doesn't know is acked but not taken in", async () => {
  expect(await linked("acked", false)).toEqual({ told: [{ seq: 2, at: 2, ev: { k: "text", text: "known" } }], acked: [1, 2] });
});

test("a runner that acks itself acks past an event this side doesn't know with the next it takes in", async () => {
  expect(await linked("self", true)).toEqual({ told: [{ seq: 2, at: 2, ev: { k: "text", text: "known" } }], acked: [2] });
});
