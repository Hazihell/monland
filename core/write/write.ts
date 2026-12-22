import * as fs from "node:fs";
import * as path from "node:path";
import type { z } from "zod";
import { err_code } from "../../lib/err.ts";

const WIN = process.platform === "win32";

// how often, and how far apart (ms), a move Windows refused is tried
// again: a virus scanner or the search indexer may hold the file a moment
const TRIES = 20;
const APART = 50;

// a JSON file by its schema, null where there is none; an Error names the
// file and what is wrong with it, never what it holds (it may be a secret)
export function read_json<T>(file: string, schema: z.ZodType<T>): T | null {
  const text = text_in(file);
  return text === null ? null : json_as(file, schema, text);
}

export function json_as<T>(what: string, schema: z.ZodType<T>, text: string): T {
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    throw new Error("this version can't read " + what + ": it isn't JSON");
  }
  const got = schema.safeParse(x);
  if (!got.success) {
    throw new Error("this version can't read " + what + ": " + got.error.issues.map(({ path: at, message }) => (at.length === 0 ? "" : at.join(".") + ": ") + message).join("; "));
  }
  return got.data;
}

function text_in(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err_code(err) === "ENOENT") {
      return null;
    }
    throw err;
  }
}

export function write_whole(file: string, text: string | null, mode = 0o600): void {
  if (text === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  const tmp = file + "." + process.pid + ".new";
  try {
    const fd = fs.openSync(tmp, "w", mode);
    try {
      if (!WIN) {
        fs.fchmodSync(fd, mode);
      }
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    move_over(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  sync_dir(path.dirname(file));
}

function sync_dir(dir: string): void {
  if (WIN) {
    return;
  }
  try {
    const fd = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
}

// a file moved over another at once (rename); on Windows tried again
// while it is held (EPERM, EACCES, EBUSY), up to TRIES times
export function move_over(from: string, to: string): void {
  for (let k = 1; ; k++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (!WIN || k >= TRIES || !["EPERM", "EACCES", "EBUSY"].includes(err_code(err) ?? "")) {
        throw err;
      }
      Bun.sleepSync(APART);
    }
  }
}
