import type { PromptVersion as Version } from "../../protocol/app.ts";
import * as config from "../config/config.ts";
import { Disk } from "../store/store.ts";
import { get as field, rec } from "../../lib/json.ts";
import { DRAWN, look_wrong } from "../../lib/looks.ts";
import * as Prompts from "./prompts.ts";
export { Prompts };

// prompt null: the default, which follows renames until it's edited;
// claude: its Claude account ("": personal, config.PERSONAL)
export type Mon = { id: string; name: string; about: string; picture: string; prompt: string | null; archived: number; made: number; unread: number; account: string };

type Fields = { name: string; about: string; picture: string; prompt: string | null; account: string };

const SCHEMA = "create table if not exists mons (id text primary key, name text not null, about text not null, picture text not null, prompt text, archived integer not null default 0, made integer not null, unread integer not null default 0, account text not null default '')";

const PROMPTS = "create table if not exists prompt_versions (id integer primary key, mon text not null, at integer not null, who text, prompt text)";

const RULES = "create table if not exists instructions (id integer primary key check (id = 1), prompt text not null)";

const KEPT = 50;

// the instructions' versions are kept in prompt_versions under this mon, which no mon's id is
const RULED = "";

const NAME  = 24;
const ABOUT = 120;
const OWN   = 64 * 1024;

const HEADS = 24;

const LOGO = "logo";

const FIRST_ABOUT = "The user's assistant and first point of contact.";

const TEXTS = ["name", "about", "picture", "prompt", "account"];

// what a mon sets of its own settings (the settings tool), and what only
// the owner changes, in the app, with why
const MINE = ["name", "about", "picture", "prompt", "instructions", "model", "effort", "overview", "overview_lines"];
const OWNERS: Record<string, string> = {
  manage : "Manage mons, which gives power over the other mons, is the user's to turn on or off, in your settings in the app.",
  account: "Your Claude account is the user's to pick, in your settings in the app.",
  mcp    : "The MCP servers are switched for every mon at once, by the user in the app.",
};

// a prompt replaced, kept as mon's newest version, the oldest past KEPT dropped
function keep(mon: string, prompt: string | null, who: Version["who"]): void {
  const db = Disk.open();
  db.query("insert into prompt_versions (mon, at, who, prompt) values (?, ?, ?, ?)").run(mon, Date.now(), who, prompt);
  db.query("delete from prompt_versions where mon = ? and id not in (select id from prompt_versions where mon = ? order by id desc limit ?)").run(mon, mon, KEPT);
}

function kept(mon: string): Array<Omit<Version, "prompt"> & { prompt: string | null }> {
  return Disk.open().query("select id, at, who, prompt from prompt_versions where mon = ? order by id desc").all(mon) as Array<Omit<Version, "prompt"> & { prompt: string | null }>;
}

export namespace Team {

  // a new install's one mon, made now (null: there are mons already)
  export function open(): string | null {
    const db = Disk.open();
    db.run(SCHEMA);
    db.run(PROMPTS);
    db.run(RULES);
    if (db.query("select 1 from mons").get() !== null) {
      return null;
    }
    const id = new_id();
    db.query("insert into mons (id, name, about, picture, prompt, made) values (?, ?, ?, ?, null, 0)").run(id, "Monhive", FIRST_ABOUT, LOGO);
    return id;
  }

  export function all(): Mon[] {
    return Disk.open().query("select * from mons order by made, id").all() as Mon[];
  }

  export function active(): Mon[] {
    return all().filter((a) => a.archived === 0);
  }

  // the oldest active mon, whose chat takes what belongs to no mon
  export function first(): Mon {
    return active()[0] ?? all()[0];
  }

  export function get(id: string): Mon | null {
    return (Disk.open().query("select * from mons where id = ?").get(id) as Mon | null) ?? null;
  }

  export function by_name(name: string): Mon | null {
    return all().find((a) => a.name.toLowerCase() === name.trim().toLowerCase()) ?? null;
  }

