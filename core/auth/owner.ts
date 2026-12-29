import { Database } from "bun:sqlite";
import * as os from "node:os";
import { z } from "zod";
import { Disk } from "../disk/disk.ts";
import { MON_MARKS, variable } from "../../lib/env.ts";
import { get, text_of } from "../../lib/json.ts";
import { Push } from "../push/push.ts";
import { type LoginHash, random_token } from "../../lib/ids.ts";
import { DAY, minute_utc } from "../../lib/time.ts";
import type { Answer, Api } from "../../protocol/app.ts";
import { Agent } from "./agent.ts";
import { BROWSER, Facts, FACTS_SCHEMA } from "./facts.ts";
import { hash } from "./hash.ts";
import { Logins } from "./logins.ts";
import { Pages } from "./pages.ts";
import { type Ask, Requests } from "./requests.ts";

const LOGIN_ROW = z.object({ hash: z.string().brand<"LoginHash">(), what: z.string(), at: z.number() });

const ANSWER: z.ZodType<Answer> = z.object({ error: z.string().optional(), status: z.number().optional(), text: z.string().optional(), going: z.boolean().optional() });

const ACT_ROW = z.object({ id: z.string(), ans: Disk.json(ANSWER) });

const COOKIE = "monland";

const OLD_COOKIE = "monhive";

// not COOKIE: another Monland on this host, at another port, may have that
const WAIT_COOKIE = "monland_wait";

const KEEP = "; Path=/; HttpOnly; SameSite=Lax; Max-Age=";
const YEAR = 365 * DAY;

const ACTS = 7 * DAY;

const WAIT = 5 * 60 * 1000;

const HOST = /^[\w.:[\]-]{1,255}$/;

const ADD_KEYS = new Map<string, { login: LoginHash; until: number }>();
const ADD_LIFE = 60 * 60 * 1000;
const ADD_KEYS_MOST = 1000;

