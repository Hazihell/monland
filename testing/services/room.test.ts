import "../home.ts";
import { expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";

const [KEEPERS, ROUNDS, EVERY] = [6, 40, 150];

const KEEPER = `
const { Room } = await import(${JSON.stringify(path.resolve("core/commands/room.ts"))});
const [data, from] = process.argv.slice(1);
const started = [];
for (let round = 0; round < ${ROUNDS}; round++) {
  const at = Number(from) + round * ${EVERY};
  await Bun.sleep(Math.max(0, at - Date.now() - 3));
  while (Date.now() < at);
  const turn = Room.join(data, "key", { id: String(process.pid), mon: "m1", when: "alone", needs: 0 }, { waits: () => {}, holds: () => {} });
  turn.come.then((come) => come && started.push([round, Date.now()]));
  await Bun.sleep(70);
  const end = Date.now();
  turn.over();
  const last = started.at(-1);
  if (last?.[0] === round) {
    last.push(end);
  }
}
console.log(JSON.stringify(started));
process.exit(0);
`;

test("of commands that ask for the computer alone in the same moment, no two run at once", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "line-"));
  const from = String(Date.now() + 1500);
  const keepers = Array.from({ length: KEEPERS }, () => Bun.spawn(["bun", "-e", KEEPER, data, from], { stdout: "pipe" }));
  const runs = z.array(z.array(z.tuple([z.number(), z.number(), z.number()]))).parse(await Promise.all(keepers.map((p) => new Response(p.stdout).json()))).flat().sort((a, b) => a[1] - b[1]);
  expect(runs.length).toBeGreaterThan(0);
  expect(runs.filter(([, start], i) => i > 0 && start < runs[i - 1][2])).toEqual([]);
}, 60e3);
