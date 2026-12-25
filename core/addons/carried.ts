import * as fs from "node:fs";
import * as path from "node:path";
import { sweep } from "../service/service.ts";
import { move_over, write_whole } from "../write/write.ts";
import { DATA_DIR } from "../../lib/env.ts";

const OLD = DATA_DIR + "/extensions";

export function carry_over(to: string): void {
  if (!fs.existsSync(OLD)) {
    return;
  }
  end_left_running();
  if (fs.existsSync(to)) {
    console.error("monland: " + OLD + " is left as it is, and nothing in it is used: the addons are in " + to);
    return;
  }
  name_manifests();
  repoint_untold_files(path.join(OLD, "secrets", "data", "waiting.json"), to);
  move_over(OLD, to);
  console.log("monland: the addons are now in " + to + ", moved from " + OLD);
}

function end_left_running(): void {
  if (process.platform === "linux") {
    fs.readdirSync(OLD).forEach((name) => sweep(path.join(OLD, name), "SIGKILL"));
  }
}

function name_manifests(): void {
  for (const file of fs.globSync(["*/{code,dev-*}/extension.json", ".old-*/extension.json"], { cwd: OLD })) {
    const now = path.join(OLD, path.dirname(file), "addon.json");
    if (!fs.existsSync(now)) {
      // the old one stays: the library beside it imports it
      write_whole(now, fs.readFileSync(path.join(OLD, file), "utf8"));
    }
  }
}

function repoint_untold_files(file: string, to: string): void {
  if (fs.existsSync(file)) {
    const home = fs.realpathSync(DATA_DIR);
    const inside = (folder: string) => JSON.stringify(path.join(home, path.basename(folder)) + path.sep).slice(1, -1);
    write_whole(file, fs.readFileSync(file, "utf8").replaceAll(inside(OLD), inside(to)));
  }
}
