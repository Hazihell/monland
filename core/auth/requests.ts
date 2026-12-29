import type { Database } from "bun:sqlite";
import * as crypto from "node:crypto";
import { z } from "zod";
import { type LoginHash, random_token } from "../../lib/ids.ts";
import { Disk } from "../disk/disk.ts";
import { hash } from "./hash.ts";

const MINUTE = 60 * 1000;

const LIFE = { browser: 5 * MINUTE, computer: 15 * MINUTE };
const WAITING = 100;

const TERMINAL = "login ";
const TERMINAL_LIFE = 15 * MINUTE;
const TRIES = 5;

const REQUEST = z.object({
  $: z.literal("request"),
  login: z.string().brand<"LoginHash">(),
  kind: z.enum(["browser", "computer"]),
  what: z.string(),
  at: z.number(),
  host: z.string(),
  here: z.boolean(),
  code: z.string(),
  // the same at every look, or a second look would tell the right code from them
  others: z.tuple([z.string(), z.string()]),
  key: z.string().nullable(),
});

type Asked = z.infer<typeof REQUEST>;

const REQUEST_ROW = z.object({ hash: z.string(), data: Disk.json(REQUEST), expires: z.number() });

const TERMINAL_ROW = z.object({ hash: z.string(), data: Disk.json(z.object({ tries: z.number() })) });

export type Ask = Asked & { id: string; expires: number };

const WAITS = new Map<LoginHash, Set<(yes: boolean) => void>>();

const LIVE = "expires >= ? and data ->> 'kind' is not null";
const OF_TERMINAL = "data ->> 'login' is null and data ->> 'tries' is not null";

function read(x: unknown): Ask | null {
  if (x === null) {
    return null;
  }
  const { hash: id, data, expires } = Disk.row("tickets", REQUEST_ROW, x);
  return { ...data, id, expires };
}

export namespace Requests {

  export function drop_older(db: Database): void {
    db.query("delete from tickets where data ->> 'login' is not null and data ->> 'kind' is null").run();
  }

  export function ask(db: Database, from: Pick<Asked, "login" | "kind" | "what" | "host" | "here">): { t: string; code: string; life: number } | null {
    return db.transaction(() => {
      db.query("delete from tickets where expires < ?").run(Date.now());
      const live = db.query("select * from tickets where " + LIVE).all(Date.now()).map((x) => read(x) as Ask);
      if (live.filter((r) => r.kind === from.kind).length >= WAITING) {
        return null;
      }
      const taken = new Set(live.map((r) => r.code));
      const code = () => {
        for (;;) {
          const made = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
          if (!taken.has(made)) {
            taken.add(made);
            return made;
          }
        }
      };
      const t = random_token(16);
      const data: Asked = { $: "request", ...from, at: Date.now(), code: code(), others: [code(), code()], key: null };
      db.query("insert into tickets values (?, ?, ?)").run(hash(t), JSON.stringify(data), Date.now() + LIFE[from.kind]);
      return { t, code: data.code, life: LIFE[from.kind] };
    }).immediate();
  }

  export function by_link(db: Database, t: string): Ask | null {
    return by_id(db, hash(t));
  }

  export function by_id(db: Database, id: string): Ask | null {
    return read(db.query("select * from tickets where " + LIVE + " and hash = ?").get(Date.now(), id));
  }

  export function by_code(db: Database, code: string): Ask | null {
    return read(db.query("select * from tickets where " + LIVE + " and data ->> 'code' = ?").get(Date.now(), code));
  }

  export function by_login(db: Database, login: LoginHash): Ask | null {
    return read(db.query("select * from tickets where " + LIVE + " and data ->> 'login' = ?").get(Date.now(), login));
  }

  export function key_new(db: Database, id: string): string {
    const key = random_token();
    db.query("update tickets set data = json_set(data, '$.key', ?) where hash = ?").run(hash(key), id);
    return key;
  }

  export function use_up(db: Database, id: string): boolean {
    return db.query("delete from tickets where hash = ? and expires >= ? returning 1").get(id, Date.now()) !== null;
  }

  export function refuse(db: Database, login: LoginHash): void {
    db.query("delete from tickets where data ->> 'login' = ?").run(login);
    wake(login, false);
  }

  export function wake(login: LoginHash, yes: boolean): void {
    WAITS.get(login)?.forEach((told) => told(yes));
  }

  export async function answer(login: LoginHash, ms: number, gone: AbortSignal): Promise<boolean | null> {
    const waits = WAITS.get(login) ?? new Set();
    WAITS.set(login, waits);
    let told = (_yes: boolean): void => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<boolean | null>((done) => {
        told = done;
        waits.add(told);
        timer = setTimeout(done, ms, null);
        gone.addEventListener("abort", () => done(null));
      });
    } finally {
      clearTimeout(timer);
      waits.delete(told);
      if (waits.size === 0 && WAITS.get(login) === waits) {
        WAITS.delete(login);
      }
    }
  }

  // one at a time: a new one replaces the one before, in one write that
  // another `monland serve login` waits for
  export function terminal_new(db: Database): string {
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
    db.transaction(() => {
      db.query("delete from tickets where expires < ? or data ->> 'login' is null").run(Date.now());
      db.query("insert into tickets values (?, ?, ?)").run(terminal_id(code), JSON.stringify({ login: null, what: "", tries: 0 }), Date.now() + TERMINAL_LIFE);
    }).immediate();
    return code;
  }

  export function terminal_id(code: string): string {
    return hash(TERMINAL + code);
  }

  export function terminal_missed(db: Database): boolean {
    const row = db.query("update tickets set data = json_set(data, '$.tries', (data ->> 'tries') + 1) where expires >= ? and " + OF_TERMINAL + " returning *").get(Date.now());
    const live = row === null ? null : Disk.row("tickets", TERMINAL_ROW, row);
    if (live === null || live.data.tries < TRIES) {
      return false;
    }
    db.query("delete from tickets where hash = ?").run(live.hash);
    return true;
  }

}
