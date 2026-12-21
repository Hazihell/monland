import * as path from "node:path";

const ROOT = path.dirname(import.meta.dir);

const here   = (process.platform === "win32" ? "windows" : process.platform) + "-" + process.arch;
const target = process.argv[2] ?? "bun-" + here;
const out    = process.argv[3] ?? (target.startsWith("bun-windows") ? "monhive.exe" : "monhive");

function run(cmd: string[]): void {
  const p = Bun.spawnSync(cmd, { cwd: ROOT, stdio: ["inherit", "inherit", "inherit"] });
  if (p.exitCode !== 0) {
    throw new Error(cmd.join(" ") + ": exit " + p.exitCode);
  }
}

run(["bun", "run", "ui"]);
run(["bun", "build", "--compile", "--target=" + target, "ops/cli.ts", "--outfile", out]);
