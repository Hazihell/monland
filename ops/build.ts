import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const ROOT = path.dirname(import.meta.dir);

const here   = (process.platform === "win32" ? "windows" : process.platform) + "-" + process.arch;
const target = process.argv[2] ?? "bun-" + here;
const out    = process.argv[3] ?? (target.startsWith("bun-windows") ? "monland.exe" : "monland");

const [, system, cpu] = target.split("-");

function run(cmd: string[], cwd = ROOT): void {
  const p = Bun.spawnSync(cmd, { cwd, stdio: ["inherit", "inherit", "inherit"] });
  if (p.exitCode !== 0) {
    throw new Error(cmd.join(" ") + ": exit " + p.exitCode);
  }
}

// each extension that comes with Monland, with its packages for the target
function pack(id: string, to: string): string {
  const [dir, file] = [path.join(to, id), path.join(to, "extension." + id + ".tgz")];
  fs.cpSync(path.join(ROOT, "extensions", id), dir, { recursive: true, filter: (from) => path.basename(from) !== "node_modules" });
  if (fs.existsSync(path.join(dir, "bun.lock"))) {
    run(["bun", "install", "--production", "--frozen-lockfile", "--ignore-scripts", "--os=" + (system === "windows" ? "win32" : system), "--cpu=" + cpu], dir);
  }
  run(["tar", "-czf", file, "-C", dir, "."]);
  return file;
}

const packs = fs.mkdtempSync(path.join(os.tmpdir(), "monland-build-"));
try {
  run(["bun", "run", "ui"]);
  run(["bun", "build", "--compile", "--target=" + target, "ops/cli.ts", ...fs.readdirSync(path.join(ROOT, "extensions")).map((id) => pack(id, packs)), "--outfile", out]);
} finally {
  fs.rmSync(packs, { recursive: true, force: true });
}
