import * as fs from "node:fs";
import * as path from "node:path";

const FOLDER = path.resolve(import.meta.dir, "../../extensions");
const PACK = /^extension\.([a-z0-9-]+)-([a-z0-9]+)\.tgz$/;

// code: its folder in the checkout Monland runs from; pack: its folder as
// ops/build.ts packed it into the program, commit the pack's hash
export type Shipped = { id: string; code: string } | { id: string; commit: string; pack: Blob };

export function shipped(): Shipped[] {
  const packs = Bun.embeddedFiles.flatMap((pack) => {
    const [, id, commit] = PACK.exec("name" in pack ? String(pack.name) : "") ?? [];
    return id === undefined ? [] : [{ id, commit, pack }];
  });
  const folders = packs.length > 0 || !fs.existsSync(FOLDER) ? [] : fs.readdirSync(FOLDER);
  return [...packs, ...folders.map((id) => ({ id, code: path.join(FOLDER, id) }))];
}
