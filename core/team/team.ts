import { z } from "zod";
import type { PromptVersion as Version } from "../../protocol/app.ts";
import * as config from "../config/config.ts";
import { Disk } from "../disk/disk.ts";
import { MON_ID, type MonId } from "../../lib/ids.ts";
import { get as field, rec } from "../../lib/json.ts";
import { DRAWN, look_wrong } from "../../lib/looks.ts";
import * as Prompts from "./prompts.ts";
export { Prompts };

// prompt null: the default, which follows renames until it's edited;
// archived: when it was, null while it isn't; account: its Claude account
// ("": personal, config.PERSONAL)
const ROW = z.object({
  id: z.string().brand<"MonId">(), name: z.string(), about: z.string(), picture: z.string(), prompt: z.string().nullable(),
  archived: z.number().transform((at) => (at === 0 ? null : at)), made: z.number(), unread: z.number(), account: z.string(),
});

export type Mon = z.infer<typeof ROW>;

const VERSION_ROW = z.object({ id: z.number(), at: z.number(), who: z.string().nullable(), prompt: z.string().nullable() });

const GONE_ROW = ROW.pick({ id: true });

const RULES_ROW = z.object({ prompt: z.string() });

type Fields = { name: string; about: string; picture: string; prompt: string | null; account: string };

const SCHEMA = "create table if not exists mons (id text primary key, name text not null, about text not null, picture text not null, prompt text, archived integer not null default 0, made integer not null, unread integer not null default 0, account text not null default '')";

const PROMPTS = "create table if not exists prompt_versions (id integer primary key, mon text not null, at integer not null, who text, prompt text)";

// the mons deleted: a device that was offline then hears of it as it links
const GONE = "create table if not exists gone_mons (id text primary key)";

const RULES = "create table if not exists instructions (id integer primary key check (id = 1), prompt text not null)";

const KEPT = 50;

// the instructions' versions are kept in prompt_versions under this mon, which no mon's id is
const RULED = "";

const NAME  = 24;
const ABOUT = 120;
const OWN   = 64 * 1024;

const HEADS = 24;

const LOGO = "logo";

const STORED = new RegExp("^/media/(?:" + MON_ID + "/)?[0-9a-f]{16}\\.(png|jpeg|webp)$");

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
function keep(mon: MonId | typeof RULED, prompt: string | null, who: Version["who"]): void {
  const db = Disk.open();
  db.query("insert into prompt_versions (mon, at, who, prompt) values (?, ?, ?, ?)").run(mon, Date.now(), who, prompt);
  db.query("delete from prompt_versions where mon = ? and id not in (select id from prompt_versions where mon = ? order by id desc limit ?)").run(mon, mon, KEPT);
}

function kept(mon: MonId | typeof RULED): Array<z.infer<typeof VERSION_ROW>> {
  return Disk.open().query("select * from prompt_versions where mon = ? order by id desc").all(mon).map((x) => Disk.row("prompt_versions", VERSION_ROW, x));
}

export namespace Team {

  // a new install's one mon, made now (null: there are mons already)
  export function open(): MonId | null {
    const db = Disk.open();
    db.run(SCHEMA);
    db.run(PROMPTS);
    db.run(RULES);
    db.run(GONE);
    if (db.query("select 1 from mons").get() !== null) {
      return null;
    }
    const id = new_id();
    db.query("insert into mons (id, name, about, picture, prompt, made) values (?, ?, ?, ?, null, 0)").run(id, "Monland", FIRST_ABOUT, LOGO);
    return id;
  }

  function read(x: unknown): Mon {
    return Disk.row("mons", ROW, x);
  }

  export function all(): Mon[] {
    return Disk.open().query("select * from mons order by made, id").all().map(read);
  }

  export function active(): Mon[] {
    return all().filter((a) => a.archived === null);
  }

  // the oldest active mon, whose chat takes what belongs to no mon
  export function first(): Mon {
    return active()[0] ?? all()[0];
  }

  export function get(id: string): Mon | null {
    const row = Disk.open().query("select * from mons where id = ?").get(id);
    return row === null ? null : read(row);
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
  export function fields(x: unknown, id: MonId | null): Fields | string {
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
      return taken.name + " is taken" + (taken.archived === null ? "." : ", by an archived mon.");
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
      return "No Claude account " + claude + " is signed in: run `monland serve claude login --account " + claude + "` on the server.";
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
    return (head !== null && Number(head[1]) >= 1 && Number(head[1]) <= HEADS) || STORED.test(picture) || picture === LOGO || DRAWN.test(picture);
  }

  function head_random(): string {
    return "head-" + String(1 + Math.floor(Math.random() * HEADS)).padStart(2, "0");
  }

  function new_id(): MonId {
    for (;;) {
      const id = ("a" + Math.random().toString(36).slice(2, 9)) as MonId;
      if (get(id) === null) {
        return id;
      }
    }
  }

  export function add(f: Fields): Mon {
    const id = new_id();
    Disk.open().query("insert into mons (id, name, about, picture, prompt, made, account) values (?, ?, ?, ?, ?, ?, ?)").run(id, f.name, f.about, f.picture, f.prompt, Date.now(), f.account);
    return read(Disk.open().query("select * from mons where id = ?").get(id));
  }

  export function set(id: MonId, f: Fields, who: Version["who"]): Mon | null {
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
    const row = Disk.open().query("select * from instructions").get();
    return row === null ? "" : Disk.row("instructions", RULES_ROW, row).prompt;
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
    return kept(RULED).map((v) => ({ ...v, prompt: v.prompt ?? "" }));
  }

  export function archive(id: MonId, on: boolean): void {
    Disk.open().query("update mons set archived = ? where id = ?").run(on ? Date.now() : 0, id);
  }

  export function drop(id: MonId): void {
    Disk.open().query("delete from mons where id = ?").run(id);
    Disk.open().query("delete from prompt_versions where mon = ?").run(id);
    Disk.open().query("insert or ignore into gone_mons (id) values (?)").run(id);
  }

  export function gone(): MonId[] {
    return Disk.open().query("select id from gone_mons").all().map((x) => Disk.row("gone_mons", GONE_ROW, x).id);
  }

  export function unread(id: MonId, n: number | null): void {
    const sql = n === null ? "update mons set unread = unread + 1 where id = ?" : "update mons set unread = ? where id = ?";
    Disk.open().query(sql).run(...(n === null ? [id] : [n, id]));
  }

}
