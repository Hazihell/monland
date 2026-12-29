import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { quoted } from "../../lib/shell.ts";

const [ROUNDS, ...ROOTS] = process.argv.slice(2);
if (ROOTS.length === 0) {
  throw new Error("bun testing/bench/commands.ts <rounds> <a checkout or a built monland to time> [another ...]");
}
const EACH = 20;
const TOOK = z.array(z.number());
const built = (root: string) => fs.statSync(root).isFile();

const RUN = `
const [root, dir] = process.argv.slice(1);
process.argv[1] = root + "/ops/cli.ts";
const { DeviceTools } = await import(root + "/core/devices/device-tools.ts");
const { Commands } = await import(root + "/core/commands/commands.ts");
Commands.boot({ changed: () => {}, ended: () => {} });
const server = { url: "", token: "", device: "bench", spent: () => {} };
const took = [];
for (let i = 0; i <= ${EACH}; i++) {
  const [id, at] = [crypto.randomUUID(), performance.now()];
  const out = await DeviceTools.run(id, { name: "shell", input: { command: "true # " + i % 4 }, cwd: "bench" }, new AbortController().signal, server);
  took.push(performance.now() - at);
  if (!out.text.startsWith("(exit 0")) {
    throw new Error(out.text);
  }
  Commands.told(id);
}
console.log(JSON.stringify(took.slice(1)));
process.exit(0);
`;

type Way = { name: string; of: (root: string) => boolean; times: (root: string, dir: string) => number[] };

const ran = (argv: string[], env: Record<string, string>, cwd: string): string => {
  const p = Bun.spawnSync(argv, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] });
  if (p.exitCode !== 0) {
    throw new Error(argv[0] + ": exit " + p.exitCode);
  }
  return p.stdout.toString();
};

const WAYS: Way[] = [
  { name: "the shell tool", of: (root) => !built(root), times: (root, dir) => TOOK.parse(JSON.parse(ran(["bun", "-e", RUN, root, dir], { MONLAND_DIR: path.join(dir, "data") }, dir))) },
  {
    name  : "a submon's own shell",
    of    : () => true,
    times : (root, dir) => {
      const job = path.join(dir, "job");
      fs.mkdirSync(path.join(job, "calls"), { recursive: true });
      fs.writeFileSync(path.join(job, "commands.json"), JSON.stringify({ top: path.join(dir, "data", "submon-commands"), mon: "bench", submon: "bench" }));
      return Array.from({ length: EACH }, (_, i) => {
        const id = crypto.randomUUID();
        fs.writeFileSync(path.join(job, "calls", id), JSON.stringify({ command: "true # " + i % 4 }));
        const [out, at] = [path.join(dir, "out"), performance.now()];
        ran(["/bin/sh", "-c", "exec " + [...(built(root) ? [root] : ["bun", path.join(root, "ops/cli.ts")]), "within", job, dir, "/bin/bash", "eval 'true # " + i % 4 + "'"].map(quoted).join(" ") + " > " + quoted(out)], {}, dir);
        const took = performance.now() - at;
        fs.rmSync(path.join(job, "calls"), { recursive: true });
        fs.mkdirSync(path.join(job, "calls"));
        return took;
      });
    },
  },
];

const at = (all: number[], part: number) => all.toSorted((a, b) => a - b)[Math.floor(all.length * part)];

for (const { name, of, times } of WAYS) {
  const roots = ROOTS.filter(of);
  const all = new Map(roots.map((root) => [root, [] as number[]]));
  for (let round = 0; round < Number(ROUNDS); round++) {
    for (const root of round % 2 === 0 ? roots : roots.toReversed()) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
      all.get(root)?.push(...times(root, dir));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  all.forEach((took, root) => console.log([name, root, took.length + " runs", ...[["half", 0.5], ["p90", 0.9], ["p99", 0.99]].map(([what, part]) => String(what) + " " + at(took, Number(part)).toFixed(1) + " ms")].join("  ")));
}
