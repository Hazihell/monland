import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import * as config from "../config/config.ts";
import { err_code, err_why } from "../../lib/err.ts";
import { get, parse, text_of } from "../../lib/json.ts";

const DIRTY = new Set<string>();
let WAITS: Array<() => void> = [];
let RUN: Promise<void> | null = null;
let SHARED: Database | null = null;
const LEFT_OUT = new Set<string>();

export namespace Disk {

  export function open(): Database {
    if (SHARED === null) {
      fs.mkdirSync(config.DIR, { recursive: true, mode: 0o700 });
      SHARED = db(config.DIR + "/monhive.db");
    }
    return SHARED;
  }

  // a db the processes share, each waiting its turn to write (the wait
  // set first: the switch to WAL locks too)
  function db(file: string): Database {
    const db = new Database(file, { create: true });
    db.run("pragma busy_timeout = 10000; pragma journal_mode = wal; pragma synchronous = normal;");
    return db;
  }

  // columns as they're stored: 0 or 1; "" for none; JSON
  export const FLAG = z.number().transform((n) => n !== 0);

  export function none<S extends z.ZodType<unknown, string>>(some: S) {
    return z.union([z.literal("").transform(() => null), some]);
  }

  export function json<T>(value: z.ZodType<T>) {
    return z.string().transform(parse).pipe(value);
  }

  // a row as its table's schema reads it; throws on one it can't, as one
  // with a status only a later version knows
  export function row<T>(table: string, schema: z.ZodType<T>, x: unknown): T {
    const got = schema.safeParse(x);
    if (!got.success) {
      const why = got.error.issues.map(({ path: at, message, code }) => at.join(".") + (at.length === 1 && (code === "invalid_value" || code === "invalid_union") ? " " + JSON.stringify(get(x, String(at[0]))) : "") + ": " + message);
      throw new Error("this version can't read the row " + text_of(get(x, "id") ?? get(x, "submon") ?? get(x, "whose"), "?") + " of " + table + ": " + why.join("; "));
    }
    return got.data;
  }

  // the rows read can read, each other one told once in the log
  export function readable<T>(rows: unknown[], read: (x: unknown) => T): T[] {
    return rows.flatMap((x) => {
      try {
        return [read(x)];
      } catch (err) {
        const why = err_why(err);
        if (!LEFT_OUT.has(why)) {
          LEFT_OUT.add(why);
          console.error("monhive: " + why);
        }
        return [];
      }
    });
  }

  export function wrote(file: string): Promise<void> {
    DIRTY.add(file);
    return synced();
  }

  export function synced(): Promise<void> {
    if (DIRTY.size === 0) {
      return RUN ?? Promise.resolve();
    }
    const done = new Promise<void>((ok) => WAITS.push(ok));
    RUN ??= run();
    return done;
  }

  async function run(): Promise<void> {
    while (DIRTY.size > 0) {
      const files = [...DIRTY];
      const waits = WAITS;
      DIRTY.clear();
      WAITS = [];
      await flush(files).catch((err: unknown) => console.error("disk: a flush failed: " + err_why(err)));
      waits.forEach((ok) => ok());
    }
    RUN = null;
  }

  // each file fsynced, then (but on Windows, which can't open a folder to
  // sync it) each folder they are in, so a file new there or moved in
  // place (a rename) is durable too
  async function flush(files: string[]): Promise<void> {
    await Promise.all(files.map(fsync));
    if (process.platform !== "win32") {
      await Promise.all([...new Set(files.map((file) => path.dirname(file)))].map(fsync));
    }
  }

  // a file (or folder) gone since needs none. Windows flushes only a file
  // opened to write (FlushFileBuffers), so there it is opened so, writing
  // nothing
  async function fsync(file: string): Promise<void> {
    const handle = await fs.promises.open(file, process.platform === "win32" ? "r+" : "r").catch((err: unknown) => {
      if (err_code(err) !== "ENOENT") {
        throw err;
      }
      return null;
    });
    try {
      await handle?.sync();
    } finally {
      await handle?.close();
    }
  }

}
