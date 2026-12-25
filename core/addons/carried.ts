import * as fs from "node:fs";
import * as path from "node:path";
import { sweep } from "../service/service.ts";
import { move_over, write_whole } from "../write/write.ts";
import { DATA_DIR } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";

const OLD = DATA_DIR + "/extensions";

export function carry_over(to: string): void {
  if (!fs.existsSync(OLD)) {
    return;
  }
  end_left_running();
  if (fs.existsSync(to)) {
    move_private_files(to);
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
    const text = fs.existsSync(now) ? null : text_of(path.join(OLD, file));
    if (text !== null) {
      // the old one stays: the library beside it imports it
      write_whole(now, text);
    }
  }
}

// one that can't be read is listed as broken, and must not keep the server from starting
function text_of(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    console.error("monland: " + file + " can't be read, so its addon won't run: " + err_why(err));
    return null;
  }
}

// they are deleted after 24 hours only from the folder in use
function move_private_files(to: string): void {
  const [from, into] = [OLD, to].map((dir) => path.join(dir, "secrets", "data", "nobackup"));
  for (const name of fs.existsSync(from) ? fs.readdirSync(from) : []) {
    fs.mkdirSync(into, { recursive: true, mode: 0o700 });
    if (fs.existsSync(path.join(into, name))) {
      // the names are unique, so it is a copy
      fs.rmSync(path.join(from, name), { recursive: true, force: true });
    } else {
      move_over(path.join(from, name), path.join(into, name));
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
