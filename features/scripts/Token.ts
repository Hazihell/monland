// Token
// =====
// A script's sign-in: a token that acts as one mon, so what it may do is
// what that mon's tools do (Script), nothing more. Kept in monhive.db
// beside the browsers' and devices' sign-ins (Owner) as its hash only: it
// is shown once, as it's made. A run timer's run gets one of its own (kind
// run), made as the run starts and revoked as it ends.

import { Disk } from "../../core/store/Disk.ts";
import { get, text_of } from "../../lib/json.ts";
import { Owner } from "../../core/auth/Owner.ts";
import { Team } from "../../core/team/Team.ts";

type Kind = "script" | "run";

// used: when it last signed a request in (0: never)
type Token = { id: string; mon: string; name: string; kind: Kind; made: number; used: number };

// a token as the app lists it, with its mon's name
export type Listed = Token & { mon_name: string };

// device, login: the device a run's job runs on, by its name and its
// sign-in, which together stay its own across restarts ("": a script's
// token)
const SCHEMA = "create table if not exists tokens (id text primary key, hash text not null unique, mon text not null, name text not null, kind text not null, made integer not null, used integer not null default 0, device text not null default '', login text not null default '')";

const NAME = /^[\w][\w .:-]{0,39}$/;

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
  function list(): Token[] {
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

  // a script's token for a mon named, made for the owner (the app's
  // settings, `monhive token create`): its record and itself, or why not
  function create(mon: string, name: string): { token: Token; secret: string } | string {
    const a = Team.by_name(mon) ?? Team.get(mon);
    if (a === null) {
      return "No mon " + JSON.stringify(mon) + ": one of " + (Team.all().map((x) => x.name).join(", ") || "none") + ".";
    }
    const named = name.trim() === "" ? "script" : name.trim();
    if (!NAME.test(named)) {
      return "A token's name is 1 to 40 letters, digits, spaces and . : _ -, starting with a letter or digit.";
    }
    return make(a.id, named, "script");
  }

  // the app's settings: GET the scripts' tokens; POST { mon, name } makes
  // one, shown once; POST /<id>/revoke revokes one. Only a browser makes or
  // revokes one: a device's sign-in may be read on its computer
  export async function http(req: Request, p: string): Promise<Response> {
    const one = /^\/api\/tokens(?:\/([0-9a-f]{8})\/revoke)?$/.exec(p);
    if (one === null) {
      return Response.json({ error: "No such token call." }, { status: 404 });
    }
    if (req.method === "GET" && one[1] === undefined) {
      return Response.json(list().map(shown));
    }
    if (req.method !== "POST") {
      return new Response("a token is made or revoked with a POST", { status: 405 });
    }
    if (!Owner.browser(req)) {
      return Response.json({ error: "Make or revoke a token in the web app: a device can't." }, { status: 403 });
    }
    if (one[1] !== undefined) {
      return revoke(one[1]) ? Response.json({}) : Response.json({ error: "No token " + one[1] + "." }, { status: 404 });
    }
    const body: unknown = await req.json().catch(() => null);
    const field = (k: string) => text_of(get(body, k));
    const out = create(field("mon"), field("name"));
    return typeof out === "string" ? Response.json({ error: out }, { status: 400 }) : Response.json({ ...shown(out.token), secret: out.secret });
  }

  // `monhive token create --mon <mon> [--name N]`, `list`, `revoke <id>`,
  // on the server's computer, in its data folder; 0: done
  export function cli(words: string[]): number {
    const [verb, ...rest] = words;
    const flag = (k: string) => {
      const at = rest.indexOf(k);
      return at < 0 ? undefined : rest[at + 1];
    };
    try {
      Team.all();
    } catch {
      console.error("monhive: no mons here yet: start the server (monhive serve) first");
      return 1;
    }
    if (verb === "create") {
      const mon = flag("--mon");
      if (mon === undefined) {
        console.error("monhive: token create needs --mon <mon>");
        return 2;
      }
      const out = create(mon, flag("--name") ?? "");
      if (typeof out === "string") {
        console.error("monhive: " + out);
        return 1;
      }
      console.log("Token " + out.token.id + " for " + mon_name(out.token.mon) + " (" + out.token.name + "), shown only now:\n\n" + out.secret + "\n\nA script signs in with it as MONHIVE_TOKEN, with MONHIVE_URL its server's address (by default this computer's device's server, else this computer's).");
      return 0;
    }
    if (verb === "list") {
      const all = list();
      const when = (at: number) => (at > 0 ? new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "never");
      all.forEach((t) => console.log(t.id + "  " + mon_name(t.mon).padEnd(16) + t.name.padEnd(24) + " made " + when(t.made) + ", last used " + when(t.used)));
      console.log(all.length === 0 ? "No tokens. `monhive token create --mon <mon>` makes one." : "`monhive token revoke <id>` revokes one.");
      return 0;
    }
    if (verb === "revoke" && rest.length === 1) {
      if (!revoke(rest[0])) {
        console.error("monhive: no token " + rest[0] + ": `monhive token list` lists them");
        return 1;
      }
      console.log("Revoked " + rest[0] + ".");
      return 0;
    }
    return 2;
  }

  function mon_name(id: string): string {
    return Team.get(id)?.name ?? id;
  }

  function shown(t: Token): Listed {
    return { ...t, mon_name: mon_name(t.mon) };
  }

}
