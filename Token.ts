// Token
// =====
// A script's sign-in: a token that acts as one mon, so what it may do is
// what that mon's tools do (Script), nothing more. Kept in montroop.db
// beside the browsers' and devices' sign-ins (Owner) as its hash only: it
// is shown once, as it's made. A run timer's run gets one of its own (kind
// run), made as the run starts and revoked as it ends.

import { Disk } from "./Disk.ts";
import { get, text_of } from "./lib/json.ts";
import { Owner } from "./Owner.ts";
import { Team } from "./Team.ts";

type Kind = "script" | "run";

// used: when it last signed a request in (0: never)
type Token = { id: string; agent: string; name: string; kind: Kind; made: number; used: number };

// a token as the app lists it, its mon by name
export type Listed = Token & { mon: string };

// device, signin: the device a run's job runs on, by its name and its
// sign-in, which together stay its own across restarts ("": a script's
// token)
const SCHEMA = "create table if not exists tokens (id text primary key, hash text not null unique, agent text not null, name text not null, kind text not null, made integer not null, used integer not null default 0, device text not null default '', signin text not null default '')";

const NAME = /^[\w][\w .:-]{0,39}$/;

const PREFIX = "troop_";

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

  // a new token for agent: its record, and itself, shown this once
  export function make(agent: string, name: string, kind: Kind, on = { device: "", signin: "" }): { token: Token; secret: string } {
    const db = opened();
    const now = Date.now();
    db.query("delete from tokens where kind = 'run' and made < ?").run(now - RUN_MOST);
    const secret = PREFIX + Owner.random();
    const token: Token = { id: crypto.randomUUID().slice(0, 8), agent, name, kind, made: now, used: 0 };
    db.query("insert into tokens (id, hash, agent, name, kind, made, device, signin) values (?, ?, ?, ?, ?, ?, ?, ?)").run(token.id, Owner.hash(secret), agent, name, kind, now, on.device, on.signin);
    return { token, secret };
  }

  // the scripts' tokens, oldest first (a run's comes and goes with it)
  function list(): Token[] {
    return opened().query("select id, agent, name, kind, made, used from tokens where kind = 'script' order by made").all() as Token[];
  }

  // false: no such token
  export function revoke(id: string): boolean {
    return opened().query("delete from tokens where id = ?").run(id).changes > 0;
  }

  // whether a run of agent's named name on a device of signin's still
  // holds its token
  export function running(agent: string, name: string, signin: string): boolean {
    return opened().query("select 1 from tokens where kind = 'run' and agent = ? and name = ? and signin = ?").get(agent, name, signin) !== null;
  }

  // the tokens of the runs on a device, made before before, that it runs
  // no more (running: their ids), revoked
  export function settle(on: { device: string; signin: string }, running: string[], before: number): void {
    const db = opened();
    const all = db.query("select id from tokens where kind = 'run' and device = ? and signin = ? and made < ?").all(on.device, on.signin, before) as Array<{ id: string }>;
    all.filter((t) => !running.includes(t.id)).forEach((t) => db.query("delete from tokens where id = ?").run(t.id));
  }

  // every token of an agent deleted
  export function drop(agent: string): void {
    opened().query("delete from tokens where agent = ?").run(agent);
  }

  // the token a request is signed with (Authorization: Bearer), its use
  // noted; null: none, or one revoked
  export function of(req: Request): Token | null {
    const secret = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!secret.startsWith(PREFIX)) {
      return null;
    }
    const db = opened();
    const t = db.query("select id, agent, name, kind, made, used from tokens where hash = ?").get(Owner.hash(secret)) as Token | null;
    if (t !== null) {
      db.query("update tokens set used = ? where id = ?").run(Date.now(), t.id);
    }
    return t;
  }

  // a script's token for an agent named, made for the owner (the app's
  // settings, `troop token create`): its record and itself, or why not
  function create(agent: string, name: string): { token: Token; secret: string } | string {
    const a = Team.by_name(agent) ?? Team.get(agent);
    if (a === null) {
      return "No mon " + JSON.stringify(agent) + ": one of " + (Team.all().map((x) => x.name).join(", ") || "none") + ".";
    }
    const named = name.trim() === "" ? "script" : name.trim();
    if (!NAME.test(named)) {
      return "A token's name is 1 to 40 letters, digits, spaces and . : _ -, starting with a letter or digit.";
    }
    return Token.make(a.id, named, "script");
  }

  // the app's settings: GET the scripts' tokens; POST { agent, name } makes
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
      return Token.revoke(one[1]) ? Response.json({}) : Response.json({ error: "No token " + one[1] + "." }, { status: 404 });
    }
    const body: unknown = await req.json().catch(() => null);
    const field = (k: string) => text_of(get(body, k));
    const out = create(field("agent"), field("name"));
    return typeof out === "string" ? Response.json({ error: out }, { status: 400 }) : Response.json({ ...shown(out.token), secret: out.secret });
  }

  // `troop token create --agent <mon> [--name N]`, `list`, `revoke <id>`,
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
      console.error("troop: no mons here yet: start the server (troop serve) first");
      return 1;
    }
    if (verb === "create") {
      const agent = flag("--agent");
      if (agent === undefined) {
        console.error("troop: token create needs --agent <mon>");
        return 2;
      }
      const out = create(agent, flag("--name") ?? "");
      if (typeof out === "string") {
        console.error("troop: " + out);
        return 1;
      }
      console.log("Token " + out.token.id + " for " + mon(out.token.agent) + " (" + out.token.name + "), shown only now:\n\n" + out.secret + "\n\nA script signs in with it as TROOP_TOKEN, with TROOP_URL its server's address (by default this computer's device's server, else this computer's).");
      return 0;
    }
    if (verb === "list") {
      const all = list();
      const when = (at: number) => (at > 0 ? new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "never");
      all.forEach((t) => console.log(t.id + "  " + mon(t.agent).padEnd(16) + t.name.padEnd(24) + " made " + when(t.made) + ", last used " + when(t.used)));
      console.log(all.length === 0 ? "No tokens. `troop token create --agent <mon>` makes one." : "`troop token revoke <id>` revokes one.");
      return 0;
    }
    if (verb === "revoke" && rest.length === 1) {
      if (!Token.revoke(rest[0])) {
        console.error("troop: no token " + rest[0] + ": `troop token list` lists them");
        return 1;
      }
      console.log("Revoked " + rest[0] + ".");
      return 0;
    }
    return 2;
  }

  function mon(id: string): string {
    return Team.get(id)?.name ?? id;
  }

  function shown(t: Token): Listed {
    return { ...t, mon: mon(t.agent) };
  }

}
