// Token
// =====
// A script's sign-in: a token that acts as one mon, so what it may do is
// what that mon's tools do (Scripts), nothing more. Kept in monhive.db
// beside the browsers' and devices' sign-ins (Owner) as its hash only: it
// is shown once, as it's made. A run timer's run gets one of its own (kind
// run), made as the run starts and revoked as it ends.

import { z } from "zod";
import type { ScriptToken } from "../../protocol/app.ts";
import { Disk } from "../disk/disk.ts";
import { type DeviceName, type LoginHash, type MonId, random_token, short_id, type TokenId } from "../../lib/ids.ts";
import { DAY } from "../../lib/time.ts";
import { Owner } from "./owner.ts";

type Token = ScriptToken;

type Kind = Token["kind"];

const ROW: z.ZodType<Token> = z.object({ id: z.string().brand<"TokenId">(), mon: z.string().brand<"MonId">(), name: z.string(), kind: z.enum(["script", "run"]), made: z.number(), used: z.number() });

// device, login: the device a run's job runs on, by its name and its
// sign-in, which together stay its own across restarts ("": a script's
// token)
const SCHEMA = "create table if not exists tokens (id text primary key, hash text not null unique, mon text not null, name text not null, kind text not null, made integer not null, used integer not null default 0, device text not null default '', login text not null default '')";

const PREFIX = "monhive_";

// a run's token outlives a run its device never reported the end of no
// longer than this
const RUN_MOST = 7 * DAY;

let MADE = false;

function opened() {
  const db = Disk.open();
  if (!MADE) {
    db.run(SCHEMA);
    MADE = true;
  }
  return db;
}

export namespace Token {

  function read(x: unknown): Token {
    return Disk.row("tokens", ROW, x);
  }

  // a new token for mon: its record, and itself, shown this once
  export function make(mon: MonId, name: string, kind: Kind, on: { device: DeviceName; login: LoginHash } | null = null): { token: Token; secret: string } {
    const db = opened();
    const now = Date.now();
    db.query("delete from tokens where kind = 'run' and made < ?").run(now - RUN_MOST);
    const secret = PREFIX + random_token();
    const token: Token = { id: short_id(8) as TokenId, mon, name, kind, made: now, used: 0 };
    db.query("insert into tokens (id, hash, mon, name, kind, made, device, login) values (?, ?, ?, ?, ?, ?, ?, ?)").run(token.id, Owner.hash(secret), mon, name, kind, now, on?.device ?? "", on?.login ?? "");
    return { token, secret };
  }

  // the scripts' tokens, oldest first (a run's comes and goes with it)
  export function list(): Token[] {
    return opened().query("select * from tokens where kind = 'script' order by made").all().map(read);
  }

  // false: no such token
  export function revoke(id: string): boolean {
    return opened().query("delete from tokens where id = ?").run(id).changes > 0;
  }

  // whether a run of mon's named name on a device of login's still
  // holds its token
  export function running(mon: MonId, name: string, login: LoginHash): boolean {
    return opened().query("select 1 from tokens where kind = 'run' and mon = ? and name = ? and login = ?").get(mon, name, login) !== null;
  }

  // the tokens of the runs on a device, made before before, that it runs
  // no more (running: their ids), revoked
  export function settle(on: { device: DeviceName; login: LoginHash }, running: TokenId[], before: number): void {
    const db = opened();
    const all = db.query("select * from tokens where kind = 'run' and device = ? and login = ? and made < ?").all(on.device, on.login, before).map(read);
    all.filter((t) => !running.includes(t.id)).forEach((t) => db.query("delete from tokens where id = ?").run(t.id));
  }

  // every token of a mon deleted
  export function drop(mon: MonId): void {
    opened().query("delete from tokens where mon = ?").run(mon);
  }

  // the token a request is signed with (Authorization: Bearer), its use
  // noted; null: none, or one revoked
  export function of(req: Request): Token | null {
    const secret = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!secret.startsWith(PREFIX)) {
      return null;
    }
    const db = opened();
    const row = db.query("select * from tokens where hash = ?").get(Owner.hash(secret));
    if (row === null) {
      return null;
    }
    const t = read(row);
    db.query("update tokens set used = ? where id = ?").run(Date.now(), t.id);
    return t;
  }

}
