import { Database } from "bun:sqlite";
import * as crypto from "node:crypto";
import { z } from "zod";
import { Disk } from "../disk/disk.ts";
import { get, text_of } from "../../lib/json.ts";
import { Push } from "../push/push.ts";
import { type LoginHash, random_token } from "../../lib/ids.ts";
import { DAY, minute_utc } from "../../lib/time.ts";
import type { Answer, Api } from "../../protocol/app.ts";
import { LOOP } from "../../lib/mark.ts";
import files from "../../ui/dist/files.ts";

// the app's own style sheet, as vite named it
const STYLE = Object.keys(files).find((name) => name.endsWith(".css")) ?? "";

const LOGO = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="25" fill="#6e56f8"/><path d="${LOOP}" transform="translate(13.6 13.6) scale(0.575)" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// a browser's sign-in, on the app's page and the server's own
const SIGN_IN = "This Monland server is private. Run&nbsp;<code>monland serve login</code> on the computer it runs on, and type the code it prints here.";

// to: the path of this server the browser goes to once signed in
function sign_in_form(to: string): string {
  const value = to.replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
  return `<form method="post" action="/auth"><input type="hidden" name="to" value="${value}"><input name="code" inputmode="numeric" autocomplete="one-time-code" autofocus aria-label="Sign-in code" placeholder="6-digit code"><button type="submit">Sign in</button></form>`;
}

// a device's sign-in (login: the hash of its key), or the browser
// sign-in code of `monland serve login` (tries: its wrong ones so far),
// stored with no login
type Ticket = { $: "device"; login: LoginHash; what: string } | { $: "code"; tries: number };

const TICKET = z.union([
  z.object({ login: z.string().brand<"LoginHash">(), what: z.string() }).transform((t): Ticket => ({ $: "device", ...t })),
  z.object({ login: z.null(), tries: z.number() }).transform(({ tries }): Ticket => ({ $: "code", tries })),
]);

const TICKET_ROW = z.object({ hash: z.string(), data: Disk.json(TICKET) });

const LOGIN_ROW = z.object({ hash: z.string().brand<"LoginHash">(), what: z.string(), at: z.number() });

const ANSWER: z.ZodType<Answer> = z.object({ error: z.string().optional(), status: z.number().optional(), text: z.string().optional(), going: z.boolean().optional() });

const ACT_ROW = z.object({ id: z.string(), ans: Disk.json(ANSWER) });

const COOKIE = "monland";

const OLD_COOKIE = "monhive";

const KEEP = "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000";

