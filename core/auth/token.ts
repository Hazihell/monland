// Token
// =====
// A script's sign-in: a token that acts as one mon, so what it may do is
// what that mon's tools do (Script), nothing more. Kept in monhive.db
// beside the browsers' and devices' sign-ins (Owner) as its hash only: it
// is shown once, as it's made. A run timer's run gets one of its own (kind
// run), made as the run starts and revoked as it ends.

import type { ScriptToken } from "../../protocol/app.ts";
import { Disk } from "../store/store.ts";
import { Owner } from "./owner.ts";

type Token = ScriptToken;

type Kind = Token["kind"];

// device, login: the device a run's job runs on, by its name and its
// sign-in, which together stay its own across restarts ("": a script's
// token)
const SCHEMA = "create table if not exists tokens (id text primary key, hash text not null unique, mon text not null, name text not null, kind text not null, made integer not null, used integer not null default 0, device text not null default '', login text not null default '')";

const PREFIX = "monhive_";

// a run's token outlives a run its device never reported the end of no
// longer than this
const RUN_MOST = 7 * 864e5;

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

  // a new token for mon: its record, and itself, shown this once
  export function make(mon: string, name: string, kind: Kind, on = { device: "", login: "" }): { token: Token; secret: string } {
    const db = opened();
    const now = Date.now();
    db.query("delete from tokens where kind = 'run' and made < ?").run(now - RUN_MOST);
    const secret = PREFIX + Owner.random();
    const token: Token = { id: crypto.randomUUID().slice(0, 8), mon, name, kind, made: now, used: 0 };
    db.query("insert into tokens (id, hash, mon, name, kind, made, device, login) values (?, ?, ?, ?, ?, ?, ?, ?)").run(token.id, Owner.hash(secret), mon, name, kind, now, on.device, on.login);
    return { token, secret };
  }

  // the scripts' tokens, oldest first (a run's comes and goes with it)
  export function list(): Token[] {
    return opened().query("select id, mon, name, kind, made, used from tokens where kind = 'script' order by made").all() as Token[];
  }

  // false: no such token
  export function revoke(id: string): boolean {
    return opened().query("delete from tokens where id = ?").run(id).changes > 0;
  }

  // whether a run of mon's named name on a device of login's still
  // holds its token
  export function running(mon: string, name: string, login: string): boolean {
    return opened().query("select 1 from tokens where kind = 'run' and mon = ? and name = ? and login = ?").get(mon, name, login) !== null;
  }

  // the tokens of the runs on a device, made before before, that it runs
  // no more (running: their ids), revoked
  export function settle(on: { device: string; login: string }, running: string[], before: number): void {
    const db = opened();
    const all = db.query("select id from tokens where kind = 'run' and device = ? and login = ? and made < ?").all(on.device, on.login, before) as Array<{ id: string }>;
    all.filter((t) => !running.includes(t.id)).forEach((t) => db.query("delete from tokens where id = ?").run(t.id));
  }

  // every token of a mon deleted
  export function drop(mon: string): void {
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
    const t = db.query("select id, mon, name, kind, made, used from tokens where hash = ?").get(Owner.hash(secret)) as Token | null;
    if (t !== null) {
      db.query("update tokens set used = ? where id = ?").run(Date.now(), t.id);
    }
    return t;
  }

}