  export function prompt(a: Mon): string {
    return a.prompt ?? default_prompt(a.name);
  }

  export function default_prompt(name: string): string {
    return Prompts.prompt("mon", { Name: name });
  }

  // the fields a form sent, checked: a text saying what's wrong, or the
  // fields to keep (a prompt that is the default is kept as none; no
  // Claude account sent: the one it has)
  export function fields(x: unknown, id: string | null): Fields | string {
    const text = (k: string) => (typeof field(x, k) === "string" ? String(field(x, k)) : "");
    const name = text("name").trim();
    const about = text("about").trim();
    const picture = text("picture").trim() || head_random();
    const own = text("prompt").trim();
    const was = id === null ? "" : get(id)?.account ?? "";
    const sent = typeof field(x, "account") === "string" ? text("account").trim() : null;
    const claude = sent === null ? was : sent === config.PERSONAL ? "" : sent;
    const taken = by_name(name);
    if (name === "" || name.length > NAME) {
      return "A name is 1 to " + NAME + " characters.";
    }
    if (name.includes("@")) {
      return "A name has no @.";
    }
    if (taken !== null && taken.id !== id) {
      return taken.name + " is taken" + (taken.archived === 0 ? "." : ", by an archived mon.");
    }
    if (about === "" || about.length > ABOUT || /[\r\n]/.test(about)) {
      return "A description is one line of 1 to " + ABOUT + " characters.";
    }
    if (!picture_ok(picture)) {
      return "No picture " + picture + ".";
    }
    const wrong = look_wrong(picture);
    if (wrong !== null) {
      return wrong;
    }
    if (own === "") {
      return "A system prompt is needed.";
    }
    if (own.length > OWN) {
      return "A system prompt holds at most " + OWN / 1024 + " KB.";
    }
    if (claude !== was && claude !== "" && !config.claude_accounts().includes(claude)) {
      return "No Claude account " + claude + " is signed in: run `monhive serve claude login --account " + claude + "` on the server.";
    }
    return { name, about, picture, prompt: own === default_prompt(name) ? null : own, account: claude };
  }

  // an edit of a: what x doesn't send stays as it is (a default prompt
  // follows a new name)
  export function edit(a: Mon, x: unknown): Fields | string {
    if (!rec(x)) {
      return "An edit is a JSON object.";
    }
    const odd = TEXTS.find((k) => x[k] !== undefined && typeof x[k] !== "string");
    if (odd !== undefined) {
      return odd + " is text.";
    }
    const name = field(x, "name");
    const prompt = a.prompt ?? default_prompt(typeof name === "string" ? name.trim() : a.name);
    return fields({ name: a.name, about: a.about, picture: a.picture, prompt, ...x }, a.id);
  }

  // why a mon can't make this change of its own settings (overview: its
  // Overview now), or null
  export function mine_refused(change: Record<string, unknown>, overview: boolean): string | null {
    const given = Object.keys(change);
    const owners = given.find((k) => Object.hasOwn(OWNERS, k));
    if (owners !== undefined) {
      return OWNERS[owners] + " Nothing was changed.";
    }
    const odd = given.find((k) => !MINE.includes(k));
    if (odd !== undefined) {
      return "No setting " + odd + ": set takes " + MINE.join(", ") + ".";
    }
    if (given.includes("overview_lines") && !(given.includes("overview") ? change.overview === true : overview)) {
      return "overview_lines is Overview's: set it with overview true, or once Overview is on.";
    }
    return null;
  }

  function picture_ok(picture: string): boolean {
    const head = /^head-(\d\d)$/.exec(picture);
    return (head !== null && Number(head[1]) >= 1 && Number(head[1]) <= HEADS) || /^\/media\/(?:[a-z0-9]{1,16}\/)?[0-9a-f]{16}\.(png|jpeg|webp)$/.test(picture) || picture === LOGO || DRAWN.test(picture);
  }

