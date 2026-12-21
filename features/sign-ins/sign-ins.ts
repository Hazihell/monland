// SignIns
// =======
// A plan's browser sign-in, renewed from the app: the accounts of each
// provider whose plan offers it, one login under way at a time for each.

import * as crypto from "node:crypto";
import { z } from "zod";
import { err_why } from "../../lib/err.ts";
import type { Api, SignInLine as Line } from "../../protocol/app.ts";
import type { Whose, Done, Login, Plan } from "../../protocol/model.ts";
import { Model } from "../../core/model/model.ts";
import * as Chat from "../../core/chat/chat.ts";
import { body, posted, type Route } from "../../core/http/http.ts";

type Pending = { id: string; whose: Whose; login: Login; timer: Timer };

const UNUSED = 10 * 60e3;

const PENDING = new Map<string, Pending>();

export namespace SignIns {

  export function lines(): Line[] {
    return Model.sign_ins().flatMap(([provider, p]) => p.accounts().map((account) => ({ provider, account, label: Model.label({ provider, account }), state: p.state(account) })));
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
    console.log("monhive: signing in to " + Model.label(whose));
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
    console.log("monhive: " + (done.ok ? "signed in to " + Model.label(p.whose) : "sign-in to " + Model.label(p.whose) + " failed: " + done.why));
    if (done.ok) {
      signed(p.whose);
    }
    return done;
  }

  export function end_all(): void {
    [...PENDING.keys()].forEach(drop);
  }

  // the sign-ins listed, or one started
  export const ROUTES: Route[] = [
    posted(/^\/api\/signins$/, body(z.object({ provider: z.string(), account: z.string() })), async (whose) => {
      const out = await start(whose);
      return Response.json(out, { status: "error" in out ? 400 : 200 });
    }, (req) => (req.method === "GET" ? Response.json(lines() satisfies Api["/api/signins"], { headers: { "cache-control": "no-store" } }) : not_posted())),
    posted(/^\/api\/signins\/code$/, body(z.object({ id: z.string(), code: z.string() })), async ({ id, code: text }) => {
      const done = await code(id, text, Chat.signed_in);
      return Response.json(done.ok ? {} : { error: done.why }, { status: done.ok ? 200 : 400 });
    }, not_posted),
  ];

  function not_posted(): Response {
    return new Response("sign-ins are listed, or started and finished with a POST", { status: 405 });
  }

}

function plan(provider: string): Plan | undefined {
  return Model.sign_ins().find(([name]) => name === provider)?.[1];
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