// against the app's own pages too, as an addon's script runs in them: they get
// no frame of an /auth page, no hold of its window and no copy from the cache
const WALL = {
  "content-security-policy": "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "cross-origin-opener-policy": "same-origin",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

const WEB_PUSHES = 32;

const SCHEMA = `
create table if not exists logins (hash text primary key, what text not null default '', at integer not null default 0);
create table if not exists tickets  (hash text primary key, data text not null, expires integer not null);
create table if not exists web_pushes (endpoint text primary key, p256dh text not null, auth text not null, login text not null);
create trigger if not exists web_pushes_go after delete on logins begin delete from web_pushes where login = old.hash; end;
create table if not exists acts     (id text primary key, ans text not null, at integer not null);
create index if not exists acts_big on acts (at) where ans <> '{}';
` + FACTS_SCHEMA;

let MADE = false;

// by sec-fetch-*, which no script can set. bare: browsers send none to a plain
// http address, but for the computer itself
type Came = "by_person" | "bare" | "by_script";

// tell: a note on every open page but those of a login; end: what logins that
// are gone have open
export type Open = { logins: () => Set<LoginHash>; tell: (text: string, but: LoginHash | null) => void; end: () => void };

export namespace Owner {

  export function open(): Database {
    const db = Disk.open();
    if (!MADE) {
      db.run(SCHEMA);
      Facts.fill(db);
      Requests.drop_older(db);
      MADE = true;
    }
    return db;
  }

  function login_hash(key: string): LoginHash {
    return hash(key) as LoginHash;
  }

  export function login_of(req: Request): LoginHash {
    return login_hash(token(req));
  }

  function bearer(req: Request): string {
    return (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  }

  function token(req: Request): string {
    return bearer(req) || (token_to_rename(req) ?? cookie_of(req, COOKIE));
  }

  function cookie_of(req: Request, name: string): string {
    const found = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(name + "="));
    try {
      return found === undefined ? "" : decodeURIComponent(found.slice(name.length + 1));
    } catch {
      return "";
    }
  }

  function token_to_rename(req: Request): string | null {
    const old = cookie_of(req, OLD_COOKIE);
    return old !== "" && !known(cookie_of(req, COOKIE)) && known(old) ? old : null;
  }

  export function cookie_renamed(req: Request, res: Response): Response {
    const old = token_to_rename(req);
    if (old !== null) {
      res.headers.append("set-cookie", cookie(req, COOKIE, old));
      res.headers.append("set-cookie", cookie_gone(OLD_COOKIE));
    }
    return res;
  }

  function what_of(token: string): string | null {
    const row = open().query("select * from logins where hash = ?").get(hash(token));
    return row === null ? null : Disk.row("logins", LOGIN_ROW, row).what;
  }

  function known(token: string): boolean {
    return what_of(token) !== null;
  }

  export function is(req: Request): boolean {
    return known(token(req));
  }

  // a browser's login: only one lets a login in, makes tokens or changes a
  // submon, not a device, whose sign-in a mon may read on its computer
  export function browser(req: Request): boolean {
    return what_of(token(req)) === BROWSER;
  }

  function read_logins(): Array<z.infer<typeof LOGIN_ROW>> {
    return open().query("select * from logins order by rowid").all().map((x) => Disk.row("logins", LOGIN_ROW, x));
  }

  export function kept(): Set<LoginHash> {
    return new Set(read_logins().map((r) => r.hash));
  }

  export async function logins(revoke?: string): Promise<void> {
    const db = open();
    const rows = read_logins();
    if (revoke !== undefined) {
      by_owner();
    }
    if (revoke === "--all") {
      db.query("delete from logins").run();
      return console.log("Signed out " + rows.length + " login" + (rows.length === 1 ? "" : "s") + ": every browser and device signs in again.");
    }
    if (revoke !== undefined) {
      const row = rows[Number(revoke) - 1];
      if (!/^\d+$/.test(revoke) || row === undefined) {
        throw new Error("no login " + revoke + (rows.length === 0 ? ": there are none" : ": `monland serve logins` numbers them 1 to " + rows.length));
      }
      db.query("delete from logins where hash = ?").run(row.hash);
      return console.log("Signed out " + revoke + " (" + (row.what || "a login") + ").");
    }
    const { Client } = await import("../devices/devices.ts");
    const mine = new Map(Disk.readable([null], Client.read).map((conf) => [login_hash(conf.token ?? ""), "this computer's device"]));
    const kind = (what: string) => (what.startsWith("the device ") ? "device" : what === BROWSER ? "browser" : "-");
    const when = (at: number) => (at > 0 ? minute_utc(at) : "(not kept then)");
    const about = new Map(Facts.all(db).map((f) => [f.login, f]));
    rows.forEach((r, i) => {
      const { name = "", what = "", used = 0 } = about.get(r.hash) ?? {};
      console.log(String(i + 1).padStart(3) + ". " + kind(r.what).padEnd(9) + (name || what || r.what || "-").padEnd(32) + " signed in " + when(r.at) + ", " + (used > 0 ? "last used " + minute_utc(used) : "not used yet") + (mine.has(r.hash) ? "  (" + mine.get(r.hash) + ")" : ""));
    });
    console.log(rows.length === 0 ? "No logins." : "`monland serve logins revoke <n>` signs one out; `--all`, all.");
  }

  // no wall: a mon's command runs as the owner, so one set on it gets past this
  function by_owner(): void {
    if (MON_MARKS.some((name) => variable(name) !== undefined)) {
      throw new Error("a mon's command can't sign a browser in or out: run this in a terminal of your own.");
    }
  }

  export function cli(): void {
    by_owner();
    console.log("Sign-in code: " + Requests.terminal_new(open()) + "\n\nType it on this server's sign-in page, at whatever address you open it, within 15 minutes. It works once.");
  }

  // Secure when the request came over https (or a proxy says it did), as
  // Safari drops a Secure cookie that an http page (127.0.0.1) sets
  function cookie(req: Request, name: string, value: string, ms = YEAR): string {
    return name + "=" + encodeURIComponent(value) + KEEP + ms / 1000 + (https(req) ? "; Secure" : "");
  }

  function cookie_gone(name: string): string {
    return name + "=; Path=/; Max-Age=0";
  }

  function https(req: Request): boolean {
    const proto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase();
    return new URL(req.url).protocol === "https:" || proto === "https";
  }

  export function act_put(id: string, ans: Answer): void {
    const db = open();
    db.query("update acts set ans = '{}' where at < ? and ans <> '{}'").run(Date.now() - ACTS);
    db.query("insert or ignore into acts values (?, ?, ?)").run(id, JSON.stringify(ans), Date.now());
  }

  export function act_get(id: string): Answer | null {
    const row = open().query("select * from acts where id = ?").get(id);
    return row === null ? null : Disk.row("acts", ACT_ROW, row).ans;
  }

  // a proxy may not say that it was asked over https; sec-fetch-* then does
  function address(req: Request): string {
    const host = req.headers.get("host") ?? "";
    return (https(req) || (req.headers.has("sec-fetch-dest") && !Facts.loopback(host)) ? "https://" : "http://") + host;
  }

  function came(req: Request): Came {
    const [mode, dest] = [req.headers.get("sec-fetch-mode"), req.headers.get("sec-fetch-dest")];
    return mode === null && dest === null ? "bare" : mode === "navigate" && dest === "document" ? "by_person" : "by_script";
  }

  // a mon can make it look otherwise, so a yes only adds a warning and a no
  // says nothing
  function here(req: Request): boolean {
    const from = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
    return from === undefined ? Facts.loopback(req.headers.get("host") ?? "") : Object.values(os.networkInterfaces()).flat().some((net) => net?.address === from);
  }

  export function use_open(logins: Set<LoginHash>): void {
    logins.forEach((login) => Facts.use(open(), login, null));
  }

  function let_in(open_now: Open, ticket: string, login: LoginHash, is_browser: boolean, what: string, by: LoginHash | null): boolean {
    const db = open();
    const took = db.transaction(() => {
      if (!Requests.use_up(db, ticket)) {
        return false;
      }
      db.query("insert or ignore into logins values (?, ?, ?)").run(login, is_browser ? BROWSER : what, Date.now());
      Facts.add(db, login, is_browser ? what : "", by === null ? "monland serve login" : Facts.label(db, by));
      return true;
    }).immediate();
    if (took) {
      Requests.wake(login, true);
      const said = Agent.called(what) + " is signed in now. Not you? Sign it out in Settings.";
      open_now.tell(said, by);
      Push.notify(db, said, { title: "Monland", url: "/settings", tag: "monland-login" }, by);
    }
    return took;
  }

  export async function http(req: Request, open_now: Open): Promise<Response | null> {
    const db = open();
    const url = new URL(req.url);
    const as = what_of(token(req));
    const owner = as !== null;
    if (owner) {
      Facts.use(db, login_of(req), { address: address(req), what: as === BROWSER ? Agent.what(req) : "" });
    }
    switch (url.pathname) {
      case "/api/login": {
        const body: unknown = await req.json().catch(() => ({}));
        const key = text_of(get(body, "key"));
        if (key.length < 32) {
          return Response.json({ error: "No key." }, { status: 400 });
        }
        const given = text_of(get(body, "what"), "a device").replace(/[^\w .,:@()-]/g, "").replace(/ +/g, " ").slice(0, 80).trim();
        const what = given === "" || given.toLowerCase().replace(/[^a-z]/g, "") === "abrowser" ? "a device" : given;
        const asked = Requests.ask(db, { login: login_hash(key), kind: "computer", what, host: req.headers.get("host") ?? "", here: here(req) });
        return asked === null ? Response.json({ error: "Too many sign-ins waiting: try again in 15 minutes." }, { status: 429 }) : Response.json({ ticket: asked.t, code: asked.code });
      }
      case "/auth": {
        const res = await auth(req, url, open_now);
        Object.entries(WALL).forEach(([name, value]) => res.headers.set(name, value));
        return res;
      }
      case "/api/wait": {
        if (owner) {
          return Response.json({ ok: true });
        }
        const key = bearer(req) || cookie_of(req, WAIT_COOKIE);
        const login = login_hash(key);
        const asked = Requests.by_login(db, login);
        const yes = known(key) || (asked === null ? false : await Requests.answer(login, Math.min(WAIT, asked.expires - Date.now()), req.signal));
        if (yes !== true) {
          return yes === null ? Response.json({ ok: false }, { status: 408 }) : Response.json({ error: "It wasn't let in, or its code ran out." }, { status: 410 });
        }
        const res = Response.json({ ok: true });
        return bearer(req) === "" ? now_in(req, res, key) : res;
      }
      case "/api/logout": {
        forget(req);
        open_now.end();
        return out();
      }
    }
    if (!owner) {
      return null;
    }
    if (/^\/api\/logins(\/|$)/.test(url.pathname)) {
      return as === BROWSER ? Logins.http(db, req, url.pathname, login_of(req), open_now) : Response.json({ error: "Only a browser sees what is signed in." }, { status: 403 });
    }
    switch (url.pathname) {
      case "/api/me": {
        return Response.json({ ok: true } satisfies Api["/api/me"]);
      }
      case "/api/webpush": {
        return web_subscribe(req);
      }
    }
    return null;
  }

  async function web_subscribe(req: Request): Promise<Response> {
    const db = open();
    const login = login_of(req);
    if (req.method === "GET") {
      const endpoint = new URL(req.url).searchParams.get("endpoint") ?? "";
      const row = db.query("select 1 from web_pushes where endpoint = ? and login = ?").get(endpoint, login);
      return Response.json({ key: Push.keys()?.public ?? null, on: row !== null } satisfies Api["/api/webpush"]);
    }
    const body: unknown = await req.json().catch(() => null);
    if (req.method === "DELETE") {
      db.query("delete from web_pushes where endpoint = ?").run(text_of(get(body, "endpoint")));
      return Response.json({ ok: true });
    }
    const sub = Push.sub_read(body);
    if (req.method !== "POST" || sub === null || (await Push.inside(sub.endpoint))) {
      return Response.json({ error: "Not a push subscription" }, { status: 400 });
    }
    const sql = "insert or replace into web_pushes select ?, ?, ?, hash from logins where hash = ?";
    if (db.query(sql).run(sub.endpoint, sub.p256dh, sub.auth, login).changes === 0) {
      return Response.json({ error: "Signed out" }, { status: 401 });
    }
    db.query("delete from web_pushes where rowid not in (select rowid from web_pushes order by rowid desc limit ?)").run(WEB_PUSHES);
    return Response.json({ ok: true });
  }

  function out(): Response {
    const res = new Response(null, { status: 204 });
    [COOKIE, OLD_COOKIE, WAIT_COOKIE].forEach((name) => res.headers.append("set-cookie", cookie_gone(name)));
    return res;
  }

  function forget(req: Request): void {
    [token(req), cookie_of(req, OLD_COOKIE), cookie_of(req, WAIT_COOKIE)].forEach((key) => open().query("delete from logins where hash = ?").run(login_hash(key)));
    Requests.refuse(open(), login_hash(cookie_of(req, WAIT_COOKIE)));
  }

  function now_in(req: Request, res: Response, key: string): Response {
    res.headers.append("set-cookie", cookie(req, COOKIE, key));
    res.headers.append("set-cookie", cookie_gone(WAIT_COOKIE));
    return res;
  }

  function page(text: string): Response {
    return new Response(text, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

  function go(to: string): Response {
    return new Response(null, { status: 303, headers: { location: to } });
  }

  async function auth(req: Request, url: URL, open_now: Open): Promise<Response> {
    if (req.method === "POST") {
      return posted(req, open_now);
    }
    if (came(req) === "by_script") {
      return new Response("open this page itself", { status: 403 });
    }
    const t = url.searchParams.get("t");
    if (t !== null) {
      return may_let_in(req, "/auth?t=" + encodeURIComponent(t)) ?? question(Requests.by_link(open(), t), false);
    }
    const to = relative(url.searchParams.get("to") ?? "/");
    if (!browser(req)) {
      return sign_in(req, to, url.searchParams.get("way") === "terminal");
    }
    return url.searchParams.has("to") ? go(to) : may_let_in(req, "/auth") ?? add(req, null);
  }

  // the key is made anew each time, as another port of this host can plant one
  function sign_in(req: Request, to: string, by_terminal: boolean): Response {
    const db = open();
    const waited = cookie_of(req, WAIT_COOKIE);
    if (waited !== "" && known(waited)) {
      return now_in(req, go(to), waited);
    }
    const signed = Facts.browsers(db);
    const other = Facts.can_let_in(signed);
    const host = req.headers.get("host") ?? "";
    const key = random_token();
    const asks = !by_terminal && other && HOST.test(host);
    if (asks && waited !== "") {
      Requests.refuse(db, login_hash(waited));
    }
    const asked = !asks ? null : Requests.ask(db, { login: login_hash(key), kind: "browser", what: Agent.what(req), host, here: here(req) });
    if (asked === null) {
      return page(Pages.terminal({ to, why: null, other }));
    }
    const at = Facts.https(signed);
    const res = page(Pages.sign_in({ code: asked.code, to, life: asked.life, link: at === null ? null : at + "/auth?t=" + asked.t }));
    res.headers.append("set-cookie", cookie(req, WAIT_COOKIE, key, DAY));
    return res;
  }

  function may_let_in(req: Request, there: string): Response | null {
    if (!browser(req)) {
      return page(Pages.not_signed_in(Agent.what(req)));
    }
    switch (came(req)) {
      case "by_person":
        return null;
      case "bare":
        return page(Pages.not_from({ address: address(req), https: Facts.https(Facts.browsers(open())), there }));
      case "by_script":
        return new Response("open this page itself", { status: 403 });
    }
  }

  function question(r: Ask | null, typed: boolean): Response {
    if (r === null) {
      return page(Pages.ran_out());
    }
    const db = open();
    return page(Pages.question(r, { key: Requests.key_new(db, r.id), typed, strange: !Facts.known(Facts.browsers(db), r.host) }));
  }

  function add(req: Request, why: string | null): Response {
    const [key, now] = [random_token(), Date.now()];
    const old = [...ADD_KEYS].filter(([, { until }], k) => until < now || k <= ADD_KEYS.size - ADD_KEYS_MOST);
    old.forEach(([gone]) => ADD_KEYS.delete(gone));
    ADD_KEYS.set(hash(key), { login: login_of(req), until: now + ADD_LIFE });
    return page(Pages.add({ key, https: Facts.https(Facts.browsers(open())), why }));
  }

  async function posted(req: Request, open_now: Open): Promise<Response> {
    const form = await req.formData().catch(() => new FormData());
    const field = (name: string) => {
      const got = form.get(name);
      return typeof got === "string" ? got : "";
    };
    const [key, id, code] = [field("key"), field("request"), field("code").replace(/\D/g, "")];
    if (key === "") {
      return terminal(req, code, relative(field("to")), open_now);
    }
    const no = may_let_in(req, "/auth");
    if (no !== null) {
      return no;
    }
    const db = open();
    if (id === "") {
      const page_key = ADD_KEYS.get(hash(key));
      ADD_KEYS.delete(hash(key));
      if (page_key?.login !== login_of(req) || page_key.until < Date.now()) {
        return add(req, "This page was open for too long. Type the code again.");
      }
      const r = Requests.by_code(db, code);
      return r === null ? add(req, "No screen shows that code now. Check it, or wait for its next one.") : question(r, true);
    }
    const r = Requests.by_id(db, id);
    if (r === null || r.key !== hash(key)) {
      return question(r, false);
    }
    if (field("pick") !== r.code) {
      Requests.refuse(db, r.login);
      return page(Pages.not_let_in(r));
    }
    return page(let_in(open_now, r.id, r.login, r.kind === "browser", r.what, login_of(req)) ? Pages.let_in(r) : Pages.ran_out());
  }

  // a wrong code and no code get one answer, so a guess learns nothing
  function terminal(req: Request, typed: string, to: string, open_now: Open): Response {
    const db = open();
    const key = random_token();
    if (typed.length !== 6 || !let_in(open_now, Requests.terminal_id(typed), login_hash(key), true, Agent.what(req), null)) {
      const why = Requests.terminal_missed(db) ? "gone" : "wrong";
      return page(Pages.terminal({ to, why, other: Facts.can_let_in(Facts.browsers(db)) }));
    }
    forget(req);
    return now_in(req, go(to), key);
  }

  // a page of this server, never another site: else /
  function relative(to: string): string {
    const base = "http://monland.invalid";
    try {
      const url = new URL(to, base);
      return to.startsWith("/") && url.origin === base && !/^\/(\/|api\/)/.test(url.pathname) ? url.pathname + url.search + url.hash : "/";
    } catch {
      return "/";
    }
  }

}
