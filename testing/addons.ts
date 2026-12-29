import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Value } from "../protocol/addon.ts";
import { git, ROOT } from "./rig.ts";

export type Raw = { id: string; name: string; protocol: number; main?: string; tools: Array<{ name: string; timeout?: number; input: object }>; commands?: Array<{ name: string; info: string; input: object }>; settings: Array<{ key: string; def?: Value }>; starts?: { info: string; input: object; required?: boolean }; app?: { address?: string; places?: string[]; [key: string]: unknown } };

export function placed(id: string, code: string, places = ["menu", "page"]): string {
  const input = { type: "object", properties: { text: { type: "string" } } };
  return example(id, (m) => (m.app = { experimental: true, file: "app.tsx", places, calls: [{ name: "says", info: "Says the text back.", input, rerun: true }, { name: "fails", info: "Fails.", input }] }), { "app.tsx": code });
}

// one whose part in the app builds only while there is a file `needs`, and adds
// a line to `needs`.builds each time
export function needing(id: string, needs: string): string {
  const dir = placed(id, "import { built } from './built.ts' with { type: 'macro' };\nconst n = built();\nexport const Menu = () => <p>{\"Lake \" + n}</p>;\n", ["menu"]);
  fs.writeFileSync(path.join(dir, "built.ts"), "import * as fs from 'node:fs';\nexport function built() { fs.appendFileSync(" + JSON.stringify(needs + ".builds") + ", 'built\\n'); return fs.readFileSync(" + JSON.stringify(needs) + ", 'utf8'); }\n");
  commit(dir, () => {});
  return dir;
}

export function asks_at_starts(id: string, required = true): string {
  return example(id, (m) => (m.starts = { info: "The lake it sails on.", input: { type: "object", properties: { lake: { type: "string" } }, required: ["lake"] }, required }));
}

export function sightings(id = "sightings", change: (manifest: Raw) => void = () => {}, files: Record<string, string> = {}): string {
  return example(id, change, files, "sightings");
}

export function example(id: string, change: (manifest: Raw) => void = () => {}, files: Record<string, string> = {}, from = "addon"): string {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "addon-")), id);
  fs.cpSync(path.join(ROOT, "testing", from), dir, { recursive: true });
  Object.entries(files).forEach(([name, text]) => fs.writeFileSync(path.join(dir, name), text));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "test");
  commit(dir, (manifest) => {
    manifest.id = id;
    change(manifest);
  });
  return dir;
}

export function built(...dirs: string[]): string {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), "built-"));
  const packs = [...dirs.map((dir) => ["addon." + path.basename(dir), dir]), ["template", path.join(ROOT, "core/addons/template")]].map(([name, dir]) => {
    const pack = path.join(to, name + ".tgz");
    Bun.spawnSync(["tar", "-czf", pack, "-C", dir, "."]);
    return pack;
  });
  const p = Bun.spawnSync(["bun", "build", "--compile", path.join(ROOT, "ops/cli.ts"), ...packs, "--outfile", path.join(to, "monland")]);
  if (!p.success) {
    throw new Error("no program: " + p.stderr.toString());
  }
  return path.join(to, "monland");
}

export function commit(dir: string, change: (manifest: Raw) => void): void {
  const file = path.join(dir, "addon.json");
  const manifest: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  change(manifest as Raw);
  fs.writeFileSync(file, JSON.stringify(manifest));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "change");
}

export function kept(home: string, id: string, file: string): string {
  try {
    return fs.readFileSync(path.join(home, "addons", id, "data", file), "utf8");
  } catch {
    return "";
  }
}

export function pids(home: string, id: string): number[] {
  return kept(home, id, "starts").split("\n").filter(Boolean).map(Number);
}