  function head_random(): string {
    return "head-" + String(1 + Math.floor(Math.random() * HEADS)).padStart(2, "0");
  }

  function new_id(): string {
    let id = "";
    do {
      id = "a" + Math.random().toString(36).slice(2, 9);
    } while (get(id) !== null);
    return id;
  }

  export function add(f: Fields): Mon {
    const id = new_id();
    Disk.open().query("insert into mons (id, name, about, picture, prompt, made, account) values (?, ?, ?, ?, ?, ?, ?)").run(id, f.name, f.about, f.picture, f.prompt, Date.now(), f.account);
    return get(id) as Mon;
  }

  export function set(id: string, f: Fields, who: Version["who"]): Mon | null {
    const db = Disk.open();
    const was = get(id);
    db.transaction(() => {
      if (was !== null && was.prompt !== f.prompt) {
        keep(id, was.prompt, who);
      }
      db.query("update mons set name = ?, about = ?, picture = ?, prompt = ?, account = ? where id = ?").run(f.name, f.about, f.picture, f.prompt, f.account, id);
    })();
    return get(id);
  }

  export function versions(a: Mon): Version[] {
    return kept(a.id).map((v) => ({ ...v, prompt: v.prompt ?? default_prompt(a.name) }));
  }

  // the instructions for all mons, which every mon's system prompt
  // carries ("": none)
  export function instructions(): string {
    return (Disk.open().query("select prompt from instructions").get() as { prompt: string } | null)?.prompt ?? "";
  }

  export function instructions_wrong(text: string): string | null {
    return text.trim().length > OWN ? "The instructions for all mons hold at most " + OWN / 1024 + " KB." : null;
  }

  // the rules set to text: why not, or null. The ones before go into
  // their history, unless they were none
  export function instructions_set(text: string, who: Version["who"]): string | null {
    const wrong = instructions_wrong(text);
    const was = instructions();
    if (wrong !== null || text.trim() === was) {
      return wrong;
    }
    const db = Disk.open();
    db.transaction(() => {
      if (was !== "") {
        keep(RULED, was, who);
      }
      db.query("insert into instructions (id, prompt) values (1, ?) on conflict (id) do update set prompt = excluded.prompt").run(text.trim());
    })();
    return null;
  }

  export function instructions_versions(): Version[] {
    return kept(RULED) as Version[];
  }

  export function archive(id: string, on: boolean): void {
    Disk.open().query("update mons set archived = ? where id = ?").run(on ? Date.now() : 0, id);
  }

  export function drop(id: string): void {
    Disk.open().query("delete from mons where id = ?").run(id);
    Disk.open().query("delete from prompt_versions where mon = ?").run(id);
  }

  export function unread(id: string, n: number | null): void {
    const sql = n === null ? "update mons set unread = unread + 1 where id = ?" : "update mons set unread = ? where id = ?";
    Disk.open().query(sql).run(...(n === null ? [id] : [n, id]));
  }

  // /api/instructions: GET the instructions for all mons and their history; POST
  // { prompt } to set them, or { id } to revert to a version, as the owner
  export const ROUTE = { path: /^\/api\/instructions$/, run: instructions_http };

  async function instructions_http(req: Request): Promise<Response> {
    if (req.method === "GET") {
      return Response.json({ prompt: instructions(), versions: instructions_versions() });
    }
    if (req.method !== "POST") {
      return new Response("the instructions for all mons are read or set", { status: 405 });
    }
    const x: unknown = await req.json().catch(() => null);
    const id = field(x, "id");
    const prompt = id === undefined ? field(x, "prompt") : instructions_versions().find((v) => v.id === id)?.prompt;
    const why = typeof prompt === "string" ? instructions_set(prompt, null) : id === undefined ? "prompt is text." : "That version is no longer kept.";
    return Response.json(why === null ? {} : { error: why }, { status: why === null ? 200 : 400 });
  }

}
