import * as fs from "node:fs";
import * as path from "node:path";

const FOLDER = path.resolve(import.meta.dir, "../../extensions");
const PACK = /^extension\.([a-z0-9-]+)-([a-z0-9]+)\.tgz$/;

export type Shipped = { id: string; code: string } | { id: string; hash: string; pack: Blob };

export function shipped(): Shipped[] {
  const packs = Bun.embeddedFiles.flatMap((pack) => {
    const [, id, hash] = PACK.exec("name" in pack ? String(pack.name) : "") ?? [];
    return id === undefined ? [] : [{ id, hash, pack }];
  });
  const folders = packs.length > 0 || !fs.existsSync(FOLDER) ? [] : fs.readdirSync(FOLDER);
  return [...packs, ...folders.map((id) => ({ id, code: path.join(FOLDER, id) }))];
}
