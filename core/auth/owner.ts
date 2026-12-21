import { Database } from "bun:sqlite";
import * as crypto from "node:crypto";
import { Disk } from "../store/store.ts";
import { get, text_of } from "../../lib/json.ts";
import { Push } from "../push/push.ts";

// a browser's sign-in, on the app's page and the server's own
const SIGN_IN = "This Monhive server is private. Run <code>monhive serve login</code> on the computer it runs on, and type the code it prints here.";

// to: the path of this server the browser goes to once signed in
function sign_in_form(to: string): string {
  const value = to.replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
  return `<form class="code" method="post" action="/auth"><input type="hidden" name="to" value="${value}"><input name="code" inputmode="numeric" autocomplete="one-time-code" autofocus aria-label="Sign-in code"><button type="submit">Sign in</button></form>`;
}

// a device's sign-in (login: the hash of its key), or the browser
// sign-in code of `monhive serve login` (tries: its wrong ones so far)
type Ticket = { login: string | null; what: string; tries?: number };

const COOKIE = "monhive";

// the cookie's name before the app was Monhive
const OLD_COOKIE = "montroop";

const KEEP = "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000";

const ACTS = 7 * 864e5;

const LINK  = 15 * 60 * 1000;
const WAIT  = 5 * 60 * 1000;
const PENDING_LINKS = 100;

// a sign-in code's ticket is kept as the hash of this and the code
const LOGIN = "login ";
const TRIES = 5;

const WEB_PUSHES = 32;

const SCHEMA = `
create table if not exists logins (hash text primary key, what text not null default '', at integer not null default 0);
create table if not exists tickets  (hash text primary key, data text not null, expires integer not null);
create table if not exists web_pushes (endpoint text primary key, p256dh text not null, auth text not null, login text not null);
create trigger if not exists web_pushes_go after delete on logins begin delete from web_pushes where login = old.hash; end;
create table if not exists acts     (id text primary key, ans text not null, at integer not null);
create index if not exists acts_big on acts (at) where ans <> '{}';
`;

let MADE = false;
const WAITS = new Map<string, () => void>();

export namespace Owner {

  export function open(): Database {
    const db = Disk.open();
    if (!MADE) {
      db.run(SCHEMA);
      MADE = true;
    }
    return db;
  }

  export function hash(token: string): string {
    return new Bun.CryptoHasher("sha256").update(token).digest("hex");
  }

  export function token(req: Request): string {
    const auth = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    return auth || (cookie_of(req, COOKIE) ?? cookie_of(req, OLD_COOKIE) ?? "");
  }

