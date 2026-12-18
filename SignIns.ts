// SignIns
// =======
// A plan's browser sign-in, renewed from the app: the accounts of each
// provider whose plan offers it (Providers), one login under way at a
// time for each, and the reminders the server pushes before one ends.

import type { Database } from "bun:sqlite";
import * as crypto from "node:crypto";
import { err_why } from "./Err.ts";
import { get, text_of } from "./Json.ts";
import { Providers } from "./Providers.ts";
import { Push } from "./Push.ts";

export type State = { $: "in"; ends: number | null } | { $: "ended"; ended: number | null } | { $: "out" };

export type Whose = { provider: string; account: string };

export type Done = { ok: true } | { ok: false; why: string };

// a login under way: the page that signs in and shows a code, which code()
// takes back; end: it's given up
export type Login = { url: string; code: (text: string) => Promise<Done>; end: () => void };

export type Plan = { name: string; accounts: () => string[]; state: (account: string) => State; login: (account: string) => Promise<Login> };

export type Line = Whose & { label: string; state: State };

type Stage = "7d" | "1d" | "ended";

type Pending = { id: string; whose: Whose; login: Login; timer: Timer };

const DAY = 864e5;

const UNUSED = 10 * 60e3;

// by provider and account
const PENDING = new Map<string, Pending>();

const TOLD: Record<Stage, string> = {
  "7d"  : "its sign-in ends in a week, on {day}",
  "1d"  : "its sign-in ends within a day, on {day}",
  ended : "its sign-in has ended, so its mons get no reply",
};

export namespace SignIns {

  export function label(whose: Whose): string {
    return (plan(whose.provider)?.name ?? whose.provider) + " · " + whose.account;
  }

  export function lines(): Line[] {
    return Providers.sign_ins().flatMap(([provider, p]) => p.accounts().map((account) => ({ provider, account, label: label({ provider, account }), state: p.state(account) })));
  }

  // a new login of an account's ends the one before
  export async function start(whose: Whose): Promise<{ id: string; url: string } | { error: string }> {
    const p = plan(whose.provider);
    if (p === undefined) {
      return { error: "No sign-in here for " + whose.provider + "." };
    }
    const key = whose.provider + ":" + whose.account;
    drop(key);
    let login: Login;
    try {
      login = await p.login(whose.account);
    } catch (err) {
      return { error: err_why(err) };
    }
    drop(key);
    const id = crypto.randomUUID();
    const timer = setTimeout(() => PENDING.get(key)?.id === id && drop(key), UNUSED);
    PENDING.set(key, { id, whose, login, timer });
    console.log("troop: signing in to " + label(whose));
    return { id, url: login.url };
  }

  // a login takes one code, whatever comes of it
  export async function code(id: string, text: string, signed: (whose: Whose) => void): Promise<Done> {
    const found = [...PENDING].find(([, p]) => p.id === id);
    if (found === undefined) {
      return { ok: false, why: "This sign-in is over: start it again." };
    }
    const [key, p] = found;
    clearTimeout(p.timer);
    PENDING.delete(key);
    const done = await p.login.code(text);
    p.login.end();
    console.log("troop: " + (done.ok ? "signed in to " + label(p.whose) : "sign-in to " + label(p.whose) + " failed: " + done.why));
    if (done.ok) {
      signed(p.whose);
    }
    return done;
  }

  export function end_all(): void {
    [...PENDING.keys()].forEach(drop);
  }

  // the reminder due now of a sign-in that ends at ends: only the latest,
  // so a server that was down for days sends one, not each it missed
  export function due(ends: number | null, now: number, sent: readonly string[]): Stage | null {
    if (ends === null) {
      return null;
    }
    const left = ends - now;
    const stage: Stage | null = left <= 0 ? "ended" : left <= DAY ? "1d" : left <= 7 * DAY ? "7d" : null;
    return stage === null || sent.includes(stage) ? null : stage;
  }

  // each reminder once for each end, kept in the owner's database: a new
  // sign-in has a new end, and its own reminders
  export function remind(db: Database, now: number): void {
    for (const line of lines()) {
      const s = line.state;
      const ends = s.$ === "in" ? s.ends : s.$ === "ended" ? s.ended ?? 0 : null;
      const key = [line.provider, line.account, ends ?? 0] as const;
      const sent = (db.query("select stage from sign_in_reminders where provider = ? and account = ? and ends = ?").all(...key) as Array<{ stage: string }>).map((r) => r.stage);
      const stage = due(ends, now, sent);
      if (stage !== null && db.query("insert or ignore into sign_in_reminders values (?, ?, ?, ?)").run(...key, stage).changes === 1) {
        const text = line.label + ": " + TOLD[stage].replace("{day}", new Date(ends ?? 0).toISOString().slice(0, 10)) + ". Tap to sign in again.";
        Push.notify(db, text, { title: "Montroop", url: "/settings?signin=" + encodeURIComponent(line.provider + ":" + line.account), tag: "signin-" + line.provider + "-" + line.account });
      }
    }
  }

  export async function http(req: Request, p: string, signed: (whose: Whose) => void): Promise<Response> {
    if (p === "/api/signins" && req.method === "GET") {
      return Response.json(lines(), { headers: { "cache-control": "no-store" } });
    }
    if (req.method !== "POST") {
      return new Response("sign-ins are listed, or started and finished with a POST", { status: 405 });
    }
    const body: unknown = await req.json().catch(() => null);
    if (p === "/api/signins") {
      const out = await start({ provider: text_of(get(body, "provider")), account: text_of(get(body, "account")) });
      return Response.json(out, { status: "error" in out ? 400 : 200 });
    }
    const done = await code(text_of(get(body, "id")), text_of(get(body, "code")), signed);
    return Response.json(done.ok ? {} : { error: done.why }, { status: done.ok ? 200 : 400 });
  }

}

function plan(provider: string): Plan | undefined {
  return Providers.sign_ins().find(([name]) => name === provider)?.[1];
}

function drop(key: string): void {
  const p = PENDING.get(key);
  if (p !== undefined) {
    clearTimeout(p.timer);
    p.login.end();
    PENDING.delete(key);
  }
}
