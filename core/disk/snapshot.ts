import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { get } from "../../lib/json.ts";
import { DATA_DIR } from "../../lib/env.ts";

// the data folder copied to dir, monland.db whole though it's in use
export function snapshot(dir: string): void {
  const data = DATA_DIR;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const skip = (name: string) => /^claude-/.test(name) || name === "lock" || name === "server.pid" || name === "commands" || name === "submon-commands" || /^monland\.db/.test(name);
  // extensions: what addons were called, in a data folder the new version has not started on yet
  const left_out = /^(?:addons|extensions)[\\/][^\\/]+[\\/]data[\\/]nobackup$/;
  for (const name of fs.readdirSync(data).filter((n) => !skip(n))) {
    // a held turn's socket lives only as long as its holder: nothing to restore
    fs.cpSync(path.join(data, name), path.join(dir, name), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, filter: (from) => !left_out.test(path.relative(data, from)) && !fs.lstatSync(from).isSocket() });
  }
  const db = path.join(data, "monland.db");
  if (fs.existsSync(db)) {
    const from = new Database(db, { readonly: true });
    from.run("VACUUM INTO '" + path.join(dir, "monland.db").replace(/'/g, "''") + "'");
    from.close();
    const copy = new Database(path.join(dir, "monland.db"), { readonly: true });
    const check = copy.query("pragma integrity_check").get();
    copy.close();
    if (get(check, "integrity_check") !== "ok") {
      throw new Error("the backup of monland.db failed its integrity check: " + JSON.stringify(check));
    }
  }
}