const ACTS = 7 * DAY;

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
const WAITS = new Map<LoginHash, () => void>();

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

  function login_hash(key: string): LoginHash {
    return hash(key) as LoginHash;
  }

  export function login_of(req: Request): LoginHash {
    return login_hash(token(req));
  }

  function token(req: Request): string {
    const auth = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    return auth || (token_to_rename(req) ?? cookie_of(req, COOKIE));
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
      res.headers.append("set-cookie", COOKIE + "=" + encodeURIComponent(old) + cookie(req));
      res.headers.append("set-cookie", OLD_COOKIE + "=; Path=/; Max-Age=0");
    }
    return res;
  }

  function known(token: string): boolean {
    return open().query("select 1 from logins where hash = ?").get(hash(token)) !== null;
  }

  export function is(req: Request): boolean {
    return known(token(req));
  }

  // a browser's login: only one lets a login in, makes tokens or changes a
  // submon, not a device, whose sign-in a mon may read on its computer
  export function browser(req: Request): boolean {
    return open().query("select 1 from logins where hash = ? and what = 'a browser'").get(login_of(req)) !== null;
  }

  function ticket_of(login: LoginHash, what: string): string {
    const db = open();
    const token = random_token();
    db.query("delete from tickets where expires < ?").run(Date.now());
    db.query("insert into tickets values (?, ?, ?)").run(hash(token), JSON.stringify({ login, what }), Date.now() + LINK);
    return token;
  }

  function ticket_read(token: string, use: boolean): Ticket | null {
    const sql = use ? "delete from tickets where hash = ? and expires >= ? returning *" : "select * from tickets where hash = ? and expires >= ?";
    const row = open().query(sql).get(hash(token), Date.now());
    return row === null ? null : read_ticket(row).data;
  }

  function read_ticket(x: unknown): z.infer<typeof TICKET_ROW> {
    return Disk.row("tickets", TICKET_ROW, x);
  }

  function code(login: LoginHash): string {
    return (parseInt(login.slice(0, 8), 16) % 1e6).toString().padStart(6, "0");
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
    const kind = (what: string) => (what.startsWith("the device ") ? "device" : what === "a browser" ? "browser" : "-");
    const when = (at: number) => (at > 0 ? minute_utc(at) : "(not kept then)");
    rows.forEach((r, i) => console.log(String(i + 1).padStart(3) + ". " + kind(r.what).padEnd(9) + (r.what || "-").padEnd(32) + " signed in " + when(r.at) + (mine.has(r.hash) ? "  (" + mine.get(r.hash) + ")" : "")));
    console.log(rows.length === 0 ? "No logins." : "Last use isn't tracked. `monland serve logins revoke <n>` signs one out; `--all`, all.");
  }

  // one code at a time: a new one replaces the one before, in one write
  // that another `monland serve login` waits for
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

  export function act_put(id: string, ans: Answer): void {
    const db = open();
    db.query("update acts set ans = '{}' where at < ? and ans <> '{}'").run(Date.now() - ACTS);
    db.query("insert or ignore into acts values (?, ?, ?)").run(id, JSON.stringify(ans), Date.now());
  }

  export function act_get(id: string): Answer | null {
    const row = open().query("select * from acts where id = ?").get(id);
    return row === null ? null : Disk.row("acts", ACT_ROW, row).ans;
  }

  export async function http(req: Request): Promise<Response | null> {
    const db = open();
    const url = new URL(req.url);
    const owner = is(req);
    switch (url.pathname) {
      case "/api/login": {
        const body: unknown = await req.json().catch(() => ({}));
        const key = text_of(get(body, "key"));
        const pending = db.query("select 1 from tickets where expires >= ? and data ->> 'login' is not null").all(Date.now()).length;
        if (key.length < 32 || pending >= PENDING_LINKS) {
          return Response.json({ error: key.length < 32 ? "No key." : "Too many sign-ins waiting: try again in 15 minutes." }, { status: key.length < 32 ? 400 : 429 });
        }
        const login = login_hash(key);
        const given = text_of(get(body, "what"), "a device").replace(/[^\w .,:@()-]/g, "").replace(/ +/g, " ").slice(0, 80).trim();
        const what = given.toLowerCase().replace(/[^a-z]/g, "") === "abrowser" ? "a device" : given;
        const ticket = ticket_of(login, what);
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
        if (link?.$ !== "device") {
          return page("This sign-in link expired", "Start the device again for a new one.");
        }
        return browser(req) ? page_confirm(t, link.what, "") : page_login("", url.pathname + url.search, "Sign in this browser first");
      }
      case "/api/wait": {
        if (owner) {
          return Response.json({ ok: true });
        }
        const hashed = login_of(req);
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
        [token(req), cookie_of(req, OLD_COOKIE)].forEach((t) => db.query("delete from logins where hash = ?").run(login_hash(t)));
        return out();
      }
    }
    if (!owner) {
      return null;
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
    [COOKIE, OLD_COOKIE].forEach((name) => res.headers.append("set-cookie", name + "=; Path=/; Max-Age=0"));
    return res;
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
    if (link?.$ !== "device" || !browser(req)) {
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

  // a browser signs in with the code of `monland serve login`: used once, and
  // gone after TRIES wrong ones; it stays on the address it came in on,
  // and goes to the path it was going to. A wrong code and no code get one
  // answer, so a guess learns nothing
  function login(req: Request, typed: string, to: string): Response {
    const db = open();
    const row = db.query("select * from tickets where expires >= ? and data ->> 'login' is null and data ->> 'tries' is not null").get(Date.now());
    const live = row === null ? null : read_ticket(row);
    const used = live !== null && typed.length === 6 && db.query("delete from tickets where hash = ? and expires >= ? returning 1").get(hash(LOGIN + typed), Date.now()) !== null;
    if (!used) {
      const missed = live === null ? null : db.query("update tickets set data = json_set(data, '$.tries', (data ->> 'tries') + 1) where hash = ? returning *").get(live.hash);
      const ticket = missed === null ? null : read_ticket(missed).data;
      if (live !== null && ticket?.$ === "code" && ticket.tries >= TRIES) {
        db.query("delete from tickets where hash = ?").run(live.hash);
        return page_login(TRIES + " wrong codes: this sign-in code works no more. Run <code>monland serve login</code> again for a new one.", to);
      }
      return page_login("That code didn't sign in. Check the code <code>monland serve login</code> printed, or run it again for a new one.", to);
    }
    [token(req), cookie_of(req, OLD_COOKIE)].forEach((t) => db.query("delete from logins where hash = ?").run(login_hash(t)));
    const fresh = random_token();
    db.query("insert into logins values (?, ?, ?)").run(hash(fresh), "a browser", Date.now());
    return new Response(null, { status: 303, headers: { location: to, "set-cookie": COOKIE + "=" + fresh + cookie(req) } });
  }

  // a path of this server, never another site: else /
  function relative(to: string): string {
    const base = "http://monland.invalid";
    try {
      const url = new URL(to, base);
      return to.startsWith("/") && url.origin === base && !url.pathname.startsWith("//") ? url.pathname + url.search : "/";
    } catch {
      return "/";
    }
  }

  function page_login(err: string, to: string, title = "Sign in"): Response {
    return page(title, SIGN_IN, err, sign_in_form(to));
  }

  function page_confirm(t: string, what: string, err: string): Response {
    return page("Sign in " + safe(what), "Type the code it shows to let it use this server as you.", err, `<form method="post" action="/auth"><input type="hidden" name="t" value="${safe(t)}"><input name="code" inputmode="numeric" autocomplete="off" autofocus aria-label="code" placeholder="6-digit code"><button type="submit">Confirm</button></form>`);
  }

  function safe(s: string): string {
    return s.replace(/[<>&"]/g, "");
  }

  function page(title: string, text: string, err = "", form = ""): Response {
    const note = err === "" ? "" : `<p class="err">${err}</p>`;
    const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Monland</title><link rel="stylesheet" href="${STYLE}"></head><body class="solo"><div class="aurora" data-at="team"><i></i><i></i><i></i></div><main>${LOGO}<h1>${title}</h1><p>${text}</p>${note}${form}</main></body></html>`;
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

}