  function cookie_of(req: Request, name: string): string | null {
    const found = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(name + "="));
    try {
      return found === undefined ? null : decodeURIComponent(found.slice(name.length + 1));
    } catch {
      return null;
    }
  }

  // a browser signed in under the old cookie gets the new one in its place
  export function renamed(req: Request, res: Response): Response {
    const old = cookie_of(req, OLD_COOKIE);
    if (old === null || cookie_of(req, COOKIE) !== null || !known(old)) {
      return res;
    }
    const headers = new Headers(res.headers);
    headers.append("set-cookie", COOKIE + "=" + encodeURIComponent(old) + cookie(req));
    headers.append("set-cookie", OLD_COOKIE + "=; Path=/; Max-Age=0");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }

  export function is(req: Request): boolean {
    return known(token(req));
  }

  function known(token: string): boolean {
    return open().query("select 1 from logins where hash = ?").get(hash(token)) !== null;
  }

  // a browser's login: only one makes tokens or changes a submon, not
  // a device, whose sign-in a mon may read on its computer
  export function browser(req: Request): boolean {
    return open().query("select 1 from logins where hash = ? and what = 'a browser'").get(hash(token(req))) !== null;
  }

  export function random(): string {
    return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  }

  function ticket_of(data: Ticket): string {
    const db = open();
    const token = random();
    db.query("delete from tickets where expires < ?").run(Date.now());
    db.query("insert into tickets values (?, ?, ?)").run(hash(token), JSON.stringify(data), Date.now() + LINK);
    return token;
  }

  function ticket_read(token: string, use: boolean): Ticket | null {
    const sql = use ? "delete from tickets where hash = ? and expires >= ? returning data" : "select data from tickets where hash = ? and expires >= ?";
    const row = open().query(sql).get(hash(token), Date.now()) as { data: string } | null;
    return row === null ? null : (JSON.parse(row.data) as Ticket);
  }

  function code(login: string): string {
    return (parseInt(login.slice(0, 8), 16) % 1e6).toString().padStart(6, "0");
  }

  export function kept(): Set<string> {
    return new Set((open().query("select hash from logins").all() as { hash: string }[]).map((r) => r.hash));
  }

  export async function logins(revoke?: string): Promise<void> {
    const db = open();
    const rows = db.query("select hash, what, at from logins order by rowid").all() as { hash: string; what: string; at: number }[];
    if (revoke === "--all") {
      db.query("delete from logins").run();
      return console.log("Signed out " + rows.length + " login" + (rows.length === 1 ? "" : "s") + ": every browser and device signs in again.");
    }
    if (revoke !== undefined) {
      const row = rows[Number(revoke) - 1];
      if (!/^\d+$/.test(revoke) || row === undefined) {
        throw new Error("no login " + revoke + (rows.length === 0 ? ": there are none" : ": `monhive serve logins` numbers them 1 to " + rows.length));
      }
      db.query("delete from logins where hash = ?").run(row.hash);
      return console.log("Signed out " + revoke + " (" + (row.what || "a login") + ").");
    }
    const { Client } = await import("../devices/devices.ts");
    const mine = new Map<string, string>([[hash(text_of(Client.read().token)), "this computer's device"]]);
    const kind = (what: string) => (what.startsWith("the device ") ? "device" : what === "a browser" ? "browser" : "-");
    const when = (at: number) => (at > 0 ? new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "(not kept then)");
    rows.forEach((r, i) => console.log(String(i + 1).padStart(3) + ". " + kind(r.what).padEnd(9) + (r.what || "-").padEnd(32) + " signed in " + when(r.at) + (mine.has(r.hash) ? "  (" + mine.get(r.hash) + ")" : "")));
    console.log(rows.length === 0 ? "No logins." : "Last use isn't tracked. `monhive serve logins revoke <n>` signs one out; `--all`, all.");
  }

  // one code at a time: a new one replaces the one before, in one write
  // that another `monhive serve login` waits for
  export function cli(): void {
    const db = open();
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
    db.transaction(() => {
      db.query("delete from tickets where expires < ? or data ->> 'login' is null").run(Date.now());
      db.query("insert into tickets values (?, ?, ?)").run(hash(LOGIN + code), JSON.stringify({ login: null, what: "", tries: 0 }), Date.now() + LINK);
    }).immediate();
    console.log("Sign-in code: " + code + "\n\nType it on this server's sign-in page, at whatever address you open it, within 15 minutes. It works once.");
  }

  // Secure when the request came over https (or a proxy says it did), as
  // Safari drops a Secure cookie that an http page (127.0.0.1) sets
  function cookie(req: Request): string {
    return KEEP + (https(req) ? "; Secure" : "");
  }

  function https(req: Request): boolean {
    const proto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase();
    return new URL(req.url).protocol === "https:" || proto === "https";
  }

  export function act_put(id: string, ans: object): void {
    const db = open();
    db.query("update acts set ans = '{}' where at < ? and ans <> '{}'").run(Date.now() - ACTS);
    db.query("insert or ignore into acts values (?, ?, ?)").run(id, JSON.stringify(ans), Date.now());
  }

  export function act_get(id: string): object | null {
    const row = open().query("select ans from acts where id = ?").get(id) as { ans: string } | null;
    return row === null ? null : (JSON.parse(row.ans) as object);
  }

  export async function http(req: Request): Promise<Response | null> {
    const db = open();
    const url = new URL(req.url);
    const owner = is(req);
    switch (url.pathname) {
      case "/api/login": {
        const body: unknown = await req.json().catch(() => ({}));
        const key = text_of(get(body, "key"));
        const pending = db.query("select count(*) n from tickets where expires >= ? and data ->> 'login' is not null").get(Date.now()) as { n: number };
        if (key.length < 32 || pending.n >= PENDING_LINKS) {
          return Response.json({ error: key.length < 32 ? "No key." : "Too many sign-ins waiting: try again in 15 minutes." }, { status: key.length < 32 ? 400 : 429 });
        }
        const login = hash(key);
        const what = text_of(get(body, "what"), "a device").replace(/[^\w .,:@()-]/g, "").slice(0, 80);
        const ticket = ticket_of({ login, what });
        return Response.json({ ticket, code: code(login) });
      }
      case "/auth": {
        const t = url.searchParams.get("t") ?? "";
        if (req.method === "POST") {
          return confirm(req);
        }
        if (t === "") {
          return page_login("", "/");
        }
        const link = ticket_read(t, false);
        if (link === null || link.login === null) {
          return page("This sign-in link expired", "Start the device again for a new one.");
        }
        return owner ? page_confirm(t, link.what, "") : page_login("", url.pathname + url.search, "Sign in this browser first");
      }
      case "/api/wait": {
        if (owner) {
          return Response.json({ ok: true });
        }
        const hashed = hash(token(req));
        const waits = db.query("select 1 from tickets where expires >= ? and data ->> 'login' = ?").get(Date.now(), hashed) !== null;
        if (!waits) {
          return Response.json({ error: "The sign-in link expired." }, { status: 410 });
        }
        const signed = await new Promise<boolean>((done) => {
          const timer = setTimeout(() => done(false), WAIT);
          WAITS.set(hashed, () => { clearTimeout(timer); done(true); });
          req.signal.addEventListener("abort", () => { clearTimeout(timer); done(false); });
        });
        WAITS.delete(hashed);
        return Response.json({ ok: signed }, signed ? {} : { status: 408 });
      }
      case "/api/logout": {
        db.query("delete from logins where hash = ?").run(hash(token(req)));
        return out();
      }
    }
    if (!owner) {
      return null;
    }
    switch (url.pathname) {
      case "/api/me": {
        return Response.json({ ok: true });
      }
      case "/api/webpush": {
        return web_subscribe(req);
      }
    }
    return null;
  }

  async function web_subscribe(req: Request): Promise<Response> {
    const db = open();
    const login = hash(token(req));
    if (req.method === "GET") {
      const endpoint = new URL(req.url).searchParams.get("endpoint") ?? "";
      const row = db.query("select 1 from web_pushes where endpoint = ? and login = ?").get(endpoint, login);
      return Response.json({ key: Push.keys()?.public ?? null, on: row !== null });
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
    const headers = new Headers();
    headers.append("set-cookie", COOKIE + "=; Path=/; Max-Age=0");
    headers.append("set-cookie", OLD_COOKIE + "=; Path=/; Max-Age=0");
    return new Response(null, { status: 204, headers });
  }

  async function confirm(req: Request): Promise<Response> {
    const form = await req.formData().catch(() => new FormData());
    const field = (name: string) => {
      const got = form.get(name);
      return typeof got === "string" ? got : "";
    };
    const t = field("t");
    const typed = field("code").replace(/\D/g, "");
    if (t === "") {
      return login(req, typed, relative(field("to")));
    }
    const link = ticket_read(t, false);
    if (link === null || link.login === null || !is(req)) {
      return page("This sign-in link expired", "Start the device again for a new one.");
    }
    if (typed !== code(link.login)) {
      return page_confirm(t, link.what, "That code didn't match. Check the code it shows and try again.");
    }
    open().query("insert or ignore into logins values (?, ?, ?)").run(link.login, link.what, Date.now());
    ticket_read(t, true);
    WAITS.get(link.login)?.();
    return page("Signed in", "You can close this tab and go back to " + safe(link.what) + ".");
  }

  // a browser signs in with the code of `monhive serve login`: used once, and
  // gone after TRIES wrong ones; it stays on the address it came in on,
  // and goes to the path it was going to. A wrong code and no code get one
  // answer, so a guess learns nothing
  function login(req: Request, typed: string, to: string): Response {
    const db = open();
    const live = db.query("select hash from tickets where expires >= ? and data ->> 'login' is null and data ->> 'tries' is not null").get(Date.now()) as { hash: string } | null;
    const used = live !== null && typed.length === 6 && db.query("delete from tickets where hash = ? and expires >= ? returning 1").get(hash(LOGIN + typed), Date.now()) !== null;
    if (!used) {
      const row = live === null ? null : (db.query("update tickets set data = json_set(data, '$.tries', (data ->> 'tries') + 1) where hash = ? returning data ->> 'tries' as tries").get(live.hash) as { tries: number } | null);
      if (live !== null && row !== null && row.tries >= TRIES) {
        db.query("delete from tickets where hash = ?").run(live.hash);
        return page_login(TRIES + " wrong codes: this sign-in code works no more. Run <code>monhive serve login</code> again for a new one.", to);
      }
      return page_login("That code didn't sign in. Check the code <code>monhive serve login</code> printed, or run it again for a new one.", to);
    }
    db.query("delete from logins where hash = ?").run(hash(token(req)));
    const fresh = random();
    db.query("insert into logins values (?, ?, ?)").run(hash(fresh), "a browser", Date.now());
    return new Response(null, { status: 303, headers: { location: to, "set-cookie": COOKIE + "=" + fresh + cookie(req) } });
  }

  // a path of this server, never another site: else /
  function relative(to: string): string {
    const base = "http://monhive.invalid";
    try {
      const url = new URL(to, base);
      return to.startsWith("/") && url.origin === base && !url.pathname.startsWith("//") ? url.pathname + url.search : "/";
    } catch {
      return "/";
    }
  }

  function page_login(err: string, to: string, title = "Sign in"): Response {
    const note = err === "" ? "" : `<p class="err">${err}</p>`;
    return page(title, `${SIGN_IN}</p>${note}${sign_in_form(to)}<p>`);
  }

  function page_confirm(t: string, what: string, err: string): Response {
    const note = err === "" ? "" : `<p class="err">${err}</p>`;
    return page("Sign in " + safe(what), `Type the code it shows to let it use this server as you.</p>${note}<form method="post" action="/auth"><input type="hidden" name="t" value="${safe(t)}"><input name="code" inputmode="numeric" autocomplete="off" autofocus aria-label="code"><button type="submit">Confirm</button></form><p>`);
  }

  function safe(s: string): string {
    return s.replace(/[<>&"]/g, "");
  }

  function page(title: string, body: string): Response {
    const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Monhive</title><link rel="stylesheet" href="/style.css"></head><body class="solo"><main><h1>${title}</h1><p class="sub">${body}</p></main></body></html>`;
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

}
