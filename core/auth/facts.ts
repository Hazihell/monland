// In a table of its own: a version before it adds to logins by the number of
// its columns.

import type { Database } from "bun:sqlite";
import { z } from "zod";
import { short_id, type LoginHash } from "../../lib/ids.ts";
import { Disk } from "../disk/disk.ts";
import { Agent } from "./agent.ts";

const ADDRESSES = Disk.json(z.array(z.string()));

const USE_ROW = z.object({ used: z.number(), addresses: ADDRESSES });

const BROWSER_ROW = z.object({ what: z.string(), addresses: ADDRESSES });

const ABOUT_ROW = z.object({ login: z.string().brand<"LoginHash">(), name: z.string(), what: z.string(), used: z.number() });

const LOGIN_ROW = z.object({ login: z.string().brand<"LoginHash">(), id: z.string(), name: z.string(), what: z.string(), used: z.number(), addresses: ADDRESSES, let_in_by: z.string(), at: z.number(), is_a: z.string() });

const LABEL_ROW = z.object({ name: z.string(), what: z.string() });

export const FACTS_SCHEMA = `
create table if not exists login_facts (login text primary key, id text not null unique, name text not null default '', what text not null default '', used integer not null default 0, addresses text not null default '[]', let_in_by text not null default '');
create trigger if not exists login_facts_go after delete on logins begin delete from login_facts where login = old.hash; end;
`;

export const BROWSER = "a browser";

const USE_EVERY = 5 * 60 * 1000;
const ADDRESSES_KEPT = 20;

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

type Browser = z.infer<typeof BROWSER_ROW>;

export namespace Facts {

  export function loopback(host: string): boolean {
    return LOOPBACK.test(host.replace(/:\d+$/, ""));
  }

  export function fill(db: Database): void {
    db.query("select hash from logins where hash not in (select login from login_facts)").values().forEach(([login]) => add(db, login as LoginHash, "", ""));
  }

  export function add(db: Database, login: LoginHash, what: string, let_in_by: string): void {
    db.query("insert or ignore into login_facts (login, id, what, let_in_by) values (?, ?, ?, ?)").run(login, short_id(8), what, let_in_by);
  }

  export function use(db: Database, login: LoginHash, from: { address: string; what: string } | null): void {
    const row = db.query("select used, addresses from login_facts where login = ?").get(login);
    if (row === null) {
      return;
    }
    const { used, addresses } = Disk.row("login_facts", USE_ROW, row);
    const address = from !== null && URL.canParse(from.address) ? from.address : null;
    const elsewhere = address !== null && address !== addresses[0];
    if (!elsewhere && Date.now() - used < USE_EVERY) {
      return;
    }
    if (from === null) {
      db.query("update login_facts set used = ? where login = ?").run(Date.now(), login);
      return;
    }
    const all = [...(address === null ? [] : [address]), ...addresses.filter((a) => a !== address)].slice(0, ADDRESSES_KEPT);
    db.query("update login_facts set used = ?, addresses = ?, what = ? where login = ?").run(Date.now(), JSON.stringify(all), from.what, login);
  }

  export function label(db: Database, login: LoginHash): string {
    const row = db.query("select name, what from login_facts where login = ?").get(login);
    const facts = row === null ? null : Disk.row("login_facts", LABEL_ROW, row);
    return facts?.name || facts?.what || BROWSER;
  }

  export function all(db: Database): Array<z.infer<typeof ABOUT_ROW>> {
    return db.query("select login, name, what, used from login_facts").all().map((x) => Disk.row("login_facts", ABOUT_ROW, x));
  }

  export function listed(db: Database): Array<z.infer<typeof LOGIN_ROW>> {
    return db.query("select f.*, l.at, l.what as is_a from logins l join login_facts f on f.login = l.hash order by f.used desc, l.rowid desc").all().map((x) => Disk.row("login_facts", LOGIN_ROW, x));
  }

  export function rename(db: Database, id: string, name: string): boolean {
    return db.query("update login_facts set name = ? where id = ? returning 1").get(name, id) !== null;
  }

  export function browsers(db: Database): Browser[] {
    return db.query("select f.what, f.addresses from logins l join login_facts f on f.login = l.hash where l.what = ? order by f.used desc").all(BROWSER).map((x) => Disk.row("login_facts", BROWSER_ROW, x));
  }

  // a phone's first: that is where the phone that opens it is signed in
  export function https(all: Browser[]): string | null {
    const [held, others] = [all.filter((b) => Agent.handheld(b.what)), all.filter((b) => !Agent.handheld(b.what))];
    return [...held, ...others].flatMap((b) => b.addresses).find((a) => a.startsWith("https://")) ?? null;
  }

  export function known(all: Browser[], host: string): boolean {
    return all.some((b) => b.addresses.some((a) => new URL(a).host === host));
  }

  // one with no address is of the version before, so it may
  export function can_let_in(all: Browser[]): boolean {
    return all.some((b) => b.addresses.length === 0 || b.addresses.some((a) => a.startsWith("https://") || loopback(new URL(a).host)));
  }

}
