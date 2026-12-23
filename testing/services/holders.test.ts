import { DIR } from "../home.ts";
import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Holders } from "../../core/holders/holders.ts";
import type { Told } from "../../protocol/hold.ts";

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
  const holder = { id, dir, unit: "monland-hold-" + id + "-1", sock: path.join(dir, "hold-1.sock") };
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
  const p = Bun.spawn(["bun", "-e", HOLDER, holder.sock], { env: { ...process.env, MONLAND_HOLD: holder.unit }, stdout: "pipe" });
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

const RESENDS = `
const net = require("node:net");
net.createServer((s) => {
  s.setEncoding("utf8");
  s.on("error", () => {});
  s.on("data", (chunk) => {
    for (const line of chunk.split("\\n").filter((l) => l !== "")) {
      const msg = JSON.parse(line);
      if (msg.$ === "hello") {
        const evs = [1, 2, 3].filter((seq) => seq > msg.ack).map((seq) => ({ $: "ev", seq, at: seq, ev: { k: "text", text: "line " + seq } }));
        s.write([{ $: "welcome", seq: 3 }, ...evs].map((m) => JSON.stringify(m) + "\\n").join(""));
      } else if (msg.$ === "ack" && msg.seq === 3) {
        process.exit(0);
      }
    }
  });
}).listen(process.argv[1]);
`;

test("an event that couldn't be taken in is told again before any after it, so none is lost", async () => {
  const id = "refused";
  const dir = path.join(DIR, id);
  fs.mkdirSync(dir);
  const holder = { id, dir, unit: "monland-hold-" + id + "-1", sock: path.join(dir, "hold-1.sock") };
  const taken: number[] = [];
  let fails = 1;
  Holders.boot({
    mine: (x) => x === id, holder: () => ({ holder, ack: taken.at(-1) ?? 0 }),
    told: (_, t) => {
      if (t.seq === 2 && fails-- > 0) {
        throw new Error("database is locked");
      }
      taken.push(t.seq);
      return () => {};
    },
    welcome: () => {}, gone: () => {}, call: () => {}, took: () => {},
  });
  const p = Bun.spawn(["bun", "-e", RESENDS, holder.sock], { env: { ...process.env, MONLAND_HOLD: holder.unit } });
  fs.writeFileSync(path.join(dir, holder.unit + ".pid"), String(p.pid));
  while (!fs.existsSync(holder.sock)) {
    await Bun.sleep(10);
  }
  const errors = spyOn(console, "error").mockImplementation(() => {});
  Holders.adopt(id);
  await Promise.race([p.exited, Bun.sleep(5000)]);
  errors.mockRestore();
  p.kill();
  Holders.forget(holder);
  expect(taken).toEqual([1, 2, 3]);
});

test("an event in the log of a holder that ended, which couldn't be taken in, is taken in once it can be, then the holder is gone", async () => {
  const id = "ended";
  const dir = path.join(DIR, id);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "log.jsonl"), [1, 2].map((seq) => JSON.stringify({ seq, at: seq, ev: { k: "text", text: "line " + seq } }) + "\n").join(""));
  const holder = { id, dir, unit: "monland-hold-" + id + "-1", sock: path.join(dir, "hold-1.sock") };
  const taken: number[] = [];
  let fails = 1;
  const errors = spyOn(console, "error").mockImplementation(() => {});
  const gone = new Promise<void>((ok) => {
    Holders.boot({
      mine: (x) => x === id, holder: () => ({ holder, ack: taken.at(-1) ?? 0 }),
      told: (_, t) => {
        if (t.seq === 2 && fails-- > 0) {
          throw new Error("database is locked");
        }
        taken.push(t.seq);
        return () => {};
      },
      welcome: () => {}, gone: () => ok(), call: () => {}, took: () => {},
    });
  });
  Holders.adopt(id);
  await gone;
  errors.mockRestore();
  Holders.forget(holder);
  expect(taken).toEqual([1, 2]);
});
