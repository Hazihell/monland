import { z } from "zod";
import { Owner } from "../auth/auth.ts";
import { body, posted, type Route } from "../http/http.ts";
import { Push } from "../push/push.ts";
import { Team } from "../team/team.ts";
import type { Tools } from "../tools/tools.ts";
import type { MonId } from "../../lib/ids.ts";
import type { Waiting } from "../../protocol/app.ts";
import type { Allow, Ask } from "../../protocol/extension.ts";
import { Store, type Extension } from "./store.ts";

type Verdict = { ok: true; always: boolean } | { ok: false; why: string };

const WAIT = 10 * 60e3;

const OPEN = new Map<string, { since: number; ask: Ask; end: (verdict: Verdict) => void }>();

export namespace Asks {

  export function waiting(mon: MonId): Waiting[] {
    return [...OPEN.values()].flatMap(({ since, ask }) => (ask.mon === mon ? [{ $: "ask", since, ask }] : []));
  }

  // null: yes, now or for always before; else why not
  export async function wait(tools: Tools, ext: Extension, q: Pick<Ask, "mon" | "text" | "scope"> & { for: Allow["for"] }, signal: AbortSignal): Promise<string | null> {
    if (ext.state.allows.some((a) => a.for === q.for && a.scope === q.scope)) {
      return null;
    }
    const verdict = await put(tools, { ...q, extension: ext.id, input: [], always: true }, signal);
    if (verdict.ok && verdict.always) {
      Store.save(ext, { allows: [...ext.state.allows, { for: q.for, scope: q.scope, at: Date.now() }] });
    }
    return verdict.ok ? null : verdict.why;
  }

  export async function once(tools: Tools, q: Omit<Ask, "id" | "always">, signal: AbortSignal): Promise<string | null> {
    const verdict = await put(tools, { ...q, always: false }, signal);
    return verdict.ok ? null : verdict.why;
  }

  function put(tools: Tools, q: Omit<Ask, "id">, signal: AbortSignal): Promise<Verdict> {
    const { promise, resolve } = Promise.withResolvers<Verdict>();
    const ask = { id: crypto.randomUUID(), ...q };
    const timer = setTimeout(() => end({ ok: false, why: "The user didn't answer in " + WAIT / 60e3 + " min." }), WAIT);
    const stop = () => end({ ok: false, why: "Stopped before the user answered." });
    const end = (verdict: Verdict) => {
      if (OPEN.delete(ask.id)) {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        tools.hub.change();
        resolve(verdict);
      }
    };
    OPEN.set(ask.id, { since: Date.now(), ask, end });
    signal.aborted ? stop() : signal.addEventListener("abort", stop, { once: true });
    if (OPEN.has(ask.id)) {
      tools.hub.change();
      Push.notify(Owner.open(), q.text, { title: Team.get(q.mon)?.name ?? q.mon, url: "/m/" + q.mon, tag: "ask-" + ask.id });
    }
    return promise;
  }

  export const ROUTE: Route = posted(/^\/api\/asks\/[0-9a-f-]{36}$/, body(z.object({ ok: z.boolean(), always: z.boolean().default(false) })), ({ ok, always }, _, p) => {
    const open = OPEN.get(p.split("/")[3]);
    if (open === undefined) {
      return Response.json({ error: "This question is no longer open." }, { status: 404 });
    }
    open.end(ok ? { ok, always: always && open.ask.always } : { ok, why: "The user said no." });
    return Response.json({});
  }, () => new Response("a question is answered with a POST", { status: 405 }));

}
