import { DIR } from "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Capacity, Submon } from "../../features/submons/submons.ts";
import { halt, transient } from "../../core/service/service.ts";
import { mon_id, submon_id } from "../ids.ts";
import { until } from "../rig.ts";

// a submon's use as its mon is told it: cores and GB now, then at most
const TOLD = /^uses now (\d+\.\d) cores and (\d+\.\d) GB; at most (\d+\.\d) cores and (\d+\.\d) GB so far$/;

test("a running submon uses what its process tree uses now, and at most what it used at a reading in its run, which is told after the run too, not as a new run's", async () => {
  const id = submon_id(crypto.randomUUID().slice(0, 8));
  const dir = path.join(DIR, "submons", id);
  fs.mkdirSync(dir, { recursive: true });
  Submon.add({ id, name: "heavy", mon: mon_id("mon1"), repo: null, base: null, branch: null, worktree: "/scratch/mon1/submons/heavy", provider: "claude", account: "", model: "claude-haiku-7-1", effort: "low", memory: false, write: true, dir, script: null, lead: null, report: "mon", ephemeral: false }, "the task");
  const unit = { name: "monland-hold-" + id + "-1", dir };
  Submon.set(id, { unit: unit.name });
  const [held, drop, gone] = ["held", "drop", "gone"].map((f) => path.join(dir, f));
  // its shell's child holds 256 MB and keeps a core busy till it's let go
  const child = path.join(dir, "child.ts");
  fs.writeFileSync(child, [
    "const fs = require(\"node:fs\");",
    "const held = Buffer.alloc(256 * 2 ** 20, 1);",
    "fs.writeFileSync(" + JSON.stringify(held) + ", \"\");",
    "for (let i = 0; !fs.existsSync(" + JSON.stringify(drop) + "); i++) held[i % held.length]++;",
  ].join("\n"));
  expect(transient(unit, "a test unit", ["sh", "-c", process.execPath + " " + child + "; touch " + gone + "; sleep 300"], {})).toBeNull();
  try {
    await until("it holds its memory", () => fs.existsSync(held));
    expect(Capacity.used(id)).toMatch(/^uses now 0\.3 GB \(CPU not measured yet\); at most 0\.3 GB \(CPU not measured yet\) so far$/);
    const busy = await until("its core kept busy", () => {
      const got = TOLD.exec(Capacity.used(id) ?? "");
      return Number(got?.[1]) > 0.2 && got;
    });
    expect(busy[2]).toBe("0.3");

    fs.writeFileSync(drop, "");
    await until("its child ended", () => fs.existsSync(gone));
    const after = await until("its child's memory gone", () => {
      const got = TOLD.exec(Capacity.used(id) ?? "");
      return got?.[2] === "0.0" && got;
    });
    expect(Number(after[3])).toBeGreaterThanOrEqual(Number(busy[1]));
    expect(after[4]).toBe("0.3");

    halt(unit);
    Submon.move(id, "stop", "", null, () => false);
    expect(await until("its run told as ended", () => Capacity.used(id)?.startsWith("used ") && Capacity.used(id))).toBe("used at most " + after[3] + " cores and 0.3 GB in its last run");

    // a new run, its holder not read yet: none of the last run's use is its
    expect(Submon.again(id, "go on")).not.toBeNull();
    Submon.set(id, { unit: "monland-hold-" + id + "-2" });
    expect(Capacity.used(id)).toBeNull();
  } finally {
    halt(unit);
  }
});
