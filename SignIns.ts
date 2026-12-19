// SignIns
// =======
// A plan's browser sign-in, renewed from the app: the accounts of each
// provider whose plan offers it (Providers), one login under way at a
// time for each.

import * as crypto from "node:crypto";
import { err_why } from "./Err.ts";
import { get, text_of } from "./Json.ts";
import { Providers } from "./Providers.ts";

export type State = { $: "in"; ends: number | null } | { $: "ended"; ended: number | null } | { $: "out" };

export type Whose = { provider: string; account: string };

export type Done = { ok: true } | { ok: false; why: string };

export type Login = { url: string; code: (text: string) => Promise<Done>; cancel: () => void };

export type Plan = { name: string; accounts: () => string[]; state: (account: string) => State; login: (account: string) => Promise<Login> };

export type Line = Whose & { label: string; state: State };

type Pending = { id: string; whose: Whose; login: Login; timer: Timer };

const UNUSED = 10 * 60e3;

const PENDING = new Map<string, Pending>();

export namespace SignIns {

  export function label(whose: Whose): string {
    return (plan(whose.provider)?.name ?? whose.provider) + " · " + whose.account;
  }

  export function lines(): Line[] {
    return Providers.sign_ins().flatMap(([provider, p]) => p.accounts().map((account) => ({ provider, account, label: label({ provider, account }), state: p.state(account) })));
  }

  export async function start(whose: Whose): Promise<{ id: string; url: string } | { error: string }> {
    const p = plan(whose.provider);
    if (p === undefined) {
      return { error: "No sign-in here for " + whose.provider + "." };
    }
    const key = key_of(whose);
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

  export async function code(id: string, text: string, signed: (whose: Whose) => void): Promise<Done> {
    const found = [...PENDING].find(([, p]) => p.id === id);
    if (found === undefined) {
      return { ok: false, why: "This sign-in is over: start it again." };
    }
    const [key, p] = found;
    clearTimeout(p.timer);
    PENDING.delete(key);
    const done = await p.login.code(text);
    p.login.cancel();
    console.log("troop: " + (done.ok ? "signed in to " + label(p.whose) : "sign-in to " + label(p.whose) + " failed: " + done.why));
    if (done.ok) {
      signed(p.whose);
    }
    return done;
  }

  export function end_all(): void {
    [...PENDING.keys()].forEach(drop);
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
    p.login.cancel();
    PENDING.delete(key);
  }
}

function key_of(whose: Whose): string {
  return whose.provider + ":" + whose.account;
}
